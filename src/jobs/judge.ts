// Whether a found ad that fits the search also fits the person: what hides it at first, and how far
// down it goes.
import { NATIVE, type Spoken } from "../shared/person.ts";
import type { Choice } from "../shared/search.ts";
import type { Job } from "./job.ts";
import { type Asked, kindOf, readAd, RULES } from "./read.ts";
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

export function judge(job: Job, person: Person, choice: Choice): Judged {
  const reading = job.reading?.v === RULES ? job.reading : readAd(job.title, null, job.countries);
  const level = (code: string) => person.languages.find((one) => one.code === code)?.level ?? 0;
  const lacks = (one: Asked) => one.need === "must" && level(one.code) < (one.level ?? 4);
  // The row shows what stands most in the person's way.
  const asks = reading.languages.find(lacks) ?? reading.languages.find((one) => one.need === "must") ?? reading.languages[0];

  const kind = kindOf(job.title);
  const searchedFor = kind !== null && choice.titles.some((title) => kindOf(title) === kind);
  const few = person.years !== undefined && person.years < LEADING_YEARS;
  let hidden: Hidden | null = kind !== null && !searchedFor && (kind !== "lead" || few) ? kind : null;
  // Without given languages nothing is hidden for one.
  if (person.languages.length && reading.languages.some((one) => HIDING.has(one.code) && lacks(one))) hidden = "language";

  // A person who speaks the local language well has no use for "not needed first".
  const speaks = asks !== undefined && (level(asks.code) >= 4 || level(asks.code) === NATIVE);
  return {
    ...(asks ? { asks } : {}),
    hidden,
    rank: [
      Number(job.mode === "remote" && job.accepts === null),
      Number(person.years !== undefined && (reading.years ?? 0) > person.years),
      asks && !speaks ? ORDER[asks.need] : 0,
    ],
  };
}
