// The open daily job file of ats-scrapers, one Parquet file for each employer system. Only the parts
// a search needs are downloaded, with range requests, and nothing about the search is sent with them.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import { type AsyncBuffer, type FileMetaData, parquetMetadataAsync, parquetReadObjects } from "hyparquet";
import type { Choice } from "../shared/search.ts";
import { wantedOf } from "../shared/search.ts";
import { titleMatcher } from "../shared/titles.ts";
import type { Net } from "./net.ts";

export const JOB_FILE = "https://storage.stapply.ai/jobs/v1";

/**
 * `words`: where an ad's words come from. "live" is plyst's own reader of the employer's system,
 * "page" the ad's own page, and "file" the job file, where the system's pages carry no words a
 * program can read or must not be asked that often.
 */
export type Filed = { id: string; dataset: string; name: string; words: "live" | "page" | "file" };

const filed = (words: Filed["words"], ...named: [id: string, name: string, dataset?: string][]): Filed[] =>
  named.map(([id, name, dataset]) => ({ id, name, dataset: dataset ?? id, words }));

// Only systems whose rules were read. SmartRecruiters, Tesla, Avature and HERP shut programs out, the
// file's copy of arbeitsagentur.de is one its terms forbid, and plyst asks EURES itself.
export const FILED: Filed[] = [
  ...filed("live",
    ["greenhouse", "Greenhouse"], ["lever", "Lever"], ["ashby", "Ashby"], ["workable", "Workable"], ["recruitee", "Recruitee"],
    ["personio", "Personio"], ["teamtailor", "Teamtailor"], ["manatal", "Manatal"], ["successfactors", "SuccessFactors"],
    ["gupy", "Gupy"], ["zoho", "Zoho Recruit", "zoho_recruit"], ["bamboohr", "BambooHR"], ["breezy", "Breezy"], ["jazzhr", "JazzHR"],
    ["pinpoint", "Pinpoint"], ["keka", "Keka"], ["beisen", "Beisen"], ["comeet", "Comeet"]),
  // Phenom's list is paged through for every employer, so the few fitting ads are read one by one.
  ...filed("page",
    ["phenom", "Phenom"], ["softgarden", "softgarden"], ["join_com", "join.com"], ["bite", "b-ite"], ["rexx", "rexx systems"],
    ["dvinci", "d.vinci"], ["coveto", "coveto"], ["concludis", "concludis"], ["onlyfy", "onlyfy"], ["eightfold", "Eightfold"]),
  ...filed("file", ["workday", "Workday"], ["oracle", "Oracle Recruiting"], ["cornerstone", "Cornerstone"], ["amazon", "Amazon"]),
];

export const filedSystem = (id: string) => FILED.find((one) => one.id === id);

/** One ad of the file whose title fits. */
export type Hit = {
  system: Filed;
  /** The system's own number of the ad, as the file holds it. */
  atsId: string;
  url: string;
  title: string;
  company: string;
  location: string;
  country: string | null;
  remote: boolean;
  workplace: string | null;
  posted: string | null;
  /** Where its words stand in the file. */
  row: number;
};

export type Findings = {
  hits: Hit[];
  /** The systems whose whole file was looked through; the others are read as without the file. */
  read: Set<string>;
  /** The words of these ads as the file holds them, by their address. */
  words(hits: Hit[]): Promise<Map<string, string>>;
};

