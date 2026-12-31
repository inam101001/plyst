// What the window asks about the profile and the steps of the first start.
import { app, type BrowserWindow, dialog, ipcMain } from "electron";
import { join } from "node:path";
import type { AiHost } from "./ai/host.ts";
import { said } from "./applications-ipc.ts";
import { LookingOnlyError, type Store } from "./data/store.ts";
import { pdfText } from "./profile/pdf.ts";
import { Profile, type ProfileView, type ReadResult } from "./profile/profile.ts";
import type { Settings } from "./shared/settings.ts";

export type ProfileReply = { profile: ProfileView | null; result?: ReadResult; error?: string };

export function openProfile(options: { store: () => Store | undefined; settings: () => Settings; windows: () => BrowserWindow[]; ai: () => AiHost }): Profile {
  const t = () => said(options.settings()).t;
  const main = () => {
    const ai = options.ai();
    const chosen = ai.unreadable().length ? null : ai.choice().main;
    return chosen === "none" ? null : chosen;
  };
  const profile = new Profile({
    file: join(app.getPath("userData"), "profile.json"),
    store: () => {
      const store = options.store();
      if (!store) throw new Error(t()("error.noData"));
      return store;
    },
    isNew: () => options.ai().choice().main === null,
    pdf: (bytes) => pdfText(bytes, join(import.meta.dirname, "profile", "cmaps")),
    ai: { main, run: (job, signal) => options.ai().run(job, undefined, signal) },
  });

  type Given = Record<string, unknown>;
  const actions: Record<string, (o: Given) => unknown> = {
    view: () => {},
    go: (o) => profile.go(o.step),
    pick: async (o) => {
      const [window] = options.windows();
      const types = o.kind === "linkedin" ? ["zip"] : ["pdf", "docx"];
      // An old Word file can be picked too, so that plyst can say what to do with it.
      const extensions = o.kind === "linkedin" ? types : [...types, "doc"];
      const picked = await dialog.showOpenDialog(window!, { properties: ["openFile"], filters: [{ name: types.join(", "), extensions }] });
      const path = picked.filePaths[0];
      return picked.canceled || !path ? undefined : profile.read(path);
    },
    stop: () => profile.stop(),
    add: (o) => void profile.add(o.type, o, o.apart === true),
    accept: (o) => profile.accept(o.id, o.changed as Given | undefined),
    acceptAll: (o) => profile.acceptAll(o.ids),
    reject: (o) => profile.reject(o.id),
    change: (o) => void profile.change(o.id, o),
    remove: (o) => profile.remove(o.id),
    permit: (o) => profile.permit(o.country, o.may, o.text),
  };

  ipcMain.handle("profile", async (event, name: unknown, value: unknown): Promise<ProfileReply> => {
    // Only plyst's own page is ever loaded; nothing else may reach the data.
    if (!options.windows().some((window) => window.webContents === event.sender)) throw new Error("Not allowed");
    const failed = (caught: unknown) =>
      caught instanceof LookingOnlyError ? t()("error.looking") : caught instanceof Error ? caught.message : String(caught);
    const reply: ProfileReply = { profile: null };
    try {
      const action = Object.hasOwn(actions, String(name)) ? actions[String(name)] : undefined;
      const result = await action?.((value ?? {}) as Given);
      if (result) reply.result = result as ReadResult;
    } catch (caught) {
      reply.error = failed(caught);
    }
    try {
      reply.profile = profile.view();
    } catch (caught) {
      reply.error ??= failed(caught);
    }
    return reply;
  });
  return profile;
}
