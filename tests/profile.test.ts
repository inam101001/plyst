// The person's facts. Intent, from the ask for the profile: "plyst reads a PDF or Word CV and a
// LinkedIn export file", "CVs in English, German, Arabic and Japanese give correct facts, and a
// missing one stays empty", "nothing enters the profile without the person's yes" and "closing the
// app at any step continues there next time". From the ask after it: "Reading a CV in plyst is honest
// about its limits and can be stopped", "a clear message with a way on" for scanned PDFs and old .doc files,
// and "test against LinkedIn's documented format". The CVs in tests/fixtures/cv are of invented people and
// were saved by Microsoft Word, the one named for ReportLab by that library.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Store } from "../src/data/store.ts";
import { docxText } from "../src/profile/docx.ts";
import { borneOut } from "../src/profile/extract.ts";
import { line, pdfText } from "../src/profile/pdf.ts";
import { Profile, type Parts } from "../src/profile/profile.ts";
import { PARTS } from "../src/shared/facts.ts";
import { professorsCv, scannedCv } from "./made-cvs.ts";

const cv = (name: string) => join(import.meta.dirname, "fixtures", "cv", name);
const pdf = (bytes: Uint8Array) => pdfText(bytes, join(import.meta.dirname, "..", "node_modules", "pdfjs-dist", "cmaps"));
const words = async (name: string) => (name.endsWith(".pdf") ? (await pdf(readFileSync(cv(name)))).text : docxText(readFileSync(cv(name))));

// Each list holds lines as the CV's author typed them.
const WRITTEN: Record<string, string[]> = {
  "cv-en.docx": ["Maya Okafor", "maya.okafor@example.org | +44 20 7946 0958 | Leeds, United Kingdom",
    "Senior Backend Developer, Northgate Analytics, Leeds", "April 2022 – Present", "BSc Computer Science, University of Sheffield, 2015 – 2018"],
  "cv-de.pdf": ["Jonas Brandt", "Pflegefachmann, Klinikum Waldblick, Kassel", "seit 03/2021",
    "Gesundheits- und Krankenpfleger, Seniorenzentrum Am Lindenhof, Göttingen", "Deutsch (Muttersprache), Englisch (B1)"],
  // Its writer never switched the address and the bullets over to right to left.
  "cv-ar.pdf": ["ليلى حداد", "البريد الإلكتروني: layla.haddad@example.org", "• إعداد القوائم المالية الشهرية", "العنوان: عمّان، الأردن", "محاسبة أولى، شركة النخيل للتجارة، عمّان", "من 2021 حتى الآن",
    "بكالوريوس محاسبة، جامعة اليرموك، 2013 - 2017", "العربية (اللغة الأم)، الإنجليزية"],
  // This one names a predefined Japanese character map and carries no table of its own back to Unicode.
  "cv-ja-reportlab.pdf": ["氏名: 高橋 陽斗", "住所: 北海道札幌市", "2019年4月 株式会社ひかり物流 入社 配車担当", "日本語（母語）、英語"],
  "cv-ja.pdf": ["氏名: 佐藤 美咲", "住所: 神奈川県横浜市", "2020年4月 株式会社みなとデザイン 入社 ウェブデザイナー", "Figma、HTML、CSS", "日本語（母語）、英語"],
};

for (const [name, lines] of Object.entries(WRITTEN)) {
  test(`${name} is read line by line, in the order a person reads it`, async () => {
    const read = (await words(name)).split("\n");
    for (const line of lines) assert.ok(read.includes(line), `${line} is missing from:\n${read.join("\n")}`);
  });
}

test("a joined lam and alef after the Arabic article is put right where the file is read", () => {
  // "Communications" and "social" as Word's PDF hands them over, with the two letters exchanged.
  const handed = (str: string) => line([{ str, dir: "rtl", x: 0, y: 0 }]);
  assert.equal(handed("االتصاالت"), "الاتصالات");
  assert.equal(handed("االجتماعية"), "الاجتماعية");
});

