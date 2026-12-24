import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { Crew, MOONS, ORBITS, SEATS, TIERS } from "./crew.js";
import { music } from "./music.js";
import * as S from "./shaders.js";
import { frameOf, GESTURES, SHOWS, smooth } from "./shows.js";

const { PI } = Math;
const TAU = PI * 2;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
const lin = (hex, k = 1) => new THREE.Color(hex).multiplyScalar(k);
const vec = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const val = (value) => ({ value });

// ---- plyst: the room it stands in, in pixels, and where the sun stands in that room
export const box = { w: 800, h: 600, cx: 400, cy: 300, ref: 800, clear: false };
const saver = { on: true };
let nextSide = 1;
const calm = matchMedia("(prefers-reduced-motion: reduce)");

// ------------------------------------------------------------- the numbers

const SUN_R = 2.6;
const ORBIT_R = Array.from({ length: ORBITS }, (_, i) => 5.3 + i * 1.32 + i * i * 0.012);
const ORBIT_W = ORBIT_R.map((r) => 1.05 * r ** -1.25);
const ORBIT_TILT = ORBIT_R.map((_, i) => ({ inc: 0.05 * Math.sin(i * 2.4 + 0.6), node: i * 2.1 }));
const orbitAngle = ORBIT_R.map(() => rand(TAU));
/** A moon's width as a share of the planet it circles. */
const MOON_SIZE = 0.5;
/** Seats round the planet in the order they fill, so two or three moons are already spread out. */
const MOON_SEAT = [0, 2, 4, 1, 3, 5];
const MOON_TILT = 0.12;
const TIMES = { flight: 2.6, moonFlight: 1.5, home: 2.9, moonHome: 1.3, breakup: 1.7 };

const STATUS = {
  working: { color: "#ffb35c", work: 1 },
  waiting: { color: "#b99cff", work: 0.35 },
  checking: { color: "#7fdcf5", work: 0.45 },
  idle: { color: "#7f95c4", work: 0.06 },
  done: { color: "#6fffb9", work: 0 },
  failed: { color: "#ff5344", work: 0 },
};
for (const s of Object.values(STATUS)) s.lin = lin(s.color);

// The stronger the model, the grander the planet: rock, ice, living world, ringed giant.
const LOOKS = {
  light: [
    { type: 3, a: "#54392e", b: "#b08668", c: "#e0bf9f", air: "#ffb38a", r: 0.34 },
    { type: 3, a: "#363a48", b: "#8a92a6", c: "#d3daea", air: "#a9b8e0", r: 0.33 },
    { type: 3, a: "#5a2f26", b: "#c0694a", c: "#f0b48a", air: "#ff9a7a", r: 0.35 },
  ],
  medium: [
    { type: 2, a: "#5f9cc4", b: "#e0f4ff", c: "#1f5f9c", air: "#a8e4ff", r: 0.45 },
    { type: 2, a: "#8a4526", b: "#e09a5e", c: "#ffdf9a", air: "#ffc48a", r: 0.44 },
    { type: 2, a: "#5a4a94", b: "#c9b8f4", c: "#33206a", air: "#c9b0ff", r: 0.45 },
  ],
  strong: [
    { type: 0, a: "#0b3f6b", b: "#3f7040", c: "#c2a468", air: "#6fb8ff", r: 0.54 },
    { type: 4, a: "#2a2344", b: "#57468c", c: "#ff5fa2", air: "#c58bff", r: 0.52 },
    { type: 0, a: "#5b2a70", b: "#c4684a", c: "#f3c676", air: "#ff9ec2", r: 0.53 },
    { type: 4, a: "#0f3638", b: "#1f6f66", c: "#5affc8", air: "#7fffe0", r: 0.52 },
  ],
  strongest: [
    { type: 1, a: "#2f5fa8", b: "#86b9ea", c: "#eef6ff", air: "#7fb8ff", r: 0.66, ring: "#cfe0f5" },
    { type: 1, a: "#c47f48", b: "#f3dfba", c: "#7d3d26", air: "#ffcf9a", r: 0.7, ring: "#f3dcb4" },
    { type: 1, a: "#a3526f", b: "#f3bfc4", c: "#5e2850", air: "#ffb0cf", r: 0.67, ring: "#f0c3b0" },
  ],
};
const nextLook = { light: 0, medium: 0, strong: 0, strongest: 0 };


// --------------------------------------------------------------- the stage

export const canvas = document.createElement("canvas");
canvas.id = "solar";
export const labels = document.createElement("div");
labels.id = "solar-labels";
const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, powerPreference: "high-performance", failIfMajorPerformanceCaveat: true });
renderer.setClearColor(0x000000, 0);
renderer.toneMapping = THREE.NoToneMapping;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 700);
const controls = new OrbitControls(camera, canvas);
Object.assign(controls, {
  enableDamping: true, dampingFactor: 0.045, enablePan: false, rotateSpeed: 0.55, zoomSpeed: 0.6,
  minDistance: 9, maxDistance: 64, minPolarAngle: 0.25, maxPolarAngle: 1.56, autoRotateSpeed: 0.22,
});

const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.17, 0.5, 1.0);
// The glow is soft anyway, so it is blurred at half the usual size.
const sizeBloom = bloom.setSize.bind(bloom);
bloom.setSize = (w, h) => sizeBloom(w / 2, h / 2);
composer.addPass(bloom);
const grade = new ShaderPass(S.GRADE);
composer.addPass(grade);

// One set of clocks and moods, shared by every material that reads them.
const U = {
  uTime: val(0), uFlow: val(0), uThink: val(0), uPulse: val(0), uPx: val(1), uDpr: val(1),
  uDark: val(0), uDim: val(0), uBright: val(0), uListen: val(0), uHush: val(0), uGlint: val(0), uSpin: val(0), uRush: val(0),
  uDeep: val(lin("#4a0a10")), uMid: val(lin("#ea4312")), uHot: val(lin("#ff9430", 1.1)),
  uWhite: val(lin("#ffeec8", 1.5)), uRose: val(lin("#d43a63")), uEye: val(lin("#6fdcff")),
  uC0: val(lin("#ffb060")), uC1: val(lin("#e0526a")), uC2: val(lin("#7a4fd8")), uC3: val(lin("#2f7be0")),
};
const share = (...names) => Object.fromEntries(names.map((n) => [n, U[n]]));
const glow = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor };
const shader = (vertexShader, fragmentShader, uniforms, extra = {}) =>
  thrift(new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms, ...extra }));
/** Picks a shader's lighter path when power saver is on. Most have only the one. */
function thrift(material) {
  if (!/SAVER/.test(material.vertexShader + material.fragmentShader)) return material;
  if (saver.on) material.defines.SAVER = "";
  else delete material.defines.SAVER;
  material.needsUpdate = true;
  return material;
}
const add = (object, order = 0) => {
  object.renderOrder = order;
  object.frustumCulled = false;
  scene.add(object);
  return object;
};

let sky;
// The far sky is painted once into a cube and never again.
{
  const room = new THREE.Scene();
  room.add(new THREE.Mesh(new THREE.SphereGeometry(50, 48, 32), shader(S.SKY_VERT, S.SKY_FRAG, {}, { side: THREE.BackSide })));
  const cube = new THREE.WebGLCubeRenderTarget(1024, { type: THREE.HalfFloatType });
  new THREE.CubeCamera(1, 100, cube).update(renderer, room);
  sky = cube.texture;
}
{
  const n = 4200, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n * 2);
  const v = vec(), tints = ["#cfe0ff", "#ffffff", "#ffe3bd", "#ffc9a0", "#a9c6ff"].map((c) => lin(c));
  for (let i = 0; i < n; i++) {
    v.randomDirection().multiplyScalar(300).toArray(pos, i * 3);
    const b = 0.12 + 1.5 * Math.random() ** 9, c = pick(tints);
    col.set([c.r * b, c.g * b, c.b * b], i * 3);
    size.set([1.5 + b * 1.7, rand(0.3, 1.9)], i * 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("aC", new THREE.BufferAttribute(col, 3));
  g.setAttribute("aS", new THREE.BufferAttribute(size, 2));
  scene.add(new THREE.Points(g, shader(S.STAR_VERT, S.STAR_FRAG, share("uTime", "uDpr", "uHush"), glow)));
}

// ----------------------------------------------------------------- the disc

/** Power saver paints the fog at half size first; it is soft, so nothing is lost. */
const fog = { room: new THREE.Scene(), half: new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }) };
/** Fractal noise painted once into a texture; the haze and the corona only look it up. */
const clouds = new THREE.WebGLRenderTarget(1024, 1024, { type: THREE.HalfFloatType, wrapS: THREE.MirroredRepeatWrapping, wrapT: THREE.MirroredRepeatWrapping, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
{
  const room = new THREE.Scene(), flat = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
  room.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), shader(S.QUAD_VERT, S.CLOUD_FRAG, {})));
  renderer.setRenderTarget(clouds);
  renderer.render(room, flat);
  renderer.setRenderTarget(null);
}
{
  const n = Math.min(innerWidth, innerHeight) < 600 ? 90000 : 240000;
  const s = new Float32Array(n * 4), hue = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = 4.2 + 43 * Math.random() ** 1.25;
    const height = (Math.random() + Math.random() + Math.random() - 1.5) * 1.5;
    s.set([a, rand(TAU), height, 0.014 + 0.05 * Math.random() ** 5], i * 4);
    hue[i] = Math.random();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute("aS", new THREE.BufferAttribute(s, 4));
  g.setAttribute("aHue", new THREE.BufferAttribute(hue, 1));
  const colors = share("uTime", "uHush", "uC0", "uC1", "uC2", "uC3");
  fog.mesh = add(new THREE.Mesh(new THREE.RingGeometry(4, 46, 128, 8), shader(S.HAZE_VERT, S.HAZE_FRAG, { ...colors, uCloud: val(clouds.texture) }, { ...glow, side: THREE.DoubleSide })), -1);
  fog.full = fog.mesh.material;
  fog.laid = shader(S.HAZE_VERT, S.FOG_FRAG, { uFog: val(fog.half.texture), uTexel: grade.uniforms.uTexel }, { ...glow, side: THREE.DoubleSide });
  fog.room.add(new THREE.Mesh(fog.mesh.geometry, fog.full));
  fog.room.children[0].frustumCulled = false;
  add(new THREE.Points(g, shader(S.DUST_VERT, S.DUST_FRAG, { ...colors, ...share("uPx") }, glow)));
}

