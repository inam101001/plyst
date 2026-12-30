import type { AuthOperationOptions, Credential, CredentialInfo, CredentialStore } from "@earendil-works/pi-ai";
import type { Secrets } from "./secrets.ts";

type SecretNames = { apiKey?: string; oauth?: string };
const NAMES: Record<string, SecretNames> = {
  openai: { apiKey: "key-chatgpt" },
  "openai-codex": { oauth: "pi-openai-codex" },
  xai: { apiKey: "key-grok", oauth: "pi-xai" },
};

function stopped(signal?: AbortSignal): void {
  if (signal?.aborted) throw signal.reason ?? new Error("Credential operation stopped.");
}

async function waitForTurn(turn: Promise<void>, signal?: AbortSignal): Promise<void> {
  stopped(signal);
  if (!signal) return turn;
  let abort!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason ?? new Error("Credential operation stopped."));
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    await Promise.race([turn, cancelled]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

export class PiCredentials implements CredentialStore {
  #secrets: Secrets;
  #locks = new Map<string, Promise<void>>();

  constructor(secrets: Secrets) {
    this.#secrets = secrets;
  }

  async read(providerId: string, options?: AuthOperationOptions): Promise<Credential | undefined> {
    stopped(options?.signal);
    const names = NAMES[providerId];
    if (!names) return undefined;
    const key = names.apiKey ? this.#secrets.get(names.apiKey) : null;
    // A paid key was entered on purpose, so it goes before a sign-in of the same provider.
    if (key) return { type: "api_key", key };
    if (names.oauth) {
      const stored = this.#secrets.get(names.oauth);
      if (stored) {
        const credential = JSON.parse(stored) as Credential;
        if (credential.type !== "oauth") throw new Error(`Invalid stored Pi credential for ${providerId}.`);
        return credential;
      }
    }
    return undefined;
  }

  async list(options?: AuthOperationOptions): Promise<readonly CredentialInfo[]> {
    const found: CredentialInfo[] = [];
    for (const providerId of Object.keys(NAMES)) {
      stopped(options?.signal);
      const credential = await this.read(providerId, options);
      if (credential) found.push({ providerId, type: credential.type });
    }
    return found;
  }

  async modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
    options?: AuthOperationOptions,
  ): Promise<Credential | undefined> {
    const names = NAMES[providerId];
    if (!names) throw new Error(`No encrypted Pi credential slot for ${providerId}.`);
    const previous = this.#locks.get(providerId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => { release = resolve; });
    const tail = previous.catch(() => undefined).then(() => current);
    this.#locks.set(providerId, tail);
    try {
      await waitForTurn(previous, options?.signal);
      stopped(options?.signal);
      const stored = await this.read(providerId, options);
      const next = await fn(stored);
      stopped(options?.signal);
      if (!next) return stored;
      if (next.type === "oauth" && names.oauth) {
        this.#secrets.set(names.oauth, JSON.stringify(next));
      } else if (next.type === "api_key" && names.apiKey) {
        this.#secrets.set(names.apiKey, next.key ?? null);
      } else {
        throw new Error(`Unsupported Pi credential type for ${providerId}.`);
      }
      return next;
    } finally {
      release();
      void tail.then(() => {
        if (this.#locks.get(providerId) === tail) this.#locks.delete(providerId);
      });
    }
  }

  /** Removes a sign-in and keeps the paid key, in turn with a renewal that would save it again. */
  async forgetSignIn(providerId: string): Promise<void> {
    const name = NAMES[providerId]?.oauth;
    if (!name) return;
    await this.modify(providerId, async () => {
      this.#secrets.set(name, null);
      return undefined;
    });
  }

  async delete(providerId: string, options?: AuthOperationOptions): Promise<void> {
    const names = NAMES[providerId];
    if (!names) return;
    await this.modify(providerId, async () => {
      if (names.oauth) this.#secrets.set(names.oauth, null);
      if (names.apiKey) this.#secrets.set(names.apiKey, null);
      return undefined;
    }, options);
  }
}
