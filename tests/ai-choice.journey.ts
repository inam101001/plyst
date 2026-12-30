// Choosing an AI in the built window. Intent, from the ask for it: "A person picks the AI they already
// have at the first start, signs in on that company's page, and plyst works with it", "'Start without
// an AI' is always there", "plyst asks before a second company gets the CV", "A person's own paid key
// works for Claude, ChatGPT and Grok", "ask people to opt out of human review before the first CV",
// "limit, signed out, offline and refused each show their own message and lose no typed word", and
// OpenAI's required words and button; and for the sun's helpers, "Search, Writer and Checker are always
// out" once an AI is connected. Run `npm run build` first.
// PLYST_SHOTS names a folder to keep pictures of what each test saw.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import electron from "electron";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { en } from "../src/shared/i18n/en.ts";

const folders: string[] = [];
after(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })));
const folder = () => {
  const made = mkdtempSync(join(tmpdir(), "plyst-choice-"));
  folders.push(made);
  return made;
};

const say = (key: keyof typeof en, values: Record<string, string> = {}) =>
  (en[key] as string).replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);

/** An app that opens no browser and whose user has none of the companies' programs. */
async function open(profile: string): Promise<{ app: ElectronApplication; page: Page }> {
  const nobody = folder();
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== "PATH")) as Record<string, string>;
  const app = await _electron.launch({
    executablePath: electron as unknown as string,
    args: [".", `--user-data-dir=${profile}`],
    env: { ...env, PATH: "", HOME: nobody, USERPROFILE: nobody, LOCALAPPDATA: nobody },
  });
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    Object.assign(globalThis, { opened });
    shell.openExternal = async (url) => void opened.push(url);
  });
  const page = await app.firstWindow();
  await page.emulateMedia({ colorScheme: "dark" });
  return { app, page };
}

const shot = async (page: Page, name: string) => {
  if (process.env.PLYST_SHOTS) await page.screenshot({ path: join(process.env.PLYST_SHOTS, `${name}.png`) });
};
const card = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const press = (scope: Page | ReturnType<typeof card>, name: string) => scope.getByRole("button", { name, exact: true }).click();
const choice = (profile: string) => JSON.parse(readFileSync(join(profile, "ai", "ai.json"), "utf8")) as { main: string | null; agreed: string[] };
/** The first start's steps after the AI, passed over: each of them can be. */
async function pass(page: Page): Promise<void> {
  await press(page, say("profile.skip"));
  await press(page, say("profile.finish"));
}
const everyFile = (root: string): string[] =>
  readdirSync(root).flatMap((name) => (statSync(join(root, name)).isDirectory() ? everyFile(join(root, name)) : [join(root, name)]));

test("a first start offers the four AIs and a way on without one", { timeout: 90_000 }, async () => {
  const profile = folder();
  let { app, page } = await open(profile);
  try {
    await page.getByRole("heading", { name: say("setup.title") }).waitFor();
    // The approved wording plan: plyst greets above the first question.
    await page.getByText(say("setup.hello")).waitFor();
    for (const [name, program, company] of [["Claude", "Claude Code", "Anthropic"], ["Google", "Antigravity", "Google"]] as const) {
      await card(page, name).getByText(say("setup.missing", { program })).waitFor();
      await card(page, name).getByText(say("setup.goesTo", { company })).waitFor();
    }
    // ChatGPT and Grok need no program.
    for (const name of ["ChatGPT", "Grok"]) await card(page, name).getByRole("button", { name: say("setup.signIn", { name }), exact: true }).waitFor();
    await card(page, "ChatGPT").getByRole("button", { name: say("setup.useCode"), exact: true }).waitFor();
    assert.equal(await page.locator(".toggle").count(), 0);
    await shot(page, "first-start");

    await press(card(page, "Claude"), say("setup.get", { program: "Claude Code" }));
    assert.deepEqual(await app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened), ["https://code.claude.com/docs/en/setup"]);

    await press(page, say("setup.none"));
    await pass(page);
    await page.locator('[data-act="view:dash"][aria-pressed="true"]').waitFor();
    await app.close();
    ({ app, page } = await open(profile));
    await page.locator('[data-act="view:dash"][aria-pressed="true"]').waitFor();
    assert.equal(await page.getByRole("heading", { name: say("setup.title") }).count(), 0);

    // The AI view says what it needs, and leads to the same choice.
    await press(page, "AI, off");
    await press(page, say("ai.choose"));
    await page.getByRole("heading", { name: say("settings.ai") }).waitFor();
    await card(page, "Claude").waitFor();
  } finally {
    await app.close();
  }
});

