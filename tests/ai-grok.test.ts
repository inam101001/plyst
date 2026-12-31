// Intent: the approved plan for Grok: a device-code sign-in or a paid key; the weekly use read where it
// can be; "unreadable means words and no number; 402 means the limit is reached. When xAI refuses an
// account without a paid plan, offer Grok Build." The service is made up; nothing leaves the computer.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { Grok } from "../src/ai/grok.ts";
import { GROK_USAGE_URL } from "../src/ai/grok-usage.ts";
import { Secrets } from "../src/ai/secrets.ts";
import type { Job } from "../src/ai/types.ts";
import { borneOut, extractJob } from "../src/profile/extract.ts";
import { factsOfIt, longestText } from "./made-cvs.ts";

const folder = mkdtempSync(join(tmpdir(), "plyst-grok-pi-"));
// Reversed bytes are enough to show that a sign-in is never written as it came.
const cipher = {
  available: () => true,
  encrypt: (text: string) => Buffer.from(text).reverse(),
  decrypt: (data: Buffer) => Buffer.from(data).reverse().toString(),
};
const job: Job = {
  kind: "judge",
  system: "Judge one invented ad.",
  input: "<ad>Fabricated analyst role</ad>",
  schema: { type: "object", properties: { fit: { enum: ["weak"] } }, required: ["fit"], additionalProperties: false },
};

const varint = (value: number): number[] => (value < 0x80 ? [value] : [(value % 0x80) + 0x80, ...varint(Math.floor(value / 0x80))]);
const nested = (number: number, content: number[]) => [(number << 3) | 2, ...varint(content.length), ...content];
const stamp = (seconds: number) => [8, ...varint(seconds)];
const float = (value: number) => [...new Uint8Array(new Float32Array([value]).buffer)];
const WEEK_END = 1_800_000_000;
/** A credits answer: config (1) with the share used (1) and the current period (8). */
function credits(used: number | null, period = 2) {
  const config = [
    ...(used === null ? [] : [13, ...float(used)]),
    ...nested(8, [8, period, ...nested(2, stamp(WEEK_END - 604_800)), ...nested(3, stamp(WEEK_END))]),
  ];
  const message = nested(1, config);
  return new Uint8Array([0, 0, 0, 0, message.length, ...message]);
}

const answering = (text: string) => [
  { type: "response.created", response: { id: "made-up" } },
  { type: "response.output_item.added", output_index: 0, item: { type: "message", id: "m", role: "assistant", content: [] } },
  { type: "response.output_text.delta", output_index: 0, content_index: 0, delta: text },
  { type: "response.completed", response: { id: "made-up", status: "completed", output: [{ type: "message", id: "m", role: "assistant", content: [{ type: "output_text", text }] }] } },
].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");

let requests: { url: string; headers: Headers; body: string }[] = [];
let answer: { status: number; body: string };
let meter: Uint8Array<ArrayBuffer>;
let tokenRefused = false;
// A test holds the token service's answer back with this.
let tokenWaits: Promise<void> | null = null;
// The reading of the week gets no answer until its request is ended.
let meterHangs = false;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const service: typeof fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  const body = typeof init?.body === "string" || init?.body instanceof URLSearchParams ? String(init.body) : "";
  requests.push({ url, headers, body });
  if (url === "https://auth.x.ai/oauth2/device/code") {
    return json({ device_code: "made-up-device", user_code: "WXYZ-1234", verification_uri: "https://accounts.x.ai/device", interval: 0.01, expires_in: 60 });
  }
  if (url === "https://auth.x.ai/oauth2/token") {
    await tokenWaits;
    return tokenRefused
      ? json({ error: "access_denied" }, 403)
      : json({ access_token: "made-up-access", refresh_token: "made-up-refresh", expires_in: 3_600 });
  }
  if (url === "https://api.x.ai/v1/responses") return new Response(answer.body, { status: answer.status, headers: { "content-type": "text/event-stream" } });
  if (url === GROK_USAGE_URL) {
    if (meterHangs) return new Promise((_, reject) => init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason)));
    return new Response(meter);
  }
  return new Response("Unexpected request.", { status: 404 });
};
const originalFetch = globalThis.fetch;
before(() => { globalThis.fetch = service; });
after(() => {
  globalThis.fetch = originalFetch;
  rmSync(folder, { recursive: true, force: true });
});
beforeEach(() => {
  requests = [];
  answer = { status: 200, body: answering('{"fit":"weak"}') };
  meter = credits(36.4);
  tokenRefused = false;
  tokenWaits = null;
  meterHangs = false;
});

