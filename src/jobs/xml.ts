// The feeds that answer in XML are flat lists of named fields, so no XML library is needed.
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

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
