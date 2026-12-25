// The words of a Word file, in the order it holds them.
import { unzip } from "./zip.ts";

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

const unescape = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, name: string) =>
  name[0] === "#" ? String.fromCodePoint(Number(name[1] === "x" ? `0${name.slice(1)}` : name.slice(1))) : (NAMED[name] ?? whole));

function words(xml: string): string {
  const seen = xml
    // The older copy of a text box, text that was deleted, field codes and the tab stops of a style.
    .replace(/<mc:Fallback>[\s\S]*?<\/mc:Fallback>/g, "")
    .replace(/<w:(delText|instrText)\b[^>]*>[\s\S]*?<\/w:\1>/g, "")
    .replace(/<w:tabs>[\s\S]*?<\/w:tabs>/g, "");
  let out = "";
  for (const found of seen.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>|<\/w:(p|tc)>/g)) {
    const [, text, mark, closed] = found;
    if (text !== undefined) out += unescape(text);
    else if (mark === "tab" || closed === "tc") out += "\t";
    else out += "\n";
  }
  return out;
}

export function docxText(bytes: Buffer): string {
  const files = unzip(bytes);
  // Contact details often stand in the header, so it is read first.
  const parts = [...files.keys()].filter((name) => /^word\/(header\d*|document|footer\d*)\.xml$/.test(name));
  if (!parts.includes("word/document.xml")) throw new Error("Not a Word file");
  const order = (name: string) => (name.includes("header") ? 0 : name.includes("footer") ? 2 : 1);
  return parts.sort((a, b) => order(a) - order(b)).map((name) => words(files.get(name)!().toString("utf8"))).join("\n");
}
