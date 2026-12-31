// The person's facts, and how far they are in the first start. A fact enters the data file only with
// the person's yes, or because they typed it. What a file offered waits in profile.json, beside the
// data file and outside its backups, so closing plyst loses nothing and saves nothing.
import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, extname } from "node:path";
import type { AiId, Job, Trouble } from "../ai/types.ts";
import type { Item, Store } from "../data/store.ts";
import { type Fact, type FactType, isFactType, type Part, PARTS, type Proposal, same, type Source, values } from "../shared/facts.ts";
import { docxText } from "./docx.ts";
import { borneOut, extractJob, MOST_TEXT, type Read } from "./extract.ts";
import { linkedinFacts } from "./linkedin.ts";
import type { PdfText } from "./pdf.ts";

export const STEPS = ["ai", "cv", "facts", "search", "done"] as const;
export type Step = (typeof STEPS)[number];

export type Permit = { country: string; may: "yes" | "no" };
export type ProfileView = { step: Step; proposals: Proposal[]; facts: (Fact & Partial<Permit>)[] };

/** Why a file gave no facts. An AI's own trouble is carried beside `ai`. */
export type ReadProblem = "type" | "oldWord" | "tooBig" | "unreadable" | "zip" | "noText" | "noAi" | "nothing" | "busy" | "ai";
/** How much was read of a CV that is longer than plyst reads. */
export type Cut = { pages: number; of: number } | { characters: number };
export type ReadResult = { found: number; cut?: Cut; problem?: ReadProblem; ai?: AiId; trouble?: Trouble };

const STOPPED: ReadResult = { found: 0, problem: "ai", trouble: "stopped" };

const MOST_BYTES = 20 * 1024 * 1024;
type State = { step: Step; proposals: Proposal[] };

export type Parts = {
  file: string;
  store(): Store;
  /** True until the person has chosen an AI, or to have none. */
  isNew(): boolean;
  pdf(bytes: Buffer): Promise<PdfText>;
  ai: { main(): AiId | null; run(job: Job, signal: AbortSignal): Promise<{ ok: true; data: unknown; ai: AiId | null } | { ok: false; trouble: Trouble; ai: AiId | null }> };
};

export class Profile {
  #parts: Parts;
  #reading: AbortController | null = null;

  constructor(parts: Parts) {
    this.#parts = parts;
  }

  #state(): State {
    let held: string | undefined;
    try {
      held = readFileSync(this.#parts.file, "utf8");
    } catch (error) {
      // Only a missing file may be replaced. One that is there and cannot be read holds answers still waiting.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    try {
      const kept = JSON.parse(held!) as State;
      if (STEPS.includes(kept.step) && Array.isArray(kept.proposals)) return kept;
    } catch {
      // No file yet, or one cut short. What the person confirmed is in the data file either way.
    }
    const state: State = { step: this.#parts.isNew() ? "ai" : "done", proposals: [] };
    // Written at once: the answer to "new or not" changes with the first choice the person makes.
    this.#keep(state);
    return state;
  }

  #keep(state: State): void {
    writeFileSync(`${this.#parts.file}.new`, JSON.stringify(state));
    renameSync(`${this.#parts.file}.new`, this.#parts.file);
  }

  #records(): Item[] {
    return this.#parts.store().list("fact");
  }

