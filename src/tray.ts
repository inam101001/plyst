// The icon by the clock, which keeps plyst reminding after its window is closed.
import { app, Menu, Tray } from "electron";
import { join } from "node:path";
import type { Words } from "./shared/i18n/index.ts";

export function openTray(said: () => Words, show: () => void) {
  const tray = new Tray(join(import.meta.dirname, "tray.png"));
  tray.setToolTip("plyst");
  tray.on("click", show);
  const refresh = () => {
    const t = said();
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: t("tray.open"), click: show },
      { label: t("tray.quit"), click: () => app.quit() },
    ]));
  };
  refresh();
  // The caller keeps hold of the icon: one that nothing refers to is taken down.
  return { tray, refresh };
}
