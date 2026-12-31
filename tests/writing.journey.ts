// An application's CV and letter in the built window. Intent, from the ask for it: "Every sentence
// links to the facts it uses; a sentence with none is not shown as finished" for what an AI writes, and
// no proof of what the person writes themselves; "The app asks when something important is missing", "The person can edit every word, and a reply such as \"shorter,
// please\" marks what changed", "PDFs come from the app's own print function"; and the checks "an ad
// that demands a skill the person lacks never puts it into the CV", "a CV prints correctly in Latin,
// Arabic, Hindi and Japanese script, one and two pages long, and its text can be selected and read by
// employers' software", "photo, birth date and length follow the country file, and each can be
// changed", "leaving in the middle keeps the draft" and "works by hand without an AI". Run
// `npm run build` first. PLYST_SHOTS names a folder to keep pictures and the PDFs.
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { PDFiumLibrary } from "@hyzyla/pdfium";
import type { ElectronApplication, Page } from "playwright-core";
import { Store } from "../src/data/store.ts";
import { pdfPages, pdfText } from "../src/profile/pdf.ts";
import { en } from "../src/shared/i18n/en.ts";
import { plain } from "../src/shared/facts.ts";
import { faults, folders, open, press, profile, resize, shot } from "./journey-app.ts";
import { arabic, hindi, japanese, latin, type Person } from "./writing-people.ts";

const say = (key: keyof typeof en, values: Record<string, string> = {}) =>
  (en[key] as string).replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
const cmaps = join(import.meta.dirname, "..", "dist", "profile", "cmaps");
const photo = join(import.meta.dirname, "..", "src", "tray@2x.png");

type Made = { folder: string; job: string; facts: Record<string, string> };

/** A data file holding the person's confirmed facts and the one application. */
function prepare(person: Person, place = person.ad.place, birth = true): Made {
  const folder = profile();
  const store = Store.open(join(folder, "data", "plyst.db"), "journey");
  const facts: Record<string, string> = {};
  const add = (type: string, given: Record<string, string>) => {
    const made = store.add("fact", {
      type, text: "", title: "", organisation: "", place: "", from: "", to: "", level: "",
      source: "hand", file: "", quote: "", at: "2026-12-01T09:00:00.000Z", ...given,
    });
    facts[`${type} ${given.text ?? given.title}`] = made;
  };
  add("name", { text: person.name });
  add("email", { text: person.email });
  add("phone", { text: person.phone });
  if (birth) add("birth", { text: person.birth });
  person.jobs.forEach((job) => add("job", job));
  // The first job gets three duties, the two older ones all of them.
  person.jobs.forEach((job, at) => person.duties.slice(0, at ? person.duties.length : 3)
    .forEach((text) => add("duty", { text, organisation: job.organisation })));
  add("education", person.education);
  person.skills.forEach((text) => add("skill", { text }));
  const job = store.add("job", {
    company: person.ad.company, title: person.ad.title, place, link: "", closes: "", sent: "", ad: person.ad.text, added: "2026-12-20", colour: 0,
  });
  store.close();
  return { folder, job, facts };
}

async function write(made: Made): Promise<{ app: ElectronApplication; page: Page }> {
  const opened = await open(made.folder);
  await press(opened.page, `job:${made.job}`);
  await shot(opened.page, "job-page");
  await press(opened.page, `write:${made.job}`);
  await opened.page.locator(".writing .paper").waitFor();
  return opened;
}

/** A portrait as a phone stores it: lying on its side, with a note in the file to turn it upright. */
async function sidewaysPhoto(app: ElectronApplication, path: string): Promise<void> {
  const lying = Buffer.from(await app.evaluate(({ nativeImage }) =>
    nativeImage.createFromBitmap(Buffer.alloc(40 * 20 * 4, 128), { width: 40, height: 20 }).toJPEG(90).toString("base64")), "base64");
  // EXIF with one entry: orientation 6.
  const note = Buffer.concat([Buffer.from("Exif\0\0MM\0*\0\0\0\x08\0\x01", "binary"), Buffer.from([1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0])]);
  writeFileSync(path, Buffer.concat([lying.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, note.length + 2]), note, lying.subarray(2)]));
}

