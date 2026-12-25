// Claude: the person's own, unchanged Claude Code, with the sign-in it already has.
// Never --bare: it drops the plan sign-in.
import { companyAddress, failure, listsTools, missing, OFFLINE, Program, type ProgramOptions } from "./connector.ts";
import { jsonLines, run, type Run } from "./program.ts";
import type { Connector, Failure, Job, Left, Reply, SignInSteps, State, Window } from "./types.ts";

const MODEL = "claude-opus-5-6";
// No tools, none of the person's own settings, hooks or servers, nothing saved, no question to anyone.
const LEAN = ["--tools", "", "--setting-sources", "", "--strict-mcp-config", "--no-session-persistence", "--permission-prompts", "none"];
const BASE = { DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_MAX_RETRIES: "2" };
// Access that a person's environment can give Claude Code, and that plyst strips before it starts it.
const OUTSIDE = /^(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_OAUTH_TOKEN|CLAUDE_CODE_USE_(BEDROCK|VERTEX|FOUNDRY))$/i;

type SignIn = { loggedIn: boolean; authMethod?: string };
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

export class Claude implements Connector {
  readonly id = "claude";
  #program: Program;
  /** The newest version of Claude Code that passed plyst's check. */
  #accepted: { read(): string | null; write(version: string): void };
  #left: Left = null;
  #leftAt = 0;
  timeoutMs = 240_000;

  constructor(options: ProgramOptions, accepted: { read(): string | null; write(version: string): void }) {
    this.#program = new Program(options);
    this.#accepted = accepted;
  }

  #key(): string | null {
    return this.#program.options.key?.() ?? null;
  }

  #env(extra: Record<string, string> = {}): Record<string, string> {
    const key = this.#key();
    return { ...BASE, ...(key ? { ANTHROPIC_API_KEY: key } : {}), ...extra };
  }

  async state(): Promise<State> {
    const version = await this.#program.version();
    if (!version) return { installed: this.#program.options.command() !== null, signedIn: null };
    if (this.#key()) return { installed: true, signedIn: true, version };
    const signIn = await this.#signedIn();
    if (!signIn) return { installed: true, signedIn: null, version };
    if (signIn.loggedIn) return { installed: true, signedIn: true, version, perUse: signIn.authMethod === "api_key" };
    // With the person's settings read, as in their own terminal, it may have access after all.
    const unusable = Object.keys(this.#program.options.env).some((name) => OUTSIDE.test(name))
      || (await this.#signedIn([]))?.loggedIn === true;
    return { installed: true, signedIn: false, version, unusable };
  }

  /** Who is signed in for a run of plyst's, which reads none of the person's settings. `null`: it did not say. */
  async #signedIn(settings = ["--setting-sources", ""], signal?: AbortSignal): Promise<SignIn | null> {
    const status = await this.#program.ask([...settings, "auth", "status", "--json"], 45_000, this.#env(), signal);
    try {
      const said = JSON.parse(status!.stdout);
      return { loggedIn: said.loggedIn === true, authMethod: said.authMethod };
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
    const version = await this.#program.version(signal);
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
      const signIn = this.#key() ? null : await this.#signedIn(undefined, signal);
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
    let tooMuch = false;
    const result = await run(
      command,
      ["-p", "--output-format", "stream-json", "--verbose", "--model", MODEL, "--effort", "medium", ...LEAN,
        "--disable-slash-commands", "--system-prompt", job.system, "--json-schema", JSON.stringify(job.schema)],
      {
        cwd: this.#program.folder,
        // A single judgement never reads a cache back, so writing one would only cost.
        env: this.#program.env(this.#env(job.kind === "judge" ? { DISABLE_PROMPT_CACHING: "1" } : {})),
        input: job.input,
        timeoutMs: this.timeoutMs,
        signal,
        onLine: (line) => (tooMuch = tooMuch || jsonLines(line).some(unsafe)),
      },
    );
    const events = jsonLines(result.stdout);
    const answered = this.#key() ? null : limitsInAnswer(events);
    if (answered) this.#remember(answered);
    const left = answered ?? this.#current();
    if (tooMuch || events.some(unsafe)) return { ...failure("needs-update", "It started with tools of its own."), left };
    const answer = events.findLast((event) => event.type === "result");
    if (answer && !answer.is_error && answer.structured_output) {
      if (!listsTools(events)) return { ...failure("needs-update", "It did not say which tools it started with."), left };
      return { ok: true, data: answer.structured_output, left };
    }
    return { ...claudeFailure(result, events), left };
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
