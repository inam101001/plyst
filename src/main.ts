import { app, BrowserWindow, ipcMain, Menu, nativeTheme } from "electron";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openBackups } from "./backups-ipc.ts";
import { localDataHome } from "./folders.ts";
import { readSettings, type Settings } from "./shared/settings.ts";

const about = JSON.parse(readFileSync(join(app.getAppPath(), "package.json"), "utf8")) as { plystRelease?: boolean };
const [major, minor] = app.getVersion().split(".");
// Every build but one made by the release workflow says it is a test.
const title = `plyst ${major}.${minor}${about.plystRelease ? "" : " test"}`;

const home = localDataHome(process.platform, process.env.LOCALAPPDATA, app.commandLine.hasSwitch("user-data-dir"));
if (home) app.setPath("userData", home);

/** The page's top bar is this high; Windows draws its own buttons into it, which keeps their names and Snap. */
const BAR = 52;

const settingsFile = () => join(app.getPath("userData"), "settings.json");

function loadSettings(): Settings {
  try {
    return readSettings(JSON.parse(readFileSync(settingsFile(), "utf8")));
  } catch {
    // No file yet, or one that cannot be read: the defaults make a working window either way.
    return readSettings(undefined);
  }
}

function saveSettings(value: unknown): void {
  const settings = readSettings(value);
  // Written beside and renamed, so a crash leaves the old file or the new one, never half of one.
  writeFileSync(`${settingsFile()}.new`, JSON.stringify(settings));
  renameSync(`${settingsFile()}.new`, settingsFile());
  nativeTheme.themeSource = settings.side;
}

function openWindow(): void {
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
}

function serve(): void {
  ipcMain.handle("plyst:start", () => ({
    settings: loadSettings(),
    languages: app.getPreferredSystemLanguages(),
    // The regional format the person set, which names their country, not their language.
    locale: app.getSystemLocale(),
  }));
  ipcMain.handle("plyst:save", (_event, value: unknown) => saveSettings(value));
  ipcMain.on("plyst:overlay", (event, color: string, symbolColor: string) => {
    if (process.platform === "win32") {
      BrowserWindow.fromWebContents(event.sender)?.setTitleBarOverlay({ color, symbolColor, height: BAR });
    }
  });
}

if (app.requestSingleInstanceLock()) {
  app.on("second-instance", () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  // macOS keeps its default menu: without one, Cmd+Q and copy and paste stop working.
  if (process.platform !== "darwin") Menu.setApplicationMenu(null);
  void app.whenReady().then(() => {
    openBackups(() => BrowserWindow.getAllWindows());
    nativeTheme.themeSource = loadSettings().side;
    serve();
    openWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) openWindow();
    });
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
} else {
  app.quit();
}
