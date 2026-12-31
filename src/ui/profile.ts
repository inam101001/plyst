// The first start after the choice of AI, and the Profile page of Settings: the person's facts, each
// with where it came from. A fact a file offered counts only after their yes.
import type { ProfileReply } from "../profile-ipc.ts";
import type { Cut, ProfileView, ReadResult, Step } from "../profile/profile.ts";
import { COMPANY, type AiId } from "../ai/types.ts";
import { FACT_TYPES, FIELDS, type Fact, type FactType, type Part, type Proposal, values } from "../shared/facts.ts";
import type { Key } from "../shared/i18n/index.ts";
import { aiChoices, troubleText, without, type AiSetup } from "./ai-setup.ts";
import { button, esc, fault, folded, icon, type Draw } from "./html.ts";

export type ProfileCall = (action: string, value?: unknown) => Promise<ProfileReply>;
type Entry = Fact & { country?: string; may?: string };

/** The label of one part of a fact. A part that names the whole fact takes its type's name. */
const label = (d: Draw, type: FactType, part: Part): string =>
  d.t((part === "text" ? `fact.${type}`
    : part === "title" || part === "organisation" || (part === "from" && type === "certificate") ? `part.${part}.${type}`
      : `part.${part}`) as Key);

function lines(fact: Proposal): string {
  const dates = [fact.from, fact.to].filter(Boolean).join(" – ");
  const main = fact.text || [fact.title, fact.organisation].filter(Boolean).join(" · ");
  const rest = [fact.text ? fact.organisation : "", fact.place, dates, fact.level].filter(Boolean).join(" · ");
  return `<b><bdi>${esc(main)}</bdi></b>${rest ? `<span><bdi>${esc(rest)}</bdi></span>` : ""}`;
}

