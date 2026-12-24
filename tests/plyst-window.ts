// Opens the built window as a person would, for the journeys. Run `npm run build` first.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after } from "node:test";
import electron from "electron";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { Store } from "../src/data/store.ts";
import type { Model } from "../src/ui/model.ts";
import { sample, SAMPLE_NOW } from "./sample-jobs.ts";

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
  return folder;
}

export function saved(folder: string) {
  const data = new DatabaseSync(join(folder, "data", "plyst.db"), { readOnly: true });
  const { value } = data.prepare("SELECT value FROM meta WHERE key = 'settings'").get() as { value: string };
  data.close();
  return JSON.parse(value) as { theme: string; side: string; language: string; own: { name: string }[]; music: boolean };
}

export async function open(folder = profile(), args: string[] = [], at?: string): Promise<{ app: ElectronApplication; page: Page }> {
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

export const fill = (page: Page, model: Model = sample, wish = "") =>
  page.evaluate(([m, reply]) => window.plyst.show(m, async () => reply), [model, wish] as const);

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

export const view = (page: Page) => page.locator("main").getAttribute("class");
export const press = (page: Page, act: string) => page.locator(`[data-act="${act}"]`).first().click();
