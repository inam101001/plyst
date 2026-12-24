// Drives the built window as a person would. Intent, from the ask for it: "A person opens plyst
// and moves between the AI view and the dashboard with one switch at the top left or Ctrl+Tab, one
// view at a time", with its numbered checks quoted at each test. Run `npm run build` first.
// PLYST_SHOTS names a folder to keep pictures of what each test saw.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import electron from "electron";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { en } from "../src/shared/i18n/en.ts";
import { CATALOGUES, LANGUAGES } from "../src/shared/i18n/index.ts";
import { Session } from "../src/data/session.ts";
import { Store } from "../src/data/store.ts";
import type { Model } from "../src/ui/model.ts";
import { on, sample, SAMPLE_NOW } from "./sample-jobs.ts";

const folders: string[] = [];
after(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true, maxRetries: 5 })));

// What the window keeps sits in the data file, so it is put there and read back the same way.
function keep(folder: string, settings: Record<string, string>): void {
  mkdirSync(join(folder, "data"), { recursive: true });
  const store = Store.open(join(folder, "data", "plyst.db"), "journey");
  store.saveSettings(settings);
  store.close();
}

function profile(): string {
  const folder = mkdtempSync(join(tmpdir(), "plyst-window-"));
  folders.push(folder);
  keep(folder, { language: "en" });
  return folder;
}

// A backup folder picked before plyst opens, which gives the Backups page its lock and list.
function shared(folder: string): string {
  const backups = mkdtempSync(join(tmpdir(), "plyst-shared-"));
  folders.push(backups);
  mkdirSync(join(folder, "data"), { recursive: true });
  writeFileSync(join(folder, "data", "this-computer.json"), JSON.stringify({ folder: backups }));
  return backups;
}

function saved(folder: string) {
  const data = new DatabaseSync(join(folder, "data", "plyst.db"), { readOnly: true });
  const { value } = data.prepare("SELECT value FROM meta WHERE key = 'settings'").get() as { value: string };
  data.close();
  return JSON.parse(value) as { theme: string; side: string; language: string; own: { name: string }[] };
}

async function open(folder = profile(), args: string[] = [], at?: string): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await _electron.launch({ executablePath: electron as unknown as string, args: [".", `--user-data-dir=${folder}`, ...args] });
  const page = await app.firstWindow();
  // A time given runs on from there; without one the clock stands still on the drawings' morning.
  if (at) await app.context().clock.install({ time: new Date(at) });
  else await app.context().clock.setFixedTime(new Date(SAMPLE_NOW));
  // Playwright answers "light" for the colour scheme unless told otherwise.
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  await page.locator(".toggle").waitFor();
  return { app, page };
}

const fill = (page: Page, model: Model = sample, wish = "") =>
  page.evaluate(([m, reply]) => window.plyst.show(m, async () => reply), [model, wish] as const);

// The window draws itself again a frame after it changes size, and an installed clock runs those
// frames apart from the screen's. A frame asked for on the same event, after the window's, says that
// redraw has had its turn.
async function resize(app: ElectronApplication, page: Page, width: number, height = 760): Promise<void> {
  await page.evaluate(([w, h]) => {
    const fits = () => Math.abs(innerWidth - w) <= 2 && Math.abs(innerHeight - h) <= 2;
    (window as { redrawn?: Promise<void> }).redrawn = fits() ? Promise.resolve() : new Promise((done) => {
      let frame = 0;
      const resized = () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          if (!fits()) return;
          removeEventListener("resize", resized);
          done();
        });
      };
      addEventListener("resize", resized);
    });
  }, [width, height] as const);
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, h), [width, height] as const);
  await page.evaluate(() => (window as { redrawn?: Promise<void> }).redrawn);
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
          if (/auto|scroll/.test(style.overflowY) && (box.top < around.top - 1 || box.bottom > around.bottom + 1)) scrolledAway = true;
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

