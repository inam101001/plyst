const { contextBridge, ipcRenderer } = require("electron") as typeof import("electron");

contextBridge.exposeInMainWorld("plyst", {
  backups: (action: string, value?: string, more?: string) => ipcRenderer.invoke("backups", action, value, more),
});
