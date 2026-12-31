// Intent (the ask for plyst's backups, in docs/decisions.md): "A backup holds jobs, contacts,
// documents as sent, conversations, themes and settings". So the window keeps its settings in the
// data file, and a computer with only settings still has no job search of its own to back up. Its
// words, the problems it names included, come from the one catalogue.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Session, type Vault } from "../src/data/session.ts";
import { said } from "../src/shared/backup-words.ts";
import { CATALOGUES, words } from "../src/shared/i18n/index.ts";
import { READY } from "../src/shared/theme.ts";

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

const german = { language: "de", side: "dark", theme: "harbour", own: [], music: true };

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

// The same page of decisions: "themes and settings" are in a backup. Settings changed while plyst
// only looks stay, and a backup without settings takes none away.
function pair(name: string) {
  const { folder, computer } = world(name);
  const desk = computer("desk");
  desk.store!.add("contact", { name: "Ana Moreno" });
  desk.chooseFolder(folder);
  const laptop = computer("laptop");
  laptop.chooseFolder(folder);
  const deskBacksUp = () => {
    desk.store!.add("contact", { name: "Priya Nair" });
    desk.backupNow();
    assert.equal(laptop.view().mode, "looking");
    assert.equal(laptop.store!.list("contact").length, desk.store!.list("contact").length);
  };
  return { desk, laptop, deskBacksUp };
}

const japanese = { language: "ja", side: "light", theme: "dune", own: [], music: false };

test("a setting changed where plyst only looks stays when the other computer's backup is taken in", () => {
  const { desk, laptop, deskBacksUp } = pair("held");
  desk.store!.saveSettings(japanese);
  assert.equal(laptop.view().mode, "looking");
  laptop.store!.saveSettings(german);
  deskBacksUp();
  deskBacksUp();
  assert.deepEqual(laptop.store!.settings, german);

  // Once it is in this computer's own backup it is held no longer.
  laptop.continueHere();
  assert.equal(desk.view().mode, "looking");
  assert.deepEqual(desk.store!.settings, german);
  desk.continueHere();
  desk.store!.saveSettings(japanese);
  desk.backupNow();
  assert.equal(laptop.view().mode, "looking");
  assert.deepEqual(laptop.store!.settings, japanese);
});

test("a backup without settings leaves this computer's in place", () => {
  const { folder, computer } = world("none");
  const desk = computer("desk");
  desk.store!.add("contact", { name: "Ana Moreno" });
  desk.chooseFolder(folder);
  // A new computer, where the language is set before the folder is picked.
  const laptop = computer("laptop");
  laptop.store!.saveSettings(german);
  laptop.chooseFolder(folder);
  assert.equal(laptop.store!.list("contact").length, 1);
  assert.deepEqual(laptop.store!.settings, german);
});

test("what was set before the folder was picked stays when the other computer then changes a setting", () => {
  const { folder, computer } = world("early");
  const desk = computer("desk");
  desk.store!.add("contact", { name: "Ana Moreno" });
  desk.chooseFolder(folder);
  const laptop = computer("laptop");
  const mine = { ...READY.dune, name: "Mine" };
  const set = { language: "de", side: "system", theme: "deepSpace", own: [mine], music: true };
  laptop.store!.saveSettings(set);
  laptop.chooseFolder(folder);
  desk.store!.saveSettings({ language: "system", side: "dark", theme: "dune", own: [] });
  desk.backupNow();
  assert.equal(laptop.view().mode, "looking");
  assert.deepEqual(laptop.store!.settings, { ...set, side: "dark", theme: "dune" });
});

test("a theme kept before the folder was picked joins the backup's settings", () => {
  const { folder, computer } = world("joins");
  const desk = computer("desk");
  desk.store!.add("contact", { name: "Ana Moreno" });
  const theirs = { ...READY.harbour, name: "Theirs" };
  desk.store!.saveSettings({ ...japanese, theme: "own:0", own: [theirs] });
  desk.chooseFolder(folder);
  const laptop = computer("laptop");
  const mine = { ...READY.dune, name: "Mine" };
  laptop.store!.saveSettings({ ...german, theme: "own:0", own: [mine] });
  laptop.chooseFolder(folder);
  const joined = { ...japanese, theme: "own:1", own: [mine, theirs] };
  assert.deepEqual(laptop.store!.settings, joined);
  laptop.continueHere();
  assert.equal(desk.view().mode, "looking");
  assert.deepEqual(desk.store!.settings, joined);
});

// Asked for as "a changed theme is not lost before a locked backup": a new computer where a theme is
// kept, the folder picked, and a setting changed while the folder's backups still wait for an answer.
const theirs = { ...japanese, theme: "own:0", own: [{ ...READY.harbour, name: "Theirs" }] };
const mine = { ...READY.dune, name: "Mine" };
function newcomer({ computer, folder }: ReturnType<typeof world>, waits: "locked" | "choose") {
  const laptop = computer("laptop");
  laptop.store!.saveSettings({ ...german, theme: "own:0", own: [mine] });
  laptop.chooseFolder(folder);
  assert.equal(laptop.view().mode, waits);
  laptop.store!.saveSettings({ ...german, theme: "own:0", own: [mine], side: "light" });
  return laptop;
}

