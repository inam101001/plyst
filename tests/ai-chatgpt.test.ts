// Intent: The approved choice of Codex's sign-in uses Pi's openai-codex flow, encrypted plyst credentials, strict JSON, and readable ChatGPT quota windows.
import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { ChatGpt } from "../src/ai/chatgpt.ts";
import { PiCredentials } from "../src/ai/pi-credentials.ts";
import { Secrets } from "../src/ai/secrets.ts";
import { borneOut, extractJob } from "../src/profile/extract.ts";
import { factsOfIt, longestText } from "./made-cvs.ts";

const folder = mkdtempSync(join(tmpdir(), "plyst-chatgpt-pi-"));
const secretKey = randomBytes(32);
const cipher = {
  available: () => true,
  encrypt: (text: string) => {
    const iv = randomBytes(16);
    const made = createCipheriv("aes-256-cbc", secretKey, iv);
    return Buffer.concat([iv, made.update(text), made.final()]);
  },
  decrypt: (data: Buffer) => {
    const made = createDecipheriv("aes-256-cbc", secretKey, data.subarray(0, 16));
    return Buffer.concat([made.update(data.subarray(16)), made.final()]).toString();
  },
};
const require = createRequire(import.meta.url);
const zstdDecompress = require("node:zlib").zstdDecompressSync as ((data: Uint8Array) => Buffer) | undefined;
const originalFetch = globalThis.fetch;

type SeenRequest = { url: URL; headers: Headers; body: string };
let requests: SeenRequest[] = [];
let streamStatus = 200;
let streamBody = "";
let usageBody: unknown = {
  rate_limit: {
    primary_window: { used_percent: 36, limit_window_seconds: 18_000, reset_after_seconds: 300 },
    secondary_window: { used_percent: 42, limit_window_seconds: 604_800, reset_after_seconds: 1_800 },
  },
};
let usageQueue: unknown[] = [];
// The reading of the plan gets no answer until its request is ended.
let usageHangs = false;
// What the renewal of a sign-in meets: an answer of the token service, or a request that never gets one.
let renewal: { status: number; body: string } | Error | null = null;

const token = (id = "fabricated-account-id") => {
  const claim = { "https://api.openai.com/auth": { chatgpt_account_id: id } };
  return `header.${Buffer.from(JSON.stringify(claim)).toString("base64")}.signature`;
};
const responseEvents = (text = '{"fit":"weak"}') => [
  { type: "response.created", response: { id: "fabricated-response" } },
  { type: "response.output_item.added", output_index: 0, item: { type: "message", id: "fabricated-message", role: "assistant", content: [] } },
  { type: "response.output_text.delta", output_index: 0, content_index: 0, delta: text },
  { type: "response.completed", response: { id: "fabricated-response", status: "completed", output: [{ type: "message", id: "fabricated-message", role: "assistant", content: [{ type: "output_text", text }] }] } },
].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");

function bodyText(body: BodyInit | null | undefined, headers: Headers): string {
  if (typeof body === "string") return body;
  if (body instanceof URLSearchParams) return body.toString();
  if (body instanceof Uint8Array) {
    const bytes = Buffer.from(body);
    const decoded = headers.get("content-encoding") === "zstd" && zstdDecompress ? zstdDecompress(bytes) : bytes;
    return decoded.toString("utf8");
  }
  return "";
}

const fakeFetch: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  const body = bodyText(init?.body, headers);
  requests.push({ url, headers, body });

  if (url.hostname === "auth.openai.com" && url.pathname.endsWith("/api/accounts/deviceauth/usercode")) {
    return new Response(JSON.stringify({ device_auth_id: "fabricated-device-id", user_code: "ABCD-EFGH", interval: 0 }), { status: 200 });
  }
  if (url.hostname === "auth.openai.com" && url.pathname.endsWith("/api/accounts/deviceauth/token")) {
    return new Response(JSON.stringify({ authorization_code: "fabricated-device-auth-code", code_verifier: "fabricated-verifier" }), { status: 200 });
  }
  if (url.hostname === "auth.openai.com" && url.pathname.endsWith("/oauth/token")) {
    if (renewal instanceof Error) throw renewal;
    if (renewal) return new Response(renewal.body, { status: renewal.status, headers: { "content-type": "application/json" } });
    return new Response(JSON.stringify({ access_token: token(), refresh_token: "fabricated-refresh-token", expires_in: 3_600 }), { status: 200 });
  }
  if ((url.hostname === "chatgpt.com" && url.pathname.endsWith("/codex/responses")) ||
      (url.hostname === "api.openai.com" && url.pathname.endsWith("/responses"))) {
    return new Response(streamBody, { status: streamStatus, headers: { "content-type": "text/event-stream" } });
  }
  if (url.hostname === "chatgpt.com" && url.pathname.endsWith("/wham/usage")) {
    if (usageHangs) return new Promise((_, reject) => init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason)));
    const next = usageQueue.length ? usageQueue.shift() : usageBody;
    return new Response(JSON.stringify(next), { status: 200, headers: { "content-type": "application/json" } });
  }
  return new Response("Unexpected request in fabricated-account test.", { status: 404 });
};

