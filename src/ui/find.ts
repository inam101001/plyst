// The Find jobs page: what to look for, what was found, pasted links and followed employers. Like the
// Backups page its element outlives the window's redraws, so what is half typed stays typed.
import type { SearchAnswer } from "../jobs/ipc.ts";
import { apart, type Formats } from "../shared/format.ts";
import { said } from "../shared/backup-words.ts";
import { CODES } from "../shared/countries.ts";
import { HIDDEN } from "../jobs/reasons.ts";
import type { Key, Words } from "../shared/i18n/index.ts";
import { LANGUAGES, NATIVE, type Spoken } from "../shared/person.ts";
import { type Choice, missing, type Places, wantedOf } from "../shared/search.ts";
import { type NameEdit, otherNames } from "../shared/titles.ts";
import { classed, make } from "./backups.ts";

type Say = { t: Words } & Formats;
type Ask = (action: string, value?: string, most?: number) => Promise<SearchAnswer>;

const PROBLEMS = ["notAnAddress", "notEmployer", "unread", "already"];
const STEP = 100;
const LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"];
const LABELS = { "not-needed": "find.lang.notNeeded", "not-mentioned": "find.lang.notMentioned", must: "find.lang.must", unclear: "find.lang.unclear" } as const;
// An ad can name thousands of places; the rest are one press away.
const PLACES = 4;
// What the search says about a source it could not read, and the words for it.
const WHY: Record<string, Key> = {
  "did not answer": "find.why.noAnswer",
  "took too long": "find.why.slow",
  "sent an answer plyst cannot read": "find.why.unreadable",
  "has more jobs than plyst reads": "find.why.tooMany",
  "does not let programs read this page": "find.why.disallowed",
};

