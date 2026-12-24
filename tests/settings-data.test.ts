// Intent (the ask for plyst's backups, in docs/decisions.md): "A backup holds jobs, contacts,
// documents as sent, conversations, themes and settings". So the window keeps its settings in the
// data file, and a computer with only settings still has no job search of its own to back up. Its
// words, the problems it names included, come from the one catalogue.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Session, type Vault } from "../src/data/session.ts";
import { said } from "../src/shared/backup-words.ts";
import { CATALOGUES, words } from "../src/shared/i18n/index.ts";

const work = mkdtempSync(join(tmpdir(), "plyst-settings-"));
const open: Session[] = [];
after(() => {
  // Windows removes no file that is still open.
  for (const session of open) session.close();
  rmSync(work, { recursive: true, force: true });
});

// Stands in for the system's protected storage, which needs the running app.
const vault: Vault = { protect: (secret) => secret.toString("base64"), reveal: (text) => Buffer.from(text, "base64") };

function world(name: string) {
  const root = join(work, name);
  const folder = join(root, "plyst backups");
  mkdirSync(folder, { recursive: true });
  let time = Date.parse("2026-12-01T09:00:00Z");
  const computer = (computerName: string) => {
    const session = new Session({ dataDir: join(root, computerName), computerName, vault, now: () => (time += 1000) });
    open.push(session);
    return session;
  };
  return { folder, computer, files: () => readdirSync(folder).filter((file) => file.endsWith(".plystbackup")) };
}

const german = { language: "de", side: "dark", theme: "harbour", own: [] };

test("settings alone make no backup; with a job search they travel to the other computer", () => {
  const { folder, computer, files } = world("travel");
  const desk = computer("desk");
  desk.store!.saveSettings(german);
  desk.chooseFolder(folder);
  assert.equal(files().length, 0);

  desk.store!.add("contact", { name: "Ana Moreno" });
  desk.backupNow();
  const laptop = computer("laptop");
  laptop.chooseFolder(folder);
  assert.deepEqual(laptop.store!.settings, german);
});

test("a changed setting is backed up when plyst closes", () => {
  const { folder, computer, files } = world("close");
  const desk = computer("desk");
  desk.store!.add("contact", { name: "Ana Moreno" });
  desk.chooseFolder(folder);
  desk.store!.saveSettings(german);
  desk.backupIfChanged();
  assert.equal(files().length, 2);
});

test("a setting changed where plyst only looks is kept, and asks about no second version", () => {
  const { folder, computer } = world("looking");
  const desk = computer("desk");
  desk.store!.add("contact", { name: "Ana Moreno" });
  desk.chooseFolder(folder);
  const laptop = computer("laptop");
  laptop.chooseFolder(folder);
  assert.equal(laptop.view().mode, "looking");
  laptop.store!.saveSettings(german);
  assert.deepEqual(laptop.store!.settings, german);

  desk.store!.add("contact", { name: "Priya Nair" });
  desk.backupNow();
  assert.equal(laptop.view().mode, "looking");
});

test("two versions that differ in their settings say so", () => {
  const { folder, computer } = world("choose");
  const desk = computer("desk");
  desk.store!.add("contact", { name: "Ana Moreno" });
  desk.chooseFolder(folder);
  const laptop = computer("laptop");
  laptop.chooseFolder(folder);
  laptop.continueHere();
  laptop.store!.saveSettings(german);
  laptop.backupNow();
  // The desk computer has not looked since, so it saves as if it still worked.
  desk.store!.add("contact", { name: "Priya Nair" });
  const [choice] = desk.view().choices;
  assert.deepEqual(choice?.differences, ["Only on this computer: contact “Priya Nair”", "Different settings or themes"]);
});

test("a problem the main process names is said in the window's language", () => {
  const { folder, computer } = world("words");
  const desk = computer("desk");
  desk.chooseFolder(folder);
  const caught = (act: () => void) => {
    try {
      act();
    } catch (error) {
      return (error as Error).message;
    }
    return assert.fail("nothing was thrown");
  };
  const t = words("de", String);
  assert.equal(said(t, caught(() => desk.setPassword("short"))), CATALOGUES.de!["error.short"]);
  assert.equal(said(t, caught(() => desk.continueWith("no.plystbackup"))), CATALOGUES.de!["error.notOpened"]);
  assert.equal(said(t, "EBUSY: resource busy"), "EBUSY: resource busy");
});
