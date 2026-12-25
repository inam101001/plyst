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
  /** AIs that refused the person's account. Nothing is sent to one until the person asks plyst to try again. */
  paused?: AiId[];
  /** Whether plyst asks before a second company gets the CV. Asked until the person turns it off. */
  askSecond?: boolean;
  /** The person saw the note OpenAI asks for after the first sign-in with a ChatGPT plan. */
  welcomed?: boolean;
};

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

export class Engine {
  #connectors: Record<AiId, Connector>;
  #choice: ChoiceStore;
  #records: Records | null;
  #running = new Set<AbortController>();
  /** An AI that said its limit is reached is not asked again before the limit opens. */
  #blocked = new Map<AiId, { until: number; resetsAt?: string }>();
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

  async run(job: Job, ai?: AiId): Promise<Answered> {
    const choice = this.#choice.read();
    const picked = ai ?? (choice.main === "none" ? null : choice.main);
    if (!picked) return { ...failure("signed-out"), left: null, ai: null };
    if (choice.off?.includes(picked)) return { ...failure("signed-out"), left: null, ai: picked };
    if (!choice.agreed.includes(picked)) return { ...failure("needs-agreement"), left: null, ai: picked };
    if (choice.paused?.includes(picked)) return { ...failure("refused"), left: null, ai: picked };
    const blocked = this.#blocked.get(picked);
    if (blocked) {
      if (blocked.until > this.#now()) return { ...failure("limit", undefined, blocked.resetsAt), left: null, ai: picked };
      this.#blocked.delete(picked);
    }
    const stop = new AbortController();
    this.#running.add(stop);
    try {
      const reply = await this.#connectors[picked].run(job, stop.signal);
      // A stopped job fails in whatever way the stop left it, and none of that is news.
      if (stop.signal.aborted) return { ...failure("stopped"), left: reply.left, ai: picked };
      if (!reply.ok) {
        if (reply.trouble === "limit") {
          const until = reply.resetsAt ? Date.parse(reply.resetsAt) : this.#now() + BLOCK_WITHOUT_RESET_MS;
          this.#blocked.set(picked, { until, resetsAt: reply.resetsAt });
        }
        // Going on to ask after Anthropic refused the account risks a longer block.
        if (reply.trouble === "refused" && picked === "claude") this.#pause(picked);
        return { ...reply, ai: picked };
      }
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
    return this.#choice.read().off?.includes(ai) ? null : this.#connectors[ai].left();
  }

  stop(): void {
    for (const running of this.#running) running.abort();
  }

  #pause(ai: AiId): void {
    const choice = this.#choice.read();
    if (!choice.paused?.includes(ai)) this.#choice.write({ ...choice, paused: [...(choice.paused ?? []), ai] });
  }

  /** The person asks plyst to try a paused AI again. */
  resume(ai: AiId): void {
    const choice = this.#choice.read();
    if (choice.paused?.includes(ai)) this.#choice.write({ ...choice, paused: choice.paused.filter((other) => other !== ai) });
  }

  /** A new sign-in may be another account, with limits and a standing of its own. */
  unblock(ai: AiId): void {
    this.#blocked.delete(ai);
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
