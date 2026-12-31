// The Timeline: one line per job under shared days, with today as the wide band. Every position is
// measured from the side reading starts on, so a right-to-left window mirrors by itself.
import { apart, addDays, daysFrom } from "../shared/format.ts";
import type { View } from "../shared/views.ts";
import { button, esc, icon, named, own, type Draw } from "./html.ts";
import { waitingView } from "./views.ts";
import { endedToday, type Job } from "./model.ts";

type Layout = { width: number; narrow: boolean; names: number; start: number; band: number; past: number; days: number; day: number };

/** `today` is the date as the band shows it. In some languages it needs more than the band's usual width. */
export function layout(width: number, today = ""): Layout {
  const narrow = width < 620;
  const names = narrow ? 0 : 208;
  const start = names + (narrow ? 8 : 10);
  const band = Math.max(narrow ? 190 : 200, Math.ceil(textWidth(today)) + 24);
  const room = width - start - band - 14;
  const past = room - 384 >= 120 ? Math.min(196, room - 384) : 0;
  const days = Math.min(28, Math.max(4, Math.floor((room - past) / 32)));
  return { width, narrow, names, start, band, past, days, day: Math.max(0, (room - past) / days) };
}

/** Where a day starts, counted from today (0). Days before it are packed tighter. */
function x(g: Layout, day: number): number {
  if (day < 0) return Math.max(g.start, g.start + g.past + day * 13);
  if (day === 0) return g.start + g.past;
  return g.start + g.past + g.band + Math.min(day - 1, g.days) * g.day;
}

const at = (start: number, width?: number) =>
  `inset-inline-start:${start}px${width === undefined ? "" : `;width:${Math.max(0, width)}px`}`;

const measure = document.createElement("canvas").getContext("2d")!;
const widths = new Map<string, number>();
// Kept, because hundreds of lines ask for the same few labels and reading the font costs each time.
let family = "";
function textWidth(text: string): number {
  const key = `${family} ${text}`;
  let width = widths.get(key);
  if (width === undefined) {
    measure.font = `500 13.5px ${family}`;
    widths.set(key, width = measure.measureText(text).width);
  }
  return width;
}

/** Called before lines are drawn: a new language or a font that has arrived changes every width. */
export function measureAfresh(): void {
  family = getComputedStyle(document.body).fontFamily;
  widths.clear();
}

function axis(d: Draw, g: Layout): string {
  let days = "";
  if (g.past) {
    for (const day of [-14, -7]) {
      if (-day * 13 <= g.past) days += `<span class="ax-past" style="${at(x(g, day))}">${esc(d.f.dayAndMonth(addDays(d.today, day)))}</span>`;
    }
  }
  for (let day = 1; day <= g.days; day++) {
    const date = addDays(d.today, day);
    days += `<span class="ax-day" style="${at(x(g, day), g.day)}"><i>${esc(d.f.weekday(date))}</i><b>${esc(d.f.dayNumber(date).replace("日", ""))}</b></span>`;
  }
  return `<div class="ax" aria-hidden="true">${days}<span class="ax-now" style="${at(x(g, 0), g.band)}"><b>${esc(d.t("dash.today"))}</b><i>${esc(d.f.today(d.today))}</i></span></div>`;
}

function bands(d: Draw, g: Layout): string {
  let html = `<div class="band" style="${at(x(g, 0), g.band)}"></div>`;
  for (let day = 1; day <= g.days; day++) {
    const date = addDays(d.today, day);
    const weekday = new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
    if (weekday === 0 || weekday === 6) html += `<div class="weekend" style="${at(x(g, day), g.day)}"></div>`;
  }
  return html;
}

function ahead(d: Draw, g: Layout, job: Job): string {
  const next = job.next;
  if (!next) return "";
  const from = x(g, 1);
  // What is due today or overdue stands on the first day after the band, clear of today's own step.
  const day = Math.max(1, daysFrom(d.today, next.day));
  const out = day > g.days;
  const node = next.icon === "none" ? from : x(g, day) + g.day / 2;
  const end = out || next.icon === "none" ? g.width - 12 : node;
  const dashed = job.group === "waiting" ? " dashed" : "";
  const label = textWidth(next.label) + 26;
  const before = out || next.icon === "none" || node + label > g.width - 6;
  const sign = out || next.icon === "none" ? "" : `<span class="sign ${next.icon === "talk" ? "" : "hollow"}" style="${at(node - 12)}">${icon(next.icon)}</span>`;
  if (before && end - from > label) {
    return `<span class="run" style="${at(from, end - from - (sign ? 14 : 0))}"><i class="rail${dashed}"></i><span class="note">${own(next.label)}</span></span>${sign}`;
  }
  return `<i class="rail${dashed}" style="${at(from, end - from)}"></i>${sign}${sign ? `<span class="note after" style="${at(node + 13, g.width - node - 17)}">${own(next.label)}</span>` : ""}`;
}

