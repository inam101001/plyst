// The window: one view at a time behind the switch at the top left, and Settings over either.
import { localTimeZone, wallAt } from "../shared/calendar.ts";
import { formats } from "../shared/format.ts";
import { LANGUAGES, words } from "../shared/i18n/index.ts";
import { resolveLanguage, textDirection } from "../shared/languages.ts";
import type { Settings } from "../shared/settings.ts";
import { colours, type Dial, type ReadyId } from "../shared/theme.ts";
import { aiBar, aiView, type AiState } from "./ai-view.ts";
import { dashboard, dashboardBar } from "./dashboard.ts";
import { turn } from "./figure.ts";
import { button, esc, icon, named, type Draw } from "./html.ts";
import { asTheme, chosen, makeWish, newLook, remember, worn, type AskAi } from "./look.ts";
import { EMPTY, type Model } from "./model.ts";
import { settingsView, type SettingsPage } from "./settings.ts";

declare global {
  interface Window {
    plystHost: {
      start(): Promise<{ settings: Settings; languages: string[]; locale: string; platform: string }>;
      save(settings: Settings): Promise<void>;
      overlay(color: string, symbolColor: string): void;
    };
    /** Where the parts that keep jobs and connect an AI hand the window what to draw. */
    plyst: { show(model: Model, askAi?: AskAi): void };
  }
}

const host = await window.plystHost.start();
const settings = host.settings;
const darkness = matchMedia("(prefers-color-scheme: dark)");
const still = matchMedia("(prefers-reduced-motion: reduce)");

let model: Model = EMPTY;
let askAi: AskAi | undefined;
// Without an AI there is nothing to answer in the AI view, so the dashboard opens first.
let view: "ai" | "dash" = model.ai ? "ai" : "dash";
let page: SettingsPage | null = null;
let selected = "";
let changed = false;
const ai: AiState = { card: 0, cardsDown: false, bigger: false, panels: {}, allJobs: false };
const look = newLook();

const save = () => void window.plystHost.save(settings);
const language = () =>
  LANGUAGES.includes(settings.language) ? settings.language : resolveLanguage(host.languages, LANGUAGES);

function paint(): 0 | 1 {
  const dark = darkness.matches ? 1 : 0;
  const v = colours(worn(settings, look), dark);
  const root = document.documentElement;
  for (const [name, value] of Object.entries(v)) root.style.setProperty(`--${name}`, value);
  root.style.colorScheme = dark ? "dark" : "light";
  window.plystHost.overlay(v.b0!, v.f2!);
  return dark;
}

function toggle(d: Draw): string {
  const waiting = model.ai ? model.cards.length : 0;
  const aiName = !model.ai ? d.t("view.aiOff") : waiting ? d.t("view.aiWaiting", { n: waiting }) : d.t("view.ai");
  const aiSign = !model.ai ? `<em>${esc(d.t("view.off"))}</em>`
    : waiting ? `<em><i class="sig ask" aria-hidden="true"></i>${esc(d.f.number(waiting))}</em>` : "";
  const dot = changed && view === "ai" ? '<i class="sig live" aria-hidden="true"></i>' : "";
  const half = (id: "ai" | "dash", content: string, label: string) =>
    button(`view:${id}`, content, "pill", `aria-pressed="${view === id}" aria-label="${esc(label)}" title="${esc(`${label}. Ctrl+Tab`)}"`);
  return `<div class="toggle" role="group" aria-label="${esc(d.t("view.group"))}">${half("ai", esc(d.t("view.ai")) + aiSign, aiName)}${half("dash", esc(d.t("view.dashboard")) + dot, dot ? d.t("view.changed") : d.t("view.dashboard"))}</div>`;
}

