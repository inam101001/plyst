// A theme is a name, a side and seven numbers; every colour is worked out from them, once for
// light and once for dark. A colour that misses its contrast floor has only its lightness moved
// until it passes, so no theme is ever refused.

export type Theme = {
  name: string;
  /** Side it was made for: 0 light, 1 dark. */
  d: 0 | 1;
  /** How light the window is, 0 to 1. */
  l: number;
  /** Tint strength, 0 to 0.09. */
  c: number;
  /** Tint hue, 0 to 360. */
  h: number;
  /** Button colour hue, 0 to 360. */
  a: number;
  /** Button colour strength, 0 to 0.25; under 0.02 the button is plain. */
  k: number;
  /** Strength of the role colours, 0 to 1. */
  s: number;
  /** High contrast: higher floors. */
  x?: boolean;
};

export type Colours = Record<string, string>;

const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gam = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const clamp = (v: number, low = 0, high = 1) => Math.min(high, Math.max(low, v));
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
const toHex = (c: number[]) => "#" + c.map((v) => Math.round(clamp(v) * 255).toString(16).padStart(2, "0")).join("");

function lch(hex: string): [number, number, number] {
  const [r, g, b] = rgb(hex).map(lin) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
}

function raw(L: number, C: number, H: number): number[] {
  const a = C * Math.cos((H * Math.PI) / 180);
  const b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map(gam);
}

/** OKLCH to hex, giving up strength, not lightness or hue, where the screen cannot show it. */
function ok(L: number, C: number, H: number): string {
  L = clamp(L);
  const fits = (c: number[]) => c.every((v) => v > -0.001 && v < 1.001);
  let c = raw(L, C, H);
  if (!fits(c)) {
    let low = 0;
    let high = C;
    for (let i = 0; i < 14; i++) {
      const middle = (low + high) / 2;
      if (fits(raw(L, middle, H))) low = middle;
      else high = middle;
    }
    c = raw(L, low, H);
  }
  return toHex(c);
}

