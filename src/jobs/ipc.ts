// The window's way to the job search: it asks for one thing and always gets the new state back.
import { app, type BrowserWindow, ipcMain, shell } from "electron";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { addJob } from "../applications-ipc.ts";
import type { Store } from "../data/store.ts";
import { en } from "../shared/i18n/en.ts";
import type { Fact } from "../shared/facts.ts";
import { languagesFrom, yearsFrom } from "../shared/person.ts";
import { type Choice, missing, readChoice } from "../shared/search.ts";
import { Cache } from "./cache.ts";
import { CountryFiles, type Employer } from "./files.ts";
import type { Person } from "./judge.ts";
import { type Hidden, HIDDEN } from "./reasons.ts";
import { JobFile } from "./jobfile.ts";
import { adText, type Named, sameAd } from "./keep.ts";
import { type Pasted, readLink, webAddress } from "./link.ts";
import type { Listed } from "./list.ts";
import type { ListAsk, ListReply } from "./list-worker.ts";
import { Lister } from "./lister.ts";
import { Net } from "./net.ts";
import { type Service, SERVICES } from "./public.ts";
import { keyOf, type Report, search } from "./search.ts";
import { detect, guess, system } from "./systems.ts";

export type Follow = { id: string; system: string; slug: string; name: string };
export type Link = { id: string; kept?: boolean } & Pasted;
export type SearchProblem = "notAnAddress" | "notEmployer" | "unread" | "already";

/** The job search as the AI view's Search helper shows it: the one that runs now or ran last. */
export type SearchState = { running: boolean; started: string | null; report: Report | null };

export type SearchAnswer = {
  choice: Choice;
  follows: Follow[];
  links: Link[];
  running: boolean;
  /** Of the search that runs now or ran last since plyst was opened. */
  report: Report | null;
  results: Listed[];
  /** How many jobs each reason hid, and the reasons whose jobs are shown all the same. */
  hidden: Partial<Record<Hidden, number>>;
  show: Hidden[];
  /** What the ads are judged by; `fromProfile`: the person has not changed it here. */
  person: Person & { fromProfile: boolean };
  /** The public job services, each as it asks to be named. */
  sources: { name: string; credit: string; key?: Service["key"]; link: string }[];
  /** How many there are; `results` holds the first of them. */
  total: number;
  /** The list is still being made; ask again for it. */
  listing: boolean;
  /** A code for what was pressed and could not be done, or a sentence from deeper down. */
  problem: SearchProblem | (string & {}) | null;
};

const SOURCES = SERVICES.map(({ name, credit, key, link }) => ({ name, credit, key, link }));

/** What the search itself goes by. */
const searched = ({ languages: _languages, years: _years, ...choice }: Choice) => JSON.stringify(choice);

