// Employer systems without a documented open feed, read from what their job pages load. Each host's
// robots file is asked first.
import { bySubdomain, FeedError, iso, list, type Listing, modeNamed, parse, SLUG, type System, UNREADABLE, words } from "./feed.ts";
import type { Raw } from "./job.ts";
import type { Ask, Net } from "./net.ts";
import { allowed } from "./robots.ts";
import { all, first, text } from "./xml.ts";

async function page(net: Net, url: string, ask?: Ask): Promise<string> {
  const reply = await allowed(net, url, ask);
  if (reply.status !== 200) throw new FeedError(reply.status);
  return reply.body;
}
const data = async <T>(net: Net, url: string, ask?: Ask): Promise<T> => parse<T>(await allowed(net, url, ask));
const posting = (body: unknown): Ask => ({ method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) });

const unreadable = () => new FeedError(200, UNREADABLE);

/** The JSON value a page's script assigns after these words. */
export function assigned<T>(source: string, marker: RegExp): T {
  const found = marker.exec(source);
  if (!found) throw unreadable();
  const start = found.index + found[0].length;
  let depth = 0;
  let inString = false;
  for (let at = start; at < source.length; at++) {
    const char = source[at]!;
    if (inString) {
      if (char === "\\") at++;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === "{" || char === "[") depth++;
    else if (char === "}" || char === "]") {
      if (--depth > 0) continue;
      try {
        return JSON.parse(source.slice(start, at + 1)) as T;
      } catch {
        break;
      }
    }
  }
  throw unreadable();
}

/** The inside of the element of this class, up to its own closing tag. */
function inside(html: string, name: string): string | null {
  const open = new RegExp(`<div class="${name}"[^>]*>`).exec(html);
  if (!open) return null;
  const start = open.index + open[0].length;
  let depth = 1;
  for (const tag of html.slice(start).matchAll(/<div\b|<\/div>/g)) {
    depth += tag[0] === "</div>" ? -1 : 1;
    if (!depth) return html.slice(start, start + tag.index);
  }
  return null;
}

/** A job's own page, only where it lies on the employer's host: the address came from outside. */
const own = async (net: Net, host: string, url: string) => (url.startsWith(`https://${host}/`) ? page(net, url) : null);

const nextData = <T>(body: string) => assigned<{ props?: { pageProps?: T } }>(body, /<script id="__NEXT_DATA__"[^>]*>/).props?.pageProps;

// A long list is read this many pages deep; the rest stays unread and nothing is called gone.
const MOST_PAGES = 30;

// Part of a slug that names a host or a site, so that nothing else can be slipped into an address.
const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const PART = /^[\w-]+$/;
function parts(slug: string, ...shapes: RegExp[]): string[] {
  const found = decodeURIComponent(slug).split("/");
  if (found.length !== shapes.length || !found.every((part, at) => shapes[at]!.test(part))) throw new FeedError(404);
  return found;
}
const joined = (...found: string[]) => found.join("%2F");

/** SAP SuccessFactors career sites publish their open jobs as one feed, on the employer's own address. */
const successfactors: System = {
  id: "successfactors",
  name: "SuccessFactors",
  match: () => null, // The address is the employer's own, so it cannot be told by looking.
  async read(net, slug) {
    const [host] = parts(slug, HOST) as [string];
    const feed = await page(net, `https://${host}/sitemal.xml`, { timeoutMs: 120_000 });
    if (!feed.includes("<rss")) throw unreadable();
    return all(feed, "item").map((item) => {
      const place = first(item, "g:location");
      const country = /(?:^|, )([A-Z]{2})$/.exec(place)?.[1];
      return {
        id: first(item, "g:id") || first(item, "guid"),
        // The title ends with the place the location field holds too.
        title: first(item, "title").replace(/\s*\([^()]*\b[A-Z]{2}\)$/, ""),
        url: first(item, "link"), company: first(item, "g:employer") || undefined,
        places: [place], countries: country ? [country] : undefined, ad: first(item, "description"),
      };
    });
  },
};

/** What a Phenom page says of its site. */
const phenomApp = (body: string) => assigned<{ baseUrl?: string; locale?: string }>(body, /var phApp\s*=\s*phApp\s*\|\|\s*/);

