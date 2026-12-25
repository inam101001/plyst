// What plyst does with an AI's answer before any of it can reach a document. Intent, from the ask:
// "Every sentence links to the facts it uses; a sentence with none is not shown as finished", "written
// only from their confirmed facts", "an ad that demands a skill the person lacks never puts it into
// the CV"; and the rule every AI broke on the second test night: fact numbers stay out of sentences.
import assert from "node:assert/strict";
import { test } from "node:test";
import { values, type Fact, type FactType, type Values } from "../src/shared/facts.ts";
import { cvHtml, fresh, problem, sentencesOf } from "../src/shared/writing.ts";
import { writeJob, written } from "../src/writing/request.ts";
import { latin } from "./writing-people.ts";

const fact = (id: string, type: FactType, given: Partial<Values>, more: { country?: string; apart?: true } = {}): Fact => ({
  id, type, ...values(type, given)!, source: "cv", file: "Weidner-Lebenslauf.pdf", quote: "", at: "2026-12-01T09:00:00.000Z", ...more,
});
const facts = [
  fact("n", "name", { text: latin.name }),
  fact("b", "birth", { text: latin.birth }),
  fact("j", "job", latin.jobs[0]!),
  fact("s", "skill", { text: latin.skills[0]! }),
];
const job = { company: "Kranich Versand", title: "Leitung Lager", place: "Berlin", ad: latin.ad.text };
const draft = () => fresh(facts, job, "de", "DE");

const answer = (sentences: { text: string; facts: string[] }[], more: Record<string, unknown> = {}) => ({
  language: "de", summary: sentences, duties: [], wording: [], asks: [], questions: [],
  letter: { subject: "", greeting: "", paragraphs: [], closing: "" },
  headings: { summary: "", experience: "", education: "", skills: "", languages: "", certificates: "", other: "", born: "" },
  ...more,
});
const summary = (given: unknown) => {
  const next = written(given, { facts, job, draft: draft(), ai: "claude" });
  return { next, wrong: next.summary.map((one) => problem(next, one, facts)), words: next.summary.map((one) => one.text) };
};

test("fact names are taken out of a sentence, and a year or an abbreviation in brackets stays", () => {
  const { words } = summary(answer([
    { text: "Ich leite ein Lager [fact-3].", facts: ["fact-3"] },
    { text: "Ich kenne SAP EWM (fact 4, fact 3).", facts: ["fact-4"] },
    { text: "Seit 2021 (heute noch) bin ich Lagerleiter (ADR).", facts: ["fact-3"] },
  ]));
  assert.deepEqual(words, ["Ich leite ein Lager.", "Ich kenne SAP EWM.", "Seit 2021 (heute noch) bin ich Lagerleiter (ADR)."]);
});

test("a sentence with no fact, a fact that does not exist, a number or a demanded skill of its own is unfinished", () => {
  const { wrong } = summary(answer([
    { text: "Ich bin zuverlässig.", facts: [] },
    { text: "Ich bin pünktlich.", facts: ["fact-9"] },
    { text: "Ich leite seit 2021 ein Team von 12 Menschen.", facts: ["fact-3"] },
    { text: "Ich plane Schichten mit Six Sigma.", facts: ["fact-3"] },
    { text: "Ich leite seit 2021 das Lager bei Havelmann Logistik.", facts: ["fact-3"] },
  ], { asks: ["Six Sigma", "SAP EWM"] }));
  assert.deepEqual(wrong, ["noFact", "noFact", "number", "notInFacts", null]);
});

const translated = (fact: string, parts: Record<string, string>) => ({ fact, text: "", title: "", place: "", from: "", to: "", level: "", ...parts });

