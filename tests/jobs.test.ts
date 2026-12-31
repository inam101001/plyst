// Intent (the ask for job sources): plyst searches only where, and for what, the person chose; says
// when an ad names no country; shows one job once and marks a gone one closed; names each source;
// never reads LinkedIn, Indeed, StepStone or Xing; and a source that is down never stops the others.
import { otherNames, titleMatcher } from "../src/shared/titles.ts";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { gzipSync } from "node:zlib";
import { Cache } from "../src/jobs/cache.ts";
import { CountryFiles, readEmployers, REPOSITORY } from "../src/jobs/files.ts";
import { fits, jobFrom, sameKey } from "../src/jobs/job.ts";
import { readLink } from "../src/jobs/link.ts";
import { Lister } from "../src/jobs/lister.ts";
import { listed as judged } from "../src/jobs/list.ts";
import { BlockedError, Net, transport } from "../src/jobs/net.ts";
import { readCities, whereIs } from "../src/jobs/places.ts";
import { SERVICES } from "../src/jobs/public.ts";
import { search } from "../src/jobs/search.ts";
import { detect, system } from "../src/jobs/systems.ts";
import { rulesFor } from "../src/shared/chat.ts";
import { CODES, countryName } from "../src/shared/countries.ts";
import { type Choice, missing, NO_CHOICE, readChoice } from "../src/shared/search.ts";
import { fixture, recorded } from "./recorded.ts";

const listed = (...args: Parameters<typeof judged>) => judged(...args).jobs;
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

/** Manatal as it answers: 10 jobs a page unless more are asked for, and never more than 100. */
const manatal = (total: number) => recorded((url) => {
  const asked = new URL(url).searchParams;
  const size = Math.min(Number(asked.get("page_size") ?? 10), 100);
  const before = (Number(asked.get("page")) - 1) * size;
  const [job] = (JSON.parse(fixture("manatal.json")) as { results: object[] }).results;
  const results = Array.from({ length: Math.min(size, total - before) }, (_, at) => ({ ...job, hash: `J${before + at}` }));
  return { status: 200, body: JSON.stringify({ count: total, next: before + size < total ? "more" : null, results }) };
});

test("a Manatal employer with thousands of jobs is read to the end of its list", async () => {
  // The largest of the listed employers had 5,551 jobs on 31 December 2026.
  const { net, asked } = manatal(5551);
  const jobs = await system("manatal")!.read(net, "cross-border-talents-23");
  assert.deepEqual([jobs.length, new Set(jobs.map((job) => job.id)).size, jobs.partial, asked.length], [5551, 5551, undefined, 56]);
});

test("a Manatal list longer than plyst reads keeps what was read and calls nothing gone", async () => {
  const jobs = await system("manatal")!.read(manatal(20_000).net, "cross-border-talents-23");
  assert.deepEqual([jobs.length, jobs.partial], [10_000, true]);
});

test("before the person chose, nothing is asked", async () => {
  const half: Choice[] = [
    NO_CHOICE,
    { ...NO_CHOICE, onSite: true, anyTitle: true },
    { ...NO_CHOICE, onSite: true, countries: ["DE"] },
    { ...NO_CHOICE, remote: true, anyTitle: true, countries: ["DE"] },
  ];
  for (const choice of half) {
    const { net, asked } = recorded();
    const follows = [follow("greenhouse", "gitlab", "GitLab")];
    await search({ choice, follows, net, files: new CountryFiles(data, net), cache: newCache() });
    assert.deepEqual(asked, []);
  }
});

test("a person who had chosen the whole world is asked to choose countries", async () => {
  const saved = readChoice({ onSite: true, remote: true, anyTitle: true, countries: "world", remoteFrom: "world" });
  assert.deepEqual([saved.countries, saved.remoteFrom, saved.hadWorld], [[], [], true]);
  assert.deepEqual(missing(saved), ["countries", "remoteFrom"]);
  const { net, asked } = recorded();
  await search({ choice: saved, follows: [], net, files: new CountryFiles(data, net), cache: newCache() });
  assert.deepEqual(asked, []);
  // Saved again and read again, it is still known, so they are still told why.
  assert.deepEqual(readChoice(JSON.parse(JSON.stringify(saved))), saved);
  assert.equal(readChoice({ onSite: true, countries: ["DE"] }).hadWorld, undefined);
});

// A rule such as "never this company" holds in the next search, also under the
// company's legal name.
test("an employer the person never wants is not listed, from any source", async () => {
  const { net } = recorded();
  const [posting] = await system("personio")!.read(net, "personio");
  const cities = readCities(fixtureData("places.txt"));
  // A working student job is hidden at first, so that it is counted unless the rule comes before the count.
  const title = `Working Student ${posting!.title}`;
  const own = jobFrom({ ...posting!, title }, "personio", "Personio", "DE", cities);
  const other = jobFrom({ id: "eures-1", title, url: "https://europa.eu/eures/portal/jv-se/jv-details/eures-1", company: "Personio SE & Co. KG", places: ["DE"], countries: ["DE"] }, "eures", "", null, cities);
  const found = [{ ...own, closed: false }, { ...other, closed: false }];
  const never = (text: string) => [{ id: "r1", kind: "rule", fields: { type: "company", text } }];
  const germany = choose({ onSite: true, countries: ["DE"] });

  const kept = (rules: ReturnType<typeof never>) => judged(found, germany, undefined, [], rules);
  assert.deepEqual(kept(never("Halden Rail")).hidden, { student: 1 });
  assert.deepEqual(kept(never("personio")), { jobs: [], hidden: {} });
});

