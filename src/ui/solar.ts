// Puts the solar system (src/ui/solar/) into the AI view: where it stands, which helper is which
// planet, and when it draws. The window is rebuilt at every redraw, so the scene keeps one canvas
// and is moved into each new view.
import type { Helper } from "./model.ts";
import { music } from "./solar/music.js";
import { SHOWS } from "./solar/shows.js";

type Scene = typeof import("./solar/scene.js");

export type Place = {
  helpers: Helper[];
  awake: boolean;
  dark: boolean;
  name: (helper: Helper) => string;
  state: (helper: Helper) => string;
  /** A press on a helper's planet or its name. */
  pick: (helper: Helper["id"]) => void;
};

/** A helper's planet: a small rock, an ice planet, a living planet and the ringed giant. */
const TIER = { search: "light", checker: "medium", builder: "strong", writer: "strongest" } as const;
/** Pictures a second while something quick happens, and at rest. */
const FPS = 60;
const QUIET_FPS = 30;

const still = matchMedia("(prefers-reduced-motion: reduce)");
let scene: Scene | null = null;
let loading = false;
let cannotDraw = false;
let wanted: Place | null = null;
let host: HTMLElement | null = null;
let measured = "";
let covered = "";
let settled = "";
let dirty = true;
let running = false;
let last = 0;
/** How sharp the scene is still drawn; a computer that cannot keep up gets less. */
let sharpest = 1.5;
/** When the screen last asked for a picture, how many such gaps have passed and what the latest 90 add up to. */
let seen = 0;
let beats = 0;
let slow = 0;
/** The planet each helper is out as. A helper on its way home keeps its old one until it is gone. */
const planets = new Map<Helper["id"], string>();
let spawned = 0;
const watch = new ResizeObserver(() => { measure(); wakeUp(); });

/** Where the sun stands: in the middle of the home, or in the spot above the words. */
const spot = () => document.querySelector<HTMLElement>(".home .orbit, .gate .solar-spot");

/** The free room in the middle of the view, and the sun's size and place in it. */
function measure(): void {
  if (!scene || !host?.isConnected) return;
  const view = scene.canvas.parentElement!;
  const all = view.getBoundingClientRect();
  if (!all.width || !all.height) return;
  let room: { left: number; top: number; width: number; height: number } = host.getBoundingClientRect();
  let radius = Math.min(room.height * 0.34, 64);
  if (host.matches(".orbit")) {
    const stage = view.querySelector(".stage")!.getBoundingClientRect();
    // The room for a line said under the sun is always kept free, so the sun does not jump when one is.
    const height = view.querySelector(".box")!.getBoundingClientRect().top - all.top - 72;
    room = { left: stage.left, top: all.top, width: stage.width, height: height - 40 };
    radius = Math.min(height * 0.2, innerWidth * 0.112, 150);
  }
  radius = Math.max(radius, 1);
  Object.assign(scene.box, {
    w: Math.round(all.width),
    h: Math.round(all.height),
    cx: room.left + room.width / 2 - all.left,
    cy: room.top + room.height / 2 - all.top + radius * 0.06,
    // The height at which the scene draws the sun as it was designed, scaled to the radius wanted.
    ref: radius / 0.17596,
    clear: !wanted!.dark,
    // A planet's name hides where words lie on top of it.
    avoid: [...view.querySelectorAll(".panel, .turn, .box, .pager .text, .plate")].map((words) => {
      const r = words.getBoundingClientRect();
      return { left: r.left - all.left, right: r.right - all.left, top: r.top - all.top, bottom: r.bottom - all.top };
    }),
  });
  scene.pace.dpr = Math.min(devicePixelRatio, sharpest);
  // Where the sun stands, so a person's press on it can be tried from outside.
  scene.canvas.dataset.sun = `${Math.round(scene.box.cx)},${Math.round(scene.box.cy)}`;
  const { avoid, ...stands } = scene.box;
  const words = JSON.stringify(avoid);
  if (words !== covered) dirty = true;
  covered = words;
  const now = JSON.stringify([stands, scene.pace.dpr]);
  if (now === measured) return;
  measured = now;
  scene.resize();
  // A canvas given a new size is empty, so it is drawn before the screen shows it.
  paint(0.0001);
}

function paint(dt: number): void {
  const { canvas, step, draw, pace, playing, eye } = scene!;
  step(dt);
  draw();
  canvas.dataset.frames = String(pace.frames);
  canvas.dataset.playing = playing();
  // With the sun's place, this lets what a person turned the view to be checked from outside.
  canvas.dataset.eye = eye().map((value) => value.toFixed(2)).join();
}

/** Sends out the planets the helpers call for and brings the others home. */
function seat(place: Place): void {
  const { solar } = scene!;
  // Search, Writer and Checker are always out; Builder flies out only while it builds.
  const out = place.awake ? place.helpers.filter((h) => h.id !== "builder" || h.live || h.waiting) : [];
  for (const [id, planet] of planets) {
    if (out.some((h) => h.id === id)) continue;
    solar.finish(planet);
    planets.delete(id);
  }
  for (const helper of out) {
    let planet = planets.get(helper.id);
    if (!planet) {
      planet = `${helper.id}-${++spawned}`;
      solar.spawn({ id: planet, tier: TIER[helper.id] });
      planets.set(helper.id, planet);
    }
    solar.tell(planet, place.name(helper), place.state(helper));
    solar.set(planet, helper.waiting ? "waiting" : helper.live ? "working" : "idle");
  }
}

