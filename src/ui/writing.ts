// One application's CV and letter. Every word can be typed over; each sentence shows the facts it
// rests on, and an AI's sentence without them is marked unfinished.
import type { Writing, WritingReply } from "../writing-ipc.ts";
import { AIS, COMPANY, type AiId } from "../ai/types.ts";
import { CODES, countryName } from "../shared/countries.ts";
import { documentWords, SECTIONS, type Section } from "../shared/document-words.ts";
import { type Fact, type FactType, FIELDS, type Part } from "../shared/facts.ts";
import type { Key } from "../shared/i18n/index.ts";
import { ownLanguageName, textDirection } from "../shared/languages.ts";
import {
  birthWanted, dated, type Draft, factText, inCv, type LetterLine, newId, pagesWanted, photoWanted, problem, type Sentence, unfinished, unheld, type Which,
} from "../shared/writing.ts";
import { troubleText } from "./ai-setup.ts";
import { button, esc, fault, icon, named, type Draw } from "./html.ts";

export type WritingCall = (action: string, value?: unknown) => Promise<WritingReply>;

const LANGUAGES_OFFERED = ["en", "de", "es", "fr", "pt", "ar", "hi", "id", "ja", "it", "nl", "pl", "sv", "da", "nb", "fi", "tr", "zh", "ko"];
const NAMES: Record<AiId, string> = { claude: "Claude", chatgpt: "ChatGPT", google: "Google", grok: "Grok" };

/** Saves a fact of the person's own; `apart` keeps a sentence of a letter off the CV's list. */
export type AddFact = (type: FactType, text: string, apart: boolean) => Promise<{ fact?: Fact; error: string | null }>;

