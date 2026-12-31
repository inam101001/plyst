// What the journeys share that talk to plyst's AI view, with a scripted program in Claude Code's place.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { Store } from "../src/data/store.ts";
import { claudeOnly } from "./claude-program.ts";
import { open, press } from "./journey-app.ts";

export const day = (days: number) => {
  const d = new Date(Date.now() + days * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export const start = async (folder: string) => {
  const opened = await open(folder, [], null, claudeOnly(folder), false);
  await press(opened.page, "view:ai");
  await opened.page.locator(".card, .home").first().waitFor();
  return opened;
};

export const jobsAsked = (folder: string) => {
  const path = join(folder, "jobs.jsonl");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { input: { message: string; rules: string[]; request?: string }; pids: number[] });
};

export const records = (folder: string, kind: string) => {
  const store = Store.open(join(folder, "data", "plyst.db"), "journey");
  const found = store.list(kind, "data").map((record) => record.fields);
  store.close();
  return found;
};

export async function until(holds: () => boolean | Promise<boolean>, ms = 15_000): Promise<void> {
  for (const end = Date.now() + ms; !(await holds()); await new Promise((done) => setTimeout(done, 50))) {
    assert.ok(Date.now() < end, `not within ${ms} ms: ${holds}`);
  }
}

export async function say(page: Page, text: string): Promise<void> {
  const box = page.locator('input[data-act="message"]');
  await box.fill(text);
  await box.press("Enter");
}
