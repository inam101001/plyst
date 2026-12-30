// The first start in the built window, without an AI. Intent, from the ask for it: "A new person is
// ready in a few minutes: pick an AI or none, add a CV, confirm the facts, and choose where and what
// plyst searches", "nothing enters the profile without the person's yes", "closing the app at any step
// continues there next time", "the whole path works without an AI", "the first useful screen comes
// without filling in everything" and "Nothing is ticked in advance"; and on the search, "selecting
// multiple countries would be good enough", so the whole world is not offered. Run `npm run build`
// first. PLYST_SHOTS names a folder to keep pictures of what each step showed.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import electron from "electron";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { Store } from "../src/data/store.ts";
import { en } from "../src/shared/i18n/en.ts";
import { faults, folders, keep, nobody, profile as answered, resize, shot, started } from "./journey-app.ts";
import { answerFromRecordings, asked } from "./recorded-window.ts";

const say = (key: keyof typeof en, values: Record<string, string> = {}) =>
  (en[key] as string).replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
const folder = (start: string) => {
  const made = mkdtempSync(join(tmpdir(), start));
  folders.push(made);
  return made;
};

/** An app whose user has none of the companies' programs, and whose file dialog picks `file`. */
async function open(profile: string, file: string): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await _electron.launch({
    executablePath: electron as unknown as string,
    args: [".", `--user-data-dir=${profile}`],
    env: nobody(),
  });
  const page = await started(app, () => app.firstWindow());
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, file);
  await page.emulateMedia({ colorScheme: "dark" });
  return { app, page };
}

/** The saved facts, read from the data file of a closed plyst. */
function saved(profile: string): string[] {
  const store = Store.open(join(profile, "data", "plyst.db"), "journey");
  const facts = store.list("fact").map((record) => `${record.fields.type}: ${record.fields.name} (${record.fields.source})`);
  store.close();
  return facts.sort();
}

test("a first start without an AI: each step is kept, only a yes saves, and the choice starts empty", { timeout: 180_000 }, async () => {
  const profile = folder("plyst-first-");
  keep(profile, { language: "en" });
  const file = join(import.meta.dirname, "fixtures", "cv", "linkedin.zip");
  let { app, page } = await open(profile, file);
  const heading = (key: keyof typeof en) => page.getByRole("heading", { name: say(key), exact: true });
  const press = (name: string) => page.getByRole("button", { name, exact: true }).first().click();
  const fact = (words: string) => page.locator("li[data-fact]").filter({ hasText: words }).first();
  const again = async () => {
    await app.close();
    ({ app, page } = await open(profile, file));
  };
  try {
    await heading("setup.title").waitFor();
    await shot(page, "step-1-ai");
    await press(say("setup.none"));

    await heading("profile.cvTitle").waitFor();
    assert.equal(await page.getByRole("button", { name: say("profile.chooseCv") }).count(), 0);
    await page.getByText(say("profile.cvNeedsAi")).waitFor();
    await shot(page, "step-2-cv");
    await again();

    await heading("profile.cvTitle").waitFor();
    // Opened again at a later step, the AI step still says how each AI stands.
    await press(say("setup.back"));
    await page.getByRole("region", { name: "Claude", exact: true }).getByText(say("setup.missing", { program: "Claude Code" })).waitFor();
    await press(say("profile.continue"));
    await press(say("profile.chooseLinkedin"));
    await heading("profile.factsTitle").waitFor();
    await shot(page, "step-3-facts");
    await app.close();
    assert.deepEqual(saved(profile), []);
    ({ app, page } = await open(profile, file));

    await heading("profile.factsTitle").waitFor();
    await fact("Maya Okafor").getByRole("button", { name: say("profile.yes"), exact: true }).click();
    await fact("Backend developer at Northgate").getByRole("button", { name: say("profile.no"), exact: true }).click();
    await fact("Senior Backend Developer").getByRole("button", { name: say("profile.change"), exact: true }).click();
    await page.locator('[data-form="p:edit"]').getByLabel(say("part.title.job")).fill("Lead Developer");
    await press(say("profile.saveFact"));
    // A form that names no fact says so and keeps what was typed.
    const adding = page.locator('[data-form="p:add"]');
    await adding.getByLabel(say("part.place")).fill("Leeds");
    await adding.getByRole("button").click();
    await adding.getByRole("alert").getByText(say("profile.fillEither", { first: say("part.title.job"), second: say("part.organisation.job") })).waitFor();
    assert.equal(await adding.getByLabel(say("part.place")).inputValue(), "Leeds");
    await press(say("profile.yesAll", { n: "3" }));
    await page.getByLabel(say("profile.kind")).selectOption("phone");
    await page.locator('[data-form="p:add"]').getByLabel(say("fact.phone")).fill("+44 20 7946 0958");
    await page.locator('[data-form="p:add"] button').click();
    await fact("+44 20 7946 0958").getByRole("button", { name: say("profile.remove"), exact: true }).waitFor();
    assert.deepEqual(await faults(page), []);
    await press(say("profile.continue"));

    await heading("profile.searchTitle").waitFor();
    assert.equal(await page.getByRole("checkbox", { checked: true }).count(), 0);
    await shot(page, "step-4-search-empty");
    await page.getByRole("checkbox", { name: say("find.onSite") }).check();
    await page.getByRole("checkbox", { name: "Germany", exact: true }).check();
    await page.getByRole("combobox", { name: say("profile.permitIn", { country: "Germany" }) }).selectOption("no");
    await page.locator('[data-form="p:language"]').getByLabel(say("fact.language")).fill("German");
    await page.locator('[data-form="p:language"]').getByLabel(say("part.level")).fill("B1");
    await page.locator('[data-form="p:language"] button').click();
    await fact("German").waitFor();
    await shot(page, "step-4-search");
    assert.deepEqual(await faults(page), []);
    await resize(app, page, 480, 620);
    await shot(page, "step-4-search-small");
    assert.deepEqual(await faults(page), []);
    await again();

    await heading("profile.searchTitle").waitFor();
    await page.getByRole("button", { name: say("find.remove", { name: "Germany" }) }).waitFor();
    assert.ok(await page.getByRole("checkbox", { name: say("find.onSite") }).isChecked());
    // No job title yet: plyst opens all the same, and searches nothing.
    assert.equal(await page.getByText(say("profile.finishSearches")).count(), 0);
    await press(say("profile.finish"));
    await page.locator('[data-act="view:dash"][aria-pressed="true"]').waitFor();
    await again();

    await page.locator(".toggle").waitFor();
    assert.equal(await heading("setup.title").count() + await heading("profile.searchTitle").count(), 0);
    await press(say("top.settings"));
    await page.getByRole("navigation", { name: say("settings.title") }).getByRole("button", { name: say("settings.profile") }).click();
    await fact("Lead Developer").waitFor();
    await shot(page, "settings-profile");
    assert.deepEqual(await faults(page), []);
  } finally {
    await app.close();
  }
  assert.deepEqual(saved(profile), [
    "job: Lead Developer, Northgate Analytics (linkedin)",
    "language: German (hand)",
    "name: Maya Okafor (linkedin)",
    "permit: Needs a visa or sponsorship to work in Germany (hand)",
    "phone: +44 20 7946 0958 (hand)",
    "skill: Go (linkedin)",
    "skill: Kubernetes (linkedin)",
    "skill: PostgreSQL (linkedin)",
  ]);
});

