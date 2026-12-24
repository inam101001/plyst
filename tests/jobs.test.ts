// Intent (the ask for job sources): plyst searches only where, and for what, the person chose; says
// when an ad names no country; shows one job once and marks a gone one closed; names each source;
// never reads LinkedIn, Indeed, StepStone or Xing; and a source that is down never stops the others.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Cache } from "../src/jobs/cache.ts";
import { CountryFiles, readEmployers } from "../src/jobs/files.ts";
import { fits, jobFrom } from "../src/jobs/job.ts";
import { readLink } from "../src/jobs/link.ts";
import { listed } from "../src/jobs/list.ts";
import { readCities } from "../src/jobs/places.ts";
import { search } from "../src/jobs/search.ts";
import { detect, system, SYSTEMS } from "../src/jobs/systems.ts";
import { type Choice, NO_CHOICE, readChoice } from "../src/shared/search.ts";
import { fixture, recorded } from "./recorded.ts";

const data = join(import.meta.dirname, "..", "data");
const work = mkdtempSync(join(tmpdir(), "plyst-jobs-"));
const caches: Cache[] = [];
after(() => {
  for (const cache of caches) cache.close();
  rmSync(work, { recursive: true, force: true });
});
function newCache(): Cache {
  const cache = new Cache(join(work, `ads-${caches.length}.db`));
  caches.push(cache);
  return cache;
}

const choose = (choice: Partial<Choice>): Choice => ({ ...NO_CHOICE, anyTitle: true, ...choice });
// An employer as a person follows one; each is a real line of the country files.
const follow = (system: string, slug: string, name: string) => ({ system, slug, name, country: null });
// The city names plyst ships, and no list of employers.
copyFileSync(join(data, "places.txt"), join(work, "places.txt"));
const noFiles = new CountryFiles(work);
const hosts = (asked: { url: string }[]) => [...new Set(asked.map((one) => new URL(one.url).hostname))].sort();

test("before the person chose, nothing is asked", async () => {
  const half: Choice[] = [
    NO_CHOICE,
    { ...NO_CHOICE, onSite: true, anyTitle: true },
    { ...NO_CHOICE, onSite: true, countries: ["DE"] },
    { ...NO_CHOICE, remote: true, anyTitle: true, countries: "world" },
  ];
  for (const choice of half) {
    const { net, asked } = recorded();
    const follows = [follow("greenhouse", "gitlab", "GitLab")];
    await search({ choice, follows, net, files: new CountryFiles(data, net), cache: newCache() });
    assert.deepEqual(asked, []);
  }
});

test("with one country chosen, only the sources of that country are asked", async () => {
  const { net, asked } = recorded();
  const kenya = readEmployers(fixtureData("countries/KE.txt"));
  await search({ choice: choose({ onSite: true, countries: ["KE"] }), follows: [], net, files: new CountryFiles(data, net), cache: newCache() });

  const files = asked.filter((one) => one.url.includes("githubusercontent")).map((one) => one.url.split("/data/")[1]);
  assert.deepEqual(files, ["countries/KE.txt"]);
  const feeds = asked.filter((one) => !one.url.includes("githubusercontent"));
  assert.ok(feeds.length > 0);
  for (const { url } of feeds) {
    assert.ok(kenya.some((employer) => url.includes(employer.slug)), `${url} is not an employer of Kenya's file`);
  }
  // No public service covers Kenya, so none of another country is asked either.
  assert.deepEqual(hosts(asked).filter((host) => /europa|himalayas|teaching|taiwan/.test(host)), []);
});

function fixtureData(file: string): string {
  return fixture(join("..", "..", "data", file));
}

test("a public service is asked only for a country it covers, and for that country alone", async () => {
  const asks = async (countries: string[]) => {
    const { net, asked } = recorded();
    await search({ choice: choose({ onSite: true, countries }), follows: [], net, files: noFiles, cache: newCache() });
    return asked;
  };
  const germany = await asks(["DE"]);
  assert.deepEqual(hosts(germany), ["europa.eu"]);
  assert.deepEqual(JSON.parse(germany[0]!.ask.body!).locationCodes, ["de"]);
  assert.deepEqual(hosts(await asks(["TW"])), ["free.taiwanjobs.gov.tw"]);
  assert.deepEqual(hosts(await asks(["GB"])), ["teaching-vacancies.service.gov.uk"]);
  assert.deepEqual(hosts(await asks(["IN", "BR"])), []);
});

