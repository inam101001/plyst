// Drives the built window over a person's own applications. Intent, from the ask: "The dashboard
// shows a person's whole job search in the Timeline look: what is due today, what comes next, and
// one page for each application with its ad, documents, notes, contacts and dates", with its
// numbered checks quoted at each test. Run `npm run build` first.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ElectronApplication, Page } from "playwright-core";
import { Session } from "../src/data/session.ts";
import { Store, type Value } from "../src/data/store.ts";
import { Cache } from "../src/jobs/cache.ts";
import { jobFrom } from "../src/jobs/job.ts";
import { system } from "../src/jobs/systems.ts";
import { writeDay, type Entry } from "../src/shared/applications.ts";
import { localTimeZone, wallAt } from "../src/shared/calendar.ts";
import { addDays, formats } from "../src/shared/format.ts";
import { de } from "../src/shared/i18n/de.ts";
import { en } from "../src/shared/i18n/en.ts";
import { words } from "../src/shared/i18n/index.ts";
import { dueReminders } from "../src/shared/reminders.ts";
import { NO_CHOICE } from "../src/shared/search.ts";
import { faults, folders, keep, open, press, profile, resize, shared, shot } from "./journey-app.ts";
import { recorded } from "./recorded.ts";

// The days are counted from the real today, which the main process reads for reminders and marks.
const TODAY = writeDay(wallAt(Date.now(), localTimeZone()));
const day = (from: number) => writeDay(addDays({ year: Number(TODAY.slice(0, 4)), month: Number(TODAY.slice(5, 7)), day: Number(TODAY.slice(8)) }, from));

type Seed = { kind: string; fields: Record<string, Value>; of?: number };

const AD = `We are looking for an operations analyst for our cold chain in Malmö.

You will plan routes, watch delivery figures and work with the night shift.`;

const applicationsOf = (): Seed[] => [
  { kind: "job", fields: { company: "Halden Logistics", title: "Operations analyst", place: "Oslo", ad: AD, added: day(-6), closes: day(2), colour: 0, link: "https://example.com/jobs/operations-analyst" } },
  { kind: "job", fields: { company: "Osterhaus Verlag", title: "Data editor", place: "Leipzig", added: day(-20), sent: day(-13), colour: 1 } },
  { kind: "job", fields: { company: "Lindqvist Audio", title: "Support engineer", place: "Uppsala", added: day(-9), sent: day(-4), colour: 2 } },
  { kind: "job", fields: { company: "Fernbach & Söhne", title: "Planner", added: day(-30), sent: day(-25), ended: "rejected", colour: 3 } },
  { kind: "job", fields: { company: "Coppergate", title: "Office coordinator", added: day(-3), closes: day(20), aside: day(5), colour: 4 } },
  { kind: "contact", of: 0, fields: { name: "Mira Solberg", role: "Recruiter", reach: "mira@example.com" } },
  { kind: "date", of: 0, fields: { what: "other", name: "Work sample due", day: day(4), time: "", zone: "" } },
  { kind: "document", of: 0, fields: { name: "cover-letter.txt", size: 12, data: new TextEncoder().encode("Dear Mira, …"), added: day(-6) } },
];

/** A profile that holds these, with every reminder due by now already shown so the run raises none. */
function holding(seeds: Seed[]): string {
  const folder = profile();
  const store = Store.open(join(folder, "data", "plyst.db"), "journey");
  const ids: string[] = [];
  for (const { kind, fields, of } of seeds) ids.push(store.add(kind, of === undefined ? fields : { ...fields, job: ids[of]! }));
  const entries: Entry[] = store.list(undefined, "data");
  store.close();
  const f = formats("en", "en-GB");
  const shown = dueReminders(entries, words("en", f.number), f, Date.now(), localTimeZone(), new Set()).map((one) => one.key);
  writeFileSync(join(folder, "data", "reminders-shown.json"), JSON.stringify(shown));
  return folder;
}

/** Keeps the titles of the messages in place of Windows showing them. */
const holdMessages = (app: ElectronApplication) =>
  app.evaluate(({ Notification }) => {
    const titles: string[] = ((globalThis as { titles?: string[] }).titles = []);
    Notification.prototype.show = function (this: { title: string }) { titles.push(this.title); };
  });
const messages = (app: ElectronApplication) => app.evaluate(() => (globalThis as { titles?: string[] }).titles ?? []);

async function opened(folder: string) {
  const window = await open(folder, [], null);
  await holdMessages(window.app);
  return window;
}

const names = (page: Page) => page.locator(".scroll .nm b").allTextContents();
const line = (page: Page, name: string) => page.locator(".nm", { hasText: name });
const openJob = async (page: Page, name: string) => {
  await line(page, name).click();
  await page.getByRole("button", { name: `${en["job.open"]}: ${name}`, exact: true }).click();
  await page.getByRole("heading", { level: 1, name }).waitFor();
};

