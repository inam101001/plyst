// Drives the built window's Find jobs page as a person would. Intent, from the ask for job sources:
// "plyst searches only where, and for what, the person chose", "plyst shows the employer's country", "nothing is chosen for them, and they
// can change it any time", it "follows single employers; takes a pasted link", "each source is named
// as it asks" and "a source that is down never stops the others"; and from the ask to show only the jobs
// that fit: a typed title finds its other names, which the person can remove, and a job needing a
// language they do not speak is hidden with its reason and one press to show it. Run `npm run build` first.
// PLYST_SHOTS names a folder to keep pictures of what each test saw.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import electron from "electron";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { CODES } from "../src/shared/countries.ts";
import { de } from "../src/shared/i18n/de.ts";
import { en } from "../src/shared/i18n/en.ts";
import { Store } from "../src/data/store.ts";
import { keep, profile as answered } from "./journey-app.ts";
import { answerFromRecordings, asked, type Sources } from "./recorded-window.ts";

/** A first start whose question about an AI is answered, in the given language. */
function profile(language: "en" | "de" = "en"): string {
  const folder = answered();
  keep(folder, { language });
  return folder;
}

/** Opens plyst with every request answered from the recorded feeds. */
async function open(folder = profile(), sources: Sources = {}): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await _electron.launch({ executablePath: electron as unknown as string, args: [".", `--user-data-dir=${folder}`] });
  await answerFromRecordings(app, sources);
  const page = await app.firstWindow();
  await page.locator('[data-act="find-jobs"]').click();
  await page.locator('[data-key="start"], [data-key="stop"]').first().waitFor();
  return { app, page };
}

const key = (page: Page, name: string) => page.locator(`[data-key="${name}"]`);
const results = (page: Page) => page.locator(".find .results li");

async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.PLYST_SHOTS;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  await page.screenshot({ path: join(folder, `${name}.png`) });
}

async function follow(page: Page, address: string): Promise<void> {
  // The page's own forms are the pasted link's and then the employers', in every language.
  const form = page.locator(".find > form").nth(1);
  await form.locator("input").fill(address);
  await form.locator("button").click();
}

async function chooseRemote(page: Page): Promise<void> {
  await key(page, "mode:remote").check();
  await key(page, "remoteFrom:pick:NL").check();
  await key(page, "home").selectOption("PT");
  await key(page, "anyTitle").check();
}

async function searchNow(page: Page): Promise<void> {
  await key(page, "start").click();
  await results(page).first().waitFor();
  await key(page, "start").waitFor();
}

test("a person who had chosen the whole world is asked to choose countries, and keeps what was found", async () => {
  const folder = profile();
  let { app, page } = await open(folder);
  try {
    await chooseRemote(page);
    await searchNow(page);
    await app.close();
    // What an earlier plyst saved for that choice.
    const store = Store.open(join(folder, "data", "plyst.db"), "journey");
    const [saved] = store.list("choice");
    store.set(saved!.id, { json: JSON.stringify({ ...JSON.parse(String(saved!.fields.json)), remoteFrom: "world" }) });
    store.close();

    ({ app, page } = await open(folder));
    await page.getByText(en["find.pickAgain"]).waitFor();
    assert.equal(await key(page, "start").isDisabled(), true);
    assert.equal(await results(page).count(), 0);
    await shot(page, "search-asked-to-choose");
    await key(page, "remoteFrom:pick:NL").check();
    await page.getByText(en["find.pickAgain"]).waitFor({ state: "hidden" });
    // Listed from what the search before had saved, without asking anyone.
    await results(page).first().waitFor();
    assert.deepEqual(await asked(app), []);
  } finally {
    await app.close();
  }
});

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
    // There is no choice of the whole world; every country is in the list.
    assert.equal(await page.locator(".find input[type=radio]").count(), 0);
    assert.equal(await page.locator('[data-key^="countries:pick:"]').count(), CODES.length);
    await key(page, "mode:remote").check();
    await shot(page, "search-countries");
    // Many are picked one after another: words and Enter, or a tick.
    const find = key(page, "countries:find");
    for (const words of ["germa", "nether", "ivoire"]) {
      await find.fill(words);
      await find.press("Enter");
      assert.equal(await find.inputValue(), "");
    }
    await find.fill("united");
    // Only the countries the words are in stay in the list.
    assert.equal(await page.locator('[data-key^="countries:pick:"]:visible').count(), 3);
    await key(page, "countries:pick:GB").check();
    await key(page, "countries:pick:US").check();
    await shot(page, "search-countries-picking");
    await find.fill("zzz");
    await page.locator(".find fieldset").filter({ has: find }).getByText(en["find.noCountry"]).waitFor();
    await find.fill("");
    const chips = page.locator('[data-key^="countries:"]:not([data-key^="countries:pick:"]):not([data-key="countries:find"])');
    await key(page, "countries:US").waitFor();
    assert.equal(await chips.count(), 5);
    await key(page, "countries:CI").click();
    await key(page, "countries:CI").waitFor({ state: "detached" });
    assert.equal(await key(page, "countries:pick:CI").isChecked(), false);
    await shot(page, "search-countries-chosen");
    // From the keyboard the list is one stop, and the arrows move within it.
    const focused = () => page.evaluate(() => (document.activeElement as HTMLElement).dataset.key);
    await find.focus();
    await page.keyboard.press("Tab");
    const first = await focused();
    assert.match(first!, /^countries:pick:/);
    await page.keyboard.press("ArrowDown");
    assert.match((await focused())!, /^countries:pick:/);
    assert.notEqual(await focused(), first);
    await page.keyboard.press("Tab");
    assert.equal(await focused(), "remoteFrom:find");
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
    await key(page, "remoteFrom:pick:GB").check();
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
    await key(page, "countries:pick:US").check();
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

