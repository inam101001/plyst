// The People page and one person's page: who can help and why, who is owed a message, and the
// message itself. Everything shown is worked out here from the person's own records.
import type { PeopleReply } from "../people-ipc.ts";
import { COMPANY, type AiId, type Trouble } from "../ai/types.ts";
import { type Application, type Entry, readDay, writeDay } from "../shared/applications.ts";
import { localTimeZone } from "../shared/calendar.ts";
import { guessLanguage } from "../shared/document-words.ts";
import type { Fact } from "../shared/facts.ts";
import { LANGUAGES } from "../shared/i18n/index.ts";
import { ownLanguageName } from "../shared/languages.ts";
import { type Due, due, introducers, KINDS, type Kind, people, type Person, type Reason, reasons } from "../shared/people.ts";
import { button, esc, fault, icon, named, own, type Draw } from "./html.ts";

export type PeopleContext = {
  entries: Entry[];
  jobs: Application[];
  facts: Fact[];
  /** The chosen AI, or `null` without one. */
  ai: { id: AiId; name: string } | null;
  troubleText: (ai: AiId, trouble: Trouble) => string;
};

export type PeopleCall = (action: string, value?: unknown) => Promise<PeopleReply>;

// A long export holds thousands; the rest are found by typing.
const SHOWN = 40;

