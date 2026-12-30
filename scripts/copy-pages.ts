// tsc emits only TypeScript, so the window's page, styles, fonts and icons are copied beside it. The
// solar system is plain JavaScript on three.js, so it is bundled into the window's own module.
import { copyFileSync, cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

const FONTS = ["space-grotesk", "jetbrains-mono", "noto-sans-arabic", "noto-sans-devanagari", "noto-sans-jp", "jost"];

for (const file of ["index.html", "app.css", "print.html", "print.css"]) copyFileSync(`src/ui/${file}`, `dist/ui/${file}`);
for (const file of ["tray.png", "tray@2x.png"]) copyFileSync(`src/${file}`, `dist/${file}`);
copyFileSync("src/ui/solar/still.webp", "dist/ui/solar-still.webp");

await build({ entryPoints: ["src/ui/solar.ts"], bundle: true, format: "esm", minify: true, legalComments: "none", outfile: "dist/ui/solar.js", logLevel: "warning" });

// The packaged app holds no development packages, so pdf.js goes into the module that uses it, and
// its character maps beside that module.
await build({ entryPoints: ["src/profile/pdf.ts"], bundle: true, format: "esm", platform: "node", minify: true, legalComments: "none", external: ["@napi-rs/canvas"], outfile: "dist/profile/pdf.js", logLevel: "warning" });
cpSync("node_modules/pdfjs-dist/cmaps", "dist/profile/cmaps", { recursive: true });

rmSync("dist/ui/fonts", { recursive: true, force: true });
mkdirSync("dist/ui/fonts", { recursive: true });
const sheets = FONTS.map((font) => {
  const from = `node_modules/@fontsource-variable/${font}`;
  const sheet = readFileSync(`${from}/index.css`, "utf8");
  const used = new Set([...sheet.matchAll(/url\(\.\/files\/([^)]+)\)/g)].map((found) => found[1]!));
  for (const file of readdirSync(`${from}/files`)) {
    if (used.has(file)) copyFileSync(`${from}/files/${file}`, `dist/ui/fonts/${file}`);
  }
  return sheet.replaceAll("url(./files/", "url(fonts/");
});
writeFileSync("dist/ui/fonts.css", sheets.join("\n"));
