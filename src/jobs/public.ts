// Public job services whose rules let a program read them. Each is named as it asks.
import { wantedOf } from "../shared/search.ts";
import { COUNTRY_LANGUAGES, otherNames, searched, titleWords } from "../shared/titles.ts";
import { EURES_COUNTRIES } from "../shared/countries.ts";
import type { Choice, Places } from "../shared/search.ts";
import type { Raw } from "./job.ts";
import type { Net } from "./net.ts";
import { FeedError, iso, json, list, UNREADABLE } from "./feed.ts";
import { all, first, text } from "./xml.ts";

export type Service = {
  id: string;
  name: string;
  /** The words this source is credited with, and the address they link to. */
  credit: string;
  link: string;
  /** The text that credits it in the person's language, where the source asks for no words of its own. */
  key?: "find.from.stellenonline";
  /** Its ads come without their words, so another source's copy of a job is shown before this one. */
  wordless?: boolean;
  /** Whether it can hold anything the person chose. A service of another country is never asked. */
  serves(choice: Choice): boolean;
  /** Page by page, so that what was read is kept when a later request fails or the time is up. */
  /** `after` is the scope of the question to begin after, when an earlier search ran out of time. */
  read(net: Net, choice: Choice, after?: string): AsyncGenerator<Page, void>;
  /** The words of one ad, where the service gives them by its id. */
  ad?(net: Net, id: string): Promise<string | null>;
};

export type Page = {
  /** The question these ads answer, such as one title in one country. */
  scope: string;
  jobs: Raw[];
  /**
   * Set on the last page of a question: "all" when every ad it matches was read, "newest" when only
   * the newest were, sorted so that an ad newer than the oldest of them would be among them, and
   * "some" when nothing can be said about the others.
   */
  end?: "all" | "newest" | "some";
};

const chosen = (places: Places, among: string[]) => among.filter((code) => places.includes(code));
/** The questions in turn, beginning after the one named. */
function from<T>(questions: T[], after: string | undefined, scope: (question: T) => string): T[] {
  const at = questions.findIndex((question) => scope(question) === after) + 1;
  return [...questions.slice(at), ...questions.slice(0, at)];
}
const day = (ms: number) => (Number.isFinite(ms) ? new Date(ms).toISOString() : undefined);
// A service answers one question per name, so only the likeliest other names are asked.
const OTHER_NAMES = 8;
/**
 * No title to search by means one search for everything. Each typed title comes first, then its other
 * names: those the person added, then those in the countries' languages and in English in turn.
 */
function queries(choice: Choice, languages = wantedOf(choice).languages): string[] {
  if (choice.anyTitle || !choice.titles.length) return [""];
  const others = choice.titles.flatMap((title) => {
    const added = choice.names?.[title]?.add ?? [];
    const names = searched({ titles: [title], languages, names: choice.names }).slice(1).filter((name) => !added.includes(name));
    const english = new Set(otherNames(title, []));
    const local = names.filter((name) => !english.has(name));
    const rest = names.filter((name) => english.has(name));
    const listed = local.flatMap((name, at) => [name, ...rest.slice(at, at + 1)]).concat(rest.slice(local.length));
    return [...added, ...listed].slice(0, OTHER_NAMES);
  });
  return [...new Set([...choice.titles, ...others])];
}

// EURES names Greece the way the European institutions do.
const euresCode = (code: string) => (code === "GR" ? "el" : code.toLowerCase());
const countryCode = (eures: string) => (eures === "EL" ? "GR" : eures);

const EURES_PAGES = 20;
const EURES_PER_PAGE = 50;

/**
 * German ads that welcome English name it in German. Asked anywhere in the ad beside the title's words,
 * it reaches such ads among those older than the newest ones the title alone brings. EURES finds more
 * ads where German is not needed for this word than for "Englischkenntnisse" or "English".
 */
const ENGLISH_IN_GERMAN = "Englisch";
// B2, the level judge.ts takes an ad to ask for when it names none: below it such ads are hidden.
const ENOUGH_GERMAN = 4;

