// What a person chose to search for. Nothing is filled in for them.
import { isCode } from "./countries.ts";

export type Places = "world" | string[];

export type Choice = {
  onSite: boolean;
  hybrid: boolean;
  remote: boolean;
  /** Where on-site and hybrid jobs may be. */
  countries: Places;
  /** The countries a remote job must accept people from. */
  remoteFrom: Places;
  /** Where the person lives, or null while they have not said. */
  home: string | null;
  /** The kinds of job, as job titles. */
  titles: string[];
  anyTitle: boolean;
};

export const NO_CHOICE: Choice = {
  onSite: false, hybrid: false, remote: false, countries: [], remoteFrom: [], home: null, titles: [], anyTitle: false,
};

const places = (value: unknown): Places => (value === "world" ? "world" : Array.isArray(value) ? [...new Set(value.filter(isCode))].sort() : []);

export function readChoice(value: unknown): Choice {
  const from = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const titles = Array.isArray(from.titles) ? from.titles.filter((title): title is string => typeof title === "string") : [];
  return {
    onSite: from.onSite === true,
    hybrid: from.hybrid === true,
    remote: from.remote === true,
    countries: places(from.countries),
    remoteFrom: places(from.remoteFrom),
    home: isCode(from.home) ? from.home : null,
    titles: [...new Set(titles.map((title) => title.trim()).filter(Boolean))].slice(0, 20),
    anyTitle: from.anyTitle === true,
  };
}

export type Missing = "mode" | "countries" | "remoteFrom" | "titles";

/** What is still to choose. plyst searches nothing until this is empty. */
export function missing(choice: Choice): Missing[] {
  const some = (chosen: Places) => chosen === "world" || chosen.length > 0;
  const found: Missing[] = [];
  if (!choice.onSite && !choice.hybrid && !choice.remote) found.push("mode");
  if ((choice.onSite || choice.hybrid) && !some(choice.countries)) found.push("countries");
  if (choice.remote && !some(choice.remoteFrom)) found.push("remoteFrom");
  if (!choice.anyTitle && !choice.titles.length) found.push("titles");
  return found;
}
