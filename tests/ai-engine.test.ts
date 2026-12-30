// Intent: the ask for the shared part: "takes a job, watches the limit, checks the answer and keeps the
// history"; "plyst asks before a second company gets the CV"; "switching AI keeps the chats"; "limit,
// signed out, offline and refused each … lose no typed word"; Grok "stop at the first limit message".
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Choice, Engine, type Records } from "../src/ai/engine.ts";
import { AIS, type AiId, type Connector, type Job, type Reply } from "../src/ai/types.ts";

const job: Job = {
  kind: "judge",
  system: "Judge one ad.",
  input: "<ad>Data analyst in Berlin</ad>",
  schema: { type: "object", additionalProperties: false, required: ["fit"], properties: { fit: { type: "string", enum: ["strong", "possible", "weak"] } } },
};
const good: Reply = { ok: true, data: { fit: "weak" }, left: null };

function engine(reply: (ai: AiId) => Reply = () => good, now = () => Date.parse("2026-12-24T10:00:00Z")) {
  const asked: AiId[] = [];
  const connectors = Object.fromEntries(AIS.map((id) => [id, { id, run: async () => (asked.push(id), reply(id)), signOut: async () => {} } as unknown as Connector])) as Record<AiId, Connector>;
  let choice: Choice = { main: null, agreed: [] };
  const saved: { fields: Record<string, unknown> }[] = [];
  const records: Records = { add: (_kind, fields) => String(saved.push({ fields })), list: () => saved };
  return { asked, engine: new Engine(connectors, { read: () => choice, write: (next) => (choice = next) }, records, now) };
}
const trouble = async (reply: Promise<Reply>) => {
  const answer = await reply;
  return answer.ok ? "ok" : answer.trouble;
};

test("a second company gets nothing before the person agreed", async () => {
  const { engine: plyst, asked } = engine();
  plyst.choose("claude");
  assert.equal(await trouble(plyst.run(job)), "ok");
  assert.equal(await trouble(plyst.run(job, "grok")), "needs-agreement");
  plyst.choose("google");
  assert.equal(await trouble(plyst.run(job)), "needs-agreement");
  assert.deepEqual(asked, ["claude"]);
  plyst.agree("google");
  assert.equal(await trouble(plyst.run(job)), "ok");
});

test("without an AI nothing is asked", async () => {
  const { engine: plyst, asked } = engine();
  plyst.choose("claude");
  plyst.choose("none");
  assert.equal((await plyst.run(job)).ok, false);
  assert.deepEqual(asked, []);
});

test("after a limit message the same AI is not asked again until the limit opens", async () => {
  let time = Date.parse("2026-12-24T10:00:00Z");
  const { engine: plyst, asked } = engine((ai) => ({ ok: false, trouble: "limit", left: null, resetsAt: ai === "claude" ? "2026-12-24T15:00:00Z" : undefined }), () => time);
  for (const ai of ["claude", "grok"] as const) plyst.agree(ai);
  for (const ai of ["claude", "claude", "grok", "grok"] as const) assert.equal(await trouble(plyst.run(job, ai)), "limit");
  assert.deepEqual(asked, ["claude", "grok"]);
  // Claude named its reset time. Grok named none, so it stays shut for longer than a night.
  time = Date.parse("2026-12-24T21:00:00Z");
  await plyst.run(job, "claude");
  await plyst.run(job, "grok");
  assert.deepEqual(asked, ["claude", "grok", "claude"]);
  time = Date.parse("2026-12-24T23:00:00Z");
  await plyst.run(job, "grok");
  assert.deepEqual(asked, ["claude", "grok", "claude", "grok"]);
});

test("after Claude refuses the account, nothing more is sent until the person says to try again", async () => {
  let reply: Reply = { ok: false, trouble: "refused", left: null };
  const { engine: plyst, asked } = engine(() => reply);
  plyst.choose("claude");
  plyst.agree("grok");
  assert.equal((await plyst.ask("Is this one for me?", job)).ok, false);
  reply = good;
  assert.equal((await plyst.ask("And now?", job)).ai, "claude");
  // Nothing was sent again, to Claude or to another AI, and both messages are kept.
  assert.deepEqual(asked, ["claude"]);
  assert.deepEqual(plyst.history().map((message) => message.from === "person" && message.text), ["Is this one for me?", "And now?"]);
  assert.equal(plyst.choice().main, "claude");
  plyst.resume("claude");
  assert.equal(await trouble(plyst.run(job)), "ok");
  assert.deepEqual(asked, ["claude", "claude"]);
});

// Intent: The approved plan for the four AIs: "save the wait with its end in ai.json. It ends at the reset, when a
// reading shows more left, or on Try again … A refusal pauses that AI until Try again, a new sign-in or
// another program version."
test("a refusal by any of the four pauses that one, and no other", async () => {
  for (const ai of AIS) {
    const { engine: plyst, asked } = engine((each) => (each === ai ? { ok: false, trouble: "refused", left: null } : good));
    plyst.choose(ai);
    for (const other of AIS) plyst.agree(other);
    assert.equal(await trouble(plyst.run(job)), "refused");
    assert.equal(await trouble(plyst.run(job)), "refused");
    const other = AIS.find((each) => each !== ai)!;
    assert.equal(await trouble(plyst.run(job, other)), "ok");
    assert.deepEqual(asked, [ai, other]);
  }
});

