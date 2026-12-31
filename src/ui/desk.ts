// What the AI view shows of the person's own data: a card for each job that needs them, the talk
// under it, what happened, and the rules. Plain code makes all of it, so no words from an ad or from
// an AI can add a button or a rule.
import { type AiId, COMPANY, type Trouble } from "../ai/types.ts";
import type { Application, Entry } from "../shared/applications.ts";
import { activity, messages, type Message, type Rule, rules } from "../shared/chat.ts";
import { apart } from "../shared/format.ts";
import type { Words } from "../shared/i18n/index.ts";
import { views } from "../shared/views.ts";
import type { SearchState } from "../jobs/ipc.ts";
import type { WorkState } from "../work.ts";
import { NAME, troubleText } from "./ai-setup.ts";
import { button, esc, icon, named, own, type Draw } from "./html.ts";
import { EMPTY, endedToday, type Card, type Helper, type Line, type Model } from "./model.ts";

export type Desk = {
  entries: Entry[];
  applications: Application[];
  work: WorkState;
  search: SearchState;
  /** The chosen AI, while plyst has paused it. */
  paused: AiId | null;
  now: number;
};

const isBuilding = (work: WorkState) => work?.steps.some((step) => step.what === "building") === true;

const aiName = (ai: string) => NAME[ai as AiId] ?? "plyst";

/** One message as a line of a talk: what was said and, for the person's, what became of it. */
function lines(all: Message[], t: Words, desk: Desk): Line[] {
  const answered = new Set(all.map((message) => message.reply).filter(Boolean));
  return all.map((message) => {
    const line: Line = { id: message.id, from: message.from, text: message.text, at: message.at };
    if (message.from !== "person") return line;
    if (desk.work?.unsaved?.includes(message.id) && !answered.has(message.id)) return { ...line, note: t("record.failed"), retry: true };
    if (message.state === "failed") {
      const why = message.trouble === "signed-out" && !message.ai
        ? t("ai.messageOff")
        // Only while it is true: a pause can have ended since this message was refused.
        : message.trouble === "refused" && message.ai && message.ai === desk.paused ? t("setup.paused", { company: COMPANY[desk.paused], name: NAME[desk.paused] })
          : troubleText(t, message.ai as AiId, message.trouble as Trouble);
      return { ...line, note: why, retry: true };
    }
    if (message.state === "stopped") return { ...line, note: t("chat.stopped"), retry: true };
    if (message.state === "replaced") return { ...line, note: t("chat.replaced") };
    if (!answered.has(message.id)) return { ...line, note: t("chat.working"), working: true };
    return line;
  });
}

/** A card for every job that needs the person, so the counts in both views are the same. */
function cards(model: Model, t: Words, desk: Desk, talk: (job: string) => Line[]): Card[] {
  const found = new Map(desk.applications.map((job) => [job.id, job]));
  return model.jobs.filter((job) => job.group === "needs").map((job) => {
    const own = found.get(job.id)!;
    const name = apart(job.name);
    // The sign of the line's step says why the job needs the person.
    const icon = job.step!.icon;
    const kind = icon === "send" ? "apply" : icon === "ask" ? "closed" : icon === "mail" ? "ask" : "date";
    const open: [string, string] = [t("card.openJob"), `job:${job.id}`];
    const link: [string, string][] = /^https?:\/\//i.test(own.link) ? [[t("job.openLink"), `open-link:${job.id}`]] : [];
    const mark = (what: "sent" | "followed" | "replied" | "notForMe" | "rejected"): [string, string] => [t(`act.${what}`), `mark:${what}`];
    const buttons: [string, string][] = kind === "apply" ? [...link, mark("sent"), mark("notForMe")]
      : kind === "closed" ? [mark("notForMe"), mark("sent")]
        : kind === "ask" ? [mark("followed"), mark("replied"), mark("rejected")]
          : [open];
    return {
      job: job.id,
      title: kind === "date" ? t("card.date", { name, what: apart(job.step!.label) }) : t(`card.${kind}`, { name }),
      fits: [],
      why: job.why,
      words: own.ad,
      // What is due today stays on top of a set-aside, so such a card can only be put down.
      lasting: kind !== "date",
      thread: talk(job.id),
      actions: buttons.map(([label]) => label),
      acts: buttons.map(([, act]) => act),
    };
  });
}

