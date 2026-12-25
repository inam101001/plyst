// Choosing an AI: its step of the first start, the AI page of Settings, and what a chosen AI adds to the window.
// No company's logo is drawn; a company is named only as text.
import { AIS, COMPANY, type AiId, type Left, type State, type Trouble } from "../ai/types.ts";
import type { Key, Words } from "../shared/i18n/index.ts";
import { button, esc, icon, type Draw } from "./html.ts";
import type { Model } from "./model.ts";

export type Ai = (action: string, ai?: string, value?: unknown) => Promise<unknown>;
export type Status = State & { usesKey: boolean; off: boolean; paused?: boolean };
type Choice = { main: AiId | "none" | null; agreed: AiId[]; askSecond: boolean; welcomed: boolean };
type Result = { ok: true } | { ok: false; trouble: Trouble };

export const NAME: Record<AiId, string> = { claude: "Claude", chatgpt: "ChatGPT", google: "Google", grok: "Grok" };
const PROGRAM: Record<Exclude<AiId, "chatgpt">, string> = { claude: "Claude Code", google: "Antigravity", grok: "Grok Build" };

export function aiSetup(call: Ai, redraw: () => void) {
  const s = {
    choice: null as Choice | null,
    /** The AI files that cannot be read. They are left as they are, and no AI is used. */
    broken: null as string | null,
    status: {} as Partial<Record<AiId, Status>>,
    left: {} as Partial<Record<AiId, Left>>,
    signing: null as { ai: AiId; code?: string; paste?: boolean } | null,
    /** The AI waiting for a yes before its company gets the CV. */
    confirm: null as AiId | null,
    keyOpen: null as AiId | null,
    key: "",
    code: "",
    failed: null as { ai: AiId; trouble: Trouble } | null,
  };

  const main = (): AiId | null => (s.choice && s.choice.main !== "none" ? s.choice.main : null);

  async function reread(): Promise<void> {
    try {
      const answer = (await call("choice")) as Choice & { damaged?: string[] };
      s.broken = answer.damaged?.join(", ") ?? null;
      s.choice = s.broken ? null : answer;
    } catch {
      s.choice = null;
      s.broken = "ai.json";
    }
    redraw();
  }

  async function look(ai: AiId): Promise<void> {
    try {
      s.status[ai] = (await call("status", ai)) as Status;
    } catch {
      s.status[ai] = { installed: true, signedIn: null, usesKey: false, off: false };
    }
    redraw();
  }

  async function readLeft(): Promise<void> {
    const ai = main();
    if (!ai) return;
    s.left[ai] = (await call("left", ai)) as Left;
    redraw();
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

  async function signIn(ai: AiId): Promise<void> {
    s.signing = { ai };
    s.failed = null;
    s.code = "";
    redraw();
    const attempt = s.signing;
    const result = (await call("signIn", ai)) as Result;
    // Cancelled, or another sign-in was started meanwhile: its end is not news.
    if (s.signing !== attempt) return;
    s.signing = null;
    if (!result.ok) s.failed = { ai, trouble: result.trouble };
    await look(ai);
    if (result.ok) await use(ai);
  }

  const actions: Record<string, (ai: AiId) => unknown> = {
    use,
    none: () => choose("none"),
    confirm: async (ai) => {
      await call("agree", ai);
      await choose(ai);
    },
    back: () => { s.confirm = null; redraw(); },
    signin: signIn,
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
    usage: () => call("usage"),
    terms: () => call("googleTerms"),
    asksecond: async () => {
      await call("askSecond", undefined, !s.choice!.askSecond);
      await reread();
    },
    welcomed: async () => {
      await call("welcomed");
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
      const m = message as { ai: AiId; code?: string; paste?: boolean; left?: Left };
      if (m.left !== undefined) s.left[m.ai] = m.left;
      else if (s.signing?.ai === m.ai) Object.assign(s.signing, m.code ? { code: m.code } : { paste: true });
      redraw();
    },
    plan: () => main() === "chatgpt" && s.status.chatgpt?.usesKey === false,
    welcome: () => main() === "chatgpt" && !s.choice!.welcomed && s.status.chatgpt?.usesKey === false,
  };
}

export type AiSetup = ReturnType<typeof aiSetup>;

export function limitText(t: Words, left: Left | undefined): string | undefined {
  return left?.map((window) => t(window.name === "week" ? "usage.week" : "usage.five", { n: window.usedPercent })).join(" · ");
}

/** What the views draw for the chosen AI. */
export function chosenAi(t: Words, setup: AiSetup): Model["ai"] {
  const ai = setup.main();
  if (!ai) return null;
  return { name: NAME[ai], limit: limitText(t, setup.state.left[ai]), plan: setup.plan() };
}

/** `plan`: the request used the person's ChatGPT plan, which has words of its own. */
export const troubleText = (t: Words, ai: AiId, trouble: Trouble, plan: boolean): string =>
  plan && trouble === "refused" ? t("chatgpt.needsPlan")
    : plan && trouble === "limit" ? t("chatgpt.limit")
      : t(`trouble.${trouble}` as Key, { name: NAME[ai] });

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

  let said = "";
  let actions = "";
  if (signingHere) {
    said = line(t("setup.waiting"))
      + (s.signing!.code ? line(t("setup.code", { code: s.signing!.code }), "code") : "")
      + (s.signing!.paste
        ? `<div class="field"><input data-act="aicode" aria-label="${esc(t("setup.paste"))}" placeholder="${esc(t("setup.paste"))}" value="${esc(s.code)}">${act("send", t("setup.send"), "fill")}</div>`
        : "");
    actions = act("cancel", t("setup.cancel"));
  } else if (!status) {
    said = line(t("setup.checking"), "muted");
  } else if (ready) {
    said = line(status.usesKey ? t("setup.usesKey") : t("setup.ready"))
      + (status.paused ? line(t("setup.paused", { company: COMPANY[ai], name })) : "")
      // Said before the person chooses it, because every request then costs money.
      + (status.perUse ? line(t("setup.perUse", { program, company: COMPANY[ai] })) : "")
      + (inUse ? line(t("setup.inUse"), "muted") + usage(d, setup, ai) : "")
      + (status.usesKey || ai === "chatgpt" ? "" : line(t("setup.stays", { program }), "muted"));
    actions = (status.paused ? act("resume", t("setup.tryAgain"), "fill") : "")
      + (inUse ? "" : act("use", t("setup.use", { name }), "fill"))
      + (status.usesKey ? act("keyremove", t("setup.keyRemove")) : act("signout", t("setup.signOut"), "ghost"));
  } else if (!status.installed) {
    said = line(t("setup.missing", { program }));
    actions = act("get", t("setup.get", { program }), "fill") + act("again", t("setup.again"))
      + (status.usesKey ? act("keyremove", t("setup.keyRemove")) : "");
  } else {
    const signIn = ai === "chatgpt" ? button(`ai:signin:${ai}`, esc(t("chatgpt.continue")), "continue") : act("signin", t("setup.signIn", { name }), "fill");
    // A company program that stayed signed in after a sign-out in plyst needs no new sign-in.
    said = line(status.off && status.signedIn ? t("setup.off") : status.signedIn === null ? t("setup.unknown") : t("setup.signedOut"))
      + (status.unusable ? line(t("setup.unusable", { program })) : "");
    actions = (status.off && status.signedIn ? act("use", t("setup.use", { name }), "fill") : signIn) + act("again", t("setup.again"));
  }

  const failed = s.failed?.ai === ai
    ? `<p class="failed" role="alert">${esc(troubleText(t, ai, s.failed.trouble, ai === "chatgpt" && !status?.usesKey))}</p>`
    : "";
  const key = ai === "google" || signingHere ? ""
    : `${button(`ai:key:${ai}`, esc(t("setup.key")) + icon(s.keyOpen === ai ? "up" : "down"), "text", `aria-expanded="${s.keyOpen === ai}"`)}${s.keyOpen === ai
      ? `<div class="field"><input type="password" data-act="aikey" aria-label="${esc(t("setup.keyLabel", { company: COMPANY[ai] }))}" placeholder="${esc(t("setup.keyLabel", { company: COMPANY[ai] }))}" value="${esc(s.key)}">${button(`ai:keysave:${ai}`, esc(t("setup.keySave")), "outline")}</div>${line(t("setup.keyNote", { company: COMPANY[ai] }), "muted")}`
      : ""}`;
  return `<section class="ai-card${inUse ? " on" : ""}" data-ai="${ai}" aria-label="${esc(name)}"><h2>${esc(name)}</h2>${line(t("setup.goesTo", { company: COMPANY[ai] }), "muted")}${said}${failed}<p class="actions">${actions}</p>${key}</section>`;
}