before(() => { globalThis.fetch = fakeFetch; });
beforeEach(() => {
  requests = [];
  usageQueue = [];
  usageHangs = false;
  streamStatus = 200;
  renewal = null;
  streamBody = responseEvents();
  usageBody = {
    rate_limit: {
      primary_window: { used_percent: 36, limit_window_seconds: 18_000, reset_after_seconds: 300 },
      secondary_window: { used_percent: 42, limit_window_seconds: 604_800, reset_after_seconds: 1_800 },
    },
  };
});
after(() => {
  globalThis.fetch = originalFetch;
  rmSync(folder, { recursive: true, force: true });
});

function client(name: string, withKey = false) {
  const secrets = new Secrets(join(folder, `${name}.json`), cipher);
  if (withKey) secrets.set("key-chatgpt", "fabricated-saved-api-key");
  const chatgpt = new ChatGpt(secrets, () => secrets.get("key-chatgpt"));
  return { secrets, chatgpt };
}

async function saveCodex(secrets: Secrets, expires = Date.now() + 3_600_000) {
  const store = new PiCredentials(secrets);
  await store.modify("openai-codex", async () => ({
    type: "oauth",
    access: token(),
    refresh: "fabricated-refresh-token",
    expires,
    accountId: "fabricated-account-id",
  }));
}

const job = {
  kind: "judge" as const,
  system: "Judge one invented ad.",
  input: "<ad>Fabricated analyst role</ad>",
  schema: { type: "object", properties: { fit: { enum: ["weak"] } }, required: ["fit"], additionalProperties: false },
};

test("Pi browser sign-in uses plyst as originator and encrypts the fabricated Codex credential", async () => {
  const { secrets, chatgpt } = client("browser-sign-in");
  let address = "";
  const result = await chatgpt.signIn({
    method: "browser",
    signal: new AbortController().signal,
    open: (url) => { address = url; },
    show: () => assert.fail("browser sign-in should not show a device code"),
    paste: async () => "fabricated-authorization-code",
  });
  const authorization = new URL(address);
  assert.equal(authorization.hostname, "auth.openai.com");
  assert.equal(authorization.searchParams.get("originator"), "plyst");
  assert.deepEqual(result, { ok: true });
  assert.equal((await chatgpt.state()).signedIn, true);
  assert.ok(requests.some((request) => request.url.pathname.endsWith("/oauth/token") && request.body.includes("fabricated-authorization-code")));
  const stored = readFileSync(join(folder, "browser-sign-in.json"), "utf8");
  for (const secret of [token(), "fabricated-refresh-token", "fabricated-account-id"]) {
    assert.ok(!stored.includes(secret) && !stored.includes(Buffer.from(secret).toString("base64")), "a fabricated credential is readable on disk");
  }
});

test("Pi device-code sign-in shows and opens the returned code page", async () => {
  const { chatgpt } = client("device-sign-in");
  let shown = "";
  let opened = "";
  const result = await chatgpt.signIn({
    method: "device_code",
    signal: new AbortController().signal,
    open: (url) => { opened = url; },
    show: (code) => { shown = code; },
    paste: async () => { throw new Error("device-code flow must not ask for a pasted code"); },
  });
  assert.deepEqual(result, { ok: true });
  assert.equal(shown, "ABCD-EFGH");
  assert.equal(opened, "https://auth.openai.com/codex/device");
  assert.ok(requests.some((request) => request.url.pathname.endsWith("/api/accounts/deviceauth/usercode")));
  assert.ok(requests.some((request) => request.url.pathname.endsWith("/api/accounts/deviceauth/token")));
  assert.ok(requests.some((request) => request.url.pathname.endsWith("/oauth/token")));
});

