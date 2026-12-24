// Copyright (c) 2026 Infinitary Labs, Inc. MIT License, see NOTICE. Copied and shortened for plyst.

/** The language every message is written in first. */
export const SOURCE_LANGUAGE = "en";

/** The scripts in current use that are written right to left, by their Unicode codes. */
const RIGHT_TO_LEFT_SCRIPTS = new Set(["Arab", "Hebr", "Thaa", "Syrc", "Nkoo", "Adlm", "Rohg", "Mand", "Samr"]);

export type TextDirection = "ltr" | "rtl";

/** Which way a language's text runs; a tag the runtime cannot read runs left to right. */
export function textDirection(tag: string): TextDirection {
  const script = likelySubtags(tag)?.script;
  return script && RIGHT_TO_LEFT_SCRIPTS.has(script) ? "rtl" : "ltr";
}

export function likelySubtags(tag: string) {
  try {
    const named = new Intl.Locale(tag);
    const likely = named.maximize();
    return { language: likely.language, script: likely.script, region: likely.region, namedRegion: named.region };
  } catch {
    return undefined;
  }
}

/**
 * The language the app speaks for a computer whose languages are `preferred`, most preferred
 * first. Each is tried with its script and, when the catalog language names one, its region
 * (so `pt-BR` finds `pt-BR`), then with its script alone. Nothing matching means English.
 */
export function resolveLanguage(preferred: readonly string[], available: readonly string[]): string {
  const choices = available.flatMap((tag) => {
    const subtags = likelySubtags(tag);
    return subtags ? [{ tag, subtags }] : [];
  });
  for (const wanted of preferred) {
    const want = likelySubtags(wanted);
    if (!want) continue;
    const sameScript = choices.filter(
      ({ subtags }) => subtags.language === want.language && subtags.script === want.script,
    );
    const exact = sameScript.find(({ subtags }) => !subtags.namedRegion || subtags.region === want.region);
    const near = exact ?? sameScript[0];
    if (near) return near.tag;
  }
  return SOURCE_LANGUAGE;
}

/** A language named in its own words, as a person who reads it looks for it in a list. */
export function ownLanguageName(tag: string): string {
  let name: string | undefined;
  try {
    name = new Intl.DisplayNames([tag], { type: "language" }).of(tag);
  } catch {
    return tag;
  }
  if (!name) return tag;
  return name.charAt(0).toLocaleUpperCase(tag) + name.slice(1);
}
