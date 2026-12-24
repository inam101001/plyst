// Reads the place text of a job ad: which countries it names, and whether it says remote or hybrid.
import { CODES } from "../shared/countries.ts";

export type Mode = "onsite" | "hybrid" | "remote";
export type Where = { countries: string[]; anywhere: boolean };

export const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC").toLowerCase();

const EUROPE = "AL AD AT BA BE BG BY CH CY CZ DE DK EE ES FI FR GB GR HR HU IE IS IT LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS SE SI SK SM UA XK";
const EU = "AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK";
const LATAM = "AR BO BR CL CO CR CU DO EC GT HN MX NI PA PE PR PY SV UY VE";
const MIDDLE_EAST = "AE BH EG IL IQ JO KW LB OM PS QA SA TR YE";
const AFRICA = "AO BF BI BJ BW CD CF CG CI CM CV DJ DZ EG ER ET GA GH GM GN GQ GW KE KM LR LS LY MA MG ML MR MU MW MZ NA NE NG RW SC SD SL SN SO SS ST SZ TD TG TN TZ UG ZA ZM ZW";
const APAC = "AU BD BN CN FJ HK ID IN JP KH KR LA LK MM MN MO MY NP NZ PG PH PK SG TH TW VN";

const REGIONS: Record<string, string> = {
  europe: EUROPE, eu: EU, "european union": EU, eea: `${EU} IS LI NO`, emea: `${EUROPE} ${MIDDLE_EAST} ${AFRICA}`,
  dach: "DE AT CH", nordics: "DK FI IS NO SE", nordic: "DK FI IS NO SE", benelux: "BE NL LU", baltics: "EE LT LV", cee: "BG CZ EE HR HU LT LV PL RO SI SK",
  latam: LATAM, "latin america": LATAM, "south america": "AR BO BR CL CO EC PE PY UY VE",
  "north america": "CA US MX", americas: `CA US ${LATAM}`, amer: `CA US ${LATAM}`,
  apac: APAC, asia: APAC, "asia pacific": APAC, "middle east": MIDDLE_EAST, mena: `${MIDDLE_EAST} DZ LY MA TN`, africa: AFRICA, anz: "AU NZ",
};
const ANYWHERE = /\b(worldwide|anywhere|global|globally)\b/;

const ALIASES: Record<string, string> = {
  usa: "US", "u.s.": "US", "u.s.a.": "US", "united states of america": "US", uk: "GB", "u.k.": "GB", england: "GB", scotland: "GB", wales: "GB",
  "great britain": "GB", holland: "NL", korea: "KR", "south korea": "KR", uae: "AE", turkey: "TR", "czech republic": "CZ",
  vietnam: "VN", russia: "RU", "hong kong": "HK", "ivory coast": "CI", brasil: "BR",
};
const US_STATES = new Set("AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC".split(" "));

let names: Map<string, string> | null = null;
function countryNames(): Map<string, string> {
  if (names) return names;
  names = new Map();
  for (const language of ["ja", "zh-Hant", "ar", "hi", "id", "nl", "pl", "sv", "it", "pt", "es", "fr", "de", "en"]) {
    const display = new Intl.DisplayNames([language], { type: "region", fallback: "none" });
    for (const code of CODES) {
      const name = display.of(code);
      // A two-letter Latin name would swallow ordinary words.
      if (name && (name.length > 2 || /[^\p{Script=Latin}]/u.test(name))) names.set(plain(name), code);
    }
  }
  for (const [name, code] of Object.entries(ALIASES)) names.set(name, code);
  return names;
}

/** City names that belong to one country, from the data file plyst ships. */
export type Cities = ReadonlyMap<string, string>;

export function readCities(text: string): Cities {
  return new Map(text.split("\n").filter((line) => line && !line.startsWith("#")).map((line) => line.trim().split("\t") as [string, string]));
}

const NOISE = /\b(remote|remotely|hybrid|on[- ]?site|multiple|various|flexible|tbd|nationwide|headquarters|hq|in[- ]office|office|based|only|fully|first|within|in|from|the|home|work|any|location|locations|area|region|metro|greater|city|of)\b/g;

/** One part of a place text as it is looked up: lower case, without the words around the name. */
export const bareName = (segment: string) => plain(segment).replace(NOISE, " ").replace(/[^\p{L}\p{M}. ]+/gu, " ").replace(/\s+/g, " ").trim();

export const segments = (text: string) =>
  text.split(/[,;|/()[\]•·]|\s[-–—]\s|\s(?:or|and|&|\+)\s|:/i).map((part) => part.trim()).filter(Boolean);

export function whereIs(text: string, cities: Cities = new Map()): Where {
  const known = countryNames();
  const found = new Set<string>();
  const fromCity = new Set<string>();
  const fromState = new Set<string>();
  let anywhere = false;
  for (const [index, segment] of segments(text).entries()) {
    if (ANYWHERE.test(plain(segment))) anywhere = true;
    // Upper case only, because "us" is also a word.
    const short = /\b(US|USA|UK)\b/.exec(segment)?.[1];
    if (short) found.add(short === "UK" ? "GB" : "US");
    const bare = bareName(segment);
    if (!bare) continue;
    const words = bare.split(" ");
    let matched = false;
    // The longest run of words that names a country or region, so that "South Africa" is not "Africa".
    for (let start = 0; start < words.length; start++) {
      for (let end = words.length; end > start; end--) {
        const run = words.slice(start, end).join(" ");
        const code = known.get(run);
        const region = Object.hasOwn(REGIONS, run) ? REGIONS[run] : undefined;
        if (!code && !region) continue;
        for (const one of code ? [code] : region!.split(" ")) found.add(one);
        matched = true;
        start = end - 1;
        break;
      }
    }
    if (matched) continue;
    const city = cities.get(bare);
    if (city) fromCity.add(city);
    else if (index > 0 && US_STATES.has(segment)) fromState.add("US");
  }
  // A named country outweighs a city of the same name elsewhere, and a city outweighs a state code.
  const countries = found.size ? found : fromCity.size ? fromCity : fromState;
  return { countries: [...countries].sort(), anywhere };
}

export function modeOf(text: string): Mode | null {
  const words = plain(text);
  if (/\bhybrid/.test(words)) return "hybrid";
  if (/\bremote|\btelecommut|work from home|home ?office/.test(words)) return "remote";
  return null;
}
