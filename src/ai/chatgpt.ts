// ChatGPT subscription sign-in uses Pi's Codex provider; a saved API key uses Pi's OpenAI provider.
import { createModels, type AuthPrompt } from "@earendil-works/pi-ai";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { failure, OFFLINE } from "./connector.ts";
import { PiCredentials } from "./pi-credentials.ts";
import type { Secrets } from "./secrets.ts";
import type { Connector, Failure, Job, Left, Reply, SignInSteps, State, Window } from "./types.ts";

const MODEL = "gpt-6.1-sol";
const USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
const FIVE_HOURS = 18_000;
const WEEK = 604_800;
const emptyAuthContext = { env: async () => undefined, fileExists: async () => false };
const appIdentity = { userAgent: { custom: "plyst" } } as const;

function accountId(token: string): string | undefined {
  const payload = token.split(".")[1];
  if (!payload) return undefined;
  try {
    const claim = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"))?.["https://api.openai.com/auth"]?.chatgpt_account_id;
    return typeof claim === "string" && claim ? claim : undefined;
  } catch {
    return undefined;
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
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

function statusFromMessage(message: string): Failure {
  if (OFFLINE.test(message) || /fetch failed|ECONN|ENOTFOUND|network error/i.test(message)) return failure("offline");
  if (/cancelled|canceled|aborted/i.test(message)) return failure("stopped");
  if (/FreeUsageLimitError|GoUsageLimitError|Monthly usage limit reached|insufficient_quota|quota exceeded|usage limit/i.test(message)) return failure("limit");
  if (/invalid_grant|refresh_token_reused|oauth.*refresh|refresh.*token|\b401\b|unauthori[sz]ed|token expired|no api key for provider|provider is not configured/i.test(message)) return failure("signed-out");
  if (/not_eligible|scope_not_authorized|\b403\b|forbidden|not eligible/i.test(message)) return failure("refused");
  if (/\b429\b|rate.?limit|overloaded|unavailable|server_error|\b5\d\d\b/i.test(message)) return failure("busy");
  return failure("unknown");
}

export class ChatGpt implements Connector {
  readonly id = "chatgpt";
  #secrets: Secrets;
  #key: () => string | null;
  #credentials: PiCredentials;
  #models: ReturnType<typeof createModels>;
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
    this.#models = createModels({ credentials: this.#credentials, authContext: emptyAuthContext, identity: appIdentity });
    this.#models.setProvider(openaiProvider());
    this.#models.setProvider(openaiCodexProvider());
    this.#fetch = fetcher;
  }

  async state(): Promise<State> {
    const saved = await this.#credentials.read("openai-codex");
    return { installed: true, signedIn: this.#key() !== null || saved?.type === "oauth" };
  }

  async signIn(steps: SignInSteps): Promise<{ ok: true } | Failure> {
    try {
      await this.#models.login("openai-codex", "oauth", {
        signal: steps.signal,
        prompt: async (prompt: AuthPrompt) => this.#prompt(prompt, steps),
        notify: (event) => {
          if (event.type === "auth_url") steps.open(event.url);
          else if (event.type === "device_code") {
            steps.show(event.userCode);
            if (event.openBrowserOnConfirm !== false) steps.open(event.verificationUri);
          }
        },
      }, { agentName: "plyst" });
      this.#secrets.set("chatgpt", null);
      return { ok: true };
    } catch (error) {
      return steps.signal.aborted ? failure("stopped") : statusFromMessage(error instanceof Error ? error.message : String(error));
    }
  }

  async #prompt(prompt: AuthPrompt, steps: SignInSteps): Promise<string> {
    if (prompt.type === "select" && prompt.options.some((option) => option.id === "device_code")) {
      return steps.method ?? "browser";
    }
    const pasted = steps.paste();
    const promptSignal = prompt.signal;
    if (!promptSignal) return pasted;
    if (promptSignal.aborted) throw promptSignal.reason ?? new Error("Sign-in was stopped.");
    let abort!: () => void;
    const cancelled = new Promise<never>((_, reject) => {
      abort = () => reject(promptSignal.reason ?? new Error("Sign-in was stopped."));
      promptSignal.addEventListener("abort", abort, { once: true });
    });
    try {
      return await Promise.race([pasted, cancelled]);
    } finally {
      promptSignal.removeEventListener("abort", abort);
    }
  }

  async run(job: Job, signal: AbortSignal): Promise<Reply> {
    if (signal.aborted) return { ...failure("stopped"), left: null };
    let left = await this.left();
    const spent = left?.find((window) => window.usedPercent >= 100);
    if (spent) return { ...failure("limit", undefined, spent.resetsAt), left };
    const provider = this.#key() ? "openai" : "openai-codex";
    const model = this.#models.getModel(provider, MODEL);
    if (!model) return { ...failure("needs-update"), left };
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const stop = AbortSignal.any([signal, timeout]);
    try {
      const stream = this.#models.streamSimple(model, {
        systemPrompt: job.system,
        messages: [{ role: "user", content: job.input, timestamp: Date.now() }],
      }, {
        signal: stop,
        fetch: this.#fetch,
        reasoning: "medium",
        transport: "sse",
        maxRetries: 0,
        onPayload: (payload) => {
          const body = record(payload);
          if (!body) throw new Error("Pi did not create an object request.");
          const text = record(body.text);
          return {
            ...body,
            store: false,
            text: {
              ...text,
              format: { type: "json_schema", name: job.kind, strict: true, schema: job.schema },
            },
          };
        },
      });
      for await (const event of stream) {
        if (event.type === "error") {
          if (signal.aborted) return { ...failure("stopped"), left };
          if (timeout.aborted) return { ...failure("no-answer"), left };
          const issue = statusFromMessage(event.error.errorMessage ?? "");
          if (issue.trouble === "limit") left = await this.left();
          return { ...issue, ...(issue.trouble === "limit" ? { resetsAt: left?.find((window) => window.usedPercent >= 100)?.resetsAt } : {}), left };
        }
        if (event.type !== "done") continue;
        const text = event.message.content
          .flatMap((part) => part.type === "text" ? [part.text] : [])
          .join("");
        try {
          const data = JSON.parse(text);
          left = await this.left();
          return { ok: true, data, left };
        } catch {
          return { ...failure("bad-answer"), left };
        }
      }
      if (signal.aborted) return { ...failure("stopped"), left };
      if (timeout.aborted) return { ...failure("no-answer"), left };
      return { ...failure("offline", "The answer broke off."), left };
    } catch (error) {
      if (signal.aborted) return { ...failure("stopped"), left };
      if (timeout.aborted || (error instanceof Error && error.name === "TimeoutError")) return { ...failure("no-answer"), left };
      return { ...statusFromMessage(error instanceof Error ? error.message : String(error)), left };
    }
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
