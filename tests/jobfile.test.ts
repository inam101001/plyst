// Intent (the ask for the open daily job file): a search looks through the file's countries and
// titles by range requests; only the fitting ads and their employers are then read, from the
// employer's feed, the ad's page or the file; an ad that is gone or no longer listed is shown as
// closed; nothing about the search is sent with the requests; a missing or old file, and
// "Any title", leave the employers read as before.
// The files hold real rows of the job file, and the pages and answers are what those employers
// really answered, all cut to what plyst reads.
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Cache } from "../src/jobs/cache.ts";
import { CountryFiles } from "../src/jobs/files.ts";
import { JOB_FILE, JobFile } from "../src/jobs/jobfile.ts";
import { search } from "../src/jobs/search.ts";
import { type Choice, NO_CHOICE } from "../src/shared/search.ts";
import { fixture, recorded } from "./recorded.ts";

const work = mkdtempSync(join(tmpdir(), "plyst-jobfile-"));
const caches: Cache[] = [];
after(() => {
  for (const cache of caches) cache.close();
  rmSync(work, { recursive: true, force: true });
});

// The employers plyst would ask for Germany without the file: one with a fitting ad, one without.
const data = join(work, "data");
mkdirSync(join(data, "countries"), { recursive: true });
copyFileSync(join(import.meta.dirname, "..", "data", "places.txt"), join(data, "places.txt"));
writeFileSync(join(data, "index.txt"), "countries/DE\n");
writeFileSync(join(data, "countries", "DE.txt"), "greenhouse\tisaraerospace\tDE\tIsar Aerospace SE\ngreenhouse\tflexport\tDE\tFlexport\n");
const files = new CountryFiles(data);

const germany: Choice = { ...NO_CHOICE, onSite: true, hybrid: true, countries: ["DE"], titles: ["Data Analyst", "Kreditorenbuchhalter"] };
const manifest = JSON.parse(fixture("jobfile/manifest.json")) as { updated_at: string; by_ats: Record<string, { parquet_size_bytes: number }> };
const HOUR = 60 * 60_000;
const fresh = () => Date.parse(manifest.updated_at) + HOUR;
const binary = (file: string) => readFileSync(join(import.meta.dirname, "fixtures", "jobfile", file));

const PAGES = {
  tagesspiegel: "https://verlagdertagesspiegelgmbh.softgarden.io/job/68347118/Data-Analyst-Product-Business-Intelligence-Datenqualit-t-gn-/",
  eucon: "https://eucon.softgarden.io/job/64048498/Data-Analyst-m-w-d-/",
  porsche: "https://porsche-digital.softgarden.io/job/64701544/Werkstudent-in-w-m-d-Data-Analyst-BI-Analyst/",
};

/** The job file's server and the employers; `later` is the day softgarden's file lost an ad. */
function world(later: boolean) {
  const parquet: Record<string, Buffer> = {
    greenhouse: binary("greenhouse.parquet"), softgarden: binary(later ? "softgarden-next.parquet" : "softgarden.parquet"),
    cornerstone: binary("cornerstone.parquet"),
  };
  const list = structuredClone(manifest);
  list.by_ats.softgarden!.parquet_size_bytes = parquet.softgarden!.length;
  return recorded((url, ask) => {
    if (url === `${JOB_FILE}/manifest.json`) return { body: JSON.stringify(list) };
    if (url.startsWith(JOB_FILE)) {
      const file = parquet[url.split("/").at(-2)!]!;
      const [from, to] = ask.headers!.range!.slice("bytes=".length).split("-").map(Number);
      return { status: 206, headers: { "content-range": `bytes ${from}-${to}/${file.length}` }, data: file.subarray(from, to! + 1) };
    }
    if (url === "https://boards-api.greenhouse.io/v1/boards/isaraerospace/jobs") return { body: fixture("jobfile/greenhouse-board.json") };
    if (url === "https://boards-api.greenhouse.io/v1/boards/isaraerospace/jobs/5077909101") return { body: fixture("jobfile/greenhouse-job.json") };
    if (url === PAGES.tagesspiegel) return { body: fixture("jobfile/softgarden.html") };
    if (url === PAGES.eucon) return { body: fixture("jobfile/softgarden-no-form.html") };
    if (url === PAGES.porsche) return { status: 404 };
  });
}

let folders = 0;
function place() {
  const folder = join(work, `run-${folders++}`);
  mkdirSync(folder);
  const cache = new Cache(join(folder, "ads.db"));
  caches.push(cache);
  return { cache, parts: join(folder, "job-file") };
}

async function run({ cache, parts }: ReturnType<typeof place>, { choice = germany, now = fresh, later = false } = {}) {
  const { net, asked } = world(later);
  const report = await search({ choice, follows: [], net, files, cache, jobFile: new JobFile(parts, net, now) });
  return { report, asked, urls: asked.map((one) => one.url) };
}

