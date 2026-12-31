// What the app's main process does with the four AIs. Electron's parts are handed in, so that all of
// it runs in a test.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ChatGpt } from "./chatgpt.ts";
import { Claude } from "./claude.ts";
import { type Answered, type Choice, Engine, type Records } from "./engine.ts";
import { Google } from "./google.ts";
import { Grok } from "./grok.ts";
import { INSTALL_PAGE, locate } from "./program.ts";
import { type Cipher, Secrets } from "./secrets.ts";
import type { AiId, Connector, Failure, Job, Left, SignInSteps, State } from "./types.ts";

/** Google's program signs in with a Google account only. */
export type KeyedAi = Exclude<AiId, "google">;

export type SignInEvent = { code: string } | { paste: true } | { page: true; site: string };

export type HostParts = {
  /** plyst's own folder for the AIs, outside the data file and its backups. */
  folder: string;
  env: NodeJS.ProcessEnv;
  cipher: Cipher;
  /** Opens a page in the person's own browser. */
  open: (url: string) => void;
  online: () => boolean;
  records: Records | null;
  /** A company's counter caught up after a job. */
  leftRead?: (ai: AiId, left: Left) => void;
};

type Saved = Choice & { claudeVersion: string | null };

type Pending = { stop: AbortController; paste?: (code: string) => void; address?: string; code?: string };

// A sign-in that nobody finishes ends by itself.
const SIGN_IN_MS = 15 * 60_000;

export class AiHost {
  #parts: HostParts;
  #secrets: Secrets;
  #connectors: Record<AiId, Connector>;
  #engine: Engine;
  #signIn: Pending | null = null;
  #closing = new AbortController();
  #settling = new Map<AiId, NodeJS.Timeout>();