export function profileScreen(call: ProfileCall, redraw: () => void) {
  const s = {
    view: null as ProfileView | null,
    reading: null as "cv" | "linkedin" | null,
    result: null as ReadResult | null,
    /** Set where the last CV was read only in part, also on the step its facts are checked in. */
    cut: null as Cut | null,
    error: null as string | null,
    /** The offer or fact being corrected. */
    editing: null as string | null,
    /** The offer or fact whose removal waits for a second press. */
    removing: null as string | null,
    adding: "job" as FactType,
    /** The form that was sent without a field that names its fact. */
    unnamed: null as string | null,
    typed: {} as Record<string, string>,
  };

  async function send(action: string, value?: unknown): Promise<ProfileReply> {
    const reply = await call(action, value);
    if (reply.profile) s.view = reply.profile;
    s.error = reply.error ?? null;
    redraw();
    return reply;
  }

  async function go(step: Step): Promise<void> {
    s.editing = s.removing = s.unnamed = null;
    s.result = s.cut = null;
    await send("go", { step });
    document.querySelector<HTMLElement>(".first-run h1")?.focus();
  }

  async function pick(kind: "cv" | "linkedin"): Promise<void> {
    if (s.reading) return;
    s.reading = kind;
    s.result = s.cut = null;
    s.error = null;
    redraw();
    try {
      const reply = await send("pick", { kind });
      s.result = reply.result ?? null;
      s.cut = s.result?.cut ?? null;
    } finally {
      s.reading = null;
      redraw();
    }
    if (s.result?.trouble === "stopped") focusPick();
    // Only from the step that asked: the person may have gone on while the AI was reading.
    if (s.view?.step === "cv" && s.result?.found) {
      const { cut } = s;
      void go("facts");
      s.cut = cut;
    }
  }

  /** Stop is gone once it was pressed, so whoever pressed it with the keyboard goes on from the button before it. */
  const focusPick = () => document.querySelector<HTMLElement>('[data-act="p:pick:cv"]')?.focus();

  async function stop(): Promise<void> {
    const reply = await send("stop");
    // A window opened while the file was being read did not ask for it, so nothing else tells it of the end.
    if (s.reading) return;
    s.result = reply.result ?? null;
    redraw();
    focusPick();
  }

  /** The parts typed into a form whose boxes are named `p:<form>.<part>`. */
  const typed = (form: string): Record<string, string> =>
    Object.fromEntries(Object.entries(s.typed).filter(([key]) => key.startsWith(`${form}.`)).map(([key, value]) => [key.slice(form.length + 1), value]));
  const clear = (form: string) => {
    for (const key of Object.keys(s.typed)) if (key.startsWith(`${form}.`)) delete s.typed[key];
  };

  /** A form that names no fact stays as typed, and says what is missing. */
  function refused(form: string, type: FactType): boolean {
    s.unnamed = values(type, typed(form)) ? null : form;
    if (s.unnamed) redraw();
    return s.unnamed !== null;
  }

  async function add(form: "add" | "language", type: FactType): Promise<void> {
    if (refused(form, type)) return;
    const reply = await send("add", { type, ...typed(form) });
    if (reply.error) return;
    clear(form);
    redraw();
  }

  const offered = (id: string) => s.view?.proposals.find((one) => one.id === id);
  const known = (id: string) => offered(id) ?? s.view?.facts.find((one) => one.id === id);

  const actions: Record<string, (argument: string) => unknown> = {
    go: (step) => go(step as Step),
    pick: (kind) => pick(kind as "cv" | "linkedin"),
    stop: () => stop(),
    yes: (id) => send("accept", { id }),
    no: (id) => send("reject", { id }),
    all: (type) => send("acceptAll", { ids: s.view!.proposals.filter((one) => one.type === type).map((one) => one.id) }),
    edit: (id) => {
      const fact = known(id)!;
      s.editing = id;
      s.unnamed = null;
      clear("edit");
      for (const part of FIELDS[fact.type]) s.typed[`edit.${part}`] = fact[part];
      redraw();
    },
    cancel: () => { s.editing = s.removing = s.unnamed = null; redraw(); },
    remove: (id) => {
      if (s.removing !== id) {
        s.removing = id;
        redraw();
        return;
      }
      s.removing = null;
      return send("remove", { id });
    },
  };

  const problemText = (d: Draw, setup: AiSetup): string => {
    const result = s.result;
    if (!result) return "";
    if (result.trouble === "stopped") return d.t("chat.stopped");
    if (result.problem === "ai") return troubleText(d.t, result.ai as AiId, result.trouble!);
    if (result.problem) return d.t(`profile.problem.${result.problem}` as Key);
    return result.found ? d.t("profile.found", { n: result.found }) : d.t("profile.nothingNew");
  };

  function status(d: Draw, setup: AiSetup): string {
    const failed = s.error ? `<div class="told fault" role="status">${s.view ? fault(d.t, s.error) : folded(d.t, d.t("error.profile"), s.error)}</div>` : "";
    // A file still being read keeps its Stop when another step fails meanwhile.
    if (failed && !s.reading) return failed;
    const text = s.reading ? d.t("profile.reading") : problemText(d, setup);
    // A LinkedIn export is read at once, so only a CV leaves time to stop.
    const stop = s.reading === "cv" || s.result?.problem === "busy" ? button("p:stop", esc(d.t("chat.stop")), "outline") : "";
    const cut = !s.cut ? "" : "of" in s.cut ? d.t("profile.cutPages", { n: s.cut.pages, of: s.cut.of }) : d.t("profile.cutText", { n: s.cut.characters });
    return `${failed}<div class="told" role="status">${text ? `<p>${esc(text)}${stop}</p>` : ""}${cut ? `<p>${esc(cut)}</p>` : ""}</div>`;
  }

  /** The two files plyst reads. A CV is read by the AI, so it is offered only with one. */
  function files(d: Draw, setup: AiSetup): string {
    const { t } = d;
    const ai = setup.main();
    const off = s.reading ? "disabled" : "";
    const cv = ai
      ? `<p>${button("p:pick:cv", esc(t("profile.chooseCv")), "fill", off)}</p><p class="hint">${esc(t("setup.goesTo", { company: COMPANY[ai] }))}</p>`
      : `<p class="hint">${esc(t("profile.cvNeedsAi"))}</p>`;
    return `${cv}<p>${button("p:pick:linkedin", esc(t("profile.chooseLinkedin")), "outline", off)}</p><p class="hint">${esc(t("profile.linkedinHint"))}</p>`;
  }

  /** `values` takes the organisation alone for these three, so either field will do. */
  function missingName(d: Draw, type: FactType): string {
    const [first, second] = FIELDS[type];
    return type === "job" || type === "education" || type === "certificate"
      ? d.t("profile.fillEither", { first: label(d, type, first!), second: label(d, type, second!) })
      : d.t("profile.fill", { field: label(d, type, first!) });
  }

  function form(d: Draw, name: string, type: FactType, submit: string, more = ""): string {
    const boxes = FIELDS[type].map((part) => {
      const value = esc(s.typed[`${name}.${part}`] ?? "");
      const box = part === "text" && (type === "summary" || type === "duty" || type === "other")
        ? `<textarea data-act="p:${name}.${part}" rows="3">${value}</textarea>`
        : `<input data-act="p:${name}.${part}" value="${value}">`;
      return `<label><span>${esc(label(d, type, part))}</span>${box}</label>`;
    }).join("");
    return `<form class="fact-form" data-form="p:${name}">${boxes}${s.unnamed === name ? `<p class="told" role="alert">${esc(missingName(d, type))}</p>` : ""}<p class="actions"><button type="submit" class="fill">${esc(submit)}</button>${more}</p></form>`;
  }

  function item(d: Draw, fact: Proposal | Entry, waiting: boolean): string {
    const { t } = d;
    const id = esc(fact.id);
    if (s.editing === fact.id) {
      return `<li data-fact="${id}">${form(d, "edit", fact.type, waiting ? t("profile.saveFact") : t("profile.save"), button("p:cancel", esc(t("setup.cancel")), "outline"))}</li>`;
    }
    const from = fact.source === "hand" ? t("profile.byHand") : t("profile.from", { file: fact.file });
    const quote = waiting && fact.quote ? `<q><bdi>${esc(fact.quote)}</bdi></q>` : "";
    const acts = waiting
      ? button(`p:yes:${fact.id}`, esc(t("profile.yes")), "fill") + button(`p:edit:${fact.id}`, esc(t("profile.change")), "outline") + button(`p:no:${fact.id}`, esc(t("profile.no")), "outline")
      : button(`p:edit:${fact.id}`, esc(t("profile.change")), "outline")
        + button(`p:remove:${fact.id}`, esc(t(s.removing === fact.id ? "profile.removeSure" : "profile.remove")), "outline");
    return `<li data-fact="${id}">${lines(fact)}${quote}<small><bdi>${esc(from)}</bdi></small><p class="actions">${acts}</p></li>`;
  }

  /** Offers or facts under their headings, in the order a CV usually has them. */
  function grouped(d: Draw, list: (Proposal | Entry)[], waiting: boolean): string {
    return FACT_TYPES.map((type) => {
      const own = list.filter((fact) => fact.type === type);
      if (!own.length) return "";
      const all = waiting && own.length > 1 ? button(`p:all:${type}`, esc(d.t("profile.yesAll", { n: own.length })), "outline") : "";
      return `<section class="facts"><div class="row"><h3>${esc(d.t(`fact.${type}`))}</h3>${all}</div><ul>${own.map((fact) => item(d, fact, waiting)).join("")}</ul></section>`;
    }).join("");
  }

  function adding(d: Draw): string {
    const options = FACT_TYPES.map((type) => `<option value="${type}" ${type === s.adding ? "selected" : ""}>${esc(d.t(`fact.${type}`))}</option>`).join("");
    return `<section class="adding"><h2>${esc(d.t("profile.addOne"))}</h2><select data-act="p:type" aria-label="${esc(d.t("profile.kind"))}">${options}</select>${form(d, "add", s.adding, d.t("find.add"))}</section>`;
  }

  function sheet(d: Draw, setup: AiSetup): string {
    const { t } = d;
    const view = s.view!;
    const waiting = view.proposals.length
      ? `<h2>${esc(t("profile.waiting", { n: view.proposals.length }))}</h2><p class="hint">${esc(t("profile.onlyYes"))}</p>${grouped(d, view.proposals, true)}`
      : "";
    const saved = view.facts.length ? `<h2>${esc(t("profile.saved"))}</h2>${grouped(d, view.facts, false)}` : `<p class="hint">${esc(t("profile.empty"))}</p>`;
    return `${waiting}${saved}${adding(d)}`;
  }

  /** Where the person may work, and which languages they speak: what job ads ask about. */
  function asked(d: Draw, countries: string[], tag: string): string {
    const { t } = d;
    const names = new Intl.DisplayNames([tag], { type: "region" });
    const view = s.view!;
    const permits = countries.map((code) => {
      const now = view.facts.find((fact) => fact.type === "permit" && fact.country === code)?.may ?? "";
      const option = (value: string, text: string) => `<option value="${value}" ${now === value ? "selected" : ""}>${esc(text)}</option>`;
      const country = names.of(code) ?? code;
      return `<label><span>${esc(t("profile.permitIn", { country }))}</span><select data-act="p:permit.${code}" data-yes="${esc(t("profile.permitYes", { country }))}" data-no="${esc(t("profile.permitNo", { country }))}">${option("", t("find.homeNone"))}${option("yes", t("profile.permitMay"))}${option("no", t("profile.permitNeeds"))}</select></label>`;
    }).join("");
    const languages = view.facts.filter((fact) => fact.type === "language");
    return `${permits ? `<section class="permits"><h2>${esc(t("fact.permit"))}</h2><p class="hint">${esc(t("profile.permitHint"))}</p>${permits}</section>` : ""}
<section class="spoken"><h2>${esc(t("profile.languages"))}</h2>${languages.length ? `<ul>${languages.map((fact) => item(d, fact, false)).join("")}</ul>` : ""}${form(d, "language", "language", t("find.add"))}</section>`;
  }

  /** One step of the first start: the sun, and below it what the step asks. */
  function firstRun(d: Draw, setup: AiSetup, tag: string, countries: string[], searches: boolean): string {
    const { t } = d;
    const step = s.view!.step;
    const head = (title: Key) => `<h1 tabindex="-1">${esc(t(title))}</h1>`;
    const foot = (back: Step | null, next: Step, text: Key, kind = "fill") =>
      `<p class="actions steps-on">${back ? button(`p:go:${back}`, esc(t("setup.back")), "outline") : ""}${button(`p:go:${next}`, esc(t(text)), kind)}</p>`;
    let body = "";
    if (step === "ai") {
      // The AI's own choices are the step; this button appears once one of them stands.
      const chosen = setup.state.choice?.main && !setup.state.confirm;
      body = `<p class="hello">${esc(t("setup.hello"))}</p>${head("setup.title")}<p>${esc(t("setup.text"))}</p>${aiChoices(d, setup)}<div class="without">${without(d)}<p>${esc(t("ai.without"))}</p></div>${chosen ? foot(null, "cv", "profile.continue") : ""}`;
    } else if (step === "cv") {
      body = `${head("profile.cvTitle")}<p>${esc(t("profile.cvText"))}</p>${files(d, setup)}${status(d, setup)}<p>${button("p:go:facts", esc(t("profile.byHandInstead")), "outline")}</p>${foot("ai", "search", "profile.skip", "outline")}`;
    } else if (step === "facts") {
      body = `${head("profile.factsTitle")}${status(d, setup)}${sheet(d, setup)}${foot("cv", "search", "profile.continue")}`;
    } else {
      body = `${head("profile.searchTitle")}<p>${esc(t("profile.searchText"))}</p><div data-find-choice></div>${asked(d, countries, tag)}${s.error ? status(d, setup) : ""}${searches ? `<p class="hint">${esc(t("profile.finishSearches"))}</p>` : ""}${foot("facts", "done", "profile.finish")}`;
    }
    return `<div class="ai gate first"><div class="gate-in" data-scroll="first:${step}"><div class="solar-spot"></div><div class="plate first-run pane">${body}</div></div></div>`;
  }

  /** The Profile page of Settings. */
  function page(d: Draw, setup: AiSetup): string {
    const head = `<h1>${esc(d.t("settings.profile"))}</h1>`;
    // Without a view the facts could not be read, and the reason is all there is to show.
    if (!s.view) return head + status(d, setup);
    return `${head}<p>${esc(d.t("profile.pageText"))}</p>${files(d, setup)}${status(d, setup)}${sheet(d, setup)}`;
  }

  return {
    state: s,
    load: () => send("view"),
    go,
    firstRun,
    page,
    /** `argument` is what follows `p:` in a button's name. */
    act(argument: string): void {
      const colon = argument.indexOf(":");
      void actions[colon < 0 ? argument : argument.slice(0, colon)]?.(colon < 0 ? "" : argument.slice(colon + 1));
    },
    input(name: string, value: string): void {
      s.typed[name] = value;
    },
    change(name: string, box: HTMLSelectElement): void {
      if (name === "type") {
        s.adding = box.value as FactType;
        s.unnamed = null;
        clear("add");
        redraw();
      } else if (name.startsWith("permit.")) {
        void send("permit", { country: name.slice(7), may: box.value, text: box.dataset[box.value === "no" ? "no" : "yes"] });
      }
    },
    submit(name: string): void {
      if (name === "add") void add("add", s.adding);
      else if (name === "language") void add("language", "language");
      else if (s.editing) {
        const id = s.editing;
        if (refused("edit", known(id)!.type)) return;
        s.editing = null;
        void send(offered(id) ? "accept" : "change", offered(id) ? { id, changed: typed("edit") } : { id, ...typed("edit") });
      }
    },
  };
}