/** Milliseconds from a press until what it shows has been laid out and painted. */
const timed = (page: Page, run: string) =>
  page.evaluate(async (script) => {
    const from = performance.now();
    (new Function(script) as () => void)();
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    return Math.round(performance.now() - from);
  }, run);

// Check 1: "all states of the drawings, empty and with 300 applications, open in under a second on
// an ordinary laptop".
test("every page of the dashboard is drawn in under a second, empty and with 300 applications", async (context) => {
  const many: Seed[] = Array.from({ length: 300 }, (_, i) => ({
    kind: "job",
    fields: {
      company: `${["Alder", "Brightwater", "Coppergate", "Dunmore", "Elmstead"][i % 5]} ${i + 1}`, title: "Operations analyst", place: "Oslo", ad: AD,
      added: day(-40 + (i % 30)), colour: i % 8,
      ...(i % 3 === 0 ? { closes: day((i % 20) - 2) } : { sent: day(-(i % 24)) }),
      ...(i % 11 === 0 ? { ended: "rejected" } : i % 13 === 0 ? { aside: day(6) } : {}),
    },
  }));
  for (const [label, seeds] of [["empty", []], ["300", many]] as const) {
    const { app, page } = await opened(holding([...seeds]));
    try {
      if (seeds.length) assert.equal(await page.locator(".scroll .nm").count(), 300);
      const taken: Record<string, number> = {};
      const click = (act: string) => `document.querySelector('[data-act="${act}"]').click()`;
      taken.search = await timed(page, click("search"));
      if (seeds.length) {
        await page.locator('[data-act="query"]').fill("cold chain");
        assert.equal(await page.locator(".found").count(), 300);
        taken.typing = await timed(page, `const q = document.querySelector('[data-act="query"]'); q.value = "operations"; q.dispatchEvent(new Event("input", { bubbles: true }))`);
      }
      taken.add = await timed(page, click("add"));
      taken.today = await timed(page, click("today"));
      if (seeds.length) {
        taken.choose = await timed(page, `document.querySelectorAll(".scroll .nm")[200].click()`);
        taken.job = await timed(page, `[...document.querySelectorAll('[data-act^="job:"]')].at(-1).click()`);
        assert.equal(await page.locator(".jhead").count(), 1);
      }
      context.diagnostic(`${label}: ${JSON.stringify(taken)} ms`);
      for (const [state, ms] of Object.entries(taken)) assert.ok(ms < 1000, `${label} ${state} took ${ms} ms`);
    } finally {
      await app.close();
    }
  }
});

test("a role is added from the first start's link, gets its own line, and is still there after plyst is opened again", async () => {
  const folder = holding([]);
  let { app, page } = await opened(folder);
  try {
    await page.getByRole("textbox", { name: en["add.link"] }).fill("https://example.com/jobs/night-planner");
    await press(page, "start-add");
    assert.equal(await page.getByLabel(en["add.link"]).inputValue(), "https://example.com/jobs/night-planner");
    await page.getByLabel(en["add.company"], { exact: true }).fill("Brightwater");
    await page.getByLabel(en["add.role"], { exact: true }).fill("Night planner");
    await page.getByLabel(en["add.ad"]).fill("Plan the night routes.");
    await press(page, "form-save");
    await line(page, "Brightwater").waitFor();
    assert.deepEqual(await names(page), ["Brightwater"]);
  } finally {
    await app.close();
  }
  ({ app, page } = await opened(folder));
  try {
    await openJob(page, "Brightwater");
    await page.getByText("Plan the night routes.").waitFor();
  } finally {
    await app.close();
  }
});

