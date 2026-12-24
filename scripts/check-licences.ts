// Stops the build when a dependency's licence is missing or does not fit an AGPL-3.0 app.
// It reads package-lock.json, which lists the dependencies of every system, not only this one.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Anything not named here fails, so a new licence is added only after someone has read it.
const FITTING = new Set([
  "0BSD", "Apache-2.0", "BlueOak-1.0.0", "BSD-2-Clause", "BSD-3-Clause", "CC0-1.0", "ISC",
  "MIT", "MIT-0", "MPL-2.0", "OFL-1.1", "Python-2.0", "Unlicense", "WTFPL", "Zlib",
  "GPL-3.0-only", "GPL-3.0-or-later", "LGPL-2.1-or-later", "LGPL-3.0-only", "LGPL-3.0-or-later",
  "AGPL-3.0-only", "AGPL-3.0-or-later",
  // A combined licence is listed whole, so no unread term slips in beside a known name.
  "(MIT OR CC0-1.0)", "(WTFPL OR MIT)", "WTFPL OR ISC",
]);

// Refused by name, whatever licence they declare: the Claude Agent SDK is closed source
// and OpenAI's Sign in with ChatGPT DevKit is licensed for noncommercial use only.
const REFUSED = [/^@anthropic-ai\/claude-agent-sdk/, /^@siwc\//];

type Entry = { name?: string; license?: unknown; link?: boolean };

export function problems(lock: { packages: Record<string, Entry> }): string[] {
  const found: string[] = [];
  for (const [path, entry] of Object.entries(lock.packages)) {
    // "" is plyst itself; a link's target has its own entry.
    if (path === "" || entry.link) continue;
    const name = entry.name ?? path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
    if (REFUSED.some((pattern) => pattern.test(name))) found.push(`${name}: not allowed in plyst`);
    else if (typeof entry.license !== "string") found.push(`${name}: declares no licence`);
    else if (!FITTING.has(entry.license)) found.push(`${name}: licence "${entry.license}" is not on the allowed list`);
  }
  return found;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const lock = JSON.parse(readFileSync(join(import.meta.dirname, "..", "package-lock.json"), "utf8"));
  const found = problems(lock);
  if (found.length > 0) {
    console.error(`Dependency licences do not fit:\n${found.map((line) => `  ${line}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`Licences fit: ${Object.keys(lock.packages).length - 1} dependency entries checked.`);
}
