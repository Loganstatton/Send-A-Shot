// GENESIS world renderer: turns the simulation's tile data into a continuous 3D landscape.
// Everything drawn here comes from /api/map and /api/state. The grid stays the simulation's truth;
// the renderer only smooths it into terrain, and never shows things the simulation does not have.
import * as THREE from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Humanoid } from "./humanoid.js";
import { DogBody } from "./dog.js";
import { WildBody } from "./fauna.js";
import { EnvKit } from "./env.js";
import { CloudDeck, PostFX } from "./atmosphere.js";
import { PROFILES, profileId, DynamicResolution, FrameStats, gpuName } from "./graphics.js";
import { Assets } from "./assets.js";
import { makeTerrainMaterial } from "./terrainmat.js";
import { Forest } from "./trees.js";

export const T = 4;          // world units per simulation tile
const R = 3;                 // terrain vertices per tile edge
const WATER_TILES = "or";    // lake, river (sea is the global plane)

// ---------------------------------------------------------------- small deterministic helpers
function hash(n) { n = (n ^ 61) ^ (n >>> 16); n = n + (n << 3); n = n ^ (n >>> 4); n = Math.imul(n, 0x27d4eb2d); n = n ^ (n >>> 15); return (n >>> 0) / 4294967296; }
function h2(a, b) { return hash(Math.imul(a, 73856093) ^ Math.imul(b, 19349663)); }
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const s = t => t * t * (3 - 2 * t), u = s(xf), v = s(yf);
  const a = h2(xi, yi), b = h2(xi + 1, yi), c = h2(xi, yi + 1), d = h2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, o = 4) { let s = 0, a = 0.5, f = 1; for (let i = 0; i < o; i++) { s += a * vnoise(x * f, y * f); f *= 2.03; a *= 0.5; } return s; }
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const col = hex => new THREE.Color(hex);

const PALETTE = {
  summer: { g: col("#5d7a37"), f: col("#3a5527"), b: col("#cdbd8c"), k: col("#6e6a62"), M: col("#75706a"), c: col("#5d5850"), s: col("#5c4631"), "~": col("#4f5a4c"), o: col("#4d4a36"), r: col("#57513a") },
  autumn: { g: col("#857a3b"), f: col("#5a4f26") },
  winter: { g: col("#7d7a62"), f: col("#4a4a34") },
  spring: { g: col("#6a8f3c"), f: col("#3f6229") },
};
const SNOW = col("#e9eef3"), FROST = col("#b9c6cf"), DEEP = col("#2e3c44"), ROCKY = col("#625d55");

