// Intent: The approved plan permits one fixed Agent SDK version and leaves its bundled Claude Code binaries out of plyst.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { problems } from "../scripts/check-licences.ts";
import pruneClaudeAgentBinaries from "../scripts/prune-claude-agent-binaries.cjs";

const root = join(import.meta.dirname, "..");
const packageJson = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
const sdkName = "@anthropic-ai/claude-agent-sdk";
const sdkVersion = "0.3.234";
const sdkEntry = lock.packages[`node_modules/${sdkName}`];
const sdkPackage = JSON.parse(readFileSync(join(root, "node_modules", sdkName, "package.json"), "utf8"));
const binaryNames = Object.keys(sdkPackage.optionalDependencies);
const binaryFolders = binaryNames.map((name: string) => name.split("/")[1]);

test("the SDK exception and its optional package entries are pinned to 0.3.234", () => {
  assert.equal(packageJson.dependencies[sdkName], sdkVersion);
  assert.equal(sdkEntry.version, sdkVersion);
  const packages: Record<string, { name?: string; license?: unknown; link?: boolean; optional?: boolean; version?: string }> = {
    "": lock.packages[""],
    [`node_modules/${sdkName}`]: sdkEntry,
  };
  for (const name of binaryNames) {
    const entry = lock.packages[`node_modules/${name}`];
    assert.equal(entry.version, sdkVersion, name);
    assert.equal(entry.optional, true, name);
    assert.equal(existsSync(join(root, "node_modules", name)), false, `${name} must not ship`);
    packages[`node_modules/${name}`] = entry;
  }
  assert.deepEqual(problems({ packages }), []);
});

test("the postinstall cleanup removes only optional Claude SDK binaries", () => {
  const fixture = mkdtempSync(join(tmpdir(), "plyst-sdk-prune-"));
  try {
    const scope = join(fixture, "node_modules", "@anthropic-ai");
    mkdirSync(scope, { recursive: true });
    for (const name of [...binaryFolders, "claude-agent-sdk", "another-package"]) mkdirSync(join(scope, name));
    assert.equal(packageJson.scripts.postinstall, "node scripts/prune-claude-agent-binaries.cjs");
    pruneClaudeAgentBinaries(scope);

    assert.ok(binaryFolders.every((name: string) => !existsSync(join(scope, name))));
    assert.ok(existsSync(join(scope, "claude-agent-sdk")));
    assert.ok(existsSync(join(scope, "another-package")));
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});
