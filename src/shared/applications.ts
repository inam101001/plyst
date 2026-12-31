// The person's applications as records of the data file, and what the Timeline, search and the
// buttons make of them. Calendar days are "YYYY-MM-DD" on the person's own calendar.
import type { Job } from "../ui/model.ts";
import { wallAt, zonedInstant } from "./calendar.ts";
import { addDays, apart, daysFrom, type Day, type Formats } from "./format.ts";
import type { Words } from "./i18n/index.ts";

/** A record as the window gets it: a file's bytes stay behind. */
export type Entry = { id: string; kind: string; fields: Record<string, unknown> };

export const SILENT_DAYS = 10;

export type Contact = { id: string; name: string; role: string; reach: string };
export type Appointment = { id: string; what: "interview" | "other"; name: string; day: string; time: string; zone: string };
export type Attached = { id: string; name: string; size: number };
export type Mark = "sent" | "followed" | "replied" | "notForMe" | "rejected";

export type Application = {
  id: string;
  company: string;
  title: string;
  place: string;
  link: string;
  /** The saved copy of the ad, which stays when the employer takes the ad down. */
  ad: string;
  notes: string;
  closes: string;
  added: string;
  sent: string;
  followed: string;
  replied: string;
  ended: "" | "notForMe" | "rejected";
  aside: string;
  colour: number;
  /** What was finished last and on which day, with what the fields held before, so it can be undone. */
  done: { day: string; what: Mark; before: Record<string, string> } | null;
  contacts: Contact[];
  dates: Appointment[];
  documents: Attached[];
};

