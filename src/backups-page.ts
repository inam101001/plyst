// The backups screen. It draws what the main process says and sends back what the person pressed.
import type { Answer } from "./backups-ipc.ts";
import type { BackupInfo } from "./data/session.ts";

declare const plyst: { backups(action: string, value?: string, more?: string): Promise<Answer> };

const root = document.getElementById("backups")!;
const errorLine = document.getElementById("error")!;
let drawn = "";
let actionError: string | null = null;

function make<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", ...children: (Node | null)[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.textContent = text;
  element.append(...children.filter((child) => child !== null));
  return element;
}

const row = (...children: (Node | null)[]) => Object.assign(make("div", "", ...children), { className: "row" });
const panel = (warning: boolean, ...children: (Node | null)[]) =>
  Object.assign(make("section", "", ...children), { className: warning ? "panel warning" : "panel" });
const quiet = (text: string) => Object.assign(make("p", text), { className: "quiet" });

async function act(action: string, value?: string, more?: string): Promise<void> {
  const answer = await plyst.backups(action, value, more);
  actionError = answer.error;
  draw(answer);
}

function button(text: string, action: string, value?: string): HTMLButtonElement {
  const element = make("button", text);
  element.type = "button";
  element.addEventListener("click", () => void act(action, value));
  return element;
}

// A form, so that Enter sends it too.
function passwordForm(label: string, submit: string, send: (password: string) => void, repeat = false): HTMLFormElement {
  const field = (name: string) =>
    Object.assign(make("input"), { type: "password", required: true, ariaLabel: name, placeholder: name });
  const first = field(label);
  const second = repeat ? field("Type it again") : null;
  const form = make("form", "", row(first, second, make("button", submit)));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (second && second.value !== first.value) {
      second.setCustomValidity("The two passwords differ.");
      second.reportValidity();
      second.addEventListener("input", () => second.setCustomValidity(""), { once: true });
    } else send(first.value);
  });
  return form;
}

const when = (time: string | null) => (time ? new Date(time).toLocaleString() : "unknown time");
const source = (backup: BackupInfo) => `${when(backup.created)}, ${backup.thisComputer ? "this computer" : (backup.computer ?? backup.file)}`;
const trouble = { incomplete: "incomplete", damaged: "damaged", newer: "made by a newer plyst" };
const LOST = "plyst cannot recover a lost password. If this computer is lost too, nobody can open a locked backup.";

function situation({ view }: Answer): HTMLElement | null {
  const counted = Object.entries(view.counts).map(([kind, count]) => `${kind}: ${count}`).join(", ");
  const lastGood = view.lastGood && row(button(`Open the last good backup (${source(view.lastGood)})`, "continueWith", view.lastGood.file));
  const lockedGood = view.lastGood?.needsPassword
    ? passwordForm("Password of that backup", "Open it", (password) => void act("continueWith", view.lastGood!.file, password))
    : null;
  switch (view.mode) {
    case "active":
      return null;
    case "looking":
      return panel(false,
        make("h3", `${view.activeComputer ?? "Another computer"} is working`),
        make("p", "This computer only looks, so nothing gets changed in two places."),
        row(button("Continue here", "continueHere")));
    case "choose":
      return panel(true,
        make("h3", "Two versions. Which one should plyst continue with?"),
        make("p", "plyst keeps the other one in your backup folder until you delete it."),
        ...view.choices.map((choice) =>
          panel(false,
            make("h3", `Version from ${source(choice)}`),
            make("ul", "", ...(choice.differences.length ? choice.differences : ["Holds the same things"]).map((line) => make("li", line))),
            row(button("Continue with this version", "continueWith", choice.file)))),
        counted ? row(button("Keep this computer's version", "keepThisComputer")) : null);
    case "locked":
      return panel(true,
        make("h3", "The newest backup is locked"),
        make("p", "Type its password once. This computer then remembers it."),
        passwordForm("Backup password", "Unlock", (password) => void act("unlock", password)),
        quiet(LOST));
    case "unreadable":
      return panel(true,
        make("h3", "The newest backup cannot be read"),
        make("p", "It is half-copied or damaged, so plyst did not open it. A cloud folder may still be copying it."),
        lockedGood ?? lastGood);
    case "update":
      return panel(true,
        make("h3", "Update plyst"),
        make("p", "The newest backup is from a newer plyst. Nothing was changed."));
    case "newer-data":
      return panel(true,
        make("h3", "Update plyst"),
        make("p", "Your data was saved by a newer plyst. This one does not open it, and nothing was changed."));
    case "damaged-data":
      return panel(true,
        make("h3", "Your data file is damaged"),
        make("p", "plyst keeps the damaged file aside and does not delete it."),
        lockedGood ?? lastGood,
        row(button("Set it aside and start empty", "setAside")));
  }
}