/**
 * EURES gives many ads' words with the line breaks lost: "von Vorteil- Gute Deutschkenntnisse". Read
 * so, one point's "a plus" falls on the next. "Deutsch- ODER Englisch" is one point.
 */
const withBreaks = (words: string | undefined) => words?.replace(/(?<=[^\s-])(?:- (?!(?:ODER|UND)\b)(?=\p{Lu})|\s?[*✅]\s?(?=\p{Lu}))/gu, "<br>• ");

/** The chosen countries whose ads to ask for English: none unless the person says they speak little German. */
function littleGerman(choice: Choice, countries: string[]): string[] {
  const spoken = choice.languages ?? [];
  if (!spoken.length || spoken.some((one) => one.code === "de" && one.level >= ENOUGH_GERMAN)) return [];
  return countries.filter((code) => COUNTRY_LANGUAGES[code]?.[0] === "de");
}

/** The words each title question asks for. Names with the same words are one question. */
function titleQuestions(choice: Choice): string[][] {
  if (choice.anyTitle || !choice.titles.length) return [[]];
  const asked = queries(choice).map(titleWords).filter((words) => words.length);
  return [...new Map(asked.map((words) => [words.join(" ").toLowerCase(), words])).values()];
}

/**
 * In six of seven long searches EURES answered 400 to one request among identical ones it accepted,
 * at no fixed page. The same request is asked again, after the wait its robots file asks for.
 */
async function passing<T>(ask: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await ask();
    } catch (error) {
      if (attempt === 3 || !(error instanceof FeedError) || error.status !== 400) throw error;
    }
  }
}

const eures: Service = {
  id: "eures",
  name: "EURES",
  credit: "Source: EURES, the European Employment Services portal.",
  link: "https://europa.eu/eures",
  serves: (choice) => choice.onSite && chosen(choice.countries, EURES_COUNTRIES).length > 0,
  async ad(net, id) {
    const answer = await passing(() => json<{ preferredLanguage?: string; jvProfiles?: Record<string, { description?: string }> }>(
      net, `https://europa.eu/eures/api/jv-searchengine/public/jv/id/${encodeURIComponent(id)}?requestLang=en`));
    const profiles = answer.jvProfiles ?? {};
    return withBreaks((profiles[answer.preferredLanguage ?? ""] ?? Object.values(profiles)[0])?.description) ?? null;
  },
  async *read(net, choice, after) {
    type Vacancy = { id: string; title: string; description?: string; creationDate?: number; employer?: { name?: string }; locationMap?: Record<string, unknown> };
    const everywhere = chosen(choice.countries, EURES_COUNTRIES);
    const little = littleGerman(choice, everywhere);
    const scopeOf = (words: string[]) => `eures|${everywhere.map(euresCode)}|title|${words.join(" ")}`;
    // A search that ran out of time after a title's second question goes on after that title.
    for (const words of from(titleQuestions(choice), after?.replace(/\|english$/, ""), scopeOf)) {
      // EURES joins the keywords with "and".
      const title = words.map((keyword) => ({ keyword, specificSearchCode: "TITLE" }));
      const asks = [{ scope: scopeOf(words), countries: everywhere, keywords: title }];
      if (little.length && words.length) {
        asks.push({ scope: `${scopeOf(words)}|english`, countries: little, keywords: [...title, { keyword: ENGLISH_IN_GERMAN, specificSearchCode: "EVERYWHERE" }] });
      }
      let unread = false;
      for (const { scope, countries: asked, keywords } of asks) {
        for (let page = 1; ; page++) {
          const answer = await passing(() => json<{ numberRecords: number; jvs: unknown }>(net, "https://europa.eu/eures/api/jv-searchengine/public/jv-search/search", {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/json" },
            body: JSON.stringify({
              resultsPerPage: EURES_PER_PAGE, page, sortSearch: "MOST_RECENT", locationCodes: asked.map(euresCode), requestLanguage: "en", sessionId: "plyst", keywords,
              publicationPeriod: null, occupationUris: [], skillUris: [], requiredExperienceCodes: [], positionScheduleCodes: [], sectorCodes: [],
              educationAndQualificationLevelCodes: [], positionOfferingCodes: [], euresFlagCodes: [], otherBenefitsCodes: [], requiredLanguages: [], minNumberPost: null,
            }),
          }));
          const vacancies = list<Vacancy>(answer.jvs);
          const jobs = vacancies.map((vacancy): Raw => {
            const countries = Object.keys(vacancy.locationMap ?? {}).map(countryCode);
            return {
              id: vacancy.id, title: vacancy.title, company: vacancy.employer?.name, ad: withBreaks(vacancy.description),
              url: `https://europa.eu/eures/portal/jv-se/jv-details/${encodeURIComponent(vacancy.id)}?lang=en`,
              places: countries, countries, mode: "onsite", posted: day(vacancy.creationDate ?? NaN),
            };
          });
          const last = vacancies.length < EURES_PER_PAGE || page * EURES_PER_PAGE >= answer.numberRecords;
          const end = last ? "all" : page === EURES_PAGES ? "newest" : undefined;
          yield { scope, jobs, end };
          if (end) {
            unread = end === "newest";
            break;
          }
        }
        // Where the title's own answer was read to its end, it already holds every ad that names English.
        if (!unread) break;
      }
    }
  },
};