export function writingScreen(call: WritingCall, addFact: AddFact, redraw: () => void) {
  const s = {
    job: "",
    data: null as Writing | null,
    tab: "cv" as Which,
    /** The application an AI is writing for, "" while none is. One is written at a time. */
    writing: "",
    reply: "",
    error: null as string | null,
    trouble: null as WritingReply["trouble"] | null,
    saved: null as WritingReply["saved"] | null,
  };
  /** What went wrong writing for an application the person had left, shown when they come back. */
  const held = new Map<string, WritingReply>();
  const busy = () => s.writing !== "" && s.writing === s.job;

  async function send(action: string, more: Record<string, unknown> = {}): Promise<WritingReply> {
    const job = s.job;
    const reply = await call(action, { job, ...more });
    // The person may have moved to another application while this was on its way.
    if (job !== s.job) return reply;
    if (reply.writing) s.data = reply.writing;
    s.error = reply.error ?? null;
    s.trouble = reply.trouble ?? null;
    if (reply.saved) s.saved = reply.saved;
    redraw();
    return reply;
  }

  async function load(job: string): Promise<void> {
    if (s.job !== job) Object.assign(s, { job, data: null, tab: "cv", reply: "", error: null, trouble: null, saved: null });
    await send("open");
    const failed = held.get(job);
    if (!failed || s.job !== job) return;
    held.delete(job);
    s.error = failed.error ?? null;
    s.trouble = failed.trouble ?? null;
    redraw();
  }

  /** Keeps what was just changed. Nothing waits for a button, so leaving in the middle loses nothing. */
  function keep(): void {
    if (!s.data) return;
    const job = s.job;
    const draft = structuredClone(s.data.draft);
    s.saved = null;
    // Sent at once, so that closing the window loses nothing: calls arrive in the order they are made.
    void call("save", { job, draft }).then((reply) => {
      if (reply.error && job === s.job) {
        s.error = reply.error;
        redraw();
      }
    });
  }

  /** A box the person typed in keeps their words, whatever an AI answers later. */
  const own = (draft: Draft, box: string) => {
    if (!draft.typed.includes(box)) draft.typed.push(box);
  };

  const sentences = (draft: Draft): Sentence[][] => [draft.summary, ...draft.duties.map((group) => group.sentences), ...draft.letter.paragraphs];
  const find = (id: string): { list: Sentence[]; at: number; one: Sentence } | undefined => {
    for (const list of sentences(s.data!.draft)) {
      const at = list.findIndex((one) => one.id === id);
      if (at >= 0) return { list, at, one: list[at]! };
    }
    return undefined;
  };

  /** Words typed into a box, by the name the box carries. */
  function input(name: string, value: string): void {
    if (name === "reply") return void (s.reply = value);
    if (!s.data) return;
    const { draft } = s.data;
    const [kind, first = "", second = ""] = name.split(":");
    if (kind === "s") {
      const found = find(first);
      if (!found) return;
      found.one.text = value;
      found.one.by = "person";
    } else if (kind === "h") {
      draft.headings[first as Section] = value;
      own(draft, name);
    } else if (kind === "l") {
      draft.letter[first as LetterLine] = value;
      own(draft, name);
    } else if (kind === "f") {
      draft.wording[first] = { ...draft.wording[first], [second]: value };
      own(draft, name);
    }
    keep();
  }

  /** A choice made in a list or a tick. */
  function change(name: string, element: HTMLInputElement | HTMLSelectElement): void {
    if (!s.data) return;
    const { draft } = s.data;
    const [kind, first = ""] = name.split(":");
    const checked = (element as HTMLInputElement).checked;
    if (kind === "inc") draft.ticked[first] = checked;
    else if (kind === "country") draft.country = element.value;
    else if (kind === "photo") draft.photo = checked;
    else if (kind === "birth") draft.birth = checked;
    else if (kind === "pages") draft.pages = element.value === "1" ? 1 : element.value === "2" ? 2 : null;
    else if (kind === "lang") {
      const old = documentWords(draft.language);
      const next = documentWords(element.value);
      for (const section of SECTIONS) if (draft.headings[section] === old[section]) draft.headings[section] = next[section];
      for (const line of ["greeting", "closing"] as const) if (draft.letter[line] === old[line]) draft.letter[line] = next[line];
      if (draft.letter.date === dated(draft.language)) draft.letter.date = dated(element.value);
      draft.language = element.value;
    } else if (kind === "link") {
      const found = find(first);
      if (found && element.value) found.one.facts = [...new Set([...found.one.facts, element.value])];
    } else if (kind === "f" || kind === "s" || kind === "h" || kind === "l") {
      // The typing itself was kept; the marks are drawn again now that it is finished.
      return redraw();
    } else return;
    keep();
    redraw();
  }

  async function write(reply?: string): Promise<void> {
    if (s.writing) return;
    const job = s.job;
    s.writing = job;
    held.delete(job);
    s.trouble = s.saved = null;
    redraw();
    try {
      const done = await send("write", reply ? { reply } : {});
      if (done.trouble || done.error) {
        if (job !== s.job) held.set(job, done);
      } else if (reply && job === s.job) s.reply = "";
    } finally {
      s.writing = "";
      redraw();
    }
  }

  function act(argument: string): void {
    if (!s.data) return;
    const { draft, facts } = s.data;
    const [what, first = "", second = ""] = argument.split(":");
    if (what === "tab") s.tab = first as Which;
    else if (what === "ai") return void write();
    else if (what === "agree") return void window.plystHost.ai("agree", first).then(() => write(s.reply.trim() || undefined));
    else if (what === "resume") return void window.plystHost.ai("resume", first).then(() => write(s.reply.trim() || undefined));
    else if (what === "photo") return void send("photo");
    else if (what === "nophoto") return void send("noPhoto");
    else if (what === "pdf") {
      s.saved = null;
      return void send("pdf", { which: s.tab, to: first });
    } else if (what === "unlink") {
      const found = find(first);
      if (found) found.one.facts = found.one.facts.filter((id) => id !== second);
      keep();
    } else if (what === "del") {
      const found = find(first);
      found?.list.splice(found.at, 1);
      keep();
    } else if (what === "add") {
      const list = first === "summary" ? draft.summary
        : first === "par" ? draft.letter.paragraphs[Number(second)]!
          : (draft.duties.find((group) => group.job === second) ?? draft.duties[draft.duties.push({ job: second, sentences: [] }) - 1]!).sentences;
      const added: Sentence = { id: newId(), text: "", facts: [], by: "person" };
      list.push(added);
      redraw();
      document.querySelector<HTMLElement>(`[data-act="w:s:${added.id}"]`)?.focus();
      return;
    } else if (what === "addpar") {
      draft.letter.paragraphs.push([]);
      keep();
    } else if (what === "newfact" || what === "have") {
      // Saved as a fact of the person's own, which their yes on this button confirms.
      const one = what === "newfact" ? find(first)?.one : undefined;
      const term = draft.missing[Number(first)]?.term;
      if (what === "have" && second === "no") {
        draft.missing[Number(first)]!.answer = "no";
        keep();
      } else {
        const words = one ? one.text.trim() : term;
        if (!words) return;
        return void addFact(one ? "other" : "skill", words, !!one).then(async ({ fact, error }) => {
          if (!fact) {
            s.error = error;
            return redraw();
          }
          if (one) one.facts = [...one.facts, fact.id];
          keep();
          await send("open");
        });
      }
    } else if (what === "undo" && draft.change) {
      s.data.draft = JSON.parse(draft.change.before) as Draft;
      keep();
    } else if (what === "seen") {
      draft.change = null;
      keep();
    }
    redraw();
  }

  function submit(): void {
    const words = s.reply.trim();
    if (words) void write(words);
  }

  const factLabel = (fact: Fact) => {
    const words = factText(fact);
    return words.length > 46 ? `${words.slice(0, 45)}…` : words;
  };

  function sentenceRow(d: Draw, one: Sentence, data: Writing): string {
    const { t } = d;
    const { draft, facts } = data;
    const wrong = one.text.trim() ? problem(draft, one, facts) : null;
    const marked = draft.change?.marked.includes(one.id);
    const chips = one.facts.flatMap((id) => facts.filter((fact) => fact.id === id)).map((fact) =>
      `<li><bdi>${esc(factLabel(fact))}</bdi>${button(`w:unlink:${one.id}:${fact.id}`, icon("no"), "round", named(t("write.unlink", { fact: factLabel(fact) })))}</li>`).join("");
    const others = facts.filter((fact) => !one.facts.includes(fact.id))
      .map((fact) => `<option value="${esc(fact.id)}">${esc(`${t(`fact.${fact.type}` as Key)}: ${factLabel(fact)}`)}</option>`).join("");
    return `<li class="sen${wrong ? " open" : ""}${marked ? " changed" : ""}">
<textarea data-act="w:s:${one.id}" rows="2" dir="auto" aria-label="${esc(t("write.sentence"))}" ${busy() ? "disabled" : ""}>${esc(one.text)}</textarea>
<div class="under">${marked ? `<b class="mark-new">${esc(t("write.changed"))}</b>` : ""}${wrong ? `<span class="why">${esc(t(`write.${wrong}`))}</span>` : ""}<ul class="linked" aria-label="${esc(t("write.facts"))}">${chips}</ul>
<select data-act="w:link:${one.id}" aria-label="${esc(t("write.link"))}"><option value="">${esc(t("write.link"))}</option>${others}</select>
${wrong === "noFact" ? button(`w:newfact:${one.id}`, esc(t("write.newFact")), "outline") : ""}${button(`w:del:${one.id}`, esc(t("write.delete")), "text")}</div></li>`;
  }

  const rows = (d: Draw, list: Sentence[], data: Writing, add: string) =>
    `<ul class="sens">${list.map((one) => sentenceRow(d, one, data)).join("")}</ul><p class="presses">${button(add, icon("plus") + esc(d.t("write.addSentence")), "outline")}</p>`;

  const line = (name: string, label: string, value: string, many = false) =>
    many ? `<label class="entry"><span>${esc(label)}</span><textarea data-act="w:${name}" rows="2" dir="auto">${esc(value)}</textarea></label>`
      : `<label class="entry"><span>${esc(label)}</span><input data-act="w:${name}" type="text" dir="auto" maxlength="2000" value="${esc(value)}"></label>`;

  const heading = (d: Draw, draft: Draft, section: Section) =>
    `<input class="heading" data-act="w:h:${section}" type="text" dir="auto" maxlength="200" aria-label="${esc(d.t("write.heading"))}" value="${esc(draft.headings[section])}">`;

  /** A fact as the CV writes it: ticked in or out, and each of its words open to change. */
  function factRow(d: Draw, data: Writing, fact: Fact): string {
    const { draft } = data;
    const words = { ...fact, ...draft.wording[fact.id] };
    const inside = inCv(draft, fact);
    const inputs = FIELDS[fact.type].filter((part: Part) => fact[part]).map((part: Part) =>
      `<input data-act="w:f:${fact.id}:${part}" type="text" dir="auto" maxlength="4000" aria-label="${esc(`${d.t(`fact.${fact.type}` as Key)}: ${fact[part]}`)}" value="${esc(words[part])}">`).join("");
    return `<li class="used${inside ? "" : " out"}"><input type="checkbox" data-act="w:inc:${fact.id}" ${inside ? "checked" : ""} aria-label="${esc(d.t("write.include", { fact: factLabel(fact) }))}"><div>${inputs}</div></li>`;
  }

  function cv(d: Draw, data: Writing): string {
    const { draft, facts } = data;
    const of = (...types: FactType[]) => facts.filter((fact) => types.includes(fact.type));
    const list = (items: Fact[]) => `<ul class="useds">${items.map((fact) => factRow(d, data, fact)).join("")}</ul>`;
    const section = (name: Section, items: Fact[]) => (items.length ? `<section>${heading(d, draft, name)}${list(items)}</section>` : "");
    const top = of("name", "headline", "email", "phone", "address", "link", ...(birthWanted(draft) ? ["birth" as const] : []));
    const jobs = of("job").map((job) =>
      `<div class="one-job">${list([job])}${!inCv(draft, job) ? "" : rows(d, draft.duties.find((group) => group.job === job.id)?.sentences ?? [], data, `w:add:job:${job.id}`)}</div>`).join("");
    const loose = draft.duties.find((group) => group.job === "")?.sentences ?? [];
    return `<section aria-label="${esc(d.t("write.you"))}"><h2>${esc(d.t("write.you"))}</h2>${list(top)}</section>
<section>${heading(d, draft, "summary")}${rows(d, draft.summary, data, "w:add:summary")}</section>
<section>${heading(d, draft, "experience")}${jobs}${loose.length || !of("job").length ? rows(d, loose, data, "w:add:job:") : ""}</section>
${section("education", of("education"))}${section("skills", of("skill"))}${section("languages", of("language"))}${section("certificates", of("certificate"))}${section("other", of("nationality", "permit", "other"))}`;
  }

  function letter(d: Draw, data: Writing): string {
    const { t } = d;
    const { draft } = data;
    const { letter: l } = draft;
    const paragraphs = l.paragraphs.map((paragraph, at) =>
      `<div class="one-job"><h3>${esc(t("write.paragraph", { n: at + 1 }))}</h3>${rows(d, paragraph, data, `w:add:par:${at}`)}</div>`).join("");
    return `<section>${line("l:to", t("write.to"), l.to, true)}<div class="pair">${line("l:date", t("write.date"), l.date)}${line("l:subject", t("write.subject"), l.subject)}</div>${line("l:greeting", t("write.greeting"), l.greeting)}</section>
<section>${paragraphs}<p class="presses">${button("w:addpar", icon("plus") + esc(t("write.addParagraph")), "outline")}</p></section>
<section>${line("l:closing", t("write.closing"), l.closing)}</section>`;
  }

  /** What plyst still needs from the person, each with the press that gives it. */
  function needs(d: Draw, data: Writing): string {
    const { t } = d;
    const { draft, facts, photo, job } = data;
    const has = (...types: FactType[]) => facts.some((fact) => types.includes(fact.type));
    const profile = button("page-of:profile", esc(t("write.openProfile")), "outline");
    const item = (words: string, press = "") => `<li><span>${esc(words)}</span>${press ? `<span class="presses">${press}</span>` : ""}</li>`;
    const not = new Set(unheld(draft, facts));
    const items = [
      has("name") ? "" : item(t("write.needName"), profile),
      has("email", "phone") ? "" : item(t("write.needReach"), profile),
      has("job", "education") ? "" : item(t("write.needPast"), profile),
      birthWanted(draft) && !has("birth") ? item(t("write.needBirth"), profile) : "",
      photoWanted(draft) && !photo ? item(t("write.needPhoto"), button("w:photo", esc(t("write.choosePhoto")), "outline")) : "",
      draft.country ? "" : item(t("write.needCountry")),
      job.ad ? "" : item(t("write.needAd"), button(`edit:${job.id}`, esc(t("write.addAd")), "outline")),
      ...draft.missing.map((one, at) => (!not.has(one.term) || one.answer ? ""
        : item(t("write.needTerm", { term: one.term }), button(`w:have:${at}:yes`, esc(t("write.iHave")), "outline") + button(`w:have:${at}:no`, esc(t("write.iHaveNot")), "text")))),
      ...draft.questions.map((question) => item(question)),
    ].join("");
    return items ? `<section class="needs" aria-labelledby="h-needs"><h2 id="h-needs">${esc(t("write.needs"))}</h2><ul class="rows">${items}</ul></section>` : "";
  }

  /** `paused`: the chosen AI, while plyst sends it nothing. */
  function page(d: Draw, paused: AiId | null): string {
    const { t } = d;
    const data = s.data;
    if (!data) return `<div class="scroll" data-scroll="writing"><div class="hint fault">${s.error ? fault(d.t, s.error) : ""}</div></div>`;
    const { draft, facts, job, ai, photo } = data;
    const option = (value: string, label: string, now: string) => `<option value="${esc(value)}" ${value === now ? "selected" : ""}>${esc(label)}</option>`;
    const tab = (which: Which, label: Key) => button(`w:tab:${which}`, esc(t(label)), "outline tab", `aria-pressed="${s.tab === which}"`);
    const head = `<div class="jhead">${button(`job:${job.id}`, icon("back"), "round", named(t("write.back")))}<div><h1><bdi>${esc(job.company)}</bdi></h1><p><bdi>${esc(job.title)}</bdi></p></div><div class="presses" role="group" aria-label="${esc(t("write.title"))}">${tab("cv", "write.cv")}${tab("letter", "write.letter")}</div></div>`;
    const languages = [...new Set([draft.language, ...LANGUAGES_OFFERED])];
    const places = CODES.map((code) => [code, countryName(code, document.documentElement.lang)] as const).sort((a, b) => a[1].localeCompare(b[1], document.documentElement.lang));
    const tick = (name: string, label: string, on: boolean) => `<label class="tick"><input type="checkbox" data-act="w:${name}" ${on ? "checked" : ""}><span>${esc(label)}</span></label>`;
    const settings = `<div class="doc-choices"><label class="entry"><span>${esc(t("write.language"))}</span><select data-act="w:lang">${languages.map((tag) => option(tag, ownLanguageName(tag), draft.language)).join("")}</select></label>
<label class="entry"><span>${esc(t("write.country"))}</span><select data-act="w:country">${option("", t("write.countryUnknown"), draft.country)}${places.map(([code, name]) => option(code, name, draft.country)).join("")}</select></label>${
      s.tab === "cv" ? `<label class="entry"><span>${esc(t("write.length"))}</span><select data-act="w:pages">${option("1", t("write.onePage"), String(pagesWanted(draft)))}${option("2", t("write.twoPages"), String(pagesWanted(draft)))}</select></label>
${tick("photo", t("write.photo"), photoWanted(draft))}${tick("birth", t("write.birth"), birthWanted(draft))}${
        photoWanted(draft) && photo ? `<span class="photo"><img src="${esc(photo)}" alt="${esc(t("write.photo"))}">${button("w:photo", esc(t("write.changePhoto")), "text")}${button("w:nophoto", esc(t("write.removePhoto")), "text")}</span>` : ""}` : ""}</div>`;
    const writer = ai
      ? `${button("w:ai", esc(t(draft.ai ? "write.again" : "write.with", { ai: NAMES[ai] })), "fill", s.writing ? "disabled" : "")}${
        draft.ai ? `<form class="replying" data-form="w:reply"><input data-act="w:reply" type="text" maxlength="2000" dir="auto" aria-label="${esc(t("write.replyLabel"))}" placeholder="${esc(t("write.replyHint"))}" value="${esc(s.reply)}"><button type="submit" class="outline" ${s.writing ? "disabled" : ""}>${esc(t("write.replySend"))}</button></form>` : ""}`
      : `<p class="hint">${esc(t("write.byHand"))}</p>`;
    const by = draft.ai && AIS.includes(draft.ai as AiId) ? `<p class="hint">${esc(t("write.writtenBy", { ai: NAMES[draft.ai as AiId] }))}</p>` : "";
    const failed = ai && ai === paused && !busy()
      ? `<p class="failed" role="alert">${esc(t("setup.paused", { company: COMPANY[ai], name: NAMES[ai] }))}</p>${button(`w:resume:${ai}`, esc(t("setup.tryAgain")), "outline")}`
      : s.trouble?.ai
      ? `<p class="failed" role="alert">${esc(troubleText(t, s.trouble.ai, s.trouble.trouble))}</p>${s.trouble.trouble === "needs-agreement" ? button(`w:agree:${s.trouble.ai}`, esc(t("write.agree", { ai: NAMES[s.trouble.ai] })), "outline") : ""}` : "";
    const change = draft.change
      ? `<div class="changes" role="status"><p>${esc(draft.change.marked.length || draft.change.removed.length ? t("write.marked") : t("write.noChange"))}</p>${
        draft.change.removed.length ? `<p>${esc(t("write.removed"))}</p><ul>${draft.change.removed.map((words) => `<li><del dir="auto">${esc(words)}</del></li>`).join("")}</ul>` : ""}<p class="presses">${button("w:undo", icon("undo") + esc(t("look.undo")), "outline")}${button("w:seen", esc(t("write.seen")), "text")}</p></div>` : "";
    const open = unfinished(draft, s.tab, facts).length;
    const saved = s.saved && s.saved.which === s.tab
      ? `<p role="status">${esc(t(s.saved.to === "file" ? "write.savedFile" : "write.savedApplication", { n: s.saved.pages }))}${s.saved.pages > s.saved.wanted ? ` <b>${esc(t("write.tooLong", { n: s.saved.wanted }))}</b>` : ""}</p>` : "";
    const print = `<div class="printing">${open ? `<p class="why">${esc(t("write.unfinished", { n: open }))}</p>` : ""}<p class="presses">${button("w:pdf:file", esc(t("write.savePdf")), "fill", open || busy() ? "disabled" : "")}${button("w:pdf:application", icon("clip") + esc(t("write.attach")), "outline", open || busy() ? "disabled" : "")}</p>${saved}</div>`;
    return `<div class="scroll writing" data-scroll="writing">${head}<div class="doc">${settings}<div class="writer">${writer}${busy() ? `<p role="status">${esc(t("write.busy"))}</p>` : ""}${by}${failed}${s.error ? `<div class="failed fault" role="alert">${fault(t, s.error)}</div>` : ""}</div>${change}${needs(d, data)}
<div class="paper" lang="${esc(draft.language)}" dir="${textDirection(draft.language)}">${s.tab === "cv" ? cv(d, data) : letter(d, data)}</div>${print}</div></div>`;
  }

  return { load, page, act, input, change, submit, job: () => s.job };
}
