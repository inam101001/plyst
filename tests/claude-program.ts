// Compiles the claude.exe that runs claude-stand-in.ts, for the journeys in which plyst starts Claude
// Code. Windows only: the launcher is built with the compiler that comes with Windows.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before } from "node:test";

export const windowsOnly = { skip: process.platform !== "win32" && "the stand-in program is compiled for Windows" };
const bin = mkdtempSync(join(tmpdir(), "plyst-claude-"));
after(() => rmSync(bin, { recursive: true, force: true, maxRetries: 5 }));

// The launcher hands its arguments on as they came, so none is quoted a second time.
const LAUNCHER = `using System; using System.Diagnostics;
class Launcher { static int Main() {
  string line = Environment.CommandLine;
  int end = line.StartsWith("\\"") ? line.IndexOf('"', 1) + 1 : line.IndexOf(' ');
  var start = new ProcessStartInfo(Environment.GetEnvironmentVariable("PLYST_STAND_NODE"),
    "\\"" + Environment.GetEnvironmentVariable("PLYST_STAND_SCRIPT") + "\\" " + line.Substring(end)) { UseShellExecute = false };
  var child = Process.Start(start); child.WaitForExit(); return child.ExitCode;
} }`;

before(() => {
  if (process.platform !== "win32") return;
  writeFileSync(join(bin, "claude.cs"), LAUNCHER);
  const compiler = join(process.env.WINDIR!, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  execFileSync(compiler, ["/nologo", `/out:${join(bin, "claude.exe")}`, join(bin, "claude.cs")]);
});

/** An environment in which nothing of the computer's own is found: only the stand-in, scripted by the files in `folder`. */
export function claudeOnly(folder: string): Record<string, string> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== "PATH")) as Record<string, string>;
  return {
    ...env, PATH: bin, HOME: folder, USERPROFILE: folder, LOCALAPPDATA: folder,
    PLYST_STAND_NODE: process.execPath, PLYST_STAND_SCRIPT: join(import.meta.dirname, "claude-stand-in.ts"), PLYST_STAND_DIR: folder,
  };
}