/** One job's line without its name: what happened, today, and what comes next. */
export function track(d: Draw, g: Layout, job: Job, first = false): string {
  const now = x(g, 0);
  let html = "";
  if (job.group !== "waiting") {
    // What happened today is told by the box in the band.
    const past = (job.past ?? []).map((event) => ({ day: daysFrom(d.today, event.day), label: event.label })).filter((event) => event.day < 0);
    if (g.past && past.length) {
      const first = x(g, past[0]!.day);
      html += `<i class="rail" style="${at(first, now + 8 - first)}"></i>`;
      // Of events that stand too close for two labels, only the later keeps its own. A last event
      // of the past two days has its label end at today, so the one before has to stop short of it.
      const last = past.at(-1)!;
      const besideToday = last.day > -3;
      html += past.map((event, i) => {
        const here = x(g, event.day);
        const nextAt = i + 1 === past.length ? now
          : besideToday && i + 2 === past.length ? Math.min(x(g, last.day), now - 4 - textWidth(last.label))
            : x(g, past[i + 1]!.day);
        const label = besideToday && i + 1 === past.length ? `<span class="label" style="inset-inline-end:${g.width - now + 4}px">${own(event.label)}</span>`
          : nextAt - here > textWidth(event.label) ? `<span class="label" style="${at(here)}">${own(event.label)}</span>` : "";
        return `<i class="dot event" style="${at(here + 6)}"></i>${label}`;
      }).join("");
    }
    if (job.step) {
      html += `<i class="rail" style="${at(now, g.band)}"></i><span class="due${first ? " first" : ""}" style="${at(now + 7, g.band - 14)}">${icon(job.step.icon)}<b>${job.step.time ? `${esc(job.step.time)} ` : ""}${own(job.step.label)}</b><span>${esc(d.t("dash.minutes", { n: job.step.minutes }))}</span></span>`;
    } else if (job.done) {
      // Room at the end of the box for the Undo button that lies over it.
      html += `<span class="due done" style="${at(now + 7, g.band - 14)}">${icon(job.done.no ? "no" : "ok")}<b>${own(job.done.label)}</b></span>`;
    }
  } else {
    const sent = job.sent ? daysFrom(d.today, job.sent) : 0;
    if (g.past) {
      html += `<span class="sign hollow" style="${at(x(g, sent) - 6)}">${icon("send")}</span>`;
      for (let day = Math.max(sent + 1, -Math.ceil(g.past / 13)); day < 0; day++) {
        if (x(g, day) > x(g, sent) + 12) html += `<i class="dot" style="${at(x(g, day) + 8)}"></i>`;
      }
    }
    html += `<i class="dot" style="${at(now + 16)}"></i><span class="silent" style="${at(now + 28, g.band - 32)}">${esc(d.t("dash.silent", { n: job.silent ?? 0 - sent }))}</span>`;
  }
  return job.group === "ended" ? html : html + ahead(d, g, job);
}

export const colour = (job: Job) => `--c:var(--c${job.colour % 8});--o:var(--o${job.colour % 8})`;
export const mark = (job: Job) => `<span class="mark" style="${colour(job)}" aria-hidden="true">${esc(job.initials)}</span>`;

export { axis, bands };

/** A line as one sentence, which is what a screen reader says for it. */
function spoken(d: Draw, job: Job): string {
  const today = (job.step && [job.step.time, job.step.label].filter(Boolean).join(" ")) ?? job.done?.label
    ?? (job.group !== "waiting" || !job.sent ? "" : d.t("dash.silent", { n: job.silent ?? daysFrom(job.sent, d.today) }));
  return d.t("dash.lineSpoken", { name: job.name, title: job.title, today, next: job.next?.label ?? "" });
}

