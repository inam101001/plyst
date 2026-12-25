import { READY, readTheme, type Theme } from "./theme.ts";

export type Settings = {
  /** A language tag, or "system" to follow the computer. */
  language: string;
  side: "system" | "light" | "dark";
  /** A ready theme's id, or `own:` and a kept theme's place in `own`. */
  theme: string;
  own: Theme[];
  /** Off until someone turns it on. */
  music: boolean;
};

/** Settings from whatever the file holds: each part that cannot be read falls back on its own. */
export function readSettings(value: unknown): Settings {
  const o = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const own = (Array.isArray(o.own) ? o.own : []).map(readTheme).filter((t): t is Theme => t !== null);
  const theme = typeof o.theme === "string" ? o.theme : "";
  const kept = /^own:(\d+)$/.exec(theme);
  return {
    language: typeof o.language === "string" ? o.language : "system",
    side: o.side === "light" || o.side === "dark" ? o.side : "system",
    theme: Object.hasOwn(READY, theme) || (kept && Number(kept[1]) < own.length) ? theme : "deepSpace",
    own,
    music: o.music === true,
  };
}

/**
 * `mine` and `theirs` both grew from `before`: what this computer changed stays, the rest is theirs.
 * A kept theme that either one added stays, and one that either one deleted stays gone.
 */
export function withChanges(before: Settings, mine: Settings, theirs: Settings): Settings {
  const keys = (settings: Settings) => settings.own.map((theme) => JSON.stringify(theme));
  const [had, here, there] = [keys(before), keys(mine), keys(theirs)];
  const own = [
    ...mine.own.filter((_, i) => !had.includes(here[i]!) || there.includes(here[i]!)),
    ...theirs.own.filter((_, i) => !had.includes(there[i]!) && !here.includes(there[i]!)),
  ];
  // What is worn is compared and found by the theme itself: a kept theme's place in one list says
  // nothing about another.
  const wears = (settings: Settings) => {
    const kept = /^own:(\d+)$/.exec(settings.theme);
    return kept ? keys(settings)[Number(kept[1])]! : settings.theme;
  };
  const worn = wears(mine) === wears(before) ? wears(theirs) : wears(mine);
  const place = own.findIndex((theme) => JSON.stringify(theme) === worn);
  return {
    language: mine.language === before.language ? theirs.language : mine.language,
    side: mine.side === before.side ? theirs.side : mine.side,
    theme: place >= 0 ? `own:${place}` : Object.hasOwn(READY, worn) ? worn : "deepSpace",
    own,
    music: mine.music === before.music ? theirs.music : mine.music,
  };
}
