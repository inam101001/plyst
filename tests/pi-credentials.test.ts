// Intent: The approved plan stores Pi OAuth credentials and existing OpenAI keys only through plyst's encrypted Secrets store.
import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { PiCredentials } from "../src/ai/pi-credentials.ts";
import { Secrets } from "../src/ai/secrets.ts";

const folder = mkdtempSync(join(tmpdir(), "plyst-pi-credentials-"));
const key = randomBytes(32);
const secrets = new Secrets(join(folder, "secrets.json"), {
  available: () => true,
  encrypt: (text) => {
    const iv = randomBytes(16);
    const cipher = createCipheriv("aes-256-cbc", key, iv);
    return Buffer.concat([iv, cipher.update(text), cipher.final()]);
  },
  decrypt: (data) => {
    const cipher = createDecipheriv("aes-256-cbc", key, data.subarray(0, 16));
    return Buffer.concat([cipher.update(data.subarray(16)), cipher.final()]).toString();
  },
});
after(() => rmSync(folder, { recursive: true, force: true }));

const credential = {
  type: "oauth" as const,
  access: "fabricated-access-token",
  refresh: "fabricated-refresh-token",
  expires: 1_900_000_000_000,
  accountId: "fabricated-account-id",
};

test("Pi stores Codex tokens encrypted and lists only their provider and type", async () => {
  const store = new PiCredentials(secrets);
  assert.equal(await store.modify("openai-codex", async (current) => {
    assert.equal(current, undefined);
    return credential;
  }), credential);
  assert.deepEqual(await store.read("openai-codex"), credential);
  assert.deepEqual(await store.list(), [{ providerId: "openai-codex", type: "oauth" }]);
  const raw = readFileSync(join(folder, "secrets.json"), "utf8");
  for (const token of [credential.access, credential.refresh, credential.accountId]) {
    assert.ok(!raw.includes(token) && !raw.includes(Buffer.from(token).toString("base64")));
  }
});

test("Codex logout leaves the saved OpenAI key intact", async () => {
  const store = new PiCredentials(secrets);
  secrets.set("key-chatgpt", "fabricated-openai-api-key");
  await store.modify("openai-codex", async () => credential);
  await store.delete("openai-codex");
  assert.equal(await store.read("openai-codex"), undefined);
  assert.deepEqual(await store.read("openai"), { type: "api_key", key: "fabricated-openai-api-key" });
  assert.deepEqual(await store.list(), [{ providerId: "openai", type: "api_key" }]);
});

test("Pi serializes concurrent Codex credential refreshes", async () => {
  const store = new PiCredentials(secrets);
  await store.modify("openai-codex", async () => credential);
  let releaseFirst!: () => void;
  let startedFirst!: () => void;
  const firstStarted = new Promise<void>((resolve) => { startedFirst = resolve; });
  const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
  let entered = 0;
  const first = store.modify("openai-codex", async (current) => {
    entered++;
    startedFirst();
    await firstGate;
    return { ...current!, refresh: "fabricated-first-refresh" };
  });
  await firstStarted;
  const second = store.modify("openai-codex", async (current) => {
    entered++;
    assert.equal(current?.type === "oauth" ? current.refresh : undefined, "fabricated-first-refresh");
    return { ...current!, refresh: "fabricated-second-refresh" };
  });
  await Promise.resolve();
  assert.equal(entered, 1);
  releaseFirst();
  await Promise.all([first, second]);
  assert.equal(entered, 2);
  const saved = await store.read("openai-codex");
  assert.equal(saved?.type === "oauth" ? saved.refresh : undefined, "fabricated-second-refresh");
});