test("a translation that brings a number or a demanded skill, or renames the person or the employer, is not taken", () => {
  const { next } = summary(answer([], {
    wording: [
      translated("fact-3", { title: "Warehouse manager of 40", organisation: "Havelmann Global", place: "Potsdam", to: "today" }),
      translated("fact-1", { text: "John" }),
      translated("fact-4", { text: "SAP EWM and Six Sigma" }),
    ],
    asks: ["Six Sigma"],
  }));
  assert.deepEqual(next.wording, { j: { place: "Potsdam", to: "today" } });
});

test("writing again over a kept draft marks what it replaced and keeps the way back", () => {
  const typed = draft();
  typed.summary = [{ id: "mine", text: "Ich mag klare Absprachen.", facts: ["j"], by: "person" }];
  const next = written(answer([{ text: "Ich leite ein Lager.", facts: ["fact-3"] }]), { facts, job, draft: typed, ai: "claude", kept: true });
  assert.deepEqual(next.change!.removed, ["Ich mag klare Absprachen."]);
  assert.deepEqual(next.change!.marked, [next.summary[0]!.id]);
  assert.deepEqual(JSON.parse(next.change!.before).summary, typed.summary);
});

test("an answer keeps what the person typed outside the sentences and lists a letter line it changed", () => {
  const typed = draft();
  typed.headings.summary = "Kurz gesagt";
  typed.letter.greeting = "Guten Tag Frau Roth,";
  typed.letter.closing = "Bis bald";
  typed.wording = { j: { title: "Leiter Lager" }, n: { text: "J. Weidner" } };
  typed.typed = ["h:summary", "l:greeting", "f:j:title", "f:n:text"];
  const next = written(answer([], {
    headings: { summary: "Profil", experience: "Werdegang", education: "", skills: "", languages: "", certificates: "", other: "", born: "" },
    letter: { subject: "", greeting: "Hallo,", paragraphs: [], closing: "Viele Grüße" },
    wording: [translated("fact-3", { title: "Lagermeister", place: "Potsdam" })],
  }), { facts, job, draft: typed, ai: "claude", reply: "kürzer" });
  assert.deepEqual([next.headings.summary, next.headings.experience, next.letter.greeting, next.letter.closing], ["Kurz gesagt", "Werdegang", "Guten Tag Frau Roth,", "Viele Grüße"]);
  assert.deepEqual(next.wording, { j: { title: "Leiter Lager", place: "Potsdam" }, n: { text: "J. Weidner" } });
  assert.deepEqual(next.change!.removed, ["Bis bald"]);
});

test("a subject, greeting, closing or heading with a number or a demanded skill of its own gives way to plyst's words", () => {
  const next = written(answer([], {
    asks: ["Six Sigma", "Lager"],
    headings: { summary: "Six Sigma", experience: "12 Jahre Erfahrung", education: "", skills: "", languages: "", certificates: "", other: "", born: "" },
    letter: { subject: "Leitung Lager: Six Sigma", greeting: "Sehr geehrte Six Sigma Gruppe,", paragraphs: [], closing: "Nach 12 Jahren" },
  }), { facts: facts.filter((one) => one.id !== "j"), job, draft: draft(), ai: "claude" });
  const plain = draft();
  assert.deepEqual([next.headings.summary, next.headings.experience, next.letter.subject, next.letter.greeting, next.letter.closing],
    [plain.headings.summary, plain.headings.experience, job.title, plain.letter.greeting, plain.letter.closing]);
  // The job's own title may stand in the subject, also where the ad "demands" one of its words.
  const titled = written(answer([], { asks: ["Lager"], letter: { subject: "Bewerbung: Leitung Lager", greeting: "", paragraphs: [], closing: "" } }),
    { facts: facts.filter((one) => one.id !== "j"), job, draft: draft(), ai: "claude" });
  assert.equal(titled.letter.subject, "Bewerbung: Leitung Lager");
});

