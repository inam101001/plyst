// Grok: xAI's device-code sign-in or a paid key, asked through Pi. An account that xAI refuses there can
// use the person's own Grok Build instead.
import { xaiProvider } from "@earendil-works/pi-ai/providers/xai";
import { failure, type ProgramOptions } from "./connector.ts";
import { GrokBuild } from "./grok-build.ts";
import { GROK_USAGE_URL, grokWeek } from "./grok-usage.ts";
import { briefly, liveFetch, type Models, piAsk, piJob, piModels, piSignIn } from "./pi.ts";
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
  #credentials: PiCredentials;
  #models: Models;
  #fetch: typeof globalThis.fetch;
  // Longer than the slowest real answer seen, which took 128 seconds.
  timeoutMs = 200_000;

  constructor(
    secrets: Secrets,
    key: () => string | null,
    program: ProgramOptions,
    fetcher: typeof globalThis.fetch = liveFetch,
  ) {
    this.#secrets = secrets;
    this.#key = key;
    this.#build = new GrokBuild(program);
    this.#credentials = new PiCredentials(secrets);
    this.#models = piModels(this.#credentials, [xaiProvider()]);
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
      if (program) await this.#credentials.forgetSignIn("xai");
    }
    return result;
  }

  async run(job: Job, signal: AbortSignal): Promise<Reply> {
    const way = this.#way();
    if (way === "build") return this.#build.run(job, signal);
    if (way === null) return { ...failure("signed-out"), left: null };
    if (signal.aborted) return { ...failure("stopped"), left: null };
    return piJob(() => this.left(signal), () => piAsk(this.#models, "xai", MODEL, job, {
      signal, timeoutMs: this.timeoutMs, fetch: this.#fetch, effort: EFFORT[job.kind],
    }));
  }

  async left(signal?: AbortSignal): Promise<Left> {
    // A paid key has no plan, and Grok Build shows none of it.
    if (this.#key() !== null || this.#way() !== "pi") return null;
    try {
      const auth = await this.#models.getAuth("xai", { signal: briefly() });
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
        signal: briefly(signal),
      });
      return answer.ok ? grokWeek(new Uint8Array(await answer.arrayBuffer())) : null;
    } catch {
      return null;
    }
  }

  async signOut(): Promise<void> {
    await this.#credentials.forgetSignIn("xai");
    this.#secrets.set(BUILD, null);
  }
}
