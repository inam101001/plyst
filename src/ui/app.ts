// The window: one view at a time behind the switch at the top left, and Settings over either.
import type { Reply } from "../applications-ipc.ts";
import type { WorkReply } from "../work-ipc.ts";
import type { WorkState } from "../work.ts";
import type { SearchState } from "../jobs/ipc.ts";
import { activity } from "../shared/chat.ts";
import type { Answer } from "../backups-ipc.ts";
import { plain } from "../shared/facts.ts";
import { applications, type Application, type Entry, timeline, writeDay } from "../shared/applications.ts";
import { localTimeZone, wallAt } from "../shared/calendar.ts";
import { formats } from "../shared/format.ts";
import type { Trouble } from "../ai/types.ts";
import { LANGUAGES, words } from "../shared/i18n/index.ts";
import { resolveLanguage, textDirection } from "../shared/languages.ts";
import type { Settings } from "../shared/settings.ts";
import { colours, type Dial, type ReadyId } from "../shared/theme.ts";
import { aiPage, aiSetup, chosenAi, troubleText, type Ai } from "./ai-setup.ts";
import { aiBar, aiView, cardPlace, helperName, helperState, type AiState } from "./ai-view.ts";
import { dashboard, dashboardBar } from "./dashboard.ts";
import { atDesk, recordView, rulesPage, talkView, type Desk } from "./desk.ts";
import { backupsScreen } from "./backups.ts";
import { formFields, formPage, jobPage, type Pages, results, searchPage } from "./pages.ts";
import { findScreen } from "./find.ts";
import { peopleScreen, type PeopleCall } from "./people.ts";
import { people as peopleIn } from "../shared/people.ts";
import { profileScreen, type ProfileCall } from "./profile.ts";
import { missing } from "../shared/search.ts";
import type { SearchAnswer } from "../jobs/ipc.ts";
import { button, esc, fault, icon, named, type Draw } from "./html.ts";
import { asTheme, chosen, makeWish, newLook, remember, worn, type AskAi } from "./look.ts";
import { EMPTY, type Model } from "./model.ts";
import { settingsView, type SettingsPage } from "./settings.ts";
import { writingScreen, type WritingCall } from "./writing.ts";
import { type Drawn, type View, views } from "../shared/views.ts";
import { drawingOf, output, viewPage, viewsPage } from "./views.ts";
import * as sun from "./solar.ts";

declare global {
  interface Window {
    plystHost: {
      start(): Promise<{ settings: Settings; languages: string[]; locale: string }>;
      save(settings: Settings): Promise<void>;
      overlay(color: string, symbolColor: string): void;
      ai: Ai;
      onAi(listener: (message: unknown) => void): void;
      backups(action: string, value?: string, more?: string): Promise<Answer>;
      applications(action: string, value?: Record<string, string>): Promise<Reply>;
      onShowJob(show: (job: string) => void): void;
      find(action: string, value?: string, most?: number): Promise<SearchAnswer>;
      profile: ProfileCall;
      writing: WritingCall;
      people: PeopleCall;
      view(id: string): Promise<Drawn>;
      work(action: string, value?: Record<string, string>): Promise<WorkReply>;
      onWork(listener: (state: WorkState) => void): void;
      onSearch(listener: (state: SearchState) => void): void;
    };
    /** Where the parts that keep jobs and connect an AI hand the window what to draw. */
    plyst: { show(model: Model, askAi?: AskAi): void };
  }
}

const host = await window.plystHost.start();
const settings = host.settings;
const darkness = matchMedia("(prefers-color-scheme: dark)");
const still = matchMedia("(prefers-reduced-motion: reduce)");

// What the parts that keep jobs hand over, and what the window draws: the chosen AI is added to it.
let given: Model = EMPTY;
let givenAsk: AskAi | undefined;
let model: Model = EMPTY;
let askAi: AskAi | undefined;
// Without an AI there is nothing to answer in the AI view, so the dashboard opens first.
let view: "ai" | "dash" = "dash";
let page: SettingsPage | null = null;
let changed = false;
const ai: AiState = { job: "", at: 0, cardsDown: false, bigger: false, panels: {}, front: null, allJobs: false, message: "", added: {}, talk: null, helper: null, putting: "", asideDay: null, finding: false, find: "", pointing: false, correct: "", answered: null, seen: null, usage: false };
const look = newLook();
const pages: Pages = { sheet: "today", open: null, editing: false, writing: false, query: "", fields: {}, notes: new Map(), view: "", renaming: "" };
let entries: Entry[] = [];
// Counts the changes to the data, which small views are drawn again for.
let changes = 0;
let jobs: Application[] = [];
let revision = "";
// What a press could not do, what was deleted and can come back, latest last, and whether the export is written.
let problem: string | null = null;
let deleted: { id: string; name: string; view?: true }[] = [];
let exported = false;
// The model of the last drawing, with the person's own applications in it.
let drawn: Model = EMPTY;
let work: WorkState = null;
let search: SearchState = { running: false, started: null, report: null };
let desk: Desk = { entries: [], applications: [], work: null, search, paused: null, now: 0 };
let ruleWords = "";
// A redraw replaces the box an input method is writing into, so it waits for the word to be done.
// It also replaces the button under a press, whose click then never comes, so it waits for that too.
let composing = false;
let pressed = false;
let held = false;
// A redraw nobody asked for empties a half-typed date or time, so it waits until the field is left.
const drawUnasked = () => {
  if (document.activeElement?.matches('input[type="date"], input[type="time"]')) held = true;
  else render();
};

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
const cardInFront = () => drawn.cards[cardPlace(drawn.cards, ai)];
const today = () => wallAt(Date.now(), localTimeZone());
const dayOf = ({ year, month, day }: ReturnType<typeof today>) => `${year}-${month}-${day}`;
let drawnDay = "";

