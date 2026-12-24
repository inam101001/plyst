// Intent (the ask for plyst's first build): every file copied from the window plyst borrows
// from keeps its copyright line, and that project's name appears nowhere else.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const notice = readFileSync("NOTICE", "utf8");
// The name is read from the notice, so this file does not spell it either.
const holder = /Copyright \(c\) \d{4} ((\w+) Labs, Inc\.)/.exec(notice);

test("the notice carries the copyright line and permission text", () => {
  assert.ok(holder, "NOTICE has no copyright line");
  assert.match(notice.replace(/\s+/g, " "), /The above copyright notice and this permission notice shall be included/);
});

test("the borrowed project's name appears only in copyright lines and the notice", () => {
  assert.ok(holder);
  const name = new RegExp(holder[2], "i");
  const tracked = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" })
    .split("\0").filter((path) => path && path !== "NOTICE");
  const found = tracked.flatMap((path) =>
    [path, ...readFileSync(path, "utf8").split("\n")]
      .filter((line) => name.test(line) && !line.includes(holder[0]))
      .map((line) => `${path}: ${line.trim()}`));
  assert.deepEqual(found, []);
});
