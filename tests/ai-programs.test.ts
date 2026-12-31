// Intent: The approved Claude isolation, Agent SDK and error-handling requirements, plus the
// existing Google and Grok process-boundary behavior. Fake executables and SDK messages use invented data.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Options, Query } from "@anthropic-ai/claude-agent-sdk";
import { after, test } from "node:test";
import { Claude } from "../src/ai/claude.ts";
import { Google } from "../src/ai/google.ts";
import { GrokBuild } from "../src/ai/grok-build.ts";
import { Grok } from "../src/ai/grok.ts";
import { AiHost } from "../src/ai/host.ts";
import { locate } from "../src/ai/program.ts";
import type { Job, Reply } from "../src/ai/types.ts";
import { borneOut, extractJob } from "../src/profile/extract.ts";
import { factsOfIt, longestText } from "./made-cvs.ts";

const made: string[] = [];
after(() => made.forEach((folder) => rmSync(folder, { recursive: true, force: true })));

const job: Job = {
  kind: "judge",
  system: "Judge one ad for this person.",
  input: "F01 (skill): daily SQL since 2021\n<ad id=\"A01\">Data analyst in Berlin</ad>",
  schema: { type: "object", additionalProperties: false, required: ["fit"], properties: { fit: { type: "string" } } },
};
const lines = (...events: object[]) => events.map((event) => JSON.stringify(event)).join("\n") + "\n";

