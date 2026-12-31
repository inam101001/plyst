// The Backups page of Settings. It draws what the main process says and sends back what the person
// pressed. Its element outlives the window's redraws, so a password half typed stays typed.
import type { Answer } from "../backups-ipc.ts";
import type { BackupInfo, View } from "../data/session.ts";
import { changeLine, kindName } from "../shared/backup-words.ts";
import { apart } from "../shared/format.ts";
import type { Words } from "../shared/i18n/index.ts";
import { fault } from "./html.ts";

export type Say = {
  t: Words;
  number(value: number): string;
  moment(at: number): string;
  list(parts: string[]): string;
};

type Act = (action: string, value?: string, more?: string) => void;

export function make<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", ...children: (Node | null)[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.textContent = text;
  element.append(...children.filter((child) => child !== null));
  return element;
}

export const classed = <T extends Element>(element: T, name: string): T => Object.assign(element, { className: name });
const row = (...children: (Node | null)[]) => classed(make("div", "", ...children), "presses");
const notice = (warning: boolean, ...children: (Node | null)[]) =>
  classed(make("section", "", ...children), warning ? "notice warning" : "notice");
const quiet = (text: string) => classed(make("p", text), "hint");

/**
 * The box an error stands in. Written only when it changes, or a screen reader would read it again and
 * opened details would close at every look.
 */
export function errorBox() {
  const node = Object.assign(classed(make("div"), "notice warning fault"), { role: "alert", hidden: true });
  let shown = "";
  const say = (html: string) => {
    if (html !== shown) node.innerHTML = shown = html;
    node.hidden = html === "";
  };
  return { node, say };
}

