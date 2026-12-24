// The ads found so far and how far the search got. They can be read again from their sources, so
// they live in a file of their own, outside the person's data and its backups.
import { DatabaseSync } from "node:sqlite";
import type { Job } from "./job.ts";

export type Found = Job & { closed: boolean };

export class Cache {
  #db: DatabaseSync;

  constructor(path: string) {
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS jobs (source TEXT NOT NULL, id TEXT NOT NULL, origin TEXT NOT NULL, data TEXT NOT NULL,
        closed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (source, id)) STRICT;
      CREATE INDEX IF NOT EXISTS jobs_origin ON jobs (origin);
      CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT`);
  }

  close(): void {
    this.#db.close();
  }

  /** `origin` is the feed or the service the ads came from. */
  save(origin: string, jobs: Job[]): void {
    if (!jobs.length) return;
    const put = this.#db.prepare(
      "INSERT INTO jobs (source, id, origin, data) VALUES (?, ?, ?, ?) ON CONFLICT (source, id) DO UPDATE SET origin = excluded.origin, data = excluded.data, closed = 0",
    );
    this.#db.exec("BEGIN");
    try {
      for (const job of jobs) put.run(job.source, job.id, origin, JSON.stringify(job));
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  /**
   * Marks closed the ads of this origin that a complete answer no longer holds. `within` limits this
   * to the ads that answer could have held.
   */
  closeMissing(origin: string, seen: Set<string>, within: (job: Job) => boolean = () => true): void {
    const close = this.#db.prepare("UPDATE jobs SET closed = 1 WHERE source = ? AND id = ?");
    for (const row of this.#db.prepare("SELECT source, id, data FROM jobs WHERE origin = ? AND closed = 0").all(origin)) {
      if (!seen.has(row.id as string) && within(JSON.parse(row.data as string) as Job)) close.run(row.source as string, row.id as string);
    }
  }

  all(): Found[] {
    return this.#db.prepare("SELECT data, closed FROM jobs").all().map((row) => ({ ...(JSON.parse(row.data as string) as Job), closed: row.closed === 1 }));
  }

  get<T>(key: string): T | undefined {
    const row = this.#db.prepare("SELECT value FROM state WHERE key = ?").get(key);
    return row ? (JSON.parse(row.value as string) as T) : undefined;
  }

  set(key: string, value: unknown): void {
    this.#db.prepare("INSERT INTO state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, JSON.stringify(value));
  }
}
