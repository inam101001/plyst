// The window asks for one thing at a time and always gets the new state back.
import { app, type BrowserWindow, dialog, ipcMain, safeStorage } from "electron";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { Session, type Vault, type View } from "./data/session.ts";
import { cloudFolders } from "./folders.ts";

export type Answer = { view: View; suggestions: { name: string; path: string }[]; error: string | null };

const vault: Vault = {
  protect: (secret) => safeStorage.encryptString(secret.toString("base64")).toString("base64"),
  reveal: (text) => Buffer.from(safeStorage.decryptString(Buffer.from(text, "base64")), "base64"),
};

export function openBackups(windows: () => BrowserWindow[]): void {
  const session = new Session({ dataDir: join(app.getPath("userData"), "data"), computerName: hostname(), vault });
  const suggestions = () => cloudFolders(process.platform, homedir(), process.env);
  // A backup made in the background has nobody to tell at that moment, so the next answer does.
  let failure: string | null = null;
  const text = (value: unknown) => (typeof value === "string" ? value : "");

  const actions: Record<string, (value: unknown, more: unknown) => void | Promise<void>> = {
    view: () => {},
    chooseFolder: async () => {
      const [window] = windows();
      const picked = await dialog.showOpenDialog(window, { properties: ["openDirectory", "createDirectory"] });
      if (!picked.canceled) session.chooseFolder(picked.filePaths[0]);
    },
    useSuggestion: (path) => {
      const found = suggestions().find((place) => place.path === path);
      if (found) session.chooseFolder(found.path);
    },
    backupNow: () => session.backupNow(),
    continueHere: () => session.continueHere(),
    continueWith: (file, password) => session.continueWith(text(file), text(password) || undefined),
    keepThisComputer: () => session.keepThisComputer(),
    deleteKept: (file) => session.deleteKept(text(file)),
    unlock: (password) => session.unlock(text(password)),
    lock: (password) => session.setPassword(text(password)),
    unlockBackups: () => session.setPassword(null),
    setAside: () => session.setAside(),
  };

  ipcMain.handle("backups", async (event, name: unknown, value: unknown, more: unknown): Promise<Answer> => {
    // Only plyst's own page is ever loaded; nothing else may reach the data.
    if (!windows().some((window) => window.webContents === event.sender)) throw new Error("Not allowed");
    let error: string | null = null;
    try {
      const action = Object.hasOwn(actions, text(name)) ? actions[text(name)] : undefined;
      await action?.(value, more);
      if (text(name) !== "view") failure = null;
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught);
    }
    return { view: session.view(), suggestions: suggestions(), error: error ?? failure };
  });

  const quietly = (backup: () => void) => {
    try {
      backup();
      failure = null;
    } catch (caught) {
      failure = `The last backup failed: ${caught instanceof Error ? caught.message : String(caught)}`;
    }
  };
  setInterval(() => quietly(() => session.backupIfDue()), 60_000);
  app.on("will-quit", () => {
    quietly(() => session.backupIfChanged());
    session.close();
  });
}