// From the ask for followed employers whose lists name no place: their jobs are "listed and marked".
test("a followed employer's jobs that name no place are marked, and leave the list with the employer", async () => {
  const { app, page } = await open();
  try {
    await key(page, "mode:onSite").check();
    await key(page, "countries:pick:CN").check();
    await key(page, "countries:pick:US").check();
    await key(page, "anyTitle").check();
    await follow(page, "https://chery.zhiye.com/");
    await page.locator('[data-key^="unfollow:"]').waitFor();
    await searchNow(page);
    const engineer = results(page).filter({ hasText: "主管设备工程师" });
    await engineer.getByText(en["find.placeUnclear"]).waitFor();
    await engineer.scrollIntoViewIfNeeded();
    await shot(page, "search-place-unclear");
    await page.locator('[data-key^="unfollow:"]').click();
    await engineer.waitFor({ state: "detached" });
    await results(page).filter({ hasText: "Backend Software Engineer - Defense" }).waitFor();
  } finally {
    await app.close();
  }
});

test("with Germany chosen, stellenonline.de's ads are listed, credited to it in the person's language, and kept without their words", async () => {
  const folder = profile("de");
  const { app, page } = await open(folder);
  try {
    await key(page, "mode:onSite").check();
    await key(page, "countries:pick:DE").check();
    await key(page, "anyTitle").check();
    await searchNow(page);
    const hamburg = results(page).filter({ hasText: "Stilbruch Altona" });
    await hamburg.getByText(String(de["find.from.stellenonline"])).waitFor();
    await shot(page, "stellenonline-results");
    await hamburg.getByRole("button", { name: String(de["find.keepNamed"]).replace("{name}", "Elektriker (all genders) - Stilbruch Altona & Wandsbek") }).click();
    await hamburg.getByText(String(de["find.kept"])).waitFor();
    // Keeping the job asked nothing of the pages the site shuts.
    assert.deepEqual((await asked(app)).filter((url) => url.includes("stellenonline.de/") && !url.endsWith("/mcp")), []);
    await page.locator('[data-act="today"]').first().click();
    await page.locator(".scroll .nm", { hasText: "Stadtreinigung Hamburg" }).waitFor();
    await shot(page, "stellenonline-timeline");
  } finally {
    await app.close();
  }
});

