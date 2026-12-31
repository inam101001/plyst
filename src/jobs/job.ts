// One job ad, and whether it is one the person asked for.
import { bareName } from "../shared/company.ts";
import { isCode } from "../shared/countries.ts";
import { type Choice, type Places, wantedOf } from "../shared/search.ts";
import { titleMatcher } from "../shared/titles.ts";
import { type Cities, type Mode, modeOf, plain, whereIs } from "./places.ts";
import type { Reading } from "./read.ts";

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
  /** What the ad's words ask for. */
  reading?: Reading;
  /** Found in the job file, not in an answer of the employer's own system. */
  filed?: boolean;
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

// Making a matcher reads every name plyst knows, so each choice makes its own once.
const matchers = new WeakMap<Choice, (title: string) => boolean>();
function titleFor(choice: Choice): (title: string) => boolean {
  let matches = matchers.get(choice);
  if (!matches) matchers.set(choice, (matches = titleMatcher(wantedOf(choice))));
  return matches;
}

const meets = (countries: string[], chosen: Places) => countries.some((country) => chosen.includes(country));

/** The marks to show beside a job, or null when it is not one the person asked for. `followed`: they follow its employer. */
export function fits(job: Job, choice: Choice, followed = false): Marks | null {
  if (!choice.anyTitle && !titleFor(choice)(job.title)) return null;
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

/** A name or title as it is compared: lower case, without accents, "(m/w/d)" and punctuation. */
export const flat = (text: string) => plain(text).replace(/\([^)]*\b[mwfdx]\b[^)]*\)/g, " ").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

// Here each employer's own system numbers the ads, so two employers use the same numbers. Elsewhere one
// number is one ad, also where the companies of a group each show it on a board of their own.
const NUMBERED_BY_EMPLOYER = new Set(["bamboohr", "cornerstone", "eightfold", "keka", "phenom", "successfactors", "workday"]);

/** What tells an ad from every other one of its source, whichever list it was read from. */
export function adKey({ source, id, url }: Pick<Job, "source" | "id" | "url">): string {
  if (!NUMBERED_BY_EMPLOYER.has(source)) return id;
  const site = URL.parse(url);
  // SuccessFactors shows many employers on one host of its own, and names them in the address.
  return [site?.hostname, site?.searchParams.get("company"), id].filter(Boolean).join("/");
}

/**
 * The same for the copies of one ad that a group shows on the sites of several of its companies, as
 * EnBW and Netze BW do. Two employers can both have a "General Application" for "Remote" under one
 * low number, so a remote ad needs the same day too.
 */
export function copyKey({ source, id, title, place, mode, posted }: Job): string | null {
  if (!NUMBERED_BY_EMPLOYER.has(source) || !place || (mode === "remote" && !posted)) return null;
  return JSON.stringify([source, id, flat(title), flat(place), mode === "remote" ? posted!.slice(0, 10) : ""]);
}

/** Two sources that carry the same ad give it the same key. */
export function sameKey(job: Job): string {
  return `${bareName(job.company)}|${flat(job.title)}|${job.countries.length ? job.countries.join(" ") : flat(job.place)}`;
}
