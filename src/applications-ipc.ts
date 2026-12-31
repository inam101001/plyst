// What the window asks about applications, and the Windows messages that remind of them.
import { app, type BrowserWindow, dialog, ipcMain, Notification, powerMonitor, shell } from "electron";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import type { Store, Value } from "./data/store.ts";
import { applications, type Entry, isDay, isTime, type Mark, marked, undone, writeDay } from "./shared/applications.ts";
import { localTimeZone, isTimeZone, wallAt } from "./shared/calendar.ts";
import type { Activity } from "./shared/chat.ts";
import { formats } from "./shared/format.ts";
import { LANGUAGES, words } from "./shared/i18n/index.ts";
import { resolveLanguage } from "./shared/languages.ts";
import { dueReminders } from "./shared/reminders.ts";
import type { Settings } from "./shared/settings.ts";
import { views } from "./shared/views.ts";

export type Reply = { entries: Entry[] | null; error: string | null; exported?: boolean; show?: string };

const MOST_BYTES = 20 * 1024 * 1024;
// Only these are handed to the program the computer opens them with; anything else could run.
const OPENABLE = new Set([".pdf", ".doc", ".docx", ".odt", ".rtf", ".txt", ".md", ".png", ".jpg", ".jpeg"]);
const MARKS = new Set<Mark>(["sent", "followed", "replied", "notForMe", "rejected"]);

export const today = () => writeDay(wallAt(Date.now(), localTimeZone()));

/** A new application, saved today. */
export function addJob(store: Store, fields: Record<"company" | "title" | "place" | "link" | "closes" | "sent" | "ad", string>): void {
  const id = store.add("job", { ...fields, added: today(), colour: store.list("job", "ad").length % 8 });
  store.add("activity", { what: "added", job: id, name: fields.company, at: new Date().toISOString() });
}

// Drafts and the photo are the writing page's own: sent along, every key typed there would change this list.
const read = (store: Store): Entry[] => store.list(undefined, "data").filter((entry) => entry.kind !== "draft" && entry.kind !== "photo");

/** Deleted by the person, or a part of an application that was. */
const gone = (entries: Entry[]) => {
  const jobs = new Set(entries.filter((entry) => entry.kind === "job" && entry.fields.binned !== true).map((entry) => entry.id));
  return entries.filter((entry) => entry.fields.binned === true || (entry.kind !== "contact" && typeof entry.fields.job === "string" && !jobs.has(entry.fields.job)));
};

/** The words and formats of the language the person reads, for what the main process says itself. */
export function said(settings: Settings) {
  const tag = LANGUAGES.includes(settings.language) ? settings.language : resolveLanguage(app.getPreferredSystemLanguages(), LANGUAGES);
  const f = formats(tag, app.getSystemLocale());
  return { t: words(tag, f.number), f, tag };
}

/** Takes out of the data file what was deleted and no longer has an Undo to press. */
export function purge(store: Store): void {
  if (store.lookingOnly) return;
  // The writing page's drafts go with their application, so they are listed here as well.
  for (const entry of gone(store.list(undefined, "data"))) store.remove(entry.id);
}

