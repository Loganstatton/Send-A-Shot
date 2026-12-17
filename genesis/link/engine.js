/* Genesis engine (browser port of the Python simulation).
 *
 * World physics, appearance-only perception, bodies, emotions and the
 * associative learner run here. The language mind is pluggable: the page
 * hands in an async think(system, prompt) function. Nothing in this file
 * fakes a thought when no mind is connected.
 */
(function (root) {
'use strict';

const DAY = 1440;
const DEEP = 'D', SHALLOW = 'S', RIVER = 'R', SAND = 's', GRASS = 'g', SOIL = 'd', FOREST = 'f',
  HILL = 'h', ROCK = 'm', CAVE = 'c', BURNT = 'b';
const WATER = new Set([DEEP, SHALLOW, RIVER]);
const MOVE_COST = { D: 3, S: 2, R: 2, s: 1, g: 1, d: 1, f: 2, h: 2, m: 4, c: 1, b: 1 };
const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
const NEIGH8 = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];

const ITEMS = {
  branch: { material: 'wood', mass: 1.4, hardness: 0.4, length: 1.2, flammability: 0.6 },
  stone: { material: 'stone', mass: 2.0, hardness: 0.9, length: 0.3 },
  flint: { material: 'stone', mass: 1.0, hardness: 0.95, length: 0.25, brittle: 1.0 },
  flake: { material: 'stone', mass: 0.2, hardness: 0.9, sharpness: 0.85, length: 0.15 },
  grass_tuft: { material: 'plant', mass: 0.1, hardness: 0.05, pliable: 0.9, flammability: 0.95, nutrition: 0.005 },
  berry_red: { material: 'plant', mass: 0.05, nutrition: 0.07, hydration: 0.02 },
  berry_purple: { material: 'plant', mass: 0.05, nutrition: 0.03, hydration: 0.02, toxicity: 0.35 },
  fruit: { material: 'plant', mass: 0.3, nutrition: 0.14, hydration: 0.06 },
  mushroom_brown: { material: 'fungus', mass: 0.1, nutrition: 0.06 },
  mushroom_pale: { material: 'fungus', mass: 0.1, nutrition: 0.05 },
  meat: { material: 'flesh', mass: 1.0, nutrition: 0.3, pathogen: 0.55, spoil: 0.0 },
  fish: { material: 'flesh', mass: 0.6, nutrition: 0.2, pathogen: 0.3, spoil: 0.0 },
  bone: { material: 'bone', mass: 0.4, hardness: 0.7, length: 0.5, sharpness: 0.2 },
  hide: { material: 'hide', mass: 1.0, pliable: 0.7, insulation: 0.5, flammability: 0.2 },
  ash: { material: 'ash', mass: 0.05 },
};
const ANIMALS = {
  rabbit: { hp: 0.3, speed: 2, flee: 4, meat: 1, mass: 2.5 },
  deer: { hp: 1.2, speed: 2, flee: 6, meat: 4, mass: 40 },
  wolf: { hp: 1.0, speed: 1, flee: 0, meat: 2, mass: 30 },
  fish: { hp: 0.2, speed: 3, flee: 1, meat: 1, mass: 0.6 },
};

const clamp = (v, lo = 0, hi = 1) => v < lo ? lo : v > hi ? hi : v;
const r4 = v => Math.round(v * 10000) / 10000;
const cheb = (ax, ay, bx, by) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));

/* ---------------------------------------------------------------- random */
class RNG {
  constructor(seed) { this.s = (seed >>> 0) || 1; }
  random() {
    let t = (this.s = (this.s + 0x6D2B79F5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(a, b) { return a + Math.floor(this.random() * (b - a + 1)); }
  range(n) { return Math.floor(this.random() * n); }
  uniform(a, b) { return a + (b - a) * this.random(); }
  choice(a) { return a[Math.floor(this.random() * a.length)]; }
  shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(this.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
}

function hash2(seed, x, y) {
  let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 2147483647)) >>> 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) & 0xFFFF) / 65535;
}
function noise(seed, x, y, scale) {
  x /= scale; y /= scale;
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash2(seed, x0, y0), b = hash2(seed, x0 + 1, y0), c = hash2(seed, x0, y0 + 1), d = hash2(seed, x0 + 1, y0 + 1);
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}
function fractal(seed, x, y, scale, oct = 4) {
  let t = 0, amp = 1, norm = 0;
  for (let o = 0; o < oct; o++) { t += noise(seed + o * 101, x, y, scale / 2 ** o) * amp; norm += amp; amp *= 0.5; }
  return t / norm;
}

/* ----------------------------------------------------------------- world */
class World {
  constructor(seed = 1, w = 84, h = 64, seasonDays = 6, skipGen = false) {
    this.seed = seed; this.w = w; this.h = h; this.seasonDays = seasonDays;
    this.rng = new RNG(seed * 9973 + 7);
    this.tick = 6 * 60;
    this.things = new Map(); this.grid = new Map();
    this.nextId = 1; this.events = [];
    this.weather = { state: 'clear', wind: 0.2, since: 0 };
    this.dryness = 0.5; this.burntAt = {};
    this.terrain = []; this.elev = []; this.grass = [];
    this.terrainVer = 0;
    if (!skipGen) this._generate();
  }
  get day() { return Math.floor(this.tick / DAY); }
  get hour() { return (this.tick % DAY) / 60; }
  get season() { return SEASONS[Math.floor(this.day / this.seasonDays) % 4]; }
  get daylight() {
    const h = this.hour; let v;
    if (h >= 7 && h <= 18) v = 1; else if (h >= 5 && h < 7) v = (h - 5) / 2; else if (h > 18 && h <= 20) v = 1 - (h - 18) / 2; else v = 0;
    const st = this.weather.state;
    if (st === 'rain' || st === 'snow') v *= 0.75; else if (st === 'storm') v *= 0.5;
    return v;
  }
  ambientTemp(x, y) {
    const base = { spring: 12, summer: 24, autumn: 11, winter: -1 }[this.season];
    const di = 6 * Math.cos((this.hour - 15) / 24 * 2 * Math.PI);
    const wx = { clear: 0, cloudy: -1.5, rain: -3, storm: -5, snow: -3 }[this.weather.state];
    let t = base + di + wx;
    if (x !== undefined) {
      t -= 8 * Math.max(0, this.elev[this.idx(x, y)] - 0.6);
      if (this.terrain[this.idx(x, y)] === CAVE) t = 0.4 * t + 0.6 * 11;
    }
    return t;
  }
  idx(x, y) { return y * this.w + x; }
  inside(x, y) { return x >= 0 && x < this.w && y >= 0 && y < this.h; }
  tile(x, y) { return this.terrain[y * this.w + x]; }
  setTile(x, y, t) { this.terrain[y * this.w + x] = t; this.terrainVer++; }

