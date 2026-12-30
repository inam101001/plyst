// Intent (the ask for stellenonline.de): a person who chose Germany gets its jobs too, by one search
// for each job title, and for each of its other names (the ask that a typed title finds them), and no further pages; the jobs join the others without doubles, name the site and
// link to the ad; a job it no longer lists is not marked closed; plyst never reads its /job/ pages;
// and a changed answer or a refusal is named plainly without stopping the other sources.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Cache } from "../src/jobs/cache.ts";
import { CountryFiles } from "../src/jobs/files.ts";
import { jobFrom } from "../src/jobs/job.ts";
import { adText } from "../src/jobs/keep.ts";
import { readLink } from "../src/jobs/link.ts";
import { listed as judged } from "../src/jobs/list.ts";
import { BlockedError, type Reply } from "../src/jobs/net.ts";
import { search } from "../src/jobs/search.ts";
import { type Choice, NO_CHOICE } from "../src/shared/search.ts";
import { fixture, recorded } from "./recorded.ts";

const listed = (...args: Parameters<typeof judged>) => judged(...args).jobs;
const work = mkdtempSync(join(tmpdir(), "plyst-stellenonline-"));
const caches: Cache[] = [];
after(() => {
  for (const cache of caches) cache.close();
  rmSync(work, { recursive: true, force: true });
});
function newCache(): Cache {
  const cache = new Cache(join(work, `ads-${caches.length}.db`));
  caches.push(cache);
  return cache;
}
// The city names plyst ships, and no list of employers.
copyFileSync(join(import.meta.dirname, "..", "data", "places.txt"), join(work, "places.txt"));
const files = new CountryFiles(work);

const germany: Choice = { ...NO_CHOICE, onSite: true, countries: ["DE"], titles: ["Elektriker"] };
const SAVED = fixture("stellenonline.txt");
// The first ad of the saved answer.
const AD = "https://www.stellenonline.de/job/9d97e44c-275b-5fcd-9d19-d4de5051bf13?utm_source=mcp&utm_medium=public&utm_campaign=tool_search_jobs";

/** The saved answer with its ads changed. */
function answerWith(change: (jobs: { title?: string }[]) => object[]): string {
  const event = JSON.parse(SAVED.split("\n")[1]!.slice("data: ".length)) as { result: { content: { text: string }[] } };
  const content = event.result.content[0]!;
  const found = JSON.parse(content.text) as { jobs: { title?: string }[] };
  content.text = JSON.stringify({ ...found, jobs: change(found.jobs) });
  return `event: message\ndata: ${JSON.stringify(event)}\n\n`;
}

const answering = (reply: Partial<Reply>) => recorded((url) => (url.includes("stellenonline") ? reply : undefined));
const toSite = <T extends { url: string }>(asked: T[]) => asked.filter((one) => one.url.includes("stellenonline"));

test("each job title and other name is one search_jobs call for the newest 50, and no further page is asked", async () => {
  const { net, asked } = answering({ headers: { "mcp-session-id": "a-session" } });
  await search({ choice: { ...germany, titles: ["Elektriker", "Gleisbauer"] }, follows: [], net, files, cache: newCache() });

  const sent = toSite(asked).map((one) => ({ url: one.url, message: JSON.parse(one.ask.body!) as { method: string; params?: { name?: string; arguments?: object } }, session: one.ask.headers!["mcp-session-id"] }));
  assert.deepEqual([...new Set(sent.map((one) => one.url))], ["https://www.stellenonline.de/mcp"]);
  assert.deepEqual(sent.map((one) => [one.message.method, one.session]), [
    ["initialize", undefined], ["notifications/initialized", "a-session"], ...Array(6).fill(["tools/call", "a-session"]),
  ]);
  // The saved answer says there are 129 pages.
  // The typed titles first, then the other names of the first one; the second has none.
  const names = ["Elektriker", "Gleisbauer", "Elektroniker", "Electrician", "Elektroinstallateur", "Electrical Fitter"];
  assert.deepEqual(sent.slice(2).map((one) => [one.message.params!.name, one.message.params!.arguments]),
    names.map((q) => ["search_jobs", { q, sort: "date", rows: 50 }]));
});

test("the site is asked only for on-site jobs in Germany", async () => {
  const others: Choice[] = [
    { ...germany, countries: ["AT", "FR"] },
    { ...NO_CHOICE, remote: true, remoteFrom: ["DE"], anyTitle: true },
  ];
  for (const choice of others) {
    const { net, asked } = recorded();
    await search({ choice, follows: [], net, files, cache: newCache() });
    assert.deepEqual(toSite(asked), []);
  }
});