const text = (value: unknown) => (typeof value === "string" ? value : "");
export const readDay = (value: string): Day => ({ year: Number(value.slice(0, 4)), month: Number(value.slice(5, 7)), day: Number(value.slice(8, 10)) });
export const writeDay = ({ year, month, day }: Day) =>
  `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
export const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && writeDay(addDays(readDay(value), 0)) === value;
export const isTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const day = (value: unknown) => (isDay(text(value)) ? text(value) : "");

/** A deleted record stays hidden in the file while Undo is offered; with its application, so do its parts. */
export function applications(entries: Entry[]): Application[] {
  const jobs = new Map<string, Application>();
  const live = entries.filter((entry) => entry.fields.binned !== true);
  for (const { id, kind, fields: f } of live) {
    if (kind !== "job") continue;
    jobs.set(id, {
      id,
      company: text(f.company),
      title: text(f.title),
      place: text(f.place),
      link: text(f.link),
      ad: text(f.ad),
      notes: text(f.notes),
      closes: day(f.closes),
      added: day(f.added),
      sent: day(f.sent),
      followed: day(f.followed),
      replied: day(f.replied),
      ended: f.ended === "notForMe" || f.ended === "rejected" ? f.ended : "",
      aside: day(f.aside),
      colour: typeof f.colour === "number" ? f.colour : 0,
      done: (f.done ?? null) as Application["done"],
      contacts: [],
      dates: [],
      documents: [],
    });
  }
  for (const { id, kind, fields: f } of live) {
    if (kind === "contact") {
      // A person can be on several applications and stays when one of them is deleted.
      for (const on of Array.isArray(f.jobs) ? f.jobs : [f.job]) {
        jobs.get(text(on))?.contacts.push({ id, name: text(f.name), role: text(f.role), reach: text(f.reach) });
      }
      continue;
    }
    const job = jobs.get(text(f.job));
    if (!job) continue;
    if (kind === "document") job.documents.push({ id, name: text(f.name), size: Number(f.size) || 0 });
    if (kind === "date" && day(f.day)) {
      const time = isTime(text(f.time)) ? text(f.time) : "";
      job.dates.push({ id, what: f.what === "interview" ? "interview" : "other", name: text(f.name), day: day(f.day), time, zone: text(f.zone) });
    }
  }
  for (const job of jobs.values()) job.dates.sort((a, b) => `${a.day} ${a.time}`.localeCompare(`${b.day} ${b.time}`));
  return [...jobs.values()];
}

/**
 * The day and time a date falls on for a computer in `zone`; it was entered on the clock of its own
 * zone. `at` is null for a date without a time, which is the same calendar day everywhere.
 */
export function localDate(date: Appointment, zone: string): { day: string; time: string; at: number | null } {
  if (!date.time) return { day: date.day, time: "", at: null };
  const [hour, minute] = date.time.split(":").map(Number) as [number, number];
  let at: number;
  try {
    at = zonedInstant(readDay(date.day), hour, minute, date.zone || zone);
  } catch {
    // A zone this computer's time data does not know.
    at = zonedInstant(readDay(date.day), hour, minute, zone);
  }
  const wall = wallAt(at, zone);
  return { day: writeDay(wall), time: `${String(wall.hour).padStart(2, "0")}:${String(wall.minute).padStart(2, "0")}`, at };
}

/** The last day either side was heard from, which the silent days are counted from. */
export function lastHeard(job: Application, today: string, zone: string): string {
  const met = job.dates.filter((date) => date.what === "interview").map((date) => localDate(date, zone).day).filter((on) => on < today);
  return [job.sent, job.followed, job.replied, ...met].sort().at(-1) ?? "";
}

/** The fields a button changes. What they held is kept, so that the press can be undone. */
export function marked(job: Application, what: Mark, today: string): Record<string, unknown> {
  const change: Record<string, string> =
    what === "notForMe" || what === "rejected" ? { ended: what, aside: "" }
      : what === "sent" ? { sent: today, aside: "" }
        : { [what]: today, aside: "" };
  const before = Object.fromEntries(Object.keys(change).map((name) => [name, String(job[name as keyof Application])]));
  return { ...change, done: { day: today, what, before } };
}

export function undone(job: Application): Record<string, unknown> {
  if (!job.done) return {};
  const { aside, ...before } = job.done.before;
  // A day set aside to after the press is its own decision, which this undo leaves alone.
  return { ...before, ...(job.aside ? {} : { aside }), done: null };
}

export function initials(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const letters = words.length > 1 ? [[...words[0]!][0]!, [...words[1]!][0]!] : [...(words[0] ?? "?")].slice(0, 2);
  return letters.join("").toLocaleUpperCase();
}

// What the headline adds up, in minutes; an interview counts as an hour.
const MINUTES = { apply: 15, ask: 5, interview: 60, date: 15, closed: 1 };

type Line = Job & { rank: [number, string] };

function line(job: Application, t: Words, f: Formats, today: string, zone: string): Line {
  const now = readDay(today);
  const short = (on: string) => f.dayAndMonth(readDay(on));
  const dates = job.dates.map((date) => ({ ...date, ...localDate(date, zone) })).sort((a, b) => `${a.day} ${a.time}`.localeCompare(`${b.day} ${b.time}`));
  const called = (date: (typeof dates)[number]) => date.name || t(date.what === "interview" ? "job.interview" : "job.otherDate");
  const withTime = (date: (typeof dates)[number]) => [called(date), date.time].filter(Boolean).join(" ");
  const onToday = dates.filter((date) => date.day === today);
  const due = onToday.find((date) => date.what === "interview") ?? onToday[0];
  const heard = job.sent ? lastHeard(job, today, zone) : "";
  const silent = heard ? Math.max(0, daysFrom(readDay(heard), now)) : 0;
  const coming = dates.find((date) => date.day > today);

  const past = [
    { on: job.added, label: t("dash.saved") },
    { on: job.sent, label: t("dash.sent") },
    { on: job.followed, label: t("dash.wrote") },
    { on: job.replied, label: t("dash.replied") },
    ...dates.map((date) => ({ on: date.day < today ? date.day : "", label: called(date) })),
  ].filter((event) => event.on && event.on <= today)
    .sort((a, b) => a.on.localeCompare(b.on))
    .map((event) => ({ day: readDay(event.on), label: event.label }));

  // A closing date comes before a later date of an application not yet sent: after it there is none.
  const next: NonNullable<Job["next"]> =
    coming && (job.sent || !job.closes || job.closes < today || coming.day <= job.closes)
      ? { day: readDay(coming.day), icon: coming.what === "interview" ? "talk" : "flag", label: `${short(coming.day)}, ${withTime(coming)}` }
      : !job.sent && job.closes >= today
        ? { day: readDay(job.closes), icon: "flag", label: t("dash.closes", { date: short(job.closes) }) }
        : job.sent && silent < SILENT_DAYS
          ? { day: addDays(readDay(heard), SILENT_DAYS), icon: "mail", label: t("dash.writeAgain") }
          : { day: addDays(now, 99), icon: "none", label: job.sent ? "" : t("dash.noClose") };

  const steps: Job["steps"] = [
    { state: "done", name: t("dash.saved"), detail: job.added ? short(job.added) : "" },
    ...(job.sent
      ? [{ state: "done" as const, name: t("dash.sent"), detail: short(job.sent) }, { state: "now" as const, name: t("dash.waitingStep"), detail: t("dash.silent", { n: silent }) }]
      : [{ state: "now" as const, name: t("step.apply"), detail: job.closes ? t("dash.closes", { date: short(job.closes) }) : t("dash.noClose") }]),
    ...dates.filter((date) => date.day >= today).slice(0, 1).map((date) => ({ state: "later" as const, name: withTime(date), detail: short(date.day) })),
  ];

  const base = {
    id: job.id, name: job.company, initials: initials(job.company), title: job.title, place: job.place, colour: job.colour,
    past, sent: job.sent ? readDay(job.sent) : undefined, next, steps,
  };
  const marked = job.done?.day === today ? job.done : null;
  const undo = marked ? true : undefined;
  const finished = marked && { ...base, next: job.ended ? undefined : next, group: "done" as const, done: { label: t(`done.${marked.what}`), no: Boolean(job.ended) }, undo, rank: [0, job.company] as Line["rank"] };

  if (job.ended) {
    return finished || { ...base, group: "ended", next: undefined, done: { label: t(`done.${job.ended}`), no: true }, rank: [0, job.company] };
  }
  // What is due today comes before a set-aside and before what was already done today.
  if (due) {
    const interview = due.what === "interview";
    return {
      ...base, undo, group: "needs", step: { time: due.time, label: called(due), icon: interview ? "talk" : "flag", minutes: interview ? MINUTES.interview : MINUTES.date },
      why: interview ? t("dash.whyInterview", { name: apart(job.company) }) : t("dash.whyDate", { name: apart(job.company), what: apart(withTime(due)) }),
      rank: [0, due.time],
    };
  }
  if (job.aside > today) {
    return { ...base, undo, group: "aside", next: { day: readDay(job.aside), icon: "undo", label: t("dash.backOn", { date: short(job.aside) }) }, rank: [0, job.aside] };
  }
  if (finished) return finished;
  if (!job.sent) {
    const closed = job.closes !== "" && job.closes < today;
    return {
      ...base, group: "needs",
      step: closed ? { label: t("step.closed"), icon: "ask", minutes: MINUTES.closed } : { label: t("step.apply"), icon: "send", minutes: MINUTES.apply },
      why: closed ? undefined : job.closes ? t("dash.whyCloses", { name: apart(job.company), date: apart(short(job.closes)) }) : t("dash.whyApply", { name: apart(job.company) }),
      rank: closed ? [4, job.added] : job.closes ? [1, job.closes] : [3, job.added],
    };
  }
  if (silent >= SILENT_DAYS && !coming) {
    return {
      ...base, group: "needs", step: { label: t("step.ask"), icon: "mail", minutes: MINUTES.ask },
      why: t("dash.whySilent", { name: apart(job.company), n: silent }), rank: [2, heard],
    };
  }
  return { ...base, group: "waiting", silent, rank: [0, next.icon === "none" ? "9999" : writeDay(next.day)] };
}

const ORDER: Job["group"][] = ["needs", "done", "waiting", "aside", "ended"];

/** Every application as its line: what needs the person first, most urgent on top, then by next date. */
export function timeline(jobs: Application[], t: Words, f: Formats, today: string, zone: string): Job[] {
  return jobs
    .map((job) => line(job, t, f, today, zone))
    .sort((a, b) => ORDER.indexOf(a.group) - ORDER.indexOf(b.group) || a.rank[0] - b.rank[0] || a.rank[1].localeCompare(b.rank[1]) || a.name.localeCompare(b.name))
    .map(({ rank: _rank, ...job }) => job);
}

export type Where = "role" | "ad" | "notes" | "contacts" | "documents" | "dates";
export type Match = { job: Application; where: Where; snippet: string };

// Accents and case do not keep a word from being found.
const plain = (value: string) => value.normalize("NFKD").replace(/\p{Mn}/gu, "").toLocaleLowerCase();

function around(value: string, word: string): string {
  const flat = value.replace(/\s+/g, " ").trim();
  // Folding can change the length, so the place is only about right in text with accents.
  const at = Math.max(0, plain(flat).indexOf(word) - 30);
  return `${at > 0 ? "…" : ""}${flat.slice(at, at + 90)}${flat.length > at + 90 ? "…" : ""}`;
}

/** One match for each application and each place in it that holds every word typed. */
export function search(jobs: Application[], typed: string): Match[] {
  const words = plain(typed).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const found: Match[] = [];
  for (const job of jobs) {
    const places: [Where, string[]][] = [
      ["role", [`${job.company} ${job.title} ${job.place} ${job.link}`]],
      ["ad", [job.ad]],
      ["notes", [job.notes]],
      ["contacts", job.contacts.map((contact) => [contact.name, contact.role, contact.reach].filter(Boolean).join(", "))],
      ["documents", job.documents.map((document) => document.name)],
      ["dates", job.dates.map((date) => `${date.name} ${date.day}`)],
    ];
    for (const [where, values] of places) {
      const value = values.find((one) => words.every((word) => plain(one).includes(word)));
      if (value !== undefined) found.push({ job, where, snippet: around(value, words[0]!) });
    }
  }
  return found;
}