function age(t: Words, desk: Desk, f: Draw["f"], at: string): string {
  const minutes = Math.floor((desk.now - Date.parse(at)) / 60_000);
  if (minutes < 1) return t("age.now");
  if (minutes < 60) return t("age.minutes", { n: minutes });
  if (minutes < 24 * 60) return t("age.hours", { n: Math.floor(minutes / 60) });
  return f.shortDays(Math.floor(minutes / (24 * 60)));
}

/** A view the AI wrote waits on a card until the person keeps it or throws it away. */
function proposals(t: Words, desk: Desk): Card[] {
  return views(desk.entries).filter((view) => view.state === "proposed").map((view) => ({
    job: view.id,
    view,
    by: "builder",
    title: t("view.card", { name: apart(view.name) }),
    fits: [],
    actions: [t("view.keep"), t("view.drop")],
    acts: [`keepView:${view.id}`, `dropView:${view.id}`],
  }));
}

/** The model the AI view draws, with its cards, activity, helpers and last message from the data. */
export function atDesk(model: Model, t: Words, f: Draw["f"], desk: Desk): Model {
  const all = messages(desk.entries);
  const said = lines(all, t, desk);
  const of = (job: string) => said.filter((_, i) => all[i]!.job === job);
  const last = said.findLast((line) => line.from === "person");
  const answer = last && said.find((_, i) => all[i]!.reply === last.id);
  const writing = desk.work?.running === true;
  const building = writing && isBuilding(desk.work);
  const live: Record<Helper["id"], boolean> = { search: desk.search.running, writer: writing && !building, checker: false, builder: building };
  const helpers: Helper[] = EMPTY.helpers.map((helper) => ({ id: helper.id, live: live[helper.id] }));
  return {
    ...model,
    cards: model.ai ? [...cards(model, t, desk, of), ...proposals(t, desk)] : [],
    activity: activity(desk.entries).map((one) => ({
      age: age(t, desk, f, one.at),
      text: t(`did.${one.what}`, { name: apart(one.what === "answered" || one.what === "stopped" ? aiName(one.name) : one.name) }),
    })),
    helpers,
    working: writing ? desk.work!.job : "",
    turn: last && {
      you: last.text,
      reply: answer?.text ?? last.note ?? "",
      id: last.id,
      retry: last.retry,
      working: last.working,
    },
  };
}

const replyLine = (d: Draw, line: Line) => {
  const note = line.note
    ? `<p class="note" role="status">${esc(line.note)}${line.working ? button("work:stop", esc(d.t("chat.stop")), "outline") : ""}${line.retry ? button(`work:retry:${line.id}`, esc(d.t("chat.again")), "outline") : ""}</p>`
    : "";
  return `<li class="${line.from === "person" ? "you" : "reply"}">${line.from === "person" ? "" : icon("gem")}<span>${own(line.text)}</span>${note}</li>`;
};

export const thread = (d: Draw, list: Line[]) => (list.length ? `<ul class="thread">${list.map((line) => replyLine(d, line)).join("")}</ul>` : "");

const head = (d: Draw, badge: string, name: string, close: string) =>
  `<header><span class="badge">${esc(badge)}</span><b class="of">${own(name)}</b><span class="tools">${button(close, icon("no"), "round", named(d.t("chat.close")))}</span></header>`;

/** A conversation, in the card's place: one application's, or with an empty `job` every message. */
export function talkView(d: Draw, desk: Desk, job: string, typed: string): string {
  const all = messages(desk.entries);
  const said = lines(all, d.t, desk);
  const list = job ? said.filter((_, i) => all[i]!.job === job) : said;
  const name = d.model.jobs.find((one) => one.id === job)?.name ?? "";
  let day = "";
  const days = list.map((line) => {
    const on = d.f.moment(Date.parse(line.at));
    const date = new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: "medium" }).format(Date.parse(line.at));
    const title = date === day ? "" : `<li class="day">${esc((day = date))}</li>`;
    return `${title}${replyLine(d, line).replace("<li ", `<li title="${esc(on)}" `)}`;
  }).join("");
  const body = list.length ? `<ul class="thread">${days}</ul>` : `<p class="muted">${esc(d.t(endedToday(d.model.jobs) ? "chat.emptyPlain" : "chat.empty"))}</p>`;
  const reply = job
    ? `<div class="add"><input data-act="add" data-job="${esc(job)}" maxlength="4000" aria-label="${esc(d.t("chat.write"))}" placeholder="${esc(d.t("chat.write"))}" value="${esc(typed)}"></div>`
    : "";
  return `<article class="card talk" data-scroll="whole:talk:${esc(job)}" aria-label="${esc(d.t("chat.title"))}">${head(d, d.t("chat.title"), name, "chat:close")}<div class="body" data-scroll="talk:${esc(job)}" tabindex="0" role="group" aria-label="${esc(d.t("chat.title"))}">${body}</div>${reply}</article>`;
}

