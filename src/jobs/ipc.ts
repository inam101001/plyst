// The window's way to the job search: it asks for one thing and always gets the new state back.
import { app, type BrowserWindow, ipcMain, shell } from "electron";
import { join } from "node:path";
import type { Store } from "../data/store.ts";
import { en } from "../shared/i18n/en.ts";
import { type Choice, missing, readChoice } from "../shared/search.ts";
import { Cache } from "./cache.ts";
import { CountryFiles, type Employer } from "./files.ts";
import { type Pasted, readLink, webAddress } from "./link.ts";
import { type Listed, listed } from "./list.ts";
import { Net } from "./net.ts";
import { SERVICES } from "./public.ts";
import { type Report, search } from "./search.ts";
import { detect, system } from "./systems.ts";

export type Follow = { id: string; system: string; slug: string; name: string };
export type Link = { id: string } & Pasted;
export type SearchProblem = "notAnAddress" | "notEmployer" | "unread" | "already";

export type SearchAnswer = {
  choice: Choice;
  follows: Follow[];
  links: Link[];
  running: boolean;
  /** Of the search that runs now or ran last since plyst was opened. */
  report: Report | null;
  results: Listed[];
  /** The public job services, each as it asks to be named. */
  sources: { name: string; credit: string; link: string }[];
  /** How many there are; `results` holds the first of them. */
  total: number;
  /** A code for what was pressed and could not be done, or a sentence from deeper down. */
  problem: SearchProblem | (string & {}) | null;
};

// Making the list reads every saved ad, so while a search runs it is made again only this often.
const LIST_EVERY = 10_000;
const SOURCES = SERVICES.map(({ name, credit, link }) => ({ name, credit, link }));

export function openSearch(windows: () => BrowserWindow[], opened: (writing: boolean) => Store | undefined) {
  const store = (writing: boolean) => {
    const data = opened(writing);
    if (!data) throw new Error(en["error.noData"]);
    return data;
  };
  const net = new Net();
  const files = new CountryFiles(join(app.getAppPath(), "data"), net);
  // The ads are read again from their sources, so they stay outside the person's data and its backups.
  let cache: Cache | null = null;
  const ads = () => (cache ??= new Cache(join(app.getPath("userData"), "ads.db")));
  let running: { stop: AbortController; done: Promise<void> } | null = null;
  let report: Report | null = null;
  let list: { jobs: Listed[]; of: string; at: number; stale: boolean } | null = null;

  const records = <T>(kind: string): (T & { id: string })[] =>
    store(false).list(kind).map((item) => ({ ...(item.fields as unknown as T), id: item.id }));
  const choice = (): Choice => {
    const [saved] = store(false).list("choice");
    return readChoice(saved && JSON.parse(String(saved.fields.json)));
  };

  function results(chosen: Choice): Listed[] {
    if (missing(chosen).length) return [];
    const of = JSON.stringify(chosen);
    if (!list || list.of !== of || (list.stale && Date.now() - list.at >= (running ? LIST_EVERY : 0))) {
      list = { jobs: listed(ads().all(), chosen), of, at: Date.now(), stale: false };
    }
    return list.jobs;
  }
  const changed = () => {
    if (list) list.stale = true;
  };

  function start(): void {
    const chosen = choice();
    if (running || missing(chosen).length) return;
    const stop = new AbortController();
    const follows: Employer[] = records<Follow>("follow").map(({ system, slug, name }) => ({ system, slug, name, country: null }));
    const done = search({
      choice: chosen, follows, net, files, cache: ads(), stop: stop.signal,
      onProgress: (now) => {
        report = now;
        changed();
      },
    }).then((last) => void (report = last), (error: unknown) => void (problem = said(error))).finally(() => {
      running = null;
      changed();
    });
    report = null;
    running = { stop, done };
  }
  async function halt(): Promise<void> {
    running?.stop.abort();
    await running?.done;
  }

  const said = (caught: unknown) => (caught instanceof Error ? caught.message : String(caught));
  let problem: SearchAnswer["problem"] = null;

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
      // A search under way still looks for what was chosen before.
      await halt();
      report = null;
    },
    start,
    stop: halt,
    follow: async (value) => {
      const found = detect(webAddress(value));
      if (!found) return void (problem = "notEmployer");
      if (records<Follow>("follow").some((one) => one.system === found.system && one.slug === found.slug)) return void (problem = "already");
      const data = store(true);
      // Read once, so that a mistyped address is told at once and the employer has its own name.
      let name: string;
      try {
        const jobs = await system(found.system)!.read(net, found.slug);
        name = jobs.find((job) => job.company)?.company?.trim() || found.slug;
      } catch {
        return void (problem = "unread");
      }
      data.add("follow", { system: found.system, slug: found.slug, name });
    },
    unfollow: (id) => {
      if (records("follow").some((one) => one.id === id)) store(true).remove(id);
    },
    addLink: async (value) => {
      const url = webAddress(value);
      if (records<Link>("link").some((one) => one.url === url)) return void (problem = "already");
      const data = store(true);
      // A page that cannot be reached now is still kept as the person pasted it.
      const read = await readLink(net, url).catch((): Pasted => ({ url, title: null, company: null, place: null, closed: false, unread: true }));
      data.add("link", { ...read });
    },
    removeLink: (id) => {
      if (records("link").some((one) => one.id === id)) store(true).remove(id);
    },
    open: (value) => shell.openExternal(webAddress(value)),
  };

  ipcMain.handle("search", async (event, name: unknown, value: unknown, most: unknown): Promise<SearchAnswer> => {
    // Only plyst's own page is ever loaded; nothing else may reach the data.
    if (!windows().some((window) => window.webContents === event.sender)) throw new Error("Not allowed");
    const action = typeof name === "string" && Object.hasOwn(actions, name) ? actions[name] : undefined;
    let failed: SearchAnswer["problem"] = null;
    if (action !== actions.view) problem = null;
    try {
      await action?.(typeof value === "string" ? value : "");
    } catch (caught) {
      failed = said(caught);
    }
    try {
      const chosen = choice();
      const jobs = results(chosen);
      return {
        choice: chosen, follows: records<Follow>("follow"), links: records<Link>("link"), running: running !== null, report,
        results: jobs.slice(0, typeof most === "number" ? most : 100), sources: SOURCES, total: jobs.length, problem: failed ?? problem,
      };
    } catch (caught) {
      return { choice: readChoice(undefined), follows: [], links: [], running: false, report: null, results: [], sources: SOURCES, total: 0, problem: said(caught) };
    }
  });

  app.on("will-quit", () => {
    running?.stop.abort();
    cache?.close();
  });
}
