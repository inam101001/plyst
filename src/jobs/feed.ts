// What every reader of an employer's jobs shares.
import type { Raw } from "./job.ts";
import type { Ask, Net, Reply } from "./net.ts";
import type { Mode } from "./places.ts";

export class FeedError extends Error {
  readonly status: number;
  constructor(status: number, message = `answered ${status}`) {
    super(message);
    this.status = status;
  }
}

export const UNREADABLE = "sent an answer plyst cannot read";

export function parse<T>(reply: Reply): T {
  if (reply.status !== 200) throw new FeedError(reply.status);
  try {
    return JSON.parse(reply.body) as T;
  } catch {
    throw new FeedError(reply.status, UNREADABLE);
  }
}

export const json = async <T>(net: Net, url: string, ask?: Ask): Promise<T> => parse<T>(await net.get(url, ask));

export function list<T>(value: unknown): T[] {
  if (!Array.isArray(value)) throw new FeedError(200, UNREADABLE);
  return value as T[];
}

export const words = (...parts: unknown[]) => parts.filter((part): part is string => typeof part === "string" && part !== "").join(", ");
const MODES: Record<string, Mode> = {
  remote: "remote", fully: "remote", fully_remote: "remote", hybrid: "hybrid", temporary: "hybrid",
  onsite: "onsite", "on-site": "onsite", "on site": "onsite", none: "onsite",
};
export const modeNamed = (value: unknown) => (typeof value === "string" ? (MODES[value.toLowerCase()] ?? null) : null);
export const iso = (value: string | number | undefined) => {
  const date = new Date(value ?? NaN);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
};

/** `partial` marks a list that was not read to its end, so what it lacks is not known to be gone. */
export type Listing = Raw[] & { partial?: boolean };

export type System = {
  id: string;
  name: string;
  /** The employer's own list of open jobs; `unlisted` adds those it holds but does not list. */
  read(net: Net, slug: string, unlisted?: boolean): Promise<Listing>;
  /** The words of one ad, for a system whose list does not carry them. */
  ad?(net: Net, slug: string, job: { id: string; url: string }): Promise<string | null>;
  /** Every ad's words at once, by its id, where that is one request. */
  ads?(net: Net, slug: string): Promise<Map<string, string>>;
  /** The employer, and the job if the address is one job's, when the address belongs to this system. */
  match(url: URL): { slug: string; job?: string } | null;
  /** The list is long to read and carries no words of an ad, so those come from the ad's page. */
  adInPage?: boolean;
  /** Employers of this system are only followed, never listed in the country files. */
  followedOnly?: boolean;
};

export const SLUG = /^[\w.%-]+$/;
/** Matches `host/slug[/path/job]`. */
export const byPath = (hosts: RegExp, jobAt: RegExp) => (url: URL) => {
  if (!hosts.test(url.hostname)) return null;
  const slug = url.pathname.split("/")[1];
  if (!slug || !SLUG.test(slug)) return null;
  return { slug, job: jobAt.exec(url.pathname)?.[1] };
};
/** Matches `slug.host[/path/job]`. */
export const bySubdomain = (domain: RegExp, jobAt: RegExp) => (url: URL) => {
  const slug = domain.exec(url.hostname)?.[1];
  if (!slug || ["www", "api", "apply", "jobs"].includes(slug)) return null;
  return { slug, job: jobAt.exec(url.pathname)?.[1] };
};