/** The bar's controls that stand under the window's own buttons, which Windows draws over the page. */
const underButtons = (page: Page) =>
  page.evaluate(() => {
    const overlay = (navigator as Navigator & { windowControlsOverlay: { visible: boolean; getTitlebarAreaRect(): DOMRect } }).windowControlsOverlay;
    if (!overlay.visible) return ["the window reports no buttons of its own"];
    const room = overlay.getTitlebarAreaRect();
    return [...document.querySelectorAll<HTMLElement>(".bar button")]
      .filter((e) => !e.closest(".menu") && e.getClientRects().length)
      .filter((e) => {
        const box = e.getBoundingClientRect();
        return box.top < room.bottom && (box.left < room.left - 1 || box.right > room.right + 1);
      })
      .map((e) => e.dataset.act);
  });

/** Pairs of the bar's controls that lie on each other. */
const onEachOther = (page: Page) =>
  page.evaluate(() => {
    const parts = [...document.querySelectorAll<HTMLElement>(".bar button")].filter((e) => !e.closest(".menu") && e.getClientRects().length);
    return parts.flatMap((a, i) => parts.slice(i + 1).flatMap((b) => {
      const x = a.getBoundingClientRect();
      const y = b.getBoundingClientRect();
      return x.left < y.right - 1 && y.left < x.right - 1 && x.top < y.bottom - 1 && y.top < x.bottom - 1 ? [`${a.dataset.act} on ${b.dataset.act}`] : [];
    }));
  });

// Found and measured in one turn of the page: a late font redraws the window, and an element found
// before a redraw has no box after it.
const boxOf = (page: Page, selector: string) =>
  page.evaluate((s) => {
    const { x, y, width, height } = document.querySelector(s)!.getBoundingClientRect();
    return { x, y, width, height };
  }, selector);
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
    const toggle = await boxOf(page, ".toggle");
    assert.ok(toggle.x < 100 && toggle.y < 52, `the switch stands at the top left, not at ${toggle.x}, ${toggle.y}`);
    await press(page, "view:ai");
    assert.equal(await view(page), "view-ai");
  } finally {
    await app.close();
  }
});

// Check 1: "both views match the approved drawings, light and dark, at 1012, 860, 600 and 480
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

// Check 1, the approved drawings of the dashboard: the first step due today is filled with the
// accent colour, so the eye lands on it, and every other step is quiet.
test("only the first step due today is filled", async () => {
  const { app, page } = await open();
  try {
    // The first job has no step today, so the fill belongs to the second.
    await fill(page, { ...sample, jobs: sample.jobs.map((job) => (job.id === "halden" ? { ...job, step: undefined } : job)) });
    await press(page, "view:dash");
    const filled = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement("i"));
      probe.style.background = "var(--ac)";
      const accent = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return [...document.querySelectorAll<HTMLElement>(".due")]
        .filter((step) => getComputedStyle(step).backgroundColor === accent)
        .map((step) => step.parentElement!.dataset.act);
    });
    assert.deepEqual(filled, ["select:osterhaus"]);
    await shot(page, "first-step-filled-1012");
    assert.deepEqual(await faults(page), []);
  } finally {
    await app.close();
  }
});

// Check 1's "no cut or covered word" at 480 pixels, where Windows draws its buttons over the bar:
// at the right, or at the left when its own language reads right to left (the --lang run).
test("the bar stays clear of the window's buttons in every language, on either side", async () => {
  const bad: string[] = [];
  for (const [language, args] of [...LANGUAGES.map((tag) => [tag, []] as const), ["en", ["--lang=ar"]] as const]) {
    const folder = profile();
    keep(folder, { language });
    const { app, page } = await open(folder, [...args]);
    try {
      await fill(page);
      // At 640, "All jobs" centred on the window would lie on the switch of a mirrored bar.
      for (const width of [480, 600, 640, 1012]) {
        await resize(app, page, width);
        for (const half of ["ai", "dash"]) {
          await press(page, `view:${half}`);
          const name = `bar-${language}${args.join("")}-${half}-${width}`;
          bad.push(...(await underButtons(page)).map((act) => `${name}: ${act}`));
          bad.push(...(await onEachOther(page)).map((pair) => `${name}: ${pair}`));
          if (width === 480) bad.push(...(await faults(page)).map((fault) => `${name}: ${fault}`));
          await shot(page, name);
        }
      }
    } finally {
      await app.close();
    }
  }
  assert.deepEqual(bad, []);
});