test("remote from Portugal and Canada: no ad that takes people only from elsewhere, and unnamed countries are marked", async () => {
  const { net } = recorded();
  const cache = newCache();
  const choice = choose({ remote: true, remoteFrom: ["CA", "PT"], home: "PT" });
  const follows = [follow("greenhouse", "gitlab", "GitLab"), follow("ashby", "camunda", "Camunda"), follow("workable", "huggingface", "Hugging Face")];
  await search({ choice, follows, net, files: noFiles, cache });
  const jobs = listed(cache.all(), choice);
  const places = jobs.map((job) => job.place);

  assert.ok(places.includes("Remote, Canada"));
  // Takes people from Canada, but not from Portugal where the person lives.
  assert.equal(jobs.find((job) => job.place === "United States; Canada")?.notFromHome, true);
  for (const elsewhere of ["Remote, Netherlands", "Remote, United Kingdom", "Remote, Poland", "Austria", "France", "United States", "Paris, France"]) {
    assert.ok(!places.includes(elsewhere), `an ad for ${elsewhere} is shown`);
  }
  assert.equal(jobs.find((job) => job.place === "Remote")?.countryUnclear, true);
  assert.equal(jobs.find((job) => job.place === "Remote, Canada")?.countryUnclear, false);
});

test("an on-site choice shows no remote ad, and a changed choice shows the other jobs", async () => {
  const { net } = recorded();
  const cache = newCache();
  const follows = [follow("greenhouse", "gitlab", "GitLab"), follow("personio", "personio", "Personio"), follow("ashby", "camunda", "Camunda")];
  const germany = choose({ onSite: true, countries: ["DE"] });
  await search({ choice: choose({ remote: true, remoteFrom: ["DE"] }), follows, net, files: noFiles, cache });
  await search({ choice: germany, follows, net, files: noFiles, cache });
  // An ad that only says "Remote" names no country, so only the kind of work keeps it out.
  assert.ok(!listed(cache.all(), germany).some((job) => job.mode === "remote"));
  assert.deepEqual([...new Set(listed(cache.all(), germany).map((job) => job.place))].filter((place) => place !== "DE").sort(), ["Berlin", "Munich"]);

  const canada = choose({ remote: true, remoteFrom: ["CA"], titles: ["backend engineer"], anyTitle: false });
  await search({ choice: canada, follows, net, files: noFiles, cache });
  assert.deepEqual(listed(cache.all(), canada).filter((job) => job.company === "GitLab").map((job) => job.place), ["Remote, Canada"]);
});

test("one job from two sources appears once, credited to both", async () => {
  const { net } = recorded();
  const [posting] = await system("personio")!.read(net, "personio");
  const cities = readCities(fixtureData("places.txt"));
  const own = jobFrom(posting!, "personio", "Personio", "DE", cities);
  // The same ad as EURES would carry it: its own id and address, the company's legal name.
  const again = jobFrom({ id: "eures-1", title: posting!.title, url: "https://europa.eu/eures/portal/jv-se/jv-details/eures-1", company: "Personio SE & Co. KG", places: ["DE"], countries: ["DE"] }, "eures", "", null, cities);
  const jobs = listed([{ ...again, closed: false }, { ...own, closed: false }], choose({ onSite: true, countries: ["DE"] }));

  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]!.url, "https://personio.jobs.personio.de/job/2919702");
  assert.deepEqual(jobs[0]!.credits.map((credit) => credit.name), ["Personio", "EURES"]);
  assert.equal(jobs[0]!.credits[1]!.credit, "Source: EURES, the European Employment Services portal.");
});

test("an ad its source no longer holds is marked closed and listed last", async () => {
  const cache = newCache();
  const choice = choose({ onSite: true, countries: ["DE"] });
  const follows = [follow("personio", "personio", "Personio")];
  await search({ choice, follows, net: recorded().net, files: noFiles, cache });
  const without = fixture("personio.xml").replace(/<position>\s*<id>2919702<\/id>[\s\S]*?<\/position>/, "");
  const later = recorded((url) => (url.includes("personio") ? { body: without } : undefined));
  await search({ choice, follows, net: later.net, files: noFiles, cache });

  const jobs = listed(cache.all(), choice).filter((job) => job.company.startsWith("Personio"));
  assert.deepEqual(jobs.map((job) => job.closed), [false, true]);
  assert.equal(jobs.at(-1)!.url, "https://personio.jobs.personio.de/job/2919702");

  const goneFeed = recorded((url) => (url.includes("personio") ? { status: 404, body: "" } : undefined));
  await search({ choice, follows, net: goneFeed.net, files: noFiles, cache });
  assert.ok(listed(cache.all(), choice).filter((job) => job.company.startsWith("Personio")).every((job) => job.closed));
});

test("a source that is down does not stop the others, and is named", async () => {
  const { net } = recorded((url) => (url.includes("europa.eu") || url.includes("greenhouse") ? { status: 503, body: "" } : undefined));
  const cache = newCache();
  const choice = choose({ onSite: true, hybrid: true, countries: ["DE", "GB"] });
  const follows = [follow("greenhouse", "gitlab", "GitLab"), follow("personio", "personio", "Personio")];
  const report = await search({ choice, follows, net, files: noFiles, cache });

  assert.deepEqual(report.failures.map((failure) => [failure.source, failure.message]).sort(), [["EURES", "answered 503"], ["GitLab", "answered 503"]]);
  const sources = [...new Set(cache.all().map((job) => job.source))].sort();
  assert.deepEqual(sources, ["personio", "teaching-vacancies"]);
});

