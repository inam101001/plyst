// Drives the sun and its planets in the built window. Intent, from the approved plan for the solar
// system in the AI view, quoted at each test. Run `npm run build` first. Where there is no graphics
// chip the scene is drawn in software, which is slow, so these have their own CI job.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ElectronApplication, Page } from "playwright-core";
import { en } from "../src/shared/i18n/en.ts";
import { CATALOGUES } from "../src/shared/i18n/index.ts";
import type { Model } from "../src/ui/model.ts";
import { fill, open, press, profile, resize } from "./journey-app.ts";
import { sample } from "./sample-jobs.ts";

/** Opens plyst with the sun drawn even where only software can draw it, as on a machine with no graphics chip. */
async function openDrawn(folder = profile()): Promise<{ app: ElectronApplication; page: Page }> {
  const opened = await open(folder, ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]);
  await opened.page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, kind: string, options?: object) => RenderingContext | null;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, options?: object) {
      return real.call(this, kind, { ...options, failIfMajorPerformanceCaveat: false });
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
  await opened.page.reload();
  await opened.page.locator(".toggle").waitFor();
  // The smallest window plyst takes, or nearly: software draws every pixel.
  await resize(opened.app, opened.page, 600, 520);
  return opened;
}

const home: Model = { ...sample, cards: [] };
const SLOW = { timeout: 90_000 };
const drawn = (page: Page) => page.locator("#solar[data-frames]").waitFor(SLOW);
const frames = (page: Page) => page.locator("#solar").evaluate((canvas: HTMLElement) => Number(canvas.dataset.frames));
const later = (page: Page, ms = 700) => page.evaluate((ms) => new Promise((done) => setTimeout(done, ms)), ms);
const drawsOn = async (page: Page, was: number) => {
  await page.waitForFunction((was) => Number(document.querySelector<HTMLElement>("#solar")?.dataset.frames) > was, was, SLOW);
};
const planets = async (page: Page) => (await page.locator("#solar-labels .name").allTextContents()).sort();
const out = (helpers: Model["helpers"], id: string, state: Partial<Model["helpers"][number]>): Model["helpers"] =>
  helpers.map((helper) => (helper.id === id ? { ...helper, ...state } : helper));

// "Helpers are planets ... Search, Writer, Checker always out; Builder flies out when a small view is
// made and home when done." Reduced motion puts everyone in place at once.
test("each helper is a planet named in the person's language with its state, and Builder is out only while it builds", async () => {
  const { app, page } = await openDrawn();
  try {
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await fill(page, home);
    await drawn(page);
    const always = [en["helper.checker"], en["helper.search"], en["helper.writer"]].map((name) => name[0]!.toUpperCase() + name.slice(1)).sort();
    assert.deepEqual(await planets(page), always);

    await fill(page, { ...home, helpers: out(out(home.helpers, "builder", { live: true }), "writer", { waiting: true }) });
    assert.deepEqual(await planets(page), ["Builder", "Checker", "Search", "Writer"]);
    const states = async () => (await page.locator(".said-only li").allTextContents()).sort();
    assert.deepEqual(await states(), [`Builder: ${en["helper.working"]}`, `Checker: ${en["helper.free"]}`, `Search: ${en["helper.working"]}`, `Writer: ${en["helper.waiting"]}`]);
    assert.equal(await page.locator("#solar-labels .label", { hasText: "Writer" }).locator(".more").textContent(), en["helper.waiting"]);

    await fill(page, home);
    assert.deepEqual(await planets(page), always);

    await press(page, "settings");
    await press(page, "page-of:language");
    await press(page, "language:de");
    await press(page, "done");
    const german = ([CATALOGUES.de["helper.checker"], CATALOGUES.de["helper.search"], CATALOGUES.de["helper.writer"]] as string[]).map((name) => name[0]!.toUpperCase() + name.slice(1)).sort();
    await drawsOn(page, 0);
    assert.deepEqual(await planets(page), german);
  } finally {
    await app.close();
  }
});