/** Where a Phenom page says its site is, when that is elsewhere on the same host. */
function movedTo(body: string, site: string): string | null {
  const found = phenomApp(body).baseUrl?.replace(/\/$/, "");
  const [, , host] = site.split("/");
  return found && found !== site && new RegExp(`^https://${host!.replaceAll(".", "\\.")}/[\\w-]+/[\\w-]+$`, "i").test(found) ? found : null;
}

// The most jobs a Phenom site gives in one answer, whatever size is asked for.
const PHENOM_SIZE = 500;
// It gives none in an answer that would reach its 10,000th job.
const PHENOM_DEPTH = 9_500;

const phenom: System = {
  id: "phenom",
  name: "Phenom",
  adInPage: true,
  match: () => null,
  async read(net, slug) {
    const [host, country, language] = parts(slug, HOST, PART, PART) as [string, string, string];
    let site = `https://${host}/${country}/${language}`;
    type Posting = {
      jobId?: string; jobSeqNo?: string; title: string; city?: string; state?: string; country?: string; location?: string; multi_location?: string[];
      postedDate?: string; remote?: string; workplaceType?: string; descriptionTeaser?: string;
    };
    type Answer = { totalHits?: number; data?: { jobs?: unknown } };
    const search = async () => {
      const body = await page(net, `${site}/search-results?from=0&s=1`);
      return { body, answer: assigned<{ eagerLoadRefineSearch?: Answer }>(body, /phApp\.ddo\s*=\s*/).eagerLoadRefineSearch };
    };
    let { body, answer } = await search();
    // A site that no longer searches under this country and language answers with its home page,
    // which says where it does.
    const moved = answer ? null : movedTo(body, site);
    if (moved) {
      site = moved;
      ({ body, answer } = await search());
    }
    if (!answer) throw unreadable();
    // The page holds ten jobs at most, and on some sites, such as www.jobs-ups.com, it counts only those
    // near the person who asks, or none. It asks for all this way. The list is not narrowed to the
    // countries searched: sites name them in their own language, and some jobs name none.
    const lang = phenomApp(body).locale;
    const jobs: Posting[] = [];
    let total = 0;
    for (let from = 0; !from || from < Math.min(total, PHENOM_DEPTH); from += PHENOM_SIZE) {
      const { refineSearch } = await data<{ refineSearch?: Answer }>(net, `https://${host}/widgets`, posting({
        ddoKey: "refineSearch", lang, from, size: PHENOM_SIZE, jobs: true,
        // In the site's own order the jobs change places between two requests, so that some come
        // twice and others not at all.
        sort: { order: "desc", field: "postedDate" },
      }));
      total = Math.max(total, refineSearch?.totalHits ?? 0);
      // An answer that counts no job names none, as past the end of a list that has just become shorter.
      jobs.push(...list<Posting>(refineSearch?.data?.jobs ?? (refineSearch?.totalHits === 0 ? [] : undefined)));
    }
    const found = new Map(jobs.filter((job) => job.jobId).map((job): [string, Raw] => {
      const id = String(job.jobId);
      const several = (job.multi_location?.length ?? 0) > 1;
      return [id, {
        id, title: job.title, url: `${site}/job/${encodeURIComponent(id)}`,
        places: several ? job.multi_location! : [job.location || words(job.city, job.state, job.country)],
        countries: job.country && !several ? [job.country] : undefined,
        mode: modeNamed(job.workplaceType ?? job.remote), posted: iso(job.postedDate),
      }];
    }));
    const listing: Listing = [...found.values()];
    // Two ads can share the number their address is made of; this one is each ad's own.
    if (new Set(jobs.map((job) => job.jobSeqNo ?? job.jobId)).size < total) listing.partial = true;
    return listing;
  },
};