/** A helper's record: what it did, what it may do, and the two ways to steer it. */
export function recordView(d: Draw, desk: Desk, helper: Helper, name: string, state: string, typed: string): string {
  const work = helper.id === "writer" || (helper.id === "builder" && isBuilding(desk.work)) ? desk.work : null;
  const time = new Intl.DateTimeFormat(document.documentElement.lang, { timeStyle: "medium" });
  const done: [number, string][] = work
    ? work.steps.map((step) => [Date.parse(step.at), d.t(`record.${step.what}`, { name: apart(aiName(work.ai)) })])
    : helper.id === "search" ? searched(d, desk.search) : [];
  const steps = done.length
    ? `<ol class="steps-done">${done.map(([at, what]) => `<li><time>${esc(time.format(at))}</time><span>${esc(what)}</span></li>`).join("")}</ol>`
    : `<p class="muted">${esc(d.t("record.none"))}</p>`;
  const stop = (act: string) => `<footer><div class="actions">${button(act, esc(d.t("chat.stop")), "fill")}</div></footer>`;
  // A correction that could not be saved stays in its field after the answer it was for has stopped.
  const field = helper.id === "writer" && work && (work.running || typed)
    ? `<div class="add"><input data-act="correct" maxlength="4000" aria-label="${esc(d.t("record.correct"))}" placeholder="${esc(d.t("record.correct"))}" value="${esc(typed)}"></div>`
    : "";
  const steer = field + (work?.running ? stop("work:stop") : helper.id === "search" && desk.search.running ? stop("stop-search:") : "");
  return `<article class="card record" data-scroll="whole:record:${helper.id}" aria-label="${esc(name)}">${head(d, d.t("record.title"), name, "helper:close")}<p class="state">${esc(state)}</p><div class="body" data-scroll="record:${helper.id}" tabindex="0" role="group" aria-label="${esc(name)}">${steps}<p>${esc(d.t("record.may", { what: d.t(`record.may.${helper.id}`) }))}</p><p>${esc(d.t("record.mayNot"))}</p></div>${steer}</article>`;
}

/** The job search's steps, each with its time: when it started, and how far it has come. */
function searched(d: Draw, { started, report }: SearchState): [number, string][] {
  if (!started) return [];
  const start = Date.parse(started);
  const steps: [number, string][] = [[start, d.t("record.search")]];
  if (!report) return steps;
  const at = start + report.ms;
  // Nothing to count until the list of employers is read.
  if (report.total) steps.push([at, d.t("find.read", { read: report.read, total: report.total })]);
  if (report.ads.total) steps.push([at, d.t("find.ads", { read: report.ads.read, total: report.ads.total })]);
  if (report.stopped) steps.push([at, d.t(report.stopped === "person" ? "find.stoppedPerson" : "find.stoppedTime")]);
  return steps;
}

export const ruleText = (t: Words, rule: Rule) => (rule.type === "company" ? t("rules.company", { name: apart(rule.text) }) : rule.text);

export function rulesPage(d: Draw, entries: Entry[], typed: string): string {
  const list = rules(entries);
  const rows = list.length
    ? `<ul class="rules">${list.map((rule) => `<li><span>${own(ruleText(d.t, rule))}</span>${button(`forget:${rule.id}`, esc(d.t("rules.forget")), "outline")}</li>`).join("")}</ul>`
    : `<p class="muted">${esc(d.t("rules.none"))}</p>`;
  return `<h1>${esc(d.t("rules.title"))}</h1><p class="muted">${esc(d.t("rules.lead"))}</p>${rows}<div class="field"><input data-act="rule" maxlength="500" aria-label="${esc(d.t("rules.new"))}" placeholder="${esc(d.t("rules.new"))}" value="${esc(typed)}">${button("rule:words", esc(d.t("rules.add")), "outline")}${button("rule:company", esc(d.t("rules.newCompany")), "outline")}</div>`;
}
