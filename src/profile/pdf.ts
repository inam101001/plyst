// The words of a PDF file, line by line. pdf.js hands over a right-to-left line as pieces that stand
// from left to right, so those are put back in reading order here. The build bundles this module.
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import * as worker from "pdfjs-dist/legacy/build/pdf.worker.mjs";

// The reader runs in this process: a second script file would have to be found inside the built app.
(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;

const MOST_PAGES = 30;

export type Piece = { str: string; dir: string; x: number; y: number };

export function line(pieces: Piece[]): string {
  if (!pieces.some((piece) => piece.dir === "rtl")) return pieces.map((piece) => piece.str).join("");
  const ordered = [...pieces].sort((a, b) => b.x - a.x);
  // Words in Latin letters inside the line still read from left to right. Figures alone keep the
  // right-to-left order: "2013 - 2017" is drawn as "2017 - 2013" there.
  const latin = (piece: Piece) => piece.dir !== "rtl" && /\p{L}/u.test(piece.str);
  for (let from = 0; from < ordered.length; from++) {
    if (!latin(ordered[from]!)) continue;
    let to = from;
    for (let next = from + 1; next < ordered.length && ordered[next]!.dir !== "rtl"; next++) if (latin(ordered[next]!)) to = next;
    ordered.splice(from, to - from + 1, ...ordered.slice(from, to + 1).reverse());
    from = to;
  }
  // The joined form of lam and alef arrives with its two letters exchanged. After the article this
  // is certain, because no word is spelled alef, alef, lam, so it is put right. Elsewhere both orders
  // are real words, so the AI that reads the text is told to spell them.
  return ordered.map((piece) => piece.str).join("").replace(/\u0627([\u0627\u0623\u0625\u0622])\u0644/g, "\u0627\u0644$1");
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
export async function pdfText(bytes: Uint8Array, cmaps: string): Promise<string> {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), cMapUrl: `${cmaps}/`, cMapPacked: true, verbosity: 0 });
  try {
    const document = await task.promise;
    const lines: string[] = [];
    for (let n = 1; n <= Math.min(document.numPages, MOST_PAGES); n++) {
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
    return lines.join("\n");
  } finally {
    await task.destroy();
  }
}