/** Presses the PDF button and returns the file it wrote. */
async function print(app: ElectronApplication, page: Page, made: Made, name: string): Promise<{ bytes: Buffer; pages: number; text: string; chrome: string }> {
  const path = join(made.folder, `${name}.pdf`);
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, path);
  await press(page, "w:pdf:file");
  await page.locator(".printing [role=status]").waitFor();
  const bytes = readFileSync(path);
  if (process.env.PLYST_SHOTS) {
    mkdirSync(process.env.PLYST_SHOTS, { recursive: true });
    copyFileSync(path, join(process.env.PLYST_SHOTS, `${name}.pdf`));
  }
  return { bytes, pages: await pdfPages(bytes, cmaps), text: (await pdfText(bytes, cmaps)).text, chrome: await chromeText(bytes) };
}

/**
 * The text as Chrome's and Edge's PDF reader takes it out. Devanagari needs a reader that follows the
 * file's own note of the letters behind a joined shape, which the one inside plyst does not.
 */
async function chromeText(bytes: Buffer): Promise<string> {
  const library = await PDFiumLibrary.init();
  const document = await library.loadDocument(bytes);
  const text = [...document.pages()].map((one) => one.getText()).join("\n");
  document.destroy();
  library.destroy();
  return text;
}

const has = (text: string, words: string) => plain(text).includes(plain(words));
// Arabic is compared word by word: `plain` reads a word ending in lam and the next one opening with
// alef as one run of the two letters.
const hasArabic = (text: string, words: string) => {
  const apart = (value: string) => ` ${value.split(/\s+/).map(plain).filter(Boolean).join(" ")} `;
  return apart(text).includes(apart(words));
};
const box = (page: Page, act: string) => page.locator(`[data-act="${act}"]:is(input, select)`);

test("by hand, without an AI: the person's own words need no proof, the country's custom can be changed, and leaving keeps it all", { timeout: 120_000 }, async () => {
  const made = prepare(latin);
  let { app, page } = await write(made);
  const typed = "Ich leite seit 2021 das Lager bei Havelmann Logistik.";
  try {
    await page.getByText(say("write.byHand")).waitFor();
    // Berlin: a CV there usually has a photo and the date of birth, and may run to two pages.
    assert.equal(await box(page, "w:country").inputValue(), "DE");
    assert.equal(await box(page, "w:photo").isChecked(), true);
    assert.equal(await box(page, "w:birth").isChecked(), true);
    assert.equal(await box(page, "w:pages").inputValue(), "2");
    await page.getByText(say("write.needPhoto")).waitFor();
    // Every word can be edited, so no field may hide the end of what it holds.
    const cut = await page.locator(".used input[type=text]").evaluateAll((all: HTMLInputElement[]) =>
      all.filter((input) => input.scrollWidth > input.clientWidth).map((input) => input.value));
    assert.deepEqual(cut, []);
    await shot(page, "writing-by-hand");

    await press(page, "w:add:summary");
    const summary = page.locator(".sen").first();
    await summary.locator("textarea").fill(typed);
    await summary.locator("textarea").blur();
    assert.equal(await page.locator(".sen.open").count(), 0);
    assert.equal(await page.locator('[data-act="w:pdf:file"]').isDisabled(), false);
    await summary.locator("select").selectOption(made.facts["job Lagerleiter"]!);
    await summary.locator(".linked li").filter({ hasText: "Havelmann" }).waitFor();

    const sideways = join(made.folder, "portrait.jpg");
    await sidewaysPhoto(app, sideways);
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, sideways);
    await page.getByRole("button", { name: say("write.choosePhoto"), exact: true }).click();
    const picture = page.locator(".doc-choices .photo img");
    await picture.waitFor();
    assert.deepEqual(await picture.evaluate((img: HTMLImageElement) => img.decode().then(() => [img.naturalWidth, img.naturalHeight])), [20, 40]);
    const german = await print(app, page, made, "by-hand-de");
    assert.ok(has(german.text, typed));
    assert.ok(has(german.text, latin.birth));

    await box(page, "w:country").selectOption("US");
    assert.equal(await box(page, "w:photo").isChecked(), false);
    assert.equal(await box(page, "w:birth").isChecked(), false);
    assert.equal(await box(page, "w:pages").inputValue(), "1");
    const american = await print(app, page, made, "by-hand-us");
    assert.ok(!has(american.text, latin.birth));
    await box(page, "w:birth").check();
    await box(page, "w:pages").selectOption("2");
    assert.ok(has((await print(app, page, made, "by-hand-us-birth")).text, latin.birth));

    await press(page, "w:tab:letter");
    await press(page, "w:addpar");
    await press(page, "w:add:par:0");
    // Typed key by key and closed straight after the last one, with no button pressed.
    await page.locator(".sen textarea").pressSequentially("Die Stelle bei Kranich Versand reizt mich.");
    await app.close();
    ({ app, page } = await write(made));
    assert.equal(await page.locator(".sen textarea").first().inputValue(), typed);
    assert.equal(await box(page, "w:country").inputValue(), "US");
    assert.equal(await box(page, "w:birth").isChecked(), true);
    await press(page, "w:tab:letter");
    const reason = "Die Stelle bei Kranich Versand reizt mich.";
    assert.equal(await page.locator(".sen textarea").inputValue(), reason);
    assert.ok(has((await print(app, page, made, "by-hand-letter")).text, reason));
    const kinds = await page.evaluate(async () => (await window.plystHost.applications("view")).entries!.map((entry) => entry.kind));
    assert.deepEqual(kinds.filter((kind) => kind === "draft" || kind === "photo"), []);
    await press(page, "w:tab:letter");
    await resize(app, page, 480);
    assert.deepEqual(await faults(page), []);
    await shot(page, "writing-letter-narrow");
  } finally {
    await app.close();
  }
});

