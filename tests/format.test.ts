// Intent (the ask for the window): "dates and money follow the person's country, not the language".
import assert from "node:assert/strict";
import { test } from "node:test";
import { formats } from "../src/shared/format.ts";

const day = { year: 2027, month: 1, day: 5 };

test("a computer set to Germany shows German dates and money with English words", () => {
  const f = formats("en", "de-DE");
  assert.equal(f.money(68000, "EUR"), "68.000\u00a0€");
  assert.equal(f.numericDate(day), "05.01.2027");
  assert.match(f.today(day), /^Tuesday,? 5 January$/);
});

test("a computer set to the United States keeps its dates and money under German words", () => {
  const f = formats("de", "en-US");
  assert.equal(f.money(68000, "EUR"), "€68,000");
  assert.equal(f.numericDate(day), "01/05/2027");
  assert.equal(f.today(day), "Dienstag, 5. Januar");
});

test("Japanese words take the Japanese order on any computer", () => {
  assert.equal(formats("ja", "en-US").today(day), "1月5日火曜日");
});
