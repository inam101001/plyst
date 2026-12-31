// What the person sees: the found ads that their choice asks for, each once.
import { rulesFor } from "../shared/chat.ts";
import type { Entry } from "../shared/applications.ts";
import type { Choice } from "../shared/search.ts";
import type { Found } from "./cache.ts";
import { filedSystem } from "./jobfile.ts";
import { copyKey, fits, flat, type Marks, sameKey } from "./job.ts";
import { judge, type Judged, type Person } from "./judge.ts";
import { type Hidden, HIDDEN } from "./reasons.ts";
import { type Service, SERVICES } from "./public.ts";
import { system } from "./systems.ts";

/** `own`: the employer's own feed, not a public job service. */
export type Credit = { name: string; credit: string; link: string; own: boolean; key?: Service["key"] };

export type Listed = Omit<Found, "source" | "accepts" | "countries" | "stale" | "followed" | "reading" | "filed"> & Marks & {
  credits: Credit[];
  asks?: Judged["asks"];
  /** Why it is hidden at first; such a job is listed only when the person asks to see them. */
  hidden?: Hidden;
  /** Each city and its own ad, where one row stands for the same ad in several. */
  cities?: { place: string; url: string; also?: string[]; kept?: boolean }[];
  /** Where companies of the same group show the same ad. */
  also?: string[];
  /** Already an application of the person's. */
  kept?: boolean;
};

/** A source that is an employer's own system, not a public job service. */
const employers = (source: string) => system(source) ?? filedSystem(source);
const wordless = (job: Found) => SERVICES.some((one) => one.id === job.source && one.wordless);

function creditFor(job: Found): Credit {
  const service = SERVICES.find((one) => one.id === job.source);
  // These two link to the ad itself, so that the link to each job is always shown.
  const toTheAd = service?.id === "himalayas" || service?.id === "stellenonline";
  if (service) return { name: service.name, credit: service.credit, key: service.key, link: toTheAd ? job.url : service.link, own: false };
  const name = employers(job.source)?.name ?? job.source;
  return { name, credit: `From the employer's own job page (${name}).`, link: job.url, own: true };
}

/** `hidden`: how many jobs each reason hid; `jobs` holds those only for the reasons in `show`, first. */
export type List = { jobs: Listed[]; hidden: Partial<Record<Hidden, number>> };

export const listed = (found: Found[], choice: Choice, person: Person = { languages: [] }, show: Hidden[] = [], rules: Entry[] = []): List =>
  pick(rowsOf(found, choice, person, rules), show);

/**
 * Every row, the hidden ones among them, judged and in order. `rules`: the person's records of kind
 * "rule". An employer they never want is left out, and not counted as hidden.
 */
