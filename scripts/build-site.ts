// Builds the download website into a folder of static files: `node scripts/build-site.ts [folder]`.
// The pages run no script and load nothing from elsewhere, so that no visitor is tracked.
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CATALOGUES, isDraft, LANGUAGES } from "../src/shared/i18n/index.ts";
import { ownLanguageName, textDirection } from "../src/shared/languages.ts";
import { colours } from "../src/shared/theme.ts";
import { legal, type Page } from "../site/legal.ts";
import { ar } from "../site/text/ar.ts";
import { de } from "../site/text/de.ts";
import { en, type Text } from "../site/text/en.ts";
import { es } from "../site/text/es.ts";
import { fr } from "../site/text/fr.ts";
import { hi } from "../site/text/hi.ts";
import { id } from "../site/text/id.ts";
import { ja } from "../site/text/ja.ts";
import { pt } from "../site/text/pt.ts";

const TEXTS: Record<string, Text> = { en, es, fr, pt, de, ar, hi, id, ja };
const FONTS = ["space-grotesk", "noto-sans-arabic", "noto-sans-devanagari", "noto-sans-jp"];
const REPOSITORY = "https://github.com/inam101001/plyst";
// A release build gives the installers these names, so that the buttons always lead to the newest one.
const DOWNLOADS = `${REPOSITORY}/releases/latest/download`;
const MAC_PICTURES = ["mac-1", "mac-2", "mac-4", "mac-5", "mac-6", "mac-7", "mac-8"];
// Step 3 is shown by the picture of step 2.
const MAC_STEP_PICTURE = ["mac-1", "", "mac-2", "mac-4", "mac-5", "mac-6", "mac-7", "mac-8"];
const APP_PICTURES = ["ai", "dashboard", "application"] as const;

const out = process.argv[2] ?? "site-dist";
const publish = process.env.SITE_PUBLISH === "1";

function detail(name: "SITE_OPERATOR" | "SITE_ADDRESS" | "SITE_EMAIL", stand: string): string {
  const value = process.env[name]?.trim();
  if (value) return value;
  if (publish) throw new Error(`${name} is not set, so the Impressum would be incomplete. Nothing was built.`);
  return stand;
}

const details: Record<string, string> = {
  operator: detail("SITE_OPERATOR", "[operator's name]"),
  address: detail("SITE_ADDRESS", "[postal address]"),
  email: detail("SITE_EMAIL", "[email address]"),
};
// Shown only once the account exists and its address is set.
const gifts = { kofi: process.env.SITE_KOFI?.trim(), sponsors: process.env.SITE_SPONSORS?.trim() };

const html = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const list = (items: readonly string[], tag = "ul") => `<${tag}>${items.map((item) => `<li>${html(item)}</li>`).join("")}</${tag}>`;

function size(file: string): string {
  const png = readFileSync(join("site", "pictures", file));
  return `width="${png.readUInt32BE(16)}" height="${png.readUInt32BE(20)}"`;
}

const picture = (root: string, file: string, alt: string) =>
  `<img src="${root}pictures/${file}.png" alt="${html(alt)}" ${size(`${file}.png`)} loading="lazy">`;

// Step pictures hold button names, so each opens at its full size.
const stepPicture = (root: string, file: string, alt: string) => `<a href="${root}pictures/${file}.png">${picture(root, file, alt)}</a>`;

const appPicture = (root: string, name: string, alt: string) =>
  `<figure><picture><source srcset="${root}pictures/app-${name}-dark.png" media="(prefers-color-scheme: dark)">`
  + `${picture(root, `app-${name}-light`, alt)}</picture></figure>`;

function shell(language: string, title: string, description: string, root: string, body: string): string {
  return `<!doctype html>
<html lang="${language}" dir="${textDirection(language)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="color-scheme" content="light dark">
<title>${html(title)}</title>
<meta name="description" content="${html(description)}">
<link rel="stylesheet" href="${root}fonts.css">
<link rel="stylesheet" href="${root}theme.css">
<link rel="stylesheet" href="${root}site.css">
</head>
<body>
${body}
</body>
</html>
`;
}

function footer(text: Text, root: string, note: string): string {
  const link = (path: string, label: string) => `<li><a href="${root}${path}">${html(label)}</a>${note}</li>`;
  return `<footer><ul>${link("impressum/", text.footer.impressum)}${link("privacy/", text.footer.privacy)}`
    + `${link("terms/", text.footer.terms)}${link("notice.txt", text.footer.licences)}</ul></footer>`;
}

