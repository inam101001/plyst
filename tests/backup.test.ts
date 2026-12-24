// Intent (the ask for plyst's backups): a backup taken during writing opens and matches; a
// half-copied or damaged one is refused and the last good one offered; two computers that both
// changed data never overwrite each other silently; a deleted contact does not return from an older
// backup; a locked backup cannot be read without the password; an older app refuses a newer backup.
// The backup rules settled for plyst: at most once an hour and when it closes; one kept for each of
// the last 7 days and the last 4 weeks.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { deriveLock, readBackup, WrongPasswordError, writeBackup } from "../src/data/backup-file.ts";
import { Session, type Vault } from "../src/data/session.ts";
import { LookingOnlyError } from "../src/data/store.ts";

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

const names = (session: Session) => session.store!.list("contact").map((item) => item.fields.name);
const header = (path: string) => {
  const bytes = readFileSync(path);
  return JSON.parse(bytes.subarray(17, 17 + bytes.readUInt32BE(13)).toString()) as { deleted: string[]; lock: unknown };
};

test("backups taken while another process saves open and match one moment", { timeout: 60_000 }, async () => {
  const { root, folder, computer, newest } = world("during");
  const laptop = computer("laptop");
  const id = laptop.store!.add("job", { title: "Backend developer, Utrecht", note: "" });
  laptop.chooseFolder(folder);
  const child = spawn(process.execPath, [join(import.meta.dirname, "save-forever.ts"), join(root, "laptop", "plyst.db"), id]);
  await new Promise((started) => child.stdout.once("data", started));
  let words = 0;
  try {
    for (let round = 0; round < 8; round++) {
      await new Promise((done) => setTimeout(done, 30));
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
      db.close();
    }
    assert.ok(words > 0);
  } finally {
    const closed = new Promise((done) => child.on("close", done));
    child.kill("SIGKILL");
    await closed;
    laptop.close();
  }
});

test("a kill during a backup leaves the computer active with its data", { timeout: 60_000 }, async () => {
  const { root, folder, computer } = world("killed-backup");
  const setup = computer("laptop");
  const id = setup.store!.add("job", { title: "Backend developer, Utrecht", note: "" });
  setup.chooseFolder(folder);
  setup.close();
  for (let round = 0; round < 8; round++) {
    const child = spawn(process.execPath, [join(import.meta.dirname, "save-forever.ts"), join(root, "laptop"), id, "backup"]);
    const closed = new Promise((done) => child.on("close", done));
    await new Promise((started) => child.stdout.once("data", started));
    await new Promise((done) => setTimeout(done, Math.random() * 80));
    child.kill("SIGKILL");
    await closed;
    const laptop = computer("laptop");
    assert.equal(laptop.look(), "active", `round ${round}`);
    assert.ok(String(laptop.store!.get(id)!.fields.note).startsWith("word1"));
    laptop.close();
  }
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
    schema: 1, ancestors: [], computer: { id: "1", name: "laptop" }, created: "2026-12-01T09:00:00.000Z", deleted: [], kept: [],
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
  assert.throws(() => laptop.continueWith(newest()), /Update plyst/);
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
