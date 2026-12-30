// One search: the public services that cover the choice, the followed employers, and the employers
// of the country files. A search that runs out of time goes on where it stopped.
import { createHash } from "node:crypto";
import { type Choice, missing } from "../shared/search.ts";
import type { Cache } from "./cache.ts";
import { type CountryFiles, type Employer } from "./files.ts";
import { fits, type Job, jobFrom, type Raw } from "./job.ts";
import { adText } from "./keep.ts";
import type { Net } from "./net.ts";
import type { Cities } from "./places.ts";
import { serving } from "./public.ts";
import { plainText } from "./xml.ts";
import { readAd, RULES } from "./read.ts";
import { FeedError, system } from "./systems.ts";

/** A search stops asking after this long; employers it did not reach come first the next time. */
export const NIGHT_MS = 30 * 60_000;
// This many failures in a row mean the system itself is down, and asking on would only burden it.
// Once it has answered, employers that also failed last time no longer count.
const GIVE_UP = 5;
const AT_ONCE = 4;
// One employer's ads whose words are fetched in one night; the rest follow on later nights.
const WORDS_AT_ONCE = 40;

export type Failure = { source: string; message: string; count: number };

export type Report = {
  total: number;
  read: number;
  remaining: number;
  /** Employers whose feed is no longer there. */
  gone: number;
  failures: Failure[];
  stopped: "time" | "person" | null;
  requests: number;
  bytes: number;
  ms: number;
};

export type Run = {
  choice: Choice;
  follows: Employer[];
  net: Net;
  files: CountryFiles;
  cache: Cache;
  budgetMs?: number;
  stop?: AbortSignal;
  onProgress?: (report: Report) => void;
  now?: () => number;
};

// `done` were tried in their system's round; `failed` did not answer the last time they were tried,
// the longest ago first.
type Cursor = { of: string; done: string[]; failed: string[] };

const gone = (error: unknown) => error instanceof FeedError && (error.status === 404 || error.status === 410);
/** How the saved ads name the employer they came from. */
export const keyOf = (employer: Pick<Employer, "system" | "slug">) => `${employer.system}/${employer.slug}`;
const said = (error: unknown) =>
  error instanceof FeedError ? error.message : error instanceof Error && error.name === "TimeoutError" ? "took too long" : "did not answer";

/** Reads what the words say where the list carries them. */
function read(jobs: Job[], raws: Raw[], wanted: ReadonlySet<Job>): void {
  jobs.forEach((job, at) => {
    const text = raws[at]!.ad;
    // An empty text is all the list has for this ad, so there is nothing more to fetch.
    if (text !== undefined && wanted.has(job)) job.reading = readAd(job.title, plainText(text), job.countries);
  });
}

/** Fetches the words of the wanted ads that none were read from, one after another. */
async function readWords(run: Run, employer: Employer, wanted: Job[], over: () => unknown): Promise<void> {
  const origin = keyOf(employer);
  const known = run.cache.readIds(origin, RULES);
  const unread = wanted.filter((one) => !one.reading && !known.has(one.id));
  if (!unread.length || over()) return;
  // An ad whose words cannot be had stays unread and is asked for again another night.
  const save = (job: Job, text: string) => {
    if (text) run.cache.save(origin, [{ ...job, reading: readAd(job.title, text, job.countries) }]);
  };
  const all = system(employer.system)!.ads;
  if (all) {
    const words = await all(run.net, employer.slug).catch(() => new Map<string, string>());
    for (const job of unread) save(job, plainText(words.get(job.id) ?? ""));
    return;
  }
  for (const job of unread.slice(0, WORDS_AT_ONCE)) {
    if (over()) return;
    save(job, await adText(run.net, { url: job.url, origin, id: job.id }));
  }
}

async function readEmployer(run: Run, employer: Employer, cities: Cities, over: () => unknown, followed = false): Promise<void> {
  const feed = system(employer.system)!;
  const raws = await feed.read(run.net, employer.slug);
  const jobs = raws.map((raw) => jobFrom(raw, feed.id, employer.name, employer.country, cities));
  const wanted = new Set(jobs.filter((job) => fits(job, run.choice, followed) !== null));
  read(jobs, raws, wanted);
  run.cache.save(keyOf(employer), jobs, (job) => wanted.has(job));
  await readWords(run, employer, [...wanted], over);
  if (!raws.partial) run.cache.closeMissing(keyOf(employer), new Set(raws.map((raw) => raw.id)));
}

export async function search(run: Run): Promise<Report> {
  try {
    return await searching(run);
  } finally {
    run.net.until = null;
    run.net.stop = null;
  }
}

