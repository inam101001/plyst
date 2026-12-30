// What an ad's words say, read by plain rules: the languages it asks for and how well, and the years.
import { COUNTRY_LANGUAGES } from "../shared/titles.ts";

/** Raised when the rules change, so that saved ads are read again. */
export const RULES = 1;

/** Levels as the person picks them: 1 to 6 are A1 to C2. */
export type Need = "must" | "not-needed" | "not-mentioned" | "unclear";
export type Asked = { code: string; need: Need; level?: number; /** The ad's own sentence. */ words?: string };
export type Reading = { v: number; languages: Asked[]; years: number | null };

// The languages of the countries whose ads plyst can only tell apart by their words or script.
const MORE: Record<string, string[]> = {
  JP: ["ja"], KR: ["ko"], CN: ["zh"], TW: ["zh"], TH: ["th"], RU: ["ru"], ID: ["id"], TR: ["tr"], VN: ["vi"], FI: ["fi"],
  CZ: ["cs"], SK: ["sk"], HU: ["hu"], RO: ["ro"], GR: ["el"], EG: ["ar"], SA: ["ar"], AE: ["ar"], QA: ["ar"], KW: ["ar"],
  JO: ["ar"], MA: ["ar", "fr"], DZ: ["ar", "fr"], TN: ["ar", "fr"],
};
const localTo = (country: string): string[] => COUNTRY_LANGUAGES[country] ?? MORE[country] ?? [];

// Names of a language as ads write them, in English and in the language itself.
const NAMES: Record<string, string> = {
  de: "german|deutsch", nl: "dutch|flemish|nederlands|vlaams", fr: "french|fran[cç]ais", it: "italian|italiano",
  es: "spanish|espa[nñ]ol|castellano", pt: "portuguese|portugu[eê]s", pl: "polish|polski", sv: "swedish|svenska",
  da: "danish|dansk", no: "norwegian|norsk", fi: "finnish|suomi", cs: "czech", sk: "slovak", hu: "hungarian|magyar",
  ro: "romanian|rom[aâ]n[aă]", el: "greek", tr: "turkish|t[uü]rk[cç]e", ar: "arabic|العربية", ja: "japanese|日本語",
  ko: "korean|한국어", zh: "chinese|mandarin|cantonese|中文", th: "thai", ru: "russian", id: "indonesian|bahasa",
  vi: "vietnamese", hi: "hindi", he: "hebrew", uk: "ukrainian", bg: "bulgarian", hr: "croatian", sr: "serbian",
};
// Asked of an ad wherever it is, when it says so: "Dutch speaking" in an ad in Germany.
const ELSEWHERE = Object.entries(NAMES).filter(([code]) => code !== "de");

