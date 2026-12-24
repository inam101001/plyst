import { READY, readTheme, type Theme } from "./theme.ts";

export type Settings = {
  /** A language tag, or "system" to follow the computer. */
  language: string;
  side: "system" | "light" | "dark";
  /** A ready theme's id, or `own:` and a kept theme's place in `own`. */
  theme: string;
  own: Theme[];
};

/** Settings from whatever the file holds: each part that cannot be read falls back on its own. */
export function readSettings(value: unknown): Settings {
  const o = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const own = (Array.isArray(o.own) ? o.own : []).map(readTheme).filter((t): t is Theme => t !== null).slice(0, 50);
  const theme = typeof o.theme === "string" ? o.theme : "";
  const kept = /^own:(\d+)$/.exec(theme);
  return {
    language: typeof o.language === "string" ? o.language : "system",
    side: o.side === "light" || o.side === "dark" ? o.side : "system",
    theme: Object.hasOwn(READY, theme) || (kept && Number(kept[1]) < own.length) ? theme : "deepSpace",
    own,
  };
}