test("a theme kept on a new computer stays when a setting is changed before the newest backup is unlocked", () => {
  const place = world("before-unlock");
  const desk = place.computer("desk");
  desk.store!.add("contact", { name: "Ana Moreno" });
  desk.store!.saveSettings({ ...theirs, side: "dark" });
  desk.chooseFolder(place.folder);
  desk.setPassword("harbour lights");
  const laptop = newcomer(place, "locked");
  laptop.unlock("harbour lights");
  assert.deepEqual(laptop.store!.settings, { ...theirs, side: "light", theme: "own:1", own: [mine, ...theirs.own] });
});

test("a theme kept on a new computer stays when a setting is changed before a version is picked", () => {
  const place = world("before-pick");
  const desk = place.computer("desk");
  desk.store!.add("contact", { name: "Ana Moreno" });
  desk.chooseFolder(place.folder);
  const third = place.computer("third");
  third.chooseFolder(place.folder);
  const [first] = place.files();
  desk.store!.add("contact", { name: "Priya Nair" });
  desk.store!.saveSettings({ ...theirs, side: "dark" });
  desk.backupNow();
  // The desk's cloud program uploads this backup only after the third computer has saved its own.
  const late = place.files().find((file) => file !== first)!;
  renameSync(join(place.folder, late), join(place.folder, "..", late));
  third.continueHere();
  third.store!.add("contact", { name: "Li Wei" });
  third.backupNow();
  renameSync(join(place.folder, "..", late), join(place.folder, late));
  const laptop = newcomer(place, "choose");
  laptop.continueWith(late);
  assert.deepEqual(laptop.store!.settings, { ...theirs, side: "light", theme: "own:1", own: [mine, ...theirs.own] });
});

test("a theme kept before a locked backup without settings stays when the other computer then changes one", () => {
  const place = world("before-unlock-none");
  const desk = place.computer("desk");
  desk.store!.add("contact", { name: "Ana Moreno" });
  desk.chooseFolder(place.folder);
  desk.setPassword("harbour lights");
  const laptop = newcomer(place, "locked");
  laptop.unlock("harbour lights");
  desk.store!.saveSettings(japanese);
  desk.backupNow();
  assert.equal(laptop.view().mode, "looking");
  assert.deepEqual((laptop.store!.settings as { own: unknown[] }).own, [mine]);
});

// The approved themes plan: a kept theme stays until the person deletes it.
test("a language changed where plyst only looks takes no kept theme from either computer", () => {
  const { desk, laptop, deskBacksUp } = pair("themes");
  const old = { ...READY.dune, name: "Old" };
  const fresh = { ...READY.harbour, name: "Fresh" };
  desk.store!.saveSettings({ ...japanese, own: [old] });
  deskBacksUp();
  laptop.store!.saveSettings({ ...japanese, language: "de", own: [old] });
  // The desk computer drops one theme, keeps another and wears it.
  desk.store!.saveSettings({ ...japanese, theme: "own:0", own: [fresh] });
  deskBacksUp();
  const joined = { ...japanese, language: "de", theme: "own:0", own: [fresh] };
  assert.deepEqual(laptop.store!.settings, joined);

  laptop.continueHere();
  assert.equal(desk.view().mode, "looking");
  assert.deepEqual(desk.store!.settings, joined);
});

test("a theme kept where plyst only looks stays beside the other's, and a change taken back keeps nothing", () => {
  const { desk, laptop, deskBacksUp } = pair("both");
  desk.store!.saveSettings(japanese);
  deskBacksUp();
  const mine = { ...READY.dune, name: "Mine" };
  const theirs = { ...READY.harbour, name: "Theirs" };
  laptop.store!.saveSettings({ ...japanese, theme: "own:0", own: [mine] });
  desk.store!.saveSettings({ ...japanese, own: [theirs] });
  deskBacksUp();
  const joined = { ...japanese, theme: "own:0", own: [mine, theirs] };
  assert.deepEqual(laptop.store!.settings, joined);

  laptop.store!.saveSettings({ ...joined, side: "system" });
  laptop.store!.saveSettings(joined);
  desk.store!.saveSettings({ ...japanese, side: "dark", own: [theirs] });
  deskBacksUp();
  assert.deepEqual(laptop.store!.settings, { ...joined, side: "dark" });
});

test("a kept theme refined where plyst only looks stays worn, though it takes the old one's place", () => {
  const { desk, laptop, deskBacksUp } = pair("refined");
  const old = { ...READY.dune, name: "Old" };
  const worn = { ...japanese, theme: "own:0", own: [old] };
  desk.store!.saveSettings(worn);
  deskBacksUp();
  const refined = { ...worn, own: [{ ...READY.harbour, name: "Refined" }] };
  laptop.store!.saveSettings(refined);
  desk.store!.saveSettings({ ...worn, language: "de" });
  deskBacksUp();
  assert.deepEqual(laptop.store!.settings, { ...refined, language: "de" });
});

test("a version the person picks comes with its own settings", () => {
  const { desk, laptop } = pair("picked");
  desk.store!.saveSettings(japanese);
  desk.backupNow();
  desk.store!.saveSettings({ ...japanese, side: "dark" });
  desk.backupNow();
  assert.equal(laptop.view().mode, "looking");
  laptop.store!.saveSettings(german);
  // Newest first, so this is the one before the backup the laptop holds.
  laptop.continueWith(laptop.view().backups[1]!.file);
  assert.deepEqual(laptop.store!.settings, japanese);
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
  // The computer's own words are none of plyst's, so the window folds them under a sentence that is.
  assert.equal(said(t, "EBUSY: resource busy"), null);
});
