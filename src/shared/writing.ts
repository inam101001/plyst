// A CV and a letter for one job, and the plain checks that keep an AI's invented words out of them.
// Names, employers, dates and skills are copied from the person's confirmed facts by this code; only the
// sentences are free words, and each of an AI's has to name the facts it rests on. What the person types
// is theirs: nothing here questions it. The window and the main process both read this.
import { custom } from "./customs.ts";
import { documentWords, SECTIONS, type Section } from "./document-words.ts";
import { type Fact, type FactType, PARTS, plain, type Values } from "./facts.ts";

/** `by` says whose words these are now: the AI's, the person's, or a confirmed fact's own. */
export type Sentence = { id: string; text: string; facts: string[]; by: "ai" | "person" | "fact" };
export type Duties = { job: string; sentences: Sentence[] };
export type LetterLine = "to" | "date" | "subject" | "greeting" | "closing";

export type Draft = {
  language: string;
  /** ISO code of the job's country, or "" when nobody knows it. */
  country: string;
  /** `null` follows the country's custom. */
  photo: boolean | null;
  birth: boolean | null;
  pages: 1 | 2 | null;
  /** Which AI wrote it, `null` for one written by hand. */
  ai: string | null;
  headings: Record<Section, string>;
  /** The ticks the person set on facts of the CV, by fact id. A fact without one follows `inCv`. */
  ticked: Record<string, boolean>;
  /** The boxes the person typed in, as the window names them. No answer of an AI replaces those. */
  typed: string[];
  /** Words used in place of a fact's own, translated or typed. The fact stays as it is. */
  wording: Record<string, Partial<Values>>;
  summary: Sentence[];
  duties: Duties[];
  letter: Record<LetterLine, string> & { paragraphs: Sentence[][] };
  /** What the ad asks for, and the person's answer where no fact holds it. */
  missing: { term: string; answer?: "no" }[];
  /** What the AI wants to know from the person. */
  questions: string[];
  /** What the last reply changed, and the draft before it. */
  change: { marked: string[]; removed: string[]; before: string } | null;
};

export type Which = "cv" | "letter";
export type Problem = "noFact" | "number" | "notInFacts";

let count = 0;
export const newId = (): string => `s${Date.now().toString(36)}-${(count++).toString(36)}`;
export const sentence = (text: string, facts: string[], by: Sentence["by"]): Sentence => ({ id: newId(), text, facts, by });

export const factText = (fact: Partial<Values>): string => PARTS.map((part) => fact[part] ?? "").filter(Boolean).join(" ");

/** The fact with the words the draft uses for it. */
export const worded = (draft: Draft, fact: Fact): Fact => ({ ...fact, ...draft.wording[fact.id] });

export function duties(facts: Fact[]): Duties[] {
  const jobs = facts.filter((fact) => fact.type === "job");
  const groups = new Map<string, Sentence[]>(jobs.map((job) => [job.id, []]));
  for (const duty of facts.filter((fact) => fact.type === "duty")) {
    const job = jobs.find((one) => duty.organisation && plain(one.organisation) === plain(duty.organisation))?.id ?? "";
    groups.set(job, [...(groups.get(job) ?? []), sentence(duty.text, [duty.id], "fact")]);
  }
  return [...groups].map(([job, sentences]) => ({ job, sentences }));
}

/** Today as a letter in this language writes it. */
export const dated = (language: string): string => new Intl.DateTimeFormat(language, { day: "numeric", month: "long", year: "numeric" }).format(new Date());

/** A draft as it starts, from the facts alone: what a person without an AI works from. */
export function fresh(facts: Fact[], job: { company: string; title: string; place: string }, language: string, country: string): Draft {
  const words = documentWords(language);
  return {
    language, country, photo: null, birth: null, pages: null, ai: null,
    headings: Object.fromEntries(SECTIONS.map((section) => [section, words[section]])) as Draft["headings"],
    ticked: {},
    typed: [],
    wording: {},
    summary: facts.filter((fact) => fact.type === "summary").map((fact) => sentence(fact.text, [fact.id], "fact")),
    duties: duties(facts),
    letter: {
      to: [job.company, job.place].filter(Boolean).join("\n"), date: dated(language), subject: job.title,
      greeting: words.greeting, closing: words.closing, paragraphs: [[]],
    },
    missing: [], questions: [], change: null,
  };
}