// Check 3, "a set-aside item returns on its date" (the day itself is in applications.test.ts), and
// check 4, "deleting offers an undo".
test("an application's page takes notes, contacts, dates and files, marks steps, sets aside and deletes, each with a way back", async () => {
  const folder = holding(applicationsOf());
  const picked = join(mkdtempSync(join(tmpdir(), "plyst-picked-")), "certificate.txt");
  folders.push(join(picked, ".."));
  writeFileSync(picked, "First aid, 2026");
  const backups = shared(folder);
  const backedUp = () => readdirSync(backups, { recursive: true }).map(String).sort().join();
  let { app, page } = await opened(folder);
  let copy = "";
  try {
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, picked);
    await openJob(page, "Halden Logistics");
    await page.getByText("watch delivery figures").waitFor();
    await page.getByRole("textbox", { name: en["job.notes"] }).fill("Ask about the night shift.");
    await page.getByLabel(en["job.contactName"], { exact: true }).fill("Jonas Berg");
    await press(page, "contact-add");
    await page.getByText("Jonas Berg").waitFor();
    // This time tomorrow, cut to the minute: never more than a day away, whenever the test runs.
    const soon = wallAt(Date.now() + 24 * 3_600_000, localTimeZone());
    const time = `${String(soon.hour).padStart(2, "0")}:${String(soon.minute).padStart(2, "0")}`;
    await page.getByLabel(en["job.day"], { exact: true }).fill(writeDay(soon));
    await page.getByLabel(en["job.time"], { exact: true }).fill(time);
    await press(page, "date-add");
    await page.locator("#h-dates + .rows", { hasText: time }).waitFor();
    await page.getByRole("button", { name: en["job.addFile"] }).click();
    await page.getByText("certificate.txt").waitFor();
    // An interview within a day is said at once, and once: the presses after it say nothing more.
    assert.deepEqual(await messages(app), ["Interview: Halden Logistics"]);

    const before = backedUp();
    await page.getByRole("button", { name: en["act.sent"] }).click();
    await page.getByRole("button", { name: en["look.undo"] }).waitFor();
    // A sent application does not wait for the hour or for plyst to close.
    assert.notEqual(backedUp(), before);
    assert.equal(await page.getByRole("button", { name: en["act.sent"] }).count(), 0);
    await page.getByRole("button", { name: en["look.undo"] }).click();
    await page.getByRole("button", { name: en["act.sent"] }).waitFor();
    assert.deepEqual(await messages(app), ["Interview: Halden Logistics"]);

    await page.getByLabel(en["act.asideUntil"], { exact: true }).fill(day(3));
    await press(page, "aside-do");
    await page.getByRole("button", { name: en["act.back"] }).click();
    await page.getByLabel(en["act.asideUntil"], { exact: true }).waitFor();

    await page.getByRole("button", { name: en["job.delete"].replace("{name}", "Jonas Berg") }).click();
    await page.getByText("Jonas Berg").first().waitFor();
    assert.equal(await page.locator(".rows", { hasText: "Jonas Berg" }).count(), 0);
    await page.locator('[data-act^="unbin:"]').click();
    await page.locator(".rows", { hasText: "Jonas Berg" }).waitFor();

    await page.getByRole("button", { name: en["job.deleteJob"] }).click();
    await page.locator('[data-act^="unbin:"]').waitFor();
    assert.equal((await names(page)).includes("Halden Logistics"), false);
    await page.locator('[data-act^="unbin:"]').click();
    await line(page, "Halden Logistics").waitFor();

    // A second deletion leaves the first one's Undo to come back to.
    await openJob(page, "Halden Logistics");
    await page.getByRole("button", { name: en["job.delete"].replace("{name}", "Jonas Berg") }).click();
    await page.getByRole("button", { name: en["job.delete"].replace("{name}", "Mira Solberg") }).click();
    await page.locator('[data-act^="unbin:"]').click();
    await page.locator(".rows", { hasText: "Mira Solberg" }).waitFor();
    await page.locator('[data-act^="unbin:"]').click();
    await page.locator(".rows", { hasText: "Jonas Berg" }).waitFor();

    // A date half typed outlives the looks at the backup folder that follow a save.
    await page.getByRole("textbox", { name: en["job.notes"] }).fill("Ask about the night shift.");
    await page.getByLabel(en["job.day"], { exact: true }).focus();
    await page.keyboard.type("12");
    const box = await page.getByLabel(en["job.day"], { exact: true }).elementHandle();
    await page.waitForTimeout(7000); // Two looks, three seconds apart.
    assert.equal(await box!.evaluate((input) => input.isConnected), true, "the page was drawn again");

    // A document opens as a copy that cannot be written over, and no copy outlives plyst.
    await app.evaluate(({ shell }) => {
      const paths: string[] = ((globalThis as { paths?: string[] }).paths = []);
      shell.openPath = async (path) => { paths.push(path); return ""; };
    });
    const openedTimes = async (times: number) => {
      for (;;) {
        const paths = await app.evaluate(() => (globalThis as { paths?: string[] }).paths!);
        if (paths.length >= times) return paths.at(-1)!;
        assert.equal(await page.getByRole("alert").count(), 0, await page.getByRole("alert").allTextContents().then(String));
        await page.waitForTimeout(50);
      }
    };
    await page.getByRole("button", { name: `${en["job.open"]}: cover-letter.txt` }).click();
    await openedTimes(1);
    // Pressed again while the copy is there, as with a program that still shows it.
    await page.getByRole("button", { name: `${en["job.open"]}: cover-letter.txt` }).click();
    copy = await openedTimes(2);
    assert.equal(statSync(copy).mode & 0o200, 0, "the copy can be written over");

    await press(page, "today");
    // What is deleted and not brought back is out of the file when plyst quits.
    await openJob(page, "Lindqvist Audio");
    await page.getByRole("button", { name: en["job.deleteJob"] }).click();
    await page.locator('[data-act^="unbin:"]').waitFor();
  } finally {
    await app.close();
  }
  assert.equal(existsSync(copy), false, "the opened copy is still there");
  const store = Store.open(join(folder, "data", "plyst.db"), "journey");
  assert.deepEqual(store.list("job", "ad").map((job) => job.fields.company).sort(), ["Coppergate", "Fernbach & Söhne", "Halden Logistics", "Osterhaus Verlag"]);
  assert.equal(store.list("job").find((job) => job.fields.company === "Halden Logistics")!.fields.notes, "Ask about the night shift.");
  store.close();
});

