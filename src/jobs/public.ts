// Public job services whose rules let a program read them. Each is named as it asks.
import { CODES, EURES_COUNTRIES } from "../shared/countries.ts";
import type { Choice, Places } from "../shared/search.ts";
import type { Raw } from "./job.ts";
import type { Net } from "./net.ts";
import { FeedError, json, list } from "./systems.ts";
import { all, first } from "./xml.ts";

export type Service = {
  id: string;
  name: string;
  /** The words this source is credited with, and the address they link to. */
  credit: string;
  link: string;
  /** Whether it can hold anything the person chose. A service of another country is never asked. */
  serves(choice: Choice): boolean;
  /** `complete` is true when every ad the service holds for this choice was read. */
  read(net: Net, choice: Choice): Promise<{ jobs: Raw[]; complete: boolean }>;
};

const onPlace = (choice: Choice) => choice.onSite || choice.hybrid;
const chosen = (places: Places, among: string[]) => (places === "world" ? among : among.filter((code) => places.includes(code)));
const day = (ms: number) => (Number.isFinite(ms) ? new Date(ms).toISOString() : undefined);
/** No title to search by means one search for everything. */
const queries = (choice: Choice) => (choice.anyTitle || !choice.titles.length ? [""] : choice.titles);

// EURES names Greece the way the European institutions do.
const euresCode = (code: string) => (code === "GR" ? "el" : code.toLowerCase());
const countryCode = (eures: string) => (eures === "EL" ? "GR" : eures);

const EURES_PAGES = 20;

const eures: Service = {
  id: "eures",
  name: "EURES",
  credit: "Source: EURES, the European Employment Services portal.",
  link: "https://europa.eu/eures",
  serves: (choice) => onPlace(choice) && chosen(choice.countries, EURES_COUNTRIES).length > 0,
  async read(net, choice) {
    type Vacancy = { id: string; title: string; creationDate?: number; employer?: { name?: string }; locationMap?: Record<string, unknown> };
    const locationCodes = chosen(choice.countries, EURES_COUNTRIES).map(euresCode);
    const found = new Map<string, Raw>();
    let complete = true;
    for (const keyword of queries(choice)) {
      for (let page = 1; ; page++) {
        const answer = await json<{ numberRecords: number; jvs: unknown }>(net, "https://europa.eu/eures/api/jv-searchengine/public/jv-search/search", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({
            resultsPerPage: 50, page, sortSearch: "MOST_RECENT", locationCodes, requestLanguage: "en", sessionId: "plyst",
            keywords: keyword ? [{ keyword, specificSearchCode: "EVERYWHERE" }] : [],
            publicationPeriod: null, occupationUris: [], skillUris: [], requiredExperienceCodes: [], positionScheduleCodes: [], sectorCodes: [],
            educationAndQualificationLevelCodes: [], positionOfferingCodes: [], euresFlagCodes: [], otherBenefitsCodes: [], requiredLanguages: [], minNumberPost: null,
          }),
        });
        const vacancies = list<Vacancy>(answer.jvs);
        for (const vacancy of vacancies) {
          const countries = Object.keys(vacancy.locationMap ?? {}).map(countryCode);
          found.set(vacancy.id, {
            id: vacancy.id, title: vacancy.title, company: vacancy.employer?.name,
            url: `https://europa.eu/eures/portal/jv-se/jv-details/${encodeURIComponent(vacancy.id)}?lang=en`,
            places: countries, countries, mode: "onsite", posted: day(vacancy.creationDate ?? NaN),
          });
        }
        if (vacancies.length < 50 || page * 50 >= answer.numberRecords) break;
        if (page === EURES_PAGES) {
          complete = false;
          break;
        }
      }
    }
    return { jobs: [...found.values()], complete };
  },
};

const HIMALAYAS_PAGES = 5;