function line(d: Draw, g: Layout, job: Job, chosen: boolean, first: boolean): string {
  const name = `${mark(job)}<span><b>${own(job.name)}</b><i>${own(job.title)}</i></span>`;
  const undo = job.group === "done" ? button(`undo-mark:${job.id}`, icon("undo"), "round undo", `style="${at(x(g, 0) + g.band - 42)}" ${named(d.t("dash.undoFor", { name: job.name }))}`) : "";
  return `<div class="ln${chosen ? " on" : ""}" style="${colour(job)}">${button(`select:${job.id}`, name, "nm", `style="width:${g.narrow ? g.width - 16 : g.names - 6}px" aria-label="${esc(spoken(d, job))}" ${chosen ? 'aria-current="true"' : ""}`)}<div class="track" data-act="select:${esc(job.id)}" aria-hidden="true">${track(d, g, job, first)}</div>${undo}</div>`;
}

/** The chosen job: its steps, what the profile meets, and the way to the AI view. */
function chosenPanel(d: Draw, job: Job): string {
  const steps = job.steps.map((s) =>
    `<li class="${s.state}"><span class="step">${s.state === "later" ? "" : icon(s.state === "done" ? "ok" : "go")}</span><b>${own(s.name)}</b><span>${own(s.detail)}</span></li>`).join("");
  const met = job.met ? `<span class="met">${esc(d.t("dash.needsMet", { n: job.met[0], of: job.met[1] }))}</span>` : "";
  const talk = d.model.ai ? button(`talk:${job.id}`, icon("talk") + esc(d.t("dash.talk")), "quiet") : "";
  const back = (job.undo ? button(`undo-mark:${job.id}`, icon("undo") + esc(d.t("look.undo")), "quiet") : "")
    + (job.group === "aside" ? button(`back:${job.id}`, esc(d.t("act.back")), "quiet") : "");
  const open = button(`job:${job.id}`, esc(d.t("job.open")), "quiet", `aria-label="${esc(`${d.t("job.open")}: ${job.name}`)}"`);
  return `<section class="chosen" data-scroll="chosen:${esc(job.id)}" aria-label="${esc(d.t("dash.chosen"))}"><div class="who">${mark(job)}<div><b>${own(job.name)}</b><span>${own(job.title)}<br>${own(job.place)}</span></div></div><ul class="steps">${steps}</ul><div class="side">${met}${back}${talk}${open}</div></section>`;
}

function group(d: Draw, g: Layout, title: string, jobs: Job[], selected: string, first?: Job, note = ""): string {
  if (!jobs.length) return "";
  return `<div class="group"><h3>${esc(title)}</h3><span>${esc(d.f.number(jobs.length))}</span>${note}</div>${jobs.map((job) => line(d, g, job, job.id === selected, job === first)).join("")}`;
}

/** Two made-up lines that show how to read the Timeline before there is anything on it. */
function examples(d: Draw, g: Layout): string {
  const jobs: Job[] = [
    { id: "reply", name: d.t("dash.exampleReply"), initials: "1", title: d.t("dash.exampleStop"), place: "", colour: 1, group: "needs",
      past: [{ day: addDays(d.today, -12), label: d.t("dash.found") }], step: { label: d.t("dash.exampleStep"), icon: "ok", minutes: 1 },
      next: { day: addDays(d.today, 3), icon: "talk", label: "" }, steps: [] },
    { id: "silent", name: d.t("dash.exampleSilent"), initials: "2", title: d.t("dash.exampleDay"), place: "", colour: 5, group: "waiting",
      sent: addDays(d.today, -9), next: { day: addDays(d.today, 6), icon: "mail", label: d.t("dash.writeAgain") }, steps: [] },
  ];
  return jobs.map((job) =>
    `<div class="ln example" style="${colour(job)}"><span class="nm" style="width:${g.narrow ? g.width - 16 : g.names - 6}px">${mark(job)}<span><b>${own(job.name)}</b><i>${own(job.title)}</i></span></span><div class="track" aria-hidden="true">${track(d, g, job)}</div></div>`).join("");
}

