// Choosing an AI: its step of the first start, the AI page of Settings, and what a chosen AI adds to the window.
// No company's logo is drawn; a company is named only as text.
import { AIS, COMPANY, type AiId, type Left, type State, type Trouble } from "../ai/types.ts";
import type { Key, Words } from "../shared/i18n/index.ts";
import { apart } from "../shared/format.ts";
import { button, esc, icon, type Draw } from "./html.ts";
import type { Model } from "./model.ts";

export type Ai = (action: string, ai?: string, value?: unknown) => Promise<unknown>;
export type Status = State & { usesKey: boolean; off: boolean; paused?: boolean; wait?: { resetsAt?: string } | null };
type Choice = { main: AiId | "none" | null; agreed: AiId[]; askSecond: boolean; paused?: AiId[] };
type Result = { ok: true } | { ok: false; trouble: Trouble };

export const NAME: Record<AiId, string> = { claude: "Claude", chatgpt: "ChatGPT", google: "Google", grok: "Grok" };
const PROGRAM: Record<Exclude<AiId, "chatgpt">, string> = { claude: "Claude Code", google: "Antigravity", grok: "Grok Build" };

/** `arrived` draws what came without the person asking for it. */
export function aiSetup(call: Ai, redraw: () => void, arrived: () => void = redraw) {
  const s = {
    choice: null as Choice | null,
    /** The AI files that cannot be read. They are left as they are, and no AI is used. */
    broken: null as string | null,
    status: {} as Partial<Record<AiId, Status>>,
    left: {} as Partial<Record<AiId, Left>>,
    signing: null as { ai: AiId; code?: string; paste?: boolean; page?: boolean; site?: string } | null,
    /** The AI waiting for a yes before its company gets the CV. */
    confirm: null as AiId | null,
    keyOpen: null as AiId | null,
    key: "",
    code: "",
    /** `coded`: the sign-in showed a code, so another try brings a new one. */
    failed: null as { ai: AiId; trouble: Trouble; coded?: boolean } | null,
  };

  const main = (): AiId | null => (s.choice && s.choice.main !== "none" ? s.choice.main : null);

  async function reread(draw: () => void = redraw): Promise<void> {
    try {
      const answer = (await call("choice")) as Choice & { damaged?: string[] };
      s.broken = answer.damaged?.join(", ") ?? null;
      s.choice = s.broken ? null : answer;
    } catch {
      s.choice = null;
      s.broken = "ai.json";
    }
    draw();
  }

  async function look(ai: AiId): Promise<void> {
    try {
      s.status[ai] = (await call("status", ai)) as Status;
    } catch {
      s.status[ai] = { installed: true, signedIn: null, usesKey: false, off: false };
    }
    arrived();
  }

  async function readLeft(): Promise<void> {
    const ai = main();
    if (!ai) return;
    s.left[ai] = (await call("left", ai)) as Left;
    arrived();
  }

  /** Asks each AI how it stands. A company's program can take a while to answer. */
  function lookAll(): void {
    void reread();
    for (const ai of AIS) void look(ai);
  }

  async function choose(ai: AiId | "none"): Promise<void> {
    // A saved choice answers any question still open about a company.
    s.confirm = null;
    await call("choose", ai);
    await reread();
    void readLeft();
  }

  async function use(ai: AiId): Promise<void> {
    const { agreed, askSecond } = s.choice!;
    if (!agreed.includes(ai)) {
      // Google's note about human review comes before the first CV, whatever else was chosen.
      if (ai === "google" || (agreed.length > 0 && askSecond)) {
        s.confirm = ai;
        redraw();
        return;
      }
      if (agreed.length > 0) await call("agree", ai);
    }
    await choose(ai);
  }

  async function signIn(ai: AiId, method?: "device_code" | "program"): Promise<void> {
    s.signing = { ai };
    s.failed = null;
    s.code = "";
    redraw();
    const attempt = s.signing;
    const result = (await call("signIn", ai, method)) as Result;
    // Cancelled, or another sign-in was started meanwhile: its end is not news.
    if (s.signing !== attempt) return;
    s.signing = null;
    if (!result.ok) s.failed = { ai, trouble: result.trouble, coded: Boolean(attempt.code) };
    await look(ai);
    if (result.ok) await use(ai);
  }

  /** Google's screen says what is allowed and what a company's staff may read, so nothing starts before it. */
  async function ask(ai: AiId, method?: "program"): Promise<unknown> {
    if (ai !== "google" || s.choice?.agreed.includes(ai)) return signIn(ai, method);
    s.confirm = ai;
    s.failed = null;
    redraw();
  }

  const actions: Record<string, (ai: AiId) => unknown> = {
    use,
    none: () => choose("none"),
    confirm: async (ai) => {
      await call("agree", ai);
      // A sign-in Antigravity already holds is used as it is.
      if (ai !== "google" || s.status[ai]?.signedIn === true) return choose(ai);
      s.confirm = null;
      await reread();
      await signIn(ai);
    },
    back: () => { s.confirm = null; redraw(); },
    signin: (ai) => ask(ai),
    withcode: (ai) => signIn(ai, "device_code"),
    program: (ai) => signIn(ai, "program"),
    copyaddress: () => call("copyAddress"),
    openpage: () => call("openPage"),
    copycode: () => call("copyCode"),
    cancel: async () => {
      const ai = s.signing?.ai;
      s.signing = null;
      redraw();
      await call("cancel");
      if (ai) await look(ai);
    },
    send: async () => {
      if (!s.signing || !s.code.trim()) return;
      await call("paste", undefined, s.code);
      s.signing.paste = false;
      redraw();
    },
    resume: async (ai) => {
      await call("resume", ai);
      s.failed = null;
      await reread();
      await look(ai);
    },
    signout: async (ai) => {
      await call("signOut", ai);
      await reread();
      await look(ai);
    },
    key: (ai) => {
      s.keyOpen = s.keyOpen === ai ? null : ai;
      s.key = "";
      redraw();
    },
    keysave: async (ai) => {
      if (!s.key.trim()) return;
      await call("setKey", ai, s.key);
      s.key = "";
      s.keyOpen = null;
      s.failed = null;
      await look(ai);
      void readLeft();
    },
    keyremove: async (ai) => {
      await call("setKey", ai, "");
      await look(ai);
      void readLeft();
    },
    aside: async () => {
      await call("setAside");
      s.status = {};
      s.left = {};
      s.failed = null;
      lookAll();
    },
    get: (ai) => call("install", ai),
    again: async (ai) => {
      delete s.status[ai];
      s.failed = null;
      redraw();
      await look(ai);
    },
    terms: () => call("googleTerms"),
    faq: () => call("googleFaq"),
    asksecond: async () => {
      await call("askSecond", undefined, !s.choice!.askSecond);
      await reread();
    },
  };

  return {
    state: s,
    main,
    reread,
    readLeft,
    lookAll,
    /** Only the chosen AI, so that a start runs no other company's program. */
    lookMain: () => {
      const ai = main();
      if (ai) void look(ai);
    },
    /** `argument` is what follows `ai:` in a button's name: a verb, and the AI it is about. */
    act(argument: string): void {
      const [verb, ai] = argument.split(":");
      // Such as a key the system would not encrypt: the card says so and nothing typed is cleared.
      void Promise.resolve(actions[verb!]?.(ai as AiId)).catch(() => {
        s.signing = null;
        if (ai) s.failed = { ai: ai as AiId, trouble: "unknown" };
        redraw();
      });
    },
    input(name: string, value: string): void {
      if (name === "aikey") s.key = value;
      else if (name === "aicode") s.code = value;
    },
    heard(message: unknown): void {
      const { ai, left, ...step } = message as { ai: AiId; left?: Left; code?: string; paste?: boolean; page?: boolean; site?: string };
      if (left !== undefined) {
        s.left[ai] = left;
        return arrived();
      }
      if (s.signing?.ai === ai) Object.assign(s.signing, step);
      redraw();
    },
    /** The chosen AI, while plyst has paused it. */
    paused: (): AiId | null => {
      const ai = main();
      return ai && s.choice!.paused?.includes(ai) ? ai : null;
    },
  };
}

