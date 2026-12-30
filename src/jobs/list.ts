// What the person sees: the found ads that their choice asks for, each once.
import type { Choice } from "../shared/search.ts";
import type { Found } from "./cache.ts";
import { fits, type Marks, sameKey } from "./job.ts";
import { type Service, SERVICES } from "./public.ts";
import { system } from "./systems.ts";

/** `own`: the employer's own feed, not a public job service. */
export type Credit = { name: string; credit: string; link: string; own: boolean; key?: Service["key"] };

export type Listed = Omit<Found, "source" | "accepts" | "countries" | "stale" | "followed"> & Marks & {
  credits: Credit[];
  /** Already an application of the person's. */
  kept?: boolean;
};

const wordless = (job: Found) => SERVICES.some((one) => one.id === job.source && one.wordless);

function creditFor(job: Found): Credit {
  const service = SERVICES.find((one) => one.id === job.source);
  // These two link to the ad itself, so that the link to each job is always shown.
  const toTheAd = service?.id === "himalayas" || service?.id === "stellenonline";
  if (service) return { name: service.name, credit: service.credit, key: service.key, link: toTheAd ? job.url : service.link, own: false };
  const name = system(job.source)?.name ?? job.source;
  return { name, credit: `From the employer's own job page (${name}).`, link: job.url, own: true };
}

export function listed(found: Found[], choice: Choice): Listed[] {
  // Ads of different sources with the same employer, title and place are one job. Two ads of the
  // same source stay two, since that employer posted two.
  const groups = new Map<string, Found[][]>();
  for (const job of found) {
    const group = groups.get(sameKey(job)) ?? [];
    const open = group.find((ads) => !ads.some((ad) => ad.source === job.source));
    if (open) open.push(job);
    else group.push([job]);
    groups.set(sameKey(job), group);
  }
  const jobs: Listed[] = [];
  for (const ads of [...groups.values()].flat()) {
    // The employer's own feed comes first: it says more, and it knows first that a job is gone. A source
    // without the ad's words comes last, so that keeping the job takes them from another.
    ads.sort((a, b) => Number(!system(a.source)) - Number(!system(b.source)) || Number(a.closed) - Number(b.closed) || Number(wordless(a)) - Number(wordless(b)));
    const shown = ads.map((ad) => ({ ad, marks: fits(ad, choice, ad.followed) })).filter((one) => one.marks !== null);
    if (!shown.length) continue;
    const { ad, marks } = shown[0]!;
    const { source: _source, accepts: _accepts, countries: _countries, stale: _stale, followed: _followed, ...job } = ad;
    // While the employer's own feed is being read it alone decides; otherwise every copy has to be gone.
    const own = ads.filter((one) => system(one.source) && !one.stale);
    const closed = (own.length ? own : ads).every((one) => one.closed || one.stale);
    jobs.push({ ...job, ...marks!, closed, credits: ads.map(creditFor) });
  }
  return jobs.sort((a, b) => Number(a.closed) - Number(b.closed) || (b.posted ?? "").localeCompare(a.posted ?? "") || a.title.localeCompare(b.title));
}