// An application the person deletes takes what was written for it along.
test("a deleted application leaves no CV or letter behind", { timeout: 60_000 }, async () => {
  const made = prepare(latin);
  let { app, page } = await write(made);
  const drafts = () => {
    const store = Store.open(join(made.folder, "data", "plyst.db"), "journey");
    const found = store.list("draft").length;
    store.close();
    return found;
  };
  try {
    await box(page, "w:pages").selectOption("1");
    await app.close();
    assert.equal(drafts(), 1);
    ({ app, page } = await open(made.folder));
    await page.evaluate((id) => window.plystHost.applications("bin", { id }), made.job);
    await app.close();
    // Taken out at the start after the deletion, once there is no Undo left to press.
    ({ app, page } = await open(made.folder));
  } finally {
    await app.close();
  }
  assert.equal(drafts(), 0);
});

test("a job whose country is not clear is asked about, and then the date of birth that country expects", { timeout: 60_000 }, async () => {
  const made = prepare(latin, "Remote", false);
  const { app, page } = await write(made);
  try {
    assert.equal(await box(page, "w:country").inputValue(), "");
    await page.getByText(say("write.needCountry")).waitFor();
    assert.equal(await page.getByText(say("write.needBirth")).count(), 0);
    await box(page, "w:country").selectOption("DE");
    await page.getByText(say("write.needBirth")).waitFor();
  } finally {
    await app.close();
  }
});

