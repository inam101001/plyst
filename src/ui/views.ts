// Small views on screen: what each one drew, its page on the dashboard and its list in Settings.
// Only the blocks' words and numbers come from a view's code; every element here is plyst's own.
import { readDay } from "../shared/applications.ts";
import type { Block, Cell, Drawn, View } from "../shared/views.ts";
import { button, esc, own, type Draw } from "./html.ts";

const drawings = new Map<string, { key: string; asked: string; drawn: Drawn | null }>();

/**
 * What the view last drew, or null before its first answer. `key` changes with anything the view
 * reads; until the new drawing arrives the old one stays, so the page does not flash.
 */
export function drawingOf(view: View, key: string, ask: (id: string) => Promise<Drawn>, arrived: () => void): Drawn | null {
  const at = drawings.get(view.id) ?? { key: "", asked: "", drawn: null };
  drawings.set(view.id, at);
  const want = `${key}\n${view.api}\n${view.code}`;
  if (at.key !== want && at.asked !== want) {
    at.asked = want;
    void ask(view.id)
      .catch((): Drawn => ({ ok: false, why: "broke" }))
      .then((drawn) => {
        if (at.asked !== want) return;
        Object.assign(at, { key: want, drawn });
        arrived();
      });
  }
  return at.drawn;
}

function cell(d: Draw, value: Cell): string {
  if (typeof value === "number") return esc(d.f.number(value));
  if (typeof value === "string") return own(value);
  return esc(d.f.dayMonthAndYear(readDay(value.day)!));
}

function block(d: Draw, one: Block): string {
  switch (one.type) {
    case "heading":
      return `<h2>${own(one.text)}</h2>`;
    case "text":
      return `<p>${own(one.text)}</p>`;
    case "numbers":
      return `<dl class="v-numbers">${one.items.map((item) => `<div><dt>${own(item.label)}</dt><dd>${cell(d, item.value)}</dd></div>`).join("")}</dl>`;
    case "bars": {
      const most = Math.max(1, ...one.items.map((item) => item.value));
      return `<ul class="v-bars">${one.items.map((item) => `<li><span>${own(item.label)}</span><i aria-hidden="true"><i style="width:${(item.value / most) * 100}%"></i></i><b>${esc(d.f.number(item.value))}</b></li>`).join("")}</ul>`;
    }
    case "table":
      return `<div class="v-table" tabindex="0"><table><thead><tr>${one.columns.map((name) => `<th scope="col">${own(name)}</th>`).join("")}</tr></thead><tbody>${one.rows.map((row) => `<tr>${row.map((value) => `<td>${cell(d, value)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    case "list":
      return `<ul class="v-list">${one.items.map((value) => `<li>${cell(d, value)}</li>`).join("")}</ul>`;
  }
}

export function output(d: Draw, drawn: Drawn | null): string {
  if (!drawn) return `<div class="v-out"><p class="muted" role="status">${esc(d.t("view.loading"))}</p></div>`;
  if (!drawn.ok) return `<div class="v-out"><p role="alert">${esc(d.t(`view.${drawn.why}`))}</p></div>`;
  if (!drawn.blocks.length) return `<div class="v-out"><p class="muted">${esc(d.t("view.nothing"))}</p></div>`;
  return `<div class="v-out">${drawn.blocks.map((one) => block(d, one)).join("")}</div>`;
}

export function reads(d: Draw, view: View): string {
  return view.reads.length
    ? d.t("view.reads", { fields: d.f.list(view.reads.map((field) => d.t(`view.field.${field}`))) })
    : d.t("view.readsCount");
}

/** The name, or its field while it is being renamed. */
function naming(d: Draw, view: View, renaming: string, typed: string | undefined, heading: "h1" | "span"): string {
  if (renaming !== view.id) return `<${heading} class="v-name">${own(view.name)}</${heading}>`;
  return `<form class="v-rename field" data-form="viewName"><input data-act="f:view-name" maxlength="40" aria-label="${esc(d.t("view.name"))}" value="${esc(typed ?? view.name)}"><button type="submit" data-act="view-name" class="fill">${esc(d.t("form.save"))}</button>${button("view-rename:", esc(d.t("form.cancel")), "outline")}</form>`;
}

const tools = (d: Draw, view: View) => [
  view.state === "proposed" ? button(`view-keep:${view.id}`, esc(d.t("view.keep")), "fill") : "",
  button(`view-rename:${view.id}`, esc(d.t("view.rename")), "outline"),
  view.state === "kept" ? button(`view-hide:${view.id}`, esc(d.t("view.hide")), "outline") : "",
  view.state === "hidden" ? button(`view-keep:${view.id}`, esc(d.t("view.show")), "outline") : "",
  button(`bin:${view.id}`, esc(d.t("view.delete")), "outline"),
].join("");

export function viewPage(d: Draw, view: View, drawn: Drawn | null, renaming: string, typed: string | undefined): string {
  return `<div class="scroll" data-scroll="view:${esc(view.id)}"><div class="v-page"><header class="v-head">${naming(d, view, renaming, typed, "h1")}<p class="v-tools">${tools(d, view)}</p></header><p class="muted">${esc(reads(d, view))} ${esc(d.t("view.limits"))}</p>${output(d, drawn)}</div></div>`;
}

export function viewsPage(d: Draw, list: View[], renaming: string, typed: string | undefined): string {
  const rows = list.length
    ? `<ul class="v-all">${list.map((view) => `<li>${naming(d, view, renaming, typed, "span")}<p class="v-tools">${tools(d, view)}</p></li>`).join("")}</ul>`
    : `<p class="muted">${esc(d.t("views.none"))}</p>`;
  return `<h1>${esc(d.t("settings.views"))}</h1>${rows}`;
}

/** The line for the newest view whose card still asks whether to keep it; `shown` is the card on screen. */
export function waitingView(d: Draw, shown?: string): string {
  const card = d.model.cards.filter((one) => one.view).at(-1);
  if (!card || card.job === shown) return "";
  return `<p class="v-ready">${esc(d.t("view.waiting"))} ${own(card.view!.name)} ${button(`open:${card.job}`, esc(d.t("view.look")), "outline")}</p>`;
}