// "Without an AI the sun sleeps; when an AI is connected it wakes and sends out planets", "no
// pictures while a card, the dashboard or Settings is open or the window is minimized", "gestures and
// idle shows stay as built", and the sun does not jump when a reply appears.
test("the sun wakes with an AI, moves while it can be seen, and draws nothing out of sight", async () => {
  const { app, page } = await openDrawn();
  try {
    await press(page, "view:ai");
    await drawn(page);
    assert.deepEqual(await planets(page), []);
    assert.equal(await page.locator("#solar").getAttribute("data-playing"), "");

    await fill(page, home);
    await page.waitForFunction(() => document.querySelector<HTMLElement>("#solar")?.dataset.playing === "greet", null, SLOW);
    await drawsOn(page, await frames(page));
    const sun = () => page.locator("#solar").getAttribute("data-sun");
    const before = await sun();
    await fill(page, { ...home, turn: undefined });
    assert.equal(await sun(), before);

    const canvas = (await page.locator("#solar").elementHandle())!;
    const counted = () => canvas.evaluate((c) => Number((c as HTMLElement).dataset.frames));
    const standsStill = async (where: string) => {
      const was = await counted();
      await later(page);
      assert.equal(await counted(), was, `drew ${where}`);
    };
    for (const [hide, back, where] of [["view:dash", "view:ai", "behind the dashboard"], ["settings", "done", "behind Settings"]] as const) {
      await press(page, hide);
      await standsStill(where);
      await press(page, back);
      await drawsOn(page, await counted());
    }
    await fill(page, sample);
    assert.equal(await page.locator("#solar").count(), 0);
    await standsStill("behind a card");
    await press(page, "cards:down");
    await drawsOn(page, await counted());

    // A minimized window is not tried here: the test driver keeps the page saying it is visible.
    await page.waitForFunction(() => document.querySelector<HTMLElement>("#solar")?.dataset.playing === "", null, SLOW);
    const [x, y] = (await sun())!.split(",").map(Number);
    const frame = (await page.locator("#solar").boundingBox())!;
    await page.mouse.click(frame.x + x!, frame.y + y!);
    await page.waitForFunction(() => document.querySelector<HTMLElement>("#solar")?.dataset.playing !== "", null, SLOW);
  } finally {
    await app.close();
  }
});

// "A message typed in plyst's box breaks into dust and flies into the sun", and Enter belongs to an
// input method while it is writing a word.
test("Enter sends the typed words into the sun, but not while a word is being written", async () => {
  const { app, page } = await openDrawn();
  try {
    await fill(page, home);
    await drawn(page);
    const box = page.locator('input[data-act="message"]');
    await box.fill("Find rail jobs");
    await box.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    assert.equal(await box.inputValue(), "Find rail jobs");
    await box.press("Enter");
    await page.locator(".said", { hasText: "Find rail jobs" }).waitFor({ state: "attached" });
    assert.equal(await box.inputValue(), "");
    // A redraw keeps the box empty.
    await fill(page, home);
    assert.equal(await box.inputValue(), "");
  } finally {
    await app.close();
  }
});

// Check 6: "reduced motion is respected"; for the sun, "one still picture with eyes open, redrawn
// only on a change".
test("with reduced motion the sun is one still picture, words stay typed and a new theme cuts in", async () => {
  const { app, page } = await openDrawn();
  try {
    await fill(page, home);
    await drawn(page);
    const fades = async (theme: string) => {
      await press(page, "settings");
      await page.evaluate(() => {
        const real = document.startViewTransition.bind(document);
        document.startViewTransition = ((draw: ViewTransitionUpdateCallback) => {
          document.documentElement.dataset.faded = "yes";
          return real(draw);
        }) as typeof document.startViewTransition;
        delete document.documentElement.dataset.faded;
      });
      await press(page, `theme:${theme}`);
      const faded = await page.locator("html").getAttribute("data-faded");
      await press(page, "done");
      return faded === "yes";
    };
    assert.equal(await fades("dusk"), true);

    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await later(page);
    const still = await frames(page);
    await later(page);
    assert.equal(await frames(page), still);
    await fill(page, { ...home, helpers: out(home.helpers, "builder", { live: true }) });
    await drawsOn(page, still);

    const box = page.locator('input[data-act="message"]');
    await box.fill("Find rail jobs");
    await box.press("Enter");
    assert.equal(await box.inputValue(), "Find rail jobs");
    assert.equal(await fades("slate"), false);
  } finally {
    await app.close();
  }
});