/**
 * Whether the CV holds a fact. Three kinds stay out until ticked: nationality, which many employers must
 * not ask for; a sentence saved as a fact, which was meant for its letter; and a permit for a country
 * other than the job's.
 */
export function inCv(draft: Draft, fact: Fact & { country?: string; apart?: boolean }): boolean {
  const elsewhere = fact.type === "permit" && !!fact.country && fact.country !== draft.country;
  return draft.ticked[fact.id] ?? !(fact.type === "nationality" || fact.apart || elsewhere);
}

export const photoWanted = (draft: Draft): boolean => draft.photo ?? custom(draft.country).photo;
export const birthWanted = (draft: Draft): boolean => draft.birth ?? custom(draft.country).birth;
export const pagesWanted = (draft: Draft): 1 | 2 => draft.pages ?? custom(draft.country).pages;

/** The numbers of a text, with the digits of every script read as the Latin ones. */
export function figures(text: string): string[] {
  const latin = text.normalize("NFKC").replace(/\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0)!;
    let zero = code;
    // Each script's ten digits stand in a row that starts with its zero.
    while (code - zero < 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero--;
    return String(code - zero);
  });
  return latin.match(/\d+/g) ?? [];
}

/** Whether a text names a term. Scripts that join words to their neighbours are searched inside words. */
export function holds(text: string, term: string): boolean {
  const flat = (value: string) => value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
  const wanted = flat(term);
  if (!wanted) return false;
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Arabic}\p{Script=Devanagari}]/u.test(wanted)) return flat(text).includes(wanted);
  const escaped = wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}+#])`, "u").test(flat(text));
}

/** The terms of the ad the AI's words may not use, because no fact holds them. */
export const unheld = (draft: Draft, facts: Fact[]): string[] =>
  draft.missing.map((one) => one.term).filter((term) => !facts.some((fact) => holds(factText(fact), term)));

/** Why a sentence is not finished, or `null`. */
export function problem(draft: Draft, one: Sentence, facts: Fact[]): Problem | null {
  if (one.by === "person") return null;
  const linked = facts.filter((fact) => one.facts.includes(fact.id));
  if (!linked.length) return "noFact";
  if (one.by !== "ai") return null;
  const known = new Set(linked.flatMap((fact) => figures(`${factText(fact)} ${factText(draft.wording[fact.id] ?? {})}`)));
  if (figures(one.text).some((figure) => !known.has(figure))) return "number";
  return unheld(draft, facts).some((term) => holds(one.text, term)) ? "notInFacts" : null;
}

export const sentencesOf = (draft: Draft, which: Which): Sentence[] =>
  which === "cv"
    ? [...draft.summary, ...draft.duties.filter((group) => draft.ticked[group.job] !== false).flatMap((group) => group.sentences)]
    : draft.letter.paragraphs.flat();

export const unfinished = (draft: Draft, which: Which, facts: Fact[]): Sentence[] =>
  sentencesOf(draft, which).filter((one) => one.text.trim() && problem(draft, one, facts) !== null);

export const shown = (draft: Draft, facts: Fact[], ...types: FactType[]): Fact[] =>
  facts.filter((fact) => types.includes(fact.type) && inCv(draft, fact)).map((fact) => worded(draft, fact));

export const period = (fact: Partial<Values>): string => [fact.from, fact.to].filter(Boolean).join(" – ");