// The decisions page: "One computer works at a time. A second one can look".
test("a computer that only looks removes nothing when it starts, also what was deleted elsewhere", async () => {
  const folder = holding([]);
  const backups = shared(folder);
  const elsewhere = mkdtempSync(join(tmpdir(), "plyst-elsewhere-"));
  folders.push(elsewhere);
  const vault = { protect: () => "", reveal: () => Buffer.alloc(0) };
  const other = new Session({ dataDir: elsewhere, computerName: "laptop", vault });
  other.store!.add("job", { company: "Brightwater", title: "Night planner", binned: true });
  other.chooseFolder(backups);
  other.close();
  const here = new Session({ dataDir: join(folder, "data"), computerName: "desk", vault });
  assert.equal(here.view().mode, "looking");
  here.close();
  const { app } = await opened(folder);
  await app.close();
  const store = Store.open(join(folder, "data", "plyst.db"), "journey");
  assert.equal(store.list("job").length, 1);
  store.close();
});

// The decisions page: a second computer "takes over with "Continue here"". Both texts of a note are
// the person's own, so neither replaces the other.
test("a note refused on a computer that only looks is saved after Continue here, beside what was written since", async () => {
  for (const since of ["", "Written on the laptop."]) {
    const folder = holding([]);
    const backups = shared(folder);
    const elsewhere = mkdtempSync(join(tmpdir(), "plyst-elsewhere-"));
    folders.push(elsewhere);
    const vault = { protect: () => "", reveal: () => Buffer.alloc(0) };
    const other = new Session({ dataDir: elsewhere, computerName: "laptop", vault });
    const job = other.store!.add("job", { company: "Brightwater", title: "Night planner", notes: "" });
    other.chooseFolder(backups);
    const { app, page } = await opened(folder);
    try {
      // Opened by itself, since this computer only looks.
      await press(page, "done");
      await openJob(page, "Brightwater");
      await page.getByRole("textbox", { name: en["job.notes"] }).fill("Written on the desk.");
      await page.getByRole("alert").waitFor();
      if (since) {
        other.store!.set(job, { notes: since });
        other.backupNow();
        // The look at the folder that takes it in, three seconds apart.
        await page.waitForTimeout(7000);
      }
      await press(page, "settings");
      await press(page, "page-of:backups");
      await page.getByRole("button", { name: en["backups.continueHere"] }).click();
      await press(page, "done");
      const kept = [since, "Written on the desk."].filter(Boolean).join("\n\n");
      const box = page.getByRole("textbox", { name: en["job.notes"] });
      for (let tries = 0; tries < 100 && (await box.inputValue()) !== kept; tries++) await page.waitForTimeout(100);
      assert.equal(await box.inputValue(), kept);
    } finally {
      await app.close();
      other.close();
    }
    const store = Store.open(join(folder, "data", "plyst.db"), "journey");
    assert.equal(store.list("job")[0]!.fields.notes, [since, "Written on the desk."].filter(Boolean).join("\n\n"));
    store.close();
  }
});

// The ask: "what is due today", which a date the person named is too; and a press shows its result.
test("a named date due today is on the line, and setting the application aside then shows on its page", async () => {
  const { app, page } = await opened(holding([
    { kind: "job", fields: { company: "Halden Logistics", title: "Operations analyst", added: day(-3), sent: day(-2) } },
    { kind: "date", of: 0, fields: { what: "other", name: "Work sample due", day: TODAY, time: "", zone: "" } },
  ]));
  try {
    await page.locator(".due", { hasText: "Work sample due" }).waitFor();
    await openJob(page, "Halden Logistics");
    await press(page, "aside-do");
    await page.getByRole("button", { name: en["act.back"] }).waitFor();
  } finally {
    await app.close();
  }
});

// The approved wording plan: a day with nothing to do says so with a friendly end, "On a day an application
// ended" the headline is plain, and "The mark on a sent application is not cut in narrow windows".
test("a day with nothing left says time for a coffee, plainly once an application has ended, and a narrow window shows the sent mark whole", async () => {
  const folder = holding([
    { kind: "job", fields: { company: "Halden Logistics", title: "Operations analyst", added: day(-6), closes: day(2) } },
    { kind: "job", fields: { company: "Lindqvist Audio", title: "Support engineer", added: day(-9), sent: day(-4) } },
  ]);
  // French's words for the mark do not fit a narrow window without room of their own.
  keep(folder, { language: "fr" });
  const t = words("fr", String);
  const { app, page } = await opened(folder);
  const headline = page.locator(".hero h1");
  const mark = async (name: string, what: string) => {
    await line(page, name).click();
    await press(page, (await page.locator('.chosen [data-act^="job:"]').getAttribute("data-act"))!);
    await press(page, `mark:${what}`);
    await press(page, "today");
  };
  try {
    await mark("Halden Logistics", "sent");
    assert.equal(await headline.textContent(), t("dash.headlineNone"));
    await resize(app, page, 480);
    await shot(page, "sent-narrow");
    assert.deepEqual(await faults(page), []);
    await mark("Lindqvist Audio", "rejected");
    assert.equal(await headline.textContent(), t("dash.headlinePlain"));
  } finally {
    await app.close();
  }
});

