// Turns a CV or letter into a PDF with the app's own printing. The page it prints has its own fixed
// look: no theme reaches it.
import { BrowserWindow } from "electron";
import { join } from "node:path";
import { textDirection } from "../shared/languages.ts";

export type Sheet = { body: string; language: string; letterPaper: boolean; compact: boolean };

export async function printPdf(page: string, sheet: Sheet): Promise<Buffer> {
  const window = new BrowserWindow({ show: false, webPreferences: { javascript: true } });
  try {
    await window.loadFile(join(page, "print.html"));
    const root = JSON.stringify({ lang: sheet.language, dir: textDirection(sheet.language), body: sheet.body, compact: sheet.compact });
    await window.webContents.executeJavaScript(`(async () => {
      const sheet = ${root};
      document.documentElement.lang = sheet.lang;
      document.documentElement.dir = sheet.dir;
      document.body.className = sheet.compact ? "compact" : "";
      document.body.innerHTML = sheet.body;
      // Measuring the page starts the loading of the fonts its words need.
      document.body.getBoundingClientRect();
      await document.fonts.ready;
      await Promise.all([...document.images].map((image) => image.decode().catch(() => {})));
    })()`);
    return await window.webContents.printToPDF({ pageSize: sheet.letterPaper ? "Letter" : "A4", printBackground: true, preferCSSPageSize: false });
  } finally {
    window.destroy();
  }
}