// The ask: "choose where and what plyst searches". Finishing a complete choice starts that search, so it says so first.
test("with nothing left to choose, finishing says that it searches, and searches", { timeout: 120_000 }, async () => {
  const profile = folder("plyst-finish-");
  keep(profile, { language: "en" });
  const { app, page } = await open(profile, "");
  const press = (name: string) => page.getByRole("button", { name, exact: true }).first().click();
  try {
    await answerFromRecordings(app);
    await press(say("setup.none"));
    await press(say("profile.skip"));
    await page.getByRole("checkbox", { name: say("find.onSite") }).check();
    await page.getByRole("checkbox", { name: "United States", exact: true }).check();
    assert.equal(await page.getByText(say("profile.finishSearches")).count(), 0);
    await page.getByRole("checkbox", { name: say("find.anyTitle") }).check();
    await page.getByText(say("profile.finishSearches")).waitFor();
    await shot(page, "step-4-search-ready");
    assert.deepEqual(await asked(app), []);
    await press(say("profile.finish"));
    await page.locator(".find .results li").first().waitFor();
    assert.ok((await asked(app)).length > 0);
  } finally {
    await app.close();
  }
});

// From the ask, "closing the app at any step continues there next time": a kept step that cannot be read is
// left as it is, and the Profile page says why it shows nothing. The approved wording plan: it says so in the
// chosen language, "with the computer's words under 'Details for getting help'".
test("a profile that cannot be read says so in Settings", { timeout: 90_000 }, async () => {
  const profile = answered();
  // A folder in the file's place is a read that fails with the file there.
  mkdirSync(join(profile, "profile.json"));
  const { app, page } = await open(profile, "");
  try {
    await page.getByRole("button", { name: say("top.settings"), exact: true }).click();
    await page.getByRole("navigation", { name: say("settings.title") }).getByRole("button", { name: say("settings.profile") }).click();
    await page.getByRole("heading", { name: say("settings.profile"), exact: true }).waitFor();
    await page.getByText(say("error.profile")).waitFor();
    const computers = page.getByText(/EISDIR/);
    assert.equal(await computers.isVisible(), false);
    await page.getByText(say("error.details"), { exact: true }).click();
    await computers.waitFor();
  } finally {
    await app.close();
  }
});
