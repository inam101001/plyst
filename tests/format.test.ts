// Intent (the ask for the window): "dates and money follow the person's country, not the language".
import assert from "node:assert/strict";
import { test } from "node:test";
import { formats } from "../src/shared/format.ts";

const day = { year: 2027, month: 1, day: 5 };

test("a computer set to Germany shows German dates and money with English words", () => {
  const f = formats("en", "de-DE");
  assert.equal(f.money(68000, "EUR"), "68.000\u00a0€");
  assert.equal(f.dayAndMonth(day), "5 Jan");
  assert.match(f.today(day), /^Tuesday,? 5 January$/);
});

test("a computer set to the United States keeps its dates and money under German words", () => {
  const f = formats("de", "en-US");
  assert.equal(f.money(68000, "EUR"), "€68,000");
  assert.equal(f.today(day), "Dienstag, 5. Januar");
});

// macOS names a chosen currency or calendar after an "@".
test("a locale with a part Intl cannot read still gives that country's dates and money", () => {
  const british = formats("en", "en-GB@currency=GBP");
  assert.equal(british.dayAndMonth(day), "5 Jan");
  assert.equal(british.money(68000, "GBP"), "£68,000");
  assert.equal(formats("ja", "ja-JP@calendar=japanese").dayAndMonth(day), "1月5日");
});

test("a computer whose locale cannot be read at all gets the app language's dates and money", () => {
  const f = formats("de", "C");
  assert.equal(f.money(68000, "EUR"), "68.000\u00a0€");
  assert.equal(f.dayAndMonth(day), "5. Jan.");
});

test("a backup's time names its month in words, in the language's order", () => {
  // The computer's own clock, which is what the screen shows.
  const written = new Date(2027, 0, 5, 14, 5, 9).getTime();
  assert.equal(formats("de", "en-US").moment(written), "5. Jan. 2027, 14:05:09");
  assert.equal(formats("en", "de-DE").moment(written), "5 Jan 2027, 14:05:09");
});

test("Japanese words take the Japanese order on any computer", () => {
  assert.equal(formats("ja", "en-US").today(day), "1月5日火曜日");
});