function client(name: string) {
  const secrets = new Secrets(join(folder, `${name}.json`), cipher);
  // No Grok Build is on this computer.
  const grok = new Grok(secrets, () => secrets.get("key-grok"), { command: () => null, env: {}, work: folder });
  return { secrets, grok };
}
const steps = (seen: { opened: string[]; shown: string[] }) => ({
  signal: new AbortController().signal,
  open: (url: string) => seen.opened.push(url),
  show: (code: string) => seen.shown.push(code),
  paste: async () => assert.fail("a device code needs nothing pasted"),
});
const signIn = (grok: Grok) => grok.signIn(steps({ opened: [], shown: [] }));
const go = () => new AbortController().signal;
const asked = () => requests.filter((request) => request.url === "https://api.x.ai/v1/responses");

test("without Grok Build, a device code signs in and Grok judges an ad", async () => {
  const { grok } = client("code");
  const seen = { opened: [] as string[], shown: [] as string[] };
  assert.deepEqual(await grok.signIn(steps(seen)), { ok: true });
  assert.deepEqual(seen, { opened: ["https://accounts.x.ai/device"], shown: ["WXYZ-1234"] });
  assert.deepEqual(await grok.state(), { installed: true, signedIn: true });
  const written = readFileSync(join(folder, "code.json"), "utf8");
  for (const secret of ["made-up-access", "made-up-refresh"]) assert.ok(!written.includes(Buffer.from(secret).toString("base64")));

  const reply = await grok.run(job, go());
  assert.deepEqual(reply.ok && reply.data, { fit: "weak" });
  const [sent] = asked();
  const payload = JSON.parse(sent!.body);
  assert.equal(payload.model, "grok-4.7");
  assert.equal(payload.reasoning.effort, "low");
  assert.equal(payload.store, false);
  assert.deepEqual(payload.text.format, { type: "json_schema", name: "judge", strict: true, schema: job.schema });
  assert.equal(payload.tools, undefined);
  assert.equal(sent!.headers.get("authorization"), "Bearer made-up-access");
  assert.equal(sent!.headers.get("user-agent"), "plyst");
});

test("Grok's week is read from the meter, and an answer plyst cannot read gives no number", async () => {
  const { grok } = client("week");
  await signIn(grok);
  assert.deepEqual(await grok.left(), [{ name: "week", usedPercent: 36, resetsAt: new Date(WEEK_END * 1000).toISOString() }]);
  // The message leaves a zero out, so a whole week without a share is a week with nothing used.
  meter = credits(null);
  assert.equal((await grok.left())?.[0]?.usedPercent, 0);
  // A month is not a week, and neither a broken frame nor a refusal in the trailer holds a number.
  const trailer = new TextEncoder().encode("grpc-status:16\r\n");
  for (const unreadable of [credits(36.4, 1), new Uint8Array([0, 0, 0, 0, 3, 10, 9, 9]), new Uint8Array([128, 0, 0, 0, trailer.length, ...trailer])]) {
    meter = unreadable;
    assert.equal(await grok.left(), null);
  }
});

test("a used-up week sends nothing, and a 402 is the limit", async () => {
  const { grok } = client("limit");
  await signIn(grok);
  meter = credits(100);
  const spent = await grok.run(job, go());
  assert.equal(spent.ok ? "ok" : spent.trouble, "limit");
  assert.equal(!spent.ok && spent.resetsAt, new Date(WEEK_END * 1000).toISOString());
  assert.equal(asked().length, 0);

  meter = credits(40);
  answer = { status: 402, body: JSON.stringify({ error: "Payment required" }) };
  const refused = await grok.run(job, go());
  assert.equal(refused.ok ? "ok" : refused.trouble, "limit");
});