  view(): ProfileView {
    const facts = this.#records().map((record) => {
      const fields = record.fields as Record<string, string>;
      return { ...fields, id: record.id } as unknown as Fact & Partial<Permit>;
    }).sort((a, b) => a.at.localeCompare(b.at));
    const state = this.#state();
    // A yes that was saved just before plyst closed leaves its offer behind.
    const saved = new Set(facts.map((fact) => same(fact)));
    return { step: state.step, proposals: state.proposals.filter((proposal) => !saved.has(same(proposal))), facts };
  }

  go(step: unknown): void {
    if (STEPS.includes(step as Step)) this.#keep({ ...this.#state(), step: step as Step });
  }

  async read(path: string): Promise<ReadResult> {
    if (this.#reading) return { found: 0, problem: "busy" };
    this.#reading = new AbortController();
    try {
      return await this.#read(path, this.#reading.signal);
    } finally {
      this.#reading = null;
    }
  }

  /** The person's Stop. Undefined where no file is being read any more. */
  stop(): ReadResult | undefined {
    if (!this.#reading) return undefined;
    this.#reading.abort();
    return STOPPED;
  }

  async #read(path: string, signal: AbortSignal): Promise<ReadResult> {
    const type = extname(path).toLowerCase();
    if (type === ".doc") return { found: 0, problem: "oldWord" };
    if (![".pdf", ".docx", ".zip"].includes(type)) return { found: 0, problem: "type" };
    // A CV is read by the AI, so without one there is nobody to read it.
    if (type !== ".zip" && !this.#parts.ai.main()) return { found: 0, problem: "noAi" };
    let found: Read[];
    let text = "";
    let cut: Cut | undefined;
    try {
      if (statSync(path).size > MOST_BYTES) return { found: 0, problem: "tooBig" };
      const bytes = readFileSync(path);
      if (type === ".zip") found = linkedinFacts(bytes);
      else if (type === ".pdf") {
        const pdf = await this.#parts.pdf(bytes);
        text = pdf.text;
        if (pdf.read < pdf.pages) cut = { pages: pdf.read, of: pdf.pages };
      } else text = docxText(bytes);
    } catch {
      return { found: 0, problem: type === ".zip" ? "zip" : "unreadable" };
    }
    if (type === ".zip") {
      if (!found!.length) return { found: 0, problem: "zip" };
    } else {
      // A scanned page is a picture and holds no words.
      if (text.trim().length < 20) return { found: 0, problem: "noText", ...(cut ? { cut } : {}) };
      // It ends before the last page read does, so this is the limit to name.
      if (text.length > MOST_TEXT) cut = { characters: MOST_TEXT };
      if (signal.aborted) return STOPPED;
      const answer = await this.#parts.ai.run(extractJob(text), signal);
      if (signal.aborted) return STOPPED;
      if (!answer.ok) return { found: 0, problem: "ai", ai: answer.ai ?? undefined, trouble: answer.trouble };
      found = borneOut(answer.data, text);
    }
    return { ...this.#offer(found!, type === ".zip" ? "linkedin" : "cv", basename(path)), ...(cut ? { cut } : {}) };
  }

  #offer(found: Read[], source: Source, file: string): ReadResult {
    const { proposals, facts } = this.view();
    const known = new Set([...facts, ...proposals].map((fact) => same(fact)));
    const added = found.filter((fact) => !known.has(same(fact))).map((fact) => ({ ...fact, id: randomUUID(), source, file }));
    this.#keep({ ...this.#state(), proposals: [...proposals, ...added] });
    return found.length ? { found: added.length } : { found: 0, problem: "nothing" };
  }

  #save(fact: Omit<Proposal, "id">, more: Partial<Permit> & { apart?: true } = {}): void {
    const label = fact.text || [fact.title, fact.organisation].filter(Boolean).join(", ");
    this.#parts.store().add("fact", {
      type: fact.type, name: label.slice(0, 200), source: fact.source, file: fact.file, quote: fact.quote,
      at: new Date().toISOString(), ...Object.fromEntries(PARTS.map((part) => [part, fact[part]])), ...more,
    });
  }

  #drop(ids: Set<string>): void {
    const state = this.#state();
    this.#keep({ ...state, proposals: state.proposals.filter((proposal) => !ids.has(proposal.id)) });
  }

  /** The person's yes. `changed` holds their own words where they corrected the offer. */
  accept(id: unknown, changed?: Partial<Record<Part, unknown>>): void {
    const proposal = this.view().proposals.find((one) => one.id === id);
    if (!proposal) return;
    const own = changed ? values(proposal.type, changed) : proposal;
    if (!own) return;
    this.#save({ ...proposal, ...own });
    this.#drop(new Set([proposal.id]));
  }

  /** One yes for every offer the person has on screen under one heading. */
  acceptAll(ids: unknown): void {
    if (Array.isArray(ids)) for (const id of ids) this.accept(id);
  }

  reject(id: unknown): void {
    this.#drop(new Set([String(id)]));
  }

  /**
   * A fact the person typed. False when nothing that names it is filled in. `apart` marks a sentence of
   * a letter saved as a fact, which a CV lists only when ticked.
   */
  add(type: unknown, given: Partial<Record<Part, unknown>>, apart = false): boolean {
    const own = isFactType(type) ? values(type, given) : null;
    if (!own) return false;
    const fact = { type: type as FactType, ...own };
    if (!this.view().facts.some((one) => same(one) === same(fact))) this.#save({ ...fact, source: "hand", file: "", quote: "" }, apart ? { apart } : {});
    return true;
  }

  change(id: unknown, given: Partial<Record<Part, unknown>>): boolean {
    const fact = this.view().facts.find((one) => one.id === id);
    const own = fact && values(fact.type, given);
    if (!fact || !own) return false;
    const label = own.text || [own.title, own.organisation].filter(Boolean).join(", ");
    // The stored country and answer were given for the old words, and could now contradict the new ones.
    const reworded = fact.type === "permit" && own.text !== fact.text;
    this.#parts.store().set(fact.id, { ...own, name: label.slice(0, 200), ...(reworded ? { country: "", may: "" } : {}) });
    return true;
  }

  remove(id: unknown): void {
    if (this.view().facts.some((fact) => fact.id === id)) this.#parts.store().remove(String(id));
  }

  /** Whether the person may already work in a country. An empty answer takes theirs back. */
  permit(country: unknown, may: unknown, words: unknown): void {
    if (typeof country !== "string" || !/^[A-Z]{2}$/.test(country)) return;
    for (const fact of this.view().facts) if (fact.type === "permit" && fact.country === country) this.#parts.store().remove(fact.id);
    const own = values("permit", { text: words });
    if (own && (may === "yes" || may === "no")) this.#save({ type: "permit", ...own, source: "hand", file: "", quote: "" }, { country, may });
  }
}