// ------------------------------------------------------------------ the sun

/** The name on the sun's brow, painted once the page's own font is ready. */
function namePlate(text) {
  const canvas = Object.assign(document.createElement("canvas"), { width: 512, height: 256 }), g = canvas.getContext("2d");
  const plate = new THREE.CanvasTexture(canvas);
  plate.anisotropy = 8;
  const font = "500 190px 'Jost Variable'";
  document.fonts.load(font).finally(() => {
    Object.assign(g, { font, fillStyle: "#fff", textAlign: "center", letterSpacing: "8px" });
    const box = g.measureText(text);
    g.fillText(text, 260, 128 + (box.actualBoundingBoxAscent - box.actualBoundingBoxDescent) / 2);
    plate.needsUpdate = true;
  });
  return plate;
}
const face = {
  uOpen: val(0.02), uHappy: val(0), uBrow: val(0), uTilt: val(0), uEyeW: val(1), uEyeH: val(1),
  uWink: val(0), uMouth: val(0), uBlush: val(0), uEyes: val(1), uSpiral: val(0), uPair: val(0), uPairTurn: val(0),
  uName: val(namePlate("plyst")), uHeard: val(0), uGaze: val(new THREE.Vector2()), uCam: val(vec(0, 0, 8)), uFlareDir: val(vec(1, 0, 0)), uFlare: val(0),
};
const head = new THREE.Group();
head.add(new THREE.Mesh(
  new THREE.SphereGeometry(SUN_R, 192, 128),
  shader(S.SUN_VERT, S.SUN_FRAG, { ...share("uFlow", "uThink", "uPulse", "uDeep", "uMid", "uHot", "uWhite", "uEye", "uDark", "uDim", "uBright", "uListen", "uSpin"), ...face }),
));

// A collar of small plates, like the first ring of a machine built round a star.
const COLLAR_REST = 0.5;
const collar = (() => {
  const n = 150, g = new THREE.BoxGeometry(0.03, 0.15, 0.1), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = vec(0, 1, 0);
  g.setAttribute("aI", new THREE.InstancedBufferAttribute(Float32Array.from({ length: n }, (_, i) => i), 1));
  const ring = new THREE.InstancedMesh(g, shader(S.COLLAR_VERT, S.COLLAR_FRAG, share("uFlow", "uThink", "uHot", "uEye", "uListen", "uGlint")), n);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU, tall = i % 10 === 0 ? 1.7 : 1;
    q.setFromAxisAngle(up, -a);
    ring.setMatrixAt(i, m.compose(vec(Math.cos(a) * 3.42, 0, Math.sin(a) * 3.42), q, vec(1, tall, 1)));
  }
  ring.frustumCulled = false;
  const hinge = new THREE.Group();
  hinge.rotation.set(COLLAR_REST, 0, -0.1);
  hinge.add(ring);
  return { ring, hinge, turn: 0 };
})();
// The collar turns with the head but keeps its own size.
const collarMount = new THREE.Group();
collarMount.add(collar.hinge);
scene.add(head, collarMount);

const corona = add(new THREE.Mesh(
  new THREE.PlaneGeometry(SUN_R * 7, SUN_R * 7),
  shader(S.QUAD_VERT, S.CORONA_FRAG, { ...share("uFlow", "uThink", "uPulse", "uMid", "uRose", "uDark", "uDim", "uBright", "uListen", "uHush"), uCloud: val(clouds.texture) }, glow),
), 1);

/** Loops of plasma that rise off the limb, hang, and fall back somewhere else. */
const loops = Array.from({ length: 6 }, (_, i) => {
  const group = new THREE.Group(), life = val(0);
  for (let k = 0; k < 3; k++) {
    const w = 0.34 + k * 0.07, tall = 0.62 + k * 0.16;
    const arch = new THREE.CatmullRomCurve3(
      Array.from({ length: 13 }, (_, j) => vec(Math.cos((j / 12) * PI) * w, Math.sin((j / 12) * PI) * tall, (k - 1) * 0.05 * Math.sin((j / 12) * PI))),
    );
    const uniforms = { ...share("uFlow", "uHot", "uMid"), uLife: life, uSeed: val(i * 7 + k * 3.1) };
    group.add(new THREE.Mesh(new THREE.TubeGeometry(arch, 48, 0.05 + k * 0.014, 8), shader(S.LOOP_VERT, S.LOOP_FRAG, uniforms, glow)));
  }
  scene.add(group);
  return { group, life, start: -i * 1.6, length: 0, size: 1, dir: vec(0, 1, 0) };
});
const Y = vec(0, 1, 0);
function stepLoops(now, size) {
  for (const l of loops) {
    if (now - l.start > l.length) {
      const toCam = camera.position.clone().normalize();
      do l.dir.randomDirection(); while (l.dir.dot(toCam) > 0.25 || l.dir.dot(toCam) < -0.45);
      l.group.quaternion.setFromUnitVectors(Y, l.dir).multiply(new THREE.Quaternion().setFromAxisAngle(Y, rand(TAU)));
      l.size = rand(0.7, 1.55);
      l.start = now;
      l.length = rand(6, 11);
    }
    l.group.position.copy(l.dir).multiplyScalar(SUN_R * 0.965 * size);
    l.group.scale.setScalar(l.size * size);
    l.group.visible = F.dark < 0.3 && F.dim < 0.6;
    l.life.value = (now - l.start) / l.length;
  }
}

// --------------------------------------------------- props the shows bring out

const quad = new THREE.PlaneGeometry(2, 2);
const band = add(new THREE.Mesh(new THREE.RingGeometry(1.3, 2.15, 160, 1), shader(S.RING_VERT, S.BAND_FRAG, { uK: val(0), uHeat: val(0), ...share("uTime") }, { ...glow, side: THREE.DoubleSide })), 2);
band.scale.setScalar(SUN_R * 1.03);
const warp = add(new THREE.Mesh(quad, shader(S.QUAD_VERT, S.WARP_FRAG, { uK: val(0), uSize: val(new THREE.Vector2(1, 1)), ...share("uSpin") }, glow)), -2);
const SKETCHES = (() => {
  // Real star positions: right ascension and declination, in degrees.
  const sky = (ra0, dec0, scale, stars, joins) => {
    const at = stars.map(([ra, dec, size]) => [-(ra - ra0) * Math.cos((dec0 * PI) / 180) * scale, (dec - dec0) * scale, size]);
    return { wide: 0.028, color: lin("#a9ccff"), dots: at, segs: joins.map(([a, b]) => [at[a][0], at[a][1], at[b][0], at[b][1]]) };
  };
  return {
    tick: { wide: 0.3, color: lin("#6fffb9"), dots: [], segs: [[-2.4, 0.1, -0.7, -1.7], [-0.7, -1.7, 2.7, 2.3]], size: 1.7, x: 5.3, y: 1.9 },
    orion: { size: 3.5, x: 8.2, y: 2.4, ...sky(82, 0.4, 0.38,
      [[88.79, 7.41, 1.5], [81.28, 6.35, 1.2], [83.0, -0.3, 1.05], [84.05, -1.2, 1.15], [85.19, -1.94, 1.05], [78.63, -8.2, 1.6], [86.94, -9.67, 1.1], [83.78, 9.93, 0.8], [83.82, -5.39, 0.8], [72.46, 6.96, 0.8], [72.65, 8.9, 0.6], [72.8, 5.61, 0.6], [73.56, 2.44, 0.6]],
      [[0, 7], [7, 1], [1, 2], [2, 3], [3, 4], [4, 0], [4, 6], [6, 5], [5, 2], [3, 8], [1, 9], [9, 10], [9, 11], [11, 12]]) },
    dipper: { size: 3.7, x: 7.6, y: 3.4, ...sky(186, 55.6, 0.36,
      [[165.93, 61.75, 1.4], [165.46, 56.38, 1.2], [178.46, 53.69, 1.2], [183.86, 57.03, 0.9], [193.51, 55.96, 1.4], [200.98, 54.93, 1.2], [206.89, 49.31, 1.3]],
      [[0, 1], [1, 2], [2, 3], [3, 0], [3, 4], [4, 5], [5, 6]]) },
  };
})();
const sketch = add(new THREE.Mesh(quad, shader(S.QUAD_VERT, S.SKETCH_FRAG, {
  uSeg: val(Array.from({ length: 16 }, () => new THREE.Vector4())), uDot: val(Array.from({ length: 14 }, () => vec())), uSegs: val(0), uDots: val(0),
  uK: val(0), uDraw: val(0), uWide: val(0.03), uColor: val(new THREE.Color()), ...share("uTime"),
}, { ...glow, depthTest: false })), 4);
function setSketch(name) {
  const s = SKETCHES[name], u = sketch.material.uniforms;
  s.segs.forEach((v, i) => u.uSeg.value[i].set(...v));
  s.dots.forEach((v, i) => u.uDot.value[i].set(...v));
  u.uSegs.value = s.segs.length;
  u.uDots.value = s.dots.length;
  u.uWide.value = s.wide;
  u.uColor.value.copy(s.color);
  sketch.userData = s;
}

// ------------------------------------------------------------------- sparks

const SPARKS = 16000;
const sparks = (() => {
  const g = new THREE.BufferGeometry();
  const attr = { position: 3, aV: 3, aC: 3, aB: 4 };
  for (const [name, size] of Object.entries(attr)) {
    const a = new THREE.BufferAttribute(new Float32Array(SPARKS * size), size).setUsage(THREE.DynamicDrawUsage);
    if (name === "aB") for (let i = 0; i < SPARKS; i++) a.array.set([-100, 1, 0, 1], i * 4);
    g.setAttribute(name, a);
  }
  add(new THREE.Points(g, shader(S.SPARK_VERT, S.STAR_FRAG, share("uTime", "uPx"), glow)), 3);
  let next = 0, from = 0, added = 0;
  return {
    emit(p, v, color, k, life, size, drag = 1.4) {
      const at = g.attributes;
      at.position.array.set([p.x, p.y, p.z], next * 3);
      at.aV.array.set([v.x, v.y, v.z], next * 3);
      at.aC.array.set([color.r * k, color.g * k, color.b * k], next * 3);
      at.aB.array.set([U.uTime.value, life, size, drag], next * 4);
      next = (next + 1) % SPARKS;
      added++;
    },
    flush() {
      if (!added) return;
      const whole = from + added > SPARKS;
      for (const name in attr) {
        const a = g.attributes[name];
        a.clearUpdateRanges();
        if (!whole) a.addUpdateRange(from * a.itemSize, added * a.itemSize);
        a.needsUpdate = true;
      }
      from = next;
      added = 0;
    },
  };
})();
const STILL = vec(), WHITE = lin("#fff1dc"), ICE = lin("#9fdcff"), HOT = lin("#ff9a3c"), MOLTEN = lin("#ffcf80");
const tmp = vec(), vel = vec(), spot = vec(), tint = new THREE.Color();

