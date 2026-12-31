// The people a person keeps: who could help with an application and why, and who is owed a thank-you
// or a reminder. Plain code, so that it works without an AI and every suggestion can name its reason.
// A person is a record of kind "contact"; nothing about one is ever looked up anywhere.
import { type Application, type Entry, isDay, localDate, readDay, writeDay } from "./applications.ts";
import { bareName } from "./company.ts";
import { type Fact, plain } from "./facts.ts";
import { addDays, daysFrom } from "./format.ts";

export const KINDS = ["introduction", "thanks", "reminder", "reference"] as const;
export type Kind = (typeof KINDS)[number];

/** An introduction or a reference asked for. `reminded` stays once set, so there is never a second reminder. */
export type Ask = { kind: "introduction" | "reference"; on: string; answered?: string; reminded?: string };
export type Message = { job: string; language: string; subject: string; text: string; by: "ai" | "person" };

export type Person = {
  id: string;
  name: string;
  /** What they do, or who they are to the person. */
  role: string;
  company: string;
  /** Email or phone. */
  reach: string;
  link: string;
  source: "typed" | "linkedin" | "invitation";
  /** The day the two connected, where an export file said it. */
  connected: string;
  /** The applications this person is part of. */
  jobs: string[];
  /** By application id, or "" for none. */
  asks: Record<string, Ask>;
  /** What was thanked for, by the key of the occasion, with the day. */
  thanked: Record<string, string>;
  drafts: Partial<Record<Kind, Message>>;
};

export const REMIND_DAYS = 10;
// A thank-you weeks later is no longer a thank-you for that day.
const THANKS_DAYS = 14;

const text = (value: unknown) => (typeof value === "string" ? value : "");
const record = <T>(value: unknown): T => (value && typeof value === "object" && !Array.isArray(value) ? value : {}) as T;

export function people(entries: Entry[]): Person[] {
  return entries.filter((entry) => entry.kind === "contact" && entry.fields.binned !== true).map(({ id, fields: f }) => ({
    id,
    name: text(f.name),
    role: text(f.role),
    company: text(f.company),
    reach: text(f.reach),
    link: text(f.link),
    source: f.source === "linkedin" || f.source === "invitation" ? f.source : "typed",
    connected: isDay(text(f.connected)) ? text(f.connected) : "",
    // Contacts saved before people had their own page name their one application in `job`.
    jobs: Array.isArray(f.jobs) ? f.jobs.filter((job): job is string => typeof job === "string") : text(f.job) ? [text(f.job)] : [],
    asks: record(f.asks),
    thanked: record(f.thanked),
    drafts: record(f.drafts),
  }));
}

/** The same person named twice: by their profile link, else by their email, else by name and employer. */
export const sameAs = (one: Pick<Person, "name" | "company" | "link" | "reach">): string[] => [
  ...(one.link ? [`l:${one.link.toLowerCase().replace(/\/+$/, "")}`] : []),
  ...(one.reach.includes("@") ? [`r:${one.reach.toLowerCase()}`] : []),
  `n:${plain(one.name)}|${bareName(one.company)}`,
];

export type Reason =
  | { why: "works"; job: string; company: string; title: string }
  | { why: "onIt"; job: string; company: string }
  | { why: "shared"; company: string }
  | { why: "during"; company: string };

/** A month of a year as a number, from a date as a CV or an export wrote it; null without a year. */
function month(date: string, otherwise: number): number | null {
  const year = /(?:19|20)\d\d/.exec(date)?.[0];
  if (!year) return null;
  const numbered = /\b(0?[1-9]|1[0-2])[./-](?:19|20)\d\d|(?:19|20)\d\d[./-](0?[1-9]|1[0-2])\b/.exec(date);
  const named = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].findIndex((name) => new RegExp(`\\b${name}`, "i").test(date));
  return Number(year) * 12 + (numbered ? Number(numbered[1] ?? numbered[2]) - 1 : named >= 0 ? named : otherwise);
}

/** Why this person can help, the strongest reason first. */
export function reasons(person: Person, jobs: Application[], facts: Fact[]): Reason[] {
  const found: Reason[] = [];
  const at = bareName(person.company);
  const open = jobs.filter((job) => !job.ended);
  for (const job of open) {
    if (at && bareName(job.company) === at) found.push({ why: "works", job: job.id, company: job.company, title: job.title });
  }
  for (const job of open) if (person.jobs.includes(job.id)) found.push({ why: "onIt", job: job.id, company: job.company });
  const own = facts.filter((fact) => fact.type === "job" && fact.organisation);
  const shared = own.find((fact) => at && bareName(fact.organisation) === at);
  if (shared) found.push({ why: "shared", company: shared.organisation });
  // LinkedIn's export no longer says where a connection works, but it still says when they connected.
  if (!shared && person.connected) {
    const when = month(person.connected, 0)!;
    const then = own.find((fact) => {
      const from = month(fact.from, 0);
      // An end that names no year, such as "today", is still running.
      return from !== null && when >= from && when <= (month(fact.to, 11) ?? Infinity);
    });
    if (then) found.push({ why: "during", company: then.organisation });
  }
  return found;
}

