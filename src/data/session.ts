// This computer's job search: its data file, the backup folder it shares with other computers, and
// which of them is working. One computer works at a time.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  deriveLock, EXTENSION, FORMAT, type Header, isWhole, lookAtBackup, type Lock, type Problem, readBackup, writeBackup,
} from "./backup-file.ts";
import { DamagedError, type Item, NewerError, SCHEMA, Store } from "./store.ts";

export type Mode =
  | "active" // this computer works
  | "looking" // another computer works
  | "choose" // both changed, or two other computers did
  | "locked" // the newest backup needs a password this computer does not have
  | "unreadable" // the newest backup is half-copied or damaged
  | "update" // the newest backup is from a newer plyst
  | "newer-data" // so is the data file
  | "damaged-data";

// Keeps the backup key on this computer. The app uses the system's own protected storage.
export type Vault = { protect(secret: Buffer): string; reveal(text: string): Buffer };

type Device = {
  computer: { id: string; name: string };
  folder: string | null;
  lock: { salt: string; key: string } | null;
  lastBackup: string | null;
  // The backup being written, so that one finished just before a crash is known as our own.
  writing: string | null;
  // Unreadable files the person chose to go on without, as "name:size": a file that grows counts again.
  ignored: string[];
};

type Entry = { file: string; size: number; stamp: string; header: Header | null; problem: Problem | null };

export type BackupInfo = {
  file: string;
  created: string | null;
  computer: string | null;
  thisComputer: boolean;
  locked: boolean;
  // Locked with a password this computer does not hold.
  needsPassword: boolean;
  // The one this computer's data already is.
  current: boolean;
  problem: Problem | null;
  kept: boolean;
};

