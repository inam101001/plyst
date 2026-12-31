import { isDraft, LANGUAGES, type Key } from "../shared/i18n/index.ts";
import { ownLanguageName } from "../shared/languages.ts";
import type { Settings } from "../shared/settings.ts";
import { colours, RANGES, READY, type Dial, type ReadyId, type Theme } from "../shared/theme.ts";
import { button, esc, icon, type Draw } from "./html.ts";
import { asTheme, worn, type Look } from "./look.ts";

export type SettingsPage = "look" | "profile" | "ai" | "rules" | "views" | "language" | "backups";

const WISHES: Key[] = ["look.wishWarmer", "look.wishForest", "look.wishPaper", "look.wishContrast"];

/** A small drawing of the window in a theme. */
function tile(theme: Theme | ReadyId, dark: 0 | 1): string {
  const v = colours(theme, dark);
  const rows = [0, 1, 3].map((c, i) =>
    `<rect x="8" y="${17 + i * 14}" width="9" height="9" rx="3" fill="${v[`c${c}`]}"/><path fill="${v.ink}" d="M21 ${20 + i * 14}h${[20, 16, 22][i]}v3H21z"/><path stroke="${v[`c${c}`]}" stroke-width="2" d="M50 ${21.5 + i * 14}H${[120, 134, 126][i]}"/>`).join("");
  return `<svg viewBox="0 0 148 60" aria-hidden="true"><path fill="${v.g}" d="M0 0h148v60H0z"/><path fill="${v.g2}" d="M0 0h148v11H0z"/><path fill="${v.b}" d="M50 11h42v49H50z"/>${rows}<rect x="96" y="16" width="34" height="11" rx="3" fill="${v.ac}" stroke="${v.ae}"/></svg>`;
}

function lookPage(d: Draw, settings: Settings, look: Look, dark: 0 | 1, canWish: boolean): string {
  const { t } = d;
  const now = asTheme(worn(settings, look));
  const picked = (id: string) => !look.trial && settings.theme === id;
  const themeTile = (id: string, theme: Theme | ReadyId, name: string) =>
    button(`theme:${id}`, `${tile(theme, dark)}<span>${esc(name)}${picked(id) ? icon("ok") : ""}</span>`, "tile", `aria-pressed="${picked(id)}"`);
  const sides = ([["system", "look.system"], ["light", "look.light"], ["dark", "look.dark"]] as const)
    .map(([side, key]) => button(`side:${side}`, esc(t(key)), "", `aria-pressed="${settings.side === side}"`)).join("");
  // Not disabled while busy: that would throw the keyboard out of the box.
  const off = canWish ? "" : "disabled";
  const answer = !canWish ? t("look.wishOff") : look.wish === "busy" ? t("look.wishBusy")
    : look.wish === "refused" ? t("look.wishRefused") : look.wish === "failed" ? t("look.wishFailed") : "";
  const own = settings.own.map((theme, i) =>
    `<div class="own">${themeTile(`own:${i}`, theme, theme.name)}${button(`delete:${i}`, icon("no"), "round", `aria-label="${esc(t("look.delete", { name: theme.name }))}" title="${esc(t("look.delete", { name: theme.name }))}"`)}</div>`).join("");
  const dials = (Object.keys(RANGES) as Dial[]).map((dial) =>
    `<label><span>${esc(t(`dial.${dial}`))}</span><input type="range" data-act="dial:${dial}" min="0" max="${RANGES[dial]}" step="${RANGES[dial] / 100}" value="${now[dial]}"></label>`).join("");
  return `<div class="row"><h1>${esc(t("settings.look"))}</h1><span class="seg" role="group" aria-label="${esc(t("look.side"))}">${sides}</span></div><p>${esc(t("look.both"))}</p>
<section><div class="row"><h2>${esc(t("look.music"))}</h2>${button("music", "<i></i>", "switch", `role="switch" aria-checked="${settings.music}" aria-label="${esc(t("look.music"))}"`)}</div><p class="hint">${esc(t("look.musicHint"))}</p></section>
<section class="wish"><h2>${esc(t("look.wish"))}</h2><p class="hint">${esc(t("look.wishText"))}</p><div class="field"><input data-act="wish" maxlength="200" aria-label="${esc(t("look.wish"))}" placeholder="${esc(t("look.wishHint"))}" value="${esc(look.words)}" ${off}>${button("make", esc(t("look.wishMake")), "fill", off)}</div><p class="chips">${WISHES.map((key) => button(`example:${key}`, esc(t(key)), "outline", off)).join("")}</p><p class="answer" role="status">${esc(answer)}</p></section>
${own ? `<section><h2>${esc(t("look.yours"))}</h2><div class="tiles">${own}</div></section>` : ""}
<section><h2>${esc(t("look.ready"))}</h2><div class="tiles">${(Object.keys(READY) as ReadyId[]).map((id) => themeTile(id, id, t(`theme.${id}`))).join("")}</div></section>
<section class="adjust"><h2>${esc(t("look.adjust"))}</h2><p class="hint">${esc(t("look.adjustText"))}</p><div class="dials">${dials}</div><div class="field"><label class="name"><span>${esc(t("look.name"))}</span><input data-act="name" maxlength="40" value="${esc(look.trial?.name || t("look.myTheme"))}" ${look.trial ? "" : "disabled"}></label>${button("undo", esc(t("look.undo")), "outline", look.undo.length ? "" : "disabled")}${button("keep", esc(t("look.keep")), "fill", look.trial ? "" : "disabled")}</div></section>`;
}