export function openApplications(options: {
  store: () => Store | undefined;
  settings: () => Settings;
  windows: () => BrowserWindow[];
  /** Brings the window to the front, and opens one when the person has closed it. */
  show: () => BrowserWindow;
  /** An application was marked as sent, which a backup follows at once. */
  sent: () => void;
}) {
  const open = () => {
    const store = options.store();
    if (!store) throw new Error(said(options.settings()).t("error.noData"));
    return store;
  };

  const text = (value: unknown, most = 2000) => (typeof value === "string" ? value.trim().slice(0, most) : "");
  const dayOrNone = (value: unknown) => {
    const day = text(value);
    if (day && !isDay(day)) throw new Error(said(options.settings()).t("error.date"));
    return day;
  };
  const jobOf = (store: Store, id: unknown) => {
    const job = applications(read(store)).find((one) => one.id === id);
    if (!job) throw new Error(said(options.settings()).t("error.changed"));
    return job;
  };

  const viewOf = (store: Store, id: unknown) => {
    const view = views(read(store)).find((one) => one.id === id);
    if (!view) throw new Error(said(options.settings()).t("error.changed"));
    return view;
  };

  const note = (store: Store, what: Activity["what"], job: { id: string; company: string }) =>
    store.add("activity", { what, job: job.id, name: job.company, at: new Date().toISOString() });

  const actions: Record<string, (store: Store, o: Record<string, unknown>) => void | boolean | Promise<void | boolean>> = {
    view: () => {},
    saveJob: (store, o) => {
      const company = text(o.company, 200);
      const title = text(o.title, 200);
      if (!company || !title) throw new Error(said(options.settings()).t("add.need"));
      const fields = {
        company, title, place: text(o.place, 200), link: text(o.link), closes: dayOrNone(o.closes), sent: dayOrNone(o.sent),
        // The words of the ad are kept as they were pasted.
        ad: typeof o.ad === "string" ? o.ad.slice(0, 200_000) : "",
      };
      if (o.id) store.set(jobOf(store, o.id).id, fields);
      else addJob(store, fields);
    },
    notes: (store, o) => {
      const job = jobOf(store, o.id);
      let notes = typeof o.notes === "string" ? o.notes.slice(0, 200_000) : "";
      // A note that was refused comes with the words it was typed over. When those have changed
      // since, on another computer, both texts are kept.
      if (typeof o.over === "string" && o.over !== job.notes && notes !== job.notes) notes = [job.notes, notes].filter(Boolean).join("\n\n");
      store.set(job.id, { notes });
    },
    mark: (store, o) => {
      if (!MARKS.has(o.what as Mark)) return;
      const job = jobOf(store, o.id);
      store.set(job.id, marked(job, o.what as Mark, today()) as Record<string, Value>);
      note(store, o.what as Activity["what"], job);
      if (o.what === "sent") options.sent();
    },
    undo: (store, o) => {
      const job = jobOf(store, o.id);
      if (!job.done) return;
      store.set(job.id, undone(job) as Record<string, Value>);
      note(store, "undone", job);
    },
    reopen: (store, o) => store.set(jobOf(store, o.id).id, { ended: "", done: null }),
    aside: (store, o) => {
      const day = dayOrNone(o.day);
      if (day <= today()) throw new Error(said(options.settings()).t("error.later"));
      const job = jobOf(store, o.id);
      store.set(job.id, { aside: day });
      note(store, "aside", job);
    },
    back: (store, o) => store.set(jobOf(store, o.id).id, { aside: "" }),
    addContact: (store, o) => {
      const name = text(o.name, 200);
      if (!name) throw new Error(said(options.settings()).t("error.name"));
      store.add("contact", { jobs: [jobOf(store, o.job).id], name, role: text(o.role, 200), reach: text(o.reach, 200), source: "typed" });
    },
    addDate: (store, o) => {
      const day = dayOrNone(o.day);
      if (!day) throw new Error(said(options.settings()).t("error.date"));
      const time = text(o.time);
      const zone = text(o.zone);
      store.add("date", {
        job: jobOf(store, o.job).id, what: o.what === "other" ? "other" : "interview", name: text(o.name, 200), day,
        time: isTime(time) ? time : "", zone: isTimeZone(zone) ? zone : localTimeZone(),
      });
    },
    addDocument: async (store, o) => {
      const job = jobOf(store, o.job).id;
      const [window] = options.windows();
      const picked = await dialog.showOpenDialog(window!, { properties: ["openFile"] });
      const path = picked.filePaths[0];
      if (picked.canceled || !path) return;
      if (statSync(path).size > MOST_BYTES) throw new Error(said(options.settings()).t("error.tooBig"));
      const data = readFileSync(path);
      // The data can be another computer's by the time a file is picked.
      open().add("document", { job, name: basename(path), size: data.length, data, added: today() });
    },
    openDocument: async (store, o) => {
      const { name, data } = documentOf(store, o.id);
      if (!OPENABLE.has(extname(name).toLowerCase())) throw new Error(said(options.settings()).t("error.openType"));
      const folder = join(opened(), String(o.id));
      mkdirSync(folder, { recursive: true });
      // Read-only, so that the program that shows it cannot save changes that plyst would not keep.
      // A stored document never changes, and a copy a program holds could not be written again.
      if (!existsSync(join(folder, name))) writeFileSync(join(folder, name), data, { mode: 0o400 });
      const failed = await shell.openPath(join(folder, name));
      if (failed) throw new Error(failed);
    },
    saveDocument: async (store, o) => {
      const { name, data } = documentOf(store, o.id);
      const [window] = options.windows();
      const picked = await dialog.showSaveDialog(window!, { defaultPath: name });
      if (!picked.canceled && picked.filePath) writeFileSync(picked.filePath, data);
    },
    keepView: (store, o) => store.set(viewOf(store, o.id).id, { state: "kept" }),
    hideView: (store, o) => store.set(viewOf(store, o.id).id, { state: "hidden" }),
    renameView: (store, o) => {
      const name = text(o.name, 40);
      if (name) store.set(viewOf(store, o.id).id, { name });
    },
    openLink: async (store, o) => {
      const { link } = jobOf(store, o.id);
      if (/^https?:\/\//i.test(link)) await shell.openExternal(link);
    },
    bin: (store, o) => store.set(text(o.id), { binned: true }),
    unbin: (store, o) => store.set(text(o.id), { binned: false }),
    export: async (store) => {
      const [window] = options.windows();
      const picked = await dialog.showSaveDialog(window!, { defaultPath: `plyst-${today()}.json`, filters: [{ name: "JSON", extensions: ["json"] }] });
      if (picked.canceled || !picked.filePath) return false;
      const all = store.list();
      const left = new Set(gone(all).map((entry) => entry.id));
      const records = all.filter((entry) => !left.has(entry.id)).map(({ id, kind, fields }) => ({ id, kind, fields }));
      writeFileSync(picked.filePath, JSON.stringify(
        { format: "plyst-export", version: 1, exported: new Date().toISOString(), settings: options.settings(), records },
        // A Buffer and a plain Uint8Array both have to come out as text, not as a list of numbers.
        function (this: Record<string, unknown>, key, value) {
          const raw = this[key];
          return raw instanceof Uint8Array ? { base64: Buffer.from(raw).toString("base64") } : value;
        }, 2));
      return true;
    },
  };

  const opened = () => join(app.getPath("temp"), "plyst-open");
  /** Removes the copies made to open documents. One a program still holds stays until next time. */
  function clearOpened(): void {
    let folders: string[] = [];
    try {
      folders = readdirSync(opened());
    } catch {
      // Nothing was opened yet.
    }
    for (const folder of folders) {
      try {
        for (const name of readdirSync(join(opened(), folder))) {
          const copy = join(opened(), folder, name);
          // On Windows the removal in Electron stops at a read-only file.
          chmodSync(copy, 0o600);
          rmSync(copy);
        }
        rmdirSync(join(opened(), folder));
      } catch (error) {
        console.error(error);
      }
    }
  }

  function documentOf(store: Store, id: unknown): { name: string; data: Uint8Array } {
    const record = store.get(String(id));
    if (record?.kind !== "document" || !(record.fields.data instanceof Uint8Array)) throw new Error(said(options.settings()).t("error.changed"));
    return { name: basename(String(record.fields.name)), data: record.fields.data };
  }

  // Reminders already shown, kept beside the data file and not in it: each computer reminds once.
  const shownPath = () => join(app.getPath("userData"), "data", "reminders-shown.json");
  let shown: Set<string> | null = null;
  // Kept until clicked or dismissed, or the click would have nobody to tell.
  const up = new Set<Notification>();

  // The application a window just opened is to show, told in its first answer: it cannot be sent
  // to a page that is not listening yet.
  let wanted: string | null = null;

  function show(title: string, body: string, job: string | null): void {
    const message = new Notification({ title, body });
    up.add(message);
    // Windows also says "close" when the message only leaves the screen for the notification list.
    message.on("close", ({ reason }) => {
      if (reason !== "timedOut") up.delete(message);
    });
    message.on("click", () => {
      up.delete(message);
      const open = options.windows().length > 0;
      const window = options.show();
      if (!job) return;
      if (open) window.webContents.send("plyst:show-job", job);
      else wanted = job;
    });
    message.show();
  }

  function remind(): void {
    const store = options.store();
    if (!store || !Notification.isSupported()) return;
    if (!shown) {
      try {
        shown = new Set(JSON.parse(readFileSync(shownPath(), "utf8")) as string[]);
      } catch {
        shown = new Set();
      }
    }
    const { t, f } = said(options.settings());
    const due = dueReminders(read(store), t, f, Date.now(), localTimeZone(), shown);
    if (!due.length) return;
    // Written before anything is shown, so that a crash cannot make a message come twice.
    const next = new Set([...shown, ...due.map((one) => one.key)]);
    writeFileSync(`${shownPath()}.new`, JSON.stringify([...next]));
    renameSync(`${shownPath()}.new`, shownPath());
    shown = next;
    // After a long absence many are due at once, and one message that counts them is enough.
    if (due.length > 3) show(t("remind.many", { n: due.length }), due.slice(0, 4).map((one) => one.title).join("\n"), null);
    else for (const one of due) show(one.title, one.body, one.job);
  }

  const look = () => {
    try {
      remind();
    } catch (error) {
      // Tried again in a moment; a data file that cannot be read says so on the Backups page.
      console.error(error);
    }
  };

  ipcMain.handle("applications", async (event, name: unknown, value: unknown): Promise<Reply> => {
    // Only plyst's own page is ever loaded; nothing else may reach the data.
    if (!options.windows().some((window) => window.webContents === event.sender)) throw new Error("Not allowed");
    let error: string | null = null;
    let exported = false;
    try {
      const action = Object.hasOwn(actions, String(name)) ? actions[String(name)] : undefined;
      if (action) exported = (await action(open(), (value ?? {}) as Record<string, unknown>)) === true;
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught);
    }
    let entries: Entry[] | null = null;
    try {
      entries = read(open());
    } catch (caught) {
      error ??= caught instanceof Error ? caught.message : String(caught);
    }
    if (name !== "view") look();
    const shows = wanted ?? undefined;
    wanted = null;
    return { entries, error, exported, show: shows };
  });

  return {
    start(): void {
      clearOpened();
      app.on("will-quit", clearOpened);
      look();
      // A short step, so that a clock that jumps after sleep is noticed soon; a timer set for the
      // moment of a reminder would stand still while the computer sleeps.
      setInterval(look, 20_000);
      powerMonitor.on("resume", look);
    },
  };
}