/** A glowing point that leaves a line behind it, filled in between frames. */
function streak(from, to, color, k, life, size, gap = 0.12) {
  const n = Math.min(24, Math.max(1, Math.ceil(from.distanceTo(to) / gap)));
  for (let j = 1; j <= n; j++) sparks.emit(spot.lerpVectors(from, to, j / n), STILL, color, k, life * rand(0.8, 1.1), size);
}
function spray(at, dir, n, spread, slow, fast, color, k, life, size, drag = 1.5) {
  for (let i = 0; i < n; i++) {
    vel.randomDirection().multiplyScalar(spread).add(dir).normalize().multiplyScalar(lerp(slow, fast, Math.random() ** 1.4));
    sparks.emit(at, vel, color, k * rand(0.5, 1.3), life * rand(0.4, 1.2), size * rand(0.4, 1.3), drag);
  }
}

// The camera's own axes this frame: right, up and toward you.
const view = { right: vec(1, 0, 0), up: vec(0, 1, 0), near: vec(0, 0, 1) };
const onView = (out, x, y, depth = 0) => out.set(0, 0, 0).addScaledVector(view.right, x).addScaledVector(view.up, y).addScaledVector(view.near, depth);

// ------------------------------------------------------------------- agents

const crew = new Crew();
const bodies = new Map();
const ball = new THREE.SphereGeometry(1, 64, 48);
const ringGeo = new THREE.RingGeometry(1.3, 2.16, 128, 1);
const F = frameOf(null, 0);