async function searching(run: Run): Promise<Report> {
  const now = run.now ?? Date.now;
  const started = now();
  const before = { requests: run.net.requests, bytes: run.net.bytes };
  const report: Report = { total: 0, read: 0, remaining: 0, gone: 0, failures: [], stopped: null, requests: 0, bytes: 0, ms: 0 };
  // Nothing is asked before the person chose.
  if (missing(run.choice).length) return report;

  const deadline = started + (run.budgetMs ?? NIGHT_MS);
  const over = () => (run.stop?.aborted ? "person" : now() >= deadline ? "time" : null);
  const update = () => {
    report.requests = run.net.requests - before.requests;
    report.bytes = run.net.bytes - before.bytes;
    report.ms = now() - started;
    run.onProgress?.(report);
  };
  const failed = (source: string, message: string) => {
    const known = report.failures.find((failure) => failure.source === source && failure.message === message);
    if (known) known.count++;
    else report.failures.push({ source, message, count: 1 });
  };
  run.net.until = Date.now() + (deadline - now());
  run.net.stop = run.stop ?? null;
  const cities = await run.files.cities();

  const services = serving(run.choice).map(async (service) => {
    // What each open question has answered so far.
    const asked = new Map<string, { seen: Set<string>; oldest: string | null }>();
    // The last question finished when time ran out, so that the next search begins after it.
    const kept = `reached/${service.id}`;
    let reached = run.cache.get<string>(kept) ?? undefined;
    const pages = service.read(run.net, run.choice, reached);
    try {
      for (;;) {
        // Asked for before each page, so that the limit and the person's stop hold inside a service too.
        const why = over();
        if (why) {
          report.stopped ??= why;
          run.cache.set(kept, reached ?? null);
          break;
        }
        const step = await pages.next();
        if (step.done) {
          run.cache.set(kept, null);
          break;
        }
        const { scope, jobs: raws, end } = step.value;
        if (end) reached = scope;
        const jobs = raws.map((raw) => jobFrom(raw, service.id, "", null, cities));
        const wanted = new Set(jobs.filter((job) => fits(job, run.choice) !== null));
        read(jobs, raws, wanted);
        run.cache.save(scope, jobs, (job) => wanted.has(job));
        const answer = asked.get(scope) ?? { seen: new Set<string>(), oldest: null };
        asked.set(scope, answer);
        for (const job of jobs) {
          answer.seen.add(job.id);
          if (job.posted && (!answer.oldest || job.posted < answer.oldest)) answer.oldest = job.posted;
        }
        const { oldest } = answer;
        if (end === "all") run.cache.closeMissing(scope, answer.seen);
        if (end === "newest" && oldest) run.cache.closeMissing(scope, answer.seen, (job) => job.posted !== null && job.posted > oldest);
        update();
      }
    } catch (error) {
      if (run.stop?.aborted) {
        report.stopped ??= "person";
        run.cache.set(kept, reached ?? null);
      } else failed(service.name, said(error));
    }
    update();
  });

  // A few at a time, so that the limit and the stop hold for followed employers too.
  let following = 0;
  const follows = Array.from({ length: AT_ONCE }, async () => {
    while (following < run.follows.length) {
      const why = over();
      if (why) {
        report.stopped ??= why;
        break;
      }
      const employer = run.follows[following++]!;
      try {
        await readEmployer(run, employer, cities, over, true);
      } catch (error) {
        if (run.stop?.aborted) {
          report.stopped ??= "person";
          break;
        }
        if (gone(error)) run.cache.closeMissing(keyOf(employer), new Set());
        failed(employer.name, said(error));
      }
      update();
    }
  });

  const listed = async () => {
    const followed = new Set(run.follows.map(keyOf));
    const employers = (await run.files.employers(run.choice)).filter((employer) => !followed.has(keyOf(employer)));
    // The same choice goes on where the last search stopped; a new one starts at the beginning.
    const { languages: _languages, years: _years, ...sought } = run.choice;
    const of = createHash("sha256").update(JSON.stringify(sought)).digest("hex");
    const saved = run.cache.get<Cursor>("cursor");
    const done = new Set(saved?.of === of ? saved.done : []);
    const failing = new Set(saved?.of === of ? saved.failed : []);
    // Those that failed last time come after the others, so that they hold nobody up.
    const failedAt = new Map([...failing].map((key, at) => [key, at]));
    const rank = (employer: Employer) => failedAt.get(keyOf(employer)) ?? -1;
    const waiting = employers.filter((employer) => !done.has(keyOf(employer))).sort((a, b) => rank(a) - rank(b));
    report.total = employers.length;
    report.remaining = waiting.length;
    const keep = () => run.cache.set("cursor", { of, done: [...done], failed: [...failing] } satisfies Cursor);
    let sinceKept = 0;

    // One queue and one round per system, so that neither a slow nor a failing one holds up the others.
    const queues = Map.groupBy(waiting, (employer) => employer.system);
    await Promise.all([...Map.groupBy(employers, (employer) => employer.system)].map(async ([id, all]) => {
      const name = system(id)!.name;
      const queue = queues.get(id) ?? [];
      let next = 0;
      let inARow = 0;
      let answered = false;
      await Promise.all(Array.from({ length: AT_ONCE }, async () => {
        while (next < queue.length && inARow < GIVE_UP && !over()) {
          const employer = queue[next++]!;
          const key = keyOf(employer);
          try {
            await readEmployer(run, employer, cities, over);
            inARow = 0;
            answered = true;
            failing.delete(key);
            report.read++;
          } catch (error) {
            // Cut short by the person, so not tried: it keeps its place for the next search.
            if (run.stop?.aborted) break;
            if (gone(error)) {
              inARow = 0;
              answered = true;
              failing.delete(key);
              run.cache.closeMissing(key, new Set());
              report.gone++;
            } else {
              if (!answered || !failing.has(key)) inARow++;
              failed(name, said(error));
              // A source that asks for less was not tried; any other failure waits for the next round.
              if (error instanceof FeedError && error.status === 429) continue;
              // To the back, so that each gets its turn when only failing ones are left.
              failing.delete(key);
              failing.add(key);
            }
          }
          done.add(key);
          report.remaining--;
          if (++sinceKept >= 100) {
            sinceKept = 0;
            keep();
          }
          update();
        }
      }));
      // The round ends with nothing left but employers known to fail.
      if (all.every((employer) => done.has(keyOf(employer)) || failing.has(keyOf(employer)))) {
        for (const employer of all) done.delete(keyOf(employer));
      }
    }));
    if (report.remaining) report.stopped ??= over();
    keep();
  };

  await Promise.all([...services, ...follows, listed()]);
  report.stopped ??= over() === "person" ? "person" : null;
  update();
  return report;
}