function standIn(script: object[], env: NodeJS.ProcessEnv = {}) {
  const folder = mkdtempSync(join(tmpdir(), "plyst-stand-in-"));
  made.push(folder);
  writeFileSync(join(folder, "script.json"), JSON.stringify(script));
  const home = join(folder, "home");
  const terminalProfile = join(folder, "terminal-profile");
  return {
    options: {
      command: () => ({ file: process.execPath, args: [join(import.meta.dirname, "stand-in.ts"), folder] }),
      env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: terminalProfile, ...env },
      work: join(folder, "work"),
    },
    calls: () => readFileSync(join(folder, "calls.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { args: string[]; stdin: string; env: Record<string, string> }),
  };
}

function claudeQuery(events: object[], calls: { prompt: string; options: Options }[] = [], error?: Error) {
  return (input: { prompt: string; options: Options }) => {
    calls.push(input);
    let closed = false;
    return {
      async *[Symbol.asyncIterator]() {
        for (const event of events) {
          if (closed) return;
          yield event;
        }
        if (error) throw error;
      },
      close() { closed = true; },
    } as unknown as Query;
  };
}

const accepted = (version: string | null) => ({ read: () => version, write: () => {} });
const init = (tools: string[], servers: object[] = []) => ({ type: "system", subtype: "init", tools, mcp_servers: servers });
const limitEvent = (five: number, week: number, status = "allowed") => ({
  type: "rate_limit_event",
  rate_limit_info: { status, resetsAt: 1798092668, unifiedWindows: { five_hour: { utilization: five, resetsAt: 1798092668 }, seven_day: { utilization: week, resetsAt: 1798392668 } } },
});
const version = { when: "--version", stdout: "2.1.356 (Claude Code)\n" };
const flagValue = (args: string[], flag: string) => {
  assert.ok(args.includes(flag), `${flag} is missing`);
  return args[args.indexOf(flag) + 1];
};

test("Claude's Agent SDK starts the installed client with an isolated account and strict answer schema", async () => {
  const program = standIn([version], { ANTHROPIC_API_KEY: "fabricated-terminal-key", CLAUDECODE: "1" });
  const calls: { prompt: string; options: Options }[] = [];
  const events = [init(["StructuredOutput"]), limitEvent(0.09, 0.15), { type: "result", is_error: false, structured_output: { fit: "weak" } }];
  const reply = await new Claude(program.options, accepted("2.1.356"), "account-1", claudeQuery(events, calls)).run(job, new AbortController().signal);

  assert.deepEqual(reply.ok && reply.data, { fit: "weak" });
  assert.deepEqual(reply.left?.map((window) => [window.name, window.usedPercent]), [["five-hours", 9], ["week", 15]]);
  assert.equal(calls.length, 1);
  const run = calls[0]!;
  assert.equal(run.prompt, job.input);
  assert.equal(run.options.cwd, join(program.options.work, "empty"));
  assert.equal(run.options.systemPrompt, job.system);
  assert.deepEqual(run.options.outputFormat, { type: "json_schema", schema: job.schema });
  assert.equal(run.options.model, "claude-opus-5-6");
  assert.equal(run.options.effort, "medium");
  assert.deepEqual(run.options.tools, []);
  assert.deepEqual(run.options.settingSources, []);
  assert.equal(run.options.strictMcpConfig, true);
  assert.equal(run.options.persistSession, false);
  assert.deepEqual(run.options.extraArgs, { "disable-slash-commands": null, "permission-prompts": "none" });
  assert.ok(run.options.maxTurns! > 1, "the answer's own tool call needs a turn");
  assert.equal(run.options.pathToClaudeCodeExecutable, program.options.command()!.file);
  assert.equal(run.options.env?.CLAUDE_CONFIG_DIR, join(program.options.env.USERPROFILE!, ".claude-plyst-account-1"));
  assert.equal(run.options.env?.CLAUDE_CODE_MAX_RETRIES, "2");
  assert.equal(run.options.env?.DISABLE_AUTOUPDATER, "1");
  assert.equal(run.options.env?.DISABLE_PROMPT_CACHING, "1");
  assert.equal(run.options.env?.ANTHROPIC_API_KEY, undefined);
  assert.equal(run.options.env?.CLAUDECODE, undefined);
  assert.equal(run.options.env?.CLAUDE_CODE_ENTRYPOINT, "plyst");
  assert.equal(run.options.env?.CLAUDE_CODE_DISABLE_AUTO_MEMORY, "1");
  assert.equal(run.options.env?.CLAUDE_CODE_DISABLE_TERMINAL_TITLE, "1");
  assert.ok(!program.calls().some((call) => call.env.CLAUDE_CONFIG_DIR === program.options.env.CLAUDE_CONFIG_DIR));
});

test("an AI that starts with tools of its own is not trusted with an answer", async () => {
  const claude = standIn([version]);
  const grok = standIn([{ when: "--version", stdout: "grok 1.0.116" }, { when: "--json-schema", stdout: lines(init(["run_terminal_cmd"]), { type: "result", is_error: false, structured_output: { fit: "strong" } }) }]);
  const unsafeClaude = await new Claude(claude.options, accepted("2.1.356"), "default", claudeQuery([
    init(["Bash", "StructuredOutput"]), { type: "result", is_error: false, structured_output: { fit: "strong" } },
  ])).run(job, new AbortController().signal);
  const unsafeGrok = await new GrokBuild(grok.options).run(job, new AbortController().signal);
  for (const reply of [unsafeClaude, unsafeGrok]) assert.equal(reply.ok === false && reply.trouble, "needs-update");

  // Closed at the first message, before the program can do anything with what it should not have.
  let taken = 0;
  const events = [init(["Bash"]), { type: "assistant" }, { type: "result", is_error: false }];
  await new Claude(claude.options, accepted("2.1.356"), "default", () => ({
    async *[Symbol.asyncIterator]() {
      for (const event of events) {
        taken += 1;
        yield event;
      }
    },
    close() {},
  }) as unknown as Query).run(job, new AbortController().signal);
  assert.equal(taken, 1);
});

test("an answer counts only after its program listed the tools it started with", async () => {
  const answer = { type: "result", is_error: false, structured_output: { fit: "strong" } };
  for (const events of [[answer], [{ type: "system", subtype: "init" }, answer]]) {
    const stdout = lines(...events);
    const claude = new Claude(standIn([version]).options, accepted("2.1.356"), "default", claudeQuery(events));
    const grok = new GrokBuild(standIn([{ when: "--json-schema", stdout }]).options);
    for (const [provider, reply] of [
      ["Claude", await claude.run(job, new AbortController().signal)],
      ["Grok", await grok.run(job, new AbortController().signal)],
    ] as const) assert.equal(reply.ok === false && reply.trouble, "needs-update", provider);
  }
  const claudeWithEmptyTools = await new Claude(
    standIn([version]).options,
    accepted("2.1.356"),
    "default",
    claudeQuery([init([]), answer]),
  ).run(job, new AbortController().signal);
  assert.equal(claudeWithEmptyTools.ok === false && claudeWithEmptyTools.trouble, "needs-update", "Claude");
});

test("a Claude Code that plyst has not seen is checked for free before it gets a job", async () => {
  const program = standIn([
    { when: "--version", stdout: "2.1.999 (Claude Code)\n" },
    { when: "/usage", stdout: lines(init(["Bash"])) },
    { when: "auth status", stdout: JSON.stringify({ loggedIn: true }) },
  ]);
  const reply = await new Claude(program.options, accepted("2.1.356")).run(job, new AbortController().signal);
  assert.equal(reply.ok === false && reply.trouble, "needs-update");
  assert.ok(!program.calls().some((call) => call.args.includes("--system-prompt")), "the job was sent");
});

test("Claude's refusals each get their own name", async () => {
  const failed = (error: string, status: number | null, result: string) =>
    [{ type: "assistant", error }, { type: "result", is_error: true, api_error_status: status, result }];
  const readings: [string, object[]][] = [
    ["limit", [limitEvent(1, 0.31, "rejected"), ...failed("rate_limit", 429, "You've hit your 5-hour limit · resets 7:11am")]],
    ["signed-out", failed("authentication_failed", null, "Not logged in · Please run /login")],
    ["offline", failed("server_error", null, "API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)")],
    ["refused", failed("oauth_org_not_allowed", 403, "Claude Code can't use your Claude subscription")],
    ["busy", failed("server_error", 529, "API Error: 529 Overloaded.")],
  ];
  for (const [trouble, events] of readings) {
    // Claude Code ends with an error after an error result, and the SDK throws once it has handed it over.
    const query = claudeQuery(events, [], new Error("Claude Code process exited with code 1"));
    const reply = await new Claude(standIn([version]).options, accepted("2.1.356"), "default", query).run(job, new AbortController().signal);
    assert.equal(reply.ok === false && reply.trouble, trouble);
    if (trouble === "limit") assert.equal(reply.ok === false && reply.resetsAt, new Date(1798092668000).toISOString());
  }
});

const usage = (remaining: number) => JSON.stringify({
  command: {
    data: {
      groups: [
        { name: "Gemini Models", buckets: [{ id: "gemini-weekly", window: "weekly", remaining_fraction: remaining, reset_time: "2026-12-31T08:15:22Z" }] },
        { name: "Claude and GPT models", buckets: [{ id: "3p-weekly", window: "weekly", remaining_fraction: 0 }] },
      ],
    },
  },
});
const googleRun = (run: object, asked: object) => standIn([
  { when: "--version", stdout: "1.6.2\n" },
  { when: "usage --json", ...asked },
  { when: "--input-format", ...run },
]);
const googleSays = (error: string) => ({ stdout: lines({ event: "result", result: { status: "ERROR", error } }), code: 1 });

test("Google's error is named only after its limits were read", async () => {
  const offline = { stderr: "Error: dial tcp: lookup cloudcode-pa.googleapis.com: no such host", code: 1 };
  const readings: [string, object, object][] = [
    ["offline", googleSays("invalid model selection"), offline],
    ["needs-update", googleSays("invalid model selection"), { stdout: usage(0.5) }],
    ["refused", googleSays("RESOURCE_EXHAUSTED (code 429)"), { stdout: usage(0.5) }],
    ["limit", googleSays("RESOURCE_EXHAUSTED (code 429)"), { stdout: usage(0) }],
    ["signed-out", { stderr: "Error: not signed in; run 'agy.exe login' to sign in", code: 1 }, { stderr: "Error: Please sign in to view account usage.", code: 1 }],
  ];
  for (const [trouble, run, asked] of readings) {
    const program = googleRun(run, asked);
    const reply = await new Google(program.options).run(job, new AbortController().signal);
    assert.equal(reply.ok === false && reply.trouble, trouble);
    assert.ok(program.calls().some((call) => call.args[0] === "usage"), "the limits were not read");
  }
});

test("Google's answer counts only when its program did nothing but answer", async () => {
  const answered = (...steps: string[]) => ({
    stdout: lines(...steps.map((step_type) => ({ event: "step_update", step_update: { step_type } })), { event: "result", result: { status: "SUCCESS", structured_output: { fit: "weak" } } }),
  });
  const clean = googleRun(answered("user_input", "error_message", "checkpoint", "agent_response", "finish"), { stdout: usage(0.4633) });
  const reply = await new Google(clean.options).run(job, new AbortController().signal);
  assert.deepEqual(reply.ok && reply.data, { fit: "weak" });
  assert.deepEqual(reply.left?.map((window) => [window.name, window.usedPercent]), [["week", 54]]);
  const run = clean.calls().find((call) => call.args.includes("--input-format"))!;
  assert.ok(!run.args.some((arg) => arg.includes("daily SQL")), "a fact about the person is on the command line");
  assert.match(run.stdin, /daily SQL/);
  assert.deepEqual(JSON.parse(flagValue(run.args, "--settings")).permissions.deny.filter((rule: string) => /^(command|read_file|write_file|read_url|mcp)\(\*\)$/.test(rule)).length, 5);

  const acted = googleRun(answered("user_input", "tool", "finish"), { stdout: usage(0.4) });
  const second = await new Google(acted.options).run(job, new AbortController().signal);
  assert.equal(second.ok === false && second.trouble, "bad-answer");
});

// The ask: ChatGPT, Google and Grok have read no CV yet, "so prove this with stand-ins".
test("the longest CV reaches Google's and xAI's programs whole, and the facts it states come back", async () => {
  const names = (reply: Reply) => borneOut(reply.ok && reply.data, longestText).map((one) => one.text);
  const google = googleRun({ stdout: lines({ event: "result", result: { status: "SUCCESS", structured_output: factsOfIt } }) }, { stdout: usage(0.5) });
  assert.deepEqual(names(await new Google(google.options).run(extractJob(longestText), go())), ["Ingrid Solheim"]);
  const { stdin } = google.calls().find((call) => call.args.includes("--input-format"))!;
  assert.ok(JSON.parse(stdin).message.content.endsWith(`\n\n${longestText}`));

  const grok = standIn([{ when: "--json-schema", stdout: lines(init([]), { type: "result", is_error: false, structured_output: factsOfIt }) }]);
  assert.deepEqual(names(await new GrokBuild(grok.options).run(extractJob(longestText), go())), ["Ingrid Solheim"]);
  assert.ok(grok.calls()[0]!.stdin === longestText);
});

test("Grok Build has no tools named back on and a time limit of its own", async () => {
  // No call is read from this one: a busy computer can end it before the stand-in has noted its start.
  const grok = new GrokBuild(standIn([{ when: "--json-schema", hang: true }]).options);
  grok.timeoutMs = 1500;
  const reply = await grok.run(job, new AbortController().signal);
  assert.equal(reply.ok === false && reply.trouble, "no-answer");

  const answered = standIn([{ when: "--json-schema", code: 1 }]);
  await new GrokBuild(answered.options).run(job, new AbortController().signal);
  const run = answered.calls()[0];
  assert.equal(flagValue(run.args, "--tools"), "todo_write");
  assert.equal(flagValue(run.args, "--disallowed-tools"), "todo_write,search_tool,use_tool,Agent");
  const denied = run.args.flatMap((arg, at) => (run.args[at - 1] === "--deny" ? [arg] : []));
  assert.deepEqual(denied, ["Bash", "Read", "Edit", "Write", "Grep", "WebFetch", "WebSearch", "MCPTool"]);
  assert.equal(run.env.GROK_CLAUDE_HOOKS_ENABLED, "false");
  assert.equal(run.stdin, job.input);

  const signedOut = standIn([{ when: "--json-schema", stderr: "Error: Not signed in. To authenticate without a browser, run:\n  grok login --device-code", code: 1 }]);
  const refused = await new GrokBuild(signedOut.options).run(job, new AbortController().signal);
  assert.equal(refused.ok === false && refused.trouble, "signed-out");
});

test("a program is found where its installer puts it, and reported missing when it is nowhere", () => {
  const home = join("C:", "Users", "jana");
  const env = { PATH: "", USERPROFILE: home, LOCALAPPDATA: join(home, "AppData", "Local") };
  const installed = join(home, "AppData", "Local", "agy", "bin", "agy.exe");
  assert.deepEqual(locate("google", env, "win32", (path) => path === installed), { file: installed });
  assert.equal(locate("google", env, "win32", () => false), null);
});

const go = () => new AbortController().signal;

// What Claude Code 2.1.356 answered to `auth status --json` and `/usage` with a made-up key and a plan's absence.
const noLimits = { type: "result", is_error: false, result: "Estimated cost: $0.0000" };
const signedInAs = (authMethod: string) => JSON.stringify({ loggedIn: true, authMethod });

test("a new Claude Code that shows no plan limits where a plan has them gets no job and is not remembered", async () => {
  for (const [status, trouble] of [[signedInAs("claude.ai"), "no-limits"], [JSON.stringify({ loggedIn: false }), "signed-out"]] as const) {
    const program = standIn([
      { when: "--version", stdout: "2.1.999 (Claude Code)\n" },
      { when: "/usage", stdout: lines(init([]), noLimits) },
      { when: "auth status", stdout: status },
    ]);
    const remembered: string[] = [];
    const reply = await new Claude(program.options, { read: () => null, write: (seen) => remembered.push(seen) }).run(job, go());
    assert.equal(reply.ok === false && reply.trouble, trouble);
    assert.deepEqual(remembered, []);
  }
});

test("a Claude Code signed in to a pay-per-use account says so and gets the job", async () => {
  const program = standIn([
    { when: "--version", stdout: "2.1.999 (Claude Code)\n" },
    { when: "/usage", stdout: lines(init([]), noLimits) },
    { when: "auth status", stdout: signedInAs("api_key") },
  ]);
  const claude = new Claude(program.options, accepted(null), "default", claudeQuery([
    init(["StructuredOutput"]), { type: "result", is_error: false, structured_output: { fit: "weak" } },
  ]));
  assert.equal((await claude.state()).perUse, true);
  const reply = await claude.run(job, go());
  assert.deepEqual(reply.ok && reply.data, { fit: "weak" });
  assert.equal(reply.left, null);
});

test("Claude never reads or changes a terminal profile", async () => {
  const program = standIn([version, { when: "auth status", stdout: signedInAs("claude.ai") }]);
  const terminalProfile = program.options.env.CLAUDE_CONFIG_DIR!;
  mkdirSync(terminalProfile, { recursive: true });
  const marker = join(terminalProfile, "account-marker.txt");
  writeFileSync(marker, "fabricated terminal profile");
  const calls: { prompt: string; options: Options }[] = [];
  const claude = new Claude(program.options, accepted("2.1.356"), "account-1", claudeQuery([
    init(["StructuredOutput"]), { type: "result", is_error: false, structured_output: { fit: "weak" } },
  ], calls));

  assert.equal((await claude.state()).signedIn, true);
  assert.equal((await claude.run(job, new AbortController().signal)).ok, true);
  const ownProfile = join(program.options.env.USERPROFILE!, ".claude-plyst-account-1");
  assert.ok(program.calls().every((call) => call.env.CLAUDE_CONFIG_DIR === ownProfile));
  assert.equal(calls[0]?.options.env?.CLAUDE_CONFIG_DIR, ownProfile);
  assert.equal(program.options.env.CLAUDE_CONFIG_DIR, terminalProfile);
  assert.equal(readFileSync(marker, "utf8"), "fabricated terminal profile");
});

test("Claude ignores a terminal key and gateway setting when checking its account", async () => {
  const program = standIn([version, { when: "auth status", stdout: signedInAs("claude.ai") }], {
    ANTHROPIC_API_KEY: "fabricated-terminal-key",
    CLAUDE_CODE_USE_BEDROCK: "1",
  });
  const state = await new Claude(program.options, accepted("2.1.356"), "account-3").state();
  const ownProfile = join(program.options.env.USERPROFILE!, ".claude-plyst-account-3");
  assert.equal(state.signedIn, true);
  assert.ok(program.calls().every((call) => call.env.CLAUDE_CONFIG_DIR === ownProfile));
  assert.ok(program.calls().every((call) => call.env.ANTHROPIC_API_KEY === undefined));
  assert.ok(program.calls().every((call) => call.env.CLAUDE_CODE_USE_BEDROCK === undefined));
});

test("Claude sign-in opens the provider page and feeds a fabricated code only to its own profile", async () => {
  const program = standIn([
    { when: "auth login", stdout: "Open https://claude.ai/oauth/authorize now\n" },
    version,
    { when: "auth status", stdout: signedInAs("claude.ai") },
  ]);
  const ownProfile = join(program.options.env.USERPROFILE!, ".claude-plyst-account-2");
  let opened = "";
  const claude = new Claude(program.options, accepted("2.1.356"), "account-2", claudeQuery([]));
  const signal = new AbortController();
  const deadline = setTimeout(() => signal.abort(), 5_000);
  let reply;
  try {
    reply = await claude.signIn({
      open: (address) => { opened = address; },
      show: () => {},
      paste: async () => "invented-code",
      signal: signal.signal,
    });
  } finally {
    clearTimeout(deadline);
  }

  assert.deepEqual(reply, { ok: true });
  assert.equal(opened, "https://claude.ai/oauth/authorize");
  const calls = program.calls();
  const login = calls.find((call) => call.args.includes("login"));
  assert.equal(login?.stdin, "invented-code\n");
  assert.equal(login?.env.CLAUDE_CONFIG_DIR, ownProfile);
  assert.equal(login?.env.BROWSER, "plyst-opens-the-page");
  assert.ok(calls.every((call) => call.env.CLAUDE_CONFIG_DIR === ownProfile));
});

test("Claude cancellation stops its fabricated sign-in", async () => {
  const program = standIn([
    { when: "auth login", stdout: "Open https://claude.ai/oauth/authorize now\n" },
    version,
    { when: "auth status", stdout: signedInAs("claude.ai") },
  ]);
  const signal = new AbortController();
  signal.abort();
  const claude = new Claude(program.options, accepted("2.1.356"), "account-4", claudeQuery([]));
  const reply = await claude.signIn({
    open: () => {},
    show: () => {},
    paste: async () => "invented-code",
    signal: signal.signal,
  });
  assert.equal(reply.ok === false && reply.trouble, "stopped");
});

test("a number Claude leaves out stays unknown and breaks nothing", async () => {
  const event = { type: "rate_limit_event", rate_limit_info: { status: "rejected", unifiedWindows: { five_hour: {}, seven_day: {} } } };
  const failed = [{ type: "assistant", error: "rate_limit" }, { type: "result", is_error: true, api_error_status: 429, result: "You've hit your limit" }];
  const reply = await new Claude(standIn([version]).options, accepted("2.1.356"), "default", claudeQuery([event, ...failed])).run(job, go());
  assert.equal(reply.ok === false && reply.trouble, "limit");
  assert.equal(reply.ok === false && reply.resetsAt, undefined);
  assert.equal(reply.left, null);
});

test("Claude's figures are asked for again once they are old or their window has reset", async (context) => {
  const start = Date.parse("2026-12-24T10:00:00Z");
  context.mock.timers.enable({ apis: ["Date"], now: start });
  const window = (utilization: number, after: number) => ({ utilization, resetsAt: start / 1000 + after });
  const event = { type: "rate_limit_event", rate_limit_info: { status: "allowed", unifiedWindows: { five_hour: window(0.09, 120), seven_day: window(0.15, 86_400) } } };
  const report = { usage_report: { rate_limits: { limits: [{ kind: "session", percent: 1 }, { kind: "weekly_all", percent: 16 }] } } };
  const answer = { type: "result", is_error: false, structured_output: { fit: "weak" } };
  const program = standIn([version, { when: "/usage", stdout: lines(report) }]);
  const claude = new Claude(program.options, accepted("2.1.356"), "default", claudeQuery([
    init(["StructuredOutput"]), event, answer,
  ]));
  const five = async () => (await claude.left())?.[0]?.usedPercent;

  await claude.run(job, go());
  assert.equal(await five(), 9);
  context.mock.timers.setTime(start + 121_000);
  assert.equal(await five(), 1, "the window had reset");

  context.mock.timers.setTime(start);
  await claude.run(job, go());
  context.mock.timers.setTime(start + 100_000);
  assert.equal(await five(), 9);
  context.mock.timers.setTime(start - 10 * 60_000);
  await claude.run(job, go());
  context.mock.timers.setTime(start - 4 * 60_000);
  assert.equal(await five(), 1, "the figures were old");
});

test("each Grok Build job reads its own instructions and never a key from the environment", async () => {
  const answer = lines(init([], [{ name: "a-server-of-the-persons" }]), { type: "result", is_error: false, structured_output: { fit: "weak" } });
  const program = standIn([{ when: "--json-schema", stdout: answer }], { GROK_HOME: "the-persons-own", XAI_API_KEY: "made-up-environment-key" });
  const grok = new GrokBuild(program.options);
  const replies = await Promise.all([grok.run(job, go()), grok.run({ ...job, system: "Judge another way." }, go())]);
  assert.deepEqual(replies.map((reply) => reply.ok), [true, true]);

  const calls = program.calls();
  for (const run of calls) {
    assert.equal(run.env.GROK_HOME, "the-persons-own");
    assert.equal(run.env.XAI_API_KEY, undefined);
  }
  const files = calls.map((run) => flagValue(run.args, "--system-prompt-file"));
  assert.notEqual(files[0], files[1]);
  assert.deepEqual(files.map((file) => existsSync(file)), [false, false]);
});

test("Grok's limit, refusal and lost network each get their own name", async () => {
  // No real limit was met yet, so these are the status lines an HTTP service and its client print.
  for (const [trouble, stderr] of [
    ["limit", "Error: 429 Too Many Requests: usage limit reached"],
    ["refused", "Error: 403 Forbidden: your account does not include Grok Build"],
    ["offline", "Error: error sending request for url (https://cli-chat-proxy.grok.com/v1/responses)"],
  ]) {
    const reply = await new GrokBuild(standIn([{ when: "--json-schema", stderr, code: 1 }]).options).run(job, go());
    assert.equal(reply.ok === false && reply.trouble, trouble);
  }
});

test("after a stop nothing more is started, and closing ends a short command", async () => {
  const google = standIn([{ when: "--input-format", hang: true }, { when: "usage", stdout: usage(0.5) }]);
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 1500);
  const reply = await new Google(google.options).run(job, stop.signal);
  assert.equal(reply.ok === false && reply.trouble, "stopped");
  assert.ok(!google.calls().some((call) => call.args[0] === "usage"));

  const hanging = standIn([{ when: "usage", hang: true }]);
  const closing = new AbortController();
  setTimeout(() => closing.abort(), 500);
  const began = Date.now();
  await new Google({ ...hanging.options, closing: closing.signal }).left();
  assert.ok(Date.now() - began < 20_000, "the command outlived the close");
});

