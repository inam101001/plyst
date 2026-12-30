// Intent: the ask that a person "signs in on that company's page, and plyst works with it"; "a person's
// own paid key works for Claude, ChatGPT and Grok"; "limit, signed out, offline and refused each show
// their own message"; "the ChatGPT one is encrypted"; the test nights' "read the share again about a
// minute after a run" (Google) and "offline gives no answer at all" (Grok).
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { AiHost, type HostParts, type SignInEvent } from "../src/ai/host.ts";
import { AIS, type AiId, type Connector, type Job, type SignInSteps } from "../src/ai/types.ts";

const made: string[] = [];
after(() => made.forEach((folder) => rmSync(folder, { recursive: true, force: true })));

const job: Job = {
  kind: "judge",
  system: "Judge one ad.",
  input: "<ad>Data analyst in Berlin</ad>",
  schema: { type: "object", additionalProperties: false, required: ["fit"], properties: { fit: { type: "string" } } },
};

// Stands in for the system's encryption, which only a running app has.
const cipher = {
  available: () => true,
  encrypt: (text: string) => Buffer.from(text).reverse(),
  decrypt: (data: Buffer) => Buffer.from(data).reverse().toString(),
};

function parts(more: Partial<HostParts> = {}) {
  const folder = mkdtempSync(join(tmpdir(), "plyst-host-"));
  made.push(folder);
  const opened: string[] = [];
  return { opened, folder, parts: { folder, env: {}, cipher, open: (url: string) => opened.push(url), online: () => true, records: null, ...more } };
}

const connectors = (each: Partial<Connector>) =>
  Object.fromEntries(AIS.map((id) => [id, { id, ...each } as unknown as Connector])) as Record<AiId, Connector>;

test("the code the person pastes reaches the company's sign-in, and a new sign-in ends the old one", async () => {
  const received: string[] = [];
  const { parts: given, opened } = parts();
  const host = new AiHost(given, connectors({
    signIn: async (steps: SignInSteps) => {
      steps.open("https://claude.ai/oauth/authorize");
      try {
        received.push(await steps.paste());
        return { ok: true };
      } catch {
        return { ok: false, trouble: "signed-out" };
      }
    },
  }));
  const events: SignInEvent[] = [];

  const first = host.signIn("claude", (event) => events.push(event));
  const second = host.signIn("claude", (event) => events.push(event));
  host.paste("the-code");

  assert.equal((await first).ok, false);
  assert.equal((await second).ok, true);
  assert.deepEqual(received, ["the-code"]);
  assert.deepEqual(opened, ["https://claude.ai/oauth/authorize", "https://claude.ai/oauth/authorize"]);
  // The window learns which site is open, never its whole address.
  const page = { page: true, site: "claude.ai" };
  assert.deepEqual(events, [page, { paste: true }, page, { paste: true }]);
});

test("a paid key is not readable on disk, and the choice is there after a restart", async () => {
  const { parts: given, folder } = parts();
  const host = new AiHost(given);
  host.choose("claude");
  host.setKey("claude", " sk-made-up-for-this-test ");

  assert.ok(!readFileSync(join(folder, "secrets.json"), "utf8").includes("made-up"));
  assert.ok(!readFileSync(join(folder, "secrets.json"), "utf8").includes(Buffer.from("sk-made-up-for-this-test").toString("base64")));
  const again = new AiHost(given);
  assert.deepEqual(again.choice(), { main: "claude", agreed: ["claude"] });
  assert.equal((await again.status("claude")).usesKey, true);
  again.setKey("claude", "");
  assert.equal((await again.status("claude")).usesKey, false);
});

test("an AI that gives no answer without a network is reported as offline", async () => {
  let online = false;
  const { parts: given } = parts({ online: () => online });
  const host = new AiHost(given, connectors({ run: async () => ({ ok: false, trouble: "no-answer", left: null }) }));
  host.choose("grok");

  const without = await host.run(job);
  online = true;
  const within = await host.run(job);

  assert.equal(without.ok === false && without.trouble, "offline");
  assert.equal(within.ok === false && within.trouble, "no-answer");
});

test("Google's share is read again a minute after a run", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const read: unknown[] = [];
  const later = [{ name: "week", usedPercent: 3 }] as const;
  const { parts: given } = parts({ leftRead: (ai, left) => read.push([ai, left]) });
  const host = new AiHost(given, connectors({
    settlesAfterMs: 60_000,
    run: async () => ({ ok: true, data: { fit: "weak" }, left: null }),
    left: async () => [...later],
  }));
  host.choose("google");
  await host.run(job);

  context.mock.timers.tick(59_000);
  await new Promise(setImmediate);
  assert.deepEqual(read, []);
  context.mock.timers.tick(1_000);
  await new Promise(setImmediate);
  assert.deepEqual(read, [["google", [...later]]]);
});

test("a file that cannot be read is never written over", () => {
  const { parts: given, folder } = parts();
  const host = new AiHost(given);
  for (const [name, change] of [["secrets.json", () => host.setKey("claude", "made-up")], ["ai.json", () => host.choose("claude")]] as const) {
    // What a half-written file looks like.
    writeFileSync(join(folder, name), '{"chatgpt":"');
    assert.throws(change);
    assert.equal(readFileSync(join(folder, name), "utf8"), '{"chatgpt":"');
  }
});

test("a key entered after a sign-out, or taking the AI back, lets it be used again", async () => {
  const { parts: given } = parts();
  const host = new AiHost(given, connectors({ run: async () => ({ ok: true, data: { fit: "weak" }, left: null }) }));
  host.choose("claude");
  host.agree("grok");
  const runs = async () => (await host.run(job, "grok")).ok;

  await host.signOut("grok");
  host.setKey("grok", "");
  assert.equal(await runs(), false);
  host.setKey("grok", "xai-made-up");
  assert.equal(await runs(), true);

  await host.signOut("grok");
  host.use("grok");
  assert.equal(await runs(), true);
  assert.equal(host.choice().main, "claude");
});

test("what the person chose about questions and notes survives a sign-out and a restart", async () => {
  const { parts: given } = parts();
  const host = new AiHost(given, connectors({}));
  assert.deepEqual(host.preferences(), { askSecond: true });
  host.prefer({ askSecond: false });
  host.choose("grok");
  await host.signOut("grok");
  assert.deepEqual(new AiHost(given, connectors({})).preferences(), { askSecond: false });
});