const onOrbit = (out, i, angle, r = ORBIT_R[i]) => {
  const { inc, node } = ORBIT_TILT[i];
  return out.set(Math.cos(angle) * r, Math.sin(angle - node) * r * inc, Math.sin(angle) * r);
};
const seatAngle = (a) => orbitAngle[a.orbit] + SEATS[a.seat];
function circle(n, place) {
  const pos = new Float32Array((n + 1) * 3), t = new Float32Array(n + 1), v = vec();
  for (let i = 0; i <= n; i++) {
    t[i] = i / n;
    place(v, (i / n) * TAU).toArray(pos, i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("aT", new THREE.BufferAttribute(t, 1));
  return g;
}
const wakeGeos = ORBIT_R.map((_, i) => {
  const g = circle(320, (v, a) => onOrbit(v, i, a, 1));
  g.attributes.aT.array.forEach((t, k, list) => (list[k] = t * TAU - 1e-4));
  return g;
});
const moonGeo = circle(96, (v, a) => v.set(Math.cos(a), 0, Math.sin(a)));
const lineOf = (geometry, color, lit = color) =>
  add(new THREE.Line(geometry, shader(S.TRAIL_VERT, S.LINE_FRAG, { uFade: val(0), uShare: val(0), uFlowing: val(0), uColor: val(color), uLit: val(lit), ...share("uTime") }, glow)), 1);

// ---- spawning

function spawn(options = {}) {
  const helper = !!options.parent;
  const tier = options.tier ?? (helper ? "light" : TIERS[[0, 1, 1, 2, 2, 2, 3, 3][Math.floor(rand(8))]]);
  const agent = crew.spawn({
    id: options.id, tier, parent: options.parent, reviews: options.reviews,
    name: options.name ?? "",
    task: options.task ?? "",
  });
  if (!agent) return null;

  const look = { ...LOOKS[tier][helper ? nextLook[tier]++ % LOOKS[tier].length : 0] };
  if (helper) Object.assign(look, { r: bodies.get(options.parent).look.r * MOON_SIZE, ring: null });
  const u = {
    uType: val(look.type), uSeed: val(rand(3, 60)), uHeat: val(1), uWork: val(0), uFail: val(0), uDone: val(0), uTok: val(0),
    uDim: val(1), uTime: U.uTime, uA: val(lin(look.a)), uB: val(lin(look.b)), uC: val(lin(look.c)),
    uAir: val(lin(look.air)), uStatus: val(STATUS.working.lin.clone()), uGlow: val(1),
  };
  const group = new THREE.Group(), geo = ball;
  const planet = new THREE.Mesh(geo, shader(S.PLANET_VERT, S.PLANET_FRAG, u));
  const air = new THREE.Mesh(geo, shader(S.PLANET_VERT, S.AIR_FRAG, { uAir: u.uAir, uStatus: u.uStatus, uHeat: u.uHeat, uGlow: u.uGlow }, { ...glow, side: THREE.BackSide }));
  planet.rotation.set(rand(-0.4, 0.4), rand(TAU), rand(-0.45, 0.45));
  planet.scale.setScalar(look.r);
  air.scale.setScalar(look.r * 1.16);
  group.add(planet, air);

  const world = vec();
  let ring = null;
  if (look.ring) {
    ring = { uA: u.uA, uC: val(lin(look.ring)), uPos: val(world), uSeed: u.uSeed, uFade: val(0), uR: val(look.r) };
    const mesh = new THREE.Mesh(ringGeo, shader(S.RING_VERT, S.RING_FRAG, ring, { transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    mesh.rotation.set(-1.15, rand(-0.35, 0.35), 0);
    mesh.scale.setScalar(look.r);
    mesh.renderOrder = 2;
    group.add(mesh);
  }
  const halo = { uTime: U.uTime, uWait: val(0), uSel: val(0), uCheck: val(0), uColor: u.uStatus };
  const haloMesh = new THREE.Mesh(quad, shader(S.QUAD_VERT, S.HALO_FRAG, halo, glow));
  haloMesh.scale.setScalar(look.r * 3.6);
  haloMesh.renderOrder = 2;
  group.add(haloMesh);
  scene.add(group);

  // The orbit is drawn as the planet's wake: bright behind it, faint ahead.
  const wake = helper ? null : add(new THREE.Line(wakeGeos[agent.orbit], shader(S.TRAIL_VERT, S.TRAIL_FRAG, { uAng: val(0), uFade: val(0), uStatus: u.uStatus, uRush: U.uRush }, glow)));

  const label = document.createElement("div");
  label.className = "label";
  label.innerHTML = `<span class="name"></span><span class="more"></span>`;
  label.querySelector(".name").textContent = agent.name;
  label.addEventListener("click", () => select(selected === agent.id ? null : agent.id));
  labels.append(label);

  // It leaves from the sun's edge as you see it, so the flare is always in view.
  const swirl = 1.25;
  if (!helper && ![...crew.agents.values()].some((o) => o !== agent && !o.parent && o.orbit === agent.orbit)) {
    const toward = Math.atan2(camera.position.z, camera.position.x);
    orbitAngle[agent.orbit] = toward + (nextSide *= -1) * rand(1.05, 1.85) + swirl;
  }
  const target = seatAngle(agent), from = target - swirl;
  const dir = vec(Math.cos(from), rand(-0.12, 0.3), Math.sin(from)).normalize();
  if (helper) dir.copy(bodies.get(agent.parent).world).normalize();
  const body = {
    agent, look, u, group, planet, haloMesh, halo, ring, wake, label, world, from, dir, target0: target, swirl, tie: null, moons: null,
    launch: U.uTime.value + (helper ? 0.05 : 0.42), lift: dir.y * SUN_R + rand(0.4, 1.1), leaving: 0, launched: false, emit: 0,
    spin: rand(0.12, 0.3) * pick([-1, 1]), size: 1, fit: 1, moonRoom: 0, mode: null, seat: vec(), slide: null, away: vec(),
    packet: null, nextPacket: U.uTime.value + rand(5, 9), tok: { at: -10, k: 0 }, phase: rand(TAU), screen: { x: 0, y: 0, r: 0, seen: false },
  };
  bodies.set(agent.id, body);
  group.visible = false;

  if (!helper) {
    flare.dir.copy(dir);
    flare.at = U.uTime.value;
    attend(dir.clone().multiplyScalar(5), 1.5);
    mood("surprised", 1.1);
  }
  refresh();
  return agent.id;
}

function end(id, how) {
  if (!crew.end(id, how)) return false;
  if (selected === id) selected = null;
  refresh();
  return true;
}
function setStatus(id, status) {
  const ok = crew.set(id, status);
  if (ok && status === "waiting") attend(bodies.get(id).world, 1.6);
  if (ok) refresh();
  return ok;
}
/** A finished request: the planet brightens, more for bigger ones. */
function tokens(id, count) {
  const k = clamp(Math.log(Math.max(100, count) / 100) / Math.log(5000)), b = bodies.get(id);
  if (id === "sun") U.uPulse.value = Math.max(U.uPulse.value, 0.1 + 0.35 * k);
  else if (b) b.tok = { at: U.uTime.value, k: Math.max(0.2 + 0.8 * k, b.u.uTok.value) };
  return id === "sun" || !!b;
}
function dispose(body) {
  const { id, parent } = body.agent;
  for (const o of [body.group, body.wake, body.tie, body.moons]) if (o) scene.remove(o);
  body.group.traverse((o) => o.material?.dispose());
  for (const o of [body.wake, body.tie, body.moons]) o?.material.dispose();
  body.tie?.geometry.dispose();
  body.label.remove();
  bodies.delete(id);
  crew.remove(id);
  if (parent) tokens(parent, 60000);
  if (hovered === id) hovered = null;
  refresh();
}

function trail(body, dt, rate, color, k, spread, life, size) {
  body.emit += rate * dt;
  for (; body.emit >= 1; body.emit--) {
    vel.randomDirection().multiplyScalar(spread * Math.random());
    tmp.randomDirection().multiplyScalar(body.look.r * body.group.scale.x * 0.55).add(body.world);
    sparks.emit(tmp, vel, color, k * rand(0.5, 1.2), life * rand(0.5, 1.2), size * rand(0.5, 1.3));
  }
}

// ---- where everyone belongs

function modeOf(a) {
  if (a.parent) return "moon";
  if (a.reviews && a.phase !== "arriving" && bodies.has(a.reviews)) return `review:${a.reviews}`;
  return `orbit:${a.orbit}:${a.seat}`;
}
const q1 = vec(), q2 = vec();
/** The place a body is headed for right now, and how big it should be there. */
function seatOf(out, body, now) {
  const a = body.agent;
  if (a.parent) {
    const p = bodies.get(a.parent), r = moonReach(p), t = now * 0.62 + (MOON_SEAT[a.moon] / MOONS) * TAU;
    out.set(Math.cos(t) * r, Math.sin(t) * r * Math.sin(MOON_TILT), Math.sin(t) * r * Math.cos(MOON_TILT)).add(p.world);
    return p.fit;
  }
  if (a.reviews && a.phase !== "arriving" && bodies.has(a.reviews)) {
    const p = bodies.get(a.reviews), t = now * 0.5 + body.phase;
    // Further out while the work has moons, so it never passes through one.
    const r = lerp(p.look.r * p.fit * (p.ring ? 2.2 : 1.3) + 0.75, moonReach(p) + p.fit * (p.look.r * MOON_SIZE + body.look.r * 0.72 + 0.15), p.moonRoom);
    q1.copy(p.world).setY(0).normalize();
    out.copy(p.world).addScaledVector(q1, Math.cos(t) * r).addScaledVector(Y, Math.sin(t) * r * 0.8).addScaledVector(q2.crossVectors(q1, Y), Math.sin(t) * r * 0.6);
    return 0.72 * p.fit;
  }
  onOrbit(out, a.orbit, seatAngle(a));
  return 1;
}
/** How far out moons ride: clear of the planet, and of its rings if it has them. */
const moonReach = (p) => p.fit * (p.look.r * ((p.ring ? 2.16 : 1) + MOON_SIZE) + (p.ring ? 0.1 : 0.26));

function stepBody(body, dt, now) {
  const { agent, u, group } = body, home = !agent.parent;
  if (now < body.launch) return;
  if (!body.launched) launch(body);

  // A change of place glides from wherever it was.
  const mode = modeOf(agent), target = tmp.set(0, 0, 0);
  const fit = seatOf(target, body, now);
  if (mode !== body.mode) {
    if (body.mode) body.slide = { off: body.seat.clone().sub(target), t: 0 };
    body.mode = mode;
    if (body.wake) body.wake.geometry = wakeGeos[agent.orbit];
  }
  if (body.slide) {
    body.slide.t += dt / 1.6;
    if (body.slide.t >= 1) body.slide = null;
    else target.addScaledVector(body.slide.off, 1 - smooth(0, 1, body.slide.t));
  }
  body.seat.copy(target);
  body.fit = lerp(body.fit, fit, body.group.visible ? ease(3, dt) : 1);
  const orbiting = mode.startsWith("orbit") && !body.slide;
  let size = 1, wake = orbiting ? 1 : 0, angle = seatAngle(agent), gone = false;
  const pos = q1.copy(target);

  if (agent.phase === "arriving") {
    const t = clamp((now - body.launch) / (agent.parent ? TIMES.moonFlight : TIMES.flight)), k = 1 - (1 - t) ** 2.6;
    if (home) {
      angle = body.from + (body.swirl + angle - body.target0) * (1 - (1 - t) ** 2);
      onOrbit(pos, agent.orbit, angle, lerp(SUN_R * 0.9, ORBIT_R[agent.orbit], k));
      pos.y += body.lift * (1 - k);
    } else {
      const start = agent.parent ? bodies.get(agent.parent).world : q2.copy(body.dir).multiplyScalar(SUN_R * 0.9);
      pos.lerpVectors(start, target, k);
      pos.y += Math.sin(k * PI) * (agent.parent ? 0.25 : 1.5);
    }
    size = lerp(0.22, 1, smooth(0, 0.75, t));
    wake *= smooth(0.55, 1, t);
    body.world.copy(pos);
    if (dt) trail(body, dt, (agent.parent ? 50 : 150) * (1 - t * 0.75), MOLTEN, 1.7, agent.parent ? 0.15 : 0.5, agent.parent ? 0.6 : 1.5, agent.parent ? 0.045 : 0.085);
    if (t >= 1) {
      crew.land(agent.id);
      refresh();
    }
  } else {
    u.uHeat.value = Math.max(0, u.uHeat.value - dt / (agent.parent ? 2 : 5.5));
  }

  if (agent.phase === "orbiting" && home && orbiting) ride(body, pos, now);

  if (agent.phase === "leaving") {
    body.leaving += dt;
    if (agent.ending === "done") {
      const t = body.leaving / (agent.parent ? TIMES.moonHome : TIMES.home), k = smooth(0.12, 1, t) ** 1.8;
      u.uDone.value = smooth(0, 0.16, t);
      if (home && orbiting) onOrbit(pos, agent.orbit, (angle += 2.7 * k), lerp(ORBIT_R[agent.orbit], SUN_R * 0.72, k));
      else {
        const nest = agent.parent ? bodies.get(agent.parent).world : q2.copy(pos).normalize().multiplyScalar(SUN_R * 0.72);
        pos.lerp(nest, k);
        if (!agent.parent) pos.y += Math.sin(k * PI) * 1.2;
      }
      size = lerp(1, 0.3, smooth(0.55, 1, t));
      wake *= 1 - smooth(0.05, 0.4, t);
      body.world.copy(pos);
      if (dt) trail(body, dt, (60 + 130 * k) * (agent.parent ? 0.35 : 1), STATUS.done.lin, 1.3, agent.parent ? 0.12 : 0.35, agent.parent ? 0.6 : 1.3, agent.parent ? 0.045 : 0.075);
      if (t > 0.75 && !body.watched && !agent.parent) {
        body.watched = true;
        mood("happy", 2.4);
      }
      if (t >= 1) {
        if (!agent.parent) absorb(body);
        gone = true;
      }
    } else {
      const t = body.leaving / TIMES.breakup;
      u.uFail.value = smooth(0, 0.6, t);
      wake *= 1 - smooth(0.4, 1, t);
      size = 1 + 0.1 * smooth(0.75, 1, t);
      if (!calm.matches) pos.add(q2.randomDirection().multiplyScalar(0.05 * u.uFail.value * body.fit));
      body.world.copy(pos);
      if (dt) trail(body, dt, 40 + 90 * t, STATUS.failed.lin, 1.2, 0.8, 0.9, 0.06);
      if (t > 0.1 && !body.watched) {
        body.watched = true;
        attend(body.world, 2.6);
        mood("worried", 3);
        if (!agent.parent) gesture("confused", true);
      }
      if (t >= 1) {
        shatter(body);
        gone = true;
      }
    }
  }

  body.world.copy(pos);
  group.position.copy(pos);
  group.scale.setScalar(Math.max(0.001, size * body.fit));
  if (body.ring) {
    body.ring.uFade.value = 1 - smooth(0.25, 0.9, u.uHeat.value);
    body.ring.uR.value = body.look.r * group.scale.x;
  }
  body.haloMesh.quaternion.copy(camera.quaternion);
  group.visible = true;
  body.planet.rotateY(body.spin * dt * (1 + F.rush * 0.25));

  const k = ease(4, dt), s = STATUS[agent.status];
  const age = now - body.tok.at;
  u.uTok.value = body.tok.k * smooth(0, 0.3, age) * (1 - smooth(0.3, 2.6, age));
  u.uStatus.value.lerp(tint.copy(s.lin), k);
  u.uWork.value = lerp(u.uWork.value, s.work, k);
  u.uDim.value = agent.status === "idle" ? 0.6 : 1;
  u.uGlow.value = 1 + 1.1 * u.uTok.value;
  const { halo } = body;
  halo.uWait.value = lerp(halo.uWait.value, agent.status === "waiting" ? 1 : 0, k);
  halo.uCheck.value = lerp(halo.uCheck.value, agent.status === "checking" ? 1 : 0, k);
  halo.uSel.value = lerp(halo.uSel.value, selected === agent.id ? 1 : 0, ease(12, dt || 0.016));
  if (body.wake) {
    const w = body.wake.material.uniforms, a = seatAngle(agent);
    w.uAng.value = (((agent.phase === "orbiting" ? a : angle) % TAU) + TAU) % TAU;
    body.wakeFade = lerp(body.wakeFade ?? 0, wake, orbiting ? 1 : ease(5, dt));
    w.uFade.value = body.wakeFade * (agent.status === "idle" ? 0.45 : 1) * (1 - F.flat);
    body.wake.visible = body.wakeFade > 0.01;
    if (body.wake.visible) {
      body.wake.scale.setScalar(ORBIT_R[agent.orbit]);
    }
  }
  stepTies(body, dt);
  stepPacket(body, dt, now);
  if (gone) dispose(body);
}

/** The ring its moons ride, filled in as they finish, and a reviewer's line to the work. */
function stepTies(body, dt) {
  const { agent } = body, busy = crew.helpers(agent.id).length > 0;
  body.moonRoom = lerp(body.moonRoom, busy ? 1 : 0, ease(2, dt));
  if (busy && !body.moons) body.moons = lineOf(moonGeo, lin("#9fb0d8"), STATUS.done.lin);
  if (body.moons) {
    const m = body.moons, w = m.material.uniforms;
    w.uFade.value = lerp(w.uFade.value, busy && agent.phase === "orbiting" ? 1 : 0, ease(3, dt));
    w.uShare.value = lerp(w.uShare.value, agent.parts.total ? agent.parts.done / agent.parts.total : 0, ease(4, dt));
    m.position.copy(body.world);
    m.scale.setScalar(moonReach(body));
    m.rotation.x = -MOON_TILT; // the plane the moons ride in seatOf
  }
  const work = agent.reviews && agent.phase === "orbiting" ? bodies.get(agent.reviews) : null;
  if (work && !body.tie) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3));
    g.setAttribute("aT", new THREE.BufferAttribute(new Float32Array([0, 1]), 1));
    body.tie = lineOf(g, STATUS.working.lin);
    body.tie.material.uniforms.uFlowing.value = 1;
  }
  if (body.tie) {
    const f = body.tie.material.uniforms.uFade;
    f.value = lerp(f.value, work ? 1 : 0, ease(work ? 2 : 8, dt));
    if (work) {
      const p = body.tie.geometry.attributes.position;
      p.setXYZ(0, body.world.x, body.world.y, body.world.z);
      p.setXYZ(1, work.world.x, work.world.y, work.world.z);
      p.needsUpdate = true;
    }
  }
}

/** While it works, an agent now and then sends a streak of light home. */
function stepPacket(body, dt, now) {
  const { agent } = body;
  if (!body.packet) {
    if (agent.phase === "orbiting" && agent.status === "working" && now > body.nextPacket) {
      body.packet = { t: 0, from: body.world.clone(), was: body.world.clone(), bend: rand(0.5, 1.5) };
      tokens(agent.id, 10 ** rand(2.6, 5.2));
    }
    return;
  }
  const p = body.packet, nest = agent.parent && bodies.get(agent.parent);
  p.t += dt / (nest ? 0.8 : 1.5);
  const k = p.t * p.t * (3 - 2 * p.t);
  if (nest) tmp.lerpVectors(p.from, nest.world, k);
  else {
    tmp.copy(p.from).multiplyScalar(lerp(1, (SUN_R * 0.98) / p.from.length(), k));
    tmp.y += Math.sin(k * PI) * p.bend;
    tmp.applyAxisAngle(Y, -0.45 * k);
  }
  if (dt) {
    streak(p.was, tmp, STATUS.working.lin, nest ? 0.7 : 1.3, 0.2, nest ? 0.045 : 0.085, 0.05);
    if (!nest) for (let j = 0; j < 2; j++) sparks.emit(tmp, vel.randomDirection().multiplyScalar(0.12), STATUS.working.lin, 1.1, rand(0.3, 0.9), 0.06);
    p.was.copy(tmp);
  }
  if (p.t >= 1) {
    body.packet = null;
    body.nextPacket = now + rand(4, 10);
    if (!nest) U.uPulse.value = Math.max(U.uPulse.value, 0.12);
  }
}

function launch(body) {
  body.launched = true;
  if (body.agent.parent) return;
  spray(q1.copy(body.dir).multiplyScalar(SUN_R * 1.02), body.dir, calm.matches ? 40 : 190, 0.55, 0.5, 5.4, Math.random() < 0.6 ? HOT : MOLTEN, 1.6, 1.8, 0.09, 1.3);
  U.uPulse.value = Math.max(U.uPulse.value, 0.35);
}

// ---- your words on their way to the sun

/** Each message leaves the text box as a loose stream of grains in the sun's own colours and pours in through the glass. */
const LIFT = 0.16, RISE = 0.95, SPREAD = 0.6, GRAINS = 1500;
const swarms = (() => {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(GRAINS * 3), 3));
  g.setAttribute("aR", new THREE.BufferAttribute(Float32Array.from({ length: GRAINS * 4 }, () => Math.random()), 4));
  return Array.from({ length: 3 }, () => {
    const u = { uFrom: val(vec()), uWide: val(vec()), uVia: val(vec()), uTo: val(vec()), uRight: val(view.right), uUp: val(view.up), uT: val(-1), uMany: val(0), uRise: val(RISE), uSpread: val(SPREAD), ...share("uDpr", "uMid", "uHot", "uWhite") };
    const points = add(new THREE.Points(g, shader(S.SWARM_VERT, S.SWARM_FRAG, u, glow)), 3);
    points.visible = false;
    return { u, points, on: null };
  });
})();
const post = { side: 1, heardAt: -10, seen: vec() };