  _generate() {
    const { w, h, seed: s } = this;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let e = fractal(s, x, y, 30); e = 0.75 * e + 0.25 * fractal(s + 7, x, y, 70, 2); this.elev.push(e);
    }
    const lo = Math.min(...this.elev), hi = Math.max(...this.elev);
    this.elev = this.elev.map(e => (e - lo) / (hi - lo));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const e = this.elev[this.idx(x, y)], m = fractal(s + 31, x, y, 22);
      let t;
      if (e < 0.2) t = DEEP; else if (e < 0.27) t = SHALLOW; else if (e < 0.31) t = SAND;
      else if (e > 0.8) t = ROCK; else if (e > 0.68) t = HILL;
      else if (m > 0.56) t = FOREST; else if (m < 0.33) t = SOIL; else t = GRASS;
      this.terrain.push(t);
    }
    const r = this.rng;
    for (let k = 0; k < 3; k++) {
      const c = [];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const e = this.elev[this.idx(x, y)]; if (e > 0.66 && e < 0.78) c.push([x, y]); }
      if (!c.length) break;
      let [x, y] = r.choice(c);
      for (let st = 0; st < 400; st++) {
        const t = this.tile(x, y); if (t === DEEP || t === SHALLOW) break;
        this.terrain[this.idx(x, y)] = RIVER;
        let best = null;
        for (const [dx, dy] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
          const nx = x + dx, ny = y + dy;
          if (!this.inside(nx, ny) || this.tile(nx, ny) === RIVER) continue;
          const v = this.elev[this.idx(nx, ny)] + r.random() * 0.03;
          if (!best || v < best[0]) best = [v, nx, ny];
        }
        if (!best) break; x = best[1]; y = best[2];
      }
    }
    const edge = [];
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const t = this.tile(x, y);
      if ((t === ROCK || t === HILL) && NEIGH8.some(([dx, dy]) => [GRASS, FOREST, SOIL, SAND].includes(this.tile(x + dx, y + dy)))) edge.push([x, y]);
    }
    r.shuffle(edge);
    for (const [x, y] of edge.slice(0, Math.max(3, Math.floor(edge.length / 40)))) this.terrain[this.idx(x, y)] = CAVE;
    this.grass = this.terrain.map(t => (t === GRASS || t === SOIL || t === FOREST) ? 0.8 : 0);
    this._populate();
  }
  _randTile(kinds, tries = 500) {
    for (let i = 0; i < tries; i++) { const x = this.rng.range(this.w), y = this.rng.range(this.h); if (kinds.includes(this.tile(x, y))) return [x, y]; }
    return null;
  }
  _populate() {
    const r = this.rng, n = this.w * this.h; let p;
    for (let i = 0; i < n / 14; i++) {
      p = r.random() < 0.8 ? this._randTile([FOREST]) : this._randTile([GRASS]);
      if (p) this.add('tree', p[0], p[1], { fruit_tree: r.random() < 0.18, fruit: 0, branches: r.int(2, 6), dryness: 0.3, alive: true, mass: 500 });
    }
    for (let i = 0; i < n / 90; i++) if ((p = this._randTile([GRASS, FOREST, SOIL]))) this.add('bush_red', p[0], p[1], { berries: r.int(0, 6), mass: 50 });
    for (let i = 0; i < n / 110; i++) if ((p = this._randTile([GRASS, FOREST, SOIL, SAND]))) this.add('bush_purple', p[0], p[1], { berries: r.int(0, 6), mass: 50 });
    for (let i = 0; i < n / 60; i++) if ((p = this._randTile([SOIL, SAND, HILL, GRASS, ROCK]))) this.addItem('stone', p[0], p[1]);
    for (let i = 0; i < n / 220; i++) if ((p = this._randTile([HILL, ROCK, SAND]))) this.addItem('flint', p[0], p[1]);
    for (let i = 0; i < n / 70; i++) if ((p = this._randTile([FOREST, GRASS]))) this.addItem('branch', p[0], p[1], { dryness: r.uniform(0.3, 0.9), length: r.uniform(0.6, 1.8) });
    for (let i = 0; i < n / 160; i++) if ((p = this._randTile([FOREST]))) {
      if (r.random() < 0.5) this.addItem('mushroom_brown', p[0], p[1]); else this.addItem('mushroom_pale', p[0], p[1], { toxicity: r.choice([0, 0, 0.45, 0.6]) });
    }
    for (let i = 0; i < 8; i++) if ((p = this._randTile([HILL, ROCK, SAND]))) this.add('boulder', p[0], p[1], { mass: 300, hardness: 0.95 });
    for (const [kind, count, where] of [['rabbit', 14, [GRASS, SOIL, FOREST]], ['deer', 5, [GRASS, FOREST]], ['wolf', 2, [FOREST, HILL]], ['fish', 11, [DEEP, SHALLOW]]])
      for (let i = 0; i < count; i++) if ((p = this._randTile(where))) this.spawnAnimal(kind, p[0], p[1]);
  }
  _gk(x, y) { return y * this.w + x; }
  _gAdd(id, x, y) { const k = this._gk(x, y); let s = this.grid.get(k); if (!s) this.grid.set(k, s = new Set()); s.add(id); }
  _gDel(id, x, y) { const s = this.grid.get(this._gk(x, y)); if (s) s.delete(id); }
  add(kind, x, y, props) { const id = this.nextId++; const th = { id, kind, x, y, p: props || {}, held_by: null }; this.things.set(id, th); this._gAdd(id, x, y); return th; }
  addItem(kind, x, y, over) { const p = Object.assign({}, ITEMS[kind]); if (p.dryness === undefined) p.dryness = 0.5; p.item = true; Object.assign(p, over || {}); return this.add(kind, x, y, p); }
  spawnAnimal(kind, x, y) { const a = ANIMALS[kind]; return this.add(kind, x, y, { animal: true, hp: a.hp, hunger: this.rng.uniform(0, 0.4), cd: 0, age: 0, mass: a.mass }); }
  remove(id) { const th = this.things.get(id); if (!th) return null; this.things.delete(id); if (th.held_by === null) this._gDel(id, th.x, th.y); return th; }
  moveThing(th, x, y) { if (th.held_by === null) { this._gDel(th.id, th.x, th.y); this._gAdd(th.id, x, y); } th.x = x; th.y = y; }
  at(x, y) { const s = this.grid.get(this._gk(x, y)); if (!s) return []; const o = []; for (const i of s) { const t = this.things.get(i); if (t) o.push(t); } return o; }
  near(x, y, r) {
    const o = [];
    for (let yy = Math.max(0, y - r); yy < Math.min(this.h, y + r + 1); yy++)
      for (let xx = Math.max(0, x - r); xx < Math.min(this.w, x + r + 1); xx++) {
        const s = this.grid.get(yy * this.w + xx); if (!s) continue;
        for (const i of s) { const t = this.things.get(i); if (t) o.push(t); }
      }
    return o;
  }
  fireAt(x, y) { for (const t of this.at(x, y)) if (t.kind === 'fire') return t; return null; }
  cover(x, y) {
    if (this.tile(x, y) === CAVE) return 1;
    let c = 0;
    for (const th of this.at(x, y)) {
      const p = th.p;
      if (p.item && p.placed) c += (p.mass || 0) * (0.5 + (p.length || 0));
      if (th.kind === 'tree' && p.alive) c += this.season !== 'winter' ? 4 : 1.5;
    }
    return clamp(c / 14);
  }
  exposedWetness(x, y) { const p = { rain: 0.6, storm: 1.0, snow: 0.4 }[this.weather.state] || 0; return p * (1 - this.cover(x, y)); }
  emit(kind, data) { this.events.push(Object.assign({ kind, tick: this.tick }, data)); }
  ignite(x, y, fuel, cause) {
    const f = this.fireAt(x, y); if (f) { f.p.fuel += fuel; return f; }
    const nf = this.add('fire', x, y, { fuel, intensity: 0.6, mass: 0 }); this.emit('ignition', { x, y, cause }); return nf;
  }
  friction(x, y, a, b, effort = 1) {
    const pa = a.p, pb = b.p;
    const dry = Math.min(pa.dryness ?? 0.5, pb.dryness ?? 0.5);
    const hard = ((pa.hardness ?? 0.3) + (pb.hardness ?? 0.3)) / 2;
    const bothWood = pa.material === 'wood' && pb.material === 'wood';
    let gain = effort * 0.045 * hard * dry * dry * (bothWood ? 1.6 : 0.6);
    if (this.exposedWetness(x, y) > 0.2) gain *= 0.2;
    const heat = (pb.heat || 0) + gain; pb.heat = heat; pb.heat_tick = this.tick;
    const cands = this.at(x, y).filter(t => t.p.flammability);
    for (const t of [a, b]) if (t.p.flammability && !cands.includes(t)) cands.push(t);
    for (const t of cands) {
      const p = t.p, point = 1 + (1 - (p.dryness ?? 0.5)) * 3 + (1 - (p.flammability || 0)) * 2;
      if (heat > point) { this.emit('friction_ignition', { x, y, thing: t.kind }); this.ignite(x, y, 30 + 120 * (p.flammability || 0), 'friction'); pb.heat = 0; break; }
    }
    return gain;
  }
  _coolThings() { for (const th of this.things.values()) { const p = th.p; if (p.heat && this.tick - (p.heat_tick || 0) > 2) p.heat = Math.max(0, p.heat - 0.08); } }
  _weather() {
    const r = this.rng, st = this.weather.state, season = this.season;
    const rainy = { spring: 0.12, summer: 0.06, autumn: 0.14, winter: 0.1 }[season];
    const roll = r.random(); let nxt;
    if (st === 'clear') nxt = roll < 0.15 ? 'cloudy' : 'clear';
    else if (st === 'cloudy') { if (roll < rainy * 2.5) nxt = r.random() < (season === 'summer' ? 0.35 : 0.15) ? 'storm' : 'rain'; else nxt = roll < 0.45 ? 'clear' : 'cloudy'; }
    else if (st === 'rain' || st === 'snow') nxt = roll < 0.12 ? 'cloudy' : st;
    else nxt = roll < 0.2 ? 'rain' : 'storm';
    if (nxt === 'rain' && this.ambientTemp() < 0) nxt = 'snow';
    if (nxt !== st) { this.weather.state = nxt; this.weather.since = this.tick; this.emit('weather', { state: nxt }); }
    this.weather.wind = clamp(this.weather.wind + r.uniform(-0.1, 0.1) + (nxt === 'storm' ? 0.1 : -0.02), 0.05, 1);
    let wet = { rain: -0.05, storm: -0.08, snow: -0.03, cloudy: 0, clear: 0.02 }[nxt];
    if (season === 'summer' && nxt === 'clear') wet += 0.015;
    this.dryness = clamp(this.dryness + wet, 0.05, 0.98);
  }
  _ecology() {
    const r = this.rng, season = this.season, growing = season === 'spring' || season === 'summer';
    for (const th of [...this.things.values()]) {
      const k = th.kind, p = th.p;
      if (k === 'bush_red' || k === 'bush_purple') {
        const rate = growing ? 0.05 : (season === 'autumn' ? 0.02 : 0);
        if (p.berries < 8 && r.random() < rate) p.berries++;
        if (season === 'winter' && p.berries > 0 && r.random() < 0.05) p.berries--;
      } else if (k === 'tree' && p.alive) {
        if (p.fruit_tree) { if ((season === 'summer' || season === 'autumn') && p.fruit < 6 && r.random() < 0.03) p.fruit++; if (season === 'winter') p.fruit = 0; }
        if (p.branches < 8 && r.random() < 0.01) p.branches++;
        if ((this.weather.state === 'storm' || season === 'autumn') && p.branches > 0 && r.random() < 0.01) {
          p.branches--; const nx = th.x + r.int(-1, 1), ny = th.y + r.int(-1, 1);
          if (this.inside(nx, ny) && !WATER.has(this.tile(nx, ny))) this.addItem('branch', nx, ny, { dryness: this.dryness * 0.6, length: r.uniform(0.5, 1.8) });
        }
        p.dryness = clamp(0.2 + this.dryness * 0.5);
      } else if (k === 'tree' && !p.alive) {
        if (season === 'spring' && r.random() < 0.003) Object.assign(p, { alive: true, branches: 1, dryness: 0.3 });
      } else if (p.item) {
        if (th.held_by === null) {
          let target = this.cover(th.x, th.y) < 0.5 ? this.dryness : 0.85;
          if (this.fireAt(th.x, th.y) || this._fireAdjacent(th.x, th.y)) target = 1;
          p.dryness = clamp((p.dryness ?? 0.5) + (target - (p.dryness ?? 0.5)) * 0.1);
        }
        if ('spoil' in p) {
          p.spoil += 0.004 * (this.ambientTemp() > 15 ? 1.5 : 0.6);
          p.pathogen = clamp((p.pathogen || 0) + 0.003);
          if (p.spoil > 1.5 && th.held_by === null) this.remove(th.id);
        }
      } else if (k === 'carcass') {
        p.rot = (p.rot || 0) + 0.01; if (p.rot > 1 || p.meat <= 0) this.remove(th.id);
      }
    }
    const gr = growing ? 0.02 : (season === 'autumn' ? 0.004 : 0);
    for (let i = 0; i < this.terrain.length; i++) { const t = this.terrain[i]; if (t === GRASS || t === SOIL || t === FOREST) this.grass[i] = Math.min(1, this.grass[i] + gr); }
    for (const key of Object.keys(this.burntAt)) {
      if (this.tick - this.burntAt[key] > DAY * 4 && growing && r.random() < 0.1) {
        const [x, y] = key.split(',').map(Number); this.setTile(x, y, GRASS); delete this.burntAt[key];
      }
    }
    if ((this.weather.state === 'rain' || this.weather.state === 'storm') && r.random() < 0.08) {
      const p = this._randTile([FOREST], 50);
      if (p) { if (r.random() < 0.5) this.addItem('mushroom_brown', p[0], p[1]); else this.addItem('mushroom_pale', p[0], p[1], { toxicity: r.choice([0, 0.45, 0.6]) }); }
    }
    if (season === 'spring') {
      const counts = {}; for (const th of this.things.values()) if (th.p.animal) counts[th.kind] = (counts[th.kind] || 0) + 1;
      const caps = { rabbit: 24, deer: 8, wolf: 4, fish: 18 }, br = { rabbit: 0.02, deer: 0.006, wolf: 0.003, fish: 0.01 };
      for (const th of [...this.things.values()]) {
        const k = th.kind;
        if (th.p.animal && (counts[k] || 0) < caps[k] && th.p.hunger < 0.5 && r.random() < br[k]) { this.spawnAnimal(k, th.x, th.y); counts[k] = (counts[k] || 0) + 1; }
      }
    }
  }
  _fireAdjacent(x, y) { for (const [dx, dy] of NEIGH8) { const nx = x + dx, ny = y + dy; if (this.inside(nx, ny) && this.fireAt(nx, ny)) return true; } return false; }
  _fires() {
    const r = this.rng;
    for (const f of [...this.things.values()].filter(t => t.kind === 'fire')) {
      const p = f.p, x = f.x, y = f.y; p.fuel -= 1;
      for (const th of this.at(x, y)) {
        if (th === f) continue; const tp = th.p;
        if (tp.item && (tp.flammability || 0) > 0.1) {
          if (r.random() < 0.05 * tp.flammability * (0.3 + (tp.dryness ?? 0.5))) { p.fuel += 60 * tp.mass * tp.flammability; this.remove(th.id); this.addItem('ash', x, y); }
        } else if ('nutrition' in tp && ['flesh', 'plant', 'fungus'].includes(tp.material)) {
          tp.cooked = (tp.cooked || 0) + 0.02; if (tp.cooked > 0.6) tp.pathogen = 0; if (tp.cooked > 2) tp.nutrition = Math.max(0.01, tp.nutrition * 0.98);
        } else if (th.kind === 'tree' && tp.alive) {
          p.fuel += 2; if (r.random() < 0.004) { tp.alive = false; tp.fruit = 0; tp.branches = 0; this.emit('tree_burned', { x, y }); }
        }
      }
      const rainf = this.exposedWetness(x, y); if (rainf > 0.1) p.fuel -= 6 * rainf;
      p.intensity = clamp(p.fuel / 120, 0.1, 1);
      if (this.dryness > 0.6 && r.random() < 0.004 * this.weather.wind * this.dryness * p.intensity) {
        const [dx, dy] = r.choice(NEIGH8), nx = x + dx, ny = y + dy;
        if (this.inside(nx, ny) && [GRASS, FOREST].includes(this.tile(nx, ny)) && !this.fireAt(nx, ny)) {
          this.ignite(nx, ny, 25, 'spread'); this.setTile(nx, ny, BURNT); this.burntAt[nx + ',' + ny] = this.tick; this.grass[this.idx(nx, ny)] = 0;
        }
      }
      if (p.fuel <= 0) { this.remove(f.id); this.emit('fire_out', { x, y, rain: rainf > 0.1 }); }
    }
    if (this.weather.state === 'storm' && r.random() < 0.0025) {
      const x = r.range(this.w), y = r.range(this.h); this.emit('lightning', { x, y });
      if ([FOREST, GRASS].includes(this.tile(x, y)) || this.at(x, y).some(t => t.kind === 'tree'))
        if (r.random() < 0.3 + this.dryness * 0.5) this.ignite(x, y, 120, 'lightning');
    }
  }
  _stepAnimal(a, agents) {
    const r = this.rng, p = a.p, k = a.kind, spec = ANIMALS[k];
    p.hunger = clamp(p.hunger + 0.0006); p.age++;
    if (p.cd > 0) { p.cd--; return; }
    p.cd = spec.speed - 1 + (r.random() < 0.3 ? 1 : 0);
    const x = a.x, y = a.y;
    const stepTo = (tx, ty, away) => {
      let best = null, bd = null;
      for (const [dx, dy] of NEIGH8.concat([[0, 0]])) {
        const nx = x + dx, ny = y + dy; if (!this.inside(nx, ny)) continue;
        const t = this.tile(nx, ny);
        if (k === 'fish') { if (t !== DEEP && t !== SHALLOW) continue; }
        else if (t === DEEP || t === ROCK || (WATER.has(t) && r.random() < 0.7)) continue;
        if (this.fireAt(nx, ny)) continue;
        let d = (nx - tx) ** 2 + (ny - ty) ** 2; d = away ? -d : d; d += r.random() * 0.5;
        if (bd === null || d < bd) { best = [nx, ny]; bd = d; }
      }
      if (best) this.moveThing(a, best[0], best[1]);
    };
    const living = agents.filter(g => g.body.alive);
    if (k === 'fish') { stepTo(x + r.int(-3, 3), y + r.int(-3, 3)); return; }
    for (const f of this.near(x, y, 4)) if (f.kind === 'fire') { stepTo(f.x, f.y, true); return; }
    if (k === 'rabbit' || k === 'deer') {
      const threats = living.filter(g => Math.abs(g.x - x) + Math.abs(g.y - y) <= spec.flee).map(g => [g.x, g.y])
        .concat(this.near(x, y, spec.flee).filter(t => t.kind === 'wolf').map(t => [t.x, t.y]));
      if (threats.length) { stepTo(threats[0][0], threats[0][1], true); return; }
      const gi = this.idx(x, y);
      if (this.grass[gi] > 0.2 && p.hunger > 0.2) { this.grass[gi] -= 0.1; p.hunger = clamp(p.hunger - 0.15); }
      else stepTo(x + r.int(-4, 4), y + r.int(-4, 4));
      if (p.hunger >= 1 && r.random() < 0.01) this._die(a, 'starved');
      return;
    }
    if (k === 'wolf') {
      const night = this.daylight < 0.3; let prey = null;
      if (p.hunger > 0.45) {
        const c = this.near(x, y, 10).filter(t => t.kind === 'rabbit' || t.kind === 'deer');
        if (night && p.hunger > 0.6) for (const g of living) if (Math.abs(g.x - x) + Math.abs(g.y - y) <= 6) c.push(g);
        if (c.length) prey = c.reduce((m, t) => (Math.abs(t.x - x) + Math.abs(t.y - y) < Math.abs(m.x - x) + Math.abs(m.y - y) ? t : m));
      }
      if (p.hunger >= 1 && r.random() < 0.004) { this._die(a, 'starved'); return; }
      if (!prey) { stepTo(x + r.int(-3, 3), y + r.int(-3, 3)); return; }
      if (cheb(prey.x, prey.y, x, y) <= 1) {
        if (prey.aid === undefined) {
          if (r.random() < (prey.kind === 'rabbit' ? 0.35 : 0.12)) { this._die(prey, 'killed by predator'); p.hunger = clamp(p.hunger - 0.7); }
        } else if (r.random() < 0.4) { this.emit('bite', { agent: prey.aid, x: prey.x, y: prey.y }); p.hunger = clamp(p.hunger - 0.15); p.cd = 25; }
      } else stepTo(prey.x, prey.y);
    }
  }
  _die(a, cause) {
    const spec = ANIMALS[a.kind], x = a.x, y = a.y; this.remove(a.id);
    if (a.kind === 'fish') this.addItem('fish', x, y);
    else this.add('carcass', x, y, { of: a.kind, meat: spec.meat, mass: spec.mass, rot: 0, hide: (a.kind === 'deer' || a.kind === 'wolf') ? 1 : 0 });
    this.emit('animal_death', { animal: a.kind, cause, x, y });
  }
  damageAnimal(a, dmg, by) { a.p.hp -= dmg; if (a.p.hp <= 0) { this._die(a, by ? 'struck by ' + by : 'struck'); return true; } return false; }
  step(agents) {
    this.events = []; this.tick++;
    if (this.tick % 30 === 0) this._weather();
    if (this.tick % 20 === 0) { this._ecology(); this._coolThings(); }
    this._fires();
    for (const a of [...this.things.values()]) if (a.p.animal && this.things.has(a.id)) this._stepAnimal(a, agents);
    return this.events;
  }
  toJSON() {
    return {
      seed: this.seed, w: this.w, h: this.h, seasonDays: this.seasonDays, tick: this.tick, nextId: this.nextId,
      weather: this.weather, dryness: this.dryness, terrain: this.terrain.join(''),
      elev: this.elev.map(e => String.fromCharCode(48 + Math.round(e * 70))).join(''),
      grass: this.grass.map(g => String.fromCharCode(48 + Math.round(clamp(g) * 70))).join(''),
      burntAt: this.burntAt, things: [...this.things.values()], rng: this.rng.s,
    };
  }
  static fromJSON(d) {
    const w = new World(d.seed, d.w, d.h, d.seasonDays, true);
    Object.assign(w, { tick: d.tick, nextId: d.nextId, weather: d.weather, dryness: d.dryness, burntAt: d.burntAt || {} });
    w.terrain = d.terrain.split('');
    w.elev = [...d.elev].map(c => (c.charCodeAt(0) - 48) / 70);
    w.grass = [...d.grass].map(c => (c.charCodeAt(0) - 48) / 70);
    w.rng.s = d.rng >>> 0;
    for (const th of d.things) { w.things.set(th.id, th); if (th.held_by === null) w._gAdd(th.id, th.x, th.y); }
    return w;
  }
}

