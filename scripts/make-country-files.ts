// Makes data/: which employers to ask for which country, and which city names mean which country.
//
// node scripts/make-country-files.ts [folder to keep downloads in]
//
// The employers and their ads' countries come from the open data of ats-scrapers (CC0) and the
// employer list of career-ops (MIT, see NOTICE). Only addresses and facts are written, no ads.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { CODES, isCode } from "../src/shared/countries.ts";
import { isSampleBoard } from "../src/jobs/files.ts";
import { jobFrom } from "../src/jobs/job.ts";
import { Net } from "../src/jobs/net.ts";
import { bareName, type Cities, segments, whereIs } from "../src/jobs/places.ts";
import { detect, system, SYSTEMS } from "../src/jobs/systems.ts";

const DATA = "https://storage.stapply.ai/jobs/v1";
const LISTS = "https://raw.githubusercontent.com/kalil0321/ats-scrapers/main/ats-companies";
const CAREER_OPS = "https://raw.githubusercontent.com/career-ops-hq/career-ops/main/templates/portals.example.yml";

const downloads = process.argv[2] ?? join(tmpdir(), "plyst-country-files");
mkdirSync(downloads, { recursive: true });

async function download(url: string, name: string): Promise<Buffer> {
  const path = join(downloads, name);
  if (!existsSync(path)) {
    const reply = await fetch(url);
    if (!reply.ok) throw new Error(`${url} answered ${reply.status}`);
    writeFileSync(path, Buffer.from(await reply.arrayBuffer()));
  }
  return readFileSync(path);
}

function csv(text: string): string[][] {
  return text.split(/\r?\n/).filter(Boolean).map((line) => {
    const cells = line.match(/("(?:[^"]|"")*"|[^,]*)(,|$)/g) ?? [];
    return cells.map((cell) => cell.replace(/,$/, "").replace(/^"([\s\S]*)"$/, "$1").replaceAll('""', '"'));
  });
}

type Row = { company: string | null; url: string; country_iso: string | null; is_remote: boolean | null; location: string | null };
// `ads` and `remote` are the files the employer belongs in; `single` counts its ads in one country each.
type Employer = { system: string; slug: string; name: string; ads: Set<string>; remote: Set<string>; single: Map<string, number> };

const employers = new Map<string, Employer>();
// Some employers typed an email address where their name belongs.
const clean = (name: string) => (name.includes("@") && /\S@\S+\.\w/.test(name) ? "" : name.replace(/[\t\r\n]+/g, " ").trim());

function employer(systemId: string, slug: string, name: string): Employer {
  const key = `${systemId}/${slug}`;
  let known = employers.get(key);
  if (!known) employers.set(key, (known = { system: systemId, slug, name: clean(name) || slug, ads: new Set(), remote: new Set(), single: new Map() }));
  return known;
}

/** Counts one ad towards the files its employer belongs in, and towards where it mostly hires. */
function count(of: Employer, countries: string[], remote: boolean, place: string): void {
  const read = whereIs(place);
  // An ad for a region or for anywhere says nothing about one country, whatever the data guessed.
  const region = read.countries.length > 1 || (read.anywhere && !read.countries.length);
  if (countries.length === 1 && !region) of.single.set(countries[0]!, (of.single.get(countries[0]!) ?? 0) + 1);
  if (!remote) for (const country of countries) of.ads.add(country);
  else for (const country of countries.length ? countries : ["anywhere"]) of.remote.add(country);
}

const slices: { system: string; rows: Row[]; slugs: Map<string, string> }[] = [];
// The data's name for a system, where it differs from plyst's.
const DATASET: Record<string, string> = { zoho: "zoho_recruit" };

// Phenom employers whose list line names the site of one region, with that region's jobs alone. Their
// global site shows every country's, checked by hand on 31 December 2026. The ads of ats-scrapers can
// be that one region's too, so these employers are asked themselves.
const GLOBAL_SITES: Record<string, string> = {
  "careers.mars.com": "Mars", "jobs.bmo.com": "BMO", "www.careers.philips.com": "Philips", "www.jobs-ups.com": "UPS", "www.vcacareers.com": "VCA Animal Hospitals",
};