/** The typed line crumbles into specks that lift to the edge of the box, where the stream takes over. */
function crumble(text) {
  const say = talk.say(), around = canvas.getBoundingClientRect(), field = say.getBoundingClientRect(), line = document.createElement("span"), top = talk.dock().getBoundingClientRect().top;
  line.className = "said";
  line.textContent = text;
  Object.assign(line.style, { left: `${field.left + 14}px`, top: `${field.top}px`, lineHeight: `${field.height}px`, maxWidth: `${field.width - 28}px` });
  document.body.append(line);
  say.classList.add("sent");
  const wide = line.offsetWidth, y = field.top + field.height / 2, pad = getComputedStyle(say);
  const start = field.left + Math.max(0, (field.width + parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight) - wide) / 2);
  line.style.left = start + "px";
  const leave = (node, frames, options) => (node.animate(frames, { fill: "both", ...options }).onfinish = () => {
    node.remove();
    // The hint waits until the words are gone.
    if (!document.querySelector(".said")) say.classList.remove("sent");
  });
  leave(line, [{ opacity: 1 }, { opacity: 0 }], { duration: 300, easing: "ease-out" });
  if (!calm.matches) for (let i = 0, n = Math.round(clamp(wide / 5, 12, 60)); i < n; i++) {
    const speck = document.createElement("i"), x = start + ((i + rand()) / n) * wide, from = y + rand(-7, 7);
    speck.className = "speck";
    document.body.append(speck);
    leave(speck, [
      { transform: `translate(${x}px, ${from}px) scale(.3)`, opacity: 0 },
      { transform: `translate(${x + rand(-3, 3)}px, ${lerp(from, top, 0.35)}px) scale(1)`, opacity: 1, offset: 0.35 },
      { transform: `translate(${x + rand(-9, 9)}px, ${top - rand(2, 16)}px) scale(.7)`, opacity: 0 },
    ], { duration: rand(300, 520), delay: rand(180), easing: "ease-in" });
  }
  return { x: start + wide / 2 - around.left, y: top - 4 - around.top, half: wide / 2 };
}
/** Sends a message to the sun; `heard` runs once most of it has arrived. */
function sendMessage(text, heard) {
  if (off.has("light")) return heard();
  const swarm = swarms.find((s) => !s.on) ?? swarms[0];
  if (swarm.on) tell(swarm);
  swarm.on = { t: -LIFT, side: (post.side *= -1), told: false, heard, ...crumble(text) };
  swarm.u.uMany.value = 0.5 + 0.5 * clamp(text.length / 120);
  stepSwarm(swarm, 0);
  attend(post.seen, LIFT + RISE + SPREAD * 0.6);
}
function tell(swarm) {
  if (swarm.on.told) return;
  swarm.on.told = true;
  post.heardAt = real;
  music.chime([74]);
  swarm.on.heard();
}
function stepSwarm(swarm, dt) {
  const { on, u, points } = swarm;
  points.visible = !!on;
  if (!on) return;
  on.t += dt;
  u.uT.value = on.t;
  // From the edge of the box, just in front of the planets, to a point between the eyes.
  const len = camera.position.length(), place = (out, x) => {
    out.set((x / box.w) * 2 - 1, 1 - (on.y / box.h) * 2, 0.5).unproject(camera).sub(camera.position).normalize();
    return out.multiplyScalar((len * 0.42) / -out.dot(view.near)).add(camera.position);
  };
  place(u.uFrom.value, on.x);
  place(u.uWide.value, on.x + on.half).sub(u.uFrom.value);
  head.localToWorld(u.uTo.value.set(0, 0.06, 1).multiplyScalar(SUN_R * 0.99));
  u.uVia.value.lerpVectors(u.uFrom.value, u.uTo.value, 0.5).addScaledVector(view.right, on.side * 2);
  // The eyes follow the middle of the stream, a little more than they need to.
  const k = smooth(0, 1, (on.t - SPREAD * 0.2) / RISE);
  post.seen.set(0, 0, 0).addScaledVector(u.uFrom.value, (1 - k) ** 2).addScaledVector(u.uVia.value, 2 * k * (1 - k)).addScaledVector(u.uTo.value, k * k);
  post.seen.addScaledVector(view.near, -post.seen.dot(view.near)).multiplyScalar(2.6).addScaledVector(view.near, SUN_R);
  if (on.t >= RISE + SPREAD * 0.4) tell(swarm);
  if (on.t >= RISE * 1.2 + SPREAD) swarm.on = null;
}
function stepMessages(dt) {
  for (const s of swarms) stepSwarm(s, dt);
  // The name on its brow lights up softly: it heard you.
  const since = real - post.heardAt;
  face.uHeard.value = smooth(0, 0.22, since) * (1 - smooth(0.6, 1.9, since));
}
let homecomings = 0;
function absorb(body) {
  const dir = body.world.clone().normalize();
  spray(q1.copy(dir).multiplyScalar(SUN_R * 1.03), dir, 110, 0.9, 0.4, 3, STATUS.done.lin, 1.1, 1.4, 0.07, 1.6);
  U.uPulse.value = Math.max(U.uPulse.value, 0.7);
  flare.dir.copy(dir);
  flare.at = U.uTime.value - 0.25;
  music.chime();
  // Most homecomings get a smile; every fourth is worth a little more.
  if (++homecomings % 4 === 0) gesture("celebrate", true);
}
function shatter(body) {
  const n = body.agent.parent ? 60 : 260, size = body.fit;
  for (let i = 0; i < n; i++) {
    tmp.randomDirection();
    vel.copy(tmp).multiplyScalar(rand(0.2, 3.4) * Math.random() ** 0.6 * size);
    tmp.multiplyScalar(body.look.r * 0.8 * size).add(body.world);
    const ember = Math.random() < 0.55;
    sparks.emit(tmp, vel, ember ? STATUS.failed.lin : body.u.uB.value, ember ? rand(0.8, 2.6) : rand(0.3, 0.8), rand(0.7, 3.2), rand(0.025, 0.1), 1.5);
  }
}

// ---------------------------------------------- what the shows do to the planets