/* ------------------------------------------------------------ perception */
const CREATURES = {
  rabbit: ['small-darting-creature', 'a small furry creature with long ears that twitches and darts'],
  deer: ['tall-creature', 'a tall slender four-legged creature with branching growths on its head'],
  wolf: ['grey-creature', 'a lean grey four-legged creature with a long snout and watchful eyes'],
  fish: ['silver-flicker', 'quick silver flickers just beneath the shimmering surface'],
};
const dryWord = d => d > 0.75 ? 'dry and brittle' : d < 0.35 ? 'damp' : '';
function describeThing(th) {
  const k = th.kind, p = th.p;
  if (k === 'tree') {
    if (!p.alive) return ['black-column', 'a blackened, bare column that smells of smoke'];
    const fr = (p.fruit || 0) > 0;
    return [fr ? 'column+orbs' : 'column', 'a tall rough brown column crowned with a rustling mass of green' + (fr ? ', heavy yellow-green orbs hanging from it' : '')];
  }
  if (k === 'bush_red' || k === 'bush_purple') {
    if ((p.berries || 0) <= 0) return ['tangle', 'a low tangle of leaves and thin stems'];
    return k === 'bush_red' ? ['tangle+red-spheres', 'a low leafy tangle hung with small glossy red spheres'] : ['tangle+purple-spheres', 'a low leafy tangle hung with small dull dark-purple spheres'];
  }
  if (k === 'boulder') return ['great-mass', 'a huge grey mass that will not move'];
  if (k === 'fire') return ['flicker', ((p.intensity ?? 0.5) > 0.6 ? 'a large roaring' : 'a small') + ' flickering brightness that sways, crackles and pours out heat'];
  if (k === 'carcass') { const c = CREATURES[p.of] || ['creature', 'a creature']; return ['still-' + c[0], c[1].split(' that ')[0].split(' with ')[0] + ', lying limp and still; it smells']; }
  if (ANIMALS[k] && p.animal) return CREATURES[k];
  if (k === 'composite') { const parts = [...new Set(p.parts || [])].sort(); return ['bound(' + parts.join('+') + ')', 'a joined object: ' + [...new Set(p.part_desc || parts)].sort().join(' bound to ')]; }
  const dr = p.dryness ?? 0.5, dw = dryWord(dr);
  switch (k) {
    case 'branch': return ['long-brown-piece' + (dr > 0.75 ? '/dry' : dr < 0.35 ? '/damp' : ''), 'a long thin brown piece, light and rigid' + (dw ? ', ' + dw : '')];
    case 'stone': return ['grey-lump', 'a heavy grey lump, smooth and cool'];
    case 'flint': return ['glassy-lump', 'a dark glassy lump with sharp-edged ridges'];
    case 'flake': return ['glassy-shard', 'a thin glassy shard with a keen edge'];
    case 'grass_tuft': return ['blades' + (dr > 0.75 ? '/dry' : ''), 'a handful of thin blades' + (dr > 0.75 ? ', dry and rustling' : ', soft and green')];
    case 'berry_red': return ['red-sphere', 'a small glossy red sphere'];
    case 'berry_purple': return ['purple-sphere', 'a small dull dark-purple sphere'];
    case 'fruit': return ['orb', 'a heavy yellow-green orb with soft skin'];
    case 'mushroom_brown': return ['brown-cap', 'a small brown capped growth'];
    case 'mushroom_pale': return ['pale-cap', 'a pale capped growth with faint red flecks'];
    case 'meat': case 'fish':
      if ((p.spoil || 0) > 0.8) return ['foul-mass', 'a soft greyish mass with a foul smell'];
      if ((p.cooked || 0) > 2) return ['charred-mass', 'a blackened, hard, bitter-smelling lump'];
      if ((p.cooked || 0) > 0.6) return ['browned-mass', 'a browned, firm mass that smells rich and warm'];
      return k === 'fish' ? ['silver-body', 'a slick limp silver body'] : ['red-mass', 'a red, wet, soft mass that smells of blood'];
    case 'bone': return ['pale-piece', 'a hard pale curved piece'];
    case 'hide': return ['furred-sheet', 'a soft, furred, flexible sheet'];
    case 'ash': return ['grey-powder', 'a little heap of fine grey powder'];
  }
  return ['thing', 'something you cannot make sense of'];
}
const TILE_DESC = {
  R: ['moving-surface', 'a moving, murmuring clear surface'],
  S: ['still-surface', 'a wide, still, shimmering surface'],
  D: ['dark-surface', 'a dark, deep stretch of still shimmering surface'],
  c: ['hollow', 'a dark hollow opening into a hard grey slope'],
};
const heatWord = h => h > 1.5 ? 'almost too hot to touch, a faint wisp rising' : h > 0.8 ? 'hot' : h > 0.3 ? 'warm' : '';
function viewRadius(world, x, y) {
  let r = 2 + Math.floor(5 * world.daylight);
  for (const f of world.near(x, y, 6)) if (f.kind === 'fire') r = Math.max(r, 6 - cheb(f.x, f.y, x, y) + 2);
  return r;
}
function perceive(world, agent, other) {
  const x = agent.x, y = agent.y, r = viewRadius(world, x, y), out = [];
  for (const th of world.near(x, y, r)) {
    if (th.kind === 'fish' && th.p.animal && cheb(th.x, th.y, x, y) > 2) continue;
    let [sig, desc] = describeThing(th); const hw = heatWord(th.p.heat || 0); if (hw) desc += ` (${hw})`;
    out.push({ sig, desc, dist: cheb(th.x, th.y, x, y), x: th.x, y: th.y, target: ['thing', th.id], kind: th.kind, mobile: !!th.p.animal });
  }
  const best = {};
  for (let yy = y - r; yy <= y + r; yy++) for (let xx = x - r; xx <= x + r; xx++) {
    const d = cheb(xx, yy, x, y);
    if (!world.inside(xx, yy)) { if (!best.void || d < best.void[0]) best.void = [d, xx, yy]; continue; }
    const t = world.tile(xx, yy); let key = null;
    if (TILE_DESC[t]) key = t; else if ((t === GRASS || t === FOREST || t === SOIL) && world.grass[world.idx(xx, yy)] > 0.3) key = 'blades'; else if (t === BURNT) key = 'burnt';
    if (key && (!best[key] || d < best[key][0])) best[key] = [d, xx, yy];
  }
  for (const key in best) {
    const [d, xx, yy] = best[key]; let sig, desc;
    if (key === 'void') [sig, desc] = ['void', 'a featureless grey nothingness where everything simply stops'];
    else if (key === 'blades') [sig, desc] = ['ground-blades', 'thin green blades growing thickly from the ground'];
    else if (key === 'burnt') [sig, desc] = ['black-ground', 'blackened ground that smells of smoke'];
    else [sig, desc] = TILE_DESC[key];
    out.push({ sig, desc, dist: d, x: xx, y: yy, target: ['tile', xx, yy], kind: 'tile:' + key, mobile: false });
  }
  if (other) {
    const d = cheb(other.x, other.y, x, y);
    if (d <= r) {
      const dead = !other.body.alive;
      out.push({ sig: dead ? 'still-other-being' : 'other-being', desc: dead ? 'the other being, shaped like you, lying utterly still and silent' : 'the other being, shaped like you' + (other.body.asleep ? ', lying with eyes closed' : ''), dist: d, x: other.x, y: other.y, target: ['agent', other.aid], kind: 'agent', mobile: true });
    }
  }
  out.sort((a, b) => a.dist - b.dist);
  out.forEach((p, i) => p.ref = 'p' + (i + 1));
  return out;
}
function ambientImpressions(world, x, y) {
  const s = [], l = world.daylight;
  s.push(l <= 0.05 ? 'It is dark; you can see only what is very close.' : l < 0.6 ? 'The light is dim.' : 'It is bright; a blazing disc hangs above.');
  s.push({ clear: 'The air is still and open above you.', cloudy: 'A grey mass covers everything above.', rain: 'Cold drops fall from above.', storm: 'Heavy drops lash down, wind roars, and sudden flashes and booms split the dark above.', snow: 'Cold white flakes drift down from above.' }[world.weather.state]);
  const t = world.ambientTemp(x, y);
  if (t < 3) s.push('The air bites with cold.'); else if (t < 11) s.push('The air is cool.'); else if (t > 27) s.push('The air is heavy and hot.');
  const tile = world.tile(x, y);
  if (WATER.has(tile)) s.push(tile !== DEEP ? 'You are standing in cold, enveloping wetness.' : 'You are floating in deep wetness; your limbs work hard to keep you up.');
  else if (tile === CAVE) s.push('Hard grey walls surround you; it is sheltered and quiet here.');
  return s;
}

/* ------------------------------------------------------------------ mind */
const CHANNELS = ['hunger', 'thirst', 'fatigue', 'pain', 'cold', 'heat', 'sickness', 'wet', 'loneliness'];
const FELT = {
  hunger: ['a faint hollowness inside', 'a hollow, gnawing ache in your middle', 'a fierce, clawing emptiness in your middle that makes you weak'],
  thirst: ['a slight dryness in your mouth', 'your mouth and throat feel dry and tight', 'your throat burns with dryness and your head throbs'],
  fatigue: ['a little heaviness in your limbs', 'your limbs feel heavy and slow', 'an overwhelming heaviness pulls at your eyes and body'],
  pain: ['a dull ache', 'a sharp pain', 'an agonising pain that fills your awareness'],
  cold: ['your skin feels cool', 'you shiver and your skin prickles', 'you shake violently and your fingers are numb'],
  heat: ['you feel warm', 'heat presses on you and you are sweating', 'you are dizzy and burning with heat'],
  sickness: ['a slight unease inside', 'nausea churns inside you', 'you are wracked by violent churning and weakness'],
  wet: ['your surface is a little damp', 'you are soaked and chilled', 'you are drenched through'],
  loneliness: ['a faint sense of something missing', 'an aching emptiness when you are alone', 'a desperate longing for the other being'],
};
class Body {
  constructor() {
    Object.assign(this, { hunger: 0.25, thirst: 0.3, fatigue: 0.15, acute_pain: 0, temp: 37, health: 1, injury: 0, sickness: 0, toxin: 0, pathogen: 0, incubation: 0, wet: 0, asleep: false, alive: true, cause_of_death: null, insulation: 0 });
  }
  get pain() { return clamp(this.acute_pain + this.injury * 0.8 + this.sickness * 0.3); }
  discomfort(lon = 0) {
    return { hunger: this.hunger, thirst: this.thirst, fatigue: this.fatigue, pain: this.pain, cold: clamp((36.6 - this.temp) / 2.5), heat: clamp((this.temp - 37.6) / 2), sickness: this.sickness, wet: this.wet, loneliness: lon };
  }
  hurt(a, inj = 0) { this.acute_pain = clamp(this.acute_pain + a); this.injury = clamp(this.injury + inj); }
  step(world, x, y, warmth, moving, inWater) {
    if (!this.alive) return null;
    const amb = world.ambientTemp(x, y) + warmth, cover = world.cover(x, y), exp = world.exposedWetness(x, y);
    if (inWater) this.wet = 1; else this.wet = clamp(this.wet + exp * 0.05 - 0.006 - (warmth > 4 ? 0.02 : 0));
    let eff = amb - 7 * this.wet * (1 - this.insulation) - 3 * world.weather.wind * (1 - cover);
    eff += 4 * this.insulation + (moving ? 2 : 0) + (this.asleep && cover > 0.5 ? 3 : 0);
    if (eff < 12) this.temp -= (12 - eff) * 0.0006 * (1 - 0.6 * this.insulation); else if (eff > 31) this.temp += (eff - 31) * 0.0007;
    this.temp += (37 - this.temp) * 0.006;
    const cold = this.temp < 36.3, hot = this.temp > 37.8;
    this.hunger = clamp(this.hunger + (1 / 3200) * (cold ? 1.2 : 1) * (moving ? 1.15 : 1));
    this.thirst = clamp(this.thirst + (1 / 1800) * (hot ? 1.6 : 1) * (1 + this.sickness));
    if (this.asleep) this.fatigue = clamp(this.fatigue - 1 / 260); else this.fatigue = clamp(this.fatigue + (1 / 1000) * (inWater ? 1.6 : 1) * (moving ? 1.2 : 0.8));
    if (this.toxin > 0) { this.sickness = clamp(this.sickness + this.toxin * 0.03); this.toxin = Math.max(0, this.toxin - 0.01); }
    if (this.pathogen > 0) { this.incubation++; if (this.incubation > 240) { this.sickness = clamp(this.sickness + this.pathogen * 0.004); this.pathogen = Math.max(0, this.pathogen - 0.002); } } else this.incubation = 0;
    this.sickness = Math.max(0, this.sickness - 0.0007);
    this.acute_pain = Math.max(0, this.acute_pain - 0.03);
    if (this.hunger < 0.9 && this.thirst < 0.9) this.injury = Math.max(0, this.injury - 0.00025);
    let dmg = 0;
    if (this.thirst > 0.85) dmg += (this.thirst - 0.82) * 0.0025;
    if (this.hunger > 0.9) dmg += (this.hunger - 0.88) * 0.003;
    if (this.temp < 35) dmg += (35 - this.temp) * 0.002;
    if (this.temp > 39.5) dmg += (this.temp - 39.5) * 0.003;
    if (this.sickness > 0.5) dmg += (this.sickness - 0.45) * 0.001;
    if (this.injury > 0.7) dmg += (this.injury - 0.65) * 0.002;
    if (inWater && world.tile(x, y) === DEEP && this.fatigue > 0.85) dmg += 0.01;
    if (dmg === 0 && this.hunger < 0.6 && this.thirst < 0.6 && this.temp > 36 && this.temp < 38.5) this.health = clamp(this.health + 0.0005);
    this.health = clamp(this.health - dmg);
    if (this.fatigue >= 0.99 && !this.asleep) this.asleep = true;
    if (this.health <= 0) {
      this.alive = false;
      const c = [['thirst', this.thirst > 0.85], ['starvation', this.hunger > 0.9], ['cold', this.temp < 35], ['heat', this.temp > 39.5], ['sickness', this.sickness > 0.5], ['injury', this.injury > 0.7]].find(t => t[1]);
      this.cause_of_death = c ? c[0] : 'unknown';
      return this.cause_of_death;
    }
    return null;
  }
  sensations(lon) {
    const out = [], d = this.discomfort(lon);
    for (const ch of CHANNELS) { const v = d[ch]; if (v < 0.25) continue; out.push(FELT[ch][v < 0.5 ? 0 : v < 0.8 ? 1 : 2]); }
    if (this.health < 0.4) out.push('a deep weakness, as if something inside you is fading');
    if (!out.length) out.push('your body feels at ease');
    return out;
  }
}
const EMOTIONS = ['curiosity', 'fear', 'happiness', 'sadness', 'loneliness', 'anger'];
class Emotions {
  constructor() {
    this.v = { curiosity: 0.6, fear: 0.1, happiness: 0.3, sadness: 0.1, loneliness: 0.1, anger: 0 };
    this.base = Object.assign({}, this.v);
    Object.assign(this, { trust_other: 0.5, attachment: 0, trust_voice: 0.5, impression_other: '', impression_voice: '', self_name: '' });
  }
  bump(n, a) { this.v[n] = clamp(this.v[n] + a); }
  step(nearOther, otherAlive) {
    for (const k of EMOTIONS) { this.v[k] += (this.base[k] - this.v[k]) * 0.004; this.base[k] += (this.v[k] - this.base[k]) * 0.00004; }
    if (nearOther && otherAlive) { this.v.loneliness = clamp(this.v.loneliness - 0.004 * (0.5 + this.attachment)); this.attachment = clamp(this.attachment + 0.00003 * (0.5 + this.trust_other)); }
    else this.v.loneliness = clamp(this.v.loneliness + 0.0006 * (0.3 + this.attachment * 2));
  }
  words() { const o = []; for (const k of EMOTIONS) { const v = this.v[k]; if (v > 0.25) o.push((v > 0.65 ? 'strong ' : 'some ') + k); } return o.join(', ') || 'calm'; }
}
const splitKey = key => { const i = key.indexOf('|'); return [key.slice(0, i), key.slice(i + 1)]; };
const keyTarget = what => what.split('>').pop().split('@')[0];
class Learner {
  constructor() { this.stats = {}; }
  update(key, effects, { novel = null, weight = 1, note = null, tick = 0 } = {}) {
    const s = this.stats[key] || (this.stats[key] = { n: 0, own: 0, seen: 0, eff: {}, novel: 0, notes: [], first: tick, last: tick, outcomes: {} });
    s.n += weight; if (weight >= 1) s.own++; else s.seen++; s.last = tick;
    const lr = weight / Math.max(1, s.n);
    for (const ch of CHANNELS) {
      const old = s.eff[ch] || 0, nw = old + ((effects[ch] || 0) - old) * lr;
      if (Math.abs(nw) > 1e-4) s.eff[ch] = r4(nw); else delete s.eff[ch];
    }
    let nv = 0;
    if (novel) { nv = 1 / (1 + (s.outcomes[novel] || 0)); s.outcomes[novel] = (s.outcomes[novel] || 0) + 1; }
    s.novel += (nv - s.novel) * lr;
    if (note) s.notes = s.notes.concat([note]).slice(-3);
  }
  delayed(key, ch, amount, weight = 0.6) {
    const s = this.stats[key]; if (!s) return;
    const old = s.eff[ch] || 0; s.eff[ch] = r4(old + (amount - old) * weight / Math.max(1, s.n));
    s.delayed = s.delayed || {}; s.delayed[ch] = Math.round(((s.delayed[ch] || 0) + amount) * 1000) / 1000;
  }
  aggregates() {
    const act = {}, sig = {};
    for (const key in this.stats) {
      const s = this.stats[key], [a, what] = splitKey(key), tgt = keyTarget(what);
      sig[tgt] = (sig[tgt] || 0) + s.n;
      const e = act[a] || (act[a] = { n: 0, eff: {} }); e.n++;
      for (const ch in s.eff) e.eff[ch] = (e.eff[ch] || 0) + s.eff[ch];
    }
    for (const a in act) for (const ch in act[a].eff) act[a].eff[ch] /= act[a].n;
    return { act, sig };
  }
  utility(key, urg, cur, fear, agg, restless = 0) {
    const s = this.stats[key], n = s ? s.n : 0, [a, what] = splitKey(key);
    const value = eff => { let v = 0; for (const ch in eff) { const d = eff[ch]; let w = urg[ch] ?? 0.1; if ((ch === 'pain' || ch === 'sickness') && d > 0) w = Math.max(w, 0.6 + 1.5 * fear); v -= w * d; } return v; };
    let u = 0;
    if (s) u += value(s.eff) + s.novel * 0.35 * cur;
    if (agg && agg.act[a] && n < 3) u += value(agg.act[a].eff) * 0.5 / (1 + n);
    const sigN = agg ? (agg.sig[keyTarget(what)] || 0) : 0;
    let nov = 0.25 / Math.sqrt(1 + n) + 0.2 / Math.sqrt(1 + sigN);
    if (['explore', 'approach', 'flee', 'call'].includes(a)) nov = 0;
    if (what.includes('>')) nov *= 0.5;
    u += cur * nov * (1 + 0.8 * restless);
    return [u, n];
  }
}
function urgencyOf(disc, fear) {
  const u = {}; for (const ch in disc) { const v = disc[ch]; u[ch] = 0.08 + 2 * v * v + 4 * v ** 4; }
  u.pain = 0.4 + fear + 2 * disc.pain; return u;
}
const EFF_NAMES = { hunger: 'the hollow ache', thirst: 'the dryness in your throat', fatigue: 'the heaviness', pain: 'pain', cold: 'the cold', heat: 'the heat', sickness: 'the inner churning', wet: 'the wetness', loneliness: 'the emptiness of being alone' };
function effectWords(eff) {
  const o = [];
  for (const [ch, d] of Object.entries(eff).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))) {
    if (Math.abs(d) < 0.01 || !EFF_NAMES[ch]) continue;
    o.push(d < 0 ? EFF_NAMES[ch] + ' eased' + (d < -0.15 ? ' a lot' : '') : EFF_NAMES[ch] + ' grew' + (d > 0.15 ? ' sharply' : ''));
  }
  return o;
}