test("a search that runs out of time goes on where it stopped", async () => {
  const cache = newCache();
  const choice = choose({ onSite: true, countries: ["KE"] });
  let clock = 0;
  const night = async () => {
    const { net, asked } = recorded();
    // Every request takes a second of the clock, so the night ends partway through the employers.
    const report = await search({ choice, follows: [], net, files: new CountryFiles(data), cache, budgetMs: 100_000, now: () => (clock = asked.length * 1000 + Math.floor(clock / 1_000_000) * 1_000_000) });
    clock += 1_000_000;
    return { report, asked };
  };
  const first = await night();
  assert.equal(first.report.stopped, "time");
  assert.ok(first.report.read > 0 && first.report.remaining > 0);
  const second = await night();
  assert.equal(second.report.total, first.report.total);
  assert.equal(second.report.remaining, first.report.remaining - second.report.read);
  const before = new Set(first.asked.map((one) => one.url));
  assert.deepEqual(second.asked.filter((one) => before.has(one.url) && !one.url.includes("page=")), []);
});

test("every system's feed is read into ads with a title, an address and a place", async () => {
  const expected: Record<string, [string, string]> = {
    greenhouse: ["8985068002", "https://job-boards.greenhouse.io/gitlab/jobs/8985068002"],
    lever: ["6ed76ce8-4156-4b60-b120-403538bd66cd", "https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd"],
    ashby: ["89fb70ec-afbe-475b-a5d8-c2268ee4d7fd", "https://jobs.ashbyhq.com/camunda/89fb70ec-afbe-475b-a5d8-c2268ee4d7fd"],
    workable: ["81B46579FE", "https://apply.workable.com/j/81B46579FE"],
    recruitee: ["2867588", "https://careers.bunq.com/o/"],
    personio: ["2919702", "https://x.jobs.personio.de/job/2919702"],
    teamtailor: ["a471d98a-0064-497e-ab2c-c9eae9e3166c", "https://jobb.1komma5.com/jobs/8786141"],
    manatal: ["L9Y69V66", "https://www.careers-page.com/x/job/L9Y69V66"],
  };
  for (const { id } of SYSTEMS) {
    const [first] = await system(id)!.read(recorded().net, "x");
    assert.equal(first!.id, expected[id]![0], id);
    assert.ok(first!.url.startsWith(expected[id]![1]), `${id}: ${first!.url}`);
    assert.ok(first!.title.length > 3 && first!.places[0]!.length > 2, id);
  }
});

test("a job's address names its system and employer", () => {
  assert.deepEqual(detect("https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd"), { system: "lever", slug: "palantir", job: "6ed76ce8-4156-4b60-b120-403538bd66cd" });
  assert.deepEqual(detect("https://personio.jobs.personio.de/job/2919702"), { system: "personio", slug: "personio", job: "2919702" });
  assert.equal(detect("https://apply.workable.com/j/81B46579FE"), null);
});

test("LinkedIn, Indeed, StepStone and Xing are never read, and a pasted link to one is kept unread", async () => {
  const { net, asked } = recorded();
  for (const url of ["https://www.linkedin.com/jobs/view/4012345678", "https://de.indeed.com/viewjob?jk=1a2b", "https://www.stepstone.co.uk/job/1", "https://www.xing.com/jobs/berlin-1", "https://lnkd.in/abc"]) {
    assert.equal((await readLink(net, url)).unread, true, url);
    await assert.rejects(net.get(url), /never reads/, url);
  }
  assert.deepEqual(asked, []);
});

test("a pasted link to an employer's ad is read from its feed", async () => {
  const { net } = recorded();
  const found = await readLink(net, "https://job-boards.greenhouse.io/gitlab/jobs/8922427002");
  assert.equal(found.title, "Backend Engineer, Source Code: Repository Services (Ruby)");
  assert.equal(found.place, "Remote, Canada");
  assert.equal((await readLink(net, "https://job-boards.greenhouse.io/gitlab/jobs/1")).closed, true);
  // Recruitee addresses name the job in words, and its feed gives another id.
  assert.equal((await readLink(net, "https://bunq.recruitee.com/o/branch-manager-france")).title, "Branch Manager, France");
});

test("a saved choice keeps only real countries, and nothing is ticked for the person", () => {
  assert.deepEqual(readChoice(undefined), NO_CHOICE);
  assert.deepEqual(readChoice({ onSite: true, countries: ["DE", "XX", "DE"], home: "Berlin", titles: [" nurse ", ""] }), { ...NO_CHOICE, onSite: true, countries: ["DE"], titles: ["nurse"] });
});

test("an ad whose place cannot be read stays only for an employer of a chosen country", () => {
  const cities = readCities(fixtureData("places.txt"));
  const choice = choose({ onSite: true, countries: ["DE"] });
  const unread = (country: string) => fits(jobFrom({ id: "1", title: "Account Executive UKI", url: "https://x", places: ["Head office"] }, "personio", "Personio", country, cities), choice);
  assert.equal(unread("DE")?.placeUnclear, true);
  assert.equal(unread("US"), null);
});
