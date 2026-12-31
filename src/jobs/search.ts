// One search: the public services that cover the choice, the followed employers, and the employers
// of the country files. The job file says which of them hold a fitting title; without it, all are
// read. A search that runs out of time goes on where it stopped.
import { createHash } from "node:crypto";
import { type Choice, missing } from "../shared/search.ts";
import type { Cache } from "./cache.ts";
import { iso, modeNamed } from "./feed.ts";
import { type CountryFiles, type Employer, isSampleBoard } from "./files.ts";
import { adKey, fits, type Job, jobFrom, type Raw } from "./job.ts";
import { FILED, type Findings, type Hit, type JobFile } from "./jobfile.ts";
import { adText } from "./keep.ts";
import { description } from "./link.ts";
import { isBlocked, type Net, provider } from "./net.ts";
import type { Cities } from "./places.ts";
import { serving } from "./public.ts";
import { plainText } from "./xml.ts";
import { readAd, RULES } from "./read.ts";
import { allowed, DISALLOWED } from "./robots.ts";
import { detect, FeedError, system } from "./systems.ts";

/** A search stops asking after this long; employers it did not reach come first the next time. */
export const NIGHT_MS = 30 * 60_000;
// This many failures in a row mean the system itself is down, and asking on would only burden it.
// Once it has answered, employers that also failed last time no longer count.
const GIVE_UP = 5;
const AT_ONCE = 4;
// One employer's ads whose words are fetched in one night; the rest follow on later nights. Where the
// job file named the employer, only its fitting ads are few enough to read them all.
const WORDS_AT_ONCE = 40;
// Between two ads of one site, where the job file sends plyst to many of them.
const AD_SPACING = 1_000;
// Sites whose ads are read side by side.
const SITES_AT_ONCE = 8;

export type Failure = { source: string; message: string; count: number };