// docs/decisions.md: "Never this company" leaves that employer's ads out. The rule is what a person would
// type; the names are written with the legal forms employers in the shipped country files end in.
test("a rule finds an employer whatever legal form its name ends in", () => {
  const written = [
    ["Danfoss", "Danfoss A/S"], ["Parent", "Parent ApS"], ["Prodensa Group", "Prodensa Group s.r.o."],
    ["Food Brands", "Food Brands, Lda"], ["Boltcargo India", "Boltcargo India Pvt Ltd"],
    ["Acme", "Acme Pty Ltd"], ["Acme", "Acme Private Limited"], ["Acme", "Acme, S.L."], ["Acme", "Acme Sp. z o.o."],
    ["Acme", "Acme S. r. o."], ["Acme", "Acme Ltda."], ["Acme", "Acme GmbH & Co.KG"], ["SAS", "SAS"],
  ];
  for (const [typed, name] of written) {
    assert.ok(rulesFor([{ id: "r1", kind: "rule", fields: { type: "company", text: typed! } }]).shutsOut(name!), `${typed} against ${name}`);
    const ad = (company: string) => sameKey({ company, title: "Clerk", place: "Berlin", countries: ["DE"] } as unknown as Parameters<typeof sameKey>[0]);
    assert.equal(ad(name!), ad(typed!), `one employer: ${typed} and ${name}`);
  }
});

test("with one country chosen, only the sources of that country are asked", async () => {
  const { net, asked } = recorded();
  const kenya = readEmployers(fixtureData("countries/KE.txt"));
  await search({ choice: choose({ onSite: true, countries: ["KE"] }), follows: [], net, files: new CountryFiles(data, net), cache: newCache() });

  const files = asked.filter((one) => one.url.includes("githubusercontent")).map((one) => one.url.split("/data/")[1]);
  // Besides the two files every search reads: the city names, and which country files there are.
  assert.deepEqual(files, ["places.txt", "index.txt", "countries/KE.txt"]);
  const feeds = asked.filter((one) => !one.url.includes("githubusercontent"));
  assert.ok(feeds.length > 0);
  for (const { url } of feeds) {
    // A job page's host is asked for its robots file first, which names no employer.
    if (!url.endsWith("/robots.txt")) assert.ok(kenya.some((employer) => asksFor(url, employer)), `${url} is not an employer of Kenya's file`);
  }
  // No public service covers Kenya, so none of another country is asked either.
  assert.deepEqual(hosts(asked).filter((host) => /europa\.eu|himalayas\.app|teaching-vacancies|taiwanjobs/.test(host)), []);
});

// The systems that give each employer a host under their own domain.
const OWN_HOST: Record<string, string> = {
  bamboohr: "bamboohr.com", breezy: "breezy.hr", gupy: "gupy.io", jazzhr: "applytojob.com", keka: "keka.com",
  personio: "jobs.personio.de", pinpoint: "pinpointhq.com", recruitee: "recruitee.com", teamtailor: "teamtailor.com",
};

/**
 * Whether a request is for this employer. A slug holds a host, or a name in the address; several
 * parts, such as a host and a site, are joined by "%2F".
 */
