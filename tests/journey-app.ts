// Opens the built window for the journeys and reads what it shows. Run `npm run build` first.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import electron from "electron";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { Store } from "../src/data/store.ts";
import type { Model } from "../src/ui/model.ts";
import { sample, SAMPLE_NOW } from "./sample-jobs.ts";

/** Removed when the journey file is done. */
export const folders: string[] = [];
after(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true, maxRetries: 5 })));

// What the window keeps sits in the data file, so it is put there and read back the same way.
export function keep(folder: string, settings: Record<string, string>): void {
  mkdirSync(join(folder, "data"), { recursive: true });
  const store = Store.open(join(folder, "data", "plyst.db"), "journey");
  store.saveSettings(settings);
  store.close();
}

export function profile(): string {
  const folder = mkdtempSync(join(tmpdir(), "plyst-window-"));
  folders.push(folder);
  keep(folder, { language: "en" });
  // The question a first start asks is answered, so that the window opens on its views.
  mkdirSync(join(folder, "ai"));
  writeFileSync(join(folder, "ai", "ai.json"), JSON.stringify({ main: "none", agreed: [], claudeVersion: null }));
  return folder;
}

// A backup folder picked before plyst opens, which gives the Backups page its lock and list.
export function shared(folder: string): string {
  const backups = mkdtempSync(join(tmpdir(), "plyst-shared-"));
  folders.push(backups);
  mkdirSync(join(folder, "data"), { recursive: true });
  writeFileSync(join(folder, "data", "this-computer.json"), JSON.stringify({ folder: backups }));
  return backups;
}

/** The environment of a computer with none of the companies' programs, so that a first start runs none of the real ones. */
export function nobody(): Record<string, string> {
  const home = mkdtempSync(join(tmpdir(), "plyst-nobody-"));
  folders.push(home);
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== "PATH")) as Record<string, string>;
  return { ...env, PATH: "", HOME: home, USERPROFILE: home, LOCALAPPDATA: home };
}

/** `env` is such an environment or another stand-in one. With it the window is taken for a first start, unless `newcomer` says otherwise. */
export async function open(folder = profile(), args: string[] = [], at?: string | null, env?: Record<string, string>, newcomer = env !== undefined): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await _electron.launch({ executablePath: electron as unknown as string, args: [".", `--user-data-dir=${folder}`, ...args], env });
  // A plyst left open by a failed start would keep the test run from ever ending.
  const page = await started(app, () => app.firstWindow());
  // A time given runs on from there; without one the clock stands still on the drawings' morning.
  // Null leaves the computer's own clock, which the main process reads too.
  if (at) await app.context().clock.install({ time: new Date(at) });
  else if (at === undefined) await app.context().clock.setFixedTime(new Date(SAMPLE_NOW));
  // Playwright answers "light" for the colour scheme unless told otherwise.
  await page.emulateMedia({ colorScheme: "dark" });
  await started(app, async () => {
    await page.reload();
    await page.locator(newcomer ? ".first-run" : ".toggle").waitFor();
  });
  return { app, page };
}

/** Runs a step of opening plyst, and closes it where the step fails. */
export async function started<T>(app: ElectronApplication, step: () => Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (error) {
    await app.close();
    throw error;
  }
}

export const fill = (page: Page, model: Model = sample, wish = "") =>
  page.evaluate(([m, reply]) => window.plyst.show(m, async () => reply), [model, wish] as const);

export const view = (page: Page) => page.locator("main").getAttribute("class");
export const press = (page: Page, act: string) => page.locator(`[data-act="${act}"]`).first().click();

// The window draws itself again a frame after it changes size, and an installed clock runs those
// frames apart from the screen's. A frame asked for on the same event, after the window's, says that
// redraw has had its turn.
export async function resize(app: ElectronApplication, page: Page, width: number, height = 760): Promise<void> {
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

export async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.PLYST_SHOTS;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  await page.screenshot({ path: join(folder, `${name}.png`) });
}

/** Words that are cut off, covered or pushed out of the window. What a scroller holds further down is neither. */
export const faults = (page: Page) =>
  page.evaluate(async () => {
    await document.fonts.ready;
    const found = new Set<string>();
    if (document.documentElement.scrollWidth > innerWidth) found.add("the window scrolls sideways");
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const element = node.parentElement!;
      const words = node.textContent!.trim();
      // A planet's name that is not showing, the list of helpers kept for screen readers, and what a closed fold holds.
      if (!words || element.closest("svg, .said-only, details:not([open]) > :not(summary)") || getComputedStyle(element).visibility === "hidden") continue;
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
