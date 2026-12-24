// What the two views draw. The window starts with EMPTY; the parts that keep jobs and connect an
// AI fill it. Day numbers count from today: -1 is yesterday, 1 tomorrow.

export type Icon =
  | "ok" | "ask" | "send" | "flag" | "talk" | "mail" | "moon" | "back" | "go" | "plus" | "link" | "pen" | "no"
  | "gear" | "min" | "point" | "find" | "more" | "less" | "prev" | "next" | "up" | "down" | "clip" | "pile" | "gem" | "chat";

export type Job = {
  id: string;
  name: string;
  initials: string;
  title: string;
  place: string;
  /** One of the eight role colours, kept for life. */
  colour: number;
  group: "needs" | "waiting";
  /** What is due today, when the job needs the person. */
  step?: { label: string; icon: Icon; minutes: number };
  past?: { day: number; label: string }[];
  /** The day the application went out, when it waits for an answer. */
  sent?: number;
  next?: { day: number; icon: "talk" | "flag" | "mail" | "none"; label: string };
  /** Why this job comes first, in one sentence. */
  why?: string;
  steps: { state: "done" | "now" | "later"; name: string; detail: string }[];
  met?: [number, number];
};

export type Card = {
  job: string;
  by: string;
  title: string;
  pay?: { from: number; to: number; currency: string };
  fits: [boolean, string, string][];
  question?: string;
  answers?: string[];
  /** The buttons, the filled one first. */
  actions: string[];
};

export type Helper = { id: "search" | "writer" | "checker" | "builder"; live: boolean };

export type Model = {
  ai: { name: string; limit?: string } | null;
  jobs: Job[];
  cards: Card[];
  activity: { age: string; text: string }[];
  helpers: Helper[];
  turn?: { you: string; reply: string };
  night?: { read: number; kept: number };
  /** Set by the parts that can search and add jobs; without them the bar offers neither. */
  canSearch?: boolean;
};

export const EMPTY: Model = { ai: null, jobs: [], cards: [], activity: [], helpers: [] };
