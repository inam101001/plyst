// ChatGPT subscription sign-in uses Pi's Codex provider; a saved API key uses Pi's OpenAI provider.
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { failure } from "./connector.ts";
import { type Models, piAsk, piModels, piSignIn, record } from "./pi.ts";
import { PiCredentials } from "./pi-credentials.ts";
import type { Secrets } from "./secrets.ts";
import type { Connector, Failure, Job, Left, Reply, SignInSteps, State, Window } from "./types.ts";

const MODEL = "gpt-6.1-sol";
const USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
const FIVE_HOURS = 18_000;
const WEEK = 604_800;
function claims(token: string): Record<string, unknown> {
  try {
    return record(JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString("utf8"))) ?? {};
  } catch {
    return {};
  }
}

function accountId(token: string): string | undefined {
  const id = record(claims(token)["https://api.openai.com/auth"])?.chatgpt_account_id;
  return typeof id === "string" && id ? id : undefined;
}

function number(...values: unknown[]): number | undefined {
  return values.find((value): value is number => typeof value === "number" && Number.isFinite(value));
}

function usageWindows(body: unknown, now = Date.now()): Left {
  const root = record(body);
  const rate = record(root?.rate_limit) ?? record(root?.rateLimit) ?? root;
  if (!rate) return null;
  const slots = [
    { value: record(rate.primary_window) ?? record(rate.primaryWindow), fallback: "five-hours" as const },
    { value: record(rate.secondary_window) ?? record(rate.secondaryWindow), fallback: "week" as const },
  ];
  const found: Window[] = [];
  for (const { value, fallback } of slots) {
    if (!value) continue;
    const seconds = number(value.limit_window_seconds, value.window_seconds, value.limit);
    const name = seconds === FIVE_HOURS ? "five-hours" : seconds === WEEK ? "week" : fallback;
    const used = number(value.used_percent, value.usedPercent, value.percent_used);
    const remaining = number(value.percent_remaining);
    const usedPercent = used ?? (remaining === undefined ? undefined : 100 - remaining);
    if (usedPercent === undefined) continue;
    const resetSeconds = number(value.reset_after_seconds, value.resetAfterSeconds, value.resets_in_seconds);
    const resetsAt = resetSeconds !== undefined && resetSeconds >= 0
      ? new Date(now + resetSeconds * 1000).toISOString()
      : undefined;
    const prior = found.findIndex((window) => window.name === name);
    const window: Window = { name, usedPercent: Math.round(usedPercent), ...(resetsAt ? { resetsAt } : {}) };
    if (prior < 0) found.push(window);
    else found[prior] = window;
  }
  return found.length ? found : null;
}

export class ChatGpt implements Connector {
  readonly id = "chatgpt";
  #secrets: Secrets;
  #key: () => string | null;
  #credentials: PiCredentials;
  #models: Models;
  #fetch: typeof globalThis.fetch;
  timeoutMs = 240_000;

  constructor(
    secrets: Secrets,
    key: () => string | null = () => null,
    fetcher: typeof globalThis.fetch = globalThis.fetch,
  ) {
    this.#secrets = secrets;
    this.#key = key;
    this.#credentials = new PiCredentials(secrets);
    this.#models = piModels(this.#credentials, [openaiProvider(), openaiCodexProvider()]);
    this.#fetch = fetcher;
  }

  async state(): Promise<State> {
    const saved = await this.#credentials.read("openai-codex");
    const email = saved?.type === "oauth" ? record(claims(saved.access)["https://api.openai.com/profile"])?.email : undefined;
    return { installed: true, signedIn: this.#key() !== null || saved?.type === "oauth", ...(typeof email === "string" ? { account: email } : {}) };
  }

  async signIn(steps: SignInSteps): Promise<{ ok: true } | Failure> {
    const result = await piSignIn(this.#models, "openai-codex", steps);
    // A sign-in kept by an earlier plyst must not stay behind.
    if (result.ok) this.#secrets.set("chatgpt", null);
    return result;
  }

  async run(job: Job, signal: AbortSignal): Promise<Reply> {
    if (signal.aborted) return { ...failure("stopped"), left: null };
    let left = await this.left();
    const spent = left?.find((window) => window.usedPercent >= 100);
    if (spent) return { ...failure("limit", undefined, spent.resetsAt), left };
    const reply = await piAsk(this.#models, this.#key() ? "openai" : "openai-codex", MODEL, job, {
      signal, timeoutMs: this.timeoutMs, fetch: this.#fetch, effort: "medium",
    });
    if (reply.ok || reply.trouble === "limit") left = await this.left();
    if (!reply.ok && reply.trouble === "limit") return { ...reply, resetsAt: left?.find((window) => window.usedPercent >= 100)?.resetsAt, left };
    return { ...reply, left };
  }

  async left(): Promise<Left> {
    if (this.#key()) return null;
    try {
      const auth = await this.#models.getAuth("openai-codex", { signal: AbortSignal.timeout(45_000) });
      if (!auth?.auth.apiKey) return null;
      const account = accountId(auth.auth.apiKey);
      const answer = await this.#fetch(USAGE_URL, {
        headers: {
          authorization: `Bearer ${auth.auth.apiKey}`,
          ...(account ? { "chatgpt-account-id": account } : {}),
          "user-agent": "plyst",
        },
        signal: AbortSignal.timeout(45_000),
      });
      if (!answer.ok) return null;
      return usageWindows(await answer.json());
    } catch {
      return null;
    }
  }

  async signOut(): Promise<void> {
    await this.#models.logout("openai-codex");
    this.#secrets.set("chatgpt", null);
  }
}
