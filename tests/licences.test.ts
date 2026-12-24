// Intent (the ask for plyst's first build): "a build fails when a dependency has no open
// licence or one that does not fit, the Claude Agent SDK and OpenAI's DevKit included."
import assert from "node:assert/strict";
import { test } from "node:test";
import { problems } from "../scripts/check-licences.ts";

// Licence fields as the npm registry and the DevKit's own repository state them, read in December 2026.
const lock = (entries: Record<string, { license?: string; link?: boolean }>) => ({
  packages: { "": { license: "AGPL-3.0-only" }, ...entries },
});

test("open licences that fit pass", () => {
  assert.deepEqual(problems(lock({
    "node_modules/electron": { license: "MIT" },
    "node_modules/typescript": { license: "Apache-2.0" },
    "node_modules/type-fest": { license: "(MIT OR CC0-1.0)" },
    "node_modules/argparse": { license: "Python-2.0" },
    "node_modules/app/node_modules/sax": { license: "BlueOak-1.0.0" },
  })), []);
});

test("the Claude Agent SDK and the DevKit are refused", () => {
  assert.deepEqual(problems(lock({
    "node_modules/@anthropic-ai/claude-agent-sdk": { license: "SEE LICENSE IN README.md" },
    "node_modules/@anthropic-ai/claude-agent-sdk-win32-x64": { license: "SEE LICENSE IN README.md" },
    "node_modules/@siwc/local": {},
  })), [
    "@anthropic-ai/claude-agent-sdk: not allowed in plyst",
    "@anthropic-ai/claude-agent-sdk-win32-x64: not allowed in plyst",
    "@siwc/local: not allowed in plyst",
  ]);
});

test("a missing, closed or noncommercial licence is refused", () => {
  assert.deepEqual(problems(lock({
    "node_modules/nothing": {},
    "node_modules/@anthropic-ai/claude-code": { license: "SEE LICENSE IN README.md" },
    "node_modules/closed": { license: "UNLICENSED" },
    "node_modules/no-shop": { license: "CC-BY-NC-4.0" },
    "node_modules/half": { license: "MIT AND CC-BY-NC-4.0" },
    "node_modules/old": { license: "GPL-2.0-only" },
    "node_modules/clause": { license: "MIT WITH Commons-Clause" },
  })), [
    "nothing: declares no licence",
    "@anthropic-ai/claude-code: licence \"SEE LICENSE IN README.md\" is not on the allowed list",
    "closed: licence \"UNLICENSED\" is not on the allowed list",
    "no-shop: licence \"CC-BY-NC-4.0\" is not on the allowed list",
    "half: licence \"MIT AND CC-BY-NC-4.0\" is not on the allowed list",
    "old: licence \"GPL-2.0-only\" is not on the allowed list",
    "clause: licence \"MIT WITH Commons-Clause\" is not on the allowed list",
  ]);
});