// Check 5, "right to left": names in Latin letters inside an Arabic window.
test("in an Arabic window the time of a long Latin date name can be read, and the headline's sentence starts with its name", async () => {
  const folder = holding([
    { kind: "job", fields: { company: "Halden Logistics", title: "Operations analyst", added: day(-3), sent: day(-2) } },
    { kind: "date", of: 0, fields: { what: "other", name: "Work sample for the operations team due", day: TODAY, time: "14:00", zone: localTimeZone() } },
  ]);
  keep(folder, { language: "ar" });
  const { app, page } = await opened(folder);
  try {
    const seen = await page.evaluate(() => {
      /** Where the first occurrence of these characters is drawn inside the element. */
      const placed = (element: Element, words: string) => {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = node.textContent!.indexOf(words);
          if (at < 0) continue;
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + words.length);
          return range.getBoundingClientRect();
        }
        throw new Error(`no ${words}`);
      };
      const box = document.querySelector(".due b")!;
      const around = box.getBoundingClientRect();
      const time = placed(box, "14:00");
      const sentence = document.querySelector(".hero p")!;
      return {
        cut: box.scrollHeight > box.clientHeight,
        timeInside: time.left >= around.left - 1 && time.right <= around.right + 1 && time.bottom <= around.bottom + 1,
        nameRightOfStop: placed(sentence, "Halden").left > placed(sentence, ".").left,
      };
    });
    await shot(page, "arabic-long-name");
    assert.deepEqual(seen, { cut: true, timeInside: true, nameRightOfStop: true });
  } finally {
    await app.close();
  }
});

// "One search finds anything."
test("search finds an application by its ad, a contact or a file, and opens it", async () => {
  const { app, page } = await opened(holding(applicationsOf()));
  try {
    await press(page, "search");
    const box = page.getByRole("searchbox", { name: en["search.label"] });
    for (const [typed, where] of [["night shift", en["job.ad"]], ["solberg", en["job.contacts"]], ["cover-letter", en["job.documents"]]] as const) {
      await box.fill(typed);
      assert.equal(await page.locator(".found").count(), 1, typed);
      assert.equal(await page.locator(".found .where").textContent(), where);
    }
    await box.fill("nothing like this");
    await page.getByText(en["search.none"]).waitFor();
    await box.fill("solberg");
    await page.locator(".found").click();
    await page.getByRole("heading", { level: 1, name: "Halden Logistics" }).waitFor();
  } finally {
    await app.close();
  }
});

// Check 6: "the person can export everything as one open file".
test("Export everything writes one JSON file with every application and its parts, files included", async () => {
  const { app, page } = await opened(holding([...applicationsOf(), { kind: "job", fields: { company: "Deleted one", title: "Gone", binned: true } }]));
  const target = join(mkdtempSync(join(tmpdir(), "plyst-export-")), "all.json");
  folders.push(join(target, ".."));
  try {
    await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, target);
    await press(page, "settings");
    await press(page, "page-of:backups");
    await page.getByRole("button", { name: en["data.export"] }).click();
    await page.getByText(en["data.exported"]).waitFor();
    await shot(page, "export-done");
    const file = JSON.parse(readFileSync(target, "utf8")) as { format: string; records: { kind: string; fields: Record<string, unknown> }[] };
    assert.equal(file.format, "plyst-export");
    const of = (kind: string) => file.records.filter((record) => record.kind === kind).map((record) => record.fields);
    assert.equal(of("job").length, 5);
    assert.equal(of("job")[0]!.ad, AD);
    assert.equal(of("contact")[0]!.name, "Mira Solberg");
    assert.equal(of("date")[0]!.name, "Work sample due");
    assert.equal(Buffer.from((of("document")[0]!.data as { base64: string }).base64, "base64").toString(), "Dear Mira, …");
  } finally {
    await app.close();
  }
});

// The approved wording: an error says what happened, what is safe and what to do, in the chosen language,
// and "the computer's own words stand only under Details for getting help".
test("a file the computer cannot write is told in the window's language, with the computer's words folded away", async () => {
  const folder = holding(applicationsOf());
  keep(folder, { language: "de" });
  const { app, page } = await opened(folder);
  try {
    // A folder in the file's place is a real error of the computer's.
    await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, folder);
    await press(page, "settings");
    await press(page, "page-of:backups");
    await page.getByRole("button", { name: de["data.export"] as string }).click();
    const alert = page.locator(".trying");
    await alert.getByText(de["error.system"] as string, { exact: true }).waitFor();
    const computers = alert.getByText(/EISDIR|EPERM/);
    assert.equal(await computers.isVisible(), false);
    await resize(app, page, 480);
    assert.deepEqual(await faults(page), []);
    await shot(page, "error-system");
    await alert.getByText(de["error.details"] as string, { exact: true }).click();
    await computers.waitFor();
    assert.deepEqual(await faults(page), []);
    await shot(page, "error-system-details");
  } finally {
    await app.close();
  }
});

