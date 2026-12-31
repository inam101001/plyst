// The dashboard's other pages: one application, the form that adds or changes one, and search.
import { addDays } from "../shared/format.ts";
import { type Application, type Match, localDate, readDay, search, writeDay } from "../shared/applications.ts";
import { localTimeZone } from "../shared/calendar.ts";
import { axis, bands, colour, layout, mark, measureAfresh, track } from "./dashboard.ts";
import { button, esc, icon, named, own, type Draw } from "./html.ts";
import type { Job } from "./model.ts";

export type Pages = {
  sheet: "today" | "search" | "find" | "add" | "people" | "view";
  /** The small view whose page is open, and the one whose name is being changed. */
  view: string;
  renaming: string;
  /** The application whose page is open. */
  open: string | null;
  editing: boolean;
  /** The open application's CV and letter are shown. */
  writing: boolean;
  query: string;
  /** What is typed into the forms of the page, so that a redraw keeps it. */
  fields: Record<string, string>;
  /** Notes typed and not yet saved, by application. */
  notes: Map<string, { text: string; over: string; refused?: boolean }>;
};

const typed = (ui: Pages, name: string, otherwise = "") => ui.fields[name] ?? otherwise;

function input(ui: Pages, name: string, label: string, otherwise = "", type = "text", extra = ""): string {
  return `<label class="entry"><span>${esc(label)}</span><input data-act="f:${name}" type="${type}" maxlength="2000" value="${esc(typed(ui, name, otherwise))}" ${extra}></label>`;
}

const submit = (act: string, label: string, cls: string) => `<button type="submit" data-act="${act}" class="${cls}">${esc(label)}</button>`;

/** The fields of the form that adds an application, filled from one that is being changed. */
export const formFields = (job: Application): Record<string, string> => ({
  company: job.company, title: job.title, place: job.place, link: job.link, closes: job.closes, sent: job.sent, ad: job.ad,
});

export function formPage(d: Draw, ui: Pages, job: Application | undefined): string {
  const { t } = d;
  const heading = job ? t("job.edit") : t("top.addRole");
  return `<div class="scroll" data-scroll="form"><form class="sheet-form" data-form="saveJob" aria-labelledby="form-title"><h1 id="form-title">${esc(heading)}</h1>
<div class="pair">${input(ui, "company", t("add.company"), "", "text", "required")}${input(ui, "title", t("add.role"), "", "text", "required")}</div>
<div class="pair">${input(ui, "place", t("add.place"))}${input(ui, "link", t("add.link"), "", "text", 'inputmode="url" dir="ltr"')}</div>
<div class="pair">${input(ui, "closes", t("add.closes"), "", "date")}${input(ui, "sent", t("add.sent"), "", "date")}</div>
<label class="entry"><span>${esc(t("add.ad"))}</span><textarea data-act="f:ad" data-scroll="ad-form" rows="10" aria-describedby="ad-hint">${esc(typed(ui, "ad"))}</textarea></label><p class="hint" id="ad-hint">${esc(t("add.adHint"))}</p>
<p class="presses">${submit("form-save", job ? t("form.save") : t("add.save"), "fill")}${button("form-cancel", esc(t("form.cancel")), "outline")}</p></form></div>`;
}

const WHERE = { role: "add.role", ad: "job.ad", notes: "job.notes", contacts: "job.contacts", documents: "job.documents", dates: "job.dates" } as const;

export function results(d: Draw, jobs: Application[], query: string): string {
  const found: Match[] = search(jobs, query);
  const count = !query.trim() ? "" : found.length ? d.t("search.count", { n: found.length }) : d.t("search.none");
  const rows = found.map(({ job, where, snippet }) => {
    const line = { colour: job.colour, initials: d.model.jobs.find((one) => one.id === job.id)?.initials ?? "" } as Job;
    return `<li>${button(`job:${job.id}`, `${mark(line)}<span class="who2"><b>${own(job.company)}</b><i>${own(job.title)}</i></span><span class="where">${esc(d.t(WHERE[where]))}</span><span class="snippet">${own(snippet)}</span>`, "found")}</li>`;
  }).join("");
  return `<p class="count" role="status">${esc(count)}</p><ul>${rows}</ul>`;
}