export type AiSetup = ReturnType<typeof aiSetup>;

export function limitText(t: Words, left: Left | undefined): string | undefined {
  return left?.map((window) => t(window.name === "week" ? "usage.week" : "usage.five", { n: window.usedPercent })).join(" · ");
}

/** What the views draw for the chosen AI. */
export function chosenAi(t: Words, moment: (at: number, seconds?: boolean) => string, setup: AiSetup): Model["ai"] {
  const ai = setup.main();
  if (!ai) return null;
  const left = setup.state.left[ai]?.map((window) => ({
    text: t(window.name === "week" ? "usage.leftWeek" : "usage.leftFive", { n: Math.max(0, Math.round(100 - window.usedPercent)) }),
    again: window.resetsAt ? t("usage.resets", { time: apart(moment(Date.parse(window.resetsAt), false)) }) : undefined,
  }));
  // Only these two companies have a page that shows the plan's limit.
  const manage = ai === "claude" || ai === "chatgpt" ? ai : undefined;
  return { name: NAME[ai], limit: left?.map((window) => window.text).join(" · "), windows: left, manage };
}

export const troubleText = (t: Words, ai: AiId, trouble: Trouble): string =>
  t(`trouble.${trouble}` as Key, { name: NAME[ai] });

function card(d: Draw, setup: AiSetup, ai: AiId): string {
  const { t } = d;
  const s = setup.state;
  const status = s.status[ai];
  const name = NAME[ai];
  const program = ai === "chatgpt" ? "" : PROGRAM[ai];
  const act = (verb: string, label: string, cls = "outline") => button(`ai:${verb}:${ai}`, esc(label), cls);
  const line = (text: string, cls = "") => `<p class="${cls}">${esc(text)}</p>`;
  const signingHere = s.signing?.ai === ai;
  // A paid key pays for the job; the company's program still has to run it.
  const ready = status && !status.off && status.installed && (status.usesKey || status.signedIn === true);
  const inUse = setup.main() === ai && ready;

  // Claude Code is signed out with plyst, which holds its own profile; another company's program keeps its sign-in.
  const programStays = ai === "google" || status?.program === true;

  let said = "";
  let actions = "";
  if (signingHere) {
    const signing = s.signing!;
    said = line(t("setup.waiting"))
      + (signing.code ? line(t("setup.code", { site: signing.site ?? COMPANY[ai] })) + `<p><span class="code">${esc(signing.code)}</span></p>` : "")
      + (signing.paste
        ? `<div class="field"><input data-act="aicode" aria-label="${esc(t("setup.paste"))}" placeholder="${esc(t("setup.paste"))}" value="${esc(s.code)}">${act("send", t("setup.send"), "fill")}</div>`
        : "");
    actions = (signing.code ? act("copycode", t("setup.copyCode"), "fill") : "")
      + (signing.page ? act("openpage", t("setup.openPage")) + act("copyaddress", t("setup.copyAddress")) : "")
      + act("cancel", t("setup.cancel"));
  } else if (!status) {
    said = line(t("setup.checking"), "muted");
  } else if (ready) {
    const account = status.account && !status.usesKey ? line(apart(status.account), "muted") : "";
    said = line(status.usesKey ? t("setup.usesKey") : t("setup.ready")) + account
      + (status.paused ? line(t("setup.paused", { company: COMPANY[ai], name })) : "")
      + (status.wait ? line(status.wait.resetsAt
        ? t("setup.waitsUntil", { name, time: apart(d.f.moment(Date.parse(status.wait.resetsAt), false)) })
        : t("setup.waits", { name })) : "")
      + (inUse ? line(t("setup.inUse"), "muted") + usage(d, setup, ai) : "")
      + (status.usesKey || !programStays ? "" : line(t("setup.stays", { program }), "muted"));
    actions = (status.paused || status.wait ? act("resume", t("setup.tryAgain"), "fill") : "")
      // One filled button: Try again, where it is there.
      + (inUse ? "" : act("use", t("setup.use", { name }), status.paused || status.wait ? "outline" : "fill"))
      + (status.usesKey ? act("keyremove", t("setup.keyRemove"))
        : (ai === "google" ? "" : act(status.program ? "program" : "signin", t("setup.signInAgain"))) + act("signout", t("setup.signOut"), "ghost"));
  } else if (!status.installed) {
    said = line(t("setup.missing", { program }));
    actions = act("get", t("setup.get", { program }), "fill") + act("again", t("setup.again"))
      + (status.usesKey ? act("keyremove", t("setup.keyRemove")) : "")
      + (status.program ? act("signout", t("setup.signOut"), "ghost") : "");
  } else {
    // A company program that stayed signed in after a sign-out in plyst needs no new sign-in.
    said = line(status.off && status.signedIn ? t("setup.off") : status.signedIn === null ? t("setup.unknown") : t("setup.signedOut"))
      // plyst's own Claude folder stays signed in only when signing out did not work.
      + (ai === "claude" && status.off && status.signedIn ? line(t("setup.stillSignedIn", { program })) : "");
    const coded = s.failed?.ai === ai && s.failed.coded;
    actions = (status.off && status.signedIn ? act("use", t("setup.use", { name }), "fill")
      : act(status.program ? "program" : "signin", coded ? t("setup.newCode") : t("setup.signIn", { name }), "fill")
        + (ai === "chatgpt" ? act("withcode", t("setup.useCode")) : ""))
      + act("again", t("setup.again"))
      + (ai === "claude" && status.off && status.signedIn ? act("signout", t("setup.signOut"), "ghost") : "");
  }
  // xAI refuses some accounts that its own program takes.
  const refused = status?.paused || (s.failed?.ai === ai && s.failed.trouble === "refused");
  if (ai === "grok" && refused && !signingHere && !status?.program && !status?.usesKey) actions += act("program", t("setup.useProgram"));

  if (ai === "claude" && status && !ready && !signingHere) said += line(t("setup.claudeAccount"), "muted");

  const failed = s.failed?.ai === ai
    ? `<p class="failed" role="alert">${esc(troubleText(t, ai, s.failed.trouble))}</p>`
    : "";
  const key = ai === "google" || signingHere ? ""
    : `${button(`ai:key:${ai}`, esc(t("setup.key")) + icon(s.keyOpen === ai ? "up" : "down"), "text", `aria-expanded="${s.keyOpen === ai}"`)}${s.keyOpen === ai
      ? `<div class="field"><input type="password" data-act="aikey" aria-label="${esc(t("setup.keyLabel", { company: COMPANY[ai] }))}" placeholder="${esc(t("setup.keyLabel", { company: COMPANY[ai] }))}" value="${esc(s.key)}">${button(`ai:keysave:${ai}`, esc(t("setup.keySave")), "outline")}</div>${line(t("setup.keyNote", { company: COMPANY[ai] }), "muted")}`
      : ""}`;
  return `<section class="ai-card${inUse ? " on" : ""}" data-ai="${ai}" aria-label="${esc(name)}"><h2>${esc(name)}</h2>${line(t("setup.goesTo", { company: COMPANY[ai] }), "muted")}${said}${failed}<p class="actions">${actions}</p>${key}</section>`;
}

