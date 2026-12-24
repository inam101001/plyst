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

// States and provinces, and longer names that hold a country's name: "New Mexico" is not in Mexico.
// Those that are also a city elsewhere, such as Victoria, are left to the city table.
const WITHIN: Record<string, string> = Object.fromEntries(Object.entries({
  US: "alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|district of columbia|florida|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new england|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|jersey city|staten island|long island",
  CA: "alberta|british columbia|manitoba|new brunswick|newfoundland|nova scotia|ontario|prince edward island|quebec|saskatchewan",
  AU: "new south wales|queensland|tasmania",
  GB: "northern ireland",
}).flatMap(([code, list]) => list.split("|").map((name) => [name, code])));
const PROVINCES = new Set("AB BC ON QC".split(" "));
const KNOWN = new Set<string>(CODES);

/** The countries a two-letter code after a place can stand for: "CA" is California and Canada. */
function codeMeans(code: string): string[] {
  const means = [US_STATES.has(code) ? "US" : "", PROVINCES.has(code) ? "CA" : "", code === "UK" ? "GB" : KNOWN.has(code) ? code : ""];
  return [...new Set(means.filter(Boolean))];
}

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
  // Iceland in German and Swedish, and an ordinary word in English place names.
  names.delete("island");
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
  // Sources separate locations with ";" or "|": what one of them says settles nothing about another.
  const each = text.split(/[;|]/).map((location) => whereOne(location, cities));
  return { countries: [...new Set(each.flatMap((one) => one.countries))].sort(), anywhere: each.some((one) => one.anywhere) };
}

function whereOne(text: string, cities: Cities): Where {
  const known = countryNames();
  const found = new Set<string>();
  // What each part says by itself: a town, or a state or code, which also places the town before it.
  const towns: (string | null)[] = [];
  const states: (string | null)[] = [];
  const codes: { at: number; means: string[] }[] = [];
  const georgia: number[] = [];
  let unknown = 0;
  let anywhere = false;
  for (const [index, segment] of segments(text).entries()) {
    towns[index] = states[index] = null;
    if (ANYWHERE.test(plain(segment))) anywhere = true;
    // Upper case only, because "us" is also a word.
    const short = /\b(US|USA|UK)\b/.exec(segment)?.[1];
    if (short) found.add(short === "UK" ? "GB" : "US");
    else if (index > 0 && /^[A-Z]{2}$/.test(segment) && codeMeans(segment).length) {
      codes.push({ at: index, means: codeMeans(segment) });
      continue;
    }
    // Looked up before the words around a name are dropped, since "City" is part of this one.
    const bare = /\bjersey city\b/.test(plain(segment)) ? "jersey city" : bareName(segment);
    if (!bare) continue;
    if (bare === "georgia") {
      georgia.push(index);
      continue;
    }
    const words = bare.split(" ");
    let matched = false;
    // The longest run of words that names a place, so that "South Africa" is not "Africa".
    for (let start = 0; start < words.length; start++) {
      for (let end = words.length; end > start; end--) {
        const run = words.slice(start, end).join(" ");
        const within = Object.hasOwn(WITHIN, run) ? WITHIN[run]! : undefined;
        const code = known.get(run);
        const region = Object.hasOwn(REGIONS, run) ? REGIONS[run] : undefined;
        if (!within && !code && !region) continue;
        if (within) states[index] = within;
        else for (const one of code ? [code] : region!.split(" ")) found.add(one);
        matched = true;
        start = end - 1;
        break;
      }
    }
    if (matched) continue;
    const city = cities.get(bare);
    if (city) towns[index] = city;
    else unknown++;
  }
  const said = () => new Set([...found, ...towns, ...states]);
  for (const { at, means } of codes) {
    // A code with two meanings counts only when the town before it or another part agrees.
    const agreed = means.length === 1 ? means[0] : (means.find((one) => one === towns[at - 1]) ?? means.find((one) => said().has(one)));
    if (agreed) states[at] = agreed;
  }
  for (const at of georgia) {
    // The US state when something else points there, or when it follows a town nobody knows.
    if (said().has("US") || unknown > 0) states[at] = "US";
    else found.add("GE");
  }
  // "Paris, Texas" is not in France.
  states.forEach((state, index) => {
    if (state && towns[index - 1] && towns[index - 1] !== state) towns[index - 1] = null;
  });
  // A named country outweighs a town of the same name elsewhere.
  const countries = found.size ? found : new Set([...towns, ...states].filter((one): one is string => typeof one === "string"));
  return { countries: [...countries].sort(), anywhere };
}

export function modeOf(text: string): Mode | null {
  const words = plain(text);
  if (/\bhybrid/.test(words)) return "hybrid";
  if (/\bremote|\btelecommut|work from home|home ?office/.test(words)) return "remote";
  return null;
}