test("an address that stands first in an Arabic line stays first", () => {
  // The contact line of a CV that plyst made, as it comes out of the PDF.
  assert.equal(line([
    { str: "layla.haddad@example.org", dir: "ltr", x: 435, y: 0 },
    { str: "ي", dir: "rtl", x: 404, y: 0 }, { str: "ب", dir: "rtl", x: 414, y: 0 }, { str: "د", dir: "rtl", x: 418, y: 0 },
  ]), "layla.haddad@example.orgدبي");
});

const fact = (type: string, parts: Record<string, string>) =>
  ({ type, text: "", title: "", organisation: "", place: "", from: "", to: "", level: "", quote: "", ...parts });

test("a value the CV does not state is left out, and what it states is kept as written", async () => {
  const text = await words("cv-ar.pdf");
  const kept = borneOut({ facts: [
    fact("job", { title: "محاسبة أولى", organisation: "شركة النخيل للتجارة", place: "عمّان", from: "2021", to: "2023", quote: "محاسبة أولى، شركة النخيل للتجارة، عمّان" }),
    fact("language", { text: "الإنجليزية", level: "C1" }),
    // The joined lam and alef can arrive in either order; the person still sees the word spelled right.
    fact("email", { text: "layla.haddad@example.org", quote: "البريد الإلكتروني" }),
    // Outside the article the file's text keeps the two letters exchanged; the value spelled right still matches it.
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
  return { folder, store, profile: new Profile(parts), again: () => new Profile({ ...parts, isNew: () => false }) };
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

/** A Profile whose AI finds `found` in whatever it is given, and the texts it was given. */
function withAi(found: object[], more: Partial<Parts["ai"]> = {}) {
  const given: string[] = [];
  const made = person({ ai: { main: () => "claude", run: async (job) => (given.push(job.input), { ok: true, data: { facts: found }, ai: "claude" }), ...more } });
  const file = (name: string, bytes: Buffer) => {
    const path = join(made.folder, name);
    writeFileSync(path, bytes);
    return path;
  };
  return { ...made, given, file };
}
const professor = fact("name", { text: "Ingrid Solheim", quote: "Ingrid Solheim" });

test("a CV longer than plyst reads says how much was read, and one that fits says nothing", async () => {
  const { profile, given, file } = withAi([professor]);
  assert.deepEqual(await profile.read(file("fits.pdf", professorsCv(30))), { found: 1 });
  assert.deepEqual(await profile.read(file("pages.pdf", professorsCv(45))), { found: 0, cut: { pages: 30, of: 45 } });
  // 20 publications stand on a page.
  assert.ok(given[1]!.includes("\n600. Solheim") && !given[1]!.includes("\n601. Solheim"));
  // Twice as many to a page: the text ends before page 30 does, so the pages are not the limit to name.
  assert.deepEqual(await profile.read(file("text.pdf", professorsCv(45, 40))), { found: 0, cut: { characters: 60_000 } });
  assert.equal(given[2]!.length, 60_000);
});

test("Stop ends the AI's reading and keeps nothing, also of an answer that comes too late", async () => {
  let started!: () => void;
  const asked = new Promise<void>((resolve) => (started = resolve));
  const { profile, store, file } = withAi([professor], {
    run: (_job, signal) => new Promise((resolve) => {
      signal.addEventListener("abort", () => resolve({ ok: true, data: { facts: [professor] }, ai: "claude" }));
      started();
    }),
  });
  assert.equal(profile.stop(), undefined);
  const reading = profile.read(file("cv.pdf", professorsCv(1)));
  await asked;
  assert.deepEqual(await profile.read(cv("linkedin.zip")), { found: 0, problem: "busy" });
  const stopped = { found: 0, problem: "ai", trouble: "stopped" };
  assert.deepEqual(profile.stop(), stopped);
  assert.deepEqual(await reading, stopped);
  assert.deepEqual([profile.view().proposals, store.list("fact")], [[], []]);
  // The next file is read as if nothing had been stopped.
  assert.deepEqual(await profile.read(cv("linkedin.zip")), { found: 15 });
});

test("a file plyst cannot read says which kind it is, and asks no AI in vain", async () => {
  const { profile, given, file } = withAi([]);
  assert.deepEqual(await profile.read(file("cv.doc", Buffer.from("D0CF11E0A1B11AE1", "hex"))), { found: 0, problem: "oldWord" });
  assert.deepEqual(await profile.read(file("scan.pdf", scannedCv(2))), { found: 0, problem: "noText" });
  assert.deepEqual(await profile.read(file("broken.pdf", Buffer.from("%PDF-1.4\n"))), { found: 0, problem: "unreadable" });
  // LinkedIn's smaller download holds the parts that were ticked, and here the profile was not.
  assert.deepEqual(await profile.read(cv("linkedin-connections.zip")), { found: 0, problem: "zip" });
  assert.deepEqual(given, []);
  // The line a scanning app writes on every page is text, so an AI is asked and finds nothing.
  assert.deepEqual(await profile.read(file("marked.pdf", scannedCv(2, "Scanned with CamScanner"))), { found: 0, problem: "nothing" });
});

// The files, their columns and their dates are those LinkedIn's help page and its data portability documents
// name, with the sizes written after each file's data as a server streams them. The person is invented.
test("LinkedIn's larger download gives the facts of every file plyst reads", async () => {
  const { profile } = person();
  await profile.read(cv("linkedin-all-files.zip"));
  assert.deepEqual(profile.view().proposals.map((one) => [one.type, ...PARTS.map((part) => one[part]).filter(Boolean)]), [
    ["name", "Zoë García López"],
    ["headline", "Data analyst, health care"],
    ["summary", "I turn hospital data into plans.\n\nI like \"boring\" tables."],
    ["address", "Madrid, Community of Madrid, Spain"],
    ["email", "zoe.garcia@example.org"],
    ["phone", "+34 910 000 000"],
    ["job", "Data analyst", "Clínica Olmo", "Madrid", "Mar 2021"],
    ["duty", "Built the bed plan for three wards", "Clínica Olmo"],
    ["duty", "Cut the monthly report from two days to two hours", "Clínica Olmo"],
    ["job", "Junior analyst", "Norte Salud", "Sep 2018", "Feb 2021"],
    ["education", "BSc Statistics", "Universidad de Alcalá", "2014", "2018"],
    ["skill", "SQL"],
    ["skill", "R (Programming Language)"],
    ["language", "Spanish", "Native or bilingual proficiency"],
    ["language", "German"],
    ["certificate", "Certified Health Data Analyst", "Example Health Institute", "Jun 2022"],
  ]);
});

// From the same ask: "closing the app at any step continues there next time".
test("a kept step that cannot be read is left as it is, not started over", () => {
  const { folder, profile } = person();
  // A folder in the file's place is a read that fails with the file there, on every system.
  mkdirSync(join(folder, "profile.json"));
  assert.throws(() => profile.view(), { code: "EISDIR" });
  assert.ok(!existsSync(join(folder, "profile.json.new")));
});

// From the same ask: every CV and letter is written only from the facts, so a permit must not say one thing and hold another.
test("rewording a work permit drops the answer given for the old words", () => {
  const { store, profile } = person();
  profile.permit("DE", "no", "Needs a visa or sponsorship to work in Germany");
  const { id } = profile.view().facts[0]!;
  const held = () => store.list("fact").map((record) => [record.fields.name, record.fields.country, record.fields.may]);
  profile.change(id, { text: "Needs a visa or sponsorship to work in Germany" });
  assert.deepEqual(held(), [["Needs a visa or sponsorship to work in Germany", "DE", "no"]]);
  profile.change(id, { text: "May work in Germany" });
  assert.deepEqual(held(), [["May work in Germany", "", ""]]);
});

test("someone who used plyst before this is not sent through the first start", () => {
  assert.equal(person({ isNew: () => false }).profile.view().step, "done");
});