// What the AI's company answers is scripted; everything plyst does with it is real.
test("a skill the ad demands and the person lacks is asked about and kept out, and a reply marks what changed", { timeout: 120_000 }, async () => {
  const person: Person = { ...latin, ad: { company: "Lumen Freight", title: "Warehouse lead", place: "London", text: "We need a warehouse lead who knows shift planning and has a Six Sigma certificate." } };
  const made = prepare(person);
  const { app, page } = await open(made.folder);
  try {
    await press(page, "view:ai");
    await page.getByRole("button", { name: say("ai.choose"), exact: true }).click();
    const card = page.getByRole("region", { name: "ChatGPT", exact: true });
    await card.getByRole("button", { name: say("setup.key"), exact: true }).click();
    await card.getByLabel(say("setup.keyLabel", { company: "OpenAI" })).fill("not-a-real-openai-key-3333");
    await card.getByLabel(say("setup.keyLabel", { company: "OpenAI" })).press("Enter");
    await card.getByRole("button", { name: say("setup.use", { name: "ChatGPT" }), exact: true }).click();

    await app.evaluate(() => {
      const state = globalThis as unknown as { sent: string[]; answers: unknown[] };
      state.sent = [];
      state.answers = [];
      globalThis.fetch = async (_url, init) => {
        state.sent.push(String(init!.body));
        const text = JSON.stringify(state.answers.shift());
        const message = { type: "message", id: "made-up", role: "assistant", content: [{ type: "output_text", text }] };
        const events = [
          { type: "response.created", response: { id: "made-up" } },
          { type: "response.output_item.added", output_index: 0, item: { ...message, content: [] } },
          { type: "response.output_text.delta", output_index: 0, content_index: 0, delta: text },
          { type: "response.completed", response: { id: "made-up", status: "completed", output: [message] } },
        ];
        return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
      };
    });
    const reason = "The job at Lumen Freight appeals to me.";
    const answer = (summary: string[]) => ({
      language: "en",
      // fact-5 is the first job.
      summary: summary.map((text) => ({ text, facts: ["fact-5"] })),
      duties: [],
      letter: {
        subject: "Warehouse lead", greeting: "Dear hiring team,",
        paragraphs: [[{ text: "I am applying to lead your warehouse.", facts: ["fact-5"] }, { text: reason, facts: [] }]],
        closing: "Kind regards",
      },
      wording: [],
      headings: { summary: "Profile", experience: "Experience", education: "Education", skills: "Skills", languages: "Languages", certificates: "Certificates", other: "Other", born: "Born" },
      asks: ["Six Sigma"],
      questions: [],
    });
    const next = (given: unknown) => app.evaluate((_electron, one) => void (globalThis as unknown as { answers: unknown[] }).answers.push(one), given);

    await press(page, "view:dash");
    await press(page, `job:${made.job}`);
    await press(page, `write:${made.job}`);
    const lead = "I lead the warehouse at Havelmann Logistik.";
    const claim = "I hold a Six Sigma certificate.";
    await next(answer([lead, claim]));
    await press(page, "w:ai");
    const invented = page.locator(".sen").filter({ hasText: claim });
    await invented.getByText(say("write.notInFacts")).waitFor();
    await page.getByText(say("write.needTerm", { term: "Six Sigma" })).waitFor();
    assert.equal(await page.locator('[data-act="w:pdf:file"]').isDisabled(), true);
    await shot(page, "writing-asks");
    await press(page, "w:have:0:no");
    assert.equal(await page.getByText(say("write.needTerm", { term: "Six Sigma" })).count(), 0);
    assert.equal(await page.locator('[data-act="w:pdf:file"]').isDisabled(), true);
    await invented.getByRole("button", { name: say("write.delete"), exact: true }).click();
    const pdf = await print(app, page, made, "missing-skill");
    assert.ok(has(pdf.text, lead));
    assert.ok(!has(pdf.text, "Six Sigma"));

    const shorter = "I run Havelmann's warehouse.";
    await next(answer([shorter]));
    await box(page, "w:reply").fill("Shorter, please");
    await box(page, "w:reply").press("Enter");
    const changed = page.locator(".sen.changed");
    await changed.getByText(say("write.changed")).waitFor();
    assert.equal(await changed.count(), 1);
    assert.equal(await changed.locator("textarea").inputValue(), shorter);
    assert.equal(await page.locator(".changes del").textContent(), lead);
    await shot(page, "writing-changed");
    const sent = await app.evaluate(() => (globalThis as unknown as { sent: string[] }).sent);
    const asked = JSON.parse((JSON.parse(sent.at(-1)!) as { input: { content: { text: string }[] }[] }).input.at(-1)!.content[0]!.text) as { reply: string; not_in_facts: string[] };
    assert.equal(asked.reply, "Shorter, please");
    assert.deepEqual(asked.not_in_facts, ["Six Sigma"]);
    assert.ok(!sent.at(-1)!.includes(latin.birth));
    await press(page, "w:tab:letter");
    await page.getByText(say("write.noFact")).waitFor();
    assert.equal(await page.locator('[data-act="w:pdf:file"]').isDisabled(), true);
    await shot(page, "writing-unfinished");
    // The sentence becomes a fact of the person's own, which finishes the letter and stays off the CV.
    await page.getByRole("button", { name: say("write.newFact"), exact: true }).click();
    await page.locator(".linked li").filter({ hasText: "appeals" }).waitFor();
    const letter = await print(app, page, made, "letter");
    assert.equal(letter.pages, 1);
    for (const words of [person.name, person.email, "Lumen Freight", "Warehouse lead", "Dear hiring team,", "I am applying to lead your warehouse.", "Kind regards"]) assert.ok(has(letter.text, words), words);
    await press(page, "w:tab:cv");
    assert.equal(await page.locator(".used").filter({ has: page.locator(`[value="${reason}"]`) }).locator('input[type="checkbox"]').isChecked(), false);
    await press(page, "w:undo");
    assert.equal(await page.locator(".sen textarea").first().inputValue(), lead);

    // An AI that gives the same words back, and one that does not answer: the text stays.
    await next(answer([lead]));
    await box(page, "w:reply").fill("Friendlier");
    await box(page, "w:reply").press("Enter");
    await page.getByText(say("write.noChange")).waitFor();
    assert.equal(await page.locator(".sen textarea").first().inputValue(), lead);
    await app.evaluate(() => {
      globalThis.fetch = async () => new Response("{}", { status: 500 });
    });
    await box(page, "w:reply").fill("Longer, please");
    await box(page, "w:reply").press("Enter");
    await page.locator(".writer .failed").waitFor();
    assert.equal(await page.locator(".sen textarea").first().inputValue(), lead);
    assert.equal(await box(page, "w:reply").inputValue(), "Longer, please");
  } finally {
    await app.close();
  }
});

