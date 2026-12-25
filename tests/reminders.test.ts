// Intent, from the ask: "plyst reminds before an interview and a closing date, and asks after a
// silence of 10 days", and "reminders appear as Windows messages, once, also after sleep and across
// time zones and clock changes".
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Entry } from "../src/shared/applications.ts";
import { formats } from "../src/shared/format.ts";
import { en } from "../src/shared/i18n/en.ts";
import { words } from "../src/shared/i18n/index.ts";
import { dueReminders } from "../src/shared/reminders.ts";

const f = formats("en", "en-GB");
const t = words("en", f.number);
const at = (instant: string) => Date.parse(instant);

const job = (fields: Record<string, unknown> = {}): Entry =>
  ({ id: "halden", kind: "job", fields: { company: "Halden Logistics", title: "Operations analyst", added: "2027-01-02", ...fields } });
const interview = (day: string, time: string, zone = "Europe/Berlin"): Entry =>
  ({ id: "talk", kind: "date", fields: { job: "halden", what: "interview", name: "", day, time, zone } });

/** What a computer shows that looks at these moments in turn and keeps what it has shown. */
function shownAt(entries: Entry[], moments: [string, string?][], shown = new Set<string>()): string[][] {
  return moments.map(([instant, zone = "Europe/Berlin"]) => {
    const due = dueReminders(entries, t, f, at(instant), zone, shown);
    for (const { key } of due) shown.add(key);
    return due.map((one) => `${one.title}: ${one.body}`);
  });
}

test("an interview is reminded of the day before and the hour before, once each, and not after it", () => {
  const entries = [job({ sent: "2027-01-04" }), interview("2027-01-08", "10:00")];
  const seen = shownAt(entries, [
    ["2027-01-07T09:59:00+01:00"], ["2027-01-07T10:00:00+01:00"], ["2027-01-07T10:00:20+01:00"],
    ["2027-01-08T09:05:00+01:00"], ["2027-01-08T09:05:20+01:00"],
  ]);
  assert.deepEqual(seen.map((list) => list.length), [0, 1, 0, 1, 0]);
  assert.match(seen[1]![0]!, /^Interview: Halden Logistics: .*10:00/);
  // A computer that slept through both, and one that wakes between them.
  assert.deepEqual(shownAt(entries, [["2027-01-08T10:00:00+01:00"]]), [[]]);
  assert.equal(shownAt(entries, [["2027-01-08T09:30:00+01:00"]])[0]!.length, 1);
});

test("a move to another time zone and a clock set back bring no reminder twice", () => {
  const entries = [job({ sent: "2027-01-04" }), interview("2027-01-08", "10:00")];
  const shown = new Set<string>();
  const [first] = shownAt(entries, [["2027-01-07T12:00:00+01:00"]], shown);
  assert.equal(first!.length, 1);
  assert.deepEqual(shownAt(entries, [["2027-01-07T13:00:00+01:00", "Asia/Tokyo"], ["2027-01-07T11:00:00+01:00"]], shown), [[], []]);
  // Ten in Berlin is six in the evening in Tokyo, which is what a computer there is told.
  assert.match(shownAt(entries, [["2027-01-07T13:00:00+01:00", "Asia/Tokyo"]])[0]![0]!, /18:00/);
});

test("a day's notice stays a day across the change to summer time", () => {
  // Europe/Berlin moves to summer time on 28 March 2027, so 10:00 that day is 08:00 UTC.
  const entries = [job({ sent: "2027-03-20" }), interview("2027-03-28", "10:00")];
  assert.deepEqual(shownAt(entries, [["2027-03-27T07:59:00Z"]]), [[]]);
  assert.equal(shownAt(entries, [["2027-03-27T08:00:00Z"]])[0]!.length, 1);
});

test("an interview without a time is reminded of the morning before and on its day", () => {
  const entries = [job({ sent: "2027-01-04" }), interview("2027-01-08", "")];
  const seen = shownAt(entries, [
    ["2027-01-07T08:59:00+01:00"], ["2027-01-07T09:00:00+01:00"], ["2027-01-08T08:00:00+01:00"], ["2027-01-09T00:00:00+01:00"],
  ]);
  assert.deepEqual(seen.map((list) => list.length), [0, 1, 1, 0]);
});

test("a closing date is reminded of three days and one day before, only while the application is not sent", () => {
  const moments: [string][] = [
    ["2027-01-09T08:59:00+01:00"], ["2027-01-09T09:00:00+01:00"], ["2027-01-11T09:00:00+01:00"], ["2027-01-13T00:00:00+01:00"],
  ];
  const open = shownAt([job({ closes: "2027-01-12" })], moments);
  assert.deepEqual(open.map((list) => list.length), [0, 1, 1, 0]);
  assert.match(open[1]![0]!, /^Closing soon: Halden Logistics: Closes .*12.*\. Not sent yet\.$/);
  for (const quiet of [{ sent: "2027-01-06" }, { ended: "notForMe" }, { aside: "2027-01-20" }]) {
    assert.deepEqual(shownAt([job({ closes: "2027-01-12", ...quiet })], moments).flat(), [], JSON.stringify(quiet));
  }
});

test("after 10 days of silence plyst asks once, and counts afresh from the next word", () => {
  const sent = job({ sent: "2027-01-05" });
  const shown = new Set<string>();
  const seen = shownAt([sent], [["2027-01-15T08:59:00+01:00"], ["2027-01-15T09:00:00+01:00"], ["2027-01-25T09:00:00+01:00"]], shown);
  assert.deepEqual(seen, [[], [`${en["remind.silent"].replace("{name}", "Halden Logistics")}: ${en["remind.silentBody"].other.replace("{n}", "10")}`], []]);

  const written = job({ sent: "2027-01-05", followed: "2027-01-25" });
  assert.deepEqual(shownAt([written], [["2027-02-03T09:00:00+01:00"], ["2027-02-04T09:00:00+01:00"]], shown).map((list) => list.length), [0, 1]);
  // A date still to come says when they will be heard from.
  assert.deepEqual(shownAt([sent, interview("2027-02-20", "10:00")], [["2027-01-16T09:00:00+01:00"]]), [[]]);
});