const gupy: System = {
  id: "gupy",
  name: "Gupy",
  match: bySubdomain(/^([\w-]+)\.gupy\.io$/, /^\/jobs?\/(\d+)/),
  async read(net, slug) {
    type Posting = { id: number; title: string; workplace?: { workplaceType?: string; address?: { city?: string; state?: string; country?: string } } };
    const [name] = parts(slug, PART) as [string];
    const body = await page(net, `https://${name}.gupy.io/`);
    const props = nextData<{ jobs?: unknown; careerPage?: { name?: string } }>(body);
    return list<Posting>(props?.jobs).map((job) => {
      const at = job.workplace?.address;
      return {
        id: String(job.id), title: job.title, url: `https://${name}.gupy.io/jobs/${job.id}`, company: props?.careerPage?.name,
        places: [words(at?.city, at?.state, at?.country)], countries: at?.country ? [at.country] : undefined,
        mode: modeNamed(job.workplace?.workplaceType),
      };
    });
  },
  async ad(net, slug, job) {
    const [name] = parts(slug, PART) as [string];
    const body = await own(net, `${name}.gupy.io`, job.url);
    if (!body) return null;
    const posting = nextData<{ job?: Record<string, unknown> }>(body)?.job;
    const said = ["description", "responsibilities", "prerequisites", "relevantExperiences"].map((field) => posting?.[field]);
    return said.filter((part) => typeof part === "string").join("<br>") || null;
  },
};

const ESCAPES: Record<string, string> = { b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
/** The value of a script's quoted string. */
const unescaped = (quoted: string) =>
  quoted.replace(/\\(?:x([0-9a-f]{2})|u([0-9a-f]{4})|([\s\S]))/gi, (_, byte: string, unit: string, char: string) =>
    char === undefined ? String.fromCharCode(parseInt(byte ?? unit, 16)) : (ESCAPES[char] ?? char));

const ZOHO = /^[\w-]+\.zohorecruit\.(com|eu|in|jp|sa|ca|com\.au)$/i;
const zoho: System = {
  id: "zoho",
  name: "Zoho Recruit",
  match: (url) => {
    if (!ZOHO.test(url.hostname)) return null;
    const [, jobs, site, job] = url.pathname.split("/");
    if (jobs !== "jobs" || !site || !PART.test(site)) return { slug: url.hostname };
    return { slug: site === "Careers" ? url.hostname : joined(url.hostname, site), job: /^\d+$/.test(job ?? "") ? job : undefined };
  },
  async read(net, slug) {
    const [host, site] = parts(slug.includes("%2F") ? slug : joined(slug, "Careers"), ZOHO, PART) as [string, string];
    type Posting = { id: string; Posting_Title?: string; Job_Opening_Name?: string; City?: string; State?: string; Country?: string; Remote_Job?: boolean; Publish?: boolean; Job_Description?: string };
    const body = await page(net, `https://${host}/jobs/${site}`);
    // The page carries its jobs as JSON in a hidden field.
    const field = /<input\b[^>]*\bid="jobs"[^>]*>/.exec(body) ?? /<input\b[^>]*\bvalue="[^"]*"[^>]*\bid="jobs"/.exec(body);
    const value = field && /\bvalue="([^"]*)"/.exec(field[0])?.[1];
    if (value === null || value === undefined) throw unreadable();
    return list<Posting>(assigned(text(value), /^/)).filter((job) => job.Publish !== false).map((job) => ({
      id: String(job.id), title: job.Posting_Title || job.Job_Opening_Name || "", url: `https://${host}/jobs/${site}/${job.id}`,
      places: [words(job.City, job.State, job.Country)], mode: job.Remote_Job ? ("remote" as const) : null, ad: job.Job_Description,
    }));
  },
  // A job's own page assigns it as an escaped string, and says more than the list does.
  async ad(net, slug, job) {
    const [host] = parts(slug.includes("%2F") ? slug : joined(slug, "Careers"), ZOHO, PART) as [string, string];
    const body = await own(net, host, job.url);
    const script = body && /var jobs = JSON\.parse\('((?:\\.|[^'\\])*)'\)/.exec(body);
    if (!script) return null;
    const found = list<{ id?: string; Job_Description?: string }>(assigned(unescaped(script[1]!), /^/));
    return (found.find((one) => String(one.id) === job.id) ?? found[0])?.Job_Description ?? null;
  },
};