const esc = (text: string) => text.replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);
// Words are set apart from the document's direction rather than changing it, so that an English name
// in an Arabic CV reads left to right and its line and bullet stay on the Arabic side.
const run = (text: string) => `<bdi>${esc(text)}</bdi>`;
const lines = (text: string) => text.split("\n").filter((line) => line.trim()).map((line) => `<p>${run(line)}</p>`).join("");
const said = (sentences: Sentence[]) => sentences.map((one) => one.text.trim()).filter(Boolean);

/** Japanese and Chinese sentences follow each other without a space. */
const joined = (draft: Draft, sentences: Sentence[]) => said(sentences).join(/^(ja|zh)/.test(draft.language) ? "" : " ");

/** The name and the ways to reach the person, which head both documents. */
function head(draft: Draft, facts: Fact[]): { name: string; reach: string } {
  const name = shown(draft, facts, "name")[0]?.text ?? "";
  const reach = (["email", "phone", "address", "link"] as const).flatMap((type) => shown(draft, facts, type).map((fact) => fact.text));
  return { name, reach: reach.map((value) => `<span>${run(value)}</span>`).join("") };
}

/** The CV as one column of headings and lines, which employers' software reads in order. */
export function cvHtml(draft: Draft, facts: Fact[], photo: string | null): string {
  const { name, reach } = head(draft, facts);
  const headline = shown(draft, facts, "headline")[0]?.text ?? "";
  const birth = birthWanted(draft) ? shown(draft, facts, "birth")[0]?.text : undefined;
  const section = (heading: Section, body: string) => (body ? `<section><h2>${run(draft.headings[heading])}</h2>${body}</section>` : "");
  const list = (items: string[]) => (items.length ? `<ul>${items.map((item) => `<li>${run(item)}</li>`).join("")}</ul>` : "");
  const entry = (fact: Fact, bullets: string[] = []) =>
    `<article><h3>${run(fact.title || fact.organisation)}</h3><p class="meta">${[fact.title ? fact.organisation : "", fact.place, period(fact)].filter(Boolean).map(run).join(" · ")}</p>${list(bullets)}</article>`;
  const group = (job: string) => said(draft.duties.find((one) => one.job === job)?.sentences ?? []);
  const experience = shown(draft, facts, "job").map((job) => entry(job, group(job.id))).join("") + list(group(""));
  const summary = joined(draft, draft.summary);
  return `<header>${photo && photoWanted(draft) ? `<img alt="" src="${esc(photo)}">` : ""}<div><h1>${run(name)}</h1>${headline ? `<p class="headline">${run(headline)}</p>` : ""}<p class="reach">${reach}</p>${
    birth ? `<p class="reach"><span>${run(draft.headings.born)}: ${run(birth)}</span></p>` : ""}</div></header>${
    section("summary", summary ? `<p>${run(summary)}</p>` : "")}${
    section("experience", experience)}${
    section("education", shown(draft, facts, "education").map((fact) => entry(fact)).join(""))}${
    section("skills", list(shown(draft, facts, "skill").map((fact) => fact.text)))}${
    section("languages", list(shown(draft, facts, "language").map((fact) => [fact.text, fact.level].filter(Boolean).join(" – "))))}${
    section("certificates", list(shown(draft, facts, "certificate").map((fact) => [fact.title, fact.organisation, fact.from].filter(Boolean).join(", "))))}${
    section("other", list(shown(draft, facts, "nationality", "permit", "other").map((fact) => fact.text)))}`;
}

export function letterHtml(draft: Draft, facts: Fact[]): string {
  const { name, reach } = head(draft, facts);
  const { to, date, subject, greeting, closing, paragraphs } = draft.letter;
  return `<header><div><h1>${run(name)}</h1><p class="reach">${reach}</p></div></header><div class="to">${lines(to)}</div>${
    date ? `<p class="date">${run(date)}</p>` : ""}${subject ? `<h2 class="subject">${run(subject)}</h2>` : ""}${lines(greeting)}${
    paragraphs.filter((paragraph) => said(paragraph).length).map((paragraph) => `<p>${run(joined(draft, paragraph))}</p>`).join("")}<div class="closing">${lines(closing)}<p>${run(name)}</p></div>`;
}