const HIMALAYAS_PAGES = 5;

const himalayas: Service = {
  id: "himalayas",
  name: "Himalayas",
  credit: "Remote jobs from Himalayas.",
  link: "https://himalayas.app",
  serves: (choice) => choice.remote,
  async *read(net, choice, after) {
    type Posting = { guid: string; title: string; companyName: string; applicationLink: string; pubDate?: number; locationRestrictions?: string[] };
    const questions = choice.remoteFrom.flatMap((country) => queries(choice, []).map((title) => ({ country, title, scope: `himalayas|${country}|${title}` })));
    for (const { country, title, scope } of from(questions, after, (question) => question.scope)) {
      for (let page = 1; ; page++) {
        const ask = new URL("https://himalayas.app/jobs/api/search");
        ask.searchParams.set("country", country);
        if (title) ask.searchParams.set("q", title);
        ask.searchParams.set("sort", "recent");
        ask.searchParams.set("page", String(page));
        const answer = await json<{ jobs: unknown; totalCount: number }>(net, ask.href);
        const postings = list<Posting>(answer.jobs);
        const jobs = postings.map((job): Raw => {
          const limits = job.locationRestrictions ?? [];
          return {
            id: job.guid, title: job.title, company: job.companyName, url: job.applicationLink,
            places: limits.length ? limits : ["Worldwide"], mode: "remote", accepts: limits.length ? limits : ["Worldwide"],
            posted: day((job.pubDate ?? NaN) * 1000),
          };
        });
        const last = postings.length < 20 || page * 20 >= answer.totalCount;
        const end = last ? "all" : page === HIMALAYAS_PAGES ? "newest" : undefined;
        yield { scope, jobs, end };
        if (end) break;
      }
    }
  },
};

const teachingVacancies: Service = {
  id: "teaching-vacancies",
  name: "Teaching Vacancies",
  credit: "Contains public sector information licensed under the Open Government Licence v3.0, from Teaching Vacancies, Department for Education (England).",
  link: "https://teaching-vacancies.service.gov.uk",
  serves: (choice) => choice.onSite && chosen(choice.countries, ["GB"]).length > 0,
  async *read(net) {
    type Posting = {
      title: string; url: string; datePosted?: string; hiringOrganization?: { name?: string };
      jobLocation?: { address?: { addressLocality?: string; addressRegion?: string } };
    };
    let next: string | null = "https://teaching-vacancies.service.gov.uk/api/v1/jobs.json?page=1";
    for (let page = 1; next && page <= 200; page++) {
      const answer: { data: unknown; links?: { next?: string | null } } = await json(net, next);
      const jobs = list<Posting>(answer.data).map((job): Raw => ({
        id: job.url, title: job.title, url: job.url, company: job.hiringOrganization?.name,
        places: [job.jobLocation?.address?.addressLocality ?? ""], countries: ["GB"], mode: "onsite", posted: job.datePosted,
      }));
      next = answer.links?.next ?? null;
      yield { scope: "teaching-vacancies", jobs, end: next ? undefined : "all" };
    }
  },
};

