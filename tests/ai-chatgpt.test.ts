// Intent: the ask for ChatGPT: "ChatGPT is asked directly"; "a refused sign-in gets one retry with the
// kept client ID, then a new registration, and a clear message that ChatGPT needs a paid plan"; "the
// ChatGPT one is encrypted". The stand-in answers as OpenAI's guide for open-source apps says, and
// refuses the last step with the 400 invalid_grant that the test night met twice.
import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { ChatGpt } from "../src/ai/chatgpt.ts";
import { Secrets } from "../src/ai/secrets.ts";

const folder = mkdtempSync(join(tmpdir(), "plyst-chatgpt-"));
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
let refuse = true;
let nonce = "";
let at = "";
// What the stand-in answers next, and every request it got.
let expires = 3600;
const PLAN = "chatgpt.tokens.use.direct email offline_access openid profile resource.invoke";
let scope = PLAN;
let dead = false;
let responses: { status: number; body: string } = { status: 200, body: "" };
const asked: { url: string; body: string }[] = [];
const server = createServer((request, response) => {
  const reply = (status: number, body: object) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  if (request.url === "/discovery") return reply(200, { issuer: at, jwks_uri: `${at}/keys`, revocation_endpoint: `${at}/revoke` });
  if (request.url === "/keys") return reply(200, { keys: [{ ...publicKey.export({ format: "jwk" }), kid: "one" }] });
  let body = "";
  request.on("data", (chunk) => (body += chunk)).on("end", () => {
    asked.push({ url: request.url!, body });
    if (request.url === "/models") return reply(200, { models: [{ slug: "made-up-hidden", visibility: "hide" }, { slug: "made-up-model", visibility: "list" }] });
    if (request.url === "/responses") return response.writeHead(responses.status).end(responses.body);
    if (request.url === "/revoke") return reply(200, {});
    if (dead && body.includes("grant_type=refresh_token")) return reply(400, { error: "refresh_token_reused" });
    if (refuse) return reply(400, { error: "invalid_grant" });
    const signed = `${encode({ alg: "RS256", kid: "one" })}.${encode({ iss: at, aud: new URLSearchParams(body).get("client_id"), exp: Date.now() / 1000 + 600, nonce })}`;
    reply(200, {
      id_token: `${signed}.${sign("sha256", Buffer.from(signed), privateKey).toString("base64url")}`,
      access_token: "made-up-access-token",
      refresh_token: "made-up-refresh-token",
      expires_in: expires,
      scope,
    });
  });
});
before(async () => {
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  at = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => {
  server.close();
  rmSync(folder, { recursive: true, force: true });
});

const key = randomBytes(32);
const cipher = {
  available: () => true,
  encrypt: (text: string) => {
    const iv = randomBytes(16);
    const made = createCipheriv("aes-256-cbc", key, iv);
    return Buffer.concat([iv, made.update(text), made.final()]);
  },
  decrypt: (data: Buffer) => {
    const made = createDecipheriv("aes-256-cbc", key, data.subarray(0, 16));
    return Buffer.concat([made.update(data.subarray(16)), made.final()]).toString();
  },
};

// Plays the person: notes the address plyst opens and comes back to it as OpenAI's page would.
async function press(chatGpt: ChatGpt) {
  let asked = new URLSearchParams();
  const result = await chatGpt.signIn({
    signal: new AbortController().signal,
    show: () => {},
    paste: async () => "",
    open: (address) => {
      asked = new URL(address).searchParams;
      nonce = asked.get("nonce")!;
      const back = new URL(asked.get("redirect_uri")!);
      back.search = String(new URLSearchParams({ code: "made-up-code", state: asked.get("state")!, ...(asked.get("client_id") === "dynamic_agent_client" ? { client_id: "oaiapp_first" } : {}) }));
      void fetch(back);
    },
  });
  return { result, asked };
}

test("a refused sign-in keeps its client ID for one more press, then registers anew", async () => {
  const secrets = new Secrets(join(folder, "secrets.json"), cipher);
  const chatGpt = new ChatGpt(secrets, () => null, { auth: at, discovery: `${at}/discovery`, api: at });

  const first = await press(chatGpt);
  const second = await press(chatGpt);
  const third = await press(chatGpt);
  for (const { result } of [first, second, third]) assert.equal(result.ok === false && result.trouble, "refused");
  assert.deepEqual([first, second, third].map(({ asked }) => asked.get("client_id")), ["dynamic_agent_client", "oaiapp_first", "dynamic_agent_client"]);
  // Fresh secret values for every press, and the same computer each time.
  for (const name of ["state", "nonce", "code_challenge"]) assert.equal(new Set([first, second, third].map(({ asked }) => asked.get(name))).size, 3, name);
  assert.equal(new Set([first, second, third].map(({ asked }) => asked.get("ext_agent_host_id"))).size, 1);
  assert.equal((await chatGpt.state()).signedIn, false);

  refuse = false;
  assert.deepEqual((await press(chatGpt)).result, { ok: true });
  assert.equal((await chatGpt.state()).signedIn, true);
  const stored = readFileSync(join(folder, "secrets.json"), "utf8");
  for (const secret of ["made-up-access-token", "made-up-refresh-token"]) {
    assert.ok(!stored.includes(secret) && !stored.includes(Buffer.from(secret).toString("base64")), "a token is readable on disk");
  }
});

const job = { kind: "judge" as const, system: "Judge one ad.", input: "<ad>Data analyst in Berlin</ad>", schema: { type: "object" } };
const events = (...all: object[]) => all.map((event) => `event: x\ndata: ${JSON.stringify(event)}\n\n`).join("");
const signedIn = (name: string) => {
  const secrets = new Secrets(join(folder, name), cipher);
  return { secrets, chatGpt: new ChatGpt(secrets, () => null, { auth: at, discovery: `${at}/discovery`, api: at }) };
};
const trouble = async (chatGpt: ChatGpt) => {
  const reply = await chatGpt.run(job, new AbortController().signal);
  return reply.ok ? "ok" : reply.trouble;
};

// The error names are those of OpenAI's guide for open-source apps, "Errors and recovery".
test("a ChatGPT job streams its answer, and each refusal gets its own name", async () => {
  refuse = false;
  const { chatGpt } = signedIn("job.json");
  await press(chatGpt);
  responses = { status: 200, body: events({ type: "response.output_text.delta", delta: '{"fit":' }, { type: "response.output_text.delta", delta: '"weak"}' }, { type: "response.completed" }) };
  const reply = await chatGpt.run(job, new AbortController().signal);
  assert.deepEqual(reply.ok && reply.data, { fit: "weak" });
  const sent = JSON.parse(asked.findLast((request) => request.url === "/responses")!.body);
  assert.deepEqual([sent.model, sent.store, sent.stream, sent.text.format.strict], ["made-up-model", false, true, true]);

  for (const [name, status, code] of [
    ["limit", 429, "subscription_sharing_usage_limit_exceeded"],
    ["limit", 429, "insufficient_quota"],
    ["busy", 429, "rate_limit_exceeded"],
    ["refused", 403, "subscription_sharing_user_not_eligible"],
    ["busy", 503, "subscription_sharing_usage_unavailable"],
  ] as const) {
    responses = { status, body: JSON.stringify({ error: { code } }) };
    assert.equal(await trouble(chatGpt), name, code);
  }
  responses = { status: 200, body: events({ type: "response.failed", response: { error: { code: "subscription_sharing_usage_limit_exceeded" } } }) };
  assert.equal(await trouble(chatGpt), "limit");
});

test("jobs at the same moment refresh the sign-in once, and the registration outlasts it", async () => {
  refuse = false;
  expires = 0;
  const { chatGpt } = signedIn("refresh.json");
  await press(chatGpt);
  responses = { status: 200, body: events({ type: "response.output_text.delta", delta: "{}" }, { type: "response.completed" }) };
  asked.length = 0;
  assert.deepEqual(await Promise.all([trouble(chatGpt), trouble(chatGpt)]), ["ok", "ok"]);
  assert.equal(asked.filter((request) => request.body.includes("grant_type=refresh_token")).length, 1);

  dead = true;
  assert.deepEqual(await Promise.all([trouble(chatGpt), trouble(chatGpt)]), ["signed-out", "signed-out"]);
  assert.equal((await chatGpt.state()).signedIn, false);
  dead = false;
  expires = 3600;
  await chatGpt.signOut();
  assert.equal((await press(chatGpt)).asked.get("client_id"), "oaiapp_first");
});

// Plays a page that does not finish the sign-in: it comes back with the given words instead of a code.
async function pressAndGet(chatGpt: ChatGpt, words: Record<string, string>) {
  let asked = new URLSearchParams();
  const result = await chatGpt.signIn({
    signal: new AbortController().signal,
    show: () => {},
    paste: async () => "",
    open: (address) => {
      asked = new URL(address).searchParams;
      const back = new URL(asked.get("redirect_uri")!);
      back.search = String(new URLSearchParams({ state: asked.get("state")!, ...words }));
      void fetch(back);
    },
  });
  return { result, asked };
}

test("a registration that gets nowhere is dropped, and one whose plan is not allowed is kept", async () => {
  refuse = false;
  const { chatGpt } = signedIn("account.json");
  const used = async () => (await press(chatGpt)).asked.get("client_id");
  const failures: Record<string, string>[] = [{ error: "access_denied" }, { code: "made-up-code", client_id: "oaiapp_other" }];
  for (const words of failures) {
    await press(chatGpt);
    assert.equal((await pressAndGet(chatGpt, words)).asked.get("client_id"), "oaiapp_first");
    assert.equal(await used(), "dynamic_agent_client");
  }

  const without = signedIn("no-plan.json").chatGpt;
  scope = "openid";
  assert.equal((await press(without)).result.ok, false);
  scope = PLAN;
  assert.equal((await press(without)).asked.get("client_id"), "oaiapp_first");
});

test("a stray request to the sign-in's address is turned away", async () => {
  refuse = false;
  const { chatGpt } = signedIn("stray.json");
  let stray = 0;
  const result = await chatGpt.signIn({
    signal: new AbortController().signal,
    show: () => {},
    paste: async () => "",
    open: (address) => {
      const asked = new URL(address).searchParams;
      nonce = asked.get("nonce")!;
      const back = new URL(asked.get("redirect_uri")!);
      void new Promise<number>((done) => get({ host: back.hostname, port: back.port, path: "//" }, (answer) => done(answer.statusCode!))).then((status) => {
        stray = status;
        back.search = String(new URLSearchParams({ code: "made-up-code", state: asked.get("state")!, client_id: "oaiapp_first" }));
        void fetch(back);
      });
    },
  });
  assert.equal(stray, 404);
  assert.deepEqual(result, { ok: true });
});

test("a sign-in that cannot be saved ends in a failure, not an exception", async () => {
  const chatGpt = new ChatGpt(new Secrets(join(folder, "cannot.json"), { ...cipher, available: () => false }), () => null, { auth: at, discovery: `${at}/discovery`, api: at });
  const { result } = await press(chatGpt);
  assert.equal(result.ok, false);
});

test("without encryption nothing is saved", () => {
  const secrets = new Secrets(join(folder, "none.json"), { ...cipher, available: () => false });
  assert.throws(() => secrets.set("chatgpt", "made-up"), /cannot encrypt/);
});
