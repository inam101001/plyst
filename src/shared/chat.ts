// What was said, what happened and the person's rules, as records of the data file.
import type { Entry } from "./applications.ts";

export type Message = {
  id: string;
  /** "app": a fixed line of plyst's own, which no AI wrote. */
  from: "person" | "ai" | "app";
  text: string;
  at: string;
  /** The application the message was written under; empty from the message box. */
  job: string;
  /** The person's message this one answers. */
  reply: string;
  /** A message without a state and without an answer still waits to be worked on. */
  state: "" | "stopped" | "failed" | "replaced";
  trouble: string;
  /** The AI that answered or could not. */
  ai: string;
};

export type Activity = {
  id: string;
  what: "added" | "sent" | "followed" | "replied" | "notForMe" | "rejected" | "aside" | "undone" | "answered" | "stopped" | "rule";
  name: string;
  job: string;
  at: string;
};

/** "company": never this company, which plain code can hold to. "words": anything else, told to the AI. */
export type Rule = { id: string; type: "company" | "words"; text: string; at: string };

const text = (value: unknown) => (typeof value === "string" ? value : "");
const of = (entries: Entry[], kind: string) => entries.filter((entry) => entry.kind === kind && entry.fields.binned !== true);

export function messages(entries: Entry[]): Message[] {
  return of(entries, "message").map(({ id, fields: f }) => ({
    id,
    from: f.from === "ai" ? "ai" : f.from === "app" ? "app" : "person",
    text: text(f.text),
    at: text(f.at),
    job: text(f.job),
    reply: text(f.reply),
    state: f.state === "stopped" || f.state === "failed" || f.state === "replaced" ? f.state : "",
    trouble: text(f.trouble),
    ai: text(f.ai),
  }));
}

/** The person's messages that no one has answered or given up, oldest first. */
export function pending(all: Message[]): Message[] {
  const answered = new Set(all.map((message) => message.reply).filter(Boolean));
  return all.filter((message) => message.from === "person" && !message.state && !answered.has(message.id));
}

export function activity(entries: Entry[]): Activity[] {
  return of(entries, "activity").map(({ id, fields: f }) => ({
    id, what: text(f.what) as Activity["what"], name: text(f.name), job: text(f.job), at: text(f.at),
  }));
}

export function rules(entries: Entry[]): Rule[] {
  return of(entries, "rule").map(({ id, fields: f }) => ({ id, type: f.type === "company" ? "company" : "words", text: text(f.text), at: text(f.at) }));
}

// Legal forms are left out, so that "Halden Rail GmbH" is the company "Halden Rail".
const FORMS = /(?<![\p{L}\p{N}])(gmbh|mbh|ag|kg|kgaa|se|co|ev|eg|ltd|limited|llc|inc|corp|plc|bv|nv|sa|sas|sarl|srl|spa|ab|as|oy)(?![\p{L}\p{N}])/gu;
const company = (name: string) =>
  name.normalize("NFKD").replace(/\p{Mn}/gu, "").toLocaleLowerCase().replaceAll(".", "").replace(FORMS, "").replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * The person's rules, as everything that asks an AI or looks for jobs has to follow them.
 * `lines` goes into the AI's request, in English like the rest of its instructions; `shutsOut` is
 * the check by plain code, which no answer of an AI can talk its way past.
 */
export function rulesFor(entries: Entry[]): { lines: string[]; shutsOut: (name: string) => boolean } {
  const all = rules(entries);
  const never = new Set(all.filter((rule) => rule.type === "company").map((rule) => company(rule.text)).filter(Boolean));
  return {
    lines: all.map((rule) => (rule.type === "company" ? `Never this company: ${rule.text}` : rule.text)),
    shutsOut: (name) => never.has(company(name)),
  };
}
