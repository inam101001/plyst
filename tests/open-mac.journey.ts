// Intent (the ask for plyst's first build): one universal .dmg that opens on Intel and Apple
// processors. Run on a Mac after `npm run dist:mac`, or on a downloaded installer in release/.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { mark, openAndCheck } from "./installed-app.ts";

test("the disk image opens and plyst starts from a copy", { timeout: 180_000 }, async () => {
  const images = readdirSync("release").filter((name) => name.endsWith(".dmg"));
  assert.equal(images.length, 1, `expected one disk image, found ${images.join(", ")}`);
  assert.match(images[0], mark ? new RegExp(`^plyst-[0-9.]+-${mark}-mac-universal\\.dmg$`) : /^plyst-mac-universal\.dmg$/);

  const work = mkdtempSync(join(tmpdir(), "plyst-"));
  const mounted = join(work, "mounted");
  try {
    execFileSync("hdiutil", ["attach", join("release", images[0]), "-nobrowse", "-readonly", "-mountpoint", mounted]);
    try {
      execFileSync("ditto", [join(mounted, "plyst.app"), join(work, "plyst.app")]);
    } finally {
      execFileSync("hdiutil", ["detach", mounted]);
    }
    const bundle = join(work, "plyst.app", "Contents");
    const program = join(bundle, "MacOS", "plyst");
    const processors = execFileSync("lipo", ["-archs", program], { encoding: "utf8" }).trim().split(/\s+/).sort();
    assert.deepEqual(processors, ["arm64", "x86_64"]);
    execFileSync("codesign", ["--verify", "--deep", "--strict", join(work, "plyst.app")]);
    for (const file of ["LICENSE", "NOTICE", "LICENSE.electron.txt", "LICENSES.chromium.html"]) assert.ok(existsSync(join(bundle, "Resources", file)), `missing ${file}`);
    await openAndCheck(program);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
