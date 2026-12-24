// Drives the built window as a person would. Intent, from the ask for it: "A person opens plyst
// and moves between the AI view and the dashboard with one switch at the top left or Ctrl+Tab, one
// view at a time", with its numbered checks quoted at each test. Run `npm run build` first.
// PLYST_SHOTS names a folder to keep pictures of what each test saw.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import electron from "electron";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { en } from "../src/shared/i18n/en.ts";
import type { Model } from "../src/ui/model.ts";
import { sample, SAMPLE_NOW } from "./sample-jobs.ts";

const folders: string[] = [];
after(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true, maxRetries: 5 })));

function profile(): string {
  const folder = mkdtempSync(join(tmpdir(), "plyst-window-"));
  folders.push(folder);
  writeFileSync(join(folder, "settings.json"), JSON.stringify({ language: "en" }));
  return folder;
}

const saved = (folder: string) => JSON.parse(readFileSync(join(folder, "settings.json"), "utf8")) as { theme: string; side: string; language: string; own: { name: string }[] };

async function open(folder = profile()): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await _electron.launch({ executablePath: electron as unknown as string, args: [".", `--user-data-dir=${folder}`] });
  const page = await app.firstWindow();
  await app.context().clock.setFixedTime(new Date(SAMPLE_NOW));
  // Playwright answers "light" for the colour scheme unless told otherwise.
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  await page.locator(".toggle").waitFor();
  return { app, page };
}

const fill = (page: Page, model: Model = sample, wish = "") =>
  page.evaluate(([m, reply]) => window.plyst.show(m, async () => reply), [model, wish] as const);

async function resize(app: ElectronApplication, page: Page, width: number): Promise<void> {
  await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 760), width);
  await page.waitForFunction((w) => Math.abs(innerWidth - w) <= 2, width);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.PLYST_SHOTS;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  await page.screenshot({ path: join(folder, `${name}.png`) });
}

/** Words that are cut off, covered or pushed out of the window. What a scroller holds further down is neither. */
const faults = (page: Page) =>
  page.evaluate(async () => {
    await document.fonts.ready;
    const found = new Set<string>();
    if (document.documentElement.scrollWidth > innerWidth) found.add("the window scrolls sideways");
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const element = node.parentElement!;
      const words = node.textContent!.trim();
      if (!words || element.closest("svg")) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const box of range.getClientRects()) {
        const x = box.left + box.width / 2;
        const y = box.top + box.height / 2;
        let scrolledAway = false;
        let cut = box.left < -1 || box.right > innerWidth + 1;
        for (let up: Element | null = element; up && up !== document.body; up = up.parentElement) {
          const style = getComputedStyle(up);
          if (style.overflowX === "visible" && style.overflowY === "visible") continue;
          const around = up.getBoundingClientRect();
          if (/auto|scroll/.test(style.overflowY) && (y < around.top || y > around.bottom)) scrolledAway = true;
          if (box.left < around.left - 1 || box.right > around.right + 1) cut = true;
        }
        if (scrolledAway || y > innerHeight) continue;
        if (cut) found.add(`cut: ${words}`);
        const hit = document.elementFromPoint(x, y);
        if (hit && !element.contains(hit) && !hit.contains(element)) found.add(`covered: ${words} (by ${hit.tagName}.${hit.getAttribute("class")})`);
      }
    }
    return [...found];
  });

const view = (page: Page) => page.locator("main").getAttribute("class");
const press = (page: Page, act: string) => page.locator(`[data-act="${act}"]`).first().click();
const background = (page: Page) => page.evaluate(() => document.documentElement.style.getPropertyValue("--g"));

test("without an AI the dashboard opens first, with an AI the AI view; the switch and Ctrl+Tab move between them", async () => {
  const { app, page } = await open();
  try {
    assert.equal(await view(page), "view-dash");
    await press(page, "view:ai");
    assert.equal(await view(page), "view-ai");
    assert.equal(await page.locator(".sheet").count(), 0);
    await page.getByRole("heading", { name: en["ai.needsTitle"] }).waitFor();
    assert.equal(await page.getByRole("textbox", { name: en["ai.messageLabel"] }).isDisabled(), true);
    assert.equal(await page.locator(".panel").count(), 0);
    await page.keyboard.press("Control+Tab");
    assert.equal(await view(page), "view-dash");

    await fill(page);
    assert.equal(await view(page), "view-ai");
    assert.equal(await page.locator(".sheet").count(), 0);
    await page.keyboard.press("Control+Tab");
    assert.equal(await view(page), "view-dash");
    assert.equal(await page.locator(".card").count(), 0);
    const toggle = (await page.locator(".toggle").boundingBox())!;
    assert.ok(toggle.x < 100 && toggle.y < 52, `the switch stands at the top left, not at ${toggle.x}, ${toggle.y}`);
    await press(page, "view:ai");
    assert.equal(await view(page), "view-ai");
  } finally {
    await app.close();
  }
});