const COMMON: Record<string, string> = {
  en: "the|and|you|with|our|your|for|will|are|we|of|to|in|is|this|as|on|have|be|from|or",
  de: "und|der|die|das|mit|für|sie|wir|ihre?|unsere?|eine?r?|ist|zu|im|von|den|auf|bei|als|oder|dich|du|deine?|werden|sowie",
  fr: "et|le|la|les|des|vous|nous|pour|une?|est|dans|avec|votre|notre|sur|au|aux|ou",
  es: "el|los|las|y|con|para|una?|es|del|por|como|tu|nuestra?|que|en",
  it: "il|gli|e|di|che|per|con|una?|del|della|nel|sono|tuo|nostr[oa]|le",
  pt: "o|os|e|de|com|para|uma?|do|da|em|você|nossa?|que|não|são",
  nl: "en|de|het|een|van|je|jij|wij|voor|met|is|zijn|op|bij|onze?|jouw",
  pl: "i|w|na|z|do|się|oraz|jest|dla|nie|od|po|nasz\\w*|twój|twoje",
  sv: "och|att|det|som|är|för|med|på|av|du|vi|din|vår|till|en",
  da: "og|at|det|som|er|for|med|på|af|du|vi|din|vores|til|en",
  no: "og|å|det|som|er|for|med|på|av|du|vi|din|vår|til|en",
  fi: "ja|on|sekä|että|olet|meillä|tai|myös|kanssa",
  cs: "a|se|na|je|pro|nebo|jsme|nabízíme|které",
  sk: "a|sa|na|je|pre|alebo|sme|ponúkame|ktoré",
  hu: "és|a|az|hogy|egy|vagy|nem|van|valamint",
  ro: "și|de|la|cu|pentru|este|sau|în|un",
  tr: "ve|bir|için|ile|olan|olarak|veya|bu",
  id: "dan|yang|untuk|dengan|di|atau|kami|anda",
  vi: "và|của|các|cho|với|là|có|trong",
};
const COUNTED = Object.entries(COMMON).map(([code, list]) => [code, new RegExp(`(?<![\\p{L}])(?:${list})(?![\\p{L}])`, "giu")] as const);
const SCRIPTS: [string, RegExp][] = [
  ["ja", /[\p{Script=Hiragana}\p{Script=Katakana}]/gu], ["ko", /\p{Script=Hangul}/gu], ["zh", /\p{Script=Han}/gu],
  ["th", /\p{Script=Thai}/gu], ["ar", /\p{Script=Arabic}/gu], ["el", /\p{Script=Greek}/gu], ["ru", /\p{Script=Cyrillic}/gu],
  ["hi", /\p{Script=Devanagari}/gu], ["he", /\p{Script=Hebrew}/gu],
];

/** The language the text is written in; "short" when there is too little to tell, "en+fr" when two are close. */
export function writtenIn(text: string): string {
  const start = text.slice(0, 6000);
  const script = SCRIPTS.find(([, letters]) => (start.match(letters)?.length ?? 0) > 80);
  if (script) return script[0];
  const [first, second] = COUNTED.map(([code, words]) => [code, start.match(words)?.length ?? 0] as const).sort((a, b) => b[1] - a[1]);
  if (first![1] + (second?.[1] ?? 0) < 12) return "short";
  return first![1] > (second?.[1] ?? 0) * 1.4 ? first![0] : `${first![0]}+${second![0]}`;
}

