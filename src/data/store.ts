// The one file a job search lives in. Every save is one SQLite transaction, so a kill at any
// moment leaves the file as it was after the last finished save.
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { en } from "../shared/i18n/en.ts";

// Raise this with every change to the tables, and add the step that brings older files up.
export const SCHEMA = 1;
const APPLICATION_ID = 0x706c7973;

export class NewerError extends Error {}
export class DamagedError extends Error {}
export class LookingOnlyError extends Error {}

export type Value = string | number | boolean | null | Uint8Array | Value[] | { [key: string]: Value };
export type Item = { id: string; kind: string; fields: Record<string, Value>; versions: Record<string, number> };
// Where this data stands among the backups. `head` is the backup it grew from, and `headBy` the
// computer that wrote that one. No clock decides which of two versions is newer. `kept` names each
// version a person did not continue with, and the records already deleted when they passed it over.
export type Lineage = { head: string | null; ancestors: string[]; headBy: string | null; kept: Record<string, string[]> };

const encode = (value: Value) => (value instanceof Uint8Array ? value : JSON.stringify(value));
const decode = (value: unknown) => (value instanceof Uint8Array ? value : (JSON.parse(value as string) as Value));

// Looks without writing: a file from a newer plyst must stay byte for byte as it is.
function probe(path: string): void {
  // SQLite reads an empty file as a new database, so a kill during the very first start is no damage.
  if (statSync(path).size === 0) return;
  const magic = Buffer.alloc(16);
  const file = openSync(path, "r");
  try {
    readSync(file, magic);
  } finally {
    closeSync(file);
  }
  if (magic.toString("latin1") !== "SQLite format 3\0") throw new DamagedError(en["error.damagedData"]);
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(path, { readOnly: true });
    const schema = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
    if (schema > SCHEMA) throw new NewerError(en["error.newerData"]);
    const id = (db.prepare("PRAGMA application_id").get() as { application_id: number }).application_id;
    // Both stay 0 until the first start has finished making the tables.
    if (schema !== 0 && id !== APPLICATION_ID) throw new DamagedError(en["error.notOurs"]);
    const check = db.prepare("PRAGMA quick_check").all() as { quick_check: string }[];
    if (check[0]?.quick_check !== "ok") throw new DamagedError(en["error.damagedData"]);
  } catch (error) {
    // SQLite's codes for a corrupt file and for one that is no database. Anything else, such as a
    // file another program holds, says nothing about the data.
    const code = ((error as { errcode?: number }).errcode ?? 0) & 0xff;
    if (code !== 11 && code !== 26) throw error;
    throw new DamagedError(en["error.damagedData"], { cause: error });
  } finally {
    db?.close();
  }
}

export class Store {
  readonly path: string;
  // Set while another computer is the one working.
  lookingOnly = false;
  #db: DatabaseSync;
  #writer: string;

  private constructor(path: string, writer: string, db: DatabaseSync) {
    this.path = path;
    this.#writer = writer;
    this.#db = db;
  }

