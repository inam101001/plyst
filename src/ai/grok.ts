// Grok: xAI's device-code sign-in or a paid key, asked through Pi. An account that xAI refuses there can
// use the person's own Grok Build instead.
import { xaiProvider } from "@earendil-works/pi-ai/providers/xai";
import { failure, type ProgramOptions } from "./connector.ts";
import { GrokBuild } from "./grok-build.ts";
import { GROK_USAGE_URL, grokWeek } from "./grok-usage.ts";
import { type Models, piAsk, piModels, piSignIn } from "./pi.ts";
import { PiCredentials } from "./pi-credentials.ts";
import type { Secrets } from "./secrets.ts";
import type { Connector, Failure, Job, Left, Reply, SignInSteps, State } from "./types.ts";

const MODEL = "grok-4.7";
const EFFORT = { judge: "low", write: "medium" } as const;
const SIGN_IN = "pi-xai";
// Set while the person uses Grok Build, whose sign-in plyst cannot see.
const BUILD = "grok-build";

export class Grok implements Connector {
  readonly id = "grok";
  #secrets: Secrets;
  #key: () => string | null;
  #build: GrokBuild;
  #models: Models;
  #fetch: typeof globalThis.fetch;
  // Longer than the slowest real answer seen, which took 128 seconds.
  timeoutMs = 200_000;

  constructor(
    secrets: Secrets,
    key: () => string | null,
    program: ProgramOptions,
    fetcher: typeof globalThis.fetch = globalThis.fetch,
  ) {
    this.#secrets = secrets;
    this.#key = key;
    this.#build = new GrokBuild(program);
    this.#models = piModels(new PiCredentials(secrets), [xaiProvider()]);
    this.#fetch = fetcher;
  }

  /** Which way a job goes. A paid key was entered on purpose, so it goes before a sign-in. */
  #way(): "pi" | "build" | null {
    if (this.#key() !== null || this.#secrets.get(SIGN_IN) !== null) return "pi";
    return this.#secrets.get(BUILD) !== null ? "build" : null;
  }

  async state(): Promise<State> {
    const way = this.#way();
    if (way === "build") return { ...(await this.#build.state()), program: true };
    return { installed: true, signedIn: way === "pi" };
  }

  async signIn(steps: SignInSteps): Promise<{ ok: true } | Failure> {
    const program = steps.method === "program";
    const result = program ? await this.#build.signIn(steps) : await piSignIn(this.#models, "xai", steps);
    if (result.ok) {
      this.#secrets.set(BUILD, program ? "1" : null);
      if (program) this.#secrets.set(SIGN_IN, null);
    }
    return result;
  }

  async run(job: Job, signal: AbortSignal): Promise<Reply> {
    const way = this.#way();
    if (way === "build") return this.#build.run(job, signal);
    if (way === null) return { ...failure("signed-out"), left: null };
    if (signal.aborted) return { ...failure("stopped"), left: null };
    let left = await this.left();
    const spent = left?.find((window) => window.usedPercent >= 100);
    if (spent) return { ...failure("limit", undefined, spent.resetsAt), left };
    const reply = await piAsk(this.#models, "xai", MODEL, job, {
      signal, timeoutMs: this.timeoutMs, fetch: this.#fetch, effort: EFFORT[job.kind],
    });
    if (reply.ok || reply.trouble === "limit") left = await this.left();
    if (!reply.ok && reply.trouble === "limit") return { ...reply, resetsAt: left?.find((window) => window.usedPercent >= 100)?.resetsAt, left };
    return { ...reply, left };
  }

  async left(): Promise<Left> {
    // A paid key has no plan, and Grok Build shows none of it.
    if (this.#key() !== null || this.#way() !== "pi") return null;
    try {
      const auth = await this.#models.getAuth("xai", { signal: AbortSignal.timeout(45_000) });
      if (!auth?.auth.apiKey) return null;
      const answer = await this.#fetch(GROK_USAGE_URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${auth.auth.apiKey}`,
          "content-type": "application/grpc-web+proto",
          "x-grpc-web": "1",
          "user-agent": "plyst",
        },
        // The request is an empty message.
        body: new Uint8Array(5),
        signal: AbortSignal.timeout(45_000),
      });
      return answer.ok ? grokWeek(new Uint8Array(await answer.arrayBuffer())) : null;
    } catch {
      return null;
    }
  }

  async signOut(): Promise<void> {
    this.#secrets.set(SIGN_IN, null);
    this.#secrets.set(BUILD, null);
  }
}