// A mention of German as a language, not "Deutsche Bahn" or "German market".
const GERMAN = new RegExp([
  "deutsch-?\\s?(?:und|&|/|,|oder|sowie)?\\s?-?\\s?(?:englisch)?-?\\s?(?:sprach)?kenntnisse\\w*",
  "deutsch-\\s?(?:und|&|/|,|oder|sowie)",
  "deutsch(?:sprachig\\w*|kenntnisse\\w*|niveau|level)",
  "deutsche[nrs]? sprach\\w*",
  "sprachkenntnisse[^.\\n]{0,30}deutsch\\b",
  "\\bdeutsch\\b(?=[^.\\n]{0,60}(?:wort|schrift|fließend|sicher|verhandlungs|mutter|niveau|b1|b2|c1|c2|a1|a2|sprech|kommuni|englisch|kenntnis|vorteil|beherrsch|sprache|gut))",
  "(?:fließend\\w*|sicher\\w*|gute[sn]?|perfekt\\w*|verhandlungssicher\\w*|sprich\\w*|sprech\\w*|beherrsch\\w*|sehr gut\\w*|grundkenntnisse)\\s(?:\\w+\\s){0,3}deutsch\\b",
  "\\bdeutsch\\s?[:(–-]\\s?(?:mind|min|[abc][12]|flie|mutter|verhand|sehr|gut)",
  "\\bgerman\\b(?=(?:[^.\\n]{0,12}(?:language|skill|speaker|speaking|proficien|knowledge|fluen|level|abilit|b1|b2|c1|c2|a1|a2|required|is a|not|is not|is an|would|at|native|c-level|mandatory|preferred|desirable|optional)))",
  "(?:fluen\\w*|proficien\\w*|command|knowledge|speak\\w*|native|skills?|read|write|written|communicat\\w*|level|language|languages|c1|c2|b1|b2|english)\\b[^.\\n]{0,45}?\\bgerman\\b(?!\\s(?:market|compan|customer|team|law|tax|labou?r|subsidiar|gaap|hgb|health|government|engineering|office|entity|economy|start|insur|site|client))",
  "(?:professional|business|working|conversational|excellent|good|strong|solid|basic|native|advanced)(?:[- ]level)?\\s(?:\\w+\\s){0,2}german\\b(?!\\s(?:market|compan|customer|team|law|tax|labou?r|engineering))",
  "(?:^|\\n)[\\s*•-]*german\\b\\s?(?=[(:,\\n]|$)",
  "\\bgerman\\b[^.\\n]{0,14}\\benglish\\b",
  "\\benglish\\b[^.\\n]{0,14}\\bgerman\\b",
].join("|"), "gi");
const WAIVED_DE = /(?:keine|ohne) deutsch|deutsch[^.\n;]{0,40}\b(?:nicht|kein)\s(?:\w+\s){0,2}(?:erforderlich|notwendig|nötig|zwingend|voraussetzung|muss|benötigt)|english[- ]only/i;
const waived = (name: string) => new RegExp(`\\b(?:no|without|not? need(?:ed)?|zero)\\s(?:\\w+\\s){0,3}(?:${name})|(?:${name})[^.\\n;]{0,45}\\b(?:not|isn['’]t|no)\\s(?:\\w+\\s){0,2}(?:required|necessary|needed|mandatory|a must|requirement|prerequisite|essential|expected)|(?:do not|don['’]t) (?:need|have) to (?:speak|know) (?:${name})|(?:not|n['’]t) (?:require|expect)[^.\\n]{0,25}(?:${name})`, "i");
const OPTIONAL = /\b(?:a plus|is plus|an? (?:\w+ )?(?:plus|bonus|advantage|asset|benefit)|of advantage|(?:nice|great)[- ]to[- ]have|useful|preferably|optionally|beneficial|advantageous|bonus|optional|desirable|desired|preferred|preferable|ideally|helpful|welcome|appreciated|considered|would be|good to have|vorteil\w*|wünschenswert|wäre\w*|pluspunkt|idealerweise|gern(?:e)? gesehen|von nutzen|hilfreich|schön|willkommen|bonuspunkt\w*|plus|un atout|souhaité\w*|apprécié\w*|valorable|deseable|se valorará|gradito|preferibile|diferencial|desejável|een pré|mile widzian\w*|meriterande|en fordel)(?![\p{L}])/iu;
const BENEFIT = /\b(?:german|deutsch|language)\w*[- ]?(?:language )?(?:course|class|lesson|kurs|training|tuition|support|learning)\w*|\b(?:learn|improve)\w* (?:your )?german|sprachkurs\w*/i;
const EITHER = /(?:german|deutsch)\w*-?\s?(?:and\/or|und\/oder|or|oder|bzw\.?|\/ ?or)\s?(?:\w+\s){0,3}(?:english|englisch)|(?:english|englisch)\w*-?\s?(?:and\/or|und\/oder|or|oder|bzw\.?)\s?(?:\w+\s){0,3}(?:german|deutsch)|deutschkenntnisseoder ?englisch/i;
const PLUS_DE = /deutsch\w*[^,;.\n]{0,40}(?:von vorteil|wünschenswert|ein plus|hilfreich|kein muss|nice)|(?:von vorteil|wünschenswert|idealerweise|gerne auch)[^,;.\n]{0,25}deutsch/i;
// A German ad that itself calls German a plus: "Deutschkenntnisse sind von Vorteil".
const PLUS_TIGHT = /(?:^|[\s(*✔-])(?:gute |grund)?(?:deutsch|deutschkenntnisse|kenntnisse deutsch|deutsch-kenntnisse)(?: in wort und schrift)?\s?\(?(?:(?:sind|ist|wären|wäre)\s)?(?:von vorteil|wünschenswert|ein (?:großes )?plus|ein bonus|hilfreich|kein muss|nice to have)/i;
const BOTH = /\b(?:both\s(?:english and german|german and english)|(?:fluen\w*|proficien\w*|excellent|very good|strong|native)\b[^.,;\n]{0,40}\b(?:german and english|english and german|german & english|english & german))\b(?![^.,;\n]{0,25}\b(?:is|are|would be)?\s?(?:a plus|an? advantage|nice))/i;
const BASIC = /\b(?:a1|a2|basic|grundkenntnisse|einfache|conversational|elementary|beginner)\b/i;
const FIRM = /\b(?:required|mandatory|must|essential|erforderlich|voraussetzung|zwingend|unbedingt|c1|c2|b2|fluent|fließend\w*|verhandlungssicher\w*|native|muttersprach\w*|business[- ]fluent|proficient|excellent|sehr gut\w*|perfekt\w*)\b/i;
const BREAK = /\n|•|·|;|(?<=[a-zäöüß)\d])\.\s|(?<=[a-zß)])(?=[A-ZÄÖÜ][a-zäöü]+ )|\s-\s?(?=[A-ZÄÖÜ])/;

