// The AI view: one card in the middle, what was last said and the message box under it, and
// Activity and Jobs in the two lower corners.
import { writeDay } from "../shared/applications.ts";
import { addDays, apart, daysFrom } from "../shared/format.ts";
import { colour, layout, track } from "./dashboard.ts";
import { thread } from "./desk.ts";
import { button, esc, icon, named, own, type Draw } from "./html.ts";
import { reads, waitingView } from "./views.ts";
import { type Card, endedToday, type Helper, type Job } from "./model.ts";

export type AiState = {
  /** The job in front, in both views; empty until one is chosen. */
  job: string;
  /** The place the last card had, for when the job in front has none. */
  at: number;
  cardsDown: boolean;
  bigger: boolean;
  /** Which panels the person folded while both fit beside the card. */
  panels: { activity?: boolean; jobs?: boolean };
  /** The one panel open over a folded window, where two would lie on each other. */
  front: "activity" | "jobs" | null;
  allJobs: boolean;
  /** Words typed and not sent: the message, and what was added to each job's card. */
  message: string;
  added: Record<string, string>;
  /** The conversation that stands in the card's place: a job's, "" for the message box's, or none. */
  talk: string | null;
  /** The helper whose record stands in the card's place. */
  helper: Helper["id"] | null;
  /** The job whose card is asking until when to set it aside. */
  putting: string;
  /** The day typed there; null while the person has typed none. */
  asideDay: string | null;
  finding: boolean;
  find: string;
  pointing: boolean;
  /** Words typed to a helper at work, to correct it. */
  correct: string;
  /** Whether the AI's limit is opened in Jobs. */
  usage: boolean;
  /** What the person last answered on a card, while it can be taken back; `mark` is what that press left. */
  answered: { job: string; name: string; company: boolean; done: string; mark: string } | null;
  /** How many Activity entries the person has had in front of them; null until the data is read. */
  seen: number | null;
};

export function cardPlace(cards: Card[], state: AiState): number {
  const own = cards.findIndex((c) => c.job === state.job);
  return own >= 0 ? own : Math.max(0, Math.min(state.at, cards.length - 1));
}

/** From this width both panels stand open. */
const WIDE = 1000;

/** The job's own line, cut out of the dashboard. */
function strip(d: Draw, job: Job, width: number): string {
  const full = layout(width);
  const room = width - (width < 480 ? 192 : 204) - 20;
  const past = width > 560 ? 104 : 0;
  const days = Math.max(3, Math.min(14, Math.floor((room - past) / 30)));
  const g = { ...full, width, narrow: false, names: 0, start: 8, band: width < 480 ? 192 : 204, past, days, day: Math.max(0, (room - past) / days) };
  return `<button type="button" data-act="line:${esc(job.id)}" class="strip" style="${colour(job)}" aria-label="${esc(d.t("ai.showLine"))}"><span class="band" style="inset-inline-start:${g.start + g.past}px;width:${g.band}px"></span><span class="track" aria-hidden="true">${track(d, g, job)}</span></button>`;
}

/** A small view waiting to be kept: what it shows, what it reads and what it cannot do. */
function viewCard(d: Draw, state: AiState, item: Card, shown: string): string {
  const view = item.view!;
  const actions = item.actions
    .map((label, i) => button(`choose:${i}`, `${esc(label)}<kbd dir="ltr">Ctrl+${i + 1}</kbd>`, i ? "outline" : "fill"))
    .reverse().join("");
  return `<article class="card" data-scroll="whole:card:${esc(view.id)}" aria-labelledby="card-title"><header><span class="badge">${esc(d.t("ai.decision"))}</span><span class="by">· ${esc(d.t("helper.builder"))}</span><span class="tools">${button("bigger", icon(state.bigger ? "less" : "more"), "round", named(d.t(state.bigger ? "ai.smaller" : "ai.bigger")))}${button("cards:down", icon("min"), "round", named(d.t("ai.putDown")))}</span></header><h1 id="card-title">${own(item.title)}</h1><div class="body" data-scroll="card:${esc(view.id)}" tabindex="0" role="group" aria-labelledby="card-title"><p class="muted">${esc(reads(d, view))} ${esc(d.t("view.limits"))}</p>${shown}</div><footer><div class="actions">${actions}</div></footer></article>`;
}

