// What ChatGPT and Grok share: Pi's models over plyst's encrypted sign-ins, and one strict-JSON request.
import { createModels, type AuthPrompt, type Provider } from "@earendil-works/pi-ai";
import { failure, OFFLINE } from "./connector.ts";
import type { PiCredentials } from "./pi-credentials.ts";
import type { Failure, Job, SignInSteps } from "./types.ts";

// Pi would otherwise take keys from the person's environment.
const emptyAuthContext = { env: async () => undefined, fileExists: async () => false };

export type Models = ReturnType<typeof createModels>;

export function piModels(credentials: PiCredentials, providers: Provider[]): Models {
  const models = createModels({ credentials, authContext: emptyAuthContext, identity: { userAgent: { custom: "plyst" } } });
  for (const provider of providers) models.setProvider(provider);
  return models;
}

export function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function piFailure(error: unknown): Failure {
  const message = error instanceof Error ? error.message : String(error);
  if (OFFLINE.test(message) || /fetch failed|ECONN|ENOTFOUND|network error/i.test(message)) return failure("offline");
  if (/cancelled|canceled|aborted/i.test(message)) return failure("stopped");
  if (/FreeUsageLimitError|GoUsageLimitError|Monthly usage limit reached|insufficient_quota|quota exceeded|usage limit|\b402\b/i.test(message)) return failure("limit");
  if (/invalid_grant|refresh_token_reused|oauth.*refresh|refresh.*token|\b401\b|unauthori[sz]ed|token expired|no api key for provider|provider is not configured/i.test(message)) return failure("signed-out");
  if (/not_eligible|scope_not_authorized|\b403\b|forbidden|not eligible|authorization was denied/i.test(message)) return failure("refused");
  if (/\b429\b|rate.?limit|overloaded|unavailable|server_error|\b5\d\d\b/i.test(message)) return failure("busy");
  return failure("unknown");
}

/** Answers what Pi asks during a sign-in. A browser sign-in races the pasted code against the page's return. */
async function piPrompt(prompt: AuthPrompt, steps: SignInSteps): Promise<string> {
  if (prompt.type === "select" && prompt.options.some((option) => option.id === "device_code")) {
    return steps.method === "device_code" ? "device_code" : "browser";
  }
  const pasted = steps.paste();
  const { signal } = prompt;
  if (!signal) return pasted;
  if (signal.aborted) throw signal.reason ?? new Error("Sign-in was stopped.");
  let abort!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason ?? new Error("Sign-in was stopped."));
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    return await Promise.race([pasted, cancelled]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

export async function piSignIn(models: Models, provider: string, steps: SignInSteps): Promise<{ ok: true } | Failure> {
  try {
    await models.login(provider, "oauth", {
      signal: steps.signal,
      prompt: (prompt) => piPrompt(prompt, steps),
      notify: (event) => {
        if (event.type === "auth_url") steps.open(event.url);
        else if (event.type === "device_code") {
          steps.show(event.userCode);
          if (event.openBrowserOnConfirm !== false) steps.open(event.verificationUri);
        }
      },
    }, { agentName: "plyst" });
    return { ok: true };
  } catch (error) {
    return steps.signal.aborted ? failure("stopped") : piFailure(error);
  }
}

type Ask = { signal: AbortSignal; timeoutMs: number; fetch: typeof globalThis.fetch; effort: "low" | "medium" };

/** One request with no tools and no storage, answered in the job's shape. */
export async function piAsk(
  models: Models,
  provider: string,
  modelId: string,
  job: Job,
  { signal, timeoutMs, fetch, effort }: Ask,
): Promise<{ ok: true; data: unknown } | Failure> {
  const model = models.getModel(provider, modelId);
  if (!model) return failure("needs-update");
  const timeout = AbortSignal.timeout(timeoutMs);
  const stopped = (error?: unknown): Failure | null =>
    signal.aborted ? failure("stopped")
      : timeout.aborted || (error instanceof Error && error.name === "TimeoutError") ? failure("no-answer")
        : null;
  try {
    const stream = models.streamSimple(model, {
      systemPrompt: job.system,
      messages: [{ role: "user", content: job.input, timestamp: Date.now() }],
    }, {
      signal: AbortSignal.any([signal, timeout]),
      fetch,
      reasoning: effort,
      transport: "sse",
      maxRetries: 0,
      onPayload: (payload) => {
        const body = record(payload);
        if (!body) throw new Error("Pi did not create an object request.");
        return {
          ...body,
          store: false,
          text: { ...record(body.text), format: { type: "json_schema", name: job.kind, strict: true, schema: job.schema } },
        };
      },
    });
    for await (const event of stream) {
      if (event.type === "error") return stopped() ?? piFailure(event.error.errorMessage ?? "");
      if (event.type !== "done") continue;
      try {
        return { ok: true, data: JSON.parse(event.message.content.flatMap((part) => part.type === "text" ? [part.text] : []).join("")) };
      } catch {
        return failure("bad-answer");
      }
    }
    return stopped() ?? failure("offline", "The answer broke off.");
  } catch (error) {
    return stopped(error) ?? piFailure(error);
  }
}