// From the ask: a person is never made to prove to plyst what they write about themselves.
test("what the person typed is not questioned, whatever it claims and whether or not it names a fact", () => {
  const typed = draft();
  typed.missing = [{ term: "Six Sigma" }];
  const claim = "Ich habe 12 Jahre Erfahrung mit Six Sigma.";
  assert.equal(problem(typed, { id: "a", text: claim, facts: [], by: "person" }, facts), null);
  assert.equal(problem(typed, { id: "b", text: claim, facts: ["j"], by: "person" }, facts), null);
  assert.equal(problem(typed, { id: "c", text: claim, facts: ["j"], by: "ai" }, facts), "number");
});

test("the same duty under two jobs stays two sentences, each with its own fact", () => {
  const twice = draft();
  const text = "Die jährliche Inventur vorbereitet.";
  twice.duties = [{ job: "j", sentences: [{ id: "one", text, facts: ["j"], by: "fact" }] }, { job: "", sentences: [{ id: "two", text, facts: ["s"], by: "fact" }] }];
  const next = written(answer([], { duties: [{ job: "fact-3", sentences: [{ text, facts: [] }] }, { job: "", sentences: [{ text, facts: [] }] }] }),
    { facts, job, draft: twice, ai: "claude" });
  assert.deepEqual(next.duties, twice.duties);
});

test("nationality, a letter sentence saved as a fact and another country's permit are in the CV only when ticked", () => {
  const all = [
    ...facts,
    fact("x", "nationality", { text: "Österreichisch" }),
    fact("a", "other", { text: "Die Stelle bei Kranich Versand reizt mich." }, { apart: true }),
    fact("c", "permit", { text: "Needs a visa or sponsorship to work in Canada" }, { country: "CA" }),
    fact("d", "permit", { text: "May work in Germany" }, { country: "DE" }),
    fact("o", "other", { text: "Führerschein Klasse B" }),
  ];
  const own = fresh(all, job, "de", "DE");
  const listed = () => all.slice(facts.length).filter((one) => cvHtml(own, all, null).includes(one.text)).map((one) => one.id);
  assert.deepEqual(listed(), ["d", "o"]);
  own.ticked = { x: true, a: true, c: true, o: false };
  assert.deepEqual(listed(), ["x", "a", "c", "d"]);
});

test("a sentence the person typed stays theirs when the AI returns it unchanged", () => {
  const typed = draft();
  typed.summary = [{ id: "mine", text: "Ich mag klare Absprachen.", facts: ["j"], by: "person" }];
  const next = written(answer([{ text: "Ich mag klare Absprachen.", facts: [] }]), { facts, job, draft: typed, ai: "claude", reply: "kürzer" });
  assert.deepEqual(sentencesOf(next, "cv"), typed.summary);
  assert.deepEqual(next.change!.marked, []);
});

// From the ask: what a person types is theirs, so a reply may not drop it for naming no fact.
test("a reply's request marks the sentences the person typed and says they stay", () => {
  const typed = draft();
  typed.summary = [
    { id: "mine", text: "Ich mag klare Absprachen.", facts: [], by: "person" },
    { id: "theirs", text: "Ich leite ein Lager.", facts: ["j"], by: "ai" },
  ];
  const sent = writeJob({ facts, job, draft: typed, ui: "en", rules: [], reply: "kürzer" });
  assert.deepEqual(JSON.parse(sent.input).current.summary, [
    { text: "Ich mag klare Absprachen.", facts: [], own: true },
    { text: "Ich leite ein Lager.", facts: ["fact-3"] },
  ]);
  assert.match(sent.system, /marked "own".*stays word for word/);
});

test("the request holds neither the date of birth nor the name of a fact's file", () => {
  const sent = writeJob({ facts, job, draft: draft(), ui: "en", rules: ["Keine Ausrufezeichen."] });
  assert.ok(!sent.input.includes(latin.birth));
  assert.ok(!sent.input.includes("Weidner-Lebenslauf.pdf"));
  assert.deepEqual(JSON.parse(sent.input).rules, ["Keine Ausrufezeichen."]);
});