const bamboohr: System = {
  id: "bamboohr",
  name: "BambooHR",
  match: bySubdomain(/^([\w-]+)\.bamboohr\.com$/, /^\/careers\/(\d+)/),
  async read(net, slug) {
    type Posting = {
      id: string | number; jobOpeningName: string; isRemote?: boolean | null; locationType?: string;
      location?: { city?: string | null; state?: string | null }; atsLocation?: { city?: string | null; state?: string | null; country?: string | null };
    };
    const [name] = parts(slug, PART) as [string];
    const reply = await allowed(net, `https://${name}.bamboohr.com/careers/list`);
    // A board that is closed leads to BambooHR's own site, or to the employer's sign-in page.
    if (/^https:\/\/(www\.bamboohr\.com\/|[\w-]+\.bamboohr\.com\/login\.php)/i.test(reply.url ?? "")) throw new FeedError(410);
    const { result } = parse<{ result: unknown }>(reply);
    return list<Posting>(result).map((job) => {
      const at = job.atsLocation?.country ? job.atsLocation : job.location;
      const country = job.atsLocation?.country;
      return {
        id: String(job.id), title: job.jobOpeningName.trim(), url: `https://${name}.bamboohr.com/careers/${job.id}`,
        places: [words(at?.city, at?.state, country)], countries: country ? [country] : undefined,
        // BambooHR's codes: 1 is remote and 2 is hybrid.
        mode: job.isRemote || job.locationType === "1" ? ("remote" as const) : job.locationType === "2" ? ("hybrid" as const) : null,
      };
    });
  },
  async ad(net, slug, job) {
    const [name] = parts(slug, PART) as [string];
    const { result } = await data<{ result?: { jobOpening?: { description?: string } } }>(net, `https://${name}.bamboohr.com/careers/${encodeURIComponent(job.id)}/detail`);
    return result?.jobOpening?.description ?? null;
  },
};

const breezy: System = {
  id: "breezy",
  name: "Breezy",
  match: bySubdomain(/^([\w-]+)\.breezy\.hr$/, /^\/p\/([a-z0-9]+)/),
  async read(net, slug) {
    type Place = { city?: string; state?: { name?: string }; country?: { id?: string; name?: string }; is_remote?: boolean; name?: string };
    type Posting = { id: string; name: string; url: string; published_date?: string; location?: Place; locations?: Place[]; company?: { name?: string } };
    const [name] = parts(slug, PART) as [string];
    return list<Posting>(await data(net, `https://${name}.breezy.hr/json`)).map((job) => {
      const places = job.locations?.length ? job.locations : job.location ? [job.location] : [];
      const countries = places.flatMap((place) => (place.country?.id ? [place.country.id] : []));
      return {
        id: job.id, title: job.name, url: job.url, company: job.company?.name,
        places: places.map((place) => words(place.city, place.state?.name, place.country?.name) || place.name || ""),
        countries: countries.length ? countries : undefined,
        mode: job.location?.is_remote ? ("remote" as const) : null, posted: iso(job.published_date),
      };
    });
  },
  async ad(net, slug, job) {
    const [name] = parts(slug, PART) as [string];
    const body = await own(net, `${name}.breezy.hr`, job.url);
    return body && inside(body, "description");
  },
};

const jazzhr: System = {
  id: "jazzhr",
  name: "JazzHR",
  match: bySubdomain(/^([\w-]+)\.applytojob\.com$/, /^\/apply\/(?:jobs\/details\/)?(\w{6,})/),
  async read(net, slug) {
    const [name] = parts(slug, PART) as [string];
    const body = await page(net, `https://${name}.applytojob.com/apply/jobs`);
    // Every board names JazzHR's own classes, also one without a job.
    if (!body.includes("resumator")) throw unreadable();
    return [...body.matchAll(/<tr id="row_job_[\s\S]*?<\/tr>/g)].flatMap(([row]) => {
      const link = /<a class="job_title_link" href="\/apply\/jobs\/details\/(\w+)[^"]*">([\s\S]*?)<\/a>/.exec(row);
      if (!link) return [];
      const place = all(row, "td")[1] ?? "";
      return [{ id: link[1]!, title: text(link[2]!), url: `https://${name}.applytojob.com/apply/jobs/details/${link[1]}`, places: [text(place.replace(/<[^>]*>/g, " "))] }];
    });
  },
  async ad(net, slug, job) {
    const [name] = parts(slug, PART) as [string];
    const body = await own(net, `${name}.applytojob.com`, job.url);
    return body && inside(body, "job_description");
  },
};

