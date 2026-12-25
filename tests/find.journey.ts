// Drives the built window's Find jobs page as a person would. Intent, from the ask for job sources:
// "plyst searches only where, and for what, the person chose", "plyst shows the employer's country", "nothing is chosen for them, and they
// can change it any time", it "follows single employers; takes a pasted link", "each source is named
// as it asks" and "a source that is down never stops the others". Run `npm run build` first.
// PLYST_SHOTS names a folder to keep pictures of what each test saw.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import electron from "electron";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { en } from "../src/shared/i18n/en.ts";
import { keep, profile as answered } from "./journey-app.ts";
import { fixture } from "./recorded.ts";

/** A first start whose question about an AI is answered, in the given language. */
function profile(language: "en" | "de" = "en"): string {
  const folder = answered();
  keep(folder, { language });
  return folder;
}

// What the sources really answered once. The repository lists one employer, for on-site jobs in the
// United States, by its line in data/countries/US.txt; remote searches ask only the followed ones and
// the public services.
const ANSWERS: [string, string][] = [
  ["raw.githubusercontent.com/inam101001/plyst/main/data/index.txt", "countries/US\n"],
  ["raw.githubusercontent.com/inam101001/plyst/main/data/countries/US.txt", "lever\tpalantir\tUS\tPalantir Technologies\n"],
  ["api.lever.co/v0/postings/palantir", fixture("lever.json")],
  ["boards-api.greenhouse.io/v1/boards/gitlab/", fixture("greenhouse.json")],
  ["jobs.personio.de/xml", fixture("personio.xml")],
  ["himalayas.app", fixture("himalayas.json")],
];

/** How sources answer: `down` with 503, `busy` asking to be left for ten minutes, `slow` after two seconds. */
type Sources = { down?: string[]; busy?: string[]; slow?: string[] };

/** Opens plyst with every request answered from the recorded feeds. */
async function open(folder = profile(), sources: Sources = {}): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await _electron.launch({ executablePath: electron as unknown as string, args: [".", `--user-data-dir=${folder}`] });
  await app.evaluate((_electron, { answers, down, busy, slow }) => {
    const load = process.getBuiltinModule;
    const { EventEmitter } = load("node:events");
    const { Readable } = load("node:stream");
    const asked: string[] = [];
    Object.assign(globalThis, { asked });
    Object.assign(load("node:https"), {
      request: (address: string, _options: unknown, answer: (reply: unknown) => void) => {
        asked.push(address);
        const body = answers.find(([part]) => address.includes(part))?.[1];
        const is = (parts: string[]) => parts.some((part) => address.includes(part));
        const status = is(down) ? 503 : is(busy) ? 429 : body === undefined ? 404 : 200;
        const headers = status === 429 ? { "retry-after": "600" } : {};
        const reply = () => answer(Object.assign(Readable.from([Buffer.from((status === 200 && body) || "")]), { statusCode: status, headers }));
        return Object.assign(new EventEmitter(), { end: () => setTimeout(reply, is(slow) ? 2_000 : 0) });
      },
    });
    load("node:module").syncBuiltinESMExports();
  }, { answers: ANSWERS, down: [], busy: [], slow: [], ...sources });
  const page = await app.firstWindow();
  await page.locator('[data-act="find-jobs"]').click();
  await page.locator('[data-key="start"], [data-key="stop"]').first().waitFor();
  return { app, page };
}

const key = (page: Page, name: string) => page.locator(`[data-key="${name}"]`);
const asked = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked);
const results = (page: Page) => page.locator(".find .results li");

async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.PLYST_SHOTS;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  await page.screenshot({ path: join(folder, `${name}.png`) });
}

async function follow(page: Page, address: string): Promise<void> {
  const form = page.locator(".find form").nth(2);
  await form.locator("input").fill(address);
  await form.locator("button").click();
}

