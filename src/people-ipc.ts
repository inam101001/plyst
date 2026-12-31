// What the window asks about the person's people: taking them in, the drafts for them and what was
// sent. plyst sends nothing itself and looks nobody up; a message leaves through the mail program.
import { type BrowserWindow, clipboard, dialog, ipcMain, shell } from "electron";
import { readFileSync, statSync } from "node:fs";
import { extname } from "node:path";
import type { AiHost } from "./ai/host.ts";
import type { AiId, Trouble } from "./ai/types.ts";
import { said, today } from "./applications-ipc.ts";
import { LookingOnlyError, type Store, type Value } from "./data/store.ts";
import { linkedinPeople } from "./profile/linkedin.ts";
import type { Profile } from "./profile/profile.ts";
import { type Application, applications, isDay } from "./shared/applications.ts";
import { localTimeZone } from "./shared/calendar.ts";
import { rulesFor } from "./shared/chat.ts";
import { LANGUAGES } from "./shared/i18n/index.ts";
import { due, type Invited, invited, type Kind, KINDS, people, type Person, reasons, sameAs } from "./shared/people.ts";
import type { Settings } from "./shared/settings.ts";
import type { Draft } from "./shared/writing.ts";
import { checked, messageJob, type Refusal } from "./writing/message.ts";

export type PeopleReply = {
  error?: string;
  /** How many an export file added, and how many of them it names no employer for. */
  read?: { added: number; withoutEmployer: number };
  found?: Invited[];
  refused?: Refusal;
  trouble?: { ai: AiId | null; trouble: Trouble };
  /** Where the message was too long for a link, it is on the clipboard to be pasted. */
  mail?: "opened" | "copied";
  added?: string;
};

const MOST_FILE = 20 * 1024 * 1024;
// Windows refuses to open a longer address.
const MOST_ADDRESS = 2000;

