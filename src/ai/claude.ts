// The Agent SDK starts the installed Claude Code with a separate profile for each account.
import type { ChildProcess } from "node:child_process";
import { rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { query as sdkQuery, type Options, type Query, type SpawnedProcess } from "@anthropic-ai/claude-agent-sdk";
import { companyAddress, failure, listsTools, missing, OFFLINE, Program, type ProgramOptions } from "./connector.ts";
import { jsonLines, kill, type Run, start } from "./program.ts";
import type { Connector, Failure, Job, Left, Reply, SignInSteps, State, Window } from "./types.ts";

const MODEL = "claude-opus-5-6";
// No tools, none of the person's own settings, hooks or servers, nothing saved, no question to anyone.
const LEAN = ["--tools", "", "--setting-sources", "", "--strict-mcp-config", "--no-session-persistence", "--permission-prompts", "none"];
const BASE = {
  DISABLE_AUTOUPDATER: "1",
  CLAUDE_CODE_MAX_RETRIES: "2",
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  CLAUDE_CODE_DISABLE_TERMINAL_TITLE: "1",
  CLAUDE_CODE_ENTRYPOINT: "plyst",
};
type SignIn = { loggedIn: boolean; authMethod?: string; email?: string };
// The one tool a run may start with: it only hands the answer back in the asked shape.
const ALLOWED_TOOL = "StructuredOutput";

const unsafe = (event: Record<string, any>) =>
  event.type === "system" && event.subtype === "init" &&
  ((event.tools ?? []).some((tool: string) => tool !== ALLOWED_TOOL) || (event.mcp_servers ?? []).length > 0);

// A time that cannot be read is left out, never guessed.
const time = (resets: unknown): string | undefined => {
  const date = new Date(typeof resets === "number" ? resets * 1000 : typeof resets === "string" ? resets : NaN);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
};

const window = (name: Window["name"], usedPercent: number, resets?: unknown): Window => ({
  name,
  usedPercent: Math.round(usedPercent),
  resetsAt: time(resets),
});

// How long the figures plyst last saw stand in for asking again.
const FRESH_MS = 5 * 60_000;

/** Both limits come with every answer. */
export function limitsInAnswer(events: Record<string, any>[]): Left {
  const windows = events.findLast((event) => event.type === "rate_limit_event")?.rate_limit_info?.unifiedWindows;
  if (!Number.isFinite(windows?.five_hour?.utilization) || !Number.isFinite(windows?.seven_day?.utilization)) return null;
  return [
    window("five-hours", windows.five_hour.utilization * 100, windows.five_hour.resetsAt),
    window("week", windows.seven_day.utilization * 100, windows.seven_day.resetsAt),
  ];
}

/** What `/usage` reports. It lags behind the answers, so it serves only before the first job. */
export function limitsInUsage(events: Record<string, any>[]): Left {
  const limits: Record<string, any>[] = events.find((event) => event.usage_report)?.usage_report?.rate_limits?.limits ?? [];
  const found = [["session", "five-hours"], ["weekly_all", "week"]].flatMap(([kind, name]) => {
    const limit = limits.find((entry) => entry.kind === kind);
    return typeof limit?.percent === "number" ? [window(name as Window["name"], limit.percent, limit.resets_at)] : [];
  });
  return found.length === 2 ? found : null;
}

export function claudeFailure(result: Run, events: Record<string, any>[]): Failure {
  if (result.missing) return missing;
  if (result.timedOut) return failure("no-answer");
  if (/unknown option|unrecognized option/i.test(result.stderr)) return failure("needs-update", result.stderr.trim());
  const answer = events.findLast((event) => event.type === "result");
  const error = events.find((event) => event.type === "assistant" && event.error)?.error;
  const status = answer?.api_error_status ?? null;
  const said = typeof answer?.result === "string" ? answer.result : undefined;
  if (answer && !answer.is_error) return failure("bad-answer", said);
  const limit = events.findLast((event) => event.type === "rate_limit_event")?.rate_limit_info;
  if (error === "rate_limit") {
    return limit?.status === "rejected"
      ? failure("limit", said, time(limit.resetsAt))
      : failure("busy", said);
  }
  if (["oauth_org_not_allowed", "account_on_hold", "billing_error"].includes(error)) return failure("refused", said);
  if (error === "authentication_failed" || /not logged in/i.test(said ?? "")) return failure("signed-out", said);
  if (/organization has been disabled/i.test(said ?? "")) return failure("refused", said);
  if (error === "server_error" && status === null) return failure("offline", said);
  if (error === "server_error" || error === "overloaded") return failure("busy", said);
  if (OFFLINE.test(result.stderr)) return failure("offline", result.stderr.trim());
  return failure("unknown", said ?? (result.stderr.trim() || undefined));
}

type QueryFactory = (input: { prompt: string; options: Options }) => Query;

export class Claude implements Connector {
  readonly id = "claude";
  #program: Program;
  #configDir: string;
  #query: QueryFactory;
  /** The newest version of Claude Code that passed plyst's check. */
  #accepted: { read(): string | null; write(version: string): void };
  #left: Left = null;
  #leftAt = 0;
  timeoutMs = 240_000;

  constructor(
    options: ProgramOptions,
    accepted: { read(): string | null; write(version: string): void },
    account = "default",
    query: QueryFactory = sdkQuery as QueryFactory,
  ) {
    this.#program = new Program(options);
    this.#accepted = accepted;
    this.#query = query;
    const home = (process.platform === "win32" ? options.env.USERPROFILE : options.env.HOME)?.trim() || homedir();
    const safeAccount = account.trim();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(safeAccount)) throw new Error("Claude account id is invalid.");
    this.#configDir = join(home, `.claude-plyst-${safeAccount}`);
  }

  #key(): string | null {
    return this.#program.options.key?.() ?? null;
  }

  #env(extra: Record<string, string> = {}): Record<string, string> {
    const key = this.#key();
    return {
      ...BASE,
      ...(key ? { ANTHROPIC_API_KEY: key } : {}),
      ...extra,
      CLAUDE_CONFIG_DIR: this.#configDir,
    };
  }

  async #version(signal?: AbortSignal): Promise<string | undefined> {
    const answer = await this.#program.ask(["--version"], 45_000, this.#env(), signal);
    return /\d+\.\d+\.\d+/.exec(answer?.stdout ?? "")?.[0];
  }

  async state(): Promise<State> {
    const version = await this.#version();
    if (!version) return { installed: this.#program.options.command() !== null, signedIn: null };
    if (this.#key()) return { installed: true, signedIn: true, version };
    const signIn = await this.#signedIn();
    if (!signIn) return { installed: true, signedIn: null, version };
    return {
      installed: true,
      signedIn: signIn.loggedIn,
      version,
      ...(signIn.loggedIn && signIn.email ? { account: signIn.email } : {}),
      ...(signIn.loggedIn && signIn.authMethod === "api_key" ? { perUse: true } : {}),
    };
  }

  /** Who is signed in for a run of plyst's, which reads none of the person's settings. `null`: it did not say. */
  async #signedIn(signal?: AbortSignal): Promise<SignIn | null> {
    const status = await this.#program.ask(["auth", "status", "--json"], 45_000, this.#env(), signal);
    try {
      const said = JSON.parse(status!.stdout);
      return { loggedIn: said.loggedIn === true, authMethod: said.authMethod, email: typeof said.email === "string" ? said.email : undefined };
    } catch {
      // Nothing that can be read, so plyst does not guess.
      return null;
    }
  }

  async signIn(steps: SignInSteps): Promise<{ ok: true } | Failure> {
    // Another account may sign in here, with figures of its own.
    this.#left = null;
    let opened = false;
    const done = await this.#program.signIn(["auth", "login", "--claudeai"], steps, (printed, send) => {
      const address = companyAddress(printed, /(^|\.)(claude\.ai|claude\.com|anthropic\.com)$/);
      if (opened || !address) return;
      opened = true;
      steps.open(address);
      // Ignored when the person stops the sign-in instead of pasting.
      void steps.paste().then((code) => send(code.trim()), () => {});
      // BROWSER names nothing that exists, so the program opens no page of its own beside plyst's.
    }, { ...this.#env(), BROWSER: "plyst-opens-the-page" });
    if (steps.signal.aborted) return failure("stopped");
    if (!done) return missing;
    const state = await this.state();
    return state.signedIn ? { ok: true } : failure(OFFLINE.test(done.printed) ? "offline" : "signed-out");
  }

  /** Asks `/usage`, which costs nothing, names the tools a run would have and shows a plan's limits. */
  async #usage(signal?: AbortSignal): Promise<{ result: Run; events: Record<string, any>[] } | null> {
    const result = await this.#program.ask(["-p", "/usage", "--output-format", "stream-json", "--verbose", ...LEAN], 45_000, this.#env(), signal);
    return result && { result, events: jsonLines(result.stdout) };
  }

  /** A version of Claude Code that plyst has not seen must pass before it gets a job. */
  async #accept(signal: AbortSignal): Promise<Failure | null> {
    const version = await this.#version(signal);
    if (signal.aborted) return failure("stopped");
    if (!version) return missing;
    if (version === this.#accepted.read()) return null;
    const usage = await this.#usage(signal);
    if (signal.aborted) return failure("stopped");
    if (!usage) return missing;
    const limits = limitsInUsage(usage.events);
    const init = usage.events.find((event) => event.type === "system" && event.subtype === "init");
    const sound = init && listsTools(usage.events) && !unsafe(init);
    // Limits show that the plan sign-in still works. A paid key and a pay-per-use sign-in have none.
    if (!sound || (!limits && !this.#key())) {
      // Signed out, `/usage` only says that it is not available, so the program is asked who is signed in.
      const signIn = this.#key() ? null : await this.#signedIn(signal);
      if (signal.aborted) return failure("stopped");
      if (signIn?.loggedIn === false) return failure("signed-out");
      if (!sound || signIn?.authMethod !== "api_key") {
        const why = claudeFailure(usage.result, usage.events);
        if (why.trouble === "offline" || why.trouble === "signed-out") return why;
        return failure(sound ? "no-limits" : "needs-update", version);
      }
    }
    this.#remember(limits);
    this.#accepted.write(version);
    return null;
  }

  async run(job: Job, signal: AbortSignal): Promise<Reply> {
    const command = this.#program.options.command();
    if (!command) return { ...missing, left: null };
    const refused = await this.#accept(signal);
    if (refused) return { ...refused, left: this.#current() };
    if (signal.aborted) return { ...failure("stopped"), left: this.#current() };

    let timedOut = false;
    let query: Query;
    let child: ChildProcess | undefined;
    // The end of what it says goes wrong, where an exit without a result names its reason.
    let complaint = "";
    try {
      query = this.#query({
        prompt: job.input,
        options: {
          cwd: this.#program.folder,
          env: this.#program.env(this.#env(job.kind === "judge" ? { DISABLE_PROMPT_CACHING: "1" } : {})),
          settingSources: [],
          strictMcpConfig: true,
          systemPrompt: job.system,
          tools: [],
          model: MODEL,
          effort: "medium",
          outputFormat: { type: "json_schema", schema: job.schema },
          // The answer comes back through a tool call, which one turn does not always hold.
          maxTurns: 4,
          extraArgs: { "disable-slash-commands": null, "permission-prompts": "none" },
          persistSession: false,
          pathToClaudeCodeExecutable: command.file,
          // Started here, since the SDK ends only the program itself, seconds late, and nothing it started.
          spawnClaudeCodeProcess: ({ command: file, args, cwd, env }) => {
            child = start({ file }, args, { cwd: cwd!, env });
            // Also read so that a full pipe does not hold the program.
            child.stderr!.setEncoding("utf8").on("data", (text: string) => {
              complaint = (complaint + text).slice(-4000);
            });
            return child as SpawnedProcess;
          },
        },
      });
    } catch {
      return { ...failure("unknown"), left: this.#current() };
    }
    const stop = () => {
      if (child) kill(child);
      query.close();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, this.timeoutMs);
    signal.addEventListener("abort", stop);
    if (signal.aborted) stop();
    const events: Record<string, any>[] = [];
    try {
      for await (const event of query) {
        events.push(event as Record<string, any>);
        // Closed before it can use anything it should not have.
        if (unsafe(event)) {
          stop();
          break;
        }
      }
    } catch (caught) {
      // Claude Code exits with an error after handing over an error result, which names what went wrong.
      if (!events.some((event) => event.type === "result")) {
        if (signal.aborted) return { ...failure("stopped"), left: this.#current() };
        if (timedOut) return { ...failure("no-answer"), left: this.#current() };
        return { ...failure(OFFLINE.test(`${caught}\n${complaint}`) ? "offline" : "unknown"), left: this.#current() };
      }
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      query.close();
    }
    if (signal.aborted) return { ...failure("stopped"), left: this.#current() };
    if (timedOut) return { ...failure("no-answer"), left: this.#current() };
    const answered = this.#key() ? null : limitsInAnswer(events);
    if (answered) this.#remember(answered);
    const left = answered ?? this.#current();
    if (events.some(unsafe)) return { ...failure("needs-update", "It started with tools of its own."), left };
    const answer = events.findLast((event) => event.type === "result");
    if (answer && !answer.is_error && answer.structured_output) {
      const started = events.find((event) => event.type === "system" && event.subtype === "init");
      if (!listsTools(events) || started?.tools?.length !== 1 || started.tools[0] !== ALLOWED_TOOL) {
        return { ...failure("needs-update", "It did not start only the expected answer tool."), left };
      }
      return { ok: true, data: answer.structured_output, left };
    }
    const result: Run = {
      code: 0,
      stdout: events.map((event) => JSON.stringify(event)).join("\n"),
      stderr: complaint,
      missing: false,
      timedOut,
      stopped: signal.aborted,
    };
    return { ...claudeFailure(result, events), left };
  }

  async signOut(): Promise<void> {
    const command = this.#program.options.command();
    if (command) await this.#program.ask(["auth", "logout"], 45_000, this.#env());
    this.#left = null;
    this.#leftAt = 0;
    try {
      // Windows holds a file a moment after its program ends.
      rmSync(this.#configDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // The sign-out stands. Where a sign-in is left, state() reports it and the screen says so.
    }
  }

  #remember(left: Left): void {
    this.#left = left;
    this.#leftAt = Date.now();
  }

  /** The figures plyst last saw, while they are recent and their windows have not reset. */
  #current(): Left {
    const now = Date.now();
    const holds = now - this.#leftAt < FRESH_MS && this.#left?.every((window) => !window.resetsAt || Date.parse(window.resetsAt) > now);
    return !this.#key() && holds ? this.#left : null;
  }

  async left(): Promise<Left> {
    if (this.#key()) return null;
    const current = this.#current();
    if (current) return current;
    const usage = await this.#usage();
    return usage ? limitsInUsage(usage.events) : null;
  }
}
