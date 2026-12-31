// What the two views draw. The window starts with EMPTY; the parts that keep jobs and connect an
// AI fill it. It holds calendar dates, so a window left open past midnight still counts them right.
import type { Day } from "../shared/format.ts";
import type { View } from "../shared/views.ts";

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

/** A line of a talk. `note` says what became of the person's message while no answer is there. */
export type Line = {
  id: string;
  from: "person" | "ai" | "app";
  text: string;
  at: string;
  note?: string;
  working?: boolean;
  retry?: boolean;
};

export type Card = {
  /** The application the card is about; for a small view waiting to be kept, the view. */
  job: string;
  view?: View;
  /** The helper that made the card; plyst itself made one without. */
  by?: Helper["id"];
  title: string;
  pay?: { from: number; to: number; currency: string };
  fits: [boolean, string, string][];
  question?: string;
  answers?: string[];
  /** The buttons, the filled one first. */
  actions: string[];
  /** What each button does; a card without them only shows its buttons. */
  acts?: string[];
  why?: string;
  /** The ad's own words, which are shown and never followed. */
  words?: string;
  /** Whether it can be set aside until a day. */
  lasting?: boolean;
  thread?: Line[];
};

export type Helper = { id: "search" | "writer" | "checker" | "builder"; live: boolean; waiting?: boolean };

export type Model = {
  ai: { name: string; limit?: string; windows?: { text: string; again?: string }[]; manage?: "claude" | "chatgpt" } | null;
  jobs: Job[];
  cards: Card[];
  activity: { age: string; text: string }[];
  helpers: Helper[];
  turn?: { you: string; reply: string; id?: string; working?: boolean; retry?: boolean };
  night?: { read: number; kept: number };
  /** The job a helper is working on. */
  working?: string;
};

/** An application ended today, so no screen says anything for fun. */
export const endedToday = (jobs: Job[]): boolean => jobs.some((job) => job.group === "done" && job.done?.no);

// The helpers are plyst's own; an AI connected in plyst hands over none of its own.
export const EMPTY: Model = {
  ai: null, jobs: [], cards: [], activity: [],
  helpers: (["search", "writer", "checker", "builder"] as const).map((id) => ({ id, live: false })),
};
