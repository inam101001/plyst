import { app, BrowserWindow, Menu, nativeTheme } from "electron";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openBackups } from "./backups-ipc.ts";
import { localDataHome } from "./folders.ts";

const about = JSON.parse(readFileSync(join(app.getAppPath(), "package.json"), "utf8")) as { plystRelease?: boolean };
const [major, minor] = app.getVersion().split(".");
// Every build but one made by the release workflow says it is a test.
const title = `plyst ${major}.${minor}${about.plystRelease ? "" : " test"}`;

const home = localDataHome(process.platform, process.env.LOCALAPPDATA, app.commandLine.hasSwitch("user-data-dir"));
if (home) app.setPath("userData", home);

function openWindow(): void {
  const window = new BrowserWindow({
    title,
    width: 1184,
    height: 800,
    minWidth: 480,
    minHeight: 480,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#05070d" : "#eef1f7",
    webPreferences: { preload: join(import.meta.dirname, "preload.cjs") },
  });
  // The page's own <title> would otherwise replace the version in the title bar.
  window.on("page-title-updated", (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  void window.loadFile(join(import.meta.dirname, "index.html"));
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
