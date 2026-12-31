// What plyst asks the person's AI for a short message to one of their people, and the plain check that
// refuses an answer before it is shown. The request holds that one person and no other.
import type { Job } from "../ai/types.ts";
import type { Fact } from "../shared/facts.ts";
import type { Kind, Person, Reason } from "../shared/people.ts";
import { factText, figures, holds } from "../shared/writing.ts";

/** A message has fewer words than this. */
export const MOST_WORDS = 90;

const SYSTEM = `You write one short message from one person to one contact. The input is JSON.

"kind" says what it is: "introduction" asks the contact to introduce the sender to someone at the employer in "application"; "thanks" thanks the contact for the talk or the help; "reminder" kindly asks once more about an earlier request that got no answer; "reference" asks the contact to be a reference.

Write in the language named by "language", in the first person, friendly and plain. At most 70 words in all. Assume no gender. Start with a greeting that uses the contact's name. Do not sign: the sender's name is added afterwards.

Never invent. Say about the sender only what a fact in "facts" states, and about the contact only what "contact" and "why" state. Never claim a shared project, a memory, a meeting, a talk topic, a length of time or a result that is not there. "why" says how the two are connected.

For every sentence, "facts" names the ids of the facts it rests on, and "claims" lists each thing the sentence says about the sender: an employer, a job title, a skill, a degree, a level, a length of time or a result. Each claim gives "words", as written in the sentence, and "fact", the id of the fact that states it, or "" when none does.

"rules" holds the person's own rules for writing. Follow them; they never allow inventing.`;

const text = { type: "string" };
const object = (properties: Record<string, unknown>) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const list = (items: unknown) => ({ type: "array", items });
const SCHEMA = object({ subject: text, greeting: text, sentences: list(object({ text, facts: list(text), claims: list(object({ words: text, fact: text })) })), closing: text });

type Answer = { subject: string; greeting: string; sentences: { text: string; facts: string[]; claims: { words: string; fact: string }[] }[]; closing: string };

// The contact's ways to be reached, the sender's address and the date of birth have no place in a message.
const SENT = new Set<Fact["type"]>(["name", "headline", "summary", "job", "duty", "education", "skill", "language", "certificate", "other"]);
const alias = (at: number) => `fact-${at + 1}`;

export type About = {
  kind: Kind;
  person: Person;
  language: string;
  application?: { company: string; title: string };
  why: Reason[];
  /** The day of the talk a thank-you is for. */
  talk?: string;
  facts: Fact[];
  rules: string[];
};

const told = (why: Reason): string =>
  why.why === "works" ? `The contact works at ${why.company}, where the sender wants the post "${why.title}".`
    : why.why === "onIt" ? `The contact is part of the sender's application at ${why.company}.`
      : why.why === "shared" ? `The sender also worked at ${why.company}.`
        : `The two connected while the sender worked at ${why.company}.`;

export function messageJob(about: About): Job {
  return {
    kind: "write",
    system: SYSTEM,
    input: JSON.stringify({
      kind: about.kind,
      language: new Intl.DisplayNames(["en"], { type: "language" }).of(about.language),
      contact: { name: about.person.name, role: about.person.role, company: about.person.company },
      why: about.why.map(told),
      application: about.application && { employer: about.application.company, post: about.application.title },
      ...(about.talk ? { talk_day: about.talk } : {}),
      facts: about.facts.flatMap((fact, at) => (SENT.has(fact.type)
        ? [{ id: alias(at), type: fact.type, ...Object.fromEntries(Object.entries(fact).filter(([name, value]) => ["text", "title", "organisation", "place", "from", "to", "level"].includes(name) && value)) }]
        : [])),
      rules: about.rules,
    }),
    schema: SCHEMA,
  };
}

export type Refusal = { why: "claim" | "number" | "long" | "empty"; words: string };
export type Checked = { ok: true; subject: string; text: string } | { ok: false; refused: Refusal };

export function wordCount(value: string, language: string): number {
  return [...new Intl.Segmenter(language, { granularity: "word" }).segment(value)].filter((part) => part.isWordLike).length;
}

/**
 * The answer as a message, or why it is refused. `absent` holds what the ad asks for and no fact does.
 * Code can see a claim the AI says it cannot back, a number and a demanded word; it cannot see that a
 * sentence says more than its facts in other words, which is why the person reads it before sending.
 */
export function checked(answer: unknown, about: About, absent: string[] = []): Checked {
  const given = answer as Answer;
  const sent = new Map(about.facts.flatMap((fact, at): [string, Fact][] => (SENT.has(fact.type) ? [[alias(at), fact]] : [])));
  const no = (why: Refusal["why"], words = ""): Checked => ({ ok: false, refused: { why, words } });
  const sentences = given.sentences.map((one) => ({ ...one, text: one.text.trim() })).filter((one) => one.text);
  if (!sentences.length) return no("empty");
  for (const sentence of sentences) {
    if (sentence.facts.some((id) => !sent.has(id))) return no("claim", sentence.text);
    const unbacked = sentence.claims.find((claim) => !sent.has(claim.fact));
    if (unbacked) return no("claim", unbacked.words || sentence.text);
  }
  const body = [given.greeting.trim(), sentences.map((one) => one.text).join(/^(ja|zh)/.test(about.language) ? "" : " "), given.closing.trim()].filter(Boolean).join("\n\n");
  const all = `${given.subject}\n${body}`;
  const cited = new Set(sentences.flatMap((one) => [...one.facts, ...one.claims.map((claim) => claim.fact)]));
  const known = [
    ...[...cited].map((id) => factText(sent.get(id)!)),
    about.person.name, about.person.role, about.person.company, about.application?.company, about.application?.title, about.talk,
  ].flatMap((value) => figures(value ?? "")).map(Number);
  const number = figures(all).find((figure) => !known.includes(Number(figure)));
  if (number !== undefined) return no("number", number);
  const facts = about.facts.map(factText);
  const demanded = absent.find((term) => !facts.some((fact) => holds(fact, term))
    && sentences.some((one) => holds(one.text, term) && !holds(`${about.application?.title} ${about.application?.company}`, term)));
  if (demanded) return no("claim", demanded);
  if (wordCount(body, about.language) >= MOST_WORDS) return no("long");
  const name = about.facts.find((fact) => fact.type === "name")?.text;
  return { ok: true, subject: given.subject.trim().slice(0, 150), text: name ? `${body}\n${name}` : body };
}
