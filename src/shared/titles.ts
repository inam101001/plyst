// Whether a job title is one the person typed, under any of its names.
import { OCCUPATIONS } from "./job-names.ts";

/** What the person changed in the names of one title they typed. */
export type NameEdit = { add: string[]; drop: string[] };

/** The languages ads are mostly written in, per country; English is always searched too. */
export const COUNTRY_LANGUAGES: Record<string, string[]> = {
  DE: ["de"], AT: ["de"], LI: ["de"], CH: ["de", "fr", "it"], BE: ["nl", "fr", "de"], LU: ["fr", "de"], NL: ["nl"],
  FR: ["fr"], MC: ["fr"], IT: ["it"], SM: ["it"], PT: ["pt"], BR: ["pt"], AO: ["pt"], MZ: ["pt"], ES: ["es"], MX: ["es"],
  AR: ["es"], CO: ["es"], CL: ["es"], PE: ["es"], VE: ["es"], EC: ["es"], BO: ["es"], PY: ["es"], UY: ["es"], CR: ["es"],
  PA: ["es"], DO: ["es"], GT: ["es"], HN: ["es"], NI: ["es"], SV: ["es"], CU: ["es"], PL: ["pl"], SE: ["sv"], DK: ["da"], NO: ["no"],
};

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC").toLowerCase().replace(/ß/g, "ss");

// Written without spaces between words, so a title is matched anywhere inside.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;

// Words that may stand between the words of a name without making it another job.
const FILLERS = new Set(["de", "di", "da", "do", "of", "for", "fur", "im", "in", "der", "en", "and", "und", "&", "y", "et", "e"]);