function usage(d: Draw, setup: AiSetup, ai: AiId): string {
  const left = setup.state.left[ai];
  const status = setup.state.status[ai];
  // A paid key has no plan to run out of.
  if (left === undefined || status?.usesKey || status?.perUse) return "";
  // Grok Build shows nobody what is left of a plan.
  const none = status?.program ? d.t("usage.unreadable") : d.t("usage.notRead");
  const windows = left?.flatMap((window) => [
    d.t(window.name === "week" ? "usage.week" : "usage.five", { n: window.usedPercent }),
    // The wait's own sentence has already named its end.
    ...(window.resetsAt && window.resetsAt !== status?.wait?.resetsAt ? [d.t("usage.resets", { time: apart(d.f.moment(Date.parse(window.resetsAt), false)) })] : []),
  ]);
  return (windows ?? [none]).map((text) => `<p class="muted">${esc(text)}</p>`).join("");
}

/** The four AIs, or the one question that stands before a company gets the CV. */
export function aiChoices(d: Draw, setup: AiSetup): string {
  const { t } = d;
  const ai = setup.state.confirm;
  if (!ai) return `<div class="ai-cards">${AIS.map((each) => card(d, setup, each)).join("")}</div>`;
  const company = COMPANY[ai];
  const google = ai === "google"
    ? (["setup.googleRuns", "setup.googleSignIn", "setup.googleAllowed", "setup.googleSuspend", "setup.googleFaqSays", "setup.confirmGoogle"] as const)
      .map((key) => `<p>${esc(t(key))}</p>`).join("")
      + `<p class="actions">${button("ai:terms", esc(t("setup.googleTerms")), "outline")}${button("ai:faq", esc(t("setup.googleFaq")), "outline")}</p>`
    : "";
  const label = ai === "google" && setup.state.status[ai]?.signedIn !== true ? "setup.signIn" : "setup.use";
  const second = setup.state.choice!.agreed.length > 0 ? `<p>${esc(t("setup.confirmSecond", { company }))}</p>` : "";
  return `<div class="ai-confirm"><h2>${esc(t("setup.confirmTitle", { company }))}</h2>${second}${google}<p class="actions">${button(`ai:confirm:${ai}`, esc(t(label, { name: NAME[ai] })), "fill")}${button("ai:back", esc(t("setup.back")), "outline")}</p></div>`;
}

export const without = (d: Draw): string => button("ai:none", esc(d.t("setup.none")), "outline");

export function aiPage(d: Draw, setup: AiSetup): string {
  const { t } = d;
  const { broken, choice } = setup.state;
  if (broken) return `<h1>${esc(t("settings.ai"))}</h1><p role="alert">${esc(t("setup.damaged", { file: broken }))}</p><p>${button("ai:aside", esc(t("setup.setAside")), "fill")}</p>`;
  const asks = choice?.askSecond ?? true;
  return `<h1>${esc(t("settings.ai"))}</h1><p>${esc(t("setup.aiText"))}</p>${aiChoices(d, setup)}${choice?.main === "none" ? "" : `<p>${without(d)}</p>`}<p>${button("ai:asksecond", `${icon(asks ? "ok" : "no")}<span>${esc(t("setup.askSecond"))}</span>`, "outline", `aria-pressed="${asks}"`)}</p><p class="hint">${esc(t("setup.askSecondText"))}</p>`;
}
