// Drives the built window as a person would. Intent, from the ask for it: "A person opens plyst
// and moves between the AI view and the dashboard with one switch at the top left or Ctrl+Tab, one
// view at a time", with its numbered checks quoted at each test. Run `npm run build` first.
// PLYST_SHOTS names a folder to keep pictures of what each test saw.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { en } from "../src/shared/i18n/en.ts";
import { CATALOGUES, LANGUAGES } from "../src/shared/i18n/index.ts";
import { Session } from "../src/data/session.ts";
import type { Model } from "../src/ui/model.ts";
import { faults, fill, folders, open, press, profile, resize, shared, shot, view } from "./journey-app.ts";
import { on, sample } from "./sample-jobs.ts";

function saved(folder: string) {
  const data = new DatabaseSync(join(folder, "data", "plyst.db"), { readOnly: true });
  const { value } = data.prepare("SELECT value FROM meta WHERE key = 'settings'").get() as { value: string };
  data.close();
  return JSON.parse(value) as { theme: string; side: string; language: string; music: boolean; own: { name: string }[] };
}


/** The bar's controls and its open menu, where the window's own buttons cover them: Windows draws those over the page. */
const underButtons = (page: Page) =>
  page.evaluate(() => {
    const overlay = (navigator as Navigator & { windowControlsOverlay: { visible: boolean; getTitlebarAreaRect(): DOMRect } }).windowControlsOverlay;
    if (!overlay.visible) return ["the window reports no buttons of its own"];
    const room = overlay.getTitlebarAreaRect();
    return [...document.querySelectorAll<HTMLElement>(".bar button, .menu")]
      .filter((e) => !e.parentElement!.closest(".menu") && e.getClientRects().length)
      .filter((e) => {
        const box = e.getBoundingClientRect();
        return box.top < room.bottom && (box.left < room.left - 1 || box.right > room.right + 1);
      })
      .map((e) => e.dataset.act ?? e.className);
  });

async function speak(page: Page, language: string): Promise<void> {
  for (const act of ["settings", "page-of:language", `language:${language}`, "done"]) await press(page, act);
}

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
// at the right, or at the left when its own language reads right to left (the --lang run). The open
// "All jobs" menu is held to it too, after "no corner of the All jobs menu is covered".
test("the bar and its menu stay clear of the window's buttons in every language, on either side", async () => {
  const bad: string[] = [];
  for (const [args, languages] of [[[], LANGUAGES], [["--lang=ar"], ["en", "ar"]]] as [string[], readonly string[]][]) {
    const { app, page } = await open(profile(), args);
    try {
      await fill(page);
      for (const language of languages) {
        await speak(page, language);
        // At 640, "All jobs" centred on the window would lie on the switch of a mirrored bar.
        for (const width of [480, 600, 640, 1012]) {
          await resize(app, page, width);
          for (const half of ["ai", "dash"]) {
            await press(page, `view:${half}`);
            const name = `bar-${language}${args.join("")}-${half}-${width}`;
            bad.push(...(await onEachOther(page)).map((pair) => `${name}: ${pair}`));
            if (width === 480) bad.push(...(await faults(page)).map((fault) => `${name}: ${fault}`));
            await shot(page, name);
            if (half === "ai") await press(page, "alljobs");
            bad.push(...(await underButtons(page)).map((act) => `${name}: ${act}`));
            if (half === "ai") await press(page, "alljobs");
          }
        }
      }
    } finally {
      await app.close();
    }
  }
  assert.deepEqual(bad, []);
});

