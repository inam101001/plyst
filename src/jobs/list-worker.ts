// Makes the list off the window's thread: for a whole large country it takes many seconds, in which
// nothing in the window would answer.
import { parentPort, workerData } from "node:worker_threads";
import type { Choice } from "../shared/search.ts";
import type { Person } from "./judge.ts";
import type { Hidden } from "./reasons.ts";
import { Cache } from "./cache.ts";
import { type List, listed } from "./list.ts";

/**
 * `follows`: the followed employers, as the saved ads name them. `again`: read the saved ads anew;
 * otherwise more of the list made last is wanted.
 */
export type ListAsk = { choice: Choice; person: Person; show: Hidden[]; follows: string[]; most: number; again: boolean };
export type ListReply = List & { total: number };

const cache = new Cache(workerData as string);
let found: ReturnType<Cache["all"]> = [];
let list: List = { jobs: [], hidden: {} };
let shown = "";

parentPort!.on("message", ({ choice, person, show, follows, most, again }: ListAsk) => {
  if (again) {
    // Let go of first, so that the old and the new list are not both held.
    found = [];
    list = { jobs: [], hidden: {} };
    found = cache.all(new Set(follows));
  }
  // Showing what was hidden judges the ads read before, without reading them again.
  if (again || shown !== show.join()) list = listed(found, choice, person, (shown = show.join(), show));
  parentPort!.postMessage({ jobs: list.jobs.slice(0, most), total: list.jobs.length, hidden: list.hidden } satisfies ListReply);
});