function asksFor(url: string, employer: { system: string; slug: string }): boolean {
  const { hostname, pathname } = new URL(url);
  const parts = decodeURIComponent(employer.slug).split("/");
  if (OWN_HOST[employer.system]) return hostname === `${employer.slug}.${OWN_HOST[employer.system]}`.toLowerCase();
  const hosted = parts[0]!.includes(".") && hostname === parts[0]!.toLowerCase();
  if (parts[0]!.includes(".") && !hosted) return false;
  const path = pathname.toLowerCase().split("/");
  return parts.slice(hosted ? 1 : 0).every((part) => path.includes(part.toLowerCase()));
}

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
  assert.deepEqual(hosts(germany), ["europa.eu", "www.stellenonline.de"]);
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
  // A talent pool, so it is hidden at first and listed once its reason is pressed.
  const pool = judged(cache.all(), choice, undefined, ["pool"]).jobs.find((job) => job.place === "Remote");
  assert.deepEqual([pool?.hidden, pool?.countryUnclear], ["pool", true]);
  assert.equal(jobs.find((job) => job.place === "Remote, Canada")?.countryUnclear, false);
  // Worded as ads word it: "anywhere" within one country is not the whole world.
  for (const place of ["Anywhere in the US", "Global Remote (US)"]) {
    assert.equal(fits(jobFrom({ id: "1", title: "Engineer", url: "https://x", places: [place] }, "ashby", "Camunda", null, new Map()), choice), null, place);
  }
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
  assert.deepEqual([...new Set(listed(cache.all(), germany).map((job) => job.place))].filter((place) => place !== "DE").sort(), ["Alfhausen", "Berlin", "Hamburg", "Munich", "Neukloster", "Radeberg"]);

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
  assert.deepEqual(sources, ["personio", "stellenonline", "teaching-vacancies"]);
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
  // A system the first night did not get through goes on; one it got through starts again.
  const kenya = readEmployers(fixtureData("countries/KE.txt"));
  // Those told by their host first, the ones naming a site on it before the rest: a name such as
  // "careers" is also a word of another employer's address.
  const hosted = (one: { system: string; slug: string }) => (OWN_HOST[one.system] || one.slug.includes(".") ? 1 + one.slug.split("%2F").length : 0);
  const byHost = [...kenya].sort((one, other) => hosted(other) - hosted(one));
  const employerOf = (url: string) => byHost.find((employer) => asksFor(url, employer))!;
  const reached = new Set(first.asked.filter((one) => !one.url.endsWith("/robots.txt")).map((one) => employerOf(one.url)));
  const unfinished = new Set(kenya.filter((employer) => !reached.has(employer)).map((employer) => employer.system));
  const again = second.asked.filter((one) => !one.url.endsWith("/robots.txt") && reached.has(employerOf(one.url)) && unfinished.has(employerOf(one.url).system) && !one.url.includes("page="));
  assert.ok(unfinished.size > 0);
  assert.deepEqual(again, []);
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
  // The job pages without a feed are read in pages.test.ts.
  for (const id of Object.keys(expected)) {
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

// From the ask for followed employers whose lists name no place, as Beisen's do.
test("a followed employer's job that names no place is listed and marked, for as long as they are followed", async () => {
  const cache = newCache();
  // No public service covers China, and no country file does either.
  const choice = choose({ onSite: true, countries: ["CN"] });
  await search({ choice, follows: [follow("beisen", "chery", "Chery")], net: recorded().net, files: noFiles, cache });
  const shown = (follows: string[]) => listed(cache.all(new Set(follows)), choice).map((job) => [job.title, job.placeUnclear]).sort();
  assert.deepEqual(shown(["beisen/chery"]), [["主管设备工程师(J28615)", true], ["人力资源助理（奇瑞汽车本部）(J33949)", true]]);
  assert.deepEqual(shown([]), []);
});

test("a state, a province or a longer name is not read as the country inside it", () => {
  const cities = readCities(fixtureData("places.txt"));
  const places: [string, string[]][] = [
    ["Atlanta, Georgia", ["US"]], ["Tbilisi, Georgia", ["GE"]], ["Jersey City, NJ", ["US"]], ["Newark, New Jersey", ["US"]],
    ["Albuquerque, New Mexico", ["US"]], ["Providence, Rhode Island", ["US"]], ["Staten Island, NY", ["US"]],
    ["Sydney, New South Wales, Australia", ["AU"]], ["Belfast, Northern Ireland", ["GB"]],
    ["Vancouver, BC, CA", ["CA"]], ["Melbourne, AU", ["AU"]], ["Dublin, IE", ["IE"]], ["Berlin, DE", ["DE"]], ["Wilmington, DE", ["US"]],
    ["Paris, TX", ["FR", "US"]], ["Nowheresville, CA", ["US"]],
    // A code that is also a country's adds nothing after a town known elsewhere, and a state's adds its own.
    ["Belo Horizonte, MG", ["BR"]], ["Porto Alegre, RS", ["BR"]], ["Curitiba, PR", ["BR"]], ["Saskatoon, SK", ["CA"]], ["Luzern, LU", ["CH"]],
    ["Basel, BS", ["CH"]], ["Torino, TO", ["IT"]], ["Pune, MH", ["IN"]], ["Adelaide, SA", ["AU"]], ["Perth, WA", ["AU", "US"]], ["Milano, MI", ["IT", "US"]],
    ["Vake, Tbilisi, Georgia", ["GE"]],
    // Each side of "/", "or" and "and" is its own place, and a region counts only by itself.
    ["London, UK or New York, NY", ["GB", "US"]], ["Toronto, Canada / Austin, TX", ["CA", "US"]], ["Lebanon, NH", ["US"]], ["Holland, MI", ["US"]], ["London (EMEA)", ["GB"]],
    // A state's code after a town plyst does not know, and town names one country mostly means.
    ["Cambridge, MA", ["US"]], ["Santa Clara, CA", ["US"]], ["Richmond, VA", ["US"]], ["Savannah, GA", ["US"]], ["Portland, OR (Hybrid)", ["US"]], ["New York; London", ["GB", "US"]], ["Tbilisi, Georgia; New York, NY", ["GE", "US"]], ["Georgia; United States", ["GE", "US"]],
  ];
  for (const [text, countries] of places) assert.deepEqual(whereIs(text, cities).countries, countries, text);
});

// Places and addresses as Canonical, JustMarkets and GitLab wrote them in their feeds in December 2026.
test("a home-based location is remote, a part of Africa is not all of it, and KSA and U.S are read", () => {
  const cities = readCities(fixtureData("places.txt"));
  const ad = (title: string, place: string) => jobFrom({ id: "1", title, url: "https://x", places: [place] }, "greenhouse", "Canonical", null, cities);
  const home = ad("Storytelling and narrative lead", "Home based - EMEA");
  assert.equal(home.mode, "remote");
  assert.ok(Array.isArray(home.accepts) && home.accepts.includes("KE") && !home.accepts.includes("US"));
  const north = whereIs("Middle East & North Africa", cities).countries;
  assert.ok(north.includes("EG") && north.includes("AE") && !north.includes("KE"));
  const south = whereIs("Sub-Saharan Africa", cities).countries;
  assert.ok(south.includes("KE") && !south.includes("EG"));
  assert.deepEqual(ad("Customer Success Engineer, MEA", "Remote, KSA").accepts, ["SA"]);
  // As two employer feeds wrote it, without the last full stop.
  assert.deepEqual(ad("Software Engineer", "U.S Remote ").accepts, ["US"]);
});

test("a title word of six letters or more also finds it at the end of a longer word", () => {
  const titles = (JSON.parse(fixture("eures.json")) as { jvs: { title: string }[] }).jvs.map((ad) => ad.title);
  const found = (wanted: string) => titles.filter((title) => titleMatcher({ titles: [wanted], languages: [] })(title)).map((title) => title.split(" ")[0]);
  assert.deepEqual(found("Projektleiter"), ["Gesamtprojektleiter", "Gesamtprojektleiter"]);
  assert.deepEqual(found("Leiter"), ["Gesamtprojektleiter", "Gesamtprojektleiter"]);
  assert.deepEqual(found("Techniker"), ["Servicetechniker"]);
  // Five letters: "Servicetechniker" only ends with them.
  assert.deepEqual(found("niker"), []);
  // Four letters: "Infra-Nordwest" has no word "West", and "Nordwest" only ends with it.
  assert.deepEqual(found("West"), []);
});

test("every country's English name reads as that country", () => {
  for (const code of CODES) assert.deepEqual(whereIs(countryName(code)).countries, [code], countryName(code));
  for (const [written, code] of [["Bosnia and Herzegovina", "BA"], ["Trinidad and Tobago", "TT"], ["Democratic Republic of the Congo", "CD"]]) {
    assert.deepEqual(whereIs(written!).countries, [code], written);
  }
  // Not a code any choice holds.
  assert.deepEqual(jobFrom({ id: "1", title: "Engineer", url: "https://x", places: [], countries: ["UK"] }, "ashby", "Camunda", null, new Map()).countries, ["GB"]);
});

// Three searches of Kenya's employers with some feeds failing; the addresses each one asked.
async function threeSearches(fails: (url: string) => boolean): Promise<string[][]> {
  const cache = newCache();
  const searches: string[][] = [];
  for (let night = 0; night < 3; night++) {
    const { net, asked } = recorded((url) => (fails(url) ? { status: 500, body: "" } : undefined));
    await search({ choice: choose({ onSite: true, countries: ["KE"] }), follows: [], net, files: new CountryFiles(data), cache });
    searches.push(asked.map((one) => one.url));
  }
  return searches;
}

test("several failing employers, or a system that is down, hold nobody else back", async () => {
  const greenhouse = readEmployers(fixtureData("countries/KE.txt")).filter((employer) => employer.system === "greenhouse");
  assert.ok(greenhouse.length > 9);
  const nine = greenhouse.slice(0, 9).map((employer) => `/boards/${employer.slug}/`);
  const cases: Record<string, (url: string) => boolean> = {
    "nine employers": (url) => nine.some((part) => url.includes(part)),
    "a whole system": (url) => url.includes("greenhouse"),
  };
  for (const [name, fails] of Object.entries(cases)) {
    const [first, ...later] = await threeSearches(fails);
    const others = first!.filter((url) => !url.includes("greenhouse"));
    assert.ok(others.length > 0);
    for (const urls of later) assert.deepEqual(urls.filter((url) => !url.includes("greenhouse")).sort(), others.sort(), name);
    // Once their system has answered, every one of them is still asked.
    if (name === "nine employers") assert.ok(nine.every((part) => later[1]!.some((url) => url.includes(part))), name);
  }
});

test("the person's stop holds inside a public service and for followed employers", async () => {
  const stop = new AbortController();
  const { net, asked } = recorded((url) => (url.includes("europa.eu") ? (stop.abort(), undefined) : undefined));
  const choice = choose({ onSite: true, countries: ["DE"], titles: ["Gesamtprojektleiter", "Vermessungsingenieur"], anyTitle: false });
  const follows = ["personio", "gitlab", "a", "b", "c", "d"].map((slug) => follow("personio", slug, slug));
  await search({ choice, follows, net, files: noFiles, cache: newCache(), stop: stop.signal });

  assert.equal(asked.filter((one) => one.url.includes("europa.eu")).length, 1);
  // Those already being read finish; no further one is started.
  assert.equal(asked.filter((one) => one.url.includes("personio")).length, 4);
});

test("what a service answered before it failed is kept", async () => {
  const answer = JSON.parse(fixture("eures.json")) as { jvs: object[] };
  // A full first page of a long answer, and then the service fails.
  const first = JSON.stringify({ numberRecords: 5000, jvs: Array.from({ length: 50 }, (_, index) => answer.jvs[index % answer.jvs.length]) });
  let calls = 0;
  const { net } = recorded((url) => (url.includes("europa.eu") ? (++calls === 1 ? { body: first } : { status: 503, body: "" }) : undefined));
  const cache = newCache();
  const choice = choose({ onSite: true, countries: ["DE"] });
  const report = await search({ choice, follows: [], net, files: noFiles, cache });

  assert.equal(listed(cache.all(), choice).filter((job) => job.credits.some((credit) => credit.name === "EURES")).length, 4);
  assert.deepEqual(report.failures.map((failure) => failure.source), ["EURES"]);
});

test("with only hybrid work chosen, no service that lists on-site ads alone is asked", async () => {
  const { net, asked } = recorded();
  await search({ choice: choose({ hybrid: true, countries: ["DE", "GB", "TW"] }), follows: [], net, files: noFiles, cache: newCache() });
  assert.deepEqual(asked, []);
});

test("a title the time did not reach is asked first the next time", async () => {
  const cache = newCache();
  const choice = choose({ onSite: true, countries: ["AT"], titles: ["Gesamtprojektleiter", "Vermessungsingenieur", "Gleisbau"], anyTitle: false });
  const night = async () => {
    const { net, asked } = recorded();
    // Every request takes a second, so the time is up after two titles.
    const report = await search({ choice, follows: [], net, files: noFiles, cache, budgetMs: 1500, now: () => asked.length * 1000 });
    return { report, titles: asked.map((one) => JSON.parse(one.ask.body!).keywords[0].keyword as string) };
  };
  const first = await night();
  assert.deepEqual([first.report.stopped, first.titles], ["time", choice.titles.slice(0, 2)]);
  assert.equal((await night()).titles[0], "Gleisbau");
});

test("a long refusal is waited out by no later request once it has passed, nor by a pasted link", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-01T00:00:00Z") });
  let refuse = true;
  const sent: string[] = [];
  const net = new Net(async (url) => {
    // The other source Germany asks is not what is counted here.
    if (url.includes("europa.eu") || url.includes("ashbyhq")) sent.push(url);
    return { status: refuse ? 429 : 200, headers: { "retry-after": "3600" }, body: fixture("eures.json"), bytes: 1 };
  }, async () => {});
  const cache = newCache();
  await search({ choice: germany, follows: [], net, files: noFiles, cache });
  assert.equal(sent.length, 1);
  // Between searches a request gives up at once instead of waiting an hour.
  assert.equal((await net.get("https://europa.eu/eures")).status, 429);
  assert.equal(sent.length, 1);

  context.mock.timers.tick(3_601_000);
  refuse = false;
  await search({ choice: germany, follows: [], net, files: noFiles, cache });
  assert.equal(sent.length, 2);
  assert.ok(listed(cache.all(), germany).length > 0);
});

