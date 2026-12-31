// This computer's job search: its data file, the backup folder it shares with other computers, and
// which of them is working. One computer works at a time.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  deriveLock, EXTENSION, FORMAT, type Header, isWhole, lookAtBackup, type Lock, type Problem, readBackup, writeBackup,
} from "./backup-file.ts";
import { DamagedError, type Item, type Value, NewerError, SCHEMA, Store } from "./store.ts";
import { changeLine, type Change } from "../shared/backup-words.ts";
import { readSettings, withChanges } from "../shared/settings.ts";
import { en } from "../shared/i18n/en.ts";
import { words } from "../shared/i18n/index.ts";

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
  // The salt of the password that new backups are locked with.
  lock: string | null;
  // Every backup key this computer was given, by its salt, so that changing the password here or
  // elsewhere never loses the way into a backup.
  keys: Record<string, string>;
  lastBackup: string | null;
  // The backup being written, so that one finished just before a crash is known as our own.
  writing: string | null;
  // Files the person chose to go on without while they cannot be read, as "name:size".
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
  // Files in the folder that the password in use does not lock.
  notLocked: string[];
  counts: Record<string, number>;
  backups: BackupInfo[];
  // Who works, while this computer only looks.
  activeComputer: string | null;
  // `differences` is `changes` in English; the window says `changes` in its own language.
  choices: (BackupInfo & { changes: Change[]; differences: string[] })[];
  lastGood: BackupInfo | null;
};

const english = words("en", String);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MOST_ANCESTORS = 5000;

const keptIds = (...kept: (Record<string, string[]> | undefined)[]) => new Set(kept.flatMap((one) => Object.keys(one ?? {})));

