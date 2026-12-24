// The window asks for one thing at a time and always gets the new state back.
import { app, type BrowserWindow, dialog, ipcMain, nativeTheme, safeStorage } from "electron";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { purge } from "./applications-ipc.ts";
import { Session, type Vault, type View } from "./data/session.ts";
import { cloudFolders } from "./folders.ts";
import { readSettings, type Settings } from "./shared/settings.ts";

export type Answer = {
  // Null while the data or the folder cannot be read; `failure` then says why.
  view: View | null;
  suggestions: { name: string; path: string }[];
  // What went wrong with what the person just pressed.
  error: string | null;
  // What went wrong with no press: a background backup, saving a setting, or reading the state.
  failure: string | null;
  // The failure was a background backup.
  backupFailed: boolean;
  // What the data file holds, which changes when another computer's backup is taken in.
  settings: Settings | null;
  // Changes with every change to the data, so that the window knows to read it again.
  revision: string;
};

const vault: Vault = {
  protect: (secret) => safeStorage.encryptString(secret.toString("base64")).toString("base64"),
  reveal: (text) => Buffer.from(safeStorage.decryptString(Buffer.from(text, "base64")), "base64"),
};

export function openBackups(windows: () => BrowserWindow[]) {
  // Made on first use and tried again after an error, so that the window opens in any case.
  let made: Session | null = null;
  const session = () => (made ??= new Session({ dataDir: join(app.getPath("userData"), "data"), computerName: hostname(), vault }));
  const suggestions = () => cloudFolders(process.platform, homedir(), process.env);
  // A backup made in the background has nobody to tell at that moment, so the next answer does.
  let failure: string | null = null;
  let backupFailed = false;
  const stored = () => {
    const value = session().store?.settings;
    return value === undefined ? null : readSettings(value);
  };
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const said = (caught: unknown) => (caught instanceof Error ? caught.message : String(caught));

  const actions: Record<string, (value: unknown, more: unknown) => void | Promise<void>> = {
    view: () => {},
    chooseFolder: async () => {
      const [window] = windows();
      const picked = await dialog.showOpenDialog(window, { properties: ["openDirectory", "createDirectory"] });
      if (!picked.canceled) session().chooseFolder(picked.filePaths[0]);
    },
    useSuggestion: (path) => {
      const found = suggestions().find((place) => place.path === path);
      if (found) session().chooseFolder(found.path);
    },
    backupNow: () => session().backupNow(),
    continueHere: () => session().continueHere(),
    continueWith: (file, password) => session().continueWith(text(file), text(password) || undefined),
    keepThisComputer: () => session().keepThisComputer(),
    deleteKept: (file) => session().deleteKept(text(file)),
    unlock: (password) => session().unlock(text(password)),
    lock: (password) => session().setPassword(text(password)),
    unlockBackups: () => session().setPassword(null),
    setAside: () => session().setAside(),
  };

  ipcMain.handle("backups", async (event, name: unknown, value: unknown, more: unknown): Promise<Answer> => {
    // Only plyst's own page is ever loaded; nothing else may reach the data.
    if (!windows().some((window) => window.webContents === event.sender)) throw new Error("Not allowed");
    let error: string | null = null;
    try {
      const action = Object.hasOwn(actions, text(name)) ? actions[text(name)] : undefined;
      await action?.(value, more);
      if (text(name) !== "view") failure = null, backupFailed = false;
    } catch (caught) {
      error = said(caught);
    }
    try {
      const view = session().view();
      const settings = stored();
      if (settings) nativeTheme.themeSource = settings.side;
      const store = session().store;
      return { view, suggestions: suggestions(), error, failure, backupFailed, settings, revision: store ? `${store.lineage.head} ${store.changes}` : "" };
    } catch (caught) {
      return { view: null, suggestions: [], error, failure: said(caught), backupFailed: false, settings: null, revision: "" };
    }
  });

  const quietly = (backup: () => void) => {
    try {
      backup();
      failure = null;
      backupFailed = false;
    } catch (caught) {
      failure = said(caught);
      backupFailed = true;
    }
  };
  setInterval(() => quietly(() => session().backupIfDue()), 60_000);
  // Takes out what was deleted. A computer that only looks changes nothing, which is known only
  // after it has looked.
  const tidy = () => quietly(() => {
    const open = session();
    open.look();
    if (open.store) purge(open.store);
  });
  // What was deleted goes before the backup that follows it is made.
  const settle = () => {
    if (!made) return;
    tidy();
    quietly(() => made?.backupIfChanged());
  };
  app.on("will-quit", () => {
    settle();
    made?.close();
  });

  return {
    /** The person is done for now: the window is closed, and with it the offers to undo. */
    settle,
    tidy,
    backUp: () => quietly(() => made?.backupIfChanged()),
    // Undefined while the data file cannot be opened.
    store: (writing = false) => {
      try {
        // Looking at the folder first says whether this computer may write.
        if (writing) session().look();
        return session().store;
      } catch {
        return undefined;
      }
    },
    // The defaults while the data file cannot be opened: the window has to open in any case.
    settings(): Settings {
      try {
        return stored() ?? readSettings(undefined);
      } catch {
        return readSettings(undefined);
      }
    },
    save(settings: Settings): void {
      try {
        session().store?.saveSettings(settings);
      } catch (caught) {
        failure = said(caught);
        backupFailed = false;
      }
    },
  };
}