/** An engine over one saved choice, so that a second one is the app started again. */
function restartable(connector: Partial<Connector>, now: () => number) {
  let choice: Choice = { main: null, agreed: [] };
  const connectors = Object.fromEntries(AIS.map((id) => [id, { id, ...connector } as unknown as Connector])) as Record<AiId, Connector>;
  return () => new Engine(connectors, { read: () => JSON.parse(JSON.stringify(choice)) as Choice, write: (next) => (choice = next) }, null, now);
}
const half = (usedPercent: number) => [{ name: "week" as const, usedPercent }];

test("a wait at a limit is kept over a restart and ends at its reset, or when more is left", async () => {
  let time = Date.parse("2026-12-24T10:00:00Z");
  let reply: Reply = { ok: false, trouble: "limit", left: half(100), resetsAt: "2026-12-24T15:00:00Z" };
  let reading = half(100);
  let sent = 0;
  const start = restartable({ run: async () => (sent++, reply), left: async () => reading }, () => time);
  start().choose("grok");
  await start().run(job);
  reply = good;

  assert.equal(await trouble(start().run(job)), "limit");
  assert.equal(start().waiting("grok")?.resetsAt, "2026-12-24T15:00:00Z");
  assert.equal(sent, 1);
  time = Date.parse("2026-12-24T15:00:00Z");
  assert.equal(await trouble(start().run(job)), "ok");
  assert.equal(sent, 2);

  reply = { ok: false, trouble: "limit", left: half(100), resetsAt: "2026-12-30T15:00:00Z" };
  await start().run(job);
  reply = good;
  await start().left("grok");
  assert.ok(start().waiting("grok"), "a reading with nothing more left ended the wait");
  reading = half(20);
  await start().left("grok");
  assert.equal(await trouble(start().run(job)), "ok");
});

test("a refusal ends with another version of the program", async () => {
  let version = "1.0.0";
  let reply: Reply = { ok: false, trouble: "refused", left: null };
  let sent = 0;
  const start = restartable({ run: async () => (sent++, reply), state: async () => ({ installed: true, signedIn: true, version }) }, Date.now);
  start().choose("google");
  await start().run(job);
  reply = good;
  assert.equal(await trouble(start().run(job)), "refused");
  version = "1.0.1";
  assert.equal(await trouble(start().run(job)), "ok");
  assert.equal(sent, 2);
});

test("an answer in another shape is refused, whatever the company promised", async () => {
  const { engine: plyst } = engine(() => ({ ok: true, data: { fit: "splendid" }, left: null }));
  plyst.choose("claude");
  assert.equal(await trouble(plyst.run(job)), "bad-answer");
});

test("a typed message stays through every failure and every change of AI", async () => {
  let reply: Reply = { ok: false, trouble: "offline", left: null };
  const { engine: plyst } = engine(() => reply);
  plyst.choose("claude");
  await plyst.ask("Is this one for me?", job);
  reply = good;
  plyst.agree("grok");
  plyst.choose("grok");
  await plyst.ask("And now?", job);
  await plyst.signOut("claude");
  assert.deepEqual(plyst.history().map((message) => [message.from, message.ai, message.from === "person" ? message.text : ""]), [
    ["person", "claude", "Is this one for me?"],
    ["person", "grok", "And now?"],
    ["ai", "grok", ""],
  ]);
});

test("after a sign-out, a second company still has to be agreed to", async () => {
  const { engine: plyst, asked } = engine();
  plyst.choose("claude");
  await plyst.run(job);
  await plyst.signOut("claude");
  plyst.choose("grok");
  assert.equal(await trouble(plyst.run(job)), "needs-agreement");
  assert.deepEqual(asked, ["claude"]);
});

test("a stopped job is reported as stopped and shuts nothing", async () => {
  let plyst: Engine;
  const made = engine(() => (plyst.stop(), { ok: false, trouble: "limit", left: null }));
  plyst = made.engine;
  plyst.choose("claude");
  assert.equal(await trouble(plyst.run(job)), "stopped");
  assert.equal(await trouble(plyst.run(job)), "stopped");
  assert.deepEqual(made.asked, ["claude", "claude"]);
});

// Intent: the answer to the review's sign-out question: "plyst only stops using that AI".
test("an AI the person signed out of is not used until they pick it again", async () => {
  const { engine: plyst, asked } = engine();
  plyst.choose("claude");
  await plyst.signOut("claude");
  assert.equal(await trouble(plyst.run(job, "claude")), "signed-out");
  plyst.agree("grok");
  assert.equal(await trouble(plyst.run(job, "claude")), "signed-out");
  assert.deepEqual(asked, []);
  plyst.choose("claude");
  assert.equal(await trouble(plyst.run(job)), "ok");
});
