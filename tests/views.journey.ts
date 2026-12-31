// Small views in the built window, with a scripted program in Claude Code's place. Windows only, as
// the stand-in is compiled here. Run `npm run build` first.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { Store, type Value } from "../src/data/store.ts";
import { en } from "../src/shared/i18n/en.ts";
import { day, jobsAsked, records, say, start, until } from "./claude-journey.ts";
import { windowsOnly as only } from "./claude-program.ts";
import { faults, folders, keep, press, resize, shot } from "./journey-app.ts";

const JOBS = [
  { company: "Halden Rail", title: "Senior UX researcher", place: "Hamburg", sent: "", replied: "", ad: "Interview studies with rail passengers." },
  { company: "Velder Bikes", title: "Design researcher", place: "Vienna, Austria", sent: day(-20), replied: day(-6), ad: "" },
  { company: "Lindqvist Audio", title: "UX researcher", place: "Berlin", sent: day(-12), replied: "", ad: "" },
  { company: "Kopra Foods", title: "Consumer researcher", place: "Zurich", sent: day(-4), replied: "", ad: "" },
];

const CODE = `function view(input) {
  var countries = {};
  input.rows.forEach(function (row) {
    var one = countries[row.country] || (countries[row.country] = [0, 0]);
    if (row.status !== "not sent") one[0]++;
    if (row.status === "replied" || row.status === "turned down") one[1]++;
  });
  var names = Object.keys(countries).sort();
  return { blocks: [
    { type: "numbers", items: [{ label: "Applications", value: input.rows.length }, { label: "Answers", value: names.reduce(function (sum, name) { return sum + countries[name][1]; }, 0) }] },
    { type: "bars", items: names.map(function (name) { return { label: name, value: countries[name][0] }; }) },
    { type: "table", columns: ["Country", "Sent", "Answered"], rows: names.map(function (name) { return [name, countries[name][0], countries[name][1]]; }) }
  ] };
}`;
const ANSWER = { name: "Answers by country", reads: ["country", "status"], code: CODE };

type Fields = Record<string, Value>;

/** A profile with these applications and saved views, Claude chosen, and the stand-in ready. */
function profile(views: Fields[] = [], language = "en") {
  const folder = mkdtempSync(join(tmpdir(), "plyst-views-"));
  folders.push(folder);
  keep(folder, { language });
  mkdirSync(join(folder, "ai"));
  writeFileSync(join(folder, "ai", "ai.json"), JSON.stringify({ main: "claude", agreed: ["claude"], claudeVersion: null }));
  const store = Store.open(join(folder, "data", "plyst.db"), "journey");
  JOBS.forEach((job, colour) => store.add("job", { ...job, link: "", closes: "", added: day(-22), colour }));
  for (const view of views) store.add("view", view);
  store.close();
  writeFileSync(join(folder, "mode.txt"), "view");
  writeFileSync(join(folder, "view.json"), JSON.stringify(ANSWER));
  return folder;
}

const saved = (name: string, code = CODE, api = 1): Fields => ({ name, code, api, reads: ANSWER.reads, state: "kept", at: new Date().toISOString() });

// The longest name a person can type, and more rows than a window holds.
const LONG_NAME = "Answers by country and also kind of work";
const LONG = `function view() {
  var label = "Consumer and design research in the north of the country, part ";
  var numbers = [], bars = [], table = [], list = [];
  for (var i = 1; i <= 60; i++) {
    if (i <= 12) numbers.push({ label: label + i, value: 1000000 + i });
    bars.push({ label: label + i, value: i });
    table.push([label + i, i, { day: "2026-03-20" }]);
    list.push(label + i);
  }
  return { blocks: [
    { type: "numbers", items: numbers }, { type: "bars", items: bars },
    { type: "table", columns: ["Kind of work", "Sent", "Last answer"], rows: table }, { type: "list", items: list }
  ] };
}`;

const tab = (page: Page, name: string) => page.locator(".view-tab", { hasText: name });
const rows = (page: Page) => page.locator(".v-table tbody tr").allInnerTexts().then((all) => all.map((row) => row.split(/\s*\t\s*/).join(" ")));

