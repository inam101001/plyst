// Intent (the ask for job pages without an open feed): plyst reads them only where their rules allow,
// never calls an ad gone that it did not read, and keeps a found job with its ad's words, once.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Cache } from "../src/jobs/cache.ts";
import { CountryFiles } from "../src/jobs/files.ts";
import { jobFrom } from "../src/jobs/job.ts";
import { UNREADABLE } from "../src/jobs/feed.ts";
import { adText, sameAd } from "../src/jobs/keep.ts";
import { readLink } from "../src/jobs/link.ts";
import { Net } from "../src/jobs/net.ts";
import { readCities } from "../src/jobs/places.ts";
import { guesses } from "../src/jobs/pages.ts";
import { SERVICES } from "../src/jobs/public.ts";
import { DISALLOWED, robots } from "../src/jobs/robots.ts";
import { search } from "../src/jobs/search.ts";
import { detect, system } from "../src/jobs/systems.ts";
import { NO_CHOICE } from "../src/shared/search.ts";
import { fixture, phenomList, recorded } from "./recorded.ts";

const work = mkdtempSync(join(tmpdir(), "plyst-pages-"));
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
const cities = readCities(readFileSync(join(import.meta.dirname, "..", "data", "places.txt"), "utf8"));
const paths = (asked: { url: string }[]) => asked.map((one) => new URL(one.url).pathname);

// Each system, an employer of it, and the first job of its recorded answer.
const READ: [string, string, { title: string; url: string; countries: string[]; mode?: string }][] = [
  ["successfactors", "careers.adnovum.com", { title: "Program Delivery Manager (a)", url: "https://careers.adnovum.com/job/Zurich-Program-Delivery-Manager-%28a%29/1458347574/", countries: ["CH"] }],
  ["phenom", "jobs.bell.ca%2Fca%2Fen", { title: "Senior Consultant, Proposal Management", url: "https://jobs.bell.ca/ca/en/job/433548", countries: ["CA"] }],
  ["gupy", "shopper", { title: "Analista de Auditoria e Melhoria de Processos | Osasco - SP", url: "https://shopper.gupy.io/jobs/11316034", countries: ["BR"], mode: "onsite" }],
  ["zoho", "01da.zohorecruit.eu", { title: "DevOps Engineer (w/m/d)", url: "https://01da.zohorecruit.eu/jobs/Careers/35903000001381002", countries: [], mode: "remote" }],
  ["bamboohr", "10squared", { title: "Can't see a role for you? We always want to hear from like-minded people, apply here to keep your CV on file!", url: "https://10squared.bamboohr.com/careers/26", countries: ["GB"] }],
  ["breezy", "planetiq", { title: "Atmospheric Data Scientist", url: "https://planetiq.breezy.hr/p/1ec35e918016-atmospheric-data-scientist", countries: ["US"] }],
  ["jazzhr", "10pearls", { title: "AI - Solutions Architect", url: "https://10pearls.applytojob.com/apply/jobs/details/mPyHmcpnwF", countries: ["GB"] }],
  ["pinpoint", "workwithus", { title: "Senior Technical Success Engineer", url: "https://workwithus.pinpointhq.com/en/postings/6fc547ee-7139-41eb-92c8-add28d89e8c5", countries: ["GB"], mode: "remote" }],
  ["keka", "10decoders", { title: "Infrastructure Engineer 1", url: "https://10decoders.keka.com/careers/jobdetails/151030", countries: ["IN"] }],
  ["comeet", "365scores%2FB3.006", { title: "Backend Tech Lead", url: "https://www.comeet.com/jobs/365scores/B3.006/backend-tech-lead/B5.652", countries: ["IL"], mode: "onsite" }],
  ["workday", "3m.wd1%2FSearch", { title: "ESC Project Leader", url: "https://3m.wd1.myworkdayjobs.com/Search/job/IN-BANGALORE/ESC-Project-Leader_R01165482-1", countries: ["IN"], mode: "onsite" }],
];