// The answer to what closing the window does: "Keep running as a small icon by the clock: reminders
// still arrive".
test("closing the window keeps plyst by the clock, which opens it again and quits it", async () => {
  const folder = holding(applicationsOf());
  const { app, page } = await opened(folder);
  const gone = new Promise<void>((done) => app.process().once("exit", () => done()));
  try {
    // The icon's menu is handed over again when the language is saved.
    await app.evaluate(({ Tray }) => {
      Tray.prototype.setContextMenu = function (menu) { (globalThis as { menu?: unknown }).menu = menu; };
    });
    await page.evaluate(async () => window.plystHost.save((await window.plystHost.start()).settings));
    const choose = (at: number) =>
      app.evaluate((_electron, i) => (globalThis as unknown as { menu: { items: { label: string; click(): void }[] } }).menu.items[i]!.click(), at);
    const labels = await app.evaluate(() => (globalThis as unknown as { menu: { items: { label: string }[] } }).menu.items.map((item) => item.label));
    assert.deepEqual(labels, [en["tray.open"], en["tray.quit"]]);

    // Words typed just before the window closes are kept.
    await openJob(page, "Halden Logistics");
    await page.getByRole("textbox", { name: en["job.notes"] }).fill("Ask about parking.");
    const closed = page.waitForEvent("close");
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
    await closed;
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 0);

    const again = app.waitForEvent("window");
    await choose(0);
    const second = await again;
    await openJob(second, "Halden Logistics");
    assert.equal(await second.getByRole("textbox", { name: en["job.notes"] }).inputValue(), "Ask about parking.");
    await choose(1).catch(() => {}); // The program can be gone before it answers.
    await gone;
  } finally {
    await app.close().catch(() => {});
  }
});

/** Gives the Find jobs page a choice, what a search of one recorded feed saved, a follow and a pasted link. */
async function searched(folder: string): Promise<string> {
  const store = Store.open(join(folder, "data", "plyst.db"), "journey");
  store.add("choice", { json: JSON.stringify({ ...NO_CHOICE, onSite: true, hybrid: true, countries: ["DE", "US"], anyTitle: true }) });
  store.add("follow", { system: "lever", slug: "palantir", name: "Palantir Technologies" });
  store.add("link", { url: "https://www.linkedin.com/jobs/view/4012345678", title: null, company: null, place: null, closed: false, unread: true });
  store.close();
  const raws = await system("lever")!.read(recorded().net, "palantir");
  const cache = new Cache(join(folder, "ads.db"));
  cache.save("lever/palantir", raws.map((raw) => jobFrom(raw, "lever", "Palantir Technologies", "US", new Map())));
  cache.close();
  return folder;
}

/** Each of the dashboard's pages in turn, from the timeline. */
const PAGES: [string, (page: Page) => Promise<void>][] = [
  ["today", async () => {}],
  ["job", async (page) => { await press(page, "select:" + (await page.locator(".nm").first().getAttribute("data-act"))!.slice(7)); await page.locator('[data-act^="job:"]').last().click(); }],
  ["edit", async (page) => { await page.locator('[data-act^="edit:"]').click(); }],
  ["search", async (page) => { await press(page, "search"); await page.locator('[data-act="query"]').fill("a"); }],
  ["add", async (page) => { await press(page, "add"); }],
  // With nothing saved the button waits for a choice; with the seeds there is a list to wait for.
  ["find", async (page) => { await press(page, "find-jobs"); await page.locator('.find .results li, .find [data-key="start"]:disabled').first().waitFor(); }],
];

// Check 5: "keyboard, screen reader and right to left".
test("Tab reaches every control of each page, and a screen reader is told its name", async () => {
  const { app, page } = await opened(await searched(holding(applicationsOf())));
  try {
    const session = await app.context().newCDPSession(page);
    for (const [name, go] of PAGES) {
      await go(page);
      const wanted = await page.locator("main").evaluate(() => {
        const all = [...document.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), textarea, select, [tabindex='0']")]
          // Tab goes to one button of a set of radios; the arrow keys move within it.
          // A long list of ticks takes one Tab too, and marks the rest as passed over.
          .filter((e) => e.getClientRects().length && e.tabIndex >= 0 && !(e instanceof HTMLInputElement && e.type === "radio" && !e.checked));
        all.forEach((e, i) => { e.dataset.seen = String(i); });
        return all.length;
      });
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const reached = new Set<string>();
      // A date and a time box take a Tab for each of their parts.
      for (let i = 0; i < wanted * 4; i++) {
        await page.keyboard.press("Tab");
        reached.add(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.seen ?? ""));
      }
      reached.delete("");
      assert.equal(reached.size, wanted, `not every control is reached on ${name}`);
      const { nodes } = await session.send("Accessibility.getFullAXTree");
      const roles = ["button", "textbox", "searchbox", "combobox", "link"];
      const controls = nodes.filter((n) => !n.ignored && roles.includes(String(n.role?.value)));
      assert.deepEqual(controls.filter((n) => !String(n.name?.value ?? "").trim()).map((n) => n.role?.value), [], `unnamed on ${name}`);
    }
  } finally {
    await app.close();
  }
});

