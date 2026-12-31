import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("plystHost", {
  start: () => ipcRenderer.invoke("plyst:start"),
  save: (settings: unknown) => ipcRenderer.invoke("plyst:save", settings),
  overlay: (color: string, symbolColor: string) => ipcRenderer.send("plyst:overlay", color, symbolColor),
  ai: (action: string, ai?: string, value?: unknown) => ipcRenderer.invoke("ai", action, ai, value),
  onAi: (listener: (message: unknown) => void) => ipcRenderer.on("ai-event", (_event, message) => listener(message)),
  find: (action: string, value?: string, most?: number) => ipcRenderer.invoke("find", action, value, most),
  backups: (action: string, value?: string, more?: string) => ipcRenderer.invoke("backups", action, value, more),
  applications: (action: string, value?: Record<string, string>) => ipcRenderer.invoke("applications", action, value),
  profile: (action: string, value?: unknown) => ipcRenderer.invoke("profile", action, value),
  writing: (action: string, value?: unknown) => ipcRenderer.invoke("writing", action, value),
  people: (action: string, value?: unknown) => ipcRenderer.invoke("people", action, value),
  work: (action: string, value?: Record<string, string>) => ipcRenderer.invoke("work", action, value),
  view: (id: string) => ipcRenderer.invoke("view", id),
  onSearch: (listener: (state: unknown) => void) => ipcRenderer.on("search-event", (_event, state) => listener(state)),
  onWork: (listener: (state: unknown) => void) => ipcRenderer.on("work-event", (_event, state) => listener(state)),
  // A press on a reminder.
  onShowJob: (show: (job: string) => void) => ipcRenderer.on("plyst:show-job", (_event, job: string) => show(job)),
});