  static open(path: string, writer: string): Store {
    if (existsSync(path)) probe(path);
    const db = new DatabaseSync(path);
    // FULL: a finished save survives a power cut too. secure_delete: deleted text leaves the file.
    db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA secure_delete = ON; PRAGMA foreign_keys = ON");
    const store = new Store(path, writer, db);
    store.#transaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS records (id TEXT PRIMARY KEY, kind TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0) STRICT;
        CREATE TABLE IF NOT EXISTS fields (
          record TEXT NOT NULL REFERENCES records (id), name TEXT NOT NULL, value ANY NOT NULL,
          version INTEGER NOT NULL, writer TEXT NOT NULL, PRIMARY KEY (record, name)) STRICT;
        PRAGMA application_id = ${APPLICATION_ID};
        PRAGMA user_version = ${SCHEMA}`);
    });
    return store;
  }

  close(): void {
    this.#db.close();
  }

  add(kind: string, fields: Record<string, Value>): string {
    const id = randomUUID();
    this.#write(() => {
      this.#db.prepare("INSERT INTO records (id, kind) VALUES (?, ?)").run(id, kind);
      this.#put(id, fields);
    });
    return id;
  }

  /** Many records in one save, so that a long file is taken in at once or not at all. */
  addAll(kind: string, all: Record<string, Value>[]): void {
    if (!all.length) return;
    this.#write(() => {
      const insert = this.#db.prepare("INSERT INTO records (id, kind) VALUES (?, ?)");
      for (const fields of all) {
        const id = randomUUID();
        insert.run(id, kind);
        this.#put(id, fields);
      }
    });
  }

  set(id: string, fields: Record<string, Value>): void {
    this.#write(() => {
      if (!this.#db.prepare("SELECT 1 FROM records WHERE id = ? AND deleted = 0").get(id)) throw new Error(`No record ${id}`);
      this.#put(id, fields);
    });
  }

  // The id stays as a mark that the record was deleted, so an older backup cannot bring it back.
  remove(id: string): void {
    this.#write(() => this.#erase(id));
  }

  get(id: string): Item | undefined {
    return this.#items("AND r.id = ?", [id])[0];
  }

  // `without` names a field to leave unread, such as the bytes of every attached file.
  list(kind?: string, without?: string): Item[] {
    return kind === undefined ? this.#items("", [], without) : this.#items("AND r.kind = ?", [kind], without);
  }

  // How many records of each kind there are, without reading their text.
  counts(): Record<string, number> {
    const rows = this.#db.prepare("SELECT kind, count(*) AS n FROM records WHERE deleted = 0 GROUP BY kind ORDER BY min(rowid)").all();
    return Object.fromEntries(rows.map((row) => [row.kind as string, row.n as number]));
  }

  // True when nothing was ever saved, deletions included.
  get empty(): boolean {
    return !this.#db.prepare("SELECT 1 FROM records LIMIT 1").get();
  }

  deletedIds(): string[] {
    return this.#db.prepare("SELECT id FROM records WHERE deleted = 1 ORDER BY id").all().map((row) => row.id as string);
  }

  // Deletions recorded elsewhere. Returns how many records this removed.
  applyDeletions(ids: Iterable<string>): number {
    let removed = 0;
    this.#transaction(() => {
      for (const id of ids) {
        if (this.get(id)) removed += 1;
        this.#db.prepare("INSERT OR IGNORE INTO records (id, kind) VALUES (?, '')").run(id);
        this.#erase(id);
      }
      if (removed > 0) this.#count();
    });
    return removed;
  }

  get changes(): number {
    return Number(this.#meta("changes") ?? 0);
  }

  // The change count that the newest backup of this data holds.
  get savedChanges(): number {
    return Number(this.#meta("saved") ?? 0);
  }

  get lineage(): Lineage {
    return JSON.parse(this.#meta("lineage") ?? '{"head":null,"ancestors":[],"headBy":null,"kept":{}}') as Lineage;
  }

  setLineage(lineage: Lineage, savedChanges?: number): void {
    this.#transaction(() => {
      this.#setMeta("lineage", JSON.stringify(lineage));
      if (savedChanges !== undefined) this.#setMeta("saved", String(savedChanges));
    });
  }

  // The window's own settings. They travel in backups with the rest but are no record, so a computer
  // where only they were set still has no job search of its own.
  get settings(): Value | undefined {
    const text = this.#meta("settings");
    return text === undefined ? undefined : (JSON.parse(text) as Value);
  }

  // While this computer only looks they are still kept, but are no work to back up: counted, they
  // would make the other computer's next backup look like a second version to choose between. What
  // they were before is kept instead, so that taking that backup in can tell what was changed here.
  saveSettings(value: Value): void {
    const text = JSON.stringify(value);
    const last = this.#meta("settings");
    if (text === last) return;
    this.#transaction(() => {
      this.#setMeta("settings", text);
      if (!this.lookingOnly) this.#count();
      else if (!this.#meta("before")) this.#setMeta("before", last ?? "null");
    });
  }

  // Undefined while nothing was changed here that the folder does not have.
  get settingsBefore(): Value | undefined {
    const text = this.#meta("before");
    return text ? (JSON.parse(text) as Value) : undefined;
  }

  // What happens to the settings when this data file replaces another, or reaches the folder: never
  // work to back up by itself.
  carrySettings(value: Value | undefined, before?: Value): void {
    this.#transaction(() => {
      if (value !== undefined) this.#setMeta("settings", JSON.stringify(value));
      this.#setMeta("before", before === undefined ? "" : JSON.stringify(before));
    });
  }

  // A whole, consistent copy as of this moment, also while another process is saving.
  copyTo(path: string): void {
    this.#db.prepare("VACUUM INTO ?").run(path);
  }

  #items(where: string, args: string[], without = ""): Item[] {
    const rows = this.#db
      .prepare(`SELECT r.id, r.kind, f.name, f.value, f.version FROM records r LEFT JOIN fields f ON f.record = r.id AND f.name <> ? WHERE r.deleted = 0 ${where} ORDER BY r.rowid`)
      .all(without, ...args);
    const items = new Map<string, Item>();
    for (const row of rows) {
      const id = row.id as string;
      const item = items.get(id) ?? { id, kind: row.kind as string, fields: {}, versions: {} };
      items.set(id, item);
      if (row.name === null) continue;
      item.fields[row.name as string] = decode(row.value);
      item.versions[row.name as string] = row.version as number;
    }
    return [...items.values()];
  }

  #put(id: string, fields: Record<string, Value>): void {
    const put = this.#db.prepare(
      "INSERT INTO fields (record, name, value, version, writer) VALUES (?, ?, ?, 1, ?) " +
        "ON CONFLICT (record, name) DO UPDATE SET value = excluded.value, version = version + 1, writer = excluded.writer",
    );
    for (const [name, value] of Object.entries(fields)) put.run(id, name, encode(value), this.#writer);
  }

  #erase(id: string): void {
    this.#db.prepare("DELETE FROM fields WHERE record = ?").run(id);
    this.#db.prepare("UPDATE records SET deleted = 1 WHERE id = ?").run(id);
  }

  #meta(key: string): string | undefined {
    return this.#db.prepare("SELECT value FROM meta WHERE key = ?").get(key)?.value as string | undefined;
  }

  #setMeta(key: string, value: string): void {
    this.#db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  #count(): void {
    this.#setMeta("changes", String(this.changes + 1));
  }

  #write(change: () => void): void {
    if (this.lookingOnly) throw new LookingOnlyError(en["error.looking"]);
    this.#transaction(() => {
      change();
      this.#count();
    });
  }

  #transaction(work: () => void): void {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      work();
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }
}
