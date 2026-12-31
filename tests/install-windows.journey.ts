// Intent (the ask for plyst's first build): "on Windows 11 the installer installs, opens and
// uninstalls without administrator rights". Run after `npm run dist:win`.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { mark, openAndCheck } from "./installed-app.ts";

const folder = join(process.env.LOCALAPPDATA ?? "", "Programs", "plyst");
const program = join(folder, "plyst.exe");
const uninstaller = join(folder, "Uninstall plyst.exe");
const shortcut = join(process.env.APPDATA ?? "", "Microsoft", "Windows", "Start Menu", "Programs", "plyst.lnk");
const updaterCopy = join(process.env.LOCALAPPDATA ?? "", "plyst-updater");
// Windows says where the desktop is; a cloud folder can move it.
const desktopShortcut = join(
  execFileSync("powershell", ["-NoProfile", "-Command", "[Environment]::GetFolderPath('Desktop')"], { encoding: "utf8" }).trim(),
  "plyst.lnk",
);
const registered = (hive: string) =>
  spawnSync("reg", ["query", `${hive}\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall`, "/s", "/f", "plyst", "/d"]).status === 0;

// Run from PowerShell 7, as CI does, its module path breaks the installer's look for a running plyst:
// it then ends every plyst.exe, the one the backups journey runs beside this included.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== "psmodulepath"));

test("install, open and uninstall for one person", { timeout: 180_000 }, async () => {
  // Never touch a plyst somebody already has: this test ends by uninstalling.
  assert.ok(!existsSync(folder) && !registered("HKCU"), "plyst is already installed here");
  const installers = readdirSync("release").filter((name) => name.endsWith(".exe"));
  assert.equal(installers.length, 1, `expected one installer, found ${installers.join(", ")}`);
  assert.match(installers[0], mark ? new RegExp(`^plyst-[0-9.]+-${mark}-windows-x64\\.exe$`) : /^plyst-windows-x64\.exe$/);

  execFileSync(resolve("release", installers[0]), ["/S"], { env });
  try {
    for (const path of [program, uninstaller, shortcut, desktopShortcut]) assert.ok(existsSync(path), `missing ${path}`);
    for (const file of ["resources/LICENSE", "resources/NOTICE", "LICENSE.electron.txt", "LICENSES.chromium.html"]) {
      assert.ok(existsSync(join(folder, file)), `missing ${file}`);
    }
    assert.ok(registered("HKCU"), "not listed for this person");
    assert.ok(!registered("HKLM"), "listed for the whole computer");
    await openAndCheck(program);
  } finally {
    execFileSync(uninstaller, ["/S"], { env });
  }
  // The uninstaller hands over to a copy of itself and returns at once, so wait for its work.
  const left = () => [folder, shortcut, desktopShortcut, updaterCopy].filter(existsSync).concat(registered("HKCU") ? ["registry entry"] : []);
  for (const end = Date.now() + 60_000; left().length > 0 && Date.now() < end; ) await pause(250);
  assert.deepEqual(left(), []);
});
