// Intent, from the ask: "A person sees who could introduce them, who they are talking to and who
// needs a reminder, with a short message ready from their own profile", "Each suggestion names its
// reason", "Thanks are due the next working day, one reminder after 10 days, then it stops", with its
// numbered checks quoted at each test. The people and employers are made up.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { linkedinPeople } from "../src/profile/linkedin.ts";
import { applications, type Entry } from "../src/shared/applications.ts";
import type { Fact, FactType } from "../src/shared/facts.ts";
import { formats } from "../src/shared/format.ts";
import { words } from "../src/shared/i18n/index.ts";
import { due, invited, people, reasons } from "../src/shared/people.ts";
import { dueReminders } from "../src/shared/reminders.ts";
import { type About, checked, messageJob } from "../src/writing/message.ts";

const ZONE = "Europe/Berlin";
const job: Entry = { id: "halden", kind: "job", fields: { company: "Halden Logistics GmbH", title: "Operations analyst", added: "2027-01-02" } };
const person = (fields: Record<string, unknown> = {}): Entry =>
  ({ id: "mira", kind: "contact", fields: { name: "Mira Solberg", company: "Halden Logistics", reach: "mira@example.com", ...fields } });
const interview: Entry = { id: "talk", kind: "date", fields: { job: "halden", what: "interview", name: "", day: "2027-01-08", time: "14:00", zone: ZONE } };

const owedOn = (entries: Entry[], today: string) =>
  due(people(entries), applications(entries), today, ZONE).map((one) => `${one.what} since ${one.since}`);

test("a thank-you is due the next working day after an interview, so a Friday's on Monday", () => {
  const entries = [job, interview, person({ jobs: ["halden"] })];
  assert.deepEqual(owedOn(entries, "2027-01-08"), []);
  assert.deepEqual(owedOn(entries, "2027-01-10"), []);
  assert.deepEqual(owedOn(entries, "2027-01-11"), ["thanks since 2027-01-08"]);
  assert.deepEqual(owedOn([job, interview, person({ jobs: ["halden"], thanked: { talk: "2027-01-11" } })], "2027-01-11"), []);
});

// Check 3: "a second reminder is never proposed".
test("one reminder is due after 10 days, and after it none, however long the silence", () => {
  const asked = { kind: "introduction", on: "2027-01-04" };
  const waiting = [job, person({ asks: { halden: asked } })];
  assert.deepEqual(owedOn(waiting, "2027-01-13"), []);
  assert.deepEqual(owedOn(waiting, "2027-01-14"), ["reminder since 2027-01-04"]);
  const reminded = [job, person({ asks: { halden: { ...asked, reminded: "2027-01-14" } } })];
  for (const today of ["2027-01-24", "2027-02-20", "2027-12-01"]) assert.deepEqual(owedOn(reminded, today), []);
  assert.deepEqual(owedOn([job, person({ asks: { halden: { ...asked, answered: "2027-01-09" } } })], "2027-01-14"), ["thanks since 2027-01-09"]);
});

test("Windows is told once of what a person is owed, from 09:00 on its day", () => {
  const f = formats("en", "en-GB");
  const entries = [job, person({ asks: { halden: { kind: "introduction", on: "2027-01-04" } } })];
  const titles = (instant: string, shown = new Set<string>()) =>
    dueReminders(entries, words("en", f.number), f, Date.parse(instant), ZONE, shown).filter((one) => one.job === "people");
  assert.deepEqual(titles("2027-01-14T08:59:00+01:00"), []);
  const [told] = titles("2027-01-14T09:00:00+01:00");
  assert.equal(told!.title, "Remind Mira Solberg?");
  assert.deepEqual(titles("2027-01-15T09:00:00+01:00", new Set([told!.key])), []);
});

const fact = (type: FactType, given: Partial<Fact>): Fact =>
  ({ id: `${type}-${given.text ?? given.organisation}`, type, text: "", title: "", organisation: "", place: "", from: "", to: "", level: "", source: "hand", file: "", quote: "", at: "2026-12-01T09:00:00.000Z", ...given });
const facts = [
  fact("name", { text: "Jonas Weidner" }),
  fact("email", { text: "jonas.weidner@example.org" }),
  fact("birth", { text: "14.03.1991" }),
  fact("job", { title: "Shift lead", organisation: "Nordkai Spedition", from: "2017", to: "2021" }),
  fact("job", { title: "Warehouse lead", organisation: "Havelmann Logistik", from: "March 2021", to: "today" }),
];

test("each suggestion names its reason: the employer, the application, a shared employer or the time they connected", () => {
  const jobs = applications([job]);
  const why = (fields: Record<string, unknown>) => reasons(people([person(fields)])[0]!, jobs, facts).map((one) => `${one.why} ${one.company}`);
  assert.deepEqual(why({ jobs: ["halden"] }), ["works Halden Logistics GmbH", "onIt Halden Logistics GmbH"]);
  assert.deepEqual(why({ company: "Nordkai Spedition" }), ["shared Nordkai Spedition"]);
  // A new LinkedIn export names no employer, only the day the two connected.
  assert.deepEqual(why({ company: "", connected: "2019-06-02" }), ["during Nordkai Spedition"]);
  assert.deepEqual(why({ company: "", connected: "2025-06-02" }), ["during Havelmann Logistik"]);
  assert.deepEqual(why({ company: "Kranich Versand", connected: "2016-06-02" }), []);
});