function languagePage(d: Draw, settings: Settings): string {
  const choice = (tag: string, name: string, draft: boolean) =>
    button(`language:${tag}`, `<bdi ${tag === "system" ? "" : `lang="${tag}"`}>${esc(name)}</bdi>${draft ? `<small>${esc(d.t("lang.draft"))}</small>` : ""}${settings.language === tag ? icon("ok") : ""}`, "choice", `aria-pressed="${settings.language === tag}"`);
  return `<h1>${esc(d.t("settings.language"))}</h1><p>${esc(d.t("lang.follows"))}</p><div class="choices" role="group" aria-label="${esc(d.t("settings.language"))}">${choice("system", d.t("lang.system"), false)}${LANGUAGES.map((tag) => choice(tag, ownLanguageName(tag), isDraft(tag))).join("")}</div><p class="note">${esc(d.t("lang.draftNote"))}</p>`;
}

export function settingsView(d: Draw, page: SettingsPage, settings: Settings, look: Look, dark: 0 | 1, canWish: boolean, own: string, exported = false, rules = "", views = ""): string {
  const nav = (id: SettingsPage, key: Key) => button(`page-of:${id}`, esc(d.t(key)), "", id === page ? 'aria-current="page"' : "");
  // The window puts the Backups page's own element where this one marks its place.
  const pane = page === "look" ? lookPage(d, settings, look, dark, canWish)
    : page === "language" ? languagePage(d, settings)
      : page === "ai" || page === "profile" ? own
        : page === "rules" ? rules
        : page === "views" ? views
      : `<h1>${esc(d.t("settings.backups"))}</h1><p>${esc(d.t("backups.about"))}</p><div data-backups></div><section><h2>${esc(d.t("data.title"))}</h2><p>${esc(d.t("data.hint"))}</p><p class="yours">${button("export", esc(d.t("data.export")), "outline")}<span role="status">${exported ? esc(d.t("data.exported")) : ""}</span></p></section>`;
  return `<div class="scroll" data-scroll="settings:${page}"><div class="settings"><nav aria-label="${esc(d.t("settings.title"))}">${button("done", icon("back") + esc(d.t("settings.done")))}${nav("look", "settings.look")}${nav("profile", "settings.profile")}${nav("ai", "settings.ai")}${nav("rules", "settings.rules")}${nav("views", "settings.views")}${nav("language", "settings.language")}${nav("backups", "settings.backups")}</nav><div class="pane">${pane}</div></div></div>`;
}