function usage(d: Draw, setup: AiSetup, ai: AiId): string {
  const left = setup.state.left[ai];
  // A paid key has no plan to run out of.
  if (left === undefined || setup.state.status[ai]?.usesKey || setup.state.status[ai]?.perUse) return "";
  // Only Grok's plan can be read by nobody. ChatGPT's is read on OpenAI's page, linked below.
  const none = ai === "grok" ? d.t("usage.unreadable") : ai === "chatgpt" ? undefined : d.t("usage.notRead");
  const text = limitText(d.t, left) ?? none;
  const manage = ai === "chatgpt"
    ? `<p>${esc(d.t("chatgpt.using"))} · ${button("ai:usage", esc(d.t("chatgpt.manage")), "text")}</p>`
    : "";
  return `${text ? `<p class="muted">${esc(text)}</p>` : ""}${manage}`;
}

/** The four AIs, or the one question that stands before a company gets the CV. */
export function aiChoices(d: Draw, setup: AiSetup): string {
  const { t } = d;
  const ai = setup.state.confirm;
  if (!ai) return `<div class="ai-cards">${AIS.map((each) => card(d, setup, each)).join("")}</div><p class="terms">${esc(t("setup.terms"))}</p>`;
  const company = COMPANY[ai];
  const google = ai === "google"
    ? `<p>${esc(t("setup.confirmGoogle"))}</p><p>${button("ai:terms", esc(t("setup.googleTerms")), "outline")}</p>`
    : "";
  const second = setup.state.choice!.agreed.length > 0 ? `<p>${esc(t("setup.confirmSecond", { company }))}</p>` : "";
  return `<div class="ai-confirm"><h2>${esc(t("setup.confirmTitle", { company }))}</h2>${second}${google}<p class="actions">${button(`ai:confirm:${ai}`, esc(t("setup.use", { name: NAME[ai] })), "fill")}${button("ai:back", esc(t("setup.back")), "outline")}</p></div>`;
}

