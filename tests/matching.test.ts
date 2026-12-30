// Intent (the ask to show only the jobs that fit): a typed title finds its other names and a more
// specific job wins; code reads from an ad which languages it asks for and how well; a needed language
// the person does not speak, student jobs, internships, leading roles for people with few years and ads
// without a real opening are hidden at first; asked years only move a job down; one ad for many cities is
// one row; unclear remote jobs come last, then "German not needed", then newer; without given languages
// nothing is hidden for one, and a language with too few checked ads is only labelled; and a change that
// loses good ads of the rated set fails. Titles and sentences are as ads write them.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Found } from "../src/jobs/cache.ts";
import { jobFrom, type Raw } from "../src/jobs/job.ts";
import type { Person } from "../src/jobs/judge.ts";
import { listed } from "../src/jobs/list.ts";
import { kindOf, readAd } from "../src/jobs/read.ts";
import { system } from "../src/jobs/systems.ts";
import { plainText } from "../src/jobs/xml.ts";
import type { Fact } from "../src/shared/facts.ts";
import { languagesFrom, yearsFrom } from "../src/shared/person.ts";
import { type Choice, NO_CHOICE } from "../src/shared/search.ts";
import { titleMatcher } from "../src/shared/titles.ts";
import { fixture, recorded } from "./recorded.ts";
import rated from "./rated-ads.json" with { type: "json" };

const fitting = (typed: string, titles: string[], names?: Choice["names"]) => titles.filter(titleMatcher({ titles: [typed], languages: ["de"], names }));

test("a typed title finds its other names, and a more specific job is not listed for it", () => {
  const bookkeeping = ["Sachbearbeiter (m/w/d) Buchhaltung - Mahnwesen", "Lohnbuchhalter (m/w/d)", "Payroll Specialist / Lohnbuchhalter:in (m/w/d)"];
  assert.deepEqual(fitting("Buchhalter", bookkeeping), [bookkeeping[0]]);
  const warehouse = [
    "Inditex Mitarbeiter (m/w/d) Store Logistik im Fashion-Bereich Konstanz & Umgebung",
    "Warehouse Process & Roll-Out Manager (m/w/d)",
    "E-commerce Warehouse Manager",
  ];
  assert.deepEqual(fitting("Warehouse Worker", warehouse), [warehouse[0]]);
});

test("a wider title finds the narrower ones, and a narrower one does not find its neighbours", () => {
  const developers = ["Senior Backend Engineer (m/f/d)", "Senior Frontend Engineer"];
  assert.deepEqual(fitting("Software Developer", developers), developers);
  assert.deepEqual(fitting("Backend Engineer", developers), [developers[0]]);
});

test("a name the person removed is not searched, and one they added is", () => {
  const titles = ["Lagerhelfer (m/w/d) Minijob", "Kommissionierer für Frische im Logistikzentrum (m/w/d)", "Staplerfahrer (m/w/d)"];
  assert.deepEqual(fitting("Warehouse Worker", titles), titles.slice(0, 2));
  const names = { "Warehouse Worker": { add: ["Staplerfahrer"], drop: ["Lagerhelfer"] } };
  assert.deepEqual(fitting("Warehouse Worker", titles, names), titles.slice(1));
});

// What the rules reached on the ads rated by hand, by their titles alone; `scripts/measure-matching.ts`
// measures the same set with the ads' words.
const MOST_MISSED: Record<string, number> = { data: 1, dev: 2, mkt: 1, wh: 1, acc: 0, nurse: 0 };

test("the typed title of each rated person still finds the ads rated as fitting them", () => {
  for (const [person, { typed, years }] of Object.entries(rated.people)) {
    const matches = titleMatcher({ titles: [typed], languages: ["de"] });
    const good = rated.ads.filter((ad) => ad.person === person && ad.fits);
    const missed = good.filter((ad) => !matches(ad.title)).map((ad) => ad.title);
    assert.ok(missed.length <= MOST_MISSED[person]!, `${person} now misses ${missed.join("; ")}`);
    const asKind = good.filter((ad) => matches(ad.title) && kindOf(ad.title) !== null && !(kindOf(ad.title) === "lead" && years >= 8));
    // Two of the accountant's good ads are deputy and supervising roles.
    assert.ok(asKind.length <= (person === "acc" ? 2 : 0), `${person} now has ${asKind.map((ad) => ad.title).join("; ")} hidden as a kind`);
  }
});