export function rowsOf(found: Found[], choice: Choice, person: Person, rules: Entry[] = []): Listed[] {
  const { shutsOut } = rulesFor(rules);
  // Ads of different sources with the same employer, title and place are one job. Two ads of the
  // same source stay two, since that employer posted two, unless they are copies of one.
  const groups = new Map<string, Set<Found[]>>();
  const copies = new Map<string, Found[]>();
  const place = (job: Found) => {
    const key = sameKey(job);
    const group = groups.get(key) ?? new Set();
    const copy = copyKey(job);
    const ads = (copy && copies.get(copy)) || [...group].find((ads) => !ads.some((ad) => ad.source === job.source)) || [];
    ads.push(job);
    groups.set(key, group.add(ads));
    if (copy) copies.set(copy, ads);
  };
  // A service's copy names one company of a group, so the group's own copies are put together first.
  for (const job of found) if (employers(job.source)) place(job);
  for (const job of found) if (!employers(job.source)) place(job);
  const rows: { job: Listed; rank: number[] }[] = [];
  for (const ads of new Set([...groups.values()].flatMap((group) => [...group]))) {
    // Asked of the copies together, or a group's ad would come back under the name of its other company.
    if (ads.some((ad) => shutsOut(ad.company))) continue;
    // The employer's own feed comes first: it says more, and it knows first that a job is gone. A source
    // without the ad's words comes last, so that keeping the job takes them from another.
    ads.sort((a, b) => Number(!employers(a.source)) - Number(!employers(b.source)) || Number(a.closed) - Number(b.closed) || Number(wordless(a)) - Number(wordless(b)));
    const shown = ads.map((ad) => ({ ad, marks: fits(ad, choice, ad.followed) })).filter((one) => one.marks !== null);
    if (!shown.length) continue;
    const { ad, marks } = shown[0]!;
    const { asks, hidden, rank } = judge(ad, person, choice);
    const { source: _source, accepts: _accepts, countries: _countries, stale: _stale, followed: _followed, reading: _reading, filed: _filed, ...job } = ad;
    // While the employer's own feed is being read it alone decides; otherwise every copy has to be gone.
    const own = ads.filter((one) => employers(one.source) && !one.stale);
    const closed = (own.length ? own : ads).every((one) => one.closed || one.stale);
    const also = ads.filter((one) => one !== ad && one.source === ad.source).map((one) => one.url);
    const credited = ads.filter((one, at) => one === ad || (one.source !== ad.source && ads.findIndex((other) => other.source === one.source) === at));
    rows.push({
      job: { ...job, ...marks!, closed, credits: credited.map(creditFor), ...(also.length ? { also } : {}), ...(asks ? { asks } : {}), ...(hidden ? { hidden } : {}) }, rank,
    });
  }
  rows.sort((a, b) => Number(a.job.closed) - Number(b.job.closed) || a.rank[0]! - b.rank[0]! || a.rank[1]! - b.rank[1]! || a.rank[2]! - b.rank[2]!
    || (b.job.posted ?? "").localeCompare(a.job.posted ?? "") || a.job.title.localeCompare(b.job.title));
  return oneForManyCities(rows.map((row) => row.job));
}

/** The shown hidden jobs come first, so that a press shows them in a list of any length. */
export function pick(jobs: Listed[], show: Hidden[]): List {
  const hidden: List["hidden"] = {};
  for (const job of jobs) if (job.hidden) hidden[job.hidden] = (hidden[job.hidden] ?? 0) + 1;
  const asked = HIDDEN.filter((reason) => show.includes(reason));
  return { jobs: [...asked.flatMap((reason) => jobs.filter((job) => job.hidden === reason)), ...jobs.filter((job) => !job.hidden)], hidden };
}

/** A title without the city it was posted for, as in "Warehouse Worker (Berlin)". */
function without(title: string, place: string): string {
  const cities = new Set(flat(place).split(" ").filter((word) => word.length > 2));
  return flat(title).split(" ").filter((word) => !cities.has(word)).join(" ");
}

/** One ad an employer posted for many cities is one row, which names them all. */
function oneForManyCities(jobs: Listed[]): Listed[] {
  const rows: Listed[] = [];
  const groups = new Map<string, Listed>();
  for (const job of jobs) {
    const key = JSON.stringify([flat(job.company), without(job.title, job.place), job.mode, job.closed, job.hidden, job.asks?.code, job.asks?.need, job.placeUnclear, job.countryUnclear, job.notFromHome]);
    const first = groups.get(key);
    const places = first?.place.split("; ") ?? [];
    // The same place again is a second opening, not another city.
    // Ads that name no employer may be anyone's.
    if (!flat(job.company) || !first || !job.place || !first.place || job.place.split("; ").some((place) => places.includes(place))) {
      const row = { ...job };
      rows.push(row);
      if (!first) groups.set(key, row);
      continue;
    }
    first.cities = [...(first.cities ?? [{ place: first.place, url: first.url, also: first.also }]), { place: job.place, url: job.url, also: job.also }];
    first.place = [...places, ...job.place.split("; ")].join("; ");
  }
  return rows;
}