// Check 1: "both views match the APPL-25 drawings, light and dark, at 1012, 860, 600 and 480
// pixels, with no cut or covered word".
test("no word is cut or covered in either view at any width, light or dark", async () => {
  const { app, page } = await open();
  try {
    const bad: string[] = [];
    for (const filled of [false, true]) {
      if (filled) await fill(page);
      for (const width of [1012, 860, 600, 480]) {
        await resize(app, page, width);
        for (const scheme of ["light", "dark"] as const) {
          await page.emulateMedia({ colorScheme: scheme });
          for (const half of ["ai", "dash"]) {
            await press(page, `view:${half}`);
            const name = `${filled ? "jobs" : "empty"}-${half}-${width}-${scheme}`;
            bad.push(...(await faults(page)).map((fault) => `${name}: ${fault}`));
            await shot(page, name);
          }
        }
      }
    }
    assert.deepEqual(bad, []);
  } finally {
    await app.close();
  }
});

// Check 3: "every screen in Arabic and Japanese". The ask also has right to left mirrored and
// Arabic and Japanese in their own typefaces.
test("every screen in Arabic and Japanese is whole, mirrored for Arabic, in its own typeface", async () => {
  const folder = profile();
  const { app, page } = await open(folder);
  try {
    const bad: string[] = [];
    for (const [language, family] of [["ar", "Noto Sans Arabic Variable"], ["ja", "Noto Sans JP Variable"]] as const) {
      await resize(app, page, 1012);
      await press(page, "settings");
      await press(page, "page-of:language");
      await press(page, `language:${language}`);
      assert.equal(await page.locator("html").getAttribute("dir"), language === "ar" ? "rtl" : "ltr");
      assert.equal(saved(folder).language, language);
      const toggle = (await page.locator(".toggle").boundingBox())!;
      assert.equal(toggle.x > 500, language === "ar", `the switch is at ${toggle.x} in ${language}`);
      for (const width of [1012, 480]) {
        await resize(app, page, width);
        for (const filled of [false, true]) {
          await fill(page, filled ? sample : { ai: null, jobs: [], cards: [], activity: [], helpers: [] });
          for (const screen of ["view:ai", "view:dash", "settings", "page-of:language"]) {
            await press(page, screen);
            const name = `${language}-${filled ? "jobs" : "empty"}-${screen.replace(":", "-")}-${width}`;
            bad.push(...(await faults(page)).map((fault) => `${name}: ${fault}`));
            await shot(page, name);
          }
        }
      }
      const loaded = await page.evaluate((name) => [...document.fonts].some((f) => f.family.replace(/["']/g, "") === name && f.status === "loaded"), family);
      assert.ok(loaded, `${family} was not loaded`);
    }
    assert.deepEqual(bad, []);
  } finally {
    await app.close();
  }
});

// Check 4: "keyboard alone reaches everything, and a Windows screen reader names each control".
// The names are the ones Chromium hands to the screen reader.
test("Tab reaches every control and each has a name", async () => {
  const { app, page } = await open();
  try {
    await fill(page);
    const session = await app.context().newCDPSession(page);
    for (const screen of ["view:ai", "view:dash", "settings", "page-of:language"]) {
      await press(page, screen);
      const wanted = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), [tabindex='0']")]
          .filter((e) => e.getClientRects().length)
          .map((e) => e.dataset.act ?? e.className));
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const reached = new Set<string>();
      for (let i = 0; i < wanted.length + 5; i++) {
        await page.keyboard.press("Tab");
        reached.add(await page.evaluate(() => {
          const e = document.activeElement as HTMLElement;
          return e.dataset.act ?? e.className;
        }));
      }
      assert.deepEqual(wanted.filter((act) => !reached.has(act)), [], `not reached on ${screen}`);

      const { nodes } = await session.send("Accessibility.getFullAXTree");
      const controls = nodes.filter((n) => !n.ignored && ["button", "textbox", "slider", "link"].includes(String(n.role?.value)));
      assert.ok(controls.length >= 5, `${screen} shows ${controls.length} controls to a screen reader`);
      assert.deepEqual(controls.filter((n) => !String(n.name?.value ?? "").trim()).map((n) => n.role?.value), [], `unnamed on ${screen}`);
    }
    await press(page, "done");
    await press(page, "view:dash");
    await page.locator('.nm[data-act="select:halden"]').focus();
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.locator(".nm[aria-current]").getAttribute("data-act"), "select:osterhaus");
    assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.act), "select:osterhaus");
  } finally {
    await app.close();
  }
});