export function searchPage(d: Draw, ui: Pages, jobs: Application[]): string {
  return `<div class="scroll search" data-scroll="search"><div class="field"><input data-act="query" type="search" maxlength="200" aria-label="${esc(d.t("search.label"))}" placeholder="${esc(d.t("search.hint"))}" value="${esc(ui.query)}"></div><div data-results>${results(d, jobs, ui.query)}</div></div>`;
}

const size = (d: Draw, bytes: number) => `${d.f.number(Math.max(1, Math.round(bytes / 1024)))} KB`;
const remove = (d: Draw, id: string, name: string) => button(`bin:${id}`, icon("no"), "round", named(d.t("job.delete", { name })));

let zones: string[] | null = null;

function dates(d: Draw, ui: Pages, job: Application): string {
  const { t, f } = d;
  const here = localTimeZone();
  zones ??= Intl.supportedValuesOf("timeZone");
  const rows = job.dates.map((date) => {
    const local = localDate(date, here);
    const name = date.name || t(date.what === "interview" ? "job.interview" : "job.otherDate");
    // Entered in another zone, the time there is said too.
    const there = local.time && local.time !== date.time ? `<small dir="auto">${esc(`${date.time} ${date.zone}`)}</small>` : "";
    return `<li><span><b>${own(name)}</b><span>${esc([f.today(readDay(local.day)), local.time].filter(Boolean).join(", "))}</span>${there}</span>${remove(d, date.id, name)}</li>`;
  }).join("");
  const option = (value: string, label: string, now: string) => `<option value="${esc(value)}" ${value === now ? "selected" : ""}>${esc(label)}</option>`;
  const kind = typed(ui, "date-what", "interview");
  const zone = typed(ui, "date-zone", here);
  return `<section aria-labelledby="h-dates"><h2 id="h-dates">${esc(t("job.dates"))}</h2><ul class="rows">${rows}</ul><form data-form="addDate" class="small">
<label class="entry"><span>${esc(t("job.kind"))}</span><select data-act="f:date-what">${option("interview", t("job.interview"), kind)}${option("other", t("job.otherDate"), kind)}</select></label>
<div class="pair">${input(ui, "date-day", t("job.day"), "", "date", "required")}${input(ui, "date-time", t("job.time"), "", "time")}</div>
<label class="entry"><span>${esc(t("job.zone"))}</span><select data-act="f:date-zone" dir="ltr">${[...new Set([here, ...zones])].map((one) => option(one, one, zone)).join("")}</select></label>
${input(ui, "date-name", t("job.label"))}<p class="presses">${submit("date-add", t("job.addDate"), "outline")}</p></form></section>`;
}

function contacts(d: Draw, ui: Pages, job: Application, others: string): string {
  const rows = job.contacts.map((c) =>
    `<li><span><b>${own(c.name)}</b><span>${own(c.role)}</span><span>${own(c.reach)}</span></span><span class="presses">${button(`h:about:${c.id}|${job.id}`, esc(d.t("people.write")), "text", `aria-label="${esc(`${d.t("people.write")}: ${c.name}`)}"`)}${remove(d, c.id, c.name)}</span></li>`).join("");
  return `<section aria-labelledby="h-contacts"><h2 id="h-contacts">${esc(d.t("job.contacts"))}</h2><ul class="rows">${rows}</ul><form data-form="addContact" class="small">${input(ui, "contact-name", d.t("job.contactName"), "", "text", "required")}${input(ui, "contact-role", d.t("job.contactRole"))}${input(ui, "contact-reach", d.t("job.contactReach"))}<p class="presses">${submit("contact-add", d.t("job.addContact"), "outline")}</p></form>${others}</section>`;
}

function documents(d: Draw, job: Application): string {
  const rows = job.documents.map((document) =>
    `<li><span><b>${own(document.name)}</b><span dir="ltr">${esc(size(d, document.size))}</span></span><span class="presses">${button(`open-doc:${document.id}`, esc(d.t("job.open")), "text", `aria-label="${esc(`${d.t("job.open")}: ${document.name}`)}"`)}${button(`save-doc:${document.id}`, esc(d.t("job.saveCopy")), "text", `aria-label="${esc(`${d.t("job.saveCopy")}: ${document.name}`)}"`)}${remove(d, document.id, document.name)}</span></li>`).join("");
  return `<section aria-labelledby="h-documents"><h2 id="h-documents">${esc(d.t("job.documents"))}</h2><ul class="rows">${rows}</ul><p class="presses">${button(`add-doc:${job.id}`, icon("clip") + esc(d.t("job.addFile")), "outline")}</p></section>`;
}

