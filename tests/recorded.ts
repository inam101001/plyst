// Stands in for the job sources: each answers what it really answered once (tests/fixtures), cut to
// a few ads and to the fields plyst reads.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Ask, Net, type Reply } from "../src/jobs/net.ts";

const FILES: [RegExp, string][] = [
  [/boards-api\.greenhouse\.io/, "greenhouse.json"],
  [/api(\.eu)?\.lever\.co/, "lever.json"],
  [/api\.ashbyhq\.com/, "ashby.json"],
  [/apply\.workable\.com/, "workable.json"],
  [/\.recruitee\.com/, "recruitee.json"],
  [/\.jobs\.personio\.de/, "personio.xml"],
  [/\.teamtailor\.com/, "teamtailor.rss"],
  [/api\.manatal\.com/, "manatal.json"],
  [/europa\.eu/, "eures.json"],
  [/himalayas\.app/, "himalayas.json"],
  [/teaching-vacancies/, "teaching-vacancies.json"],
  [/taiwanjobs/, "taiwanjobs.xml"],
  [/careers\.adnovum\.com/, "successfactors.xml"],
  [/jobs\.bell\.ca/, "phenom.html"],
  [/\.gupy\.io/, "gupy.html"],
  [/\.zohorecruit\./, "zoho.html"],
  [/\.bamboohr\.com/, "bamboohr.json"],
  [/\.breezy\.hr/, "breezy.json"],
  [/\.applytojob\.com/, "jazzhr.html"],
  [/\.pinpointhq\.com/, "pinpoint.json"],
  [/\.keka\.com/, "keka.json"],
  [/\.zhiye\.com/, "beisen.json"],
  [/www\.comeet\.com/, "comeet.html"],
  [/\.myworkdayjobs\.com/, "workday.json"],
  [/jobbank\.gc\.ca/, "jobbank.xml"],
  [/stellenonline\.de/, "stellenonline.txt"],
];

export const fixture = (file: string) => readFileSync(join(import.meta.dirname, "fixtures", file), "utf8");

/** What a Phenom site answers when its page asks for the whole list: here, the jobs of the recorded page. */
export const phenomList = (page: string) =>
  JSON.stringify({ refineSearch: JSON.parse(/phApp\.ddo = (\{[\s\S]*?\n?\});?\s*(?:phApp\.|<\/script>)/.exec(page)![1]!).eagerLoadRefineSearch });

export type Asked = { url: string; ask: Ask };

/** `answer` replaces what a source says, for a source that is down or no longer holds an ad. */
export function recorded(answer: (url: string, ask: Ask) => Partial<Reply> | undefined = () => undefined) {
  const asked: Asked[] = [];
  const net = new Net(async (url, ask) => {
    asked.push({ url, ask });
    const other = answer(url, ask);
    // No source here has a robots file unless a test gives it one.
    const file = url.endsWith("/robots.txt") ? undefined : FILES.find(([host]) => host.test(new URL(url).hostname))?.[1];
    const body = other?.body ?? (!file ? "" : url.endsWith("/widgets") ? phenomList(fixture(file)) : fixture(file));
    return { status: other?.status ?? (file || other ? 200 : 404), headers: other?.headers ?? {}, url: other?.url ?? url, body, data: other?.data, bytes: other?.data?.length ?? body.length };
  }, async () => {});
  return { net, asked };
}