export function backupsScreen(act: Act) {
  const problem = errorBox();
  const body = classed(make("div"), "backups-body");
  const node = classed(make("div", "", problem.node, body), "backups");
  let drawn = "";

  function content(say: Say, { view, suggestions }: { view: View; suggestions: Answer["suggestions"] }): Node[] {
    const { t } = say;

    const button = (label: string, action: string, value?: string, kind = "outline") => {
      const element = classed(make("button", label), kind);
      element.type = "button";
      element.dataset.key = `${action}:${value ?? ""}`;
      element.addEventListener("click", () => act(action, value));
      return element;
    };

    // A form, so that Enter sends it too.
    const passwordForm = (of: string, label: string, submit: string, send: (password: string) => void, repeat = false) => {
      const field = (name: string, key: string) => {
        const input = Object.assign(make("input"), { type: "password", required: true, ariaLabel: name, placeholder: name });
        input.dataset.key = `${key}:${of}`;
        return input;
      };
      const first = field(label, "password");
      const second = repeat ? field(t("backups.again"), "again") : null;
      const sent = classed(make("button", submit), "fill");
      sent.dataset.key = `send:${of}`;
      const form = classed(make("form", "", first, second, sent), "field");
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        if (second && second.value !== first.value) {
          second.setCustomValidity(t("backups.differ"));
          second.reportValidity();
          second.addEventListener("input", () => second.setCustomValidity(""), { once: true });
        } else send(first.value);
      });
      return form;
    };

    const when = (time: string | null) => (time ? say.moment(Date.parse(time)) : t("backups.unknownTime"));
    const source = (backup: BackupInfo) =>
      `${when(backup.created)}, ${backup.thisComputer ? t("backups.thisComputer") : apart(backup.computer ?? backup.file)}`;
    const trouble = { incomplete: "backups.noteIncomplete", damaged: "backups.noteDamaged", newer: "backups.noteNewer" } as const;
    const counted = say.list(Object.entries(view.counts).map(([kind, count]) => `${kindName(t, kind)}: ${say.number(count)}`));

    function situation(): HTMLElement | null {
      const lastGood = view.lastGood && row(button(t("backups.openLastGood", { source: source(view.lastGood) }), "continueWith", view.lastGood.file));
      const lockedGood = view.lastGood?.needsPassword
        ? passwordForm("lastGood", t("backups.passwordOfThat"), t("backups.openIt"), (password) => act("continueWith", view.lastGood!.file, password))
        : null;
      switch (view.mode) {
        case "active":
          return null;
        case "looking":
          return notice(false,
            make("h2", view.activeComputer ? t("backups.working", { computer: apart(view.activeComputer) }) : t("backups.otherWorking")),
            make("p", t("backups.onlyLooks")),
            row(button(t("backups.continueHere"), "continueHere", undefined, "fill")));
        case "choose":
          return notice(true,
            make("h2", t("backups.two")),
            make("p", t("backups.keeps")),
            ...view.choices.map((choice) =>
              notice(false,
                make("h3", t("backups.versionFrom", { source: source(choice) })),
                make("ul", "", ...(choice.changes.length ? choice.changes.map((change) => changeLine(t, change)) : [t("backups.same")])
                  .map((line) => make("li", line))),
                row(button(t("backups.continueWith"), "continueWith", choice.file)))),
            counted ? row(button(t("backups.keepMine"), "keepThisComputer")) : null);
        case "locked":
          return notice(true,
            make("h2", t("backups.locked")),
            make("p", t("backups.typeOnce")),
            passwordForm("unlock", t("backups.backupPassword"), t("backups.unlock"), (password) => act("unlock", password)),
            quiet(t("backups.lost")));
        case "unreadable":
          return notice(true,
            make("h2", t("backups.unreadable")),
            make("p", t("backups.halfCopied")),
            lockedGood ?? lastGood);
        case "update":
          return notice(true, make("h2", t("backups.update")), make("p", t("backups.newerBackup")));
        case "newer-data":
          return notice(true, make("h2", t("backups.update")), make("p", t("backups.newerData")));
        case "damaged-data":
          return notice(true,
            make("h2", t("backups.damaged")),
            make("p", t("backups.keptAside")),
            lockedGood ?? lastGood,
            row(button(t("backups.setAside"), "setAside")));
      }
    }

    function folder(): (Node | null)[] {
      // Nothing is overdue before there was a first backup, here or in the folder.
      const times = [view.lastBackup, ...view.backups.map((backup) => backup.created)].flatMap((time) => (time ? Date.parse(time) : []));
      const overdue = times.length > 0 && Date.now() - Math.max(...times) > 7 * 86_400_000;
      return [
        view.folder
          ? make("p", t(view.folderMissing ? "backups.folderMissing" : "backups.folder", { folder: apart(view.folder) }))
          : notice(true, make("p", t("backups.noFolder"))),
        view.folder && view.lastBackup ? make("p", t("backups.last", { when: when(view.lastBackup) })) : null,
        view.folder && view.mode === "active" && overdue ? notice(true, make("p", t("backups.overdue"))) : null,
        row(
          ...suggestions.filter((place) => place.path !== view.folder).map((place) => button(t("backups.use", { name: place.name }), "useSuggestion", place.path)),
          button(t(view.folder ? "backups.chooseOther" : "backups.choose"), "chooseFolder", undefined, view.folder ? "outline" : "fill"),
          view.folder && view.mode === "active" ? button(t("backups.now"), "backupNow") : null,
        ),
        quiet(t("backups.places")),
      ];
    }

    function list(): Node[] {
      if (view.backups.length === 0) return [];
      const item = (backup: BackupInfo) => {
        const notes = [
          backup.locked ? t("backups.noteLocked") : "",
          backup.problem ? t(trouble[backup.problem]) : "",
          backup.kept ? t("backups.noteKept") : "",
        ].filter(Boolean);
        const open = view.mode === "active" && !backup.problem && !(backup.current && view.lockOn === backup.locked);
        return make("li", "", row(
          make("span", [source(backup), ...notes].join(" · ")),
          open && !backup.needsPassword ? button(t("backups.openThis"), "continueWith", backup.file) : null,
          backup.kept ? button(t("backups.delete"), "deleteKept", backup.file) : null,
        ), open && backup.needsPassword
          ? passwordForm(backup.file, t("backups.passwordOfThis"), t("backups.openThis"), (password) => act("continueWith", backup.file, password))
          : null);
      };
      return [make("h2", t("backups.inFolder")), classed(make("ul", "", ...view.backups.map(item)), "kept")];
    }

    function lock(): (Node | null)[] {
      if (view.mode !== "active" || !view.folder) return [];
      return [
        make("h2", t("backups.lock")),
        !view.lockOn
          ? make("p", t("backups.lockOff"))
          : view.notLocked.length === 0
            ? make("p", t("backups.lockOn"))
            : notice(true,
                make("p", t("backups.notLocked")),
                make("ul", "", ...view.notLocked.map((file) => Object.assign(make("li", file), { dir: "auto" })))),
        passwordForm("lock", t(view.lockOn ? "backups.newPassword" : "backups.password"),
          t(view.lockOn ? "backups.change" : "backups.lockBackups"), (password) => act("lock", password), true),
        view.lockOn ? row(button(t("backups.lockTurnOff"), "unlockBackups")) : null,
        quiet(t("backups.lost")),
      ];
    }

    return [situation(), ...folder(), counted ? make("p", t("backups.onComputer", { list: counted })) : null, ...list(), ...lock()]
      .filter((part) => part !== null);
  }

  // The content is built again only when something changed, so typing in a field is not thrown away.
  function draw(say: Say, language: string, answer: Answer | null, actionError: string | null): void {
    if (!answer) return;
    const { t } = say;
    // The newest background failure is shown until it passes; a press's error until the next press.
    const failure = answer.failure && fault(t, answer.failure, (why) => (answer.backupFailed ? t("backups.failed", { why }) : why));
    problem.say([actionError && fault(t, actionError), failure].filter(Boolean).join(""));
    const { view, suggestions } = answer;
    const next = JSON.stringify([language, view, suggestions]);
    if (next === drawn) return;
    drawn = next;
    const inside = document.activeElement instanceof HTMLElement && body.contains(document.activeElement) ? document.activeElement.dataset.key : undefined;
    body.replaceChildren(...(view ? content(say, { view, suggestions }) : []));
    if (inside !== undefined) focus(inside);
  }

  /** Puts the keyboard back on the control it was on, or on the first one when that is gone. */
  function focus(key: string | undefined): void {
    const same = key === undefined ? null : body.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
    (same ?? body.querySelector<HTMLElement>("button, input"))?.focus({ preventScroll: true });
  }

  return { node, draw, focus };
}