test("no word is cut or covered on any page at 1440, 1012, 600 or 480 pixels, light, dark or right to left", async () => {
  const bad: string[] = [];
  for (const [language, schemes] of [["en", ["light", "dark"]], ["ar", ["dark"]], ["de", ["light"]]] as const) {
    for (const seeds of [applicationsOf(), []]) {
      const folder = holding(seeds);
      if (seeds.length) await searched(folder);
      keep(folder, { language });
      const { app, page } = await opened(folder);
      try {
        for (const width of [1440, 1012, 600, 480]) {
          await resize(app, page, width);
          for (const [name, go] of PAGES) {
            // Without an application there is no page of one to look at.
            if (!seeds.length && (name === "job" || name === "edit")) continue;
            await go(page);
            for (const scheme of schemes) {
              await page.emulateMedia({ colorScheme: scheme });
              const at = `${seeds.length ? "jobs" : "empty"}-${name}-${width}-${language}-${scheme}`;
              bad.push(...(await faults(page)).map((fault) => `${at}: ${fault}`));
              await shot(page, at);
            }
          }
          await press(page, "today");
        }
      } finally {
        await app.close();
      }
    }
  }
  assert.deepEqual(bad, []);
});

const say = (key: keyof typeof en, values: Record<string, string> = {}) =>
  (en[key] as string).replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
const action = (page: Page, prefix: string) => page.locator(`[data-act^="${prefix}"]`).first().click();
/** Both widths the people pages have to fit: the usual one and the narrowest the window takes. */
async function fits(app: ElectronApplication, page: Page, name: string): Promise<void> {
  for (const width of [1184, 480]) {
    await resize(app, page, width);
    assert.deepEqual(await faults(page), [], `${name} at ${width}`);
    await shot(page, `${name}-${width}`);
  }
  await resize(app, page, 1184);
}

