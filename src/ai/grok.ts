// Grok: the person's own, unchanged Grok Build. No tools, no memory, no web, nothing read from the computer.
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { companyAddress, failure, listsTools, missing, OFFLINE, Program, type ProgramOptions } from "./connector.ts";
import { jsonLines, run, type Run } from "./program.ts";
import type { Connector, Failure, Job, Left, Reply, SignInSteps, State } from "./types.ts";

const MODEL = "grok-4.7";
const EFFORT = { judge: "low", write: "medium" };
// An empty --tools leaves every tool on. So one harmless tool is allowed and then taken away.
const NO_TOOLS = [
  "--tools", "todo_write", "--disallowed-tools", "todo_write,search_tool,use_tool,Agent",
  ...["Bash", "Read", "Edit", "Write", "Grep", "WebFetch", "WebSearch", "MCPTool"].flatMap((tool) => ["--deny", tool]),
  "--no-memory", "--no-subagents", "--no-plan", "--disable-web-search",
];
// Grok also takes in the hooks, servers and instructions of other tools unless told not to.
const BASE: Record<string, string> = {
  DISABLE_TELEMETRY: "1",
  GROK_TELEMETRY_TRACE_UPLOAD: "0",
  ...Object.fromEntries(["CLAUDE", "CURSOR"].flatMap((tool) => ["AGENTS", "HOOKS", "MCPS", "RULES", "SKILLS"].map((part) => [`GROK_${tool}_${part}_ENABLED`, "false"]))),
};
const ALLOWED_TOOL = "StructuredOutput";

// Only tools count: Grok lists the servers a person set up even when the run has no way to call them.
const unsafe = (event: Record<string, any>) =>
  event.type === "system" && event.subtype === "init" && (event.tools ?? []).some((tool: string) => tool !== ALLOWED_TOOL);

export function grokFailure(said: string, result: Pick<Run, "missing" | "timedOut">): Failure {
  if (result.missing) return missing;
  if (/did not produce structured output|structured_output/i.test(said)) return failure("bad-answer", said);
  if (/usage limit|out of (credits|usage)|limit reached|\b402\b|\b429\b|rate.?limit|quota/i.test(said)) return failure("limit", said);
  if (/not signed in|not authenticated|unauthori[sz]ed|\b401\b|sign in/i.test(said)) return failure("signed-out", said);
  if (/\b403\b|permission|not eligible|does not include|upgrade/i.test(said)) return failure("refused", said);
  if (/unexpected argument|unrecognized|invalid value/i.test(said)) return failure("needs-update", said);
  if (OFFLINE.test(said)) return failure("offline", said);
  // Offline, the program prints nothing at all, so silence and a lost network look the same.
  if (result.timedOut) return failure("no-answer", said || undefined);
  if (/\b50\d\b|overloaded|unavailable/i.test(said)) return failure("busy", said);
  return failure("unknown", said || undefined);
}

export class Grok implements Connector {
  readonly id = "grok";
  #program: Program;
  // Longer than the slowest real answer seen, which took 128 seconds.
  timeoutMs = 200_000;

  constructor(options: ProgramOptions) {
    this.#program = new Program(options);
  }

  /**
   * A stored sign-in goes before XAI_API_KEY, so with a paid key a job gets a folder of plyst's own that
   * holds none. Signing in and out stay in the person's own folder.
   */
  #runEnv(): Record<string, string> {
    const key = this.#program.options.key?.();
    return key ? { ...BASE, XAI_API_KEY: key, GROK_HOME: join(this.#program.options.work, "grok-key") } : BASE;
  }

  async state(): Promise<State> {
    const version = await this.#program.version();
    if (!version) return { installed: this.#program.options.command() !== null, signedIn: null };
    if (this.#program.options.key?.()) return { installed: true, signedIn: true, version };
    const models = await this.#program.ask(["--no-auto-update", "models"], 30_000, BASE);
    const signedIn = models?.code === 0 ? !/not authenticated|not signed in/i.test(models.stdout + models.stderr) : null;
    return { installed: true, signedIn, version };
  }

  async signIn(steps: SignInSteps): Promise<{ ok: true } | Failure> {
    let opened = false;
    let shown = false;
    const done = await this.#program.signIn(["login", "--device-auth"], steps, (printed) => {
      const address = companyAddress(printed, /(^|\.)(x\.ai|grok\.com)$/);
      if (!opened && address) {
        opened = true;
        steps.open(address);
      }
      const code = /\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/.exec(printed)?.[0];
      if (!shown && code) {
        shown = true;
        steps.show(code);
      }
    }, BASE);
    if (!done) return missing;
    if (done.code === 0) return { ok: true };
    return failure(OFFLINE.test(done.printed) ? "offline" : "signed-out");
  }

  async run(job: Job, signal: AbortSignal): Promise<Reply> {
    const command = this.#program.options.command();
    if (!command) return { ...missing, left: null };
    mkdirSync(this.#program.folder, { recursive: true });
    // A file for this run alone: another job may run beside it.
    const instructions = join(this.#program.options.work, `grok-${randomUUID()}.txt`);
    writeFileSync(instructions, job.system);
    let tooMuch = false;
    const result = await run(
      command,
      ["--no-auto-update", "--output-format", "streaming-messages-json", "--json-schema", JSON.stringify(job.schema),
        "--system-prompt-file", instructions, ...NO_TOOLS, "--max-turns", "4", "--verbatim",
        "--model", MODEL, "--reasoning-effort", EFFORT[job.kind], "-p"],
      {
        cwd: this.#program.folder,
        env: this.#program.env(this.#runEnv()),
        input: job.input,
        timeoutMs: this.timeoutMs,
        signal,
        onLine: (line) => (tooMuch = tooMuch || jsonLines(line).some(unsafe)),
      },
    ).finally(() => rmSync(instructions, { force: true }));
    const events = jsonLines(result.stdout);
    // Nobody can read what is left of a Grok plan.
    const left = null;
    if (tooMuch || events.some(unsafe)) return { ...failure("needs-update", "It started with tools of its own."), left };
    const answer = events.findLast((event) => event.type === "result");
    if (answer && !answer.is_error && answer.structured_output) {
      if (!listsTools(events)) return { ...failure("needs-update", "It did not say which tools it started with."), left };
      return { ok: true, data: answer.structured_output, left };
    }
    const said = [...(answer?.errors ?? []), answer && !answer.is_error ? "did not produce structured output" : "", result.stderr.trim()]
      .filter(Boolean).join(" ").slice(0, 800);
    return { ...grokFailure(said, result), left };
  }

  async left(): Promise<Left> {
    return null;
  }

  async signOut(): Promise<void> {
    await this.#program.ask(["logout"], 45_000, BASE);
  }
}