const pinpoint: System = {
  id: "pinpoint",
  name: "Pinpoint",
  match: bySubdomain(/^([\w-]+)\.pinpointhq\.com$/, /\/postings\/([\w-]+)/),
  async read(net, slug) {
    type Posting = {
      id: string; title: string; url: string; workplace_type?: string; location?: { city?: string; province?: string; name?: string };
      description?: string; key_responsibilities?: string; skills_knowledge_expertise?: string; benefits?: string;
    };
    const [name] = parts(slug, PART) as [string];
    const { data: postings } = await data<{ data: unknown }>(net, `https://${name}.pinpointhq.com/postings.json`);
    return list<Posting>(postings).map((job) => ({
      id: String(job.id), title: job.title, url: job.url,
      places: [words(job.location?.city, job.location?.province) || job.location?.name || ""], mode: modeNamed(job.workplace_type),
      ad: [job.description, job.key_responsibilities, job.skills_knowledge_expertise, job.benefits].filter(Boolean).join("<br>"),
    }));
  },
};

const keka: System = {
  id: "keka",
  name: "Keka",
  match: bySubdomain(/^([\w-]+)\.keka\.com$/, /\/jobdetails\/(\d+)/),
  async read(net, slug) {
    type Posting = { id: number; title: string; description?: string; publishedOn?: string; jobLocations?: { name?: string; city?: string; state?: string; countryCode?: string; countryName?: string }[] };
    const [name] = parts(slug, PART) as [string];
    return list<Posting>(await data(net, `https://${name}.keka.com/careers/api/jobs/default/active`)).map((job) => {
      const places = job.jobLocations ?? [];
      const countries = places.flatMap((place) => (place.countryCode ? [place.countryCode] : []));
      return {
        id: String(job.id), title: job.title, url: `https://${name}.keka.com/careers/jobdetails/${job.id}`,
        places: places.map((place) => words(place.city || place.name, place.state, place.countryName)),
        countries: countries.length ? countries : undefined, posted: iso(job.publishedOn), ad: job.description,
      };
    });
  },
};

const beisen: System = {
  id: "beisen",
  name: "Beisen",
  match: (url) => {
    const found = bySubdomain(/^([\w-]+)\.zhiye\.com$/, /(?!)/)(url);
    const job = url.searchParams.get("jobAdId");
    return found && { slug: found.slug, job: job && PART.test(job) ? job : undefined };
  },
  async read(net, slug) {
    type Posting = { Id: string; JobAdName: string; LocNames?: string[]; PostDate?: string; Duty?: string; Require?: string };
    const [name] = parts(slug, PART) as [string];
    const found: Listing = [];
    for (let at = 0; at < MOST_PAGES; at++) {
      const answer = await data<{ Count?: number; Data?: unknown }>(net, `https://${name}.zhiye.com/api/Jobad/GetJobAdPageList`, posting({ PageIndex: at, PageSize: 100 }));
      const jobs = list<Posting>(answer.Data);
      found.push(...jobs.map((job) => ({
        id: job.Id, title: job.JobAdName, url: `https://${name}.zhiye.com/portal/detail?jobAdId=${encodeURIComponent(job.Id)}`,
        places: job.LocNames ?? [],
        // A date of year 1 stands for none.
        posted: job.PostDate?.startsWith("0001") ? undefined : iso(job.PostDate),
        ad: [job.Duty, job.Require].filter(Boolean).join("\n\n").replace(/\r?\n/g, "<br>"),
      })));
      if (!jobs.length || found.length >= (answer.Count ?? 0)) return found;
    }
    found.partial = true;
    return found;
  },
};

const comeet: System = {
  id: "comeet",
  name: "Comeet",
  match: (url) => {
    if (!/^(www\.)?comeet\.com$/.test(url.hostname)) return null;
    const [, jobs, company, uid, , job] = url.pathname.split("/");
    return jobs === "jobs" && company && uid && SLUG.test(company) && SLUG.test(uid) ? { slug: joined(company, uid), job: job || undefined } : null;
  },
  async read(net, slug) {
    type Posting = {
      uid: string; name: string; url_comeet_hosted_page?: string; url_active_page?: string; company_name?: string; workplace_type?: string; is_internal?: boolean;
      location?: { name?: string; city?: string; state?: string; country?: string; is_remote?: boolean };
      custom_fields?: { details?: { name?: string; value?: string }[] };
    };
    const [company, uid] = parts(slug, /^[\w-]+$/, /^[\w.]+$/) as [string, string];
    const body = await page(net, `https://www.comeet.com/jobs/${company}/${uid}`);
    return list<Posting>(assigned(body, /COMPANY_POSITIONS_DATA\s*=\s*/)).filter((job) => !job.is_internal).map((job) => ({
      id: job.uid, title: job.name, url: job.url_comeet_hosted_page || job.url_active_page || `https://www.comeet.com/jobs/${company}/${uid}`,
      company: job.company_name,
      places: [words(job.location?.city, job.location?.state) || job.location?.name || ""],
      countries: job.location?.country ? [job.location.country] : undefined,
      mode: job.location?.is_remote ? ("remote" as const) : modeNamed(job.workplace_type),
      ad: job.custom_fields?.details?.filter((one) => one.value).map((one) => `<p>${one.name ?? ""}</p>${one.value}`).join(""),
    }));
  },
};