/** Moves an orbiting planet with the wormholes and the supernova; at rest it changes nothing. */
function ride(body, pos, now) {
  if (F.flat > 0.001) {
    // The tunnel: every orbit opens to face you.
    const r = Math.hypot(pos.x, pos.z), a = Math.atan2(pos.z, pos.x) - Math.atan2(view.near.z, view.near.x) + PI / 2;
    onView(q2, Math.cos(a) * r * 0.74, -Math.sin(a) * r * 0.62, 0.6 + 0.12 * Math.sin(now * 23 + body.phase * 9));
    pos.lerp(q2, F.flat);
  }
  if (blast.on) {
    // The supernova's front nudges each planet as it passes, and it swings back.
    const r = pos.length(), since = now - blast.at - (r - SUN_R) / 11;
    if (since > 0 && since < 3) pos.addScaledVector(q2.copy(pos).normalize(), 1.25 * Math.exp(-since * 1.9) * Math.sin(since * 6.2) * blast.keep / (1 + r * 0.05));
  }
}
const blast = { on: false, at: 0, keep: 1 };

// ---------------------------------------- the sun's mind: mood, gaze, gestures

const flare = { dir: face.uFlareDir.value, at: -10 };
const MOODS = {
  asleep: { open: 0.02 },
  sleepy: { open: 0.4, brow: 0.06 },
  calm: { open: 0.93 },
  listen: { open: 1, w: 1.06, h: 1.1 },
  focus: { open: 0.88, brow: 0.3, tilt: 0.42, w: 1.05, h: 0.95 },
  surprised: { open: 1.02, w: 1.1, h: 1.2 },
  happy: { open: 1, happy: 1, w: 1.08 },
  worried: { open: 0.98, brow: 0.2, tilt: -0.75, w: 0.98 },
};
const feel = { name: "asleep", until: Infinity, open: 0.02, happy: 0, brow: 0, tilt: 0, w: 1, h: 1 };
const eyes = { x: 0, y: 0, blink: 0, nextBlink: 3, again: false, wander: { x: 0, y: 0, until: 0 }, look: null, until: 0 };
const pointer = { x: 0, y: 0, px: -1e4, py: -1e4, moved: -10, inside: false };
let real = 0, surge = 0, quietSince = 0;
const awake = () => feel.until !== Infinity;

function mood(name, seconds) {
  if (!awake()) return;
  feel.name = name;
  feel.until = real + seconds;
}
/** Looks at a live position for a while, over the pointer and the wander. */
function attend(position, seconds) {
  eyes.look = position;
  eyes.until = real + seconds;
}

// ---- playing clips

export const off = new Set();
let act = null, tidy = null, idleAt = 30, lastShow = null;
/** `soft` gives way to whatever is already playing. */
function gesture(name, soft = false) {
  if (!GESTURES[name] || !awake() || (soft && act)) return false;
  return begin(GESTURES[name], name);
}
function playShow(name) {
  if (!SHOWS[name] || !awake()) return false;
  lastShow = name;
  return begin(SHOWS[name], name);
}
function begin(clip, name) {
  act = { clip, name, at: real, was: 0, cut: 0, mem: {} };
  blast.on = false;
  if (SKETCHES[name]) setSketch(name);
  return true;
}
/** Something wants the sun's attention: whatever is playing fades out over half a second. */
function cutShort() {
  if (act && !act.cut) act.cut = real;
}
const idlePool = () => Object.keys(SHOWS).filter((n) => !off.has(n) && n !== lastShow && !(calm.matches && SHOWS[n].big));

function stepAct(dt) {
  Object.assign(F, frameOf(null, 0));
  if (act) {
    const t = (real - act.at) / act.clip.ms * 1000, keep = act.cut ? 1 - smooth(0, 0.55, real - act.cut) : 1;
    if (t >= 1 || keep <= 0) {
      act = null;
      blast.on = false;
    } else {
      Object.assign(F, frameOf(act.clip, t, keep));
      blast.keep = keep;
      if (!act.cut) PROPS[act.name]?.(t, act.was, act.mem, dt);
      act.was = t;
    }
  }
  if (tidy) {
    // Tidying its memory: the collar draws tight, motes stream in, then it springs back.
    const t = real - tidy.at, k = smooth(0, 0.9, t) * (tidy.off ? 1 - smooth(0, 0.5, real - tidy.off) : 1);
    const pop = tidy.off ? Math.sin(clamp((real - tidy.off) / 0.8) * PI) : 0;
    F.sx = F.sy = F.sx * (1 - 0.14 * k + 0.05 * pop);
    F.collar *= 1 - 0.27 * k;
    F.lid = Math.max(F.lid, 0.42 * k, tidy.off ? Math.sin(clamp((real - tidy.off - 0.35) / 0.7) * PI) : 0);
    F.bright += 0.16 * k + 0.3 * pop;
    U.uGlint.value = k;
    if (dt && k > 0.3 && !tidy.off) for (tidy.rate = (tidy.rate ?? 0) + dt * 26; tidy.rate >= 1; tidy.rate--) {
      tmp.randomDirection().multiplyScalar(rand(4.6, 6.4));
      sparks.emit(tmp, vel.copy(tmp).multiplyScalar(-1.15), pick([ICE, WHITE]), 1.5, rand(0.7, 1), 0.07, 1.3);
    }
    if (tidy.off && real - tidy.off > 1.2) { tidy = null; U.uGlint.value = 0; }
  }
  // Left alone, it finds something to do.
  const alone = awake() && !act && !tidy && !busy() && !listening() && !hovered && !selected && !press && real > feel.until;
  if (!alone) idleAt = Math.max(idleAt, real + 9);
  else if (real > idleAt) {
    const pool = idlePool();
    if (pool.length) playShow(pick(pool));
    idleAt = real + rand(20, 34);
  }
}
const busy = () => real < surge;

/** Once, as a clip passes a moment. */
const passed = (t, was, at) => was < at && t >= at;
const meteors = [];
function meteor(x, y, depth, dx, dy, speed, life, size, k, color = ICE, extra = {}) {
  meteors.push({ p: onView(vec(), x, y, depth), v: onView(vec(), dx, dy).setLength(speed), t: 0, life, size, k, color, ...extra });
}
function stepMeteors(dt) {
  for (let i = meteors.length - 1; i >= 0; i--) {
    const m = meteors[i], fade = Math.sin(clamp(m.t / m.life) * PI) ** 0.6 * (m.flare?.(m.t / m.life) ?? 1);
    q1.copy(m.p);
    m.p.addScaledVector(m.v, dt);
    m.t += dt;
    if (dt) {
      streak(q1, m.p, m.color, m.k * fade, m.tail ?? 0.42, m.size, 0.06);
      sparks.emit(m.p, STILL, WHITE, m.k * 1.5 * fade, 0.05, m.size * 1.9);
      m.shed?.(m, fade);
      // Its light catches the planets it passes.
      for (const b of bodies.values()) if (!b.agent.parent && b.u.uTok.value < 0.1 && b.world.distanceTo(m.p) < 3.2) b.tok = { at: U.uTime.value, k: 0.45 };
    }
    if (m.t >= m.life) meteors.splice(i, 1);
  }
}
/** The loose sparks, meteors and debris each clip brings, by moment. */
const PROPS = {
  celebrate(t, was) {
    // Three soft fans of sparks off the top of the sun, one for each hop.
    [0.1, 0.32, 0.54].forEach((at, i) => {
      if (!passed(t, was, at)) return;
      const a = PI / 2 + (i - 1) * 0.75;
      spray(onView(q1, Math.cos(a) * 2.7, Math.sin(a) * 2.7, 0.3), onView(q2, Math.cos(a), Math.sin(a)), calm.matches ? 30 : 130, 0.75, 1, 6.5, [WHITE, MOLTEN, STATUS.done.lin][i], 2.4, 2, 0.17, 1.4);
    });
  },
  mote(t, was, mem) {
    const a = PI / 2 - 4 * PI * smooth(0.06, 0.92, t);
    follow(mem, onView(q1, Math.cos(a) * 3.9, Math.sin(a) * 3.3, 1.4), MOLTEN, 2.6 * smooth(0, 0.08, t) * (1 - smooth(0.88, 1, t)), 0.75);
  },
  tuck(t, was, mem) {
    // A loose thought is noticed, swoops in and is kept.
    const k = smooth(0.4, 0.64, t);
    if (t < 0.65) follow(mem, onView(q1, lerp(0.7 * Math.cos(t * 26), 0, k), lerp(4 + 0.3 * Math.sin(t * 26), 0.1, k), lerp(1, SUN_R, k)), ICE, 2 * smooth(0, 0.1, t), 0.35);
  },
  ponder(t, was, mem) {
    const a = t * 15;
    follow(mem, onView(q1, -2.7 + Math.cos(a) * 0.6, 3.1 + t * 0.7 + Math.sin(a) * 0.3, 0.6), ICE, 1.7 * smooth(0.04, 0.16, t) * (1 - smooth(0.82, 0.97, t)), 0.4);
  },
  supernova(t, was, mem, dt) {
    if (dt && t > 0.05 && t < 0.3) for (let i = 0; i < 5; i++) {
      tmp.randomDirection().multiplyScalar(rand(3.4, 6));
      sparks.emit(tmp, vel.copy(tmp).multiplyScalar(-1.3), pick([HOT, MOLTEN]), 1.3, 0.7, 0.07, 1.3);
    }
    if (!passed(t, was, SHOWS.supernova.burst)) return;
    const n = calm.matches ? 120 : 2400, at = STILL;
    for (let i = 0; i < n; i++) {
      vel.randomDirection().multiplyScalar(i % 3 ? rand(4, 17) : rand(15, 20));
      sparks.emit(at, vel, i % 5 === 0 ? ICE : i % 2 ? HOT : MOLTEN, rand(1.2, 3.4), rand(1.4, 4), rand(0.07, 0.24), rand(0.7, 1.2));
    }
    Object.assign(blast, { on: true, at: U.uTime.value });
    U.uPulse.value = 0.8;
  },
  storm(t, was, mem, dt) {
    mem.due = (mem.due ?? 0) + (t > 0.08 && t < 0.72 ? dt * 8 : 0);
    for (; mem.due >= 1; mem.due--) {
      const near = Math.random() < 0.2, x = rand(-9, 24);
      if (x < 14 && t > 0.3 && Math.random() < 0.4) {
        // Some fall into the sun and give it its light back.
        const from = onView(vec(), rand(6, 13), rand(8, 11), rand(-3, 3));
        meteors.push({ p: from, v: from.clone().multiplyScalar(-1).setLength(17), t: 0, life: (from.length() - SUN_R) / 17, size: 0.08, k: 1.8, color: MOLTEN });
      } else meteor(x, rand(9, 12), near ? rand(4, 7) : rand(-12, -4), -0.72, -0.69, rand(20, 28), rand(0.7, 1.1), near ? 0.12 : 0.1, near ? 1.8 : 1.6);
    }
  },
  fireball(t, was, mem) {
    if (passed(t, was, 0.07)) meteor(-4, 8, -7, -0.6, -0.5, 18, 0.7, 0.07, 1.3);
    if (passed(t, was, 0.12)) meteor(9, 9, -8, -0.7, -0.5, 18, 0.7, 0.07, 1.3);
    if (!passed(t, was, 0.17)) return;
    meteor(-18, 6.4, -5.5, 1, -0.17, 9.4, 3.9, 0.3, 2.1, HOT, {
      tail: 1.1,
      flare: (k) => 0.7 + 0.8 * Math.max(...[0.3, 0.55, 0.78].map((c) => Math.exp(-(((k - c) / 0.05) ** 2)))),
      shed(m, fade) {
        for (let i = 0; i < 3; i++) sparks.emit(m.p, vel.randomDirection().multiplyScalar(0.8).addScaledVector(m.v, -0.06), pick([HOT, MOLTEN]), 1.2 * fade, rand(0.6, 2), rand(0.03, 0.09));
        if (fade > 1.3 && Math.random() < 0.3) sparks.emit(m.p, vel.randomDirection().multiplyScalar(1.6).addScaledVector(m.v, 1.05), WHITE, 1.8, rand(0.5, 1), 0.09, 0.7);
      },
    });
    attend(meteors.at(-1).p, 3.4);
  },
};
function follow(mem, at, color, k, tail) {
  if (mem.was && k > 0.01) {
    streak(mem.was, at, color, k * 0.62, tail, 0.1, 0.05);
    sparks.emit(at, STILL, WHITE, k * 1.2, 0.07, 0.2);
  }
  (mem.was ??= vec()).copy(at);
}