/** The clause around a mention: from the line or sentence break before it to the one after. */
function clause(text: string, at: number, length: number): string {
  const before = text.slice(Math.max(0, at - 170), at);
  const after = text.slice(at + length, at + length + 170);
  return (before.split(BREAK).at(-1)! + text.slice(at, at + length) + after.split(BREAK)[0]!).trim().slice(0, 220);
}

// What makes a part of a sentence say for itself how much of a language is wanted.
const DEGREE = /\b(?:good|gute\w*|strong|solid|very|sehr|advanced|intermediate|proficien\w*|fluen\w*|b1|needed|necessary|notwendig|nötig)\b/i;
const states = (part: string, name: string) => [DEGREE, FIRM, BASIC, OPTIONAL, WAIVED_DE, waived(name)].some((words) => words.test(part));
// "Fluent German (preferably C1)": the wish is for the level, not for the language. It runs to the end of its bracket or part.
const WISHED_LEVEL = /\b(?:preferably|optionally|ideally|idealerweise)\b[^),;]*|\b(?:[abc][12](?:\s?[/–-]\s?[abc][12])?|native)(?:[- ]level)?\s+(?:preferred|preferably)\b/gi;
const LEVEL_NAMED = /\b(?:[abc][12]|native|muttersprach\w*)\b/i;
// "Sehr gute Deutschkenntnisse, mindestens C1": the level stands after the comma.
const LEVEL_ALONE = /^\s*(?:(?:mind(?:estens|\.)?|min\.?|at least|minimum|level|niveau)\s*)?\(?[abc][12]\b/i;
const WISH_FIRST = /^\W*(?:ideally|optionally|preferably|idealerweise|gerne?|nice to have|bonus(?: points)?)\b/i;
const OPENS = new RegExp(`${WISH_FIRST.source}\\W*$`, "i");
// "no experience required" beside a language waives the experience, not the language.
const WAIVES_ANOTHER = /(?=.*\b(?:no|not|kein\w*|nicht|ohne)\b).*(?:experience|erfahrung|degree|studium)/i;
// What is said about English never says how much of another language is wanted.
const ENGLISH = /engli(?:sh|sch)|anglais|ingl[eéê]s|engels|angielsk|engelsk/i;

/** The clause without what is said about English alone: "Fluent English (C1) and German" asks nothing of German. */
function besideEnglish(words: string, name: string): string {
  const named = new RegExp(name, "i");
  const together = new RegExp(`(?:${ENGLISH.source})\\w*\\s*(?:and|und|&|/)\\s*(?:${name})|(?:${name})\\w*\\s*(?:and|und|&|/)\\s*(?:${ENGLISH.source})`, "i");
  return together.test(words) ? words : words.split(/\band\b|\bund\b|[&,;]/).filter((part) => named.test(part) || !ENGLISH.test(part)).join(",");
}

/**
 * The words that decide about this language. A wished level is cut before the clause is split, so that
 * a demand made for two languages stays with both; where only the wish says how much, it decides.
 */
function about(words: string, name: string): string {
  const named = new RegExp(name, "i");
  const cut = words.replace(WISHED_LEVEL, (wish) => (LEVEL_NAMED.test(wish) && !named.test(wish) ? "" : wish)).replace(/\s*\(\s*\)/g, "");
  if (cut === words) return partsAbout(words, name);
  const left = partsAbout(cut, name);
  return [DEGREE, FIRM, BASIC].some((demand) => demand.test(besideEnglish(left, name))) ? left : besideEnglish(partsAbout(words, name), name);
}

/**
 * The words of a clause that decide about this language: its own part where that says how much is
 * wanted, and otherwise also the opening wish and every later part that says so.
 */
function partsAbout(words: string, name: string): string {
  // "Fluent German and ideally English": what follows is no longer about German.
  const parts = words.split(/[,;](?![^()]*\))|\s(?:and|und)\s(?=[^,;]*\b(?:ideally|idealerweise|preferably|optionally)\b)/);
  const named = new RegExp(name, "i");
  const at = parts.findIndex((part) => named.test(part));
  if (at < 0) return words;
  const own = states(parts[at]!, name);
  let end = at + 1;
  if (own) while (end < parts.length && LEVEL_ALONE.test(parts[end]!)) end++;
  // A list runs on: "Knowledge of German, French, Italian, or Spanish is a plus".
  const after = parts.slice(at + 1, own ? end : undefined).filter((part) => states(part, name) && !ENGLISH.test(part) && !WAIVES_ANOTHER.test(part));
  // Only the wish word of the sentence's start: a level there belongs to what it names.
  const opener = at === 0 ? undefined : own ? (OPENS.test(parts[at - 1]!) ? parts[at - 1] : undefined) : parts[0]!.match(WISH_FIRST)?.[0];
  return [...(opener ? [opener] : []), parts[at]!, ...after].join(",");
}