for (const [id, slug, expected] of READ) {
  test(`reads an employer's jobs from ${id}, after its robots file`, async () => {
    const { net, asked } = recorded();
    const raws = await system(id)!.read(net, slug);
    const job = jobFrom(raws[0]!, id, "Employer", null, cities);
    assert.deepEqual([job.title, job.url, job.countries], [expected.title, expected.url, expected.countries]);
    if (expected.mode) assert.equal(job.mode, expected.mode);
    assert.equal(paths(asked)[0], "/robots.txt");
    assert.equal(new URL(asked[0]!.url).host, new URL(asked[1]!.url).host);
  });
}

test("reads Beisen's jobs, whose places are written in Chinese", async () => {
  const raws = await system("beisen")!.read(recorded().net, "chery");
  assert.equal(raws.length, 2);
  assert.match(raws[0]!.url, /^https:\/\/chery\.zhiye\.com\/portal\/detail\?jobAdId=52b883f7-/);
  assert.ok(raws[0]!.title.length > 0);
});

test("a host whose robots file shuts programs out is asked for nothing else", async () => {
  const { net, asked } = recorded((url) => (url.endsWith("/robots.txt") ? { status: 200, body: "User-agent: *\nDisallow: /\n" } : undefined));
  await assert.rejects(system("pinpoint")!.read(net, "altopharmacy"), { message: DISALLOWED });
  assert.deepEqual(paths(asked), ["/robots.txt"]);
});

test("a host whose robots file cannot be had is left alone until it can", async () => {
  let down = true;
  const { net, asked } = recorded((url) => (url.endsWith("/robots.txt") && down ? { status: 503 } : undefined));
  await assert.rejects(system("breezy")!.read(net, "planetiq"), { status: 503 });
  assert.deepEqual(paths(asked), ["/robots.txt"]);
  down = false;
  assert.equal((await system("breezy")!.read(net, "planetiq")).length, 2);
});

test("robots rules: the longest match decides, and rules for plyst replace those for everyone", () => {
  const keka = robots("User-agent: *\nDisallow: /\nAllow: /careers\nAllow: /careers/\n");
  assert.deepEqual([keka.allows("/careers/api/jobs/default/active"), keka.allows("/hr")], [true, false]);
  const own = robots("User-agent: *\nDisallow:\n\nUser-agent: plyst\nUser-agent: other\nDisallow: /*.json$\nCrawl-delay: 5\n");
  assert.deepEqual([own.allows("/postings.json"), own.allows("/postings.json?page=2"), own.delayMs], [false, true, 5000]);
});

/**
 * A Phenom site with this many jobs, which answers as careers.cisco.com and careers.dollartree.com do:
 * its page counts them and holds the first, one answer holds at most 500, and none reaches the 10,000th
 * job. Its first two ads share one address, as some of careers.snowflake.com do.
 */
function phenomSite(total: number, counted = total) {
  const page = fixture("phenom-moved.html").replace('"totalHits":2', `"totalHits":${counted}`);
  const [job] = JSON.parse(/phApp\.ddo = (.*);<\/script>/.exec(page)![1]!).eagerLoadRefineSearch.data.jobs;
  const jobs = Array.from({ length: total }, (_, at) => ({ ...job, jobSeqNo: `S${at}`, jobId: `R${at || 1}` }));
  let shift = 0;
  return recorded((url, ask) => {
    if (url.includes("/search-results")) return { status: 200, body: page };
    if (!url.endsWith("/widgets")) return undefined;
    const { from, size, sort } = JSON.parse(ask.body!) as { from: number; size: number; sort?: { field: string } };
    // In the site's own order the jobs change places from one request to the next.
    const order = sort?.field === "postedDate" ? jobs : [...jobs.slice(++shift), ...jobs.slice(0, shift)];
    const answer = from + size < 10_000 ? { totalHits: total, data: { jobs: order.slice(from, from + Math.min(size, 500)) } } : { totalHits: 0, data: {} };
    return { status: 200, body: JSON.stringify({ refineSearch: answer }) };
  });
}

