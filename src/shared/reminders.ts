// Which reminders are due. Each has a key that names what it is about, so that it is shown once
// however often the clock is looked at, set back or moved to another time zone.
import { applications, type Application, type Entry, lastHeard, localDate, readDay, SILENT_DAYS, writeDay } from "./applications.ts";
import { wallAt, zonedInstant } from "./calendar.ts";
import { addDays, daysFrom, type Formats } from "./format.ts";
import type { Words } from "./i18n/index.ts";

export type Reminder = { key: string; job: string; title: string; body: string };

const HOUR = 3_600_000;

function ofJob(job: Application, t: Words, f: Formats, now: number, zone: string): Reminder[] {
  if (job.ended) return [];
  const today = writeDay(wallAt(now, zone));
  const at = (on: string, days: number, hour: number) => zonedInstant(addDays(readDay(on), days), hour, 0, zone);
  const due: Reminder[] = [];
  const add = (key: string, from: number, until: number, title: string, body: string) => {
    if (now >= from && now < until) due.push({ key, job: job.id, title, body });
  };
  for (const date of job.dates) {
    if (date.what !== "interview") continue;
    const here = localDate(date, zone);
    const key = `${date.id}:${date.day}T${date.time}${date.zone}`;
    const title = t("remind.interview", { name: job.company });
    const body = [f.today(readDay(here.day)), here.time, date.name].filter(Boolean).join(", ");
    // Each gives way to the next, so a computer that slept shows only the one that still says something.
    if (here.at === null) {
      add(`${key}:before`, at(here.day, -1, 9), at(here.day, 0, 8), title, body);
      add(`${key}:soon`, at(here.day, 0, 8), at(here.day, 1, 0), title, body);
    } else {
      add(`${key}:before`, here.at - 24 * HOUR, here.at - HOUR, title, body);
      add(`${key}:soon`, here.at - HOUR, here.at, title, body);
    }
  }
  // Set aside is left alone until its day, except for an interview, which is kept either way.
  if (job.aside > today) return due;
  if (!job.sent && job.closes) {
    const title = t("remind.closing", { name: job.company });
    const body = t("remind.closingBody", { date: f.today(readDay(job.closes)) });
    add(`${job.id}:closes:${job.closes}:3`, at(job.closes, -3, 9), at(job.closes, -1, 9), title, body);
    add(`${job.id}:closes:${job.closes}:1`, at(job.closes, -1, 9), at(job.closes, 1, 0), title, body);
  }
  if (job.sent && !job.dates.some((date) => localDate(date, zone).day >= today)) {
    const heard = lastHeard(job, today, zone);
    add(`${job.id}:silent:${heard}`, at(heard, SILENT_DAYS, 9), Infinity,
      t("remind.silent", { name: job.company }), t("remind.silentBody", { n: daysFrom(readDay(heard), readDay(today)) }));
  }
  return due;
}

export function dueReminders(entries: Entry[], t: Words, f: Formats, now: number, zone: string, shown: ReadonlySet<string>): Reminder[] {
  return applications(entries).flatMap((job) => ofJob(job, t, f, now, zone)).filter((reminder) => !shown.has(reminder.key));
}