export function openPeople(options: {
  store: () => Store | undefined;
  settings: () => Settings;
  windows: () => BrowserWindow[];
  ai: () => AiHost;
  profile: Profile;
}): void {
  const t = () => said(options.settings()).t;
  const open = () => {
    const store = options.store();
    if (!store) throw new Error(t()("error.noData"));
    return store;
  };
  const entries = () => open().list(undefined, "data");
  const personOf = (id: unknown): Person => {
    const person = people(entries()).find((one) => one.id === id);
    if (!person) throw new Error(t()("error.changed"));
    return person;
  };
  const jobOf = (id: unknown): Application | undefined => applications(entries()).find((one) => one.id === id);
  const line = (value: unknown, most = 200) => (typeof value === "string" ? value.trim().slice(0, most) : "");
  const kindOf = (value: unknown): Kind => {
    if (!KINDS.includes(value as Kind)) throw new Error(t()("error.changed"));
    return value as Kind;
  };
  const set = (id: string, fields: Partial<Person>) => open().set(id, fields as unknown as Record<string, Value>);

  /** Saves those not already there. */
  function take(found: Omit<Person, "id" | "jobs" | "asks" | "thanked" | "drafts">[], job?: string): Record<string, Value>[] {
    const known = new Set(people(entries()).flatMap(sameAs));
    const fresh: Record<string, Value>[] = [];
    for (const one of found) {
      const keys = sameAs(one);
      if (!one.name || keys.some((key) => known.has(key))) continue;
      keys.forEach((key) => known.add(key));
      fresh.push({ ...one, jobs: job ? [job] : [] });
    }
    open().addAll("contact", fresh);
    return fresh;
  }

  const fields = (o: Record<string, unknown>) => {
    const name = line(o.name);
    if (!name) throw new Error(t()("error.name"));
    return { name, company: line(o.company), role: line(o.role), reach: line(o.reach), link: line(o.link, 500) };
  };

  type Given = Record<string, unknown>;
  const actions: Record<string, (o: Given, reply: PeopleReply) => void | Promise<void>> = {
    add: (o, reply) => {
      const one = fields(o);
      reply.added = open().add("contact", { ...one, jobs: jobOf(o.job) ? [String(o.job)] : [], source: "typed" });
    },
    change: (o) => set(personOf(o.id).id, fields(o)),
    link: (o) => {
      const person = personOf(o.id);
      const job = jobOf(o.job);
      if (job) set(person.id, { jobs: [...new Set([...person.jobs, job.id])] });
    },
    linkedin: async (_o, reply) => {
      const [window] = options.windows();
      const picked = await dialog.showOpenDialog(window!, { properties: ["openFile"], filters: [{ name: "zip, csv", extensions: ["zip", "csv"] }] });
      const path = picked.filePaths[0];
      if (picked.canceled || !path) return;
      if (statSync(path).size > MOST_FILE) throw new Error(t()("error.tooBig"));
      let found: ReturnType<typeof linkedinPeople>;
      try {
        found = linkedinPeople(readFileSync(path), extname(path).toLowerCase() === ".csv");
      } catch {
        throw new Error(t()("people.noConnections"));
      }
      const fresh = take(found.map((one) => ({ ...one, source: "linkedin" as const })));
      reply.read = { added: fresh.length, withoutEmployer: fresh.filter((one) => !one.company).length };
    },
    // Only reads the invitation; nobody is saved until the person picks them.
    invitation: async (o, reply) => {
      let text = typeof o.text === "string" ? o.text.slice(0, 200_000) : "";
      if (o.file) {
        const [window] = options.windows();
        const picked = await dialog.showOpenDialog(window!, { properties: ["openFile"], filters: [{ name: "ics, eml, txt", extensions: ["ics", "eml", "txt"] }] });
        const path = picked.filePaths[0];
        if (picked.canceled || !path) return;
        if (statSync(path).size > MOST_FILE) throw new Error(t()("error.tooBig"));
        text = readFileSync(path, "utf8");
      }
      const own = options.profile.view().facts.filter((fact) => fact.type === "email").map((fact) => fact.text);
      reply.found = invited(text, own);
    },
    keep: (o) => {
      const chosen = Array.isArray(o.people) ? (o.people as Invited[]) : [];
      const job = jobOf(o.job)?.id;
      const found = chosen.map((one) => ({ name: line(one.name), reach: line(one.reach), company: "", role: "", link: "", connected: "", source: "invitation" as const }));
      take(found, job);
      // One who was already there joins the application too.
      if (job) {
        const wanted = new Set(found.flatMap(sameAs));
        for (const person of people(entries())) {
          if (!person.jobs.includes(job) && sameAs(person).some((key) => wanted.has(key))) set(person.id, { jobs: [...person.jobs, job] });
        }
      }
    },
    draft: async (o, reply) => {
      const person = personOf(o.id);
      const kind = kindOf(o.kind);
      const job = jobOf(o.job);
      const language = LANGUAGES.includes(String(o.language)) ? String(o.language) : "en";
      const facts = options.profile.view().facts;
      const jobs = applications(entries());
      const talk = job && kind === "thanks" ? due([person], jobs, today(), localTimeZone()).find((one) => one.what === "thanks" && one.job === job.id)?.since : undefined;
      const about = {
        kind, person, language, facts, talk,
        application: job && { company: job.company, title: job.title },
        // Other applications are not this message's business.
        why: reasons(person, job ? [job] : [], facts),
        rules: rulesFor(open().list("rule")).lines,
      };
      const main = options.ai().choice().main;
      if (main === null || main === "none") return;
      const answered = await options.ai().run(messageJob(about), main);
      if (!answered.ok) {
        reply.trouble = { ai: answered.ai, trouble: answered.trouble };
        return;
      }
      const writing = job && (open().list("draft").find((one) => one.fields.job === job.id)?.fields.content as unknown as Draft | undefined);
      const message = checked(answered.data, about, writing?.missing.map((one) => one.term));
      if (!message.ok) {
        reply.refused = message.refused;
        return;
      }
      // Read again: the person may have been deleted or changed while the AI wrote.
      set(person.id, { drafts: { ...personOf(person.id).drafts, [kind]: { job: job?.id ?? "", language, subject: message.subject, text: message.text, by: "ai" } } });
    },
    // The person's own words, which nothing checks.
    write: (o) => {
      const person = personOf(o.id);
      const kind = kindOf(o.kind);
      const message = {
        job: line(o.job), language: line(o.language, 20), subject: line(o.subject, 150),
        text: typeof o.text === "string" ? o.text.slice(0, 5000) : "", by: "person" as const,
      };
      set(person.id, { drafts: { ...person.drafts, [kind]: message } });
    },
    mail: async (o, reply) => {
      const person = personOf(o.id);
      const message = person.drafts[kindOf(o.kind)];
      if (!message?.text.trim()) throw new Error(t()("people.nothingToSend"));
      const to = /^[^\s@?&#,;]+@[^\s@?&#,;]+$/.test(person.reach) ? encodeURIComponent(person.reach).replace("%40", "@") : "";
      const address = (body: string) => `mailto:${to}?subject=${encodeURIComponent(message.subject)}${body && `&body=${encodeURIComponent(body.replace(/\n/g, "\r\n"))}`}`;
      let url = address(message.text);
      reply.mail = "opened";
      if (url.length > MOST_ADDRESS) {
        clipboard.writeText(message.text);
        url = address("");
        reply.mail = "copied";
      }
      await shell.openExternal(url);
    },
    copy: (o) => clipboard.writeText(personOf(o.id).drafts[kindOf(o.kind)]?.text ?? ""),
    // The person says it went out, by mail or any other way.
    sent: (o) => {
      const person = personOf(o.id);
      const kind = kindOf(o.kind);
      const job = jobOf(o.job)?.id ?? "";
      const day = today();
      if (kind === "thanks") {
        const owed = due([person], applications(entries()), day, localTimeZone()).filter((one) => one.what === "thanks" && one.job === job);
        set(person.id, { thanked: { ...person.thanked, ...Object.fromEntries(owed.map((one) => [one.key, day])) } });
        return;
      }
      const before = person.asks[job];
      if (kind === "reminder") {
        if (before) set(person.id, { asks: { ...person.asks, [job]: { ...before, reminded: day } } });
        return;
      }
      // Sent again, it counts from today, and a reminder already given stays given.
      set(person.id, { asks: { ...person.asks, [job]: { kind, on: day, ...(before?.reminded ? { reminded: before.reminded } : {}) } } });
    },
    answered: (o) => {
      const person = personOf(o.id);
      const job = line(o.job);
      const ask = person.asks[job];
      if (ask && isDay(ask.on)) set(person.id, { asks: { ...person.asks, [job]: { ...ask, answered: today() } } });
    },
    skip: (o) => {
      const person = personOf(o.id);
      const key = line(o.key);
      if (o.what === "thanks") set(person.id, { thanked: { ...person.thanked, [key]: today() } });
      else if (person.asks[key]) set(person.id, { asks: { ...person.asks, [key]: { ...person.asks[key]!, reminded: today() } } });
    },
  };

  let writing = false;
  ipcMain.handle("people", async (event, name: unknown, value: unknown): Promise<PeopleReply> => {
    // Only plyst's own page is ever loaded; nothing else may reach the data.
    if (!options.windows().some((window) => window.webContents === event.sender)) throw new Error("Not allowed");
    const reply: PeopleReply = {};
    try {
      const action = Object.hasOwn(actions, String(name)) ? actions[String(name)] : undefined;
      // One message is written at a time: a second request would spend the person's plan twice.
      if (name !== "draft") await action?.((value ?? {}) as Given, reply);
      else if (!writing) {
        writing = true;
        try {
          await action!((value ?? {}) as Given, reply);
        } finally {
          writing = false;
        }
      }
    } catch (caught) {
      reply.error = caught instanceof LookingOnlyError ? t()("error.looking") : caught instanceof Error ? caught.message : String(caught);
    }
    return reply;
  });
}
