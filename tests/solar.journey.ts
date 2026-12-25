// Drives the sun and its planets in the built window. Intent, from the approved plan for the solar
// system in the AI view, quoted at each test. Run `npm run build` first. Where there is no graphics
// chip the scene is drawn in software, which is slow, so these have their own CI job.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ElectronApplication, Page } from "playwright-core";
import { en } from "../src/shared/i18n/en.ts";
import { CATALOGUES } from "../src/shared/i18n/index.ts";
import type { Model } from "../src/ui/model.ts";
import { fill, folders, keep, nobody, open, press, profile, resize, started } from "./journey-app.ts";
import { sample } from "./sample-jobs.ts";

/** Opens plyst with the sun drawn even where only software can draw it, as on a machine with no graphics chip. */
async function openDrawn(folder = profile(), newcomer?: Record<string, string>): Promise<{ app: ElectronApplication; page: Page }> {
  const opened = await open(folder, ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"], undefined, newcomer);
  await started(opened.app, async () => {
    await opened.page.addInitScript(() => {
      // A clip lasts seconds, so what played is noted as it happens and not looked for afterwards.
      const played: string[] = [];
      Object.assign(window, { played });
      new MutationObserver((changes) => changes.forEach((change) => played.push((change.target as HTMLElement).dataset.playing ?? "")))
        .observe(document, { subtree: true, attributeFilter: ["data-playing"] });
      const real = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, kind: string, options?: object) => RenderingContext | null;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, options?: object) {
        return real.call(this, kind, { ...options, failIfMajorPerformanceCaveat: false });
      } as typeof HTMLCanvasElement.prototype.getContext;
    });
    await opened.page.reload();
    await opened.page.locator(newcomer ? ".first-run" : ".toggle").waitFor();
    // The smallest window plyst takes, or nearly: software draws every pixel.
    await resize(opened.app, opened.page, 600, 520);
  });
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

// From the ask for the first start: "the captain's solar system from APPL-70 greets the person, and the sun wakes".
test("at a first start the sun wakes and greets the person", async () => {
  const folder = mkdtempSync(join(tmpdir(), "plyst-first-sun-"));
  folders.push(folder);
  keep(folder, { language: "en" });
  const { app, page } = await openDrawn(folder, nobody());
  try {
    await page.waitForFunction(() => (window as unknown as { played: string[] }).played.includes("greet"), null, SLOW);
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
    const eye = async () => (await page.locator("#solar").getAttribute("data-eye"))!.split(",").map(Number) as [number, number];
    // The person turns the view a good way round from where it started.
    const [left, top] = before!.split(",").map(Number) as [number, number];
    const sky = (await page.locator("#solar").boundingBox())!;
    await page.mouse.move(sky.x + left, sky.y + top);
    await page.mouse.down();
    await page.mouse.move(sky.x + left - 200, sky.y + top, { steps: 8 });
    await page.mouse.up();
    await page.waitForFunction(() => Math.abs(Number(document.querySelector<HTMLElement>("#solar")?.dataset.eye?.split(",")[0])) > 0.5, null, SLOW);
    const [turned] = await eye();
    // A reply goes and a helper starts: the words round the sun change, and the view stays.
    await fill(page, { ...home, turn: undefined, helpers: out(home.helpers, "builder", { live: true }) });
    await drawsOn(page, await frames(page));
    assert.equal(await sun(), before);
    assert.ok(Math.abs((await eye())[0]) > Math.abs(turned) * 0.8, "the view went back to where it started");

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

// A computer that cannot hold the frame rate gets a softer picture, not a slower one, and it is
// never drawn below 0.8 of a pixel.
test("a computer that cannot keep up gets a softer picture", async () => {
  const { app, page } = await openDrawn();
  try {
    // Every picture arrives 40 ms after the one before, as on a weak graphics chip.
    await page.addInitScript(() => {
      const real = window.requestAnimationFrame.bind(window);
      let time = 0;
      window.requestAnimationFrame = (draw) => real(() => draw((time += 40)));
    });
    await page.reload();
    await page.locator(".toggle").waitFor();
    await fill(page, home);
    await drawn(page);
    const sharpness = () => page.locator("#solar").evaluate((c: HTMLCanvasElement) => c.width / c.clientWidth);
    await page.waitForFunction(() => {
      const c = document.querySelector<HTMLCanvasElement>("#solar")!;
      return c.width / c.clientWidth < 0.81;
    }, null, SLOW);
    // The computer stays slow through another round of 90 pictures, which must not lower it further.
    const floor = await frames(page);
    await page.waitForFunction((floor) => Number(document.querySelector<HTMLElement>("#solar")!.dataset.frames) > floor + 100, floor, SLOW);
    assert.ok((await sharpness()) >= 0.79);
  } finally {
    await app.close();
  }
});

// "Show a still picture where the graphics chip cannot draw the scene", which includes one that stops.
test("a graphics chip that drops the scene leaves the still picture and no error", async () => {
  const { app, page } = await openDrawn();
  try {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    // An error thrown while drawing a picture arrives as a console error here.
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    await fill(page, home);
    await drawn(page);
    await page.locator("#solar").evaluate((canvas: HTMLCanvasElement) => canvas.getContext("webgl2")!.getExtension("WEBGL_lose_context")!.loseContext());
    await page.locator(".solar-still").waitFor(SLOW);
    await later(page);
    assert.equal(await page.locator("#solar").count(), 0);
    assert.deepEqual(errors, []);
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
    await page.evaluate(() => {
      new MutationObserver((changes) => {
        for (const node of changes.flatMap((change) => [...change.addedNodes])) {
          if (node instanceof HTMLElement && node.matches(".said")) document.body.dataset.said = node.textContent ?? "";
        }
      }).observe(document.body, { childList: true });
    });
    await box.press("Enter");
    await page.waitForFunction(() => document.body.dataset.said === "Find rail jobs", null, SLOW);
    assert.equal(await box.inputValue(), "");
    // A redraw keeps the box empty.
    await fill(page, home);
    assert.equal(await box.inputValue(), "");
  } finally {
    await app.close();
  }
});

// "The brow keeps Jost", on a still picture that is "redrawn only on a change": the letters arriving is one.
test("with reduced motion from the start the still picture is drawn again once the brow's letters are ready", async () => {
  const { app, page } = await openDrawn();
  try {
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    // The brow's letters are held back until the first picture is up, the order a cold start can give.
    await page.addInitScript(() => {
      const load = document.fonts.load.bind(document.fonts);
      document.fonts.load = (font: string, text?: string) =>
        font.includes("Jost") ? new Promise((done) => ((window as { letters?: () => void }).letters = () => done(load(font, text)))) : load(font, text);
    });
    await page.reload();
    await page.locator(".toggle").waitFor();
    await fill(page, home);
    await drawn(page);
    await later(page);
    const was = await frames(page);
    await page.evaluate(() => (window as { letters?: () => void }).letters!());
    await drawsOn(page, was);
  } finally {
    await app.close();
  }
});

// Check 6: "reduced motion is respected"; for the sun, "one still picture with eyes open, redrawn
// only on a change". APPL-46: a typed message is sent whether or not the sun can act it out.
test("with reduced motion the sun is one still picture, words are still sent and a new theme cuts in", async () => {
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
    await page.locator(".turn .you", { hasText: "Find rail jobs" }).waitFor();
    assert.equal(await box.inputValue(), "");
    assert.equal(await fades("slate"), false);
  } finally {
    await app.close();
  }
});