// ---- listening


const talk = { say: () => null, dock: () => null };
const listening = () => !!talk.say()?.value.trim() && document.activeElement === talk.say();
let heard = 0;

const local = vec(), want = new THREE.Vector2();
function gazeAt(position) {
  head.worldToLocal(local.copy(position));
  const l = Math.hypot(local.x, local.y) || 1, k = Math.min(1, l / 5);
  return want.set((local.x / l) * k, (local.y / l) * k);
}

const mind = { aim: new THREE.Object3D(), base: new THREE.Quaternion(), lean: 0, placed: false };
const turn = new THREE.Quaternion(), euler = new THREE.Euler();
function stepSun(dt) {
  const working = crew.count("working"), hears = listening();
  if (hears && act && !act.cut && SHOWS[act.name]) cutShort();
  if (crew.count() || busy() || hears || act) quietSince = real;
  U.uThink.value = lerp(U.uThink.value, busy() ? 1 : hears ? 0.02 : Math.min(0.42, working * 0.07), ease(busy() ? 2.6 : 1.3, dt));
  heard = lerp(heard, hears ? 1 : 0, ease(hears ? 1.8 : 2.4, dt));
  // While it listens the light takes one slow breath every six seconds.
  U.uListen.value = heard * (0.32 + 0.2 * Math.sin((real / 6) * TAU));
  U.uFlow.value += dt * (0.045 + 0.12 * U.uThink.value) * (1 - 0.65 * heard);
  U.uSpin.value += dt * (1.2 + 1.5 * F.warp);
  U.uPulse.value *= Math.exp(-2.6 * dt);
  U.uRush.value = clamp(F.rush / 10);
  for (const [k, u] of [["dark", U.uDark], ["dim", U.uDim], ["bright", U.uBright], ["hush", U.uHush]]) u.value = F[k];
  const f = U.uTime.value - flare.at;
  face.uFlare.value = f < 0 ? 0 : f < 0.42 ? smooth(0, 0.42, f) : Math.exp(-(f - 0.42) * 1.9);

  if (awake() && real > feel.until) feel.name = "calm";
  let name = feel.name;
  if (name === "calm") name = busy() ? "focus" : hears ? "listen" : real - quietSince > 14 ? "sleepy" : "calm";
  const m = { open: 1, happy: 0, brow: 0, tilt: 0, w: 1, h: 1, ...MOODS[name] };
  for (const k in m) feel[k] = lerp(feel[k], m[k], ease(k === "open" && name === "sleepy" ? 1.5 : 10, dt));

  eyes.nextBlink -= dt;
  if (eyes.nextBlink <= 0) {
    eyes.blink += dt / 0.17;
    if (eyes.blink >= 1) {
      eyes.blink = 0;
      eyes.again = !eyes.again && Math.random() < 0.18;
      eyes.nextBlink = eyes.again ? 0.08 : rand(2.2, 6);
    }
  }
  const happy = Math.max(feel.happy, F.happy), shut = Math.sin(eyes.blink * PI) * (1 - happy);

  const watched = hovered ?? selected;
  if (hears) want.set(0, -0.12);
  else if (real < eyes.until && eyes.look) gazeAt(eyes.look);
  else if (pointer.inside && real - pointer.moved < 2.5) want.set(clamp(pointer.x * 1.25, -1, 1), clamp(pointer.y * 1.25, -1, 1));
  else if (watched && bodies.has(watched)) gazeAt(bodies.get(watched).world);
  else {
    const w = eyes.wander;
    if (real > w.until) {
      const still = Math.random() < 0.35;
      w.x = still ? 0 : rand(-0.7, 0.7);
      w.y = still ? 0 : busy() ? rand(0.1, 0.7) : rand(-0.35, 0.4);
      w.until = real + (busy() ? rand(0.5, 1.3) : rand(1.2, 3.6));
    }
    want.set(w.x, w.y);
  }
  want.x = lerp(want.x, F.lookX, F.look);
  want.y = lerp(want.y, F.lookY, F.look);
  const g = ease(9, dt);
  eyes.x = lerp(eyes.x, want.x, g);
  eyes.y = lerp(eyes.y, want.y, g);

  // The head follows you, turns a little after its own eyes, and carries the gesture on top.
  mind.aim.up.copy(view.up);
  mind.aim.lookAt(q1.copy(view.near).addScaledVector(view.right, eyes.x * 0.3).addScaledVector(view.up, eyes.y * 0.2 - 0.03 + Math.sin(real * 0.7) * 0.012 * (1 - heard)));
  mind.lean = lerp(mind.lean, name === "worried" ? 0.1 : name === "focus" ? -0.05 : 0, ease(3, dt));
  mind.aim.rotateZ(mind.lean);
  mind.base.slerp(mind.aim.quaternion, mind.placed ? ease(4.5, dt) : 1);
  mind.placed = true;
  head.quaternion.copy(mind.base).multiply(turn.setFromEuler(euler.set(F.pitch, F.yaw, F.roll)));
  head.scale.set(F.sx, F.sy, (F.sx + F.sy) / 2);
  head.updateMatrixWorld();

  // Listening, the collar swings up to frame the face.
  collarMount.quaternion.copy(head.quaternion);
  collar.hinge.rotation.x = lerp(COLLAR_REST, PI / 2, smooth(0, 1, heard));
  collar.hinge.scale.setScalar(Math.max(0.05, F.collar));
  collar.turn += dt * (0.05 + 0.3 * U.uThink.value) * (1 - heard);
  collar.ring.rotation.y = collar.turn + F.collarTurn;

  face.uOpen.value = Math.max(0.02, feel.open * (1 - shut) * (1 - F.lid));
  face.uHappy.value = happy;
  face.uBrow.value = Math.max(lerp(feel.brow, 0.2, F.worry), 0.3 * F.focus);
  face.uTilt.value = lerp(lerp(feel.tilt, 0.42, F.focus), -0.75, F.worry);
  face.uEyeW.value = feel.w * (1 + F.wide * 0.6);
  face.uEyeH.value = feel.h * (1 + F.wide);
  for (const [k, u] of [["wink", face.uWink], ["mouth", face.uMouth], ["blush", face.uBlush], ["eyes", face.uEyes], ["spiral", face.uSpiral], ["pair", face.uPair], ["pairTurn", face.uPairTurn]]) u.value = F[k];
  face.uGaze.value.set(eyes.x, eyes.y);
  head.worldToLocal(face.uCam.value.copy(camera.position)).divideScalar(SUN_R);
  corona.quaternion.copy(camera.quaternion);
  corona.scale.setScalar(F.sx);

  // Props: the ring, the wormhole behind everything, and the drawing beside it.
  const b = band.material.uniforms;
  band.visible = F.ring > 0.002;
  b.uK.value = F.ring;
  b.uHeat.value = F.hot;
  if (F.hot > 0) band.rotation.set(-PI / 2, 0, 0);
  else {
    band.quaternion.copy(mind.base);
    band.rotateX(-1.24);
    band.rotateY(0.14);
  }
  band.scale.setScalar(SUN_R * 1.03 * lerp(1.25, 1, smooth(0, 1, F.ring)));
  const w = warp.material.uniforms, depth = 9, tall = 2 * Math.tan((camera.fov * PI) / 360) * (camera.position.length() + depth);
  warp.visible = F.warp > 0.002;
  w.uK.value = F.warp;
  w.uSize.value.set(tall * camera.aspect * 1.25, tall * 1.25);
  warp.position.copy(view.near).multiplyScalar(-depth);
  warp.quaternion.copy(camera.quaternion);
  warp.scale.set(w.uSize.value.x / 2, w.uSize.value.y / 2, 1);
  sketch.visible = F.sketch > 0.002;
  if (sketch.visible) {
    const s = sketch.userData, narrow = camera.aspect < 1;
    onView(sketch.position, narrow ? 0 : s.x, narrow ? 5.2 : s.y, 1);
    sketch.quaternion.copy(camera.quaternion);
    sketch.scale.setScalar(s.size * (narrow ? 0.68 : 1));
    sketch.material.uniforms.uK.value = F.sketch;
    sketch.material.uniforms.uDraw.value = F.draw;
  }
}

// ------------------------------------------------------- pointer and labels

let hovered = null, selected = null, press = null, zoomed = false;
canvas.addEventListener("wheel", () => (zoomed = true), { passive: true });
canvas.addEventListener("touchstart", (e) => (zoomed ||= e.touches.length > 1), { passive: true });
canvas.addEventListener("dblclick", () => (zoomed = false));

