import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("plystHost", {
  start: () => ipcRenderer.invoke("plyst:start"),
  save: (settings: unknown) => ipcRenderer.invoke("plyst:save", settings),
  overlay: (color: string, symbolColor: string) => ipcRenderer.send("plyst:overlay", color, symbolColor),
  backups: (action: string, value?: string, more?: string) => ipcRenderer.invoke("backups", action, value, more),
});