// ---------------------------------------------------------------- the renderer
export class World3D {
  static debugHour = (() => { const h = new URLSearchParams(location.search).get("hour"); return h === null ? null : +h; })(); // preview aid: ?hour=12
  constructor(canvas, { onPick, onDoublePick } = {}) {
    this.canvas = canvas; this.onPick = onPick; this.onDoublePick = onDoublePick;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.3, 4000);
    this.camera.position.set(40, 60, 90);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.47; this.controls.minDistance = 4; this.controls.maxDistance = 420;
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    this.clock = new THREE.Clock(); this.time = 0;
    this.quality = "high"; this.profile = PROFILES.high; this.exposure = 1; this.indicator = true;
    this.dyn = new DynamicResolution(); this.frames = new FrameStats(); this.gpu = gpuName(this.renderer);
    this.renderer.info.autoReset = false;  // several passes per frame are counted together; reset once per frame
    this.assets = new Assets(this.renderer);
    this.forest = null;  // created with the scene below
    this.mode = "follow"; this.keys = new Set(); this.tween = null;
    this.map = null; this.state = null; this.tv = null;
    this.layers = {}; this.animals = new Map(); this.fires = new Map(); this.structures = new Map();
    this.sigs = {};
    this._initSky(); this._initLights(); this._initWeather(); this._initEnvironment();
    this.forest = new Forest(this.scene, this.assets, this.renderer);
    // photographed rocks, cliffs, ground cover and materials: once they arrive, the simple shapes are rebuilt with them
    this.kit = new EnvKit(this.assets);
    this.kit.ready.then(() => { if (!this.kit.ok || !this.map || !this.hgrid) return; this._ig = null; this._buildCaves(); this._buildRocks(); this._buildGrass(); this.sigs = {}; this._syncObjects(true); });
    this.being = new Humanoid(this.assets); this.scene.add(this.being.root);
    this._initIndicator();
    this._initInput();
    this.resize(); addEventListener("resize", () => this.resize());
    document.addEventListener("visibilitychange", () => { this.hidden = document.hidden; });
    this.renderer.setAnimationLoop(() => this._frame());
  }

  // ------------------------------------------------------------ setup
  // Image-based lighting from real photographed skies (Poly Haven, CC0). Until they load, the hemisphere light alone lights the world.
  _initEnvironment() {
    this.env = {};
    for (const k of ["forest", "dawn", "night"]) this.assets.environment("hdri." + k).then(t => { this.env[k] = t; }).catch(() => {});
  }
  _initSky() {
    this.sky = new Sky(); this.sky.scale.setScalar(3000); this.scene.add(this.sky);
    const u = this.sky.material.uniforms;
    u.turbidity.value = 6; u.rayleigh.value = 1.6; u.mieCoefficient.value = 0.005; u.mieDirectionalG.value = 0.8;
    // stars
    const n = 1600, pos = new Float32Array(n * 3), sz = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const th = Math.random() * Math.PI * 2, ph = Math.acos(Math.random() * 0.95);
      pos.set([Math.sin(ph) * Math.cos(th) * 1500, Math.cos(ph) * 1500, Math.sin(ph) * Math.sin(th) * 1500], i * 3); sz[i] = Math.random();
    }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.stars = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false }));
    this.scene.add(this.stars);
    // moon
    const mc = document.createElement("canvas"); mc.width = mc.height = 128; const x = mc.getContext("2d");
    const gr = x.createRadialGradient(64, 64, 20, 64, 64, 64); gr.addColorStop(0, "rgba(255,250,235,1)"); gr.addColorStop(0.42, "rgba(240,236,220,1)"); gr.addColorStop(0.5, "rgba(200,210,230,.25)"); gr.addColorStop(1, "rgba(0,0,0,0)");
    x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
    this.moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(mc), transparent: true, depthWrite: false, fog: false }));
    this.moon.scale.setScalar(110); this.scene.add(this.moon);
    // clouds: soft billboards drifting with the wind
    const cc = document.createElement("canvas"); cc.width = cc.height = 256; const c = cc.getContext("2d");
    for (let i = 0; i < 26; i++) {
      const px = 50 + Math.random() * 156, py = 90 + Math.random() * 76, r = 30 + Math.random() * 50;
      const g2 = c.createRadialGradient(px, py, 0, px, py, r); g2.addColorStop(0, "rgba(255,255,255,.55)"); g2.addColorStop(1, "rgba(255,255,255,0)");
      c.fillStyle = g2; c.beginPath(); c.arc(px, py, r, 0, 7); c.fill();
    }
    this.clouds = [];
    this.cloudDeck = new CloudDeck(this.scene);   // a continuous, lit cloud layer whose cover follows the simulation's weather
  }
  _initLights() {
    this.sun = new THREE.DirectionalLight(0xffffff, 2.2);
    this.sun.shadow.camera.left = -70; this.sun.shadow.camera.right = 70; this.sun.shadow.camera.top = 70; this.sun.shadow.camera.bottom = -70;
    this.sun.shadow.camera.near = 1; this.sun.shadow.camera.far = 600; this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.6;
    this.scene.add(this.sun, this.sun.target);
    this.moonLight = new THREE.DirectionalLight(0x9db4ff, 0.0); this.scene.add(this.moonLight, this.moonLight.target);
    this.hemi = new THREE.HemisphereLight(0xbcd2ff, 0x4a3f2c, 0.9); this.scene.add(this.hemi);
    this.scene.fog = new THREE.Fog(0xaabbcc, 200, 900);
  }
  _initWeather() {
    // rain: short streaks recycled in a box around the view target
    const n = 4000, p = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) { const x = (Math.random() - .5) * 140, y = Math.random() * 70, z = (Math.random() - .5) * 140; p.set([x, y, z, x + .15, y - 1.6, z], i * 6); }
    const rg = new THREE.BufferGeometry(); rg.setAttribute("position", new THREE.BufferAttribute(p, 3));
    this.rain = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: 0xaec3d6, transparent: true, opacity: 0.5, depthWrite: false }));
    this.rain.frustumCulled = false; this.rain.visible = false; this.scene.add(this.rain);
    const sp = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) sp.set([(Math.random() - .5) * 140, Math.random() * 70, (Math.random() - .5) * 140], i * 3);
    const sg = new THREE.BufferGeometry(); sg.setAttribute("position", new THREE.BufferAttribute(sp, 3));
    this.snow = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 0.35, transparent: true, opacity: 0.9, depthWrite: false }));
    this.snow.frustumCulled = false; this.snow.visible = false; this.scene.add(this.snow);
    this.flash = 0; this.nextFlash = 5;
  }
  _initIndicator() {
    const g = new THREE.RingGeometry(1.1, 1.3, 48); g.rotateX(-Math.PI / 2);
    this.ring = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xd6b67a, transparent: true, opacity: 0.55, depthWrite: false }));
    this.scene.add(this.ring);
    // voice ripple
    this.ripple = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.05, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xd6b67a, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.scene.add(this.ripple); this.rippleT = 99;
    // "find" beacon
    this.beacon = new THREE.Group();
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 60, 12, 1, true), new THREE.MeshBasicMaterial({ color: 0xf3d48a, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    beam.position.y = 30; this.beacon.add(beam); this.beacon.visible = false; this.scene.add(this.beacon);
    // seen from far away (world map) he gets a pin, and the places he named get labels
    this.pin = new THREE.Group();
    const pinMat = new THREE.MeshBasicMaterial({ color: 0xd6b67a, depthTest: false, transparent: true });
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.05, 9, 8).translate(0, 4.5, 0), pinMat), head = new THREE.Mesh(new THREE.SphereGeometry(2.2, 16, 12).translate(0, 11, 0), pinMat);
    stem.renderOrder = head.renderOrder = 6; this.pin.add(stem, head); this.pin.visible = false; this.scene.add(this.pin);
    this.labels = new THREE.Group(); this.scene.add(this.labels);
    this.path = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: 0xf3d48a, dashSize: 1, gapSize: 0.7, transparent: true, opacity: 0.9, depthTest: false }));
    this.path.renderOrder = 5; this.path.visible = false; this.scene.add(this.path);
  }
  _initInput() {
    const ray = new THREE.Raycaster(), v = new THREE.Vector2();
    const pick = e => {
      if (!this.terrain) return null;
      const r = this.canvas.getBoundingClientRect();
      v.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(v, this.camera);
      const hit = ray.intersectObject(this.terrain, false)[0];
      return hit ? { ...this.toTile(hit.point.x, hit.point.z), point: hit.point } : null;
    };
    let down = null;
    this.canvas.addEventListener("pointerdown", e => { down = [e.clientX, e.clientY, performance.now()]; });
    this.canvas.addEventListener("pointerup", e => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6, quick = performance.now() - down[2] < 450; down = null;
      if (!moved && quick && this.onPick) { const p = pick(e); if (p) this.onPick(p, e); }
    });
    this.canvas.addEventListener("dblclick", e => { const p = pick(e); if (p) { this.setMode("god"); this.flyTo(p.point, null); this.onDoublePick?.(p); } });
    addEventListener("keydown", e => { if (!/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) this.keys.add(e.key.toLowerCase()); });
    addEventListener("keyup", e => this.keys.delete(e.key.toLowerCase()));
  }
  resize() {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight;
    this.renderer.setPixelRatio(this.pixelRatio()); this.renderer.setSize(w, h, false);
    this.post?.setSize(w, h, this.pixelRatio());
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }
  // Measured numbers only: what this browser actually rendered in the last frame and the last few seconds.
  diagnostics() {
    const i = this.renderer.info, f = this.frames.summary(), sz = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    return { profile: this.profile.label, gpu: this.gpu, webgl: this.renderer.capabilities.isWebGL2 ? 2 : 1,
      fps: f?.fps, frameMs: f?.avg, worst1: f?.worst1, calls: i.render.calls, triangles: i.render.triangles, lines: i.render.lines, points: i.render.points,
      geometries: i.memory.geometries, textures: i.memory.textures, programs: i.programs?.length ?? 0,
      pixelRatio: this.renderer.getPixelRatio(), scale: this.dyn.scale, buffer: [sz.x, sz.y], shadow: this.profile.shadow, body: this.being?.modelState, assets: this.assets.report() };
  }
  pixelRatio() { const hi = Math.min(this.profile.pixelRatio[1], devicePixelRatio || 1); return Math.max(0.5, hi * this.dyn.scale); }
  setQuality(q) {
    this.quality = profileId(q); this.profile = PROFILES[this.quality]; this.dyn.reset();
    if (this.profile.post && !this.post) { try { this.post = new PostFX(this.renderer, this.scene, this.camera); } catch (e) { console.warn("post-processing unavailable:", e); this.post = null; } }
    else if (!this.profile.post && this.post) { this.post.dispose(); this.post = null; }
    this.resize();
    this.terrainMat?.setProfile(this.profile);
    for (const a of this.animals.values()) a.g.userData.dog?.rig?.setLayers(this.profile.furLayers);
    WildBody.setLayers(this.profile.furLayers);
    const sh = this.profile.shadow;
    this.renderer.shadowMap.enabled = !!sh; this.sun.castShadow = !!sh;
    if (sh) { this.sun.shadow.mapSize.set(sh, sh); this.sun.shadow.map?.dispose(); this.sun.shadow.map = null; }
    this.scene.traverse(o => { if (o.material) o.material.needsUpdate = true; });
    if (this.map) { this.sigs = {}; this._buildGrass(); this._syncObjects(true); }
  }

  // ------------------------------------------------------------ coordinates and heights
  toWorld(x, y) { return [(x + 0.5) * T - this.W * T / 2, (y + 0.5) * T - this.H * T / 2]; }
  toTile(wx, wz) { return { x: Math.floor((wx + this.W * T / 2) / T), y: Math.floor((wz + this.H * T / 2) / T) }; }
  heightAt(wx, wz) {
    if (!this.hgrid) return 0;
    const N = this.N, fx = (wx + this.W * T / 2) / T * R, fz = (wz + this.H * T / 2) / T * R;
    const x0 = Math.max(0, Math.min(N - 2, Math.floor(fx))), z0 = Math.max(0, Math.min(N - 2, Math.floor(fz))), tx = Math.min(1, Math.max(0, fx - x0)), tz = Math.min(1, Math.max(0, fz - z0));
    const g = this.hgrid, i = z0 * N + x0;
    return lerp(lerp(g[i], g[i + 1], tx), lerp(g[i + N], g[i + N + 1], tx), tz);
  }
  surfaceAt(wx, wz) { return Math.max(this.heightAt(wx, wz), this._waterLevelAt(wx, wz)); }
  _waterLevelAt(wx, wz) {
    const { x, y } = this.toTile(wx, wz); const t = this.map?.terrain?.[y]?.[x];
    if (t === "~") return 0.05;
    if (t && WATER_TILES.includes(t)) return (this.wsurf?.[y * this.W + x] ?? -99) - 0.1;
    return -99;
  }
  _elev(fx, fy) { // bilinear over tile-centre elevations, fx/fy in tile units
    const E = this.map.elev, W = this.W, H = this.H;
    const x = Math.max(0, Math.min(W - 1.001, fx - 0.5)), y = Math.max(0, Math.min(H - 1.001, fy - 0.5));
    const x0 = Math.floor(x), y0 = Math.floor(y), tx = x - x0, ty = y - y0;
    return lerp(lerp(E[y0][x0], E[y0][x0 + 1], tx), lerp(E[y0 + 1][x0], E[y0 + 1][x0 + 1], tx), ty);
  }
  static baseH(e) { return e < 0.12 ? (e - 0.12) * 20 : (e - 0.12) * 34 + Math.pow(Math.max(0, e - 0.56), 1.35) * 60; }

  // ------------------------------------------------------------ terrain
  _buildTerrain() {
    const W = this.W, H = this.H, N = W * R + 1, M = this.map; this.N = N;
    const tt = (x, y) => M.terrain[Math.max(0, Math.min(H - 1, y))][Math.max(0, Math.min(W - 1, x))];
    const hgrid = new Float32Array(N * N), weights = [], types = ["g", "f", "b", "k", "M", "c", "s", "~", "o", "r"];
    const wsum = new Float32Array(W * H);
    // water surface per inland water tile: the smoothed ground there, a little lowered
    this.wsurf = new Float32Array(W * H).fill(-99);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (WATER_TILES.includes(tt(x, y))) this.wsurf[y * W + x] = World3D.baseH(this._elev(x + .5, y + .5)) - 1.0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const fx = i / R, fy = j / R;
      // domain-warped sampling point so boundaries curve naturally
      const wx = fx + (fbm(fx * .35, fy * .35) - .5) * 1.3, wy = fy + (fbm(fx * .35 + 40, fy * .35 + 40) - .5) * 1.3;
      const w = new Float32Array(types.length); let tot = 0;
      const cx = Math.floor(wx), cy = Math.floor(wy);
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const tx = cx + dx, ty = cy + dy, ddx = tx + .5 - wx, ddy = ty + .5 - wy;
        const k = Math.exp(-(ddx * ddx + ddy * ddy) / 0.55); const ti = types.indexOf(tt(tx, ty));
        w[ti] += k; tot += k;
      }
      for (let k = 0; k < w.length; k++) w[k] /= tot;
      weights.push(w);
      const e = this._elev(fx, fy);
      const rugged = w[3] * 1.6 + w[4] * 4.5 + w[5] * 3;
      let hgt = World3D.baseH(e) + (fbm(fx * .5, fy * .5) - .5) * 1.2 + (fbm(fx * 1.7 + 9, fy * 1.7 + 9) - .5) * rugged;
      const water = w[8] + w[9];
      hgt -= smooth(0.18, 0.6, water) * 2.6;
      hgt += w[6] * -0.15;
      hgrid[j * N + i] = hgt;
    }
    // hollow out each cave: the floor of its tunnel is level with the mouth, not the hillside it runs into
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (tt(x, y) !== "c") continue;
      const a = this._caveAngle(x, y), ca = Math.cos(a), sa = Math.sin(a);
      const ci = Math.round((x + .5) * R), cj = Math.round((y + .5) * R), floor = hgrid[cj * N + ci];
      const rr = Math.ceil(1.6 * R);
      for (let j = Math.max(0, cj - rr); j <= Math.min(N - 1, cj + rr); j++) for (let i = Math.max(0, ci - rr); i <= Math.min(N - 1, ci + rr); i++) {
        const wx = (i / R - (x + .5)) * T, wz = (j / R - (y + .5)) * T;
        const lx = wx * ca - wz * sa, lz = wx * sa + wz * ca;
        if (Math.abs(lx) < 2.2 && lz > -3.5 && lz < 1.3) hgrid[j * N + i] = Math.min(hgrid[j * N + i], floor + 0.02);
      }
    }
    this.hgrid = hgrid; this.tweights = weights;
    const geo = new THREE.PlaneGeometry(W * T, H * T, N - 1, N - 1); geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let k = 0; k < pos.count; k++) pos.setY(k, hgrid[k]);
    geo.computeVertexNormals();
    geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3));
    // ground-surface weights for the photographed textures: meadow, forest floor, sand (beach and under water), rock; soil
    const sp = new Float32Array(pos.count * 4), sp2 = new Float32Array(pos.count);
    for (let k = 0; k < pos.count; k++) { const w = weights[k]; sp.set([w[0], w[1], w[2] + w[7] + w[8] + w[9], w[3] + w[4] + w[5]], k * 4); sp2[k] = w[6]; }
    geo.setAttribute("splat", new THREE.BufferAttribute(sp, 4)); geo.setAttribute("splat2", new THREE.BufferAttribute(sp2, 1));
    if (this.terrain) { this.scene.remove(this.terrain); this.terrain.geometry.dispose(); }
    const mat = this.terrainMat || (this.terrainMat = makeTerrainMaterial(this.assets, this.profile));
    this.terrain = new THREE.Mesh(geo, mat); this.terrain.receiveShadow = true; this.scene.add(this.terrain);
    this._colorTerrain(true);
    this._buildWater(); this._buildCaves(); this._buildRocks(); this._buildGrass();
  }
  _colorTerrain(force) {
    if (!this.terrain || !this.state) return;
    const season = this.map.season || "summer", temp = this.state.temperature ?? 10, wk = this.state.weather?.kind;
    const key = season + "|" + Math.round(temp) + "|" + wk;
    if (!force && key === this._ckey) return; this._ckey = key;
    const P = { ...PALETTE.summer, ...(PALETTE[season] || {}) }, types = ["g", "f", "b", "k", "M", "c", "s", "~", "o", "r"];
    const geo = this.terrain.geometry, pos = geo.attributes.position, nor = geo.attributes.normal, c = geo.attributes.color;
    // the simulation has falling snow but no lying snow, so ground snow shows only while it snows; high peaks keep a cap in winter
    const lowSnow = wk === "snow" ? 0.55 : 0;
    const frost = temp <= 1 ? Math.min(0.14, (1.5 - temp) / 25) : 0;
    const tmp = new THREE.Color(), acc = new THREE.Color();
    for (let k = 0; k < pos.count; k++) {
      const w = this.tweights[k]; acc.setRGB(0, 0, 0);
      for (let t = 0; t < types.length; t++) if (w[t] > 0.001) acc.add(tmp.copy(P[types[t]]).multiplyScalar(w[t]));
      const y = pos.getY(k), ny = nor.getY(k), x = pos.getX(k), z = pos.getZ(k);
      if (y < 0.4) acc.lerp(DEEP, smooth(0.4, -4, y) * 0.9);                   // ground under water darkens with depth
      acc.lerp(ROCKY, smooth(0.86, 0.66, ny) * (1 - w[2]));                   // steep slopes show rock
      const v = 0.85 + fbm(x * .07, z * .07) * 0.3; acc.multiplyScalar(v);     // break up uniform colour
      const hi = smooth(19, 30, y) * w[4];                                     // mountain peaks
      const snow = Math.max(lowSnow * smooth(0.55, 0.85, ny), (season === "winter" ? hi : hi * 0.3) * smooth(0.5, 0.8, ny));
      if (frost && y > 0.3) acc.lerp(FROST, frost * smooth(0.6, 0.9, ny));
      if (snow > 0 && y > 0.3) acc.lerp(SNOW, snow);
      c.setXYZ(k, acc.r, acc.g, acc.b);
    }
    c.needsUpdate = true;
    this._tintGrass(season, temp);
  }
  _buildWater() {
    for (const m of [this.ocean, this.inland]) if (m) { this.scene.remove(m); m.geometry.dispose(); }
    const uniforms = { time: { value: 0 }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color(1, 1, 1) },
      skyCol: { value: new THREE.Color(0.5, 0.65, 0.8) }, deep: { value: new THREE.Color("#0f2c3e") }, shallow: { value: new THREE.Color("#2f6f7c") },
      rain: { value: 0 }, fogColor: { value: new THREE.Color() }, fogNear: { value: 1 }, fogFar: { value: 1000 }, night: { value: 0 },
      hmap: { value: null }, hgeo: { value: new THREE.Vector4(-this.W * T / 2, -this.H * T / 2, T / R, this.N) } };
    // the ground's height under the water, so the shader knows how deep it is: clear shallows, foam where it meets the shore
    { const N = this.N, half = new Uint16Array(N * N); for (let k = 0; k < N * N; k++) half[k] = THREE.DataUtils.toHalfFloat(this.hgrid[k]);
      const t = new THREE.DataTexture(half, N, N, THREE.RedFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
      this.waterHeight?.dispose(); this.waterHeight = t; uniforms.hmap.value = t; }
    this.waterU = uniforms;
    const vs = `attribute vec2 flow; varying vec3 vW; varying vec2 vFlow; void main(){ vec4 w = modelMatrix*vec4(position,1.0); vW=w.xyz; vFlow=flow; gl_Position=projectionMatrix*viewMatrix*w; }`;
    const fs = `uniform float time,rain,fogNear,fogFar,night; uniform vec3 sunDir,sunCol,skyCol,deep,shallow,fogColor; varying vec3 vW; varying vec2 vFlow; uniform float opacity;
      uniform sampler2D hmap; uniform vec4 hgeo;
      float wv(vec2 p, vec2 d, float f, float s){ return sin(dot(p,d)*f + time*s); }
      float hh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(hh(i), hh(i+vec2(1,0)), f.x), mix(hh(i+vec2(0,1)), hh(i+vec2(1,1)), f.x), f.y); }
      void main(){
        vec2 p = vW.xz - vFlow*time*1.6;
        float near = exp(-length(cameraPosition - vW) / 140.0); // fine ripples fade with distance (no shimmer far away)
        vec3 n = normalize(vec3( (wv(p,vec2(.8,.6),1.3,1.7)*.06 + wv(p,vec2(-.4,.9),2.7,2.3)*.04 + wv(p,vec2(.2,-1.),5.1,3.1)*.025*(1.+rain*3.))*near,
                                 1.0,
                                 (wv(p,vec2(.6,-.8),1.1,1.4)*.06 + wv(p,vec2(-.9,-.3),3.3,2.9)*.035 + wv(p,vec2(1.,.2),6.3,3.7)*.02*(1.+rain*3.))*near));
        vec3 v = normalize(cameraPosition - vW);
        // depth of water here: ground height from the terrain grid (outside the land it is open sea)
        vec2 huv = ((vW.xz - hgeo.xy) / hgeo.z + 0.5) / hgeo.w;
        float ground = (huv.x > 0.0 && huv.y > 0.0 && huv.x < 1.0 && huv.y < 1.0) ? texture2D(hmap, huv).r : -60.0;
        float depth = max(vW.y - ground, 0.0);
        float fres = pow(1.0 - max(dot(n,v),0.0), 5.0)*0.6 + 0.04;
        // colour from how deep it is: green-brown over the shallows, dark blue-green where it is deep
        vec3 base = mix(shallow, deep, smoothstep(0.2, 3.5, depth));
        base = mix(vec3(0.42, 0.44, 0.33), base, smoothstep(0.0, 0.9, depth)) * (0.35 + 0.65 * (1.0 - night));
        vec3 col = mix(base, skyCol * 0.85, fres);
        float spec = pow(max(dot(reflect(-sunDir,n), v), 0.0), 180.0) * (1.0-night);
        col += sunCol*spec*2.2;
        float alpha = opacity + fres * 0.25;
        alpha = mix(0.12, alpha, smoothstep(0.0, 1.6, depth));
        // foam: broken bands that run along the shore and pulse with the waves; more in rain
        float fz = 1.0 - smoothstep(0.0, 0.5 + rain * 0.2, depth);
        float fn = vn(p * 1.6 + vec2(time * 0.25, -time * 0.18)) * 0.6 + vn(p * 4.3 - time * 0.4) * 0.4;
        float foam = fz * smoothstep(0.45, 0.8, fn + 0.25 * sin(depth * 18.0 - time * 2.2)) * near;
        col = mix(col, vec3(0.9, 0.93, 0.94) * (0.25 + 0.75 * (1.0 - night)), foam * 0.85);
        alpha = max(alpha, foam * 0.9);
        float fd = smoothstep(fogNear, fogFar, length(cameraPosition - vW));
        gl_FragColor = vec4(mix(col, fogColor, fd), alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`;
    const mk = op => { const m = new THREE.ShaderMaterial({ uniforms: { ...uniforms, opacity: { value: op } }, vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false });
      for (const k in uniforms) m.uniforms[k] = uniforms[k]; return m; };
    // sea: one large plane at sea level
    const og = new THREE.PlaneGeometry(3000, 3000, 1, 1).rotateX(-Math.PI / 2);
    og.setAttribute("flow", new THREE.BufferAttribute(new Float32Array(og.attributes.position.count * 2), 2));
    this.ocean = new THREE.Mesh(og, mk(0.72)); this.ocean.position.y = 0.05; this.ocean.renderOrder = 2; this.scene.add(this.ocean);
    // rivers and lakes: one smooth surface over the terrain grid, levelled from the nearby water tiles;
    // the ground cuts its edges, so shorelines follow the land instead of the tile grid
    const W = this.W, H = this.H, N = this.N, lev = new Float32Array(N * N).fill(NaN), flowA = new Float32Array(N * N * 2);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const fx = i / R, fy = j / R; let sw = 0, sl = 0, river = 0;
      for (let ty = Math.floor(fy) - 2; ty <= Math.floor(fy) + 2; ty++) for (let tx = Math.floor(fx) - 2; tx <= Math.floor(fx) + 2; tx++) {
        if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
        const v = this.wsurf[ty * W + tx]; if (v < -90) continue;
        const dx = tx + .5 - fx, dy = ty + .5 - fy, k = Math.exp(-(dx * dx + dy * dy) / 0.9);
        sw += k; sl += k * v; if (this.map.terrain[ty][tx] === "r") river += k;
      }
      if (sw > 0.04) { lev[j * N + i] = sl / sw; flowA[(j * N + i) * 2] = river / sw; }
    }
    const pos = [], flow = [];
    const vx = i => i / R * T - W * T / 2, vz = j => j / R * T - H * T / 2;
    for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
      const id = [j * N + i, j * N + i + 1, (j + 1) * N + i, (j + 1) * N + i + 1];
      if (id.some(k => isNaN(lev[k]))) continue;
      if (!id.some(k => this.hgrid[k] < lev[k] + 0.05)) continue;   // entirely above ground: skip
      const gx = (lev[id[1]] + lev[id[3]] - lev[id[0]] - lev[id[2]]) / 2, gz = (lev[id[2]] + lev[id[3]] - lev[id[0]] - lev[id[1]]) / 2, gl = Math.hypot(gx, gz) || 1;
      const f = 0.1 + 0.9 * Math.min(1, flowA[id[0] * 2] * 1.5), fx = -gx / gl * f, fz = -gz / gl * f;
      const P = k => [vx(k % N), lev[k], vz(Math.floor(k / N))];
      for (const k of [id[0], id[2], id[1], id[1], id[2], id[3]]) { pos.push(...P(k)); flow.push(fx, fz); }
    }
    const ig = new THREE.BufferGeometry(); ig.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); ig.setAttribute("flow", new THREE.Float32BufferAttribute(flow, 2));
    this.inland = new THREE.Mesh(ig, mk(0.9)); this.inland.renderOrder = 2; this.scene.add(this.inland);
  }
  _buildCaves() {
    if (this.caves) this.scene.remove(this.caves);
    this.caves = new THREE.Group(); this.caveAt = new Map();
    const craggy = (seed, detail = 1) => {           // a rough, irregular boulder rather than a perfect polyhedron
      const g = new THREE.DodecahedronGeometry(1, detail), p = g.attributes.position, v = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const n = 0.78 + 0.44 * hash(seed * 131 + Math.round(v.x * 7) * 17 + Math.round(v.y * 7) * 7 + Math.round(v.z * 7)); p.setXYZ(i, v.x * n, v.y * n, v.z * n); }
      g.computeVertexNormals(); return g;
    };
    const K = this.kit?.ok && this.kit.has("rockA") && this.kit.has("rockG") ? this.kit : null;
    const inside = new THREE.MeshStandardMaterial({ color: 0x241e19, roughness: 1, side: THREE.BackSide, flatShading: true });
    if (K) {   // the tunnel walls in the same photographed rock, in shadow
      const src = K.get("rockA").mat, rep = t => { if (!t) return null; const c = t.clone(); c.repeat.set(3, 2); c.wrapS = c.wrapT = THREE.RepeatWrapping; c.needsUpdate = true; return c; };
      inside.map = rep(src.map); inside.normalMap = rep(src.normalMap); inside.roughnessMap = rep(src.roughnessMap); inside.color.set(0x6a625a); inside.flatShading = false;
    }
    const back = new THREE.MeshBasicMaterial({ color: 0x050403 });
    const floorM = new THREE.MeshStandardMaterial({ color: 0x3a3029, roughness: 1 });
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      if (this.map.terrain[y][x] !== "c") continue;
      const [wx, wz] = this.toWorld(x, y), h = this.heightAt(wx, wz), sd = x * 97 + y * 31;
      // the mouth faces downhill, away from the slope the cave is dug into
      const g = new THREE.Group(); g.position.set(wx, h - 0.15, wz); g.rotation.y = this._caveAngle(x, y);
      const mats = [];
      const mat = c => { const m = new THREE.MeshStandardMaterial({ color: c, roughness: 1, flatShading: true, transparent: true, opacity: 1 }); mats.push(m); return m; };
      const shell = [];
      const add = (geo, color, px, py, pz, sx, sy, sz, ry = 0, solid = true) => {
        if (K) {   // a photographed rock filling the same space: sized to the same box, its middle where the shape's middle was
          const big = sx > 0.9 || sy > 0.9, ks = big ? 2.4 : 2.15, pool = big ? ["rockA", "rockB", "rockD", "rockE", "rockF", "rockL"] : ["rockG", "rockH", "rockI", "rockK"];
          const name = pool[Math.floor(hash(sd * 13 + Math.round(px * 10) * 7 + Math.round(pz * 10)) * pool.length)], part = K.get(name), z = part.size;
          const mm = part.mat.clone(); mm.transparent = true; mm.opacity = 1; if (color === MOSS) mm.color = new THREE.Color("#a8b890"); else if (color === DARK) mm.color = new THREE.Color("#b0aaa2"); mats.push(mm);
          const m = new THREE.Mesh(part.geo, mm), kx = sx * ks / z.x, ky = sy * ks / z.y, kz = sz * ks / z.z;
          m.scale.set(kx, ky, kz); m.position.set(px, py - z.y * ky / 2, pz); m.rotation.y = ry;
          m.castShadow = m.receiveShadow = true; m.userData.fade = 1; g.add(m); if (solid) shell.push(m); return m;
        }
        const m = new THREE.Mesh(geo, mat(color)); m.position.set(px, py, pz); m.scale.set(sx, sy, sz); m.rotation.y = ry;
        m.castShadow = m.receiveShadow = true; m.userData.fade = 1; g.add(m); if (solid) shell.push(m); return m;
      };
      const ROCK = 0x6f685f, DARK = 0x575149, MOSS = 0x4f5e34;
      // the hollow: a dark rounded tunnel running back into the rock, a floor, and black depth at the end
      // (with the photographed rock the tunnel starts just inside the mouth, so its rim never shows past the boulders)
      const tl = K ? 3.3 : 4.4, tube = new THREE.CylinderGeometry(1.95, 1.95, tl, 22, 1, true, Math.PI / 2, Math.PI); tube.rotateX(Math.PI / 2);
      const t = new THREE.Mesh(tube, inside); t.position.set(0, 0, K ? -1.55 : -1.0); t.receiveShadow = true; g.add(t);
      if (!K) { const fl = new THREE.Mesh(new THREE.CircleGeometry(1.9, 20), floorM); fl.rotation.x = -Math.PI / 2; fl.scale.set(1, 1.25, 1); fl.position.set(0, 0.06, -0.9); fl.receiveShadow = true; g.add(fl); }
      const end = new THREE.Mesh(new THREE.CircleGeometry(1.95, 20, 0, Math.PI), back); end.position.set(0, 0, -3.15); g.add(end);
      // the rock mass it is cut into: a big hump behind, shoulders either side, a heavy overhang across the top
      add(craggy(sd, 1), ROCK, 0, 1.6, -5.4, 4.2, 3.1, 2.4, hash(sd) * 6);
      add(craggy(sd + 1), DARK, -3.2, 1.1, -1.2, 1.25, 2.2, 2.9, hash(sd + 1) * 6);
      add(craggy(sd + 2), ROCK, 3.2, 1.1, -1.2, 1.25, 2.3, 2.9, hash(sd + 2) * 6);
      add(craggy(sd + 3), ROCK, 0, 3.0, -1.2, 3.3, 0.95, 2.8, hash(sd + 3) * 0.6);
      add(craggy(sd + 4), DARK, -1.7, 2.6, 0.9, 1.0, 0.7, 0.8, hash(sd + 4) * 6);
      add(craggy(sd + 5), DARK, 1.8, 2.55, 0.85, 0.95, 0.65, 0.8, hash(sd + 5) * 6);
      // tumbled stones at the entrance and moss on the top
      for (let i = 0; i < 5; i++) { const a = hash(sd + 20 + i), side = i % 2 ? 1 : -1;
        add(craggy(sd + 30 + i, 0), DARK, side * (1.6 + a * 1.1), 0.12, 1.4 + hash(sd + 40 + i) * 1.3, 0.35 + a * 0.35, 0.25 + a * 0.2, 0.35 + a * 0.3, a * 6, false); }
      for (let i = 0; i < 4; i++) { const a = hash(sd + 50 + i);
        add(craggy(sd + 60 + i, 0), MOSS, (a - 0.5) * 4.5, 3.75 + hash(sd + 70 + i) * 0.5, -1.6 - hash(sd + 80 + i) * 2.4, 0.9 + a * 0.6, 0.22, 0.8 + a * 0.5, a * 6); }
      this.caves.add(g);
      this.caveAt.set(`${x},${y}`, { g, shell });
    }
    this.scene.add(this.caves);
  }
  _caveAngle(x, y) {   // which way a cave's mouth faces: downhill, read from the land's shape before it is hollowed
    const e = (fx, fy) => World3D.baseH(this._elev(fx, fy));
    const dx = e(x + 1, y + .5) - e(x, y + .5), dz = e(x + .5, y + 1) - e(x + .5, y);
    return Math.atan2(-dx, -dz);
  }
  _updateCaves(dt) {               // when he is inside, only the rock between the camera and him turns see-through
    if (!this.caveAt || !this.map?.being) return;
    const c = this.caveAt.get(`${this.map.being[0]},${this.map.being[1]}`);
    const fadeAll = (cave, want) => { for (const m of cave.shell) this._fadeMesh(m, want, dt); };
    if (this._lastCave && this._lastCave !== c) fadeAll(this._lastCave, 1);
    this._lastCave = c;
    if (!c) return;
    if (this.mode === "first") { fadeAll(c, 1); return; }
    const bp = this.being.root.position, from = new THREE.Vector3(bp.x, bp.y + 1.0, bp.z), to = this.camera.position.clone().sub(from);
    const len = to.length(); this._cray = this._cray || new THREE.Raycaster(); this._cray.set(from, to.normalize()); this._cray.far = len;
    const hits = new Set(this._cray.intersectObjects(c.shell, false).map(h => h.object));
    // also clear what hangs over him, so a view from above looks down into the cave
    for (const m of c.shell) this._fadeMesh(m, hits.has(m) || m.position.y > 2.4 ? 0.12 : 1, dt);
  }
  _fadeMesh(m, want, dt) {
    const f = m.userData.fade ?? 1; if (Math.abs(f - want) < 0.005) return;
    const n = f + (want - f) * Math.min(1, dt * 5); m.userData.fade = n;
    m.material.opacity = n; m.material.depthWrite = n > 0.95; m.castShadow = n > 0.5;
  }
  _buildRocks() { // scattered boulders on rock and mountain ground (scenery, not objects)
    if (this.rocks) { this.scene.remove(this.rocks); this.rocks.traverse(o => { if (o.isInstancedMesh) o.dispose(); }); }
    const pts = [];
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      const t = this.map.terrain[y][x]; if (t !== "k" && t !== "M" && t !== "b") continue;
      const n = t === "b" ? (h2(x, y) < 0.15 ? 1 : 0) : Math.floor(h2(x, y) * (t === "M" ? 2.2 : 3));
      for (let i = 0; i < n; i++) pts.push([x + h2(x * 7 + i, y), y + h2(x, y * 5 + i), 0.35 + h2(x + i, y + i * 3) * (t === "M" ? 1.4 : 0.8)]);
    }
    const kinds = this.kit?.ok ? this.kit.family("rock") : [];
    const group = new THREE.Group(), o = new THREE.Object3D();
    const ground = (wx, wz, r) => Math.min(this.heightAt(wx, wz), this.heightAt(wx + r, wz), this.heightAt(wx - r, wz), this.heightAt(wx, wz + r), this.heightAt(wx, wz - r));
    if (kinds.length) {
      // photographed boulders: each spot gets one of the scanned rocks, turned and sized to match, its base sunk into the soil
      const by = kinds.map(() => []);
      pts.forEach((p, i) => by[Math.floor(h2(i, 4) * kinds.length) % kinds.length].push([p, i]));
      kinds.forEach((k, j) => {
        if (!by[j].length) return; const part = this.kit.get(k), foot = Math.max(part.size.x, part.size.z);
        const m = new THREE.InstancedMesh(part.geo, part.mat, by[j].length);
        by[j].forEach(([p, i], n) => { const [wx, wz] = this.toWorld(p[0] - .5, p[1] - .5), s = (p[2] * 2.2) / foot;
          o.position.set(wx, ground(wx, wz, p[2]) - part.size.y * s * 0.18, wz); o.rotation.set(0, h2(i, 2) * 6.28, 0); o.scale.set(s, s * (0.8 + h2(i, 5) * 0.4), s); o.updateMatrix(); m.setMatrixAt(n, o.matrix); });
        m.castShadow = m.receiveShadow = true; m.computeBoundingSphere(); group.add(m);
      });
    } else {
      const m = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0x8a847a, roughness: 1, flatShading: true }), Math.max(1, pts.length));
      pts.forEach((p, i) => { const [wx, wz] = this.toWorld(p[0] - .5, p[1] - .5);
        o.position.set(wx, ground(wx, wz, p[2]) - p[2] * .15, wz); o.rotation.set(h2(i, 1) * 6, h2(i, 2) * 6, 0); o.scale.set(p[2] * 1.2, p[2] * .8, p[2]); o.updateMatrix(); m.setMatrixAt(i, o.matrix); });
      m.count = pts.length; m.castShadow = m.receiveShadow = true; group.add(m);
    }
    this.rocks = group; this.scene.add(group);
  }
  _buildGrass() {
    if (this.grass) { this.scene.remove(this.grass); this.grass.geometry.dispose(); this.grass = null; }
    if (this.cover) { this.scene.remove(this.cover); this.cover.traverse(o => { if (o.isInstancedMesh) o.dispose(); }); this.cover = null; }
    const per = this.profile.grass; if (!per || !this.map) return;
    if (this.kit?.ok && this.kit.has("grassA")) return this._buildCover(per);
    // a tuft of three thin blades; normals point up so tufts light like the ground they grow from
    const parts = [];
    for (let k = 0; k < 3; k++) { const b = new THREE.PlaneGeometry(0.07, 0.5, 1, 2).translate(0, 0.25, 0); b.rotateZ((k - 1) * 0.35); b.rotateY(k * 2.1); parts.push(b); }
    const blade = mergeGeometries(parts);
    const bp = blade.attributes.position, bn = blade.attributes.normal; for (let i = 0; i < bp.count; i++) { const y = bp.getY(i); bp.setX(i, bp.getX(i) * (1 - y / 0.55)); bn.setXYZ(i, 0, 1, 0); }
    const pts = [];
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      const t = this.map.terrain[y][x]; if (t !== "g" && t !== "f") continue;
      const n = t === "g" ? per : Math.ceil(per / 2);
      for (let i = 0; i < n; i++) pts.push([x + h2(x * 13 + i, y * 3), y + h2(x * 5, y * 11 + i)]);
    }
    const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    mat.onBeforeCompile = sh => {
      sh.uniforms.time = this.grassTime = { value: 0 }; sh.uniforms.wind = this.grassWind = { value: 0.3 };
      sh.vertexShader = "uniform float time; uniform float wind;\n" + sh.vertexShader.replace("#include <begin_vertex>",
        `#include <begin_vertex>
         vec4 ip = instanceMatrix[3];
         float sway = sin(time*1.7 + ip.x*.35 + ip.z*.27) * .5 + sin(time*3.1 + ip.x*.9) * .2;
         transformed.x += sway * wind * position.y * position.y;
         transformed.z += sway * wind * .5 * position.y * position.y;`);
    };
    const m = new THREE.InstancedMesh(blade, mat, pts.length), o = new THREE.Object3D();
    pts.forEach((p, i) => { const [wx, wz] = this.toWorld(p[0] - .5, p[1] - .5); o.position.set(wx, this.heightAt(wx, wz), wz); o.rotation.y = h2(i, 9) * 6.28; o.scale.setScalar(0.6 + h2(i, 3) * 0.8); o.updateMatrix(); m.setMatrixAt(i, o.matrix); });
    m.receiveShadow = true; this.grass = m; this.scene.add(m);
    this._tintGrass(this.map.season, this.state?.temperature ?? 10, true);
  }
  // Ground cover from photographed plants: grass clumps on meadows, ferns and low weeds under the trees. It is laid out
  // in square patches, and only patches near the camera are drawn; beyond them the ground texture carries the look.
  _buildCover(per) {
    const CH = 3, grassK = this.kit.family("grass"), fernK = this.kit.family("fern"), weedK = [...this.kit.family("weed"), ...this.kit.family("shrub")];
    const sway = m => { const c = m.clone(); c.onBeforeCompile = sh => {
      sh.uniforms.time = this.grassTime = this.grassTime || { value: 0 }; sh.uniforms.wind = this.grassWind = this.grassWind || { value: 0.3 };
      sh.vertexShader = "uniform float time; uniform float wind;\n" + sh.vertexShader.replace("#include <begin_vertex>",
        `#include <begin_vertex>
         vec4 ip = instanceMatrix[3];
         float sway = sin(time*1.7 + ip.x*.35 + ip.z*.27) * .5 + sin(time*3.1 + ip.x*.9) * .2;
         float hh = max(position.y, 0.0) * 2.5;
         transformed.x += sway * wind * hh * hh * .5;
         transformed.z += sway * wind * .25 * hh * hh;`); };
      c.customProgramCacheKey = () => "sway"; return c; };
    const mats = {}; const matFor = k => mats[k] || (mats[k] = sway(this.kit.get(k).mat));
    const chunks = new Map(), put = (cx, cy, k, item) => { const key = cx + "," + cy; if (!chunks.has(key)) chunks.set(key, { cx, cy, by: {} }); const c = chunks.get(key); (c.by[k] = c.by[k] || []).push(item); };
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      const t = this.map.terrain[y][x]; if (t !== "g" && t !== "f") continue;
      const cx = Math.floor(x / CH), cy = Math.floor(y / CH);
      const n = t === "g" ? per * 3 : Math.ceil(per * 1.2);   // meadow: a few clumps per square metre
      for (let i = 0; i < n; i++) {
        const r = h2(x * 31 + i, y * 17 + i * 3);
        let k, sc;
        if (t === "f") { if (r < 0.45) { k = fernK[Math.floor(r * 97) % fernK.length]; sc = 0.9 + h2(i, x + y) * 0.7; } else if (r < 0.7) { k = weedK[Math.floor(r * 89) % weedK.length]; sc = 1.4 + h2(i, x) * 0.8; } else { k = grassK[Math.floor(r * 83) % grassK.length]; sc = 1.0 + h2(x, i) * 0.6; } }
        else if (r < 0.04 && weedK.length) { k = weedK[Math.floor(r * 997) % weedK.length]; sc = 1.4 + h2(i, x) * 0.8; }
        else { k = grassK[Math.floor(r * 83) % grassK.length]; sc = 1.0 + h2(x * 3, y + i) * 0.7; }
        if (!k) continue;
        put(cx, cy, k, [x + h2(x * 13 + i, y * 3), y + h2(x * 5, y * 11 + i), sc, h2(i * 7, x * 3 + y)]);
      }
    }
    const root = new THREE.Group(), o = new THREE.Object3D(); this.coverChunks = [];
    for (const c of chunks.values()) {
      const g = new THREE.Group(); const [cxw, czw] = this.toWorld((c.cx + .5) * CH - .5, (c.cy + .5) * CH - .5); g.userData.c = new THREE.Vector2(cxw, czw);
      for (const [k, list] of Object.entries(c.by)) {
        const part = this.kit.get(k), m = new THREE.InstancedMesh(part.geo, matFor(k), list.length);
        const wide = k.startsWith("grass") ? 1.8 : 1, tall = k.startsWith("grass") ? 1.2 : 1;   // grass clumps spread into a sward
        list.forEach((p, i) => { const [wx, wz] = this.toWorld(p[0] - .5, p[1] - .5); o.position.set(wx, this.heightAt(wx, wz) - 0.02, wz); o.rotation.set(0, p[3] * 6.28, 0); o.scale.set(p[2] * wide, p[2] * tall, p[2] * wide); o.updateMatrix(); m.setMatrixAt(i, o.matrix); });
        m.userData.kind = k.startsWith("grass") ? "grass" : "leafy"; m.receiveShadow = true; m.castShadow = false; m.computeBoundingSphere(); g.add(m);
      }
      root.add(g); this.coverChunks.push(g);
    }
    this.cover = root; this.scene.add(root); this._coverTick = 0;
    this._tintGrass(this.map.season, this.state?.temperature ?? 10, true);
  }
  _cullCover() {   // draw only the patches of ground cover near the camera
    if (!this.coverChunks || (this._coverTick = (this._coverTick || 0) + 1) % 8) return;
    const c = this.camera.position, r = 16 + 22 * this.profile.view, r2 = r * r;
    for (const g of this.coverChunks) { const d = (g.userData.c.x - c.x) ** 2 + (g.userData.c.y - c.z) ** 2; g.visible = d < r2 && c.y - this.heightAt(c.x, c.z) < 60; }
  }
  _tintGrass(season, temp, force) {
    if (this.cover) {
      const key = "c" + season + "|" + Math.round(temp); if (!force && key === this._gkey) return; this._gkey = key;
      const T = { grass: { spring: "#d0f090", summer: "#c0e080", autumn: "#e8d488", winter: "#c0b898" }, leafy: { spring: "#ffffff", summer: "#e8f0d8", autumn: "#e0c080", winter: "#a8a088" } };
      const t = new THREE.Color();
      this.cover.traverse(m => { if (!m.isInstancedMesh) return; const c = new THREE.Color(T[m.userData.kind][season] || "#ffffff"); if (temp < 1) c.lerp(FROST, Math.min(0.2, (1 - temp) / 20));
        for (let i = 0; i < m.count; i++) { t.copy(c).multiplyScalar(0.75 + h2(i, 77) * 0.35); m.setColorAt(i, t); } m.instanceColor.needsUpdate = true; });
      return;
    }
    if (!this.grass) return;
    const key = season + "|" + Math.round(temp); if (!force && key === this._gkey) return; this._gkey = key;
    const base = { spring: "#79a548", summer: "#76984a", autumn: "#a89650", winter: "#7c7652" }[season] || "#76984a";
    const c = new THREE.Color(base), t = new THREE.Color();
    if (temp < 1) c.lerp(FROST, Math.min(0.2, (1 - temp) / 20));
    for (let i = 0; i < this.grass.count; i++) { t.copy(c).multiplyScalar(0.6 + h2(i, 77) * 0.4); this.grass.setColorAt(i, t); }
    this.grass.instanceColor.needsUpdate = true;
  }

  // ------------------------------------------------------------ objects: plants, items, structures, animals, fire
  _plantGeos() {
    if (this._pg) return this._pg;
    const paint = (g, hex) => { const c = new THREE.Color(hex), a = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < a.length; i += 3) { const v = 0.85 + Math.random() * 0.3; a[i] = c.r * v; a[i + 1] = c.g * v; a[i + 2] = c.b * v; } g.setAttribute("color", new THREE.BufferAttribute(a, 3)); return g; };
    const lumpy = (g, amt) => { const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const k = 1 + (vnoise(p.getX(i) * 2.1 + 3, p.getY(i) * 2.3 + p.getZ(i) * 1.7) - .5) * amt; p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k); } g.computeVertexNormals(); return g; };
    const nonIdx = g => g.index ? g.toNonIndexed() : g;
    const trunk = (h, r) => paint(nonIdx(new THREE.CylinderGeometry(r * .7, r, h, 7).translate(0, h / 2, 0)), "#4b3a2a");
    // broadleaf: trunk + clustered canopy
    const leafy = [trunk(3.2, .32)];
    for (const [x, y, z, s] of [[0, 4.4, 0, 1.9], [.9, 3.9, .4, 1.3], [-.8, 4.0, -.5, 1.4], [.2, 5.3, -.3, 1.2], [-.4, 3.6, .8, 1.1]])
      leafy.push(paint(lumpy(nonIdx(new THREE.IcosahedronGeometry(s, 1)), .35).translate(x, y, z), "#3f6a2c"));
    const bare = [trunk(3.4, .3)];
    for (let i = 0; i < 6; i++) { const b = new THREE.CylinderGeometry(.05, .12, 2.2, 5).translate(0, 1.1, 0); b.rotateZ(.7 + (i % 2) * .3); b.rotateY(i * 1.05); b.translate(0, 2.6 + (i % 3) * .5, 0); bare.push(paint(nonIdx(b), "#4b3a2a")); }
    const conifer = [trunk(1.6, .28)];
    for (let i = 0; i < 4; i++) conifer.push(paint(lumpy(nonIdx(new THREE.ConeGeometry(2.1 - i * .42, 2.4, 9)), .12).translate(0, 2.2 + i * 1.25, 0), "#2c4a2a"));
    const bush = [paint(lumpy(nonIdx(new THREE.IcosahedronGeometry(1, 1)), .4).scale(1.2, .75, 1.1).translate(0, .6, 0), "#3f5f2a")];
    const tuft = []; for (let i = 0; i < 7; i++) { const l = new THREE.ConeGeometry(.16, .9, 4).translate(0, .45, 0); l.rotateZ(.6); l.rotateY(i * .9); tuft.push(paint(nonIdx(l), "#5a7a34")); }
    const reeds = []; for (let i = 0; i < 9; i++) { const l = new THREE.CylinderGeometry(.02, .05, 1.9 + (i % 3) * .4, 4).translate(0, 1, 0); l.rotateZ((i % 3 - 1) * .12); l.translate(Math.cos(i * 2.3) * .35, 0, Math.sin(i * 2.3) * .35); reeds.push(paint(nonIdx(l), "#8a8a4a")); }
    const sprout = [paint(nonIdx(new THREE.ConeGeometry(.12, .5, 4).translate(0, .25, 0)), "#7aa04a")];
    this._pg = {
      broadleaf: mergeGeometries(leafy), bare: mergeGeometries(bare), conifer: mergeGeometries(conifer), bush: mergeGeometries(bush),
      root_plant: mergeGeometries(tuft), reeds: mergeGeometries(reeds), sprout: mergeGeometries(sprout),
    };
    return this._pg;
  }
  _itemGeo(k) {
    this._ig = this._ig || {};
    if (this._ig[k]) return this._ig[k];
    const real = this._realItem(k); if (real) return (this._ig[k] = real);
    let g, c;
    switch (k) {
      case "fruit": g = new THREE.SphereGeometry(.22, 8, 6); c = "#c8402c"; break;
      case "berry": g = new THREE.IcosahedronGeometry(.18, 0); c = "#3a3a8a"; break;
      case "dark_berry": g = new THREE.IcosahedronGeometry(.18, 0); c = "#3a1a3a"; break;
      case "root": g = new THREE.CapsuleGeometry(.1, .45, 3, 6).rotateZ(1.4); c = "#c9b38a"; break;
      case "meat": g = new THREE.DodecahedronGeometry(.3, 0).scale(1.3, .6, 1); c = "#8a2a24"; break;
      case "mushroom": g = mergeGeometries([new THREE.CylinderGeometry(.06, .08, .3, 6).translate(0, .15, 0), new THREE.SphereGeometry(.2, 8, 4, 0, 6.3, 0, 1.6).translate(0, .3, 0)]); c = "#a0603a"; break;
      case "pale_mushroom": g = mergeGeometries([new THREE.CylinderGeometry(.06, .08, .3, 6).translate(0, .15, 0), new THREE.SphereGeometry(.2, 8, 4, 0, 6.3, 0, 1.6).translate(0, .3, 0)]); c = "#e8e2d0"; break;
      case "branch": g = new THREE.CylinderGeometry(.06, .1, 2.4, 5).rotateZ(Math.PI / 2).translate(0, .1, 0); c = "#5a4430"; break;
      case "log": g = new THREE.CylinderGeometry(.28, .32, 2.6, 8).rotateZ(Math.PI / 2).translate(0, .3, 0); c = "#4a3828"; break;
      case "leaves": g = new THREE.IcosahedronGeometry(.5, 0).scale(1.2, .3, 1).translate(0, .1, 0); c = "#4f7a2c"; break;
      case "dry_grass": g = new THREE.ConeGeometry(.35, .6, 6).translate(0, .3, 0); c = "#c2a860"; break;
      case "flint": g = new THREE.OctahedronGeometry(.22, 0).scale(1, .6, .8); c = "#2c2c32"; break;
      case "hide": g = new THREE.CircleGeometry(.8, 7).rotateX(-Math.PI / 2).translate(0, .05, 0); c = "#7a5236"; break;
      case "monolith": g = new THREE.BoxGeometry(1.2, 6, .5).translate(0, 3, 0); c = "#111114"; break;
      case "gold_cube": g = new THREE.BoxGeometry(1.4, 1.4, 1.4).translate(0, .7, 0); c = "#d8b040"; break;
      default: g = new THREE.DodecahedronGeometry(.25, 0); c = "#8a847a";
    }
    return (this._ig[k] = { g, m: new THREE.MeshStandardMaterial({ color: c, roughness: .85, metalness: k === "gold_cube" ? .9 : 0 }) });
  }
  // Items drawn with photographed pieces where the kit has them: a fallen branch, a log, flint, a heap of leaves or dry grass.
  _realItem(k) {
    const K = this.kit; if (!K?.ok) return null;
    const fit = (name, len, axis = "long") => { const p = K.get(name); if (!p) return null; const s = len / Math.max(p.size.x, p.size.z); return p.geo.clone().scale(s, s, s); };
    const heap = (names, n, spread, size, tint) => {   // several pieces piled together, one geometry
      const parts = []; for (let i = 0; i < n; i++) { const name = names[i % names.length], p = K.get(name); if (!p) continue;
        const s = size / Math.max(p.size.x, p.size.y, p.size.z) * (0.8 + hash(i * 7) * 0.4), a = hash(i * 3) * 6.28, r = spread * Math.sqrt(hash(i * 11));
        parts.push(p.geo.clone().scale(s, s * (0.5 + hash(i) * 0.4), s).rotateY(hash(i * 5) * 6.28).translate(Math.cos(a) * r, 0, Math.sin(a) * r)); }
      return parts.length ? mergeGeometries(parts.map(g => g.index ? g.toNonIndexed() : g)) : null;
    };
    const tinted = (name, color) => { const m = K.get(name).mat.clone(); m.color = new THREE.Color(color); return m; };
    switch (k) {
      case "branch": { const g = fit("branchA", 2.2); return g && { g, m: K.get("branchA").mat }; }
      case "log": { const g = fit("log", 2.6); return g && { g, m: K.get("log").mat }; }
      case "flint": { const g = fit("stoneE", 0.32); return g && { g, m: tinted("stoneE", "#4a4c55") }; }
      case "dry_grass": { const g = heap(["grassC", "grassB"], 3, 0.12, 0.6); return g && { g, m: tinted("grassC", "#e0c27a") }; }
      case "leaves": { const g = heap(["weedA", "weedB"], 5, 0.3, 0.5); return g && { g, m: tinted("weedA", "#b89a52") }; }
      case "hide": {   // a pelt lying on the ground: an irregular outline, creased, darker along the edges
        const g = new THREE.CircleGeometry(0.75, 40, 0, Math.PI * 2); const p = g.attributes.position, col = new Float32Array(p.count * 3);
        for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), r = Math.hypot(x, y), a = Math.atan2(y, x);
          const edge = 1 + 0.18 * Math.sin(a * 3 + 1) + 0.1 * Math.sin(a * 7) + (r > 0.7 ? (hash(i) - 0.5) * 0.12 : 0);
          p.setXYZ(i, x * edge * 1.25, y * edge * 0.85, 0.03 * Math.sin(x * 9) * Math.cos(y * 7) + 0.04 * (1 - r));
          const sh = 0.75 + 0.25 * (1 - r) + (hash(i * 3) - 0.5) * 0.08; col.set([0.42 * sh, 0.29 * sh, 0.19 * sh], i * 3); }
        g.setAttribute("color", new THREE.BufferAttribute(col, 3)); g.rotateX(-Math.PI / 2).translate(0, 0.03, 0); g.computeVertexNormals();
        return { g, m: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide }) };
      }
    }
    return null;
  }
  _syncObjects(force) {
    const M = this.map; if (!M || !this.hgrid) return;
    const season = M.season || "summer";
    const plants = [], items = [], animals = [], structs = [], burning = [];
    for (const o of M.objects) {
      if (o.b) burning.push(o);
      if (["rabbit", "deer", "boar", "fish", "dog"].includes(o.k)) animals.push(o);
      else if (o.k === "structure") structs.push(o);
      else if (["tree", "berry_bush", "dark_bush", "root_plant", "reeds", "sprout"].includes(o.k)) plants.push(o);
      else items.push(o);
    }
    // plants: rebuilt only when the set, their stock or the season changes
    const psig = season + plants.map(o => `${o.id}:${o.k}:${o.s}:${o.sz}:${o.b ? 1 : 0}`).join(",");
    if (force || psig !== this.sigs.plants) { this.sigs.plants = psig; this._buildPlants(plants, season); }
    const isig = items.map(o => `${o.id}:${o.x}:${o.y}`).join(",");
    if (force || isig !== this.sigs.items) { this.sigs.items = isig; this._buildItems(items); }
    this._syncStructures(structs); this._syncAnimals(animals); this._syncFires(burning); this._syncLabels();
  }
  _place(o, jitter = 0.32) {
    const [wx, wz] = this.toWorld(o.x, o.y);
    const px = wx + (hash(o.id * 3 + 1) - .5) * 2 * jitter * T, pz = wz + (hash(o.id * 7 + 2) - .5) * 2 * jitter * T;
    return [px, this.heightAt(px, pz), pz];
  }
  _buildPlants(plants, season) {
    for (const k of ["trees", "bare", "conifers", "bushes", "roots", "reeds", "sprouts", "fruit", "berries"]) if (this.layers[k]) { this.scene.remove(this.layers[k]); this.layers[k].dispose?.(); }
    const G = this._plantGeos(), o = new THREE.Object3D(), mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .9, flatShading: true });
    const groups = { trees: [], bare: [], conifers: [], bushes: [], roots: [], reeds: [], sprouts: [] }, fruit = [], berries = [];
    const forestPlants = plants.filter(p => p.k === "tree" || p.k === "berry_bush" || p.k === "dark_bush");
    this.forest.build(forestPlants, season, p => { const [x, y, z] = this._place(p, p.k === "tree" ? .28 : .35); return [x, y - 0.1, z]; }, this.profile);
    for (const p of plants) {
      if (p.k === "tree") {
        if (!p.b && season !== "winter" && p.s > 0 && Forest.speciesOf(p) !== "pine") fruit.push(p);
        continue;
        const conifer = hash(p.id * 11) < 0.38;
        (conifer ? groups.conifers : (season === "winter" || p.b ? groups.bare : groups.trees)).push(p);
        if (!conifer && p.s > 0 && season !== "winter") fruit.push(p);
      } else if (p.k === "berry_bush" || p.k === "dark_bush") { if (p.s > 0) berries.push(p); }
      else if (p.k === "root_plant") groups.roots.push(p);
      else if (p.k === "reeds") groups.reeds.push(p);
      else groups.sprouts.push(p);
    }
    const geoFor = { trees: G.broadleaf, bare: G.bare, conifers: G.conifer, bushes: G.bush, roots: G.root_plant, reeds: G.reeds, sprouts: G.sprout };
    const realFor = {};   // photographed stand-ins where the kit has them: tall rushes, a leafy root plant, a seedling
    if (this.kit?.ok && this.kit.has("grassC") && this.kit.has("weedA") && this.kit.has("shrubB")) {
      const K = this.kit, tint = (n, c) => { const m = K.get(n).mat.clone(); m.color = new THREE.Color(c); return m; };
      const clump = (n, parts, spread, sx, sy) => mergeGeometries(Array.from({ length: parts }, (_, i) => { const a = i * 2.4, r = spread * Math.sqrt((i + .5) / parts);
        return K.get(n).geo.clone().scale(sx * (0.8 + hash(i * 5) * 0.4), sy * (0.75 + hash(i * 9) * 0.5), sx).rotateY(i * 1.7).translate(Math.cos(a) * r, 0, Math.sin(a) * r); }));
      realFor.reeds = { g: clump("grassC", 7, 0.45, 1.3, 4.2), m: tint("grassC", "#9aa060") };
      realFor.roots = { g: clump("weedA", 3, 0.2, 2.4, 2.2), m: tint("weedA", "#c8d8a0") };
      realFor.sprouts = { g: clump("shrubB", 1, 0, 1.6, 1.4), m: tint("shrubB", "#ffffff") };
    }
    const tintFor = { trees: { autumn: "#c9a050", winter: "#ffffff" }, conifers: { winter: "#c8d0c8" }, bushes: { autumn: "#b09050", winter: "#9a9070" }, roots: { winter: "#a09a70" } };
    const tc = new THREE.Color();
    for (const [k, list] of Object.entries(groups)) {
      if (!list.length) continue;
      const real = realFor[k], m = new THREE.InstancedMesh(real ? real.g : geoFor[k], real ? real.m : mat, list.length);
      list.forEach((p, i) => {
        const [x, y, z] = this._place(p, k === "trees" || k === "conifers" || k === "bare" ? .28 : .35);
        const s = (k === "sprouts" ? 1 : (0.55 + (p.sz ?? 1) * 0.6)) * (0.85 + hash(p.id) * 0.3);
        o.position.set(x, y - 0.1, z); o.rotation.set(0, hash(p.id * 5) * 6.28, 0); o.scale.setScalar(s); o.updateMatrix(); m.setMatrixAt(i, o.matrix);
        tc.set(tintFor[k]?.[season] || (real && season === "winter" ? "#b0a888" : real && season === "autumn" ? "#e0c080" : "#ffffff")).multiplyScalar(0.85 + hash(p.id * 13) * 0.3); if (p.b) tc.set("#3a2a20"); m.setColorAt(i, tc);
      });
      m.castShadow = this.profile.shadow > 0; m.receiveShadow = true; this.layers[k] = m; this.scene.add(m);
    }
    // fruit hanging in canopies, berries on bushes: only where the simulation says there is stock
    const dot = (list, geo, color, per, r, hgt) => {
      if (!list.length) return null;
      const n = list.reduce((a, p) => a + Math.min(per, p.s), 0), m = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color, roughness: .6 }), n); let i = 0;
      for (const p of list) { const [x, y, z] = this._place(p, p.k === "tree" ? .28 : .35); const cp = this.forest.canopyOf(p);
        const s = (p.k === "tree" ? 0.8 + (p.sz ?? 1) * 0.22 : 0.85 + (p.sz ?? 1) * 0.2) * (0.9 + hash(p.id) * 0.2);
        for (let j = 0; j < Math.min(per, p.s); j++) { const a = hash(p.id * 31 + j) * 6.28, rr = cp.r * s * (0.55 + hash(p.id + j * 7) * .45); o.position.set(x + Math.cos(a) * rr, y - 0.1 + cp.y * s + (hash(j + p.id) - .5) * cp.h * 0.5 * s, z + Math.sin(a) * rr); o.scale.setScalar(1); o.rotation.set(0, 0, 0); o.updateMatrix(); m.setMatrixAt(i++, o.matrix); } }
      this.scene.add(m); return m;
    };
    this.layers.fruit = dot(fruit, new THREE.SphereGeometry(.2, 6, 5), "#c8402c", 10, 1.8, 4.2);
    this.layers.berries = dot(berries, new THREE.SphereGeometry(.1, 5, 4), "#4a3a9a", 12, 1.1, .7);
  }
  _buildItems(items) {
    for (const m of this.layers.items || []) this.scene.remove(m);
    const by = {}; for (const o of items) (by[o.k] = by[o.k] || []).push(o);
    const o3 = new THREE.Object3D(); this.layers.items = [];
    for (const [k, list] of Object.entries(by)) {
      const { g, m } = this._itemGeo(k), im = new THREE.InstancedMesh(g, m, list.length);
      list.forEach((o, i) => { const [x, y, z] = this._place(o, .38); o3.position.set(x, y, z); o3.rotation.set(0, hash(o.id * 9) * 6.28, 0); o3.scale.setScalar(1); o3.updateMatrix(); im.setMatrixAt(i, o3.matrix); });
      im.castShadow = true; this.scene.add(im); this.layers.items.push(im);
    }
  }
  _syncStructures(list) {
    const seen = new Set();
    for (const s of list) {
      seen.add(s.id); const key = `${s.n}:${s.sh}:${s.x}:${s.y}`, cur = this.structures.get(s.id);
      if (cur && cur.key === key) continue;
      if (cur) this.scene.remove(cur.g);
      const g = new THREE.Group(), [x, y, z] = this._place(s, 0.08); g.position.set(x, y, z); g.rotation.y = hash(s.id) * 6.28;
      const K = this.kit?.ok && this.kit.has("branchB") ? this.kit : null;
      const wood = K ? K.get("branchB").mat : new THREE.MeshStandardMaterial({ color: 0x5a4430, roughness: 1 });
      // a cut pole: one of the photographed branches stood on end and stretched to 2.4 m (centred like the simple pole)
      const poleGeo = (len, r) => {
        if (!K) return new THREE.CylinderGeometry(r * .67, r, len, 6);
        const key = "pole" + len; if (this._ig?.[key]) return this._ig[key]; const p = K.get("branchB"), z = p.size;
        const g = p.geo.clone().rotateX(-Math.PI / 2); g.computeBoundingBox(); const b = g.boundingBox, c = b.getCenter(new THREE.Vector3()), sz = b.getSize(new THREE.Vector3());
        g.translate(-c.x, -c.y, -c.z).scale(r * 2.4 / sz.x, len / sz.y, r * 2.4 / sz.z); this._ig = this._ig || {}; return (this._ig[key] = g);
      };
      const n = Math.max(1, s.n || 1);
      // a lean-to: poles leaning on a ridge, as many as it has pieces; a roof once it gives shelter
      const ridgeLen = 2.4 + Math.min(n, 8) * .15;
      if (n >= 2) { const r = new THREE.Mesh(poleGeo(ridgeLen, .1), wood); r.rotation.z = Math.PI / 2; r.position.y = 1.7; g.add(r); }
      for (let i = 0; i < Math.min(n, 14); i++) {
        const p = new THREE.Mesh(poleGeo(2.4, .09), wood);
        const t = (i / Math.max(1, Math.min(n, 14) - 1) - .5) * ridgeLen * .9;
        if (n < 2) { p.rotation.z = Math.PI / 2; p.position.set(0, .1, 0); } else { p.position.set(t, .95, .55); p.rotation.x = -0.6; }
        p.castShadow = true; g.add(p);
      }
      if (s.sh >= 0.5) {
        const roofM = new THREE.MeshStandardMaterial({ color: 0x6a7a3a, roughness: 1, side: THREE.DoubleSide, flatShading: true });
        const roof = new THREE.Mesh(new THREE.PlaneGeometry(ridgeLen, 2.4, 6, 4), roofM);
        if (K && K.has("fernA")) {   // thatched with cut fern fronds and leafy boughs laid over the poles
          roofM.color.set(0x4a4430); const ferns = [];
          const fp = K.get("fernA"), cols = Math.ceil(ridgeLen / 0.7);
          for (let r = 0; r < 3; r++) for (let c = 0; c < cols; c++) { const i = r * 10 + c;
            const f = new THREE.Mesh(fp.geo, fp.mat); f.scale.setScalar(0.85 + hash(i + s.id) * 0.3);
            f.position.set((c + .5 - cols / 2) * 0.7 + (hash(i * 3 + s.id) - .5) * .2, 0.03 + r * 0.01, (r - 1) * 0.7); f.rotation.y = hash(i * 7 + s.id) * 6.28; ferns.push(f); }
          const layer = new THREE.Group(); for (const f of ferns) layer.add(f); layer.rotation.set(0.95, 0, 0); layer.position.set(0, 1.0, .6); g.add(layer);   // the same slope as the roof
        }
        const rp = roof.geometry.attributes.position; for (let i = 0; i < rp.count; i++) rp.setZ(i, (hash(i * 17 + s.id) - .5) * .25); roof.geometry.computeVertexNormals();
        roof.position.set(0, 1.0, .6); roof.rotation.x = -Math.PI / 2 + 0.95; roof.castShadow = true; g.add(roof);
      }
      this.scene.add(g); this.structures.set(s.id, { g, key });
    }
    for (const [id, v] of this.structures) if (!seen.has(id)) { this.scene.remove(v.g); this.structures.delete(id); }
  }
  _animalMesh(k) {
    const g = new THREE.Group(), fur = c => new THREE.MeshStandardMaterial({ color: c, roughness: .95 });
    const body = (geo, c, y) => { const m = new THREE.Mesh(geo, fur(c)); m.position.y = y; m.castShadow = true; g.add(m); return m; };
    if (k === "rabbit") {
      body(new THREE.SphereGeometry(.32, 10, 8).scale(1.3, 1, 1), "#8a7a66", .3); const h = body(new THREE.SphereGeometry(.2, 8, 6), "#8a7a66", .52); h.position.x = .36;
      for (const z of [-.07, .07]) { const e = body(new THREE.CapsuleGeometry(.04, .3, 2, 5), "#9a8a76", .8); e.position.set(.32, .8, z); e.rotation.z = -.2; }
    } else if (k === "deer") {
      body(new THREE.CapsuleGeometry(.45, 1.4, 4, 8).rotateZ(Math.PI / 2), "#8a5a36", 1.45);
      const n = body(new THREE.CapsuleGeometry(.18, .8, 3, 6), "#8a5a36", 2.1); n.position.x = .85; n.rotation.z = -.6;
      const h = body(new THREE.CapsuleGeometry(.16, .35, 3, 6).rotateZ(Math.PI / 2), "#7a4e2e", 2.55); h.position.x = 1.2;
      for (const z of [-.12, .12]) { const a = body(new THREE.CylinderGeometry(.03, .04, .7, 4), "#d8c8a8", 2.95); a.position.set(1.1, 2.95, z); a.rotation.x = z * 3; }
      for (const [x, z] of [[-.6, -.22], [-.6, .22], [.6, -.22], [.6, .22]]) { const l = body(new THREE.CylinderGeometry(.06, .05, 1.1, 5), "#6a4428", .55); l.position.set(x, .55, z); }
    } else if (k === "dog") {
      // a shaggy brown dog: body, chest, head with snout and drooping ears, four legs and a raised tail
      body(new THREE.CapsuleGeometry(.24, .62, 4, 8).rotateZ(Math.PI / 2), "#7e5534", .62);
      const ch = body(new THREE.SphereGeometry(.27, 10, 8), "#86603c", .66); ch.position.x = .34;
      g.children[0].userData.torso = true; ch.userData.torso = true;
      // the head is one piece, so it can droop onto the paws when the dog sleeps
      const head = new THREE.Group(); head.position.set(.6, .98, 0); g.add(head);
      const part = (geo, c, x, y, z) => { const m = new THREE.Mesh(geo, fur(c)); m.position.set(x, y, z); m.castShadow = true; head.add(m); return m; };
      part(new THREE.SphereGeometry(.2, 10, 8).scale(1.1, 1, .95), "#7e5534", 0, 0, 0);
      part(new THREE.CapsuleGeometry(.085, .16, 3, 6).rotateZ(Math.PI / 2), "#6e4a2c", .22, -.06, 0);
      part(new THREE.SphereGeometry(.045, 6, 5), "#1c1410", .36, -.04, 0);
      for (const z of [-.13, .13]) { const e = part(new THREE.SphereGeometry(.09, 6, 5).scale(.6, 1.4, .5), "#5e3e24", -.04, 0, z); e.rotation.x = z * 2.2; }
      const legs = [];
      for (const [x, z] of [[-.3, -.13], [-.3, .13], [.3, -.13], [.3, .13]]) { const l = body(new THREE.CylinderGeometry(.06, .05, .5, 6), "#6e4a2c", .25); l.position.set(x, .25, z); legs.push(l); }
      const t = body(new THREE.CapsuleGeometry(.05, .34, 3, 5), "#86603c", .82); t.position.x = -.5; t.rotation.z = .9; g.userData.tail = t;
      g.userData.dog = { head, legs, torso: [g.children[0], ch], tail: t, lie: 0 };
      // the realistic model replaces the stand-in once it has loaded
      const stand = [...g.children];
      g.userData.dog.rig = new DogBody(this.assets, g, () => { for (const c of stand) c.visible = false; g.userData.dog.rig.setLayers(this.profile.furLayers ?? 14); });
    } else if (k === "boar") {
      body(new THREE.CapsuleGeometry(.55, 1.1, 4, 8).rotateZ(Math.PI / 2), "#3e342c", .8);
      const h = body(new THREE.ConeGeometry(.4, .8, 8).rotateZ(-Math.PI / 2), "#3a302a", .75); h.position.x = 1.05;
      for (const [x, z] of [[-.5, -.25], [-.5, .25], [.5, -.25], [.5, .25]]) { const l = body(new THREE.CylinderGeometry(.08, .07, .5, 5), "#2e2620", .25); l.position.set(x, .25, z); }
    } else {
      const m = body(new THREE.SphereGeometry(.25, 8, 6).scale(2.2, .7, .8), "#b8c4cc", -0.25); m.material.metalness = .6; m.material.roughness = .3;
    }
    if (k === "rabbit" || k === "deer" || k === "boar" || k === "fish") {   // the realistic model replaces the stand-in once it has loaded
      const stand = [...g.children];
      g.userData.wild = new WildBody(this.assets, g, k, () => { for (const c of stand) c.visible = false; WildBody.setLayers(this.profile.furLayers ?? 14); });
    }
    return g;
  }
  // A wild animal with its realistic body: faces where it is going, stands on the slope with its feet on the ground.
  _wildStep(a, W, dt) {
    const dx = a.tx - a.x, dz = a.tz - a.z;
    if (dx * dx + dz * dz > .01) { let da = Math.atan2(-dz, dx) - a.g.rotation.y; da = Math.atan2(Math.sin(da), Math.cos(da)); a.g.rotation.y += da * Math.min(1, dt * 6); }
    const px = W.px ?? a.x, pz = W.pz ?? a.z, sp = Math.hypot(a.x - px, a.z - pz) / Math.max(dt, 1e-3); W.px = a.x; W.pz = a.z;
    W.sp = (W.sp ?? 0) + (sp - (W.sp ?? 0)) * Math.min(1, dt * 4);
    const cam = this.camera.position, near = (a.x - cam.x) ** 2 + (a.z - cam.z) ** 2 < (this.profile.furLayers >= 8 ? 900 : 400);
    W.setFurVisible(near && !a.dead);
    if (a.k === "fish") {
      const wl = this._waterLevelAt(a.x, a.z); a.g.position.y = (wl > -90 ? wl : this.heightAt(a.x, a.z)) - (a.dead ? 0.02 : 0.12);
      W.update(dt, { speed: W.sp, dead: a.dead, time: this.time }); return;
    }
    const half = { deer: 0.32, boar: 0.34, rabbit: 0.1 }[a.k], yaw = a.g.rotation.y, fx = Math.cos(yaw) * half, fz = -Math.sin(yaw) * half;
    const yF = this.heightAt(a.x + fx, a.z + fz), yB = this.heightAt(a.x - fx, a.z - fz);
    const pitch = Math.max(-0.25, Math.min(0.25, Math.atan2(yF - yB, 2 * half))), lift = half * 0.8 * Math.sin(pitch);
    if (a.dead) { a.g.position.y = this.heightAt(a.x, a.z) + { deer: 0.17, boar: 0.2, rabbit: 0.07 }[a.k]; W.update(dt, { dead: true, time: this.time }); return; }
    a.g.position.y = Math.max(yF - lift, yB + lift);
    W.update(dt, { speed: W.sp, time: this.time, pitch });
    // plant the feet: the lowest one rests where it was modelled above the ground under it (a rabbit in mid-bound stays up)
    a.g.updateMatrixWorld(true); let gap = Infinity;
    for (const f of W.feetPos()) gap = Math.min(gap, f.p.y - f.y0 - this.heightAt(f.p.x, f.p.z));
    if (isFinite(gap)) a.g.position.y -= gap - (W.lift ?? 0);
  }
  _syncAnimals(list) {
    const seen = new Set();
    for (const a of list) {
      seen.add(a.id); let cur = this.animals.get(a.id);
      if (!cur) { const g = this._animalMesh(a.k); this.scene.add(g); cur = { g, k: a.k, x: null, z: null }; this.animals.set(a.id, cur); }
      cur.dead = !!a.dd; cur.g.rotation.x = cur.dead ? Math.PI / 2 : 0; cur.zz = !!a.zz && !cur.dead;
      const [x, , z] = this._place(a, .3);
      if (cur.x === null) { cur.x = cur.tx = x; cur.z = cur.tz = z; } else { cur.tx = x; cur.tz = z; }
    }
    for (const [id, v] of this.animals) if (!seen.has(id)) { this.scene.remove(v.g); this.animals.delete(id); }
  }
  _syncFires(list) {
    const seen = new Set();
    for (const f of list) {
      seen.add(f.id); if (this.fires.has(f.id)) continue;
      const g = new THREE.Group(), [x, y, z] = this._place(f, f.k === "tree" ? .28 : .38); g.position.set(x, y + (f.k === "tree" ? 2 : 0), z);
      const flames = [];
      for (let i = 0; i < 3; i++) {
        const m = new THREE.Mesh(new THREE.ConeGeometry(.35 - i * .08, 1.3 - i * .25, 8, 1, true), new THREE.MeshBasicMaterial({ color: [0xff7a1a, 0xffa53a, 0xffe08a][i], transparent: true, opacity: .8, blending: THREE.AdditiveBlending, depthWrite: false }));
        m.position.y = .6; g.add(m); flames.push(m);
      }
      const light = new THREE.PointLight(0xff8a3a, 30, 26, 1.6); light.position.y = 1.2; g.add(light);
      const sp = new Float32Array(40 * 3); const sg = new THREE.BufferGeometry(); sg.setAttribute("position", new THREE.BufferAttribute(sp, 3));
      const smoke = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0x8a8a8a, size: 1.6, transparent: true, opacity: .25, depthWrite: false })); smoke.userData.t = Array.from({ length: 40 }, () => Math.random() * 6);
      g.add(smoke); this.scene.add(g); this.fires.set(f.id, { g, flames, light, smoke });
    }
    for (const [id, v] of this.fires) if (!seen.has(id)) { this.scene.remove(v.g); this.fires.delete(id); }
  }

  // ------------------------------------------------------------ data in
  setMap(m) {
    if (!m) return;
    if (m.terrain) { this.map = m; this.W = m.w; this.H = m.h; }
    else if (this.map) this.map = { ...this.map, ...m };
    else return;
    if (m.tv && m.tv !== this.tv && m.terrain) { this.tv = m.tv; this._buildTerrain(); this.sigs = {}; this._firstPlace = true; }
    this._syncObjects();
    const [bx, by] = this.map.being; const [wx, wz] = this.toWorld(bx, by);
    this.being.setTarget(wx, this.surfaceAt(wx, wz), wz, this._firstPlace);
    if (this._firstPlace) { this._firstPlace = false; this.controls.target.set(wx, this.heightAt(wx, wz) + 1.5, wz); this.camera.position.set(wx + 9, this.heightAt(wx, wz) + 7.5, wz + 12); }
  }
  _label(text, color = "#F2F0EB") {
    const c = document.createElement("canvas"), x = c.getContext("2d"), f = "600 40px Inter, system-ui, sans-serif"; x.font = f;
    const w = Math.ceil(x.measureText(text).width) + 36; c.width = w; c.height = 64;
    x.font = f; x.fillStyle = "rgba(9,12,16,.78)"; x.beginPath(); x.roundRect(0, 6, w, 52, 26); x.fill();
    x.fillStyle = color; x.textBaseline = "middle"; x.fillText(text, 18, 33);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true, sizeAttenuation: false }));
    sp.scale.set(w / 64 * 0.04, 0.04, 1); sp.renderOrder = 7; sp.center.set(0.5, 0); return sp;
  }
  _syncLabels() {
    const key = JSON.stringify(this.map.places || []); if (key === this._lkey) return; this._lkey = key;
    this.labels.clear();
    for (const p of this.map.places || []) { const [x, z] = this.toWorld(p.x, p.y), sp = this._label(p.name, "#D6B67A"); sp.position.set(x, this.surfaceAt(x, z) + 3, z); this.labels.add(sp); }
    this.himLabel = this._label("Him"); this.labels.add(this.himLabel);
  }
  setState(s) { this.state = s; this.being.setState(s); this._colorTerrain(false); }
  setIndicator(on) { this.indicator = on; }
  setExposure(x) { this.exposure = x; }

  // ------------------------------------------------------------ camera
  setMode(m) {
    const prev = this.mode; this.mode = m;
    this.controls.enabled = !["third", "first", "cinematic"].includes(m);
    this.controls.autoRotate = m === "orbit"; this.controls.autoRotateSpeed = 0.6;
    this.controls.screenSpacePanning = false;
    this.controls.mouseButtons = m === "god" || m === "map" ? { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE } : { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    this.controls.touches = m === "god" || m === "map" ? { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE } : { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    const b = this.being.root.position;
    if (m === "map") this.flyTo(new THREE.Vector3(b.x, 0, b.z), new THREE.Vector3(b.x, 240, b.z + 40));
    else if (prev === "map" || prev === "first" || prev === "third") this.flyTo(new THREE.Vector3(b.x, b.y + 1.5, b.z), new THREE.Vector3(b.x + 18, b.y + 14, b.z + 22));
    if (m === "cinematic") this.cine = { t: 0, shot: 0 };
  }
  flyTo(target, pos, secs = 1.1) {
    this.tween = { t: 0, d: secs, t0: this.controls.target.clone(), p0: this.camera.position.clone(), t1: target.clone(), p1: pos ? pos.clone() : this.camera.position.clone().sub(this.controls.target).add(target) };
  }
  focusBeing() { const b = this.being.root.position; this.flyTo(new THREE.Vector3(b.x, b.y + 1.5, b.z), new THREE.Vector3(b.x + 14, b.y + 10, b.z + 17)); if (["god", "map"].includes(this.mode)) this.setMode("follow"); }
  pulseVoice() { this.rippleT = 0; }
  showFind(x, y) {
    const [wx, wz] = this.toWorld(x, y), h = this.surfaceAt(wx, wz);
    this.beacon.position.set(wx, h, wz); this.beacon.visible = true;
    const b = this.being.root.position, pts = [];
    for (let i = 0; i <= 40; i++) { const t = i / 40, px = lerp(b.x, wx, t), pz = lerp(b.z, wz, t); pts.push(new THREE.Vector3(px, this.surfaceAt(px, pz) + .35, pz)); }
    this.path.geometry.dispose(); this.path.geometry = new THREE.BufferGeometry().setFromPoints(pts); this.path.computeLineDistances(); this.path.visible = true;
    const mid = new THREE.Vector3((b.x + wx) / 2, h, (b.z + wz) / 2), d = Math.hypot(wx - b.x, wz - b.z);
    this.setMode("god"); this.flyTo(mid, new THREE.Vector3(mid.x, mid.y + Math.max(30, d * 1.1), mid.z + Math.max(24, d * .8)));
  }
  clearFind() { this.beacon.visible = false; this.path.visible = false; }

  // ------------------------------------------------------------ per frame
  _frame() {
    if (this.hidden) return;
    const raw = this.clock.getDelta(), dt = Math.min(0.1, raw); this.time += dt; this.fps = this.fps ? this.fps * 0.95 + (1 / Math.max(raw, 1e-3)) * 0.05 : 60;
    if (raw < 0.5) this.frames.push(raw * 1000);
    if (this.dyn.update(raw, this.profile)) this.resize();
    this.renderer.info.reset();
    const S = this.state, M = this.map;
    if (M && S) this._updateSky(S, M, dt);
    this.being.update(dt, this);
    this._updateCaves(dt);
    const bp = this.being.root.position;
    // camera behaviour per mode
    if (this.tween) {
      const tw = this.tween; tw.t += dt / tw.d; const k = tw.t >= 1 ? 1 : 1 - Math.pow(1 - tw.t, 3);
      this.controls.target.lerpVectors(tw.t0, tw.t1, k); this.camera.position.lerpVectors(tw.p0, tw.p1, k); if (tw.t >= 1) this.tween = null;
    } else if (this.mode === "follow" || this.mode === "orbit") {
      const want = new THREE.Vector3(bp.x, bp.y + 1.4, bp.z), d = want.clone().sub(this.controls.target).multiplyScalar(Math.min(1, dt * 3));
      this.controls.target.add(d); this.camera.position.add(d);
    } else if (this.mode === "third" || this.mode === "first") {
      const f = this.being.facing, head = new THREE.Vector3(bp.x, bp.y + 1.55, bp.z);
      const want = this.mode === "third" ? new THREE.Vector3(bp.x - Math.sin(f) * 7, bp.y + 3.6, bp.z - Math.cos(f) * 7) : head.clone().add(new THREE.Vector3(Math.sin(f) * .3, 0, Math.cos(f) * .3));
      this.camera.position.lerp(want, Math.min(1, dt * 3));
      const look = this.mode === "third" ? head : head.clone().add(new THREE.Vector3(Math.sin(f) * 10, -1, Math.cos(f) * 10));
      this.controls.target.lerp(look, Math.min(1, dt * 4)); this.camera.lookAt(this.controls.target);
    } else if (this.mode === "cinematic") {
      const c = this.cine; c.t += dt;
      if (c.t > 18) { c.t = 0; c.shot = (c.shot + 1) % 4; }
      const a = this.time * 0.05 + c.shot * 1.7, r = [16, 28, 10, 40][c.shot], hgt = [6, 14, 2.5, 22][c.shot];
      const want = new THREE.Vector3(bp.x + Math.cos(a) * r, bp.y + hgt, bp.z + Math.sin(a) * r);
      this.camera.position.lerp(want, Math.min(1, dt * 0.6)); this.controls.target.lerp(new THREE.Vector3(bp.x, bp.y + 1.3, bp.z), Math.min(1, dt * 1.5)); this.camera.lookAt(this.controls.target);
    }
    if (this.mode === "god" || this.mode === "map") { // WASD / arrow keys move over the land
      const sp = (this.keys.has("shift") ? 90 : 40) * dt, fw = new THREE.Vector3().subVectors(this.controls.target, this.camera.position).setY(0).normalize(), rt = new THREE.Vector3(-fw.z, 0, fw.x), mv = new THREE.Vector3();
      if (this.keys.has("w") || this.keys.has("arrowup")) mv.add(fw); if (this.keys.has("s") || this.keys.has("arrowdown")) mv.sub(fw);
      if (this.keys.has("d") || this.keys.has("arrowright")) mv.add(rt); if (this.keys.has("a") || this.keys.has("arrowleft")) mv.sub(rt);
      if (mv.lengthSq()) { mv.normalize().multiplyScalar(sp); this.controls.target.add(mv); this.camera.position.add(mv); }
    }
    if (this.controls.enabled) this.controls.update();
    const far = this.camera.position.distanceTo(this.controls.target);
    this.pin.visible = far > 90 && this.mode !== "first"; this.pin.position.copy(bp); this.pin.scale.setScalar(Math.max(1, far / 160));
    this.labels.visible = far > 60 && this.mode !== "first" && this.mode !== "cinematic";
    if (this.himLabel) this.himLabel.position.set(bp.x, bp.y + 13 * Math.max(1, far / 160) + 2, bp.z);
    // keep him in sight: if a rock or a hill is between the camera and him, move the camera in front of it
    if (["follow", "orbit", "third", "cinematic"].includes(this.mode) && !this.tween && this.rocks && (this._occ = (this._occ || 0) + 1) % 3 === 0) {
      const from = new THREE.Vector3(bp.x, bp.y + 1.2, bp.z), dir = this.camera.position.clone().sub(from), len = dir.length();
      this._ray = this._ray || new THREE.Raycaster(); this._ray.set(from, dir.normalize()); this._ray.far = len;
      const inCave = this.caveAt?.get(`${this.map?.being?.[0]},${this.map?.being?.[1]}`)?.g;
      const hit = this._ray.intersectObjects([this.rocks, this.terrain, ...(this.caves ? this.caves.children.filter(c => c !== inCave) : [])], true)[0];
      if (hit && hit.distance > 2) { const k = (hit.distance - 0.8) / len; this.camera.position.lerp(from.clone().addScaledVector(dir, hit.distance - 0.8), 0.5); if (this.mode === "follow" || this.mode === "orbit") this.controls.update(); }
    }
    // never below the ground
    const gh = this.surfaceAt(this.camera.position.x, this.camera.position.z) + (this.mode === "first" ? 0.2 : 1.5);
    if (this.camera.position.y < gh) this.camera.position.y = gh;
    // indicator and effects
    this.ring.visible = this.indicator && !this.being.lying && this.mode !== "first" && this.mode !== "cinematic";
    this.ring.position.set(bp.x, bp.y + 0.06, bp.z); this.ring.material.opacity = 0.35 + Math.sin(this.time * 2.4) * 0.15;
    this.rippleT += dt; this.ripple.visible = this.rippleT < 2.4;
    if (this.ripple.visible) { const k = this.rippleT / 2.4; this.ripple.position.set(bp.x, bp.y + 1.2 + k * 1.5, bp.z); this.ripple.scale.setScalar(1 + k * 9); this.ripple.material.opacity = (1 - k) * 0.9; }
    if (this.beacon.visible) this.beacon.children[0].material.opacity = 0.25 + Math.sin(this.time * 3) * 0.1;
    for (const a of this.animals.values()) {
      a.x = lerp(a.x, a.tx, Math.min(1, dt * 1.2)); a.z = lerp(a.z, a.tz, Math.min(1, dt * 1.2));
      const y = a.k === "fish" ? this._waterLevelAt(a.x, a.z) : this.heightAt(a.x, a.z);
      a.g.position.set(a.x, (y > -90 ? y : this.heightAt(a.x, a.z)) + (a.k === "rabbit" ? Math.abs(Math.sin(this.time * 2 + a.x)) * .05 : 0), a.z);
      const W = a.g.userData.wild;
      if (W?.ready) { this._wildStep(a, W, dt); continue; }
      const D = a.g.userData.dog;
      if (D && a.zz && this.being.lie > 0.5) {   // asleep: curled against his back, head the same way as his
        const f = this.being.facing, bp = this.being.root.position, lx = 0.05, lz = -0.5;
        a.tx = bp.x + lx * Math.cos(f) + lz * Math.sin(f); a.tz = bp.z - lx * Math.sin(f) + lz * Math.cos(f);
        let da = f - a.g.rotation.y; da = Math.atan2(Math.sin(da), Math.cos(da)); a.g.rotation.y += da * Math.min(1, dt * 2);
      } else {
        const dx = a.tx - a.x, dz = a.tz - a.z; if (dx * dx + dz * dz > .01) a.g.rotation.y = Math.atan2(-dz, dx);
      }
      if (D) {
        D.lie += ((a.zz && !a.dead ? 1 : 0) - D.lie) * Math.min(1, dt * 1.5);
        if (D.rig?.ready) {
          const px = D.px ?? a.x, pz = D.pz ?? a.z, sp = Math.hypot(a.x - px, a.z - pz) / Math.max(dt, 1e-3); D.px = a.x; D.pz = a.z;
          D.sp = (D.sp ?? 0) + (sp - (D.sp ?? 0)) * Math.min(1, dt * 4);
          // stand on the slope: front and hind feet on the ground, body tilted between them
          const yaw = a.g.rotation.y, fx = Math.cos(yaw) * 0.25, fz = -Math.sin(yaw) * 0.25;
          const yF = this.heightAt(a.x + fx, a.z + fz), yB = this.heightAt(a.x - fx, a.z - fz);
          // the body tilts with the slope a little; the legs stay upright and neither end sinks into the ground
          const pitch = Math.max(-0.25, Math.min(0.25, Math.atan2(yF - yB, 0.5))), lift = 0.2 * Math.sin(pitch);
          if (!a.dead) a.g.position.y = Math.max(yF - lift, yB + lift); else a.g.position.y += 0.12;   // dead: on his side, his flank on the ground
          D.rig.update(dt, { speed: D.sp, lie: D.lie, dead: a.dead, time: this.time, pitch });
          if (!a.dead && D.lie < 0.5) {   // plant the paws: the lowest one rests on the ground under it
            a.g.updateMatrixWorld(true); let gap = Infinity;
            for (const p of D.rig.paws()) gap = Math.min(gap, p.y - 0.035 - this.heightAt(p.x, p.z));
            if (isFinite(gap)) { D.plant = (D.plant ?? gap) + (gap - (D.plant ?? gap)) * Math.min(1, dt * 8); a.g.position.y -= gap; }
          }
          continue;
        }
        const L = D.lie, br = (Math.sin(this.time * 2.1 + a.x) + 1) / 2;
        a.g.position.y -= 0.36 * L;                                       // body down on the ground, legs folded under
        for (const l of D.legs) { l.scale.y = 1 - 0.75 * L; l.position.y = 0.25 + 0.17 * L; }
        for (const m of D.torso) m.scale.set(1, 1 + br * 0.06 * L, 1 + br * 0.05 * L);   // slow breathing
        D.head.position.set(.6 - .02 * L, .98 - .36 * L, 0.0); D.head.rotation.z = -0.35 * L;   // chin down on the paws
        D.tail.rotation.z = .9 + 0.9 * L; D.tail.position.set(-.5 + .1 * L, .82 - .45 * L, .22 * L);   // tail curled round
        D.tail.rotation.x = a.dead ? 0 : Math.sin(this.time * 9) * .5 * (1 - L);
      } else if (a.g.userData.tail && !a.dead) a.g.userData.tail.rotation.x = Math.sin(this.time * 9) * .5;
    }
    let lit = 0;
    for (const f of this.fires.values()) {
      f.flames.forEach((m, i) => { const s = 0.85 + Math.sin(this.time * (9 + i * 3) + i) * .15 + Math.random() * .08; m.scale.set(s, s * (1 + Math.sin(this.time * 7 + i) * .15), s); });
      f.light.intensity = (26 + Math.random() * 8) * (lit++ < 4 ? 1 : 0);
      const p = f.smoke.geometry.attributes.position, ts = f.smoke.userData.t;
      for (let i = 0; i < ts.length; i++) { ts[i] = (ts[i] + dt) % 6; p.setXYZ(i, Math.sin(i * 7.1 + ts[i]) * .3 * ts[i], 1.5 + ts[i] * 1.6, Math.cos(i * 3.3) * .3 * ts[i]); }
      p.needsUpdate = true;
    }
    if (this.grassTime) this.grassTime.value = this.time; this._cullCover();
    this.forest.update(dt, this.camera.position, this.state?.weather?.wind);
    if (this.waterU) this.waterU.time.value = this.time;
    if (this.post) this.post.render(dt); else this.renderer.render(this.scene, this.camera);
  }
  _updateSky(S, M, dt) {
    const m = /(\d\d):(\d\d)\s*$/.exec(S.time || ""), dbg = World3D.debugHour, hour = dbg != null ? dbg : m ? +m[1] + m[2] / 60 : 12;
    const ang = (hour - 6) / 12 * Math.PI;                      // 06:00 sunrise, 18:00 sunset
    const elev = Math.sin(ang) * 1.15, az = ang;
    const sunDir = new THREE.Vector3(Math.cos(az) * Math.cos(Math.max(elev, -0.4)), Math.sin(elev), -0.35).normalize();
    const day = Math.min(1, Math.max(0, (elev + 0.12) / 0.35)), night = 1 - day;
    const wx = S.weather || {}, kind = wx.kind || "clear", cloud = wx.cloud ?? 0.2, wet = ["rain", "storm", "snow"].includes(kind);
    const u = this.sky.material.uniforms; u.sunPosition.value.copy(sunDir);
    u.turbidity.value = 3 + cloud * 12; u.rayleigh.value = wet ? 0.6 : 1.6 + (1 - Math.abs(Math.sin(ang))) * 1.4;
    const target = this.controls.target;
    this.sun.position.copy(target).addScaledVector(sunDir, 200); this.sun.target.position.copy(target);
    const golden = Math.max(0, 1 - Math.abs(elev) * 2.2) * day;
    this.sun.color.setHSL(0.09 - golden * 0.04, 0.4 + golden * 0.5, 0.75 + (1 - golden) * 0.2);
    this.sun.intensity = day * (2.4 - cloud * 1.6);
    const md = new THREE.Vector3(-sunDir.x, Math.max(0.25, -sunDir.y), 0.3).normalize();
    this.moonLight.position.copy(target).addScaledVector(md, 200); this.moonLight.target.position.copy(target); this.moonLight.intensity = night * 0.55;
    this.moon.position.copy(this.camera.position).addScaledVector(md, 1400); this.moon.material.opacity = night * (1 - cloud * .8);
    this.stars.position.copy(this.camera.position); this.stars.material.opacity = night * (1 - cloud) * 0.95;
    const envMap = night > 0.7 ? this.env.night : golden > 0.35 ? (this.env.dawn || this.env.forest) : this.env.forest;
    if (envMap !== this.scene.environment) this.scene.environment = envMap || null;
    const ibl = !!this.scene.environment;
    this.scene.environmentIntensity = (0.08 + day * 0.5) * (1 - cloud * 0.35);
    this.hemi.intensity = (0.35 + day * 0.75) * (ibl ? 0.55 : 1); this.hemi.color.setHSL(0.6, 0.35, 0.55 + day * 0.2); this.hemi.groundColor.setHSL(0.09, 0.3, 0.18 + day * 0.12);
    // horizon / fog colour follows the sky
    const horizon = new THREE.Color().setHSL(0.58, 0.25 - golden * 0.1, 0.08 + day * 0.55).lerp(new THREE.Color("#e0a070"), golden * 0.35).lerp(new THREE.Color("#8a9098"), cloud * 0.5 * day);
    this.scene.fog.color.copy(horizon);
    const far = (kind === "fog" ? 140 : kind === "storm" ? 260 : kind === "rain" ? 360 : kind === "snow" ? 300 : 900) * this.profile.view;
    this.scene.fog.near = lerp(this.scene.fog.near, kind === "fog" ? 10 : 120, dt); this.scene.fog.far = lerp(this.scene.fog.far, far, dt);
    this.renderer.toneMappingExposure = (0.55 + day * 0.35 + night * 0.25) * this.exposure;
    // clouds and precipitation
    const windv = wx.wind ?? 0.2;
    this.cloudDeck.update(dt, this.camera.position, wx, { sunDir, sunCol: this.sun.color, sky: new THREE.Color(0.45, 0.6, 0.8).lerp(horizon, 0.5), horizon, day });
    // wet ground: darker and glossier while it rains, drying slowly afterwards
    this.wet = (this.wet ?? 0) + (((kind === "rain" || kind === "storm") ? 1 : 0) - (this.wet ?? 0)) * Math.min(1, dt * ((kind === "rain" || kind === "storm") ? 0.05 : 0.01));
    this.terrainMat?.setWet?.(this.wet);
    this.rain.visible = kind === "rain" || kind === "storm"; this.snow.visible = kind === "snow";
    const drop = (obj, speed, drift) => {
      obj.position.set(target.x, target.y - 10, target.z);
      const p = obj.geometry.attributes.position, step = obj === this.rain ? 2 : 1;
      for (let i = 0; i < p.count; i += step) {
        let y = p.getY(i) - speed * dt; let x = p.getX(i) + drift * dt;
        if (y < 0) { y += 70; x = (Math.random() - .5) * 140; const z = (Math.random() - .5) * 140; p.setZ(i, z); if (step === 2) p.setZ(i + 1, z); }
        if (x > 70) x -= 140;
        p.setX(i, x); p.setY(i, y); if (step === 2) { p.setX(i + 1, x + .15 + windv * .5); p.setY(i + 1, y - 1.6); }
      }
      p.needsUpdate = true;
    };
    if (this.rain.visible) drop(this.rain, kind === "storm" ? 70 : 48, windv * 8);
    if (this.snow.visible) drop(this.snow, 4, windv * 3 + Math.sin(this.time) * .5);
    if (kind === "storm") {
      this.nextFlash -= dt;
      if (this.nextFlash < 0) { this.flash = 0.25; this.nextFlash = 4 + Math.random() * 10; this.onThunder?.(); }
    }
    if (this.flash > 0) { this.flash -= dt; this.hemi.intensity += 3 * Math.max(0, this.flash) / .25; }
    if (this.grassWind) this.grassWind.value = 0.15 + windv * 0.9 + (kind === "storm" ? .5 : 0);
    if (this.waterU) {
      this.waterU.sunDir.value.copy(sunDir); this.waterU.sunCol.value.copy(this.sun.color); this.waterU.rain.value = this.rain.visible ? 1 : 0;
      this.waterU.skyCol.value.copy(horizon).lerp(new THREE.Color(0.45, 0.62, 0.8), day * (1 - cloud) * .6);
      this.waterU.fogColor.value.copy(horizon); this.waterU.fogNear.value = this.scene.fog.near; this.waterU.fogFar.value = this.scene.fog.far; this.waterU.night.value = night;
      this.waterU.deep.value.setHSL(0.54, 0.6, 0.07 + day * 0.09, THREE.SRGBColorSpace); this.waterU.shallow.value.setHSL(0.5, 0.45, 0.13 + day * 0.15, THREE.SRGBColorSpace);
    }
    this.daylight = day; this.windv = windv; this.kind = kind;
  }
}