/** The parts of a title a name cannot reach across, each as its words. A comma is kept, for "Clerk, Warehouse". */
function segments(title: string): string[][] {
  const text = fold(title)
    // "(m/w/d)", "Buchhalter:in", "Kaufmann/-frau", "Vendeur/euse": the other form of a word, not another word.
    .replace(/\([^)]*\b[mwfdhx]\b[^)]*\)/g, " ")
    .replace(/(?<=\p{L})(?:[:*_]|\/-?)(?:in|innen|r|frau|euse|trice|ere|a)(?!\p{L})/gu, "")
    .replace(/\b(back|front)[- ]end\b/g, "$1end")
    .replace(/\bfull[- ]?stack\b/g, "fullstack");
  return text
    .split(/\s[-–—]\s|[–—|()[\]/•·:;]/)
    .map((part) => part.match(/[\p{L}\p{M}\p{N}+#]+|,|&/gu) ?? [])
    .filter((words) => words.length > 0);
}

// Endings of one word's other forms: plurals and the female forms of German, Spanish and others.
const ENDINGS = new Set(["", "s", "es", "e", "en", "n", "r", "in", "innen", "a"]);

/** From six letters a word may also end a longer one, since German, Dutch and others write a title as one word. */
function same(word: string, name: string): boolean {
  if (word === name) return true;
  if (name.length > 3 && word.startsWith(name) && ENDINGS.has(word.slice(name.length))) return true;
  if (name.length < 6) return false;
  const at = word.lastIndexOf(name);
  return at > 0 && ENDINGS.has(word.slice(at + name.length));
}

type Name = string[];
type Span = { part: number; from: number; to: number; size: number };

const parsed = new Map<string, Name>();
function nameWords(name: string): Name {
  let words = parsed.get(name);
  if (!words) {
    words = segments(name).flat().filter((word) => word !== "," && !FILLERS.has(word));
    parsed.set(name, words);
  }
  return words;
}

/**
 * The words of a name, spelled as they are, for a source that searches titles word by word. A hyphen
 * stays inside its word: EURES finds more for "E-Commerce" than for "E" and "Commerce".
 */
export const titleWords = (name: string): string[] =>
  name.replace(/\([^)]*\)/g, " ").split(/[\s,/|]+/).filter((word) => /[\p{L}\p{N}]/u.test(word) && !word.startsWith("-") && !FILLERS.has(fold(word)));

/** Where the name stands in the title: its words in order, each right before the next. */
function spans(parts: string[][], name: Name): Span[] {
  const found: Span[] = [];
  if (!name.length) return found;
  const size = name.join("").length;
  parts.forEach((words, part) => {
    for (let from = 0; from < words.length; from++) {
      let at = from;
      let matched = 0;
      while (matched < name.length && at < words.length) {
        if (same(words[at]!, name[matched]!)) matched++;
        else if (!matched || !FILLERS.has(words[at]!)) break;
        at++;
      }
      if (matched === name.length) found.push({ part, from, to: at - 1, size });
      // "Clerk, Warehouse" is a warehouse clerk.
      const [first, second] = name;
      if (name.length === 2 && words[from + 1] === "," && same(words[from]!, second!) && words[from + 2] !== undefined && same(words[from + 2]!, first!)) {
        found.push({ part, from, to: from + 2, size });
      }
    }
  });
  return found;
}

const occupationsNamed = (title: string) => {
  const wanted = nameWords(title).join(" ");
  return OCCUPATIONS.filter((one) => Object.values(one.names).some((names) => names.some((name) => nameWords(name).join(" ") === wanted)));
};

/** The jobs a typed title means: the ones it names, and their narrower ones. */
const occupationsMeant = (title: string) =>
  occupationsNamed(title).flatMap((one) => [one, ...OCCUPATIONS.filter((other) => one.also.includes(other.id))]);

/** The other names a typed title is also searched under, in English and the given languages. */
export function otherNames(title: string, languages: string[]): string[] {
  const names = occupationsMeant(title).flatMap((one) => ["en", ...languages].flatMap((language) => one.names[language] ?? []));
  const typed = fold(title);
  return [...new Map(names.map((name) => [fold(name), name])).values()].filter((name) => fold(name) !== typed);
}

export type Wanted = { titles: string[]; languages: string[]; names?: Record<string, NameEdit> };

/** The names a choice asks for: each typed title, its other names without the removed ones, and the added ones. */
export function searched({ titles, languages, names }: Wanted): string[] {
  return titles.flatMap((title) => {
    const edit = names?.[title];
    const dropped = new Set((edit?.drop ?? []).map(fold));
    return [title, ...otherNames(title, languages).filter((name) => !dropped.has(fold(name))), ...(edit?.add ?? [])];
  });
}

/** Today's looser reading, for a single word plyst has no names for. */
function loosely(title: string, word: string): boolean {
  const words = fold(title).split(/[^\p{L}\p{M}\p{N}+#]+/u);
  return words.some((one) => (word.length < 4 ? one === word : one.startsWith(word) || (word.length >= 6 && one.endsWith(word))));
}

/** A matcher for one choice, since a search asks it for many thousands of titles. */
export function titleMatcher(wanted: Wanted): (title: string) => boolean {
  const names = searched(wanted);
  const unspaced = names.filter((name) => UNSPACED.test(name)).map(fold);
  const phrases = names.filter((name) => !UNSPACED.test(name)).map(nameWords);
  const asked = new Set(wanted.titles.flatMap(occupationsMeant));
  const typed = new Set(wanted.titles.map((title) => nameWords(title).join(" ")));
  // A single typed word with no names of its own, such as "Warehouse" or "Leiter".
  const loose = wanted.titles.filter((title) => nameWords(title).length === 1 && !occupationsNamed(title).length).map((title) => nameWords(title)[0]!);
  const others = OCCUPATIONS.filter((one) => !asked.has(one))
    .flatMap((one) => Object.values(one.names).flat().map(nameWords))
    .filter((name) => !typed.has(name.join(" ")));
  return (title) => {
    const have = fold(title);
    if (unspaced.some((name) => have.includes(name))) return true;
    if (loose.some((word) => loosely(title, word))) return true;
    const parts = segments(title);
    const found = phrases.flatMap((name) => spans(parts, name));
    if (!found.length) return false;
    // A more specific job wins: a payroll clerk is not listed for an accountant.
    const taken = others.flatMap((name) => spans(parts, name));
    return found.some((mine) => !taken.some((other) => other.part === mine.part && other.from <= mine.to && other.to >= mine.from && other.size > mine.size));
  };
}
