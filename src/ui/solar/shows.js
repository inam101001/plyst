// Everything the sun can act out, as pure timing: a clip takes its progress t
// (0 to 1) and writes how the sun should look at that moment into a frame.
// The scene (scene.js) reads the frame; the sparks and meteors live there too.

const clamp = (x) => Math.min(1, Math.max(0, x));
export const smooth = (a, b, x) => ((x = clamp((x - a) / (b - a))), x * x * (3 - 2 * x));
/** Rises over [a, a+up], holds, and falls over [b, b+down]. */
export const band = (t, a, up, b, down) => smooth(a, a + up, t) * (1 - smooth(b, b + down, t));
/** One soft bump starting at a, w wide. */
const bump = (t, a, w) => (t <= a || t >= a + w ? 0 : Math.sin(((t - a) / w) * Math.PI) ** 2);
const { PI, sin, cos } = Math;

/** The sun at rest. Numbers fade back to these when a clip is cut short. */
export const REST = Object.freeze({
  pitch: 0, yaw: 0, roll: 0, sx: 1, sy: 1, // the head
  lid: 0, happy: 0, wide: 0, wink: 0, worry: 0, focus: 0, lookX: 0, lookY: 0, look: 0, eyes: 1, mouth: 0, blush: 0, // the face
  collar: 1, collarTurn: 0, dark: 0, dim: 0, bright: 0, spiral: 0, pair: 0, pairTurn: 0, // the body
  ring: 0, hot: 0, warp: 0, hush: 0, // the space round it
  rush: 0, flat: 0, // the planets
  sketch: 0, draw: 0,
});

const look = (f, x, y, k) => Object.assign(f, { lookX: x, lookY: y, look: k });

export const GESTURES = {
  nod: { name: "Nod", note: "Got it", ms: 1500, at(t, f) {
    f.pitch = 0.3 * bump(t, 0.06, 0.36) + 0.2 * bump(t, 0.42, 0.34);
    f.happy = band(t, 0.1, 0.15, 0.72, 0.2);
    look(f, 0, 0, 1);
  } },
  salute: { name: "Salute", note: "On it", ms: 1500, at(t, f) {
    const wind = band(t, 0, 0.16, 0.2, 0.07), snap = band(t, 0.24, 0.08, 0.68, 0.26);
    f.sx = 1 + 0.045 * wind - 0.02 * snap;
    f.sy = 1 - 0.07 * wind + 0.035 * snap;
    f.roll = -0.2 * snap;
    f.focus = wind;
    f.wide = 0.16 * snap;
    f.collarTurn = ((8 * PI) / 15) * smooth(0.24, 0.4, t); // four notches, so it ends where it began
    look(f, 0, 0.1, 1);
  } },
  tick: { name: "Check mark", note: "All set", ms: 2200, at(t, f) {
    f.sketch = band(t, 0.06, 0.05, 0.78, 0.2);
    f.draw = smooth(0.1, 0.46, t);
    look(f, 0.8, 0.45, band(t, 0, 0.12, 0.5, 0.15));
    f.happy = band(t, 0.52, 0.14, 0.84, 0.14);
  } },
  tuck: { name: "Note taken", note: "Remembered", ms: 2300, at(t, f) {
    look(f, 0.25 * cos(t * 9) * (1 - smooth(0.3, 0.6, t)), 0.95 * (1 - smooth(0.42, 0.66, t)), band(t, 0.02, 0.12, 0.8, 0.18));
    f.wide = 0.1 * band(t, 0.05, 0.1, 0.45, 0.15);
    f.bright = 0.35 * bump(t, 0.6, 0.24);
    f.lid = band(t, 0.7, 0.1, 0.84, 0.12);
  } },
  aww: { name: "Shy", note: "Any time", ms: 2500, at(t, f) {
    const k = band(t, 0.05, 0.16, 0.76, 0.22);
    f.happy = k;
    f.blush = k;
    f.sx = f.sy = 1 - 0.045 * k;
    f.roll = 0.09 * sin(t * PI * 3.4) * k;
    f.pitch = 0.12 * k;
    look(f, -0.55, -0.65, k);
  } },
  greet: { name: "Hello", note: "A small bow and a wink", ms: 2300, at(t, f) {
    f.pitch = 0.24 * bump(t, 0.02, 0.46);
    f.roll = 0.07 * band(t, 0.44, 0.1, 0.74, 0.18);
    f.wink = band(t, 0.48, 0.07, 0.68, 0.09);
    look(f, 0, 0, 1);
  } },
  celebrate: { name: "Celebrate", note: "Good news", ms: 2500, at(t, f) {
    const k = band(t, 0.02, 0.1, 0.78, 0.2);
    f.happy = k;
    f.sy = 1 + 0.05 * sin(t * PI * 6) * k;
    f.sx = 2 - f.sy;
    f.roll = 0.07 * sin(t * PI * 5) * k;
    f.bright = 0.3 * k;
    look(f, 0, 0.1, 1);
  } },
  ponder: { name: "Ponder", note: "Hmm", ms: 3200, at(t, f) {
    const k = band(t, 0.02, 0.14, 0.82, 0.16);
    look(f, -0.6, 0.85, k);
    f.roll = 0.1 * k;
    f.lid = 0.16 * k;
  } },
  confused: { name: "Confused", note: "Something is off", ms: 2100, at(t, f) {
    const k = band(t, 0.02, 0.1, 0.72, 0.24);
    f.yaw = 0.15 * sin(t * PI * 5) * k;
    f.roll = -0.1 * k;
    f.worry = k;
    look(f, 0, 0, 1);
  } },
};

const trip = (t) => band(t, 0.05, 0.2, 0.76, 0.2);

