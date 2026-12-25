// The Find jobs page: what to look for, what was found, pasted links and followed employers. Like the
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
// An ad can name thousands of places; the rest are one press away.
const PLACES = 4;
// What the search says about a source it could not read, and the words for it.
const WHY: Record<string, Key> = {
  "did not answer": "find.why.noAnswer",
  "took too long": "find.why.slow",
  "sent an answer plyst cannot read": "find.why.unreadable",
  "has more jobs than plyst reads": "find.why.tooMany",
};

/** `choiceOnly` is the first start's search step: the choice alone, naming countries and never the whole world. */
export function findScreen(ask: Ask, redraw: () => void, choiceOnly = false) {
  const node = classed(make("div"), "find pane");
  let answer: SearchAnswer | null = null;
  // Kept apart from the answer, so that a second tick does not undo one still on its way.
  let choice: Choice | null = null;
  let sent = 0;
  let applied = 0;
  let choosing = 0;
  let most = STEP;
  let visible = false;
  let timer = 0;
  let built = "";
  let fill: (say: Say, tag: string) => void = () => {};
  // What the person opened stays open when its part of the page is drawn anew.
  const opened = new Set<string>();

  function fold(key: string, summary: string, ...content: Node[]): HTMLDetailsElement {
    const title = make("summary", summary);
    title.dataset.key = key;
    const details = make("details", "", title, ...content);
    details.open = opened.has(key);
    // Noted at the press, before the fold turns: `toggle` comes later, after a redraw may have read this.
    title.addEventListener("click", () => void (details.open ? opened.delete(key) : opened.add(key)));
    return details;
  }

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
    } else if (action !== "view") {
      // A later press was answered first, so what this one did is asked for once more.
      void act("view");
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
      element.ariaLabel = element.title = t("find.remove", { name });
      return element;
    };
    const group = (title: string, ...children: Node[]) => classed(make("fieldset", "", make("legend", title), ...children), "group-of");

    const modes = (["onSite", "hybrid", "remote"] as const).map((mode) =>
      [mode, tick("checkbox", t(`find.${mode}`), `mode:${mode}`, (on) => choose({ [mode]: on }))] as const);

    const places = (field: "countries" | "remoteFrom", title: string) => {
      const listed = (): string[] => (Array.isArray(choice![field]) ? (choice![field] as string[]) : []);
      const world = tick("radio", t("find.world"), `${field}:world`, () => choose({ [field]: "world" }));
      const some = tick("radio", t("find.some"), `${field}:some`, () => choose({ [field]: listed() }));
      const select = countrySelect(t("find.addCountry"), `${field}:add`, t("find.addCountry"), (code) => {
        if (code) choose({ [field]: [...listed(), code].sort() });
        select.value = "";
      });
      const chips = part("chips");
      const cost = classed(make("p", t("find.worldCost")), "hint");
      const box = choiceOnly ? group(title, select, chips.element)
        : group(title, classed(make("div", "", world.label, some.label), "ticks"), cost, select, chips.element);
      // "Chosen countries" with none added yet is the same value as nothing chosen, so it is remembered here.
      let asked = false;
      some.input.addEventListener("change", () => { asked = true; redraw(); });
      world.input.addEventListener("change", () => { asked = false; });
      return {
        box,
        cost,
        draw(value: Places) {
          const chosen = value !== "world" && (value.length > 0 || asked);
          world.input.checked = value === "world";
          some.input.checked = chosen;
          select.hidden = !chosen && !choiceOnly;
          chips.draw(value, () => (value === "world" ? [] : value.map((code) =>
            chip(names.of(code) ?? code, `${field}:${code}`, () => choose({ [field]: listed().filter((one) => one !== code) })))));
        },
      };
    };
    const countries = places("countries", t("find.countries"));
    const remoteFrom = places("remoteFrom", t("find.remoteFrom"));
    const home = countrySelect(t("find.home"), "home", t("find.homeNone"), (code) => choose({ home: code || null }));
    const homeGroup = group(t("find.home"), home);

    const title = entry(t("find.titles"), t("find.titleHint"), t("find.add"), (value) => {
      choose({ titles: [...new Set([...choice!.titles, value])] });
      return true;
    });
    const titles = part("chips");
    const anyTitle = tick("checkbox", t("find.anyTitle"), "anyTitle", (on) => choose({ anyTitle: on }));

    const run = part("go-row");
    const problem = classed(make("p"), "notice warning");
    problem.role = "alert";
    const status = part();
    status.element.role = "status";
    const results = part("results");

    const link = entry(t("find.link"), t("find.linkHint"), t("find.add"), async (value) => !(await act("addLink", value)).problem);
    const links = part();
    const follow = entry(t("find.follow"), t("find.followHint"), t("find.followButton"), async (value) => !(await act("follow", value)).problem);
    const follows = part();
    const sources = part("sources");

    const asked = [
      group(t("find.kind"), classed(make("div", "", ...modes.map(([, one]) => one.label)), "ticks")),
      countries.box, remoteFrom.box, homeGroup,
      group(t("find.titles"), title.form, titles.element, anyTitle.label),
    ];
    node.replaceChildren(...(choiceOnly ? [...asked, problem] : [
      make("h1", t("find.title")),
      ...asked,
      problem, run.element, status.element, results.element,
      make("h2", t("find.link")), link.form, links.element,
      make("h2", t("find.follow")), follow.form, follows.element,
      sources.element,
    ]));

    const open = (label: string, url: string, key: string) => press(label, key, () => void act("open", url), "open");
    const own = (text: string) => make("bdi", text);
    const placed = (place: string, key: string) => {
      const all = place.split("; ");
      return all.length <= PLACES + 1 ? [own(place)] : [
        own(all.slice(0, PLACES).join("; ")),
        fold(key, t("find.morePlaces", { n: all.length - PLACES }), own(all.slice(PLACES).join("; "))),
      ];
    };
    const tags = (...words: (string | false)[]) => words.filter(Boolean).map((word) => classed(make("span", word as string), "tag"));

    return (say) => {
      if (!choice || !answer) return;
      const { running, report } = answer;
      for (const [mode, one] of modes) one.input.checked = choice[mode];
      countries.box.hidden = !choice.onSite && !choice.hybrid;
      remoteFrom.box.hidden = homeGroup.hidden = !choice.remote;
      countries.draw(choice.countries);
      remoteFrom.draw(choice.remoteFrom);
      // Said once: beside the first list that takes in the whole world.
      const everywhere = !countries.box.hidden && choice.countries === "world";
      countries.cost.hidden = choice.countries !== "world";
      remoteFrom.cost.hidden = choice.remoteFrom !== "world" || everywhere;
      home.value = choice.home ?? "";
      anyTitle.input.checked = choice.anyTitle;
      titles.draw(choice.titles, () => choice!.titles.map((name) =>
        chip(name, `title:${name}`, () => choose({ titles: choice!.titles.filter((one) => one !== name) }))));

      const wrong = answer.problem;
      problem.hidden = !wrong;
      problem.textContent = !wrong ? "" : PROBLEMS.includes(wrong) ? t(`find.problem.${wrong}` as Key) : said(t, wrong);

      const needed = missing(choice);
      run.draw([running, needed], () => [
        running ? press(t("find.stop"), "stop", () => void act("stop"))
          : Object.assign(press(t("find.start"), "start", () => void act("start"), "fill"), { disabled: needed.length > 0 }),
        ...needed.map((one) => classed(make("span", t(`find.need.${one}`)), "hint")),
      ]);

      status.draw([running, report && [report.read, report.total, report.remaining, report.stopped, report.failures]], () => {
        if (!report) return [running ? make("p", t("find.searching")) : null];
        const counted = report.total ? t("find.read", { read: report.read, total: report.total }) : "";
        const lines = running ? [t("find.searching"), counted]
          : [counted, report.stopped === "time" ? t("find.stoppedTime") : report.stopped === "person" ? t("find.stoppedPerson") : "",
              report.remaining ? t("find.left", { n: report.remaining }) : ""];
        const why = (message: string) => {
          const status = /^answered (\d+)$/.exec(message);
          return status ? t("find.why.answered", { status: status[1]! }) : WHY[message] ? t(WHY[message]) : message;
        };
        const failures = report.failures.map((one) => make("li", "", own(`${one.source}: ${why(one.message)} (${say.number(one.count)})`)));
        return [
          make("p", lines.filter(Boolean).join(" ")),
          failures.length ? fold("failed", t("find.failed"), make("ul", "", ...failures)) : null,
        ];
      });

      results.draw([needed, answer.total, answer.results, answer.listing], () => {
        if (needed.length) return [];
        // Nothing is known yet, which is not the same as nothing found.
        if (answer!.listing && !answer!.total) return [make("p", t("find.listing"))];
        // An ad can stay open for years, so a day of another year says which.
        const dated = (year: number, month: number, day: number) =>
          (year === new Date().getFullYear() ? say.dayAndMonth : say.dayMonthAndYear)({ year, month, day });
        const rows = answer!.results.map((job) => {
          const credits = job.credits.map((credit) => make("span", "",
            open(credit.own ? t("find.ownPage", { name: credit.name }) : credit.credit, credit.link, `credit:${job.url}:${credit.name}`)));
          const posted = /^(\d{4})-(\d\d)-(\d\d)/.exec(job.posted ?? "");
          return classed(make("li", "",
            open(job.title, job.url, `job:${job.url}`),
            classed(make("div", "", own(job.company), ...(job.place ? placed(job.place, `places:${job.url}`) : []),
              job.hiresIn ? make("span", t("find.employerIn", { country: names.of(job.hiresIn) ?? job.hiresIn })) : null,
              posted ? make("span", t("find.posted", { date: dated(Number(posted[1]), Number(posted[2]), Number(posted[3])) })) : null), "meta"),
            classed(make("p", "", ...tags(
              job.closed && t("find.closed"),
              job.placeUnclear && t("find.placeUnclear"),
              job.countryUnclear && t("find.countryUnclear"),
              job.notFromHome && t("find.notFromHome", { country: names.of(choice!.home!) ?? choice!.home! }),
            )), "tags"),
            classed(make("p", "", ...credits), "credits")), job.closed ? "closed" : "");
        });
        return [
          make("p", answer!.total ? t("find.found", { n: answer!.total }) : t("find.none")),
          make("ul", "", ...rows),
          answer!.total > rows.length ? press(t("find.more"), "more", () => { most += STEP; void act("view"); }) : null,
        ];
      });

      links.draw(answer.links, () => [make("ul", "", ...answer!.links.map((one) => make("li", "",
        open(one.title ?? one.url, one.url, `link:${one.id}`),
        classed(make("div", "", ...(one.company ? [own(one.company)] : []), ...(one.place ? placed(one.place, `places:link:${one.id}`) : [])), "meta"),
        classed(make("p", "", ...tags(one.closed && t("find.closed"), one.unread && t("find.unreadLink"))), "tags"),
        Object.assign(press("×", `unlink:${one.id}`, () => void act("removeLink", one.id), "round drop"), {
          ariaLabel: t("find.remove", { name: one.title ?? one.url }), title: t("find.remove", { name: one.title ?? one.url }),
        }),
      )))]);
      follows.draw(answer.follows, () => [classed(make("div", "", ...answer!.follows.map((one) =>
        chip(one.name, `unfollow:${one.id}`, () => void act("unfollow", one.id)))), "chips")]);
      sources.draw(answer.sources, () => [
        make("h2", t("find.sources")),
        ...answer!.sources.map((source) => make("p", "", open(source.credit, source.link, `source:${source.name}`))),
        make("p", t("find.lists")),
      ]);
    };
  }

  return {
    node,
    /** What stands ticked and listed now, or null before it was read. */
    choice: () => choice,
    start: () => void act("start"),
    draw(say: Say, tag: string): void {
      if (built !== tag) {
        built = tag;
        fill = build(say, tag);
      }
      fill(say, tag);
    },
    /** Said after each of the window's redraws: the page is looked at again when it comes into view. */
    shown(now: boolean): void {
      if (now === visible) return;
      visible = now;
      if (now) void act("view");
      else clearTimeout(timer);
    },
  };
}
