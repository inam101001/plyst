// Calm music the page writes as it plays: a low drone, slow chords and a few
// soft keys, more of them as more agents work. No recordings, no downloads.

const hz = (note) => 440 * 2 ** ((note - 69) / 12);
// Bass note, then the chord above it. D minor and its neighbours, wide apart.
const CHORDS = [[38, 57, 60, 64, 65], [34, 57, 62, 65, 72], [41, 57, 60, 64, 67], [36, 55, 57, 62, 64], [31, 58, 62, 65, 69], [33, 55, 60, 64, 69]];
const NEXT = [[1, 2, 4], [2, 3], [3, 4, 0], [0, 1, 5], [3, 1, 0], [1, 0]];
const SCALE = [62, 65, 67, 69, 72, 74, 77, 79, 81, 84];
export const BAR = 8;

function voice(ctx, out, { note, at, len, gain, attack, partials, cut = 2400 }) {
  const env = ctx.createGain(), low = ctx.createBiquadFilter();
  low.type = "lowpass";
  low.frequency.value = cut;
  env.gain.setValueAtTime(0.0001, at);
  env.gain.exponentialRampToValueAtTime(gain, at + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, at + len);
  low.connect(env).connect(out);
  for (const [ratio, share, type = "sine", cents = 0] of partials) {
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = type;
    osc.frequency.value = hz(note) * ratio;
    osc.detune.value = cents;
    g.gain.value = share;
    osc.connect(g).connect(low);
    osc.start(at);
    osc.stop(at + len + 0.05);
  }
}
const KEYS = [[1, 0.8], [2, 0.22], [3, 0.07], [1, 0.3, "sine", 5]];
const key = (ctx, out, note, at, gain) => voice(ctx, out, { note, at, len: 4.2, gain, attack: 0.012, partials: KEYS });

/** Writes one bar at time `at`; `level` is 0 (nobody working) to 1 (a full house). */
export function playBar(ctx, out, at, chord, level, rnd = Math.random) {
  const [bass, ...notes] = CHORDS[chord];
  voice(ctx, out, { note: bass, at, len: BAR * 1.35, gain: 0.16, attack: 2.2, cut: 420, partials: [[1, 0.8], [2, 0.25, "triangle"]] });
  for (const note of notes)
    voice(ctx, out, { note, at: at + rnd() * 0.6, len: BAR * 1.4, gain: 0.034, attack: 2.8, cut: 700 + 500 * level, partials: [[1, 0.5, "triangle", -6], [1, 0.5, "triangle", 6], [0.5, 0.25]] });
  const tune = SCALE.filter((n) => notes.some((c) => (n - c) % 12 === 0) || rnd() < 0.25);
  const count = 1 + Math.round(level * 6 * (0.6 + 0.4 * rnd()));
  let i = Math.floor(rnd() * tune.length);
  for (let k = 0; k < count; k++) {
    const beat = Math.floor((k + rnd() * 0.6) * (16 / count)) * (BAR / 16);
    key(ctx, out, tune[i], at + beat + rnd() * 0.03, 0.05 + 0.035 * rnd());
    i = Math.min(tune.length - 1, Math.max(0, i + Math.floor(rnd() * 5) - 2));
  }
}

/** The room every note plays in. Returns its input. */
export function room(ctx, volume) {
  const dry = ctx.createGain(), wet = ctx.createGain(), hall = ctx.createConvolver(), master = ctx.createGain(), limit = ctx.createDynamicsCompressor();
  const n = Math.floor(ctx.sampleRate * 3.6), tail = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = tail.getChannelData(c);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3.2;
  }
  hall.buffer = tail;
  dry.gain.value = 0.75;
  wet.gain.value = 0.55;
  master.gain.value = volume;
  const input = ctx.createGain();
  input.connect(dry).connect(limit);
  input.connect(hall).connect(wet).connect(limit);
  limit.connect(master).connect(ctx.destination);
  return { input, master };
}

/** Freezes a fade where it is, so the next one starts without a click. */
const hold = (g, at) => (g.cancelAndHoldAtTime ?? g.cancelScheduledValues).call(g, at);

export class Music {
  on = false;
  level = 0;
  volume = 1;
  #ctx; #room; #timer; #chord = 0; #due = 0;

  toggle(on = !this.on) {
    this.on = on;
    clearInterval(this.#timer);
    if (on) {
      this.#ctx = new AudioContext();
      this.#room = room(this.#ctx, 0.0001);
      this.#room.master.gain.exponentialRampToValueAtTime(this.volume, this.#ctx.currentTime + 2.5);
      this.#due = this.#ctx.currentTime + 0.15;
      this.#write();
      this.#timer = setInterval(() => this.#write(), 500);
    } else if (this.#ctx) {
      const ctx = this.#ctx, g = this.#room.master.gain;
      hold(g, ctx.currentTime);
      g.setTargetAtTime(0, ctx.currentTime, 0.35);
      setTimeout(() => ctx.close(), 1800);
      this.#ctx = null;
    }
  }
  #write() {
    const now = this.#ctx.currentTime;
    if (this.#due < now) this.#due = now + 0.1; // a sleeping tab leaves a gap, not a pile-up
    while (this.#due < now + 1.5) {
      playBar(this.#ctx, this.#room.input, this.#due, this.#chord, this.level);
      const next = NEXT[this.#chord];
      this.#chord = next[Math.floor(Math.random() * next.length)];
      this.#due += BAR;
    }
  }
  setVolume(v) {
    this.volume = Math.max(0.0001, v);
    if (!this.#ctx) return;
    const g = this.#room.master.gain, now = this.#ctx.currentTime;
    hold(g, now);
    g.setTargetAtTime(this.volume, now, 0.1);
  }
  /** Two soft notes when an agent comes home, one when a message arrives. */
  chime(notes = [81, 86]) {
    if (!this.#ctx) return;
    const t = this.#ctx.currentTime + 0.02;
    notes.forEach((note, i) => key(this.#ctx, this.#room.input, note, t + i * 0.18, 0.05 - i * 0.005));
  }
}

/** The one player: the setting turns it on, the scene adds its chimes. */
export const music = new Music();