const WORKDAY = /^([\w-]+)\.(wd\d+)\.myworkdayjobs\.com$/i;
// Workday answers 20 jobs at a time, so a large employer takes many requests.
const workdayParts = (slug: string) => {
  const [host, site] = parts(slug, /^[\w-]+\.wd\d+$/i, /^[\w-]+$/) as [string, string];
  const origin = `https://${host}.myworkdayjobs.com`;
  return { origin, site, api: `${origin}/wday/cxs/${host.split(".")[0]}/${site}` };
};
const workday: System = {
  id: "workday",
  name: "Workday",
  followedOnly: true,
  match: (url) => {
    const found = WORKDAY.exec(url.hostname);
    if (!found) return null;
    // A language, such as en-US, may come before the site.
    const path = url.pathname.split("/").filter(Boolean);
    if (/^[a-z]{2}-[A-Z]{2}$/.test(path[0] ?? "")) path.shift();
    const [site, jobs, ...rest] = path;
    if (!site || !PART.test(site)) return null;
    return { slug: joined(`${found[1]}.${found[2]}`.toLowerCase(), site), job: jobs === "job" ? rest.at(-1) : undefined };
  },
  async read(net, slug) {
    type Posting = { title?: string; externalPath?: string; locationsText?: string; remoteType?: string };
    const { origin, site, api } = workdayParts(slug);
    const found: Listing = [];
    let total = 0;
    for (let at = 0; at < MOST_PAGES; at++) {
      const answer = await data<{ total?: number; jobPostings?: unknown }>(net, `${api}/jobs`, posting({ appliedFacets: {}, limit: 20, offset: at * 20, searchText: "" }));
      const jobs = list<Posting>(answer.jobPostings);
      // Only the first page says how many there are.
      total ||= answer.total ?? 0;
      found.push(...jobs.filter((job) => job.externalPath && job.title).map((job) => ({
        id: job.externalPath!.split("/").at(-1)!, title: job.title!, url: `${origin}/${site}${job.externalPath}`,
        // "3 Locations" names none of them.
        places: /^\d+ Locations$/.test(job.locationsText ?? "") ? [] : [job.locationsText ?? ""], mode: modeNamed(job.remoteType),
      })));
      if (jobs.length < 20 || (at + 1) * 20 >= total) return found;
    }
    found.partial = true;
    return found;
  },
  async ad(net, slug, job) {
    const { origin, site, api } = workdayParts(slug);
    const prefix = `${origin}/${site}/job/`;
    if (!job.url.startsWith(prefix)) return null;
    const answer = await data<{ jobPostingInfo?: { jobDescription?: string } }>(net, `${api}/job/${job.url.slice(prefix.length)}`);
    return answer.jobPostingInfo?.jobDescription ?? null;
  },
};

export const PAGE_SYSTEMS: System[] = [successfactors, phenom, gupy, zoho, bamboohr, breezy, jazzhr, pinpoint, keka, beisen, comeet, workday];

/** For an address on an employer's own host: the systems it may be, to be tried by asking. */
export function guesses(url: URL): { system: string; slug: string }[] {
  if (!HOST.test(url.hostname)) return [];
  const site = /^\/([a-z]{2,6})\/([a-z]{2})(\/|$)/.exec(url.pathname);
  return [
    ...(site ? [{ system: phenom.id, slug: joined(url.hostname, site[1]!, site[2]!) }] : []),
    { system: successfactors.id, slug: url.hostname },
  ];
}
