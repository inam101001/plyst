// The one shared part: it takes a job, watches the limit, checks the answer and keeps the history.
import { Ajv } from "ajv";
import { failure } from "./connector.ts";
import type { AiId, Connector, Job, Left, Reply } from "./types.ts";

export type Choice = {
  /** `"none"` once the person started without an AI; `null` before they chose. */
  main: AiId | "none" | null;
  /** The companies the person agreed may get their CV. */
  agreed: AiId[];
  /** AIs the person signed out of. plyst does not use one until they pick it or sign in again. */
  off?: AiId[];
  /**
   * AIs that refused the person's account. Nothing is sent to one until the person asks plyst to try
   * again or signs in anew, or its program has another version than the one refused.
   */
  paused?: AiId[];
  refusedVersion?: Partial<Record<AiId, string>>;
  /** AIs that said their limit is reached. Saved, so that a restart does not ask them again. */
  waits?: Partial<Record<AiId, Wait>>;
  /** AIs whose saved sign-in the company no longer takes. */
  lapsed?: AiId[];
  /** Whether plyst asks before a second company gets the CV. Asked until the person turns it off. */
  askSecond?: boolean;
};

/** `used`: the fullest window's share when the wait began, where one could be read. */
export type Wait = { until: number; resetsAt?: string; used?: number };

/** Where the choice is kept. */
export type ChoiceStore = { read(): Choice; write(choice: Choice): void };

/** The part of the data file that the history needs. */
export type Records = {
  add(kind: string, fields: Record<string, string>): string;
  list(kind: string): { fields: Record<string, unknown> }[];
};

export type Message = { from: "person" | "ai"; ai: AiId; text: string; at: string };

export type Answered = Reply & { ai: AiId | null };

// For a limit message that names no reset time. Longer than one night, so a night stops at the first one.
const BLOCK_WITHOUT_RESET_MS = 12 * 60 * 60_000;

function fullest(left: Left): number | undefined {
  return left?.length ? Math.max(...left.map((window) => window.usedPercent)) : undefined;
}

export class Engine {
  #connectors: Record<AiId, Connector>;
  #choice: ChoiceStore;
  #records: Records | null;
  #running = new Set<AbortController>();
  #check = new Ajv({ strict: false });
  #now: () => number;

  constructor(connectors: Record<AiId, Connector>, choice: ChoiceStore, records: Records | null = null, now: () => number = Date.now) {
    this.#connectors = connectors;
    this.#choice = choice;
    this.#records = records;
    this.#now = now;
  }

  choice(): Choice {
    return this.#choice.read();
  }

  /**
   * Makes one AI the main one. Its company was named to the person on the screen where they picked it.
   * A second company still has to be agreed to before it gets the CV.
   */
  choose(main: AiId | "none"): void {
    const choice = this.#choice.read();
    const first = main !== "none" && choice.agreed.length === 0;
    this.#choice.write({ ...choice, main, agreed: first ? [main] : choice.agreed });
    if (main !== "none") this.use(main);
  }

  /** Takes an AI back into use after a sign-out. */
  use(ai: AiId): void {
    const choice = this.#choice.read();
    if (choice.off?.includes(ai)) this.#choice.write({ ...choice, off: choice.off.filter((other) => other !== ai) });
  }

  agree(ai: AiId): void {
    const choice = this.#choice.read();
    if (!choice.agreed.includes(ai)) this.#choice.write({ ...choice, agreed: [...choice.agreed, ai] });
  }