/** The presses that move an application on, the one that fits best filled. */
function presses(d: Draw, ui: Pages, job: Application, line: Job): string {
  const { t } = d;
  const act = (what: string, key: Parameters<Draw["t"]>[0], cls = "outline") => button(`mark:${what}`, esc(t(key)), cls);
  const trash = button(`bin:${job.id}`, esc(t("job.deleteJob")), "ghost");
  const undo = line.undo ? button(`undo-mark:${job.id}`, icon("undo") + esc(t("look.undo")), "outline") : "";
  if (job.ended) return `${undo || button(`reopen:${job.id}`, esc(t("act.reopen")), "fill")}${trash}`;
  const main = !job.sent ? act("sent", "act.sent", "fill")
    : act("followed", "act.followed", line.group === "needs" ? "fill" : "outline") + act("replied", "act.replied");
  const aside = job.aside > writeDay(d.today)
    ? `<span class="hint">${esc(t("dash.backOn", { date: d.f.dayAndMonth(readDay(job.aside)) }))}</span>${button(`back:${job.id}`, esc(t("act.back")), "outline")}`
    : `<form class="aside" data-form="aside"><label><span>${esc(t("act.asideUntil"))}</span><input data-act="f:aside" type="date" required value="${esc(typed(ui, "aside", writeDay(addDays(d.today, 7))))}"></label>${submit("aside-do", t("act.aside"), "outline")}</form>`;
  const write = button(`write:${job.id}`, icon("pen") + esc(t("write.title")), "outline");
  return `${undo}${main}${write}${aside}${act(job.sent ? "rejected" : "notForMe", job.sent ? "act.rejected" : "act.notForMe")}${trash}`;
}

export function jobPage(d: Draw, ui: Pages, job: Application, line: Job, introducers = ""): string {
  const { t } = d;
  measureAfresh();
  const g = layout(d.width, d.f.today(d.today));
  const openLink = /^https?:\/\//i.test(job.link) ? button(`open-link:${job.id}`, icon("link") + esc(t("job.openLink")), "outline") : "";
  const head = `<div class="jhead">${button("today", icon("back"), "round", named(t("job.back")))}${mark(line)}<div><h1>${own(job.company)}</h1><p>${own([job.title, job.place].filter(Boolean).join(", "))}</p></div><span class="presses">${openLink}${button(`edit:${job.id}`, icon("pen") + esc(t("job.edit")), "outline")}</span></div>`;
  const next = line.next?.label || line.done?.label || "";
  const name = g.narrow ? "" : `<span class="nm"><span><b>${own(next)}</b></span></span>`;
  const own_line = `<div class="sheet own-line" aria-hidden="true">${axis(d, g)}${bands(d, g)}<div class="ln" style="${colour(line)}">${name}<div class="track">${track(d, g, line)}</div></div></div>`;
  const ad = job.ad.trim()
    ? `<div class="adtext" tabindex="0" data-scroll="ad:${esc(job.id)}" dir="auto" role="group" aria-labelledby="h-ad">${esc(job.ad)}</div>`
    : `<p class="hint">${esc(t("job.noAd"))}</p>`;
  const notes = `<section aria-labelledby="h-notes"><h2 id="h-notes">${esc(t("job.notes"))}</h2><textarea data-act="notes:${esc(job.id)}" data-scroll="notes:${esc(job.id)}" rows="6" dir="auto" aria-labelledby="h-notes">${esc(ui.notes.get(job.id)?.text ?? job.notes)}</textarea></section>`;
  return `<div class="scroll" data-scroll="job:${esc(job.id)}">${head}${own_line}<div class="acts">${presses(d, ui, job, line)}</div><div class="parts"><div><section aria-labelledby="h-ad"><h2 id="h-ad">${esc(t("job.ad"))}</h2>${ad}</section>${notes}</div><div>${dates(d, ui, job)}${documents(d, job)}${contacts(d, ui, job, introducers)}</div></div></div>`;
}