/** Without `on` it is the first start's search step: the choice alone. */
export function findScreen(ask: Ask, redraw: () => void, on?: {
  /** A job was made an application. */
  kept(): void;
  /** An ad plyst could not read is added by hand, with what is known of it filled in. */
  add(fields: Record<string, string>): void;
}) {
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

  // The jobs being kept, whose ads are still being read.
  const keeping = new Set<string>();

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

    // Without the marks over Latin letters, so that "reunion" finds "Réunion".
    const folded = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase(tag);
    /** Every country as a tick, narrowed by typing, so that many are picked one after another. */
    const places = (field: "countries" | "remoteFrom", title: string) => {
      const pick = (code: string, on: boolean) =>
        choose({ [field]: on ? [...new Set([...choice![field], code])].sort() : choice![field].filter((one) => one !== code) });
      const chips = part("chips");
      const rows = sorted.map(([code, name]) => ({ code, name: folded(name), ...tick("checkbox", name, `${field}:pick:${code}`, (on) => pick(code, on)) }));
      const list = classed(make("div", "", ...rows.map((row) => row.label)), "countries");
      // The window moves this page when it redraws at the first start, which would scroll the list back.
      list.dataset.scroll = `countries:${field}`;
      const none = classed(make("p", t("find.noCountry")), "hint");
      none.hidden = true;
      const filter = Object.assign(make("input"), { type: "search", ariaLabel: `${title}: ${t("find.findCountry")}`, placeholder: t("find.findCountry") });
      filter.dataset.key = `${field}:find`;
      // Tab stops once at the list, however long it is, and the arrow keys move within it.
      const stop = (at: HTMLInputElement | undefined) => {
        for (const row of rows) row.input.tabIndex = row.input === at ? 0 : -1;
      };
      stop(rows[0]?.input);
      list.addEventListener("focusin", (event) => stop(event.target as HTMLInputElement));
      list.addEventListener("keydown", (event) => {
        const shown = rows.filter((row) => !row.label.hidden);
        const at = shown.findIndex((row) => row.input === event.target);
        const steps: Record<string, number> = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: shown.length - 1 };
        if (at < 0 || !Object.hasOwn(steps, event.key)) return;
        event.preventDefault();
        shown[Math.max(0, Math.min(shown.length - 1, steps[event.key]!))]!.input.focus();
      });
      const narrow = () => {
        const wanted = folded(filter.value.trim());
        for (const row of rows) row.label.hidden = !row.name.includes(wanted);
        const shown = rows.find((row) => !row.label.hidden);
        stop(shown?.input);
        none.hidden = shown !== undefined;
        list.scrollTop = 0;
      };
      filter.addEventListener("input", narrow);
      // Enter takes the first country shown, one that begins with the words before one that only holds them.
      filter.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.isComposing) return;
        event.preventDefault();
        const wanted = folded(filter.value.trim());
        if (!wanted) return;
        const first = rows.find((row) => row.name.startsWith(wanted)) ?? rows.find((row) => !row.label.hidden);
        if (!first) return;
        if (!choice![field].includes(first.code)) pick(first.code, true);
        filter.value = "";
        narrow();
      });
      return {
        box: group(title, chips.element, classed(make("div", "", filter), "field"), list, none),
        draw(value: Places) {
          for (const row of rows) row.input.checked = value.includes(row.code);
          chips.draw(value, () => value.map((code) => chip(names.of(code) ?? code, `${field}:${code}`, () => pick(code, false))));
        },
      };
    };
    const countries = places("countries", t("find.countries"));
    const remoteFrom = places("remoteFrom", t("find.remoteFrom"));
    const again = classed(make("p", t("find.pickAgain")), "notice warning");
    const home = countrySelect(t("find.home"), "home", t("find.homeNone"), (code) => choose({ home: code || null }));
    const homeGroup = group(t("find.home"), home);

    const title = entry(t("find.titles"), t("find.titleHint"), t("find.add"), (value) => {
      choose({ titles: [...new Set([...choice!.titles, value])] });
      return true;
    });
    const titles = part("chips");
    const anyTitle = tick("checkbox", t("find.anyTitle"), "anyTitle", (on) => choose({ anyTitle: on }));

    const languageNames = new Intl.DisplayNames([tag], { type: "language" });
    const spokenNames = LANGUAGES.map((code) => [code, languageNames.of(code) ?? code] as const).sort((a, b) => a[1].localeCompare(b[1], tag));
    const levelName = (level: number) => (level === NATIVE ? t("find.native") : LEVELS[level - 1]!);

    /** The other names of each typed title, which the person can remove and add to. */
    const otherTitles = part("names");
    const drawNames = () => {
      const { titles, anyTitle: any, names: edits } = choice!;
      const { languages } = wantedOf(choice!);
      otherTitles.draw([any, titles, edits, languages], () => (any ? [] : titles.map((typed) => {
        const edit: NameEdit = edits?.[typed] ?? { add: [], drop: [] };
        const change = (next: NameEdit) => choose({ names: { ...choice!.names, [typed]: next } });
        const shown = [...otherNames(typed, languages).filter((name) => !edit.drop.includes(name)), ...edit.add];
        const chips = shown.map((name) => chip(name, `name:${typed}:${name}`, () => change(edit.add.includes(name)
          ? { ...edit, add: edit.add.filter((one) => one !== name) }
          : { ...edit, drop: [...edit.drop, name] })));
        const more = entry(t("find.addName", { title: apart(typed) }), t("find.addNameHint"), t("find.add"), (value) => {
          change({ add: [...new Set([...edit.add, value])], drop: edit.drop.filter((one) => one !== value) });
          return true;
        });
        return fold(`names:${typed}`, t("find.otherNames", { title: apart(typed) }),
          make("p", t("find.otherNamesHint")), classed(make("div", "", ...chips), "chips"), more.form);
      })));
    };

    const spoken = part("chips");
    const spokenNote = classed(make("p"), "hint");
    const language = Object.assign(make("select"), { ariaLabel: t("find.language") });
    language.dataset.key = "language";
    language.append(...spokenNames.map(([code, name]) => new Option(name, code)));
    language.value = "en";
    const level = Object.assign(make("select"), { ariaLabel: t("find.level") });
    level.dataset.key = "level";
    level.append(...[...LEVELS.keys(), NATIVE - 1].map((at) => new Option(levelName(at + 1), String(at + 1))));
    level.value = "4";
    const person = (): Spoken[] => choice!.languages ?? answer!.person.languages;
    const addLanguage = press(t("find.add"), "addLanguage", () =>
      choose({ languages: [...person().filter((one) => one.code !== language.value), { code: language.value, level: Number(level.value) }] }), "fill");
    const years = Object.assign(make("input"), { type: "number", min: "0", max: "60", ariaLabel: t("find.years") });
    years.dataset.key = "years";
    years.addEventListener("change", () => choose({ years: years.value === "" ? null : Number(years.value) }));
    const about = group(t("find.aboutYou"),
      make("p", t("find.languages")), spoken.element, classed(make("div", "", language, level, addLanguage), "field"), spokenNote,
      classed(make("label", "", make("span", t("find.years")), years), "years"));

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
      again, countries.box, remoteFrom.box, homeGroup,
      group(t("find.titles"), title.form, titles.element, anyTitle.label, otherTitles.element),
      about,
    ];
    node.replaceChildren(...(!on ? [...asked, problem] : [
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
    const keep = (url: string, kept: boolean | undefined, name: string) => {
      if (kept) return classed(make("span", t("find.kept")), "kept");
      const button = press(t("find.keep"), `keep:${url}`, () => {
        keeping.add(url);
        button.disabled = true;
        void act("keep", url).then(on!.kept).finally(() => {
          keeping.delete(url);
          button.disabled = false;
        });
      });
      button.disabled = keeping.has(url);
      button.ariaLabel = t("find.keepNamed", { name });
      return button;
    };
    /** One press for each city's own ad and one to keep it. */
    const cities = (job: SearchAnswer["results"][number]) => {
      const all = job.cities!.map((city) => classed(make("div", "",
        open(city.place, city.url, `city:${city.url}`), keep(city.url, city.kept, `${job.title} (${city.place})`)), "city"));
      return classed(make("div", "", ...(all.length <= PLACES + 1 ? all : [
        ...all.slice(0, PLACES), fold(`places:${job.url}`, t("find.morePlaces", { n: all.length - PLACES }), ...all.slice(PLACES)),
      ])), "cities");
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
      home.value = choice.home ?? "";
      anyTitle.input.checked = choice.anyTitle;
      titles.draw(choice.titles, () => choice!.titles.map((name) =>
        chip(name, `title:${name}`, () => choose({ titles: choice!.titles.filter((one) => one !== name) }))));
      drawNames();
      const languages = person();
      spoken.draw(languages, () => languages.map(({ code, level: known }) =>
        chip(`${languageNames.of(code) ?? code} ${levelName(known)}`, `spoken:${code}`, () => choose({ languages: person().filter((one) => one.code !== code) }))));
      spokenNote.textContent = !languages.length ? t("find.noLanguages") : answer.person.fromProfile ? t("find.fromProfile") : "";
      if (document.activeElement !== years) years.value = String((choice.years === undefined ? answer.person.years : choice.years) ?? "");

      const wrong = answer.problem;
      problem.hidden = !wrong;
      problem.textContent = !wrong ? "" : PROBLEMS.includes(wrong) ? t(`find.problem.${wrong}` as Key) : said(t, wrong);

      const needed = missing(choice);
      again.hidden = !choice.hadWorld || !needed.some((one) => one === "countries" || one === "remoteFrom");
      run.draw([running, needed], () => [
        running ? press(t("find.stop"), "stop", () => void act("stop"))
          : Object.assign(press(t("find.start"), "start", () => void act("start"), "fill"), { disabled: needed.length > 0 }),
        ...needed.map((one) => classed(make("span", t(`find.need.${one}`)), "hint")),
      ]);

      status.draw([running, report && [report.read, report.total, report.remaining, report.ads, report.stopped, report.failures]], () => {
        if (!report) return [running ? make("p", t("find.reading")) : null];
        const counted = report.total ? t("find.read", { read: report.read, total: report.total }) : "";
        const ads = report.ads.total ? t("find.ads", { read: report.ads.read, total: report.ads.total }) : "";
        const lines = running ? [t("find.reading"), counted, ads]
          : [counted, ads, report.stopped === "time" ? t("find.stoppedTime") : report.stopped === "person" ? t("find.stoppedPerson") : "",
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

      const hiddenJobs = () => {
        const reasons = HIDDEN.filter((reason) => answer!.hidden[reason]);
        if (!reasons.length) return null;
        const count = reasons.reduce((sum, reason) => sum + answer!.hidden[reason]!, 0);
        return classed(make("div", "", make("p", t("find.hidden", { n: count })), classed(make("div", "", ...reasons.map((reason) => {
          const button = press(t(`find.hid.${reason}`, { n: answer!.hidden[reason]! }), `show:${reason}`, () => void act("show", reason));
          button.ariaPressed = String(answer!.show.includes(reason));
          return button;
        })), "chips")), "hidden-jobs");
      };

      results.draw([needed, answer.total, answer.results, answer.listing, answer.hidden, answer.show], () => {
        if (needed.length) return [];
        // Nothing is known yet, which is not the same as nothing found.
        if (answer!.listing && !answer!.total) return [make("p", t("find.listing"))];
        // An ad can stay open for years, so a day of another year says which.
        const dated = (year: number, month: number, day: number) =>
          (year === new Date().getFullYear() ? say.dayAndMonth : say.dayMonthAndYear)({ year, month, day });
        const rows = answer!.results.map((job) => {
          const credits = job.credits.map((credit) => make("span", "",
            open(credit.own ? t("find.ownPage", { name: credit.name }) : credit.key ? t(credit.key) : credit.credit, credit.link, `credit:${job.url}:${credit.name}`)));
          const posted = /^(\d{4})-(\d\d)-(\d\d)/.exec(job.posted ?? "");
          return classed(make("li", "",
            open(job.title, job.url, `job:${job.url}`),
            classed(make("div", "", own(job.company), ...(job.place && !job.cities ? placed(job.place, `places:${job.url}`) : []),
              job.hiresIn ? make("span", t("find.employerIn", { country: names.of(job.hiresIn) ?? job.hiresIn })) : null,
              posted ? make("span", t("find.posted", { date: dated(Number(posted[1]), Number(posted[2]), Number(posted[3])) })) : null), "meta"),
            job.asks?.words && job.asks.need !== "not-mentioned" ? classed(make("p", t("find.adSays", { words: apart(job.asks.words) })), "ad-says") : null,
            job.cities ? cities(job) : null,
            classed(make("p", "", ...tags(
              job.asks !== undefined && t(LABELS[job.asks.need], { language: languageNames.of(job.asks.code) ?? job.asks.code }),
              job.hidden !== undefined && t(`find.tag.${job.hidden}`),
              job.closed && t("find.closed"),
              job.placeUnclear && t("find.placeUnclear"),
              job.countryUnclear && t("find.countryUnclear"),
              job.notFromHome && t("find.notFromHome", { country: names.of(choice!.home!) ?? choice!.home! }),
            )), "tags"),
            classed(make("p", "", ...credits), "credits"),
            job.cities ? null : keep(job.url, job.kept, job.title)), job.closed ? "closed" : "");
        });
        return [
          make("p", answer!.total ? t("find.found", { n: answer!.total }) : t("find.none")),
          hiddenJobs(),
          make("ul", "", ...rows),
          answer!.total > rows.length ? press(t("find.more"), "more", () => { most += STEP; void act("view"); }) : null,
        ];
      });

      links.draw(answer.links, () => [make("ul", "", ...answer!.links.map((one) => make("li", "",
        open(one.title ?? one.url, one.url, `link:${one.id}`),
        classed(make("div", "", ...(one.company ? [own(one.company)] : []), ...(one.place ? placed(one.place, `places:link:${one.id}`) : [])), "meta"),
        classed(make("p", "", ...tags(one.closed && t("find.closed"), one.unread && t("find.unreadLink"))), "tags"),
        one.title && one.company ? keep(one.url, one.kept, one.title)
          : press(t("find.keep"), `keep:${one.url}`, () => on!.add({ link: one.url, title: one.title ?? "", company: one.company ?? "", place: one.place ?? "" })),
        Object.assign(press("×", `unlink:${one.id}`, () => void act("removeLink", one.id), "round drop"), {
          ariaLabel: t("find.remove", { name: one.title ?? one.url }), title: t("find.remove", { name: one.title ?? one.url }),
        }),
      )))]);
      follows.draw(answer.follows, () => [classed(make("div", "", ...answer!.follows.map((one) =>
        chip(one.name, `unfollow:${one.id}`, () => void act("unfollow", one.id)))), "chips")]);
      sources.draw(answer.sources, () => [
        make("h2", t("find.sources")),
        ...answer!.sources.map((source) => make("p", "", open(source.key ? t(source.key) : source.credit, source.link, `source:${source.name}`))),
        make("p", t("find.lists")),
        make("p", t("find.esco")),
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