function card(d: Draw, state: AiState, item: Card, width: number): string {
  const job = d.model.jobs.find((j) => j.id === item.job)!;
  const amounts = item.pay ? [...new Set([item.pay.from, item.pay.to])].map((n) => d.f.money(n, item.pay!.currency)) : [];
  const pay = amounts.length ? `, ${amounts.join(" – ")}` : "";
  const fits = item.fits.map(([met, need, proof]) => `<li>${icon(met ? "ok" : "no")}<span>${own(need)}</span><span class="proof">${own(proof)}</span></li>`).join("");
  const why = item.why ? `<p>${own(item.why)}</p>` : "";
  const reasons = fits ? `<h2>${esc(d.t("ai.fits"))}</h2><ul class="fits">${fits}</ul>` : "";
  const ad = item.words ? `<h2>${esc(d.t("card.ad"))}</h2><p class="ad"><bdi>${esc(item.words)}</bdi></p>` : "";
  const question = item.question
    ? `<div class="question"><p>${own(item.question)}</p><p>${(item.answers ?? []).map((a, i) => button(`answer:${i}`, own(a), "outline")).join("")}</p></div>`
    : "";
  const tool = (act: string, name: Parameters<typeof icon>[0], label: string, pressed?: boolean) =>
    button(act, icon(name), "round", `${named(label)}${pressed === undefined ? "" : ` aria-pressed="${pressed}"`}`);
  const finding = state.finding
    ? `<div class="add card-find">${icon("find")}<input data-act="find-text" aria-label="${esc(d.t("ai.find"))}" placeholder="${esc(d.t("ai.find"))}" value="${esc(state.find)}"></div>`
    : state.pointing ? `<p class="hint" role="status">${esc(d.t("card.pointHint"))}</p>` : "";
  const putting = state.putting === item.job
    ? `<div class="put" role="group" aria-label="${esc(d.t("ai.putDown"))}"><label><span>${esc(d.t("act.asideUntil"))}</span><input data-act="aside-day" type="date" value="${esc(state.asideDay ?? writeDay(addDays(d.today, 7)))}"></label>${button(`aside:${job.id}`, esc(d.t("act.aside")), "outline")}${button("cards:down", esc(d.t("card.justDown")), "ghost")}</div>`
    : "";
  const actions = item.actions
    .map((label, i) => button(`choose:${i}`, `${own(label)}${i < 2 ? `<kbd dir="ltr">Ctrl+${i + 1}</kbd>` : ""}`, i ? "outline" : "fill"))
    .reverse().join("");
  const by = item.by ? d.t(`helper.${item.by}`) : "plyst";
  return `<article class="card${state.pointing ? " pointing" : ""}" data-scroll="whole:card:${esc(job.id)}" aria-labelledby="card-title"><header><span class="badge">${esc(d.t("ai.decision"))}</span>${button(`line:${job.id}`, own(job.name), "job-link")}<span class="by">· ${esc(by)}</span><span class="tools">${tool("point", "point", d.t("ai.point"), state.pointing)}${tool("find", "find", d.t("ai.find"), state.finding)}${tool("bigger", state.bigger ? "less" : "more", d.t(state.bigger ? "ai.smaller" : "ai.bigger"))}${tool(item.lasting ? `putting:${job.id}` : "cards:down", "min", d.t("ai.putDown"))}</span></header><h1 id="card-title">${own(item.title)}</h1>${strip(d, job, width - 40)}${finding}<div class="body" data-scroll="card:${esc(job.id)}" tabindex="0" role="group" aria-labelledby="card-title"><p><bdi>${esc(job.title)}${job.place ? `, ${esc(job.place)}` : ""}${esc(pay)}</bdi></p>${why}${reasons}${question}${ad}${thread(d, item.thread ?? [])}</div>${putting}<div class="add">${icon("clip")}<input data-act="add" data-job="${esc(job.id)}" maxlength="4000" aria-label="${esc(d.t("ai.addLabel"))}" placeholder="${esc(d.t("ai.add"))}" value="${esc(state.added[item.job] ?? "")}"><kbd dir="ltr">Ctrl+Shift+L</kbd></div><footer><div class="facts"><span>${job.met ? esc(d.t("dash.needsMet", { n: job.met[0], of: job.met[1] })) : ""}</span>${button(`line:${job.id}`, esc(d.t("ai.showLine")), "text")}</div><div class="actions">${actions}${button(`chat:${job.id}`, icon("chat") + esc(d.t("ai.chat")), "ghost")}</div></footer></article>`;
}

/** What the last press on a card did, with its Undo, above the card that came after it. */
function answered(d: Draw, state: AiState): string {
  const last = state.answered;
  if (!last) return "";
  const never = last.company ? button("never", esc(d.t("card.never", { name: apart(last.name) })), "outline") : "";
  return `<div class="answered" role="status"><span>${own(last.name)}: ${esc(last.done)}</span>${button(`undo-mark:${last.job}`, esc(d.t("look.undo")), "outline")}${never}</div>`;
}