const backups = backupsScreen((action, value, more) => void askBackups(action, value, more));
let answer: Answer | null = null;
let actionError: string | null = null;
let needed: string | null = null;

// One press answers one card: a second one while the first is being saved would mark it twice, and
// Undo would then take back nothing.
let marking = false;
// Whether the applications have been read once, so that what was there before is not taken as new.
let loaded = false;

/** Sends one thing to the data and draws what came back. False when it could not be done. */
async function ask(action: string, value?: Record<string, string>): Promise<boolean> {
  const mark = action === "mark";
  if (mark && marking) return false;
  marking ||= mark;
  const reply = await window.plystHost.applications(action, value).finally(() => { if (mark) marking = false; });
  if (action !== "view") problem = reply.error;
  if (reply.exported !== undefined) exported ||= reply.exported;
  // A look that finds nothing new leaves the page alone: drawing it again empties a half-typed date.
  const same = action === "view" && JSON.stringify(reply.entries ?? entries) === JSON.stringify(entries) && !reply.show;
  if (reply.entries) {
    const before = JSON.stringify(jobs);
    entries = reply.entries;
    jobs = applications(entries);
    // The dot on the Dashboard half: something changed there while the person was in the AI view.
    if (loaded && view === "ai" && JSON.stringify(jobs) !== before) changed = true;
    if (!loaded) ai.seen = activity(entries).length;
    loaded = true;
  }
  if (!same) changes++;
  // A look is also what a helper's news asks for.
  if (!same) (action === "view" ? drawUnasked : render)();
  if (reply.show === "people") ACTIONS.people!("");
  else if (reply.show) ACTIONS.job!(reply.show);
  return !reply.error;
}

let notesWait: ReturnType<typeof setTimeout> | undefined;
/**
 * Notes are saved a moment after the typing stops, and at once when the person goes elsewhere. One
 * that could not be saved stays here, is shown in place of the stored one and is tried again.
 */
async function saveNotes(): Promise<void> {
  clearTimeout(notesWait);
  // All are sent before any answer is awaited: a window that is closing waits for none.
  await Promise.all([...pages.notes].map(async ([id, note]) => {
    // Nothing to save it to once its application is deleted.
    if (!jobs.some((job) => job.id === id)) return void pages.notes.delete(id);
    const { text, over, refused } = note;
    const reply = await window.plystHost.applications("notes", refused ? { id, notes: text, over } : { id, notes: text });
    problem = reply.error;
    if (reply.entries) {
      entries = reply.entries;
      jobs = applications(entries);
    }
    const now = pages.notes.get(id);
    if (now && reply.error) now.refused = true;
    // Words typed while this was on its way are still to be saved.
    else if (now?.text === text) pages.notes.delete(id);
    else if (now && !now.refused) now.over = text;
    // A refused note can have been joined to newer words, which the box then has to show.
    if (problem || refused) render();
  }));
}

/** Leaves the page the dashboard shows for another. */
function turnTo(next: Partial<Pages>): void {
  void saveNotes();
  if (pages.sheet === "people") peopleView.leave();
  Object.assign(pages, { sheet: "today", open: null, editing: false, writing: false, fields: {}, renaming: "" }, next);
  page = null;
  view = "dash";
  changed = false;
  problem = null;
  render();
}