function render(): void {
  const dark = paint();
  const tag = language();
  const root = document.documentElement;
  root.lang = tag;
  root.dir = textDirection(tag);
  root.dataset.platform = host.platform;
  const f = formats(tag, host.locale);
  const now = wallAt(Date.now(), localTimeZone());
  const d: Draw = { t: words(tag, f.number), f, model, today: now, width: document.body.clientWidth, rtl: root.dir === "rtl" };

  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const key = focused?.dataset.act;
  const caret = focused instanceof HTMLInputElement && focused.type !== "range" ? focused.selectionStart : null;
  const scrolled = [...document.querySelectorAll(".scroll, .body")].map((e) => e.scrollTop);
  const typed = new Map([...document.querySelectorAll<HTMLInputElement>('input[data-act="add"], input[data-act="message"]')].map((e) => [e.dataset.act, e.value]));

  const bar = page ? "" : view === "ai" ? aiBar(d, ai) : dashboardBar(d);
  const gear = button("settings", icon("gear"), "round gear", `${named(d.t("top.settings"))} ${page ? 'aria-current="page"' : ""}`);
  const trying = look.trial && !page
    ? `<div class="trying" role="status"><span>${esc(d.t("look.trying"))}</span>${button("undo", esc(d.t("look.undo")), "outline")}${button("keep", esc(d.t("look.keep")), "fill")}</div>`
    : "";
  const main = page ? settingsView(d, page, settings, look, dark, Boolean(model.ai && askAi))
    : view === "ai" ? aiView(d, ai) : dashboard(d, selected);
  document.body.innerHTML = `<header class="bar">${toggle(d)}${bar}<span class="last">${gear}</span></header>${trying}<main class="${page ? "in-settings" : `view-${view}`}">${main}</main>`;

  document.querySelectorAll(".scroll, .body").forEach((e, i) => { e.scrollTop = scrolled[i] ?? 0; });
  for (const [act, value] of typed) {
    const input = document.querySelector<HTMLInputElement>(`input[data-act="${act}"]`);
    if (input) input.value = value;
  }
  if (key) {
    const same = document.querySelector<HTMLElement>(`[data-act="${CSS.escape(key)}"]:not(div)`)
      ?? document.querySelector<HTMLElement>('.toggle [aria-pressed="true"]');
    same?.focus({ preventScroll: true });
    if (same instanceof HTMLInputElement && caret !== null) same.setSelectionRange(caret, caret);
  }
  turn(document, still.matches ? 0 : performance.now());
}

/** A new theme fades in; with reduced motion it cuts. */
function fade(): void {
  if (still.matches) render();
  else document.startViewTransition(render);
}

function show(next: "ai" | "dash"): void {
  view = next;
  page = null;
  ai.allJobs = false;
  if (next === "dash") changed = false;
  render();
}

function step(by: number): void {
  const n = model.cards.length;
  if (n) ai.card = (ai.card + by + n) % n;
}

function keep(): void {
  if (!look.trial) return;
  const typedName = document.querySelector<HTMLInputElement>('input[data-act="name"]')?.value.trim();
  const tag = language();
  look.trial = { ...look.trial, name: typedName || look.trial.name || words(tag, String)("look.myTheme") };
  settings.own = [...settings.own, look.trial].slice(-50);
  settings.theme = `own:${settings.own.length - 1}`;
  look.trial = null;
  look.undo = [];
  save();
}

/** Every button, by the name its `data-act` starts with. */
const ACTIONS: Record<string, (argument: string) => void> = {
  view: (to) => show(to as "ai" | "dash"),
  settings: () => { page = "look"; ai.allJobs = false; render(); },
  "page-of": (to) => { page = to as SettingsPage; render(); },
  done: () => { page = null; render(); },
  select: (id) => { selected = id; render(); },
  line: (id) => { selected = id; show("dash"); },
  talk: (id) => { ACTIONS.open!(id); },
  open: (id) => {
    const at = model.cards.findIndex((c) => c.job === id);
    if (at >= 0) { ai.card = at; ai.cardsDown = false; }
    show("ai");
  },
  alljobs: () => { ai.allJobs = !ai.allJobs; render(); },
  page: (by) => { step(Number(by)); render(); },
  cards: (to) => { ai.cardsDown = to === "down"; render(); },
  bigger: () => { ai.bigger = !ai.bigger; render(); },
  panel: (id) => {
    const name = id as "activity" | "jobs";
    ai.panels[name] = !document.querySelector(`.panel.${name}`)!.classList.contains("open");
    render();
  },
  side: (side) => { settings.side = side as Settings["side"]; save(); render(); },
  theme: (id) => { remember(settings, look); settings.theme = id; look.trial = null; save(); fade(); },
  delete: (index) => {
    const at = Number(index);
    const now = chosen(settings);
    settings.own = settings.own.filter((_, i) => i !== at);
    settings.theme = typeof now === "string" ? now : settings.own.includes(now) ? `own:${settings.own.indexOf(now)}` : "deepSpace";
    look.undo = [];
    save();
    fade();
  },
  undo: () => {
    const back = look.undo.pop();
    if (!back) return;
    look.trial = back.trial;
    settings.theme = back.theme;
    save();
    fade();
  },
  keep: () => { keep(); render(); },
  example: (key) => {
    look.words = words(language(), String)(key as "look.wishWarmer");
    ACTIONS.make!("");
  },
  make: () => { if (askAi && model.ai) void makeWish(settings, look, askAi, fade); },
  language: (tag) => { settings.language = tag; save(); render(); },
};

