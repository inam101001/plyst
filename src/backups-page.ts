// The backups screen. It draws what the main process says and sends back what the person pressed.
import type { Answer } from "./backups-ipc.ts";
import type { BackupInfo, View } from "./data/session.ts";

declare const plystHost: { backups(action: string, value?: string, more?: string): Promise<Answer> };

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
  const answer = await plystHost.backups(action, value, more);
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

type Shown = { view: View; suggestions: Answer["suggestions"] };

function situation({ view }: Shown): HTMLElement | null {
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

function folder({ view, suggestions }: Shown): Node[] {
  // Nothing is overdue before there was a first backup, here or in the folder.
  const times = [view.lastBackup, ...view.backups.map((backup) => backup.created)].flatMap((time) => (time ? Date.parse(time) : []));
  const overdue = times.length > 0 && Date.now() - Math.max(...times) > 7 * 86_400_000;
  return [
    make("h2", "Backups"),
    view.folder
      ? make("p", `Folder: ${view.folder}${view.folderMissing ? " (cannot be reached)" : ""}`)
      : panel(true, make("p", "No backup folder. If this computer is lost, your job search is lost with it.")),
    view.folder && view.lastBackup ? make("p", `Last backup from this computer: ${when(view.lastBackup)}`) : null,
    view.folder && view.mode === "active" && overdue ? panel(true, make("p", "There has been no backup for more than 7 days.")) : null,
    row(
      ...suggestions.filter((place) => place.path !== view.folder).map((place) => button(`Use ${place.name}`, "useSuggestion", place.path)),
      button(view.folder ? "Choose another folder" : "Choose a folder", "chooseFolder"),
      view.folder && view.mode === "active" ? button("Back up now", "backupNow") : null,
    ),
    quiet("A cloud folder, a USB stick or a second disk all work. AI and job-site sign-ins are never part of a backup."),
  ].filter((node) => node !== null);
}

function list({ view }: Shown): Node[] {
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

function lock({ view }: Shown): Node[] {
  if (view.mode !== "active" || !view.folder) return [];
  return [
    make("h2", "Password lock"),
    !view.lockOn
      ? make("p", "Off. Anyone who has the folder can read your backups.")
      : view.notLocked.length === 0
        ? make("p", "On. Backups can only be read with your password.")
        : panel(true,
            make("p", "On, but your password does not lock these files in the folder:"),
            make("ul", "", ...view.notLocked.map((file) => make("li", file)))),
    passwordForm(view.lockOn ? "New password" : "Password", view.lockOn ? "Change the password" : "Lock backups",
      (password) => void act("lock", password), true),
    view.lockOn ? row(button("Turn the lock off", "unlockBackups")) : make("span"),
    quiet(LOST),
  ];
}

// Redraws only when something changed, so typing in a field is not thrown away.
function draw(answer: Answer): void {
  // The newest background failure is shown until it passes; a press's error until the next press.
  const problems = [actionError, answer.failure].filter(Boolean).join(" ");
  errorLine.textContent = problems;
  errorLine.hidden = problems === "";
  const { view, suggestions } = answer;
  if (!view) {
    drawn = "";
    root.replaceChildren();
    return;
  }
  const next = JSON.stringify([view, suggestions]);
  if (next === drawn) return;
  drawn = next;
  const counted = Object.entries(view.counts).map(([kind, count]) => `${kind}: ${count}`).join(", ");
  const shown = { view, suggestions };
  root.replaceChildren(
    ...[situation(shown), ...folder(shown), counted ? make("p", `On this computer: ${counted}`) : null, ...list(shown), ...lock(shown)]
      .filter((node) => node !== null),
  );
}

async function refresh(): Promise<void> {
  // The next look comes even when this one failed, for example while a sync program holds a file.
  setTimeout(() => void refresh(), 3000);
  draw(await plystHost.backups("view"));
}

void refresh();