// Intent, from the ask for the jobs of large employers on Phenom past the first 300.
test("a Phenom employer's whole list is read, 500 jobs at a time", async () => {
  const { net, asked } = phenomSite(1227);
  const jobs = await system("phenom")!.read(net, "careers.cisco.com%2Fglobal%2Fen");
  assert.equal(new Set(jobs.map((job) => job.url)).size, 1226);
  assert.equal(jobs.partial, undefined);
  assert.deepEqual(paths(asked), ["/robots.txt", "/global/en/search-results", "/widgets", "/widgets", "/widgets"]);
  // Another language of the site has other jobs, and their pages do not open under this one's address.
  assert.equal(JSON.parse(asked.at(-1)!.ask.body!).lang, "en_global");
});

// Intent, from the ask to look for employers whose listed address leads to a part of their jobs. On 31
// December 2026 the page of www.jobs-ups.com counted 20 jobs near the reader and its list 1,319, and
// that of careers.fiveguys.com none of 3,054.
for (const counted of [20, 0]) {
  test(`a Phenom site whose page counts ${counted} jobs is read by its own list`, async () => {
    const jobs = await system("phenom")!.read(phenomSite(1319, counted).net, "www.jobs-ups.com%2Fglobal%2Fen");
    assert.deepEqual([new Set(jobs.map((job) => job.url)).size, jobs.partial], [1318, undefined]);
  });
}

test("a list read only in part calls no ad gone", async () => {
  const jobs = await system("phenom")!.read(phenomSite(17_835).net, "careers.cisco.com%2Fglobal%2Fen");
  assert.deepEqual([jobs.length, jobs.partial], [9_499, true]);
  // A pasted link to an ad past what is read is read from its own page instead of being called closed.
  const [posting] = JSON.parse(fixture("workday.json")).jobPostings;
  const list = JSON.stringify({ total: 9000, jobPostings: Array(20).fill(posting) });
  const link = await readLink(recorded((url) => ({ status: 200, body: url.endsWith("robots.txt") ? "" : url.endsWith("/jobs") ? list : "<title>Night porter</title>" })).net,
    "https://acme.wd1.myworkdayjobs.com/Careers/job/Leeds/Night-porter_R1");
  assert.deepEqual([link.closed, link.title], [false, "Night porter"]);
});

// Intent, from the ask to show a BambooHR board that no longer exists as gone. Where three boards led
// on 31 December 2026: to BambooHR's own site, or to the employer's sign-in page.
for (const url of ["https://www.bamboohr.com/", "https://10squared.bamboohr.com/login.php"]) {
  test(`a BambooHR board that leads to ${url} is gone, and so are its ads`, async () => {
    const cache = newCache();
    const choice = { ...NO_CHOICE, onSite: true, countries: ["GB"], anyTitle: true };
    const follows = [{ system: "bamboohr", slug: "10squared", name: "10 Squared", country: null }];
    const ads = () => cache.all().filter((job) => job.source === "bamboohr").map((job) => job.closed);
    await search({ choice, follows, net: recorded().net, files: new CountryFiles(work), cache });
    assert.ok(ads().length > 0 && !ads().includes(true));

    const closed = recorded((asked) => (asked.includes("10squared.bamboohr.com/careers") ? { status: 200, url, body: "<!DOCTYPE html><title>BambooHR</title>" } : undefined));
    const report = await search({ choice, follows, net: closed.net, files: new CountryFiles(work), cache });
    assert.deepEqual(report.failures.filter((one) => one.source === "10 Squared").map((one) => one.message), ["has closed this job page"]);
    assert.ok(!ads().includes(false));
    assert.equal((await readLink(closed.net, "https://10squared.bamboohr.com/careers/26")).closed, true);
  });
}

// A Phenom site that no longer searches under the listed language answers its home page there.
const movedPhenom = (home = fixture("phenom-home.html")) =>
  recorded((url) => {
    if (url.endsWith("/widgets")) return { body: phenomList(fixture("phenom-moved.html")) };
    return url.includes("search-results") ? { status: 200, body: url.includes("/global/en/") ? fixture("phenom-moved.html") : home } : undefined;
  });

