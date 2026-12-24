// One search: the public services that cover the choice, the followed employers, and the employers
// of the country files. A search that runs out of time goes on where it stopped.
import { createHash } from "node:crypto";
import { type Choice, missing } from "../shared/search.ts";
import type { Cache } from "./cache.ts";
import { type CountryFiles, type Employer } from "./files.ts";
import { fits, type Job, jobFrom } from "./job.ts";
import type { Net } from "./net.ts";
import type { Cities } from "./places.ts";
import { EVERY_COUNTRY, serving } from "./public.ts";
import { FeedError, system } from "./systems.ts";

/** A search stops asking after this long; employers it did not reach come first the next time. */
export const NIGHT_MS = 30 * 60_000;
// This many failures in a row mean the system itself is down, and asking on would only burden it.
const GIVE_UP = 5;
const AT_ONCE = 4;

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

// `done` were tried in this round; `failed` did not answer the last time they were tried.
type Cursor = { of: string; done: string[]; failed: string[] };

const gone = (error: unknown) => error instanceof FeedError && (error.status === 404 || error.status === 410);
const keyOf = (employer: Employer) => `${employer.system}/${employer.slug}`;
const said = (error: unknown) =>
  error instanceof FeedError ? error.message : error instanceof Error && error.name === "TimeoutError" ? "took too long" : "did not answer";

async function readEmployer(run: Run, employer: Employer, cities: Cities): Promise<void> {
  const feed = system(employer.system)!;
  const raws = await feed.read(run.net, employer.slug);
  const jobs = raws.map((raw) => jobFrom(raw, feed.id, employer.name, employer.country, cities));
  run.cache.save(keyOf(employer), jobs, (job) => fits(job, run.choice) !== null);
  run.cache.closeMissing(keyOf(employer), new Set(raws.map((raw) => raw.id)));
}

export async function search(run: Run): Promise<Report> {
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
  const cities = await run.files.cities();

  const services = serving(run.choice).map(async (service) => {
    // What each open question has answered so far.
    const asked = new Map<string, { seen: Set<string>; oldest: string | null }>();
    const pages = service.read(run.net, run.choice);
    try {
      // Asked for before each page, so that the limit and the person's stop hold inside a service too.
      while (!over()) {
        const step = await pages.next();
        if (step.done) break;
        const { scope, jobs: raws, end } = step.value;
        const jobs = raws.map((raw) => jobFrom(raw, service.id, "", null, cities));
        run.cache.save(scope, jobs, (job) => fits(job, run.choice) !== null);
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
      failed(service.name, said(error));
    }
    update();
  });

  // A few at a time, so that the limit and the stop hold for followed employers too.
  let following = 0;
  const follows = Array.from({ length: AT_ONCE }, async () => {
    while (following < run.follows.length && !over()) {
      const employer = run.follows[following++]!;
      try {
        await readEmployer(run, employer, cities);
      } catch (error) {
        if (gone(error)) run.cache.closeMissing(keyOf(employer), new Set());
        failed(employer.name, said(error));
      }
      update();
    }
  });

  const listed = async () => {
    const followed = new Set(run.follows.map(keyOf));
    const employers = (await run.files.employers(run.choice, EVERY_COUNTRY)).filter((employer) => !followed.has(keyOf(employer)));
    // The same choice goes on where the last search stopped; a new one starts at the beginning.
    const of = createHash("sha256").update(JSON.stringify(run.choice)).digest("hex");
    const saved = run.cache.get<Cursor>("cursor");
    const done = new Set(saved?.of === of ? saved.done : []);
    const failing = new Set(saved?.of === of ? saved.failed : []);
    // Those that failed last time come after the others, so that they hold nobody up.
    const waiting = employers
      .filter((employer) => !done.has(keyOf(employer)))
      .sort((a, b) => Number(failing.has(keyOf(a))) - Number(failing.has(keyOf(b))));
    report.total = employers.length;
    report.remaining = waiting.length;
    const keep = () => run.cache.set("cursor", { of, done: [...done], failed: [...failing] } satisfies Cursor);
    let sinceKept = 0;

    // One queue per system, so that a slow one does not hold up the others.
    await Promise.all([...Map.groupBy(waiting, (employer) => employer.system)].map(async ([id, queue]) => {
      const name = system(id)!.name;
      let next = 0;
      let inARow = 0;
      await Promise.all(Array.from({ length: AT_ONCE }, async () => {
        while (next < queue.length && inARow < GIVE_UP && !over()) {
          const employer = queue[next++]!;
          try {
            await readEmployer(run, employer, cities);
            inARow = 0;
            failing.delete(keyOf(employer));
            report.read++;
          } catch (error) {
            if (gone(error)) {
              inARow = 0;
              failing.delete(keyOf(employer));
              run.cache.closeMissing(keyOf(employer), new Set());
              report.gone++;
            } else {
              inARow++;
              failed(name, said(error));
              // A source that asks for less was not tried; any other failure waits for the next round.
              if (error instanceof FeedError && error.status === 429) continue;
              failing.add(keyOf(employer));
            }
          }
          done.add(keyOf(employer));
          report.remaining--;
          if (++sinceKept >= 100) {
            sinceKept = 0;
            keep();
          }
          update();
        }
      }));
    }));
    report.stopped = over();
    // A finished round starts again from the first employer.
    if (!report.stopped && report.remaining === 0) done.clear();
    keep();
  };

  run.net.until = Date.now() + (deadline - now());
  await Promise.all([...services, ...follows, listed()]);
  report.stopped ??= over() === "person" ? "person" : null;
  update();
  return report;
}
