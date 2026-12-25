// What the two views draw. The window starts with EMPTY; the parts that keep jobs and connect an
// AI fill it. It holds calendar dates, so a window left open past midnight still counts them right.
import type { Day } from "../shared/format.ts";

export type Icon =
  | "ok" | "ask" | "send" | "flag" | "talk" | "mail" | "moon" | "back" | "go" | "plus" | "link" | "pen" | "no"
  | "gear" | "min" | "point" | "find" | "more" | "less" | "prev" | "next" | "up" | "down" | "clip" | "pile" | "gem" | "chat" | "undo";

export type Job = {
  id: string;
  name: string;
  initials: string;
  title: string;
  place: string;
  /** One of the eight role colours, kept for life. */
  colour: number;
  /** Done: finished today, with Undo. Aside: put away until a day. Ended: no longer followed. */
  group: "needs" | "waiting" | "done" | "aside" | "ended";
  /**
   * What is due today, when the job needs the person. `time` is apart from the label so that the
   * window, not the label's first letter, places it first.
   */
  step?: { time?: string; label: string; icon: Icon; minutes: number };
  past?: { day: Day; label: string }[];
  /** The day the application went out, when it waits for an answer. */
  sent?: Day;
  /** Days since either side was heard from, where that is later than the day it went out. */
  silent?: number;
  /** What was finished, or why the line ends. */
  done?: { label: string; no: boolean };
  /** Something was marked today and can be taken back. */
  undo?: boolean;
  next?: { day: Day; icon: "talk" | "flag" | "mail" | "undo" | "none"; label: string };
  /** Why this job comes first, in one sentence. */
  why?: string;
  steps: { state: "done" | "now" | "later"; name: string; detail: string }[];
  met?: [number, number];
};

export type Card = {
  job: string;
  by: Helper["id"];
  title: string;
  pay?: { from: number; to: number; currency: string };
  fits: [boolean, string, string][];
  question?: string;
  answers?: string[];
  /** The buttons, the filled one first. */
  actions: string[];
};

export type Helper = { id: "search" | "writer" | "checker" | "builder"; live: boolean; waiting?: boolean };

export type Model = {
  /** `plan`: its requests use the person's ChatGPT plan, which the window then says. */
  ai: { name: string; limit?: string; plan?: boolean } | null;
  jobs: Job[];
  cards: Card[];
  activity: { age: string; text: string }[];
  helpers: Helper[];
  turn?: { you: string; reply: string };
  night?: { read: number; kept: number };
};

// The helpers are plyst's own and none has work yet: an AI connected in plyst hands over none of its own.
export const EMPTY: Model = {
  ai: null, jobs: [], cards: [], activity: [],
  helpers: (["search", "writer", "checker", "builder"] as const).map((id) => ({ id, live: false })),
};
