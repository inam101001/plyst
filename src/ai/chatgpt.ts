// ChatGPT is asked directly: OpenAI's sign-in for open-source apps (browser and PKCE, no client secret),
// then the Responses API. https://developers.openai.com/siwc/token-sharing-open-source
import { createHash, createPublicKey, randomBytes, randomUUID, verify } from "node:crypto";
import { createServer } from "node:http";
import { failure, OFFLINE } from "./connector.ts";
import type { Secrets } from "./secrets.ts";
import type { Connector, Failure, Job, Left, Reply, SignInSteps, State } from "./types.ts";

export type OpenAiAddresses = { auth: string; discovery: string; api: string };
const OPENAI: OpenAiAddresses = {
  auth: "https://auth.openai.com/api/accounts",
  discovery: "https://auth.openai.com/.well-known/openid-configuration",
  api: "https://api.openai.com/v1",
};
const RESOURCE = "https://api.openai.com/v1";
const PLAN_SCOPE = "chatgpt.tokens.use.direct";
const SCOPE = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`;
// A paid key lists every model OpenAI sells, so plyst names one.
const KEY_MODEL = "gpt-6.1-sol";
// Refresh tokens that will never work again.
const DEAD = ["invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused"];

type SignIn = { clientId: string; accessToken: string; refreshToken: string; idToken: string; until: number };

const base64 = (data: Buffer) => data.toString("base64url");
const form = (fields: Record<string, string>): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(fields),
});
const codeOf = (body: any): string => body?.error?.code ?? body?.error?.type ?? (typeof body?.error === "string" ? body.error : "");

export function chatGptFailure(status: number | null, code: string, message?: string): Failure {
  const said = [status, code, message].filter(Boolean).join(" ");
  // Only these two mean that nothing is left. Any other 429 passes in a moment.
  if (code === "subscription_sharing_usage_limit_exceeded" || code === "insufficient_quota") return failure("limit", said);
  if (/not_eligible|scope_not_authorized|invalid_authorization_context|route_not_supported/.test(code)) return failure("refused", said);
  if (code === "subscription_sharing_unsupported_capability") return failure("needs-update", said);
  if (status === 401) return failure("signed-out", said);
  if (status === 403) return failure("refused", said);
  if (status === 429 || (status ?? 0) >= 500 || /unavailable|server_error|overloaded/.test(code)) return failure("busy", said);
  return failure("unknown", said);
}

function networkFailure(error: unknown): Failure {
  const { name, message, cause } = error as Error & { cause?: { code?: string; errors?: { code?: string }[] } };
  if (name === "TimeoutError" || name === "AbortError") return failure("no-answer", name);
  const reason = cause?.code ?? cause?.errors?.[0]?.code ?? message;
  return failure(OFFLINE.test(reason) || message === "fetch failed" ? "offline" : "unknown", reason);
}

export class ChatGpt implements Connector {
  readonly id = "chatgpt";
  #secrets: Secrets;
  #key: () => string | null;
  #at: OpenAiAddresses;
  /** A client ID that a refused sign-in used. It is used once more, then plyst registers anew. */
  #kept: string | null = null;
  /** The refresh under way. A refresh token works once, so every caller waits for the same one. */
  #refreshing: Promise<string | Failure> | null = null;
  timeoutMs = 240_000;

  constructor(secrets: Secrets, key: () => string | null = () => null, addresses: OpenAiAddresses = OPENAI) {
    this.#secrets = secrets;
    this.#key = key;
    this.#at = addresses;
  }

  #saved(): SignIn | null {
    const stored = this.#secrets.get("chatgpt");
    return stored ? (JSON.parse(stored) as SignIn) : null;
  }

  async state(): Promise<State> {
    return { installed: true, signedIn: this.#key() !== null || this.#saved() !== null };
  }

  /** One press of "Continue with ChatGPT": fresh secret values, one listener, one exchange of the code. */
  async signIn(steps: SignInSteps): Promise<{ ok: true } | Failure> {
    const retry = this.#kept;
    this.#kept = null;
    const [state, nonce, verifier] = [24, 24, 48].map((bytes) => base64(randomBytes(bytes)));
    const server = createServer();
    try {
      let host = this.#secrets.get("chatgpt-host");
      if (!host) {
        host = `urn:uuid:${randomUUID()}`;
        this.#secrets.set("chatgpt-host", host);
      }
      // OpenAI's registration of plyst on this computer, kept apart from the tokens so that it lasts.
      const known = retry ?? this.#secrets.get("chatgpt-client");
      await new Promise<void>((listening, failed) => server.once("error", failed).listen(0, "127.0.0.1", listening));
      const redirect = `http://127.0.0.1:${(server.address() as { port: number }).port}/auth/callback`;
      const query = new URLSearchParams({
        client_id: known ?? "dynamic_agent_client",
        ...(known ? {} : { agent_name_hint: "plyst" }),
        ext_agent_host_id: host,
        response_type: "code",
        redirect_uri: redirect,
        scope: SCOPE,
        resource: RESOURCE,
        state,
        nonce,
        code_challenge_method: "S256",
        code_challenge: base64(createHash("sha256").update(verifier).digest()),
      });
      const callback = new Promise<URLSearchParams | null>((done) => {
        const giveUp = setTimeout(() => done(null), 15 * 60_000);
        const stop = () => done(null);
        steps.signal.addEventListener("abort", stop);
        server.on("close", () => {
          clearTimeout(giveUp);
          steps.signal.removeEventListener("abort", stop);
        });
        server.on("request", (request, response) => {
          const url = URL.canParse(request.url ?? "/", redirect) ? new URL(request.url ?? "/", redirect) : null;
          // Another page on this computer cannot finish a sign-in it did not start.
          if (url?.pathname !== "/auth/callback" || url.searchParams.get("state") !== state) {
            response.writeHead(404).end();
            return;
          }
          response.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", connection: "close" });
          response.end("You can now close this page and return to plyst.");
          done(url.searchParams);
        });
        if (steps.signal.aborted) stop();
      });
      // A registration belongs to one ChatGPT account. When the page gets nowhere with it, the next
      // press registers anew, or a person could never sign in with another account.
      const gaveUp = (why: Failure) => {
        if (known) this.#secrets.set("chatgpt-client", null);
        return why;
      };
      steps.open(`${this.#at.auth}/authorize?${query}`);
      const back = await callback;
      if (!back) return gaveUp(failure("signed-out"));
      if (back.get("error")) return gaveUp(failure("refused", back.get("error_description") ?? back.get("error")!));
      const clientId = known ?? back.get("client_id");
      const code = back.get("code");
      if (!clientId || !code || (known && back.get("client_id") && back.get("client_id") !== known)) return gaveUp(failure("unknown", "The sign-in page sent back an incomplete answer."));

      const answer = await fetch(`${this.#at.auth}/oauth/token`, form({
        grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: redirect, resource: RESOURCE,
      }));
      const tokens = (await answer.json().catch(() => ({}))) as any;
      if (!answer.ok) {
        if (!retry) this.#kept = clientId;
        else if (codeOf(tokens) === "invalid_grant") this.#secrets.set("chatgpt-client", null);
        // Seen on a free account: OpenAI allows the sign-in and refuses this last step.
        return failure(codeOf(tokens) === "invalid_grant" ? "refused" : "unknown", `${answer.status} ${codeOf(tokens)}`);
      }
      if (!String(tokens.scope ?? "").split(" ").includes(PLAN_SCOPE)) {
        this.#secrets.set("chatgpt-client", clientId);
        return failure("refused", "The plan may not be used in other apps.");
      }
      if (!(await this.#genuine(tokens.id_token, clientId, nonce))) return failure("unknown", "OpenAI's proof of the sign-in does not match.");
      this.#secrets.set("chatgpt", JSON.stringify({
        clientId,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        idToken: tokens.id_token,
        until: Date.now() + (tokens.expires_in - 60) * 1000,
      } satisfies SignIn));
      this.#secrets.set("chatgpt-client", clientId);
      return { ok: true };
    } catch (error) {
      return networkFailure(error);
    } finally {
      server.close();
      server.closeAllConnections();
    }
  }

  /** Checks the ID token's signature, and that it is for this attempt. */
  async #genuine(token: string, clientId: string, nonce: string): Promise<boolean> {
    const discovery = (await (await fetch(this.#at.discovery)).json()) as any;
    const keys = ((await (await fetch(discovery.jwks_uri)).json()) as any).keys as any[];
    const [head, body, signature] = token.split(".");
    const { kid, alg } = JSON.parse(Buffer.from(head, "base64url").toString());
    const claims = JSON.parse(Buffer.from(body, "base64url").toString());
    const jwk = keys.find((key) => key.kid === kid);
    if (!jwk || !["RS256", "ES256"].includes(alg)) return false;
    const key = createPublicKey({ key: jwk, format: "jwk" });
    const signed = verify(
      "sha256",
      Buffer.from(`${head}.${body}`),
      alg === "ES256" ? { key, dsaEncoding: "ieee-p1363" } : key,
      Buffer.from(signature, "base64url"),
    );
    return signed && claims.iss.replace(/\/$/, "") === discovery.issuer.replace(/\/$/, "") &&
      [claims.aud].flat().includes(clientId) && claims.exp * 1000 > Date.now() && claims.nonce === nonce;
  }

  async #token(): Promise<string | Failure> {
    const key = this.#key();
    if (key) return key;
    const saved = this.#saved();
    if (!saved) return failure("signed-out");
    if (Date.now() < saved.until) return saved.accessToken;
    return (this.#refreshing ??= this.#refresh(saved).finally(() => (this.#refreshing = null)));
  }

  async #refresh(saved: SignIn): Promise<string | Failure> {
    const answer = await fetch(`${this.#at.auth}/oauth/token`, form({
      grant_type: "refresh_token", client_id: saved.clientId, refresh_token: saved.refreshToken, resource: RESOURCE,
    }));
    const tokens = (await answer.json().catch(() => ({}))) as any;
    // A sign-out or a new sign-in while OpenAI was answering wins over this answer.
    const same = this.#saved()?.refreshToken === saved.refreshToken;
    if (!answer.ok) {
      if (!DEAD.includes(codeOf(tokens))) return chatGptFailure(answer.status, codeOf(tokens));
      if (same) this.#secrets.set("chatgpt", null);
      return failure("signed-out", codeOf(tokens));
    }
    if (!same) return failure("signed-out");
    this.#secrets.set("chatgpt", JSON.stringify({
      ...saved,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? saved.refreshToken,
      idToken: tokens.id_token ?? saved.idToken,
      until: Date.now() + (tokens.expires_in - 60) * 1000,
    } satisfies SignIn));
    return tokens.access_token;
  }

  /** The first model OpenAI shows this account. */
  async #model(token: string, signal: AbortSignal): Promise<string | Failure> {
    if (this.#key()) return KEY_MODEL;
    const answer = await fetch(`${this.#at.api}/models`, { headers: { authorization: `Bearer ${token}` }, signal });
    const body = (await answer.json().catch(() => ({}))) as any;
    const first = body.models?.find((model: any) => model.visibility === "list")?.slug;
    return first ?? chatGptFailure(answer.status, codeOf(body), body.detail);
  }

  async run(job: Job, signal: AbortSignal): Promise<Reply> {
    // Nobody has found a way to read what is left of a ChatGPT plan.
    const left = null;
    const limit = AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]);
    try {
      const token = await this.#token();
      if (typeof token !== "string") return { ...token, left };
      const model = await this.#model(token, limit);
      if (typeof model !== "string") return { ...model, left };
      const answer = await fetch(`${this.#at.api}/responses`, {
        method: "POST",
        signal: limit,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          model,
          instructions: job.system,
          input: [{ role: "user", content: job.input }],
          reasoning: { effort: "medium" },
          text: { format: { type: "json_schema", name: job.kind, strict: true, schema: job.schema } },
          store: false,
          stream: true,
        }),
      });
      if (!answer.ok) {
        const body = (await answer.json().catch(() => ({}))) as any;
        return { ...chatGptFailure(answer.status, codeOf(body), body.error?.message ?? body.detail), left };
      }
      let rest = "";
      let text = "";
      for await (const chunk of answer.body!.pipeThrough(new TextDecoderStream())) {
        const parts = (rest + chunk).split(/\r?\n\r?\n/);
        rest = parts.pop()!;
        for (const part of parts) {
          const data = part.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
          if (!data || data === "[DONE]") continue;
          const event = JSON.parse(data);
          if (event.type === "response.output_text.delta") text += event.delta;
          else if (event.type === "response.completed") {
            try {
              return { ok: true, data: JSON.parse(text), left };
            } catch {
              return { ...failure("bad-answer", "The answer is not in the asked shape."), left };
            }
          } else if (["response.failed", "response.incomplete", "error"].includes(event.type)) {
            const error = event.response?.error ?? event.error ?? event;
            return { ...chatGptFailure(200, error.code ?? event.response?.incomplete_details?.reason ?? "", error.message), left };
          }
        }
      }
      return { ...failure("offline", "The answer broke off."), left };
    } catch (error) {
      return { ...networkFailure(error), left };
    }
  }

  async left(): Promise<Left> {
    return null;
  }

  async signOut(): Promise<void> {
    const saved = this.#saved();
    this.#secrets.set("chatgpt", null);
    if (!saved) return;
    try {
      const discovery = (await (await fetch(this.#at.discovery)).json()) as any;
      await fetch(discovery.revocation_endpoint, form({ token: saved.refreshToken, token_type_hint: "refresh_token", client_id: saved.clientId }));
    } catch {
      // Offline: this computer has forgotten the sign-in; ChatGPT's settings can still remove plyst.
    }
  }
}