test("an ad's words say which language it asks for and how well", () => {
  const german = (words: string) => readAd("Account Manager", words, ["DE"]).languages;
  const said = (need: string, words: string, level?: number) => [{ code: "de", need, words, ...(level ? { level } : {}) }];
  for (const words of ["German language skills are advantageous.", "Deutschkenntnisse sind von Vorteil", "Very good knowledge of spoken and written English, German is a plus"]) {
    assert.deepEqual(german(words).map(({ need }) => need), ["not-needed"], words);
  }
  const both = "Excellent communication skills in both English and German.";
  assert.deepEqual(german(both), said("must", both, 4));
  // No words at all say nothing about the language.
  assert.deepEqual(readAd("Account Manager", null, ["DE"]).languages, [{ code: "de", need: "unclear" }]);
  // Outside the countries of a language the ad is not labelled for it.
  assert.deepEqual(readAd("Account Manager", "German language skills are advantageous.", ["US"]).languages, []);
});

/** The two ads of one German employer's recorded feed, as a search saves them. */
async function employerAds(): Promise<Found[]> {
  const { net } = recorded(() => ({ body: fixture("personio-de.xml") }));
  return (await system("personio")!.read(net, "1komma5grad")).map((raw) => {
    const job = jobFrom(raw, "personio", "1komma5grad", null, new Map([["berlin", "DE"], ["hamburg", "DE"]]));
    return { ...job, reading: readAd(job.title, plainText(raw.ad!), job.countries), closed: false };
  });
}

const germany: Choice = { ...NO_CHOICE, onSite: true, remote: true, countries: ["DE"], remoteFrom: ["DE"], anyTitle: true };
const speaking = (german?: number): Person => ({ languages: german ? [{ code: "en", level: 5 }, { code: "de", level: german }] : [] });
const rows = (found: Found[], person: Person, choice = germany) => listed(found, choice, person);
const shortly = (title: string) => (title.includes("Warehouse Process") ? "manager" : "engineer");

test("a needed language hides an ad only from a person who gave languages and does not speak it well enough", async () => {
  const found = await employerAds();
  const seen = (person: Person) => {
    const list = rows(found, person);
    return [list.jobs.map((job) => shortly(job.title)), list.hidden];
  };
  assert.deepEqual(seen(speaking()), [["engineer", "manager"], {}]);
  assert.deepEqual(seen(speaking(2)), [["engineer"], { language: 1 }]);
  assert.deepEqual(seen(speaking(5)), [["engineer", "manager"], {}]);
  const shown = listed(found, germany, speaking(2), ["language"]).jobs;
  assert.deepEqual(shown.map((job) => [shortly(job.title), job.hidden, job.asks?.need]), [["engineer", undefined, "not-needed"], ["manager", "language", "must"]]);
});

// Titles as their ads wrote them; only the day and the words read from them are set here.
function ad(title: string, set: Partial<Raw> & { words?: string } = {}): Found {
  const { words, ...raw } = set;
  const job = jobFrom({ id: `${title} ${raw.places}`, title, url: `https://example.org/${encodeURIComponent(title + raw.places)}`, places: ["Berlin"], countries: ["DE"], posted: "2026-12-01", ...raw },
    "personio", "Inditex", null, new Map());
  return { ...job, closed: false, ...(words ? { reading: readAd(title, words, job.countries) } : {}) };
}