/** The people who could introduce the person to an application's employer and are not yet on it. */
export const introducers = (all: Person[], job: Application): Person[] =>
  job.ended || !bareName(job.company) ? [] : all.filter((one) => !one.jobs.includes(job.id) && bareName(one.company) === bareName(job.company));

const nextWorkingDay = (day: string): string => {
  let next = readDay(day);
  do next = addDays(next, 1);
  while ([0, 6].includes(new Date(Date.UTC(next.year, next.month - 1, next.day)).getUTCDay()));
  return writeDay(next);
};

export type Due = {
  person: Person;
  what: "thanks" | "reminder";
  /** The application it is about, or "". */
  job: string;
  /** The day of the talk, the answer or the request. */
  since: string;
  /** From this day it is due. */
  from: string;
  /** Names the occasion in `thanked`, or the request in `asks`. */
  key: string;
};

export function due(all: Person[], jobs: Application[], today: string, zone: string): Due[] {
  const found: Due[] = [];
  const byId = new Map(jobs.map((job) => [job.id, job]));
  for (const person of all) {
    const thanks = (key: string, job: string, since: string) => {
      const from = nextWorkingDay(since);
      if (!person.thanked[key] && today >= from && daysFrom(readDay(since), readDay(today)) <= THANKS_DAYS) {
        found.push({ person, what: "thanks", job, since, from, key });
      }
    };
    for (const id of person.jobs) {
      for (const date of byId.get(id)?.dates ?? []) {
        if (date.what === "interview") thanks(date.id, id, localDate(date, zone).day);
      }
    }
    for (const [job, ask] of Object.entries(person.asks)) {
      if (job && !byId.has(job)) continue;
      if (ask.answered) thanks(`ask:${job}`, job, ask.answered);
      else if (!ask.reminded && !byId.get(job)?.ended) {
        const from = writeDay(addDays(readDay(ask.on), REMIND_DAYS));
        if (today >= from) found.push({ person, what: "reminder", job, since: ask.on, from, key: job });
      }
    }
  }
  return found.sort((a, b) => a.from.localeCompare(b.from) || a.person.name.localeCompare(b.person.name));
}

export type Invited = { name: string; reach: string };

/** The people an invitation names: a calendar file, a saved email or its pasted text. */
export function invited(input: string, own: string[] = []): Invited[] {
  // A calendar file folds long lines onto following ones that start with a space.
  const body = input.replace(/\r?\n[ \t]/g, "");
  const skip = new Set(own.map((address) => address.toLowerCase()));
  const found = new Map<string, Invited>();
  const add = (name: string, address: string) => {
    const reach = address.trim().replace(/[.,;:>]+$/, "");
    const key = reach.toLowerCase();
    if (skip.has(key) || /(^|[._-])(no-?reply|do-?not-?reply|notifications?|calendar)([._+-]|@)/i.test(key) || /@resource\.|\.calendar\.google\.com$/i.test(key)) return;
    const clean = name.replace(/^["'\s]+|["'\s]+$/g, "");
    const named = clean && !clean.includes("@") ? clean
      : reach.split("@")[0]!.split(/[._-]+/).filter(Boolean).map((part) => part[0]!.toUpperCase() + part.slice(1)).join(" ");
    const before = found.get(key);
    if (!before || (clean && !clean.includes("@"))) found.set(key, { name: named, reach });
  };
  const address = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/u.source;
  for (const [, params, mail] of body.matchAll(new RegExp(`^(?:ORGANIZER|ATTENDEE)((?:;[^:;=]+=(?:"[^"]*"|[^:;]*))*):mailto:(${address})`, "gimu"))) {
    add(/;CN=("[^"]*"|[^:;]*)/i.exec(params!)?.[1] ?? "", mail!);
  }
  for (const [, name, mail] of body.matchAll(new RegExp(`(?:^|[:,;])[ \\t]*("[^"\\n]*"|[^<>,;:\\n@]*?)[ \\t]*<(?:mailto:)?(${address})>`, "gmu"))) add(name!, mail!);
  for (const [mail] of body.matchAll(new RegExp(address, "gu"))) add("", mail);
  return [...found.values()].slice(0, 50);
}