async function chooseRemote(page: Page): Promise<void> {
  await key(page, "mode:remote").check();
  await key(page, "remoteFrom:some").check();
  await key(page, "remoteFrom:add").selectOption("NL");
  await key(page, "home").selectOption("PT");
  await key(page, "anyTitle").check();
}

async function searchNow(page: Page): Promise<void> {
  await key(page, "start").click();
  await results(page).first().waitFor();
  await key(page, "start").waitFor();
}

test("nothing is ticked and nothing is asked until the person has chosen", async () => {
  const { app, page } = await open();
  try {
    assert.equal(await page.locator(".find input:checked").count(), 0);
    assert.equal(await key(page, "start").isDisabled(), true);
    await key(page, "mode:onSite").check();
    await key(page, "anyTitle").check();
    // A kind of work and a title, but no country yet.
    await page.getByText(en["find.need.countries"]).waitFor();
    assert.equal(await key(page, "start").isDisabled(), true);
    assert.deepEqual(await asked(app), []);
    await shot(page, "search-nothing-chosen");
    const cost = page.getByText(en["find.worldCost"]);
    assert.equal(await cost.filter({ visible: true }).count(), 0);
    await key(page, "countries:world").check();
    await cost.filter({ visible: true }).waitFor();
    await key(page, "mode:remote").check();
    await key(page, "remoteFrom:world").check();
    assert.equal(await cost.filter({ visible: true }).count(), 1);
    await shot(page, "search-world-cost");
  } finally {
    await app.close();
  }
});

test("a choice shows the jobs that fit it, names their source, and is still there the next time", async () => {
  const folder = profile();
  let { app, page } = await open(folder);
  try {
    await chooseRemote(page);
    await follow(page, "https://job-boards.greenhouse.io/gitlab");
    await page.locator('[data-key^="unfollow:"]').waitFor();
    await searchNow(page);
    const netherlands = () => results(page).filter({ hasText: "Account Executive, Netherlands Public Sector" });
    await netherlands().getByText(en["find.notFromHome"].replace("{country}", "Portugal")).waitFor();
    await netherlands().getByText(en["find.ownPage"].replace("{name}", "Greenhouse")).waitFor();
    assert.equal(await results(page).filter({ hasText: "Remote, United Kingdom" }).count(), 0);
    await page.getByText("Remote jobs from Himalayas.").first().waitFor();
    await shot(page, "search-results");
    await app.close();

    ({ app, page } = await open(folder));
    assert.equal(await key(page, "mode:remote").isChecked(), true);
    await key(page, "remoteFrom:NL").waitFor();
    await netherlands().waitFor();
    // Changed to another country, the ad for the Netherlands alone is no longer listed.
    await key(page, "remoteFrom:add").selectOption("GB");
    await key(page, "remoteFrom:NL").click();
    await netherlands().waitFor({ state: "detached" });
    await searchNow(page);
    await results(page).filter({ hasText: "Remote, United Kingdom" }).first().waitFor();
    assert.equal(await netherlands().count(), 0);
  } finally {
    await app.close();
  }
});

test("an ad from a country's own employers says where the employer hires", async () => {
  const { app, page } = await open();
  try {
    await key(page, "mode:hybrid").check();
    await key(page, "countries:some").check();
    await key(page, "countries:add").selectOption("US");
    await key(page, "anyTitle").check();
    await searchNow(page);
    const york = results(page).filter({ hasText: "Backend Software Engineer - Application Development" });
    await york.getByText(en["find.employerIn"].replace("{country}", "United States")).waitFor();
    // Employers leave ads open for years: the recorded Lever answer holds this one from March 2024.
    assert.match(await york.innerText(), /Posted [^\n]*2024/);
    await shot(page, "search-employer-country");
  } finally {
    await app.close();
  }
});