/** The slug of one line of a system's list of employers. */
function listedSlug(id: string, row: Record<string, string>): string | undefined {
  const address = row.url ?? "";
  if (id === "phenom") {
    const language = (row.locale ?? "").split("_")[0];
    const host = /^https:\/\/([^/]+)/.exec(address)?.[1];
    return host && language && row.country ? [host, row.country, language].join("%2F") : undefined;
  }
  const found = detect(address);
  return found?.system === id ? found.slug : row.slug;
}

for (const { id, followedOnly } of SYSTEMS) {
  if (followedOnly) continue;
  const dataset = DATASET[id] ?? id;
  const file = await download(`${DATA}/${dataset}/jobs.parquet`, `${id}.parquet`);
  const buffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
  const rows = (await parquetReadObjects({ file: buffer, compressors, columns: ["company", "url", "country_iso", "is_remote", "location"] })) as Row[];
  // Some ads link to the employer's own website; the list of employers says whose they are.
  const [columns, ...lines] = csv((await download(`${LISTS}/${dataset}.csv`, `${id}.csv`)).toString("utf8"));
  const slugs = new Map<string, string>();
  // Found by the employer's name, or by the host of its own job site.
  for (const line of lines) {
    const row = Object.fromEntries(columns!.map((column, at) => [column, line[at] ?? ""]));
    const slug = listedSlug(id, row);
    if (!slug) continue;
    slugs.set(row.name!, slug);
    const host = /^https:\/\/([^/]+)/.exec(row.url ?? "")?.[1];
    if (host && (id === "phenom" || id === "successfactors")) slugs.set(host, slug);
  }
  slices.push({ system: id, rows, slugs });
  console.log(`${id}: ${rows.length} ads`);
}

// Words ads put where a city belongs.
const NOT_A_CITY = /^(branch|campus|cent(er|re)|corporate|field ?based|office|site|store|team|warehouse|plant)$/;

// City names, learnt from the ads that name both a city and a country. The systems with feeds decide
// every name they know well: the job pages' many ads from a few countries would otherwise make
// Manchester or Derby too doubtful to read. The job pages only add names.
type Seen = Map<string, Map<string, number>>;
function learn(from: typeof slices): Seen {
  const seen: Seen = new Map();
  for (const { rows } of from) {
    for (const row of rows) {
      if (!isCode(row.country_iso) || !row.location) continue;
      const city = bareName(segments(row.location)[0] ?? "");
      // A name that is itself a country or region is never a city.
      if (city.length < 3 || /\d/.test(city) || NOT_A_CITY.test(city) || whereIs(city).countries.length || whereIs(city).anywhere) continue;
      const countries = seen.get(city) ?? new Map<string, number>();
      countries.set(row.country_iso, (countries.get(row.country_iso) ?? 0) + 1);
      seen.set(city, countries);
    }
  }
  return seen;
}
const FEEDS = new Set(["greenhouse", "lever", "ashby", "workable", "recruitee", "personio", "teamtailor", "manatal"]);
const total = (countries: Map<string, number>) => [...countries.values()].reduce((sum, n) => sum + n, 0);
const feeds = learn(slices.filter((slice) => FEEDS.has(slice.system)));
const seen = learn(slices);
for (const [city, countries] of feeds) if (total(countries) >= 5) seen.set(city, countries);
const cities: Cities = new Map(
  [...seen].flatMap(([city, countries]): [string, string][] => {
    const [country, most] = [...countries].sort((a, b) => b[1] - a[1])[0]!;
    return total(countries) >= 5 && most / total(countries) >= 0.8 ? [[city, country]] : [];
  }),
);

