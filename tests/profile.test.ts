// The person's facts. Intent, from the ask for the profile: "plyst reads a PDF or Word CV and a
// LinkedIn export file", "CVs in English, German, Arabic and Japanese give correct facts, and a
// missing one stays empty", "nothing enters the profile without the person's yes" and "closing the
// app at any step continues there next time". The CVs in tests/fixtures/cv are of invented people and
// were saved by Microsoft Word.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Store } from "../src/data/store.ts";
import { docxText } from "../src/profile/docx.ts";
import { borneOut } from "../src/profile/extract.ts";
import { pdfText } from "../src/profile/pdf.ts";
import { Profile, type Parts } from "../src/profile/profile.ts";

const cv = (name: string) => join(import.meta.dirname, "fixtures", "cv", name);
const pdf = (bytes: Uint8Array) => pdfText(bytes, join(import.meta.dirname, "..", "node_modules", "pdfjs-dist", "cmaps"));
const words = async (name: string) => (name.endsWith(".pdf") ? pdf(readFileSync(cv(name))) : docxText(readFileSync(cv(name))));

// Each list holds lines as the CV's author typed them.
const WRITTEN: Record<string, string[]> = {
  "cv-en.docx": ["Maya Okafor", "maya.okafor@example.org | +44 20 7946 0958 | Leeds, United Kingdom",
    "Senior Backend Developer, Northgate Analytics, Leeds", "April 2022 – Present", "BSc Computer Science, University of Sheffield, 2015 – 2018"],
  "cv-de.pdf": ["Jonas Brandt", "Pflegefachmann, Klinikum Waldblick, Kassel", "seit 03/2021",
    "Gesundheits- und Krankenpfleger, Seniorenzentrum Am Lindenhof, Göttingen", "Deutsch (Muttersprache), Englisch (B1)"],
  "cv-ar.pdf": ["ليلى حداد", "العنوان: عمّان، الأردن", "محاسبة أولى، شركة النخيل للتجارة، عمّان", "من 2021 حتى الآن",
    "بكالوريوس محاسبة، جامعة اليرموك، 2013 - 2017", "العربية (اللغة الأم)، الإنجليزية"],
  "cv-ja.pdf": ["氏名: 佐藤 美咲", "住所: 神奈川県横浜市", "2020年4月 株式会社みなとデザイン 入社 ウェブデザイナー", "Figma、HTML、CSS", "日本語（母語）、英語"],
};

for (const [name, lines] of Object.entries(WRITTEN)) {
  test(`${name} is read line by line, in the order a person reads it`, async () => {
    const read = (await words(name)).split("\n");
    for (const line of lines) assert.ok(read.includes(line), `${line} is missing from:\n${read.join("\n")}`);
  });
}

const fact = (type: string, parts: Record<string, string>) =>
  ({ type, text: "", title: "", organisation: "", place: "", from: "", to: "", level: "", quote: "", ...parts });

test("a value the CV does not state is left out, and what it states is kept as written", async () => {
  const text = await words("cv-ar.pdf");
  const kept = borneOut({ facts: [
    fact("job", { title: "محاسبة أولى", organisation: "شركة النخيل للتجارة", place: "عمّان", from: "2021", to: "2023", quote: "محاسبة أولى، شركة النخيل للتجارة، عمّان" }),
    fact("language", { text: "الإنجليزية", level: "C1" }),
    // The joined lam and alef can arrive in either order; the person still sees the word spelled right.
    fact("email", { text: "layla.haddad@example.org", quote: "البريد الإلكتروني" }),
    // Outside the article the two letters stay as the file holds them, and the value still matches.
    fact("skill", { text: "خدمة العملاء" }),
    fact("phone", { text: "+962 7 9000 0000" }),
    fact("hobby", { text: "محاسبة" }),
  ] }, text);
  assert.deepEqual(kept.map((one) => [one.type, one.text || one.title, one.from, one.to, one.level]), [
    ["job", "محاسبة أولى", "2021", "", ""],
    ["language", "الإنجليزية", "", "", ""],
    ["email", "layla.haddad@example.org", "", "", ""],
    ["skill", "خدمة العملاء", "", "", ""],
  ]);
  assert.equal(kept[0]!.quote, "محاسبة أولى، شركة النخيل للتجارة، عمّان");
  assert.equal(kept[2]!.quote, "البريد الإلكتروني");
});

const folders: string[] = [];
const stores: Store[] = [];
after(() => {
  stores.forEach((store) => store.close());
  folders.forEach((folder) => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
});

function person(more: Partial<Parts> = {}) {
  const folder = mkdtempSync(join(tmpdir(), "plyst-profile-"));
  folders.push(folder);
  const store = Store.open(join(folder, "plyst.db"), "test");
  stores.push(store);
  const parts: Parts = {
    file: join(folder, "profile.json"), store: () => store, isNew: () => true, pdf,
    ai: { main: () => null, run: async () => assert.fail("there is no AI to ask") },
    ...more,
  };
  return { store, profile: new Profile(parts), again: () => new Profile({ ...parts, isNew: () => false }) };
}

test("a file's facts wait for a yes: nothing is saved before it, and closing plyst loses nothing", async () => {
  const { store, profile, again } = person();
  profile.go("cv");
  assert.deepEqual(await profile.read(cv("linkedin.zip")), { found: 15 });
  profile.go("facts");
  assert.equal(store.list("fact").length, 0);

  const reopened = again();
  assert.equal(reopened.view().step, "facts");
  const offered = reopened.view().proposals;
  assert.equal(offered.length, 15);
  const find = (type: string) => offered.find((one) => one.type === type)!;
  assert.deepEqual([find("job").title, find("job").organisation, find("job").from, find("job").to], ["Senior Backend Developer", "Northgate Analytics", "Apr 2022", ""]);

  reopened.accept(find("name").id);
  reopened.reject(find("headline").id);
  reopened.accept(find("job").id, { title: "Lead Developer", organisation: "Northgate Analytics" });
  assert.deepEqual(store.list("fact").map((record) => [record.fields.type, record.fields.name, record.fields.source, record.fields.file]).sort(), [
    ["job", "Lead Developer, Northgate Analytics", "linkedin", "linkedin.zip"],
    ["name", "Maya Okafor", "linkedin", "linkedin.zip"],
  ]);
  assert.equal(again().view().proposals.length, 12);
  // The same file again offers nothing already saved or already waiting.
  assert.deepEqual(await reopened.read(cv("linkedin.zip")), { found: 2 });
});

test("without an AI a CV is not read, and what the person types is saved as theirs", async () => {
  const { store, profile } = person();
  assert.deepEqual(await profile.read(cv("cv-en.docx")), { found: 0, problem: "noAi" });
  assert.equal(profile.add("skill", { text: "  " }), false);
  assert.equal(profile.add("skill", { text: "Go", level: "expert" }), true);
  profile.permit("DE", "no", "Needs a visa or sponsorship to work in Germany");
  profile.permit("DE", "yes", "May work in Germany");
  assert.deepEqual(store.list("fact").map((record) => [record.fields.name, record.fields.source, record.fields.level]), [
    ["Go", "hand", ""],
    ["May work in Germany", "hand", ""],
  ]);
});

test("someone who used plyst before this is not sent through the first start", () => {
  assert.equal(person({ isNew: () => false }).profile.view().step, "done");
});