/* ---------------------------------------------------------------- memory */
class MemoryStore {
  constructor() { this.m = { A: [], B: [] }; this.seq = 1; this.logs = []; this.hist = []; this.lseq = 1; }
  add(aid, tick, kind, text, val = 0, sal = 0.1, tags = []) {
    const arr = this.m[aid]; arr.push({ id: this.seq++, tick, kind, text, val: Math.round(val * 100) / 100, sal: Math.round(sal * 100) / 100, tags: [...new Set(tags)].slice(0, 8), lt: 0 });
    if (arr.length > 700) {
      // forget the faintest short-term memories first
      let wi = -1, ws = 9;
      for (let i = 0; i < arr.length - 50; i++) if (!arr[i].lt && arr[i].sal < ws) { ws = arr[i].sal; wi = i; }
      arr.splice(wi >= 0 ? wi : 0, 1);
    }
  }
  consolidate(aid, since, th = 0.35) {
    let n = 0; const arr = this.m[aid];
    for (const r of arr) if (r.tick >= since && r.sal >= th && !r.lt) { r.lt = 1; n++; }
    this.m[aid] = arr.filter(r => r.lt || r.tick >= since - 2880 || r.sal >= 0.15);
    return n;
  }
  recall(aid, now, cues, limit = 6, excludeAfter = null) {
    const cs = new Set(cues), sc = [];
    for (const r of this.m[aid]) {
      if (excludeAfter !== null && r.tick >= excludeAfter) continue;
      const ov = r.tags.filter(t => cs.has(t)).length, age = Math.max(0, now - r.tick) / 1440;
      const s = r.sal * 1.5 + ov * 0.6 + 0.4 / (1 + age) + (r.lt ? 0.3 : 0);
      if (ov || r.sal > 0.4) sc.push([s, r]);
    }
    sc.sort((a, b) => b[0] - a[0]);
    return sc.slice(0, limit).map(t => t[1]).sort((a, b) => a.tick - b.tick);
  }
  log(tick, ch, data, aid = null) {
    const e = Object.assign({ id: this.lseq++, tick, ch, aid }, data);
    if (ch === 'history') { this.hist.push(e); if (this.hist.length > 400) this.hist.shift(); }
    else { this.logs.push(e); if (this.logs.length > 500) this.logs.shift(); }
    return e;
  }
}

