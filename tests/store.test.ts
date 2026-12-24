// Intent (the ask for plyst's data file): killing the app at any moment of a save loses at most the
// unsaved word; every record has a random id and every field a version; an older app refuses a
// newer file without harming it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { DamagedError, NewerError, Store } from "../src/data/store.ts";

const work = mkdtempSync(join(tmpdir(), "plyst-store-"));
after(() => rmSync(work, { recursive: true, force: true }));

test("a record has a random id and each field its own version", () => {
  const store = Store.open(join(work, "versions.db"), "laptop");
  const first = store.add("contact", { name: "Ana Moreno", role: "Recruiter" });
  const second = store.add("contact", { name: "Ana Moreno", role: "Recruiter" });
  assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(first, second);
  store.set(first, { role: "Head of talent" });
  assert.deepEqual(store.get(first)?.versions, { name: 1, role: 2 });
  store.add("job", { title: "Backend developer, Utrecht" });
  store.remove(second);
  assert.deepEqual(store.counts(), { contact: 1, job: 1 });
  store.close();
});

test("a kill at any moment of a save keeps every finished save and no half one", { timeout: 60_000 }, async () => {
  const path = join(work, "killed.db");
  const setup = Store.open(path, "laptop");
  const id = setup.add("job", { title: "Backend developer, Utrecht", note: "" });
  setup.close();
  for (let round = 0; round < 12; round++) {
    const child = spawn(process.execPath, [join(import.meta.dirname, "save-forever.ts"), path, id], { stdio: ["ignore", "pipe", "inherit"] });
    let output = "";
    const closed = new Promise((done) => child.on("close", done));
    await new Promise<void>((started) => child.stdout.on("data", (chunk) => {
      output += chunk;
      started();
    }));
    await new Promise((done) => setTimeout(done, Math.random() * 60));
    child.kill("SIGKILL");
    await closed;
    const finished = Number(output.trim().split("\n").at(-1));
    const store = Store.open(path, "laptop");
    const typed = String(store.get(id)?.fields.note).split(" ").length;
    // The last save may have finished before the kill stopped its report.
    assert.ok(typed === finished || typed === finished + 1, `round ${round}: ${finished} saves finished, ${typed} words kept`);
    assert.ok(store.list("interview").every((item) => item.fields.title === `Interview ${String(item.fields.after)}`));
    store.close();
    const check = new DatabaseSync(path, { readOnly: true });
    assert.equal(check.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
    check.close();
  }
});

test("a data file from a newer plyst is refused and left as it was", () => {
  const path = join(work, "newer.db");
  const store = Store.open(path, "laptop");
  store.add("contact", { name: "Ana Moreno" });
  store.close();
  const newer = new DatabaseSync(path);
  newer.exec("PRAGMA user_version = 2");
  newer.close();
  const digest = () => createHash("sha256").update(readFileSync(path)).digest("hex");
  const before = digest();
  assert.throws(() => Store.open(path, "laptop"), NewerError);
  assert.equal(digest(), before);
});

test("a data file another program holds is not called damaged", () => {
  const path = join(work, "held.db");
  const store = Store.open(path, "laptop");
  store.add("contact", { name: "Ana Moreno" });
  store.close();
  const other = new DatabaseSync(path);
  other.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; UPDATE meta SET value = value");
  try {
    assert.throws(() => Store.open(path, "laptop"), (error) => !(error instanceof DamagedError) && /locked/.test(String(error)));
  } finally {
    other.exec("ROLLBACK");
    other.close();
  }
});