const himalayas: Service = {
  id: "himalayas",
  name: "Himalayas",
  credit: "Remote jobs from Himalayas.",
  link: "https://himalayas.app",
  serves: (choice) => choice.remote,
  async read(net, choice) {
    type Posting = { guid: string; title: string; companyName: string; applicationLink: string; pubDate?: number; locationRestrictions?: string[] };
    const found = new Map<string, Raw>();
    let complete = true;
    for (const country of choice.remoteFrom === "world" ? [""] : choice.remoteFrom) {
      for (const title of queries(choice)) {
        for (let page = 1; ; page++) {
          const ask = new URL("https://himalayas.app/jobs/api/search");
          if (country) ask.searchParams.set("country", country);
          if (title) ask.searchParams.set("q", title);
          ask.searchParams.set("sort", "recent");
          ask.searchParams.set("page", String(page));
          const answer = await json<{ jobs: unknown; totalCount: number }>(net, ask.href);
          const jobs = list<Posting>(answer.jobs);
          for (const job of jobs) {
            const limits = job.locationRestrictions ?? [];
            found.set(job.guid, {
              id: job.guid, title: job.title, company: job.companyName, url: job.applicationLink,
              places: limits.length ? limits : ["Worldwide"], mode: "remote", accepts: limits.length ? limits : ["Worldwide"],
              posted: day((job.pubDate ?? NaN) * 1000),
            });
          }
          if (jobs.length < 20 || page * 20 >= answer.totalCount) break;
          if (page === HIMALAYAS_PAGES) {
            complete = false;
            break;
          }
        }
      }
    }
    return { jobs: [...found.values()], complete };
  },
};

const teachingVacancies: Service = {
  id: "teaching-vacancies",
  name: "Teaching Vacancies",
  credit: "Contains public sector information licensed under the Open Government Licence v3.0, from Teaching Vacancies, Department for Education (England).",
  link: "https://teaching-vacancies.service.gov.uk",
  serves: (choice) => onPlace(choice) && chosen(choice.countries, ["GB"]).length > 0,
  async read(net) {
    type Posting = {
      title: string; url: string; datePosted?: string; hiringOrganization?: { name?: string };
      jobLocation?: { address?: { addressLocality?: string; addressRegion?: string } };
    };
    const jobs: Raw[] = [];
    let next: string | null = "https://teaching-vacancies.service.gov.uk/api/v1/jobs.json?page=1";
    for (let page = 0; next; page++) {
      if (page === 200) return { jobs, complete: false };
      const answer: { data: unknown; links?: { next?: string | null } } = await json(net, next);
      for (const job of list<Posting>(answer.data)) {
        jobs.push({
          id: job.url, title: job.title, url: job.url, company: job.hiringOrganization?.name,
          places: [job.jobLocation?.address?.addressLocality ?? ""], countries: ["GB"], mode: "onsite", posted: job.datePosted,
        });
      }
      next = answer.links?.next ?? null;
    }
    return { jobs, complete: true };
  },
};

// The service's own codes for Taiwan's cities and counties. One answer holds at most 1,000 ads.
const TAIWAN_CITIES = "01 02 11 12 13 14 15 23 24 31 32 33 34 35 37 38 39 40 43 44 45 46".split(" ");

const taiwanJobs: Service = {
  id: "taiwanjobs",
  name: "TaiwanJobs",
  credit: "Workforce Development Agency, Ministry of Labor (Taiwan), 台灣就業通網站職缺清單, under the Open Government Data License, version 1.0.",
  link: "https://data.gov.tw/dataset/44062",
  serves: (choice) => onPlace(choice) && chosen(choice.countries, ["TW"]).length > 0,
  async read(net) {
    const found = new Map<string, Raw>();
    let complete = true;
    for (const city of TAIWAN_CITIES) {
      const reply = await net.get(`https://free.taiwanjobs.gov.tw/webservice_taipei/Webservice.ashx?city=${city}&count=1000`, { timeoutMs: 90_000 });
      if (reply.status !== 200 || !reply.body.includes("<")) throw new FeedError(reply.status);
      // Tags carry their label in full-width brackets, which no XML name allows.
      const feed = reply.body.replace(/(<\/?[A-Z][A-Z0-9_]*)（[^）]*）>/g, "$1>");
      const rows = all(feed, "Data");
      if (rows.length >= 1000) complete = false;
      for (const row of rows) {
        const url = first(row, "URL_QUERY");
        if (url) found.set(url, { id: url, title: first(row, "OCCU_DESC"), url, company: first(row, "COMPNAME"), places: [first(row, "CITYNAME")], countries: ["TW"], mode: "onsite" });
      }
    }
    return { jobs: [...found.values()], complete };
  },
};

export const SERVICES: Service[] = [eures, himalayas, teachingVacancies, taiwanJobs];

export const serving = (choice: Choice) => SERVICES.filter((service) => service.serves(choice));

/** Every country a search of the whole world covers. */
export const EVERY_COUNTRY = CODES.filter((code) => code !== "CN");
