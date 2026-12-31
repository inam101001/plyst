// The feeds that answer in XML are flat lists of named fields, so no XML library is needed.
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'",
  nbsp: " ", ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", hellip: "…", bull: "•", middot: "·",
};

export const text = (value: string) =>
  value
    .replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1")
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (whole, name: string) =>
      name[0] === "#" ? String.fromCodePoint(Number(`0${name.slice(1)}`)) : (ENTITIES[name] ?? whole))
    .trim();

/** The insides of every element of this name. */
export const all = (xml: string, name: string): string[] =>
  [...xml.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "g"))].map((found) => found[1]!);

export const first = (xml: string, name: string): string => text(all(xml, name)[0] ?? "");

/** Words given as plain text and not as HTML keep their own line breaks, which HTML would drop. */
export const withLines = (words: string) => (/<(?:br|p|div|li|[uo]l|h[1-6]|tr)\b/i.test(words) ? words : words.replace(/\r?\n/g, "<br>"));

/** The words of an ad, with its paragraphs and list items on lines of their own. */
export const plainText = (words: string) =>
  text(
    withLines(words)
      .replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, "")
      .replace(/\s+/g, " ")
      .replace(/<li\b[^>]*>/gi, "\n• ")
      .replace(/<(br|\/p|\/div|\/h[1-6]|\/ul|\/ol|\/tr)\b[^>]*>/gi, "\n")
      .replace(/<[^>]*>/g, ""),
  ).replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