const focusOn = (selector: string) => document.querySelector<HTMLElement>(selector)?.focus();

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
  // "Continue here" and the like can let a note that was refused be saved now.
  if (action !== "view") void saveNotes();
  if (next.revision !== revision) {
    revision = next.revision;
    void ask("view");
  }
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
  const waiting = drawn.ai ? drawn.cards.length : 0;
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
  const t = words(tag, f.number);
  desk = { entries, applications: jobs, work, search, paused: setup.paused(), now: Date.now() };
  // Gone once what it says is no longer so: a later mark, an Undo elsewhere or another day. Its Undo
  // would otherwise take back something else.
  const done = ai.answered && jobs.find((one) => one.id === ai.answered!.job)?.done;
  if (ai.answered && (done?.day !== writeDay(now) || JSON.stringify(done) !== ai.answered.mark)) ai.answered = null;
  // A model handed over with cards of its own is drawn as it is until there is data.
  drawn = search.started || entries.some((entry) => entry.kind === "job" || entry.kind === "message" || entry.kind === "activity")
    ? atDesk({ ...model, jobs: timeline(jobs, t, f, writeDay(now), localTimeZone()) }, t, f, desk)
    : model;
  // The card in front makes its job the chosen one, so a card put before it cannot take its place.
  const front = view === "ai" && !ai.cardsDown ? cardInFront() : undefined;
  if (front) {
    ai.job = front.job;
    ai.at = drawn.cards.indexOf(front);
  }
  const d: Draw = { t, f, model: drawn, today: now, width: document.body.clientWidth };
  const writer = setup.main();
  peopleView.give({
    entries, jobs, facts: profile.state.view?.facts ?? [],
    ai: writer && model.ai ? { id: writer, name: model.ai.name } : null,
    troubleText: (of, trouble) => troubleText(t, of, trouble),
  }, d, tag);
  const allViews = views(entries);
  const kept = allViews.filter((one) => one.state === "kept");
  const openView = kept.find((one) => one.id === pages.view);
  // Deleted or hidden while its page was open.
  if (pages.sheet === "view" && !openView) pages.sheet = "today";
  const drawingNow = (view: View) => drawingOf(view, `${changes} ${tag} ${drawnDay}`, window.plystHost.view, drawUnasked);
  const step = profile.state.view?.step ?? "done";
  // The first start takes the whole window until it is finished, whatever step plyst was closed at.
  const choosing = step !== "done" && !page;
  const job = jobs.find((one) => one.id === pages.open);
  if (!job) {
    pages.open = null;
    pages.editing = false;
    pages.writing = false;
  }

  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const key = focused?.dataset.act;
  const inBackups = focused !== null && backups.node.contains(focused);
  const inFinding = focused !== null && (finding.node.contains(focused) || choosingSearch.node.contains(focused));
  const writes = (e: Element | null | undefined): e is HTMLInputElement | HTMLTextAreaElement =>
    (e instanceof HTMLInputElement && e.type !== "range") || e instanceof HTMLTextAreaElement;
  const caret = writes(focused) ? focused.selectionStart : null;
  // A scroller's name says what it holds, so how far down a person had read stays with that.
  const reading = focused?.dataset.scroll;
  const scrolled = new Map([...document.querySelectorAll<HTMLElement>("[data-scroll]")].map((e) => [e.dataset.scroll, e.scrollTop]));

  const bar = page || choosing ? "" : view === "ai" ? aiBar(d, ai) : dashboardBar(d, job ? "job" : pages.sheet === "view" ? pages.view : pages.sheet, kept, peopleView.owed());
  const gear = button("settings", icon("gear"), "round gear", `${named(d.t("top.settings"))} ${page ? 'aria-current="page"' : ""}`);
  const trying = look.trial && !page
    ? `<div class="trying" role="status"><span>${esc(d.t("look.trying"))}</span>${button("undo", esc(d.t("look.undo")), "outline")}${button("keep", esc(d.t("look.keep")), "fill")}</div>`
    : "";
  // The wish box says why in the AI's own words for it, such as a limit reached.
  const chosen = setup.main();
  const why = page === "look" && look.wish === "failed" && chosen && look.why ? troubleText(d.t, chosen, look.why as Trouble) : "";
  const main = page ? settingsView(d, page, settings, look, dark, Boolean(model.ai && askAi), page === "ai" ? aiPage(d, setup) : page === "profile" ? profile.page(d, setup) : "", exported, page === "rules" ? rulesPage(d, entries, ruleWords) : "", page === "views" ? viewsPage(d, allViews, pages.renaming, pages.fields["view-name"]) : "")
    : choosing ? profile.firstRun(d, setup, tag, permitCountries(), searchReady())
    : view === "ai" ? aiView(d, ai, over(d), front?.view && !over(d) ? output(d, drawingNow(front.view)) : "")
      : job && pages.editing ? formPage(d, pages, job)
        : job && pages.writing ? writing.page(d, setup.paused())
        : job ? jobPage(d, pages, job, drawn.jobs.find((one) => one.id === job.id)!, peopleView.onJob(d, job))
          : pages.sheet === "view" ? viewPage(d, openView!, drawingNow(openView!), pages.renaming, pages.fields["view-name"])
          : pages.sheet === "search" ? searchPage(d, pages, jobs)
            : pages.sheet === "add" ? formPage(d, pages, undefined)
              : pages.sheet === "people" ? peopleView.draw(d)
              : pages.sheet === "find" ? `<div class="scroll" data-scroll="find"><div data-find></div></div>`
              : dashboard(d, ai.job, pages.fields["start-link"]);
  const failed = problem
    ? `<div class="trying" role="alert"><div class="fault">${fault(d.t, problem)}</div>${button("dismiss", icon("no"), "round", named(d.t("settings.done")))}</div>`
    : "";
  const last = deleted.at(-1);
  const undo = last && !choosing && (page ? page === "views" : view === "dash" || last.view)
    ? `<div class="trying" role="status"><span>${esc(d.t("job.deleted", { name: last.name }))}</span>${button(`unbin:${last.id}`, esc(d.t("look.undo")), "outline")}${button("keep-deleted", icon("no"), "round", named(d.t("settings.done")))}</div>`
    : "";
  document.body.innerHTML = `<header class="bar">${choosing ? "" : toggle(d)}${bar}<span class="last">${gear}</span></header>${trying}${failed}${undo}<main class="${page || choosing ? "in-settings" : `view-${view}`}">${main}</main>`;
  if (why) {
    const line = document.querySelector(".wish .answer");
    if (line) line.textContent = `${why} ${d.t("look.wishFailed")}`;
  }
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
  shownBySearch = searchShows();
  const found = document.querySelector("[data-find]");
  if (found) {
    found.replaceWith(finding.node);
    drawFind();
  }
  finding.shown(onFind());
  const choiceSlot = document.querySelector("[data-find-choice]");
  if (choiceSlot) {
    choiceSlot.replaceWith(choosingSearch.node);
    drawChoice();
  }
  choosingSearch.shown(Boolean(choiceSlot));

  document.querySelectorAll<HTMLElement>("[data-scroll]").forEach((e) => { e.scrollTop = scrolled.get(e.dataset.scroll) ?? 0; });
  if (reading) document.querySelector<HTMLElement>(`[data-scroll="${CSS.escape(reading)}"]`)?.focus({ preventScroll: true });
  if (key) {
    // In the AI view a button that went away leaves the focus in the message box, where a second press answers no card.
    let same = document.querySelector<HTMLElement>(`[data-act="${CSS.escape(key)}"]:not(div)`)
      ?? (view === "ai" && !page ? document.querySelector<HTMLElement>('[data-act="message"]:not(:disabled)') : null)
      ?? document.querySelector<HTMLElement>('.toggle [aria-pressed="true"]');
    if (same?.matches(":disabled")) {
      const controls = [...document.querySelectorAll<HTMLElement>("button, input")];
      const place = controls.indexOf(same);
      same = [...controls.slice(place + 1), ...controls.slice(0, place).reverse()].find((e) => !e.matches(":disabled")) ?? null;
    }
    same?.focus({ preventScroll: true });
    if (writes(same) && caret !== null) same.setSelectionRange(caret, caret);
  }
  if (inFinding && focused!.isConnected) focused!.focus({ preventScroll: true });
  if (inBackups && slot) {
    if (focused!.isConnected) focused!.focus({ preventScroll: true });
    else backups.focus(focused!.dataset.key);
  }
  sun.show({
    // The sun wakes to greet a new person. Planets fly out only with an AI.
    helpers: model.ai ? drawn.helpers : [],
    pick: (helper) => ACTIONS.helper!(helper),
    awake: Boolean(model.ai) || (choosing && step === "ai"),
    dark: dark === 1,
    name: (helper) => helperName(d, helper),
    state: (helper) => helperState(d, helper),
  });
  sun.setMusic(settings.music);
  if (ai.finding) markFound();
}

