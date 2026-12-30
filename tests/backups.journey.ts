// Intent (the ask for plyst's backups): backups go to a folder the person picks; "Continue here"
// moves the work to another computer; two computers that both changed data are asked about; a
// half-copied backup is refused and the last good one offered; a locked backup cannot be read
// without the password, and the app says a lost password cannot be recovered; an older app refuses
// newer data; AI sign-ins never enter a backup. And two of plyst's own promises: the window says
// what went wrong, and warns of a missing backup only when an earlier one is over a week old.
// Run on Windows after `npm run dist:win`. Each "computer" is the packaged app with its own data.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as pause } from "node:timers/promises";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { readBackup } from "../src/data/backup-file.ts";
import { Store } from "../src/data/store.ts";

test("backups between computers, in the packaged app", { timeout: 180_000 }, async () => {
  const work = mkdtempSync(join(tmpdir(), "plyst-journey-"));
  const folder = join(work, "shared folder");
  mkdirSync(folder);
  const backups = () => readdirSync(folder).filter((name) => name.endsWith(".plystbackup")).sort();
  const running = new Set<ElectronApplication>();

  // Saved through the app's own store while it is closed, so each step starts from exactly these records.
  const save = (computer: string, change: (store: Store) => void) => {
    mkdirSync(join(work, computer, "data"), { recursive: true });
    const store = Store.open(join(work, computer, "data", "plyst.db"), "journey");
    change(store);
    store.close();
  };

  // Backups is a page of Settings. It opens by itself when it needs the person; otherwise by two presses.
  const settings = async (page: Page) => {
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("button", { name: "Backups", exact: true }).click();
    await page.getByRole("heading", { name: "Backups" }).waitFor();
  };
  async function start(computer: string, ready = settings): Promise<{ app: ElectronApplication; page: Page }> {
    // The question a first start asks is answered, so that the window opens on its views.
    mkdirSync(join(work, computer, "ai"), { recursive: true });
    writeFileSync(join(work, computer, "ai", "ai.json"), JSON.stringify({ main: "none", agreed: [], claudeVersion: null }));
    const app = await _electron.launch({
      executablePath: resolve("release", "win-unpacked", "plyst.exe"),
      args: [`--user-data-dir=${join(work, computer)}`],
    });
    running.add(app);
    // The system's folder dialog cannot be pressed from a test.
    await app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [picked] });
    }, folder);
    const page = await app.firstWindow();
    await ready(page);
    return { app, page };
  }

  const stop = async (app: ElectronApplication) => {
    running.delete(app);
    await app.close();
  };
  const shot = async (page: Page, name: string) => {
    if (process.env.PLYST_SHOTS) await page.screenshot({ path: join(process.env.PLYST_SHOTS, `${name}.png`), fullPage: true });
  };
  const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
  const text = (page: Page, words: string | RegExp) => page.getByText(words).first().waitFor();

  try {
    // A first day with nothing saved yet has no backup, and nothing to warn about.
    const first = await start("first");
    await button(first.page, "Choose a folder").click();
    await text(first.page, /^Folder:/);
    assert.equal(await first.page.getByText(/more than 7 days/).count(), 0);
    await stop(first.app);
    assert.equal(backups().length, 0);

    save("overdue", (store) => store.add("contact", { name: "Ana Moreno" }));
    mkdirSync(join(work, "old folder"));
    writeFileSync(join(work, "overdue", "data", "this-computer.json"), JSON.stringify({ folder: join(work, "old folder"), lastBackup: "2026-01-01T09:00:00.000Z" }));
    const overdue = await start("overdue");
    await text(overdue.page, "There has been no backup for more than 7 days.");
    await stop(overdue.app);

    // A data file that cannot be opened at all still gives a window that says so.
    mkdirSync(join(work, "unopenable", "data", "plyst.db"), { recursive: true });
    const unopenable = await start("unopenable", (page) => page.getByRole("alert").getByText("The data file cannot be opened right now.").waitFor());
    await shot(unopenable.page, "00-cannot-open");
    await stop(unopenable.app);

    save("laptop", (store) => {
      store.add("job", { title: "Backend developer, Utrecht", note: "" });
      store.add("contact", { name: "Ana Moreno", role: "Recruiter" });
    });
    let laptop = await start("laptop");
    await text(laptop.page, /No backup folder/);
    await shot(laptop.page, "01-no-folder");
    await button(laptop.page, "Choose a folder").click();
    await text(laptop.page, /^Last backup from this computer:/);
    await shot(laptop.page, "02-folder-picked");
    assert.equal(backups().length, 1);

    // What a backup holds: the job search, and nothing of the app's own browser storage or sign-ins.
    const copy = join(work, "opened.db");
    writeFileSync(copy, readBackup(join(folder, backups()[0]), null).data);
    const opened = new DatabaseSync(copy);
    assert.deepEqual(opened.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all().map((row) => row.name), ["fields", "meta", "records"]);
    opened.close();

    let desk = await start("desk");
    await button(desk.page, "Choose a folder").click();
    await text(desk.page, /is working$/);
    await text(desk.page, "On this computer: job: 1, contact: 1");
    await shot(desk.page, "03-only-looking");

    // Both change: the laptop saves while closed, and the desk computer takes over.
    await stop(laptop.app);
    save("laptop", (store) => store.set(store.list("job")[0].id, { note: "Ask about salary" }));
    await button(desk.page, "Continue here").click();
    await button(desk.page, "Back up now").waitFor();
    await stop(desk.app);
    save("desk", (store) => store.add("contact", { name: "Priya Nair", role: "Hiring manager" }));
    laptop = await start("laptop");
    await text(laptop.page, "Two versions. Which one should plyst continue with?");
    await text(laptop.page, "Changed: job “Backend developer, Utrecht”");
    await shot(laptop.page, "04-both-changed");
    await button(laptop.page, "Keep this computer's version").click();
    await text(laptop.page, /kept version/);
    await shot(laptop.page, "05-kept-one-kept-the-other");

    // The desk computer added a contact it never backed up, so it asks instead of taking over.
    desk = await start("desk");
    await text(desk.page, "Two versions. Which one should plyst continue with?");
    await text(desk.page, "On this computer: job: 1, contact: 2");
    await text(desk.page, "Only on this computer: contact “Priya Nair”");
    await stop(desk.app);

    // A half-copied newest backup, met by a computer that has nothing yet.
    const had = new Set(backups());
    await button(laptop.page, "Back up now").click();
    // The press returns before the file is there.
    let newest: string | undefined;
    for (const end = Date.now() + 30_000; !newest && Date.now() < end; await pause(50)) newest = backups().find((name) => !had.has(name));
    assert.ok(newest, "no new backup appeared");
    const whole = readFileSync(join(folder, newest));
    await stop(laptop.app);
    writeFileSync(join(folder, newest), whole.subarray(0, Math.floor(whole.length * 0.7)));
    const spare = await start("spare");
    await button(spare.page, "Choose a folder").click();
    await text(spare.page, "The newest backup cannot be read");
    await shot(spare.page, "06-half-copied");
    await button(spare.page, /^Open the last good backup/).click();
    await text(spare.page, /On this computer:/);
    await shot(spare.page, "07-last-good-opened");

    // Locked with a password, through the system's own protected storage.
    await spare.page.getByLabel("Password", { exact: true }).fill("correct horse battery");
    await spare.page.getByLabel("Repeat the password").fill("correct horse battery");
    await button(spare.page, "Lock backups").click();
    // The half-copied file cannot be rewritten, and the screen names it until it is gone.
    await text(spare.page, "On, but your password does not lock these files in the folder:");
    await text(spare.page, newest);
    await shot(spare.page, "08a-not-locked");
    rmSync(join(folder, newest));
    await text(spare.page, "On. Backups can only be read with your password.");
    await text(spare.page, /cannot recover a lost password/);
    await shot(spare.page, "08-lock-on");
    // The smallest window plyst has.
    await spare.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(480, 800));
    await spare.page.waitForFunction(() => window.innerWidth < 500);
    assert.equal(await spare.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await shot(spare.page, "08b-narrow");
    await stop(spare.app);
    for (const name of backups()) {
      assert.throws(() => readBackup(join(folder, name), null), /locked/, name);
      assert.ok(!readFileSync(join(folder, name)).includes("Ana Moreno"), name);
    }

    const other = await start("other");
    await button(other.page, "Choose a folder").click();
    await text(other.page, "The newest backup is locked");
    await text(other.page, /cannot recover a lost password/);
    await shot(other.page, "09-locked");
    await other.page.getByLabel("Backup password").fill("wrong horse battery");
    await button(other.page, "Unlock").click();
    await text(other.page, "That password does not open this backup.");
    await shot(other.page, "10-wrong-password");
    await other.page.getByLabel("Backup password").fill("correct horse battery");
    await button(other.page, "Unlock").click();
    await text(other.page, /is working$/);
    await stop(other.app);

    // Data saved by a newer plyst.
    save("newer", (store) => store.add("contact", { name: "Ana Moreno" }));
    const data = join(work, "newer", "data", "plyst.db");
    const future = new DatabaseSync(data);
    future.exec("PRAGMA user_version = 2");
    future.close();
    const digest = () => createHash("sha256").update(readFileSync(data)).digest("hex");
    const before = digest();
    const newer = await start("newer");
    await text(newer.page, /saved by a newer version of plyst/);
    await shot(newer.page, "11-newer-data");
    await stop(newer.app);
    assert.equal(digest(), before);
  } finally {
    for (const app of running) await app.close();
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