test("a source that is down is named and the others are still shown", async () => {
  const { app, page } = await open(profile("de"), { down: ["himalayas.app"] });
  try {
    await chooseRemote(page);
    await follow(page, "https://job-boards.greenhouse.io/gitlab");
    await page.locator('[data-key^="unfollow:"]').waitFor();
    await searchNow(page);
    await page.locator(".find details summary").click();
    assert.match(await page.locator(".find details li").innerText(), /^Himalayas: antwortete mit 503 /);
    // The list of what was not read is drawn anew by the next search, and stays open.
    await searchNow(page);
    await page.locator(".find details li").waitFor({ timeout: 10_000 });
    await results(page).filter({ hasText: "Account Executive, Netherlands Public Sector" }).waitFor();
    await shot(page, "search-source-down");
  } finally {
    await app.close();
  }
});

test("a pasted link is read from the employer's feed, and one to LinkedIn is kept without asking it", async () => {
  const { app, page } = await open();
  try {
    const box = key(page, "entry:" + en["find.link"]);
    await box.fill("https://job-boards.greenhouse.io/gitlab/jobs/8985068002");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Account Executive, Netherlands Public Sector", exact: true }).waitFor();
    await box.fill("https://www.linkedin.com/jobs/view/4012345678");
    await page.keyboard.press("Enter");
    await page.getByText(en["find.unreadLink"]).waitFor();
    assert.deepEqual((await asked(app)).filter((url) => url.includes("linkedin")), []);
    await follow(page, "https://example.com/careers");
    await page.getByRole("alert").getByText(en["find.problem.notEmployer"]).waitFor();
    await shot(page, "search-links");
  } finally {
    await app.close();
  }
});

test("Stop ends a search that is waiting on a source, and does not call that source down", async () => {
  const { app, page } = await open(profile(), { busy: ["himalayas.app"] });
  try {
    await chooseRemote(page);
    await key(page, "start").click();
    await key(page, "stop").click();
    // The source asked for ten minutes; waiting them out would end this test by its time limit.
    await page.getByText(en["find.stoppedPerson"]).waitFor({ timeout: 10_000 });
    assert.equal(await page.locator(".find details").count(), 0);
  } finally {
    await app.close();
  }
});

test("a link that took long to read is shown although something else was ticked meanwhile", async () => {
  const { app, page } = await open(profile(), { slow: ["boards-api.greenhouse.io"] });
  try {
    const box = key(page, "entry:" + en["find.link"]);
    await box.fill("https://job-boards.greenhouse.io/gitlab/jobs/8985068002");
    await page.keyboard.press("Enter");
    await key(page, "mode:onSite").check();
    await page.getByRole("button", { name: "Account Executive, Netherlands Public Sector", exact: true }).waitFor({ timeout: 10_000 });
  } finally {
    await app.close();
  }
});

test("an ad that names many places shows the first of them and the rest at a press", async () => {
  const { app, page } = await open();
  try {
    await chooseRemote(page);
    await searchNow(page);
    // Himalayas really names 34 countries on this one.
    const ad = results(page).filter({ hasText: "Infrastructure Security Engineer" });
    await ad.getByText("Austria; Belgium; Bulgaria; Canada", { exact: true }).waitFor();
    assert.equal(await ad.getByText("United Kingdom").isVisible(), false);
    // The app's promise for every press: an answer that comes while it is held is drawn after it.
    await ad.getByText(en["find.morePlaces"].other.replace("{n}", "30")).hover();
    await page.mouse.down();
    await key(page, "home").selectOption("BR");
    // Answered after the change of home, so that change's answer has reached the page by then.
    await page.evaluate(() => (window as unknown as { plystHost: { find: (action: string) => Promise<unknown> } }).plystHost.find("view"));
    await page.mouse.up();
    await ad.getByText(en["find.notFromHome"].replace("{country}", "Brazil")).waitFor();
    await ad.getByText("United Kingdom").waitFor();
    // What was opened stays open when the list is drawn anew.
    await key(page, "home").selectOption("");
    await ad.getByText(en["find.notFromHome"].replace("{country}", "Brazil")).waitFor({ state: "detached" });
    assert.equal(await ad.getByText("United Kingdom").isVisible(), true);
    await shot(page, "search-many-places");
  } finally {
    await app.close();
  }
});