// The ask: "A person asks for a view, such as answers by country, and gets it beside their own data."
// The view reads only the named data, and the request for its code carries none of the person's.
test("a view asked for in the message box is offered on a card and, once kept, is a tab beside Search", only, async () => {
  const folder = profile();
  const { app, page } = await start(folder);
  try {
    await say(page, "Show me answers by country");
    const ready = page.locator(".turn .v-ready", { hasText: "Answers by country" });
    const look = ready.getByRole("button", { name: en["view.look"] });
    await look.click();
    const card = page.locator(".card");
    await card.locator(".v-table").waitFor();
    assert.equal(await card.locator("h1").textContent(), en["view.card"].replace("{name}", "\u2068Answers by country\u2069"));
    assert.match((await card.locator(".body").textContent())!, /It reads: country.*status\. No internet/);
    assert.deepEqual(await rows(page), ["Austria 1 1", "Germany 1 0", "Switzerland 1 0"]);
    assert.equal(records(folder, "view")[0]!.state, "proposed");

    const [asked, built] = jobsAsked(folder).map((job) => job.input as unknown as Record<string, unknown>);
    assert.equal(asked!.message, "Show me answers by country");
    assert.equal(built!.request, "Answers by country.");
    for (const own of JOBS.flatMap((job) => [job.company, job.title, job.place])) {
      assert.ok(!JSON.stringify(built).includes(own), `the request for the code holds ${own}`);
    }

    await press(page, "view:dash");
    await page.locator(".v-ready", { hasText: "Answers by country" }).waitFor();
    await press(page, "view:ai");
    await shot(page, "views-card");
    assert.equal(await ready.count(), 0);
    await card.getByRole("button", { name: en["view.drop"] }).click();
    const undo = page.locator(".trying").getByRole("button", { name: en["look.undo"] });
    await undo.waitFor();
    await shot(page, "views-thrown-away");
    await undo.click();
    await ready.waitFor();
    await shot(page, "views-ready");
    await look.click();
    await card.getByRole("button", { name: en["view.keep"] }).click();
    await until(() => records(folder, "view")[0]!.state === "kept");
    await press(page, "view:dash");
    await tab(page, "Answers by country").click();
    await page.locator(".v-page .v-table").waitFor();
    assert.equal(await page.locator(".v-ready").count(), 0);
  } finally {
    await app.close();
  }
});

// The ask: "the person can rename, hide and delete it".
test("a kept view can be renamed, hidden, shown again, deleted and brought back, and stays over a restart", only, async () => {
  const folder = profile([saved("Answers by country")]);
  const first = await start(folder);
  try {
    const { page } = first;
    await press(page, "view:dash");
    await tab(page, "Answers by country").click();
    await page.locator(".v-page .v-table").waitFor();
    await page.getByRole("button", { name: en["view.rename"] }).click();
    await page.locator('[data-act="f:view-name"]').fill("Countries");
    await page.locator('[data-act="f:view-name"]').press("Enter");
    await tab(page, "Countries").waitFor();
    await page.getByRole("button", { name: en["view.rename"] }).click();
    await page.locator('[data-act="f:view-name"]').fill("  ");
    await page.locator('[data-act="f:view-name"]').press("Enter");
    await page.locator(".v-page h1.v-name", { hasText: "Countries" }).waitFor();
    assert.equal(records(folder, "view")[0]!.name, "Countries");

    await page.getByRole("button", { name: en["view.hide"] }).click();
    await until(async () => (await page.locator(".view-tab").count()) === 0);
    await press(page, "settings");
    await press(page, "page-of:views");
    await shot(page, "views-settings-hidden");
    await page.getByRole("button", { name: en["view.show"] }).click();
    await until(() => records(folder, "view")[0]!.state === "kept");
    await page.locator(".v-all").getByRole("button", { name: en["view.delete"] }).click();
    await page.getByText(en["views.none"]).waitFor();
    await page.getByRole("button", { name: en["look.undo"] }).click();
    await page.locator(".v-all li", { hasText: "Countries" }).waitFor();
    await press(page, "done");
    await tab(page, "Countries").waitFor();
  } finally {
    await first.app.close();
  }
  const second = await start(folder);
  try {
    await press(second.page, "view:dash");
    await tab(second.page, "Countries").click();
    await second.page.locator(".v-page .v-table").waitFor();
    await second.page.getByRole("button", { name: en["view.delete"] }).click();
    await until(async () => (await second.page.locator(".view-tab").count()) === 0);
    assert.equal(await second.page.locator(".v-page").count(), 0);
  } finally {
    await second.app.close();
  }
  const third = await start(folder);
  try {
    await press(third.page, "view:dash");
    assert.equal(await third.page.locator(".view-tab").count(), 0);
    assert.deepEqual(records(folder, "view"), []);
  } finally {
    await third.app.close();
  }
});