// Claude Code is missing; ChatGPT and Grok need no program.
test("a paid key connects an AI, stays encrypted, and a second company is asked about", { timeout: 90_000 }, async () => {
  const profile = folder();
  const keys = { Claude: "not-a-real-claude-key-1111", ChatGPT: "not-a-real-openai-key-3333", Grok: "not-a-real-grok-key-2222" };
  const { app, page } = await open(profile);
  const enter = async (name: keyof typeof keys, company: string) => {
    await press(card(page, name), say("setup.key"));
    const box = card(page, name).getByLabel(say("setup.keyLabel", { company }));
    await box.pressSequentially(keys[name]);
    await box.press("Enter");
    await card(page, name).getByRole("button", { name: say("setup.keyRemove"), exact: true }).waitFor();
  };
  try {
    await page.getByRole("heading", { name: say("setup.title") }).waitFor();
    // A key alone runs nothing where the company's program is missing.
    await enter("Claude", "Anthropic");
    await card(page, "Claude").getByText(say("setup.missing", { program: "Claude Code" })).waitFor();
    await card(page, "Claude").getByRole("button", { name: say("setup.get", { program: "Claude Code" }) }).waitFor();
    assert.equal(await card(page, "Claude").getByRole("button", { name: say("setup.use", { name: "Claude" }) }).count(), 0);

    await enter("ChatGPT", "OpenAI");
    await press(card(page, "ChatGPT"), say("setup.use", { name: "ChatGPT" }));
    await pass(page);
    // The AI view opens first once an AI is connected.
    await page.locator('[data-act="view:ai"][aria-pressed="true"]').waitFor();
    assert.deepEqual([choice(profile).main, choice(profile).agreed], ["chatgpt", ["chatgpt"]]);
    // The planets are drawn from this list, which is there on a computer that cannot draw them.
    assert.deepEqual(await page.locator(".said-only li").allTextContents(), ["Search: free", "Writer: free", "Checker: free", "Builder: free"]);

    await press(page, say("top.settings"));
    await press(page.getByRole("navigation", { name: say("settings.title") }), say("settings.ai"));
    await enter("Grok", "xAI");
    await press(card(page, "Grok"), say("setup.use", { name: "Grok" }));
    await page.getByRole("heading", { name: say("setup.confirmTitle", { company: "xAI" }) }).waitFor();
    await shot(page, "second-company");
    await press(page, say("setup.back"));
    assert.deepEqual([choice(profile).main, choice(profile).agreed], ["chatgpt", ["chatgpt"]]);

    // Going without an AI stays possible after one was chosen, and ends the question about a company.
    await press(card(page, "Grok"), say("setup.use", { name: "Grok" }));
    await page.getByRole("heading", { name: say("setup.confirmTitle", { company: "xAI" }) }).waitFor();
    await press(page, say("setup.none"));
    await card(page, "Grok").waitFor();
    assert.equal(choice(profile).main, "none");

    await press(card(page, "Grok"), say("setup.use", { name: "Grok" }));
    await press(page, say("setup.use", { name: "Grok" }));
    await card(page, "Grok").getByText(say("setup.inUse")).waitFor();
    assert.deepEqual([choice(profile).main, choice(profile).agreed], ["grok", ["chatgpt", "grok"]]);
    await shot(page, "settings-ai");

    for (const file of everyFile(join(profile, "ai")).concat(everyFile(join(profile, "data")))) {
      const holds = readFileSync(file);
      for (const key of Object.values(keys)) assert.ok(!holds.includes(key), `${file} holds a key in clear`);
    }
    assert.ok(!(await page.content()).includes(keys.Grok));
  } finally {
    await app.close();
  }
});

