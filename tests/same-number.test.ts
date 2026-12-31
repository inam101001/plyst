// Intent (the ask to keep both ads when two employers use the same number): where a job system lets
// each employer number its own ads, the ads of all of them are found, listed and closed apart; one ad
// seen through two sources, or on the sites of two companies of a group, is still shown once; and what
// a person saved with the version before stays joined to the right ad.
// The ads are real, from the employers' lists and the open daily job file in December 2026.
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Store } from "../src/data/store.ts";
import { Cache, type Found } from "../src/jobs/cache.ts";
import { CountryFiles } from "../src/jobs/files.ts";
import { jobFrom, type Raw } from "../src/jobs/job.ts";
import { JOB_FILE, JobFile } from "../src/jobs/jobfile.ts";
import { appliedIn, isKept } from "../src/jobs/keep.ts";
import { listed } from "../src/jobs/list.ts";
import { HIDDEN } from "../src/jobs/reasons.ts";
import { search } from "../src/jobs/search.ts";
import { type Choice, NO_CHOICE } from "../src/shared/search.ts";
import type { Draft } from "../src/shared/writing.ts";
import { fixture, recorded } from "./recorded.ts";

const work = mkdtempSync(join(tmpdir(), "plyst-same-number-"));
const open: { close(): void }[] = [];
after(() => {
  for (const one of open) one.close();
  rmSync(work, { recursive: true, force: true });
});
// The city names plyst ships and no list of employers, so only those followed and the job file's are asked.
copyFileSync(join(import.meta.dirname, "..", "data", "places.txt"), join(work, "places.txt"));
const files = new CountryFiles(work);
const NOW = Date.parse("2026-12-31T12:00:00Z");
let folders = 0;
function folder(): string {
  const path = join(work, String(folders++));
  mkdirSync(path);
  return path;
}
function cacheAt(path: string): Cache {
  const cache = new Cache(path, () => NOW);
  open.push(cache);
  return cache;
}

const germany: Choice = { ...NO_CHOICE, onSite: true, hybrid: true, countries: ["DE"], titles: ["Finance Manager", "CSV Consultant", "Finanzbuchhalter"] };
const follows = [
  { system: "bamboohr", slug: "acgf", name: "ACGF", country: null },
  { system: "bamboohr", slug: "biophorum", name: "BioPhorum", country: null },
];
const URLS = {
  acgf: "https://acgf.bamboohr.com/careers/227", biophorum: "https://biophorum.bamboohr.com/careers/227",
  lorenz: "https://lorenzkunststofftechnik.recruitee.com/o/finanzbuchhalter-mwd", napoli: "https://60secondstonapoli.recruitee.com/o/finanzbuchhalter-mwd",
};

const local = (file: string) => fixture(`same-number/${file}`);
const parquet = readFileSync(join(import.meta.dirname, "fixtures", "same-number", "recruitee.parquet"));

/** The two BambooHR boards, and the job file with the two Recruitee employers, which answer unless `silent`. */
const world = ({ silent = false, biophorum = local("biophorum.json") } = {}) => recorded((url, ask) => {
  if (url === `${JOB_FILE}/manifest.json`) {
    return { body: JSON.stringify({ updated_at: "2026-12-31T06:00:00Z", by_ats: { recruitee: { parquet: `${JOB_FILE}/recruitee/jobs.parquet`, parquet_size_bytes: parquet.length } } }) };
  }
  if (url.startsWith(JOB_FILE)) {
    const [from, to] = ask.headers!.range!.slice("bytes=".length).split("-").map(Number);
    return { status: 206, headers: { "content-range": `bytes ${from}-${to}/${parquet.length}` }, data: parquet.subarray(from, to! + 1) };
  }
  if (url === "https://biophorum.bamboohr.com/careers/list") return { body: biophorum };
  if (url === "https://acgf.bamboohr.com/careers/list") return { body: local("acgf.json") };
  const words = /^https:\/\/(acgf|biophorum)\.bamboohr\.com\/careers\/227\/detail$/.exec(url)?.[1];
  if (words) return { body: local(`${words}-227.json`) };
  const offers = /^https:\/\/(lorenz|60secondstonapoli)\w*\.recruitee\.com\/api/.exec(url)?.[1];
  if (offers && !silent) return { body: local(offers === "lorenz" ? "lorenz.json" : "napoli.json") };
  return url.endsWith("/robots.txt") ? undefined : { status: 503, body: "" };
});

