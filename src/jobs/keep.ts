// What keeping a found job or a pasted link as an application needs: the words of the ad, and whether
// it is an application already.
import type { Store } from "../data/store.ts";
import { description } from "./link.ts";
import type { Net } from "./net.ts";
import { plain } from "./places.ts";
import { SERVICES } from "./public.ts";
import { allowed } from "./robots.ts";
import { detect, system } from "./systems.ts";
import { plainText } from "./xml.ts";

export type Ad = {
  url: string;
  /** Where plyst found it, as the saved ads name it: "system/slug", or a service's question. */
  origin?: string;
  id?: string;
};

/** The system and employer, or the service, an ad came from. */
function source(ad: Ad) {
  const [first, ...rest] = ad.origin?.split("/") ?? [];
  if (first && system(first)) return { feed: system(first)!, slug: rest.join("/"), id: ad.id };
  const found = detect(ad.url);
  return found ? { feed: system(found.system)!, slug: found.slug, id: found.job ?? ad.id } : null;
}

async function fromSource(net: Net, ad: Ad): Promise<string | null> {
  const service = SERVICES.find((one) => ad.origin === one.id || ad.origin?.startsWith(`${one.id}|`));
  if (service?.ad && ad.id) return service.ad(net, ad.id);
  // Job Bank and stellenonline.de are read through one answer alone, which carries no words of the ad.
  if (service?.wordless) return null;
  const from = source(ad);
  if (from?.feed.ad && from.id) return from.feed.ad(net, from.slug, { id: from.id, url: ad.url });
  if (from && !from.feed.adInPage) {
    const jobs = await from.feed.read(net, from.slug, true);
    const found = jobs.find((job) => job.url === ad.url || job.id === from.id)?.ad;
    if (found) return found;
  }
  // Most job pages describe the job for search engines.
  const reply = await allowed(net, ad.url);
  return reply.status === 200 ? description(reply.body) : null;
}

/** The words of the ad as text, or "" when they cannot be had: the job is kept either way. */
export async function adText(net: Net, ad: Ad): Promise<string> {
  try {
    return plainText((await fromSource(net, ad)) ?? "");
  } catch {
    return "";
  }
}

export type Named = { company: string; title: string; place: string; link: string };

// A Phenom site shows one ad under each of its regions and languages, as /us/en/job/7 and /global/en/job/7.
const address = (link: string) => link.trim().replace(/\/+$/, "").toLowerCase().replace(/^(https:\/\/[^/]+)\/[a-z]+\/[a-z]{2}(?=\/job\/)/, "$1");
const said = (value: string) => plain(value).replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

/** The same ad: the same address, or one employer's same title in the same place. */
export const sameAd = (one: Named, other: Named) =>
  (one.link !== "" && address(one.link) === address(other.link)) ||
  (said(one.company) === said(other.company) && said(one.title) === said(other.title) && said(one.place) === said(other.place));

/** The person's applications, as far as telling an ad among them needs. */
export const appliedIn = (store: Store): Named[] => store.list("job", "ad").filter((one) => one.fields.binned !== true).map(({ fields }) => ({
  company: String(fields.company ?? ""), title: String(fields.title ?? ""), place: String(fields.place ?? ""), link: String(fields.link ?? ""),
}));

/** Whether an ad is an application already; `also` are the other addresses of the same ad. */
export const isKept = (ad: Named & { also?: string[] }, applied: Named[]) =>
  [ad.link, ...(ad.also ?? [])].some((link) => applied.some((one) => sameAd({ ...ad, link }, one)));
