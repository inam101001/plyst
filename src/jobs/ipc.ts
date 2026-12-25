// The window's way to the job search: it asks for one thing and always gets the new state back.
import { app, type BrowserWindow, ipcMain, shell } from "electron";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { Store } from "../data/store.ts";
import { en } from "../shared/i18n/en.ts";
import { type Choice, missing, readChoice } from "../shared/search.ts";
import { Cache } from "./cache.ts";
import { CountryFiles, type Employer } from "./files.ts";
import { type Pasted, readLink, webAddress } from "./link.ts";
import type { Listed } from "./list.ts";
import type { ListAsk, ListReply } from "./list-worker.ts";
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
  /** The list is still being made; ask again for it. */
  listing: boolean;
  /** A code for what was pressed and could not be done, or a sentence from deeper down. */
  problem: SearchProblem | (string & {}) | null;
};

// Making the list reads every saved ad, so while a search runs it is made again only this often.
const LIST_EVERY = 10_000;
// An answer waits this long for the list, so that a small one comes with the press that changed it.
const LIST_WAIT = 300;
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
  // The list last made, whether ads were saved since, and the one being made now.
  let made: (ListReply & { of: string; most: number; at: number }) | null = null;
  let stale = false;
  let making: Promise<void> | null = null;
  let lister: Worker | null = null;

  const records = <T>(kind: string): (T & { id: string })[] =>
    store(false).list(kind).map((item) => ({ ...(item.fields as unknown as T), id: item.id }));
  const choice = (): Choice => {
    const [saved] = store(false).list("choice");
    return readChoice(saved && JSON.parse(String(saved.fields.json)));
  };

  function askLister(ask: ListAsk): Promise<ListReply> {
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
        made = null;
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

  async function results(chosen: Choice, most: number): Promise<Pick<SearchAnswer, "results" | "total" | "listing">> {
    if (missing(chosen).length) return { results: [], total: 0, listing: false };
    const of = JSON.stringify(chosen);
    const current = () => (made?.of === of ? made : null);
    const known = current();
    const more = known !== null && known.most < most && known.jobs.length < known.total;
    const old = stale && known !== null && Date.now() - known.at >= (running ? LIST_EVERY : 0);
    if (!making && (!known || more || old)) {
      const again = !known || old;
      if (again) stale = false;
      const at = again ? Date.now() : known!.at;
      making = askLister({ choice: chosen, most, again })
        .then((reply) => void (made = { ...reply, of, most, at }), (error: unknown) => void (problem = said(error)))
        .finally(() => (making = null));
    }
    if (making) await Promise.race([making, new Promise((done) => setTimeout(done, LIST_WAIT))]);
    const now = current();
    // While a search runs the window asks again anyway; once it has ended, ads saved since the list
    // was made are still to be listed.
    const listing = !problem && (running ? !now : making !== null || stale);
    return { results: now?.jobs.slice(0, most) ?? [], total: now?.total ?? 0, listing };
  }
  const changed = () => {
    stale = true;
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
      const found = await results(chosen, typeof most === "number" ? most : 100);
      return {
        choice: chosen, follows: records<Follow>("follow"), links: records<Link>("link"), running: running !== null, report,
        ...found, sources: SOURCES, problem: failed ?? problem,
      };
    } catch (caught) {
      return { choice: readChoice(undefined), follows: [], links: [], running: false, report: null, results: [], sources: SOURCES, total: 0, listing: false, problem: said(caught) };
    }
  });

  app.on("will-quit", () => {
    running?.stop.abort();
    void lister?.terminate();
    cache?.close();
  });
}