function home(language: string, text: Text): string {
  const root = language === "en" ? "" : "../";
  const t = text;
  const english = language === "en" ? "" : ` <span class="quiet">(${html(t.footer.english)})</span>`;
  const languages = LANGUAGES.map((other) => {
    const href = other === "en" ? root || "./" : `${root}${other}/`;
    const draft = isDraft(other) ? ` <small>${html(String(CATALOGUES[other]!["lang.draft"]))}</small>` : "";
    return `<li><a href="${href}" lang="${other}" hreflang="${other}"${other === language ? ' aria-current="page"' : ""}>${ownLanguageName(other)}</a>${draft}</li>`;
  }).join("");
  const button = (file: string, label: string, note: string) =>
    `<li><a class="button" href="${DOWNLOADS}/${file}">${html(label)}</a><small>${html(note)}</small></li>`;
  const ai = [["Claude", t.ai.claude], ["ChatGPT", t.ai.chatgpt], ["Google", t.ai.google], ["Grok", t.ai.grok]]
    .map(([name, words]) => `<div><dt dir="ltr">${name}</dt><dd>${html(words!)}</dd></div>`).join("");
  const macSteps = t.mac.steps.map((step, index) => {
    const file = MAC_STEP_PICTURE[index]!;
    const figure = file ? stepPicture(root, file, t.mac.pictures[MAC_PICTURES.indexOf(file)]!) : "";
    return `<li><p>${html(step)}</p>${figure}</li>`;
  }).join("");
  const windowsSteps = t.windows.steps.map((step, index) =>
    `<li><p>${html(step)}</p>${stepPicture(root, `windows-${index + 1}`, t.windows.pictures[index]!)}</li>`).join("");
  const gift = [["kofi", gifts.kofi], ["sponsors", gifts.sponsors]] as const;
  const given = gift.filter(([, href]) => href).map(([key, href]) => `<li><a href="${html(href!)}">${html(t.give[key])}</a></li>`).join("");

  return shell(language, t.title, t.description, root, `<a class="skip" href="#content">${html(t.skip)}</a>
<header>
<p class="name" dir="ltr">plyst</p>
<nav aria-label="${html(t.languages)}"><ul>${languages}</ul></nav>
</header>
<main id="content" tabindex="-1">
${isDraft(language) ? `<p class="quiet">${html(t.draft)}</p>` : ""}
<h1>${html(t.title)}</h1>
<p class="lead">${html(t.lead)}</p>
<section aria-labelledby="download">
<h2 id="download">${html(t.download.heading)}</h2>
<ul class="downloads">${button("plyst-windows-x64.exe", t.download.windows, t.download.windowsFile)}${button("plyst-mac-universal.dmg", t.download.mac, t.download.macFile)}</ul>
<p>${html(t.download.before)}</p>
<ul class="jumps"><li><a href="#windows">${html(t.download.beforeWindows)}</a></li><li><a href="#mac">${html(t.download.beforeMac)}</a></li></ul>
<p class="quiet">${html(t.download.only)} <a href="${DOWNLOADS}/SHA256SUMS">${html(t.download.checksums)}</a></p>
</section>
${APP_PICTURES.map((name) => appPicture(root, name, t.pictures[name])).join("\n")}
<p class="quiet">${html(t.pictures.note)}</p>
<section aria-labelledby="does"><h2 id="does">${html(t.does.heading)}</h2>${list(t.does.items)}</section>
<section aria-labelledby="ai">
<h2 id="ai">${html(t.ai.heading)}</h2>
<p>${html(t.ai.intro)}</p>
<dl>${ai}</dl>
<p>${html(t.ai.without)}</p>
<p class="quiet">${html(t.ai.changes)}</p>
</section>
<section aria-labelledby="privacy">
<h2 id="privacy">${html(t.privacy.heading)}</h2>
<p>${html(t.privacy.text)}</p>
<p><a href="${root}privacy/">${html(t.privacy.more)}</a>${english}</p>
</section>
<section aria-labelledby="windows">
<h2 id="windows">${html(t.windows.heading)}</h2>
<p>${html(t.windows.intro)}</p>
<ol class="steps">${windowsSteps}</ol>
<p>${html(t.windows.again)}</p>
<h3>${html(t.windows.blockHeading)}</h3>
<p>${html(t.windows.block)}</p>
<p>${html(t.windows.blockHow)}</p>
<p>${html(t.windows.blockCare)}</p>
</section>
<section aria-labelledby="mac">
<h2 id="mac">${html(t.mac.heading)}</h2>
<p>${html(t.mac.intro)}</p>
<p><strong>${html(t.mac.admin)}</strong></p>
<p class="quiet">${html(t.mac.shown)}</p>
<ol class="steps">${macSteps}</ol>
<p>${html(t.mac.updates)}</p>
</section>
<section aria-labelledby="remove">
<h2 id="remove">${html(t.remove.heading)}</h2>
<p>${html(t.remove.signOut)}</p>
${list([t.remove.windows, t.remove.mac])}
<p>${html(t.remove.backups)}</p>
</section>
${given ? `<section aria-labelledby="give"><h2 id="give">${html(t.give.heading)}</h2><p>${html(t.give.text)}</p><ul>${given}</ul></section>` : ""}
<section aria-labelledby="source">
<h2 id="source">${html(t.open.heading)}</h2>
<p>${html(t.open.text)}</p>
<ul><li><a href="${REPOSITORY}">${html(t.open.source)}</a></li><li><a href="${REPOSITORY}/issues">${html(t.open.problem)}</a></li></ul>
</section>
</main>
${footer(t, root, english)}`);
}