// The ask: "an endless loop does not freeze the app" and "an app update keeps old views working or
// says plainly that one stopped".
test("a view that loops or cannot run says so, and the window goes on working", only, async () => {
  const folder = profile([
    // A pattern that backtracks without end: the engine never asks whether to stop, so only its thread can be ended.
    saved("Loops", `function view() { /^(a+)+$/.test("a".repeat(40) + "!"); return { blocks: [] }; }`),
    saved("Newer", CODE, 2),
    saved("Broken", "function view() { return fetch('https://example.org'); }"),
    { name: "Damaged", code: 42, api: "one", reads: "everything", state: "kept" },
  ]);
  const { app, page } = await start(folder);
  try {
    await press(page, "view:dash");
    await tab(page, "Loops").click();
    await page.getByText(en["view.loading"]).waitFor();
    // While it still runs, both the window and the process behind it answer.
    await press(page, "search");
    await page.locator('[data-act="query"]').fill("Velder");
    await page.locator("[data-results]", { hasText: "Velder Bikes" }).waitFor({ timeout: 1000 });
    assert.ok(await Promise.race([app.evaluate(() => true), new Promise((done) => setTimeout(done, 1500, false))]), "the app is held up");
    await tab(page, "Loops").click();
    await page.getByText(en["view.slow"]).waitFor();
    await tab(page, "Newer").click();
    await page.getByText(en["view.newer"]).waitFor();
    await shot(page, "views-newer");
    await tab(page, "Broken").click();
    await page.getByText(en["view.broke"]).waitFor();
    await shot(page, "views-broke");
    await tab(page, "Damaged").click();
    await page.locator(".v-page", { hasText: "Damaged" }).getByText(en["view.broke"]).waitFor();
    await page.getByRole("button", { name: en["view.delete"] }).click();
    await until(async () => (await tab(page, "Damaged").count()) === 0);
  } finally {
    await app.close();
  }
});

// The ask: "each view is readable, light and dark, and right to left".
test("a view reads in light and dark, right to left and in a narrow window, with nothing cut or covered", only, async () => {
  for (const language of ["en", "de", "ar"]) {
    const folder = profile([saved("Answers by country"), saved(LONG_NAME, LONG)], language);
    const { app, page } = await start(folder);
    try {
      await press(page, "view:dash");
      await tab(page, "Answers by country").first().click();
      await page.locator(".v-page .v-table").waitFor();
      assert.equal(await page.locator("html").getAttribute("dir"), language === "ar" ? "rtl" : "ltr");
      for (const scheme of ["dark", "light"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        for (const width of [1184, 480]) {
          await resize(app, page, width);
          await page.locator(".v-page .v-table").waitFor();
          assert.deepEqual(await faults(page), [], `${language} ${scheme} ${width}`);
          // The words of the view stand out from what is behind them.
          const faint = await page.locator(".v-out :is(dt, dd, th, td, b, span)").evaluateAll((all) => all.filter((element) => {
            const behind = getComputedStyle(document.body).backgroundColor;
            // Painted in order, so a see-through colour is read as it looks on what is behind it.
            const light = (...colours: string[]) => {
              const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
              for (const colour of colours) {
                paint.fillStyle = colour;
                paint.fillRect(0, 0, 1, 1);
              }
              const [r, g, b] = [...paint.getImageData(0, 0, 1, 1).data].map((n) => (n / 255 <= 0.04 ? n / 255 / 12.92 : ((n / 255 + 0.055) / 1.055) ** 2.4));
              return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
            };
            const [words, ground] = [light(behind, getComputedStyle(element).color), light(behind)];
            return (Math.max(words, ground) + 0.05) / (Math.min(words, ground) + 0.05) < 4.5;
          }).map((element) => element.textContent));
          assert.deepEqual(faint, [], `faint words, ${language} ${scheme} ${width}`);
          await shot(page, `views-${language}-${scheme}-${width}`);
          await tab(page, LONG_NAME).click();
          await page.locator(".v-page .v-table tbody tr").nth(59).waitFor();
          assert.deepEqual(await faults(page), [], `long, ${language} ${scheme} ${width}`);
          const split = await page.locator(".v-numbers dd").evaluateAll((all) => all
            .filter((figure) => figure.clientHeight > 1.5 * parseFloat(getComputedStyle(figure).lineHeight)).map((figure) => figure.textContent));
          assert.deepEqual(split, [], `figures broken in two, ${language} ${scheme} ${width}`);
          await shot(page, `views-long-${language}-${scheme}-${width}`);
          await tab(page, "Answers by country").first().click();
        }
      }
    } finally {
      await app.close();
    }
  }
});
