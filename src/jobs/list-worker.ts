// Makes the list off the window's thread: for a whole large country it takes many seconds, in which
// nothing in the window would answer.
import { parentPort, workerData } from "node:worker_threads";
import type { Choice } from "../shared/search.ts";
import { Cache } from "./cache.ts";
import { type Listed, listed } from "./list.ts";

/**
 * `follows`: the followed employers, as the saved ads name them. `again`: read the saved ads anew;
 * otherwise more of the list made last is wanted.
 */
export type ListAsk = { choice: Choice; follows: string[]; most: number; again: boolean };
export type ListReply = { jobs: Listed[]; total: number };

const cache = new Cache(workerData as string);
let list: Listed[] = [];

parentPort!.on("message", ({ choice, follows, most, again }: ListAsk) => {
  if (again) {
    // Let go of first, so that the old and the new list are not both held.
    list = [];
    list = listed(cache.all(new Set(follows)), choice);
  }
  parentPort!.postMessage({ jobs: list.slice(0, most), total: list.length } satisfies ListReply);
});
