// Drives the built window's Search page as a person would. Intent, from the ask for job sources:
// "plyst searches only where, and for what, the person chose", "plyst shows the employer's country", "nothing is chosen for them, and they
// can change it any time", it "follows single employers; takes a pasted link", "each source is named
// as it asks" and "a source that is down never stops the others". Run `npm run build` first.
// PLYST_SHOTS names a folder to keep pictures of what each test saw.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import electron from "electron";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { en } from "../src/shared/i18n/en.ts";
import { Store } from "../src/data/store.ts";
import { fixture } from "./recorded.ts";

const folders: string[] = [];
after(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true, maxRetries: 5 })));

function profile(): string {
  const folder = mkdtempSync(join(tmpdir(), "plyst-search-"));
  folders.push(folder);
  mkdirSync(join(folder, "data"), { recursive: true });
  const store = Store.open(join(folder, "data", "plyst.db"), "journey");
  store.saveSettings({ language: "en" });
  store.close();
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

/** Opens plyst with every request answered from the recorded feeds; `down` answer 503 instead. */
async function open(folder = profile(), down: string[] = []): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await _electron.launch({ executablePath: electron as unknown as string, args: [".", `--user-data-dir=${folder}`] });
  await app.evaluate((_electron, [answers, broken]) => {
    const load = process.getBuiltinModule;
    const { EventEmitter } = load("node:events");
    const { Readable } = load("node:stream");
    const asked: string[] = [];
    Object.assign(globalThis, { asked });
    Object.assign(load("node:https"), {
      request: (address: string, _options: unknown, answer: (reply: unknown) => void) => {
        asked.push(address);
        const body = answers!.find(([part]) => address.includes(part!))?.[1];
        const status = broken!.some((part) => address.includes(part)) ? 503 : body === undefined ? 404 : 200;
        return Object.assign(new EventEmitter(), {
          end: () => setImmediate(() => answer(Object.assign(Readable.from([Buffer.from((status === 200 && body) || "")]), { statusCode: status, headers: {} }))),
        });
      },
    });
    load("node:module").syncBuiltinESMExports();
  }, [ANSWERS, down] as const);
  const page = await app.firstWindow();
  await page.locator('[data-act="search"]').click();
  await key(page, "start").waitFor();
  return { app, page };
}

const key = (page: Page, name: string) => page.locator(`[data-key="${name}"]`);
const asked = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked);
const results = (page: Page) => page.locator(".search .results li");

async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.PLYST_SHOTS;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  await page.screenshot({ path: join(folder, `${name}.png`) });
}

async function follow(page: Page, address: string): Promise<void> {
  const form = page.locator(".search form").nth(2);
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
    assert.equal(await page.locator(".search input:checked").count(), 0);
    assert.equal(await key(page, "start").isDisabled(), true);
    await key(page, "mode:onSite").check();
    await key(page, "anyTitle").check();
    // A kind of work and a title, but no country yet.
    await page.getByText(en["search.need.countries"]).waitFor();
    assert.equal(await key(page, "start").isDisabled(), true);
    assert.deepEqual(await asked(app), []);
    await shot(page, "search-nothing-chosen");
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
    await netherlands().getByText(en["search.notFromHome"].replace("{country}", "Portugal")).waitFor();
    await netherlands().getByText(en["search.ownPage"].replace("{name}", "Greenhouse")).waitFor();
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
    await york.getByText(en["search.employerIn"].replace("{country}", "United States")).waitFor();
    await shot(page, "search-employer-country");
  } finally {
    await app.close();
  }
});

test("a source that is down is named and the others are still shown", async () => {
  const { app, page } = await open(profile(), ["himalayas.app"]);
  try {
    await chooseRemote(page);
    await follow(page, "https://job-boards.greenhouse.io/gitlab");
    await page.locator('[data-key^="unfollow:"]').waitFor();
    await searchNow(page);
    await page.locator(".search details summary").click();
    assert.match(await page.locator(".search details li").innerText(), /^Himalayas: /);
    await results(page).filter({ hasText: "Account Executive, Netherlands Public Sector" }).waitFor();
    await shot(page, "search-source-down");
  } finally {
    await app.close();
  }
});

test("a pasted link is read from the employer's feed, and one to LinkedIn is kept without asking it", async () => {
  const { app, page } = await open();
  try {
    // The bar's button leads to the box.
    await page.locator('[data-act="today"]').click();
    await page.locator('[data-act="add"]').click();
    const box = key(page, "entry:" + en["search.link"]);
    await box.fill("https://job-boards.greenhouse.io/gitlab/jobs/8985068002");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Account Executive, Netherlands Public Sector", exact: true }).waitFor();
    await box.fill("https://www.linkedin.com/jobs/view/4012345678");
    await page.keyboard.press("Enter");
    await page.getByText(en["search.unreadLink"]).waitFor();
    assert.deepEqual((await asked(app)).filter((url) => url.includes("linkedin")), []);
    await follow(page, "https://example.com/careers");
    await page.getByRole("alert").getByText(en["search.problem.notEmployer"]).waitFor();
    await shot(page, "search-links");
  } finally {
    await app.close();
  }
});