function folder({ view, suggestions }: Answer): Node[] {
  const age = view.lastBackup ? Date.now() - Date.parse(view.lastBackup) : Infinity;
  return [
    make("h2", "Backups"),
    view.folder
      ? make("p", `Folder: ${view.folder}${view.folderMissing ? " (cannot be reached)" : ""}`)
      : panel(true, make("p", "No backup folder. If this computer is lost, your job search is lost with it.")),
    view.folder && view.lastBackup ? make("p", `Last backup from this computer: ${when(view.lastBackup)}`) : null,
    view.folder && view.mode === "active" && age > 7 * 86_400_000 ? panel(true, make("p", "There has been no backup for more than 7 days.")) : null,
    row(
      ...suggestions.filter((place) => place.path !== view.folder).map((place) => button(`Use ${place.name}`, "useSuggestion", place.path)),
      button(view.folder ? "Choose another folder" : "Choose a folder", "chooseFolder"),
      view.folder && view.mode === "active" ? button("Back up now", "backupNow") : null,
    ),
    quiet("A cloud folder, a USB stick or a second disk all work. AI and job-site sign-ins are never part of a backup."),
  ].filter((node) => node !== null);
}

function list({ view }: Answer): Node[] {
  if (view.backups.length === 0) return [];
  const item = (backup: BackupInfo) => {
    const notes = [backup.locked ? "locked" : "", backup.problem ? trouble[backup.problem] : "", backup.kept ? "kept version" : ""].filter(Boolean);
    const open = view.mode === "active" && !backup.problem && !(backup.current && view.lockOn === backup.locked);
    return make("li", "", row(
      make("span", [source(backup), ...notes].join(" · ")),
      open && !backup.needsPassword ? button("Open this one", "continueWith", backup.file) : null,
      backup.kept ? button("Delete", "deleteKept", backup.file) : null,
    ), open && backup.needsPassword
      ? passwordForm("Password of this backup", "Open this one", (password) => void act("continueWith", backup.file, password))
      : null);
  };
  return [make("h2", "In the folder"), make("ul", "", ...view.backups.map(item))];
}

function lock({ view }: Answer): Node[] {
  if (view.mode !== "active" || !view.folder) return [];
  return [
    make("h2", "Password lock"),
    make("p", view.lockOn ? "On. Backups can only be read with your password." : "Off. Anyone who has the folder can read your backups."),
    passwordForm(view.lockOn ? "New password" : "Password", view.lockOn ? "Change the password" : "Lock backups",
      (password) => void act("lock", password), true),
    view.lockOn ? row(button("Turn the lock off", "unlockBackups")) : make("span"),
    quiet(LOST),
  ];
}

// Redraws only when something changed, so typing in a field is not thrown away.
function draw(answer: Answer): void {
  errorLine.textContent = actionError ?? "";
  errorLine.hidden = actionError === null;
  const next = JSON.stringify([answer.view, answer.suggestions]);
  if (next === drawn) return;
  drawn = next;
  const counted = Object.entries(answer.view.counts).map(([kind, count]) => `${kind}: ${count}`).join(", ");
  root.replaceChildren(
    ...[situation(answer), ...folder(answer), counted ? make("p", `On this computer: ${counted}`) : null, ...list(answer), ...lock(answer)]
      .filter((node) => node !== null),
  );
}

async function refresh(): Promise<void> {
  // The next look comes even when this one failed, for example while a sync program holds a file.
  setTimeout(() => void refresh(), 3000);
  const answer = await plyst.backups("view");
  if (answer.error) actionError = answer.error;
  draw(answer);
}

void refresh();