test("Codex requests use plyst identity, strict JSON, no storage, and the same model and thinking level", async () => {
  const { secrets, chatgpt } = client("codex-run");
  await saveCodex(secrets);
  const reply = await chatgpt.run(job, new AbortController().signal);
  assert.deepEqual(reply.ok && reply.data, { fit: "weak" });
  const sent = requests.find((request) => request.url.hostname === "chatgpt.com" && request.url.pathname.endsWith("/codex/responses"));
  assert.ok(sent);
  const payload = JSON.parse(sent.body);
  assert.equal(payload.model, "gpt-6.1-sol");
  assert.equal(payload.reasoning.effort, "medium");
  assert.equal(payload.store, false);
  assert.deepEqual(payload.text.format, { type: "json_schema", name: "judge", strict: true, schema: job.schema });
  assert.equal(sent.headers.get("user-agent"), "plyst");
  assert.equal(sent.headers.get("chatgpt-account-id"), "fabricated-account-id");
  assert.equal(sent.headers.get("authorization"), `Bearer ${token()}`);
});

test("ChatGPT reads five-hour and weekly counters and never fills a missing number with zero", async () => {
  const { secrets, chatgpt } = client("usage");
  await saveCodex(secrets);
  const full = await chatgpt.left();
  assert.deepEqual(full?.map(({ name, usedPercent }) => [name, usedPercent]), [["five-hours", 36], ["week", 42]]);
  const usageRequest = requests.find((request) => request.url.pathname.endsWith("/wham/usage"));
  assert.ok(usageRequest);
  assert.equal(usageRequest.headers.get("authorization"), `Bearer ${token()}`);
  assert.equal(usageRequest.headers.get("chatgpt-account-id"), "fabricated-account-id");
  assert.equal(usageRequest.headers.get("user-agent"), "plyst");

  usageBody = { rate_limit: { primary_window: { limit_window_seconds: 18_000 }, secondary_window: { used_percent: 67, limit_window_seconds: 604_800 } } };
  assert.deepEqual(await chatgpt.left(), [{ name: "week", usedPercent: 67 }]);
  usageBody = {};
  assert.equal(await chatgpt.left(), null);
});

