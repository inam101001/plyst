// Google: the person's own, unchanged Antigravity program. Its instructions and tools stay whole, and
// plyst gives it no right to act.
import { companyAddress, failure, missing, OFFLINE, Program, type ProgramOptions } from "./connector.ts";
import { jsonLines, run, type Run } from "./program.ts";
import type { Connector, Failure, Job, Left, Reply, SignInSteps, State, Window } from "./types.ts";

const DENY = JSON.stringify({
  permissions: { deny: ["command(*)", "read_file(*)", "write_file(*)", "read_url(*)", "execute_url(*)", "download_url(*)", "mcp(*)"] },
});
const MODEL = { judge: "gemini-4-hydrogen-medium", write: "gemini-4-hydrogen-low" };
// The steps of a run in which nothing was done but answering.
const ANSWERING = ["user_input", "agent_response", "finish"];
const BASE = { AGY_CLI_DISABLE_AUTO_UPDATE: "true" };

/** Reads every limit in `agy usage --json`, wherever the program puts it. */
export function limitsInUsage(value: unknown): Left {
  const found: Window[] = [];
  const walk = (node: any) => {
    if (typeof node !== "object" || node === null) return;
    if (typeof node.remaining_fraction === "number") {
      found.push({
        name: /5|hour/i.test(`${node.bucket_id ?? ""} ${node.window ?? ""}`) ? "five-hours" : "week",
        usedPercent: Math.round((1 - node.remaining_fraction) * 100),
        resetsAt: typeof node.reset_time === "string" ? node.reset_time : undefined,
      });
    }
    Object.values(node).forEach(walk);
  };
  walk(value);
  // Several groups of models have limits of their own; the fullest one is the one that stops a run.
  const fullest = new Map<string, Window>();
  for (const window of found) if (window.usedPercent >= (fullest.get(window.name)?.usedPercent ?? 0)) fullest.set(window.name, window);
  return fullest.size > 0 ? [...fullest.values()] : null;
}

/**
 * What went wrong. The program's own words mislead: offline it blames the model, and 429 can mean the
 * limit or a text Google blocked. So the reading of the limits is taken before anything is said.
 */
export function googleFailure(said: string, run: { timedOut: boolean }, usage: { left: Left; error: string }): Failure {
  const full = usage.left?.find((window) => window.usedPercent >= 100);
  if (/quota reached/i.test(said) || full) return failure("limit", said, full?.resetsAt);
  if (OFFLINE.test(said) || (!usage.left && OFFLINE.test(usage.error))) return failure("offline", said);
  if (/sign in|not signed in|not logged|UNAUTHENTICATED|\b401\b/i.test(said)) return failure("signed-out", said);
  if (/invalid model selection/i.test(said)) return failure(usage.left ? "needs-update" : "offline", said);
  if (/RESOURCE_EXHAUSTED|\b429\b|tos_violation|PERMISSION_DENIED|\b403\b|not eligible|eligibility/i.test(said)) return failure("refused", said);
  if (run.timedOut || /timeout|timed out|deadline/i.test(said)) return failure("no-answer", said);
  if (/UNAVAILABLE|INTERNAL|\b50\d\b/.test(said)) return failure("busy", said);
  return failure("unknown", said || undefined);
}

export class Google implements Connector {
  readonly id = "google";
  readonly settlesAfterMs = 60_000;
  #program: Program;
  timeoutMs = 240_000;

  constructor(options: ProgramOptions) {
    this.#program = new Program(options);
  }

  async state(): Promise<State> {
    const version = await this.#program.version();
    if (!version) return { installed: this.#program.options.command() !== null, signedIn: null };
    const status = await this.#program.ask(["login", "--status"], 30_000, BASE);
    const signedIn = status?.code === 0 ? true : /not signed in/i.test(status?.stderr ?? "") ? false : null;
    return { installed: true, signedIn, version };
  }

  async signIn(steps: SignInSteps): Promise<{ ok: true } | Failure> {
    let opened = false;
    const done = await this.#program.signIn(["login", "--no-browser"], steps, (printed, send) => {
      const address = companyAddress(printed, /(^|\.)google\.com$/);
      if (opened || !address) return;
      opened = true;
      steps.open(address);
      void steps.paste().then((code) => send(code.trim()), () => {});
    }, BASE);
    if (!done) return missing;
    if (done.code === 0 && (await this.state()).signedIn) return { ok: true };
    return failure(OFFLINE.test(done.printed) ? "offline" : "signed-out");
  }

  async #usage(): Promise<{ left: Left; error: string }> {
    const result = await this.#program.ask(["usage", "--json"], 45_000, BASE);
    if (!result || result.code !== 0) return { left: null, error: result?.stderr ?? "" };
    try {
      return { left: limitsInUsage(JSON.parse(result.stdout)), error: result.stderr };
    } catch {
      return { left: limitsInUsage(jsonLines(result.stdout).at(-1)), error: result.stderr };
    }
  }

  async run(job: Job, signal: AbortSignal): Promise<Reply> {
    const command = this.#program.options.command();
    if (!command) return { ...missing, left: null };
    let acted = false;
    const result: Run = await run(
      command,
      ["--input-format", "stream-json", "--output-format", "stream-json", "--json-schema", JSON.stringify(job.schema), "--settings", DENY,
        "--disable-slash-commands", "--no-server", "--new-project", "--print-timeout", `${Math.round(this.timeoutMs / 1000) - 5}s`,
        "--model", MODEL[job.kind]],
      {
        cwd: this.#program.folder,
        env: this.#program.env(BASE),
        // Through standard input, so that no other program reads the person's facts from the command line.
        input: `${JSON.stringify({ event: "user", message: { content: `${job.system}\n\n${job.input}` } })}\n`,
        timeoutMs: this.timeoutMs,
        signal,
        onLine: (line) => (acted = acted || jsonLines(line).some((event) => event.event === "step_update" && !ANSWERING.includes(event.step_update?.step_type))),
      },
    );
    if (result.missing) return { ...missing, left: null };
    const events = jsonLines(result.stdout);
    acted ||= events.some((event) => event.event === "step_update" && !ANSWERING.includes(event.step_update?.step_type));
    const usage = await this.#usage();
    if (acted) return { ...failure("bad-answer", "It tried to act instead of only answering."), left: usage.left };
    const answer = events.findLast((event) => event.event === "result")?.result;
    if (answer?.structured_output) return { ok: true, data: answer.structured_output, left: usage.left };
    const said = [answer?.error, result.stderr.trim(), answer?.response].filter(Boolean).join(" ").slice(0, 800);
    return { ...googleFailure(said, result, usage), left: usage.left };
  }

  async left(): Promise<Left> {
    return (await this.#usage()).left;
  }

  async signOut(): Promise<void> {
    await this.#program.ask(["logout"], 45_000, BASE);
  }
}