export type View = {
  mode: Mode;
  computer: string;
  folder: string | null;
  folderMissing: boolean;
  lastBackup: string | null;
  lockOn: boolean;
  counts: Record<string, number>;
  backups: BackupInfo[];
  // Who works, while this computer only looks.
  activeComputer: string | null;
  choices: (BackupInfo & { differences: string[] })[];
  lastGood: BackupInfo | null;
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MOST_ANCESTORS = 5000;

const unique = (ids: (string | null | undefined)[]) => [...new Set(ids.filter((id): id is string => Boolean(id)))];

export class Session {
  #dataDir: string;
  #vault: Vault;
  #now: () => number;
  #device: Device;
  #store: Store | null = null;
  #dataProblem: "newer-data" | "damaged-data" | null = null;
  // Full reads are slow, so a file is read again only after it changed.
  #whole = new Map<string, boolean>();
  #compared = new Map<string, string[]>();

  constructor(options: { dataDir: string; computerName: string; vault: Vault; now?: () => number }) {
    this.#dataDir = options.dataDir;
    this.#vault = options.vault;
    this.#now = options.now ?? Date.now;
    mkdirSync(this.#dataDir, { recursive: true });
    const fresh: Device = { computer: { id: randomUUID(), name: options.computerName }, folder: null, lock: null, lastBackup: null, writing: null, ignored: [] };
    let saved: Partial<Device> = {};
    try {
      saved = JSON.parse(readFileSync(this.#devicePath, "utf8")) as Device;
    } catch {
      // The first start, or a damaged settings file: the person picks the folder again.
    }
    this.#device = { ...fresh, ...saved };
    this.#saveDevice();
    this.#openStore();
  }

  // Undefined while the data file cannot be opened.
  get store(): Store | undefined {
    return this.#store ?? undefined;
  }

  close(): void {
    this.#store?.close();
    this.#store = null;
  }

  chooseFolder(folder: string): void {
    const inside = relative(resolve(this.#dataDir), resolve(folder));
    if (inside === "" || (!inside.startsWith("..") && resolve(this.#dataDir, inside) === resolve(folder))) {
      throw new Error("Pick a folder outside plyst's own data folder.");
    }
    mkdirSync(folder, { recursive: true });
    this.#device.folder = resolve(folder);
    this.#saveDevice();
    if (this.look() === "active" && this.#hasData()) this.#write();
  }

  // Compares this data with the folder. Takes in newer work from another computer when nothing here
  // would be lost, and says what the person has to decide otherwise.
  look(): Mode {
    const mode = this.#situation().mode;
    if (this.#store) this.#store.lookingOnly = mode !== "active";
    return mode;
  }

  view(): View {
    const { mode, entries, news } = this.#situation();
    if (this.#store) this.#store.lookingOnly = mode !== "active";
    const lineage = this.#store?.lineage;
    const kept = new Set([...(lineage?.kept ?? []), ...entries.flatMap((entry) => entry.header?.kept ?? [])]);
    const info = (entry: Entry): BackupInfo => ({
      file: entry.file,
      created: entry.header?.created ?? null,
      computer: entry.header?.computer.name ?? null,
      thisComputer: entry.header?.computer.id === this.#device.computer.id,
      locked: Boolean(entry.header?.lock),
      needsPassword: this.#needsPassword(entry),
      current: Boolean(entry.header && entry.header.id === lineage?.head),
      problem: entry.problem,
      kept: Boolean(entry.header && kept.has(entry.header.id)),
    });
    const counts: Record<string, number> = {};
    for (const item of this.#store?.list() ?? []) counts[item.kind] = (counts[item.kind] ?? 0) + 1;
    const newestFirst = [...entries].sort((a, b) => (b.header?.created ?? "").localeCompare(a.header?.created ?? "") || b.file.localeCompare(a.file));
    // A version the person did not continue with is offered only when nothing else is left.
    const lastGood = mode === "unreadable" || mode === "damaged-data"
      ? (newestFirst.find((entry) => !info(entry).kept && this.#good(entry)) ?? newestFirst.find((entry) => this.#good(entry)))
      : undefined;
    const headBy = lineage?.headBy;
    return {
      mode,
      computer: this.#device.computer.name,
      folder: this.#device.folder,
      folderMissing: Boolean(this.#device.folder && !existsSync(this.#device.folder)),
      lastBackup: this.#device.lastBackup,
      lockOn: this.#device.lock !== null,
      counts,
      backups: newestFirst.map(info),
      activeComputer: mode === "looking" ? (entries.find((entry) => entry.header?.computer.id === headBy)?.header?.computer.name ?? null) : null,
      choices: mode === "choose" ? news.map((entry) => ({ ...info(entry), differences: this.#differences(entry) })) : [],
      lastGood: lastGood ? info(lastGood) : null,
    };
  }

  // At most once an hour after a change.
  backupIfDue(): void {
    if (this.#changed() && this.#now() - Date.parse(this.#device.lastBackup ?? "1970-01-01") >= HOUR) this.#write();
  }

  // For the moments that do not wait: closing, and right after an application is sent.
  backupIfChanged(): void {
    if (this.#changed()) this.#write();
  }

  backupNow(): void {
    this.#require("active");
    if (!this.#device.folder) throw new Error("Pick a backup folder first.");
    this.#write();
  }

  continueHere(): void {
    this.#require("looking");
    this.#write();
  }

  // Goes on from one backup: the choice between two versions, and going back to an older one.
  continueWith(file: string, password?: string): void {
    if (this.#dataProblem === "newer-data") throw new Error("Update plyst first.");
    this.setAside();
    if (this.look() === "update") throw new Error("Update plyst first.");
    const entry = this.#scan().find((candidate) => candidate.file === file);
    if (!entry?.header || !this.#good(entry)) throw new Error("This backup is incomplete or damaged, so it was not opened.");
    const header = entry.header;
    // Fails on a wrong password before anything here changes.
    const lock = header.lock ? this.#lockFor(header, password) : null;
    if (lock) {
      readBackup(this.#pathOf(file), lock);
      this.#keep(lock);
    }
    if (this.#tips(this.#scan()).some((tip) => this.#needsPassword(tip))) throw new Error("Type the password of the newest backup first.");
    // What is on this computer goes into the folder before it is replaced.
    if (this.#unsaved()) this.#write();
    const before = this.#open().lineage;
    const entries = this.#scan();
    const others = this.#tips(entries).filter((tip) => tip.header && tip.header.id !== header.id && tip.header.id !== before.head);
    const readable = others.filter((tip) => this.#good(tip));
    this.#load(entry);
    const ancestors = unique([
      ...header.ancestors, before.head, ...before.ancestors,
      ...readable.flatMap((tip) => [tip.header!.id, ...tip.header!.ancestors]),
    ]).filter((id) => id !== header.id);
    const replaced = before.head && before.head !== header.id && !header.ancestors.includes(before.head) ? before.head : null;
    this.#open().setLineage({
      head: header.id,
      ancestors,
      headBy: this.#device.computer.id,
      kept: unique([...before.kept, ...header.kept, replaced, ...readable.map((tip) => tip.header!.id)]).filter((id) => id !== header.id),
    });
    // A half-copied file that is finished later counts again, and is asked about then.
    this.#ignore(entries.filter((candidate) => candidate.problem !== "newer" && !this.#good(candidate)));
    this.#write();
  }

  // Both changed, and this computer's version wins. The others stay in the folder.
  keepThisComputer(): void {
    this.#require("choose");
    if (this.#unsaved()) this.#write();
    const lineage = this.#open().lineage;
    const others = this.#tips(this.#scan()).filter((tip) => tip.header && tip.header.id !== lineage.head);
    this.#open().setLineage({
      ...lineage,
      ancestors: unique([...lineage.ancestors, ...others.flatMap((tip) => [tip.header!.id, ...tip.header!.ancestors])]),
      kept: unique([...lineage.kept, ...others.map((tip) => tip.header!.id)]),
    });
    this.#write();
  }

  deleteKept(file: string): void {
    const backup = this.view().backups.find((candidate) => candidate.file === file);
    if (!backup?.kept) throw new Error("Only a version you did not continue with can be deleted.");
    rmSync(this.#pathOf(file));
  }

  unlock(password: string): void {
    const locked = this.#tips(this.#scan()).find((tip) => this.#needsPassword(tip));
    if (!locked) throw new Error("No backup is waiting for a password.");
    const lock = deriveLock(password, locked.header!.lock!.salt);
    readBackup(this.#pathOf(locked.file), lock);
    this.#keep(lock);
    this.look();
  }

  // Locks, or with null stops locking. Turning it on also locks the backups already in the folder.
  setPassword(password: string | null): void {
    this.#require("active");
    if (password === null) {
      this.#device.lock = null;
      this.#saveDevice();
      if (this.#device.folder) this.#write();
      return;
    }
    if (password.length < 8) throw new Error("Use at least 8 characters.");
    const old = this.#lock();
    const lock = deriveLock(password);
    // Kept first: a file that cannot be rewritten then leaves the lock on, not half forgotten.
    this.#keep(lock);
    // A half-written file left by a kill is not locked.
    for (const file of this.#device.folder ? readdirSync(this.#device.folder) : []) {
      if (file.endsWith(`${EXTENSION}.partial`)) rmSync(join(this.#device.folder!, file), { force: true });
    }
    for (const entry of this.#scan()) {
      if (!entry.header || !this.#good(entry) || (entry.header.lock && entry.header.lock.salt !== old?.salt)) continue;
      const { data } = readBackup(this.#pathOf(entry.file), old);
      const { id, schema, ancestors, computer, created, deleted, kept } = entry.header;
      writeBackup(this.#pathOf(entry.file), data, { id, schema, ancestors, computer, created, deleted, kept }, lock);
    }
    if (this.#device.folder) this.#write();
  }

  get #devicePath(): string {
    return join(this.#dataDir, "this-computer.json");
  }

  get #databasePath(): string {
    return join(this.#dataDir, "plyst.db");
  }

  #saveDevice(): void {
    writeFileSync(`${this.#devicePath}.new`, JSON.stringify(this.#device));
    renameSync(`${this.#devicePath}.new`, this.#devicePath);
  }

  #openStore(): void {
    try {
      this.#store = Store.open(this.#databasePath, this.#device.computer.id);
      this.#dataProblem = null;
    } catch (error) {
      if (!(error instanceof NewerError || error instanceof DamagedError)) throw error;
      this.#dataProblem = error instanceof NewerError ? "newer-data" : "damaged-data";
    }
  }

  #open(): Store {
    if (!this.#store) throw new Error("The data file cannot be opened.");
    return this.#store;
  }

  // A damaged data file is renamed, never deleted: someone may still recover text from it.
  setAside(): void {
    if (this.#dataProblem !== "damaged-data") return;
    const aside = join(this.#dataDir, `damaged-${this.#now()}.db`);
    for (const end of ["", "-wal", "-shm"]) {
      if (existsSync(this.#databasePath + end)) renameSync(this.#databasePath + end, aside + end);
    }
    this.#openStore();
  }

  #require(mode: Mode): void {
    if (this.look() !== mode) throw new Error("Things changed in the meantime. Look again and choose.");
  }

  #pathOf(file: string): string {
    if (!this.#device.folder || basename(file) !== file || !file.endsWith(EXTENSION)) throw new Error("No such backup.");
    return join(this.#device.folder, file);
  }

  #scan(): Entry[] {
    const folder = this.#device.folder;
    if (!folder || !existsSync(folder)) return [];
    const entries: Entry[] = [];
    for (const file of readdirSync(folder)) {
      if (!file.endsWith(EXTENSION)) continue;
      try {
        const path = join(folder, file);
        const looked = lookAtBackup(path);
        const header = looked.header && Array.isArray(looked.header.ancestors) ? looked.header : null;
        const newer = header && (header.format > FORMAT || header.schema > SCHEMA);
        entries.push({
          file,
          size: looked.size,
          stamp: `${file}:${looked.size}:${statSync(path).mtimeMs}`,
          header,
          problem: newer ? "newer" : header ? looked.problem : (looked.problem ?? "damaged"),
        });
      } catch {
        // A sync program is moving it right now. The next look finds it.
      }
    }
    return entries;
  }

  #good(entry: Entry): boolean {
    if (entry.problem) return false;
    let whole = this.#whole.get(entry.stamp);
    if (whole === undefined) {
      whole = isWhole(this.#pathOf(entry.file));
      this.#whole.set(entry.stamp, whole);
    }
    return whole;
  }

  // The backups no other one grew from: the newest of each line of work.
  #tips(entries: Entry[]): Entry[] {
    const grownFrom = new Set(entries.flatMap((entry) => entry.header?.ancestors ?? []));
    return entries.filter(
      (entry) => !(entry.header && grownFrom.has(entry.header.id)) && !this.#device.ignored.includes(`${entry.file}:${entry.size}`),
    );
  }

  #hasData(): boolean {
    const store = this.#open();
    return store.list().length > 0 || store.deletedIds().length > 0;
  }

  #unsaved(): boolean {
    const store = this.#open();
    return store.lineage.head === null ? this.#hasData() : store.changes > store.savedChanges;
  }

  #changed(): boolean {
    return this.look() === "active" && this.#device.folder !== null && existsSync(this.#device.folder) && this.#unsaved();
  }

  #needsPassword(entry: Entry): boolean {
    return Boolean(entry.header?.lock && entry.header.lock.salt !== this.#device.lock?.salt);
  }

  #situation(): { mode: Mode; entries: Entry[]; news: Entry[] } {
    const entries = this.#scan();
    const answer = (mode: Mode, news: Entry[] = []) => ({ mode, entries, news });
    if (this.#dataProblem) return answer(this.#dataProblem);
    const store = this.#open();
    let lineage = store.lineage;
    const me = this.#device.computer.id;

    const own = entries.find((entry) => entry.header?.id === this.#device.writing && this.#good(entry));
    if (own?.header && lineage.head !== own.header.id && !lineage.ancestors.includes(own.header.id) && this.#hasData()) {
      lineage = { head: own.header.id, ancestors: own.header.ancestors, headBy: me, kept: own.header.kept };
      store.setLineage(lineage);
    }

    const mine = new Set(unique([lineage.head, ...lineage.ancestors]));
    const tips = this.#tips(entries);
    const news = tips.filter((tip) => !(tip.header && mine.has(tip.header.id)));
    const resting: Mode = lineage.headBy && lineage.headBy !== me ? "looking" : "active";
    if (news.some((tip) => tip.problem === "newer")) return answer("update", news);
    if (news.some((tip) => !this.#good(tip))) return answer("unreadable", news);
    // Also the backup this data already holds: another computer may have locked it since.
    if (tips.some((tip) => this.#needsPassword(tip))) return answer("locked", news);
    if (news.length === 0) return answer(resting);

    const [only] = news;
    const grewFromMine = news.length === 1 && (lineage.head === null || only.header!.ancestors.includes(lineage.head));
    if (!grewFromMine || this.#unsaved()) return answer("choose", news);
    this.#load(only);
    return { mode: only.header!.computer.id === me ? "active" : "looking", entries, news: [] };
  }

  #lock(): Lock | null {
    return this.#device.lock && { salt: this.#device.lock.salt, key: this.#vault.reveal(this.#device.lock.key) };
  }

  #keep(lock: Lock): void {
    this.#device.lock = { salt: lock.salt, key: this.#vault.protect(lock.key) };
    this.#saveDevice();
  }

  #lockFor(header: Header, password: string | undefined): Lock {
    if (header.lock!.salt === this.#device.lock?.salt) return this.#lock()!;
    if (!password) throw new Error("This backup is locked. Type its password.");
    return deriveLock(password, header.lock!.salt);
  }

  // Puts a backup's data in place of this computer's. The data file is swapped in one rename.
  #load(entry: Entry): void {
    const header = entry.header!;
    const { data } = readBackup(this.#pathOf(entry.file), header.lock ? this.#lock() : null);
    const incoming = join(this.#dataDir, "incoming.db");
    for (const end of ["", "-wal", "-shm"]) rmSync(incoming + end, { force: true });
    writeFileSync(incoming, data);
    const current = this.#open();
    const before = current.lineage;
    // Deletions made since that backup was written still count.
    const deleted = new Set([...current.deletedIds(), ...this.#scan().flatMap((other) => other.header?.deleted ?? [])]);
    const next = Store.open(incoming, this.#device.computer.id);
    try {
      next.setLineage({ head: header.id, ancestors: header.ancestors, headBy: header.computer.id, kept: header.kept }, next.changes);
      next.applyDeletions(deleted);
    } finally {
      next.close();
    }
    current.close();
    this.#store = null;
    try {
      renameSync(incoming, this.#databasePath);
    } finally {
      this.#openStore();
    }
    // The lock follows the other computer: on at once, off only when it came after our version.
    if (header.lock) return;
    if (before.head && header.ancestors.includes(before.head) && this.#device.lock) {
      this.#device.lock = null;
      this.#saveDevice();
    }
  }

  #write(): void {
    const folder = this.#device.folder;
    if (!folder) return;
    if (!existsSync(folder)) throw new Error("The backup folder cannot be reached.");
    const store = this.#open();
    const snapshot = join(this.#dataDir, "snapshot.db");
    rmSync(snapshot, { force: true });
    const changes = store.changes;
    store.copyTo(snapshot);
    const data = readFileSync(snapshot);
    rmSync(snapshot);

    const lineage = store.lineage;
    const id = randomUUID();
    const created = new Date(this.#now()).toISOString();
    const ancestors = unique([lineage.head, ...lineage.ancestors]).slice(0, MOST_ANCESTORS);
    this.#device.writing = id;
    this.#saveDevice();
    const name = `plyst-${created.slice(0, 19).replace(/[-:]/g, "").replace("T", "-")}-${id.slice(0, 8)}${EXTENSION}`;
    writeBackup(
      join(folder, name),
      data,
      { id, schema: SCHEMA, ancestors, computer: this.#device.computer, created, deleted: store.deletedIds(), kept: lineage.kept },
      this.#lock(),
    );
    store.setLineage({ head: id, ancestors, headBy: this.#device.computer.id, kept: lineage.kept }, changes);
    store.lookingOnly = false;
    this.#device.lastBackup = created;
    this.#saveDevice();
    this.#prune(folder);
  }

  // Keeps the newest two, so that a damaged newest one always has a forerunner, one for each of the last 7 days and of the last 4 weeks, every line of work and
  // every version kept after a choice. Only whole backups this plyst can read are ever removed.
  #prune(folder: string): void {
    const entries = this.#scan();
    const lineage = this.#open().lineage;
    const keep = new Set([...this.#tips(entries).map((tip) => tip.file)]);
    const pinned = new Set([...lineage.kept, ...entries.flatMap((entry) => entry.header?.kept ?? []), lineage.head]);
    const newestFirst = entries
      .filter((entry) => entry.header && !entry.problem)
      .sort((a, b) => b.header!.created.localeCompare(a.header!.created));
    const days = new Set<number>();
    const weeks = new Set<number>();
    for (const entry of newestFirst.filter((entry) => !pinned.has(entry.header!.id) || entry.header!.id === lineage.head).slice(0, 2)) keep.add(entry.file);
    for (const entry of newestFirst) {
      const age = this.#now() - Date.parse(entry.header!.created);
      const day = Math.floor(Date.parse(entry.header!.created) / DAY);
      const week = Math.floor((day + 3) / 7); // weeks start on Monday; day 0 was a Thursday
      if (pinned.has(entry.header!.id) || (age < 7 * DAY && !days.has(day)) || (age < 28 * DAY && !weeks.has(week))) keep.add(entry.file);
      days.add(day);
      weeks.add(week);
    }
    for (const entry of newestFirst) if (!keep.has(entry.file)) rmSync(join(folder, entry.file), { force: true });
    for (const file of readdirSync(folder)) {
      const path = join(folder, file);
      // Left by a kill during a backup. A day old, so never one still being written.
      if (file.endsWith(`${EXTENSION}.partial`) && this.#now() - statSync(path).mtimeMs > DAY) rmSync(path, { force: true });
    }
  }

  #ignore(entries: Entry[]): void {
    this.#device.ignored = unique([...this.#device.ignored, ...entries.map((entry) => `${entry.file}:${entry.size}`)]);
    this.#saveDevice();
  }

  // What the other version holds that this one does not, in the person's own names for things.
  #differences(entry: Entry): string[] {
    const key = `${entry.stamp}:${this.#open().changes}`;
    const known = this.#compared.get(key);
    if (known) return known;
    const copy = join(this.#dataDir, "compare.db");
    for (const end of ["", "-wal", "-shm"]) rmSync(copy + end, { force: true });
    writeFileSync(copy, readBackup(this.#pathOf(entry.file), entry.header!.lock ? this.#lock() : null).data);
    const other = Store.open(copy, this.#device.computer.id);
    let theirs: Map<string, Item>;
    try {
      theirs = new Map(other.list().map((item) => [item.id, item]));
    } finally {
      other.close();
      rmSync(copy, { force: true });
    }
    const label = (item: Item) => `${item.kind} “${String(item.fields.name ?? item.fields.title ?? "no name")}”`;
    const lines: string[] = [];
    for (const item of this.#open().list()) {
      const there = theirs.get(item.id);
      theirs.delete(item.id);
      if (!there) lines.push(`Only on this computer: ${label(item)}`);
      else if (!isDeepStrictEqual(item.fields, there.fields)) lines.push(`Changed: ${label(item)}`);
    }
    for (const item of theirs.values()) lines.push(`Only in the other version: ${label(item)}`);
    this.#compared.set(key, lines);
    return lines;
  }
}