const luminance = (hex: string) => {
  const [r, g, b] = rgb(hex).map(lin) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function lift(L: number, C: number, H: number, grounds: string[], floor: number, dark: number): string {
  let colour = ok(L, C, H);
  for (let n = 0; n < 100 && !grounds.every((g) => contrast(colour, g) >= floor); n++) {
    L += dark ? 0.01 : -0.01;
    colour = ok(L, C, H);
  }
  return colour;
}

/** The eight role colours: hue, lightness in dark, lightness in light. A theme never changes a hue. */
const ROLES = [
  [60, 0.77, 0.55], [215, 0.84, 0.54], [350, 0.72, 0.48], [298, 0.76, 0.38],
  [260, 0.66, 0.46], [150, 0.81, 0.54], [29, 0.64, 0.38], [95, 0.9, 0.45],
] as const;

export function work(t: Theme, d: 0 | 1): Colours {
  const [words, quiet, line, role] = (t.x ? [12, 7, 4.5, 4.5] : [7, 4.5, 3, 3]) as [number, number, number, number];
  const L = t.x ? (d ? 0.04 : 1) : d ? 0.13 + t.l * 0.16 : 0.9 + t.l * 0.065;
  const C = clamp(t.c, 0, 0.09);
  const at = (x: number, k = 1) => ok(L + x, C * k, t.h);
  const g = at(0);
  const g2 = at(d ? -0.03 : -0.035);
  const b = at(d ? 0.055 : 0.06, d ? 1.15 : 0.4);
  const r = at(d ? 0.1 : -0.06, 1.2);
  const rh = at(d ? 0.14 : -0.095, 1.25);
  const all = [g, g2, b, r, rh];
  const v: Colours = { g, g2, b, r, rh, ln: at(d ? 0.085 : -0.085, 1.1) };
  v.ink = lift(d ? 0.95 : 0.24, Math.min(C, 0.025), t.h, all, words, d);
  v.mu = lift(d ? 0.72 : 0.46, Math.min(C, 0.04), t.h, all, quiet, d);
  v.cl = lift(d ? 0.5 : 0.62, Math.min(C, 0.05), t.h, all, line, d);
  const plain = t.k < 0.02;
  // A dark yellow turns olive, so a yellow button in light keeps its yellow and gets an outline.
  const sun = !d && !plain && t.a > 72 && t.a < 116;
  v.ac = plain ? v.ink : sun ? ok(0.86, Math.max(t.k, 0.12), t.a) : lift(d ? 0.8 : 0.5, t.k, t.a, all, 3, d);
  v.ae = sun ? v.cl : v.ac;
  v.be = t.x ? v.cl : "#0000";
  const dk = ok(0.17, Math.min(t.k, 0.03), t.a);
  v.on = plain ? g2 : contrast(dk, v.ac) >= contrast("#ffffff", v.ac) ? dk : "#ffffff";
  const [aL, aC, aH] = lch(v.ac);
  v.ah = ok(aL + (luminance(v.on) < luminance(v.ac) ? 1 : -1) * 0.05, aC, aH);
  ROLES.forEach(([hue, dark, light], i) => {
    const c = lift(d ? dark : light, 0.11 + t.s * 0.08, hue, [g, g2, b], role, d);
    v[`c${i}`] = c;
    v[`o${i}`] = contrast("#0b0a0a", c) >= contrast("#ffffff", c) ? "#0b0a0a" : "#ffffff";
  });
  return v;
}

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * The only way in for colours from outside (the wish box): a name, a side, two colours and a
 * strength. Everything else is dropped, and two valid colours are required.
 */
export function readWish(answer: unknown): Theme | null {
  if (!answer || typeof answer !== "object") return null;
  const o = answer as Record<string, unknown>;
  if (typeof o.background !== "string" || typeof o.accent !== "string") return null;
  if (!HEX.test(o.background) || !HEX.test(o.accent)) return null;
  const b = lch(o.background);
  const a = lch(o.accent);
  const d = o.side === "dark" ? 1 : o.side === "light" ? 0 : b[0] < 0.6 ? 1 : 0;
  return {
    name: (typeof o.name === "string" ? o.name : "").slice(0, 40),
    d,
    l: clamp(d ? (b[0] - 0.13) / 0.16 : (b[0] - 0.9) / 0.065),
    c: clamp(b[1], 0, 0.09),
    h: b[2],
    a: a[2],
    k: clamp(a[1], 0, 0.25),
    s: clamp(Number(o.strength) || 0),
  };
}

export const RANGES = { l: 1, c: 0.09, h: 360, a: 360, k: 0.25, s: 1 } as const;
export type Dial = keyof typeof RANGES;

/** A theme read from a file, with every number brought into its range; null when it is not one. */
export function readTheme(value: unknown): Theme | null {
  if (!value || typeof value !== "object") return null;
  const o = value as Record<string, unknown>;
  if (typeof o.name !== "string") return null;
  const theme = { name: o.name.slice(0, 40), d: o.d === 1 ? 1 : 0 } as Theme;
  for (const [key, high] of Object.entries(RANGES)) {
    const number = o[key];
    if (typeof number !== "number" || !Number.isFinite(number)) return null;
    theme[key as Dial] = clamp(number, 0, high);
  }
  if (o.x === true) theme.x = true;
  return theme;
}

const ready = (side: "dark" | "light", background: string, accent: string, strength: number) =>
  readWish({ side, background, accent, strength })!;

/** The ready themes. The first, the default, has colours of its own (see `colours`). */
export const READY = {
  deepSpace: ready("dark", "#05070d", "#7fdcff", 0.5),
  slate: ready("dark", "#1d1e21", "#eeeeee", 0.5),
  harbour: ready("dark", "#0e2433", "#f2c14b", 0.6),
  orchard: ready("light", "#eaf2e4", "#a92c22", 0.7),
  dusk: ready("dark", "#251b33", "#f5a27c", 0.6),
  dune: ready("light", "#f4ebde", "#1f5da6", 0.45),
  highContrast: { ...ready("dark", "#000000", "#ffd23f", 0.8), x: true },
} satisfies Record<string, Theme>;

export type ReadyId = keyof typeof READY;

// Colour tokens of the default theme, copied from the window whose design the AI view follows:
// Copyright (c) 2026 Infinitary Labs, Inc. MIT License, see NOTICE.
// The small grey words and the accent used as words are a step darker in light, to reach 4.5 to 1.
const DEEP: [Colours, Colours] = [
  {
    g: "#eef1f7", g2: "#e4e9f3", b: "#ffffff", r: "#dfe5f0", rh: "#d3dbea", ln: "#ccd5e5", ink: "#151b2b", mu: "#465169",
    cl: "#717d97", ac: "#0e8fd0", ae: "#0b77ae", on: "#05070d", ah: "#2ba2de", be: "#0000",
    b0: "#eef1f7", b1: "#f7f9fc", b2: "#ffffff", b3: "#e7ecf5", l1: "rgba(30,50,90,.18)", l2: "rgba(30,50,90,.26)",
    f1: "#151b2b", f2: "#4d5a75", f3: "#5c6880", a: "#0e8fd0", at: "#0a6fa3", au: "#0c80bc", ad: "rgba(14,143,208,.1)",
    ag: "rgba(14,143,208,.25)", oa: "#05070d", cp: "#7254c9", bu: "rgba(21,27,43,.07)", wi: "#0e8fd0",
  },
  {
    g: "#05070d", g2: "#0a0e18", b: "#0f1424", r: "#161c30", rh: "#1d2540", ln: "#1e2740", ink: "#e9eef8", mu: "#98a4bd",
    cl: "#6a7692", ac: "#7fdcff", ae: "#7fdcff", on: "#05070d", ah: "#a5e6ff", be: "#0000",
    b0: "#05070d", b1: "#0a0e18", b2: "#0f1424", b3: "#161c30", l1: "rgba(150,180,255,.2)", l2: "rgba(150,180,255,.24)",
    f1: "#e9eef8", f2: "#98a4bd", f3: "#7a86a0", a: "#7fdcff", at: "#7fdcff", au: "#38aae6", ad: "rgba(127,220,255,.14)",
    ag: "rgba(127,220,255,.35)", oa: "#05070d", cp: "#b99aff", bu: "rgba(233,238,248,.07)", wi: "#4aa3cc",
  },
];

/** Every colour both views use, for a theme on a side. */
export function colours(theme: Theme | ReadyId, d: 0 | 1): Colours {
  const v = work(typeof theme === "string" ? READY[theme] : theme, d);
  if (theme === "deepSpace") return { ...v, ...DEEP[d] };
  // The other themes lend their colours to the places the AI view names.
  return {
    ...v, b0: v.g2!, b1: v.g!, b2: v.b!, b3: v.r!, l1: v.ln!, l2: v.cl!, f1: v.ink!, f2: v.mu!, f3: v.mu!, a: v.ac!,
    at: v.ink!, au: v.ah!, ad: v.r!, ag: v.ln!, oa: v.on!, cp: v.c3!, bu: v.r!, wi: v.cl!,
  };
}

/** What plyst asks the person's AI for when they wish for a theme. It carries no data of theirs. */
export function wishRequest(words: string, current: Theme): string {
  const { d, l, c, h, a, k, s } = current;
  const now = { side: d ? "dark" : "light", lightness: l, tint: c, tintHue: h, accentHue: a, accentStrength: k, strength: s };
  return [
    "Answer with one JSON object and nothing else, with these fields: name (at most 40 characters, in plain professional words),",
    'side ("light" or "dark"), background (#rrggbb), accent (#rrggbb), strength (0 to 1).',
    `The theme on screen is: ${JSON.stringify(now)}.`,
    `The person wishes: ${JSON.stringify(words.slice(0, 200))}`,
  ].join("\n");
}
