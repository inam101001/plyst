// Intent (the approved themes plan): any theme at all, wished or set by hand, stays readable and
// keeps the eight role colours apart; 50,000 random themes miss no contrast floor. The approved
// drawings of both views add that no word in either view is under 4.5 to 1.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readSettings } from "../src/shared/settings.ts";
import { colours, READY, readWish, work, type Colours, type ReadyId, type Theme } from "../src/shared/theme.ts";

// WCAG 2.2 relative luminance and OKLab, written out again so the engine does not grade itself.
const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const linear = (hex: string) => channels(hex).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
const luminance = (hex: string) => {
  const [r, g, b] = linear(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const oklab = (hex: string) => {
  const [r, g, b] = linear(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};

const GROUNDS = ["g", "g2", "b", "r", "rh"];

/** Every floor a worked-out theme must meet: words, quiet words, lines and button edges, roles. */
function misses(v: Colours, floors: [number, number, number, number]): string[] {
  const [words, quiet, line, role] = floors;
  const bad: string[] = [];
  const need = (what: string, a: string, b: string, floor: number) => {
    if (!(ratio(a, b) >= floor)) bad.push(`${what}: ${a} on ${b} is ${ratio(a, b).toFixed(2)}, needs ${floor}`);
  };
  for (const g of GROUNDS) {
    need("words", v.ink!, v[g]!, words);
    need("quiet words", v.mu!, v[g]!, quiet);
    need("field outline", v.cl!, v[g]!, line);
    need("button edge", v.ae!, v[g]!, 3);
  }
  need("button words", v.on!, v.ac!, 4.5);
  need("button words, hover", v.on!, v.ah!, 4.5);
  for (let i = 0; i < 8; i++) {
    for (const g of ["g", "g2", "b"]) need(`role ${i}`, v[`c${i}`]!, v[g]!, role);
    need(`letters on role ${i}`, v[`o${i}`]!, v[`c${i}`]!, 4.5);
    for (let k = 0; k < i; k++) {
      const [a, b] = [oklab(v[`c${i}`]!), oklab(v[`c${k}`]!)];
      const apart = Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
      if (!(apart >= 0.1)) bad.push(`roles ${i} and ${k} are ${apart.toFixed(3)} apart, need 0.1`);
    }
  }
  return bad;
}

test("50,000 random themes, wished or set by hand, miss no floor in light or dark", () => {
  let seed = 7;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const hex = () => "#" + [0, 0, 0].map(() => Math.floor(random() * 256).toString(16).padStart(2, "0")).join("");
  const bad: string[] = [];
  for (let i = 0; i < 50_000 && bad.length < 8; i++) {
    const theme: Theme = i % 2
      ? readWish({ name: "x", background: hex(), accent: hex(), strength: random() })!
      : { name: "x", d: random() < 0.5 ? 1 : 0, l: random(), c: random() * 0.09, h: random() * 360, a: random() * 360, k: random() * 0.25, s: random() };
    for (const d of [0, 1] as const) bad.push(...misses(work(theme, d), [7, 4.5, 3, 3]).map((m) => `${m} in ${JSON.stringify(theme)}`));
  }
  assert.deepEqual(bad, []);
});

test("High contrast keeps its higher floors", () => {
  for (const d of [0, 1] as const) assert.deepEqual(misses(work(READY.highContrast, d), [12, 7, 4.5, 4.5]), []);
});

test("in every ready theme the AI view's words reach 4.5 to 1 on its grounds", () => {
  const bad: string[] = [];
  for (const id of Object.keys(READY) as ReadyId[]) {
    for (const d of [0, 1] as const) {
      const v = colours(id, d);
      for (const word of ["f1", "f2", "f3", "at"]) {
        for (const ground of ["b0", "b1", "b2", "b3"]) {
          if (!(ratio(v[word]!, v[ground]!) >= 4.5)) bad.push(`${id} ${d ? "dark" : "light"}: ${word} on ${ground} is ${ratio(v[word]!, v[ground]!).toFixed(2)}`);
        }
      }
    }
  }
  assert.deepEqual(bad, []);
});

test("an answer without two colours is no theme", () => {
  assert.equal(readWish({ name: "Forest", side: "dark", background: "forest green", accent: "#f2c14b" }), null);
  assert.equal(readWish({ name: "Forest", background: "#0e2433" }), null);
});

// The approved themes plan: a kept theme stays until the person deletes it, however many there are.
test("reading the saved settings keeps every theme the person kept", () => {
  const own = Array.from({ length: 51 }, (_, i) => ({ ...READY.dune, name: `Theme ${i}` }));
  const read = readSettings({ theme: "own:50", own });
  assert.equal(read.own.length, 51);
  assert.equal(read.theme, "own:50");
});