function select(id) {
  selected = id;
  refresh();
}
function nearest(x, y) {
  let best = null, dist = Infinity;
  for (const [id, b] of bodies) {
    if (!b.screen.seen || b.agent.ending) continue;
    const d = Math.hypot(b.screen.x - x, b.screen.y - y);
    if (d < b.screen.r + (b.agent.parent ? 7 : 16) && d < dist) [best, dist] = [id, d];
  }
  return best;
}

const sunAt = { x: 0, y: 0, r: 0 };
const at = (e) => {
  const r = canvas.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
};
addEventListener("pointermove", (e) => {
  const half = box.h / 2, [x, y] = at(e);
  Object.assign(pointer, { x: (x - sunAt.x) / half, y: -(y - sunAt.y) / half, px: x, py: y, moved: real, inside: true, onStage: e.target === canvas });
});
document.addEventListener("pointerleave", () => Object.assign(pointer, { inside: false, onStage: false }));
canvas.addEventListener("pointerdown", (e) => (press = { x: e.clientX, y: e.clientY }));
canvas.addEventListener("pointerup", (e) => {
  if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 6) {
    const [x, y] = at(e), hit = nearest(x, y);
    // A tap on the sun itself and it shows you something.
    if (!hit && !selected && !act && Math.hypot(x - sunAt.x, y - sunAt.y) < sunAt.r) {
      const pool = idlePool();
      if (pool.length) playShow(pick(pool));
    }
    select(hit);
  }
  press = null;
});

function stepLabels() {
  const w = box.w, h = box.h, perPx = h / 2 / Math.tan((camera.fov * PI) / 360);
  const crowded = crew.count() > (w < 700 ? 5 : 11);
  tmp.set(0, 0, 0).project(camera);
  Object.assign(sunAt, { x: (tmp.x * 0.5 + 0.5) * w, y: (0.5 - tmp.y * 0.5) * h, r: (SUN_R * perPx) / camera.position.length() + 8 });
  hovered = pointer.onStage && !press ? nearest(pointer.px, pointer.py) : null;
  canvas.style.cursor = hovered ? "pointer" : "";
  const busyShow = Math.max(F.flat, F.dark) > 0.3;
  const taken = [];
  for (const [id, b] of bodies) {
    const p = tmp.copy(b.world), d = p.distanceTo(camera.position), a = b.agent;
    // Hidden once the sun stands between it and you.
    const t = clamp(camera.position.dot(vel.copy(camera.position).sub(p)) / (d * d));
    const near = vel.copy(camera.position).lerp(p, t).length();
    p.project(camera);
    const s = b.screen;
    s.x = (p.x * 0.5 + 0.5) * w;
    s.y = (0.5 - p.y * 0.5) * h;
    s.r = (b.look.r * b.group.scale.x * perPx) / d;
    s.seen = b.group.visible && p.z < 1 && near > SUN_R * 0.99;
    const drop = lerp((b.ring ? 1.5 : 1.25) * s.r, ((moonReach(b) * 0.52 + b.look.r * b.fit * MOON_SIZE) * perPx) / d, b.moonRoom) + 7;
    // Nor does a name sit on the sun's face.
    const behind = d > camera.position.length() && Math.hypot(s.x - sunAt.x, s.y + drop + 11 - sunAt.y) < sunAt.r;
    const open = id === hovered || id === selected;
    const wanted = open || (!a.parent && !a.reviews && (!crowded || a.status === "waiting"));
    let show = s.seen && a.phase !== "arriving" && (!behind || open) && wanted && !(busyShow && !open);
    // Two names never print over each other: the agent that came first keeps its own.
    const half = 14 + a.name.length * 4;
    if (show && !open) show = !taken.some((t) => Math.abs(t.x - s.x) < t.half + half && Math.abs(t.y - s.y - drop) < 19);
    if (box.avoid?.some((r) => s.x + half > r.left && s.x - half < r.right && s.y + drop + 24 > r.top && s.y + drop < r.bottom)) show = false;
    if (show) taken.push({ x: s.x, y: s.y + drop, half });
    b.label.classList.toggle("show", show);
    b.label.classList.toggle("open", open);
    b.label.style.transform = `translate(-50%, 0) translate(${s.x.toFixed(1)}px, ${(s.y + drop).toFixed(1)}px)`;
  }
}

function refresh() {
  for (const b of bodies.values()) {
    const a = b.agent, st = STATUS[a.status];
    b.label.style.setProperty("--c", st.color);
    b.label.querySelector(".name").textContent = a.name;
    b.label.querySelector(".more").textContent = a.task;
  }
}

// ---- the loop, for a place in a window instead of a whole page
export const pace = { dpr: Math.min(devicePixelRatio, 2), frames: 0 };
const homeView = vec(0, 9.2, 20.8);
const place = { home: homeView.clone() };
export function resize() {
  const { w, h, cx, cy } = box;
  camera.aspect = w / h;
  camera.setViewOffset(w, h, w / 2 - cx, h / 2 - cy, w, h);
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(pace.dpr);
  renderer.setSize(w, h, false);
  composer.setPixelRatio(pace.dpr);
  composer.setSize(w, h);
  fog.half.setSize(Math.ceil((w * pace.dpr) / 2), Math.ceil((h * pace.dpr) / 2));
  U.uPx.value = (h * pace.dpr) / 2 / Math.tan((camera.fov * PI) / 360);
  U.uDpr.value = pace.dpr;
  // The sun's size follows the free room, not the window's height: `ref` is the height at which it is as designed.
  place.home = homeView.clone().multiplyScalar(h / box.ref);
  scene.background = box.clear ? null : sky;
  grade.uniforms.uClear.value = box.clear ? 1 : 0;
}
fog.mesh.material = fog.laid;
bloom.blendMaterial.visible = false;
grade.uniforms.tGlow.value = bloom.renderTargetsHorizontal[0].texture;
let stirred = -9, rate = 1;
for (const e of ["pointermove", "pointerdown", "wheel", "keydown"]) addEventListener(e, () => (stirred = real), { passive: true });
/** Nothing quick on screen and nobody at the mouse. */
export const quiet = () => !act && !swarms.some((x) => x.on) && !tidy && !press && !meteors.length && real - stirred > 1.5
  && ![...bodies.values()].some((b) => b.slide || (!b.agent.parent && b.agent.phase !== "orbiting"));
export function step(dt) {
  real += dt;
  rate = lerp(rate, hovered ? 0.12 : 1, ease(7, dt));
  const slow = dt * rate;
  U.uTime.value += slow;
  const now = U.uTime.value;
  let homeReach = 4.6;
  for (const a of crew.agents.values()) if (!a.parent) homeReach = Math.max(homeReach, ORBIT_R[a.orbit]);
  if (!zoomed) camera.position.setLength(lerp(camera.position.length(), place.home.length() * clamp(homeReach / 10, 1, 2.4), ease(0.7, dt)));
  controls.autoRotate = !calm.matches && !hovered && !selected && !press && !act?.clip.big;
  controls.update(dt);
  camera.updateMatrixWorld();
  view.right.setFromMatrixColumn(camera.matrixWorld, 0);
  view.up.setFromMatrixColumn(camera.matrixWorld, 1);
  view.near.setFromMatrixColumn(camera.matrixWorld, 2);
  stepAct(slow);
  for (let i = 0; i < ORBITS; i++) orbitAngle[i] += ORBIT_W[i] * slow * (1 + F.rush);
  stepSun(dt);
  stepLoops(now, F.sx);
  stepMessages(dt);
  stepMeteors(slow);
  for (const body of [...bodies.values()]) stepBody(body, slow, now);
  music.level = lerp(music.level, clamp(crew.count("working") / 8), ease(0.5, dt));
  sparks.flush();
  stepLabels();
}
export function draw() {
  grade.uniforms.uTime.value = real;
  grade.uniforms.uTexel.value.set(1 / canvas.width, 1 / canvas.height);
  renderer.setRenderTarget(fog.half);
  renderer.render(fog.room, camera);
  composer.render(0.016);
  pace.frames++;
}
/** Moves time on without drawing, so a still picture can start from any moment. */
export function skip(seconds) {
  for (let t = 0; t < seconds; t += 0.04) step(0.04);
}
export function home() {
  camera.position.copy(place.home);
  controls.update(0);
  zoomed = false;
}
export function wake(on) {
  if (on && !awake()) {
    feel.name = "calm";
    feel.until = 0;
    eyes.nextBlink = 2.6;
    U.uPulse.value = 0.4;
    gesture("greet");
  }
  if (!on) {
    Object.assign(feel, { name: "asleep", until: Infinity });
    act = null;
  }
}
const ANSWERS = [
  [/^((thanks|thank you|thx)\b.*|(good|great|nice) (job|work|one)|well done|nice|great|perfect|love (it|this|you))[^a-z]*$/i, "aww"],
  [/^(hi|hey|hello|good (morning|afternoon|evening))( (there|sun|again))?[^a-z]*$/i, "greet"],
  [/\b(remember|note that|keep in mind)\b/i, "tuck"],
  [/^(ok|okay|yes|sure|fine|got it)\b[.! ]*$/i, "nod"],
];
export function hear(text, then) {
  sendMessage(text, () => {
    const said = text.replace(/[, ]*\bplyst\b/i, "").trim();
    const answer = ANSWERS.find(([words]) => words.test(said || "hi"))?.[1];
    gesture(answer ?? (text.endsWith("?") ? "ponder" : "salute"));
    if (!answer) surge = real + 1.9;
    then?.(answer);
  });
}
export const words = (say, dock) => Object.assign(talk, { say, dock });
/** The show or gesture it is acting out, or "". */
export const playing = () => act?.name ?? "";
export const solar = {
  spawn, set: setStatus, finish: (id) => end(id, "done"), fail: (id) => end(id, "failed"), tokens, gesture, play: playShow,
  agents: () => [...crew.agents.values()],
  tell(id, name, task) {
    const a = crew.agents.get(id);
    if (a) Object.assign(a, { name, task });
    refresh();
  },
};

/** Nothing on the sun's face but its eyes, wide open or asleep. */
export const calmFace = () => !act && !tidy && !swarms.some((x) => x.on) && real > surge + 1 && eyes.blink === 0;