/** The next date of anything that waits, which the headline names on a day with nothing to do. */
function upcoming(d: Draw, jobs: Job[]): string {
  const [first] = jobs
    .filter((job) => job.group !== "needs" && job.next && job.next.icon !== "none")
    .sort((a, b) => daysFrom(b.next!.day, a.next!.day));
  return first ? d.t("dash.next", { name: apart(first.name), what: apart(first.next!.label) }) : "";
}

export function dashboard(d: Draw, selected: string, link = ""): string {
  measureAfresh();
  const g = layout(d.width, d.f.today(d.today));
  const { jobs, night } = d.model;
  const sheet = (inner: string) => `<div class="sheet" role="group" aria-label="${esc(d.t("dash.timeline"))}">${axis(d, g)}${bands(d, g)}${inner}</div>`;
  const hero = (title: string, text: string, aside = "") => `<div class="hero"><div><h1>${esc(title)}</h1><p>${esc(text)}</p>${waitingView(d)}</div>${aside}</div>`;
  if (!jobs.length) {
    const start = `<form class="start field" data-form="start"><input data-act="f:start-link" inputmode="url" maxlength="2000" aria-label="${esc(d.t("add.link"))}" placeholder="https://" value="${esc(link)}"><button type="submit" data-act="start-add" class="fill">${esc(d.t("top.addRole"))}</button></form>`;
    return `<div class="scroll" data-scroll="dash">${hero(d.t("dash.emptyTitle"), d.t("dash.emptyText"))}${start}${sheet(`<div class="group"><h3>${esc(d.t("dash.howLine"))}</h3><span>${esc(d.t("dash.example"))}</span></div>${examples(d, g)}`)}</div>`;
  }
  const needs = jobs.filter((job) => job.group === "needs");
  const waiting = jobs.filter((job) => job.group === "waiting");
  const due = needs.filter((job) => job.step);
  const minutes = due.reduce((sum, job) => sum + job.step!.minutes, 0);
  const title = due.length ? d.t("dash.headline", { n: due.length, m: minutes }) : d.t(endedToday(jobs) ? "dash.headlinePlain" : "dash.headlineNone");
  const lastNight = night ? `<p class="night">${icon("moon")}${esc(d.t("dash.lastNight", { read: night.read, kept: night.kept }))}</p>` : "";
  const chosen = jobs.find((job) => job.id === selected) ?? needs[0] ?? waiting[0] ?? jobs[0]!;
  const dots = g.past ? `<span>${esc(d.t("dash.oneDot"))}</span>` : "";
  const of = (name: Job["group"]) => jobs.filter((job) => job.group === name);
  const lines = group(d, g, d.t("dash.needsYou"), needs, chosen.id, due[0])
    + group(d, g, d.t("dash.done"), of("done"), chosen.id)
    + group(d, g, d.t("dash.waiting"), waiting, chosen.id, undefined, dots)
    + group(d, g, d.t("dash.aside"), of("aside"), chosen.id)
    + group(d, g, d.t("dash.ended"), of("ended"), chosen.id);
  return `<div class="scroll" data-scroll="dash">${hero(title, due.length ? due[0]!.why ?? "" : upcoming(d, jobs), lastNight)}${sheet(lines)}</div>${chosenPanel(d, chosen)}`;
}

/** `on`: the page shown, or the id of the view whose page it is. A kept view is a tab after People. */
export function dashboardBar(d: Draw, on: string, kept: View[] = [], owed = 0): string {
  const tab = (id: "today" | "search" | "find-jobs" | "people", key: "top.today" | "top.search" | "top.find" | "top.people", count = "") =>
    button(id, esc(d.t(key)) + count, "pill", on === (id === "find-jobs" ? "find" : id) ? 'aria-current="page"' : "");
  const add = button("add", `${icon("plus")}<span>${esc(d.t("top.addRole"))}</span>`, "add-role", `${named(d.t("top.addRole"))} ${on === "add" ? 'aria-current="page"' : ""}`);
  return `<span class="tabs">${tab("today", "top.today")}${tab("search", "top.search")}${tab("find-jobs", "top.find")}${tab("people", "top.people", owed ? `<em><i class="sig ask" aria-hidden="true"></i>${esc(d.f.number(owed))}</em>` : "")}${kept.map((view) => button(`show-view:${view.id}`, own(view.name), "pill view-tab", `title="${esc(view.name)}" ${on === view.id ? 'aria-current="page"' : ""}`)).join("")}</span><span class="end">${add}</span>`;
}
