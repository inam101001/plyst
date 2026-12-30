// One job ad, and whether it is one the person asked for.
import { isCode } from "../shared/countries.ts";
import type { Choice, Places } from "../shared/search.ts";
import { type Cities, type Mode, modeOf, plain, whereIs } from "./places.ts";

/** An ad as a source gave it. */
export type Raw = {
  id: string;
  title: string;
  url: string;
  company?: string;
  places: string[];
  /** Countries the source names as data, as codes or names. */
  countries?: string[];
  /** The country the ad is in when its place names none plyst knows, for a source that covers one. */
  otherwise?: string;
  mode?: Mode | null;
  /** Where a remote ad says it takes people from, when the source says so as data. */
  accepts?: string[];
  posted?: string;
  /** The words of the ad, when the list carries them; kept only when the person keeps the job. */
  ad?: string;
};

export type Job = {
  id: string;
  source: string;
  company: string;
  hiresIn: string | null;
  title: string;
  url: string;
  place: string;
  countries: string[];
  mode: Mode;
  /** Null when a remote ad names no country. */
  accepts: string[] | "anywhere" | null;
  posted: string | null;
};

export type Marks = { placeUnclear: boolean; countryUnclear: boolean; notFromHome: boolean };

export function jobFrom(raw: Raw, source: string, company: string, hiresIn: string | null, cities: Cities): Job {
  const text = raw.places.filter(Boolean).join("; ");
  const read = whereIs(text, cities);
  const named = (raw.countries ?? []).flatMap((country) => (isCode(country) ? [country] : whereIs(country, cities).countries));
  const stated = named.length ? named : read.countries;
  const countries = [...new Set(stated.length || !raw.otherwise ? stated : [raw.otherwise])].sort();
  // "Home based" in a location means remote; in a title it is often care given in other people's homes.
  const mode = raw.mode ?? modeOf(`${text}; ${raw.title}`) ?? (/\bhome[- ]?based\b/i.test(text) ? "remote" : "onsite");
  let accepts: Job["accepts"] = null;
  if (mode === "remote") {
    const stated = whereIs((raw.accepts ?? []).join("; "), cities);
    const said = raw.accepts ? stated : read;
    // "Anywhere" comes only from a location that names no country, and then the ad takes everyone.
    if (said.anywhere) accepts = "anywhere";
    else if (said.countries.length) accepts = said.countries;
    else if (!raw.accepts && countries.length) accepts = countries;
  }
  return {
    id: raw.id,
    source,
    company: raw.company?.trim() || company,
    hiresIn,
    title: raw.title.trim(),
    url: raw.url,
    place: text,
    countries,
    mode,
    accepts,
    posted: raw.posted ?? null,
  };
}

// Written without spaces between words, so a title is matched anywhere inside.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const BETWEEN_WORDS = /[^\p{L}\p{M}\p{N}+#]+/u;

export function titleFits(title: string, wanted: string[]): boolean {
  const have = plain(title);
  const words = have.split(BETWEEN_WORDS);
  return wanted.some((phrase) => {
    const want = plain(phrase);
    if (UNSPACED.test(want)) return have.includes(want);
    const parts = want.split(BETWEEN_WORDS).filter(Boolean);
    // Short words must be whole, so that "IT" does not fit "Italian"; longer ones may go on, as plurals do.
    // From six letters a word may also end a longer one, since German, Dutch and others write a title as one word.
    const has = (part: string) => words.some((word) => (part.length < 4 ? word === part : word.startsWith(part) || (part.length >= 6 && word.endsWith(part))));
    return parts.length > 0 && parts.every(has);
  });
}

const meets = (countries: string[], chosen: Places) => countries.some((country) => chosen.includes(country));

/** The marks to show beside a job, or null when it is not one the person asked for. `followed`: they follow its employer. */
export function fits(job: Job, choice: Choice, followed = false): Marks | null {
  if (!choice.anyTitle && !titleFits(job.title, choice.titles)) return null;
  const marks: Marks = { placeUnclear: false, countryUnclear: false, notFromHome: false };
  if (job.mode === "remote") {
    if (!choice.remote) return null;
    if (job.accepts === null) marks.countryUnclear = true;
    else if (job.accepts !== "anywhere") {
      if (!meets(job.accepts, choice.remoteFrom)) return null;
      marks.notFromHome = choice.home !== null && !job.accepts.includes(choice.home);
    }
    return marks;
  }
  if (!(job.mode === "hybrid" ? choice.hybrid : choice.onSite)) return null;
  if (job.countries.length) return meets(job.countries, choice.countries) ? marks : null;
  // An ad whose place cannot be read is kept only for an employer the person follows, or one that mostly hires in a chosen country.
  if (!followed && !(job.hiresIn && choice.countries.includes(job.hiresIn))) return null;
  marks.placeUnclear = true;
  return marks;
}

const LEGAL = /\b(gmbh|mbh|inc|ltd|llc|limited|plc|ag|se|sa|sas|srl|spa|bv|nv|ab|as|oy|aps|co|corp|kg|sl|ltda|pty|pvt|private)\b/g;
const flat = (text: string) => plain(text).replace(/\([^)]*\b[mwfdx]\b[^)]*\)/g, " ").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

/** Two sources that carry the same ad give it the same key. */
export function sameKey(job: Job): string {
  const company = flat(job.company).replace(LEGAL, "").replace(/\s+/g, " ").trim();
  return `${company}|${flat(job.title)}|${job.countries.length ? job.countries.join(" ") : flat(job.place)}`;
}
