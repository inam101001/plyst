// The employer systems whose jobs plyst reads: first those that publish a feed of an employer's open
// jobs, then those in pages.ts.
import { byPath, bySubdomain, FeedError, iso, json, list, type Listing, modeNamed, parse, SLUG, type System, UNREADABLE, words } from "./feed.ts";
import type { Raw } from "./job.ts";
import type { Net } from "./net.ts";
import { guesses, PAGE_SYSTEMS } from "./pages.ts";
import { all, first, text as entities } from "./xml.ts";

export { FeedError, json, list, type Listing, type System } from "./feed.ts";

async function xml(net: Net, url: string, root: string): Promise<string> {
  const reply = await net.get(url);
  if (reply.status !== 200) throw new FeedError(reply.status);
  // A redirect to a web page answers 200 as well, and must not read as "no jobs".
  if (!reply.body.includes(`<${root}`)) throw new FeedError(reply.status, UNREADABLE);
  return reply.body;
}

const greenhouseByPath = byPath(/^(job-boards|boards)(\.eu)?\.greenhouse\.io$/, /\/jobs\/(\d+)/);
const workableByPath = byPath(/^apply\.workable\.com$/, /\/j\/(\w+)/);
const workableBySubdomain = bySubdomain(/^([\w-]+)\.workable\.com$/, /\/jobs\/(\w+)/);

/** Workable gives one ad's words only as part of the whole detailed list. */
async function workableWords(net: Net, slug: string): Promise<Map<string, string>> {
  const { jobs } = await json<{ jobs: unknown }>(net, `https://apply.workable.com/api/v1/widget/accounts/${slug}?details=true`);
  return new Map(list<{ shortcode: string; description?: string }>(jobs).map((job) => [job.shortcode, job.description ?? ""]));
}