/** What stands in the card's place: a helper's record or a conversation. */
function over(d: Draw): string {
  if (!drawn.ai) return "";
  const helper = drawn.helpers.find((one) => one.id === ai.helper);
  if (helper) return recordView(d, desk, helper, helperName(d, helper), helperState(d, helper), ai.correct);
  return ai.talk === null ? "" : talkView(d, desk, ai.talk, ai.added[ai.talk] ?? "");
}

/** Sends one thing to the messages and rules, and draws what came back. False when it could not be done. */
async function tell(action: string, value?: Record<string, string>): Promise<boolean> {
  const reply = await window.plystHost.work(action, value);
  work = reply.state;
  search = reply.search;
  problem = reply.error;
  await ask("view");
  render();
  return !reply.error;
}

const finding = findScreen(window.plystHost.find, () => {
  if (composing || pressed) held = true;
  else drawFind();
}, {
  kept: () => void ask("view"),
  add: (fields) => {
    turnTo({ sheet: "add", fields });
    focusOn('[data-act="f:company"]');
  },
});
// The search step draws the same choices as the Find jobs page, in an element of its own.
let shownBySearch = "";
const choosingSearch = findScreen(window.plystHost.find, () => {
  if (composing || pressed) held = true;
  // The work permit questions and the line about searching follow the choices made above them. The
  // rest of the window is left alone otherwise, so that an open list is not closed by the search's own polling.
  else if (searchShows() !== shownBySearch) drawUnasked();
  else drawChoice();
});
function drawChoice(): void {
  const tag = language();
  const f = formats(tag, host.locale);
  choosingSearch.draw({ t: words(tag, f.number), ...f }, tag);
}
function permitCountries(): string[] {
  const choice = choosingSearch.choice();
  return choice && (choice.onSite || choice.hybrid) && Array.isArray(choice.countries) ? choice.countries : [];
}
/** True once nothing is left to choose, so that finishing the first start also searches. */
function searchReady(): boolean {
  const choice = choosingSearch.choice();
  return Boolean(choice && !missing(choice).length);
}
/** What the search step shows outside the choices themselves. */
const searchShows = () => JSON.stringify([permitCountries(), searchReady()]);
const profile = profileScreen(window.plystHost.profile, () => render());
const writing = writingScreen(async (action, value) => {
  const reply = await window.plystHost.writing(action, value);
  // A refused letter pauses the AI, and one written after Try again ends the pause.
  if (action === "write") await setup.reread(() => {});
  return reply;
}, async (type, text, apart) => {
  const reply = await window.plystHost.profile("add", { type, text, apart });
  await profile.load();
  // Matched as the profile matches, which saves no second fact that differs only in punctuation.
  const fact = reply.profile?.facts.filter((one) => one.type === type && plain(one.text) === plain(text)).at(-1);
  return { fact, error: reply.error ?? null };
}, drawUnasked);
const peopleView = peopleScreen(window.plystHost.people, () => ask("view"), drawUnasked, () => {
  turnTo({ sheet: "people" });
  focusOn('.jhead [data-act="people"]');
});
/** The last step is done: the search starts where the choice is complete. */
async function finish(): Promise<void> {
  const ready = searchReady();
  await profile.go("done");
  if (ready) {
    turnTo({ sheet: "find" });
    finding.start();
  } else show(model.ai ? "ai" : "dash");
}
const onFind = () => !page && view === "dash" && !pages.open && pages.sheet === "find";
function drawFind(): void {
  const tag = language();
  const f = formats(tag, host.locale);
  finding.draw({ t: words(tag, f.number), ...f }, tag);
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

/** Closes what was opened over or on the card. */
function closeOver(): void {
  Object.assign(ai, { talk: null, helper: null, putting: "", asideDay: null, finding: false, find: "", pointing: false });
}

function step(by: number): void {
  const n = drawn.cards.length;
  if (!n) return;
  closeOver();
  ai.at = (cardPlace(drawn.cards, ai) + by + n) % n;
  ai.job = drawn.cards[ai.at]!.job;
}

/** The answer on a card. The next card takes its place and its first button the focus. */
async function choose(index: number): Promise<void> {
  const card = cardInFront();
  const act = card?.acts?.[index];
  if (!card || !act) return;
  const [verb, what] = act.split(":") as [string, string];
  if (verb === "job") return ACTIONS.job!(what);
  if (verb === "open-link") return ACTIONS["open-link"]!(what);
  const next = drawn.cards[index < 0 ? 0 : (drawn.cards.indexOf(card) + 1) % drawn.cards.length]!.job;
  if (verb === "dropView") return ACTIONS.bin!(what);
  if (verb === "keepView") {
    if (!(await ask("keepView", { id: what }))) return;
    closeOver();
    ai.job = next;
    render();
    focusOn('[data-act="choose:0"], [data-act="message"]');
    return;
  }
  const name = jobs.find((job) => job.id === card.job)!.company;
  if (!(await ask("mark", { id: card.job, what }))) return;
  closeOver();
  const left = JSON.stringify(jobs.find((job) => job.id === card.job)?.done);
  ai.answered = { job: card.job, name, company: what === "notForMe", done: words(language(), String)(`done.${what}` as "done.sent"), mark: left };
  ai.job = next;
  render();
  focusOn('[data-act="choose:0"], [data-act="message"]');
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
  p: (argument) => {
    // Back to the AI step offers every AI again; a start at a later step looked at the chosen one only.
    if (argument === "go:ai") setup.lookAll();
    if (argument === "go:done") void finish();
    else profile.act(argument);
  },
  ai: (argument) => {
    if (argument === "open") {
      page = "ai";
      setup.lookAll();
      render();
    } else setup.act(argument);
  },
  settings: () => { page = "look"; ai.allJobs = false; exported = false; render(); },
  choose: (index) => void choose(Number(index)),
  // "Talk about it" on the dashboard: the application's card, or its conversation when it has none.
  talk: (id) => ACTIONS[drawn.cards.some((card) => card.job === id) ? "open" : "chat"]!(id),
  chat: (of) => {
    if (of === "close") {
      ai.talk = null;
      render();
      return;
    }
    closeOver();
    ai.talk = of;
    if (of) ai.job = of;
    ai.front = null;
    show("ai");
    focusOn(of ? '.card.talk input' : '[data-act="message"]');
  },
  helper: (id) => {
    closeOver();
    ai.helper = id === "close" ? null : (id as AiState["helper"]);
    ai.front = null;
    show("ai");
    if (ai.helper) focusOn('[data-act="correct"], [data-act="helper:close"]');
  },
  work: (argument) => {
    const [action, id] = argument.split(":") as [string, string?];
    void tell(action, id ? { id } : undefined);
  },
  never: () => void tell("addRule", { type: "company", text: ai.answered!.name }).then((done) => {
    if (!done) return;
    ai.answered!.company = false;
    render();
  }),
  rule: (type) => void tell("addRule", { type, text: ruleWords }).then((done) => {
    if (!done) return;
    ruleWords = "";
    render();
  }),
  forget: (id) => void tell("forgetRule", { id }),
  "stop-search": () => void window.plystHost.find("stop"),
  putting: (id) => {
    ai.putting = ai.putting === id ? "" : id;
    ai.asideDay = null;
    render();
    focusOn('[data-act="aside-day"]');
  },
  aside: (id) => {
    const day = document.querySelector<HTMLInputElement>('[data-act="aside-day"]')?.value ?? "";
    void ask("aside", { id, day }).then((done) => {
      if (!done) return;
      closeOver();
      render();
      focusOn('[data-act="choose:0"], [data-act="message"]');
    });
  },
  find: () => {
    ai.finding = !ai.finding;
    ai.find = "";
    ai.pointing = false;
    render();
    focusOn('[data-act="find-text"]');
  },
  point: () => {
    ai.pointing = !ai.pointing;
    ai.finding = false;
    render();
  },
  "page-of": (to) => {
    page = to as SettingsPage;
    if (to === "ai") setup.lookAll();
    if (to === "profile") void profile.load();
    render();
  },
  done: () => {
    page = null;
    render();
    if (pages.writing) void writing.load(writing.job());
  },
  select: (id) => { ai.job = id; render(); },
  line: (id) => { ai.job = id; turnTo({}); document.querySelector(".ln.on")?.scrollIntoView({ block: "nearest" }); },
  today: () => { turnTo({}); focusOn(".ln.on .nm"); },
  search: () => { turnTo({ sheet: "search" }); focusOn('[data-act="query"]'); },
  "find-jobs": () => turnTo({ sheet: "find" }),
  people: () => {
    peopleView.list();
    turnTo({ sheet: "people" });
  },
  h: (argument) => peopleView.act(argument),
  add: () => { turnTo({ sheet: "add" }); focusOn('[data-act="f:company"]'); },
  "form-cancel": () => { if (pages.editing) turnTo({ open: pages.open }); else turnTo({}); },
  job: (id) => { ai.job = id; turnTo({ open: id }); focusOn('.jhead [data-act="today"]'); },
  write: (id) => {
    ai.job = id;
    turnTo({ open: id, writing: true });
    // The facts and the choice of AI may have changed since this page was last shown.
    void writing.load(id);
  },
  w: (argument) => writing.act(argument),
  edit: (id) => {
    const job = jobs.find((one) => one.id === id)!;
    turnTo({ open: id, editing: true, fields: formFields(job) });
    focusOn('[data-act="f:company"]');
  },
  mark: (what) => void ask("mark", { id: pages.open!, what }),
  "undo-mark": (id) => {
    // Read before the answer, which already takes the line away.
    const fromCard = ai.answered?.job === id;
    void ask("undo", { id }).then((done) => {
      if (!done || !fromCard) return;
      ai.job = id;
      render();
    });
  },
  back: (id) => void ask("back", { id }),
  reopen: (id) => void ask("reopen", { id }),
  bin: (id) => {
    const found = jobs.flatMap((job) => [
      { id: job.id, name: job.company },
      ...job.contacts.map((contact) => ({ id: contact.id, name: contact.name })),
      ...job.documents.map((document) => ({ id: document.id, name: document.name })),
      ...job.dates.map((date) => ({ id: date.id, name: date.name || date.day })),
    ]).concat(peopleIn(entries), views(entries).map(({ id, name }) => ({ id, name, view: true as const }))).find((one) => one.id === id);
    if (!found) return;
    void saveNotes().then(async () => {
      if (!(await ask("bin", { id }))) return;
      deleted.push(found);
      render();
      focusOn(`[data-act="${CSS.escape(`unbin:${id}`)}"]`);
    });
  },
  unbin: (id) => void ask("unbin", { id }).then((done) => {
    if (!done) return;
    deleted = deleted.filter((one) => one.id !== id);
    render();
  }),
  "keep-deleted": () => { deleted = []; render(); },
  "show-view": (id) => { turnTo({ sheet: "view", view: id }); focusOn(`[data-act="${CSS.escape(`show-view:${id}`)}"]`); },
  "view-keep": (id) => void ask("keepView", { id }),
  "view-hide": (id) => void ask("hideView", { id }),
  "view-rename": (id) => {
    pages.renaming = id;
    delete pages.fields["view-name"];
    render();
    focusOn('[data-act="f:view-name"]');
  },
  "add-doc": (job) => void ask("addDocument", { job }),
  "open-doc": (id) => void ask("openDocument", { id }),
  "save-doc": (id) => void ask("saveDocument", { id }),
  "open-link": (id) => void ask("openLink", { id }),
  export: () => { exported = false; void ask("export"); },
  dismiss: () => { problem = null; render(); },
  open: (id) => {
    closeOver();
    ai.job = id;
    ai.cardsDown = false;
    ai.front = null;
    show("ai");
  },
  limit: () => { ai.usage = !ai.usage; render(); },
  manage: (of) => void window.plystHost.ai("usage", of),
  alljobs: () => { ai.allJobs = !ai.allJobs; render(); },
  page: (by) => { step(Number(by)); ai.front = null; render(); },
  cards: (to) => { closeOver(); ai.cardsDown = to === "down"; ai.front = null; render(); },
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
  music: () => { settings.music = !settings.music; save(); render(); },
  language: (tag) => { settings.language = tag; save(); render(); },
};

function press(target: EventTarget | null): void {
  const element = target instanceof Element ? target.closest<HTMLElement>("[data-act]") : null;
  if (!element || element.matches("input, textarea, select") || (element as HTMLButtonElement).disabled) return;
  const act = element.dataset.act!;
  const colon = act.indexOf(":");
  ACTIONS[colon < 0 ? act : act.slice(0, colon)]?.(colon < 0 ? "" : act.slice(colon + 1));
}

// The click is on its way, so what it changes is drawn at once.
document.addEventListener("click", () => { pressed = false; }, true);
document.addEventListener("click", (event) => {
  if (ai.allJobs && !(event.target as Element).closest(".all")) { ai.allJobs = false; render(); return; }
  // Pointing at a part of the card quotes it into the line under the card.
  const part = ai.pointing ? (event.target as Element).closest(".card .body p, .card .body li") : null;
  const card = part && cardInFront();
  if (part && card) {
    const quoted = part.textContent!.replace(/\s+/g, " ").trim().slice(0, 500);
    ai.added[card.job] = [ai.added[card.job], `“${quoted}” `].filter(Boolean).join(" ");
    ai.pointing = false;
    render();
    focusOn('.card .add input[data-act="add"]');
    return;
  }
  press(event.target);
});

document.addEventListener("input", (event) => {
  const input = event.target as HTMLInputElement;
  const act = input.dataset.act ?? "";
  if (act.startsWith("w:")) {
    // A list or a tick is taken once, when it has changed.
    if (!input.matches("select, input[type=checkbox]")) writing.input(act.slice(2), input.value);
  } else if (act.startsWith("h:")) {
    if (!input.matches("select, input[type=checkbox]") && peopleView.input(act.slice(2), input.value)) {
      // Only the list is drawn again, so that the box being typed into stays as it is.
      const t = words(language(), formats(language(), host.locale).number);
      document.querySelector("[data-everyone]")!.innerHTML = peopleView.everyone({ t, f: formats(language(), host.locale), model: drawn, today: today(), width: document.body.clientWidth });
    }
  } else if (act.startsWith("f:")) pages.fields[act.slice(2)] = input.value;
  else if (act === "query") {
    pages.query = input.value;
    // Only the results are drawn again, so that the box being typed into stays as it is.
    const t = words(language(), formats(language(), host.locale).number);
    document.querySelector("[data-results]")!.innerHTML = results({ t, f: formats(language(), host.locale), model: drawn, today: today(), width: document.body.clientWidth }, jobs, input.value);
  } else if (act.startsWith("notes:")) {
    const id = act.slice(6);
    const note = pages.notes.get(id);
    pages.notes.set(id, { over: jobs.find((job) => job.id === id)?.notes ?? "", ...note, text: input.value });
    clearTimeout(notesWait);
    notesWait = setTimeout(() => void saveNotes(), 500);
  } else if (act === "wish") look.words = input.value;
  else if (act === "message") ai.message = input.value;
  else if (act === "aikey" || act === "aicode") setup.input(act, input.value);
  else if (act.startsWith("p:")) profile.input(act.slice(2), input.value);
  else if (act === "add") ai.added[input.dataset.job!] = input.value;
  else if (act === "correct") ai.correct = input.value;
  else if (act === "aside-day") ai.asideDay = input.value;
  else if (act === "rule") ruleWords = input.value;
  else if (act === "find-text") {
    ai.find = input.value;
    markFound();
  }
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
  const list = event.target;
  if (input.dataset.act?.startsWith("w:")) writing.change(input.dataset.act.slice(2), input);
  if (input.dataset.act?.startsWith("h:") && input.matches("select, input[type=checkbox]")) peopleView.change(input.dataset.act.slice(2), input.value, input.checked);
  if (list instanceof HTMLSelectElement && list.dataset.act?.startsWith("p:")) profile.change(list.dataset.act.slice(2), list);
  if (input.dataset.act?.startsWith("notes:")) void saveNotes();
});

document.addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.target as HTMLFormElement;
  const values = Object.fromEntries([...form.querySelectorAll<HTMLInputElement>('[data-act^="f:"]')].map((e) => [e.dataset.act!.slice(2), e.value]));
  const id = pages.open ?? "";
  const clear = (start: string) => {
    for (const name of Object.keys(pages.fields)) if (name.startsWith(start)) delete pages.fields[name];
  };
  if (form.dataset.form?.startsWith("p:")) return profile.submit(form.dataset.form.slice(2));
  if (form.dataset.form === "w:reply") return writing.submit();
  if (form.dataset.form?.startsWith("h:")) return peopleView.submit(form.dataset.form.slice(2));
  switch (form.dataset.form) {
    case "start":
      turnTo({ sheet: "add", fields: { link: values["start-link"]! } });
      focusOn('[data-act="f:company"]');
      break;
    case "saveJob": {
      const before = new Set(jobs.map((job) => job.id));
      void ask("saveJob", { ...values, id }).then((done) => {
        if (!done) return;
        const added = jobs.find((job) => !before.has(job.id));
        if (added) ai.job = added.id;
        turnTo(id ? { open: id } : {});
        focusOn(id ? '.jhead [data-act="today"]' : ".ln.on .nm");
      });
      break;
    }
    case "viewName": {
      const renamed = pages.renaming;
      void ask("renameView", { id: renamed, name: values["view-name"]! }).then((done) => {
        if (!done) return;
        pages.renaming = "";
        clear("view-name");
        render();
        focusOn(`[data-act="${CSS.escape(`view-rename:${renamed}`)}"]`);
      });
      break;
    }
    case "addDate":
      void ask("addDate", { job: id, what: values["date-what"]!, day: values["date-day"]!, time: values["date-time"]!, zone: values["date-zone"]!, name: values["date-name"]! })
        .then((done) => { if (done) { clear("date-"); render(); } });
      break;
    case "addContact":
      void ask("addContact", { job: id, name: values["contact-name"]!, role: values["contact-role"]!, reach: values["contact-reach"]! })
        .then((done) => { if (done) { clear("contact-"); render(); } });
      break;
    case "aside":
      void ask("aside", { id, day: values.aside! }).then((done) => { if (done) { clear("aside"); render(); } });
      break;
  }
});

