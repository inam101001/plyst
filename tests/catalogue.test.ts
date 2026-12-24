// Intent (the ask for the window): "Every text comes from one catalogue. English plus eight
// AI-made translations marked as drafts." That every language has every key is the typecheck's to
// hold; what it cannot see is a translation that drops or invents a value.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CATALOGUES, isDraft, LANGUAGES } from "../src/shared/i18n/index.ts";

const values = (message: string | Record<string, string>) =>
  [...new Set(Object.values(typeof message === "string" ? { other: message } : message).join(" ").match(/\{\w+\}/g) ?? [])].sort();

test("English and eight drafts", () => {
  assert.deepEqual([...LANGUAGES].sort(), ["ar", "de", "en", "es", "fr", "hi", "id", "ja", "pt"]);
  assert.deepEqual(LANGUAGES.filter(isDraft).sort(), ["ar", "de", "es", "fr", "hi", "id", "ja", "pt"]);
});

test("each translation carries the same values as the English text", () => {
  const bad: string[] = [];
  const english = CATALOGUES.en!;
  for (const [language, catalogue] of Object.entries(CATALOGUES)) {
    for (const [key, message] of Object.entries(catalogue)) {
      const expected = values(english[key as keyof typeof english]);
      if (values(message).join() !== expected.join()) bad.push(`${language} ${key}: ${values(message)} for ${expected}`);
    }
  }
  assert.deepEqual(bad, []);
});