/* ----------------------------------------------------------------- agent */
const VERB = { grab: 'grab', mouth: 'put your mouth to', strike: 'strike', touch: 'touch', enter: 'step into', sleep: 'lie down and close your eyes', explore: 'wander somewhere unfamiliar', flee: 'move away from', approach: 'go near' };
class Agent {
  constructor(aid, x, y) {
    Object.assign(this, {
      aid, x, y, body: new Body(), emo: new Emotions(), learner: new Learner(), held: [], worn: null, places: {}, visited: new Set(), intent: null,
      move_cd: 0, stm: [], lexicon: {}, beliefs: [], thought: '', feeling: '', ingested: [], last_sick: 0, percepts: [], candidates: [], llm_intent: null,
      last_think: -10000, think_pending: false, leak: {}, introduced: new Set(), voice_inbox: [], voice_log: [], heard: [], huddle: 0,
      sleep_key: 'sleep|near:open', first: [], sleep_start: null, sleep_disc: null, last_reflect_day: -1, action_label: 'just came into being', born: 0,
      wander_target: null, salient_flag: false, last_bite_day: -1,
    });
  }
  disc() { return this.body.discomfort(this.emo.v.loneliness); }
  nameOf(sig, desc) { const w = this.lexicon[sig]; return w ? `${desc} (you call it '${w}')` : desc; }
  remember(sim, kind, text, val = 0, sal = null, tags = []) {
    const ar = this.emo.v.fear + this.emo.v.happiness * 0.5 + this.emo.v.anger * 0.5;
    if (sal === null) sal = clamp(0.08 + Math.abs(val) * (0.6 + ar));
    this.stm.push({ tick: sim.world.tick, text }); if (this.stm.length > 14) this.stm.shift();
    sim.mem.add(this.aid, sim.world.tick, kind, text, val, sal, tags);
    if (sal > 0.35) this.salient_flag = true;
  }
  firstTime(sim, flag, text) { if (!this.first.includes(flag)) { this.first.push(flag); sim.history(flag, text, this.aid); } }
  step(sim) {
    const world = sim.world; if (!this.body.alive) return;
    const other = sim.other(this);
    this.percepts = perceive(world, this, other);
    this._updatePlaces(world);
    this.visited.add(Math.floor(this.x / 6) + ',' + Math.floor(this.y / 6));
    const nearOther = other && other.body.alive && cheb(other.x, other.y, this.x, this.y) <= 3;
    this.emo.step(nearOther, other && other.body.alive);
    const warmth = this._warmth(world), moving = !!(this.intent && this.intent.moving), inWater = WATER.has(world.tile(this.x, this.y));
    const death = this.body.step(world, this.x, this.y, warmth, moving, inWater);
    this._burningHeld(sim); this._appraise(sim); this._delayedCredit(sim);
    if (death) {
      this.remember(sim, 'death', 'Everything grows dim and distant...', -1, 1);
      sim.history('death', `Subject ${this.aid} died (${death}).`, this.aid);
      this.action_label = `dead (${death})`; return;
    }
    if (this.body.asleep) { this._sleepTick(sim); return; }
    if (this.move_cd > 0) { this.move_cd--; return; }
    if (this.intent && (world.tick - this.intent.start > 150 || (this.salient_flag && ['explore', 'rest', 'return'].includes(this.intent.act)))) this.intent = null;
    this.salient_flag = false;
    if (!this.intent) this._choose(sim);
    if (this.intent) this._pursue(sim);
  }
  _warmth(world) {
    let w = 0;
    for (const f of world.near(this.x, this.y, 3)) if (f.kind === 'fire') { const d = cheb(f.x, f.y, this.x, this.y); w += (d === 0 ? 14 : 10 / d) * (f.p.intensity ?? 0.5); }
    for (const id of this.held) { const t = world.things.get(id); if (t && t.p.burning) w += 3; }
    return w + this.huddle;
  }
  _updatePlaces(world) {
    for (const p of this.percepts) {
      if (p.mobile || p.sig === 'void') continue;
      const l = this.places[p.sig] || (this.places[p.sig] = []);
      const e = l.find(e => Math.abs(e[0] - p.x) <= 2 && Math.abs(e[1] - p.y) <= 2);
      if (e) e[2] = world.tick; else { l.push([p.x, p.y, world.tick]); if (l.length > 6) { l.sort((a, b) => b[2] - a[2]); l.length = 6; } }
    }
  }
  _appraise(sim) {
    const b = this.body, e = this.emo, d = this.disc();
    const worst = Math.max(d.hunger, d.thirst, d.cold, d.sickness, d.pain);
    if (b.acute_pain > 0.25) e.bump('fear', 0.01);
    if (worst > 0.7) { e.bump('sadness', 0.0008); e.bump('happiness', -0.001); e.bump('fear', 0.0006); } else if (worst < 0.3) e.bump('happiness', 0.0004);
    if (sim.world.daylight < 0.15 && !this._warmth(sim.world)) e.bump('fear', 0.0003);
    if (b.health < 0.35) e.bump('fear', 0.002);
  }
  _delayedCredit(sim) {
    const s = this.body.sickness, tick = sim.world.tick;
    this.ingested = this.ingested.filter(e => tick - e[0] < 700);
    if (s - this.last_sick > 0.08) {
      if (this.ingested.length) {
        let tot = 0; const ws = this.ingested.map(([t0, key]) => { const w = Math.exp(-(tick - t0) / 300); tot += w; return [key, w]; });
        for (const [key, w] of ws) this.learner.delayed(key, 'sickness', 0.3 * w / tot);
        const recent = [...new Set(ws.map(([k]) => splitKey(k)[1]))].sort().join(', ');
        this.remember(sim, 'sensation', `A churning sickness rose inside me. Earlier I had put in my mouth: ${recent}.`, -0.6, null, ['sickness'].concat(ws.map(([k]) => splitKey(k)[1])));
      } else this.remember(sim, 'sensation', 'A churning sickness rose inside me for no reason I could tell.', -0.5, null, ['sickness']);
      this.emo.bump('fear', 0.1); this.emo.bump('sadness', 0.05); this.last_sick = s;
    } else if (s < this.last_sick) this.last_sick = s;
  }
  buildCandidates(sim) {
    const world = sim.world, d = this.disc(), urg = urgencyOf(d, this.emo.v.fear), cur = this.emo.v.curiosity, fear = this.emo.v.fear;
    const held = this.held.map(t => world.things.get(t)).filter(Boolean);
    const cands = [], agg = this.learner.aggregates();
    const restless = Math.max(0, Math.max(d.hunger, d.thirst, d.cold, d.sickness, d.loneliness * 0.6) - 0.3);
    const add = (act, key, desc, o = {}) => {
      let [u, n] = this.learner.utility(key, urg, cur, fear, agg, restless);
      const dist = o.dist || 0; u += (o.extra || 0) - dist * 0.012;
      if (this.llm_intent && this.llm_intent.key === key && world.tick < this.llm_intent.until) u += sim.cfg.llm_intent_weight;
      cands.push({ act, key, desc, target: o.target || null, held: o.held || null, held2: o.held2 || null, dist, u, n, repeat: o.repeat || 1 });
    };
    const nearSig = this._nearSig(world);
    const groups = new Map();
    for (const p of this.percepts) { if (!groups.has(p.sig)) groups.set(p.sig, []); const g = groups.get(p.sig); if (g.length < 2) g.push(p); }
    const visible = [...groups.values()].slice(0, 16).flat();
    for (const p of visible) {
      const sig = p.sig, dist = p.dist, tgt = p.target, label = this.nameOf(sig, p.desc);
      if (sig === 'void') { add('enter', 'enter|void', `${VERB.enter} ${label}`, { target: p, dist }); continue; }
      if (tgt[0] === 'tile') {
        if (['moving-surface', 'still-surface', 'dark-surface'].includes(sig)) {
          add('mouth', `mouth|${sig}`, `${VERB.mouth} ${label}`, { target: p, dist });
          add('enter', `enter|${sig}`, `${VERB.enter} ${label}`, { target: p, dist });
          add('touch', `touch|${sig}`, `${VERB.touch} ${label}`, { target: p, dist });
        } else if (sig === 'ground-blades') {
          add('grab', `grab|${sig}`, `pull at ${label}`, { target: p, dist });
          add('mouth', `mouth|${sig}`, `${VERB.mouth} ${label}`, { target: p, dist });
        } else if (sig === 'hollow') add('enter', `enter|${sig}`, `${VERB.enter} ${label}`, { target: p, dist });
        continue;
      }
      if (tgt[0] === 'agent') {
        if (sig === 'other-being') {
          add('touch', `touch|${sig}`, `${VERB.touch} ${label}`, { target: p, dist, extra: 0.25 * this.emo.attachment });
          add('approach', `approach|${sig}`, `${VERB.approach} ${label}`, { target: p, dist, extra: dist > 2 ? 0.6 * this.emo.v.loneliness * (0.4 + this.emo.trust_other) : -1 });
          add('strike', `strike|${sig}`, `${VERB.strike} ${label}`, { target: p, dist, extra: 0.5 * this.emo.v.anger - 0.3 * this.emo.attachment - 0.2 });
          for (const h of held) { const [hs, hd] = describeThing(h); add('give', `give|${hs}`, `hold out ${this.nameOf(hs, hd)} to the other being`, { target: p, held: h.id, dist, extra: 0.2 * this.emo.attachment }); }
        } else add('touch', `touch|${sig}`, `${VERB.touch} ${label}`, { target: p, dist });
        continue;
      }
      if (p.mobile) {
        add('strike', `strike|${sig}`, `${VERB.strike} ${label}`, { target: p, dist, repeat: 3 });
        add('grab', `grab|${sig}`, `${VERB.grab} ${label}`, { target: p, dist });
        const harm = this._harmAssoc(sig);
        if (harm > 0.02 && dist <= 6) add('flee', `flee|${sig}`, `${VERB.flee} ${label}`, { target: p, dist: 0, extra: harm * (1 + 3 * fear) });
        for (const h of held) { const [hs, hd] = describeThing(h); add('strike', `strike|${hs}>${sig}`, `strike ${label} with ${this.nameOf(hs, hd)}`, { target: p, held: h.id, dist, repeat: 3 }); }
        continue;
      }
      add('grab', `grab|${sig}`, `${VERB.grab} ${label}`, { target: p, dist });
      add('mouth', `mouth|${sig}`, `${VERB.mouth} ${label}`, { target: p, dist });
      add('touch', `touch|${sig}`, `${VERB.touch} ${label}`, { target: p, dist });
      add('strike', `strike|${sig}`, `${VERB.strike} ${label} with your hand`, { target: p, dist });
      for (const h of held) {
        const [hs, hd] = describeThing(h), hl = this.nameOf(hs, hd);
        add('strike', `strike|${hs}>${sig}`, `strike ${label} with ${hl}`, { target: p, held: h.id, dist, repeat: 4 });
        add('rub', `rub|${hs}>${sig}`, `rub ${hl} hard against ${label}, again and again`, { target: p, held: h.id, dist, repeat: 40 });
        if (p.kind === 'fire') add('set_down', `set_down|${hs}@flicker`, `set ${hl} into ${label}`, { target: p, held: h.id, dist });
      }
    }
    for (const h of held) {
      const [hs, hd] = describeThing(h), hl = this.nameOf(hs, hd);
      add('mouth', `mouth|${hs}`, `put ${hl} (which you are holding) in your mouth`, { held: h.id });
      add('set_down', `set_down|${hs}`, `set down ${hl} here`, { held: h.id, extra: -0.05 });
      if ((h.p.pliable || 0) > 0.5 || h.kind === 'hide') add('drape', `drape|${hs}`, `drape ${hl} over yourself`, { held: h.id });
    }
    if (held.length === 2) {
      const [a, b] = held, [sa, da] = describeThing(a), [sb, db] = describeThing(b), la = this.nameOf(sa, da), lb = this.nameOf(sb, db);
      add('rub', `rub|${sa}>${sb}`, `rub ${la} hard against ${lb}, again and again`, { held: a.id, held2: b.id, repeat: 40 });
      add('strike', `strike|${sa}>${sb}`, `strike ${lb} with ${la}`, { held: a.id, held2: b.id, repeat: 4 });
      add('combine', 'combine|' + [sa, sb].sort().join('+'), `press ${la} and ${lb} together and bind them`, { held: a.id, held2: b.id });
    }
    add('rest', `rest|${nearSig}`, 'sit still here for a while', { repeat: 40, extra: -0.05 });
    add('sleep', `sleep|${nearSig}`, VERB.sleep, { extra: (this.body.fatigue - 0.5) * 0.6 });
    add('call', 'call|open', 'cry out loudly', { extra: 0.5 * this.emo.v.loneliness - 0.3 });
    const unexplored = 1 - Math.min(1, this.visited.size / 100);
    add('explore', 'explore|open', VERB.explore, { extra: 0.15 + cur * 0.25 * unexplored + 0.1 * this.emo.v.sadness - 0.2 * fear });
    const seenNow = new Set(this.percepts.map(p => p.sig));
    for (const sig in this.places) {
      const locs = this.places[sig]; if (seenNow.has(sig) || !locs.length) continue;
      let bk = null, bu = 0.15;
      for (const k in this.learner.stats) if (k.endsWith('|' + sig) || k.endsWith('>' + sig)) { const [u] = this.learner.utility(k, urg, 0, fear); if (u > bu) { bk = k; bu = u; } }
      if (bk) {
        const loc = locs.reduce((m, e) => Math.abs(e[0] - this.x) + Math.abs(e[1] - this.y) < Math.abs(m[0] - this.x) + Math.abs(m[1] - this.y) ? e : m);
        const dist = cheb(loc[0], loc[1], this.x, this.y);
        cands.push({ act: 'return', key: bk, desc: `go back toward where you once found ${this.nameOf(sig, sig.replace(/-/g, ' '))}`, target: { x: loc[0], y: loc[1], sig }, held: null, held2: null, dist, u: bu * 0.9 - dist * 0.005, n: 0, repeat: 1 });
      }
    }
    return cands;
  }
  _nearSig(world) {
    let best = null;
    for (const p of this.percepts) if (p.dist <= 2 && ['flicker', 'hollow', 'other-being'].includes(p.sig) && (!best || p.dist < best[0])) best = [p.dist, p.sig];
    if (world.cover(this.x, this.y) > 0.5 && world.tile(this.x, this.y) !== CAVE) return 'near:covered';
    return 'near:' + (best ? best[1] : 'open');
  }
  _harmAssoc(sig) { let h = 0; for (const k in this.learner.stats) if (k.endsWith('|' + sig) || k.endsWith('>' + sig)) h = Math.max(h, this.learner.stats[k].eff.pain || 0); return h; }
  _choose(sim) {
    const c = this.buildCandidates(sim);
    this.candidates = c.slice().sort((a, b) => b.u - a.u);
    if (!c.length) return;
    const temp = Math.max(0.03, 0.05 + 0.1 * this.emo.v.curiosity - 0.03 * this.emo.v.fear);
    const mx = Math.max(...c.map(x => x.u)), ws = c.map(x => Math.exp((x.u - mx) / temp));
    let r = sim.world.rng.random() * ws.reduce((a, b) => a + b, 0), pick = c[c.length - 1];
    for (let i = 0; i < c.length; i++) { r -= ws[i]; if (r <= 0) { pick = c[i]; break; } }
    this.intent = Object.assign({}, pick, { start: sim.world.tick, done: 0, moving: false });
    this.action_label = pick.desc;
  }
  _targetXY(sim, c) {
    const t = c.target; if (!t) return [this.x, this.y];
    if (t.target && t.target[0] === 'thing') { const th = sim.world.things.get(t.target[1]); if (!th || (th.held_by !== null && th.held_by !== this.aid)) return null; return [th.x, th.y]; }
    if (t.target && t.target[0] === 'agent') { const o = sim.other(this); return o ? [o.x, o.y] : null; }
    return [t.x, t.y];
  }
  _pursue(sim) {
    const c = this.intent, act = c.act;
    if (act === 'explore') return this._explore(sim);
    if (act === 'flee') {
      const xy = this._targetXY(sim, c); if (!xy || c.done > 8) { this.intent = null; return; }
      c.done++; return this._stepToward(sim, 2 * this.x - xy[0], 2 * this.y - xy[1]);
    }
    const xy = this._targetXY(sim, c); if (!xy) { this.intent = null; return; }
    const dist = cheb(xy[0], xy[1], this.x, this.y);
    let reach = (act === 'enter' || act === 'return') ? 0 : 1; if (act === 'approach') reach = 1;
    if (dist > reach) { c.moving = true; if (!this._stepToward(sim, xy[0], xy[1])) { c.stuck = (c.stuck || 0) + 1; if (c.stuck > 6) this.intent = null; } return; }
    c.moving = false;
    if (act === 'return' || act === 'approach') { this.intent = null; return; }
    this.perform(sim, c); c.done++;
    if (this.intent === c && (c.done >= c.repeat || c.stop)) this.intent = null;
  }
  _passable(world, x, y, allowWater) { if (!world.inside(x, y)) return false; if (world.tile(x, y) === DEEP && !allowWater) return false; return !world.fireAt(x, y); }
  _stepToward(sim, tx, ty) {
    const world = sim.world; let best = null, bd = null;
    const aw = (world.inside(tx, ty) && WATER.has(world.tile(tx, ty))) || world.tile(this.x, this.y) === DEEP;
    for (const [dx, dy] of NEIGH8) {
      const nx = this.x + dx, ny = this.y + dy; if (!this._passable(world, nx, ny, aw)) continue;
      let dd = (nx - tx) ** 2 + (ny - ty) ** 2 + world.rng.random() * 0.3; if (world.tile(nx, ny) === ROCK) dd += 4;
      if (bd === null || dd < bd) { best = [nx, ny]; bd = dd; }
    }
    if (!best) return false;
    [this.x, this.y] = best; this.move_cd = (MOVE_COST[world.tile(best[0], best[1])] || 1) - 1;
    for (const id of this.held) { const th = world.things.get(id); if (th) { th.x = this.x; th.y = this.y; } }
    return true;
  }
  _explore(sim) {
    const c = this.intent, world = sim.world;
    if (!this.wander_target || c.done === 0) {
      let best = null;
      for (let i = 0; i < 12; i++) {
        const tx = Math.round(clamp(this.x + world.rng.int(-18, 18), 0, world.w - 1)), ty = Math.round(clamp(this.y + world.rng.int(-18, 18), 0, world.h - 1));
        const sc = (this.visited.has(Math.floor(tx / 6) + ',' + Math.floor(ty / 6)) ? 0 : 2) + world.rng.random();
        if (!best || sc > best[0]) best = [sc, tx, ty];
      }
      this.wander_target = [best[1], best[2]];
    }
    c.done++; c.moving = true;
    const [tx, ty] = this.wander_target;
    if ((Math.abs(tx - this.x) <= 1 && Math.abs(ty - this.y) <= 1) || c.done > 40 || !this._stepToward(sim, tx, ty)) { this.intent = null; this.wander_target = null; }
  }
  perform(sim, c) {
    const world = sim.world, before = this.disc(), res = this._apply(sim, c);
    if (!res) return;
    const after = this.disc(), eff = {};
    for (const ch of CHANNELS) if (Math.abs(after[ch] - before[ch]) > 1e-4) eff[ch] = r4(after[ch] - before[ch]);
    Object.assign(eff, res.eff_extra || {});
    const key = c.key;
    if (c.act === 'rest' || c.act === 'sleep') return;
    const note = res.note || '', novel = res.novel || null, first = (c.done || 0) === 0;
    this.learner.update(key, eff, { novel, note, tick: world.tick, weight: first ? 1 : 0.15 });
    const felt = effectWords(eff), last = (c.done || 0) + 1 >= (c.repeat || 1) || c.stop;
    if (!(first || novel || felt.length || last)) return;
    const tgt = keyTarget(splitKey(key)[1]);
    if (!first && !novel && !felt.length) { this.remember(sim, 'action', `I kept at it (${c.done + 1} times). ${note}`, 0, 0.08, [tgt]); return; }
    const val = -CHANNELS.reduce((s, ch) => s + (eff[ch] || 0), 0) * 3 + (novel ? 0.3 : 0);
    let text = `I tried to ${c.desc}. ${note}`; if (felt.length) text += ' Afterwards ' + felt.join(', ') + '.';
    this.remember(sim, 'action', text.trim(), val, null, [tgt].concat(Object.keys(eff).filter(ch => Math.abs(eff[ch]) > 0.02)));
    for (const ch in eff) { const v = eff[ch]; if (v < -0.03) this.emo.bump('happiness', Math.min(0.15, -v)); if (ch === 'pain' && v > 0.05) this.emo.bump('fear', v * 0.6); }
    if (novel) { this.emo.bump('curiosity', 0.05); this.emo.bump('happiness', 0.03); }
    sim.observeAction(this, c, eff, note, novel);
  }
  _apply(sim, c) {
    const world = sim.world, act = c.act, b = this.body, r = world.rng;
    const h = c.held ? world.things.get(c.held) : null, h2 = c.held2 ? world.things.get(c.held2) : null, t = c.target;
    let tgt = null, tileXY = null, agentT = null;
    if (t && t.target) {
      if (t.target[0] === 'thing') { tgt = world.things.get(t.target[1]); if (!tgt) return null; }
      else if (t.target[0] === 'tile') tileXY = [t.target[1], t.target[2]];
      else if (t.target[0] === 'agent') agentT = sim.other(this);
    }
    const res = { note: '' };
    const freeHand = () => this.held.length < 2;
    const take = th => { if (th.held_by === null) world._gDel(th.id, th.x, th.y); th.held_by = this.aid; th.x = this.x; th.y = this.y; delete th.p.placed; this.held.push(th.id); };
    const makeInHand = (kind, kw) => { const th = world.addItem(kind, this.x, this.y, kw); if (freeHand()) take(th); return th; };
    if (act === 'grab') {
      if (tileXY) {
        if (WATER.has(world.tile(...tileXY))) res.note = 'The cold wetness slipped through my fingers.';
        else {
          const gi = world.idx(...tileXY);
          if (world.grass[gi] > 0.3 && freeHand()) {
            world.grass[gi] -= 0.15;
            const dry = clamp(['summer', 'autumn'].includes(world.season) ? world.dryness * r.uniform(0.7, 1.05) : world.dryness * 0.6);
            makeInHand('grass_tuft', { dryness: dry }); res.note = 'A handful of thin blades came away in my hand.'; res.novel = 'blades';
          } else res.note = 'Nothing came away.';
        }
      } else if (agentT) { agentT.feltTouch(sim, this, true); res.note = 'I gripped the other being.'; }
      else if (tgt) {
        const k = tgt.kind, p = tgt.p;
        if (p.item || (k === 'carcass' && p.mass <= 8)) {
          if (world.fireAt(tgt.x, tgt.y)) { b.hurt(0.3, 0.05); res.note = 'A searing bite of heat struck my hand.'; }
          if (freeHand()) { take(tgt); res.note += ' Now I hold it.'; } else res.note += ' My hands are full.';
        } else if (k === 'bush_red' || k === 'bush_purple') {
          if (p.berries > 0 && freeHand()) { p.berries--; makeInHand(k === 'bush_red' ? 'berry_red' : 'berry_purple'); res.note = 'A small sphere came away in my hand.'; res.novel = 'sphere'; }
          else res.note = 'Leaves rustled; nothing came away.';
        } else if (k === 'tree') {
          if ((p.fruit || 0) > 0 && r.random() < 0.5 && freeHand()) { p.fruit--; makeInHand('fruit'); res.note = 'I shook it and an orb came loose into my hand.'; res.novel = 'orb'; }
          else if ((p.branches || 0) > 0 && r.random() < 0.3) { p.branches--; world.addItem('branch', this.x, this.y, { dryness: p.dryness ?? 0.4, length: r.uniform(0.6, 1.8) }); res.note = 'I pulled and a long piece snapped off and fell.'; res.novel = 'branch'; }
          else res.note = 'I shook it; it barely moved.';
        } else if (k === 'fire') { b.hurt(0.45, 0.08); res.note = 'Searing heat bit into my hand and I snatched it back.'; }
        else if (p.animal) {
          if (k === 'wolf') { b.hurt(0.35, 0.12); res.note = 'It snapped at me, teeth tearing my skin.'; p.cd = 4; }
          else if (r.random() < ({ rabbit: 0.06, fish: 0.07, deer: 0 }[k] || 0)) {
            world._die(tgt, 'caught'); res.note = 'I seized it; it struggled, then went limp.'; res.novel = 'catch';
            for (const th of world.at(tgt.x, tgt.y)) if ((th.kind === 'carcass' || th.kind === 'fish') && freeHand() && (th.p.mass ?? 1) <= 8) { take(th); break; }
          } else {
            res.note = 'It slipped away from my grasp.';
            if (k === 'deer' && r.random() < 0.2) { b.hurt(0.25, 0.08); res.note = 'It lashed out and struck me as it fled.'; }
          }
        } else res.note = 'It is too heavy to move.';
      }
    } else if (act === 'mouth') {
      const food = (h && !t) ? h : tgt;
      if (tileXY) {
        if (WATER.has(world.tile(...tileXY))) { b.thirst = clamp(b.thirst - 0.3); if (b.temp > 37.2) b.temp -= 0.05; res.note = 'Cold wetness filled my mouth and I swallowed.'; }
        else { const gi = world.idx(...tileXY); world.grass[gi] = Math.max(0, world.grass[gi] - 0.05); b.hunger = clamp(b.hunger - 0.008); res.note = 'I chewed the blades; tough and faintly sweet.'; }
      } else if (agentT) { agentT.feltTouch(sim, this, false); res.note = 'I pressed my mouth to the other being.'; }
      else if (food) {
        const k = food.kind, p = food.p;
        if (k === 'bush_red' || k === 'bush_purple') {
          if (p.berries > 0) { p.berries--; this._ingest(sim, c.key, ITEMS[k === 'bush_red' ? 'berry_red' : 'berry_purple']); res.note = 'I bit a sphere straight from the tangle; juice burst in my mouth.'; }
          else res.note = 'Bitter leaves.';
        } else if (k === 'carcass') {
          if (p.meat > 0) { p.meat -= 0.25; this._ingest(sim, c.key, { nutrition: 0.1, pathogen: 0.5 + (p.rot || 0) }); res.note = 'I tore at it with my teeth; warm, raw, and strong-tasting.'; }
        } else if (k === 'fire') { b.hurt(0.6, 0.12); res.note = 'Agonising heat seared my mouth.'; }
        else if (p.animal || k === 'tree' || k === 'boulder') res.note = 'Hard, unyielding; nothing came of it.';
        else if ('nutrition' in p && ['plant', 'fungus', 'flesh'].includes(p.material)) {
          if ((p.heat || 0) > 1.2 || world.fireAt(food.x, food.y)) b.hurt(0.2, 0.02);
          this._ingest(sim, c.key, p);
          const ck = p.cooked || 0;
          const taste = ck > 0.6 && ck <= 2 ? 'warm and rich' : ck > 2 ? 'bitter and charred' : (p.spoil || 0) > 0.8 ? 'foul' : 'soft';
          res.note = `I chewed and swallowed it; it was ${taste}.`; this._destroy(sim, food);
        } else if ((p.sharpness || 0) > 0.5) { b.hurt(0.2, 0.04); res.note = 'Its edge cut my mouth.'; }
        else if ((p.hardness || 0) > 0.6) { b.hurt(0.08); res.note = 'It was hard against my teeth and hurt.'; }
        else res.note = 'I chewed it; it gave nothing.';
      }
    } else if (act === 'strike') {
      const obj = h2 || tgt;
      if (agentT) { agentT.feltStrike(sim, this, this._force(h)); res.note = 'I struck the other being.'; this.emo.bump('anger', -0.1); }
      else if (obj) Object.assign(res, this._strike(sim, h, obj));
    } else if (act === 'rub') {
      const obj = h2 || tgt; if (!h || !obj) return null;
      const gain = world.friction(this.x, this.y, h, obj);
      b.fatigue = clamp(b.fatigue + 0.004);
      const heat = obj.p.heat || 0, hw = heatWord(heat);
      if (world.fireAt(this.x, this.y) && world.events.some(e => e.kind === 'friction_ignition')) {
        res.note = 'A thread of smoke, then a sudden bright flicker leapt up, crackling and hot!'; res.novel = 'flicker'; c.stop = true;
        this.firstTime(sim, 'fire_by_friction', `Subject ${this.aid} produced fire by friction.`);
      } else if (hw) { res.note = `Where they rubbed, it grew ${hw}.`; if (heat > 0.3) res.novel = 'heat'; }
      else { res.note = 'My arms grew tired; nothing seemed to change.'; if (gain < 0.002 && c.done > 5) c.stop = true; }
    } else if (act === 'touch') {
      if (agentT) { agentT.feltTouch(sim, this, false); res.note = 'I touched the other being; it was warm.'; }
      else if (tileXY) {
        const tt = world.inside(...tileXY) ? world.tile(...tileXY) : null;
        if (WATER.has(tt)) { if (b.temp > 37.4) b.temp -= 0.1; res.note = 'It was cold and wet and yielded around my hand.'; } else res.note = 'Nothing.';
      } else if (tgt) {
        const k = tgt.kind, p = tgt.p;
        if (k === 'fire') { b.hurt(0.4, 0.06); res.note = 'Searing heat! I snatched my hand back.'; }
        else if (k === 'wolf' && p.animal) { b.hurt(0.3, 0.1); res.note = 'It bit me.'; }
        else if (p.animal) res.note = 'It flinched away.';
        else {
          const hw = heatWord(p.heat || 0);
          const tex = (p.sharpness || 0) > 0.5 ? 'sharp' : (p.hardness || 0) > 0.6 ? 'hard' : (p.pliable || 0) > 0.5 ? 'soft' : 'rough';
          res.note = `It felt ${tex}${hw ? ', ' + hw : ''}.`; if ((p.sharpness || 0) > 0.5) b.hurt(0.05);
        }
      }
    } else if (act === 'set_down') {
      if (!h) return null;
      this._release(world, h); h.p.placed = true;
      let dest = [this.x, this.y];
      if (t && t.target && t.target[0] === 'thing') { const f = world.things.get(t.target[1]); if (f) { dest = [f.x, f.y]; b.hurt(0.1); } }
      world.moveThing(h, dest[0], dest[1]); res.note = 'I set it down.';
      if (h.p.burning) {
        const fl = world.at(...dest).filter(x => x.p.flammability && x !== h);
        if (fl.length || [GRASS, FOREST].includes(world.tile(...dest))) {
          world.ignite(dest[0], dest[1], 40, 'carried'); res.note = 'I set the burning thing down, and the brightness spread to what lay there.'; res.novel = 'flicker';
          this.firstTime(sim, 'fire_transfer', `Subject ${this.aid} spread fire with a carried flame.`);
        }
      }
      if (world.fireAt(...dest)) { res.note += ' It lay in the crackling brightness.'; if ((h.p.flammability || 0) > 0.3) h.p.burning = 0; }
    } else if (act === 'drape') {
      if (!h) return null;
      this._release(world, h); world._gDel(h.id, h.x, h.y);
      if (this.worn) { const old = world.things.get(this.worn); if (old) { old.held_by = null; old.x = this.x; old.y = this.y; world._gAdd(old.id, this.x, this.y); } }
      h.held_by = this.aid + ':worn'; this.worn = h.id;
      const ins = h.p.insulation ?? (h.p.pliable || 0) * 0.12; b.insulation = ins;
      res.note = 'I draped it over myself.' + (ins > 0.3 ? ' It holds my warmth.' : ''); res.novel = ins > 0.3 ? 'drape' : null;
    } else if (act === 'combine') {
      if (!h || !h2) return null;
      const binder = world.at(this.x, this.y).find(x => (x.p.pliable || 0) > 0.5 && x.held_by === null);
      if (!binder && Math.max(h.p.pliable || 0, h2.p.pliable || 0) <= 0.5) res.note = 'I pressed them together, but they fell apart again.';
      else {
        if (binder) world.remove(binder.id);
        const pa = h.p, pb = h2.p; let parts = [], pdesc = [];
        for (const th of [h, h2]) {
          if (th.kind === 'composite') { parts = parts.concat(th.p.parts); pdesc = pdesc.concat(th.p.part_desc); }
          else { const [sg, ds] = describeThing(th); parts.push(sg.split('/')[0]); pdesc.push(ds.split(',')[0]); }
        }
        const props = { item: true, material: 'composite', parts: [...new Set(parts)].sort(), part_desc: [...new Set(pdesc)].sort(), mass: (pa.mass || 0) + (pb.mass || 0), hardness: Math.max(pa.hardness || 0, pb.hardness || 0), sharpness: Math.max(pa.sharpness || 0, pb.sharpness || 0), length: (pa.length || 0) + (pb.length || 0), flammability: Math.min(pa.flammability || 0, pb.flammability || 0), dryness: Math.min(pa.dryness ?? 0.5, pb.dryness ?? 0.5) };
        for (const th of [h, h2]) { this._release(world, th); world.remove(th.id); }
        const comp = world.add('composite', this.x, this.y, props); world._gDel(comp.id, this.x, this.y); comp.held_by = this.aid; this.held.push(comp.id);
        res.note = 'Bound with the pliable blades, the two became one joined thing.'; res.novel = 'composite';
        this.firstTime(sim, 'composite', `Subject ${this.aid} bound two objects into one.`);
      }
    } else if (act === 'give') {
      const o = agentT;
      if (!h || !o || o.held.length >= 2 || !o.body.alive) res.note = 'The other being did not take it.';
      else {
        this._release(world, h); world._gDel(h.id, h.x, h.y); h.held_by = o.aid; o.held.push(h.id); o.receivedGift(sim, this, h);
        res.note = 'The other being took it from me.'; this.firstTime(sim, 'gift', `Subject ${this.aid} gave an object to the other subject.`);
      }
    } else if (act === 'enter') {
      if (tileXY && !world.inside(...tileXY)) {
        res.note = 'An invisible nothing stopped me. I cannot go further; everything simply ends.'; res.novel = 'edge';
        this.emo.bump('curiosity', 0.1); this.emo.bump('fear', 0.05); this.firstTime(sim, 'edge', `Subject ${this.aid} reached the edge of the world.`);
      } else if (tileXY) {
        res.note = { R: 'Cold moving wetness pulled at my legs.', S: 'Cold still wetness rose around my legs.', D: 'I sank into deep cold wetness and had to thrash to stay up.', c: 'Hard grey walls closed in around me; the wind fell silent.' }[world.tile(...tileXY)] || 'I stepped in.';
      }
    } else if (act === 'rest') this._restTick(sim, c);
    else if (act === 'sleep') {
      b.asleep = true; this.sleep_start = world.tick; this.sleep_disc = this.disc(); this.sleep_key = c.key; this.action_label = 'sleeping';
      this.remember(sim, 'action', 'I lay down and closed my eyes; the world went away.', 0); return null;
    } else if (act === 'call') {
      const o = sim.other(this); res.note = 'I cried out; the sound rang around me.';
      if (o && o.body.alive && cheb(o.x, o.y, this.x, this.y) <= 18) o.heardSound(sim, this, null);
    }
    return res;
  }
  _restTick(sim, c) {
    const b = this.body; if (c.done === 0) c.disc0 = this.disc();
    b.fatigue = clamp(b.fatigue - 1 / 900); this.action_label = 'sitting still';
    if (c.done + 1 >= c.repeat || this.salient_flag) {
      const d0 = c.disc0, d1 = this.disc(), eff = {};
      for (const ch of ['fatigue', 'cold', 'heat', 'wet', 'loneliness', 'pain']) if (Math.abs(d1[ch] - d0[ch]) > 1e-3) eff[ch] = r4(d1[ch] - d0[ch]);
      this.learner.update(c.key, eff, { tick: sim.world.tick });
      const felt = effectWords(eff), where = c.key.split(':')[1];
      this.remember(sim, 'action', `I sat still for a while (${where.replace(/-/g, ' ')} nearby).` + (felt.length ? ' Afterwards ' + felt.join(', ') + '.' : ''), -Object.values(eff).reduce((a, b) => a + b, 0) * 2, null, [where].concat(Object.keys(eff)));
      c.stop = true;
    }
  }
  _sleepTick(sim) {
    const b = this.body, world = sim.world; this.action_label = 'sleeping';
    let wake = b.fatigue < 0.06 || b.acute_pain > 0.3 || (b.temp < 35.6 && world.rng.random() < 0.02) || (b.thirst > 0.9 && world.rng.random() < 0.01) || (b.hunger > 0.95 && world.rng.random() < 0.01);
    if (world.tick - (this.sleep_start ?? world.tick) > 1200) wake = true;
    if (!wake) return;
    b.asleep = false;
    if (this.sleep_disc) {
      const d1 = this.disc(), eff = {};
      for (const ch of ['fatigue', 'cold', 'heat', 'wet', 'pain']) if (Math.abs(d1[ch] - this.sleep_disc[ch]) > 1e-3) eff[ch] = r4(d1[ch] - this.sleep_disc[ch]);
      this.learner.update(this.sleep_key || 'sleep|near:open', eff, { tick: world.tick });
      const felt = effectWords(eff);
      this.remember(sim, 'action', 'I opened my eyes again after the stillness.' + (felt.length ? ' ' + felt.join(', ').replace(/^./, c => c.toUpperCase()) + '.' : ''), -Object.values(eff).reduce((a, b) => a + b, 0), null, ['sleep'].concat(Object.keys(eff)));
      sim.mem.consolidate(this.aid, (this.sleep_start || world.tick) - DAY);
    }
    this.sleep_disc = null; this.intent = null;
    if (world.day !== this.last_reflect_day) { this.last_reflect_day = world.day; sim.requestThought(this, 'reflect'); }
  }
  _force(tool) { if (!tool) return 0.25; const p = tool.p; return (p.mass ?? 0.5) * 0.4 * (0.3 + (p.hardness ?? 0.3)) * (1 + (p.length || 0) * 0.6); }
  _strike(sim, tool, obj) {
    const world = sim.world, b = this.body, r = world.rng, k = obj.kind, p = obj.p;
    const force = this._force(tool), sharp = tool ? (tool.p.sharpness || 0) : 0, out = { note: '' };
    if (!tool && (p.hardness ?? 0.3) > 0.5) { b.hurt(0.12); out.note = 'My hand throbbed from the impact.'; return out; }
    if (p.animal) {
      const dmg = force * (0.5 + 2.5 * sharp);
      if (r.random() < (k !== 'rabbit' ? 0.8 : 0.35)) {
        const killed = world.damageAnimal(obj, dmg, this.aid);
        out.note = killed ? 'It fell still.' : 'It cried out and recoiled.';
        if (killed) { out.novel = 'kill'; this.firstTime(sim, 'first_kill', `Subject ${this.aid} killed a ${k}.`); }
        if (k === 'wolf' && !killed) { obj.p.cd = 6; if (r.random() < 0.55) { b.hurt(0.35, 0.12); out.note += ' It whirled and tore at me with its teeth.'; } }
        else if (k === 'deer' && !killed && r.random() < 0.25) { b.hurt(0.25, 0.08); out.note += ' It kicked out and struck me.'; }
      } else out.note = 'I missed; it darted away.';
      return out;
    }
    const hardT = tool ? (tool.p.hardness || 0) : 0.1;
    let brittle = null;
    if (p.brittle && hardT >= 0.8) brittle = obj; else if (tool && tool.p.brittle && (p.hardness || 0) >= 0.8) brittle = tool;
    if (brittle && r.random() < 0.45) {
      world.addItem('flake', this.x, this.y); brittle.p.cores = (brittle.p.cores ?? 4) - 1;
      out.note = 'With a sharp crack, a thin glassy piece split away.'; out.novel = 'flake';
      this.firstTime(sim, 'knapping', `Subject ${this.aid} fractured a stone into a sharp flake.`);
      if (brittle.p.cores <= 0) { this._destroy(sim, brittle); out.note += ' The rest crumbled.'; }
    }
    if ((brittle || (tool && tool.kind === 'flint')) && hardT >= 0.85 && (p.hardness || 0) >= 0.85 && r.random() < 0.18) {
      out.note += ' Bright sparks leapt from the blow.'; out.novel = out.novel || 'spark';
      for (const th of world.at(this.x, this.y)) {
        const tp = th.p;
        if ((tp.flammability || 0) > 0.9 && (tp.dryness || 0) > 0.75 && th.held_by === null && r.random() < 0.35) {
          world.ignite(this.x, this.y, 30 + 100 * tp.flammability, 'spark'); out.note += ' The dry blades caught: a bright flicker sprang up!'; out.novel = 'flicker';
          this.firstTime(sim, 'fire_by_spark', `Subject ${this.aid} made fire from sparks.`); break;
        }
      }
    }
    if (k === 'tree' && p.alive) {
      const ch = sharp > 0.5 && force > 0.2 ? 0.35 : 0.06;
      if ((p.branches || 0) > 0 && r.random() < ch) { p.branches--; world.addItem('branch', this.x, this.y, { dryness: p.dryness ?? 0.4, length: r.uniform(0.6, 1.6) }); out.note += ' A long piece split off and fell.'; out.novel = out.novel || 'branch'; }
      else if ((p.fruit || 0) > 0 && r.random() < 0.3) { p.fruit--; world.addItem('fruit', this.x, this.y); out.note += ' An orb dropped to the ground.'; out.novel = out.novel || 'orb'; }
    } else if (k === 'carcass') {
      if (sharp > 0.5 && p.meat >= 1) {
        p.meat -= 1; world.addItem('meat', this.x, this.y); out.note += ' The edge parted it; a soft red mass came free.'; out.novel = 'meat';
        this.firstTime(sim, 'butchery', `Subject ${this.aid} cut flesh from a carcass with an edge.`);
        if (p.hide && r.random() < 0.4) { p.hide = 0; world.addItem('hide', this.x, this.y); }
      } else if (r.random() < 0.1) { world.addItem('bone', this.x, this.y); out.note += ' Something hard and pale broke loose.'; out.novel = 'bone'; }
    } else if (k === 'fire') {
      p.fuel -= 20; out.note += ' Glowing bits scattered.';
      if (tool && (tool.p.flammability || 0) > 0.3 && (tool.p.dryness || 0) > 0.4) {
        tool.p.burning = 80; out.note += ' The end of what I held caught and now burns.'; out.novel = 'torch';
        this.firstTime(sim, 'torch', `Subject ${this.aid} carried away a burning object.`);
      }
    }
    if (!out.note) out.note = 'A dull impact; nothing changed.';
    out.note = out.note.trim();
    return out;
  }
  _ingest(sim, key, p) {
    const b = this.body, ck = p.cooked || 0, bonus = ck > 0.6 && ck <= 2 ? 1.3 : 1;
    b.hunger = clamp(b.hunger - (p.nutrition || 0) * bonus); b.thirst = clamp(b.thirst - (p.hydration || 0));
    b.toxin += p.toxicity || 0; b.pathogen += (p.pathogen || 0) * (0.3 + (p.spoil || 0));
    this.ingested.push([sim.world.tick, key]);
    if ((p.toxicity || 0) > 0.2) b.sickness = clamp(b.sickness + 0.05);
  }
  _release(world, th) { const i = this.held.indexOf(th.id); if (i >= 0) this.held.splice(i, 1); th.held_by = null; th.x = this.x; th.y = this.y; world._gAdd(th.id, this.x, this.y); }
  _destroy(sim, th) { const i = this.held.indexOf(th.id); if (i >= 0) { this.held.splice(i, 1); sim.world.things.delete(th.id); } else sim.world.remove(th.id); }
  _burningHeld(sim) {
    const world = sim.world;
    for (const id of [...this.held]) {
      const th = world.things.get(id); if (!th || !('burning' in th.p)) continue;
      th.p.burning -= 1 + (world.exposedWetness(this.x, this.y) > 0.2 ? 5 : 0);
      if (th.p.burning <= 0) { this.held.splice(this.held.indexOf(id), 1); world.things.delete(id); this.remember(sim, 'event', 'The burning thing I carried went dark and crumbled.', -0.1); }
    }
  }
  feltTouch(sim, by, rough) {
    this.emo.bump('loneliness', -0.15);
    if (this.emo.trust_other > 0.3) { this.emo.bump('happiness', 0.05); this.emo.attachment = clamp(this.emo.attachment + 0.01); } else this.emo.bump('fear', 0.05);
    if (this.body.asleep && sim.world.rng.random() < 0.5) this.body.asleep = false;
    this.remember(sim, 'social', 'The other being ' + (rough ? 'gripped me.' : 'touched me gently.'), rough ? -0.05 : 0.2, null, ['other-being']);
  }
  feltStrike(sim, by, force) {
    this.body.hurt(0.15 + force * 0.4, 0.04 + force * 0.1); this.body.asleep = false;
    this.emo.bump('anger', 0.25); this.emo.bump('fear', 0.15); this.emo.trust_other = clamp(this.emo.trust_other - 0.15);
    this.learner.update('touch|other-being', { pain: 0.1 }, { weight: 0.3, tick: sim.world.tick });
    this.remember(sim, 'social', 'The other being struck me! Pain flared.', -0.8, null, ['other-being', 'pain']);
    sim.history('violence', `Subject ${by.aid} struck Subject ${this.aid}.`, by.aid); this.salient_flag = true;
  }
  receivedGift(sim, by, th) {
    const [sig, desc] = describeThing(th);
    this.emo.trust_other = clamp(this.emo.trust_other + 0.06); this.emo.attachment = clamp(this.emo.attachment + 0.03); this.emo.bump('happiness', 0.08);
    this.remember(sim, 'social', `The other being gave me ${this.nameOf(sig, desc)}.`, 0.5, null, ['other-being', sig]);
  }
  heardSound(sim, by, words) {
    if (words) { this.heard.push({ tick: sim.world.tick, words }); this.remember(sim, 'heard', `The other being made sounds: "${words}"`, 0.1, 0.4, ['other-being', 'speech']); }
    else { this.remember(sim, 'heard', 'The other being cried out loudly somewhere.', 0, null, ['other-being']); if (this.body.asleep && sim.world.rng.random() < 0.6) this.body.asleep = false; }
    this.salient_flag = true;
  }
  toJSON() {
    const d = {};
    for (const k in this) if (!['percepts', 'candidates', 'think_pending', 'visited', 'introduced', 'intent'].includes(k)) d[k] = this[k];
    d.visited = [...this.visited]; d.introduced = [...this.introduced];
    return d;
  }
  static fromJSON(d) {
    const a = new Agent(d.aid, d.x, d.y);
    for (const k in d) if (!['body', 'emo', 'learner', 'visited', 'introduced'].includes(k)) a[k] = d[k];
    Object.assign(a.body, d.body); Object.assign(a.emo, d.emo); a.learner.stats = d.learner.stats || {};
    a.visited = new Set(d.visited || []); a.introduced = new Set(d.introduced || []);
    a.think_pending = false; a.intent = null; a.percepts = []; a.candidates = [];
    return a;
  }
}