// The ids of the versions passed over, with those they had passed over themselves. One that is in this
// data's own history is an ordinary older backup of it, which keeps all later deletions.
const passed = (tips: { header: Header | null }[], history: (string | null)[]) => {
  const own = new Set(history);
  return tips.flatMap((tip) => [tip.header!.id, ...Object.keys(tip.header!.kept).filter((id) => !own.has(id))]);
};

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
  #compared = new Map<string, Change[]>();

  constructor(options: { dataDir: string; computerName: string; vault: Vault; now?: () => number }) {
    this.#dataDir = options.dataDir;
    this.#vault = options.vault;
    this.#now = options.now ?? Date.now;
    mkdirSync(this.#dataDir, { recursive: true });
    const fresh: Device = { computer: { id: randomUUID(), name: options.computerName }, folder: null, lock: null, keys: {}, lastBackup: null, writing: null, ignored: [] };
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
    // A folder on another Windows drive has no relative path, so it comes back absolute.
    if (!isAbsolute(inside) && inside.split(sep)[0] !== "..") {
      throw new Error(en["error.outsideData"]);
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
    const kept = keptIds(lineage?.kept, ...entries.map((entry) => entry.header?.kept));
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
      folderMissing: Boolean(this.#device.folder && !this.#list(this.#device.folder)),
      lastBackup: this.#device.lastBackup,
      lockOn: this.#device.lock !== null,
      notLocked: this.#device.lock ? this.#notLocked(entries) : [],
      counts: this.#store?.counts() ?? {},
      backups: newestFirst.map(info),
      activeComputer: mode === "looking" ? (entries.find((entry) => entry.header?.computer.id === headBy)?.header?.computer.name ?? null) : null,
      choices: mode === "choose" ? news.map((entry) => {
        const changes = this.#differences(entry);
        return { ...info(entry), changes, differences: changes.map((change) => changeLine(english, change)) };
      }) : [],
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
    if (!this.#device.folder) throw new Error(en["error.pickFolder"]);
    this.#write();
  }

  continueHere(): void {
    this.#require("looking");
    this.#write();
  }

  // Goes on from one backup: the choice between two versions, and going back to an older one.
  continueWith(file: string, password?: string): void {
    if (this.#dataProblem === "newer-data") throw new Error(en["error.updateFirst"]);
    const entry = this.#scan().find((candidate) => candidate.file === file);
    if (entry?.problem === "newer") throw new Error(en["error.updateFirst"]);
    if (!entry?.header || !this.#good(entry)) throw new Error(en["error.notOpened"]);
    const header = entry.header;
    // Fails on a wrong password before anything here changes.
    const lock = header.lock ? this.#lockFor(header, password) : null;
    if (lock) readBackup(this.#pathOf(file), lock);
    this.setAside();
    const mode = this.look();
    if (mode === "update") throw new Error(en["error.updateFirst"]);
    if (lock) this.#keep(lock);
    if (this.#tips(this.#scan()).some((tip) => this.#needsPassword(tip))) throw new Error(en["error.typeNewest"]);
    // What is on this computer goes into the folder before it is replaced.
    if (this.#unsaved()) this.#write();
    const before = this.#open().lineage;
    const entries = this.#scan();
    const others = this.#tips(entries).filter((tip) => tip.header && tip.header.id !== header.id && tip.header.id !== before.head);
    const readable = others.filter((tip) => this.#good(tip));
    // Past a damaged newest file, a backup this data already grew from brings nothing back, and
    // loading it would take the newer work off this computer.
    const held = header.id === before.head || (mode === "unreadable" && before.ancestors.includes(header.id));
    if (!held) this.#load(entry, true);
    const head = held ? before.head : header.id;
    const ancestors = unique([
      ...header.ancestors, before.head, ...before.ancestors,
      ...readable.flatMap((tip) => [tip.header!.id, ...tip.header!.ancestors]),
    ]).filter((id) => id !== head);
    const replaced = !held && before.head && !header.ancestors.includes(before.head) ? before.head : null;
    const aside = unique([replaced, ...passed(readable, [before.head, ...before.ancestors, ...header.ancestors])]);
    this.#open().setLineage({
      head,
      ancestors,
      headBy: this.#device.computer.id,
      kept: this.#setAsideNow(aside, head, header.kept, before.kept),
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
      kept: this.#setAsideNow(passed(others, [lineage.head, ...lineage.ancestors]), lineage.head, lineage.kept),
    });
    this.#write();
  }

  // The versions passed over, after a choice that left `head` in use. One passed over earlier keeps the
  // deletions noted then, so that all made since still apply to it. A choice can bring a noted record
  // back, and its note is then dropped: deleting it again is newer than the pass.
  #setAsideNow(ids: string[], head: string | null, ...earlier: Record<string, string[]>[]): Record<string, string[]> {
    const deleted = this.#open().deletedIds();
    const still = new Set(deleted);
    const noted = Object.assign(Object.fromEntries(ids.map((id) => [id, deleted])), ...earlier) as Record<string, string[]>;
    if (head) delete noted[head];
    return Object.fromEntries(Object.entries(noted).map(([id, gone]) => [id, gone.filter((record) => still.has(record))]));
  }

  deleteKept(file: string): void {
    const backup = this.view().backups.find((candidate) => candidate.file === file);
    if (!backup?.kept) throw new Error(en["error.onlyKept"]);
    rmSync(this.#pathOf(file));
  }

  unlock(password: string): void {
    const locked = this.#tips(this.#scan()).find((tip) => this.#needsPassword(tip));
    if (!locked) throw new Error(en["error.noWaiting"]);
    const lock = deriveLock(password, locked.header!.lock!.salt);
    readBackup(this.#pathOf(locked.file), lock);
    this.#keep(lock);
    // The lock is on at once; a new password for this very data replaces the one in use.
    if (!this.#device.lock || locked.header!.id === this.#store?.lineage.head) this.#use(lock.salt);
    this.look();
  }

  // Locks, or with null stops locking. Turning it on also locks the backups already in the folder.
  setPassword(password: string | null): void {
    this.#require("active");
    if (password === null) {
      this.#use(null);
      if (this.#device.folder) this.#write();
      return;
    }
    if (password.length < 8) throw new Error(en["error.short"]);
    const lock = deriveLock(password);
    // Kept and in use first: a file that cannot be rewritten then leaves the lock on, not half
    // forgotten.
    this.#keep(lock);
    this.#use(lock.salt);
    // A half-written file left by a kill is not locked.
    for (const file of (this.#device.folder && this.#list(this.#device.folder)) || []) {
      if (file.endsWith(`${EXTENSION}.partial`)) this.#discard(join(this.#device.folder!, file));
    }
    for (const entry of this.#scan()) {
      if (!entry.header || !this.#good(entry)) continue;
      const held = entry.header.lock && this.#keyFor(entry.header.lock.salt);
      if (entry.header.lock && !held) continue;
      // One file a sync program holds must not leave the others unlocked. The screen lists what
      // stayed behind.
      try {
        const { data } = readBackup(this.#pathOf(entry.file), held);
        const { id, schema, ancestors, computer, created, deleted, kept } = entry.header;
        writeBackup(this.#pathOf(entry.file), data, { id, schema, ancestors, computer, created, deleted, kept }, lock);
      } catch {
        continue;
      }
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
      if (!(error instanceof NewerError || error instanceof DamagedError)) {
        throw new Error(en["error.notNow"], { cause: error });
      }
      this.#dataProblem = error instanceof NewerError ? "newer-data" : "damaged-data";
    }
  }

  #open(): Store {
    if (!this.#store && !this.#dataProblem) this.#openStore();
    if (!this.#store) throw new Error(en["error.noData"]);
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
    if (this.look() !== mode) throw new Error(en["error.changed"]);
  }

  #pathOf(file: string): string {
    if (!this.#device.folder || basename(file) !== file || !file.endsWith(EXTENSION)) throw new Error(en["error.noBackup"]);
    return join(this.#device.folder, file);
  }

  #scan(): Entry[] {
    const folder = this.#device.folder;
    const files = folder && this.#list(folder);
    if (!folder || !files) return [];
    const entries: Entry[] = [];
    for (const file of files) {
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

  // Null when the folder is not there or may not be read.
  #list(folder: string): string[] | null {
    try {
      return readdirSync(folder);
    } catch {
      return null;
    }
  }

  // Passed over by the person, and still not readable.
  #passedOver(entry: Entry): boolean {
    return this.#device.ignored.includes(`${entry.file}:${entry.size}`) && !this.#good(entry);
  }

  #good(entry: Entry): boolean {
    if (entry.problem) return false;
    let whole = this.#whole.get(entry.stamp);
    if (whole === undefined) {
      try {
        whole = isWhole(this.#pathOf(entry.file));
      } catch {
        // The file could not be read this time, which says nothing about what it holds.
        return false;
      }
      this.#whole.set(entry.stamp, whole);
    }
    return whole;
  }

  // The backups no other one grew from: the newest of each line of work.
  #tips(entries: Entry[]): Entry[] {
    const grownFrom = new Set(entries.flatMap((entry) => entry.header?.ancestors ?? []));
    return entries.filter((entry) => !(entry.header && grownFrom.has(entry.header.id)) && !this.#passedOver(entry));
  }

  #hasData(): boolean {
    return !this.#open().empty;
  }

  #unsaved(): boolean {
    const store = this.#open();
    return store.lineage.head === null ? this.#hasData() : store.changes > store.savedChanges;
  }

  #changed(): boolean {
    return this.look() === "active" && this.#device.folder !== null && this.#list(this.#device.folder) !== null && this.#unsaved();
  }

  #needsPassword(entry: Entry): boolean {
    return Boolean(entry.header?.lock && !this.#keyFor(entry.header.lock.salt));
  }

  #notLocked(entries: Entry[]): string[] {
    const files = entries.filter((entry) => entry.header?.lock?.salt !== this.#device.lock).map((entry) => entry.file);
    const folder = this.#device.folder;
    for (const file of (folder && this.#list(folder)) || []) {
      if (!file.endsWith(`${EXTENSION}.partial`)) continue;
      try {
        if (lookAtBackup(join(folder!, file)).header?.lock?.salt !== this.#device.lock) files.push(file);
      } catch {
        // Gone, or not a file: there is nothing to read in it.
      }
    }
    return files.sort();
  }

  #situation(): { mode: Mode; entries: Entry[]; news: Entry[] } {
    const entries = this.#scan();
    const answer = (mode: Mode, news: Entry[] = []) => ({ mode, entries, news });
    if (this.#dataProblem) return answer(this.#dataProblem);
    const store = this.#open();
    let lineage = store.lineage;
    const me = this.#device.computer.id;

    const own = entries.find((entry) => entry.header?.id === this.#device.writing && this.#good(entry));
    if (own?.header) {
      const noted = () => lineage.head === own.header!.id || lineage.ancestors.includes(own.header!.id);
      if (!noted() && this.#hasData()) {
        lineage = { head: own.header.id, ancestors: own.header.ancestors, headBy: me, kept: own.header.kept };
        store.setLineage(lineage);
      }
      // Once noted it must be forgotten, or a later, empty data file would take it for its own.
      if (noted()) {
        this.#device.writing = null;
        this.#saveDevice();
      }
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
    this.#load(only, false);
    return { mode: only.header!.computer.id === me ? "active" : "looking", entries, news: [] };
  }

  // A key the system can no longer open, as after copying the settings to another computer, is
  // no key: the password is asked again.
  #keyFor(salt: string): Lock | null {
    const stored = this.#device.keys[salt];
    if (!stored) return null;
    try {
      return { salt, key: this.#vault.reveal(stored) };
    } catch {
      return null;
    }
  }

  // Never null while the lock is on, so that no backup is written unlocked by mistake.
  #writingLock(): Lock | null {
    if (!this.#device.lock) return null;
    const lock = this.#keyFor(this.#device.lock);
    if (!lock) throw new Error(en["error.keyGone"]);
    return lock;
  }

  #keep(lock: Lock): void {
    this.#device.keys[lock.salt] = this.#vault.protect(lock.key);
    this.#saveDevice();
  }

  #use(salt: string | null): void {
    this.#device.lock = salt;
    this.#saveDevice();
  }

  #lockFor(header: Header, password: string | undefined): Lock {
    const held = this.#keyFor(header.lock!.salt);
    if (held) return held;
    if (!password) throw new Error(en["error.isLocked"]);
    return deriveLock(password, header.lock!.salt);
  }

  // Puts a backup's data in place of this computer's. The data file is swapped in one rename. A
  // version the person picked comes whole; one taken in by itself leaves the settings changed here.
  // A computer with no history of its own has no version to give up, so it keeps the themes made on
  // it either way. Where a backup has no settings, none are taken away.
  #load(entry: Entry, picked: boolean): void {
    const header = entry.header!;
    const { data } = readBackup(this.#pathOf(entry.file), header.lock ? this.#keyFor(header.lock.salt) : null);
    const incoming = join(this.#dataDir, "incoming.db");
    for (const end of ["", "-wal", "-shm"]) rmSync(incoming + end, { force: true });
    writeFileSync(incoming, data);
    const current = this.#open();
    const before = current.lineage;
    // Going back to an older version keeps the deletions made in those that grew from it. Picking
    // between two versions takes the picked one whole. One that was not picked stays out of this, and
    // opening it brings back only what was already deleted when it was passed over.
    const older = before.head === header.id || before.ancestors.includes(header.id);
    const scanned = this.#scan();
    // A computer with no history of its own goes by the newest of each line of work.
    const aside: Record<string, string[]> = before.head
      ? before.kept
      : Object.assign({}, ...this.#tips(scanned).map((tip) => tip.header?.kept));
    const spared = new Set(aside[header.id]);
    const grown = scanned
      .flatMap((other) => other.header ?? [])
      .filter((other) => !Object.hasOwn(aside, other.id) && other.ancestors.includes(header.id));
    // Data that grew from the opened backup knows which deletions are its own. Otherwise the backups
    // that grew from it have to tell.
    const deleted = (older ? current.deletedIds() : grown.flatMap((other) => other.deleted)).filter((id) => !spared.has(id));
    const mine = current.settings;
    const changedFrom = current.settingsBefore;
    const next = Store.open(incoming, this.#device.computer.id);
    try {
      const theirs = next.settings;
      const fresh = before.head === null;
      if (picked && !fresh) next.carrySettings(undefined);
      // With nothing noted, or no history to count from, what was set here counts as changed from the defaults.
      else if (theirs === undefined) next.carrySettings(mine, fresh ? null : changedFrom ?? null);
      else if (changedFrom !== undefined || fresh) {
        const since = readSettings(changedFrom === undefined ? mine : changedFrom);
        const backup = readSettings(theirs);
        // Without history no backup ever held the themes made here, so their absence is no deletion.
        const joined = withChanges(since, readSettings(mine), fresh ? { ...backup, own: [...backup.own, ...since.own] } : backup);
        // Theirs is now what the changes here are counted from.
        next.carrySettings(joined, isDeepStrictEqual(joined, backup) ? undefined : theirs);
      } else next.carrySettings(undefined);
      next.setLineage({ head: header.id, ancestors: header.ancestors, headBy: header.computer.id, kept: header.kept }, next.changes);
      next.applyDeletions(deleted);
    } finally {
      next.close();
    }
    current.close();
    this.#store = null;
    try {
      renameSync(incoming, this.#databasePath);
    } catch (error) {
      this.#openStore();
      throw error;
    }
    // The lock follows the other computer: on at once, off only when it came after our version.
    // Going back to an older version leaves the password in use as it is.
    if (header.lock) {
      if (!older) this.#use(header.lock.salt);
    } else if (before.head && header.ancestors.includes(before.head)) this.#use(null);
    this.#openStore();
  }

  #write(): void {
    const folder = this.#device.folder;
    if (!folder) return;
    if (!this.#list(folder)) throw new Error(en["error.folderGone"]);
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
      this.#writingLock(),
    );
    store.setLineage({ head: id, ancestors, headBy: this.#device.computer.id, kept: lineage.kept }, changes);
    store.lookingOnly = false;
    store.carrySettings(undefined);
    this.#device.writing = null;
    this.#device.lastBackup = created;
    this.#saveDevice();
    this.#prune(folder);
  }

  // Keeps the newest two, so that a damaged newest one always has a forerunner, one for each of the last 7 days and of the last 4 weeks, every line of work and
  // every version kept after a choice. Only backups with a sound header and the full length, from a
  // plyst no newer than this one, are ever removed.
  #prune(folder: string): void {
    const entries = this.#scan();
    const lineage = this.#open().lineage;
    const keep = new Set([...this.#tips(entries).map((tip) => tip.file)]);
    const pinned = new Set<string | null>([...keptIds(lineage.kept, ...entries.map((entry) => entry.header?.kept)), lineage.head]);
    const newestFirst = entries
      .filter((entry) => entry.header && !entry.problem && !this.#passedOver(entry))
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
    for (const entry of newestFirst) if (!keep.has(entry.file)) this.#discard(join(folder, entry.file));
    for (const file of this.#list(folder) ?? []) {
      const path = join(folder, file);
      // Left by a kill during a backup. A day old, so never one still being written.
      if (!file.endsWith(`${EXTENSION}.partial`)) continue;
      const written = statSync(path, { throwIfNoEntry: false })?.mtimeMs;
      if (written !== undefined && this.#now() - written > DAY) this.#discard(path);
    }
  }

  // Tidying never fails a backup: a file that cannot be removed now is tried again next time.
  #discard(path: string): void {
    try {
      rmSync(path, { force: true });
    } catch {
      return;
    }
  }

  #ignore(entries: Entry[]): void {
    this.#device.ignored = unique([...this.#device.ignored, ...entries.map((entry) => `${entry.file}:${entry.size}`)]);
    this.#saveDevice();
  }

  // What the other version holds that this one does not, in the person's own names for things.
  #differences(entry: Entry): Change[] {
    const mine = this.#open().settings;
    const key = `${entry.stamp}:${this.#open().changes}:${JSON.stringify(mine)}`;
    const known = this.#compared.get(key);
    if (known) return known;
    const copy = join(this.#dataDir, "compare.db");
    for (const end of ["", "-wal", "-shm"]) rmSync(copy + end, { force: true });
    writeFileSync(copy, readBackup(this.#pathOf(entry.file), entry.header!.lock ? this.#keyFor(entry.header!.lock.salt) : null).data);
    const other = Store.open(copy, this.#device.computer.id);
    let theirs: Map<string, Item>;
    let settings: Value | undefined;
    try {
      theirs = new Map(other.list().map((item) => [item.id, item]));
      settings = other.settings;
    } finally {
      other.close();
      rmSync(copy, { force: true });
    }
    const change = (what: "here" | "changed" | "there", item: Item): Change => {
      const name = item.fields.name ?? item.fields.title;
      return { what, kind: item.kind, name: name === undefined || name === null ? null : String(name) };
    };
    const lines: Change[] = [];
    for (const item of this.#open().list()) {
      const there = theirs.get(item.id);
      theirs.delete(item.id);
      if (!there) lines.push(change("here", item));
      else if (!isDeepStrictEqual(item.fields, there.fields)) lines.push(change("changed", item));
    }
    for (const item of theirs.values()) lines.push(change("there", item));
    if (!isDeepStrictEqual(mine, settings)) lines.push({ what: "settings" });
    this.#compared.set(key, lines);
    return lines;
  }
}
