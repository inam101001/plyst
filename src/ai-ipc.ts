// The window's requests about the four AIs. A key or a pasted code goes in; neither ever comes back.
import { app, type BrowserWindow, clipboard, ipcMain, net, safeStorage, shell } from "electron";
import { join } from "node:path";
import { AiHost, type KeyedAi } from "./ai/host.ts";
import { macCipher } from "./ai/mac-keys.ts";
import { AIS, type AiId, type Job } from "./ai/types.ts";
import type { Store } from "./data/store.ts";
import { en } from "./shared/i18n/en.ts";

/** Google says here what it may do with what a person sends, and that the settings switch it off. */
const GOOGLE_TERMS = "https://antigravity.google/terms";
const GOOGLE_FAQ = "https://antigravity.google/docs/faq";

const wishJob = (request: string): Job => ({
  kind: "judge",
  system: "You choose the colours of an app's theme. Answer with the asked fields and nothing else.",
  input: request,
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["name", "side", "background", "accent", "strength"],
    properties: {
      name: { type: "string" },
      side: { type: "string", enum: ["light", "dark"] },
      background: { type: "string" },
      accent: { type: "string" },
      strength: { type: "number" },
    },
  },
});

export function openAi(windows: () => BrowserWindow[], store: () => Store | undefined): () => AiHost {
  const send = (message: unknown) => windows().forEach((window) => window.webContents.send("ai-event", message));
  const open = () => {
    const found = store();
    if (!found) throw new Error(en["error.noData"]);
    return found;
  };
  // Made on first use and tried again after an error, so that the window opens in any case.
  let made: AiHost | null = null;
  const host = () => (made ??= new AiHost({
    folder: join(app.getPath("userData"), "ai"),
    env: process.env,
    cipher: process.platform === "darwin" ? macCipher() : {
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (text) => safeStorage.encryptString(text),
      decrypt: (data) => safeStorage.decryptString(data),
    },
    open: (url) => void shell.openExternal(url),
    online: () => net.isOnline(),
    records: {
      add: (kind, fields) => open().add(kind, fields),
      list: (kind) => open().list(kind),
    },
    leftRead: (ai, left) => send({ ai, left }),
  }));
  app.on("will-quit", () => made?.close());

  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const which = (value: unknown): AiId => {
    const found = AIS.find((ai) => ai === value);
    if (!found) throw new Error("No such AI");
    return found;
  };
  const keyed = (value: unknown): KeyedAi => {
    const ai = which(value);
    if (ai === "google") throw new Error("No such key");
    return ai;
  };

  const actions: Record<string, (ai: unknown, value: unknown) => unknown> = {
    choice: () => {
      const damaged = host().unreadable();
      return damaged.length ? { damaged } : { ...host().choice(), ...host().preferences() };
    },
    setAside: () => host().setAside(),
    status: (ai) => host().status(which(ai)),
    left: (ai) => host().left(which(ai)),
    choose: (ai) => host().choose(ai === "none" ? "none" : which(ai)),
    agree: (ai) => host().agree(which(ai)),
    resume: (ai) => host().resume(which(ai)),
    signIn: (ai, value) => host().signIn(which(ai), (event) => send({ ai, ...event }), value === "device_code" || value === "program" ? value : undefined),
    copyAddress: () => clipboard.writeText(host().signInPage().address ?? ""),
    openPage: () => host().openSignInPage(),
    copyCode: () => {
      clipboard.writeText(host().signInPage().code ?? "");
      host().openSignInPage();
    },
    paste: (_ai, value) => host().paste(text(value)),
    cancel: () => host().cancelSignIn(),
    signOut: (ai) => host().signOut(which(ai)),
    setKey: (ai, value) => host().setKey(keyed(ai), text(value)),
    install: (ai) => {
      const found = which(ai);
      if (found !== "chatgpt") host().openInstallPage(found);
    },
    usage: (ai) => host().openUsage(ai === "claude" ? "claude" : "chatgpt"),
    googleTerms: () => shell.openExternal(GOOGLE_TERMS),
    googleFaq: () => shell.openExternal(GOOGLE_FAQ),
    askSecond: (_ai, value) => host().prefer({ askSecond: value === true }),
    wish: (_ai, value) => host().run(wishJob(text(value))),
  };

  ipcMain.handle("ai", async (event, name: unknown, ai: unknown, value: unknown) => {
    // Only plyst's own page is ever loaded; nothing else may start a program or see a sign-in.
    if (!windows().some((window) => window.webContents === event.sender)) throw new Error("Not allowed");
    const action = Object.hasOwn(actions, text(name)) ? actions[text(name)] : undefined;
    return action?.(ai, value);
  });
  return host;
}