function pager(d: Draw, state: AiState): string {
  const n = d.model.cards.length;
  const at = cardPlace(d.model.cards, state);
  if (!n) return `<div class="pager"><span class="nothing">${esc(d.t(endedToday(d.model.jobs) ? "dash.headlinePlain" : "ai.noCards"))}</span></div>`;
  if (state.cardsDown) return `<div class="pager">${button("cards:up", icon("pile") + esc(d.t("ai.cardsWaiting", { n })), "text")}</div>`;
  if (n < 2) return "";
  return `<div class="pager">${button("cards:down", icon("pile"), "round", named(d.t("ai.cardsDown")))}${button("page:-1", icon("prev"), "round", named(d.t("ai.cardBefore")))}<span dir="ltr">${esc(d.f.number(at + 1))} / ${esc(d.f.number(n))}</span>${button("page:1", icon("next"), "round", named(d.t("ai.cardNext")))}</div>`;
}

export function helperName(d: Draw, helper: Helper): string {
  const name = d.t(`helper.${helper.id}`);
  return name.charAt(0).toLocaleUpperCase(document.documentElement.lang) + name.slice(1);
}

export const helperState = (d: Draw, helper: Helper): string =>
  d.t(helper.waiting ? "helper.waiting" : helper.live ? "helper.working" : "helper.free");

/** No card open: the room the sun stands in, and its planets as buttons for the keyboard. */
const home = (d: Draw) =>
  `<div class="home"><div class="orbit"><ul class="said-only helpers" aria-label="${esc(d.t("ai.helpers"))}">${d.model.helpers
    .map((h) => `<li>${button(`helper:${h.id}`, `${esc(helperName(d, h))}: ${esc(helperState(d, h))}`, "outline")}</li>`)
    .join("")}</ul></div></div>`;

function panel(id: "activity" | "jobs", title: string, summary: string, open: boolean, body: string): string {
  return `<aside data-scroll="${id}" class="panel ${id}${open ? " open" : ""}" aria-label="${esc(title)}">${button(`panel:${id}`, `<b>${esc(title)}</b>${open ? "" : `<span>${esc(summary)}</span>`}${icon(open ? "down" : "up")}`, "head", `aria-expanded="${open}"`)}${open ? body : ""}</aside>`;
}

function jobsList(d: Draw, current: string, opened: boolean): string {
  const { jobs, helpers, ai } = d.model;
  const row = (act: string, kind: string, key: string, name: string, chosen = false) =>
    button(act, `<i class="sig ${kind}" aria-hidden="true"></i><span class="key">${esc(key)}</span><span class="title">${own(name)}</span>`, `row${chosen ? " on" : ""}`);
  const due = d.model.cards.map((c) => {
    if (c.view) return row(`open:${c.job}`, "ask", "", c.view.name, c.job === current);
    const job = jobs.find((j) => j.id === c.job)!;
    const date = job.next && job.next.icon !== "none" ? d.f.dayAndMonth(job.next.day) : "";
    return row(`open:${job.id}`, "ask", date, job.name, job.id === current);
  }).join("");
  const working = helpers.filter((h) => h.live).map((h) => button(`helper:${h.id}`, `<i class="sig live" aria-hidden="true"></i><span class="title">${esc(d.t(`helper.${h.id}`))}</span>`, "row busy")).join("");
  const aside = jobs.filter((j) => j.group === "aside").map((j) => row(`line:${j.id}`, "wait", j.next ? d.f.dayAndMonth(j.next.day) : "", j.name)).join("");
  const waiting = jobs.filter((j) => j.group === "waiting").map((j) => row(`line:${j.id}`, "wait", d.f.shortDays(j.sent ? daysFrom(j.sent, d.today) : 0), j.name)).join("");
  const windows = ai?.windows?.map((one) => `<li>${esc(one.text)}${one.again ? `<span>${esc(one.again)}</span>` : ""}</li>`).join("") ?? "";
  const details = opened && ai ? `<div class="limit">${windows ? `<ul>${windows}</ul>` : ""}${ai.manage ? button(`manage:${ai.manage}`, esc(d.t("usage.manage")), "text") : ""}${button("ai:open", esc(d.t("settings.ai")), "text")}</div>` : "";
  const limit = ai ? `${button("limit", esc(`${d.t("ai.using", { name: ai.name })}${ai.limit ? ` · ${ai.limit}` : ""}`), "using", `aria-expanded="${opened}"`)}${details}` : "";
  return `<div class="list"><h2>${esc(d.t("ai.waitingOnYou"))}</h2>${due || `<p class="none">${esc(d.t("ai.nothing"))}</p>`}${working ? `<h2>${esc(d.t("ai.working"))}</h2>${working}` : ""}${aside ? `<h2>${esc(d.t("act.aside"))}</h2>${aside}` : ""}${waiting ? `<h2>${esc(d.t("dash.waiting"))}</h2>${waiting}` : ""}${limit}</div>`;
}

