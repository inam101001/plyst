import { app, BrowserWindow, ipcMain, Menu, nativeTheme } from "electron";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openAi } from "./ai-ipc.ts";
import { openApplications, said } from "./applications-ipc.ts";
import { openBackups } from "./backups-ipc.ts";
import { openPeople } from "./people-ipc.ts";
import { openSearch } from "./jobs/ipc.ts";
import { openProfile } from "./profile-ipc.ts";
import { localDataHome } from "./folders.ts";
import { readSettings } from "./shared/settings.ts";
import { openTray } from "./tray.ts";
import { openViews } from "./views-ipc.ts";
import { openWriting } from "./writing-ipc.ts";
import { openWork } from "./work-ipc.ts";

const about = JSON.parse(readFileSync(join(app.getAppPath(), "package.json"), "utf8")) as { plystRelease?: boolean };
const [major, minor] = app.getVersion().split(".");
// Every build but one made by the release workflow says it is a test.
const title = `plyst ${major}.${minor}${about.plystRelease ? "" : " test"}`;

const home = localDataHome(process.platform, process.env.LOCALAPPDATA, app.commandLine.hasSwitch("user-data-dir"));
if (home) app.setPath("userData", home);

// Windows shows messages only for a program it can name; the installer's shortcut carries the same id.
if (process.platform === "win32") app.setAppUserModelId("io.github.inam101001.plyst");

/** The page's top bar is this high; Windows draws its own buttons into it, which keeps their names and Snap. */
const BAR = 52;

// The window PDFs are printed in is hidden and passing, so it is never taken for plyst's own.
let own: BrowserWindow | undefined;
const windows = () => (own && !own.isDestroyed() ? [own] : []);

function openWindow(): BrowserWindow {
  const background = nativeTheme.shouldUseDarkColors ? "#05070d" : "#eef1f7";
  const window = new BrowserWindow({
    title,
    width: 1184,
    height: 800,
    minWidth: 480,
    minHeight: 480,
    backgroundColor: background,
    titleBarStyle: "hidden",
    // On the Mac the overlay only tells the page where the three buttons stand, on either side.
    ...(process.platform === "darwin"
      ? { trafficLightPosition: { x: 16, y: 18 }, titleBarOverlay: { height: BAR } }
      : { titleBarOverlay: { color: background, symbolColor: "#808a9f", height: BAR } }),
    webPreferences: { preload: join(import.meta.dirname, "preload.cjs") },
  });
  // The page's own <title> would otherwise replace the version in the title bar.
  window.on("page-title-updated", (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  void window.loadFile(join(import.meta.dirname, "ui", "index.html"));
  return (own = window);
}

function showWindow(): BrowserWindow {
  const [window] = windows();
  if (!window) return openWindow();
  if (window.isMinimized()) window.restore();
  window.focus();
  return window;
}

let tray: ReturnType<typeof openTray> | undefined;
let data: ReturnType<typeof openBackups> | undefined;

function serve(data: ReturnType<typeof openBackups>): void {
  ipcMain.handle("plyst:start", () => ({
    settings: data.settings(),
    languages: app.getPreferredSystemLanguages(),
    // The regional format the person set, which names their country, not their language.
    locale: app.getSystemLocale(),
  }));
  ipcMain.handle("plyst:save", (_event, value: unknown) => {
    const settings = readSettings(value);
    data.save(settings);
    nativeTheme.themeSource = settings.side;
    // Its menu is in the language just chosen.
    tray?.refresh();
  });
  ipcMain.on("plyst:overlay", (event, color: string, symbolColor: string) => {
    if (process.platform === "win32") {
      BrowserWindow.fromWebContents(event.sender)?.setTitleBarOverlay({ color, symbolColor, height: BAR });
    }
  });
}

if (app.requestSingleInstanceLock()) {
  // Before the app is ready there is nothing to show yet, and the window is on its way.
  app.on("second-instance", () => {
    if (app.isReady()) showWindow();
  });
  // macOS keeps its default menu: without one, Cmd+Q and copy and paste stop working.
  if (process.platform !== "darwin") Menu.setApplicationMenu(null);
  void app.whenReady().then(() => {
    const opened = (data = openBackups(windows));
    nativeTheme.themeSource = opened.settings().side;
    serve(opened);
    const ai = openAi(windows, opened.store);
    const profile = openProfile({ store: opened.store, settings: opened.settings, windows, ai });
    openWriting({ store: opened.store, settings: opened.settings, windows, ai, profile });
    openPeople({ store: opened.store, settings: opened.settings, windows, ai, profile });
    const search = openSearch(windows, opened.store);
    const jobs = openApplications({ store: opened.store, settings: opened.settings, windows, show: showWindow, sent: opened.backUp });
    const view = openViews({ store: opened.store, settings: opened.settings, windows });
    const work = openWork({ store: opened.store, settings: opened.settings, windows, ai, search: search.state, view });
    openWindow();
    tray = openTray(() => said(opened.settings()).t, showWindow);
    opened.tidy();
    jobs.start();
    // After tidy, so that a message waiting from before is answered from the data as it now stands.
    work.start();
    app.on("activate", showWindow);
  });
  // plyst stays by the clock and goes on reminding until it is quit from there.
  app.on("window-all-closed", () => data?.settle());
} else {
  app.quit();
}