  /** `signal` stops this one job, such as on the person's Stop. */
  async run(job: Job, ai?: AiId, signal?: AbortSignal): Promise<Answered> {
    const choice = this.#choice.read();
    const picked = ai ?? (choice.main === "none" ? null : choice.main);
    if (!picked) return { ...failure("signed-out"), left: null, ai: null };
    if (choice.off?.includes(picked)) return { ...failure("signed-out"), left: null, ai: picked };
    if (!choice.agreed.includes(picked)) return { ...failure("needs-agreement"), left: null, ai: picked };
    if (choice.paused?.includes(picked) && !(await this.#updated(picked))) return { ...failure("refused"), left: null, ai: picked };
    const wait = this.waiting(picked);
    if (wait) return { ...failure("limit", undefined, wait.resetsAt), left: null, ai: picked };
    const stop = new AbortController();
    this.#running.add(stop);
    if (signal?.aborted) stop.abort();
    signal?.addEventListener("abort", () => stop.abort(), { once: true });
    try {
      const reply = await this.#connectors[picked].run(job, stop.signal);
      // A stopped job fails in whatever way the stop left it, and none of that is news.
      if (stop.signal.aborted) return { ...failure("stopped"), left: reply.left, ai: picked };
      if (!reply.ok) {
        if (reply.trouble === "limit") this.#wait(picked, reply.left, reply.resetsAt);
        // Going on to ask after a company refused the account risks a longer block.
        if (reply.trouble === "refused") await this.#pause(picked);
        if (reply.trouble === "signed-out") this.#list("lapsed", picked, true);
        return { ...reply, ai: picked };
      }
      this.#list("lapsed", picked, false);
      // No company's promise about the shape is taken on trust.
      if (!this.#check.validate(job.schema, reply.data)) {
        return { ...failure("bad-answer", this.#check.errorsText()), left: reply.left, ai: picked };
      }
      return { ...reply, ai: picked };
    } finally {
      this.#running.delete(stop);
    }
  }

  /** A message the person typed: it is kept before it is sent, so that no failure loses it. */
  async ask(text: string, job: Job, ai?: AiId): Promise<Answered> {
    const choice = this.#choice.read();
    const picked = ai ?? (choice.main === "none" ? null : choice.main);
    if (picked) this.#keep({ from: "person", ai: picked, text, at: new Date(this.#now()).toISOString() });
    const answered = await this.run(job, ai);
    if (answered.ok) this.#keep({ from: "ai", ai: answered.ai!, text: JSON.stringify(answered.data), at: new Date(this.#now()).toISOString() });
    return answered;
  }

  /** Every message, whichever AI it was written with, so switching AI keeps the chats. */
  history(): Message[] {
    return (this.#records?.list("message") ?? []).map((record) => record.fields as Message);
  }

  #keep(message: Message): void {
    this.#records?.add("message", message);
  }

  async left(ai: AiId): Promise<Left> {
    if (this.#choice.read().off?.includes(ai)) return null;
    const left = await this.#connectors[ai].left();
    const before = this.#choice.read().waits?.[ai]?.used;
    const now = fullest(left);
    // More is left than when the limit was met: the company reset it early or added to it.
    if (before !== undefined && now !== undefined && now < before) this.#endWait(ai);
    return left;
  }

  stop(): void {
    for (const running of this.#running) running.abort();
  }

  /** The limit an AI still waits for. A wait ends at its reset time. */
  waiting(ai: AiId): Wait | null {
    const wait = this.#choice.read().waits?.[ai];
    return wait && wait.until > this.#now() ? wait : null;
  }

  #wait(ai: AiId, left: Left, resetsAt?: string): void {
    const named = resetsAt ? Date.parse(resetsAt) : NaN;
    const until = Number.isFinite(named) ? named : this.#now() + BLOCK_WITHOUT_RESET_MS;
    const choice = this.#choice.read();
    this.#choice.write({ ...choice, waits: { ...choice.waits, [ai]: { until, resetsAt, used: fullest(left) } } });
  }

  #endWait(ai: AiId): void {
    const choice = this.#choice.read();
    if (!choice.waits?.[ai]) return;
    const { [ai]: _ended, ...waits } = choice.waits;
    this.#choice.write({ ...choice, waits });
  }

  #list(name: "paused" | "lapsed", ai: AiId, holds: boolean): void {
    const choice = this.#choice.read();
    const held = choice[name] ?? [];
    if (held.includes(ai) === holds) return;
    this.#choice.write({ ...choice, [name]: holds ? [...held, ai] : held.filter((other) => other !== ai) });
  }

  async #version(ai: AiId): Promise<string | undefined> {
    return (await this.#connectors[ai].state?.())?.version;
  }

  async #pause(ai: AiId): Promise<void> {
    this.#list("paused", ai, true);
    const version = await this.#version(ai);
    const choice = this.#choice.read();
    this.#choice.write({ ...choice, refusedVersion: { ...choice.refusedVersion, [ai]: version } });
  }

  /** Whether a paused AI's program has another version than the refused one, which ends the pause. */
  async #updated(ai: AiId): Promise<boolean> {
    const refused = this.#choice.read().refusedVersion?.[ai];
    if (refused === undefined) return false;
    const version = await this.#version(ai);
    if (version === undefined || version === refused) return false;
    this.#list("paused", ai, false);
    return true;
  }

  /** The person asks plyst to try a paused or waiting AI again. */
  resume(ai: AiId): void {
    this.#list("paused", ai, false);
    this.#endWait(ai);
  }

  /** A new sign-in may be another account, with limits and a standing of its own. */
  unblock(ai: AiId): void {
    this.#list("lapsed", ai, false);
    this.resume(ai);
  }

  async signOut(ai: AiId): Promise<void> {
    await this.#connectors[ai].signOut?.();
    const choice = this.#choice.read();
    const { main, agreed, off = [] } = choice;
    // The company has had the CV, so another one still has to be agreed to.
    this.#choice.write({ ...choice, main: main === ai ? null : main, agreed, off: [...off.filter((other) => other !== ai), ai] });
    this.unblock(ai);
  }
}