function legalPage(page: Page): string {
  const fill = (words: string) => html(words.replace(/\{(\w+)\}/g, (whole, key: string) => details[key] ?? whole));
  const sections = page.sections.map((section) => `<section><h2>${fill(section.heading)}</h2>${section.blocks
    .map((block) => (typeof block === "string" ? `<p>${fill(block)}</p>` : list(block))).join("")}</section>`).join("\n");
  return shell("en", `${page.title} · plyst`, page.title, "../", `<a class="skip" href="#content">${html(en.skip)}</a>
<header><p class="name"><a href="../">plyst</a></p></header>
<main id="content" tabindex="-1">
<h1>${html(page.title)}</h1>
<p class="quiet">Last updated ${html(page.updated)}</p>
${sections}
</main>
${footer(en, "../", "")}`);
}

function write(file: string, content: string): void {
  mkdirSync(dirname(join(out, file)), { recursive: true });
  writeFileSync(join(out, file), content);
}

// The page's colours are the app's own, light and dark.
function theme(): string {
  const block = (dark: 0 | 1) => {
    const c = colours("deepSpace", dark);
    return `--page: ${c.b0}; --surface: ${c.b2}; --ink: ${c.f1}; --quiet: ${c.f2}; --line: ${c.l2}; --button: ${c.a}; --on-button: ${c.oa}; --link: ${c.at};`;
  };
  return `:root { ${block(0)} }\n@media (prefers-color-scheme: dark) { :root { ${block(1)} } }\n`;
}

// The texts are checked before anything is deleted, so a failed build leaves the last one in place.
const pages: [string, string][] = [
  ...LANGUAGES.map((language): [string, string] => [language === "en" ? "index.html" : `${language}/index.html`, home(language, TEXTS[language]!)]),
  ...Object.entries(legal).map(([name, page]): [string, string] => [`${name}/index.html`, legalPage(page)]),
];

rmSync(out, { recursive: true, force: true });
for (const [file, content] of pages) write(file, content);
write("theme.css", theme());
copyFileSync("site/site.css", join(out, "site.css"));
copyFileSync("NOTICE", join(out, "notice.txt"));
if (existsSync("site/pictures")) cpSync("site/pictures", join(out, "pictures"), { recursive: true });

mkdirSync(join(out, "fonts"), { recursive: true });
const sheets = FONTS.map((font) => {
  const from = `node_modules/@fontsource-variable/${font}`;
  const sheet = readFileSync(`${from}/index.css`, "utf8");
  const used = new Set([...sheet.matchAll(/url\(\.\/files\/([^)]+)\)/g)].map((found) => found[1]!));
  for (const file of readdirSync(`${from}/files`)) {
    if (used.has(file)) copyFileSync(`${from}/files/${file}`, join(out, "fonts", file));
  }
  return sheet.replaceAll("url(./files/", "url(fonts/");
});
write("fonts.css", sheets.join("\n"));
