// Opens a packaged plyst the way a person would and checks what it shows.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron } from "playwright-core";
import { en } from "../src/shared/i18n/en.ts";

const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };

// The release workflow sets PLYST_RELEASE; every other build is marked as a test.
export const mark = process.env.PLYST_RELEASE === "1" ? "" : "test";

export async function openAndCheck(executablePath: string): Promise<void> {
  // A throwaway data folder, so that a test never touches a real job search.
  const data = mkdtempSync(join(tmpdir(), "plyst-data-"));
  const app = await _electron.launch({ executablePath, args: [`--user-data-dir=${data}`] });
  try {
    const page = await app.firstWindow();
    // A first start asks which AI the person has, then for a CV and a search; each can be passed over.
    for (const key of ["setup.none", "profile.skip", "profile.finish"] as const) {
      await page.getByRole("button", { name: en[key], exact: true }).click();
    }
    await page.locator('[data-act="view:dash"][aria-pressed="true"]').waitFor();
    const [major, minor] = version.split(".");
    const shown = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((window) => ({ title: window.getTitle(), visible: window.isVisible() })));
    assert.deepEqual(shown, [{ title: [`plyst ${major}.${minor}`, mark].filter(Boolean).join(" "), visible: true }]);
    // The employer lists ship with the app, so that a search does not depend on the repository answering.
    const lists = await app.evaluate(({ app }) =>
      process.getBuiltinModule("node:fs").existsSync(process.getBuiltinModule("node:path").join(app.getAppPath(), "data", "index.txt")));
    assert.ok(lists, "the packaged app holds its employer lists");
    if (process.env.PLYST_SHOT) await page.screenshot({ path: process.env.PLYST_SHOT });
  } finally {
    await app.close();
    rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
