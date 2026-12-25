// When the list of found ads is made again, and how long the thread that makes it is kept.
import type { Choice } from "../shared/search.ts";
import type { ListAsk, ListReply } from "./list-worker.ts";
import type { Listed } from "./list.ts";

// Making the list reads every saved ad, so while a search runs it is made again only this often, and
// less often the longer one list takes: otherwise a large one would keep a processor core busy.
const EVERY = 10_000;
const TIMES_AS_LONG = 5;
// An answer waits this long for the list, so that a small one comes with the press that changed it.
const WAIT = 300;
// plyst goes on running by the clock after its window closed, so a list nobody asked for this long
// is let go of; asking again reads the saved ads anew.
const IDLE = 60_000;

export type Results = { results: Listed[]; total: number; listing: boolean };
type Times = { every: number; wait: number; idle: number };

export class Lister {
  #ask: (ask: ListAsk) => Promise<ListReply>;
  #release: () => void;
  #times: Times;
  // The list last made, and how long reading the saved ads for it took.
  #made: (ListReply & { of: string; most: number; at: number; took: number }) | null = null;
  #stale = false;
  #making: Promise<void> | null = null;
  #idle: NodeJS.Timeout | null = null;
  /** Why the last list could not be made. A press tries again. */
  broken: string | null = null;

  constructor(ask: (ask: ListAsk) => Promise<ListReply>, release: () => void, times: Partial<Times> = {}) {
    this.#ask = ask;
    this.#release = release;
    this.#times = { every: EVERY, wait: WAIT, idle: IDLE, ...times };
  }

  /** Ads were saved since the list was made. */
  saved(): void {
    this.#stale = true;
  }

  async results(choice: Choice, most: number, running: boolean): Promise<Results> {
    this.#rest();
    const of = JSON.stringify(choice);
    const current = () => (this.#made?.of === of ? this.#made : null);
    const known = current();
    const more = known !== null && known.most < most && known.jobs.length < known.total;
    const due = known ? known.at + (running ? Math.max(this.#times.every, TIMES_AS_LONG * known.took) : 0) : 0;
    const old = this.#stale && known !== null && Date.now() >= due;
    if (!this.#making && (!known || more || old)) {
      const again = !known || old;
      if (again) this.#stale = false;
      const at = again ? Date.now() : known!.at;
      this.#making = this.#ask({ choice, most, again })
        .then((reply) => {
          this.#made = { ...reply, of, most, at, took: again ? Date.now() - at : known!.took };
          this.broken = null;
        }, (error: unknown) => {
          this.#made = null;
          this.broken = error instanceof Error ? error.message : String(error);
        })
        .finally(() => {
          this.#making = null;
          this.#rest();
        });
    }
    if (this.#making) await Promise.race([this.#making, new Promise((done) => setTimeout(done, this.#times.wait))]);
    const now = current();
    // While a search runs the window asks again anyway; once it has ended, ads saved since the list
    // was made are still to be listed.
    const listing = !this.broken && (running ? !now : this.#making !== null || this.#stale);
    return { results: now?.jobs.slice(0, most) ?? [], total: now?.total ?? 0, listing };
  }

  close(): void {
    if (this.#idle) clearTimeout(this.#idle);
    this.#idle = null;
    this.#made = null;
    this.#release();
  }

  /** Starts the idle time over. A list being made is never cut off. */
  #rest(): void {
    if (this.#idle) clearTimeout(this.#idle);
    this.#idle = setTimeout(() => {
      this.#idle = null;
      if (!this.#making) this.close();
    }, this.#times.idle);
  }
}