const FROM_FILE = new Set(["greenhouse", "softgarden", "cornerstone"]);
const ads = (cache: Cache) => cache.all().filter((job) => FROM_FILE.has(job.source));
const titled = (cache: Cache, title: RegExp) => ads(cache).find((job) => title.test(job.title))!;
const german = (cache: Cache, title: RegExp) => titled(cache, title).reading?.languages.find((one) => one.code === "de")?.need;

const first = place();
const searched = run(first);

test("only the chosen country's ads with a fitting title are listed", async () => {
  await searched;
  assert.deepEqual(ads(first.cache).map((job) => job.title).sort(), [
    "Data Analyst (m/f/d)",
    "Data Analyst (m/w/d)",
    "Data Analyst Product, Business Intelligence & Datenqualität (gn)",
    "Kreditorenbuchhalter (m/w/d)",
    "Werkstudent:in (w/m/d) Data Analyst / BI Analyst",
  ]);
});

test("an ad's words come from the employer's feed, its page, or the file where the page has none", async () => {
  const { report } = await searched;
  // Its feed says German is an advantage; its page carries no job form, so the file's words say it is needed.
  assert.equal(german(first.cache, /m\/f\/d/), "not-needed");
  assert.equal(german(first.cache, /^Data Analyst \(m\/w\/d\)/), "must");
  assert.ok(titled(first.cache, /Datenqualität/).reading);
  // Cornerstone's pages are never asked, so these words are the file's too. They keep their lines, by which
  // the rules tell one requirement from the next, and lose the file's Markdown marks.
  const kept = (title: RegExp) => first.cache.get(`words/${titled(first.cache, title).url}`);
  assert.equal(kept(/Kreditoren/), "Zur Verstärkung an unserem Standort Pforzheim-Birkenfeld suchen wir zum nächstmöglichen Eintrittszeitpunkt einen\nKreditorenbuchhalter (m/w/d)\nin Teilzeit (ca. 20-30 Stunden/Woche)");
  assert.equal(kept(/^Data Analyst \(m\/w\/d\)/), "• Du verfügst über sehr gute Deutsch- und Englischkenntnisse in Wort und Schrift.");
  assert.deepEqual(report.ads, { read: 4, total: 4 });
});

test("only employers and sites with a fitting ad are asked, and the job file is told nothing", async () => {
  const { urls, asked } = await searched;
  assert.deepEqual(urls.filter((url) => /flexport|kyocera|agilita|csod\.com/.test(url)), []);
  const toFile = asked.filter((one) => one.url.startsWith(JOB_FILE));
  assert.deepEqual([...new Set(toFile.map((one) => one.url))].sort(), [
    `${JOB_FILE}/cornerstone/jobs.parquet`, `${JOB_FILE}/greenhouse/jobs.parquet`, `${JOB_FILE}/manifest.json`, `${JOB_FILE}/softgarden/jobs.parquet`,
  ]);
  for (const { ask } of toFile) {
    assert.equal(ask.body, undefined);
    assert.deepEqual(Object.keys(ask.headers ?? {}).filter((name) => !["range", "accept-encoding"].includes(name)), []);
  }
});

test("an ad whose page is gone is shown as closed", async () => {
  await searched;
  assert.equal(titled(first.cache, /^Werkstudent/).closed, true);
  assert.equal(titled(first.cache, /m\/f\/d/).closed, false);
});

test("a second search downloads no part again, and closes an ad a new file no longer lists", async () => {
  const where = place();
  await run(where);
  const again = await run(where);
  assert.deepEqual(again.urls.filter((url) => url.endsWith(".parquet")), []);
  assert.equal(titled(where.cache, /^Data Analyst \(m\/w\/d\)/).closed, false);

  const next = await run(where, { later: true });
  assert.deepEqual([...new Set(next.urls.filter((url) => url.endsWith(".parquet")))], [`${JOB_FILE}/softgarden/jobs.parquet`]);
  assert.equal(titled(where.cache, /^Data Analyst \(m\/w\/d\)/).closed, true);
  assert.equal(titled(where.cache, /Datenqualität/).closed, false);
});

test("a file older than three days leaves every employer read as before", async () => {
  const { urls } = await run(place(), { now: () => Date.parse(manifest.updated_at) + 73 * HOUR });
  assert.deepEqual(urls.filter((url) => url.endsWith(".parquet")), []);
  assert.ok(urls.includes("https://boards-api.greenhouse.io/v1/boards/flexport/jobs"));
});

test("any title does not ask the job file", async () => {
  const { urls } = await run(place(), { choice: { ...germany, titles: [], anyTitle: true } });
  assert.deepEqual(urls.filter((url) => url.startsWith(JOB_FILE)), []);
  assert.ok(urls.includes("https://boards-api.greenhouse.io/v1/boards/flexport/jobs"));
});