function levelIn(words: string): number {
  if (/\bc2\b|muttersprach|native|mother tongue/i.test(words)) return 6;
  if (/\bc1\b|verhandlungssicher|business[- ]fluent/i.test(words)) return 5;
  if (/\bb2\b|fluen|fließend/i.test(words)) return 4;
  if (/\bb1\b/i.test(words)) return 3;
  return BASIC.test(words) ? 2 : 4;
}

const asked = (need: Need, words?: string, level?: number): Asked => ({ code: "de", need, ...(words ? { words } : {}), ...(level ? { level } : {}) });

function german(title: string, text: string, written: string): Asked {
  const whole = `${title}\n${text}`;
  const said: { kind: "waived" | "required" | "either" | "optional" | "basic"; words: string; part: string }[] = [];
  const languages = written.split("+");
  const no = waived("german|deutsch");
  for (const found of whole.matchAll(GERMAN)) {
    const words = clause(whole, found.index, found[0].length);
    if (BENEFIT.test(words) && !FIRM.test(words)) continue;
    const part = about(words, "german|deutsch");
    const optional = written === "de" ? PLUS_DE.test(part) : OPTIONAL.test(part);
    const kind = no.test(part) || WAIVED_DE.test(part) ? "waived" : BOTH.test(part) ? "required" : EITHER.test(part) ? "either"
      : optional ? "optional" : BASIC.test(part) && !FIRM.test(part.replace(BASIC, "")) ? "basic" : "required";
    said.push({ kind, words, part });
  }
  const first = (kind: (typeof said)[number]["kind"]) => said.find((one) => one.kind === kind);
  const waivedSaid = first("waived");
  if (waivedSaid) return asked("not-needed", waivedSaid.words);
  const required = first("required");
  if (required) return asked("must", required.words, levelIn(required.part));
  const basic = first("basic");
  if (basic) return asked("must", basic.words, 2);
  const either = first("either");
  const optional = first("optional");
  // A snippet too short to tell its language still says that German is optional.
  if ((languages.includes("en") && !languages.includes("de")) || (written === "short" && (either ?? optional))) {
    if (either ?? optional) return asked("not-needed", (either ?? optional)!.words);
    const germanTitle = /(?:ausbildung|werkstudent|mitarbeiter|leiter\b|sachbearbeiter|fachkraft|kaufmann|kauffrau|bediener|techniker|verkäufer|entwickler|ingenieur|berater|helfer|lehrkraft|freiberufler|praktikum|\b(?:für|und|im|als)\b)/i.test(title);
    return asked(germanTitle ? "unclear" : "not-mentioned");
  }
  if (either && /sprech|sprich|kenntnis|sprache|verständig|unterhalten|fließend|wort/i.test(either.part)) return asked("not-needed", either.words);
  const plus = said.find((one) => one.kind === "optional" && PLUS_TIGHT.test(one.part) && !/fließend|sehr gut|verhandlungssicher/i.test(one.part));
  if (plus) return asked("not-needed", plus.words);
  if (optional) return asked("unclear", optional.words);
  return languages.includes("de") ? asked("must", undefined, 4) : asked("unclear");
}