test("a job that needs German is hidden from a person who barely speaks it, with its reason, and one press shows it", async () => {
  const { app, page } = await open();
  try {
    await key(page, "mode:onSite").check();
    await key(page, "countries:pick:DE").check();
    // The engineer's ad also offers to work from home.
    await key(page, "mode:remote").check();
    await key(page, "remoteFrom:pick:DE").check();
    await key(page, "anyTitle").check();
    await follow(page, "https://1komma5grad.jobs.personio.de");
    await page.locator('[data-key^="unfollow:"]').waitFor();
    await key(page, "start").click();
    const engineer = results(page).filter({ hasText: "Software Engineer - Device Connectivity" });
    const manager = results(page).filter({ hasText: "Warehouse Process" });
    await engineer.waitFor();
    await manager.waitFor();
    await key(page, "start").waitFor();
    // Both are listed, each labelled, while no language is given.
    await engineer.getByText("German not needed").waitFor();
    await engineer.getByText("German is a plus").waitFor();
    await manager.getByText("German is a must").waitFor();
    // The ad's sentence stands inside its row.
    const row = (await manager.boundingBox())!;
    const sentence = (await manager.getByText("The ad says").boundingBox())!;
    assert.ok(sentence.y >= row.y && sentence.y + sentence.height <= row.y + row.height, "the ad's sentence left its row");
    await shot(page, "languages-none-given");
    await key(page, "years").fill("3");
    await key(page, "years").press("Tab");
    await key(page, "years").fill("");
    await key(page, "years").press("Tab");

    for (const [code, level] of [["en", "5"], ["de", "2"]]) {
      await key(page, "language").selectOption(code!);
      await key(page, "level").selectOption(level!);
      await key(page, "addLanguage").click();
      await key(page, `spoken:${code}`).waitFor();
    }
    await manager.waitFor({ state: "hidden" });
    await engineer.waitFor();
    const reason = key(page, "show:language");
    assert.equal(await reason.innerText(), "1 needs more of a language than you speak");
    await shot(page, "languages-hidden");
    await reason.click();
    await manager.getByText("Needs more of a language than you speak").waitFor();
    assert.equal(await key(page, "years").inputValue(), "");
    await reason.click();
    await manager.waitFor({ state: "hidden" });
  } finally {
    await app.close();
  }
});

test("a typed title shows its other names, and a removed one stays removed", async () => {
  const { app, page } = await open();
  try {
    await key(page, "mode:onSite").check();
    await key(page, "countries:pick:DE").check();
    const title = page.locator(".find form").filter({ has: page.locator(`[data-key="entry:${en["find.titles"]}"]`) });
    await title.locator("input").fill("Warehouse Worker");
    await title.locator("button").click();
    await key(page, "names:Warehouse Worker").click();
    const german = key(page, "name:Warehouse Worker:Lagerarbeiter");
    await german.waitFor();
    await shot(page, "other-names");
    await german.click();
    await german.waitFor({ state: "hidden" });
    // Kept after plyst is opened again.
    await page.locator('[data-act="today"]').first().click();
    await page.locator('[data-act="find-jobs"]').click();
    await key(page, "name:Warehouse Worker:Lagerhelfer").waitFor();
    assert.equal(await german.count(), 0);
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
    // The approved wording plan: while a search runs, plyst says it is reading the ads.
    await page.getByText(en["find.reading"]).waitFor();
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

test("a found job is kept on the Timeline in one press, with its ad, and only once", async () => {
  const folder = profile();
  let { app, page } = await open(folder);
  const title = "Account Executive, Netherlands Public Sector";
  const found = () => results(page).filter({ hasText: title });
  try {
    await chooseRemote(page);
    await follow(page, "https://job-boards.greenhouse.io/gitlab");
    await page.locator('[data-key^="unfollow:"]').waitFor();
    await searchNow(page);
    await found().getByRole("button", { name: en["find.keepNamed"].replace("{name}", title) }).click();
    await found().getByText(en["find.kept"]).waitFor();
    await shot(page, "keep-kept");
    // A link to the same ad, pasted afterwards, is already there.
    await key(page, "entry:" + en["find.link"]).fill("https://job-boards.greenhouse.io/gitlab/jobs/8985068002");
    await page.keyboard.press("Enter");
    await page.locator(".find .kept").nth(1).waitFor();
    await page.locator('[data-act="today"]').first().click();
    await page.locator(".scroll .nm", { hasText: "GitLab" }).waitFor();
    await shot(page, "keep-timeline");

    // A link that could not be read asks for the rest, with the address filled in.
    await page.locator('[data-act="find-jobs"]').click();
    await key(page, "entry:" + en["find.link"]).fill("https://www.linkedin.com/jobs/view/4012345678");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: en["find.keep"], exact: true }).first().click();
    await page.locator('[data-act="f:company"]').waitFor();
    assert.equal(await page.locator('[data-act="f:link"]').inputValue(), "https://www.linkedin.com/jobs/view/4012345678");
    await shot(page, "keep-pasted-link");
  } finally {
    await app.close();
  }
  const store = Store.open(join(folder, "data", "plyst.db"), "journey");
  const jobs = store.list("job").map((one) => one.fields);
  store.close();
  assert.equal(jobs.length, 1);
  assert.deepEqual([jobs[0]!.company, jobs[0]!.title, jobs[0]!.link], ["GitLab", title, "https://job-boards.greenhouse.io/gitlab/jobs/8985068002"]);
  assert.ok(String(jobs[0]!.ad).length > 20, "the words of the ad are kept");
});
