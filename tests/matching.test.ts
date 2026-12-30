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
import { type Choice, NO_CHOICE, readChoice } from "../src/shared/search.ts";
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
  assert.deepEqual(shown.map((job) => [shortly(job.title), job.hidden, job.asks?.need]), [["manager", "language", "must"], ["engineer", undefined, "not-needed"]]);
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
  assert.deepEqual([merged.length, merged[0]!.place.split("; ").sort(), merged[0]!.cities?.map((city) => city.url).sort()], [1, ["Berlin", "Konstanz"], cities.map((job) => job.url).sort()]);
  // Ads that name no employer may be two employers', so they stay two.
  assert.equal(rows(cities.map((job) => ({ ...job, company: "" })), speaking()).jobs.length, 2);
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

test("a pressed reason's jobs come first, so that they show in a list longer than one page", () => {
  const many = Array.from({ length: 101 }, (_, at) => ad("Marketing Manager", { id: String(at), url: `https://example.org/${at}` }));
  const list = listed([...many, ad("Software Engineer Internship for HPI Students")], germany, speaking(), ["training"]);
  assert.equal(list.jobs[0]!.hidden, "training");
});

test("an ordinary job whose title only looks like a student, training or leading one is not of that kind", () => {
  const ordinary = [
    "Kitchen Staff (m/w/d)", "Anästhesist (m/w/d)", "Prothesist (m/w/d)", "Synthesis Chemist", "Stage Manager", "Busfahrer Schülerverkehr (m/w/d)",
    "Assistenz der Geschäftsführung (m/w/d)", "Assistant to the Director", "Teamassistenz der Geschäftsführung (m/w/d)", "Assistent Geschäftsführung (m/w/d)", "Nachhilfelehrer für Schüler (m/w/d)", "Praktiker im Gartenbau (m/w/d)",
  ];
  assert.deepEqual(ordinary.filter((title) => kindOf(title) !== null), []);
  assert.deepEqual(["Staff Software Engineer", "Geschäftsführer (m/w/d)", "Masterthesis Marketing", "Stage - Assistant marketing", "Praktikum im Vertrieb", "Schülerjob Lager", "Ferienjob für Schüler"].map(kindOf),
    ["lead", "lead", "training", "training", "training", "student", "student"]);
});

test("a leading role is not hidden when the person searches it, also under another name of their title", () => {
  const found = [ad("Teamleiter Lager (m/w/d)")];
  const hidden = (titles: string[]) => rows(found, { languages: [], years: 3 }, { ...germany, anyTitle: false, titles }).hidden;
  assert.deepEqual(hidden(["Warehouse Manager"]), {});
  assert.deepEqual(rows(found, { languages: [], years: 3 }).hidden, { lead: 1 });
});

test("a comma sets another requirement apart, which does not decide about German", () => {
  const read = (words: string) => {
    const { need, level } = readAd("Account Manager", words, ["DE"]).languages[0]!;
    return level ? `${need} ${level}` : need;
  };
  const sentences: [string, string][] = [
    ["Good German, no prior experience necessary", "must 4"],
    ["Gute Deutschkenntnisse, Berufserfahrung nicht erforderlich", "must 4"],
    ["Fluent German is required, English is not required", "must 4"],
    ["Fluent in German (C1), English is a plus", "must 5"],
    ["Fluent in German, French is a plus", "must 4"],
    ["German (C1), Polish is a plus", "must 5"],
    ["Du sprichst fließend Deutsch (C-Level) und kannst dich idealerweise auch auf Englisch sicher verständigen", "must 4"],
    ["Fluent German and ideally English", "must 4"],
    ["Deutschkenntnisse, mindestens B1", "must 3"],
    ["Ob auf Deutsch oder Englisch, ob schriftlich oder mündlich: Im Umgang mit deinen Mitmenschen findest du die richtigen Worte\nWir suchen für unser Team eine Person, die mit uns an den Projekten arbeitet und die Kunden in der Region bei den Fragen zu unseren Produkten berät und sie auf dem Weg begleitet.", "must 4"],
    ["Sehr gute Deutschkenntnisse, mindestens C1", "must 5"],
    ["German language skills, while not required, are a plus", "not-needed"],
    ["Knowledge of German, French or Italian is a plus", "not-needed"],
    ["Ideally, you also speak German", "not-needed"],
    ["Nice to have: French, German language skills", "not-needed"],
    ["Ideally you have sales experience, knowledge of German", "not-needed"],
    ["Nice to have: Python, SQL, German language skills", "not-needed"],
    ["Knowledge of German, French, Italian, or Spanish is a plus", "not-needed"],
    ["You speak German, English is a plus", "must 4"],
    ["Deutschkenntnisse, Englisch C1", "must 4"],
    ["Fluent in English, preferably also in German", "not-needed"],
    ["Knowledge of German is useful", "not-needed"],
    ["German language skills are of advantage", "not-needed"],
    ["German is a valuable asset", "not-needed"],
    ["Fluent German (preferably C1)", "must 4"],
    ["German language skills, ideally B1/B2", "not-needed"],
    ["Fluent English (C1) and German (B1 preferred)", "not-needed"],
    ["Fluent German (preferably native)", "must 4"],
    ["Fluent German (preferably at C1 level)", "must 4"],
    ["Fluent English and preferably B2 German", "not-needed"],
    ["Fluent English and German (preferably C1)", "must 4"],
    ["Excellent English and German skills (preferably C1)", "must 4"],
    ["Very good written and spoken English and German (preferably C1)", "must 4"],
    ["Fluent English (preferably C1) and German", "must 4"],
  ];
  assert.deepEqual(sentences.map(([words]) => [words, read(words)]), sentences);
});

test("an ad in English and French that never mentions German does not say German is a must", () => {
  const words = "We are looking for you to join our team and work with our clients. " +
    "Nous recherchons une personne pour notre équipe et vous serez dans les bureaux avec des clients.";
  assert.notEqual(readAd("Account Manager", words, ["CH"]).languages.find((one) => one.code === "de")?.need, "must");
});

test("ads that say German is not needed stand above ads with no label, also newer ones", () => {
  const found = [
    ad("Growth Manager", { posted: "2026-12-02", words: "German language skills are advantageous." }),
    ad("Brand Manager", { posted: "2026-12-28", places: ["Remote"], countries: ["DE", "US", "FR", "ES", "NL"] }),
  ];
  assert.deepEqual(rows(found, speaking(2)).jobs.map((job) => [job.title, job.asks?.need]), [["Growth Manager", "not-needed"], ["Brand Manager", undefined]]);
});

test("years the person emptied stay empty, and levels are read as LinkedIn and each language write them", () => {
  assert.equal(readChoice({ ...germany, years: null }).years, null);
  const level = (words: string) => languagesFrom([{ id: "1", type: "language", source: "cv", file: "cv.pdf", quote: "", at: "2026-12-01", text: "German", title: "", organisation: "", place: "", from: "", to: "", level: words }])[0]!.level;
  // LinkedIn's five levels, then words whose marks are dropped before they are compared.
  assert.deepEqual([
    "Native or bilingual proficiency", "Full professional proficiency", "Professional working proficiency", "Limited working proficiency", "Elementary proficiency",
    "मातृभाषा", "धाराप्रवाह", "اللغة الأم", "ネイティブ",
  ].map(level), [7, 5, 4, 3, 2, 7, 5, 7, 7]);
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