/** `over`: a conversation or a helper's record, which stands in the card's place. */
/** `shown`: what the view on the card in front has drawn, when that card offers one. */
export function aiView(d: Draw, state: AiState, over = "", shown = ""): string {
  const { model, width, t } = d;
  if (!model.ai) {
    return `<div class="ai gate"><div class="gate-in" data-scroll="gate"><div class="solar-spot"></div><div class="plate"><h1>${esc(t("ai.needsTitle"))}</h1><ul class="fits one"><li>${icon("ok")}<span>${esc(t("ai.without"))}</span></li><li>${icon("no")}<span>${esc(t("ai.needs"))}</span></li></ul><p class="actions">${button("ai:open", esc(t("ai.choose")), "fill")}${button("view:dash", esc(t("ai.back")), "outline")}</p></div></div><div class="box off"><input disabled aria-label="${esc(t("ai.messageLabel"))}" placeholder="${esc(t("ai.messageOff"))}"></div></div>`;
  }
  const folded = width < WIDE || state.bigger;
  const rail = folded ? 0 : Math.min(Math.max(300, Math.round(width * 0.2)), Math.floor((width - 560) / 2));
  const room = Math.max(560, width - 2 * rail - 32);
  const cardWidth = Math.min(state.bigger ? 1040 : folded ? 560 : 800, folded ? width - (width < 620 ? 20 : 32) : room);
  const current = state.cardsDown || over ? undefined : model.cards[cardPlace(model.cards, state)];
  const open = folded
    ? { activity: state.front === "activity", jobs: state.front === "jobs" }
    : { activity: state.panels.activity ?? true, jobs: state.panels.jobs ?? true };
  const activity = `<ol class="feed">${model.activity.slice(-7).map((a) => `<li><i aria-hidden="true"></i><span>${own(a.text)}</span><time>${own(a.age)}</time></li>`).join("")}</ol>`;
  // An open conversation already shows the last message.
  const turn = model.turn && !(over && state.talk !== null)
    ? `<div class="turn">${button("chat:", own(model.turn.you), "you")}<div class="reply" role="status">${icon("gem")}<span>${own(model.turn.reply)}</span>${model.turn.working ? button("work:stop", esc(t("chat.stop")), "outline") : ""}${model.turn.retry ? button(`work:retry:${model.turn.id}`, esc(t("chat.again")), "outline") : ""}</div>${waitingView(d, current?.job)}</div>`
    : "";
  if (open.activity && state.seen !== null) state.seen = model.activity.length;
  const fresh = Math.max(0, model.activity.length - (state.seen ?? 0));
  return `<div class="ai${folded ? " folded" : ""}" style="--rail:${rail}px;--card:${cardWidth}px"><div class="stage">${over || (current ? current.view ? viewCard(d, state, current, shown) : card(d, state, current, cardWidth) : home(d))}${answered(d, state)}${over ? "" : pager(d, state)}</div>${turn}<div class="box">${current && !current.view ? button(`add-doc:${current.job}`, icon("clip"), "round", named(t("card.attach"))) : ""}<input data-act="message" maxlength="4000" aria-label="${esc(t("ai.messageLabel"))}" placeholder="${esc(t("ai.message"))}" value="${esc(state.message)}"></div>${panel("activity", t("ai.activity"), t("ai.new", { n: fresh }), open.activity, activity)}${panel("jobs", t("ai.jobs"), t("ai.count", { n: model.cards.length }), open.jobs, jobsList(d, current?.job ?? "", state.usage))}</div>`;
}

export function aiBar(d: Draw, state: AiState): string {
  const { jobs, cards, ai } = d.model;
  if (!ai || !jobs.length) return "";
  const count = cards.length ? `<span class="count"><i class="sig ask" aria-hidden="true"></i>${esc(d.f.number(cards.length))}</span>` : "";
  const menu = state.allJobs
    ? `<div class="menu" data-scroll="menu">${jobs.map((j) => {
      const waits = cards.some((c) => c.job === j.id);
      const sign = d.model.working === j.id ? "live" : waits ? "ask" : "wait";
      return button(`${waits ? "open" : "line"}:${j.id}`, `<span>${own(j.name)}</span><i class="sig ${sign}" aria-hidden="true"></i>`);
    }).join("")}</div>`
    : "";
  return `<div class="all">${button("alljobs", `${esc(d.t("top.allJobs"))}${count}${icon("next")}`, "pill", `aria-expanded="${state.allJobs}"`)}${menu}</div>`;
}