// What `/usage` printed offline on the first test night: a clean exit, no limits and no error.
test("a new Claude Code without a network is reported as offline", async () => {
  const program = standIn([
    { when: "--version", stdout: "2.1.999 (Claude Code)\n" },
    { when: "/usage", stdout: lines(init([]), { type: "result", is_error: false, result: "" }) },
    { when: "auth status", stdout: JSON.stringify({ loggedIn: true }) },
  ]);
  const claude = new Claude(program.options, accepted("2.1.356"));
  const folder = mkdtempSync(join(tmpdir(), "plyst-host-"));
  made.push(folder);
  const cipher = { available: () => false, encrypt: () => Buffer.alloc(0), decrypt: () => "" };
  const host = new AiHost({ folder, env: {}, cipher, open: () => {}, online: () => false, records: null }, { claude, chatgpt: claude, google: claude, grok: claude });
  host.choose("claude");

  const reply = await host.run(job);

  assert.equal(reply.ok === false && reply.trouble, "offline");
});

test("Claude disconnect signs out and removes only its isolated profile", async () => {
  const program = standIn([
    version,
    { when: "auth logout", stdout: "Signed out\n" },
    { when: "auth status", stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai" }) },
  ]);
  const ownProfile = join(program.options.env.USERPROFILE!, ".claude-plyst-default");
  const terminalProfile = program.options.env.CLAUDE_CONFIG_DIR!;
  mkdirSync(ownProfile, { recursive: true });
  mkdirSync(terminalProfile, { recursive: true });
  writeFileSync(join(ownProfile, "made-up-credentials.json"), "fabricated account data");
  const marker = join(terminalProfile, "account-marker.txt");
  writeFileSync(marker, "fabricated terminal profile");
  const folder = mkdtempSync(join(tmpdir(), "plyst-host-"));
  made.push(folder);
  const cipher = { available: () => false, encrypt: () => Buffer.alloc(0), decrypt: () => "" };
  const claude = new Claude(program.options, accepted("2.1.356"), "default", claudeQuery([
    init(["StructuredOutput"]), { type: "result", is_error: false, structured_output: { fit: "weak" } },
  ]));
  const google = new Google(program.options);
  const grok = new Grok({ get: () => null, set: () => {} } as never, () => null, program.options);
  const host = new AiHost({ folder, env: {}, cipher, open: () => {}, online: () => true, records: null }, { claude, chatgpt: claude, google, grok });

  // Windows does not remove a folder that a program works in, so the sign-out meets a held folder there.
  const back = process.cwd();
  process.chdir(ownProfile);
  try {
    await host.signOut("claude");
  } finally {
    process.chdir(back);
  }
  assert.equal((await host.status("claude")).off, true);
  await host.signOut("claude");
  await host.signOut("google");
  await host.signOut("grok");
  assert.ok(!existsSync(ownProfile));
  assert.equal(readFileSync(marker, "utf8"), "fabricated terminal profile");
  assert.ok(program.calls().some((call) => call.args.includes("logout") && call.env.CLAUDE_CONFIG_DIR === ownProfile));
  const status = await host.status("claude");
  assert.deepEqual([status.signedIn, status.off], [true, true]);

  claude.signIn = async () => ({ ok: true });
  assert.deepEqual(await host.signIn("claude", () => {}), { ok: true });
  assert.equal((await host.status("claude")).off, false);
  host.agree("claude");
  assert.equal((await host.run(job, "claude")).ok, true);
});