/** The file holds an ad's words as Markdown, with one line for each paragraph and point. */
const unmarked = (words: string) =>
  words
    .replace(/^[ \t]*(?:[*+-][ \t]+|#{1,6}[ \t]+)/gm, (mark) => (mark.includes("#") ? "" : "• "))
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/\*\*|__/g, "")
    .replace(/\\([\\`*_{}[\]()#+\-.!&<>|~])/g, "$1");

const DAY = 24 * 60 * 60_000;
const OLD = 3 * DAY;
const AT_ONCE = 8;
// The files are compressed with Zstandard, which node can unpack itself.
const compressors = { ZSTD: (input: Uint8Array) => new Uint8Array(zstdDecompressSync(input)) };

type Listed = { parquet: string; parquet_sha256?: string; parquet_size_bytes: number };
type Manifest = { updated_at?: string; generated_at?: string; stale_sources?: Record<string, string>; by_ats: Record<string, Listed> };

/** Lets only so many requests run at once. */
function slots(most: number) {
  let free = most;
  const waiting: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (free) free--;
    else await new Promise<void>((go) => waiting.push(go));
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };
}

export class JobFile {
  #folder: string;
  #net: Net;
  #now: () => number;
  #slot = slots(AT_ONCE);

  /** `folder` keeps the downloaded parts. */
  constructor(folder: string, net: Net, now: () => number = Date.now) {
    this.#folder = folder;
    this.#net = net;
    this.#now = now;
  }

  /**
   * The ads of the chosen countries whose title fits, or null when the file is missing or older than
   * three days. `over` ends the looking early.
   */
  async find(choice: Choice, over: () => unknown = () => false): Promise<Findings | null> {
    let manifest: Manifest;
    try {
      const reply = await this.#net.get(`${JOB_FILE}/manifest.json`);
      if (reply.status !== 200) return null;
      manifest = JSON.parse(reply.body) as Manifest;
      if (!(this.#now() - Date.parse(manifest.updated_at ?? manifest.generated_at ?? "") <= OLD)) return null;
      if (!manifest.by_ats) return null;
    } catch {
      return null;
    }
    this.#clean(manifest);

    const fits = titleMatcher(wantedOf(choice));
    const near = new Set([...(choice.onSite || choice.hybrid ? choice.countries : []), ...(choice.remote ? choice.remoteFrom : [])]);
    const hits: Hit[] = [];
    const read = new Set<string>();
    const opened = new Map<string, { file: AsyncBuffer; metadata: FileMetaData }>();

    await Promise.all(FILED.map(async (system) => {
      const listed = manifest.by_ats[system.dataset];
      const stale = manifest.stale_sources?.[system.dataset];
      if (!listed || (stale && this.#now() - Date.parse(stale) > OLD) || over()) return;
      try {
        const file = this.#buffer(system.dataset, listed);
        const metadata = await parquetMetadataAsync(file);
        opened.set(system.id, { file, metadata });
        const has = new Set(metadata.schema.map((element) => element.name));
        const rows = async (columns: string[], rowStart: number, rowEnd: number) =>
          (await parquetReadObjects({
            file, metadata, compressors, rowStart, rowEnd, useOffsetIndex: true, columns: columns.filter((column) => has.has(column)),
          })) as Record<string, unknown>[];
        let at = 0;
        for (const group of metadata.row_groups) {
          const start = at;
          at += Number(group.num_rows);
          if (over()) return;
          // A remote ad may name no country and still take people from a chosen one.
          const where = await rows(choice.remote ? ["country_iso", "is_remote"] : ["country_iso"], start, at);
          const there = where.flatMap((row, index) =>
            (row.country_iso ? near.has(row.country_iso as string) : row.is_remote === true) ? [index] : []);
          if (!there.length) continue;
          // The whole group's titles, so that any other search the same day needs no new part for them.
          const titles = await rows(["title"], start, at);
          const title = (index: number) => String(titles[index]?.title ?? "");
          const wanted = there.filter((index) => fits(title(index)));
          if (!wanted.length) continue;
          const rest = await rows(["url", "company", "ats_id", "location", "posted_at", "is_remote", "workplace_type"],
            start + wanted[0]!, start + wanted.at(-1)! + 1);
          for (const index of wanted) {
            const row = rest[index - wanted[0]!]!;
            const text = (column: string) => (typeof row[column] === "string" ? row[column] : "");
            hits.push({
              system, atsId: text("ats_id"), url: text("url"), title: title(index), company: text("company"), location: text("location"),
              country: (where[index]!.country_iso as string | null) ?? null, remote: row.is_remote === true,
              workplace: text("workplace_type") || null, posted: text("posted_at") || null, row: start + index,
            });
          }
        }
        read.add(system.id);
      } catch {
        // This system is then read from its employers, as without the file.
      }
    }));
    // Not one file could be had, so there is nothing to go by.
    if (!read.size && !hits.length && !over()) return null;

    const words = async (wanted: Hit[]) => {
      const found = new Map<string, string>();
      for (const [system, ads] of Map.groupBy(wanted, (hit) => hit.system)) {
        const from = opened.get(system.id);
        if (!from) continue;
        // One read for the ads of one row group, whose words may share a single large part.
        let end = 0;
        for (const group of from.metadata.row_groups) {
          const start = end;
          end += Number(group.num_rows);
          const here = ads.filter((hit) => hit.row >= start && hit.row < end).sort((a, b) => a.row - b.row);
          if (!here.length) continue;
          try {
            const first = here[0]!.row;
            const rows = (await parquetReadObjects({
              ...from, compressors, columns: ["description"], rowStart: first, rowEnd: here.at(-1)!.row + 1, useOffsetIndex: true,
            })) as { description?: unknown }[];
            for (const hit of here) {
              const text = rows[hit.row - first]?.description;
              if (typeof text === "string" && text) found.set(hit.url, unmarked(text));
            }
          } catch {
            // Words that cannot be had now are asked for again by the next search.
          }
        }
      }
      return found;
    };
    return { hits, read, words };
  }

  /** The part of the folder that holds one version of one file. */
  #version(listed: Listed): string {
    return (listed.parquet_sha256 ?? String(listed.parquet_size_bytes)).slice(0, 16).replace(/\W/g, "");
  }

  /** A part is kept until its file changes, or until no search has used it for a day. */
  #clean(manifest: Manifest): void {
    const entries = (folder: string) => {
      try {
        return readdirSync(folder);
      } catch {
        return [];
      }
    };
    for (const dataset of entries(this.#folder)) {
      const listed = manifest.by_ats[dataset];
      for (const version of entries(join(this.#folder, dataset))) {
        const folder = join(this.#folder, dataset, version);
        if (!listed || version !== this.#version(listed)) rmSync(folder, { recursive: true, force: true });
        else {
          for (const part of entries(folder)) {
            if (this.#now() - statSync(join(folder, part)).mtimeMs > DAY) rmSync(join(folder, part), { force: true });
          }
        }
      }
    }
  }

  #buffer(dataset: string, listed: Listed): AsyncBuffer {
    const size = listed.parquet_size_bytes;
    const folder = join(this.#folder, dataset, this.#version(listed));
    const asked = new Map<string, Promise<ArrayBuffer>>();
    const part = async (start: number, end: number): Promise<ArrayBuffer> => {
      const path = join(folder, `${start}-${end}`);
      try {
        const kept = readFileSync(path);
        const now = new Date(this.#now());
        utimesSync(path, now, now);
        return kept.buffer.slice(kept.byteOffset, kept.byteOffset + kept.byteLength) as ArrayBuffer;
      } catch {
        // Not kept yet.
      }
      const reply = await this.#slot(() => this.#net.get(listed.parquet, {
        binary: true, timeoutMs: 120_000, headers: { range: `bytes=${start}-${end - 1}`, "accept-encoding": "identity" },
      }));
      // Another total means the file was rebuilt since the list of files was read.
      if (reply.status !== 206 || !reply.data || reply.data.byteLength !== end - start || !reply.headers["content-range"]?.endsWith(`/${size}`)) {
        throw new Error("The job file could not be read.");
      }
      const data = reply.data.buffer.slice(reply.data.byteOffset, reply.data.byteOffset + reply.data.byteLength) as ArrayBuffer;
      mkdirSync(dirname(path), { recursive: true });
      // Renamed into place, so that a half-written part is never read.
      writeFileSync(`${path}.new`, new Uint8Array(data));
      renameSync(`${path}.new`, path);
      return data;
    };
    return {
      byteLength: size,
      slice: (from: number, to = size) => {
        const start = from < 0 ? size + from : from;
        const key = `${start}-${to}`;
        let found = asked.get(key);
        if (!found) {
          asked.set(key, (found = part(start, to)));
          void found.catch(() => {}).finally(() => asked.delete(key));
        }
        return found;
      },
    };
  }
}