export type Report = {
  total: number;
  read: number;
  remaining: number;
  /** The fitting ads found in the job file whose own words are read one by one. */
  ads: { read: number; total: number };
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
  /** Without it, every employer of the country files is read. */
  jobFile?: JobFile;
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
async function readWords(run: Run, employer: Employer, wanted: Job[], over: () => unknown, every: boolean): Promise<void> {
  const origin = keyOf(employer);
  const known = run.cache.readKeys(origin, RULES);
  const unread = wanted.filter((one) => !one.reading && !known.has(adKey(one)));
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
  for (const job of every ? unread : unread.slice(0, WORDS_AT_ONCE)) {
    if (over()) return;
    if (every) run.net.slow(job.url, AD_SPACING);
    save(job, await adText(run.net, { url: job.url, origin, id: job.id }));
  }
}

/** `filed`: the countries the job file names for this employer's ads, by address; absent without the file. */
async function readEmployer(
  run: Run, employer: Employer, cities: Cities, over: () => unknown, followed = false, filed?: ReadonlyMap<string, string>,
): Promise<void> {
  const feed = system(employer.system)!;
  const raws = await feed.read(run.net, employer.slug);
  // An ad whose own place plyst cannot read is in the country the job file names for it.
  const jobs = raws.map((raw) => jobFrom({ ...raw, otherwise: raw.otherwise ?? filed?.get(raw.url) }, feed.id, employer.name, employer.country, cities));
  const wanted = new Set(jobs.filter((job) => fits(job, run.choice, followed) !== null));
  read(jobs, raws, wanted);
  run.cache.save(keyOf(employer), jobs, (job) => wanted.has(job));
  await readWords(run, employer, [...wanted], over, filed !== undefined);
  if (!raws.partial) run.cache.closeMissing(keyOf(employer), new Set(jobs.map(adKey)));
}

/** An ad of the job file as plyst reads it from there, and the employer it is saved under. */
type Ad = { hit: Hit; job: Job; origin: string };

type Plan = {
  /** Employers whose system plyst reads itself. */
  employers: Employer[];
  /** The job file's ads of each of those, for when the employer does not answer. */
  behind: Map<string, Ad[]>;
  /** Ads read one by one. */
  ads: Ad[];
  countries: Map<string, string>;
};

// These systems' addresses call an ad by its title or by a second number; the file holds the one their lists give.
const NUMBER_NOT_IN_ADDRESS = new Set(["recruitee", "pinpoint"]);

function adOf(hit: Hit, employer: Employer | undefined, cities: Cities): Job {
  const found = NUMBER_NOT_IN_ADDRESS.has(hit.system.id) ? null : detect(hit.url);
  // The same number the employer's own system gives the ad, so that both are one saved ad.
  const id = (found?.system === hit.system.id && found.job) || (system(hit.system.id) ? hit.atsId.split(/[/:]/).at(-1)! : hit.atsId);
  const raw: Raw = {
    id: id || hit.url, title: hit.title, url: hit.url, company: hit.company, places: [hit.location],
    countries: hit.country ? [hit.country] : undefined,
    mode: modeNamed(hit.workplace ?? undefined) ?? (hit.remote ? "remote" : null), posted: iso(hit.posted ?? undefined),
  };
  return { ...jobFrom(raw, hit.system.id, employer?.name ?? "", employer?.country ?? null, cities), filed: true };
}

/** Which employers to read and which ads to read alone, from what the job file holds. */
function planOf(run: Run, found: Findings, listed: Employer[], cities: Cities): Plan {
  const followed = new Set(run.follows.map(keyOf));
  const byKey = new Map(listed.map((employer) => [keyOf(employer), employer]));
  const byName = new Map(listed.map((employer) => [`${employer.system}\n${employer.name.toLowerCase()}`, employer]));
  const employers = new Map<string, Employer>();
  const behind = new Map<string, Ad[]>();
  const ads: Ad[] = [];
  const countries = new Map<string, string>();
  for (const hit of found.hits) {
    const { id, words } = hit.system;
    if (!URL.canParse(hit.url) || !hit.url.startsWith("https://") || isBlocked(hit.url)) continue;
    const host = new URL(hit.url).hostname;
    const address = detect(hit.url);
    const known = (address?.system === id ? byKey.get(`${id}/${address.slug}`) : undefined)
      ?? byKey.get(`${id}/${host}`) ?? byName.get(`${id}\n${hit.company.toLowerCase()}`);
    const slug = address?.system === id ? address.slug : known?.slug;
    const origin = `${id}/${slug ?? host}`;
    if (followed.has(origin) || (slug && isSampleBoard(id, slug))) continue;
    const ad: Ad = { hit, job: adOf(hit, known, cities), origin };
    if (!fits(ad.job, run.choice)) continue;
    if (words !== "live" || !slug) {
      ads.push(ad);
      continue;
    }
    employers.set(origin, known ?? { system: id, slug, name: hit.company || slug, country: hit.country });
    behind.set(origin, [...(behind.get(origin) ?? []), ad]);
    if (hit.country) countries.set(hit.url, hit.country);
  }
  // An employer with an open ad from before is read again, so that an ad it removed is closed. One
  // whose system's file could not be read is read as without the file.
  const open = run.cache.openOrigins((job) => fits(job, run.choice) !== null);
  for (const employer of listed) {
    const key = keyOf(employer);
    if (!followed.has(key) && (open.has(key) || !found.read.has(employer.system))) employers.set(key, employer);
  }
  return { employers: [...employers.values()], behind, ads, countries };
}

/** Closes the ads that a system plyst never lists itself had in the job file and has no more. */
function closeRemoved(run: Run, found: Findings, cities: Cities): void {
  const followed = new Set(run.follows.map(keyOf));
  const hits = Map.groupBy(found.hits, (hit) => hit.system.id);
  for (const system of FILED) {
    if (system.words === "live" || !found.read.has(system.id)) continue;
    const listed = new Set((hits.get(system.id) ?? []).map((hit) => adKey(adOf(hit, undefined, cities))));
    run.cache.closeUnlisted(system.id, listed, (job, origin) => job.filed === true && !followed.has(origin) && fits(job, run.choice) !== null);
  }
}

/**
 * Saves the job file's ads, so that they are listed at once, and then reads the words of each that
 * were not read before: from its own page, a site at a time no faster than one ad a second, or from
 * the file.
 */
async function readAds(
  run: Run, found: Findings, ads: Ad[], over: () => unknown, report: Report, update: () => void, failed: (source: string, message: string) => void,
): Promise<void> {
  for (const [origin, group] of Map.groupBy(ads, (ad) => ad.origin)) run.cache.save(origin, group.map((ad) => ad.job));
  const known = new Map<string, Set<string>>();
  const unread = ads.filter((ad) => {
    if (run.cache.get(`gone/${ad.job.url}`)) {
      run.cache.closeAd(ad.job);
      return false;
    }
    let read = known.get(ad.origin);
    if (!read) known.set(ad.origin, (read = run.cache.readKeys(ad.origin, RULES)));
    return !read.has(adKey(ad.job));
  });
  report.ads.total += unread.length;
  update();

  const done = () => {
    report.ads.read++;
    update();
  };
  const save = (ad: Ad, words: string) => {
    run.cache.save(ad.origin, [{ ...ad.job, reading: readAd(ad.job.title, words, ad.job.countries) }]);
    done();
  };
  const fromFile = async (wanted: Ad[]) => {
    // A part at a time, so that the stop and the time limit hold.
    for (let at = 0; at < wanted.length && !over(); at += 100) {
      const some = wanted.slice(at, at + 100);
      const words = await found.words(some.map((ad) => ad.hit));
      for (const ad of some) {
        const text = plainText(words.get(ad.hit.url) ?? "");
        if (!text) continue;
        // Kept for when the person keeps the job, as no page gives these words again.
        run.cache.set(`words/${ad.job.url}`, text);
        save(ad, text);
      }
    }
  };
  const pageless: Ad[] = [];
  const sites = [...Map.groupBy(unread.filter((ad) => ad.hit.system.words !== "file"), (ad) => provider(ad.job.url)).values()]
    .sort((a, b) => b.length - a.length);
  let next = 0;
  const pages = Array.from({ length: SITES_AT_ONCE }, async () => {
    while (next < sites.length && !over()) {
      let inARow = 0;
      for (const ad of sites[next++]!) {
        if (over() || inARow >= GIVE_UP) break;
        const name = ad.hit.system.name;
        try {
          run.net.slow(ad.job.url, AD_SPACING);
          const reply = await allowed(run.net, ad.job.url);
          if (reply.status === 404 || reply.status === 410) {
            run.cache.set(`gone/${ad.job.url}`, true);
            run.cache.closeAd(ad.job);
            done();
          } else if (reply.status === 200) {
            const words = plainText(description(reply.body) ?? "");
            if (words) save(ad, words);
            else pageless.push(ad);
          } else throw new FeedError(reply.status);
          inARow = 0;
        } catch (error) {
          if (run.stop?.aborted) break;
          // A site that shuts this page to programs is left alone, and nothing is wrong with it.
          if (error instanceof FeedError && error.message === DISALLOWED) continue;
          inARow++;
          failed(name, said(error));
        }
      }
    }
  });
  await Promise.all([...pages, fromFile(unread.filter((ad) => ad.hit.system.words === "file"))]);
  await fromFile(pageless);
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
  const report: Report = { total: 0, read: 0, remaining: 0, ads: { read: 0, total: 0 }, gone: 0, failures: [], stopped: null, requests: 0, bytes: 0, ms: 0 };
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
          answer.seen.add(adKey(job));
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
        failed(employer.name, gone(error) ? "has closed this job page" : said(error));
      }
      update();
    }
  });

  /** `filed` as for `readEmployer`; `unanswered` takes the employers that did not answer. */
  const rounds = async (employers: Employer[], filed?: ReadonlyMap<string, string>, unanswered?: Set<string>) => {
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
            await readEmployer(run, employer, cities, over, false, filed);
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
              unanswered?.add(key);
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

  const listed = async () => {
    const followed = new Set(run.follows.map(keyOf));
    const employers = async () => (await run.files.employers(run.choice)).filter((employer) => !followed.has(keyOf(employer)));
    // "Any title" would fit nearly every ad of the file, so those employers are read as before.
    const found = run.jobFile && !run.choice.anyTitle ? await run.jobFile.find(run.choice, over) : null;
    if (!found) return rounds(await employers());
    const plan = planOf(run, found, await employers(), cities);
    if (!over()) closeRemoved(run, found, cities);
    const unanswered = new Set<string>();
    await Promise.all([
      rounds(plan.employers, plan.countries, unanswered),
      readAds(run, found, plan.ads, over, report, update, failed),
    ]);
    // What an employer did not answer is read ad by ad. Teamtailor's own list numbers its ads
    // otherwise than the file, so its ads wait for the next search.
    const behind = [...unanswered].flatMap((key) => plan.behind.get(key) ?? []).filter((ad) => ad.job.source !== "teamtailor");
    await readAds(run, found, behind, over, report, update, failed);
    if (over()) report.stopped ??= over();
  };

  await Promise.all([...services, ...follows, listed()]);
  report.stopped ??= over() === "person" ? "person" : null;
  update();
  return report;
}