export function peopleScreen(call: PeopleCall, changed: () => Promise<unknown>, redraw: () => void, open: (person: string) => void) {
  let context: PeopleContext = { entries: [], jobs: [], facts: [], ai: null, troubleText: () => "" };
  let person = "";
  let typed: Record<string, string> = {};
  let ticked = new Set<number>();
  let query = "";
  let editing = false;
  let busy = false;
  let reply: PeopleReply = {};
  let copied = false;
  /** The message being written: which, for which application and in which language. */
  let choice: { kind: Kind; job: string; language: string } = { kind: "introduction", job: "", language: "en" };
  let words: { subject: string; text: string } | null = null;
  let saving: ReturnType<typeof setTimeout> | undefined;
  let ui = "en";

  const all = () => people(context.entries);
  const current = () => all().find((one) => one.id === person);
  const todays = () => due(all(), context.jobs, today, localTimeZone());
  let today = "";

  async function send(action: string, value?: unknown): Promise<PeopleReply> {
    const next = await call(action, value);
    await changed();
    return next;
  }
  const show = async (action: string, value?: unknown) => {
    reply = await send(action, value);
    redraw();
  };

  /** Saves the typed message; called before anything that reads it. */
  async function save(): Promise<void> {
    clearTimeout(saving);
    if (!words || !person) return;
    const value = { id: person, ...choice, ...words };
    const answer = await call("write", value);
    if (answer.error) reply = answer;
    else if (words && words.subject === value.subject && words.text === value.text) words = null;
    await changed();
  }

  const languageFor = (job: string) => {
    const application = context.jobs.find((one) => one.id === job);
    const guessed = application ? guessLanguage(application.ad || application.title, ui) : ui;
    return LANGUAGES.includes(guessed) ? guessed : "en";
  };
  function pick(kind: Kind, job: string): void {
    const kept = current()?.drafts[kind];
    choice = { kind, job, language: kept && kept.job === job ? kept.language : languageFor(job) };
    reply = {};
    copied = false;
  }

  /** Turns to a person's page, ready to write what is owed or else an introduction. */
  function turn(id: string, kind?: Kind, job?: string): void {
    void save();
    person = id;
    editing = false;
    typed = {};
    const found = current();
    const owed = todays().find((one) => one.person.id === id);
    const jobs = found ? reasons(found, context.jobs, context.facts).flatMap((why) => ("job" in why ? [why.job] : [])) : [];
    pick(kind ?? owed?.what ?? "introduction", job ?? owed?.job ?? jobs[0] ?? "");
    open(id);
  }

  const actions: Record<string, (argument: string) => unknown> = {
    open: (id) => turn(id),
    // From an application's page, or a line of what is owed.
    about: (argument) => {
      const [id, job, kind] = argument.split("|") as [string, string, Kind?];
      turn(id, kind, job);
    },
    skip: (argument) => {
      const [id, what, key] = argument.split("|");
      void show("skip", { id, what, key });
    },
    linkedin: () => void show("linkedin"),
    "read-invitation": () => void show("invitation", { text: typed.invitation ?? "" }).then(tickAll),
    "pick-invitation": () => void show("invitation", { file: true }).then(tickAll),
    keep: () => {
      const chosen = (reply.found ?? []).filter((_, at) => ticked.has(at));
      void show("keep", { people: chosen, job: typed["invitation-job"] ?? "" }).then(() => {
        if (!reply.error) delete typed.invitation;
        redraw();
      });
    },
    edit: () => {
      const found = current()!;
      typed = { name: found.name, company: found.company, role: found.role, reach: found.reach, link: found.link };
      editing = true;
      redraw();
    },
    cancel: () => {
      editing = false;
      redraw();
    },
    link: (job) => void show("link", { id: person, job }),
    answered: (job) => void show("answered", { id: person, job }),
    kind: (kind) => void save().then(() => {
      pick(kind as Kind, choice.job);
      redraw();
    }),
    draft: () => {
      busy = true;
      reply = {};
      redraw();
      const asked = { id: person, ...choice };
      void save().then(() => send("draft", asked)).then((answer) => {
        busy = false;
        if (asked.id === person) reply = answer;
        redraw();
      });
    },
    mail: () => void save().then(() => show("mail", { id: person, kind: choice.kind })),
    copy: () => void save().then(() => send("copy", { id: person, kind: choice.kind })).then(() => {
      copied = true;
      redraw();
    }),
    sent: () => void save().then(() => show("sent", { id: person, ...choice })),
  };

  function tickAll(): void {
    ticked = new Set((reply.found ?? []).map((_, at) => at));
    redraw();
  }

  const why = (d: Draw, reason: Reason) => d.t(`people.why.${reason.why}`, { company: reason.company, title: reason.why === "works" ? reason.title : "" });
  const day = (d: Draw, value: string) => d.f.dayAndMonth(readDay(value));
  const submit = (label: string) => `<button type="submit" class="outline">${esc(label)}</button>`;
  const input = (name: string, label: string, extra = "") =>
    `<label class="entry"><span>${esc(label)}</span><input data-act="h:${name}" maxlength="500" value="${esc(typed[name] ?? "")}" ${extra}></label>`;
  const options = (list: [string, string][], now: string) =>
    list.map(([value, label]) => `<option value="${esc(value)}" ${value === now ? "selected" : ""}>${esc(label)}</option>`).join("");
  const jobSelect = (d: Draw, name: string, now: string) =>
    `<label class="entry"><span>${esc(d.t("people.application"))}</span><select data-act="h:${name}">${options(
      [["", d.t("people.noApplication")], ...context.jobs.map((job): [string, string] => [job.id, `${job.company}, ${job.title}`])], now)}</select></label>`;
  const personFields = (d: Draw) =>
    `<div class="pair">${input("name", d.t("job.contactName"), "required")}${input("company", d.t("people.company"))}</div><div class="pair">${input("role", d.t("job.contactRole"))}${input("reach", d.t("job.contactReach"), 'dir="ltr"')}</div>${input("link", d.t("people.link"), 'inputmode="url" dir="ltr"')}`;

  const row = (d: Draw, one: Person, lines: string[], more = "") =>
    `<li><span><b>${own(one.name)}</b>${lines.map((line) => `<span>${esc(line)}</span>`).join("")}</span><span class="presses">${more}${button(`h:open:${one.id}`, esc(d.t("job.open")), "text", `aria-label="${esc(`${d.t("job.open")}: ${one.name}`)}"`)}</span></li>`;

  const dueLine = (d: Draw, one: Due): string => {
    const key = one.what === "reminder" ? "people.dueReminder" : one.key.startsWith("ask:") ? "people.dueAnswer" : "people.dueTalk";
    return d.t(key, { date: day(d, one.since) });
  };

  const section = (title: string, body: string) => `<section><h2>${esc(title)}</h2>${body}</section>`;

  /** The list under the search box, drawn alone while the person types so that the box stays as it is. */
  function everyone(d: Draw): string {
    const wanted = query.trim().toLocaleLowerCase();
    const found = all().filter((one) => !wanted || `${one.name} ${one.company} ${one.role}`.toLocaleLowerCase().includes(wanted))
      .sort((a, b) => a.name.localeCompare(b.name));
    const more = found.length - SHOWN;
    return `<ul class="rows">${found.slice(0, SHOWN).map((one) => row(d, one, [[one.role, one.company].filter(Boolean).join(", ")].filter(Boolean))).join("")}</ul>${
      more > 0 ? `<p class="hint">${esc(d.t("people.more", { n: more }))}</p>` : ""}`;
  }

  function list(d: Draw): string {
    const { t } = d;
    const everybody = all();
    const owed = todays();
    const helpers = everybody.map((one) => ({ one, why: reasons(one, context.jobs, context.facts) })).filter((entry) => entry.why.length);
    const strength = { works: 0, onIt: 1, shared: 2, during: 3 };
    helpers.sort((a, b) => strength[a.why[0]!.why] - strength[b.why[0]!.why] || a.one.name.localeCompare(b.one.name));
    const found = reply.found;
    const read = reply.read
      ? `<p role="status">${esc([t("people.read", { n: reply.read.added }), reply.read.withoutEmployer ? t("people.readNoEmployer", { n: reply.read.withoutEmployer }) : ""].filter(Boolean).join(" "))}</p>` : "";
    const invitation = found === undefined ? "" : !found.length ? `<p role="status">${esc(t("people.foundNone"))}</p>`
      : `<ul class="rows">${found.map((one, at) => `<li><label class="tick"><input type="checkbox" data-act="h:tick-${at}" ${ticked.has(at) ? "checked" : ""}><span><b>${own(one.name)}</b> <bdi dir="ltr">${esc(one.reach)}</bdi></span></label></li>`).join("")}</ul>${
        jobSelect(d, "invitation-job", typed["invitation-job"] ?? "")}<p class="presses">${button("h:keep", esc(t("people.keep")), "fill", ticked.size ? "" : "disabled")}</p>`;
    return `<div class="scroll" data-scroll="people"><div class="sheet-form people"><h1>${esc(t("top.people"))}</h1><p class="hint">${esc(t("people.lead"))}</p>${
      reply.error ? `<div class="fault" role="alert">${fault(d.t, reply.error)}</div>` : ""}${
      owed.length ? section(t("people.due"), `<ul class="rows">${owed.map((one) => row(d, one.person, [dueLine(d, one)],
        `${button(`h:about:${one.person.id}|${one.job}|${one.what}`, esc(t("people.write")), "outline")}${button(`h:skip:${one.person.id}|${one.what}|${one.key}`, esc(t("people.skip")), "text")}`)).join("")}</ul>`) : ""}${
      helpers.length ? section(t("people.help"), `<ul class="rows">${helpers.slice(0, SHOWN).map(({ one, why: all }) => row(d, one, all.map((reason) => why(d, reason)))).join("")}</ul>`) : ""}${
      everybody.length ? section(t("people.all"), `<label class="entry"><span>${esc(t("people.find"))}</span><input data-act="h:query" type="search" maxlength="200" value="${esc(query)}"></label><div data-everyone>${everyone(d)}</div>`)
        : `<p>${esc(t("people.none"))}</p>`}${
      section(t("people.add"), `<form data-form="h:add" class="small">${personFields(d)}<p class="presses">${submit(t("add.save"))}</p></form>`)}${
      section(t("people.linkedin"), `<p class="hint">${esc(t("people.linkedinHint"))}</p><p class="presses">${button("h:linkedin", icon("clip") + esc(t("people.linkedinPick")), "outline")}</p>${read}`)}${
      section(t("people.invitation"), `<p class="hint">${esc(t("people.invitationHint"))}</p><label class="entry"><span>${esc(t("people.paste"))}</span><textarea data-act="h:invitation" data-scroll="invitation" rows="4" dir="auto">${esc(typed.invitation ?? "")}</textarea></label><p class="presses">${button("h:read-invitation", esc(t("people.readIt")), "outline")}${button("h:pick-invitation", icon("clip") + esc(t("people.pickFile")), "outline")}</p>${invitation}`)}${
      section(t("people.privacyTitle"), (["privacyKept", "privacyWhy", "privacyWhere", "privacyAi", "privacyDelete"] as const).map((key) => `<p class="hint">${esc(t(`people.${key}`))}</p>`).join(""))}</div></div>`;
  }

  function message(d: Draw, one: Person, owed: Due[]): string {
    const { t } = d;
    const kept = one.drafts[choice.kind];
    const now = words ?? (kept && kept.job === choice.job ? { subject: kept.subject, text: kept.text } : { subject: "", text: "" });
    // A second reminder is never offered: the kind is there only while one is due.
    const kinds = KINDS.filter((kind) => kind !== "reminder" || owed.some((item) => item.what === "reminder"));
    const count = [...new Intl.Segmenter(choice.language, { granularity: "word" }).segment(now.text)].filter((part) => part.isWordLike).length;
    const refused = reply.refused ? `<p role="alert">${esc(t(`people.refused.${reply.refused.why}`, { words: reply.refused.words }))}</p>` : "";
    const trouble = reply.trouble?.ai ? `<p role="alert">${esc(context.troubleText(reply.trouble.ai, reply.trouble.trouble))}</p>` : "";
    const write = context.ai
      ? `<p class="presses">${button("h:draft", esc(t(busy ? "people.writing" : "people.writeWith", { ai: context.ai.name })), "fill", busy ? "disabled" : "")}</p><p class="hint">${esc(t("people.gets", { company: COMPANY[context.ai.id] }))}</p>`
      : `<p class="hint">${esc(t("people.noAi"))}</p>`;
    const chips = kinds.map((kind) => button(`h:kind:${kind}`, esc(t(`people.kind.${kind}`)), "outline", `aria-pressed="${kind === choice.kind}"`)).join("");
    const ready = now.text.trim() ? "" : "disabled";
    return section(t("people.message"), `<p class="presses kinds" role="group" aria-label="${esc(t("people.message"))}">${chips}</p><div class="pair">${jobSelect(d, "job", choice.job)}<label class="entry"><span>${esc(t("people.language"))}</span><select data-act="h:language">${options(LANGUAGES.map((tag): [string, string] => [tag, ownLanguageName(tag)]), choice.language)}</select></label></div>${write}${refused}${trouble}
<label class="entry"><span>${esc(t("people.subject"))}</span><input data-act="h:subject" maxlength="150" dir="auto" lang="${choice.language}" value="${esc(now.subject)}"></label><label class="entry"><span>${esc(t("people.text"))}</span><textarea data-act="h:text" data-scroll="message" rows="9" dir="auto" lang="${choice.language}">${esc(now.text)}</textarea></label><p class="hint">${esc(t("people.words", { n: count }))}</p>
<p class="presses">${button("h:mail", icon("mail") + esc(t("people.openMail")), "outline", ready)}${button("h:copy", esc(t("people.copy")), "outline", ready)}${button("h:sent", icon("ok") + esc(t("people.sentIt")), "outline", ready)}</p><p class="hint" role="status">${esc(reply.mail === "copied" ? t("people.tooLong") : copied ? t("people.copied") : t("people.sentHint"))}</p>`);
  }

  function page(d: Draw, one: Person): string {
    const { t } = d;
    const owed = todays().filter((item) => item.person.id === one.id);
    const why_ = reasons(one, context.jobs, context.facts);
    const head = `<div class="jhead">${button("people", icon("back"), "round", named(t("job.back")))}<div><h1>${own(one.name)}</h1><p>${own([one.role, one.company].filter(Boolean).join(", "))}</p><p><bdi dir="ltr">${esc(one.reach)}</bdi></p><p><bdi dir="ltr">${esc(one.link)}</bdi></p></div><span class="presses">${button("h:edit", icon("pen") + esc(t("job.edit")), "outline")}${button(`bin:${one.id}`, esc(t("job.delete", { name: one.name })), "ghost")}</span></div>`;
    if (editing) return `<div class="scroll" data-scroll="person:${esc(one.id)}">${head}<form data-form="h:change" class="sheet-form">${personFields(d)}<p class="presses"><button type="submit" class="fill">${esc(t("form.save"))}</button>${button("h:cancel", esc(t("form.cancel")), "outline")}</p></form></div>`;
    const asks = Object.entries(one.asks).flatMap(([job, ask]) => {
      const company = context.jobs.find((item) => item.id === job)?.company;
      if (job && !company) return [];
      const lines = [t(`people.asked.${ask.kind}`, { date: day(d, ask.on) }), company ?? "",
        ask.reminded ? t("people.reminded", { date: day(d, ask.reminded) }) : "", ask.answered ? t("people.answeredOn", { date: day(d, ask.answered) }) : ""].filter(Boolean);
      return [`<li><span><b>${own(lines[0]!)}</b>${lines.slice(1).map((line) => `<span>${esc(line)}</span>`).join("")}</span>${ask.answered ? "" : button(`h:answered:${job}`, esc(t("people.replied")), "outline")}</li>`];
    }).join("");
    const reasonsList = [...owed.map((item) => dueLine(d, item)), ...why_.map((reason) => why(d, reason))].map((line) => `<li><span>${esc(line)}</span></li>`).join("");
    const joinable = why_.filter((reason) => reason.why === "works" && !one.jobs.includes(reason.job))
      .map((reason) => button(`h:link:${(reason as { job: string }).job}`, esc(t("people.addTo", { company: reason.company })), "outline")).join("");
    return `<div class="scroll" data-scroll="person:${esc(one.id)}">${head}<div class="sheet-form people">${reply.error ? `<div class="fault" role="alert">${fault(d.t, reply.error)}</div>` : ""}<ul class="rows">${reasonsList}${asks}</ul>${joinable ? `<p class="presses">${joinable}</p>` : ""}${message(d, one, owed)}</div></div>`;
  }

  return {
    give(next: PeopleContext, d: Draw, language: string): void {
      context = next;
      ui = language;
      today = writeDay(d.today);
    },
    /** How many are owed a message, for the tab. */
    owed: () => todays().length,
    draw(d: Draw): string {
      const one = person ? current() : undefined;
      return one ? page(d, one) : list(d);
    },
    everyone,
    /** Leaves a person's page for the list. */
    list(): void {
      void save();
      person = "";
      typed = {};
      reply = {};
    },
    leave: () => void save(),
    /** For an application's page: who is on it, and who could introduce the person. */
    onJob(d: Draw, job: Application): string {
      const could = introducers(all(), job).slice(0, 5);
      if (!could.length) return "";
      return `<h3>${esc(d.t("people.couldIntroduce"))}</h3><ul class="rows">${could.map((one) => row(d, one,
        reasons(one, [job], context.facts).map((reason) => why(d, reason)),
        button(`h:about:${one.id}|${job.id}|introduction`, esc(d.t("people.write")), "outline"))).join("")}</ul>`;
    },
    act(argument: string): void {
      const colon = argument.indexOf(":");
      actions[colon < 0 ? argument : argument.slice(0, colon)]?.(colon < 0 ? "" : argument.slice(colon + 1));
    },
    /** True when the list has to be drawn again. */
    input(name: string, value: string): boolean {
      if (name === "query") {
        query = value;
        return true;
      }
      if (name === "subject" || name === "text") {
        const kept = current()?.drafts[choice.kind];
        const before = words ?? (kept && kept.job === choice.job ? { subject: kept.subject, text: kept.text } : { subject: "", text: "" });
        words = { ...before, [name]: value };
        copied = false;
        clearTimeout(saving);
        saving = setTimeout(() => void save().then(redraw), 600);
      } else typed[name] = value;
      return false;
    },
    change(name: string, value: string, checked: boolean): void {
      if (name.startsWith("tick-")) {
        if (checked) ticked.add(Number(name.slice(5)));
        else ticked.delete(Number(name.slice(5)));
      } else if (name === "job") void save().then(() => {
        pick(choice.kind, value);
        redraw();
      });
      else if (name === "language") void save().then(() => {
        choice = { ...choice, language: value };
        redraw();
      });
      else if (name === "invitation-job") typed[name] = value;
      else return;
      redraw();
    },
    submit(name: string): void {
      const value = { ...typed, id: person };
      void show(name, value).then(() => {
        if (reply.error) return;
        editing = false;
        typed = {};
        redraw();
      });
    },
  };
}