// Asked for as "today's interview step, the Portuguese date in the today column and the Indonesian
// example line show their whole words at 480 to 1184 pixels, in all nine languages". The day is one of
// Portuguese's longest dates; below 620 pixels the names stand above their lines, and above it beside them.
test("the dashboard shows an interview today, the date and the example lines in whole words in every language", async () => {
  const { app, page } = await open(profile(), [], "2026-11-30T09:30:00");
  try {
    const bad: string[] = [];
    for (const language of LANGUAGES) {
      await speak(page, language);
      await press(page, "view:dash");
      const label = CATALOGUES[language]!["job.interview"] as string;
      const interview = { ...sample.jobs[0]!, group: "needs" as const, step: { time: "14:30", label, icon: "talk" as const, minutes: 60 } };
      for (const [name, jobs] of [["interview", [interview]], ["examples", []]] as const) {
        await fill(page, { ai: null, jobs: [...jobs], cards: [], activity: [], helpers: [] });
        for (const width of [480, 620, 1184]) {
          await resize(app, page, width);
          bad.push(...(await faults(page)).map((fault) => `${name}-${language}-${width}: ${fault}`));
          await shot(page, `whole-words-${name}-${language}-${width}`);
        }
      }
    }
    assert.deepEqual(bad, []);
  } finally {
    await app.close();
  }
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

// The solar system in the AI view, from its approved plan. What needs it drawn is in solar.journey.ts.

const home: Model = { ...sample, cards: [] };

// "Show a still picture where the graphics chip cannot draw the scene."
test("where the scene cannot be drawn a picture of it stands there and the rest works", async () => {
  const { app, page } = await open();
  const errors: string[] = [];
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  try {
    await page.addInitScript(() => {
      const real = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, kind: string, options?: object) => RenderingContext | null;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, options?: object) {
        return kind.startsWith("webgl") ? null : real.call(this, kind, options);
      } as typeof HTMLCanvasElement.prototype.getContext;
    });
    await page.reload();
    await page.locator(".toggle").waitFor();
    await fill(page, home);
    const picture = page.locator(".solar-still");
    await page.waitForFunction(() => (document.querySelector<HTMLImageElement>(".solar-still")?.naturalWidth ?? 0) > 0);
    assert.equal(await picture.isVisible(), true);
    assert.equal(await page.locator("#solar").count(), 0);
    await press(page, "view:dash");
    assert.equal(await view(page), "view-dash");
    await press(page, "view:ai");
    assert.equal(await picture.count(), 1);
    assert.deepEqual(errors, []);
  } finally {
    await app.close();
  }
});

// The setting's own words: "more notes the more helpers are working". The sun need not be on screen.
test("music plays more notes with helpers at work, also while Settings covers the sun", async () => {
  const { app, page } = await open();
  try {
    await page.addInitScript(() => {
      const real = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (this: OscillatorNode, when?: number) {
        document.documentElement.dataset.notes = String(Number(document.documentElement.dataset.notes ?? 0) + 1);
        real.call(this, when);
      };
    });
    await page.reload();
    await page.locator(".toggle").waitFor();
    await fill(page, { ...home, helpers: home.helpers.map((helper) => ({ ...helper, live: true })) });
    await press(page, "settings");
    await page.getByRole("switch", { name: en["look.music"] }).click();
    // Each note is four tones. A bar with nobody working is a bass of two, four held notes of three
    // and one note played: 18 tones.
    const tones = await page.evaluate(() => Number(document.documentElement.dataset.notes));
    assert.ok(tones > 18, `${tones} tones`);
  } finally {
    await app.close();
  }
});

// "Music stays, off at first, with one switch in Settings, Look."
test("music is off until its one switch turns it on, and stays as it was set", async () => {
  const folder = profile();
  const listen = async () => {
    const opened = await open(folder);
    await opened.page.addInitScript(() => {
      const Real = window.AudioContext;
      window.AudioContext = class extends Real {
        constructor() {
          super();
          document.documentElement.dataset.players = String(Number(document.documentElement.dataset.players ?? 0) + 1);
        }
      };
    });
    await opened.page.reload();
    await opened.page.locator(".toggle").waitFor();
    return opened;
  };
  const players = (page: Page) => page.evaluate(() => Number(document.documentElement.dataset.players ?? 0));
  const music = (page: Page) => page.getByRole("switch", { name: en["look.music"] });

  let { app, page } = await listen();
  try {
    await press(page, "settings");
    assert.equal(await music(page).getAttribute("aria-checked"), "false");
    assert.equal(await players(page), 0);
    await music(page).click();
    assert.equal(await music(page).getAttribute("aria-checked"), "true");
    assert.equal(await players(page), 1);
    assert.equal(saved(folder).music, true);
  } finally {
    await app.close();
  }
  ({ app, page } = await listen());
  try {
    assert.equal(await players(page), 1);
    await press(page, "settings");
    await music(page).click();
    assert.equal(await music(page).getAttribute("aria-checked"), "false");
    assert.equal(saved(folder).music, false);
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

// The card's own Find button shares its page with the dashboard's Find jobs tab.
test("Find in this card stays with the card", async () => {
  const { app, page } = await open();
  try {
    await fill(page);
    await page.locator(`.card .tools button[aria-label="${en["ai.find"]}"]`).click();
    assert.equal(await page.locator(".card").count(), 1);
    assert.equal(await page.locator(".find").count(), 0);
  } finally {
    await app.close();
  }
});
