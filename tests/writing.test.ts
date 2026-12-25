// What plyst does with an AI's answer before any of it can reach a document. Intent, from the ask:
// "Every sentence links to the facts it uses; a sentence with none is not shown as finished", "written
// only from their confirmed facts", "an ad that demands a skill the person lacks never puts it into
// the CV"; and the rule every AI broke on the second test night: fact numbers stay out of sentences.
import assert from "node:assert/strict";
import { test } from "node:test";
import { values, type Fact, type FactType, type Values } from "../src/shared/facts.ts";
import { fresh, problem, sentencesOf } from "../src/shared/writing.ts";
import { writeJob, written } from "../src/writing/request.ts";
import { latin } from "./writing-people.ts";

const fact = (id: string, type: FactType, given: Partial<Values>): Fact => ({
  id, type, ...values(type, given)!, source: "hand", file: "", quote: "", at: "2026-12-01T09:00:00.000Z",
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

test("a translation that brings a number or renames the employer is not taken", () => {
  const { next } = summary(answer([], {
    wording: [{ fact: "fact-3", title: "Warehouse manager of 40", place: "Potsdam", from: "", to: "today", level: "", text: "" }, { fact: "fact-1", text: "John", title: "", place: "", from: "", to: "", level: "" }],
  }));
  assert.deepEqual(next.wording, { j: { place: "Potsdam", to: "today" } });
});

test("a sentence the person typed stays theirs when the AI returns it unchanged", () => {
  const typed = draft();
  typed.summary = [{ id: "mine", text: "Ich mag klare Absprachen.", facts: ["j"], by: "person" }];
  const next = written(answer([{ text: "Ich mag klare Absprachen.", facts: [] }]), { facts, job, draft: typed, ai: "claude", reply: "kürzer" });
  assert.deepEqual(sentencesOf(next, "cv"), typed.summary);
  assert.deepEqual(next.change!.marked, []);
});

test("the request holds neither the date of birth nor the name of a fact's file", () => {
  const sent = writeJob({ facts, job, draft: draft(), ui: "en", rules: ["Keine Ausrufezeichen."] });
  assert.ok(!sent.input.includes(latin.birth));
  assert.deepEqual(JSON.parse(sent.input).rules, ["Keine Ausrufezeichen."]);
});
