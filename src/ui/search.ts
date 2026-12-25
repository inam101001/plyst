// The Search page: what to look for, what was found, pasted links and followed employers. Like the
// Backups page its element outlives the window's redraws, so what is half typed stays typed.
import type { SearchAnswer } from "../jobs/ipc.ts";
import type { Formats } from "../shared/format.ts";
import { said } from "../shared/backup-words.ts";
import { CODES } from "../shared/countries.ts";
import type { Key, Words } from "../shared/i18n/index.ts";
import { type Choice, missing, type Places } from "../shared/search.ts";
import { classed, make } from "./backups.ts";

type Say = { t: Words } & Formats;
type Ask = (action: string, value?: string, most?: number) => Promise<SearchAnswer>;

const PROBLEMS = ["notAnAddress", "notEmployer", "unread", "already"];
const STEP = 100;

export function searchScreen(ask: Ask, redraw: () => void) {
  const node = classed(make("div"), "search pane");
  let answer: SearchAnswer | null = null;
  // Kept apart from the answer, so that a second tick does not undo one still on its way.
  let choice: Choice | null = null;
  let sent = 0;
  let applied = 0;
  let choosing = 0;
  let most = STEP;
  let visible = false;
  let timer = 0;
  let wantsLink = false;
  let built = "";
  let fill: (say: Say, tag: string) => void = () => {};

  async function act(action: string, value?: string): Promise<SearchAnswer> {
    const at = ++sent;
    if (action === "choose") choosing++;
    const next = await ask(action, value, most);
    if (action === "choose") choosing--;
    if (at > applied) {
      applied = at;
      answer = next;
      if (!choosing) choice = next.choice;
      redraw();
    }
    clearTimeout(timer);
    if (visible && (next.running || next.listing)) timer = window.setTimeout(() => void act("view"), 1000);
    return next;
  }

  function choose(change: Partial<Choice>): void {
    if (!choice) return;
    choice = { ...choice, ...change };
    redraw();
    void act("choose", JSON.stringify(choice));
  }

  const press = (label: string, key: string, run: () => void, kind = "outline") => {
    const element = classed(make("button", label), kind);
    element.type = "button";
    element.dataset.key = key;
    element.addEventListener("click", run);
    return element;
  };

  function tick(type: "checkbox" | "radio", label: string, key: string, run: (on: boolean) => void) {
    const input = Object.assign(make("input"), { type, name: type === "radio" ? key.split(":")[0]! : "" });
    input.dataset.key = key;
    input.addEventListener("change", () => run(input.checked));
    return { input, label: classed(make("label", "", input, make("span", label)), "tick") };
  }

  /** A box and its button, sent by either Enter or a press. The box empties once it was taken. */
  function entry(label: string, hint: string, submit: string, send: (value: string) => Promise<boolean> | boolean) {
    const input = Object.assign(make("input"), { type: "text", ariaLabel: label, placeholder: hint });
    input.dataset.key = `entry:${label}`;
    const button = classed(make("button", submit), "fill");
    const form = classed(make("form", "", input, button), "field");
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const value = input.value.trim();
      if (!value || button.disabled) return;
      button.disabled = true;
      void Promise.resolve(send(value)).then((taken) => {
        button.disabled = false;
        if (taken && input.value.trim() === value) input.value = "";
      });
    });
    return { input, form };
  }

  /** Draws a part again only when what it shows changed, so that focus and scrolling stay put. */
  function part(name = "") {
    const element = classed(make("div"), `part ${name}`);
    let drawn = "";
    return {
      element,
      draw(of: unknown, content: () => (Node | null)[]) {
        const next = JSON.stringify(of);
        if (next === drawn) return;
        drawn = next;
        const at = element.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key : undefined;
        element.replaceChildren(...content().filter((child) => child !== null));
        if (at) element.querySelector<HTMLElement>(`[data-key="${CSS.escape(at)}"]`)?.focus({ preventScroll: true });
      },
    };
  }

  function build({ t }: Say, tag: string): (say: Say, tag: string) => void {
    const names = new Intl.DisplayNames([tag], { type: "region" });
    const sorted = CODES.map((code) => [code, names.of(code) ?? code] as const).sort((a, b) => a[1].localeCompare(b[1], tag));
    const countrySelect = (label: string, key: string, first: string, run: (code: string) => void) => {
      const select = Object.assign(make("select"), { ariaLabel: label });
      select.dataset.key = key;
      select.append(new Option(first, ""), ...sorted.map(([code, name]) => new Option(name, code)));
      select.addEventListener("change", () => run(select.value));
      return select;
    };
    const chip = (name: string, key: string, run: () => void) => {
      const element = press(`${name} ×`, key, run, "outline");
      element.ariaLabel = element.title = t("search.remove", { name });
      return element;
    };
    const group = (title: string, ...children: Node[]) => classed(make("fieldset", "", make("legend", title), ...children), "group-of");

    const modes = (["onSite", "hybrid", "remote"] as const).map((mode) =>
      [mode, tick("checkbox", t(`search.${mode}`), `mode:${mode}`, (on) => choose({ [mode]: on }))] as const);

    const places = (field: "countries" | "remoteFrom", title: string) => {
      const listed = (): string[] => (Array.isArray(choice![field]) ? (choice![field] as string[]) : []);
      const world = tick("radio", t("search.world"), `${field}:world`, () => choose({ [field]: "world" }));
      const some = tick("radio", t("search.some"), `${field}:some`, () => choose({ [field]: listed() }));
      const select = countrySelect(t("search.addCountry"), `${field}:add`, t("search.addCountry"), (code) => {
        if (code) choose({ [field]: [...listed(), code].sort() });
        select.value = "";
      });
      const chips = part("chips");
      const box = group(title, classed(make("div", "", world.label, some.label), "ticks"), select, chips.element);
      // "Chosen countries" with none added yet is the same value as nothing chosen, so it is remembered here.
      let asked = false;
      some.input.addEventListener("change", () => { asked = true; redraw(); });
      world.input.addEventListener("change", () => { asked = false; });
      return {
        box,
        draw(value: Places) {
          const chosen = value !== "world" && (value.length > 0 || asked);
          world.input.checked = value === "world";
          some.input.checked = chosen;
          select.hidden = !chosen;
          chips.draw(value, () => (value === "world" ? [] : value.map((code) =>
            chip(names.of(code) ?? code, `${field}:${code}`, () => choose({ [field]: listed().filter((one) => one !== code) })))));
        },
      };
    };
    const countries = places("countries", t("search.countries"));
    const remoteFrom = places("remoteFrom", t("search.remoteFrom"));
    const home = countrySelect(t("search.home"), "home", t("search.homeNone"), (code) => choose({ home: code || null }));
    const homeGroup = group(t("search.home"), home);

    const title = entry(t("search.titles"), t("search.titleHint"), t("search.add"), (value) => {
      choose({ titles: [...new Set([...choice!.titles, value])] });
      return true;
    });
    const titles = part("chips");
    const anyTitle = tick("checkbox", t("search.anyTitle"), "anyTitle", (on) => choose({ anyTitle: on }));

    const run = part("go-row");
    const problem = classed(make("p"), "notice warning");
    problem.role = "alert";
    const status = part();
    status.element.role = "status";
    const results = part("results");

    const link = entry(t("search.link"), t("search.linkHint"), t("search.add"), async (value) => !(await act("addLink", value)).problem);
    const links = part();
    const follow = entry(t("search.follow"), t("search.followHint"), t("search.followButton"), async (value) => !(await act("follow", value)).problem);
    const follows = part();
    const sources = part("sources");

    node.replaceChildren(
      make("h1", t("search.title")),
      group(t("search.kind"), classed(make("div", "", ...modes.map(([, one]) => one.label)), "ticks")),
      countries.box, remoteFrom.box, homeGroup,
      group(t("search.titles"), title.form, titles.element, anyTitle.label),
      problem, run.element, status.element, results.element,
      make("h2", t("search.link")), link.form, links.element,
      make("h2", t("search.follow")), follow.form, follows.element,
      sources.element,
    );

    const open = (label: string, url: string, key: string) => press(label, key, () => void act("open", url), "open");
    const own = (text: string) => make("bdi", text);
    const tags = (...words: (string | false)[]) => words.filter(Boolean).map((word) => classed(make("span", word as string), "tag"));

    return (say) => {
      if (!choice || !answer) return;
      const { running, report } = answer;
      for (const [mode, one] of modes) one.input.checked = choice[mode];
      countries.box.hidden = !choice.onSite && !choice.hybrid;
      remoteFrom.box.hidden = homeGroup.hidden = !choice.remote;
      countries.draw(choice.countries);
      remoteFrom.draw(choice.remoteFrom);
      home.value = choice.home ?? "";
      anyTitle.input.checked = choice.anyTitle;
      titles.draw(choice.titles, () => choice!.titles.map((name) =>
        chip(name, `title:${name}`, () => choose({ titles: choice!.titles.filter((one) => one !== name) }))));

      const wrong = answer.problem;
      problem.hidden = !wrong;
      problem.textContent = !wrong ? "" : PROBLEMS.includes(wrong) ? t(`search.problem.${wrong}` as Key) : said(t, wrong);

      const needed = missing(choice);
      run.draw([running, needed], () => [
        running ? press(t("search.stop"), "stop", () => void act("stop"))
          : Object.assign(press(t("search.start"), "start", () => void act("start"), "fill"), { disabled: needed.length > 0 }),
        ...needed.map((one) => classed(make("span", t(`search.need.${one}`)), "hint")),
      ]);

      status.draw([running, report && [report.read, report.total, report.remaining, report.stopped, report.failures]], () => {
        if (!report) return [running ? make("p", t("search.searching")) : null];
        const counted = report.total ? t("search.read", { read: report.read, total: report.total }) : "";
        const lines = running ? [t("search.searching"), counted]
          : [counted, report.stopped === "time" ? t("search.stoppedTime") : report.stopped === "person" ? t("search.stoppedPerson") : "",
              report.remaining ? t("search.left", { n: report.remaining }) : ""];
        const failures = report.failures.map((one) => make("li", "", own(`${one.source}: ${one.message} (${say.number(one.count)})`)));
        return [
          make("p", lines.filter(Boolean).join(" ")),
          failures.length ? make("details", "", make("summary", t("search.failed")), make("ul", "", ...failures)) : null,
        ];
      });

      results.draw([needed, answer.total, answer.results, answer.listing], () => {
        if (needed.length) return [];
        // Nothing is known yet, which is not the same as nothing found.
        if (answer!.listing && !answer!.total) return [make("p", t("search.listing"))];
        const rows = answer!.results.map((job) => {
          const credits = job.credits.map((credit) => make("span", "",
            open(credit.own ? t("search.ownPage", { name: credit.name }) : credit.credit, credit.link, `credit:${job.url}:${credit.name}`)));
          const posted = /^(\d{4})-(\d\d)-(\d\d)/.exec(job.posted ?? "");
          return classed(make("li", "",
            open(job.title, job.url, `job:${job.url}`),
            classed(make("p", "", own(job.company), job.place ? own(job.place) : null,
              job.hiresIn ? make("span", t("search.employerIn", { country: names.of(job.hiresIn) ?? job.hiresIn })) : null,
              posted ? make("span", t("search.posted", { date: say.dayAndMonth({ year: Number(posted[1]), month: Number(posted[2]), day: Number(posted[3]) }) })) : null), "meta"),
            classed(make("p", "", ...tags(
              job.closed && t("search.closed"),
              job.placeUnclear && t("search.placeUnclear"),
              job.countryUnclear && t("search.countryUnclear"),
              job.notFromHome && t("search.notFromHome", { country: names.of(choice!.home!) ?? choice!.home! }),
            )), "tags"),
            classed(make("p", "", ...credits), "credits")), job.closed ? "closed" : "");
        });
        return [
          make("p", answer!.total ? t("search.found", { n: answer!.total }) : t("search.none")),
          make("ul", "", ...rows),
          answer!.total > rows.length ? press(t("search.more"), "more", () => { most += STEP; void act("view"); }) : null,
        ];
      });

      links.draw(answer.links, () => [make("ul", "", ...answer!.links.map((one) => make("li", "",
        open(one.title ?? one.url, one.url, `link:${one.id}`),
        classed(make("p", "", ...[one.company, one.place].filter(Boolean).map((text) => own(text!))), "meta"),
        classed(make("p", "", ...tags(one.closed && t("search.closed"), one.unread && t("search.unreadLink"))), "tags"),
        Object.assign(press("×", `unlink:${one.id}`, () => void act("removeLink", one.id), "round drop"), {
          ariaLabel: t("search.remove", { name: one.title ?? one.url }), title: t("search.remove", { name: one.title ?? one.url }),
        }),
      )))]);
      follows.draw(answer.follows, () => [classed(make("div", "", ...answer!.follows.map((one) =>
        chip(one.name, `unfollow:${one.id}`, () => void act("unfollow", one.id)))), "chips")]);
      sources.draw(answer.sources, () => [
        make("h2", t("search.sources")),
        ...answer!.sources.map((source) => make("p", "", open(source.credit, source.link, `source:${source.name}`))),
        make("p", t("search.lists")),
      ]);
    };
  }

  return {
    node,
    draw(say: Say, tag: string): void {
      if (built !== tag) {
        built = tag;
        fill = build(say, tag);
      }
      fill(say, tag);
      if (wantsLink) {
        const input = node.querySelector<HTMLInputElement>(`[data-key="entry:${CSS.escape(say.t("search.link"))}"]`);
        if (input) {
          wantsLink = false;
          input.scrollIntoView({ block: "center" });
          input.focus({ preventScroll: true });
        }
      }
    },
    /** Said after each of the window's redraws: the page is looked at again when it comes into view. */
    shown(now: boolean): void {
      if (now === visible) return;
      visible = now;
      if (now) void act("view");
      else clearTimeout(timer);
    },
    /** Puts the person in the box for a pasted link. */
    addRole(): void {
      wantsLink = true;
      redraw();
    },
  };
}