/* ------------------------------------------------------------- cognition */
const SYSTEM = `You are the inner mind of one living being. You are not an assistant and you are not talking to a user.

You exist in a body, in a place. You have no knowledge of this place beyond what is written below as your own experience. You have no name unless you have given yourself one. You do not know what the things around you are called or what they do; you only know what you have perceived, felt, and seen happen. If you have not experienced something, you do not know it — you may wonder, guess, fear or hope, but you do not know.

Each moment you receive what your senses report, what you feel, what you remember and what your body could try. Think as this being would, in the first person, briefly. Use simple, concrete language grounded in what you sense. You may invent your own words for things.

Your body acts on its own habits unless you form an intention; an intention only makes an action more likely, and the world alone decides what happens.

Reply with a single JSON object and nothing else.`;
const FORMAT_HELP = `Respond with JSON only:
{"thought": "your inner monologue, 1-3 short sentences",
 "feeling": "a word or two",
 "intention": "the id of one possible action (like c3), or \\"none\\"",
 "say": "sounds or words you make aloud to the other being, or \\"\\" to stay silent",
 "reply_to_voice": "only if the voice spoke: what you answer it inwardly, or \\"\\"",
 "name_thing": {"ref": "p# or c#", "word": "a word you invent"} or {},
 "self_name": "a name for yourself, only if you choose one",
 "belief": "a new belief you now hold, or \\"\\"",
 "about_other": "how you now see the other being, or \\"\\"",
 "about_voice": "what you now think the voice is, or \\"\\"",
 "trust_other_change": -1..1, "trust_voice_change": -1..1,
 "emotion_shift": {"curiosity":0,"fear":0,"happiness":0,"sadness":0,"loneliness":0,"anger":0}}`;