// The service's own codes for Taiwan's cities and counties. One answer holds at most 1,000 ads.
const TAIWAN_CITIES = "01 02 11 12 13 14 15 23 24 31 32 33 34 35 37 38 39 40 43 44 45 46".split(" ");

const taiwanJobs: Service = {
  id: "taiwanjobs",
  name: "TaiwanJobs",
  credit: "Workforce Development Agency, Ministry of Labor (Taiwan), 台灣就業通網站職缺清單, under the Open Government Data License, version 1.0.",
  link: "https://data.gov.tw/dataset/44062",
  serves: (choice) => choice.onSite && chosen(choice.countries, ["TW"]).length > 0,
  async *read(net, _choice, after) {
    let failure: unknown;
    let inARow = 0;
    for (const city of from(TAIWAN_CITIES, after, (one) => `taiwanjobs|${one}`)) {
      // One city that fails does not cost the others; several in a row mean the service is down.
      if (inARow === 3) break;
      let jobs: Raw[];
      let full = false;
      try {
        const reply = await net.get(`https://free.taiwanjobs.gov.tw/webservice_taipei/Webservice.ashx?city=${city}&count=1000`, { timeoutMs: 90_000 });
        if (reply.status !== 200 || !reply.body.includes("<")) throw new FeedError(reply.status);
        // Tags carry their label in full-width brackets, which no XML name allows.
        const rows = all(reply.body.replace(/(<\/?[A-Z][A-Z0-9_]*)（[^）]*）>/g, "$1>"), "Data");
        full = rows.length >= 1000;
        jobs = rows.flatMap((row): Raw[] => {
          const url = first(row, "URL_QUERY");
          return url ? [{ id: url, title: first(row, "OCCU_DESC"), url, company: first(row, "COMPNAME"), places: [first(row, "CITYNAME")], countries: ["TW"], mode: "onsite" }] : [];
        });
        inARow = 0;
      } catch (error) {
        failure = error;
        inARow++;
        continue;
      }
      yield { scope: `taiwanjobs|${city}`, jobs, end: full ? "some" : "all" };
    }
    if (failure) throw failure;
  },
};

const JOB_BANK_PAGES = 5;

// Read only through the feed Job Bank publishes. Its terms forbid automated devices to people who
// register an account there; plyst registers none and reads no other page of its own accord.
const jobBank: Service = {
  id: "jobbank",
  name: "Job Bank",
  credit: "Source: Job Bank, Government of Canada.",
  link: "https://www.jobbank.gc.ca",
  wordless: true,
  serves: (choice) => choice.onSite && chosen(choice.countries, ["CA"]).length > 0,
  async *read(net, choice, after) {
    const scopeOf = (title: string) => `jobbank|${title}`;
    for (const title of from(queries(choice), after, scopeOf)) {
      const scope = scopeOf(title);
      for (let page = 1; ; page++) {
        const ask = new URL("https://www.jobbank.gc.ca/jobsearch/feed/jobSearchRSSfeed");
        ask.search = new URLSearchParams({ searchstring: title, sort: "D", rows: "100", page: String(page) }).toString();
        const reply = await net.get(ask.href);
        if (reply.status !== 200) throw new FeedError(reply.status);
        if (!reply.body.includes("<feed")) throw new FeedError(reply.status, UNREADABLE);
        const entries = all(reply.body, "entry");
        const jobs = entries.flatMap((entry): Raw[] => {
          const url = /<link\b[^>]*\bhref="(https:\/\/www\.jobbank\.gc\.ca\/jobsearch\/jobposting\/\d+)/.exec(entry)?.[1];
          const summary = first(entry, "summary");
          const field = (name: string) => text(new RegExp(`<strong>${name}:</strong>([^<]*)`).exec(summary)?.[1] ?? "");
          return url ? [{
            id: url, title: first(entry, "title"), url, company: field("Employer"),
            places: [field("Location")], countries: ["CA"], mode: "onsite", posted: day(Date.parse(first(entry, "updated"))),
          }] : [];
        });
        const end = entries.length < 100 ? "all" : page === JOB_BANK_PAGES ? "newest" : undefined;
        yield { scope, jobs, end };
        if (end) break;
      }
    }
  },
};

