// What ChatGPT and Grok share: Pi's models over plyst's encrypted sign-ins, and one strict-JSON request.
import { createModels, type AuthPrompt, type Provider } from "@earendil-works/pi-ai";
import { failure, OFFLINE } from "./connector.ts";
import type { PiCredentials } from "./pi-credentials.ts";
import type { Failure, Job, Left, Reply, SignInSteps } from "./types.ts";

// Pi would otherwise take keys from the person's environment.
const emptyAuthContext = { env: async () => undefined, fileExists: async () => false };

export type Models = ReturnType<typeof createModels>;

export function piModels(credentials: PiCredentials, providers: Provider[]): Models {
  const models = createModels({ credentials, authContext: emptyAuthContext, identity: { userAgent: { custom: "plyst" } } });
  for (const provider of providers) models.setProvider(provider);
  return models;
}

/** Looked up at each call, so that no connector keeps the fetch it started with. */
export const liveFetch: typeof globalThis.fetch = (input, init) => globalThis.fetch(input, init);

export function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

const SPENT = /FreeUsageLimitError|GoUsageLimitError|Monthly usage limit reached|insufficient_quota|quota exceeded|exceeded your current quota|usage limit/i;
const NO_NETWORK = /fetch failed|ECONN|ENOTFOUND|network error/i;

/** Pi's words for a failed request can leave out the company's status, so the status is read first. */
export function piFailure(error: unknown, status?: number): Failure {
  const message = error instanceof Error ? error.message : String(error);
  if (status === 401) return failure("signed-out");
  if (status === 402) return failure("limit");
  if (status === 403) return failure("refused");
  if (status === 429) return failure(SPENT.test(message) ? "limit" : "busy");
  if (status !== undefined && status >= 500) return failure("busy");
  if (OFFLINE.test(message) || NO_NETWORK.test(message)) return failure("offline");
  if (/cancelled|canceled|aborted/i.test(message)) return failure("stopped");
  if (SPENT.test(message) || /\b402\b/.test(message)) return failure("limit");
  if (/invalid_grant|refresh_token_reused|\b401\b|unauthori[sz]ed|token expired|no api key for provider|provider is not configured/i.test(message)) return failure("signed-out");
  if (/not_eligible|scope_not_authorized|\b403\b|forbidden|not eligible|authorization was denied/i.test(message)) return failure("refused");
  if (/\b429\b|rate.?limit|overloaded|unavailable|server_error|\b5\d\d\b/i.test(message)) return failure("busy");
  return failure("unknown");
}

/** A sign-in has ended only when the company refuses to renew it. Any other failed renewal can pass. */
function renewalFailure(cause: unknown): Failure {
  const message = cause instanceof Error ? cause.message : String(cause);
  if (/invalid_grant|refresh_token_(expired|reused|invalidated)|\b401\b/i.test(message)) return failure("signed-out");
  if (OFFLINE.test(message) || NO_NETWORK.test(message)) return failure("offline");
  if (/timeout|timed out|aborted/i.test(message)) return failure("no-answer");
  return failure("busy");
}

const full = (left: Left) => left?.find((window) => window.usedPercent >= 100);

/**
 * The time each step of reading a plan's limits may take. `signal` is the person's stop. It is left out
 * where a sign-in may be renewed: ended halfway, a renewal would lose the new sign-in with the old one used up.
 */
export const briefly = (signal?: AbortSignal): AbortSignal =>
  AbortSignal.any([AbortSignal.timeout(45_000), ...(signal ? [signal] : [])]);

type Asked = { ok: true; data: unknown } | (Failure & { status?: number });

/** A job between two readings of the plan: a full one sends nothing and gives a reached limit its end. */
export async function piJob(read: () => Promise<Left>, ask: () => Promise<Asked>): Promise<Reply> {
  let left = await read();
  const spent = full(left);
  if (spent) return { ...failure("limit", undefined, spent.resetsAt), left };
  const reply = await ask();
  if (reply.ok) return { ...reply, left: await read() };
  const { status, ...failed } = reply;
  if (failed.trouble !== "limit") return { ...failed, left };
  left = await read();
  const reached = full(left);
  // A company answers 429 to a short burst too, so a reading with room left outweighs its words.
  if (status === 429 && left && !reached) return { ...failure("busy"), left };
  return { ...failed, resetsAt: reached?.resetsAt, left };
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
): Promise<Asked> {
  const model = models.getModel(provider, modelId);
  if (!model) return failure("needs-update");
  const timeout = AbortSignal.timeout(timeoutMs);
  const stopped = (error?: unknown): Failure | null =>
    signal.aborted ? failure("stopped")
      : timeout.aborted || (error instanceof Error && error.name === "TimeoutError") ? failure("no-answer")
        : null;
  let status: number | undefined;
  try {
    // Asked for first: the stream would drop why a renewal failed.
    await models.getAuth(provider, { signal: AbortSignal.any([signal, timeout]) });
    const stream = models.streamSimple(model, {
      systemPrompt: job.system,
      messages: [{ role: "user", content: job.input, timestamp: Date.now() }],
    }, {
      signal: AbortSignal.any([signal, timeout]),
      fetch,
      reasoning: effort,
      transport: "sse",
      maxRetries: 0,
      onResponse: (response) => { status = response.status; },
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
      if (event.type === "error") return stopped() ?? { ...piFailure(event.error.errorMessage ?? "", status), status };
      if (event.type !== "done") continue;
      try {
        return { ok: true, data: JSON.parse(event.message.content.flatMap((part) => part.type === "text" ? [part.text] : []).join("")) };
      } catch {
        return failure("bad-answer");
      }
    }
    return stopped() ?? failure("offline", "The answer broke off.");
  } catch (error) {
    const { code, cause } = (error ?? {}) as { code?: unknown; cause?: unknown };
    return stopped(error) ?? (code === "oauth" ? renewalFailure(cause) : piFailure(error, status));
  }
}
