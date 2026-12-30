// The person's languages and years of work, as far as judging an ad needs them.
import type { Fact } from "./facts.ts";

/** `level`: 1 to 6 are A1 to C2, 7 is a mother tongue. */
export type Spoken = { code: string; level: number };

export const NATIVE = 7;

/** The languages a person can pick. */
export const LANGUAGES = [
  "ar", "bg", "cs", "da", "de", "el", "en", "es", "fi", "fr", "he", "hi", "hr", "hu", "id", "it", "ja", "ko", "nl", "no", "pl",
  "pt", "ro", "ru", "sk", "sr", "sv", "th", "tr", "uk", "vi", "zh",
];

const APP_LOCALES = ["en", "de", "es", "fr", "pt", "ar", "hi", "id", "ja"];
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

let names: [string, string][] | undefined;
/** Every name of a language in the languages plyst speaks and in its own, the longest first. */
function languageNames(): [string, string][] {
  return (names ??= [...APP_LOCALES, ...LANGUAGES].flatMap((locale) => {
    const display = new Intl.DisplayNames([locale], { type: "language", fallback: "none" });
    return LANGUAGES.map((code): [string, string] => [fold(display.of(code) ?? code), code]);
  }).sort((a, b) => b[0].length - a[0].length));
}

const LEVELS: [number, RegExp][] = [
  [NATIVE, /native|mother|muttersprach|natif|maternel|nativ[oa]|materna|bilingu|母語|ネイティブ|मातृ|الأم|ibu/],
  // LinkedIn's export names its levels in these words.
  [5, /full professional/],
  [3, /limited working/],
  [4, /professional working/],
  [6, /\bc2\b|proficient|verhandlungssicher/],
  [5, /\bc1\b|advanced|fluent|fliessend|fließend|courant|fluido|fluente|lancar|流暢|طلاق|धाराप्रवाह/],
  [4, /\bb2\b|upper|good|very good|gut|professional|business|working|bon|bueno|bom/],
  [3, /\bb1\b|intermediate|conversational|mittel|intermediaire|intermedio|menengah/],
  [2, /\ba2\b|elementary|basic|grundkenntnisse|basico|notions|dasar/],
  [1, /\ba1\b|beginner|anfanger|debutant|principiante|iniciante|pemula/],
];

/** Null when the text names no language plyst knows. A level nobody can read counts as B2. */
function spokenIn(text: string, level: string): Spoken | null {
  const said = fold(text);
  const code = languageNames().find(([name]) => said.startsWith(name))?.[1];
  if (!code) return null;
  const about = fold(`${level} ${text}`);
  // The words are folded as the text is, which drops the marks of Hindi, Arabic and Japanese.
  return { code, level: LEVELS.find(([, words]) => new RegExp(fold(words.source)).test(about))?.[0] ?? 4 };
}

export function languagesFrom(facts: Fact[]): Spoken[] {
  const found = new Map<string, number>();
  for (const fact of facts) {
    if (fact.type !== "language") continue;
    const spoken = spokenIn(fact.text, fact.level);
    if (spoken) found.set(spoken.code, Math.max(found.get(spoken.code) ?? 0, spoken.level));
  }
  return [...found].map(([code, level]) => ({ code, level }));
}

/** Months since year 0, from a date as a source wrote it; null when it names no year. */
function monthOf(date: string): number | null {
  const year = /(?:19|20)\d\d/.exec(date)?.[0];
  if (!year) return null;
  const month = /\b(0?[1-9]|1[0-2])[./-](?:19|20)\d\d|(?:19|20)\d\d[./-](0?[1-9]|1[0-2])\b/.exec(date);
  return Number(year) * 12 + Number(month?.[1] ?? month?.[2] ?? 1) - 1;
}

/** Whole years of work across the jobs, counting months worked twice once. Undefined without a dated job. */
export function yearsFrom(facts: Fact[], now = new Date()): number | undefined {
  const today = now.getFullYear() * 12 + now.getMonth();
  const spans = facts.flatMap((fact): [number, number][] => {
    const from = fact.type === "job" ? monthOf(fact.from) : null;
    return from === null ? [] : [[from, Math.min(monthOf(fact.to) ?? today, today)]];
  }).sort((a, b) => a[0] - b[0]);
  if (!spans.length) return undefined;
  let months = 0;
  let end = 0;
  for (const [from, to] of spans) {
    months += Math.max(0, to - Math.max(from, end));
    end = Math.max(end, to);
  }
  return Math.min(60, Math.floor(months / 12));
}