// Intent, from the ask: "A person sees who could introduce them, who they are talking to and who
// needs a reminder", "Send opens the person's own mail program with the text; plyst sends nothing
// itself", "one reminder after 10 days, then it stops" and "works without an AI, apart from the
// drafts". The privacy words are check 6: "the privacy text says what is kept and why".
test("People shows who can help and who is owed a message, and a message leaves through the mail program", async () => {
  const { app, page } = await opened(holding([
    { kind: "job", fields: { company: "Halden Logistics", title: "Operations analyst", added: day(-6), colour: 0 } },
    { kind: "contact", fields: { name: "Tom Baker", company: "Kranich Versand", reach: "tom@example.com", asks: { "": { kind: "reference", on: day(-11) } } } },
  ]));
  const target = join(mkdtempSync(join(tmpdir(), "plyst-export-")), "all.json");
  folders.push(join(target, ".."));
  try {
    await app.evaluate(({ shell, dialog }, path) => {
      const urls: string[] = ((globalThis as { urls?: string[] }).urls = []);
      shell.openExternal = async (url) => void urls.push(url);
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
    }, target);
    await press(page, "people");
    await page.getByText(say("people.privacyKept")).waitFor();
    await page.getByText(say("people.privacyWhy")).waitFor();

    await page.getByLabel(en["job.contactName"], { exact: true }).fill("Priya Nair");
    await page.getByLabel(en["people.company"], { exact: true }).fill("Halden Logistics");
    await page.getByLabel(en["job.contactReach"], { exact: true }).fill("priya@example.com");
    await page.getByRole("button", { name: en["add.save"] }).click();
    await page.getByText(say("people.why.works", { company: "Halden Logistics", title: "Operations analyst" })).waitFor();
    await fits(app, page, "people");

    await press(page, "today");
    await openJob(page, "Halden Logistics");
    const could = page.getByRole("heading", { name: en["people.couldIntroduce"] });
    await could.scrollIntoViewIfNeeded();
    await fits(app, page, "job-people");
    await action(page, "h:about:");
    await page.getByRole("heading", { level: 1, name: "Priya Nair" }).waitFor();
    await page.getByLabel(en["people.subject"], { exact: true }).fill("An introduction?");
    await page.getByLabel(en["people.text"], { exact: true }).fill("Hello Priya,\nwould you introduce me?");
    // The count comes with the save, which draws the page again under the cursor.
    await page.getByText("6 words").waitFor();
    // Once drawn again, the label's own words run into what the box holds, so it is found by what it does.
    await page.locator('[data-act="h:text"]').press("Control+End");
    await page.keyboard.type(" Thanks");
    await page.getByText("7 words").waitFor();
    for (let i = 0; i < 7; i++) await page.keyboard.press("Backspace");
    await page.getByText("6 words").waitFor();
    await fits(app, page, "person");
    await press(page, "h:mail");
    const urls = () => app.evaluate(() => (globalThis as { urls?: string[] }).urls);
    await page.getByRole("button", { name: en["people.sentIt"] }).click();
    await page.getByRole("button", { name: en["people.replied"] }).waitFor();
    assert.deepEqual(await urls(), ["mailto:priya@example.com?subject=An%20introduction%3F&body=Hello%20Priya%2C%0D%0Awould%20you%20introduce%20me%3F"]);

    await press(page, "people");
    await page.getByRole("button", { name: en["people.write"] }).click();
    await page.getByRole("heading", { level: 1, name: "Tom Baker" }).waitFor();
    assert.equal(await page.locator('[data-act="h:kind:reminder"]').getAttribute("aria-pressed"), "true");
    await page.getByLabel(en["people.text"], { exact: true }).fill("Hello Tom, did you see my question?");
    await press(page, "h:sent");
    // Check 3, "a second reminder is never proposed": given once, the kind and the owed line are gone.
    await page.locator('[data-act="h:kind:reminder"]').waitFor({ state: "detached" });
    await press(page, "people");
    await page.getByRole("heading", { name: en["people.help"] }).waitFor();
    assert.equal(await page.getByRole("heading", { name: en["people.due"] }).count(), 0);

    // Check 2, "deleting a person removes them from applications, drafts and exports".
    await page.getByRole("button", { name: `${en["job.open"]}: Priya Nair` }).first().click();
    await page.getByRole("button", { name: say("job.delete", { name: "Priya Nair" }) }).click();
    await page.getByRole("heading", { level: 2, name: en["people.all"] }).waitFor();
    assert.equal(await page.locator(".rows", { hasText: "Priya Nair" }).count(), 0);
    await press(page, "today");
    await openJob(page, "Halden Logistics");
    // The Undo bar still names the person, so only the page's lists are read.
    assert.equal(await page.locator(".rows", { hasText: "Priya Nair" }).count(), 0);
    assert.equal(await page.getByRole("heading", { name: en["people.couldIntroduce"] }).count(), 0);
    await press(page, "settings");
    await press(page, "page-of:backups");
    await page.getByRole("button", { name: en["data.export"] }).click();
    await page.getByText(en["data.exported"]).waitFor();
    const exported = readFileSync(target, "utf8");
    assert.ok(exported.includes("Tom Baker"));
    for (const gone of ["Priya", "introduce me"]) assert.ok(!exported.includes(gone), gone);
  } finally {
    await app.close();
  }
});

// Intent, from the ask: "People come only from the person: typed in, from their LinkedIn export file,
// or from an invitation."
test("people are taken in from LinkedIn's connections file, only once each, and from a pasted invitation", async () => {
  const picked = join(mkdtempSync(join(tmpdir(), "plyst-picked-")), "Connections.csv");
  folders.push(join(picked, ".."));
  writeFileSync(picked, "First Name,Last Name,URL,Email Address,Company,Position,Connected On\r\n"
    + "Mira,Solberg,https://www.linkedin.com/in/mira-solberg,,Halden Logistics,Recruiter,12 Jan 2024\r\n"
    + "Tom,Baker,https://www.linkedin.com/in/tom-baker,,,,02 Mar 2019\r\n");
  const { app, page } = await opened(holding([{ kind: "job", fields: { company: "Halden Logistics", title: "Operations analyst", added: day(-6), colour: 0 } }]));
  try {
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, picked);
    await press(page, "people");
    await press(page, "h:linkedin");
    await page.getByText("2 people added. 1 of them has no employer yet.").waitFor();
    await press(page, "h:linkedin");
    await page.getByText("0 people added.").waitFor();

    await page.getByLabel(en["people.paste"]).fill("From: Priya Nair <priya@example.com>\nSee you on Friday.");
    await press(page, "h:read-invitation");
    await page.locator('[data-act="h:tick-0"]').waitFor();
    await page.getByRole("combobox", { name: en["people.application"] }).selectOption({ label: "Halden Logistics, Operations analyst" });
    await page.locator('[data-act="h:keep"]').scrollIntoViewIfNeeded();
    await fits(app, page, "invitation");
    await press(page, "h:keep");
    await page.locator(".rows", { hasText: say("people.why.onIt", { company: "Halden Logistics" }) }).first().waitFor();
    await press(page, "today");
    await openJob(page, "Halden Logistics");
    await page.getByText("Priya Nair").first().waitFor();
  } finally {
    await app.close();
  }
});
