// What the three connectors that start a company's program share.
import { join } from "node:path";
import { type Command, kill, programEnv, run, type Run, start } from "./program.ts";
import type { Failure, SignInSteps, Trouble } from "./types.ts";

export type ProgramOptions = {
  command: () => Command | null;
  env: NodeJS.ProcessEnv;
  /** plyst's own empty folder, so that no file of the person's lies where a program starts. */
  work: string;
  /** The person's own paid key, when they chose to use one. */
  key?: () => string | null;
  /** Aborted when the app closes, so that no short command outlives it. */
  closing?: AbortSignal;
};

export const missing: Failure = { ok: false, trouble: "not-installed" };
export const failure = (trouble: Trouble, detail?: string, resetsAt?: string): Failure => ({ ok: false, trouble, detail, resetsAt });

/** Whether the program said which tools a run started with. Without that, no check of them was made. */
export const listsTools = (events: Record<string, any>[]) =>
  events.some((event) => event.type === "system" && event.subtype === "init" && Array.isArray(event.tools));

export class Program {
  readonly options: ProgramOptions;
  constructor(options: ProgramOptions) {
    this.options = options;
  }

  env(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
    return programEnv(this.options.env, extra);
  }

  get folder(): string {
    return join(this.options.work, "empty");
  }

  /** A short command that only asks the program something. `null` when the program is not installed. */
  async ask(args: string[], timeoutMs = 45_000, extra: Record<string, string> = {}, signal?: AbortSignal): Promise<Run | null> {
    const command = this.options.command();
    if (!command) return null;
    const { closing } = this.options;
    const stop = signal && closing ? AbortSignal.any([signal, closing]) : (signal ?? closing);
    const result = await run(command, args, { cwd: this.folder, env: this.env(extra), timeoutMs, signal: stop });
    return result.missing ? null : result;
  }

  async version(signal?: AbortSignal): Promise<string | undefined> {
    const result = await this.ask(["--version"], 45_000, {}, signal);
    return /\d+\.\d+\.\d+/.exec(result?.stdout ?? "")?.[0];
  }

  /**
   * Runs a program's own sign-in. `found` sees all that the program has printed so far and returns what
   * to do with the person; it is asked again with every new piece, so it must act once.
   */
  signIn(
    args: string[],
    steps: SignInSteps,
    found: (printed: string, send: (line: string) => void) => void,
    extra: Record<string, string> = {},
  ): Promise<{ code: number | null; printed: string } | null> {
    const command = this.options.command();
    if (!command) return Promise.resolve(null);
    return new Promise((done) => {
      const child = start(command, args, { cwd: this.folder, env: this.env(extra) });
      let printed = "";
      const stop = () => kill(child);
      // A sign-in that nobody finishes must not leave a program behind.
      const timer = setTimeout(stop, 15 * 60_000);
      const see = (text: string) => {
        // Terminal colours and links would end up inside an address.
        printed = (printed + text).replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b\[[0-9;?]*[A-Za-z]/g, "");
        found(printed, (line) => child.stdin!.write(`${line}\n`));
      };
      child.stdout!.setEncoding("utf8").on("data", see);
      child.stderr!.setEncoding("utf8").on("data", see);
      child.stdin!.on("error", () => {});
      steps.signal.addEventListener("abort", stop);
      if (steps.signal.aborted) stop();
      const finish = (code: number | null) => {
        clearTimeout(timer);
        steps.signal.removeEventListener("abort", stop);
        done({ code, printed });
      };
      child.on("error", () => finish(null));
      child.on("close", finish);
    });
  }
}

/** The first address in what a program printed that leads to one of the company's own hosts. */
export function companyAddress(printed: string, hosts: RegExp): string | undefined {
  for (const [address] of printed.matchAll(/https:\/\/[^\s"'<>]+(?=\s)/g)) {
    if (URL.canParse(address) && hosts.test(new URL(address).hostname)) return address;
  }
  return undefined;
}

export const OFFLINE = /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|error sending request|dial tcp|no such host|proxyconnect|connection refused|network|unreachable|\bdns\b/i;
