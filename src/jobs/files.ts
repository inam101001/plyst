// The country files: which employers to ask for which country. They hold addresses and facts only,
// and the newest ones are read from plyst's public repository, so a fix needs no new version.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Choice, Places } from "../shared/search.ts";
import type { Net } from "./net.ts";
import { type Cities, readCities } from "./places.ts";
import { system } from "./systems.ts";

/** `country` is where the employer mostly hires, not where it is registered; null when no country stands out. */
export type Employer = { system: string; slug: string; name: string; country: string | null };

/** A board set up to try a system out, whose ads may be invented. */
export const isSampleBoard = (systemId: string, slug: string) => systemId === "teamtailor" && /^demo-|-(demo|test)$/.test(slug);

export const REPOSITORY = "https://raw.githubusercontent.com/inam101001/plyst/main/data";

const LINE = /^([a-z]+)\t([\w.%-]+)\t([A-Z]{2}|-)\t([^\t]+)$/;

/**
 * Throws on the first line that is not one employer. A system plyst does not read throws too,
 * unless `newer`: the repository may list systems that only a later plyst reads.
 */
export function readEmployers(text: string, newer = false): Employer[] {
  const employers: Employer[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.replace(/\r$/, "");
    if (!trimmed || trimmed.startsWith("#")) continue;
    const found = LINE.exec(trimmed);
    if (found && !system(found[1]!) && newer) continue;
    if (!found || !system(found[1]!)) throw new Error(`Not an employer: ${trimmed}`);
    employers.push({ system: found[1]!, slug: found[2]!, country: found[3] === "-" ? null : found[3]!, name: found[4]! });
  }
  return employers;
}

/** The files a choice needs: by where an on-site job is, and by where a remote job takes people from. */
export function filesFor(choice: Choice, every: string[]): string[] {
  const codes = (places: Places) => (places === "world" ? every : places);
  const files: string[] = [];
  if (choice.onSite || choice.hybrid) files.push(...codes(choice.countries).map((code) => `countries/${code}`));
  // A remote ad that names no country may take people from anywhere.
  if (choice.remote) files.push("remote/anywhere", ...codes(choice.remoteFrom).map((code) => `remote/${code}`));
  return files;
}

export class CountryFiles {
  #folder: string;
  #net: Net | null;
  #index: Promise<Set<string>> | null = null;

  /** `folder` holds the files plyst ships. Without `net` only those are read. */
  constructor(folder: string, net: Net | null = null) {
    this.#folder = folder;
    this.#net = net;
  }

  cities(): Promise<Cities> {
    return this.#read("places.txt", (text) => {
      const cities = readCities(text);
      // A page that is not the file must not replace it.
      if (![...cities.values()].every((code) => /^[A-Z]{2}$/.test(code))) throw new Error("Not the city names");
      return cities;
    });
  }

  /** The employers to ask for this choice, each once. */
  async employers(choice: Choice, every: string[]): Promise<Employer[]> {
    const index = await (this.#index ??= this.#read("index.txt", (text) => {
      const files = text.split("\n").map((line) => line.trim()).filter(Boolean);
      if (!files.every((file) => /^(countries|remote)\/(\w\w|anywhere)$/.test(file))) throw new Error("Not the index");
      return new Set(files);
    }));
    const found = new Map<string, Employer>();
    for (const file of filesFor(choice, every)) {
      // A country without a file has no employer to ask, so nothing is requested for it.
      if (!index.has(file)) continue;
      const employers = await this.#read(`${file}.txt`, readEmployers);
      for (const employer of employers) found.set(`${employer.system}/${employer.slug}`, employer);
    }
    return [...found.values()];
  }

  #shipped(file: string): string | undefined {
    try {
      return readFileSync(join(this.#folder, file), "utf8");
    } catch {
      return undefined;
    }
  }

  /** The repository's newest file, or the shipped one when that cannot be had or read. */
  async #read<T>(file: string, parse: (text: string, newer?: boolean) => T): Promise<T> {
    if (this.#net) {
      try {
        const reply = await this.#net.get(`${REPOSITORY}/${file}`, { timeoutMs: 15_000 });
        if (reply.status === 200 && reply.body) return parse(reply.body, true);
      } catch {
        // No network, or a broken file in the repository: the shipped one still works.
      }
    }
    return parse(this.#shipped(file) ?? "");
  }
}