const FEED_SYSTEMS: System[] = [
  {
    id: "greenhouse",
    name: "Greenhouse",
    match: (url) => {
      const found = greenhouseByPath(url);
      if (found?.slug !== "embed") return found;
      // An employer's own page embeds the board and names it in "for".
      const slug = url.searchParams.get("for");
      return slug && SLUG.test(slug) ? { slug, job: url.searchParams.get("token") ?? undefined } : null;
    },
    async read(net, slug) {
      type Posting = { id: number; title: string; absolute_url: string; location?: { name?: string }; first_published?: string; company_name?: string };
      const { jobs } = await json<{ jobs: unknown }>(net, `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`);
      return list<Posting>(jobs).map((job) => ({
        id: String(job.id), title: job.title, url: job.absolute_url, company: job.company_name,
        places: [job.location?.name ?? ""], posted: iso(job.first_published),
      }));
    },
    async ad(net, slug, job) {
      const posting = await json<{ content?: string }>(net, `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs/${encodeURIComponent(job.id)}`);
      // The words arrive with their HTML written as entities.
      return posting.content ? entities(posting.content) : null;
    },
  },
  {
    id: "lever",
    name: "Lever",
    match: byPath(/^jobs(\.eu)?\.lever\.co$/, /^\/[^/]+\/([\w-]{36})/),
    async read(net, slug) {
      type Posting = {
        id: string; text: string; hostedUrl: string; country?: string; workplaceType?: string; createdAt?: number; categories?: { location?: string; allLocations?: string[] };
        description?: string; lists?: { text?: string; content?: string }[]; additional?: string;
      };
      let reply = await net.get(`https://api.lever.co/v0/postings/${slug}?mode=json`);
      // Employers who keep their data in Europe answer on the European address.
      if (reply.status === 404) reply = await net.get(`https://api.eu.lever.co/v0/postings/${slug}?mode=json`);
      return list<Posting>(parse(reply)).map((job) => {
        const places = job.categories?.allLocations ?? [job.categories?.location ?? ""];
        return {
          id: job.id, title: job.text, url: job.hostedUrl, places,
          countries: job.country && places.length < 2 ? [job.country] : undefined,
          mode: modeNamed(job.workplaceType), posted: iso(job.createdAt),
          ad: [job.description, ...(job.lists ?? []).map((one) => `<p>${one.text ?? ""}</p><ul>${one.content ?? ""}</ul>`), job.additional].filter(Boolean).join(""),
        };
      });
    },
  },
  {
    id: "ashby",
    name: "Ashby",
    match: byPath(/^jobs\.ashbyhq\.com$/, /^\/[^/]+\/([\w-]{36})/),
    async read(net, slug, unlisted) {
      type Address = { postalAddress?: { addressCountry?: string } };
      type Posting = {
        id: string; title: string; jobUrl: string; location?: string; isListed?: boolean; isRemote?: boolean; workplaceType?: string; publishedAt?: string; address?: Address; descriptionHtml?: string;
        secondaryLocations?: { location?: string; address?: Address }[];
      };
      const { jobs } = await json<{ jobs: unknown }>(net, `https://api.ashbyhq.com/posting-api/job-board/${slug}`);
      return list<Posting>(jobs).filter((job) => unlisted || job.isListed !== false).map((job) => {
        const every = [job, ...(job.secondaryLocations ?? [])];
        const countries = every.map((one) => one.address?.postalAddress?.addressCountry ?? "").filter(Boolean);
        return {
          id: job.id, title: job.title, url: job.jobUrl, places: every.map((one) => one.location ?? "").filter(Boolean),
          countries: countries.length ? countries : undefined,
          mode: modeNamed(job.workplaceType) ?? (job.isRemote ? "remote" : null), posted: iso(job.publishedAt), ad: job.descriptionHtml,
        };
      });
    },
  },
  {
    id: "workable",
    name: "Workable",
    match: (url) => {
      // A short job address, apply.workable.com/j/…, does not say whose it is.
      if (url.hostname === "apply.workable.com") return url.pathname.startsWith("/j/") ? null : workableByPath(url);
      return workableBySubdomain(url);
    },
    async read(net, slug) {
      type Posting = {
        shortcode: string; title: string; url: string; telecommuting?: boolean; published_on?: string; city?: string; country?: string;
        locations?: { city?: string; country?: string; countryCode?: string }[];
      };
      const { jobs } = await json<{ jobs: unknown }>(net, `https://apply.workable.com/api/v1/widget/accounts/${slug}`);
      return list<Posting>(jobs).map((job) => {
        const places: NonNullable<Posting["locations"]> = job.locations?.length ? job.locations : [{ city: job.city, country: job.country }];
        const countries = places.flatMap((place) => (place.countryCode ? [place.countryCode] : []));
        return {
          id: job.shortcode, title: job.title, url: job.url, places: places.map((place) => words(place.city, place.country)),
          countries: countries.length ? countries : undefined,
          mode: job.telecommuting ? "remote" : null, posted: iso(job.published_on),
        };
      });
    },
    ads: workableWords,
    async ad(net, slug, job) {
      return (await workableWords(net, slug)).get(job.id) ?? null;
    },
  },
  {
    id: "recruitee",
    name: "Recruitee",
    match: bySubdomain(/^([\w-]+)\.recruitee\.com$/, /^\/o\/([\w-]+)/),
    async read(net, slug) {
      type Offer = {
        id: number; title: string; careers_url: string; location?: string; remote?: boolean; hybrid?: boolean; published_at?: string; company_name?: string; description?: string; requirements?: string;
        locations?: { city?: string; country?: string; country_code?: string }[];
      };
      const { offers } = await json<{ offers: unknown }>(net, `https://${slug}.recruitee.com/api/offers/`);
      return list<Offer>(offers).map((job) => {
        const countries = job.locations?.flatMap((place) => (place.country_code ? [place.country_code] : [])) ?? [];
        return {
          id: String(job.id), title: job.title, url: job.careers_url, company: job.company_name,
          places: job.locations?.length ? job.locations.map((place) => words(place.city, place.country)) : [job.location ?? ""],
          countries: countries.length ? countries : undefined,
          mode: job.hybrid ? "hybrid" : job.remote ? "remote" : null, posted: iso(job.published_at),
          ad: [job.description, job.requirements].filter(Boolean).join(""),
        };
      });
    },
  },
  {
    id: "personio",
    name: "Personio",
    match: bySubdomain(/^([\w-]+)\.jobs\.personio\.(?:de|com)$/, /^\/job\/(\d+)/),
    async read(net, slug) {
      const feed = await xml(net, `https://${slug}.jobs.personio.de/xml`, "workzag-jobs");
      return all(feed, "position").map((position) => {
        // The descriptions hold their own <name> elements.
        const job = position.replace(/<jobDescriptions>[\s\S]*?<\/jobDescriptions>/, "");
        const id = first(job, "id");
        return {
          id, title: first(job, "name"), url: `https://${slug}.jobs.personio.de/job/${id}`,
          places: all(job, "office").map((office) => office.trim()), posted: iso(first(job, "createdAt")),
          ad: all(position, "jobDescription").map((part) => `<p>${first(part, "name")}</p>${first(part, "value")}`).join(""),
        };
      });
    },
  },
  {
    id: "teamtailor",
    name: "Teamtailor",
    match: bySubdomain(/^([\w-]+)\.teamtailor\.com$/, /^\/jobs\/(\d+)/),
    async read(net, slug) {
      const feed = await xml(net, `https://${slug}.teamtailor.com/jobs.rss`, "rss");
      return all(feed, "item").map((item) => {
        const url = first(item, "link");
        return {
          id: first(item, "guid") || url, title: first(item, "title"), url,
          places: all(item, "tt:location").map((place) => words(first(place, "tt:city") || first(place, "tt:name"), first(place, "tt:country"))),
          mode: modeNamed(first(item, "remoteStatus")), posted: iso(first(item, "pubDate")), ad: first(item, "description"),
        };
      });
    },
  },
  {
    id: "manatal",
    name: "Manatal",
    match: byPath(/^(www\.)?careers-page\.com$/, /\/job\/(\w+)/),
    async read(net, slug) {
      type Posting = { hash: string; position_name: string; city?: string; state?: string; country?: string; location_display?: string; is_remote?: boolean | null; description?: string };
      const found: Listing = [];
      for (let page = 1; page <= 100; page++) {
        // Without a size a page holds 10 jobs; 100 is the most it gives.
        const answer = await json<{ results: unknown; next: unknown }>(net, `https://api.manatal.com/open/v3/career-page/${slug}/jobs/?page=${page}&page_size=100`);
        found.push(...list<Posting>(answer.results).map((job) => ({
          id: job.hash, title: job.position_name, url: `https://www.careers-page.com/${slug}/job/${job.hash}`,
          places: [job.location_display || words(job.city, job.state, job.country)],
          countries: job.country ? [job.country] : undefined, mode: job.is_remote ? ("remote" as const) : null, ad: job.description,
        })));
        if (!answer.next) return found;
      }
      found.partial = true;
      return found;
    },
  },
];

export const SYSTEMS: System[] = [...FEED_SYSTEMS, ...PAGE_SYSTEMS];

export const system = (id: string) => SYSTEMS.find((one) => one.id === id);

/** The employer system an address belongs to. */
export function detect(address: string): { system: string; slug: string; job?: string } | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  for (const one of SYSTEMS) {
    const found = one.match(url);
    if (found) return { system: one.id, ...found };
  }
  return null;
}

/**
 * What an address may be when nothing in it says so: the systems that serve job pages from the
 * employer's own host, to be told apart by asking.
 */
export function guess(address: string): { system: string; slug: string }[] {
  try {
    return guesses(new URL(address));
  } catch {
    return [];
  }
}
