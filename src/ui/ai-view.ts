// The AI view: one card in the middle, what was last said and the message box under it, and
// Activity and Jobs in the two lower corners.
import { daysFrom } from "../shared/format.ts";
import { colour, layout, track } from "./dashboard.ts";
import { button, esc, icon, named, own, type Draw } from "./html.ts";
import type { Card, Helper, Job } from "./model.ts";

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

function card(d: Draw, state: AiState, item: Card, width: number): string {
  const job = d.model.jobs.find((j) => j.id === item.job)!;
  const amounts = item.pay ? [...new Set([item.pay.from, item.pay.to])].map((n) => d.f.money(n, item.pay!.currency)) : [];
  const pay = amounts.length ? `, ${amounts.join(" – ")}` : "";
  const fits = item.fits.map(([met, need, proof]) => `<li>${icon(met ? "ok" : "no")}<span>${own(need)}</span><span class="proof">${own(proof)}</span></li>`).join("");
  const question = item.question
    ? `<div class="question"><p>${own(item.question)}</p><p>${(item.answers ?? []).map((a, i) => button(`answer:${i}`, own(a), "outline")).join("")}</p></div>`
    : "";
  const tool = (act: string, name: Parameters<typeof icon>[0], label: string) => button(act, icon(name), "round", named(label));
  const actions = item.actions
    .map((label, i) => button(`choose:${i}`, `${own(label)}${i < 2 ? `<kbd dir="ltr">Ctrl+${i + 1}</kbd>` : ""}`, i ? "outline" : "fill"))
    .reverse().join("");
  return `<article class="card" aria-labelledby="card-title"><header><span class="badge">${esc(d.t("ai.decision"))}</span>${button(`line:${job.id}`, own(job.name), "job-link")}<span class="by">· ${esc(d.t(`helper.${item.by}`))}</span><span class="tools">${tool("point", "point", d.t("ai.point"))}${tool("find", "find", d.t("ai.find"))}${tool("bigger", state.bigger ? "less" : "more", d.t(state.bigger ? "ai.smaller" : "ai.bigger"))}${tool("cards:down", "min", d.t("ai.putDown"))}</span></header><h1 id="card-title">${own(item.title)}</h1>${strip(d, job, width - 40)}<div class="body" data-scroll="card:${esc(job.id)}" tabindex="0" role="group" aria-labelledby="card-title"><p><bdi>${esc(job.title)}, ${esc(job.place)}${esc(pay)}</bdi></p><h2>${esc(d.t("ai.fits"))}</h2><ul class="fits">${fits}</ul>${question}</div><div class="add">${icon("clip")}<input data-act="add" maxlength="4000" aria-label="${esc(d.t("ai.addLabel"))}" placeholder="${esc(d.t("ai.add"))}" value="${esc(state.added[item.job] ?? "")}"><kbd dir="ltr">Ctrl+Shift+L</kbd></div><footer><div class="facts"><span>${job.met ? esc(d.t("dash.needsMet", { n: job.met[0], of: job.met[1] })) : ""}</span>${button(`line:${job.id}`, esc(d.t("ai.showLine")), "text")}</div><div class="actions">${actions}${button("chat", icon("chat") + esc(d.t("ai.chat")), "ghost")}</div></footer></article>`;
}

