// Reading a CV at the first start, in the built window, with a scripted program in Claude Code's place.
// Intent, from the ask: "Reading a CV in plyst is honest about its limits and can be stopped". Windows
// only, as the stand-in is a claude.exe compiled for Windows. Run `npm run build` first.
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Store } from "../src/data/store.ts";
import { en } from "../src/shared/i18n/en.ts";
import { claudeOnly, windowsOnly } from "./claude-program.ts";
import { open, press, profile, shot } from "./journey-app.ts";
import { factsOfIt, professorsCv } from "./made-cvs.ts";

const runs = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

// The limit is there for a hang alone: where many programs share the computer, Windows can take a minute to clear plyst away.
test("a CV being read can be stopped, and one longer than plyst reads says what was left out", { ...windowsOnly, timeout: 180_000 }, async () => {
  const folder = profile();
  writeFileSync(join(folder, "ai", "ai.json"), JSON.stringify({ main: "claude", agreed: ["claude"], claudeVersion: null }));
  writeFileSync(join(folder, "profile.json"), JSON.stringify({ step: "cv", proposals: [] }));
  writeFileSync(join(folder, "answer.json"), JSON.stringify(factsOfIt));
  writeFileSync(join(folder, "mode.txt"), "hang");
  const file = join(folder, "cv-solheim.pdf");
  writeFileSync(file, professorsCv(45));
  const { app, page } = await open(folder, [], null, claudeOnly(folder));
  const status = page.getByRole("status");
  try {
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, file);
    await press(page, "p:pick:cv");
    const jobs = join(folder, "jobs.jsonl");
    while (!existsSync(jobs)) await page.waitForTimeout(50);
    const { pids } = JSON.parse(readFileSync(jobs, "utf8")) as { pids: number[] };
    await shot(page, "cv-reading");
    await page.getByRole("button", { name: en["chat.stop"], exact: true }).press("Enter");
    await status.getByText(en["chat.stopped"], { exact: true }).waitFor();
    // The pressed button is gone, so the keyboard goes on from the one that started the reading.
    await page.locator('[data-act="p:pick:cv"]:focus').waitFor();
    while (pids.some(runs)) await page.waitForTimeout(50);

    writeFileSync(join(folder, "mode.txt"), "answer");
    await page.locator('[data-act="p:pick:cv"]').press("Enter");
    await page.getByRole("heading", { name: en["profile.factsTitle"], exact: true }).waitFor();
    // The one name the file states, from the second reading alone.
    assert.equal(await page.locator("li[data-fact]").count(), 1);
    await status.getByText("This PDF has 45 pages, and plyst read only the first 30.").waitFor();
    await shot(page, "cv-long");
  } finally {
    await app.close();
  }
  const store = Store.open(join(folder, "data", "plyst.db"), "journey");
  assert.deepEqual(store.list("fact"), []);
  store.close();
});
