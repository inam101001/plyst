// Intent, from the ask: "what is due today, what comes next", "a set-aside item returns on its
// date", "deleting offers an undo" and "one search finds anything".
import assert from "node:assert/strict";
import { test } from "node:test";
import { applications, type Entry, marked, search, timeline, undone } from "../src/shared/applications.ts";
import { formats } from "../src/shared/format.ts";
import { words } from "../src/shared/i18n/index.ts";

const f = formats("en", "en-GB");
const t = words("en", f.number);
const job = (id: string, company: string, fields: Record<string, unknown> = {}): Entry =>
  ({ id, kind: "job", fields: { company, title: "Operations analyst", added: "2027-01-02", ...fields } });
const groups = (entries: Entry[], today: string) =>
  timeline(applications(entries), t, f, today, "Europe/Berlin").map((one) => `${one.name} ${one.group}`);

const found = (entries: Entry[], typed: string) => search(applications(entries), typed).map((one) => `${one.job.company} ${one.where}`);

test("what needs the person today stands first: an interview, then a closing date, then a silence of 10 days", () => {
  const entries: Entry[] = [
    job("a", "Alder Foods", { sent: "2027-01-01" }),
    job("b", "Brightwater", { closes: "2027-01-20" }),
    job("c", "Coppergate", { sent: "2026-12-26" }),
    job("d", "Dunmore Rail", { sent: "2027-01-02" }),
    { id: "talk", kind: "date", fields: { job: "d", what: "interview", day: "2027-01-05", time: "14:00", zone: "Europe/Berlin" } },
  ];
  assert.deepEqual(groups(entries, "2027-01-05"), ["Dunmore Rail needs", "Brightwater needs", "Coppergate needs", "Alder Foods waiting"]);
});

test("a date named by the person is due on its day", () => {
  const entries: Entry[] = [
    job("a", "Alder Foods", { sent: "2027-01-01" }),
    { id: "due", kind: "date", fields: { job: "a", what: "other", name: "Work sample due", day: "2027-01-05" } },
  ];
  const [line] = timeline(applications(entries), t, f, "2027-01-05", "Europe/Berlin");
  assert.equal(line!.group, "needs");
  assert.equal(line!.step!.label, "Work sample due");
});

test("an interview today stays in what needs the person after a reply is noted or it is set aside, with the reply still undoable", () => {
  const interview: Entry = { id: "talk", kind: "date", fields: { job: "a", what: "interview", day: "2027-01-05", time: "14:00", zone: "Europe/Berlin" } };
  const [sent] = applications([job("a", "Alder Foods", { sent: "2027-01-01" })]);
  for (const change of [marked(sent!, "replied", "2027-01-05"), { aside: "2027-01-09" }]) {
    const [line] = timeline(applications([job("a", "Alder Foods", { sent: "2027-01-01", ...change }), interview]), t, f, "2027-01-05", "Europe/Berlin");
    assert.equal(line!.group, "needs", JSON.stringify(change));
    // Today's box cuts a long label at its end, so the time of what is due comes first.
    assert.equal(line!.step!.label, "14:00 Interview");
    assert.equal(Boolean(line!.undo), "done" in change);
  }
  // Without anything due, a set-aside made after today's reply takes it off the list, and its undo leaves the day set.
  const later = { sent: "2027-01-01", ...marked(sent!, "replied", "2027-01-05"), aside: "2027-01-09" };
  assert.deepEqual(groups([job("a", "Alder Foods", later)], "2027-01-05"), ["Alder Foods aside"]);
  assert.equal("aside" in undone(applications([job("a", "Alder Foods", later)])[0]!), false);
});

test("an application that ended today shows no next step", () => {
  const [open] = applications([job("a", "Alder Foods", { sent: "2027-01-01" })]);
  const change = marked(open!, "rejected", "2027-01-05");
  const [line] = timeline(applications([job("a", "Alder Foods", { sent: "2027-01-01", ...change })]), t, f, "2027-01-05", "Europe/Berlin");
  assert.equal(line!.group, "done");
  assert.equal(line!.next, undefined);
});

test("an application set aside returns on its date", () => {
  const entries = [job("b", "Brightwater", { closes: "2027-01-20", aside: "2027-01-08" })];
  assert.deepEqual(groups(entries, "2027-01-07"), ["Brightwater aside"]);
  assert.deepEqual(groups(entries, "2027-01-08"), ["Brightwater needs"]);
});

test("a finished step can be undone, which puts back what stood before", () => {
  const before = { sent: "", aside: "2027-01-09" };
  const [application] = applications([job("b", "Brightwater", before)]);
  const change = marked(application!, "sent", "2027-01-05");
  const [sent] = applications([job("b", "Brightwater", { ...before, ...change })]);
  assert.equal(sent!.sent, "2027-01-05");
  assert.deepEqual(undone(sent!), { ...before, done: null });
});

test("a deleted application takes its parts out of sight until it is brought back", () => {
  const parts: Entry = { id: "n", kind: "contact", fields: { job: "b", name: "Mira Solberg" } };
  assert.deepEqual(found([job("b", "Brightwater", { binned: true }), parts], "mira"), []);
  assert.deepEqual(found([job("b", "Brightwater", { binned: false }), parts], "mira"), ["Brightwater contacts"]);
});

test("one search finds words in the role, the saved ad, notes, contacts, documents and dates, without case or accents", () => {
  const entries: Entry[] = [
    job("b", "Brightwater", { place: "Göteborg", ad: "We run a cold chain.", notes: "Ask about the night shift." }),
    { id: "n", kind: "contact", fields: { job: "b", name: "Mira Solberg", role: "Recruiter", reach: "mira@example.com" } },
    { id: "d", kind: "document", fields: { job: "b", name: "cover-letter.pdf", size: 9 } },
    { id: "t", kind: "date", fields: { job: "b", what: "other", name: "Work sample due", day: "2027-01-12" } },
  ];
  assert.deepEqual(found(entries, "GOTEBORG"), ["Brightwater role"]);
  assert.deepEqual(found(entries, "cold chain"), ["Brightwater ad"]);
  assert.deepEqual(found(entries, "night"), ["Brightwater notes"]);
  assert.deepEqual(found(entries, "solberg recruiter"), ["Brightwater contacts"]);
  assert.deepEqual(found(entries, "cover"), ["Brightwater documents"]);
  assert.deepEqual(found(entries, "work sample"), ["Brightwater dates"]);
  assert.deepEqual(found(entries, "chain night"), []);
});