const STELLENONLINE = "https://www.stellenonline.de/mcp";
const MCP_VERSION = "2025-06-18";

/** One message to its MCP server. A refusal or any other error status ends the search there. */
async function mcp(net: Net, message: object, session: string | undefined) {
  const reply = await net.get(STELLENONLINE, {
    method: "POST",
    once: true,
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(session ? { "mcp-session-id": session, "mcp-protocol-version": MCP_VERSION } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", ...message }),
  });
  if (reply.status !== 200 && reply.status !== 202) throw new FeedError(reply.status);
  return reply;
}

/** The jobs in the answer to one search_jobs call, which comes as JSON or as an event of a stream. */
function jobsIn(body: string): unknown {
  try {
    const data = body.startsWith("{") ? [body] : body.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5));
    const answer = data.map((one) => JSON.parse(one) as { result?: { isError?: boolean; content?: { text?: string }[] } }).find((one) => one.result);
    if (answer?.result?.isError) return undefined;
    return (JSON.parse(answer?.result?.content?.[0]?.text ?? "") as { jobs?: unknown }).jobs;
  } catch {
    return undefined;
  }
}

// The search stellenonline.de offers to programs. Its instructions: one search_jobs call for each
// request, never further pages by itself, always show the link. It has no words of an ad, and its
// robots file shuts the pages that have them.
const stellenonline: Service = {
  id: "stellenonline",
  name: "stellenonline.de",
  credit: "Source: stellenonline.de, without the full ad.",
  key: "find.from.stellenonline",
  link: "https://www.stellenonline.de",
  wordless: true,
  serves: (choice) => choice.onSite && chosen(choice.countries, ["DE"]).length > 0,
  async *read(net, choice, after) {
    type Posting = { id?: unknown; title?: unknown; company_name?: unknown; location?: unknown; date?: unknown; url?: unknown };
    const string = (value: unknown) => (typeof value === "string" ? value : "");
    const scopeOf = (title: string) => `stellenonline|${title}`;
    const hello = await mcp(net, { id: 1, method: "initialize", params: { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: "plyst", version: "0.1" } } }, undefined);
    const session = hello.headers["mcp-session-id"];
    await mcp(net, { method: "notifications/initialized" }, session);
    let id = 1;
    for (const title of from(queries(choice), after, scopeOf)) {
      const reply = await mcp(net, { id: ++id, method: "tools/call", params: { name: "search_jobs", arguments: { ...(title ? { q: title } : {}), sort: "date", rows: 50 } } }, session);
      const postings = list<Posting | null>(jobsIn(reply.body));
      const jobs = postings.flatMap((job): Raw[] => {
        const url = string(job?.url);
        return job && string(job.id) && string(job.title) && url.startsWith("https://www.stellenonline.de/")
          ? [{
              id: string(job.id), title: string(job.title), url, company: string(job.company_name),
              places: [string(job.location)], otherwise: "DE", posted: iso(string(job.date) || undefined),
            }]
          : [];
      });
      // Jobs that all miss what plyst needs mean the answer changed its shape.
      if (postings.length && !jobs.length) throw new FeedError(reply.status, UNREADABLE);
      yield { scope: scopeOf(title), jobs, end: "some" };
    }
  },
};

export const SERVICES: Service[] = [eures, himalayas, teachingVacancies, taiwanJobs, jobBank, stellenonline];

export const serving = (choice: Choice) => SERVICES.filter((service) => service.serves(choice));
