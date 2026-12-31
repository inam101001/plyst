// A small view is code an AI wrote for one person: it gets the data its card names and gives back a
// description of what to show, which plyst draws with its own parts. So every view reads in light,
// dark and right to left, and holds nothing that could load, link or press anything.
import { type Application, type Entry, localDate } from "./applications.ts";

/**
 * The shape of what a view's code gets and gives. Raise it only for a change that old code cannot
 * follow, and keep drawing the older numbers: a saved view carries the number it was written for.
 */
export const API = 1;

/** All a view can ever be given. A new entry is new data leaving the data file for AI-written code. */
export const FIELDS = ["company", "title", "place", "country", "status", "added", "sent", "followedUp", "replied", "closes", "interviews"] as const;
export type Field = (typeof FIELDS)[number];

export type Status = "not sent" | "sent" | "replied" | "turned down" | "not for me";

export type Cell = string | number | { day: string };
export type Block =
  | { type: "heading" | "text"; text: string }
  | { type: "numbers"; items: { label: string; value: string | number }[] }
  | { type: "bars"; items: { label: string; value: number }[] }
  | { type: "table"; columns: string[]; rows: Cell[][] }
  | { type: "list"; items: Cell[] };

/** `broke`: it failed or gave something plyst cannot draw. `newer`: written for a later plyst. */
export type Drawn = { ok: true; blocks: Block[] } | { ok: false; why: "broke" | "slow" | "newer" };

export type View = {
  id: string;
  name: string;
  /** Named so: `data` is a record's file bytes, which the window's reads leave out. */
  reads: Field[];
  code: string;
  api: number;
  /** `proposed`: its card still asks whether to keep it. */
  state: "proposed" | "kept" | "hidden";
};

const text = (value: unknown) => (typeof value === "string" ? value : "");

export function views(entries: Entry[]): View[] {
  return entries.filter((entry) => entry.kind === "view" && entry.fields.binned !== true).map(({ id, fields: f }) => ({
    id,
    name: text(f.name),
    reads: Array.isArray(f.reads) ? FIELDS.filter((field) => (f.reads as unknown[]).includes(field)) : [],
    code: text(f.code),
    api: typeof f.api === "number" ? f.api : 0,
    state: f.state === "kept" || f.state === "hidden" ? f.state : "proposed",
  }));
}

/** One row for each application, holding the named fields and nothing else. */
export function viewRows(jobs: Application[], data: Field[], countryOf: (place: string) => string, zone: string): Record<string, unknown>[] {
  const all: { [name in Field]: (job: Application) => unknown } = {
    company: (job) => job.company,
    title: (job) => job.title,
    place: (job) => job.place,
    country: (job) => countryOf(job.place),
    status: (job): Status =>
      job.ended === "rejected" ? "turned down" : job.ended ? "not for me" : job.replied ? "replied" : job.sent ? "sent" : "not sent",
    added: (job) => job.added,
    sent: (job) => job.sent,
    followedUp: (job) => job.followed,
    replied: (job) => job.replied,
    closes: (job) => job.closes,
    interviews: (job) => job.dates.filter((date) => date.what === "interview").map((date) => localDate(date, zone).day),
  };
  return jobs.map((job) => Object.fromEntries(FIELDS.filter((field) => data.includes(field)).map((field) => [field, all[field](job)])));
}

const WORDS = 300;
const BLOCKS = 40;
const NUMBERS = 12;
const COLUMNS = 8;
export const ROWS = 500;

class Unfit extends Error {}
const record = (value: unknown): Record<string, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Unfit();
  return value as Record<string, unknown>;
};
const listed = (value: unknown, most: number): unknown[] => {
  if (!Array.isArray(value) || value.length > most) throw new Unfit();
  return value;
};
const words = (value: unknown) => {
  if (typeof value !== "string") throw new Unfit();
  return value.slice(0, WORDS);
};
const number = (value: unknown) => {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Unfit();
  return value;
};
const cell = (value: unknown): Cell => {
  if (typeof value === "number") return number(value);
  if (typeof value === "string") return words(value);
  const day = text(record(value).day);
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(day)) throw new Unfit();
  return { day };
};

function block(value: unknown): Block {
  const given = record(value);
  switch (given.type) {
    case "heading":
    case "text":
      return { type: given.type, text: words(given.text) };
    case "numbers":
      return {
        type: "numbers",
        items: listed(given.items, NUMBERS).map(record).map((item) => ({ label: words(item.label), value: typeof item.value === "string" ? words(item.value) : number(item.value) })),
      };
    case "bars":
      return { type: "bars", items: listed(given.items, ROWS).map(record).map((item) => ({ label: words(item.label), value: Math.max(0, number(item.value)) })) };
    case "table": {
      const columns = listed(given.columns, COLUMNS).map(words);
      return { type: "table", columns, rows: listed(given.rows, ROWS).map((row) => listed(row, columns.length).map(cell)) };
    }
    case "list":
      return { type: "list", items: listed(given.items, ROWS).map(cell) };
    default:
      throw new Unfit();
  }
}

/** What a view's code returned, copied part by part; null where plyst cannot draw it. */
export function blocks(value: unknown): Block[] | null {
  try {
    return listed(record(value).blocks, BLOCKS).map(block);
  } catch (error) {
    if (error instanceof Unfit) return null;
    throw error;
  }
}
