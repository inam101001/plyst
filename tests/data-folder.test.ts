// Intent (the ask for plyst's data file): it lives in the computer's local app folder, never in a
// folder that a cloud or a work network copies around.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { cloudFolders, localDataHome } from "../src/folders.ts";

test("Windows keeps the data in the local app folder", () => {
  const local = join("C:", "Users", "sam", "AppData", "Local");
  assert.equal(localDataHome("win32", local, false), join(local, "plyst"));
  assert.equal(localDataHome("win32", local, true), null);
  assert.equal(localDataHome("darwin", undefined, false), null);
});

// A OneDrive folder left behind by a removed OneDrive is copied nowhere, so a backup there would not
// survive a lost computer.
test("a left-over OneDrive folder is not offered", (context) => {
  const home = mkdtempSync(join(tmpdir(), "plyst-home-"));
  context.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { OneDrive: join(home, "OneDrive"), LOCALAPPDATA: join(home, "Local") };
  mkdirSync(env.OneDrive);
  assert.deepEqual(cloudFolders("win32", home, env).filter((place) => place.name === "OneDrive"), []);
  mkdirSync(join(env.LOCALAPPDATA, "Microsoft", "OneDrive"), { recursive: true });
  writeFileSync(join(env.LOCALAPPDATA, "Microsoft", "OneDrive", "OneDrive.exe"), "");
  assert.deepEqual(cloudFolders("win32", home, env).filter((place) => place.name === "OneDrive"), [
    { name: "OneDrive", path: join(env.OneDrive, "plyst backups") },
  ]);
});
