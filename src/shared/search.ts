// What a person chose to search for. Nothing is filled in for them.
import { isCode } from "./countries.ts";
import { LANGUAGES, NATIVE, type Spoken } from "./person.ts";
import { COUNTRY_LANGUAGES, type NameEdit, type Wanted } from "./titles.ts";

/** Country codes. */
export type Places = string[];

export type Choice = {
  onSite: boolean;
  hybrid: boolean;
  remote: boolean;
  /** Where on-site and hybrid jobs may be. */
  countries: Places;
  /** The countries a remote job must accept people from. */
  remoteFrom: Places;
  /** Where the person lives, or null while they have not said. */
  home: string | null;
  /** The kinds of job, as job titles. */
  titles: string[];
  anyTitle: boolean;
  /** What the person changed in a title's other names, by that title. */
  names?: Record<string, NameEdit>;
  /** Absent until the person changes them; until then they come from their profile. */
  languages?: Spoken[];
  /** Null when they emptied it, so that the profile's years are not used. */
  years?: number | null;
  /** Set for a person who had chosen the whole world, which plyst once offered, so that they are asked to choose countries. */
  hadWorld?: boolean;
};

export const NO_CHOICE: Choice = {
  onSite: false, hybrid: false, remote: false, countries: [], remoteFrom: [], home: null, titles: [], anyTitle: false,
};

const places = (value: unknown): Places => (Array.isArray(value) ? [...new Set(value.filter(isCode))].sort() : []);

const words = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((word): word is string => typeof word === "string").map((word) => word.trim()).filter(Boolean).slice(0, 60) : [];

function readNames(value: unknown, titles: string[]): Choice["names"] {
  if (!value || typeof value !== "object") return undefined;
  const edits = titles.flatMap((title): [string, NameEdit][] => {
    const edit = (value as Record<string, unknown>)[title];
    if (!edit || typeof edit !== "object") return [];
    const { add, drop } = edit as Record<string, unknown>;
    const read = { add: words(add), drop: words(drop) };
    return read.add.length || read.drop.length ? [[title, read]] : [];
  });
  return edits.length ? Object.fromEntries(edits) : undefined;
}

const spoken = (value: unknown): Spoken[] =>
  Array.isArray(value)
    ? [...new Map(value.flatMap((one): [string, Spoken][] => {
        const { code, level } = (one ?? {}) as Partial<Spoken>;
        return typeof code === "string" && LANGUAGES.includes(code) && Number.isInteger(level) && level! >= 1 && level! <= NATIVE ? [[code, { code, level: level! }]] : [];
      })).values()]
    : [];

/** The titles a choice asks for, and the languages their other names are searched in. */
export function wantedOf(choice: Choice): Wanted {
  const places = [...(choice.onSite || choice.hybrid ? choice.countries : []), ...(choice.remote ? choice.remoteFrom : [])];
  return { titles: choice.titles, languages: [...new Set(places.flatMap((code) => COUNTRY_LANGUAGES[code] ?? []))], names: choice.names };
}

export function readChoice(value: unknown): Choice {
  const from = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const titles = Array.isArray(from.titles) ? from.titles.filter((title): title is string => typeof title === "string") : [];
  const kept = [...new Set(titles.map((title) => title.trim()).filter(Boolean))].slice(0, 20);
  const names = readNames(from.names, kept);
  return {
    onSite: from.onSite === true,
    hybrid: from.hybrid === true,
    remote: from.remote === true,
    countries: places(from.countries),
    remoteFrom: places(from.remoteFrom),
    home: isCode(from.home) ? from.home : null,
    titles: kept,
    anyTitle: from.anyTitle === true,
    ...(names ? { names } : {}),
    ...(Array.isArray(from.languages) ? { languages: spoken(from.languages) } : {}),
    ...(from.years === null || (Number.isInteger(from.years) && (from.years as number) >= 0 && (from.years as number) <= 60) ? { years: from.years as number | null } : {}),
    ...(from.hadWorld === true || from.countries === "world" || from.remoteFrom === "world" ? { hadWorld: true } : {}),
  };
}

export type Missing = "mode" | "countries" | "remoteFrom" | "titles";

/** What is still to choose. plyst searches nothing until this is empty. */
export function missing(choice: Choice): Missing[] {
  const found: Missing[] = [];
  if (!choice.onSite && !choice.hybrid && !choice.remote) found.push("mode");
  if ((choice.onSite || choice.hybrid) && !choice.countries.length) found.push("countries");
  if (choice.remote && !choice.remoteFrom.length) found.push("remoteFrom");
  if (!choice.anyTitle && !choice.titles.length) found.push("titles");
  return found;
}