// The companies cannot be called from a test, so the app's side of the window is answered here.
async function scripted(app: ElectronApplication, page: Page, profile: string, state: Record<string, unknown>): Promise<void> {
  await app.evaluate(({ ipcMain }, first) => {
    const held = { main: null as string | null, agreed: [] as string[], askSecond: true };
    const now = first as { signedIn: string[]; signIn: { ok: boolean; trouble?: string }; wish?: unknown; program?: boolean; wait?: object | null; off?: string[] };
    const asked: string[] = [];
    Object.assign(globalThis, { asked });
    ipcMain.removeHandler("ai");
    ipcMain.handle("ai", async (event, action: string, ai: string, value: unknown) => {
      asked.push([action, ai, value].filter(Boolean).join(" "));
      if (action === "choice") return { ...held };
      if (action === "status") {
        const signedIn = now.signedIn.includes(ai);
        return { installed: true, signedIn, usesKey: false, off: now.off?.includes(ai) ?? false, ...(signedIn ? { account: "jana@example.org", wait: now.wait } : {}), ...(now.program ? { program: true } : {}) };
      }
      if (action === "left") return ai === "claude" ? [{ name: "week", usedPercent: 56 }] : null;
      if (action === "choose") { held.main = ai; if (!held.agreed.length && ai !== "none") held.agreed = [ai]; }
      if (action === "agree") held.agreed.push(ai);
      if (action === "resume") now.wait = null;
      if (action === "signIn") {
        const byProgram = value === "program";
        event.sender.send("ai-event", { ai, page: true, site: "accounts.x.ai" });
        event.sender.send("ai-event", { ai, code: "WXYZ-1234" });
        await new Promise((done) => setTimeout(done, 1500));
        const result = byProgram ? { ok: true } : now.signIn;
        if (result.ok) {
          now.signedIn.push(ai);
          now.program = byProgram;
        }
        return result;
      }
      if (action === "wish") return now.wish;
      return undefined;
    });
  }, state);
  // Each part of a test is a new person's first start.
  rmSync(join(profile, "profile.json"), { force: true });
  await page.reload();
  await page.getByRole("heading", { name: say("setup.title") }).waitFor();
}
const sent = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked);
const settingsAi = async (page: Page) => {
  await press(page, say("top.settings"));
  await press(page.getByRole("navigation", { name: say("settings.title") }), say("settings.ai"));
};

test("a sign-in shows the page and the code, a failure has its own words, and Google's note comes before the first CV", { timeout: 90_000 }, async () => {
  const profile = folder();
  const { app, page } = await open(profile);
  try {
    await scripted(app, page, profile, { signedIn: [], signIn: { ok: false, trouble: "offline" } });
    await press(card(page, "Grok"), say("setup.signIn", { name: "Grok" }));
    await card(page, "Grok").getByText(say("setup.code", { site: "accounts.x.ai" })).waitFor();
    await card(page, "Grok").getByText("WXYZ-1234", { exact: true }).waitFor();
    for (const key of ["setup.openPage", "setup.copyAddress", "setup.copyCode"] as const) await press(card(page, "Grok"), say(key));
    await shot(page, "signing-in");
    await card(page, "Grok").getByRole("alert").getByText(say("trouble.offline")).waitFor();
    await card(page, "Grok").getByRole("button", { name: say("setup.newCode"), exact: true }).waitFor();
    await shot(page, "sign-in-failed");
    for (const action of ["openPage", "copyAddress", "copyCode"]) assert.ok((await sent(app)).some((line) => line.startsWith(action)), action);

    // An account that xAI refuses is offered Grok Build, which shows nobody what is left.
    await scripted(app, page, profile, { signedIn: [], signIn: { ok: false, trouble: "refused" } });
    await press(card(page, "Grok"), say("setup.signIn", { name: "Grok" }));
    await press(card(page, "Grok"), say("setup.useProgram"));
    await pass(page);
    await page.locator('[data-act="view:ai"][aria-pressed="true"]').waitFor();
    await settingsAi(page);
    await card(page, "Grok").getByText(say("usage.unreadable")).waitFor();
    await press(page, say("settings.done"));

    await scripted(app, page, profile, { signedIn: [], signIn: { ok: true } });
    await press(card(page, "Google"), say("setup.signIn", { name: "Google" }));
    await page.getByRole("heading", { name: say("setup.confirmTitle", { company: "Google" }) }).waitFor();
    for (const key of ["setup.googleRuns", "setup.googleAllowed", "setup.confirmGoogle"] as const) await page.getByText(say(key)).waitFor();
    await shot(page, "google-note");
    // Nothing starts until the person has seen that screen.
    assert.ok(!(await sent(app)).includes("signIn google"));
    await press(page, say("setup.signIn", { name: "Google" }));
    await pass(page);
    await page.locator('[data-act="view:ai"][aria-pressed="true"]').waitFor();
    await settingsAi(page);
    await card(page, "Google").getByText(say("usage.notRead")).waitFor();
    assert.equal(await page.getByText(say("usage.unreadable")).count(), 0);
  } finally {
    await app.close();
  }
});

