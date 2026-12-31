// The ads found so far and how far the search got. They can be read again from their sources, so
// they live in a file of their own, outside the person's data and its backups.
import { DatabaseSync } from "node:sqlite";
import { adKey, type Job } from "./job.ts";

/**
 * `stale`: no source has listed the ad for so long that it cannot be called open. `followed`: the
 * person follows its employer.
 */
export type Found = Job & { closed: boolean; stale?: boolean; followed?: boolean };

const STALE_MS = 30 * 24 * 60 * 60_000;

export class Cache {
  #db: DatabaseSync;

  #now: () => number;

  constructor(path: string, now: () => number = Date.now) {
    this.#now = now;
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS jobs (source TEXT NOT NULL, id TEXT NOT NULL, origin TEXT NOT NULL, data TEXT NOT NULL,
        closed INTEGER NOT NULL DEFAULT 0, seen INTEGER NOT NULL, PRIMARY KEY (source, id)) STRICT;
      CREATE INDEX IF NOT EXISTS jobs_origin ON jobs (origin);
      CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT`);
    this.#tellApart();
  }

  /**
   * Moves a file of the versions that saved every ad under its bare number to the keys of now. There
   * an ad could take the place of another employer's with the same number and keep what was read from
   * that one's words, so those are read again.
   */
  #tellApart(): void {
    const old = () => this.#db.prepare("PRAGMA user_version").get()!.user_version === 0;
    if (!old()) return;
    this.#db.function("ad_key", (source, id, url) => adKey({ source: String(source), id: String(id), url: String(url) }));
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      // The search and the list each open the file, and the other may have moved it while this one waited.
      if (old()) this.#db.exec(`
        UPDATE jobs SET id = ad_key(source, id, data ->> 'url'), data = json_remove(data, '$.reading') WHERE ad_key(source, id, data ->> 'url') <> id;
        -- The job file's ads of these two were saved under what their address calls them. The next search
        -- saves them under the number the employer's own list gives, so they would stand here twice.
        DELETE FROM jobs WHERE source IN ('recruitee', 'pinpoint') AND data ->> 'filed' = 1;
        PRAGMA user_version = 1`);
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  close(): void {
    this.#db.close();
  }

  /**
   * `origin` is the feed, or the question to a service, the ads came from. An ad that is not wanted
   * is not added, but one already saved takes its new title and place, so that it is judged on them.
   */
  save(origin: string, jobs: Job[], wanted: (job: Job) => boolean = () => true): void {
    if (!jobs.length) return;
    // A list without the ad's words keeps what was read from them before.
    const data = (next: string) => `CASE WHEN ${next} -> '$.reading' IS NULL AND jobs.data -> '$.reading' IS NOT NULL
      THEN json_set(${next}, '$.reading', json(jobs.data -> '$.reading')) ELSE ${next} END`;
    const put = this.#db.prepare(
      `INSERT INTO jobs (source, id, origin, data, seen) VALUES (?, ?, ?, ?, ?) ON CONFLICT (source, id) DO UPDATE SET origin = excluded.origin, data = ${data("excluded.data")}, seen = excluded.seen, closed = 0`,
    );
    const update = this.#db.prepare(`UPDATE jobs SET origin = ?1, data = ${data("?2")}, seen = ?3, closed = 0 WHERE source = ?4 AND id = ?5`);
    const at = this.#now();
    this.#db.exec("BEGIN");
    try {
      for (const job of jobs) {
        if (wanted(job)) put.run(job.source, adKey(job), origin, JSON.stringify(job), at);
        else update.run(origin, JSON.stringify(job), at, job.source, adKey(job));
      }
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  /**
   * Marks closed the ads of this origin that a complete answer no longer holds; `seen` are the keys of
   * those it holds. `within` limits this to the ads that answer could have held.
   */
  closeMissing(origin: string, seen: Set<string>, within: (job: Job) => boolean = () => true): void {
    const close = this.#db.prepare("UPDATE jobs SET closed = 1 WHERE source = ? AND id = ?");
    for (const row of this.#db.prepare("SELECT source, id, data FROM jobs WHERE origin = ? AND closed = 0").all(origin)) {
      if (!seen.has(row.id as string) && within(JSON.parse(row.data as string) as Job)) close.run(row.source as string, row.id as string);
    }
  }

  /**
   * Marks closed the ads of this system that the job file listed before and no longer does; `listed`
   * are the keys of those it lists. `within` says which ads this look at the file could have held.
   */
  closeUnlisted(source: string, listed: Set<string>, within: (job: Job, origin: string) => boolean): void {
    const close = this.#db.prepare("UPDATE jobs SET closed = 1 WHERE source = ? AND id = ?");
    for (const row of this.#db.prepare("SELECT id, origin, data FROM jobs WHERE source = ? AND closed = 0").all(source)) {
      if (!listed.has(row.id as string) && within(JSON.parse(row.data as string) as Job, row.origin as string)) close.run(source, row.id as string);
    }
  }

  /** The origins of the open ads that are wanted. */
  openOrigins(wanted: (job: Job) => boolean): Set<string> {
    const found = new Set<string>();
    for (const row of this.#db.prepare("SELECT origin, data FROM jobs WHERE closed = 0").all()) {
      if (!found.has(row.origin as string) && wanted(JSON.parse(row.data as string) as Job)) found.add(row.origin as string);
    }
    return found;
  }

  /** Marks one ad closed, as when its page is gone. */
  closeAd(job: Job): void {
    this.#db.prepare("UPDATE jobs SET closed = 1 WHERE source = ? AND id = ?").run(job.source, adKey(job));
  }

  /** The keys of this origin's ads whose words were read by these rules. */
  readKeys(origin: string, rules: number): Set<string> {
    const rows = this.#db.prepare("SELECT id FROM jobs WHERE origin = ? AND data ->> '$.reading.v' = ?").all(origin, rules);
    return new Set(rows.map((row) => row.id as string));
  }

  /** The saved ad at this address, and where it was found. */
  at(url: string): { origin: string; job: Job } | undefined {
    const row = this.#db.prepare("SELECT origin, data FROM jobs WHERE data ->> 'url' = ? LIMIT 1").get(url);
    return row ? { origin: row.origin as string, job: JSON.parse(row.data as string) as Job } : undefined;
  }

  /** `follows`: the origins of the employers the person follows now. */
  all(follows: ReadonlySet<string> = new Set()): Found[] {
    const old = this.#now() - STALE_MS;
    return this.#db.prepare("SELECT origin, data, closed, seen FROM jobs").all()
      .map((row) => ({
        ...(JSON.parse(row.data as string) as Job), closed: row.closed === 1, stale: (row.seen as number) < old, followed: follows.has(row.origin as string),
      }));
  }

  get<T>(key: string): T | undefined {
    const row = this.#db.prepare("SELECT value FROM state WHERE key = ?").get(key);
    return row ? (JSON.parse(row.value as string) as T) : undefined;
  }

  set(key: string, value: unknown): void {
    this.#db.prepare("INSERT INTO state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, JSON.stringify(value));
  }
}
