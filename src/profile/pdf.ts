// The words of a PDF file, line by line. pdf.js hands over a right-to-left line as pieces that stand
// from left to right, so those are put back in reading order here. The build bundles this module.
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import * as worker from "pdfjs-dist/legacy/build/pdf.worker.mjs";

// The reader runs in this process: a second script file would have to be found inside the built app.
(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;

const MOST_PAGES = 30;

/** `read` is how many of the `pages` the text is from, counted from the first. */
export type PdfText = { text: string; pages: number; read: number };

export type Piece = { str: string; dir: string; x: number; y: number };

const rtl = (piece: Piece) => piece.dir === "rtl";
const latin = (piece: Piece) => !rtl(piece) && /\p{L}/u.test(piece.str);
const figures = (piece: Piece) => !rtl(piece) && !latin(piece) && /\p{N}/u.test(piece.str);

/** The pieces in reading order, for a line set in one of the two directions. */
function ordered(pieces: Piece[], fromRight: boolean): Piece[] {
  const out = [...pieces].sort((a, b) => (fromRight ? b.x - a.x : a.x - b.x));
  // Words in the other script still read their own way inside the line. Figures alone keep the
  // right-to-left order: "2013 - 2017" is drawn as "2017 - 2013" there.
  const turned = fromRight ? latin : (piece: Piece) => rtl(piece) || figures(piece);
  const ends = fromRight ? rtl : latin;
  for (let from = 0; from < out.length; from++) {
    if (!turned(out[from]!)) continue;
    let to = from;
    for (let next = from + 1; next < out.length && !ends(out[next]!); next++) if (turned(out[next]!)) to = next;
    const run = out.slice(from, to + 1);
    if (fromRight || run.some(rtl)) out.splice(from, run.length, ...run.reverse());
    from = to;
  }
  return out;
}

const join = (pieces: Piece[]) => pieces.map((piece) => piece.str).join("");

// A PDF does not say in which direction a line was set, and an Arabic CV typed without switching its
// paragraphs over has lines set from the left. Read from the right, such a line gives itself away: its
// bullet comes last, or an e-mail address comes before its label: with the label's colon in front, or with the
// Arabic word for mail behind. An address and another word prove nothing, for a town can follow an address.
const BACKWARDS = /[\u2022\u25AA\u25CF\u00B7\uF0B7]\s*$|^\s*(?::[^\s@]+@[\w.-]+\s*(?!\p{Script=Latin})\p{L}|[^\s@]+@[\w.-]+\s*\u0627\u0644\u0628\u0631[\u064A\u06CC]\u062F)/u;
// It also keeps ": value" in one piece. In a line set from the right, the colon stands on the value's other side.
const AFTER_LABEL = /^\s*:\s+\S/;

export function line(pieces: Piece[]): string {
  if (!pieces.some(rtl)) return join(pieces);
  const read = join(ordered(pieces, true));
  const backwards = BACKWARDS.test(read.normalize("NFKC")) || pieces.some((piece) => !rtl(piece) && AFTER_LABEL.test(piece.str));
  // The joined form of lam and alef arrives with its two letters exchanged. After the article this
  // is certain, because no word is spelled alef, alef, lam, so it is put right. Elsewhere both orders
  // are real words, so the AI that reads the text is told to spell them.
  return (backwards ? join(ordered(pieces, false)) : read).replace(/\u0627([\u0627\u0623\u0625\u0622])\u0644/g, "\u0627\u0644$1");
}

export async function pdfPages(bytes: Uint8Array, cmaps: string): Promise<number> {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), cMapUrl: `${cmaps}/`, cMapPacked: true, verbosity: 0 });
  try {
    return (await task.promise).numPages;
  } finally {
    await task.destroy();
  }
}

/**
 * `cmaps` is pdf.js's folder of character maps, which some Japanese, Chinese and
 * Korean files need.
 * pdf.js refuses a folder name that does not end in a forward slash, on Windows too.
 */
export async function pdfText(bytes: Uint8Array, cmaps: string): Promise<PdfText> {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), cMapUrl: `${cmaps}/`, cMapPacked: true, verbosity: 0 });
  try {
    const document = await task.promise;
    const read = Math.min(document.numPages, MOST_PAGES);
    const lines: string[] = [];
    for (let n = 1; n <= read; n++) {
      const content = await (await document.getPage(n)).getTextContent();
      let pieces: Piece[] = [];
      const end = () => {
        const text = line(pieces).trim();
        if (text) lines.push(text);
        pieces = [];
      };
      for (const item of content.items) {
        if (!("str" in item)) continue;
        const piece = { str: item.str, dir: item.dir, x: item.transform[4] as number, y: item.transform[5] as number };
        if (pieces.length && Math.abs(piece.y - pieces[0]!.y) > 3) end();
        if (piece.str) pieces.push(piece);
        if (item.hasEOL) end();
      }
      end();
    }
    return { text: lines.join("\n"), pages: document.numPages, read };
  } finally {
    await task.destroy();
  }
}