  constructor(parts: HostParts, connectors?: Record<AiId, Connector>) {
    this.#parts = parts;
    const work = join(parts.folder, "work");
    mkdirSync(join(work, "empty"), { recursive: true });
    this.#secrets = new Secrets(join(parts.folder, "secrets.json"), parts.cipher);
    const program = (ai: "claude" | "google" | "grok") => ({ command: () => locate(ai, parts.env), env: parts.env, work, closing: this.#closing.signal });
    const key = (ai: KeyedAi) => () => this.#secrets.get(`key-${ai}`);
    this.#connectors = connectors ?? {
      claude: new Claude({ ...program("claude"), key: key("claude") }, {
        read: () => this.#read().claudeVersion,
        write: (claudeVersion) => this.#write({ ...this.#read(), claudeVersion }),
      }),
      chatgpt: new ChatGpt(this.#secrets, key("chatgpt")),
      google: new Google(program("google")),
      grok: new Grok(this.#secrets, key("grok"), program("grok")),
    };
    this.#engine = new Engine(this.#connectors, {
      read: () => this.#read(),
      write: (choice) => this.#write({ ...this.#read(), ...choice }),
    }, parts.records);
  }

  #read(): Saved {
    try {
      return JSON.parse(readFileSync(join(this.#parts.folder, "ai.json"), "utf8")) as Saved;
    } catch (error) {
      // No file yet: the person has not chosen. Any other failure must not end in the file being written over.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { main: null, agreed: [], claudeVersion: null };
      throw error;
    }
  }

  #write(saved: Saved): void {
    const path = join(this.#parts.folder, "ai.json");
    writeFileSync(`${path}.new`, JSON.stringify(saved));
    renameSync(`${path}.new`, path);
  }

  /** The names of plyst's own AI files that are there and cannot be read. */
  unreadable(): string[] {
    return ["ai.json", "secrets.json"].filter((name) => {
      try {
        const held: unknown = JSON.parse(readFileSync(join(this.#parts.folder, name), "utf8"));
        return typeof held !== "object" || held === null;
      } catch (error) {
        return (error as NodeJS.ErrnoException).code !== "ENOENT";
      }
    });
  }

  /** Keeps each unreadable file under another name, and has the person choose again. */
  setAside(): void {
    for (const name of this.unreadable()) {
      const path = join(this.#parts.folder, name);
      renameSync(path, `${path}.unreadable-${Date.now()}`);
    }
    this.#write({ ...this.#read(), main: null });
  }

  choice(): Choice {
    const { main, agreed, paused } = this.#read();
    return { main, agreed, ...(paused?.length ? { paused } : {}) };
  }

  preferences(): { askSecond: boolean } {
    return { askSecond: this.#read().askSecond !== false };
  }

  prefer(change: { askSecond?: boolean }): void {
    this.#write({ ...this.#read(), ...change });
  }

  choose(main: AiId | "none"): void {
    this.#engine.choose(main);
  }

  agree(ai: AiId): void {
    this.#engine.agree(ai);
  }

  /** Takes back an AI the person signed out of. A program that stayed signed in needs no new sign-in. */
  use(ai: AiId): void {
    this.#engine.use(ai);
  }

  resume(ai: AiId): void {
    this.#engine.resume(ai);
  }

  /** `off`: the person signed out of it in plyst, whatever its program still says. */
  async status(ai: AiId): Promise<State & { usesKey: boolean; off: boolean; paused: boolean; wait: { resetsAt?: string } | null }> {
    const usesKey = ai !== "google" && this.#secrets.get(`key-${ai}`) !== null;
    const off = this.#read().off?.includes(ai) ?? false;
    const state = await this.#connectors[ai].state();
    // ChatGPT's and Grok's sign-ins are plyst's own; a company's program says itself whether it is signed in.
    const own = ai === "chatgpt" || (ai === "grok" && !state.program);
    const lapsed = own && !usesKey && (this.#read().lapsed?.includes(ai) ?? false);
    const wait = this.#engine.waiting(ai);
    return {
      ...state,
      signedIn: lapsed ? false : state.signedIn,
      usesKey,
      off,
      paused: this.#read().paused?.includes(ai) ?? false,
      wait: wait ? { resetsAt: wait.resetsAt } : null,
    };
  }

  /** One sign-in at a time: a new one ends the one before. */
  async signIn(ai: AiId, tell: (event: SignInEvent) => void, method?: SignInSteps["method"]): Promise<{ ok: true } | Failure> {
    this.cancelSignIn();
    const signIn: Pending = { stop: new AbortController() };
    this.#signIn = signIn;
    let result: { ok: true } | Failure;
    let late = false;
    const limit = setTimeout(() => {
      late = true;
      signIn.stop.abort();
    }, SIGN_IN_MS);
    try {
      result = await this.#connectors[ai].signIn({
        method,
        open: (url) => {
          signIn.address = url;
          this.#parts.open(url);
          tell({ page: true, site: new URL(url).hostname });
        },
        show: (code) => {
          signIn.code = code;
          tell({ code });
        },
        paste: () => new Promise((resolve, reject) => {
          signIn.paste = resolve;
          signIn.stop.signal.addEventListener("abort", () => reject(new Error("The sign-in was stopped.")));
          tell({ paste: true });
        }),
        signal: signIn.stop.signal,
      });
    } finally {
      clearTimeout(limit);
      if (this.#signIn === signIn) this.#signIn = null;
    }
    if (late && !result.ok) result = { ok: false, trouble: "no-answer" };
    if (result.ok) {
      this.#engine.unblock(ai);
      this.#engine.use(ai);
    }
    return result.ok ? result : this.#offline(result);
  }

  /** The running sign-in's own page and code. The window names neither, so it can open no other address. */
  signInPage(): { address?: string; code?: string } {
    return { address: this.#signIn?.address, code: this.#signIn?.code };
  }

  openSignInPage(): void {
    const address = this.#signIn?.address;
    if (address) this.#parts.open(address);
  }

  paste(code: string): void {
    this.#signIn?.paste?.(code);
  }

  cancelSignIn(): void {
    this.#signIn?.stop.abort();
    this.#signIn = null;
  }

  async signOut(ai: AiId): Promise<void> {
    clearTimeout(this.#settling.get(ai));
    this.#settling.delete(ai);
    await this.#engine.signOut(ai);
  }

  setKey(ai: KeyedAi, key: string): void {
    this.#secrets.set(`key-${ai}`, key.trim() || null);
    this.#engine.unblock(ai);
    // Entering a key asks plyst to use that AI, also after a sign-out.
    if (key.trim()) this.#engine.use(ai);
  }

  openInstallPage(ai: Exclude<AiId, "chatgpt">): void {
    this.#parts.open(INSTALL_PAGE[ai]);
  }

  /** The company's page that shows the plan's limit; OpenAI asks apps to send people there. */
  openUsage(ai: "claude" | "chatgpt"): void {
    this.#parts.open(ai === "claude" ? "https://claude.ai/settings/usage" : "https://chatgpt.com/settings/usage");
  }

  async run(job: Job, ai?: AiId, signal?: AbortSignal): Promise<Answered> {
    return this.#after(await this.#engine.run(job, ai, signal));
  }

  async ask(text: string, job: Job, ai?: AiId): Promise<Answered> {
    return this.#after(await this.#engine.ask(text, job, ai));
  }

  left(ai: AiId): Promise<Left> {
    return this.#engine.left(ai);
  }

  /** Ends everything that is running, so that no program outlives the app. */
  close(): void {
    this.cancelSignIn();
    this.#closing.abort();
    this.#engine.stop();
    for (const timer of this.#settling.values()) clearTimeout(timer);
    this.#settling.clear();
  }

  /** Without a network, a company's program fails in ways that do not say so. */
  #offline<T extends Failure>(failed: T): T {
    // A new Claude Code cannot be checked without a network: it then seems out of date or shows no limits.
    const unexplained = ["no-answer", "unknown", "needs-update", "no-limits"].includes(failed.trouble);
    return unexplained && !this.#parts.online() ? { ...failed, trouble: "offline" } : failed;
  }

  #after(answered: Answered): Answered {
    if (!answered.ok) return this.#offline(answered);
    const ai = answered.ai!;
    const wait = this.#connectors[ai].settlesAfterMs;
    if (wait !== undefined) {
      clearTimeout(this.#settling.get(ai));
      this.#settling.set(ai, setTimeout(() => {
        this.#settling.delete(ai);
        void this.#engine.left(ai).then((left) => this.#parts.leftRead?.(ai, left));
      }, wait));
    }
    return answered;
  }
}