test("a connected row names the account, a wait has Try again, and a reached limit keeps the typed words", { timeout: 90_000 }, async () => {
  const profile = folder();
  const { app, page } = await open(profile);
  try {
    await scripted(app, page, profile, { signedIn: [], signIn: { ok: true }, wish: { ok: false, trouble: "limit" }, wait: { resetsAt: "2027-01-02T10:00:00Z" } });
    await press(card(page, "ChatGPT"), say("setup.useCode"));
    await pass(page);
    // The approved wording plan: with no card waiting, the AI view says so where the card pager stands.
    await page.getByText(say("ai.noCards")).waitFor();
    await shot(page, "chatgpt-view");
    assert.ok((await sent(app)).includes("signIn chatgpt device_code"));
    await settingsAi(page);
    const row = card(page, "ChatGPT");
    await row.getByText("jana@example.org").waitFor();
    // One sentence with the time.
    const waits = row.getByText(say("setup.waitsUntil", { name: "ChatGPT", time: "" }).split(".")[0]!);
    await waits.waitFor();
    await row.getByRole("button", { name: say("setup.signInAgain"), exact: true }).waitFor();
    await row.getByRole("button", { name: say("setup.signOut"), exact: true }).waitFor();
    await shot(page, "connected");
    await press(row, say("setup.tryAgain"));
    await waits.waitFor({ state: "detached" });

    await press(page.getByRole("navigation", { name: say("settings.title") }), say("settings.look"));
    const box = page.getByRole("textbox", { name: say("look.wish") });
    await box.fill("a calm harbour at dusk");
    await box.press("Enter");
    await page.getByText(say("trouble.limit", { name: "ChatGPT" }), { exact: false }).waitFor();
    assert.equal(await box.inputValue(), "a calm harbour at dusk");
    await shot(page, "limit");

    // A sign-out that left plyst's Claude Code signed in says so and can be tried again.
    await scripted(app, page, profile, { signedIn: ["claude", "chatgpt"], off: ["claude"], signIn: { ok: true }, wait: { resetsAt: "2027-01-02T10:00:00Z" } });
    // A waiting AI that is not the one in use keeps one filled button, its Try again.
    await card(page, "ChatGPT").getByRole("button", { name: say("setup.tryAgain"), exact: true }).waitFor();
    assert.equal(await card(page, "ChatGPT").locator("button.fill").count(), 1);
    await card(page, "Claude").getByText(say("setup.stillSignedIn", { program: "Claude Code" })).waitFor();
    await card(page, "Claude").getByRole("button", { name: say("setup.signOut"), exact: true }).waitFor();
  } finally {
    await app.close();
  }
});

for (const [file, held] of [["ai.json", '{"main":"claude",'], ["secrets.json", '{"key-grok":']] as const) {
  test(`a damaged ${file} is left alone until the person sets it aside`, { timeout: 90_000 }, async () => {
    const profile = folder();
    mkdirSync(join(profile, "ai"));
    writeFileSync(join(profile, "ai", "ai.json"), JSON.stringify({ main: "none", agreed: [], claudeVersion: null }));
    writeFileSync(join(profile, "ai", file), held);
    const { app, page } = await open(profile);
    try {
      await page.locator('[data-act="view:dash"][aria-pressed="true"]').waitFor();
      await press(page, say("top.settings"));
      await press(page.getByRole("navigation", { name: say("settings.title") }), say("settings.ai"));
      await page.getByRole("alert").getByText(say("setup.damaged", { file })).waitFor();
      assert.equal(readFileSync(join(profile, "ai", file), "utf8"), held);
      await shot(page, `damaged-${file}`);

      await press(page, say("setup.setAside"));
      await card(page, "Claude").waitFor();
      const kept = readdirSync(join(profile, "ai")).find((name) => name.startsWith(`${file}.unreadable-`))!;
      assert.equal(readFileSync(join(profile, "ai", kept), "utf8"), held);
      assert.equal(choice(profile).main, null);
    } finally {
      await app.close();
    }
  });
}