type Eures = { numberRecords: number; jvs: { id: string; title: string; creationDate: number }[] };
const eures = () => JSON.parse(fixture("eures.json")) as Eures;
const germany = choose({ onSite: true, countries: ["DE"] });
const answering = (answer: Eures) => recorded((url) => (url.includes("europa.eu") ? { body: JSON.stringify(answer) } : undefined)).net;
const closedIds = (cache: Cache) => cache.all().filter((job) => job.closed).map((job) => job.id);

test("an ad missing from the newest of a long answer is closed, and an older one is not", async () => {
  const cache = newCache();
  await search({ choice: germany, follows: [], net: answering(eures()), files: noFiles, cache });
  const [newest, second, third, oldest] = eures().jvs;
  // Too many ads to read them all: every page is full, and neither the second nor the oldest is among them.
  const page = Array.from({ length: 50 }, (_, index) => [newest!, third!][index % 2]!);
  const unread = { ...third!, id: oldest!.id.replace(/.$/, "x"), creationDate: oldest!.creationDate - 1 };
  await search({ choice: germany, follows: [], net: answering({ numberRecords: 5000, jvs: [...page.slice(1), unread] }), files: noFiles, cache });
  assert.deepEqual(closedIds(cache).sort(), [second!.id, oldest!.id].sort());
});