test("a language with too few hand-checked ads is labelled but hides nothing", () => {
  const found = [ad("Customer Service Representative - Dutch Speaking", { words: "Fluent Dutch is required for this role." })];
  const list = rows(found, speaking(5));
  assert.deepEqual([list.hidden, list.jobs[0]!.asks?.code, list.jobs[0]!.asks?.need], [{}, "nl", "must"]);
});

test("jobs asking more years go down, then unclear remote ones last, and German not needed comes before newer", () => {
  const found = [
    ad("Marketing Manager", { posted: "2026-12-20", words: "Excellent communication skills in both English and German." }),
    ad("Growth Manager", { posted: "2026-12-02", words: "German language skills are advantageous." }),
    ad("Brand Manager", { posted: "2026-12-28", words: "German language skills are advantageous. At least 7 years of experience in marketing." }),
    ad("Campaign Manager", { posted: "2026-12-29", places: ["Remote"], countries: [] }),
  ];
  const titles = (person: Person) => rows(found, person).jobs.map((job) => job.title);
  assert.deepEqual(titles({ languages: [], years: 4 }), ["Growth Manager", "Marketing Manager", "Brand Manager", "Campaign Manager"]);
  // Someone who speaks German well has the newer one first.
  assert.deepEqual(titles({ languages: [{ code: "de", level: 6 }], years: 4 }), ["Marketing Manager", "Growth Manager", "Brand Manager", "Campaign Manager"]);
});

test("one ad for many cities is one row that names them all; two openings in one city stay two", () => {
  const title = (city: string) => `Inditex Mitarbeiter (m/w/d) Store Logistik im Fashion-Bereich ${city} & Umgebung`;
  const cities = ["Konstanz", "Berlin"].map((city) => ad(title(city), { places: [city] }));
  const merged = rows(cities, speaking()).jobs;
  assert.deepEqual([merged.length, merged[0]!.place.split("; ").sort(), merged[0]!.also?.length], [1, ["Berlin", "Konstanz"], 1]);
  const openings = ["1", "2"].map((id) => ad(title("Berlin"), { id, url: `https://example.org/${id}` }));
  assert.equal(rows(openings, speaking()).jobs.length, 2);
});

test("student jobs, internships and ads without an opening are hidden unless searched for; leading roles only from few years", () => {
  const titles = [
    "Werkstudent:in Fullstack Developer - ERP & Prozessautomatisierung (m/w/d)", "Software Engineer Internship for HPI Students",
    "Chief Accountant / Accounting Supervisor", "Account Development Representative - Future Openings Talent Pool",
  ];
  const found = titles.map((title) => ad(title));
  const hidden = (years: number | undefined, choice = germany) => rows(found, { languages: [], years }, choice).hidden;
  assert.deepEqual(hidden(3), { student: 1, training: 1, lead: 1, pool: 1 });
  assert.deepEqual(hidden(12), { student: 1, training: 1, pool: 1 });
  assert.deepEqual(hidden(undefined), { student: 1, training: 1, pool: 1 });
  assert.deepEqual(hidden(3, { ...germany, titles: ["Werkstudent"] }), { training: 1, lead: 1, pool: 1 });
});

test("languages and years are filled in from the profile", () => {
  const fact = (type: Fact["type"], parts: Partial<Fact>): Fact => ({
    id: "1", type, source: "cv", file: "cv.pdf", quote: "", at: "2026-12-01", text: "", title: "", organisation: "", place: "", from: "", to: "", level: "", ...parts,
  });
  const facts = [
    fact("language", { text: "Deutsch", level: "A2" }),
    fact("language", { text: "English", level: "fluent" }),
    fact("language", { text: "Hindi", level: "Native" }),
    fact("job", { from: "03/2019", to: "02/2021" }),
    fact("job", { from: "2020", to: "heute" }),
  ];
  assert.deepEqual(languagesFrom(facts), [{ code: "de", level: 2 }, { code: "en", level: 5 }, { code: "hi", level: 7 }]);
  // March 2019 to December 2026, the overlap counted once.
  assert.equal(yearsFrom(facts, new Date("2026-12-30")), 7);
});