const CONCEPTS = new Set(('water drink drinking eat eating food fire flame flames burn smoke tree trees wood wooden stick branch bush berry berries fruit apple mushroom stone rock flint tool tools spear axe knife wolf wolves rabbit deer animal animals fish meat cook cooked cooking shelter house hut home cave river lake rain sun moon sky grass night simulation program computer code god gods creator artificial ai robot human humans person people earth world universe hunger hungry thirst thirsty poison poisonous edible hunt hunting farm seed seeds plant').split(' '));
const conceptWords = text => new Set(((text || '').match(/[a-zA-Z']+/g) || []).map(w => w.toLowerCase().replace(/^'+|'+$/g, '')).filter(w => CONCEPTS.has(w)));
const pct = v => v < 0.2 ? 'barely' : v < 0.5 ? 'somewhat' : v < 0.8 ? 'very' : 'overwhelmingly';
function experienceNote(agent, key) {
  const s = agent.learner.stats[key]; if (!s) return 'you have never done this';
  const parts = [];
  if (s.own) parts.push(`you did this ${s.own} time${s.own !== 1 ? 's' : ''}`);
  if (s.seen) parts.push(`you watched the other being do it ${s.seen} time${s.seen !== 1 ? 's' : ''}`);
  const felt = effectWords(s.eff);
  if (felt.length) parts.push('afterwards ' + felt.slice(0, 3).join(', ')); else if (s.notes.length) parts.push('last time: ' + s.notes[s.notes.length - 1].slice(0, 90)); else parts.push('nothing seemed to change');
  if (s.delayed) parts.push('later a sickness followed');
  return parts.join('; ');
}
function knowledge(agent, limit = 12) {
  const out = [];
  for (const key in agent.learner.stats) {
    const s = agent.learner.stats[key], felt = effectWords(s.eff);
    if (s.n >= 1.5 && (felt.length || s.novel > 0.3)) out.push([s.n, key, felt, s]);
  }
  out.sort((a, b) => b[0] - a[0]);
  return out.slice(0, limit).map(([n, key, felt, s]) => {
    const [act, what] = splitKey(key), tgt = keyTarget(what), tool = what.includes('>') ? what.split('>')[0] : null;
    const name = agent.lexicon[tgt] || tgt.replace(/-/g, ' '), tl = tool ? ` using ${agent.lexicon[tool] || tool.replace(/-/g, ' ')}` : '';
    let res = felt.length ? felt.join(', ') : 'something new tends to appear'; if (s.novel > 0.3 && felt.length) res += '; something new tends to appear';
    return `- ${act.replace('_', ' ')} [${name}]${tl}: ${res} (${Math.round(n)} experiences)`;
  });
}
function buildPrompt(sim, agent, reason, cands) {
  const world = sim.world, L = [];
  L.push('WHAT YOU SENSE AROUND YOU:');
  for (const s of ambientImpressions(world, agent.x, agent.y)) L.push('- ' + s);
  for (const p of agent.percepts.slice(0, 14)) L.push(`- [${p.ref}] ${agent.nameOf(p.sig, p.desc)}` + (p.dist === 0 ? ' (right here)' : ` (${p.dist} steps away)`));
  const held = agent.held.map(t => world.things.get(t)).filter(Boolean);
  if (held.length) L.push('- In your hands: ' + held.map(h => agent.nameOf(...describeThing(h))).join('; '));
  if (agent.worn) L.push('- Something is draped over you.');
  L.push('', 'YOUR BODY: ' + agent.body.sensations(agent.emo.v.loneliness).join('; ') + '.', 'YOUR FEELINGS: ' + agent.emo.words() + '.');
  if (agent.emo.self_name) L.push(`You call yourself '${agent.emo.self_name}'.`);
  const nights = Math.max(0, world.day - Math.floor(agent.born / DAY));
  L.push(`The light has gone and returned ${nights} time${nights !== 1 ? 's' : ''} since your earliest memory.`, '');
  if (agent.stm.length) { L.push('WHAT JUST HAPPENED (most recent last):'); for (const m of agent.stm.slice(-8)) L.push('- ' + m.text); L.push(''); }
  const d = agent.disc();
  const cues = agent.percepts.slice(0, 10).map(p => p.sig).concat(Object.keys(d).filter(k => d[k] > 0.4));
  if (agent.voice_inbox.length || reason === 'voice') cues.push('voice');
  const rec = sim.mem.recall(agent.aid, world.tick, cues, 6, agent.stm.length ? agent.stm[0].tick : null);
  if (rec.length) { L.push('OLDER MEMORIES THAT COME TO MIND:'); for (const m of rec) L.push('- ' + m.text); L.push(''); }
  const kn = knowledge(agent);
  if (kn.length) { L.push('WHAT YOUR OWN EXPERIENCE HAS SHOWN YOU (repeated, felt in your body):'); L.push(...kn); L.push(''); }
  if (agent.beliefs.length) { L.push('THINGS YOU BELIEVE (not necessarily true):'); for (const b of agent.beliefs.slice(-8)) L.push(`- ${b.text}` + (b.source !== 'self' ? ` (you heard this from ${b.source})` : '')); L.push(''); }
  const lex = Object.entries(agent.lexicon).slice(-12);
  if (lex.length) L.push('WORDS YOU HAVE MADE: ' + lex.map(([s, w]) => `'${w}' = ${s.replace(/-/g, ' ')}`).join('; '));
  const met = Object.keys(agent.learner.stats).some(k => k.endsWith('other-being')) || agent.emo.impression_other;
  if (met || agent.percepts.some(p => p.sig === 'other-being'))
    L.push(`THE OTHER BEING: you trust it ${pct(agent.emo.trust_other)}; your bond to it is ${pct(agent.emo.attachment)}.` + (agent.emo.impression_other ? ` Your impression: ${agent.emo.impression_other}` : ''));
  if (agent.voice_log.length) {
    L.push(`THE VOICE: an unexplained voice has spoken inside you ${agent.voice_log.length} time(s). You trust it ${pct(agent.emo.trust_voice)}.` + (agent.emo.impression_voice ? ` What you think it is: ${agent.emo.impression_voice}` : ''));
    for (const v of agent.voice_log.slice(-3)) L.push(`  - it said: "${v.text}"` + (v.reply ? ` / you answered: "${v.reply}"` : ''));
  }
  if (agent.thought) L.push(`YOUR LAST THOUGHT: "${agent.thought}"`);
  L.push('');
  if (reason === 'voice' && agent.voice_inbox.length) {
    L.push('RIGHT NOW: a voice speaks inside your mind. It does not come from anything you can see:');
    for (const v of agent.voice_inbox) L.push(`  "${v.text}"`);
    L.push('You may answer it in reply_to_voice, or not.');
  } else if (reason === 'heard' && agent.heard.length) { L.push('RIGHT NOW: the other being makes sounds toward you:'); for (const h of agent.heard.slice(-3)) L.push(`  "${h.words}"`); }
  else if (reason === 'reflect') L.push('RIGHT NOW: you have just woken. Your mind drifts over what you have lived through. What do you make of it all?');
  else if (reason === 'event') L.push('RIGHT NOW: something just happened that stirs you.');
  if (agent.body.asleep) L.push('(Your body is lying still with eyes closed; this comes to you as in a dream.)');
  L.push('', 'THINGS YOUR BODY COULD TRY NOW:');
  for (const c of cands) L.push(`- [${c.cid}] ${c.desc}${c.dist ? ` (${c.dist} steps away)` : ''} — ${experienceNote(agent, c.key)}`);
  L.push('', FORMAT_HELP);
  return L.join('\n');
}
function pickCandidates(agent, rng, nTop = 9, nRand = 4) {
  const c = agent.candidates || [], rest = rng.shuffle(c.slice(nTop)), seen = new Set(), out = [];
  for (const x of c.slice(0, nTop).concat(rest.slice(0, nRand))) {
    if (seen.has(x.key)) continue; seen.add(x.key);
    out.push({ cid: 'c' + (out.length + 1), key: x.key, desc: x.desc, dist: x.dist, act: x.act });
  }
  return out;
}
const str = (v, n = 400) => typeof v === 'string' ? v.trim().slice(0, n) : '';
const num = (v, lim = 1) => { const f = parseFloat(v); return isFinite(f) ? Math.max(-lim, Math.min(lim, f)) : 0; };

/* ------------------------------------------------------------ simulation */
const DEFAULT_CFG = {
  world_w: 84, world_h: 64, season_days: 6, tps: 8, think_interval: 180, event_think_gap: 20,
  llm_intent_weight: 0.6, llm_intent_ticks: 90, hearing_range: 12, sync_minds: true,
};
const PRIORITY = { voice: 0, heard: 1, event: 2, reflect: 3, periodic: 4 };
class Simulation {
  constructor(opts = {}) {
    this.cfg = Object.assign({}, DEFAULT_CFG, opts.cfg || {});
    this.think = opts.think || null; // async (system, prompt) => object
    this.mem = new MemoryStore();
    this.queue = []; this.inflight = null; this.llmError = ''; this.llmFailTick = -1e9; this.backoffUntil = 0;
    this.voiceItems = []; this.voiceSeq = 0; this.stats = { calls: 0, ok: 0, fail: 0, latency: 0 };
    this.onChange = opts.onChange || (() => {});
    if (opts.state) this._load(opts.state);
    else {
      this.meta = { seed: opts.seed || (Math.floor(Math.random() * 1e6) + 1), created: Date.now(), name: opts.name || 'Experiment' };
      this.world = new World(this.meta.seed, this.cfg.world_w, this.cfg.world_h, this.cfg.season_days);
      this.agents = this._spawn();
      this.history('genesis', 'Two blank minds opened their eyes for the first time.', null);
    }
    this.cogRng = new RNG(this.meta.seed + 17 + this.world.tick);
  }
  _spawn() {
    const w = this.world, r = new RNG(w.seed * 7 + 1), land = [GRASS, SOIL, FOREST, SAND];
    for (let i = 0; i < 4000; i++) {
      const x = r.int(8, w.w - 9), y = r.int(8, w.h - 9); if (!land.includes(w.tile(x, y))) continue;
      let water = false;
      for (let yy = Math.max(0, y - 14); yy < Math.min(w.h, y + 15) && !water; yy += 2) for (let xx = Math.max(0, x - 14); xx < Math.min(w.w, x + 15); xx += 2) if (WATER.has(w.tile(xx, yy))) { water = true; break; }
      if (!water) continue;
      for (let j = 0; j < 200; j++) {
        const ang = r.random() * 6.283, dd = r.uniform(9, 15), x2 = Math.floor(x + dd * Math.cos(ang)), y2 = Math.floor(y + dd * Math.sin(ang));
        if (w.inside(x2, y2) && land.includes(w.tile(x2, y2))) { const a = new Agent('A', x, y), b = new Agent('B', x2, y2); a.born = b.born = w.tick; return [a, b]; }
      }
    }
    const a = new Agent('A', w.w >> 1, w.h >> 1), b = new Agent('B', (w.w >> 1) + 10, w.h >> 1); return [a, b];
  }
  other(a) { return this.agents.find(x => x !== a) || null; }
  agent(id) { return this.agents.find(x => x.aid === id); }
  history(kind, text, aid) { this.mem.log(this.world.tick, 'history', { kind, text }, aid); }
  speak(agent, words) {
    const o = this.other(agent); let heard = false;
    if (o && o.body.alive && cheb(o.x, o.y, agent.x, agent.y) <= this.cfg.hearing_range) {
      heard = true; for (const w of conceptWords(words)) o.introduced.add(w);
      o.heardSound(this, agent, words); this.requestThought(o, 'heard');
    }
    agent.remember(this, 'said', `I made sounds aloud: "${words}"` + (heard ? '' : ' No one answered.'), 0.05, 0.3, ['speech', 'other-being']);
    this.mem.log(this.world.tick, 'speech', { words, heard }, agent.aid);
    agent.firstTime(this, 'first_speech', `Subject ${agent.aid} spoke aloud for the first time: "${words.slice(0, 80)}"`);
  }
  observeAction(actor, c, eff, note, novel) {
    const o = this.other(actor); if (!o || !o.body.alive || o.body.asleep) return;
    const d = cheb(o.x, o.y, actor.x, actor.y); if (d > viewRadius(this.world, o.x, o.y)) return;
    const signs = [];
    if (Object.values(eff).some(v => v < -0.03)) signs.push('its movements relaxed, as if eased');
    if ((eff.pain || 0) > 0.05) signs.push('it flinched and cried out');
    if (novel) signs.push('something changed: ' + note.slice(0, 120));
    const desc = c.desc.replace(/yourself/g, 'itself').replace(/your /g, 'its ').replace(/you /g, 'it ');
    const vis = {}; for (const k in eff) if (Math.abs(eff[k]) > 0.03) vis[k] = eff[k] * 0.7;
    o.learner.update(c.key, vis, { novel, weight: 0.35, note: '(watched) ' + note.slice(0, 80), tick: this.world.tick });
    o.remember(this, 'observed', `I watched the other being ${desc}.` + (signs.length ? ' ' + signs.join('; ') + '.' : ''), signs.length ? 0.2 : 0, null, ['other-being', splitKey(c.key)[1]]);
    if (novel && d <= 6) this.requestThought(o, 'event');
  }
  mindsOn() { return !!this.think && Date.now() >= this.backoffUntil; }
  requestThought(agent, reason, force = false) {
    if (!agent.body.alive || !this.think) return false;
    const tick = this.world.tick;
    if (this.llmError && (reason === 'periodic' || reason === 'event') && tick - this.llmFailTick < 240) return false;
    if (agent.think_pending) return false;
    if (!force && (reason === 'event' || reason === 'heard') && tick - agent.last_think < this.cfg.event_think_gap) return false;
    if (agent.body.asleep && reason !== 'voice' && reason !== 'reflect') return false;
    if (!agent.candidates.length) agent.candidates = agent.buildCandidates(this).sort((a, b) => b.u - a.u);
    const cands = pickCandidates(agent, this.cogRng);
    const voiceItems = reason === 'voice' ? agent.voice_inbox.slice() : [];
    const prompt = buildPrompt(this, agent, reason, cands);
    if (reason === 'voice') agent.voice_inbox = []; else if (reason === 'heard') agent.heard = [];
    agent.think_pending = true; agent.last_think = tick;
    const pm = {}; for (const p of agent.percepts) pm[p.ref] = p.sig;
    this.queue.push({ aid: agent.aid, reason, prompt, cands, pm, voiceItems, tick, seq: this.queue.length + Math.random() });
    this.queue.sort((a, b) => PRIORITY[a.reason] - PRIORITY[b.reason]);
    this._pump();
    return true;
  }
  _pump() {
    if (this.inflight || !this.queue.length || !this.think) return;
    const req = this.queue.shift(); this.inflight = req;
    const t0 = Date.now(); this.stats.calls++;
    Promise.resolve().then(() => this.think(SYSTEM, req.prompt, req)).then(data => {
      this.stats.ok++; this.stats.latency = (Date.now() - t0) / 1000;
      this._apply(req, { ok: true, data, latency: (Date.now() - t0) / 1000 });
    }, err => {
      this.stats.fail++;
      this._apply(req, { ok: false, error: String((err && (err.message || err.code)) || err), code: err && err.code, latency: (Date.now() - t0) / 1000 });
    }).finally(() => { this.inflight = null; this.onChange('thought'); this._pump(); });
  }
  creatorVoice(target, text) {
    text = text.trim().slice(0, 1000); if (!text) return [];
    const out = [], first = this.voiceItems.length === 0;
    for (const a of (target === 'both' ? this.agents : this.agents.filter(a => a.aid === target))) {
      if (!a.body.alive) continue;
      const item = { id: ++this.voiceSeq, aid: a.aid, tick: this.world.tick, text, reply: null, thought: null, error: null };
      this.voiceItems.push(item); if (this.voiceItems.length > 200) this.voiceItems.shift();
      a.voice_log.push(item); if (a.voice_log.length > 30) a.voice_log.shift();
      a.voice_inbox.push(item);
      for (const w of conceptWords(text)) a.introduced.add(w);
      a.remember(this, 'voice', `A voice spoke inside me, from nowhere: "${text}"`, 0, 0.7, ['voice']);
      a.emo.bump('curiosity', 0.08); a.emo.bump('fear', 0.04 * (1 - a.emo.trust_voice));
      this.mem.log(this.world.tick, 'voice', { voice_id: item.id, text }, a.aid);
      if (!this.think) item.error = 'The minds are not connected, so no reply was generated. The words were still heard and remembered.';
      else if (!a.think_pending) this.requestThought(a, 'voice', true);
      out.push(item);
    }
    if (first && out.length) this.history('voice', "The creator's voice was heard for the first time.", target === 'both' ? null : target);
    return out;
  }
  _apply(req, res) {
    const a = this.agent(req.aid); if (!a) return;
    const world = this.world; a.think_pending = false;
    if (!res.ok) {
      this.llmError = res.error; this.llmFailTick = world.tick;
      if (res.code === 'rate_limited') this.backoffUntil = Date.now() + 90000;
      this.mem.log(world.tick, 'llm_error', { error: res.error.slice(0, 300), reason: req.reason }, a.aid);
      for (const v of req.voiceItems) { v.reply = null; v.error = 'The mind could not be reached, so no reply was generated (' + res.error.slice(0, 80) + ').'; a.voice_inbox.push(v); }
      return;
    }
    this.llmError = '';
    const d = (res.data && typeof res.data === 'object') ? res.data : {};
    const thought = str(d.thought), feeling = str(d.feeling, 60), say = str(d.say, 300);
    a.thought = thought; a.feeling = feeling;
    const cmap = {}; for (const c of req.cands) cmap[c.cid] = c;
    const chosen = cmap[str(d.intention, 20).replace(/[\[\] ]/g, '').toLowerCase()];
    if (chosen) {
      a.llm_intent = { key: chosen.key, until: world.tick + this.cfg.llm_intent_ticks, desc: chosen.desc };
      if (a.intent && ['explore', 'rest', 'return', 'approach'].includes(a.intent.act) && a.intent.key !== chosen.key) a.intent = null;
    }
    if (d.emotion_shift && typeof d.emotion_shift === 'object') for (const k in d.emotion_shift) if (k in a.emo.v) a.emo.bump(k, num(d.emotion_shift[k]) * 0.12);
    a.emo.trust_other = clamp(a.emo.trust_other + num(d.trust_other_change) * 0.08);
    a.emo.trust_voice = clamp(a.emo.trust_voice + num(d.trust_voice_change) * 0.1);
    if (str(d.about_other)) a.emo.impression_other = str(d.about_other, 240);
    if (str(d.about_voice)) a.emo.impression_voice = str(d.about_voice, 240);
    const sn = str(d.self_name, 30);
    if (sn && !['none', 'n/a'].includes(sn.toLowerCase()) && sn !== a.emo.self_name) { a.emo.self_name = sn; this.history('self_name', `Subject ${a.aid} named itself '${sn}'.`, a.aid); }
    const nt = d.name_thing;
    if (nt && typeof nt === 'object' && str(nt.word, 30)) {
      const ref = str(nt.ref, 10).replace(/[\[\] ]/g, '').toLowerCase();
      const sig = req.pm[ref] || (cmap[ref] ? keyTarget(splitKey(cmap[ref].key)[1]) : null), word = str(nt.word, 30);
      if (sig && sig !== 'void' && a.lexicon[sig] !== word) {
        a.lexicon[sig] = word; this.mem.log(world.tick, 'naming', { sig, word }, a.aid);
        this.history('naming', `Subject ${a.aid} began calling '${sig}' "${word}".`, a.aid);
      }
    }
    const belief = str(d.belief, 240);
    if (belief && !['none', 'n/a'].includes(belief.toLowerCase()) && (!a.beliefs.length || a.beliefs[a.beliefs.length - 1].text !== belief)) {
      a.beliefs.push({ text: belief, source: 'self', tick: world.tick }); a.beliefs = a.beliefs.slice(-40);
      this.mem.log(world.tick, 'belief', { text: belief }, a.aid);
    }
    const rv = str(d.reply_to_voice, 400);
    if (req.reason === 'voice') {
      for (const v of req.voiceItems) { v.reply = rv; v.thought = thought; v.error = null; this.mem.log(world.tick, 'voice_reply', { voice_id: v.id, text: v.text, reply: rv, thought }, a.aid); }
      if (rv) a.remember(this, 'voice', `I answered the voice inwardly: "${rv}"`, 0, 0.5, ['voice']);
    }
    const leaked = [...conceptWords([thought, say, belief, rv].join(' '))].filter(w => !a.introduced.has(w));
    for (const w of leaked) { const e = a.leak[w] || (a.leak[w] = { count: 0, first: world.tick }); e.count++; }
    if (leaked.length) this.mem.log(world.tick, 'leak', { words: leaked.sort(), text: [thought, say, belief, rv].join(' ').slice(0, 300) }, a.aid);
    this.mem.log(world.tick, 'thought', { reason: req.reason, thought, feeling, say, intention: chosen ? chosen.desc : null, latency: Math.round(res.latency * 10) / 10, leaked }, a.aid);
    if (thought) { a.stm.push({ tick: world.tick, text: `(I thought: "${thought.slice(0, 160)}")` }); if (a.stm.length > 14) a.stm.shift(); }
    if (say && !a.body.asleep && a.body.alive) this.speak(a, say);
  }
  waiting() { return this.cfg.sync_minds && this.mindsOn() && (this.inflight || this.queue.length); }
  step() {
    const ev = this.world.step(this.agents);
    this._worldEvents(ev);
    for (const a of this.agents) {
      a.held = a.held.filter(t => this.world.things.has(t));
      const o = this.other(a);
      a.huddle = (o && o.body.alive && a.body.asleep && cheb(o.x, o.y, a.x, a.y) <= 1) ? 4 : 0;
    }
    const order = this.world.rng.shuffle(this.agents.slice());
    for (const a of order) {
      const was = a.body.alive; a.step(this);
      if (was && !a.body.alive) { const o = this.other(a); if (o && o.body.alive) o.emo.bump('sadness', 0.3); }
    }
    if (this.mindsOn()) {
      for (const a of this.agents) {
        if (!a.body.alive) continue;
        if (a.voice_inbox.length && !a.think_pending) this.requestThought(a, 'voice', true);
        else if (a.heard.length && !a.think_pending) this.requestThought(a, 'heard');
        else if (this.world.tick - a.last_think >= this.cfg.think_interval && !a.body.asleep) this.requestThought(a, 'periodic');
      }
    }
  }
  _worldEvents(events) {
    const w = this.world;
    for (const e of events) {
      const k = e.kind;
      for (const a of this.agents) {
        if (!a.body.alive) continue;
        const d = 'x' in e ? cheb(e.x, e.y, a.x, a.y) : 999, sees = d <= viewRadius(w, a.x, a.y) && !a.body.asleep;
        if (k === 'bite' && e.agent === a.aid) {
          a.body.hurt(0.35, 0.12); a.body.asleep = false; a.emo.bump('fear', 0.3);
          a.learner.update('approach|grey-creature', { pain: 0.3 }, { tick: w.tick });
          a.remember(this, 'event', 'Something tore into me with teeth! A lean grey creature.', -0.9, null, ['grey-creature', 'pain']);
          a.salient_flag = true;
          if (a.last_bite_day !== w.day) { a.last_bite_day = w.day; this.history('attack', `A wolf bit Subject ${a.aid} (first bite today).`, a.aid); }
          this.requestThought(a, 'event');
        } else if (k === 'lightning') {
          if (d <= 1) { a.body.hurt(0.6, 0.35); a.remember(this, 'event', 'A blinding white flash struck right by me; my body convulsed in pain.', -1, null, ['flash', 'pain']); this.history('lightning', `Lightning struck beside Subject ${a.aid}.`, a.aid); }
          else if (d <= 25) { a.emo.bump('fear', d > 8 ? 0.08 : 0.2); if (d <= 10) a.remember(this, 'event', 'A jagged white flash split the dark and a great boom shook me.', -0.3, null, ['flash']); }
        } else if (k === 'ignition' && (e.cause === 'lightning' || e.cause === 'spread') && sees) {
          a.remember(this, 'event', 'Where the flash struck, a bright flickering appeared, crackling and spreading.', 0, 0.6, ['flicker', 'flash']);
          a.emo.bump('fear', 0.1); a.emo.bump('curiosity', 0.1); this.requestThought(a, 'event');
        } else if (k === 'ignition' && sees) a.remember(this, 'event', 'A bright flickering sprang up nearby.', 0.1, 0.5, ['flicker']);
        else if (k === 'fire_out' && sees) a.remember(this, 'event', 'The bright flickering died away' + (e.rain ? ' under the falling drops.' : ', leaving grey powder.'), 0, 0.3, ['flicker']);
        else if (k === 'animal_death' && sees) a.remember(this, 'event', 'A creature nearby fell still and did not rise.', -0.1, null, ['creature']);
        else if (k === 'weather' && !a.body.asleep && ['rain', 'storm', 'snow'].includes(e.state))
          a.remember(this, 'event', { rain: 'Cold drops began to fall from above.', storm: 'Wind roared and heavy drops began lashing down.', snow: 'Cold white flakes began drifting down.' }[e.state], -0.05, 0.15, ['sky']);
      }
      if (k === 'ignition' && e.cause === 'lightning') this.history('natural_fire', `Lightning started a fire at (${e.x},${e.y}).`, null);
    }
    for (const a of this.agents) if (a.body.alive && w.fireAt(a.x, a.y)) { a.body.hurt(0.4, 0.05); a.salient_flag = true; }
  }
  toJSON() {
    return { v: 1, meta: this.meta, cfg: this.cfg, world: this.world, agents: this.agents, mem: this.mem, voiceItems: this.voiceItems, voiceSeq: this.voiceSeq };
  }
  _load(s) {
    this.meta = s.meta; Object.assign(this.cfg, s.cfg || {});
    this.world = World.fromJSON(s.world);
    this.agents = s.agents.map(Agent.fromJSON);
    Object.assign(this.mem, s.mem);
    this.voiceSeq = s.voiceSeq || 0;
    // voice items live both in the global list and in each agent's log: re-link by id
    const byId = {}; for (const a of this.agents) for (const v of a.voice_log) byId[v.id] = v;
    this.voiceItems = (s.voiceItems || []).map(v => byId[v.id] || v);
    for (const a of this.agents) a.voice_inbox = (a.voice_inbox || []).map(v => byId[v.id] || v);
  }
}

const Genesis = { DAY, viewRadius, World, Agent, Simulation, Body, Learner, MemoryStore, describeThing, perceive, effectWords, knowledge, experienceNote, conceptWords, buildPrompt, SYSTEM, CONCEPTS, DEFAULT_CFG, WATER, clamp };
if (typeof module !== 'undefined' && module.exports) module.exports = Genesis; else root.Genesis = Genesis;
})(typeof self !== 'undefined' ? self : this);