async function run(cache: Cache, parts: string, options: Parameters<typeof world>[0] = {}) {
  const { net } = world(options);
  await search({ choice: germany, follows, net, files, cache, jobFile: new JobFile(parts, net, () => NOW) });
}
const addresses = (cache: Cache) => cache.all().map((job) => job.url).sort();
const at = (cache: Cache, url: string) => cache.all().find((job) => job.url === url);
const german = (job?: Found) => job?.reading?.languages.find((one) => one.code === "de")?.need;

test("two employers' ads of one number are both found, each with its own words, and close apart", async () => {
  const where = folder();
  const cache = cacheAt(join(where, "ads.db"));
  await run(cache, where);
  assert.deepEqual(addresses(cache), Object.values(URLS).sort());
  // BioPhorum's ad says German is good to have, ACGF's asks for excellent German.
  assert.deepEqual([german(at(cache, URLS.acgf)), german(at(cache, URLS.biophorum))], ["must", "not-needed"]);

  const without = { ...JSON.parse(local("biophorum.json")), result: [] };
  await run(cache, where, { biophorum: JSON.stringify(without) });
  assert.deepEqual([at(cache, URLS.acgf)?.closed, at(cache, URLS.biophorum)?.closed], [false, true]);
});

test("two employers' ads of one title are both taken from the job file, and stay one each once their own lists answer", async () => {
  const where = folder();
  const cache = cacheAt(join(where, "ads.db"));
  const recruitee = () => addresses(cache).filter((url) => url.includes("recruitee"));
  await run(cache, where, { silent: true });
  assert.deepEqual(recruitee(), [URLS.napoli, URLS.lorenz]);
  await run(cache, where);
  assert.deepEqual(recruitee(), [URLS.napoli, URLS.lorenz]);
});

type Ad = [source: string, id: string, company: string, title: string, place: string, url: string, more?: Partial<Raw>];
const ad = ([source, id, company, title, place, url, more]: Ad): Found =>
  ({ ...jobFrom({ id, title, url, places: [place], ...more }, source, company, null, new Map()), closed: false });
const anywhere: Choice = {
  ...NO_CHOICE, onSite: true, hybrid: true, remote: true, countries: ["CH", "DE", "DK", "IN", "NL", "TW", "US"], remoteFrom: ["US"], anyTitle: true,
};
// Also the rows hidden at first, such as talent pools.
const rows = (ads: Found[]) => listed(ads, anywhere, undefined, [...HIDDEN]).jobs;

