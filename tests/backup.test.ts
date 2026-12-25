// Intent (the ask for plyst's backups): a backup taken during writing opens and matches; a
// half-copied or damaged one is refused and the last good one offered; two computers that both
// changed data never overwrite each other silently; a deleted contact does not return from an older
// backup; a locked backup cannot be read without the password; an older app refuses a newer backup.
// The backup rules settled for plyst: at most once an hour and when it closes; one kept for each of
// the last 7 days and the last 4 weeks; a cloud folder, a USB stick or a second disk all work; a
// version picked over another is taken whole and the other one stays; a change of password never
// shuts a computer out of its own backups.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { after, test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { deriveLock, isWhole, readBackup, WrongPasswordError, writeBackup } from "../src/data/backup-file.ts";
import { Session, type Vault } from "../src/data/session.ts";
import { LookingOnlyError, Store } from "../src/data/store.ts";
import { en } from "../src/shared/i18n/en.ts";

const work = mkdtempSync(join(tmpdir(), "plyst-backup-"));
const open: Session[] = [];
after(() => {
  // Windows removes no file that is still open.
  for (const session of open) session.close();
  rmSync(work, { recursive: true, force: true });
});

// Stands in for the system's protected storage, which needs the running app.
const vault: Vault = { protect: (secret) => secret.toString("base64"), reveal: (text) => Buffer.from(text, "base64") };
const DAY = 86_400_000;

// A folder of its own for each test, with a clock that the test moves.
function world(name: string) {
  const root = join(work, name);
  const folder = join(root, "OneDrive", "plyst backups");
  mkdirSync(folder, { recursive: true });
  const clock = { time: Date.parse("2026-12-01T09:00:00Z") };
  const computer = (computerName: string) => {
    const session = new Session({ dataDir: join(root, computerName), computerName, vault, now: () => (clock.time += 1000) });
    open.push(session);
    return session;
  };
  const files = () => readdirSync(folder).filter((file) => file.endsWith(".plystbackup")).sort();
  const newest = () => files().at(-1)!;
  return { root, folder, clock, computer, files, newest };
}

// The backup file gets written, and another program's hold on the data file then stops the note of
// it: what a kill between the two leaves behind.
function stopBeforeNoting(session: Session, data: string) {
  const other = new DatabaseSync(data);
  other.exec("BEGIN IMMEDIATE");
  try {
    assert.throws(() => session.backupNow(), /locked/);
  } finally {
    other.exec("ROLLBACK");
    other.close();
  }
}

const names = (session: Session) => session.store!.list("contact").map((item) => item.fields.name);
const header = (path: string) => {
  const bytes = readFileSync(path);
  return JSON.parse(bytes.subarray(17, 17 + bytes.readUInt32BE(13)).toString()) as { deleted: string[]; computer: { name: string }; lock: { salt: string } | null };
};

