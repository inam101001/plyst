// Intent (the ask for the download website): both installers side by side with links that reach the
// release's files, no cookies, tracking or outside fonts, right to left where the language runs so,
// gift links only once the accounts exist, and no page online without the Impressum's details.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { LANGUAGES } from "../src/shared/i18n/index.ts";

const folder = mkdtempSync(join(tmpdir(), "plyst-site-"));
after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));

const without = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("SITE_")));
const build = (name: string, env: Record<string, string> = {}) => {
  const out = join(folder, name);
  execFileSync(process.execPath, ["scripts/build-site.ts", out], { env: { ...without, ...env }, stdio: "pipe" });
  return out;
};
const site = build("plain");
const pages = readdirSync(site, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".html"));
const read = (file: string) => readFileSync(join(site, file), "utf8");
const addresses = (html: string, tag: string, attribute: string) =>
  [...html.matchAll(new RegExp(`<${tag}\\b[^>]*?\\s${attribute}="([^"]*)"`, "g"))].map((found) => found[1]!);

/** The installer names a release build writes, read from the build's own configuration. */
function released(): string[] {
  const require = createRequire(import.meta.url);
  const config = resolve("electron-builder.config.cjs");
  const before = process.env.PLYST_RELEASE;
  process.env.PLYST_RELEASE = "1";
  delete require.cache[config];
  const { nsis, dmg } = require(config) as { nsis: { artifactName: string }; dmg: { artifactName: string } };
  if (before === undefined) delete process.env.PLYST_RELEASE;
  else process.env.PLYST_RELEASE = before;
  const fill = (name: string, arch: string, ext: string) => name.replace("${arch}", arch).replace("${ext}", ext);
  return [fill(nsis.artifactName, "x64", "exe"), fill(dmg.artifactName, "universal", "dmg")];
}

test("every language's page offers both installers under the names a release gives them", () => {
  const latest = "https://github.com/inam101001/plyst/releases/latest/download/";
  for (const language of LANGUAGES) {
    const html = read(language === "en" ? "index.html" : `${language}/index.html`);
    const downloads = [...html.matchAll(/<a class="button" href="([^"]+)"/g)].map((found) => found[1]);
    assert.deepEqual(downloads, released().map((name) => latest + name), language);
  }
});

test("no page runs a script, sets a cookie or loads anything from another place", () => {
  for (const page of pages) {
    const html = read(page);
    assert.doesNotMatch(html, /<script|<iframe|<object|<embed|<form|http-equiv="set-cookie"|\son\w+="/i, page);
    const loaded = [...addresses(html, "link", "href"), ...addresses(html, "img", "src"), ...addresses(html, "source", "srcset")];
    assert.ok(loaded.length > 0, page);
    for (const address of loaded) assert.doesNotMatch(address, /^(\w+:|\/)/, `${page} loads ${address}`);
  }
  for (const sheet of readdirSync(site).filter((file) => file.endsWith(".css"))) {
    for (const [, address] of read(sheet).matchAll(/(?:url\(|@import\s+)['"]?([^'")\s;]+)/g)) {
      assert.doesNotMatch(address!, /^(\w+:|\/)/, `${sheet} loads ${address}`);
    }
  }
});

test("every link and file the pages name is in the built site", () => {
  for (const page of pages) {
    const html = read(page);
    const named = [...addresses(html, "a", "href"), ...addresses(html, "link", "href"), ...addresses(html, "img", "src"), ...addresses(html, "source", "srcset")];
    for (const address of named.filter((one) => !/^(https:|#)/.test(one))) {
      // The site stands in a folder of its host, where an address from the root misses it.
      assert.doesNotMatch(address, /^\//, `${page} names ${address}`);
      const file = join(site, dirname(page), address);
      assert.ok(existsSync(address.endsWith("/") ? join(file, "index.html") : file), `${page} names ${address}`);
    }
    for (const [, part] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(html.includes(`id="${part}"`), `${page} has no #${part}`);
  }
});

test("the Arabic page runs right to left", () => {
  assert.match(read("ar/index.html"), /<html lang="ar" dir="rtl">/);
  assert.match(read("index.html"), /<html lang="en" dir="ltr">/);
});

test("the site is not built for publishing without the Impressum's details", () => {
  const all = { SITE_PUBLISH: "1", SITE_OPERATOR: "Ada Example", SITE_ADDRESS: "1 Example Street", SITE_EMAIL: "ada@example.org" };
  for (const name of ["SITE_OPERATOR", "SITE_ADDRESS", "SITE_EMAIL"] as const) {
    assert.throws(() => build("refused", { ...all, [name]: "" }), name);
  }
  const published = readFileSync(join(build("published", all), "impressum", "index.html"), "utf8");
  for (const value of ["Ada Example", "1 Example Street", "ada@example.org"]) assert.ok(published.includes(value), value);
});

test("a gift link shows only once its account's address is set", () => {
  const gifts = (html: string) => addresses(html, "a", "href").filter((address) => /ko-fi|sponsors/.test(address));
  assert.deepEqual(gifts(read("index.html")), []);
  const given = readFileSync(join(build("given", { SITE_KOFI: "https://ko-fi.com/example" }), "index.html"), "utf8");
  assert.deepEqual(gifts(given), ["https://ko-fi.com/example"]);
});
