// Whether a found ad that fits the search also fits the person: what hides it at first, and how far
// down it goes.
import type { Spoken } from "../shared/person.ts";
import { type Choice, wantedOf } from "../shared/search.ts";
import { searched } from "../shared/titles.ts";
import type { Job } from "./job.ts";
import { type Asked, type Kind, kindOf, readAd, RULES } from "./read.ts";
import type { Hidden } from "./reasons.ts";

export type Person = { languages: Spoken[]; years?: number };

/** A language hides an ad only where enough ads in it were checked by hand: 60 at least. */
export const HIDING = new Set(["de"]);
/** From this many years on, leading roles are shown. */
const LEADING_YEARS = 8;

export type Judged = {
  /** The language the row says something about, if the ad is in a country that has one. */
  asks?: Asked;
  hidden: Hidden | null;
  /** Lower comes first. */
  rank: number[];
};

const ORDER = { "not-needed": 0, "not-mentioned": 1, unclear: 2, must: 3 } as const;

// Listing the names reads every name plyst knows, so each choice does it once.
const kinds = new WeakMap<Choice, Set<Kind | null>>();
/** The kinds of job the person searches for, under any name that is searched. */
function kindsSought(choice: Choice): Set<Kind | null> {
  let sought = kinds.get(choice);
  if (!sought) kinds.set(choice, (sought = new Set((choice.anyTitle ? choice.titles : searched(wantedOf(choice))).map(kindOf))));
  return sought;
}

export function judge(job: Job, person: Person, choice: Choice): Judged {
  const reading = job.reading?.v === RULES ? job.reading : readAd(job.title, null, job.countries);
  const level = (code: string) => person.languages.find((one) => one.code === code)?.level ?? 0;
  const lacks = (one: Asked) => one.need === "must" && level(one.code) < (one.level ?? 4);
  // The row shows what stands most in the person's way.
  const asks = reading.languages.find(lacks) ?? reading.languages.find((one) => one.need === "must") ?? reading.languages[0];

  const kind = reading.filler ? "pool" : kindOf(job.title);
  const few = person.years !== undefined && person.years < LEADING_YEARS;
  let hidden: Hidden | null = kind !== null && !kindsSought(choice).has(kind) && (kind !== "lead" || few) ? kind : null;
  // Without given languages nothing is hidden for one.
  if (person.languages.length && reading.languages.some((one) => HIDING.has(one.code) && lacks(one))) hidden = "language";

  // A person who speaks the local language well has no use for "not needed first".
  const speaks = asks ? level(asks.code) >= 4 : person.languages.some((one) => HIDING.has(one.code) && one.level >= 4);
  return {
    ...(asks ? { asks } : {}),
    hidden,
    rank: [
      Number(job.mode === "remote" && job.accepts === null),
      Number(person.years !== undefined && (reading.years ?? 0) > person.years),
      // An ad without a label says no more than one that does not mention the language.
      speaks ? 0 : ORDER[asks?.need ?? "not-mentioned"],
    ],
  };
}