test("LinkedIn's connections file is read below its notes, with employers or, as since 20 December 2026, without", () => {
  const notes = 'Notes:\r\n"When exporting your connection data, you may notice that some of the email addresses are missing. You will only see email addresses for connections who have allowed it."\r\n\r\n';
  const older = `${notes}First Name,Last Name,URL,Email Address,Company,Position,Connected On\r\nMira,Solberg,https://www.linkedin.com/in/mira-solberg,mira@example.com,Halden Logistics,"Recruiter, operations",12 Jan 2024\r\n`;
  const newer = `${notes}First Name,Last Name,URL,Connected On\r\nMira,Solberg,https://www.linkedin.com/in/mira-solberg,02 Mar 2019\r\n`;
  const mira = { name: "Mira Solberg", link: "https://www.linkedin.com/in/mira-solberg" };
  assert.deepEqual(linkedinPeople(Buffer.from(older), true),
    [{ ...mira, company: "Halden Logistics", role: "Recruiter, operations", reach: "mira@example.com", connected: "2024-01-12" }]);
  assert.deepEqual(linkedinPeople(Buffer.from(newer), true), [{ ...mira, company: "", role: "", reach: "", connected: "2019-03-02" }]);
  // An export the person asked for without connections.
  assert.throws(() => linkedinPeople(readFileSync(join(import.meta.dirname, "fixtures", "cv", "linkedin.zip"))));
});

test("an invitation names its people, without the person themselves or a calendar's own addresses", () => {
  const ics = 'BEGIN:VEVENT\r\nORGANIZER;CN="Solberg, Mira":mailto:mira@example.com\r\nATTENDEE;ROLE=REQ-PARTICIPANT;CN=Jonas Weidner:mailto:jonas.weidner@exa\r\n mple.org\r\nATTENDEE;CN=Room 4:mailto:c_188@resource.calendar.google.com\r\nEND:VEVENT';
  assert.deepEqual(invited(ics, ["Jonas.Weidner@example.org"]), [{ name: "Solberg, Mira", reach: "mira@example.com" }]);
  const mail = "From: Priya Nair <priya.nair@example.com>\nTo: jonas.weidner@example.org\nCc: calendar-notification@example.com, tom.baker@example.com\n\nSee you on Friday.";
  assert.deepEqual(invited(mail, ["jonas.weidner@example.org"]),
    [{ name: "Priya Nair", reach: "priya.nair@example.com" }, { name: "Tom Baker", reach: "tom.baker@example.com" }]);
});

const about: About = {
  kind: "introduction", language: "en", facts, rules: [],
  person: people([person({ role: "Recruiter" })])[0]!,
  application: { company: "Halden Logistics GmbH", title: "Operations analyst" },
  why: [{ why: "works", job: "halden", company: "Halden Logistics GmbH", title: "Operations analyst" }],
};
// The ids the request gave the facts.
const sent = () => (JSON.parse(messageJob(about).input) as { facts: { id: string; type: string }[] }).facts;
type Sentence = { text: string; facts: string[]; claims: { words: string; fact: string }[] };
const answer = (...sentences: Sentence[]) => ({ subject: "An introduction?", greeting: "Hello Mira,", sentences, closing: "Thank you!" });
const lead = () => sent().filter((one) => one.type === "job")[1]!.id;
const backed = (): Sentence => ({ text: "I have been Warehouse lead at Havelmann Logistik since 2021.", facts: [lead()], claims: [{ words: "Warehouse lead", fact: lead() }] });
const why = (given: unknown, absent?: string[]) => {
  const result = checked(given, about, absent);
  return result.ok ? "taken" : `${result.refused.why} ${result.refused.words}`.trim();
};

// Check 1: "a draft with a claim missing from the profile is refused".
test("a draft with a claim, a number or a demanded skill the profile does not hold is refused", () => {
  assert.equal(why(answer(backed(), { text: "I led a team there.", facts: [], claims: [{ words: "led a team", fact: "" }] })), "claim led a team");
  assert.equal(why(answer({ text: "I ran the night shift.", facts: ["fact-99"], claims: [] })), "claim I ran the night shift.");
  assert.equal(why(answer(backed(), { text: "I managed 12 people.", facts: [lead()], claims: [] })), "number 12");
  assert.equal(why(answer(backed(), { text: "I know SAP well.", facts: [lead()], claims: [] }), ["SAP"]), "claim SAP");
  assert.equal(why(answer(backed(), { text: "I would be glad to hear from you. ".repeat(12), facts: [], claims: [] })), "long");
  assert.equal(why(answer()), "empty");
});

test("a draft the profile backs is taken and signed with the person's name", () => {
  assert.deepEqual(checked(answer(backed(), { text: "Could you introduce me there?", facts: [], claims: [] }), about), {
    ok: true,
    subject: "An introduction?",
    text: "Hello Mira,\n\nI have been Warehouse lead at Havelmann Logistik since 2021. Could you introduce me there?\n\nThank you!\nJonas Weidner",
  });
});

// Check 4: "the person's AI gets only the contact it writes to".
test("the request holds the one contact and none of the ways to reach either of them", () => {
  const input = messageJob(about).input;
  assert.deepEqual(JSON.parse(input).contact, { name: "Mira Solberg", role: "Recruiter", company: "Halden Logistics" });
  for (const kept of ["mira@example.com", "jonas.weidner@example.org", "14.03.1991"]) assert.ok(!input.includes(kept), kept);
});