for (const { system: id, rows, slugs } of slices) {
  for (const row of rows) {
    if (id === "phenom" && (URL.parse(row.url)?.hostname ?? "") in GLOBAL_SITES) continue;
    const found = detect(row.url);
    const slug = found?.system === id ? found.slug : slugs.get(URL.parse(row.url)?.hostname ?? "") ?? slugs.get(row.company ?? "");
    if (!slug || !/^[\w.%-]+$/.test(slug) || slug === "embed" || isSampleBoard(id, slug)) continue;
    const job = jobFrom(
      { id: "", title: "", url: row.url, places: [row.location ?? ""], mode: row.is_remote ? "remote" : null },
      id, "", null, cities,
    );
    const countries = isCode(row.country_iso) ? [row.country_iso] : job.countries;
    count(employer(id, slug, row.company ?? slug), countries, job.mode === "remote", job.place);
  }
}

const net = new Net();
/** Counts the ads an employer's own list holds now. */
async function ask(systemId: string, slug: string, name: string): Promise<void> {
  for (const raw of await system(systemId)!.read(net, slug)) {
    const job = jobFrom(raw, systemId, name, null, cities);
    count(employer(systemId, slug, name), job.countries, job.mode === "remote", job.place);
  }
}
for (const [host, name] of Object.entries(GLOBAL_SITES)) await ask("phenom", [host, "global", "en"].join("%2F"), name);

// career-ops names employers the data may not hold; their own feed says where they are hiring.
const careerOps = (await download(CAREER_OPS, "career-ops.yml")).toString("utf8");
const named = careerOps.slice(careerOps.indexOf("\ntracked_companies:")).split(/\n {2}- name: /).slice(1);
let added = 0;
for (const block of named) {
  const name = block.split("\n")[0]!.replace(/^["']|["']$/g, "");
  const address = /^\s+careers_url:\s*["']?([^\s"']+)/m.exec(block)?.[1] ?? "";
  const found = detect(address);
  if (!found || employers.has(`${found.system}/${found.slug}`) || isSampleBoard(found.system, found.slug)) continue;
  try {
    await ask(found.system, found.slug, name);
    added++;
  } catch (error) {
    console.log(`career-ops ${found.system}/${found.slug}: ${error instanceof Error ? error.message : error}`);
  }
}
console.log(`career-ops: ${named.length} employers, ${added} not in the data`);

const out = "data";
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "countries"), { recursive: true });
mkdirSync(join(out, "remote"), { recursive: true });
const index: string[] = [];
const header = "# Made by scripts/make-country-files.ts from ats-scrapers (CC0) and career-ops (MIT).\n# system\tslug\tcountry it mostly hires in\temployer\n";
// Written only when more than half of the ads that name one country name this one.
function home(of: Employer): string {
  const total = [...of.single.values()].reduce((sum, n) => sum + n, 0);
  return [...of.single].find(([, n]) => n * 2 > total)?.[0] ?? "-";
}
const sorted = [...employers.values()].sort((a, b) => a.system.localeCompare(b.system) || a.slug.localeCompare(b.slug));

function write(file: string, chosen: Employer[]): void {
  if (!chosen.length) return;
  writeFileSync(join(out, `${file}.txt`), header + chosen.map((of) => `${of.system}\t${of.slug}\t${home(of)}\t${of.name}\n`).join(""));
  index.push(file);
}

// plyst ships no file for China.
for (const country of CODES.filter((code) => code !== "CN")) {
  write(`countries/${country}`, sorted.filter((of) => of.ads.has(country)));
  write(`remote/${country}`, sorted.filter((of) => of.remote.has(country)));
}
write("remote/anywhere", sorted.filter((of) => of.remote.has("anywhere")));
writeFileSync(join(out, "index.txt"), `${index.join("\n")}\n`);
writeFileSync(join(out, "places.txt"), `# City names and the one country each means, learnt from the ads of ats-scrapers (CC0).\n${[...cities].sort().map(([city, country]) => `${city}\t${country}\n`).join("")}`);
console.log(`${employers.size} employers, ${index.length} files, ${cities.size} cities`);
console.log(`US: ${sorted.filter((of) => of.ads.has("US")).length}, DE: ${sorted.filter((of) => of.ads.has("DE")).length}`);
