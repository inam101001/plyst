// How well the rules choose among the ads rated by hand: run it after changing them.
// `node scripts/measure-matching.ts <cache.json>` fetches each rated ad's words once and keeps them in the
// cache file, which holds ad texts and so stays outside the repository. It fails when the four people with
// little or no German see fewer than 81 fitting ads in 100, or more than 1 good ad in 10 is hidden.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { judge, type Person } from "../src/jobs/judge.ts";
import { adText } from "../src/jobs/keep.ts";
import { jobFrom } from "../src/jobs/job.ts";
import { Net } from "../src/jobs/net.ts";
import { readAd } from "../src/jobs/read.ts";
import { allowed } from "../src/jobs/robots.ts";
import { plainText } from "../src/jobs/xml.ts";
import { NO_CHOICE } from "../src/shared/search.ts";
import { titleMatcher } from "../src/shared/titles.ts";

type Rated = { person: string; fits: boolean; title: string; url: string };
type Who = { typed: string; languages: [string, number][]; years: number };

const { people, ads } = JSON.parse(readFileSync(join(import.meta.dirname, "..", "tests", "rated-ads.json"), "utf8")) as { people: Record<string, Who>; ads: Rated[] };
const LITTLE_GERMAN = ["data", "dev", "mkt", "wh"];
const cache = process.argv[2];
if (!cache) throw new Error("Name a file outside the repository to keep the ads' words in.");
const texts: Record<string, string> = existsSync(cache) ? (JSON.parse(readFileSync(cache, "utf8")) as Record<string, string>) : {};

/** The words as plyst reads them; an employer's page it cannot tell by its address is read as a page. */
async function words(net: Net, url: string): Promise<string> {
  const known = await adText(net, { url });
  if (known.length > 200) return known;
  try {
    const reply = await allowed(net, url);
    if (reply.status !== 200) return "";
    const html = reply.body.replace(/<(script(?![^>]*ld\+json)|style|nav|header|footer)\b[\s\S]*?<\/\1>/gi, " ");
    const posting = /"description"\s*:\s*("(?:[^"\\]|\\.){300,}")/.exec(html)?.[1];
    const text = plainText(posting ? (JSON.parse(posting) as string) : html.replace(/<script\b[\s\S]*?<\/script>/gi, " "));
    return text.length > 600 ? text.slice(0, 20_000) : "";
  } catch {
    return "";
  }
}

const net = new Net();
const missing = [...new Set(ads.map((ad) => ad.url))].filter((url) => !(url in texts));
await Promise.all([...Map.groupBy(missing, (url) => new URL(url).host.split(".").slice(-2).join(".")).values()].map(async (urls) => {
  for (const url of urls) {
    texts[url] = await words(net, url);
    writeFileSync(cache, JSON.stringify(texts));
  }
}));

const total = { shown: 0, fit: 0, hidden: 0 };
for (const [name, who] of Object.entries(people)) {
  const person: Person = { languages: who.languages.map(([code, level]) => ({ code, level })), years: who.years };
  const choice = { ...NO_CHOICE, onSite: true, countries: ["DE"], titles: [who.typed] };
  const matches = titleMatcher({ titles: [who.typed], languages: ["de"] });
  const count = { ads: 0, good: 0, shown: 0, fit: 0, hidden: 0, unread: 0 };
  for (const ad of ads.filter((one) => one.person === name)) {
    count.ads++;
    count.good += Number(ad.fits);
    const text = texts[ad.url] ?? "";
    // Without its words nothing can be said about what an ad asks, so it is counted apart.
    if (text.length <= 200) {
      count.unread++;
      continue;
    }
    if (!matches(ad.title)) continue;
    const job = jobFrom({ id: ad.url, title: ad.title, url: ad.url, places: [], countries: ["DE"] }, "rated", "", null, new Map());
    const { hidden } = judge({ ...job, reading: readAd(ad.title, text, ["DE"]) }, person, choice);
    if (hidden) count.hidden += Number(ad.fits);
    else {
      count.shown++;
      count.fit += Number(ad.fits);
    }
  }
  console.log(name, JSON.stringify(count));
  if (LITTLE_GERMAN.includes(name)) for (const part of Object.keys(total) as (keyof typeof total)[]) total[part] += count[part];
}
const fit = total.fit / total.shown;
const lost = total.hidden / (total.hidden + total.fit);
console.log(`Little or no German: ${(fit * 100).toFixed(1)} of 100 shown ads fit; ${(lost * 100).toFixed(1)} of 100 good ads are hidden.`);
if (fit < 0.81 || lost > 0.1) process.exitCode = 1;