// `big` marks the ones that fill the screen with motion.
export const SHOWS = {
  roll: { name: "Somersault", ms: 2700, at(t, f) {
    f.roll = 2 * PI * smooth(0.08, 0.84, t);
    f.lid = band(t, 0.22, 0.14, 0.62, 0.2);
    f.happy = band(t, 0.78, 0.08, 0.9, 0.08);
  } },
  yawn: { name: "Yawn", ms: 3200, at(t, f) {
    const k = band(t, 0.08, 0.26, 0.56, 0.24);
    f.sy = 1 + 0.07 * k;
    f.sx = 1 - 0.035 * k;
    f.pitch = -0.16 * k;
    f.mouth = k;
    f.lid = Math.max(0.94 * k, band(t, 0.86, 0.05, 0.92, 0.06));
  } },
  mote: { name: "Loose spark", ms: 3600, at(t, f) {
    const a = PI / 2 - 4 * PI * smooth(0.06, 0.92, t);
    look(f, 0.95 * cos(a), 0.8 * sin(a), band(t, 0.02, 0.08, 0.9, 0.08));
  } },
  orion: { name: "Orion", ms: 6500, at: starGazing },
  dipper: { name: "Big Dipper", ms: 6000, at: starGazing },
  saturn: { name: "Saturn's rings", ms: 6500, at(t, f) {
    f.ring = band(t, 0.04, 0.24, 0.78, 0.2);
    f.collar = 1 - 0.16 * f.ring;
    look(f, 0, -0.2, f.ring);
    f.happy = band(t, 0.42, 0.1, 0.62, 0.12);
  } },
  galaxy: { name: "Pocket galaxy", ms: 6200, at(t, f) {
    f.spiral = band(t, 0.05, 0.2, 0.76, 0.2);
    f.eyes = 1 - f.spiral;
  } },
  eclipse: { name: "Twin eclipse", ms: 6000, at(t, f) {
    f.pair = band(t, 0.02, 0.14, 0.82, 0.16);
    f.pairTurn = 4 * PI * smooth(0.06, 0.94, t);
    f.dim = 0.42 * f.pair * Math.abs(sin(f.pairTurn)) ** 6;
    look(f, 0, 0, 1);
  } },
  tunnel: { name: "Wormhole tunnel", big: true, ms: 7000, at(t, f) {
    f.warp = f.flat = trip(t);
    f.rush = 5 * f.warp;
    f.focus = f.warp;
    f.sx = f.sy = 1 - 0.1 * f.warp;
    look(f, 0, 0, f.warp);
  } },
  supernova: { name: "Supernova", big: true, ms: 7000, burst: 0.36, at(t, f) {
    const fall = smooth(0.03, 0.3, t), back = smooth(0.4, 0.72, t);
    const size = 1 - 0.52 * fall * (1 - back) + 0.05 * bump(t, 0.6, 0.24);
    f.sx = f.sy = size;
    f.bright = 1.1 * band(t, 0.06, 0.2, 0.3, 0.03) + 0.9 * band(t, 0.355, 0.02, 0.38, 0.3);
    f.dim = 0.9 * band(t, 0.3, 0.03, 0.345, 0.02);
    f.collar = 1 - 0.45 * fall * (1 - back);
    f.focus = 0.8 * fall * (1 - smooth(0.33, 0.36, t));
    f.wide = 0.3 * band(t, 0.38, 0.05, 0.62, 0.2);
    f.happy = band(t, 0.78, 0.07, 0.92, 0.06);
    look(f, 0, 0, 1);
  } },
  storm: { name: "Meteor storm", big: true, ms: 8000, at(t, f) {
    f.hush = band(t, 0.02, 0.14, 0.84, 0.14);
    f.dim = 0.8 * band(t, 0.06, 0.18, 0.46, 0.34);
    f.wide = 0.12 * band(t, 0.1, 0.1, 0.6, 0.2);
    look(f, 0.5, 0.75, band(t, 0.05, 0.1, 0.66, 0.16));
    f.bright = 0.35 * bump(t, 0.76, 0.2);
  } },
  fireball: { name: "Fireball", big: true, ms: 6500, at(t, f) {
    f.hush = band(t, 0.02, 0.14, 0.8, 0.18);
    f.wide = 0.16 * band(t, 0.2, 0.1, 0.72, 0.14);
    look(f, -1 + 2 * smooth(0.16, 0.76, t), 0.45 - 0.25 * t, band(t, 0.08, 0.1, 0.78, 0.12));
  } },
  blackhole: { name: "Black hole", big: true, ms: 7500, at(t, f) {
    const k = band(t, 0.05, 0.2, 0.74, 0.22);
    f.dark = f.ring = f.hot = k;
    f.rush = 17 * band(t, 0.08, 0.26, 0.66, 0.3);
    f.collar = 1 - 0.6 * k;
    f.sx = f.sy = 1 - 0.1 * k;
    f.focus = 0.6 * k;
    look(f, 0, 0.1, k);
  } },
};

function starGazing(t, f) {
  f.sketch = band(t, 0.03, 0.08, 0.82, 0.16);
  f.draw = smooth(0.08, 0.6, t);
  f.hush = 0.7 * f.sketch;
  look(f, 0.85, 0.6, band(t, 0.03, 0.08, 0.7, 0.14));
  f.happy = band(t, 0.72, 0.08, 0.86, 0.1);
}

/** The frame of a clip at t; `keep` below 1 fades it back to rest. */
export function frameOf(clip, t, keep = 1) {
  const f = { ...REST };
  clip?.at(clamp(t), f);
  if (keep < 1) for (const k in REST) if (k !== "pairTurn" && k !== "draw") f[k] = REST[k] + (f[k] - REST[k]) * keep;
  return f;
}