// The ask: "reading a CV with an AI cannot be cancelled, so add a stop". The week is read before a CV is sent.
// Without the stop that reading holds the job for 45 seconds.
test("a stop while Grok's week is read ends the job at once and sends nothing", { timeout: 10_000 }, async () => {
  const { grok } = client("stopped");
  await signIn(grok);
  meterHangs = true;
  const stop = new AbortController();
  const running = grok.run(job, stop.signal);
  while (!requests.some((request) => request.url === GROK_USAGE_URL)) await new Promise((resolve) => setImmediate(resolve));
  stop.abort();
  const reply = await running;
  assert.equal(reply.ok ? "ok" : reply.trouble, "stopped");
  assert.equal(asked().length, 0);
});

// The ask: ChatGPT, Google and Grok have read no CV yet, "so prove this with stand-ins".
test("the longest CV reaches Grok whole, and the facts it states come back", async () => {
  const { grok } = client("cv");
  await signIn(grok);
  answer.body = answering(JSON.stringify(factsOfIt));
  const reply = await grok.run(extractJob(longestText), go());
  assert.ok(JSON.parse(asked()[0]!.body).input.at(-1).content[0].text === longestText);
  assert.deepEqual(borneOut(reply.ok && reply.data, longestText).map((one) => one.text), ["Ingrid Solheim"]);
});

test("an account that xAI refuses is named refused, at sign-in and at a job", async () => {
  const { grok } = client("refused");
  tokenRefused = true;
  const first = await signIn(grok);
  assert.equal(first.ok ? "ok" : first.trouble, "refused");
  assert.equal((await grok.state()).signedIn, false);

  tokenRefused = false;
  await signIn(grok);
  answer = { status: 403, body: JSON.stringify({ error: "Your account does not have permission." }) };
  const reply = await grok.run(job, go());
  assert.equal(reply.ok ? "ok" : reply.trouble, "refused");
});

test("a paid key goes before a sign-in, stays after disconnecting, and the environment's key is never used", async () => {
  const prior = process.env.XAI_API_KEY;
  process.env.XAI_API_KEY = "made-up-environment-key";
  try {
    const { secrets, grok } = client("key");
    const none = await grok.run(job, go());
    assert.equal(none.ok ? "ok" : none.trouble, "signed-out");
    assert.equal(requests.length, 0);

    await signIn(grok);
    secrets.set("key-grok", "made-up-saved-key");
    requests = [];
    assert.equal((await grok.run(job, go())).ok, true);
    assert.equal(asked()[0]!.headers.get("authorization"), "Bearer made-up-saved-key");
    // A key has no plan, so its use is not asked for.
    assert.ok(!requests.some((request) => request.url === GROK_USAGE_URL));

    await grok.signOut();
    assert.equal(secrets.get("key-grok"), "made-up-saved-key");
    secrets.set("key-grok", null);
    assert.equal((await grok.state()).signedIn, false);
  } finally {
    if (prior === undefined) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = prior;
  }
});

// Bug: a renewal under way saved the sign-in again after the person signed out.
test("signing out while a sign-in renews leaves no sign-in behind", async () => {
  const { secrets, grok } = client("renewing");
  secrets.set("pi-xai", JSON.stringify({ type: "oauth", access: "made-up-old", refresh: "made-up-refresh", expires: Date.now() - 1_000 }));
  let answered!: () => void;
  tokenWaits = new Promise((resolve) => { answered = resolve; });
  const reading = grok.left();
  while (!requests.some((request) => request.url === "https://auth.x.ai/oauth2/token")) await new Promise((resolve) => setImmediate(resolve));
  const leaving = grok.signOut();
  answered();
  await Promise.all([reading, leaving]);
  assert.equal(secrets.get("pi-xai"), null);
});

test("Grok Build is used only after the person picks it, and says it is missing where it is", async () => {
  const { grok } = client("program");
  const result = await grok.signIn({ ...steps({ opened: [], shown: [] }), method: "program" });
  assert.equal(result.ok ? "ok" : result.trouble, "not-installed");
  assert.equal((await grok.state()).program, undefined);
  assert.equal(requests.length, 0);
});