export function openSearch(windows: () => BrowserWindow[], opened: (writing: boolean) => Store | undefined) {
  const store = (writing: boolean) => {
    const data = opened(writing);
    if (!data) throw new Error(en["error.noData"]);
    return data;
  };
  const net = new Net();
  const files = new CountryFiles(join(app.getAppPath(), "data"), net);
  const jobFile = new JobFile(join(app.getPath("userData"), "job-file"), net);
  // The ads are read again from their sources, so they stay outside the person's data and its backups.
  let cache: Cache | null = null;
  const ads = () => (cache ??= new Cache(join(app.getPath("userData"), "ads.db")));
  let running: { stop: AbortController; done: Promise<void> } | null = null;
  let report: Report | null = null;
  let started: string | null = null;
  const state = (): SearchState => ({ running: running !== null, started, report });
  // A search reports after every employer, far more often than the window needs to draw.
  let told = 0;
  const tell = (now = Date.now()) => {
    told = now;
    windows().forEach((window) => !window.isDestroyed() && window.webContents.send("search-event", state()));
  };
  let lister: Worker | null = null;
  // Opened again, plyst hides them again.
  const show = new Set<Hidden>();

  const records = <T>(kind: string): (T & { id: string })[] =>
    store(false).list(kind).map((item) => ({ ...(item.fields as unknown as T), id: item.id }));
  const choice = (): Choice => {
    const [saved] = store(false).list("choice");
    return readChoice(saved && JSON.parse(String(saved.fields.json)));
  };

  function judgedBy(chosen: Choice): SearchAnswer["person"] {
    const facts = store(false).list("fact").map((record) => record.fields as unknown as Fact);
    return {
      languages: chosen.languages ?? languagesFrom(facts),
      years: chosen.years === undefined ? yearsFrom(facts) : (chosen.years ?? undefined),
      fromProfile: !chosen.languages && chosen.years === undefined,
    };
  }

  function askThread(ask: ListAsk): Promise<ListReply> {
    if (!lister) {
      // The file of ads and its tables exist before a second thread opens it.
      ads();
      lister = new Worker(join(import.meta.dirname, "list-worker.js"), { workerData: join(app.getPath("userData"), "ads.db") });
    }
    const worker = lister;
    return new Promise((done, fail) => {
      const failed = (error: unknown) => {
        // A thread that threw is gone; the next list gets a new one.
        lister = null;
        fail(error);
      };
      worker.once("error", failed);
      worker.once("message", (reply: ListReply) => {
        worker.off("error", failed);
        done(reply);
      });
      worker.postMessage(ask);
    });
  }
  const list = new Lister(askThread, () => {
    void lister?.terminate();
    lister = null;
  });

  function start(): void {
    const chosen = choice();
    if (running || missing(chosen).length) return;
    const stop = new AbortController();
    const follows: Employer[] = records<Follow>("follow").map(({ system, slug, name }) => ({ system, slug, name, country: null }));
    // The search asks more for a person who speaks little German, so it gets the profile's languages too.
    const done = search({
      choice: { ...chosen, languages: judgedBy(chosen).languages }, follows, net, files, jobFile, cache: ads(), stop: stop.signal,
      onProgress: (now) => {
        report = now;
        list.saved();
        if (Date.now() - told >= 1000) tell();
      },
    }).then((last) => void (report = last), (error: unknown) => void (problem = said(error))).finally(() => {
      running = null;
      list.saved();
      tell();
    });
    report = null;
    started = new Date().toISOString();
    running = { stop, done };
    tell();
  }
  async function halt(): Promise<void> {
    running?.stop.abort();
    await running?.done;
  }

  const said = (caught: unknown) => (caught instanceof Error ? caught.message : String(caught));
  let problem: SearchAnswer["problem"] = null;

  /** The person's applications, as far as telling an ad among them needs. */
  const applied = (): Named[] => store(false).list("job", "ad").filter((one) => one.fields.binned !== true).map(({ fields }) => ({
    company: String(fields.company ?? ""), title: String(fields.title ?? ""), place: String(fields.place ?? ""), link: String(fields.link ?? ""),
  }));
  const isKept = (job: Named, among: Named[]) => among.some((one) => sameAd(job, one));
  const named = (ad: { company: string | null; title: string | null; place: string | null; url: string }): Named =>
    ({ company: ad.company ?? "", title: ad.title ?? "", place: ad.place ?? "", link: ad.url });

  /** Makes a found job or a pasted link an application, once; `value` is its address. */
  async function keep(value: string): Promise<void> {
    const link = records<Link>("link").find((one) => one.url === value);
    const found = ads().at(value);
    const job = found ? named({ ...found.job, url: found.job.url }) : link ? named(link) : null;
    if (found) job!.place = found.job.place;
    if (!job?.company || !job.title || isKept(job, applied())) return;
    const data = store(true);
    const ad = ads().get<string>(`words/${value}`) ?? await adText(net.aside(), { url: value, origin: found?.origin, id: found?.job.id });
    // A second press may have kept it while the ad was being read.
    if (isKept(job, applied())) return;
    addJob(data, { ...job, closes: "", sent: "", ad: ad.slice(0, 200_000) });
  }

  const actions: Record<string, (value: string) => void | Promise<void>> = {
    view: () => {},
    choose: async (value) => {
      const next = readChoice(JSON.parse(value));
      const before = choice();
      if (JSON.stringify(next) === JSON.stringify(before)) return;
      const data = store(true);
      const [saved] = data.list("choice");
      const fields = { json: JSON.stringify(next) };
      if (saved) data.set(saved.id, fields);
      else data.add("choice", fields);
      // Who the person is changes only how the found ads are judged.
      if (searched(before) === searched(next)) return;
      // A search under way still looks for what was chosen before.
      await halt();
      report = null;
      started = null;
      tell();
    },
    start,
    stop: halt,
    show: (value) => {
      const reason = HIDDEN.find((one) => one === value);
      if (reason && !show.delete(reason)) show.add(reason);
    },
    follow: async (value) => {
      const address = webAddress(value);
      const known = detect(address);
      const candidates = known ? [known] : guess(address);
      if (!candidates.length) return void (problem = "notEmployer");
      const follows = records<Follow>("follow");
      if (candidates.some((found) => follows.some((one) => one.system === found.system && one.slug === found.slug))) return void (problem = "already");
      const data = store(true);
      // Read once, so that a mistyped address is told at once and the employer has its own name.
      for (const found of candidates) {
        let name: string;
        try {
          const jobs = await system(found.system)!.read(net.aside(), found.slug);
          // A host written into the slug is told apart from the rest of it.
          name = jobs.find((job) => job.company)?.company?.trim() || decodeURIComponent(found.slug).split("/")[0]!;
        } catch {
          continue;
        }
        return void data.add("follow", { system: found.system, slug: found.slug, name });
      }
      problem = known ? "unread" : "notEmployer";
    },
    unfollow: (id) => {
      if (records("follow").some((one) => one.id === id)) store(true).remove(id);
    },
    addLink: async (value) => {
      const url = webAddress(value);
      if (records<Link>("link").some((one) => one.url === url)) return void (problem = "already");
      const data = store(true);
      // A page that cannot be reached now is still kept as the person pasted it.
      const read = await readLink(net.aside(), url).catch((): Pasted => ({ url, title: null, company: null, place: null, closed: false, unread: true }));
      data.add("link", { ...read });
    },
    removeLink: (id) => {
      if (records("link").some((one) => one.id === id)) store(true).remove(id);
    },
    keep,
    open: (value) => shell.openExternal(webAddress(value)),
  };

  ipcMain.handle("find", async (event, name: unknown, value: unknown, most: unknown): Promise<SearchAnswer> => {
    // Only plyst's own page is ever loaded; nothing else may reach the data.
    if (!windows().some((window) => window.webContents === event.sender)) throw new Error("Not allowed");
    const action = typeof name === "string" && Object.hasOwn(actions, name) ? actions[name] : undefined;
    let failed: SearchAnswer["problem"] = null;
    if (action !== actions.view) problem = list.broken = null;
    try {
      await action?.(typeof value === "string" ? value : "");
    } catch (caught) {
      failed = said(caught);
    }
    try {
      const chosen = choice();
      // Read before the list is waited for: a search that ends meanwhile would be answered as over, with
      // the list from before its end, and the window would not ask again.
      const searching = running !== null;
      const follows = records<Follow>("follow");
      const person = judgedBy(chosen);
      const found = missing(chosen).length ? { results: [], total: 0, hidden: {}, listing: false }
        : await list.results(chosen, typeof most === "number" ? most : 100, searching, follows.map(keyOf), person, [...show], store(false).list("rule"));
      const among = applied();
      return {
        choice: chosen, follows, running: searching, report,
        links: records<Link>("link").map((one) => ({ ...one, kept: isKept(named(one), among) })),
        ...found, person, show: [...show],
        results: found.results.map((job) => ({
          ...job, kept: isKept(named(job), among),
          ...(job.cities ? { cities: job.cities.map((city) => ({ ...city, kept: isKept(named({ ...job, ...city }), among) })) } : {}),
        })),
        sources: SOURCES, problem: failed ?? problem ?? list.broken,
      };
    } catch (caught) {
      return {
        choice: readChoice(undefined), follows: [], links: [], running: false, report: null, results: [], hidden: {}, show: [],
        person: { languages: [], fromProfile: true }, sources: SOURCES, total: 0, listing: false, problem: said(caught),
      };
    }
  });

  app.on("will-quit", () => {
    running?.stop.abort();
    list.close();
    cache?.close();
  });
  return { state };
}