/** With reduced motion: everyone in place and one picture, until something changes. */
function settle(): void {
  const { off, skip, calmFace } = scene!;
  for (const name of Object.keys(SHOWS)) off.add(name);
  skip(18);
  for (let i = 0; i < 60 && !calmFace(); i++) skip(0.4);
  off.clear();
  dirty = true;
}

function wakeUp(): void {
  if (running || !scene) return;
  running = true;
  requestAnimationFrame(frame);
}

function frame(at: number): void {
  // No picture is drawn that nobody could see: behind a card, on another view or minimized.
  if (!scene?.canvas.isConnected || document.hidden) {
    running = false;
    seen = 0;
    return;
  }
  requestAnimationFrame(frame);
  const { quiet, pace } = scene;
  let dt = 0.0001;
  if (still.matches) {
    if (!dirty) return;
  } else {
    soften(at);
    // A little under the full gap, so a screen's own rhythm does not halve the rate.
    if (at - last < 1000 / (quiet() ? QUIET_FPS : FPS) - 4) return;
    dt = Math.min(0.05, (at - last) / 1000);
    last = at;
  }
  dirty = false;
  paint(dt);
}

/** A computer that cannot hold the rate gets a softer picture, not a slower one. */
function soften(at: number): void {
  const gap = at - seen;
  // The first gaps go to building the shaders, and a long one to a pause, not to drawing.
  if (seen && gap < 120 && ++beats > 90) slow += gap;
  seen = at;
  if (beats < 180) return;
  if (slow / 90 > 23 && scene!.pace.dpr > 0.8) {
    sharpest = Math.max(0.8, scene!.pace.dpr * 0.8);
    measure();
  }
  beats = 90;
  slow = 0;
}

/** Where the graphics chip cannot draw the scene, a picture of it stands in its place. */
function picture(): void {
  if (!host?.isConnected || host.querySelector(".solar-still")) return;
  const image = new Image();
  image.className = "solar-still";
  image.alt = "";
  image.src = "solar-still.webp";
  host.append(image);
}

function giveUp(error: unknown): void {
  console.warn("plyst cannot draw the solar system here:", error);
  cannotDraw = true;
  scene?.canvas.remove();
  scene?.labels.remove();
  scene = null;
  document.querySelector(".has-solar")?.classList.remove("has-solar");
  picture();
}

async function load(): Promise<void> {
  loading = true;
  try {
    const loaded = await import("./solar/scene.js");
    loaded.canvas.addEventListener("webglcontextlost", () => giveUp("the graphics context was lost"));
    loaded.labels.setAttribute("aria-hidden", "true");
    loaded.canvas.setAttribute("aria-hidden", "true");
    loaded.words(() => document.querySelector<HTMLInputElement>(".box input"), () => document.querySelector<HTMLElement>(".box"));
    // A planet is called after its helper, with a count of how often it flew out.
    loaded.onPick((planet) => wanted!.pick(planet.split("-")[0] as Helper["id"]));
    scene = loaded;
    void loaded.named.finally(() => (dirty = true));
    show(wanted!);
  } catch (error) {
    giveUp(error);
  }
}

/** Called after each redraw of the window. */
export function show(place: Place): void {
  wanted = place;
  // More notes the more helpers are working, whether or not the sun is on screen or can be drawn.
  music.level = place.awake ? Math.min(1, place.helpers.filter((h) => h.live && !h.waiting).length / 8) : 0;
  host = spot();
  watch.disconnect();
  if (!host) {
    scene?.canvas.remove();
    scene?.labels.remove();
    return;
  }
  if (cannotDraw) return picture();
  if (!scene) {
    if (!loading) void load();
    return;
  }
  const view = host.closest<HTMLElement>(".ai")!;
  view.prepend(scene.canvas, scene.labels);
  view.classList.add("has-solar");
  view.dataset.sky = place.dark ? "dark" : "clear";
  watch.observe(view);
  watch.observe(host);
  scene.wake(place.awake);
  seat(place);
  measure();
  const now = JSON.stringify([place.awake, place.dark, place.helpers, place.helpers.map(place.name)]);
  if (now !== settled) {
    if (still.matches) settle();
    dirty = true;
  }
  settled = now;
  wakeUp();
}

/** Lets the sun take a typed message. False where no sun can act it out, so the words stay. */
export function send(text: string): boolean {
  if (!scene?.canvas.isConnected || still.matches || !wanted?.awake || !text.trim()) return false;
  scene.hear(text.trim());
  return true;
}

export function setMusic(on: boolean): void {
  if (on !== music.on) music.toggle(on);
}

document.addEventListener("visibilitychange", wakeUp);
// The words above the sun scroll in a small window, and the sun goes with them.
document.addEventListener("scroll", () => { measure(); wakeUp(); }, true);
still.addEventListener("change", () => {
  if (!scene) return;
  if (still.matches) settle();
  dirty = true;
  wakeUp();
});