export const without = (d: Draw): string => button("ai:none", esc(d.t("setup.none")), "outline");

export function aiPage(d: Draw, setup: AiSetup): string {
  const { t } = d;
  const { broken, choice } = setup.state;
  if (broken) return `<h1>${esc(t("settings.ai"))}</h1><p role="alert">${esc(t("setup.damaged", { file: broken }))}</p><p>${button("ai:aside", esc(t("setup.setAside")), "fill")}</p>`;
  const asks = choice?.askSecond ?? true;
  return `<h1>${esc(t("settings.ai"))}</h1>${aiChoices(d, setup)}${choice?.main === "none" ? "" : `<p>${without(d)}</p>`}<p>${button("ai:asksecond", `${icon(asks ? "ok" : "no")}<span>${esc(t("setup.askSecond"))}</span>`, "outline", `aria-pressed="${asks}"`)}</p>`;
}

/** What OpenAI asks an app to say after the first sign-in with a ChatGPT plan. */
export function welcome(d: Draw): string {
  const { t } = d;
  return `<div class="welcome" role="dialog" aria-modal="true" aria-labelledby="welcome-title"><div><h2 id="welcome-title">${esc(t("chatgpt.welcomeTitle"))}</h2><p>${esc(t("chatgpt.welcomeText"))}</p><p class="actions">${button("ai:welcomed", esc(t("chatgpt.gotIt")), "fill")}</p></div></div>`;
}