// The approved themes plan: "Settings change themes", and nothing a slider makes is saved before
// "Keep it".
test("a chosen theme stays after plyst is opened again, a tried one is not saved until kept", async () => {
  const folder = profile();
  let { app, page } = await open(folder);
  try {
    const first = await background(page);
    await press(page, "settings");
    await press(page, "theme:harbour");
    await page.waitForFunction((was) => document.documentElement.style.getPropertyValue("--g") !== was, first);
    const harbour = await background(page);
    assert.equal(saved(folder).theme, "harbour");

    await page.locator('[data-act="dial:h"]').focus();
    for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowRight");
    assert.notEqual(await background(page), harbour);
    assert.equal(saved(folder).theme, "harbour");
    assert.equal(saved(folder).own.length, 0);
    await press(page, "done");
    await page.getByRole("status").getByText(en["look.trying"]).waitFor();
    await press(page, "keep");
    assert.equal(saved(folder).theme, "own:0");
    const kept = await background(page);
    await app.close();

    ({ app, page } = await open(folder));
    assert.equal(await background(page), kept);
  } finally {
    await app.close();
  }
});

// The ask: "the wish box makes one from the person's own words: without an AI only the wish box
// stops". The AI is a stand-in that returns a fixed answer.
test("the wish box stops without an AI, makes a theme with one and refuses what is no theme", async () => {
  const folder = profile();
  const { app, page } = await open(folder);
  try {
    await press(page, "settings");
    const box = page.getByRole("textbox", { name: en["look.wish"] });
    assert.equal(await box.isDisabled(), true);
    await page.getByRole("status").getByText(en["look.wishOff"]).waitFor();
    assert.equal(await page.locator('[data-act="theme:dune"]').isEnabled(), true);

    await fill(page, sample, "Sorry, I cannot do that.");
    await press(page, "settings");
    const before = await background(page);
    await box.fill("a forest at night");
    await box.press("Enter");
    await page.getByRole("status").getByText(en["look.wishRefused"]).waitFor();
    assert.equal(await background(page), before);

    await fill(page, sample, 'Here: {"name":"Forest","side":"dark","background":"#0e2418","accent":"#9ad17a","strength":0.6}');
    await press(page, "settings");
    await box.fill("a forest at night");
    await press(page, "make");
    await page.waitForFunction((was) => document.documentElement.style.getPropertyValue("--g") !== was, before);
    assert.deepEqual(saved(folder), { language: "en" });
    await press(page, "keep");
    assert.deepEqual(saved(folder).own.map((theme) => theme.name), ["Forest"]);
  } finally {
    await app.close();
  }
});

// Check 6: "reduced motion is respected".
test("with reduced motion the figure stands still and a new theme cuts in", async () => {
  const { app, page } = await open();
  try {
    await fill(page, { ...sample, cards: [] });
    const lines = () => page.locator(".figure path.w").evaluateAll((paths) => paths.map((p) => p.getAttribute("d")).join());
    const fades = async (theme: string) => {
      await press(page, "settings");
      await page.evaluate(() => {
        const real = document.startViewTransition.bind(document);
        document.body.dataset.fades ??= "0";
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

    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "no-preference" });
    const turning = await lines();
    await page.waitForFunction((was) => [...document.querySelectorAll(".figure path.w")].map((p) => p.getAttribute("d")).join() !== was, turning);
    assert.equal(await fades("dusk"), true);

    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    const still = await lines();
    await page.evaluate(() => new Promise((done) => setTimeout(done, 400)));
    assert.equal(await lines(), still);
    assert.equal(await fades("slate"), false);
  } finally {
    await app.close();
  }
});
