// Gives a view's code the person's own applications, and the window what it made of them.
import { app, type BrowserWindow, ipcMain } from "electron";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { said } from "./applications-ipc.ts";
import type { Store } from "./data/store.ts";
import { type Cities, readCities, whereIs } from "./jobs/places.ts";
import { applications, writeDay } from "./shared/applications.ts";
import { localTimeZone, wallAt } from "./shared/calendar.ts";
import { countryName } from "./shared/countries.ts";
import type { Settings } from "./shared/settings.ts";
import { type Drawn, type View, viewRows, views } from "./shared/views.ts";
import { draw } from "./views/run.ts";

export function openViews(options: { store: () => Store | undefined; settings: () => Settings; windows: () => BrowserWindow[] }) {
  let cities: Cities | null = null;

  function show(view: Pick<View, "code" | "api" | "reads">): Promise<Drawn> {
    const store = options.store();
    if (!store) return Promise.resolve({ ok: false, why: "broke" });
    cities ??= readCities(readFileSync(join(app.getAppPath(), "data", "places.txt"), "utf8"));
    const known = cities;
    const { tag } = said(options.settings());
    const country = (place: string) => {
      const { countries } = whereIs(place, known);
      return countries.length === 1 ? countryName(countries[0]!, tag) : "";
    };
    const zone = localTimeZone();
    const jobs = applications(store.list(undefined, "data"));
    return draw(view, { today: writeDay(wallAt(Date.now(), zone)), rows: viewRows(jobs, view.reads, country, zone) });
  }

  ipcMain.handle("view", async (event, id: unknown): Promise<Drawn> => {
    // Only plyst's own page is ever loaded; nothing else may read the data.
    if (!options.windows().some((window) => window.webContents === event.sender)) throw new Error("Not allowed");
    const view = views(options.store()?.list("view") ?? []).find((one) => one.id === id);
    return view ? show(view) : { ok: false, why: "broke" };
  });

  return show;
}
