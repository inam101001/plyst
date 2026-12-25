// Intent: "the ChatGPT one is encrypted and never logged", and on a Mac the finding that the system's
// `security` program keeps a key without asking for a password after every update.
import assert from "node:assert/strict";
import { test } from "node:test";
import { macCipher, type Security } from "../src/ai/mac-keys.ts";

/** Answers as `security` does: exit 44 for a missing item, and `-i` reads its command from input. */
function keychain(status = 44) {
  const calls: { args: string[]; input?: string }[] = [];
  let item = "";
  const run: Security = (args, input) => {
    calls.push({ args, input });
    if (input) item = input.trim().split(" ").at(-1)!;
    else if (!item) throw Object.assign(new Error("security failed"), { status });
    return `${item}\n`;
  };
  const added = () => calls.filter((call) => call.input);
  return { run, calls, added, item: () => item };
}

test("one key is made, kept in the Keychain without showing on a command line, and used again", () => {
  const { run, calls, added, item } = keychain();
  const locked = macCipher(run, () => true).encrypt("refresh-token-1234");
  assert.ok(!locked.includes("refresh-token-1234"));
  assert.equal(added().length, 1);
  assert.equal(Buffer.from(item(), "base64").length, 32);
  assert.ok(calls.every((call) => !call.args.join(" ").includes(item())));
  // A new start of the app reads the same key.
  assert.equal(macCipher(run, () => true).decrypt(locked), "refresh-token-1234");
  assert.equal(added().length, 1);
});

test("no new key replaces one that could not be read", () => {
  const lockedKeychain = keychain(51);
  assert.throws(() => macCipher(lockedKeychain.run, () => true).encrypt("a key"));
  assert.equal(lockedKeychain.added().length, 0);
  const empty = keychain();
  assert.throws(() => macCipher(empty.run, () => true).decrypt(Buffer.alloc(40)));
  assert.equal(empty.added().length, 0);
});