test("an answer about one title closes nothing found under another", async () => {
  const cache = newCache();
  const all = eures();
  const titled = (titles: string[]) => choose({ onSite: true, countries: ["DE"], titles, anyTitle: false });
  await search({ choice: titled(["Gesamtprojektleiter"]), follows: [], net: answering(all), files: noFiles, cache });
  // EURES's own word search for another title does not return them, though plyst's title match would.
  await search({ choice: titled(["Gleisbau"]), follows: [], net: answering({ numberRecords: 1, jvs: [all.jvs[2]!] }), files: noFiles, cache });
  assert.deepEqual(closedIds(cache), []);
});

test("an ad that no source listed for a month is no longer shown as open", async () => {
  let now = Date.parse("2026-11-01T00:00:00Z");
  const cache = new Cache(join(work, "stale.db"), () => now);
  caches.push(cache);
  await search({ choice: germany, follows: [], net: answering(eures()), files: noFiles, cache });
  now += 29 * 86_400_000;
  assert.ok(listed(cache.all(), germany).every((job) => !job.closed));
  now += 2 * 86_400_000;
  assert.ok(listed(cache.all(), germany).every((job) => job.closed));
});

test("an ad that names a country and also anywhere takes people from everywhere", () => {
  const ad = jobFrom({ id: "1", title: "Engineer", url: "https://x", places: ["Worldwide", "Berlin, Germany"], mode: "remote" }, "ashby", "Camunda", null, new Map());
  assert.equal(ad.accepts, "anywhere");
});

test("an ad that moved is shown where it is now", async () => {
  const cache = newCache();
  const follows = [follow("personio", "personio", "Personio")];
  await search({ choice: germany, follows, net: recorded().net, files: noFiles, cache });
  const moved = fixture("personio.xml").replace("<office>Munich</office>", "<office>Madrid</office>");
  const later = recorded((url) => (url.includes("personio") ? { body: moved } : undefined));
  await search({ choice: germany, follows, net: later.net, files: noFiles, cache });
  assert.ok(!listed(cache.all(), germany).some((job) => job.url.endsWith("/2919702")));
});

test("a job the employer removed is closed although EURES still lists it", async () => {
  const [posting] = await system("personio")!.read(recorded().net, "personio");
  const cities = readCities(fixtureData("places.txt"));
  const own = jobFrom(posting!, "personio", "Personio", "DE", cities);
  const copy = jobFrom({ id: "eures-1", title: posting!.title, url: "https://europa.eu/eures/1", company: "Personio", places: ["DE"], countries: ["DE"] }, "eures", "", null, cities);
  const jobs = listed([{ ...copy, closed: false }, { ...own, closed: true }], germany);
  assert.deepEqual(jobs.map((job) => job.closed), [true]);
});

test("a newer list in the repository still works, without the systems this version does not know", async () => {
  const real = fixtureData("countries/KE.txt");
  const cities = fixtureData("places.txt");
  const served: Record<string, string> = {
    "index.txt": "countries/KE\n",
    "places.txt": `${cities}kisumu-east\tKE\n`,
    "countries/KE.txt": `${real}latersystem\tacme\tKE\tAcme\n`,
  };
  const net = new Net(async (url) => {
    const body = served[url.slice(REPOSITORY.length + 1)] ?? "";
    return { status: body ? 200 : 404, headers: {}, body, bytes: body.length };
  }, async () => {});
  // Nothing shipped: everything read here came from the repository.
  const files = new CountryFiles(join(work, "nothing-shipped"), net);
  assert.equal((await files.cities()).get("kisumu-east"), "KE");
  const employers = await files.employers(choose({ onSite: true, countries: ["KE"] }));
  assert.deepEqual(employers, readEmployers(real));
});

test("after a refusal every request to that provider waits, and one too long is left for next time", async () => {
  const pauses: number[] = [];
  let sent = 0;
  const refusing = (after: string) => new Net(async () => {
    sent++;
    return { status: sent === 1 ? 429 : 200, headers: { "retry-after": after }, body: "", bytes: 0 };
  }, (ms) => {
    pauses.push(ms);
    // A real wait outlasts the first answer; a turn of the event loop does too.
    return new Promise((done) => setImmediate(done));
  });

  const net = refusing("30");
  await Promise.all([net.get("https://api.ashbyhq.com/a"), net.get("https://api.ashbyhq.com/b")]);
  // The one already waiting its turn and the retry both sit out the half minute.
  assert.equal(pauses.filter((ms) => ms > 25_000).length, 2);

  sent = 0;
  const hurried = refusing("3600");
  hurried.until = Date.now() + 60_000;
  assert.equal((await hurried.get("https://api.ashbyhq.com/a")).status, 429);
  assert.equal((await hurried.get("https://api.ashbyhq.com/b")).status, 429);
  assert.equal(sent, 1);
});

