// When the list of found ads is made again, and how long the thread that makes it is kept.
import type { Entry } from "../shared/applications.ts";
import type { Choice } from "../shared/search.ts";
import type { Person } from "./judge.ts";
import type { Hidden } from "./reasons.ts";
import type { ListAsk, ListReply } from "./list-worker.ts";
import type { Listed } from "./list.ts";

// Making the list reads every saved ad, so while a search runs it is made again only this often, and
// less often the longer one list takes: otherwise a large one would keep a processor core busy.
const EVERY = 10_000;
const TIMES_AS_LONG = 5;
// An answer waits this long for the list, so that a small one comes with the press that changed it.
const WAIT = 300;
// plyst goes on running by the clock after its window closed, so the thread that holds the whole list
// ends when nobody asked for this long. The rows already answered are kept.
const IDLE = 60_000;

export type Results = { results: Listed[]; total: number; listing: boolean; hidden: ListReply["hidden"] };
type Times = { every: number; wait: number; idle: number };

export class Lister {
  #ask: (ask: ListAsk) => Promise<ListReply>;
  #release: () => void;
  #times: Times;
  // The rows last answered, and how long reading the saved ads for them took.
  #made: (ListReply & { of: string; show: string; most: number; at: number; took: number }) | null = null;
  #stale = false;
  // The followed employers the list was last asked for with.
  #follows = "";
  // Whether the thread holds no list, so that whatever is asked of it next reads the saved ads.
  #empty = true;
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

  async results(choice: Choice, most: number, running: boolean, follows: string[] = [], person: Person = { languages: [] }, show: Hidden[] = [], rules: Entry[] = []): Promise<Results> {
    this.#rest();
    // Made again as after a save, so that the rows shown stay until the new ones are there.
    if (this.#follows !== follows.join()) this.#stale = true;
    this.#follows = follows.join();
    // A list made before a rule was added or forgotten is not this list.
    const of = JSON.stringify([choice, person, rules.map((rule) => rule.id)]);
    const showing = show.join();
    const current = () => (this.#made?.of === of ? this.#made : null);
    const known = current();
    const more = known !== null && (known.show !== showing || (known.most < most && known.jobs.length < known.total));
    const due = known ? known.at + (running ? Math.max(this.#times.every, TIMES_AS_LONG * known.took) : 0) : 0;
    const old = this.#stale && known !== null && Date.now() >= due;
    if (!this.#making && (!known || more || old)) {
      const again = !known || old || this.#empty;
      if (again) this.#stale = false;
      const at = again ? Date.now() : known!.at;
      this.#making = this.#ask({ choice, person, show, follows, rules, most, again })
        .then((reply) => {
          this.#empty = false;
          this.#made = { ...reply, of, show: showing, most, at, took: again ? Date.now() - at : known!.took };
          this.broken = null;
        }, (error: unknown) => {
          this.#empty = true;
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
    // Rows made before the last press of a reason are asked for once more.
    const listing = !this.broken && ((now !== null && now.show !== showing) || (running ? !now : this.#making !== null || this.#stale));
    return { results: now?.jobs.slice(0, most) ?? [], total: now?.total ?? 0, hidden: now?.hidden ?? {}, listing };
  }

  /** Ends the thread; the next list that is wanted starts a new one. */
  close(): void {
    if (this.#idle) clearTimeout(this.#idle);
    this.#idle = null;
    this.#empty = true;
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