for (const [script, person] of Object.entries({ latin, arabic, hindi, japanese })) {
  test(`a ${script} CV prints on one and on two pages, with text a reader can take out`, { timeout: 90_000 }, async () => {
    const made = prepare(person);
    const { app, page } = await write(made);
    const read = (pdf: { text: string; chrome: string }) => (script === "hindi" ? pdf.chrome : pdf.text);
    const found = script === "arabic" ? hasArabic : has;
    try {
      const long = await print(app, page, made, `${script}-two`);
      assert.equal(long.pages, 2);
      assert.ok(has(read(long), person.email), "two pages: the address");
      for (const words of [person.name, person.jobs[2]!.organisation, ...person.skills]) assert.ok(found(read(long), words), `two pages: ${words}`);
      const whole = person.duties.filter((words) => found(read(long), words));
      // Chrome's reader puts a letter of a joined Devanagari shape out of place in one sentence now
      // and then, whatever the font. The bundled font, which loses marks, leaves none whole.
      assert.ok(whole.length >= (script === "hindi" ? person.duties.length - 3 : person.duties.length), `two pages: ${whole.length} of ${person.duties.length} sentences whole`);
      await shot(page, `writing-${script}`);
      for (const job of person.jobs.slice(1)) await box(page, `w:inc:${made.facts[`job ${job.title}`]}`).uncheck();
      await box(page, "w:pages").selectOption("1");
      const short = await print(app, page, made, `${script}-one`);
      assert.equal(short.pages, 1);
      for (const words of [person.name, person.jobs[0]!.title]) assert.ok(found(read(short), words), `one page: ${words}`);
      assert.ok(person.duties.slice(0, 3).filter((words) => found(read(short), words)).length >= (script === "hindi" ? 2 : 3), "one page: the sentences");
      assert.ok(!found(read(short), person.jobs[2]!.organisation));
    } finally {
      await app.close();
    }
  });
}
