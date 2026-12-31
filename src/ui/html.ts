import { said } from "../shared/backup-words.ts";
import type { Formats } from "../shared/format.ts";
import type { Words } from "../shared/i18n/index.ts";
import type { Day } from "../shared/format.ts";
import type { Icon, Model } from "./model.ts";

/** What every part of the window draws from. */
export type Draw = {
  t: Words;
  f: Formats;
  model: Model;
  today: Day;
  width: number;
};

export const esc = (value: unknown) => String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Lucide's icon paths (ISC License, see NOTICE), on a 24 grid; `gem` is plyst's own mark.
const PATHS: Record<Icon, string> = {
  ok: "M20 6 9 17l-5-5",
  ask: "M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01",
  send: "m22 2-7 20-4-9-9-4zM22 2 11 13",
  flag: "M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7",
  talk: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",
  chat: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",
  mail: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm18 3-10 6L2 7",
  moon: "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z",
  back: "m12 19-7-7 7-7M19 12H5",
  go: "m9 18 6-6-6-6",
  plus: "M5 12h14M12 5v14",
  link: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7",
  pen: "M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z",
  no: "M18 6 6 18M6 6l12 12",
  gear: "M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  min: "M5 12h14",
  point: "m4 4 7.07 17 2.51-7.39L21 11.07z",
  find: "M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM21 21l-4.3-4.3",
  more: "M15 3h6v6M21 3l-7 7M3 21l7-7M9 21H3v-6",
  less: "M14 10l7-7M20 10h-6V4M3 21l7-7M4 14h6v6",
  prev: "m15 18-6-6 6-6",
  next: "m9 18 6-6-6-6",
  up: "m18 15-6-6-6 6",
  down: "m6 9 6 6 6-6",
  clip: "m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48",
  pile: "M6 3h12M5 8h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z",
  undo: "M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
  gem: "M12 2 21 12 12 22 3 12zM12 8l3.6 4-3.6 4-3.6-4z",
};

/** Icons that point somewhere turn around in a right-to-left window. */
const DIRECTED = new Set<Icon>(["send", "back", "go", "prev", "next", "talk", "chat", "undo"]);

export const icon = (name: Icon) =>
  `<svg class="ic${DIRECTED.has(name) ? " dir" : ""}" viewBox="0 0 24 24" aria-hidden="true"><path d="${PATHS[name]}"/></svg>`;

/** An error in plyst's words, with the computer's own folded under them. It goes into an element of the class `fault`. */
export const folded = (t: Words, text: string, computer: string) =>
  `<p>${esc(text)}</p><details><summary>${esc(t("error.details"))}</summary><p dir="ltr">${esc(computer)}</p></details>`;

/** What the main process says went wrong, for the same place; `put` sets it into a longer sentence. */
export function fault(t: Words, message: string, put = (sentence: string) => sentence): string {
  const own = said(t, message);
  return own === null ? folded(t, put(t("error.system")), message) : `<p>${esc(put(own))}</p>`;
}

/** Text that is not from the catalogue keeps its own reading direction inside a mirrored window. */
export const own = (text: string) => `<bdi>${esc(text)}</bdi>`;

/**
 * A button. `act` is what a press does, `name:argument`, and also how focus finds the same button
 * again after the window is redrawn.
 */
export const button = (act: string, content: string, cls = "", extra = "") =>
  `<button type="button" data-act="${esc(act)}" class="${cls}" ${extra}>${content}</button>`;

export const named = (label: string) => `aria-label="${esc(label)}" title="${esc(label)}"`;