const APART: [Ad, Ad][] = [
  [["cornerstone", "9101", "Agrial", "Ausbildung zum Milchtechnologen (m/w/d)", "Lumpzig, DE", "https://agrial.csod.com/ux/ats/careersite/19/home/requisition/9101?c=agrial"],
    ["cornerstone", "9101", "OHB", "Unterauftragnehmer Manager:in (m/w/d)", "Bremen, Bremen, DE", "https://career-ohb.csod.com/ux/ats/careersite/4/home/requisition/9101?c=career-ohb"]],
  [["eightfold", "46259", "Arcadis", "Projektleiter*in (w/m/d) Rückbau und Schadstoffsanierung", "Stuttgart, BW, DE", "https://arcadis.eightfold.ai/careers/job/563671533499247", { countries: ["DE"] }],
    ["eightfold", "46259", "Deloitte", "Consultant Finance & Accounting, Controlling (m/w/d)", "Berlin, BE, DE", "https://deloitte.eightfold.ai/careers/job/563705876021391", { countries: ["DE"] }]],
  [["keka", "133481", "1to1help", "Business Development Manager - Growth Market", "Bengaluru, KA, India", "https://1to1help.keka.com/careers/jobdetails/133481"],
    ["keka", "133481", "SISA Information Security Pvt Ltd", "PCI DSS Auditor", "Bangalore, KA, India", "https://sisainfosec.keka.com/careers/jobdetails/133481"]],
  [["phenom", "25691", "EnBW", "Servicetechniker – für Enercon-Windenergieanlagen in Magdeburg, Sachsen-Anhalt (m/w/d)", "Magdeburg, Deutschland", "https://careers.enbw.com/de/de/job/25691"],
    ["phenom", "25691", "Exyte", "Senior Internal Auditor (m/f/d)", "Stuttgart, DE-BW, Germany", "https://careers.exyte.net/global/en/job/25691"]],
  // One host of SuccessFactors for both; these ads name their country in their words alone.
  [["successfactors", "2704", "Bang & Olufsen", "CRM & Client Engagement Manager", "Kongens Lyngby, Denmark", "https://career5.successfactors.eu/sfcareer/jobreqcareer?jobId=2704&company=bangolufse"],
    ["successfactors", "2704", "Pilatus Flugzeugwerke", "Team Leader Flight Physics", "", "https://career5.successfactors.eu/sfcareer/jobreqcareer?jobId=2704&company=PILSSF1P", { countries: ["CH"] }]],
  [["successfactors", "1210442201", "Winbond Electronics Corporation", "(竹北) Senior Software Product Manager", "新竹，台灣, TW", "https://careers.winbond.com/job/%E6%96%B0%E7%AB%B9%EF%BC%8C%E5%8F%B0%E7%81%A3-%28%E7%AB%B9%E5%8C%97%29-Senior-Software-Product-Manager/1210442201/"],
    ["successfactors", "1210442201", "Bilfinger SE prod", "Primair Engineer Hoogspanning", "Groningen/Hengelo (Hybride), GR, NL, 9723 KB", "https://jobs.bilfinger.com/job/GroningenHengelo-%28Hybride%29-Primair-Engineer-Hoogspanning-GR-9723-KB/1210442201/", { countries: ["NL"] }]],
  [["workday", "Customer-Service-Representative_JR107925", "SBM", "Custodial Lead", "Tucson, AZ", "https://sbmmanagement.wd108.myworkdayjobs.com/sbm/job/Tucson-AZ/Customer-Service-Representative_JR107925"],
    ["workday", "Customer-Service-Representative_JR107925", "Chevron Stations", "Customer Service Representative", "17305 MERIDIAN STREET EAST PUYALLUP WA 98375", "https://chevronstations.wd1.myworkdayjobs.com/CSI/job/17305-MERIDIAN-STREET-EAST-PUYALLUP-WA-98375/Customer-Service-Representative_JR107925", { countries: ["US"] }]],
  // Two employers' talent pools of one name, not one ad.
  [["bamboohr", "33", "Potential Project", "General Application", "Remote", "https://potentialproject.bamboohr.com/careers/33", { mode: "remote" }],
    ["bamboohr", "33", "momentum", "General Application", "Remote", "https://momentum.bamboohr.com/careers/33", { mode: "remote" }]],
];

for (const [one, other] of APART) {
  test(`one ${one[0]} number of ${one[2]} and ${other[2]} is two ads`, () => {
    const cache = cacheAt(join(folder(), "ads.db"));
    const jobs = [ad(one), ad(other)];
    for (const job of jobs) cache.save(`${job.source}/${job.company}`, [job]);
    assert.deepEqual(rows(cache.all()).map((job) => job.url).sort(), jobs.map((job) => job.url).sort());
    cache.closeAd(jobs[0]!);
    assert.deepEqual(jobs.map((job) => at(cache, job.url)!.closed), [true, false]);
  });
}

const TOGETHER: [Ad, Ad][] = [
  [["phenom", "25627", "EnBW", "Sachbearbeiter Einspeiseabrechnung (w/m/d)", "Biberach, Deutschland", "https://careers.enbw.com/de/de/job/25627"],
    ["phenom", "25627", "Netze BW", "Sachbearbeiter Einspeiseabrechnung (w/m/d)", "Biberach, Deutschland", "https://careers.netze-bw.de/de/de/job/25627"]],
  [["workday", "Assistant-Manager-I_R-310183", "Family Dollar", "Assistant Manager I", "NC-Clarkton", "https://familydollar.wd503.myworkdayjobs.com/familydollarus/job/NC-Clarkton/Assistant-Manager-I_R-310183", { countries: ["US"] }],
    ["workday", "Assistant-Manager-I_R-310183", "Dollar Tree", "Assistant Manager I", "NC-Clarkton", "https://dollartree.wd5.myworkdayjobs.com/dollartreeus/job/NC-Clarkton/Assistant-Manager-I_R-310183", { countries: ["US"] }]],
  // Zoho gives every ad a number of its own, and this group shows it on two boards.
  [["zoho", "54361000012678172", "BB Insights", "Python AI Developer", "Bengaluru, India", "https://bbinsight.zohorecruit.in/jobs/Careers/54361000012678172"],
    ["zoho", "54361000012678172", "Blackbuck Insights", "Python AI Developer", "Bengaluru, India", "https://careers.bbinsight.com/jobs/Careers/54361000012678172"]],
];