test("a Phenom site whose search moved is read where its home page says", async () => {
  const { net, asked } = movedPhenom();
  const jobs = await system("phenom")!.read(net, "careers.cisco.com%2Fus%2Fen");
  assert.deepEqual(jobs.map((job) => job.url), ["https://careers.cisco.com/global/en/job/2030597", "https://careers.cisco.com/global/en/job/2027453"]);
  assert.deepEqual(paths(asked), ["/robots.txt", "/us/en/search-results", "/global/en/search-results", "/widgets"]);
});

test("a Phenom home page cannot send plyst to another host", async () => {
  const { net, asked } = movedPhenom(fixture("phenom-home.html").replace("https://careers.cisco.com/global/en/", "https://elsewhere.example/global/en/"));
  await assert.rejects(system("phenom")!.read(net, "careers.cisco.com%2Fus%2Fen"), { message: UNREADABLE });
  assert.deepEqual([...new Set(asked.map((one) => new URL(one.url).host))], ["careers.cisco.com"]);
});

test("Canada's Job Bank is asked only when Canada is chosen, through its feed", async () => {
  const bank = SERVICES.find((one) => one.id === "jobbank")!;
  const choice = { ...NO_CHOICE, onSite: true, countries: ["CA"], titles: ["nurse"] };
  assert.equal(bank.serves(choice), true);
  assert.equal(bank.serves({ ...choice, countries: ["DE"] }), false);
  const { net, asked } = recorded();
  const cache = newCache();
  await search({ choice, follows: [], net, files: new CountryFiles(work), cache });
  assert.deepEqual([...new Set(asked.map((one) => new URL(one.url).pathname))], ["/jobsearch/feed/jobSearchRSSfeed"]);
  // The typed title, then its other names.
  assert.deepEqual(asked.map((one) => new URL(one.url).searchParams.get("searchstring")), ["nurse", "Registered Nurse", "Staff Nurse"]);
  const [first] = cache.all().filter((job) => job.source === "jobbank");
  assert.deepEqual([first!.company !== "", first!.countries, first!.url.startsWith("https://www.jobbank.gc.ca/jobsearch/jobposting/")], [true, ["CA"], true]);
});

test("EURES is asked once more when it refuses a request it would otherwise accept", async () => {
  const eures = SERVICES.find((one) => one.id === "eures")!;
  let calls = 0;
  const { net } = recorded(() => (++calls === 1 ? { status: 400 } : undefined));
  const choice = { ...NO_CHOICE, onSite: true, countries: ["DE"], anyTitle: true };
  const page = await eures.read(net, choice).next();
  assert.ok(!page.done && page.value.jobs.length > 0);
  assert.equal(calls, 2);
  // One that keeps refusing is reported.
  await assert.rejects(eures.read(recorded(() => ({ status: 400 })).net, choice).next(), { status: 400 });
});

test("the words of an ad come from the employer's list, or else from the ad's own page", async () => {
  const url = "https://careers.adnovum.com/job/Zurich-Program-Delivery-Manager-%28a%29/1458347574/";
  assert.equal(await adText(recorded().net, { url, origin: "successfactors/careers.adnovum.com", id: "1458347574" }), "Lead delivery programmes.\n\n• Plan the work");
  const page = `<script type="application/ld+json">{"@type":"JobPosting","description":"<p>Guard the night desk.</p>"}</script>`;
  const served = recorded((one) => ({ status: one.endsWith("robots.txt") ? 404 : 200, body: page }));
  assert.equal(await adText(served.net, { url: "https://example.com/jobs/7" }), "Guard the night desk.");
  // A page that shuts programs out is kept without its words.
  const shut = recorded(() => ({ status: 200, body: "User-agent: *\nDisallow: /\n" }));
  assert.equal(await adText(shut.net, { url: "https://example.com/jobs/7" }), "");
  assert.deepEqual(paths(shut.asked), ["/robots.txt"]);
});