test("a saved ChatGPT key is used while an environment key is ignored", async () => {
  const prior = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "fabricated-environment-key";
  try {
    const withoutSavedKey = client("environment-only");
    const refused = await withoutSavedKey.chatgpt.run(job, new AbortController().signal);
    assert.equal(refused.ok ? "ok" : refused.trouble, "signed-out");
    assert.equal(requests.some((request) => request.url.hostname === "api.openai.com"), false);

    requests = [];
    const saved = client("saved-key", true);
    const reply = await saved.chatgpt.run(job, new AbortController().signal);
    assert.deepEqual(reply.ok && reply.data, { fit: "weak" });
    const sent = requests.find((request) => request.url.hostname === "api.openai.com" && request.url.pathname.endsWith("/responses"));
    assert.ok(sent);
    assert.equal(sent.headers.get("authorization"), "Bearer fabricated-saved-api-key");
    assert.notEqual(sent.headers.get("authorization"), "Bearer fabricated-environment-key");
  } finally {
    if (prior === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prior;
  }
});

test("a Codex usage-limit response carries the service's reset reading", async () => {
  const { secrets, chatgpt } = client("limit");
  await saveCodex(secrets);
  streamStatus = 429;
  streamBody = JSON.stringify({ error: { code: "FreeUsageLimitError", message: "Monthly usage limit reached" } });
  usageQueue = [
    { rate_limit: { primary_window: { used_percent: 68, limit_window_seconds: 18_000, reset_after_seconds: 600 } } },
    { rate_limit: { primary_window: { used_percent: 100, limit_window_seconds: 18_000, reset_after_seconds: 600 } } },
  ];
  const before = Date.now();
  const reply = await chatgpt.run(job, new AbortController().signal);
  assert.equal(reply.ok ? "ok" : reply.trouble, "limit");
  assert.ok(!reply.ok && reply.resetsAt);
  assert.ok(Date.parse(reply.resetsAt!) >= before + 600_000);
  assert.ok(Date.parse(reply.resetsAt!) <= Date.now() + 600_000);
});

// Bug: Pi's words for a failed request leave the status out, so each of these was "unknown".
test("ChatGPT's status names a refused request, whatever words come with it", async () => {
  const { secrets, chatgpt } = client("statuses");
  await saveCodex(secrets);
  streamBody = JSON.stringify({ error: { message: "Something on our side went differently." } });
  for (const [status, trouble] of [[401, "signed-out"], [403, "refused"], [500, "busy"], [503, "busy"]] as const) {
    streamStatus = status;
    const reply = await chatgpt.run(job, new AbortController().signal);
    assert.equal(reply.ok ? "ok" : reply.trouble, trouble, String(status));
  }
});

// Bug: a short burst's 429 was kept as a reached limit, which stops the AI for hours.
test("a 429 is a reached limit only when the reading is full or cannot be read", async () => {
  const { secrets, chatgpt } = client("burst");
  await saveCodex(secrets);
  streamStatus = 429;
  streamBody = JSON.stringify({ error: { code: "rate_limit_exceeded", message: "Slow down." } });
  const roomLeft = await chatgpt.run(job, new AbortController().signal);
  assert.equal(roomLeft.ok ? "ok" : roomLeft.trouble, "busy");
  usageBody = {};
  const unread = await chatgpt.run(job, new AbortController().signal);
  assert.equal(unread.ok ? "ok" : unread.trouble, "limit");
});

// Intent: a new sign-in is asked for only on proof that the old one ended.
// The ask: "reading a CV with an AI cannot be cancelled, so add a stop". The plan is read before a CV is sent.
// Without the stop that reading holds the job for 45 seconds.
test("a stop while ChatGPT's plan is read ends the job at once and sends nothing", { timeout: 10_000 }, async () => {
  const { secrets, chatgpt } = client("stopped");
  await saveCodex(secrets);
  usageHangs = true;
  const stop = new AbortController();
  const running = chatgpt.run(job, stop.signal);
  while (!requests.some((request) => request.url.pathname.endsWith("/wham/usage"))) await new Promise((resolve) => setImmediate(resolve));
  stop.abort();
  const reply = await running;
  assert.equal(reply.ok ? "ok" : reply.trouble, "stopped");
  assert.equal(requests.filter((request) => request.url.pathname.endsWith("/codex/responses")).length, 0);
});

// The ask: ChatGPT, Google and Grok have read no CV yet, "so prove this with stand-ins".
test("the longest CV reaches ChatGPT whole, and the facts it states come back", async () => {
  const { secrets, chatgpt } = client("cv");
  await saveCodex(secrets);
  streamBody = responseEvents(JSON.stringify(factsOfIt));
  const reply = await chatgpt.run(extractJob(longestText), new AbortController().signal);
  const sent = requests.find((request) => request.url.pathname.endsWith("/codex/responses"))!;
  assert.ok(JSON.parse(sent.body).input.at(-1).content[0].text === longestText);
  assert.deepEqual(borneOut(reply.ok && reply.data, longestText).map((one) => one.text), ["Ingrid Solheim"]);
});

test("a renewal that fails ends the sign-in only when the company refuses it", async () => {
  const { secrets, chatgpt } = client("renewal");
  const cases = [
    [{ status: 400, body: JSON.stringify({ error: "invalid_grant" }) }, "signed-out"],
    [{ status: 401, body: JSON.stringify({ error: { code: "refresh_token_expired" } }) }, "signed-out"],
    [{ status: 503, body: "Service Unavailable" }, "busy"],
    [{ status: 429, body: "Too Many Requests" }, "busy"],
    [new DOMException("The operation was aborted due to timeout", "TimeoutError"), "no-answer"],
    [new TypeError("fetch failed"), "offline"],
  ] as const;
  for (const [answer, trouble] of cases) {
    await saveCodex(secrets, Date.now() - 1_000);
    renewal = answer;
    const reply = await chatgpt.run(job, new AbortController().signal);
    assert.equal(reply.ok ? "ok" : reply.trouble, trouble, "status" in answer ? String(answer.status) : answer.name);
  }
  assert.equal(requests.some((request) => request.url.pathname.endsWith("/codex/responses")), false);
});

test("disconnect removes only the Codex credential and does not call a provider", async () => {
  const { secrets, chatgpt } = client("disconnect", true);
  await saveCodex(secrets);
  secrets.set("chatgpt", "fabricated-legacy-token");
  requests = [];
  await chatgpt.signOut();
  assert.equal((await new PiCredentials(secrets).read("openai-codex")), undefined);
  assert.equal(secrets.get("key-chatgpt"), "fabricated-saved-api-key");
  assert.equal(secrets.get("chatgpt"), null);
  assert.equal(requests.length, 0);
});