test("backups taken while another process saves open and match one moment", { timeout: 60_000 }, async () => {
  const { root, folder, computer, newest } = world("during");
  const laptop = computer("laptop");
  const id = laptop.store!.add("job", { title: "Backend developer, Utrecht", note: "" });
  laptop.chooseFolder(folder);
  const BURST = 40;
  const child = spawn(process.execPath, [join(import.meta.dirname, "save-forever.ts"), join(root, "laptop", "plyst.db"), id, String(BURST)]);
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const reached = async (line: string) => {
    for (let next = await lines.next(); next.value !== line; next = await lines.next()) assert.ok(!next.done, "the writer stopped");
  };
  await reached("ready");
  let words = 0;
  let during = 0;
  try {
    for (let round = 0; round < 8; round++) {
      child.stdin.write("go\n");
      await reached(String(round * BURST + 1));
      laptop.backupNow();
      const copy = join(root, "opened.db");
      writeFileSync(copy, readBackup(join(folder, newest()), null).data);
      const db = new DatabaseSync(copy);
      assert.equal(db.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
      const note = JSON.parse(db.prepare("SELECT value FROM fields WHERE name = 'note'").get()?.value as string) as string;
      const typed = note.split(" ").length;
      // The writer adds an interview after every fifth word, so one moment has these many.
      const interviews = db.prepare("SELECT count(*) AS n FROM records WHERE kind = 'interview'").get()?.n as number;
      assert.ok([Math.floor(typed / 5), Math.floor((typed - 1) / 5)].includes(interviews), `${typed} words, ${interviews} interviews`);
      assert.ok(typed >= words);
      words = typed;
      if (typed < (round + 1) * BURST) during++;
      db.close();
      await reached(String((round + 1) * BURST));
    }
    assert.ok(during > 0, "no backup was taken while the writer was saving");
  } finally {
    const closed = new Promise((done) => child.on("close", done));
    child.kill("SIGKILL");
    await closed;
    laptop.close();
  }
});

test("a kill just after a backup was written leaves this computer the one that works", () => {
  const { root, folder, computer, files } = world("killed-backup");
  const data = join(root, "laptop", "plyst.db");
  const setup = computer("laptop");
  const id = setup.store!.add("job", { title: "Backend developer, Utrecht", note: "" });
  setup.chooseFolder(folder);
  setup.store!.set(id, { note: "Ask about salary" });
  setup.close();
  const writing = computer("laptop");
  stopBeforeNoting(writing, data);
  writing.close();
  assert.equal(files().length, 2);
  const laptop = computer("laptop");
  assert.equal(laptop.look(), "active");
  assert.equal(laptop.store!.get(id)!.fields.note, "Ask about salary");
});

test("a second computer only looks until Continue here, and then the first one only looks", () => {
  const { folder, computer } = world("continue");
  const laptop = computer("laptop");
  laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  const desk = computer("desk");
  desk.chooseFolder(folder);
  assert.equal(desk.look(), "looking");
  assert.deepEqual(names(desk), ["Ana Moreno"]);
  assert.throws(() => desk.store!.add("contact", { name: "Priya Nair" }), LookingOnlyError);
  desk.continueHere();
  assert.equal(desk.look(), "active");
  desk.store!.add("contact", { name: "Priya Nair" });
  desk.backupIfChanged();
  assert.equal(laptop.look(), "looking");
  assert.deepEqual(names(laptop), ["Ana Moreno", "Priya Nair"]);
});

for (const winner of ["the other version", "this computer"]) {
  test(`both computers changed: plyst asks, ${winner} wins and the other is kept`, () => {
    const { root, folder, computer, newest } = world(`fork ${winner}`);
    const laptop = computer("laptop");
    const ana = laptop.store!.add("contact", { name: "Ana Moreno", note: "" });
    laptop.chooseFolder(folder);
    const desk = computer("desk");
    desk.chooseFolder(folder);
    // The laptop saves, but its cloud program has not uploaded that backup yet.
    laptop.store!.set(ana, { note: "Ask about salary" });
    laptop.backupNow();
    const late = newest();
    renameSync(join(folder, late), join(root, late));
    desk.continueHere();
    desk.store!.set(ana, { note: "Interview moved to 20 January" });
    desk.backupNow();
    renameSync(join(root, late), join(folder, late));

    assert.equal(laptop.look(), "choose");
    assert.equal(desk.look(), "choose");
    assert.equal(desk.store!.get(ana)!.fields.note, "Interview moved to 20 January");
    assert.deepEqual(desk.view().choices.map((choice) => [choice.computer, choice.differences]), [["laptop", ["Changed: contact “Ana Moreno”"]]]);

    if (winner === "this computer") desk.keepThisComputer();
    else desk.continueWith(late);

    const note = winner === "this computer" ? "Interview moved to 20 January" : "Ask about salary";
    assert.equal(desk.look(), "active");
    assert.equal(desk.store!.get(ana)!.fields.note, note);
    assert.equal(laptop.look(), "looking");
    assert.equal(laptop.store!.get(ana)!.fields.note, note);
    const kept = desk.view().backups.filter((backup) => backup.kept);
    assert.equal(kept.length, 1);
    const copy = join(root, "kept.db");
    writeFileSync(copy, readBackup(join(folder, kept[0].file), null).data);
    const db = new DatabaseSync(copy);
    const lost = winner === "this computer" ? "Ask about salary" : "Interview moved to 20 January";
    assert.equal(JSON.parse(db.prepare("SELECT value FROM fields WHERE name = 'note'").get()?.value as string), lost);
    db.close();
  });
}

test("changes not yet backed up are not replaced when another computer takes over", () => {
  const { folder, computer } = world("unsaved");
  const laptop = computer("laptop");
  laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  const desk = computer("desk");
  desk.chooseFolder(folder);
  laptop.store!.add("contact", { name: "Priya Nair" });
  desk.continueHere();
  assert.equal(laptop.look(), "choose");
  assert.deepEqual(names(laptop), ["Ana Moreno", "Priya Nair"]);
});

test("a half-copied or damaged newest backup is refused and the last good one offered", () => {
  const { folder, computer, files, newest } = world("damaged");
  const laptop = computer("laptop");
  laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  const good = newest();
  laptop.store!.add("contact", { name: "Priya Nair" });
  laptop.backupNow();
  const latest = files().find((file) => file !== good)!;
  const bytes = readFileSync(join(folder, latest));
  const damaged = Buffer.from(bytes);
  damaged[damaged.length - 20] ^= 1;

  for (const broken of [bytes.subarray(0, bytes.length - 100), bytes.subarray(0, 40), damaged]) {
    writeFileSync(join(folder, latest), broken);
    const desk = computer(`desk-${broken.length}-${broken === damaged}`);
    desk.chooseFolder(folder);
    assert.equal(desk.look(), "unreadable");
    assert.equal(desk.view().lastGood?.file, good);
    assert.deepEqual(names(desk), []);
    assert.throws(() => desk.continueWith(latest), /incomplete or damaged/);
    desk.close();
  }

  writeFileSync(join(folder, latest), bytes.subarray(0, bytes.length - 100));
  const desk = computer("desk");
  desk.chooseFolder(folder);
  desk.continueWith(good);
  assert.equal(desk.look(), "active");
  assert.deepEqual(names(desk), ["Ana Moreno"]);
  // The cloud finishes copying: that version is asked about, not dropped.
  writeFileSync(join(folder, latest), bytes);
  assert.equal(desk.look(), "choose");
});

for (const newestIs of ["whole", "half-copied"]) {
  test(`a deleted contact does not return from an older backup, with the newer one ${newestIs}`, () => {
    const { folder, clock, computer, files, newest } = world(`deleted ${newestIs}`);
    const laptop = computer("laptop");
    const ana = laptop.store!.add("contact", { name: "Ana Moreno" });
    laptop.store!.add("contact", { name: "Priya Nair" });
    laptop.chooseFolder(folder);
    const older = newest();
    clock.time += DAY;
    laptop.store!.remove(ana);
    laptop.backupNow();
    const latest = files().find((file) => file !== older)!;
    assert.deepEqual(header(join(folder, latest)).deleted, [ana]);
    let restoring = laptop;
    if (newestIs === "half-copied") {
      const bytes = readFileSync(join(folder, latest));
      writeFileSync(join(folder, latest), bytes.subarray(0, bytes.length - 100));
      restoring = computer("new laptop");
      restoring.chooseFolder(folder);
    }
    restoring.continueWith(older);
    assert.deepEqual(names(restoring), ["Priya Nair"]);
  });
}

test("a locked backup cannot be read without the password, and older ones get locked too", () => {
  const { folder, clock, computer, files, newest } = world("locked");
  const laptop = computer("laptop");
  laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  const desk = computer("desk");
  desk.chooseFolder(folder);
  clock.time += DAY;
  laptop.setPassword("correct horse battery");

  assert.equal(files().length, 2);
  for (const file of files()) {
    assert.ok(header(join(folder, file)).lock, `${file} is not locked`);
    assert.throws(() => readBackup(join(folder, file), null), WrongPasswordError);
    assert.ok(!readFileSync(join(folder, file)).includes("Ana Moreno"));
  }
  assert.equal(desk.look(), "locked");
  assert.throws(() => desk.store!.add("contact", { name: "Priya Nair" }), LookingOnlyError);
  assert.throws(() => desk.unlock("wrong horse battery"), WrongPasswordError);
  desk.unlock("correct horse battery");
  desk.continueHere();
  assert.deepEqual(names(desk), ["Ana Moreno"]);
  assert.ok(header(join(folder, newest())).lock, "the second computer wrote an unlocked backup");

  const thief = computer("thief");
  thief.chooseFolder(folder);
  assert.equal(thief.look(), "locked");
  assert.deepEqual(names(thief), []);
});

test("a locked backup whose header was rewritten is refused", () => {
  const { root } = world("header");
  const path = join(root, "locked.plystbackup");
  const lock = deriveLock("correct horse battery");
  writeBackup(path, Buffer.from("data"), {
    schema: 1, ancestors: [], computer: { id: "1", name: "laptop" }, created: "2026-12-01T09:00:00.000Z", deleted: [], kept: {},
  }, lock);
  // Another computer name, with the header's checksum made to fit again.
  const bytes = readFileSync(path);
  const end = 17 + bytes.readUInt32BE(13);
  const text = Buffer.from(bytes.subarray(17, end).toString().replace("laptop", "stolen"));
  writeFileSync(path, Buffer.concat([bytes.subarray(0, 17), text, createHash("sha256").update(text).digest(), bytes.subarray(end + 32)]));
  assert.throws(() => readBackup(path, lock), WrongPasswordError);
});

test("a backup from a newer plyst is refused, and nothing in the folder changes", () => {
  const { folder, computer, newest } = world("newer");
  const laptop = computer("laptop");
  laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  const { header: made, data } = readBackup(join(folder, newest()), null);
  writeBackup(join(folder, "plyst-99999999-000000-newer.plystbackup"), data, { ...made, id: "from-a-newer-plyst", schema: 2, ancestors: [made.id] }, null);
  const digest = () => readdirSync(folder).sort().map((file) => `${file} ${readFileSync(join(folder, file)).toString("base64")}`);
  const before = digest();
  laptop.store!.lookingOnly = false;
  assert.equal(laptop.look(), "update");
  assert.throws(() => laptop.backupNow());
  assert.throws(() => laptop.continueWith(newest()), { message: en["error.updateFirst"] });
  laptop.backupIfChanged();
  assert.deepEqual(digest(), before);
});

test("a damaged data file is set aside, and the newest backup is loaded", () => {
  const { root, folder, computer } = world("disk");
  const laptop = computer("laptop");
  laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  laptop.close();
  writeFileSync(join(root, "laptop", "plyst.db"), "not a database any more");
  const again = computer("laptop");
  assert.equal(again.look(), "damaged-data");
  again.setAside();
  assert.equal(again.look(), "active");
  assert.deepEqual(names(again), ["Ana Moreno"]);
  assert.equal(readdirSync(join(root, "laptop")).filter((file) => file.startsWith("damaged-")).length, 1);
});

test("one backup stays for each of the last 7 days and of the last 4 weeks", () => {
  const { folder, clock, computer, files } = world("kept-days");
  const laptop = computer("laptop");
  const id = laptop.store!.add("contact", { name: "Ana Moreno" });
  // Noon on every day from 1 November to 24 December 2026.
  for (let day = Date.parse("2026-11-01T12:00:00Z"); day <= Date.parse("2026-12-24T12:00:00Z"); day += DAY) {
    clock.time = day;
    laptop.store!.set(id, { seen: new Date(day).toISOString() });
    if (files().length === 0) laptop.chooseFolder(folder);
    else laptop.backupNow();
  }
  assert.deepEqual(files().map((file) => file.slice(6, 14)), [
    "20261129", "20261206", "20261213", "20261218", "20261219", "20261220", "20261221", "20261222", "20261223", "20261224",
  ]);
});

test("a change is backed up at most once an hour, and at once when plyst closes", () => {
  const { folder, clock, computer, files } = world("hourly");
  const laptop = computer("laptop");
  const id = laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  laptop.store!.set(id, { role: "Recruiter" });
  clock.time += 59 * 60_000;
  laptop.backupIfDue();
  assert.equal(files().length, 1);
  clock.time += 60_000;
  laptop.backupIfDue();
  assert.equal(files().length, 2);
  assert.equal(laptop.view().lastBackup?.slice(0, 13), "2026-12-01T10");
  laptop.store!.set(id, { role: "Head of talent" });
  laptop.backupIfChanged();
  // Of one day, the newest and its forerunner stay.
  assert.equal(files().length, 2);
  laptop.close();
  const desk = computer("desk");
  desk.chooseFolder(folder);
  assert.equal(desk.store!.get(id)!.fields.role, "Head of talent");
});

test("a folder on another drive is a backup folder, and one inside plyst's own data is not", { skip: process.platform !== "win32" }, (t) => {
  const { root, computer } = world("other-drive");
  const stick = join(root, "stick");
  mkdirSync(stick);
  // A drive letter of its own for a folder, which Windows gives without administrator rights.
  const letter = [..."ZYXWVUTSRQ"].find((candidate) => !existsSync(`${candidate}:\\`))!;
  execFileSync("subst", [`${letter}:`, stick]);
  t.after(() => execFileSync("subst", [`${letter}:`, "/D"]));
  const laptop = computer("laptop");
  laptop.store!.add("contact", { name: "Ana Moreno" });
  assert.throws(() => laptop.chooseFolder(join(root, "laptop")), /outside plyst's own data folder/);
  assert.throws(() => laptop.chooseFolder(join(root, "laptop", "backups")), /outside plyst's own data folder/);
  laptop.chooseFolder(`${letter}:\\plyst backups`);
  assert.equal(readdirSync(join(stick, "plyst backups")).length, 1);
});

for (const last of ["finished", "stopped before it was noted"]) {
  test(`an emptied data file never takes an earlier backup for its own, the last one ${last}`, () => {
    const { root, folder, computer } = world(`emptied ${last}`);
    const data = join(root, "laptop", "plyst.db");
    const setup = computer("laptop");
    setup.store!.add("contact", { name: "Ana Moreno" });
    setup.chooseFolder(folder);
    if (last !== "finished") {
      stopBeforeNoting(setup, data);
      assert.equal(setup.look(), "active");
    }
    setup.close();
    writeFileSync(data, "not a database any more");
    renameSync(folder, `${folder} away`);
    const laptop = computer("laptop");
    laptop.setAside();
    laptop.store!.add("contact", { name: "Priya Nair" });
    renameSync(`${folder} away`, folder);
    assert.equal(laptop.look(), "choose");
    assert.deepEqual(names(laptop), ["Priya Nair"]);
  });
}

for (const picks of ["this computer", "the other version"]) {
  test(`a deletion on the side that was not picked does not happen, ${picks} picked`, () => {
    const { root, folder, computer, newest } = world(`losing ${picks}`);
    const laptop = computer("laptop");
    const ana = laptop.store!.add("contact", { name: "Ana Moreno" });
    laptop.chooseFolder(folder);
    const desk = computer("desk");
    desk.chooseFolder(folder);
    // The laptop's next backup reaches the folder late.
    if (picks === "the other version") laptop.store!.add("contact", { name: "Priya Nair" });
    else laptop.store!.remove(ana);
    laptop.backupNow();
    const late = newest();
    renameSync(join(folder, late), join(root, late));
    desk.continueHere();
    if (picks === "the other version") desk.store!.remove(ana);
    else desk.store!.add("contact", { name: "Priya Nair" });
    desk.backupNow();
    renameSync(join(root, late), join(folder, late));
    assert.equal(desk.look(), "choose");

    if (picks === "this computer") desk.keepThisComputer();
    else desk.continueWith(late);

    for (const session of [desk, laptop]) {
      session.look();
      assert.deepEqual(names(session), ["Ana Moreno", "Priya Nair"]);
    }
  });
}

test("a version that was not picked is opened as it was, with what the picked one deleted", () => {
  const { root, folder, computer, newest } = world("as-it-was");
  const laptop = computer("laptop");
  const ana = laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  const desk = computer("desk");
  desk.chooseFolder(folder);
  laptop.store!.add("contact", { name: "Priya Nair" });
  laptop.backupNow();
  const late = newest();
  renameSync(join(folder, late), join(root, late));
  desk.continueHere();
  desk.store!.remove(ana);
  desk.backupNow();
  renameSync(join(root, late), join(folder, late));
  desk.keepThisComputer();
  assert.deepEqual(names(desk), []);
  desk.continueWith(late);
  assert.deepEqual(names(desk), ["Ana Moreno", "Priya Nair"]);
  // Picked after all, and she is deleted once more: that one is newer than the pick.
  desk.store!.remove(ana);
  desk.backupNow();
  desk.continueWith(late);
  assert.deepEqual(names(desk), ["Priya Nair"]);
});

test("a contact deleted after a version was passed over stays deleted when that version is opened", () => {
  const { root, folder, computer, newest } = world("deleted-after-pick");
  const laptop = computer("laptop");
  const ana = laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  const desk = computer("desk");
  desk.chooseFolder(folder);
  laptop.store!.add("contact", { name: "Priya Nair" });
  laptop.backupNow();
  const late = newest();
  renameSync(join(folder, late), join(root, late));
  desk.continueHere();
  desk.store!.add("contact", { name: "Tom Baker" });
  desk.backupNow();
  renameSync(join(root, late), join(folder, late));
  desk.keepThisComputer();
  desk.store!.remove(ana);
  desk.backupNow();
  desk.continueWith(late);
  assert.deepEqual(names(desk), ["Priya Nair"]);
});

test("an older backup opened after a choice loses nothing that only the side not picked had deleted", () => {
  const { root, folder, clock, computer, files, newest } = world("older-after-pick");
  const laptop = computer("laptop");
  const ana = laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  const base = files()[0];
  const desk = computer("desk");
  desk.chooseFolder(folder);
  clock.time += DAY;
  laptop.store!.add("contact", { name: "Priya Nair" });
  laptop.backupNow();
  const late = newest();
  renameSync(join(folder, late), join(root, late));
  desk.continueHere();
  desk.store!.remove(ana);
  desk.backupNow();
  desk.store!.add("contact", { name: "Tom Baker" });
  desk.backupNow();
  renameSync(join(root, late), join(folder, late));
  laptop.keepThisComputer();
  laptop.continueWith(base);
  assert.deepEqual(names(laptop), ["Ana Moreno"]);
});

test("a contact brought back by a later choice and deleted again does not return from an earlier version", () => {
  const { root, folder, computer, newest } = world("stale-note");
  const laptop = computer("laptop");
  const ana = laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  const desk = computer("desk");
  desk.chooseFolder(folder);
  const hide = (file: string) => renameSync(join(folder, file), join(root, file));
  const show = (file: string) => renameSync(join(root, file), join(folder, file));
  laptop.store!.add("contact", { name: "Priya Nair" });
  laptop.backupNow();
  const first = newest();
  hide(first);
  desk.continueHere();
  desk.store!.remove(ana);
  desk.backupNow();
  show(first);
  desk.keepThisComputer();
  // The laptop goes on before the desk computer's work and choice have reached it.
  const theirs = readdirSync(folder).filter((file) => header(join(folder, file)).computer.name === "desk");
  theirs.forEach(hide);
  laptop.store!.add("contact", { name: "Tom Baker" });
  laptop.backupNow();
  const second = newest();
  theirs.forEach(show);
  desk.continueWith(second);
  assert.deepEqual(names(desk), ["Ana Moreno", "Priya Nair", "Tom Baker"]);
  desk.store!.remove(ana);
  desk.backupNow();
  desk.continueWith(first);
  assert.deepEqual(names(desk), ["Priya Nair"]);
});

for (const pick of ["keeping this computer's version", "going back to an older backup"]) {
  test(`a version another computer had passed over stays until deleted, after ${pick}`, () => {
    const { root, folder, clock, computer, files, newest } = world(`third version, ${pick}`);
    const laptop = computer("laptop");
    const ana = laptop.store!.add("contact", { name: "Ana Moreno" });
    laptop.chooseFolder(folder);
    const base = files()[0];
    const spare = computer("spare");
    spare.chooseFolder(folder);
    const desk = computer("desk");
    desk.chooseFolder(folder);
    clock.time += DAY;
    spare.continueHere();
    spare.store!.add("contact", { name: "Tom Baker" });
    spare.backupNow();
    const third = newest();
    renameSync(join(folder, third), join(root, third));
    desk.look();
    desk.continueHere();
    desk.store!.add("contact", { name: "Priya Nair" });
    desk.backupNow();
    renameSync(join(root, third), join(folder, third));
    desk.keepThisComputer();
    const theirs = newest();
    laptop.store!.set(ana, { role: "Recruiter" });
    if (pick === "keeping this computer's version") laptop.keepThisComputer();
    else laptop.continueWith(base);
    laptop.deleteKept(theirs);
    clock.time += 35 * DAY;
    for (const role of ["Head of talent", "Hiring manager"]) {
      laptop.store!.set(ana, { role });
      laptop.backupNow();
    }
    assert.equal(laptop.view().backups.find((backup) => backup.file === third)?.kept, true);
  });
}

test("an older backup of this data that another computer passed over keeps the deletions made since", () => {
  const { root, folder, computer, newest } = world("own-older");
  const laptop = computer("laptop");
  const ana = laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  const desk = computer("desk");
  desk.chooseFolder(folder);
  laptop.store!.add("contact", { name: "Priya Nair" });
  laptop.backupNow();
  const older = newest();
  renameSync(join(folder, older), join(root, older));
  desk.continueHere();
  desk.store!.add("contact", { name: "Tom Baker" });
  desk.backupNow();
  renameSync(join(root, older), join(folder, older));
  desk.keepThisComputer();
  // The laptop goes on from that backup before the desk computer's work has reached it.
  const theirs = readdirSync(folder).filter((file) => header(join(folder, file)).computer.name === "desk");
  for (const file of theirs) renameSync(join(folder, file), join(root, file));
  laptop.store!.remove(ana);
  laptop.backupNow();
  for (const file of theirs) renameSync(join(root, file), join(folder, file));
  laptop.keepThisComputer();
  laptop.continueWith(older);
  assert.deepEqual(names(laptop), ["Priya Nair"]);
});

test("a file passed over while it was still copying counts again once whole, at the same size", () => {
  const { folder, computer, files, newest } = world("full-size");
  const laptop = computer("laptop");
  laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  const good = newest();
  laptop.store!.add("contact", { name: "Priya Nair" });
  laptop.backupNow();
  const latest = files().find((file) => file !== good)!;
  const bytes = readFileSync(join(folder, latest));
  // A sync program that makes the file at its full size and fills it afterwards.
  const unfilled = Buffer.from(bytes);
  unfilled.fill(0, unfilled.length - 40);
  writeFileSync(join(folder, latest), unfilled);
  const desk = computer("desk");
  desk.chooseFolder(folder);
  desk.continueWith(good);
  assert.equal(desk.look(), "active");
  writeFileSync(join(folder, latest), bytes);
  assert.equal(desk.look(), "choose");
});

test("a backup passed over while it could not be read is never pruned", () => {
  const { folder, computer, files, newest } = world("passed-over");
  const laptop = computer("laptop");
  const ana = laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  const good = newest();
  laptop.store!.add("contact", { name: "Priya Nair" });
  laptop.backupNow();
  const latest = files().find((file) => file !== good)!;
  const unfilled = readFileSync(join(folder, latest));
  unfilled.fill(0, unfilled.length - 40);
  writeFileSync(join(folder, latest), unfilled);
  const desk = computer("desk");
  desk.chooseFolder(folder);
  desk.continueWith(good);
  for (const role of ["Recruiter", "Head of talent"]) {
    desk.store!.set(ana, { role });
    desk.backupNow();
  }
  assert.ok(files().includes(latest));
});

test("a backup folder that cannot be listed counts as out of reach, and another can be picked", () => {
  const { root, folder, computer } = world("unlistable");
  const laptop = computer("laptop");
  laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  renameSync(folder, `${folder} away`);
  // Something is there under that name, and listing it fails.
  writeFileSync(folder, "");
  assert.equal(laptop.view().folderMissing, true);
  laptop.store!.add("contact", { name: "Priya Nair" });
  laptop.backupIfChanged();
  laptop.chooseFolder(join(root, "another"));
  assert.equal(readdirSync(join(root, "another")).length, 1);
});

test("a data file that cannot be opened right after a backup was loaded is opened at the next look", (t) => {
  const { root, folder, computer } = world("reopen");
  const laptop = computer("laptop");
  laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  const desk = computer("desk");
  const open = Store.open;
  let held = true;
  // Another program takes hold of the data file just as it was swapped in.
  t.mock.method(Store, "open", (path: string, writer: string) => {
    if (held && path === join(root, "desk", "plyst.db") && existsSync(path) && readFileSync(path).length > 0) {
      held = false;
      throw new Error("database is locked");
    }
    return open.call(Store, path, writer);
  });
  assert.throws(() => desk.chooseFolder(folder), /cannot be opened right now/);
  assert.equal(desk.look(), "looking");
  assert.deepEqual(names(desk), ["Ana Moreno"]);
});

test("past a damaged newest backup, this computer keeps what it did since the one it grew from", () => {
  const { folder, clock, computer, newest } = world("keeps-recent");
  const laptop = computer("laptop");
  laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  const own = newest();
  const { header: made, data } = readBackup(join(folder, own), null);
  const theirs = join(folder, "plyst-99999999-000000-desk.plystbackup");
  writeBackup(theirs, data, {
    ...made, id: "from-the-desk", ancestors: [made.id], computer: { id: "desk", name: "desk" }, created: new Date(clock.time + DAY).toISOString(),
  }, null);
  writeFileSync(theirs, readFileSync(theirs).subarray(0, -100));
  laptop.store!.add("contact", { name: "Priya Nair" });
  assert.equal(laptop.look(), "unreadable");
  assert.equal(laptop.view().lastGood?.file, own);
  laptop.continueWith(own);
  assert.equal(laptop.look(), "active");
  assert.deepEqual(names(laptop), ["Ana Moreno", "Priya Nair"]);
  const desk = computer("desk");
  desk.chooseFolder(folder);
  desk.continueWith(desk.view().lastGood!.file);
  assert.deepEqual(names(desk), ["Ana Moreno", "Priya Nair"]);
});

test("after the lock is turned off and on again, every backup opens with the new password", () => {
  const { folder, computer, files, newest } = world("on-off-on");
  const laptop = computer("laptop");
  laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  laptop.setPassword("correct horse battery");
  const older = files()[0];
  const asItWas = readFileSync(join(folder, older));
  laptop.setPassword(null);
  laptop.setPassword("staple battery horse");
  const salt = header(join(folder, newest())).lock!.salt;
  assert.deepEqual(files().map((file) => header(join(folder, file)).lock?.salt), files().map(() => salt));
  // A sync program brings an old copy back, still locked with the first password.
  writeFileSync(join(folder, older), asItWas);
  laptop.continueWith(older);
  assert.equal(header(join(folder, newest())).lock?.salt, salt);
});

test("two computers that each set a password before the folder caught up can both be read", () => {
  const { root, folder, computer, files, newest } = world("two-passwords");
  const laptop = computer("laptop");
  laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  const desk = computer("desk");
  desk.chooseFolder(folder);
  desk.continueHere();
  const late = newest();
  renameSync(join(folder, late), join(root, late));
  // The laptop has not seen that the desk computer took over.
  laptop.store!.lookingOnly = false;
  laptop.setPassword("correct horse battery");
  const away = join(root, "laptop's files");
  renameSync(folder, away);
  mkdirSync(folder);
  renameSync(join(root, late), join(folder, late));
  desk.setPassword("staple battery horse");
  const salt = header(join(folder, newest())).lock!.salt;
  for (const file of readdirSync(away)) {
    if (!existsSync(join(folder, file))) renameSync(join(away, file), join(folder, file));
  }

  assert.equal(laptop.look(), "locked");
  laptop.unlock("staple battery horse");
  assert.equal(laptop.look(), "choose");
  const theirs = laptop.view().choices.find((choice) => choice.computer === "desk")!;
  laptop.continueWith(theirs.file);
  assert.equal(laptop.look(), "active");
  assert.equal(header(join(folder, newest())).lock?.salt, salt);
  assert.ok(files().length > 1);
});

test("a file that cannot be rewritten leaves the others locked, and is named", () => {
  const { folder, clock, computer, files } = world("held-file");
  const laptop = computer("laptop");
  laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  const held = files()[0];
  clock.time += DAY;
  laptop.backupNow();
  // Where the rewritten file would be made, something is in the way.
  mkdirSync(join(folder, `${held}.partial`));
  laptop.setPassword("correct horse battery");
  assert.deepEqual(laptop.view().notLocked, [held]);
  for (const file of files()) assert.equal(header(join(folder, file)).lock === null, file === held, file);
});

test("a backup key the system can no longer open is asked for again", () => {
  const { root, folder, computer, files } = world("lost-key");
  const setup = computer("laptop");
  setup.store!.add("contact", { name: "Ana Moreno" });
  setup.chooseFolder(folder);
  setup.setPassword("correct horse battery");
  setup.close();
  const device = JSON.parse(readFileSync(join(root, "laptop", "this-computer.json"), "utf8")) as { lock: string; keys: Record<string, string> };
  // The system's storage refuses what another account or computer protected.
  const moved: Vault = {
    protect: vault.protect,
    reveal: (text) => {
      if (text === device.keys[device.lock]) throw new Error("Error while decrypting the ciphertext");
      return vault.reveal(text);
    },
  };
  const laptop = new Session({ dataDir: join(root, "laptop"), computerName: "laptop", vault: moved });
  open.push(laptop);
  assert.equal(laptop.look(), "locked");
  const count = files().length;
  assert.throws(() => laptop.backupNow());
  assert.equal(files().length, count);
});

test("a backup that cannot be read at the moment is not called damaged", () => {
  const { folder } = world("unread");
  const path = join(folder, "plyst-held.plystbackup");
  mkdirSync(path);
  assert.throws(() => isWhole(path), { code: "EISDIR" });
});

test("a leftover that cannot be removed does not fail a backup", () => {
  const { folder, computer, files } = world("stuck-leftover");
  const laptop = computer("laptop");
  laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  const stuck = join(folder, "plyst-old.plystbackup.partial");
  mkdirSync(stuck);
  utimesSync(stuck, new Date("2026-11-01"), new Date("2026-11-01"));
  laptop.backupNow();
  assert.equal(files().filter((file) => file !== "plyst-old.plystbackup.partial").length, 2);
});

test("a wrong password changes nothing, not even a damaged data file", () => {
  const { root, folder, computer, newest } = world("wrong-password");
  const laptop = computer("laptop");
  laptop.store!.add("contact", { name: "Ana Moreno" });
  laptop.chooseFolder(folder);
  laptop.setPassword("correct horse battery");
  mkdirSync(join(root, "desk"));
  writeFileSync(join(root, "desk", "plyst.db"), "not a database any more");
  const desk = computer("desk");
  desk.chooseFolder(folder);
  assert.throws(() => desk.continueWith(newest(), "wrong horse battery"), WrongPasswordError);
  assert.equal(desk.look(), "damaged-data");
  desk.continueWith(newest(), "correct horse battery");
  assert.deepEqual(names(desk), ["Ana Moreno"]);
});
