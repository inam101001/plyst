// The window: one view at a time behind the switch at the top left, and Settings over either.
import type { Answer } from "../backups-ipc.ts";
import { localTimeZone, wallAt } from "../shared/calendar.ts";
import { formats } from "../shared/format.ts";
import { LANGUAGES, words } from "../shared/i18n/index.ts";
import { resolveLanguage, textDirection } from "../shared/languages.ts";
import type { Settings } from "../shared/settings.ts";
import { colours, type Dial, type ReadyId } from "../shared/theme.ts";
import { aiBar, aiView, cardPlace, type AiState } from "./ai-view.ts";
import { dashboard, dashboardBar } from "./dashboard.ts";
import { backupsScreen } from "./backups.ts";
import { turn } from "./figure.ts";
import { button, esc, icon, named, type Draw } from "./html.ts";
import { asTheme, chosen, makeWish, newLook, remember, worn, type AskAi } from "./look.ts";
import { EMPTY, type Model } from "./model.ts";
import { settingsView, type SettingsPage } from "./settings.ts";

declare global {
  interface Window {
    plystHost: {
      start(): Promise<{ settings: Settings; languages: string[]; locale: string }>;
      save(settings: Settings): Promise<void>;
      overlay(color: string, symbolColor: string): void;
      backups(action: string, value?: string, more?: string): Promise<Answer>;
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
let view: "ai" | "dash" = "dash";
let page: SettingsPage | null = null;
let changed = false;
const ai: AiState = { job: "", at: 0, cardsDown: false, bigger: false, panels: {}, front: null, allJobs: false, message: "", added: {} };
const look = newLook();
// A redraw replaces the box an input method is writing into, so it waits for the word to be done.
// It also replaces the button under a press, whose click then never comes, so it waits for that too.
let composing = false;
let pressed = false;
let held = false;

// An answer about backups carries the settings as they were when it was asked for.
let saves = 0;
const save = () => {
  saves++;
  void window.plystHost.save(settings);
};
const language = () =>
  LANGUAGES.includes(settings.language) ? settings.language : resolveLanguage(host.languages, LANGUAGES);

const computerSide = (): 0 | 1 => (darkness.matches ? 1 : 0);
const shownSide = (): 0 | 1 =>
  look.side ?? (settings.side === "system" ? computerSide() : settings.side === "dark" ? 1 : 0);
const cardInFront = () => model.cards[cardPlace(model.cards, ai)];
const today = () => wallAt(Date.now(), localTimeZone());
const dayOf = ({ year, month, day }: ReturnType<typeof today>) => `${year}-${month}-${day}`;
let drawnDay = "";

const backups = backupsScreen((action, value, more) => void askBackups(action, value, more));
let answer: Answer | null = null;
let actionError: string | null = null;
let needed: string | null = null;

function drawBackups(): void {
  const tag = language();
  const f = formats(tag, host.locale);
  backups.draw({ t: words(tag, f.number), ...f }, tag, answer, actionError);
}

async function askBackups(action: string, value?: string, more?: string): Promise<void> {
  const at = saves;
  const next = await window.plystHost.backups(action, value, more);
  if (action !== "view") actionError = next.error;
  answer = next;
  // Another computer's backup was taken in, and its settings came with it.
  let changedHere = at === saves && next.settings !== null && JSON.stringify(next.settings) !== JSON.stringify(settings);
  if (changedHere) {
    Object.assign(settings, next.settings);
    // Its steps lead back to settings from before that backup. A theme being tried stays on, with
    // one step left that ends the try.
    look.undo.length = 0;
    const { theme, side, own } = settings;
    if (look.trial) look.undo.push({ theme, side, own, trial: null, shown: null });
  }
  // What needs the person opens by itself, once: they may leave it and come back.
  const why = !next.view ? "failed" : next.view.mode !== "active" ? next.view.mode : next.failure ? "failed" : null;
  if (why && why !== needed && page !== "backups") {
    page = "backups";
    ai.allJobs = false;
    changedHere = true;
    // Nobody asked for this page, so the next Space or Enter must not press a button on it.
    (document.activeElement as HTMLElement).blur();
  }
  needed = why;
  if (changedHere) render();
  if (page === "backups") {
    if (composing || pressed) held = true;
    else drawBackups();
  }
}

// Looked at again and again, which is also how another computer's newer backup is noticed.
async function watchBackups(): Promise<void> {
  // The next look comes even when this one failed, for example while a sync program holds a file.
  setTimeout(() => void watchBackups(), 3000);
  await askBackups("view");
}

function paint(): 0 | 1 {
  const dark = shownSide();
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
  if (composing || pressed) {
    held = true;
    return;
  }
  held = false;
  const dark = paint();
  const tag = language();
  const root = document.documentElement;
  root.lang = tag;
  root.dir = textDirection(tag);
  const f = formats(tag, host.locale);
  const now = today();
  drawnDay = dayOf(now);
  // The card in front makes its job the chosen one, so a card put before it cannot take its place.
  const front = view === "ai" && !ai.cardsDown ? cardInFront() : undefined;
  if (front) {
    ai.job = front.job;
    ai.at = model.cards.indexOf(front);
  }
  const d: Draw = { t: words(tag, f.number), f, model, today: now, width: document.body.clientWidth };

  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const key = focused?.dataset.act;
  const inBackups = focused !== null && backups.node.contains(focused);
  const caret = focused instanceof HTMLInputElement && focused.type !== "range" ? focused.selectionStart : null;
  // A scroller's name says what it holds, so how far down a person had read stays with that.
  const reading = focused?.dataset.scroll;
  const scrolled = new Map([...document.querySelectorAll<HTMLElement>("[data-scroll]")].map((e) => [e.dataset.scroll, e.scrollTop]));

  const bar = page ? "" : view === "ai" ? aiBar(d, ai) : dashboardBar(d);
  const gear = button("settings", icon("gear"), "round gear", `${named(d.t("top.settings"))} ${page ? 'aria-current="page"' : ""}`);
  const trying = look.trial && !page
    ? `<div class="trying" role="status"><span>${esc(d.t("look.trying"))}</span>${button("undo", esc(d.t("look.undo")), "outline")}${button("keep", esc(d.t("look.keep")), "fill")}</div>`
    : "";
  const main = page ? settingsView(d, page, settings, look, dark, Boolean(model.ai && askAi))
    : view === "ai" ? aiView(d, ai) : dashboard(d, ai.job);
  document.body.innerHTML = `<header class="bar">${toggle(d)}${bar}<span class="last">${gear}</span></header>${trying}<main class="${page ? "in-settings" : `view-${view}`}">${main}</main>`;
  const header = document.querySelector(".bar")!;
  // Measured against the padding, which is the window buttons' room; scrollWidth does not count it.
  const { left, right } = header.getBoundingClientRect();
  const { paddingLeft, paddingRight } = getComputedStyle(header);
  const all = header.querySelector(".all");
  if (all) {
    const centred = all.getBoundingClientRect();
    header.classList.toggle("inline", d.width < 620 || [...header.children].some((part) => {
      const box = part.getBoundingClientRect();
      return part !== all && box.left < centred.right + 4 && box.right > centred.left - 4;
    }));
  }
  header.classList.toggle("tall", [...header.children].some((part) => {
    const box = part.getBoundingClientRect();
    return box.left < left + parseFloat(paddingLeft) - 0.5 || box.right > right - parseFloat(paddingRight) + 0.5;
  }));

  const slot = document.querySelector("[data-backups]");
  if (slot) {
    slot.replaceWith(backups.node);
    drawBackups();
  }

  document.querySelectorAll<HTMLElement>("[data-scroll]").forEach((e) => { e.scrollTop = scrolled.get(e.dataset.scroll) ?? 0; });
  if (reading) document.querySelector<HTMLElement>(`[data-scroll="${CSS.escape(reading)}"]`)?.focus({ preventScroll: true });
  if (key) {
    let same = document.querySelector<HTMLElement>(`[data-act="${CSS.escape(key)}"]:not(div)`)
      ?? document.querySelector<HTMLElement>('.toggle [aria-pressed="true"]');
    if (same?.matches(":disabled")) {
      const controls = [...document.querySelectorAll<HTMLElement>("button, input")];
      const place = controls.indexOf(same);
      same = [...controls.slice(place + 1), ...controls.slice(0, place).reverse()].find((e) => !e.matches(":disabled")) ?? null;
    }
    same?.focus({ preventScroll: true });
    if (same instanceof HTMLInputElement && caret !== null) same.setSelectionRange(caret, caret);
  }
  if (inBackups && slot) {
    if (focused!.isConnected) focused!.focus({ preventScroll: true });
    else backups.focus(focused!.dataset.key);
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
  if (next === "dash") document.querySelector(".ln.on")?.scrollIntoView({ block: "nearest" });
}

function step(by: number): void {
  const n = model.cards.length;
  if (!n) return;
  ai.at = (cardPlace(model.cards, ai) + by + n) % n;
  ai.job = model.cards[ai.at]!.job;
}

function keep(): void {
  if (!look.trial) return;
  const typedName = document.querySelector<HTMLInputElement>('input[data-act="name"]')?.value.trim();
  const tag = language();
  remember(settings, look);
  const name = typedName || look.trial.name || words(tag, String)("look.myTheme");
  settings.own = [...settings.own, { ...look.trial, name, d: shownSide() }];
  settings.theme = `own:${settings.own.length - 1}`;
  // A wished theme made for the other side takes the window there to stay.
  if (look.side !== null && look.side !== computerSide()) settings.side = look.side ? "dark" : "light";
  look.trial = null;
  look.side = null;
  save();
}

/** Every button, by the name its `data-act` starts with. */
const ACTIONS: Record<string, (argument: string) => void> = {
  view: (to) => show(to as "ai" | "dash"),
  settings: () => { page = "look"; ai.allJobs = false; render(); },
  "page-of": (to) => { page = to as SettingsPage; render(); },
  done: () => { page = null; render(); },
  select: (id) => { ai.job = id; render(); },
  line: (id) => { ai.job = id; show("dash"); },
  talk: (id) => { ACTIONS.open!(id); },
  open: (id) => {
    ai.job = id;
    ai.cardsDown = false;
    ai.front = null;
    show("ai");
  },
  alljobs: () => { ai.allJobs = !ai.allJobs; render(); },
  page: (by) => { step(Number(by)); ai.front = null; render(); },
  cards: (to) => { ai.cardsDown = to === "down"; ai.front = null; render(); },
  bigger: () => { ai.bigger = !ai.bigger; render(); },
  panel: (id) => {
    const name = id as "activity" | "jobs";
    if (document.querySelector(".ai.folded")) ai.front = ai.front === name ? null : name;
    else ai.panels[name] = !(ai.panels[name] ?? true);
    render();
  },
  side: (side) => {
    if (side === settings.side && look.side === null) return;
    remember(settings, look);
    settings.side = side as Settings["side"];
    look.side = null;
    save();
    render();
  },
  theme: (id) => { remember(settings, look); settings.theme = id; look.trial = null; look.side = null; save(); fade(); },
  delete: (index) => {
    const at = Number(index);
    const now = chosen(settings);
    remember(settings, look);
    settings.own = settings.own.filter((_, i) => i !== at);
    settings.theme = typeof now === "string" ? now : settings.own.includes(now) ? `own:${settings.own.indexOf(now)}` : "deepSpace";
    save();
    fade();
  },
  undo: () => {
    const back = look.undo.pop();
    if (!back) return;
    const { trial, shown, ...kept } = back;
    Object.assign(settings, kept);
    look.trial = trial;
    look.side = shown;
    save();
    fade();
  },
  keep: () => { keep(); render(); },
  example: (key) => {
    look.words = words(language(), String)(key as "look.wishWarmer");
    ACTIONS.make!("");
  },
  make: () => { if (askAi && model.ai) void makeWish(settings, look, askAi, shownSide(), fade); },
  language: (tag) => { settings.language = tag; save(); render(); },
};

function press(target: EventTarget | null): void {
  const element = target instanceof Element ? target.closest<HTMLElement>("[data-act]") : null;
  if (!element || element instanceof HTMLInputElement || (element as HTMLButtonElement).disabled) return;
  const act = element.dataset.act!;
  const colon = act.indexOf(":");
  ACTIONS[colon < 0 ? act : act.slice(0, colon)]?.(colon < 0 ? "" : act.slice(colon + 1));
}

// The click is on its way, so what it changes is drawn at once.
document.addEventListener("click", () => { pressed = false; }, true);
document.addEventListener("click", (event) => {
  if (ai.allJobs && !(event.target as Element).closest(".all")) { ai.allJobs = false; render(); return; }
  press(event.target);
});

document.addEventListener("input", (event) => {
  const input = event.target as HTMLInputElement;
  const act = input.dataset.act ?? "";
  if (act === "wish") look.words = input.value;
  else if (act === "message") ai.message = input.value;
  else if (act === "add") ai.added[cardInFront()!.job] = input.value;
  else if (act === "name" && look.trial) look.trial = { ...look.trial, name: input.value };
  else if (act.startsWith("dial:")) {
    const dial = act.slice(5) as Dial;
    // One undo step for a whole drag, not one for every place it passes; the drag's end redraws.
    if (!input.dataset.moving) remember(settings, look);
    input.dataset.moving = "1";
    const from = asTheme(worn(settings, look));
    look.trial = { ...from, d: shownSide(), name: look.trial?.name ?? "", [dial]: Number(input.value) };
    paint();
  }
});

document.addEventListener("change", (event) => {
  const input = event.target as HTMLInputElement;
  if (input.dataset.act?.startsWith("dial:")) render();
});

document.addEventListener("compositionstart", () => { composing = true; });
document.addEventListener("compositionend", () => {
  composing = false;
  if (held) render();
});

const pressable = (target: EventTarget | null) =>
  target instanceof Element && target.closest("button, input, label, [data-act]") !== null;
// A click follows its release in the same turn, so what waited is drawn in a later one.
const release = () => setTimeout(() => {
  pressed = false;
  if (held) render();
});
document.addEventListener("pointerdown", (event) => {
  if (event.button === 0 && pressable(event.target)) pressed = true;
});
document.addEventListener("pointerup", release);
document.addEventListener("pointercancel", release);
addEventListener("blur", release);
// Space presses a button when it is let go; Enter does so at once.
document.addEventListener("keydown", (event) => {
  if (event.key === " " && pressable(event.target) && !(event.target instanceof HTMLInputElement)) pressed = true;
});
document.addEventListener("keyup", (event) => {
  if (event.key === " ") release();
});

document.addEventListener("keydown", (event) => {
  // Enter and Escape belong to the input method while it is writing a word.
  if (event.isComposing) return;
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
    if (first && !before.jobs.length) view = "ai";
    if (before.ai && !next.ai) view = "dash";
    if (view === "dash") changed = false;
    else if (before.jobs.length && JSON.stringify(before.jobs) !== JSON.stringify(next.jobs)) changed = true;
    render();
  },
};

render();
void watchBackups();
// Looked at every minute: one timer set for midnight stands still while a Mac sleeps.
setInterval(() => {
  if (dayOf(today()) !== drawnDay) render();
}, 60_000);
// The fonts decide how wide a label is, so the Timeline is measured again once they are in.
void document.fonts.ready.then(render);
document.fonts.addEventListener("loadingdone", render);

requestAnimationFrame(function spin(time) {
  if (!still.matches) turn(document, time);
  requestAnimationFrame(spin);
});
