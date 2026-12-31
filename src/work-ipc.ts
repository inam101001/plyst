// The window's requests about messages and rules, and the one Workshop that does the messages.
import { app, type BrowserWindow, ipcMain } from "electron";
import type { AiHost } from "./ai/host.ts";
import type { AiId } from "./ai/types.ts";
import { said } from "./applications-ipc.ts";
import type { Store } from "./data/store.ts";
import type { SearchState } from "./jobs/ipc.ts";
import { writeDay } from "./shared/applications.ts";
import { localTimeZone, wallAt } from "./shared/calendar.ts";
import { rules } from "./shared/chat.ts";
import { LANGUAGES } from "./shared/i18n/index.ts";
import type { Drawn, View } from "./shared/views.ts";
import { resolveLanguage } from "./shared/languages.ts";
import type { Settings } from "./shared/settings.ts";
import { onlySends, sameWords, Workshop, type WorkState } from "./work.ts";

export type WorkReply = { state: WorkState; search: SearchState; error: string | null };

export function openWork(options: {
  store: () => Store | undefined;
  settings: () => Settings;
  windows: () => BrowserWindow[];
  ai: () => AiHost;
  /** The job search, which the Search helper shows. */
  search: () => SearchState;
  /** Runs a view's code on the person's applications. */
  view: (view: Pick<View, "code" | "api" | "reads">) => Promise<Drawn>;
}) {
  const language = () => {
    const { language } = options.settings();
    const tag = LANGUAGES.includes(language) ? language : resolveLanguage(app.getPreferredSystemLanguages(), LANGUAGES);
    return new Intl.DisplayNames(["en"], { type: "language" }).of(tag) ?? "English";
  };
  const workshop: Workshop = new Workshop({
    store: options.store,
    ai: () => {
      const { main } = options.ai().choice();
      return main === "none" ? null : main;
    },
    run: (job, signal) => options.ai().run(job, undefined, signal),
    view: options.view,
    language,
    onlySend: (text) => {
      const { t } = said(options.settings());
      return onlySends(text, t("chat.sendWords")) ? t("chat.onlyButton") : null;
    },
    today: () => writeDay(wallAt(Date.now(), localTimeZone())),
    tell: () => options.windows().forEach((window) => window.webContents.send("work-event", workshop.state)),
  });
  app.on("will-quit", () => workshop.close());

  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const open = () => {
    const store = options.store();
    if (!store) throw new Error(said(options.settings()).t("error.noData"));
    return store;
  };

  const actions: Record<string, (o: Record<string, unknown>) => void> = {
    state: () => {},
    send: (o) => workshop.send(text(o.text), text(o.job)),
    stop: () => workshop.stop(),
    retry: (o) => {
      // Try again on a refused or limited message ends the pause or wait, only where that AI is the one now asked.
      const failed = open().get(text(o.id));
      const { main } = options.ai().choice();
      const held = failed?.kind === "message" && (failed.fields.trouble === "refused" || failed.fields.trouble === "limit");
      if (held && failed.fields.ai === main) options.ai().resume(main as AiId);
      workshop.retry(text(o.id));
    },
    correct: (o) => workshop.correct(text(o.text)),
    addRule: (o) => {
      const type = o.type === "company" ? "company" : "words";
      const words = text(o.text).trim().slice(0, 500);
      const store = open();
      if (!words || rules(store.list(undefined, "data")).some((rule) => rule.type === type && sameWords(rule.text, words))) return;
      const at = new Date().toISOString();
      store.add("rule", { type, text: words, at });
      store.add("activity", { what: "rule", name: words, at });
    },
    forgetRule: (o) => {
      const store = open();
      const record = store.get(text(o.id));
      if (record?.kind === "rule") store.remove(record.id);
    },
  };

  ipcMain.handle("work", async (event, name: unknown, value: unknown): Promise<WorkReply> => {
    // Only plyst's own page is ever loaded; nothing else may start a program or write a rule.
    if (!options.windows().some((window) => window.webContents === event.sender)) throw new Error("Not allowed");
    let error: string | null = null;
    try {
      const action = Object.hasOwn(actions, text(name)) ? actions[text(name)] : undefined;
      action?.((value ?? {}) as Record<string, unknown>);
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught);
    }
    return { state: workshop.state, search: options.search(), error };
  });

  return {
    start(): void {
      workshop.wake();
      // A message can be left waiting by a computer that only looked, which may be the one in use now.
      setInterval(() => workshop.wake(), 20_000);
    },
  };
}