// Drawn in a later turn, once the keyboard has arrived where it was going.
document.addEventListener("focusout", () => setTimeout(() => {
  if (held) drawUnasked();
}));

document.addEventListener("compositionstart", () => { composing = true; });
document.addEventListener("compositionend", () => {
  composing = false;
  if (held) drawUnasked();
});

const pressable = (target: EventTarget | null) =>
  target instanceof Element && target.closest("button, input, label, summary, [data-act]") !== null;
// A click follows its release in the same turn, so what waited is drawn in a later one.
const release = () => setTimeout(() => {
  pressed = false;
  if (held) drawUnasked();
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
  // A held key presses once: held on, it would answer card after card.
  if (event.repeat && (event.key === "Enter" || (event.ctrlKey && (event.key === "1" || event.key === "2"))) && !(target instanceof HTMLTextAreaElement)) {
    event.preventDefault();
    return;
  }
  if (event.key === "Enter" && (target.dataset.act === "aikey" || target.dataset.act === "aicode")) {
    event.preventDefault();
    setup.act(target.dataset.act === "aicode" ? "send" : `keysave:${target.closest<HTMLElement>("[data-ai]")!.dataset.ai}`);
    return;
  }
  if (event.ctrlKey && event.key === "Tab") {
    event.preventDefault();
    if ((profile.state.view?.step ?? "done") !== "done" && !page) return;
    if (page) { page = null; render(); }
    else show(view === "ai" ? "dash" : "ai");
    return;
  }
  if (event.key === "Enter" && target.dataset.act === "message") {
    const text = ai.message;
    if (!text.trim() || !drawn.ai) return;
    sun.send(text);
    ai.message = "";
    (target as HTMLInputElement).value = "";
    // Kept until it is saved: a message that could not be saved goes back into the box.
    void tell("send", { text }).then((done) => {
      if (done) return;
      ai.message ||= text;
      render();
    });
    return;
  }
  if (event.key === "Enter" && target.dataset.act === "add") {
    const job = target.dataset.job!;
    const text = ai.added[job] ?? "";
    if (!text.trim()) return;
    ai.added[job] = "";
    (target as HTMLInputElement).value = "";
    void tell("send", { text, job }).then((done) => {
      if (done) return;
      ai.added[job] ||= text;
      render();
    });
    return;
  }
  if (event.key === "Enter" && target.dataset.act === "correct") {
    const text = ai.correct;
    if (!text.trim()) return;
    ai.correct = "";
    (target as HTMLInputElement).value = "";
    void tell("correct", { text }).then((done) => {
      if (done) return;
      ai.correct ||= text;
      render();
      focusOn('[data-act="correct"]');
    });
    return;
  }
  if (event.key === "Enter" && target.dataset.act === "rule") {
    ACTIONS.rule!("words");
    return;
  }
  if (event.key === "Enter" && target.dataset.act === "wish") {
    event.preventDefault();
    ACTIONS.make!("");
    return;
  }
  if (event.key === "Escape") {
    if (ai.allJobs) { ai.allJobs = false; render(); }
    else if (!page && view === "ai" && (ai.talk !== null || ai.helper || ai.putting || ai.finding || ai.pointing)) { closeOver(); render(); }
    else if (page) { page = null; render(); }
    else if (view === "dash" && pages.writing) ACTIONS.job!(pages.open!);
    else if (view === "dash" && (pages.open || pages.sheet !== "today")) ACTIONS[pages.editing ? "form-cancel" : "today"]!("");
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

darkness.addEventListener("change", drawUnasked);
still.addEventListener("change", drawUnasked);
let resizing = 0;
addEventListener("resize", () => {
  cancelAnimationFrame(resizing);
  resizing = requestAnimationFrame(drawUnasked);
});

/** Draws what was handed over, with the chosen AI in it. */
function take(draw: () => void = render): void {
  const tag = language();
  const f = formats(tag, host.locale);
  const own = chosenAi(words(tag, f.number), f.moment, setup);
  const next = own ? { ...given, ai: own } : given;
  const first = !model.ai && next.ai;
  const before = model;
  model = next;
  const chosen = setup.main();
  askAi = !chosen ? givenAsk : async (request) => {
    const answered = (await window.plystHost.ai("wish", undefined, request)) as { ok: true; data: unknown } | { ok: false; trouble: string };
    if (!answered.ok) throw new Error(answered.trouble);
    return JSON.stringify(answered.data);
  };
  // The AI view opens first; without an AI there is nothing to answer in it.
  if (first && !before.jobs.length) view = "ai";
  if (before.ai && !next.ai) view = "dash";
  if (view === "dash") changed = false;
  else if (before.jobs.length && JSON.stringify(before.jobs) !== JSON.stringify(next.jobs)) changed = true;
  draw();
}

let chose: string | null | undefined;
const setup = aiSetup(window.plystHost.ai, () => {
  const main = setup.state.choice?.main;
  // Choosing an AI, or to have none, is that step's answer.
  const answered = chose !== undefined && main !== undefined && main !== chose && main !== null;
  if (main !== undefined) chose = main;
  take();
  if (answered && profile.state.view?.step === "ai") void profile.go("cv");
}, () => drawArrived());
const drawArrived = () => take(drawUnasked);
window.plystHost.onAi((message) => setup.heard(message));
window.plyst = {
  show(next, ask) {
    given = next;
    givenAsk = ask;
    take();
  },
};

window.plystHost.onSearch((state) => {
  // Progress comes every second; a redraw empties a half-typed date, so only what shows it is drawn again.
  const turned = state.running !== search.running;
  search = state;
  if (page || view !== "ai" || (!turned && ai.helper !== "search")) return;
  drawUnasked();
});

window.plystHost.onWork((state) => {
  const ended = work?.running && !state?.running;
  work = state;
  // What is left of the plan is read again after each piece of work, and whether it paused Claude.
  if (ended) void setup.reread(drawArrived).then(setup.readLeft);
  void ask("view").then(drawUnasked);
});

/** Marks the words being looked for in the card's text. */
function markFound(): void {
  CSS.highlights.delete("found");
  const body = document.querySelector(".card .body");
  const wanted = ai.find.trim().toLocaleLowerCase();
  if (!body || !wanted) return;
  const ranges: Range[] = [];
  const walk = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const text = node.textContent!.toLocaleLowerCase();
    for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + wanted.length)) {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, Math.min(at + wanted.length, node.textContent!.length));
      ranges.push(range);
    }
  }
  if (!ranges.length) return;
  CSS.highlights.set("found", new Highlight(...ranges));
  ranges[0]!.startContainer.parentElement!.scrollIntoView({ block: "nearest" });
}

window.plystHost.onShowJob((id) => {
  if (id === "people") ACTIONS.people!("");
  else if (jobs.some((job) => job.id === id)) ACTIONS.job!(id);
});
addEventListener("pagehide", () => {
  void saveNotes();
  peopleView.leave();
});

// Read before the first drawing, so a first start never flashes the dashboard.
await setup.reread();
await profile.load();
if (profile.state.view?.step === "ai") setup.lookAll();
else setup.lookMain();
void setup.readLeft();
render();
void ask("view").then(() => tell("state"));
void watchBackups();
// Looked at every minute: one timer set for midnight stands still while a Mac sleeps.
setInterval(() => {
  // Also for the ages in Activity.
  if (dayOf(today()) !== drawnDay || view === "ai") drawUnasked();
}, 60_000);
// The fonts decide how wide a label is, so the Timeline is measured again once they are in.
void document.fonts.ready.then(drawUnasked);
document.fonts.addEventListener("loadingdone", drawUnasked);