function pager(d: Draw, state: AiState): string {
  const n = d.model.cards.length;
  const at = cardPlace(d.model.cards, state);
  if (!n) return `<div class="pager"><span class="nothing">${esc(d.t("ai.noCards"))}</span></div>`;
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

/** No card open: the room the sun stands in, and its planets said in words. */
const home = (d: Draw) =>
  `<div class="home"><div class="orbit"><ul class="said-only" aria-label="${esc(d.t("ai.helpers"))}">${d.model.helpers
    .map((h) => `<li>${esc(helperName(d, h))}: ${esc(helperState(d, h))}</li>`)
    .join("")}</ul></div></div>`;

function panel(id: "activity" | "jobs", title: string, summary: string, open: boolean, body: string): string {
  return `<aside data-scroll="${id}" class="panel ${id}${open ? " open" : ""}" aria-label="${esc(title)}">${button(`panel:${id}`, `<b>${esc(title)}</b>${open ? "" : `<span>${esc(summary)}</span>`}${icon(open ? "down" : "up")}`, "head", `aria-expanded="${open}"`)}${open ? body : ""}</aside>`;
}

function jobsList(d: Draw, current: string): string {
  const { jobs, helpers, ai } = d.model;
  const row = (act: string, kind: string, key: string, name: string, chosen = false) =>
    button(act, `<i class="sig ${kind}" aria-hidden="true"></i><span class="key">${esc(key)}</span><span class="title">${own(name)}</span>`, `row${chosen ? " on" : ""}`);
  const due = d.model.cards.map((c) => {
    const job = jobs.find((j) => j.id === c.job)!;
    const date = job.next && job.next.icon !== "none" ? d.f.dayAndMonth(job.next.day) : "";
    return row(`open:${job.id}`, "ask", date, job.name, job.id === current);
  }).join("");
  const working = helpers.filter((h) => h.live).map((h) => `<p class="row">${`<i class="sig live" aria-hidden="true"></i><span class="title">${esc(d.t(`helper.${h.id}`))}</span>`}</p>`).join("");
  const waiting = jobs.filter((j) => j.group === "waiting").map((j) => row(`line:${j.id}`, "wait", d.f.shortDays(j.sent ? daysFrom(j.sent, d.today) : 0), j.name)).join("");
  const limit = ai ? `<p class="using">${esc(d.t("ai.using", { name: ai.name }))}${ai.limit ? ` · ${esc(ai.limit)}` : ""}</p>` : "";
  return `<div class="list"><h2>${esc(d.t("ai.waitingOnYou"))}</h2>${due || `<p class="none">${esc(d.t("ai.nothing"))}</p>`}${working ? `<h2>${esc(d.t("ai.working"))}</h2>${working}` : ""}${waiting ? `<h2>${esc(d.t("dash.waiting"))}</h2>${waiting}` : ""}${limit}</div>`;
}

export function aiView(d: Draw, state: AiState): string {
  const { model, width, t } = d;
  if (!model.ai) {
    return `<div class="ai gate"><div class="gate-in" data-scroll="gate"><div class="solar-spot"></div><div class="plate"><h1>${esc(t("ai.needsTitle"))}</h1><ul class="fits one"><li>${icon("ok")}<span>${esc(t("ai.without"))}</span></li><li>${icon("no")}<span>${esc(t("ai.needs"))}</span></li></ul><p class="actions">${button("ai:open", esc(t("ai.choose")), "fill")}${button("view:dash", esc(t("ai.back")), "outline")}</p></div></div><div class="box off"><input disabled aria-label="${esc(t("ai.messageLabel"))}" placeholder="${esc(t("ai.messageOff"))}"></div></div>`;
  }
  const folded = width < WIDE || state.bigger;
  const rail = folded ? 0 : Math.min(Math.max(300, Math.round(width * 0.2)), Math.floor((width - 560) / 2));
  const room = Math.max(560, width - 2 * rail - 32);
  const cardWidth = Math.min(state.bigger ? 1040 : folded ? 560 : 800, folded ? width - (width < 620 ? 20 : 32) : room);
  const current = state.cardsDown ? undefined : model.cards[cardPlace(model.cards, state)];
  const open = folded
    ? { activity: state.front === "activity", jobs: state.front === "jobs" }
    : { activity: state.panels.activity ?? true, jobs: state.panels.jobs ?? true };
  const activity = `<ol class="feed">${model.activity.slice(-7).map((a) => `<li><i aria-hidden="true"></i><span>${own(a.text)}</span><time>${own(a.age)}</time></li>`).join("")}</ol>`;
  const turn = model.turn
    ? `<div class="turn">${button("chat", own(model.turn.you), "you")}<div class="reply" role="status">${icon("gem")}<span>${own(model.turn.reply)}</span></div></div>`
    : "";
  return `<div class="ai${folded ? " folded" : ""}" style="--rail:${rail}px;--card:${cardWidth}px"><div class="stage">${current ? card(d, state, current, cardWidth) : home(d)}${pager(d, state)}</div>${turn}<div class="box">${button("attach", icon("clip"), "round", named(t("ai.attach")))}<input data-act="message" maxlength="4000" aria-label="${esc(t("ai.messageLabel"))}" placeholder="${esc(t("ai.message"))}" value="${esc(state.message)}"></div>${model.ai.plan ? `<p class="plan">${esc(t("chatgpt.using"))} · ${button("ai:usage", esc(t("chatgpt.manage")), "text")}</p>` : ""}${panel("activity", t("ai.activity"), t("ai.new", { n: model.activity.length }), open.activity, activity)}${panel("jobs", t("ai.jobs"), t("ai.count", { n: model.cards.length }), open.jobs, jobsList(d, current?.job ?? ""))}</div>`;
}

export function aiBar(d: Draw, state: AiState): string {
  const { jobs, cards, ai } = d.model;
  if (!ai || !jobs.length) return "";
  const count = cards.length ? `<span class="count"><i class="sig ask" aria-hidden="true"></i>${esc(d.f.number(cards.length))}</span>` : "";
  const menu = state.allJobs
    ? `<div class="menu" data-scroll="menu">${jobs.map((j) => {
      const waits = cards.some((c) => c.job === j.id);
      return button(`${waits ? "open" : "line"}:${j.id}`, `<span>${own(j.name)}</span><i class="sig ${waits ? "ask" : "wait"}" aria-hidden="true"></i>`);
    }).join("")}</div>`
    : "";
  return `<div class="all">${button("alljobs", `${esc(d.t("top.allJobs"))}${count}${icon("next")}`, "pill", `aria-expanded="${state.allJobs}"`)}${menu}</div>`;
}
