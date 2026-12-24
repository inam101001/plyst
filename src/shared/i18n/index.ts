import { ar } from "./ar.ts";
import { de } from "./de.ts";
import { en, type Catalogue, type Key } from "./en.ts";
import { es } from "./es.ts";
import { fr } from "./fr.ts";
import { hi } from "./hi.ts";
import { id } from "./id.ts";
import { ja } from "./ja.ts";
import { pt } from "./pt.ts";

export type { Key };
export const CATALOGUES: Record<string, Catalogue> = { en, es, fr, pt, de, ar, hi, id, ja };
export const LANGUAGES = Object.keys(CATALOGUES);
/** Every language but the source was made by an AI and is marked so until a person has checked it. */
export const isDraft = (language: string) => language !== "en";

/**
 * The words for one language. A plural message picks its form by `n`; a number given for a
 * `{name}` is written by `number`, which follows the person's country.
 */
export function words(language: string, number: (value: number) => string) {
  const catalogue = CATALOGUES[language] ?? en;
  const plural = new Intl.PluralRules(language);
  return (key: Key, values: Record<string, string | number> = {}): string => {
    const message = catalogue[key];
    const text = typeof message === "string" ? message : (message[plural.select(Number(values.n))] ?? message.other);
    return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
      const value = values[name];
      return value === undefined ? whole : typeof value === "number" ? number(value) : value;
    });
  };
}

export type Words = ReturnType<typeof words>;