test("its jobs join the others once, name the site, link to the ad and stay open when no longer listed", async () => {
  const cache = newCache();
  await search({ choice: germany, follows: [], net: recorded().net, files, cache });
  // The first ad as EURES would carry it, with the words of the ad behind its own address.
  const eures = "https://europa.eu/eures/portal/jv-se/jv-details/eures-1";
  cache.save("eures|a-question-not-asked-again", [jobFrom({ id: "eures-1", title: "Elektroniker / Elektriker (m/w/d)", company: "Sachsenmilch Leppersdorf GmbH", url: eures, places: ["DE"], countries: ["DE"] }, "eures", "", null, new Map())]);

  const later = answering({ body: answerWith((jobs) => jobs.slice(0, 1)) });
  await search({ choice: germany, follows: [], net: later.net, files, cache });

  const jobs = listed(cache.all(), germany).filter((job) => job.credits.some((credit) => credit.name === "stellenonline.de"));
  // Neukloster and Alfhausen are not among the towns plyst knows; the ads are still in Germany.
  assert.deepEqual(jobs.map((job) => [job.place, job.closed, job.placeUnclear]).sort(), [
    ["Alfhausen", false, false], ["DE", false, false], ["Hamburg", false, false], ["Neukloster", false, false],
  ]);
  // The ad in Radeberg is shown as EURES carries it.
  const both = jobs.find((job) => job.place === "DE")!;
  assert.equal(both.url, eures);
  assert.deepEqual(both.credits.map((credit) => [credit.name, credit.link]), [["EURES", "https://europa.eu/eures"], ["stellenonline.de", AD]]);
});

test("a changed or broken answer is named, and the other sources are still read", async () => {
  const broken = [
    "<html>Wartung</html>",
    `data: ${JSON.stringify({ jsonrpc: "2.0", id: 2, result: { isError: true, content: [{ type: "text", text: "Error calling tool" }] } })}\n`,
    answerWith((jobs) => jobs.map(({ title, ...rest }) => ({ ...rest, name: title }))),
  ];
  for (const body of broken) {
    const cache = newCache();
    const report = await search({ choice: { ...germany, anyTitle: true }, follows: [], net: answering({ body }).net, files, cache });
    assert.deepEqual(report.failures.map((failure) => [failure.source, failure.message]), [["stellenonline.de", "sent an answer plyst cannot read"]]);
    assert.deepEqual([...new Set(cache.all().map((job) => job.source))], ["eures"]);
  }
});

test("a refusal ends the asking at once", async () => {
  const { net, asked } = answering({ status: 429, body: "", headers: { "retry-after": "1" } });
  const report = await search({ choice: germany, follows: [], net, files, cache: newCache() });
  assert.equal(toSite(asked).length, 1);
  assert.deepEqual(report.failures.map((failure) => [failure.source, failure.message]), [["stellenonline.de", "answered 429"]]);
});

test("the pages its robots file shuts are never read, neither to keep a job nor for a pasted link", async () => {
  const { net, asked } = recorded();
  assert.equal(await adText(net, { url: AD, origin: "stellenonline|Elektriker", id: "9d97e44c-275b-5fcd-9d19-d4de5051bf13" }), "");
  assert.equal((await readLink(net, AD)).unread, true);
  await assert.rejects(net.get("https://stellenonline.de/api/jobs"), BlockedError);
  assert.deepEqual(asked, []);
});

// Intent (the page's "plyst searches these names too"): a name the person added is asked, whatever the
// title's own names are.
test("an added name is the first other name asked, also for a title with many", async () => {
  const { net, asked } = answering({ headers: { "mcp-session-id": "a-session" } });
  const choice = { ...germany, titles: ["Warehouse Worker"], names: { "Warehouse Worker": { add: ["Regalbefüller"], drop: [] } } };
  await search({ choice, follows: [], net, files, cache: newCache() });
  const queries = toSite(asked).flatMap((one) => {
    const q = (JSON.parse(String(one.ask.body ?? "{}")) as { params?: { arguments?: { q?: string } } }).params?.arguments?.q;
    return q ? [q] : [];
  });
  assert.deepEqual(queries.slice(0, 2), ["Warehouse Worker", "Regalbefüller"]);
});
