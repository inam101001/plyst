// A link the person pasted. plyst reads it once, unless it leads to a board it never reads.
import { BlockedError, isBlocked, type Net } from "./net.ts";
import { detect, FeedError, system } from "./systems.ts";
import { text, withLines } from "./xml.ts";

export type Pasted = {
  url: string;
  title: string | null;
  company: string | null;
  place: string | null;
  /** The page is gone. */
  closed: boolean;
  /** plyst keeps the link and leaves the page unread. */
  unread: boolean;
};

// A whole part of the address, so that job 1 is not job 12. Teamtailor writes the title after the number.
const names = (address: string, job: string) =>
  address.split(/[/?#=&]/).some((part) => part === job || (/^\d+$/.test(job) && part.startsWith(`${job}-`)));

export function webAddress(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("notAnAddress");
  }
  if (url.protocol !== "https:") throw new Error("notAnAddress");
  return url.href;
}

type Posting = {
  "@type"?: unknown;
  "@graph"?: unknown;
  title?: unknown;
  description?: unknown;
  responsibilities?: unknown;
  qualifications?: unknown;
  skills?: unknown;
  experienceRequirements?: unknown;
  hiringOrganization?: { name?: unknown };
  jobLocation?: unknown;
};

/** The job a page describes for search engines, when it does. */
function posting(page: string): Posting | undefined {
  for (const found of page.matchAll(/<script[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown;
    try {
      data = JSON.parse(found[1]!);
    } catch {
      continue;
    }
    const nodes = [data].flat().flatMap((node) => [node, ...[(node as Posting | null)?.["@graph"] ?? []].flat()]) as Posting[];
    const job = nodes.find((node) => [node?.["@type"]].flat().includes("JobPosting"));
    if (job) return job;
  }
  return undefined;
}

/** The words of the job a page describes for search engines, as HTML, when it does. */
export function description(page: string): string | null {
  const job = posting(page);
  let words = "";
  // Some pages put what is asked, such as the languages, beside the description and not in it.
  for (const part of [job?.description, job?.responsibilities, job?.qualifications, job?.skills, job?.experienceRequirements]) {
    if (typeof part !== "string") continue;
    // Some pages write the HTML itself as entities.
    const html = withLines(part.includes("<") ? part : text(part));
    if (!words.includes(html)) words += words ? `<br>${html}` : html;
  }
  return words || null;
}

const string = (value: unknown) => (typeof value === "string" && value.trim() ? text(value) : null);

export async function readLink(net: Net, address: string): Promise<Pasted> {
  const url = webAddress(address);
  const link: Pasted = { url, title: null, company: null, place: null, closed: false, unread: false };
  if (isBlocked(url)) return { ...link, unread: true };
  const feed = detect(url);
  if (feed?.job) {
    try {
      // A link can lead to an ad its employer left off the list, so the whole feed is looked through.
      const jobs = await system(feed.system)!.read(net, feed.slug, true);
      const job = jobs.find((one) => one.id === feed.job || names(one.url, feed.job!));
      // A list read only in part cannot say that an ad is gone, so the ad's own page is asked.
      if (!job && !jobs.partial) return { ...link, closed: true };
      if (job) return { ...link, title: job.title.trim(), company: job.company ?? feed.slug, place: job.places.join("; ") || null };
    } catch (error) {
      if (!(error instanceof FeedError)) throw error;
      if (error.status === 410) return { ...link, closed: true };
      // The employer's feed is closed to us or has moved; the page itself may still answer.
    }
  }
  let reply;
  try {
    reply = await net.get(url);
  } catch (error) {
    // A short link can lead on to a board plyst never reads.
    if (error instanceof BlockedError) return { ...link, unread: true };
    throw error;
  }
  if (reply.status === 404 || reply.status === 410) return { ...link, closed: true };
  if (reply.status !== 200) return { ...link, unread: true };
  const job = posting(reply.body);
  const places = [job?.jobLocation].flat() as ({ address?: { addressLocality?: unknown; addressCountry?: unknown } } | undefined)[];
  return {
    ...link,
    title: string(job?.title) ?? string(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(reply.body)?.[1]),
    company: string(job?.hiringOrganization?.name),
    place: places.flatMap((one) => [string(one?.address?.addressLocality), string(one?.address?.addressCountry)]).filter(Boolean).join(", ") || null,
  };
}
