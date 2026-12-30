// Which theme the window wears, and the wish box's answer. Nothing a wish or a slider makes is
// saved before "Save theme"; Undo steps back through every change of the visit.
import type { Settings } from "../shared/settings.ts";
import { READY, readWish, wishRequest, type ReadyId, type Theme } from "../shared/theme.ts";

export type Look = {
  /** A theme being tried, over the saved choice. */
  trial: Theme | null;
  /** The side a wished theme was made for, shown over the setting until it is kept or left. */
  side: 0 | 1 | null;
  undo: (Pick<Settings, "theme" | "side" | "own"> & { trial: Theme | null; shown: 0 | 1 | null })[];
  words: string;
  wish: "idle" | "busy" | "refused" | "failed";
  /** Why the AI gave no theme, as `askAi` named it. */
  why?: string;
};

export type AskAi = (request: string) => Promise<string>;

export const newLook = (): Look => ({ trial: null, side: null, undo: [], words: "", wish: "idle" });

/** The saved theme: a ready one's id, or one the person kept. */
export function chosen(settings: Settings): Theme | ReadyId {
  const kept = /^own:(\d+)$/.exec(settings.theme);
  return kept ? (settings.own[Number(kept[1])] ?? "deepSpace") : (settings.theme as ReadyId);
}

export const worn = (settings: Settings, look: Look): Theme | ReadyId => look.trial ?? chosen(settings);

export function asTheme(theme: Theme | ReadyId): Theme {
  return typeof theme === "string" ? READY[theme] : theme;
}

export function remember(settings: Settings, look: Look): void {
  const { theme, side, own } = settings;
  look.undo.push({ theme, side, own, trial: look.trial, shown: look.side });
}

/** The first JSON object in an AI's answer, or nothing. */
function firstObject(answer: string): unknown {
  const found = /\{[^{}]*\}/.exec(answer);
  try {
    return found ? JSON.parse(found[0]) : null;
  } catch {
    return null;
  }
}

/** Asks for a theme and tries it. An answer that is no theme changes nothing. */
export async function makeWish(settings: Settings, look: Look, askAi: AskAi, onScreen: 0 | 1, redraw: () => void): Promise<void> {
  const words = look.words.trim();
  if (!words || look.wish === "busy") return;
  look.wish = "busy";
  look.why = undefined;
  redraw();
  try {
    const theme = readWish(firstObject(await askAi(wishRequest(words, { ...asTheme(worn(settings, look)), d: onScreen }))));
    if (theme) {
      remember(settings, look);
      look.trial = theme;
      look.side = theme.d;
      look.wish = "idle";
    } else {
      look.wish = "refused";
    }
  } catch (error) {
    look.wish = "failed";
    look.why = (error as Error).message;
  }
  redraw();
}