const DEMAND = "fluen\\w*|native|proficien\\w*|business[- ]level|courant|maîtrise|fluido|nivel|ottima|fluente|vloeiend|biegł\\w*|flytande";

/** Every language but German: plainer rules, so most ads of these are labelled from the language they are written in. */
function other(code: string, title: string, text: string, written: string): Asked {
  const name = NAMES[code]!;
  const whole = `${title}\n${text}`;
  const mention = new RegExp(`(?<![\\p{L}])(?:${name})(?![\\p{L}])`, "giu");
  const said = [...whole.matchAll(mention)].map((found) => clause(whole, found.index, found[0].length));
  const no = waived(name);
  const firm = new RegExp(`(?<![\\p{L}])(?:${DEMAND}|c1|c2|b2)(?![\\p{L}])|\\b(?:required|mandatory|must|[- ]speak\\w+)\\b`, "iu");
  const freed = (words: string) => no.test(about(words, name)) || OPTIONAL.test(about(words, name));
  const free = said.find(freed);
  const must = said.find((words) => firm.test(about(words, name)) && !freed(words));
  if (must) return { code, need: "must", level: levelIn(must), words: must };
  if (free) return { code, need: "not-needed", words: free };
  if (written === code) return { code, need: "must", level: 4 };
  return { code, need: written === "en" ? "not-mentioned" : "unclear" };
}

const OTHER_TITLE = new RegExp(`\\b(?:${ELSEWHERE.map(([, name]) => name).join("|")})\\b(?=[- ]?(?:speak\\w*|language|native|market)?)`, "i");

/** The languages an ad asks for, for an ad in the given countries. */
function languagesOf(title: string, text: string, countries: string[]): Asked[] {
  const written = writtenIn(text);
  const local = [...new Set(countries.flatMap(localTo))];
  let found = local.map((code) => (code === "de" ? german(title, text, written) : other(code, title, text, written)));
  // Where a country has several languages, only those the ad says something about count.
  if (found.length > 1) {
    const spoken = found.filter((one) => one.need === "must" || one.need === "not-needed");
    // An ad open to many countries says nothing about one of their languages by leaving it out.
    found = spoken.length ? spoken : countries.length > 3 ? [] : found.slice(0, 1);
  }
  // An ad that asks for a language of none of its countries, such as "Dutch speaking" or a whole ad in German.
  const whole = `${title}\n${text}`;
  const demanded = [...ELSEWHERE, ["de", NAMES.de!] as const].filter(([code, name]) => {
    if (local.includes(code!)) return false;
    if (code === written) return true;
    if (OTHER_TITLE.test(title) && new RegExp(`\\b(?:${name})\\b`, "i").test(title)) return true;
    return new RegExp(`\\b(?:fluen\\w*|native|proficien\\w*|business[- ]level)\\b[^.,;\\n]{0,40}\\b(?:${name})\\b(?![^.;\\n]{0,50}(?:plus|advantage|asset|beneficial|nice|bonus|desirable|preferred|or english))|\\b(?:${name})\\b[^.,;\\n]{0,20}\\b(?:is required|required|mandatory|is a must|\\(?c1|\\(?c2)\\b`, "i").test(whole);
  });
  return [...found, ...demanded.map(([code]) => ({ code: code!, need: "must" as const, level: 4 }))];
}

