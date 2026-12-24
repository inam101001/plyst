// Intent: the ask for plyst's four AIs ("Claude, Google and Grok run as the company's own unmodified
// program"; "the AI gets only plyst's own tools: no shell, files or web"; "limit, signed out, offline and
// refused each show their own message") and the rules of the two test nights. What the programs print here
// is what they printed on those nights, or what their own documentation says they print.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Claude } from "../src/ai/claude.ts";
import { Google } from "../src/ai/google.ts";
import { Grok } from "../src/ai/grok.ts";
import { locate } from "../src/ai/program.ts";
import type { Job } from "../src/ai/types.ts";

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
  return {
    options: {
      command: () => ({ file: process.execPath, args: [join(import.meta.dirname, "stand-in.ts"), folder] }),
      env: { ...process.env, ...env },
      work: join(folder, "work"),
    },
    calls: () => readFileSync(join(folder, "calls.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { args: string[]; stdin: string; env: Record<string, string> }),
  };
}

const accepted = (version: string | null) => ({ read: () => version, write: () => {} });
const init = (tools: string[], servers: object[] = []) => ({ type: "system", subtype: "init", tools, mcp_servers: servers });
const limitEvent = (five: number, week: number, status = "allowed") => ({
  type: "rate_limit_event",
  rate_limit_info: { status, resetsAt: 1798092668, unifiedWindows: { five_hour: { utilization: five, resetsAt: 1798092668 }, seven_day: { utilization: week, resetsAt: 1798392668 } } },
});
const version = { when: "--version", stdout: "2.1.356 (Claude Code)\n" };
const claudeAnswer = (stdout: string, code = 0) => [version, { when: "--system-prompt", stdout, code }];
const flagValue = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

test("Claude gets the facts on standard input, no tools, no personal settings, never --bare", async () => {
  const program = standIn(claudeAnswer(lines(init(["StructuredOutput"]), limitEvent(0.09, 0.15), { type: "result", is_error: false, structured_output: { fit: "weak" } })),
    { ANTHROPIC_API_KEY: "not-the-persons-choice", CLAUDECODE: "1" });
  const reply = await new Claude(program.options, accepted("2.1.356")).run(job, new AbortController().signal);

  assert.deepEqual(reply.ok && reply.data, { fit: "weak" });
  // The limits come with the answer.
  assert.deepEqual(reply.left?.map((window) => [window.name, window.usedPercent]), [["five-hours", 9], ["week", 15]]);
  const run = program.calls().at(-1)!;
  assert.equal(run.stdin, job.input);
  assert.ok(!run.args.some((arg) => arg.includes("daily SQL")), "a fact about the person is on the command line");
  assert.equal(flagValue(run.args, "--tools"), "");
  assert.equal(flagValue(run.args, "--setting-sources"), "");
  for (const flag of ["--strict-mcp-config", "--no-session-persistence"]) assert.ok(run.args.includes(flag), flag);
  assert.ok(!run.args.includes("--bare"));
  assert.equal(run.env.CLAUDE_CODE_MAX_RETRIES, "2");
  assert.equal(run.env.DISABLE_PROMPT_CACHING, "1");
  assert.equal(run.env.ANTHROPIC_API_KEY, undefined);
  assert.equal(run.env.CLAUDECODE, undefined);
});

test("an AI that starts with tools of its own is not trusted with an answer", async () => {
  const claude = standIn(claudeAnswer(lines(init(["Bash", "StructuredOutput"]), { type: "result", is_error: false, structured_output: { fit: "strong" } })));
  const grok = standIn([{ when: "--version", stdout: "grok 1.0.116" }, { when: "--json-schema", stdout: lines(init(["run_terminal_cmd"]), { type: "result", is_error: false, structured_output: { fit: "strong" } }) }]);
  for (const reply of [
    await new Claude(claude.options, accepted("2.1.356")).run(job, new AbortController().signal),
    await new Grok(grok.options).run(job, new AbortController().signal),
  ]) assert.equal(reply.ok === false && reply.trouble, "needs-update");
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
    const reply = await new Claude(standIn(claudeAnswer(lines(...events), 1)).options, accepted("2.1.356")).run(job, new AbortController().signal);
    assert.equal(reply.ok === false && reply.trouble, trouble);
    if (trouble === "limit") assert.equal(reply.ok === false && reply.resetsAt, new Date(1798092668000).toISOString());
  }
});

const usage = (remaining: number) => JSON.stringify({ command: { data: { groups: [{ buckets: [{ bucket_id: "gemini-weekly", remaining_fraction: remaining }] }] } } });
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
  const clean = googleRun(answered("user_input", "agent_response", "finish"), { stdout: usage(0.4633) });
  const reply = await new Google(clean.options).run(job, new AbortController().signal);
  assert.deepEqual(reply.ok && reply.data, { fit: "weak" });
  assert.deepEqual(reply.left?.map((window) => [window.name, window.usedPercent]), [["week", 54]]);
  const run = clean.calls().find((call) => call.args.includes("--input-format"))!;
  assert.ok(!run.args.some((arg) => arg.includes("daily SQL")), "a fact about the person is on the command line");
  assert.match(run.stdin, /daily SQL/);
  assert.deepEqual(JSON.parse(flagValue(run.args, "--settings")).permissions.deny.filter((rule: string) => /^(command|read_file|write_file|read_url|mcp)\(\*\)$/.test(rule)).length, 5);

  const acted = googleRun(answered("user_input", "run_command", "finish"), { stdout: usage(0.4) });
  const second = await new Google(acted.options).run(job, new AbortController().signal);
  assert.equal(second.ok === false && second.trouble, "bad-answer");
});

test("Grok has no tools named back on, a time limit of its own, and no reading of its limit", async () => {
  const silent = standIn([{ when: "--json-schema", hang: true }]);
  const grok = new Grok(silent.options);
  grok.timeoutMs = 1500;
  const reply = await grok.run(job, new AbortController().signal);
  assert.equal(reply.ok === false && reply.trouble, "no-answer");
  assert.equal(reply.left, null);
  const run = silent.calls()[0];
  assert.equal(flagValue(run.args, "--tools"), flagValue(run.args, "--disallowed-tools").split(",")[0]);
  assert.equal(run.env.GROK_CLAUDE_HOOKS_ENABLED, "false");
  assert.equal(run.stdin, job.input);

  const signedOut = standIn([{ when: "--json-schema", stderr: "Error: Not signed in. To authenticate without a browser, run:\n  grok login --device-code", code: 1 }]);
  const refused = await new Grok(signedOut.options).run(job, new AbortController().signal);
  assert.equal(refused.ok === false && refused.trouble, "signed-out");
});

test("a program is found where its installer puts it, and reported missing when it is nowhere", () => {
  const home = join("C:", "Users", "jana");
  const env = { PATH: "", USERPROFILE: home, LOCALAPPDATA: join(home, "AppData", "Local") };
  const installed = join(home, "AppData", "Local", "agy", "bin", "agy.exe");
  assert.deepEqual(locate("google", env, "win32", (path) => path === installed), { file: installed });
  assert.equal(locate("google", env, "win32", () => false), null);
});