test("redirects are followed, one to a board plyst never reads is not, and a huge answer is refused", async (context) => {
  const server = createServer((call, reply) => {
    if (call.url === "/short.example/x") return void reply.writeHead(302, { location: "https://www.linkedin.com/jobs/view/1" }).end();
    if (call.url === "/moved.example/a") return void reply.writeHead(301, { location: "https://moved.example/b" }).end();
    if (call.url === "/broken.example/") return void reply.writeHead(302, { location: "http://" }).end();
    if (call.url === "/big.example/") return void reply.writeHead(200, { "content-encoding": "gzip" }).end(gzipSync(Buffer.alloc(2_000_000)));
    reply.end("<title>Night nurse</title>");
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  context.after(() => server.close());
  const { port } = server.address() as { port: number };
  const send = ((address: string, options: object, answer: () => void) => {
    const url = new URL(address);
    return request(`http://127.0.0.1:${port}/${url.host}${url.pathname}`, options, answer);
  }) as typeof import("node:https").request;
  const net = new Net(transport(send, 1_000_000), async () => {});

  assert.equal((await readLink(net, "https://moved.example/a")).title, "Night nurse");
  assert.equal((await net.get("https://moved.example/a")).url, "https://moved.example/b");
  assert.equal((await readLink(net, "https://short.example/x")).unread, true);
  await assert.rejects(net.get("https://short.example/x"), BlockedError);
  await assert.rejects(net.get("https://broken.example/"), /Invalid URL/);
  await assert.rejects(net.get("https://big.example/"), /larger than|too large|buffer/i);
});

test("an ad its employer left off the list is not called closed", async () => {
  const feed = JSON.parse(fixture("ashby.json")) as { jobs: { id: string; isListed: boolean; title: string }[] };
  const unlisted = feed.jobs[0]!;
  unlisted.isListed = false;
  const { net } = recorded((url) => (url.includes("ashbyhq") ? { body: JSON.stringify(feed) } : undefined));
  const found = await readLink(net, `https://jobs.ashbyhq.com/camunda/${unlisted.id}`);
  assert.deepEqual([found.closed, found.title], [false, unlisted.title]);
  // A search still leaves it out.
  assert.ok((await system("ashby")!.read(net, "camunda")).every((job) => job.id !== unlisted.id));
});

test("an embedded Greenhouse board names its employer, not 'embed'", () => {
  assert.deepEqual(detect("https://boards.greenhouse.io/embed/job_board?for=gemini"), { system: "greenhouse", slug: "gemini", job: undefined });
  assert.equal(detect("https://boards.greenhouse.io/embed/job_board"), null);
});

// A wait that only the person's stop ends: the first one presses it.
const stoppingAtTheFirstWait = (bodies: Record<string, string>) => {
  const stop = new AbortController();
  const asked: string[] = [];
  const net = new Net(async (url) => {
    asked.push(url);
    const body = Object.entries(bodies).find(([part]) => url.includes(part))?.[1] ?? "";
    return { status: body ? 200 : 404, headers: {}, body, bytes: body.length };
  }, () => {
    stop.abort();
    return new Promise(() => {});
  });
  return { net, asked, stop: stop.signal };
};

// From the page's Stop button: a stopped search ends now, and what it did not read is not a failure.
test("Stop ends a search's wait for its turn, and the employer it did not reach is read the next time", async () => {
  const folder = join(work, "two-employers");
  mkdirSync(join(folder, "countries"), { recursive: true });
  copyFileSync(join(data, "places.txt"), join(folder, "places.txt"));
  writeFileSync(join(folder, "index.txt"), "countries/US\n");
  const lines = fixtureData("countries/US.txt").split("\n").filter((line) => line.startsWith("lever\t")).slice(0, 2);
  writeFileSync(join(folder, "countries", "US.txt"), `${lines.join("\n")}\n`);
  const choice = choose({ onSite: true, countries: ["US"] });
  const cache = newCache();
  const files = new CountryFiles(folder);

  const cut = stoppingAtTheFirstWait({ "api.lever.co": fixture("lever.json") });
  const report = await search({ choice, follows: [], net: cut.net, files, cache, stop: cut.stop });
  assert.deepEqual([report.stopped, report.read, report.remaining, report.failures], ["person", 1, 1, []]);
  assert.equal(cut.asked.length, 1);

  const later = recorded();
  await search({ choice, follows: [], net: later.net, files, cache });
  assert.deepEqual(later.asked.map((one) => one.url.split("?")[0]), [`https://api.lever.co/v0/postings/${readEmployers(lines.join("\n")).find((one) => !cut.asked[0]!.includes(`/${one.slug}?`))!.slug}`]);
});

test("Stop ends a public service's wait without naming it as down", async () => {
  const cut = stoppingAtTheFirstWait({ "europa.eu": fixture("eures.json") });
  const choice = choose({ onSite: true, countries: ["AT"], titles: ["Gesamtprojektleiter", "Gleisbau"], anyTitle: false });
  const report = await search({ choice, follows: [], net: cut.net, files: noFiles, cache: newCache(), stop: cut.stop });
  assert.deepEqual([report.stopped, report.failures, cut.asked.length], ["person", [], 1]);
});

test("a link pasted while a search waits out a refusal is not held for as long as the search has", async () => {
  let sent = 0;
  const pauses: number[] = [];
  const net = new Net(async () => {
    sent++;
    return { status: 429, headers: { "retry-after": "600" }, body: "", bytes: 0 };
  }, (ms) => {
    pauses.push(ms);
    return new Promise(() => {});
  });
  net.until = Date.now() + 30 * 60_000;
  void net.get("https://api.ashbyhq.com/a");
  await new Promise((done) => setImmediate(done));
  assert.equal(pauses.length, 1);
  assert.equal((await net.aside().get("https://api.ashbyhq.com/b")).status, 429);
  assert.deepEqual([sent, pauses.length], [1, 1]);
});

const turn = (ms: number) => new Promise((done) => setTimeout(done, ms));

test("a list that could not be made is told, and is made when asked again", async () => {
  let fails = true;
  const list = new Lister(async () => {
    if (fails) throw new Error("database is locked");
    return { jobs: [], total: 0, hidden: {} };
  }, () => {});
  assert.deepEqual([(await list.results(germany, 100, true)).listing, list.broken], [false, "database is locked"]);
  fails = false;
  assert.deepEqual([(await list.results(germany, 100, true)).listing, list.broken], [false, null]);
  list.close();
});

test("while a search runs, a list that took long to make is made again less often", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-01T00:00:00Z") });
  let made = 0;
  const list = new Lister(async () => {
    made++;
    // As long as a list for many countries takes.
    context.mock.timers.tick(9_000);
    return { jobs: [], total: 0, hidden: {} };
  }, () => {});
  await list.results(germany, 100, true);
  list.saved();
  context.mock.timers.tick(10_000);
  await list.results(germany, 100, true);
  assert.equal(made, 1);
  context.mock.timers.tick(30_000);
  await list.results(germany, 100, true);
  assert.equal(made, 2);
  list.close();
});

test("a list nobody asked for loses its thread, not the rows shown, and never while it is being made", async () => {
  const cache = newCache();
  await search({ choice: germany, follows: [], net: answering(eures()), files: noFiles, cache });
  const jobs = listed(cache.all(), germany);
  const asks: boolean[] = [];
  let released = 0;
  const list = new Lister(async (ask) => {
    asks.push(ask.again);
    await turn(120);
    return { jobs: jobs.slice(0, ask.most), total: jobs.length, hidden: {} };
  }, () => released++, { wait: 1, idle: 40 });
  await list.results(germany, 1, false);
  await turn(80);
  assert.equal(released, 0);
  await turn(150);
  assert.equal(released, 1);
  // Opening an ad asks for the same rows: they are there, and no thread is started for them.
  assert.deepEqual(await list.results(germany, 1, false), { results: jobs.slice(0, 1), total: jobs.length, hidden: {}, listing: false });
  assert.deepEqual(asks, [true]);
  // "Show more" needs the new thread, which holds no list yet and so reads the saved ads.
  await list.results(germany, 2, false);
  assert.deepEqual(asks, [true, true]);
  await turn(200);
  list.close();
});

// Intent (the ask to show only the jobs that fit, and the decided limit of 30 minutes for a search): an
// ad's words are read once, at most 40 for each employer in one search, and not after its time is up.
test("ads' words are fetched at most 40 an employer a search, once each, and not past the search's time", async () => {
  const posting = (JSON.parse(fixture("greenhouse.json")) as { jobs: object[] }).jobs[0]!;
  const jobs = Array.from({ length: 45 }, (_, at) => ({ ...posting, id: at + 1 }));
  const answer = (url: string) => ({ body: JSON.stringify(/\/jobs\/\d+/.test(url) ? { content: "German is a plus" } : { jobs }) });
  const wordsAsked = (asked: { url: string }[]) => asked.filter((one) => /\/jobs\/\d+/.test(one.url)).length;
  const choice = choose({ remote: true, remoteFrom: ["NL"] });
  const followed = [follow("greenhouse", "gitlab", "GitLab")];
  const late = recorded(answer);
  await search({ choice, follows: followed, net: late.net, files: noFiles, cache: newCache(), budgetMs: 10_000, now: () => late.asked.length * 4000 });
  assert.ok(wordsAsked(late.asked) < 5, `${wordsAsked(late.asked)} fetched after the time was up`);
  const cache = newCache();
  const counts: number[] = [];
  for (let night = 0; night < 3; night++) {
    const { net, asked } = recorded(answer);
    await search({ choice, follows: followed, net, files: noFiles, cache });
    counts.push(wordsAsked(asked));
  }
  assert.deepEqual(counts, [40, 5, 0]);
});

// Intent (read what an ad asks without asking a source more than needed): Workable gives the words of
// all an employer's ads in one answer.
test("Workable's detailed list is asked once for all of an employer's ads", async () => {
  const { net, asked } = recorded();
  const choice = choose({ onSite: true, hybrid: true, remote: true, countries: ["GR", "US", "GB", "DE"], remoteFrom: ["GR", "US", "GB", "DE"] });
  const cache = newCache();
  await search({ choice, follows: [follow("workable", "workable", "Workable")], net, files: noFiles, cache });
  assert.ok(cache.all().length > 1);
  assert.equal(asked.filter((one) => one.url.includes("details=true")).length, 1);
});

// Intent (the plan's "one press shows them"): a press made while the list is being made is not lost.
test("a reason pressed while the list is still being made is asked for again", async () => {
  const germany = choose({ onSite: true, countries: ["DE"] });
  const list = new Lister(async () => {
    await new Promise((done) => setTimeout(done, 50));
    return { jobs: [], total: 0, hidden: {} };
  }, () => {}, { wait: 200 });
  await list.results(germany, 100, false);
  const slow = list.results(germany, 100, false, [], undefined, ["student"]);
  const second = await list.results(germany, 100, false, [], undefined, ["student", "lead"]);
  await slow;
  assert.equal(second.listing, true);
  list.close();
});

// Intent (the ask for many good jobs in Germany, above all ones where English is enough): EURES is asked
// for the jobs searched for, not for any ad that mentions a word of them; its ads' words are read for the
// language; and a person who speaks little German also reaches ads that name English.
type Keyword = { keyword: string; specificSearchCode: string };
type Question = { locationCodes: string[]; keywords: Keyword[] };
const questions = (asked: { ask: { body?: string } }[]) => asked.map((one) => JSON.parse(one.ask.body!) as Question);
const inTitle = (...words: string[]) => words.map((keyword) => ({ keyword, specificSearchCode: "TITLE" }));
const namingEnglish = { keyword: "Englisch", specificSearchCode: "EVERYWHERE" };
const service = SERVICES.find((one) => one.id === "eures")!;
/** A choice whose titles are asked under no other name. */
const onlyTyped = (countries: string[], titles: string[], more: Partial<Choice> = {}) =>
  choose({ onSite: true, countries, titles, names: Object.fromEntries(titles.map((title) => [title, { add: [], drop: otherNames(title, ["de", "fr"]) }])), anyTitle: false, ...more });
/** An answer of a question with this many ads, as full a page as that gives. */
const answerOf = (numberRecords: number) => JSON.stringify({ numberRecords, jvs: Array.from({ length: Math.min(numberRecords, 50) }, () => eures().jvs[0]) });

/** Reads every question of a choice. `ads` says how many ads EURES has for one. */
async function everyQuestion(choice: Choice, ads: (question: Question) => number = () => 4): Promise<Question[]> {
  const { net, asked } = recorded((_url) => undefined);
  const answering = new Net(async (url, ask) => {
    await net.get(url, ask);
    const body = answerOf(ads(JSON.parse(ask.body!) as Question));
    return { status: 200, headers: {}, body, bytes: 1 };
  }, async () => {});
  for await (const _page of service.read(answering, choice)) void _page;
  return questions(asked);
}

test("EURES is asked for the words of each of a title's names in the ad's title", async () => {
  const asked = await everyQuestion(choose({ onSite: true, countries: ["IE"], titles: ["nurse"], anyTitle: false }));
  assert.deepEqual(asked.map((one) => one.keywords), [inTitle("nurse"), inTitle("Registered", "Nurse"), inTitle("Staff", "Nurse")]);
});

test("a name's joining words and its \"(m/w/d)\" are not asked for, and a hyphen stays", async () => {
  const names = { Gleisbauer: { add: ["Head of E-Commerce (m/w/d)"], drop: otherNames("Gleisbauer", ["de"]) } };
  const asked = await everyQuestion(choose({ onSite: true, countries: ["DE"], titles: ["Gleisbauer"], names, anyTitle: false }));
  assert.deepEqual(asked.map((one) => one.keywords), [inTitle("Gleisbauer"), inTitle("Head", "E-Commerce")]);
});

test("the words of a EURES ad say whether it needs German", async () => {
  const cache = newCache();
  const choice = choose({ onSite: true, countries: ["DE"], titles: ["Lagermitarbeiter"], anyTitle: false });
  const { net } = recorded((url) => (url.includes("europa.eu") ? { body: fixture("eures-words.json") } : undefined));
  await search({ choice, follows: [], net, files: noFiles, cache });
  const rows = listed(cache.all(), choice).filter((job) => job.credits.some((credit) => credit.name === "EURES"));
  assert.deepEqual(rows.map((job) => [job.company, job.asks?.need]), [
    ["conceptas GmbH", "not-needed"],
    // Its words lost their line breaks: the "von Vorteil" before the demand belongs to another point.
    ["SYNERGIE Personal Deutschland GmbH Bruchsal", "must"],
    ["hebUP GmbH", "must"],
  ]);
});

test("for a person who speaks little German, a title with more ads than plyst reads is asked again for ads naming English", async () => {
  const little = onlyTyped(["DE", "FR"], ["Gleisbauer"], { languages: [{ code: "en", level: 5 }, { code: "de", level: 2 }] });
  const many = (question: Question) => (question.keywords.length === 1 ? 5000 : 4);
  const asked = await everyQuestion(little, many);
  // The newest 1,000 by title, then the ads of the German-speaking country that name English.
  assert.equal(asked.length, 21);
  assert.deepEqual([asked[20]!.locationCodes, asked[20]!.keywords], [["de"], [...inTitle("Gleisbauer"), namingEnglish]]);
  const again = (all: Question[]) => all.filter((one) => one.keywords.length > 1).length;
  // Every ad of the title was read, so the second question could add none.
  assert.equal(again(await everyQuestion(little)), 0);
  assert.equal(again(await everyQuestion({ ...little, languages: [{ code: "de", level: 4 }] }, many)), 0);
  // Who has not said which languages they speak is not taken to speak little German.
  assert.equal(again(await everyQuestion({ ...little, languages: [] }, many)), 0);
});

test("a search cut off after a title's question for English goes on with the next title", async () => {
  const cache = newCache();
  const choice = onlyTyped(["DE"], ["Gleisbauer", "Vermessungsingenieur"], { languages: [{ code: "en", level: 5 }] });
  const night = async () => {
    const sent: Question[] = [];
    const counted = new Net(async (url, ask) => {
      if (!url.includes("europa.eu")) return { status: 404, headers: {}, body: "", bytes: 0 };
      const question = JSON.parse(ask.body!) as Question;
      sent.push(question);
      // The title has more ads than plyst reads; its question for English is read to the end at once.
      return { status: 200, headers: {}, body: answerOf(question.keywords.length === 1 ? 5000 : 4), bytes: 1 };
    }, async () => {});
    // Twenty pages of the title and one of its second question fit into the time.
    await search({ choice, follows: [], net: counted, files: noFiles, cache, budgetMs: 20_500, now: () => sent.length * 1000 });
    return sent[0]!.keywords[0]!.keyword;
  };
  assert.equal(await night(), "Gleisbauer");
  assert.equal(await night(), "Vermessungsingenieur");
});
