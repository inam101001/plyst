// PDF files of invented people that are too long or too simple to keep in the repository: a professor's
// CV with its list of publications, and a CV that went through a scanner.

/** A PDF of pages, each with its lines of text and, where `picture` is set, one picture over the whole page. */
function pdf(pages: string[][], picture = false): Buffer {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body);
  const first = picture ? 5 : 4;
  const kids = pages.map((_, n) => `${first + n * 2} 0 R`).join(" ");
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  if (picture) add("<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length 9 >>\nstream\nF0E0D0F0>\nendstream");
  pages.forEach((lines, n) => {
    const written = lines.map((line, at) => `BT /F1 10 Tf 50 ${780 - at * 14} Td (${line.replace(/[\\()]/g, "\\$&")}) Tj ET`);
    const drawn = [...(picture ? ["q 595 0 0 842 0 0 cm /Scan Do Q"] : []), ...written].join("\n");
    const page = first + n * 2;
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >>${picture ? " /XObject << /Scan 4 0 R >>" : ""} >> /Contents ${page + 1} 0 R >>`);
    add(`<< /Length ${Buffer.byteLength(drawn, "latin1")} >>\nstream\n${drawn}\nendstream`);
  });
  let out = "%PDF-1.4\n";
  const starts = objects.map((body, n) => {
    const at = out.length;
    out += `${n + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const table = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/** `perPage` publications of about 90 letters on every page after the first lines. */
export const professorsCv = (pages: number, perPage = 20): Buffer =>
  pdf(Array.from({ length: pages }, (_, page) => [
    ...(page ? [] : ["Ingrid Solheim", "Professor of Marine Biology, University of Tromsvik", "ingrid.solheim@example.org", "Publications"]),
    ...Array.from({ length: perPage }, (_, n) => `${page * perPage + n + 1}. Solheim I. Growth of cold-water corals at station ${page * perPage + n + 1}. Journal of Northern Seas, ${1990 + (page % 35)}.`),
  ]));

/** Pages that are pictures. `mark` is the line some scanning apps write under each. */
export const scannedCv = (pages: number, mark = ""): Buffer => pdf(Array.from({ length: pages }, () => (mark ? [mark] : [])), true);

/** As much text as plyst hands to an AI, in letters that take one, two and three bytes. */
export const longestText = ["Ingrid Solheim", ...Array.from({ length: 1000 }, (_, n) =>
  `${n + 1}. Solheim I., حداد ل., 佐藤 美咲. Wachstum von Kaltwasserkorallen in großer Tiefe.`)].join("\n").slice(0, 60_000);

/** The facts an AI's stand-in gives back for it: one the text states, and one it does not. */
export const factsOfIt = {
  facts: ["Ingrid Solheim", "Ingrid Sunde"].map((text) => ({ type: "name", text, title: "", organisation: "", place: "", from: "", to: "", level: "", quote: text })),
};