for (const [one, other] of TOGETHER) {
  test(`one ${one[0]} ad on the sites of ${one[2]} and ${other[2]} is one row`, () => {
    const cache = cacheAt(join(folder(), "ads.db"));
    for (const job of [ad(one), ad(other)]) cache.save(`${job.source}/${job.company}`, [job]);
    assert.equal(rows(cache.all()).length, 1);
  });
}

test("a group's ad that a public service lists too is one row, names each source once, and is kept from either site", () => {
  const [enbw, netze] = TOGETHER[0]!.map(ad) as [Found, Found];
  // The service names the company that hires.
  const eures = ad(["eures", "E1", "Netze BW GmbH", netze.title, netze.place, "https://europa.eu/eures/portal/jv-se/jv-details/E1"]);
  const [row, ...more] = rows([eures, enbw, netze]);
  assert.deepEqual([more.length, row!.credits.map((credit) => credit.name)], [0, ["Phenom", "EURES"]]);
  const application = { company: "Netze BW", title: "Sachbearbeitung", place: "", link: netze.url };
  assert.equal(isKept({ ...row!, link: row!.url }, [application]), true);
});

// docs/decisions.md: "Never this company" leaves that employer's ads out of the list.
test("a group's ad stays out of the list when the person never wants one of its companies", () => {
  const found = TOGETHER[0]!.map(ad);
  const never = (text: string) => listed(found, anywhere, undefined, [...HIDDEN], [{ id: "r1", kind: "rule", fields: { type: "company", text } }]).jobs.length;
  assert.deepEqual([never("Netze BW GmbH"), never("EnBW"), never("Exyte")], [0, 0, 1]);
});

// Both files were written by the app as it stood before its ads were told apart by employer: a search
// that followed ACGF, whose ad became an application with a letter, and a search the day after that
// also followed BioPhorum, whose ad then took the place of ACGF's.
test("data saved by the version before opens with every application and letter at the right ad, and no ad twice", async () => {
  const where = folder();
  for (const file of ["ads.db", "person.db"]) copyFileSync(join(import.meta.dirname, "fixtures", "same-number", file), join(where, file));
  const store = Store.open(join(where, "person.db"), "laptop");
  open.push(store);
  const cache = cacheAt(join(where, "ads.db"));
  const applied = appliedIn(store);
  const kept = () => cache.all().filter((job) => isKept({ ...job, link: job.url }, applied)).map((job) => job.url);

  assert.ok(at(cache, URLS.biophorum));
  assert.deepEqual(kept(), []);

  await run(cache, where);
  assert.deepEqual(addresses(cache), Object.values(URLS).sort());
  assert.deepEqual(kept(), [URLS.acgf]);
  // What was read from ACGF's words had stayed at BioPhorum's ad.
  assert.deepEqual([german(at(cache, URLS.acgf)), german(at(cache, URLS.biophorum))], ["must", "not-needed"]);

  const application = store.list("job").find((one) => one.fields.link === URLS.acgf)!;
  const [draft] = store.list("draft");
  const [letter] = store.list("document");
  assert.deepEqual([draft!.fields.job, letter!.fields.job], [application.id, application.id]);
  assert.equal((draft!.fields.content as unknown as Draft).letter.paragraphs[0]![0]!.text, "Seit fünf Jahren führe ich die Bücher eines Hafenbetriebs.");
  assert.match(String(application.fields.ad), /Hervorragende Deutschkenntnisse/);

  // Philips was listed with its North America site then; its global site gives this ad a second place.
  const philips = {
    company: "Philips", title: "Sales, Key Account Manager- Mobile Surgery Solutions (Michigan/North Indiana)",
    place: "Detroit, Michigan, United States, Michigan, United States of America; Fort Wayne, Indiana, United States, Indiana, United States of America",
    link: "https://www.careers.philips.com/global/en/job/590090",
  };
  assert.equal(isKept(philips, applied), true);
  assert.equal(isKept({ ...philips, link: "https://www.careers.philips.com/global/en/job/589463" }, applied), false);
});