const YEARS = /(?<![\p{L}\d])(\d{1,2})\s?\+?\s?(?:(?:-|–|to|bis|à|a)\s?\d{1,2}\s?\+?\s?)?(?:years?|yrs|jahre[ns]?|ans|años|anni|anos|jaar|lat)(?![\p{L}])/giu;
const EXPERIENCE = /experien|erfahrung|expérience|esperienz|experiên|ervaring|doświadcz/i;

/** The years of experience the ad asks for, or null. */
function yearsIn(text: string): number | null {
  const found = [...text.matchAll(YEARS)]
    .filter((one) => EXPERIENCE.test(text.slice(Math.max(0, one.index - 90), one.index + one[0].length + 90)))
    .map((one) => Number(one[1]))
    .filter((years) => years > 0 && years <= 15);
  if (found.length) return Math.max(...found);
  return /mehrjährig\w*|several years|langjährig\w*/i.test(text) ? 3 : null;
}

/** `text` is null when the source gives none of the ad's words. */
export function readAd(title: string, text: string | null, countries: string[]): Reading {
  return { v: RULES, languages: languagesOf(title, text ?? "", countries), years: text ? yearsIn(text) : null };
}

export type Kind = "student" | "training" | "lead" | "pool";

const KINDS: [Kind, RegExp][] = [
  ["pool", /initiativ(?:bewerbung)?\b|initiativ-|speculative|spontaneous|spontanée|spontanea|talent[- ]?(?:pool|network|community)|unsolicited|open application|general application/i],
  ["student", /werk(?:s)?student|working student|studentische|student assistant|(?<!f[üu]r (?:schüler\w* (?:und|&|\/) )?)\bschüler(?:in|innen)?\b|(?:ferien|neben|mini)job\w* (?:\S+ )?für schüler|\bschüler(?:job|aushilf|praktik)|\bstudent job|job étudiant|\bbijbaan/i],
  ["training", /\bintern(?:ship)?\b|praktik(?:um|ant)|\bausbildung (?!im|in der)|\bausbildungs?platz|auszubild|\bazubi|dual(?:es|er)? stud|\bdual master|\b(?:bachelor|master|abschluss)?thesis\b|abschlussarbeit|masterarbeit|bachelorarbeit|apprentic|\btrainee\b|\bFSJ\b|umschulung|^training as|\bstagiaire\b|^stage\b(?! (?:manager|hand|technician|director|crew))|\balternance\b|prácticas|\bbecari|estágio|tirocinio|praktyki|\bstaż/i],
  ["lead", /\b(?:head of|director|directeur|vp|vice president|chief|cto|cfo|cmo|principal|teamleit\w*|abteilungsleit\w*|bereichsleit\w*|stationsleit\w*|schichtleit\w*|leiter(?:in)?|leitung|geschäftsführ(?:er(?:in)?|ung)|supervisor)\b|\bstaff (?=(?:software|engineer|developer|designer|scientist|product|data|machine|backend|frontend|security|research|program|technical|site)\b)|\b(?:team )?lead\b(?! gen)/i],
];

/** A kind of job that is hidden unless the person searches for it, or null. */
export function kindOf(title: string): Kind | null {
  const found = KINDS.find(([, words]) => words.test(title))?.[0] ?? null;
  // Whoever assists a leader does not lead.
  if (found === "lead" && /assist[ae]nt|assistenz|sekretär|\bsecretary\b/i.test(title)) return null;
  // "Senior / Lead" and "with a view to leading" are not leading roles yet.
  return found === "lead" && /senior\s?[/|]|option|perspektive/i.test(title) ? null : found;
}