function press(target: EventTarget | null): void {
  const element = target instanceof Element ? target.closest<HTMLElement>("[data-act]") : null;
  if (!element || element instanceof HTMLInputElement || (element as HTMLButtonElement).disabled) return;
  const act = element.dataset.act!;
  const colon = act.indexOf(":");
  ACTIONS[colon < 0 ? act : act.slice(0, colon)]?.(colon < 0 ? "" : act.slice(colon + 1));
}

document.addEventListener("click", (event) => {
  if (ai.allJobs && !(event.target as Element).closest(".all")) { ai.allJobs = false; render(); return; }
  press(event.target);
});

document.addEventListener("input", (event) => {
  const input = event.target as HTMLInputElement;
  const act = input.dataset.act ?? "";
  if (act === "wish") look.words = input.value;
  else if (act === "name" && look.trial) look.trial = { ...look.trial, name: input.value };
  else if (act.startsWith("dial:")) {
    const dial = act.slice(5) as Dial;
    // One undo step for a whole drag, not one for every place it passes; the drag's end redraws.
    if (!input.dataset.moving) remember(settings, look);
    input.dataset.moving = "1";
    const from = asTheme(worn(settings, look));
    look.trial = { ...from, name: look.trial?.name ?? "", [dial]: Number(input.value) };
    paint();
  }
});

document.addEventListener("change", (event) => {
  const input = event.target as HTMLInputElement;
  if (input.dataset.act?.startsWith("dial:")) render();
});

document.addEventListener("keydown", (event) => {
  const target = event.target as HTMLElement;
  if (event.ctrlKey && event.key === "Tab") {
    event.preventDefault();
    if (page) { page = null; render(); }
    else show(view === "ai" ? "dash" : "ai");
    return;
  }
  if (event.key === "Enter" && target.dataset.act === "wish") {
    event.preventDefault();
    ACTIONS.make!("");
    return;
  }
  if (event.key === "Escape") {
    if (ai.allJobs) { ai.allJobs = false; render(); }
    else if (page) { page = null; render(); }
    return;
  }
  if (event.ctrlKey && !page && view === "ai" && (event.key === "1" || event.key === "2")) {
    document.querySelector<HTMLElement>(`[data-act="choose:${Number(event.key) - 1}"]`)?.click();
    return;
  }
  if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "l") {
    document.querySelector<HTMLElement>('input[data-act="add"]')?.focus();
    return;
  }
  // Up and Down move between the names on the dashboard.
  const by = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
  if (by && target.classList.contains("nm")) {
    event.preventDefault();
    const names = [...document.querySelectorAll<HTMLElement>("button.nm")];
    const next = names[(names.indexOf(target) + by + names.length) % names.length]!;
    next.focus();
    next.click();
    document.querySelector<HTMLElement>('.nm[aria-current="true"]')?.focus();
  }
});

darkness.addEventListener("change", render);
still.addEventListener("change", render);
let resizing = 0;
addEventListener("resize", () => {
  cancelAnimationFrame(resizing);
  resizing = requestAnimationFrame(render);
});

window.plyst = {
  show(next, ask) {
    const first = !model.ai && next.ai;
    const before = model;
    model = next;
    askAi = ask;
    ai.card = Math.min(ai.card, Math.max(0, next.cards.length - 1));
    if (first && !before.jobs.length) view = "ai";
    if (!next.ai) view = "dash";
    changed = view === "ai" && before.jobs.length > 0 && JSON.stringify(before.jobs) !== JSON.stringify(next.jobs);
    render();
  },
};

render();
// The fonts decide how wide a label is, so the Timeline is measured again once they are in.
void document.fonts.ready.then(render);
document.fonts.addEventListener("loadingdone", render);

requestAnimationFrame(function spin(time) {
  if (!still.matches) turn(document, time);
  requestAnimationFrame(spin);
});
