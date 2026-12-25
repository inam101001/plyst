// The employer systems that publish a feed of an employer's open jobs.
import type { Raw } from "./job.ts";
import type { Ask, Net, Reply } from "./net.ts";
import type { Mode } from "./places.ts";
import { all, first } from "./xml.ts";

export class FeedError extends Error {
  readonly status: number;
  constructor(status: number, message = `answered ${status}`) {
    super(message);
    this.status = status;
  }
}

const UNREADABLE = "sent an answer plyst cannot read";

function parse<T>(reply: Reply): T {
  if (reply.status !== 200) throw new FeedError(reply.status);
  try {
    return JSON.parse(reply.body) as T;
  } catch {
    throw new FeedError(reply.status, UNREADABLE);
  }
}

export const json = async <T>(net: Net, url: string, ask?: Ask): Promise<T> => parse<T>(await net.get(url, ask));

async function xml(net: Net, url: string, root: string): Promise<string> {
  const reply = await net.get(url);
  if (reply.status !== 200) throw new FeedError(reply.status);
  // A redirect to a web page answers 200 as well, and must not read as "no jobs".
  if (!reply.body.includes(`<${root}`)) throw new FeedError(reply.status, UNREADABLE);
  return reply.body;
}

export function list<T>(value: unknown): T[] {
  if (!Array.isArray(value)) throw new FeedError(200, UNREADABLE);
  return value as T[];
}

const words = (...parts: unknown[]) => parts.filter((part): part is string => typeof part === "string" && part !== "").join(", ");
const MODES: Record<string, Mode> = { remote: "remote", fully: "remote", hybrid: "hybrid", temporary: "hybrid", onsite: "onsite", "on-site": "onsite", none: "onsite" };
const modeNamed = (value: unknown) => (typeof value === "string" ? (MODES[value.toLowerCase()] ?? null) : null);
const iso = (value: string | number | undefined) => {
  const date = new Date(value ?? NaN);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
};

export type System = {
  id: string;
  name: string;
  /** The employer's own feed, which lists every open job; `unlisted` adds those it holds but does not list. */
  read(net: Net, slug: string, unlisted?: boolean): Promise<Raw[]>;
  /** The employer, and the job if the address is one job's, when the address belongs to this system. */
  match(url: URL): { slug: string; job?: string } | null;
};

const SLUG = /^[\w.%-]+$/;
/** Matches `host/slug[/path/job]`. */
const byPath = (hosts: RegExp, jobAt: RegExp) => (url: URL) => {
  if (!hosts.test(url.hostname)) return null;
  const slug = url.pathname.split("/")[1];
  if (!slug || !SLUG.test(slug)) return null;
  return { slug, job: jobAt.exec(url.pathname)?.[1] };
};
/** Matches `slug.host[/path/job]`. */
const bySubdomain = (domain: RegExp, jobAt: RegExp) => (url: URL) => {
  const slug = domain.exec(url.hostname)?.[1];
  if (!slug || ["www", "api", "apply", "jobs"].includes(slug)) return null;
  return { slug, job: jobAt.exec(url.pathname)?.[1] };
};

const greenhouseByPath = byPath(/^(job-boards|boards)(\.eu)?\.greenhouse\.io$/, /\/jobs\/(\d+)/);
const workableByPath = byPath(/^apply\.workable\.com$/, /\/j\/(\w+)/);
const workableBySubdomain = bySubdomain(/^([\w-]+)\.workable\.com$/, /\/jobs\/(\w+)/);

export const SYSTEMS: System[] = [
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
  },
  {
    id: "lever",
    name: "Lever",
    match: byPath(/^jobs(\.eu)?\.lever\.co$/, /^\/[^/]+\/([\w-]{36})/),
    async read(net, slug) {
      type Posting = { id: string; text: string; hostedUrl: string; country?: string; workplaceType?: string; createdAt?: number; categories?: { location?: string; allLocations?: string[] } };
      let reply = await net.get(`https://api.lever.co/v0/postings/${slug}?mode=json`);
      // Employers who keep their data in Europe answer on the European address.
      if (reply.status === 404) reply = await net.get(`https://api.eu.lever.co/v0/postings/${slug}?mode=json`);
      return list<Posting>(parse(reply)).map((job) => {
        const places = job.categories?.allLocations ?? [job.categories?.location ?? ""];
        return {
          id: job.id, title: job.text, url: job.hostedUrl, places,
          countries: job.country && places.length < 2 ? [job.country] : undefined,
          mode: modeNamed(job.workplaceType), posted: iso(job.createdAt),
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
        id: string; title: string; jobUrl: string; location?: string; isListed?: boolean; isRemote?: boolean; workplaceType?: string; publishedAt?: string; address?: Address;
        secondaryLocations?: { location?: string; address?: Address }[];
      };
      const { jobs } = await json<{ jobs: unknown }>(net, `https://api.ashbyhq.com/posting-api/job-board/${slug}`);
      return list<Posting>(jobs).filter((job) => unlisted || job.isListed !== false).map((job) => {
        const every = [job, ...(job.secondaryLocations ?? [])];
        const countries = every.map((one) => one.address?.postalAddress?.addressCountry ?? "").filter(Boolean);
        return {
          id: job.id, title: job.title, url: job.jobUrl, places: every.map((one) => one.location ?? "").filter(Boolean),
          countries: countries.length ? countries : undefined,
          mode: modeNamed(job.workplaceType) ?? (job.isRemote ? "remote" : null), posted: iso(job.publishedAt),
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
  },
  {
    id: "recruitee",
    name: "Recruitee",
    match: bySubdomain(/^([\w-]+)\.recruitee\.com$/, /^\/o\/([\w-]+)/),
    async read(net, slug) {
      type Offer = {
        id: number; title: string; careers_url: string; location?: string; remote?: boolean; hybrid?: boolean; published_at?: string; company_name?: string;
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
          mode: modeNamed(first(item, "remoteStatus")), posted: iso(first(item, "pubDate")),
        };
      });
    },
  },
  {
    id: "manatal",
    name: "Manatal",
    match: byPath(/^(www\.)?careers-page\.com$/, /\/job\/(\w+)/),
    async read(net, slug) {
      type Posting = { hash: string; position_name: string; city?: string; state?: string; country?: string; location_display?: string; is_remote?: boolean | null };
      const found: Raw[] = [];
      for (let page = 1; page <= 40; page++) {
        const answer = await json<{ results: unknown; next: unknown }>(net, `https://api.manatal.com/open/v3/career-page/${slug}/jobs/?page=${page}`);
        found.push(...list<Posting>(answer.results).map((job) => ({
          id: job.hash, title: job.position_name, url: `https://www.careers-page.com/${slug}/job/${job.hash}`,
          places: [job.location_display || words(job.city, job.state, job.country)],
          countries: job.country ? [job.country] : undefined, mode: job.is_remote ? ("remote" as const) : null,
        })));
        if (!answer.next) return found;
      }
      // Reading part of a list would mark the rest as gone.
      throw new FeedError(200, "has more jobs than plyst reads");
    },
  },
];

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