// Check 3: "every screen in Arabic and Japanese". The ask also has right to left mirrored and
// Arabic, Hindi and Japanese in their own typefaces, and the eight translations marked as drafts.
test("every screen in Arabic, Hindi and Japanese is whole, mirrored for Arabic, in its own typeface", async () => {
  const folder = profile();
  shared(folder);
  const { app, page } = await open(folder);
  try {
    const bad: string[] = [];
    for (const [language, family, helper] of [["ar", "Noto Sans Arabic Variable", "الباحث"], ["hi", "Noto Sans Devanagari Variable", "खोजी"], ["ja", "Noto Sans JP Variable", "検索係"]] as const) {
      await resize(app, page, 1012);
      await press(page, "settings");
      await press(page, "page-of:language");
      await press(page, `language:${language}`);
      assert.equal(await page.locator(".choice small").count(), 8, "eight translations are marked as drafts");
      assert.equal(await page.locator("html").getAttribute("dir"), language === "ar" ? "rtl" : "ltr");
      assert.equal(saved(folder).language, language);
      const toggle = await boxOf(page, ".toggle");
      assert.equal(toggle.x > 500, language === "ar", `the switch is at ${toggle.x} in ${language}`);
      for (const width of [1012, 480]) {
        await resize(app, page, width);
        for (const filled of [false, true]) {
          await fill(page, filled ? sample : { ai: null, jobs: [], cards: [], activity: [], helpers: [] });
          for (const screen of ["view:ai", "view:dash", "settings", "page-of:language", "page-of:backups"]) {
            await press(page, screen);
            const name = `${language}-${filled ? "jobs" : "empty"}-${screen.replace(":", "-")}-${width}`;
            bad.push(...(await faults(page)).map((fault) => `${name}: ${fault}`));
            // The goal: every text comes from the catalogue, the card's helper among them.
            if (filled && screen === "view:ai") assert.equal(await page.locator(".card .by").textContent(), `· ${helper}`);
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
  const folder = profile();
  shared(folder);
  const { app, page } = await open(folder);
  try {
    await fill(page);
    const session = await app.context().newCDPSession(page);
    for (const screen of ["view:ai", "view:dash", "settings", "page-of:language", "page-of:backups"]) {
      await press(page, screen);
      if (screen === "page-of:backups") await page.getByLabel(en["backups.password"], { exact: true }).waitFor();
      const wanted = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), [tabindex='0']")]
          .filter((e) => e.getClientRects().length)
          .map((e) => e.dataset.act ?? e.dataset.key ?? e.className));
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const reached = new Set<string>();
      for (let i = 0; i < wanted.length + 5; i++) {
        await page.keyboard.press("Tab");
        reached.add(await page.evaluate(() => {
          const e = document.activeElement as HTMLElement;
          return e.dataset.act ?? e.dataset.key ?? e.className;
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

    // The window draws the figure anew when it hears of the change, which frames on the test's clock
    // can run ahead of. A listener added after the window's says that has happened.
    await page.evaluate(() => {
      (window as { quietened?: Promise<unknown> }).quietened = new Promise((done) =>
        matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", done, { once: true }));
    });
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await page.evaluate(() => (window as { quietened?: Promise<unknown> }).quietened);
    const still = await lines();
    await page.evaluate(() => new Promise((done) => setTimeout(done, 400)));
    assert.equal(await lines(), still);
    assert.equal(await fades("slate"), false);
  } finally {
    await app.close();
  }
});

// The approved themes plan: a wished theme is tried, "Keep it" saves it and Undo steps back. A
// wish can ask for light paper on a computer set to dark.
test("a wished theme wears its own side until it is undone, and keeping it keeps the side", async () => {
  const folder = profile();
  const { app, page } = await open(folder);
  try {
    await page.evaluate((model) => window.plyst.show(model, async (request) => {
      document.body.parentElement!.dataset.asked = request;
      return '{"name":"Paper","side":"light","background":"#f4efe4","accent":"#2f6f5e","strength":0.5}';
    }), sample);
    await press(page, "settings");
    const side = () => page.evaluate(() => document.documentElement.style.colorScheme);
    assert.equal(await side(), "dark");
    await page.getByRole("textbox", { name: en["look.wish"] }).fill("calm paper");
    await press(page, "make");
    await page.waitForFunction(() => document.documentElement.style.colorScheme === "light");
    assert.match((await page.locator("html").getAttribute("data-asked"))!, /"side":"dark"/);
    await press(page, "undo");
    await page.waitForFunction(() => document.documentElement.style.colorScheme === "dark");

    await press(page, "make");
    await page.waitForFunction(() => document.documentElement.style.colorScheme === "light");
    await press(page, "keep");
    assert.deepEqual([saved(folder).side, saved(folder).own.map((theme) => theme.name)], ["light", ["Paper"]]);
    assert.equal(await side(), "light");
  } finally {
    await app.close();
  }
});

// The approved themes plan: Undo steps back through every change of the visit, so a theme kept
// earlier is not lost by deleting it, and keeping the keyboard's place is part of check 4.
test("Undo brings back a deleted theme, and the keyboard keeps a place when its button stops working", async () => {
  const folder = profile();
  const { app, page } = await open(folder);
  try {
    // A theme change then cuts in, so the page is redrawn by the time the press returns.
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await fill(page);
    await press(page, "settings");
    await page.locator('[data-act="dial:h"]').focus();
    await page.keyboard.press("ArrowRight");
    await press(page, "keep");
    await press(page, "theme:harbour");
    await press(page, "delete:0");
    assert.equal(saved(folder).own.length, 0);
    await press(page, "undo");
    assert.deepEqual([saved(folder).own.length, saved(folder).theme], [1, "harbour"]);

    const held = () => page.evaluate(() => (document.activeElement as HTMLElement).dataset.act ?? document.activeElement!.tagName);
    for (let left = 3; left > 0; left--) {
      await page.locator('.adjust [data-act="undo"]').focus();
      await page.keyboard.press("Enter");
    }
    assert.equal(await page.locator('.adjust [data-act="undo"]').isDisabled(), true);
    assert.notEqual(await held(), "BODY");

    // An AI that has not answered yet: the box keeps the keyboard while it is asked.
    await page.evaluate((model) => window.plyst.show(model, () => new Promise<string>(() => {})), sample);
    const box = page.getByRole("textbox", { name: en["look.wish"] });
    await box.fill("warmer");
    await box.press("Enter");
    await page.getByRole("status").getByText(en["look.wishBusy"]).waitFor();
    assert.equal(await held(), "wish");
  } finally {
    await app.close();
  }
});

// The ask: "moves between the AI view and the dashboard", one view at a time, over one job search:
// what was chosen or typed in one is still there after a look at the other.
test("the job in front and the words typed stay through a change of view and a new model", async () => {
  const { app, page } = await open();
  try {
    await fill(page);
    const front = () => page.locator(".card .job-link").textContent();
    const chosen = () => page.locator(".nm[aria-current]").getAttribute("data-act");
    const message = page.getByRole("textbox", { name: en["ai.messageLabel"] });
    const added = page.getByRole("textbox", { name: en["ai.addLabel"] });
    await press(page, "page:1");
    await press(page, "page:1");
    assert.equal(await front(), "Velder Bikes");
    await message.fill("Transport first");
    await added.fill("I commute by rail");
    await page.keyboard.press("Control+Tab");
    assert.equal(await chosen(), "select:velder");
    await press(page, "select:tessel");
    await page.keyboard.press("Control+Tab");
    assert.equal(await front(), "Tessel");
    assert.equal(await message.inputValue(), "Transport first");
    assert.equal(await added.inputValue(), "");
    await press(page, "page:-1");
    assert.equal(await added.inputValue(), "I commute by rail");
    await fill(page, { ...sample, cards: [...sample.cards].reverse() });
    assert.equal(await front(), "Velder Bikes");
  } finally {
    await app.close();
  }
});

// The ask: every text works in Japanese and Hindi too, which are typed through an input method
// that writes a word before Enter takes it.
test("a redraw waits for the word an input method is writing, and its Enter makes no wish", async () => {
  const { app, page } = await open();
  try {
    await page.evaluate((model) => window.plyst.show(model, async () => {
      document.documentElement.dataset.asked = "yes";
      return "";
    }), sample);
    await press(page, "settings");
    const box = page.getByRole("textbox", { name: en["look.wish"] });
    await box.focus();
    const session = await app.context().newCDPSession(page);
    await session.send("Input.imeSetComposition", { text: "もり", selectionStart: 2, selectionEnd: 2 });
    await box.evaluate((input) => { input.dataset.same = "yes"; });
    await page.keyboard.press("Enter");
    await resize(app, page, 860);
    assert.equal(await box.getAttribute("data-same"), "yes");
    assert.equal(await page.locator("html").getAttribute("data-asked"), null);
    await session.send("Input.insertText", { text: "森" });
    await page.waitForFunction(() => !document.querySelector("[data-same]"));
    assert.equal(await box.inputValue(), "森");
  } finally {
    await app.close();
  }
});

// The approved plan for both views: the Dashboard half shows that a line has changed until it is
// looked at, and only losing the AI moves a person off the AI view.
test("the changed dot stays until the dashboard is shown, and an update leaves the gate page open", async () => {
  const { app, page } = await open();
  try {
    await press(page, "view:ai");
    await fill(page, { ai: null, jobs: [], cards: [], activity: [], helpers: [] });
    assert.equal(await view(page), "view-ai");

    await fill(page);
    const moved = { ...sample, jobs: sample.jobs.slice(1), cards: sample.cards.slice(1) };
    await fill(page, moved);
    await fill(page, moved);
    const dot = page.locator('[data-act="view:dash"] .sig');
    assert.equal(await dot.count(), 1);
    await press(page, "view:dash");
    await press(page, "view:ai");
    assert.equal(await dot.count(), 0);
  } finally {
    await app.close();
  }
});

// The window's ask: one switch moves between the views. A press that an update lands in the middle of
// is still a press.
test("an update that arrives while a button is held down does not lose the click", async () => {
  const { app, page } = await open();
  try {
    await fill(page);
    const half = page.locator('[data-act="view:dash"]');
    const update = () => page.evaluate((model) => window.plyst.show(model), sample);
    await half.hover();
    await page.mouse.down();
    await update();
    await page.mouse.up();
    assert.equal(await half.getAttribute("aria-pressed"), "true");

    const back = page.locator('[data-act="view:ai"]');
    await back.focus();
    await page.keyboard.down("Space");
    await update();
    await page.keyboard.up("Space");
    assert.equal(await back.getAttribute("aria-pressed"), "true");
  } finally {
    await app.close();
  }
});

// Check 1: "no cut or covered word" at 600 and 480 pixels, where the panels lie over the view.
test("in a narrow window one panel is open at a time, and opening a card closes it", async () => {
  const { app, page } = await open();
  try {
    await fill(page);
    await resize(app, page, 480);
    const openPanels = () => page.locator(".panel.open").evaluateAll((panels) => panels.map((p) => p.classList[1]));
    await press(page, "panel:activity");
    assert.deepEqual(await openPanels(), ["activity"]);
    await shot(page, "panel-activity-480");
    await press(page, "panel:jobs");
    assert.deepEqual(await openPanels(), ["jobs"]);
    await shot(page, "panel-jobs-480");
    await press(page, "open:tessel");
    assert.deepEqual(await openPanels(), []);
  } finally {
    await app.close();
  }
});

// Check 1: "no cut or covered word" on the Timeline, and check 5's days and money as a person
// writes them.
test("close events keep their labels apart, today counts as no days and one pay is written once", async () => {
  const { app, page } = await open();
  try {
    const model: Model = {
      ...sample,
      jobs: sample.jobs.map((job) =>
        job.id === "halden" ? { ...job, past: [{ day: on(-2), label: "Found it" }, { day: on(-1), label: "Replied" }], next: { day: on(0), icon: "flag", label: "Closes today" } }
          : job.id === "kopra" ? { ...job, sent: on(0) } : job),
    };
    await fill(page, model);
    await press(page, "page:-1");
    assert.equal((await page.locator(".card .body p").first().textContent())!.match(/€/g)!.length, 1);
    assert.match((await page.locator('.panel.jobs [data-act="line:kopra"] .key').textContent())!, /^0/);
    await resize(app, page, 1012);
    await press(page, "view:dash");
    assert.equal(await page.locator('[data-act="select:kopra"] .silent').textContent(), "0 days silent");
    const line = page.locator('.track[data-act="select:halden"]');
    const boxes = await line.locator(".label").evaluateAll((labels) => labels.map((label) => label.getBoundingClientRect()).map((box) => [box.left, box.right]));
    assert.ok(boxes.length > 0 && boxes.every((box, i) => i === 0 || box[0]! >= boxes[i - 1]![1]!), `labels at ${JSON.stringify(boxes)}`);
    const band = await boxOf(page, ".band");
    assert.ok((await boxOf(page, '.track[data-act="select:halden"] .sign')).x >= band.x + band.width, "what is due today stands after today's step");
    await shot(page, "timeline-close-events-1012");
    assert.deepEqual(await faults(page), []);
  } finally {
    await app.close();
  }
});

// Check 5: dates follow the person's own calendar day, also in a window left open overnight.
test("a window left open while the computer slept shows the new day within a minute", async () => {
  const { app, page } = await open(profile(), [], "2027-01-05T09:30:00");
  try {
    await fill(page);
    await press(page, "view:dash");
    const today = () => page.locator(".ax-now i").textContent();
    assert.match((await today())!, /5/);
    // The clock moves on with no timer run, as after a night asleep.
    await page.clock.setSystemTime(new Date("2027-01-06T08:00:00"));
    await page.clock.runFor("01:00");
    assert.match((await today())!, /6/);
  } finally {
    await app.close();
  }
});

// The approved drawing of the AI view: the top card's job is the chosen one, so an update never
// swaps the open card, also before the person has chosen anything.
test("an untouched card stays in front when a new one is put before it", async () => {
  const { app, page } = await open();
  try {
    await fill(page);
    const front = () => page.locator(".card .job-link").textContent();
    const chosen = () => page.locator(".nm[aria-current]").getAttribute("data-act");
    assert.equal(await front(), "Halden Rail");
    const again = { job: "lindqvist", by: "writer" as const, title: "Write again to Lindqvist Audio?", fits: [], actions: ["Write"] };
    await fill(page, { ...sample, cards: [again, ...sample.cards] });
    assert.equal(await front(), "Halden Rail");

    // A waiting job has no card here: the AI view shows another, and that one is then chosen.
    await fill(page);
    await page.keyboard.press("Control+Tab");
    await press(page, "select:lindqvist");
    await page.keyboard.press("Control+Tab");
    const shown = await front();
    await fill(page, { ...sample, cards: [again, ...sample.cards].filter((card) => card.job !== "lindqvist") });
    assert.equal(await front(), shown);
    await page.keyboard.press("Control+Tab");
    assert.equal(await chosen(), "select:halden");
  } finally {
    await app.close();
  }
});

/** The sample search with many more applications waiting for an answer. */
const long: Model = {
  ...sample,
  jobs: [...sample.jobs, ...Array.from({ length: 20 }, (_, i) => ({ ...sample.jobs.at(-1)!, id: `more-${i}`, name: `Fernbach ${i + 2}` }))],
};

// The approved drawings: an update from the AI redraws the view and leaves the person's place.
test("an update keeps each list where it was read, and the keyboard in the card", async () => {
  const { app, page } = await open();
  try {
    await fill(page, long);
    await resize(app, page, 1012, 480);
    await press(page, "alljobs");
    const places = () => page.evaluate(() => [".panel.jobs", ".menu", ".card .body"].map((s) => document.querySelector(s)!.scrollTop));
    await page.evaluate(() => [".panel.jobs", ".menu", ".card .body"].forEach((s) => { document.querySelector(s)!.scrollTop = 60; }));
    await page.locator(".card .body").focus();
    const before = await places();
    assert.ok(before.every((top) => top > 0), `each list scrolls: ${before}`);
    await fill(page, { ...long, activity: [{ age: "1m", text: "One more ad read" }] });
    assert.deepEqual(await places(), before);
    assert.equal(await page.evaluate(() => document.activeElement?.className), "body");
  } finally {
    await app.close();
  }
});

// The approved drawings of both views: the dashboard opens with the job chosen and in sight.
test("showing a job's line brings it into sight in a long list", async () => {
  const { app, page } = await open();
  try {
    await fill(page, long);
    await resize(app, page, 1012, 480);
    await press(page, "alljobs");
    await press(page, "line:more-19");
    const seen = await page.evaluate(() => {
      const list = document.querySelector(".scroll")!.getBoundingClientRect();
      const line = document.querySelector(".ln.on")!.getBoundingClientRect();
      return line.top >= list.top && line.bottom <= list.bottom + 1;
    });
    assert.ok(seen, "the chosen line is outside the list's window");
  } finally {
    await app.close();
  }
});

// Intent: the Backups page sits in Settings and keeps what it did as plyst's only screen: what needs
// the person shows by itself, another computer's backup is taken in, and a redraw of the window
// does not throw away a password half typed. Its settings come with it.
test("Backups keeps a half-typed password, and another computer's newer backup brings its settings", async () => {
  const folder = profile();
  const backups = shared(folder);
  const { app, page } = await open(folder);
  try {
    await press(page, "settings");
    await press(page, "page-of:backups");
    const password = page.getByLabel(en["backups.password"], { exact: true });
    await password.fill("half typed");
    await resize(app, page, 600);
    assert.equal(await password.inputValue(), "half typed");
    assert.equal(await password.evaluate((input) => input === document.activeElement), true);
    await shot(page, "backups-empty-600");
    await press(page, "page-of:look");
    await press(page, "theme:dune");
    // A theme is drawn inside its fade, after the click has returned.
    await page.locator('[data-act="undo"]:enabled').waitFor();
    // And one being tried, which is not saved.
    await page.locator('input[data-act^="dial:"]').first().fill("40");
    await page.locator('[data-act="keep"]:enabled').waitFor();
    await press(page, "done");

    const elsewhere = mkdtempSync(join(tmpdir(), "plyst-elsewhere-"));
    folders.push(elsewhere);
    const other = new Session({ dataDir: elsewhere, computerName: "laptop", vault: { protect: () => "", reveal: () => Buffer.alloc(0) } });
    other.store!.saveSettings({ language: "de", side: "system", theme: "harbour", own: [] });
    other.store!.add("contact", { name: "Ana Moreno" });
    other.chooseFolder(backups);
    other.close();

    await page.getByRole("heading", { name: CATALOGUES.de!["settings.backups"] as string }).waitFor();
    await page.getByRole("heading", { name: "laptop" }).waitFor();
    // Opened by itself, so a Space already on its way presses nothing.
    await page.keyboard.press("Space");
    await page.getByRole("heading", { name: CATALOGUES.de!["settings.backups"] as string }).waitFor({ timeout: 2000 });
    assert.equal(await page.locator("html").getAttribute("lang"), "de");
    assert.equal(saved(folder).theme, "harbour");
    assert.deepEqual(await faults(page), []);
    await shot(page, "backups-taken-in-de-600");
    // Undo ends the try and has no step back to what was worn before the other computer's settings
    // came.
    await press(page, "page-of:look");
    await press(page, "undo");
    await page.locator('[data-act="undo"]:disabled').waitFor();
    assert.equal(await page.locator('[data-act="keep"]').isDisabled(), true);
    assert.equal(saved(folder).theme, "harbour");
  } finally {
    await app.close();
  }
});