test("an ad is the same application by its address, or by employer, title and place", () => {
  const kept = { company: "Acme Ltd", title: "Night porter", place: "Leeds", link: "https://example.com/jobs/7" };
  assert.equal(sameAd(kept, { ...kept, company: "", link: "https://example.com/jobs/7/" }), true);
  assert.equal(sameAd(kept, { ...kept, title: "NIGHT PORTER", link: "https://other.example/1" }), true);
  assert.equal(sameAd(kept, { ...kept, place: "York", link: "https://other.example/1" }), false);
});

test("an address says which system it belongs to, or which ones to try", () => {
  const found = (address: string) => {
    const one = detect(address);
    return one && `${one.system} ${one.slug} ${one.job ?? ""}`.trim();
  };
  assert.equal(found("https://shopper.gupy.io/jobs/11316034"), "gupy shopper 11316034");
  assert.equal(found("https://3m.wd1.myworkdayjobs.com/en-US/Search/job/IN-BANGALORE/Lead_R1"), "workday 3m.wd1%2FSearch Lead_R1");
  assert.equal(found("https://01da.zohorecruit.eu/jobs/Careers"), "zoho 01da.zohorecruit.eu");
  assert.equal(found("https://www.comeet.com/jobs/365scores/B3.006"), "comeet 365scores%2FB3.006");
  assert.equal(found("https://chery.zhiye.com/portal/detail?jobAdId=52b883f7"), "beisen chery 52b883f7");
  assert.equal(found("https://careers.adnovum.com/"), null);
  assert.deepEqual(guesses(new URL("https://jobs.bell.ca/ca/en/search-results")).map((one) => `${one.system} ${one.slug}`),
    ["phenom jobs.bell.ca%2Fca%2Fen", "successfactors jobs.bell.ca"]);
});

test("a source that asks for wider spacing in its robots file is given it", async () => {
  const waits: number[] = [];
  const net = new Net(async (url) => ({ status: 200, headers: {}, body: url.endsWith("robots.txt") ? "User-agent: *\nCrawl-delay: 9\n" : "[]", bytes: 0 }), async (ms) => void waits.push(ms));
  await system("breezy")!.read(net, "one");
  await system("breezy")!.read(net, "two");
  assert.ok(waits.some((ms) => ms > 8_000), String(waits));
});

const served = (body: string) => recorded((url) => (url.endsWith("robots.txt") ? undefined : { status: 200, body }));
const quoted = (value: unknown) => JSON.stringify(value).replaceAll('"', "\\x22");

test("where a list holds no words, the ad is read from the job's own page", async () => {
  const pages: [string, string, string, string][] = [
    ["gupy", "shopper", "https://shopper.gupy.io/jobs/7", `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { job: { description: "<p>Guard the desk.</p>" } } } })}</script>`],
    ["zoho", "acme.zohorecruit.com", "https://acme.zohorecruit.com/jobs/Careers/7", `<script>var jobs = JSON.parse('${quoted([{ id: "7", Job_Description: "<p>Guard the desk.</p>" }]).replaceAll("/", "\\/")}');</script>`],
    ["breezy", "acme", "https://acme.breezy.hr/p/7", `<div class="description"><div><p>Guard the desk.</p></div></div><div class="apply">Apply now</div>`],
    ["jazzhr", "acme", "https://acme.applytojob.com/apply/jobs/details/7", `<div class="job_description"><p>Guard the desk.</p></div><div id="how_to_apply">Apply now</div>`],
  ];
  for (const [id, slug, url, body] of pages) {
    assert.equal(await adText(served(body).net, { url, origin: `${id}/${slug}`, id: "7" }), "Guard the desk.", id);
  }
});

test("an ad's address on another host is not read as the employer's", async () => {
  const { net, asked } = served("<div class=\"description\">Elsewhere</div>");
  assert.equal(await system("breezy")!.ad!(net, "acme", { id: "7", url: "https://example.com/p/7" }), null);
  assert.deepEqual(asked, []);
});
