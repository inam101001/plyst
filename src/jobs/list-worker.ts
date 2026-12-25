// Makes the list off the window's thread: for a whole large country it takes many seconds, in which
// nothing in the window would answer.
import { parentPort, workerData } from "node:worker_threads";
import type { Entry } from "../shared/applications.ts";
import type { Choice } from "../shared/search.ts";
import type { Person } from "./judge.ts";
import type { Hidden } from "./reasons.ts";
import { Cache } from "./cache.ts";
import { type List, type Listed, pick, rowsOf } from "./list.ts";

/**
 * `follows`: the followed employers, as the saved ads name them. `again`: read the saved ads anew;
 * otherwise more of the list made last is wanted.
 */
export type ListAsk = { choice: Choice; person: Person; show: Hidden[]; follows: string[]; rules: Entry[]; most: number; again: boolean };
export type ListReply = List & { total: number };

const cache = new Cache(workerData as string);
let rows: Listed[] = [];

parentPort!.on("message", ({ choice, person, show, follows, rules, most, again }: ListAsk) => {
  if (again) {
    // Let go of first, so that the old and the new list are not both held.
    rows = [];
    rows = rowsOf(cache.all(new Set(follows)), choice, person, rules);
  }
  const { jobs, hidden } = pick(rows, show);
  parentPort!.postMessage({ jobs: jobs.slice(0, most), total: jobs.length, hidden } satisfies ListReply);
});
