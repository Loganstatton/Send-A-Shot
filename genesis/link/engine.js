/* Genesis engine: the pure version.
 *
 * World physics, appearance-only perception, bodies, emotions, an
 * associative learner, vocal learning and reproduction all run here.
 * No language model takes part in any being's mind. Every sound a being
 * makes is either invented at random or learned from hearing others, and
 * its meaning exists only as associations built from experience.
 *
 * The translator at the bottom reads those associations for the observer
 * and turns the observer's words into the beings' own sounds where a
 * learned equivalent exists. It never adds knowledge to a mind.
 */
(function (root) {
'use strict';

const DAY = 1440;
const DEEP = 'D', SHALLOW = 'S', RIVER = 'R', SAND = 's', GRASS = 'g', SOIL = 'd', FOREST = 'f',
  HILL = 'h', ROCK = 'm', CAVE = 'c', BURNT = 'b';
const WATER = new Set([DEEP, SHALLOW, RIVER]);
const MOVE_COST = { D: 3, S: 2, R: 2, s: 1, g: 1, d: 1, f: 2, h: 2, m: 4, c: 1, b: 1 };
const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
const ADULT_AGE = 8, OLD_AGE = 70, GESTATION = 2; // days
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
    const base = { spring: 12, summer: 24, autumn: 11, winter: 4 }[this.season];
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
  // shelter from things set down together: long pieces lean on each other
  builtCover(x, y) {
    let c = 0;
    for (const th of this.at(x, y)) { const p = th.p; if (p.item && p.placed) c += (p.mass || 0) * (0.5 + (p.length || 0)) + (th.kind === 'hide' ? 2 : 0); }
    return clamp(c / 14);
  }
  cover(x, y) {
    if (this.tile(x, y) === CAVE) return 1;
    let c = 0;
    for (const th of this.at(x, y)) {
      const p = th.p;
      if (p.item && p.placed) c += (p.mass || 0) * (0.5 + (p.length || 0)) + (th.kind === 'hide' ? 2 : 0);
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
        if (season === 'winter' && p.berries > 0 && r.random() < 0.012) p.berries--;
      } else if (k === 'tree' && p.alive) {
        if (p.fruit_tree) {
          if ((season === 'summer' || season === 'autumn') && p.fruit < 6 && r.random() < 0.03) p.fruit++;
          // ripe fruit falls in autumn and early winter and lies on the ground for a while
          if ((season === 'autumn' || season === 'winter') && p.fruit > 0 && r.random() < 0.02) {
            p.fruit--; const nx = th.x + r.int(-1, 1), ny = th.y + r.int(-1, 1);
            if (this.inside(nx, ny) && !WATER.has(this.tile(nx, ny))) this.addItem('fruit', nx, ny);
          }
        }
        if (p.branches < 8 && r.random() < 0.01) p.branches++;
        if ((this.weather.state === 'storm' || season === 'autumn') && p.branches > 0 && r.random() < 0.01) {
          p.branches--; const nx = th.x + r.int(-1, 1), ny = th.y + r.int(-1, 1);
          if (this.inside(nx, ny) && !WATER.has(this.tile(nx, ny))) this.addItem('branch', nx, ny, { dryness: this.dryness * 0.6, length: r.uniform(0.5, 1.8) });
        }
        p.dryness = clamp(0.2 + this.dryness * 0.5);
      } else if (k === 'tree' && !p.alive) {
        if (season === 'spring' && r.random() < 0.003) Object.assign(p, { alive: true, branches: 1, dryness: 0.3 });
      } else if (p.item) {
        if (th.held_by === null && (k === 'berry_red' || k === 'berry_purple' || k === 'fruit')) {
          // food left on the ground: its seeds may take root, otherwise it rots away
          p.lying = (p.lying || 0) + 1; const t = this.tile(th.x, th.y);
          if (growing && p.lying > 200 && (t === GRASS || t === SOIL || t === FOREST) && r.random() < 0.02 && !this.near(th.x, th.y, 1).some(o => o.kind === 'tree' || o.kind.startsWith('bush'))) {
            this.remove(th.id);
            const nb = k === 'fruit' ? this.add('tree', th.x, th.y, { fruit_tree: true, fruit: 0, branches: 1, dryness: 0.3, alive: true, mass: 500, sown_by: p.dropped_by || null })
              : this.add(k === 'berry_red' ? 'bush_red' : 'bush_purple', th.x, th.y, { berries: 0, mass: 50, sown_by: p.dropped_by || null });
            this.emit('sprout', { x: th.x, y: th.y, kind: nb.kind, by: p.dropped_by || null });
            continue;
          }
          if (p.lying > 600) { this.remove(th.id); continue; }
        }
        if (th.held_by === null && p.placed && this.weather.state === 'storm' && r.random() < 0.004) {
          const nx = th.x + r.int(-1, 1), ny = th.y + r.int(-1, 1);
          if (this.inside(nx, ny) && !WATER.has(this.tile(nx, ny))) { this.moveThing(th, nx, ny); delete p.placed; }
        }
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
    if (season === 'spring' || (season === 'summer' && r.random() < 0.5)) {
      const counts = {}; for (const th of this.things.values()) if (th.p.animal) counts[th.kind] = (counts[th.kind] || 0) + 1;
      // a few animals wander in from beyond the edge when the local ones have died out
      for (const [k, where] of [['rabbit', [GRASS, SOIL]], ['deer', [GRASS, FOREST]], ['fish', [DEEP, SHALLOW]]])
        if ((counts[k] || 0) < 3 && r.random() < 0.01) { const q = this._randTile(where, 50); if (q) { this.spawnAnimal(k, q[0], q[1]); counts[k] = (counts[k] || 0) + 1; } }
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
function perceive(world, agent, others) {
  const x = agent.x, y = agent.y, r = viewRadius(world, x, y), out = [];
  for (const th of world.near(x, y, r)) {
    if (th.kind === 'fish' && th.p.animal && cheb(th.x, th.y, x, y) > 2) continue;
    let [sig, desc] = describeThing(th); const hw = heatWord(th.p.heat || 0); if (hw) desc += ` (${hw})`;
    out.push({ sig, desc, dist: cheb(th.x, th.y, x, y), x: th.x, y: th.y, target: ['thing', th.id], kind: th.kind, mobile: !!th.p.animal });
  }
  const piles = {};
  for (const th of world.near(x, y, r)) if (th.p.item && th.p.placed && th.held_by === null) piles[th.x + ',' + th.y] = [th.x, th.y];
  let bp = null, bs = null;
  for (const k in piles) {
    const [px, py] = piles[k], c = world.builtCover(px, py), d = cheb(px, py, x, y);
    if (c >= 0.5) { if (!bs || d < bs[0]) bs = [d, px, py]; } else if (c >= 0.12 && (!bp || d < bp[0])) bp = [d, px, py];
  }
  if (bs) out.push({ sig: 'shelter', desc: 'a heap of long pieces leaning together, with a dim, still space underneath', dist: bs[0], x: bs[1], y: bs[2], target: ['tile', bs[1], bs[2]], kind: 'tile:shelter', mobile: false });
  if (bp) out.push({ sig: 'pile', desc: 'a small heap of things set down together', dist: bp[0], x: bp[1], y: bp[2], target: ['tile', bp[1], bp[2]], kind: 'tile:pile', mobile: false });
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
  for (const other of others || []) {
    const d = cheb(other.x, other.y, x, y);
    if (d > r) continue;
    const dead = !other.body.alive, small = other.isYoung(world.tick);
    if (dead) out.push({ sig: 'still-other-being', desc: 'a being shaped like you, lying utterly still and silent', dist: d, x: other.x, y: other.y, target: ['agent', other.aid], kind: 'agent', mobile: false });
    else out.push({ sig: small ? 'small-being' : 'other-being', desc: (small ? 'a small being shaped like you' : 'another being shaped like you') + (other.body.asleep ? ', lying with eyes closed' : ''), dist: d, x: other.x, y: other.y, target: ['agent', other.aid], kind: 'agent', mobile: true });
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
  loneliness: ['a faint sense of something missing', 'an aching emptiness when you are alone', 'a desperate longing for another being'],
};
class Body {
  constructor() {
    Object.assign(this, { hunger: 0.25, thirst: 0.3, fatigue: 0.15, acute_pain: 0, temp: 37, health: 1, injury: 0, sickness: 0, toxin: 0, pathogen: 0, incubation: 0, wet: 0, asleep: false, alive: true, cause_of_death: null, insulation: 0, rate: 1 });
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
    this.hunger = clamp(this.hunger + (this.rate / 3200) * (cold ? 1.2 : 1) * (moving ? 1.15 : 1));
    this.thirst = clamp(this.thirst + (this.rate / 1800) * (hot ? 1.6 : 1) * (1 + this.sickness));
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
    if (this.sickness > 0.5) dmg += (this.sickness - 0.45) * 0.0005;
    if (this.injury > 0.7) dmg += (this.injury - 0.65) * 0.002;
    if (inWater && world.tile(x, y) === DEEP && this.fatigue > 0.85) dmg += 0.01;
    if (dmg === 0 && this.hunger < 0.6 && this.thirst < 0.6 && this.temp > 36 && this.temp < 38.5) this.health = clamp(this.health + 0.0005);
    this.health = clamp(this.health - dmg);
    if (this.fatigue >= 0.99 && !this.asleep) this.asleep = true;
    if (this.health <= 0) {
      this.alive = false;
      const c = [['thirst', this.thirst > 0.85], ['starvation', this.hunger > 0.9], ['cold', this.temp < 35], ['heat', this.temp > 39.5], ['sickness', this.sickness > 0.5], ['injury', this.injury > 0.7], ['drowning', inWater && this.fatigue > 0.85], ['injury', this.injury > 0.3 || this.acute_pain > 0.3]].find(t => t[1]);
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
    Object.assign(this, { trust_other: 0.5, attachment: 0, trust_voice: 0.5 });
  }
  bump(n, a) { this.v[n] = clamp(this.v[n] + a); }
  step(nearOther, otherAlive) {
    for (const k of EMOTIONS) { this.v[k] += (this.base[k] - this.v[k]) * 0.004; this.base[k] += (this.v[k] - this.base[k]) * 0.00004; }
    if (nearOther && otherAlive) { this.v.loneliness = clamp(this.v.loneliness - 0.004 * (0.5 + this.attachment)); this.attachment = clamp(this.attachment + 0.00003 * (0.5 + this.trust_other)); }
    else this.v.loneliness = clamp(this.v.loneliness + 0.0012 * (0.5 + this.attachment * 2));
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
    // innate drive, not knowledge: a pressing need narrows curiosity, except
    // the urge to mouth things, which grows (how infants find what is food)
    u += cur * nov * (a === 'mouth' ? 1 + 1.5 * restless : 1 / (1 + 3 * restless));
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
  constructor() { this.m = {}; this.seq = 1; this.logs = []; this.hist = []; this.lseq = 1; }
  add(aid, tick, kind, text, val = 0, sal = 0.1, tags = []) {
    const arr = this.m[aid] || (this.m[aid] = []); arr.push({ id: this.seq++, tick, kind, text, val: Math.round(val * 100) / 100, sal: Math.round(sal * 100) / 100, tags: [...new Set(tags)].slice(0, 8), lt: 0 });
    if (arr.length > 450) {
      // forget the faintest short-term memories first
      let wi = -1, ws = 9;
      for (let i = 0; i < arr.length - 50; i++) if (!arr[i].lt && arr[i].sal < ws) { ws = arr[i].sal; wi = i; }
      arr.splice(wi >= 0 ? wi : 0, 1);
    }
  }
  consolidate(aid, since, th = 0.35) {
    let n = 0; const arr = this.m[aid] || [];
    for (const r of arr) if (r.tick >= since && r.sal >= th && !r.lt) { r.lt = 1; n++; }
    this.m[aid] = arr.filter(r => r.lt || r.tick >= since - 2880 || r.sal >= 0.15);
    return n;
  }
  recall(aid, now, cues, limit = 6, excludeAfter = null) {
    const cs = new Set(cues), sc = [];
    for (const r of this.m[aid] || []) {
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
    else { this.logs.push(e); if (this.logs.length > 800) this.logs.shift(); }
    return e;
  }
}

/* ----------------------------------------------------------------- agent */
const VERB = { grab: 'grab', mouth: 'put your mouth to', strike: 'strike', touch: 'touch', enter: 'step into', sleep: 'lie down and close your eyes', explore: 'wander somewhere unfamiliar', flee: 'move away from', approach: 'go near' };
const BEINGS = new Set(['other-being', 'small-being']);
class Agent {
  constructor(aid, x, y, born = 0) {
    Object.assign(this, {
      aid, x, y, body: new Body(), emo: new Emotions(), learner: new Learner(), held: [], worn: null, places: {}, visited: new Set(), intent: null,
      move_cd: 0, stm: [], ingested: [], last_sick: 0, percepts: [], candidates: [],
      voice_log: [], huddle: 0, voc: {}, prime: null, bond: {}, parents: [], children: [], gen: 0, preg: null, last_birth: -1e9,
      sleep_key: 'sleep|near:open', first: [], sleep_start: null, sleep_disc: null, action_label: 'just came into being', born,
      wander_target: null, salient_flag: false, last_bite_day: -1, last_voc: -1e9, voice_follow: null, died: null, goal: null, avoids: [], voice_ingest: [], goalQueue: [],
    });
  }
  disc() { return this.body.discomfort(this.emo.v.loneliness); }
  age(tick) { return (tick - this.born) / DAY; }
  isYoung(tick) { return this.age(tick) < ADULT_AGE; }
  nameOf(sig, desc) { return desc; }
  remember(sim, kind, text, val = 0, sal = null, tags = []) {
    const ar = this.emo.v.fear + this.emo.v.happiness * 0.5 + this.emo.v.anger * 0.5;
    if (sal === null) sal = clamp(0.08 + Math.abs(val) * (0.6 + ar));
    this.stm.push({ tick: sim.world.tick, text }); if (this.stm.length > 14) this.stm.shift();
    sim.mem.add(this.aid, sim.world.tick, kind, text, val, sal, tags);
    if (sal > 0.35) this.salient_flag = true;
  }
  firstTime(sim, flag, text) { if (!this.first.includes(flag)) { this.first.push(flag); sim.milestone(flag, text, this.aid); } }
  step(sim) {
    const world = sim.world; if (!this.body.alive) return;
    const others = sim.others(this);
    this.percepts = perceive(world, this, others);
    this._updatePlaces(world);
    this.visited.add(Math.floor(this.x / 6) + ',' + Math.floor(this.y / 6));
    let nearOther = false, anyAlive = false;
    for (const o of others) {
      if (!o.body.alive) continue; anyAlive = true;
      if (cheb(o.x, o.y, this.x, this.y) <= 3) { nearOther = true; this.bond[o.aid] = clamp((this.bond[o.aid] || 0) + 0.0004); }
    }
    for (const k in this.bond) if (!sim.agent(k)) delete this.bond[k]; else this.bond[k] = Math.max(0, this.bond[k] - 0.00002);
    this.emo.step(nearOther, anyAlive);
    this.body.rate = this.age(world.tick) < 3 ? 0.6 : 1;
    const warmth = this._warmth(world), moving = !!(this.intent && this.intent.moving), inWater = WATER.has(world.tile(this.x, this.y));
    const death = this.body.step(world, this.x, this.y, warmth, moving, inWater);
    this._burningHeld(sim); this._appraise(sim); this._delayedCredit(sim);
    if (death) {
      this.remember(sim, 'death', 'Everything grows dim and distant...', -1, 1);
      sim.onDeath(this, death); return;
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
      this.voice_ingest = (this.voice_ingest || []).filter(t0 => tick - t0 < 700);
      if (this.voice_ingest.length) {
        this.emo.trust_voice = clamp(this.emo.trust_voice - 0.1); (this.voice_follow || (this.voice_follow = { helped: 0, misled: 0 })).misled++; this.voice_ingest = [];
        this.remember(sim, 'voice', 'I put in my mouth what the voice told me to, and now I am sick. I trust it less.', -0.6, 0.7, ['voice', 'sickness']);
      }
      this.emo.bump('fear', 0.1); this.emo.bump('sadness', 0.05); this.last_sick = s;
    } else if (s < this.last_sick) this.last_sick = s;
  }
  buildCandidates(sim) {
    const world = sim.world, d = this.disc(), urg = urgencyOf(d, this.emo.v.fear), cur = this.emo.v.curiosity, fear = this.emo.v.fear;
    const held = this.held.map(t => world.things.get(t)).filter(Boolean);
    const cands = [], agg = this.learner.aggregates();
    if (this.goal && world.tick > this.goal.until) sim.voiceOutcome(this, this.goal, null, null);
    if (this.avoids && this.avoids.length) this.avoids = this.avoids.filter(av => world.tick < av.until);
    const g = this.goal, avs = this.avoids || [];
    const restless = Math.max(0, Math.max(d.hunger, d.thirst, d.cold, d.sickness, d.loneliness * 0.6) - 0.3);
    const add = (act, key, desc, o = {}) => {
      let [u, n] = this.learner.utility(key, urg, cur, fear, agg, restless);
      const dist = o.dist || 0; u += (o.extra || 0) - dist * 0.012;
      const pr = this.prime;
      if (pr && world.tick < pr.until) {
        const kt = normRef(keyTarget(splitKey(key)[1]));
        if (kt === pr.ref && !['strike', 'flee'].includes(act) && !pr.threat) u += pr.w;
        if (pr.threat && act === 'flee' && kt === pr.ref) u += pr.w * 1.5;
      }
      if (g && g.pats.length && keyMatches(key, g.pats)) {
        let b = g.w;
        if (g.site && act === 'set_down') b = cheb(this.x, this.y, g.site[0], g.site[1]) === 0 ? g.w * 1.3 : -0.3;
        if (g.site && act === 'grab' && (held.length >= 2 || (o.target && o.target.x === g.site[0] && o.target.y === g.site[1]))) b = o.target && o.target.x === g.site[0] && o.target.y === g.site[1] ? -0.6 : 0;
        if (g.act === 'fire') b += (key.includes('long-brown-piece/dry') ? 0.4 * g.w : key.includes('/damp') ? -0.4 * g.w : 0) + (act === 'rub' && key.endsWith('>long-brown-piece/dry') ? 0.5 * g.w : 0);
        u += b;
      }
      if (avs.length) {
        const kt = normRef(keyTarget(splitKey(key)[1]));
        for (const av of avs) if (av.refs.includes(kt)) { if (act === 'flee') u += av.w * 1.5; else if (['mouth', 'grab', 'touch', 'enter', 'approach', 'give', 'return'].includes(act)) u -= av.w; }
      }
      cands.push({ act, key, desc, target: o.target || null, held: o.held || null, held2: o.held2 || null, dist, u, n, repeat: o.repeat || 1 });
    };
    const nearSig = this._nearSig(world);
    const groups = new Map();
    for (const p of this.percepts) { if (!groups.has(p.sig)) groups.set(p.sig, []); const g = groups.get(p.sig); if (g.length < 2) g.push(p); }
    const visible = [...groups.values()].slice(0, 16).flat();
    for (const p of visible) {
      const sig = p.sig, dist = p.dist, tgt = p.target, label = this.nameOf(sig, p.desc);
      if (sig === 'void') { const sv = this.learner.stats['enter|void']; if (!sv || sv.n < 2) add('enter', 'enter|void', `${VERB.enter} ${label}`, { target: p, dist }); continue; }
      if (tgt[0] === 'tile') {
        if (['moving-surface', 'still-surface', 'dark-surface'].includes(sig)) {
          add('mouth', `mouth|${sig}`, `${VERB.mouth} ${label}`, { target: p, dist });
          add('enter', `enter|${sig}`, `${VERB.enter} ${label}`, { target: p, dist });
          add('touch', `touch|${sig}`, `${VERB.touch} ${label}`, { target: p, dist });
        } else if (sig === 'ground-blades') {
          add('grab', `grab|${sig}`, `pull at ${label}`, { target: p, dist });
          add('mouth', `mouth|${sig}`, `${VERB.mouth} ${label}`, { target: p, dist });
        } else if (sig === 'hollow') add('enter', `enter|${sig}`, `${VERB.enter} ${label}`, { target: p, dist });
        else if (sig === 'shelter' || sig === 'pile') {
          if (sig === 'shelter') add('enter', `enter|${sig}`, `crawl under ${label}`, { target: p, dist });
          for (const h of held) { const [hs, hd] = describeThing(h); add('set_down', `set_down|${hs}@${sig}`, `put ${hd} onto ${label}`, { target: p, held: h.id, dist }); }
        }
        continue;
      }
      if (tgt[0] === 'agent') {
        if (BEINGS.has(sig)) {
          const o = sim.agent(tgt[1]), bd = this.bond[tgt[1]] || 0, young = this.isYoung(world.tick);
          const parent = young && this.parents.includes(tgt[1]), mine = this.children.includes(tgt[1]);
          const begs = o && o.begging && world.tick - o.begging < 120 ? 1 : 0;
          add('touch', `touch|${sig}`, `${VERB.touch} ${label}`, { target: p, dist, extra: 0.25 * (this.emo.attachment + bd) });
          add('approach', `approach|${sig}`, `${VERB.approach} ${label}`, { target: p, dist, extra: dist > 2 ? 0.6 * this.emo.v.loneliness * (0.4 + this.emo.trust_other) + 0.5 * bd + (parent ? 0.9 * (1 - this.age(world.tick) / ADULT_AGE) : 0) : -1 });
          add('strike', `strike|${sig}`, `${VERB.strike} ${label}`, { target: p, dist, extra: 0.5 * this.emo.v.anger - 0.3 * this.emo.attachment - bd - (mine ? 2 : 0) - 0.2 });
          for (const h of held) { const [hs, hd] = describeThing(h); if (ITEMS[h.kind] && ITEMS[h.kind].nutrition || h.kind === 'fruit') add('give', `give|${hs}`, `hold out ${this.nameOf(hs, hd)} to ${label}`, { target: p, held: h.id, dist, extra: 0.2 * this.emo.attachment + 0.4 * bd + (mine ? 0.5 : 0) + begs * (0.3 + bd) }); }
        } else add('touch', `touch|${sig}`, `${VERB.touch} ${label}`, { target: p, dist });
        continue;
      }
      if (p.mobile) {
        add('strike', `strike|${sig}`, `${VERB.strike} ${label}`, { target: p, dist, repeat: 3 });
        add('grab', `grab|${sig}`, `${VERB.grab} ${label}`, { target: p, dist });
        const harm = this._harmAssoc(sig);
        if ((harm > 0.02 || avs.some(av => av.refs.includes(normRef(sig)))) && dist <= 6) add('flee', `flee|${sig}`, `${VERB.flee} ${label}`, { target: p, dist: 0, extra: harm * (1 + 3 * fear) });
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
    // a body that is not tired cannot fall asleep, however good sleeping here once felt
    const drowsy = this.body.fatigue > 0.45 || (world.daylight < 0.2 && this.body.fatigue > 0.25);
    if (drowsy) add('sleep', `sleep|${nearSig}`, VERB.sleep, { extra: (this.body.fatigue - 0.5) * 0.6 });
    add('call', 'call|open', 'cry out loudly', { extra: 0.9 * this.emo.v.loneliness - 0.25 + (this.isYoung(world.tick) ? 0.3 * Math.max(d.hunger, d.thirst) : 0) });
    const unexplored = 1 - Math.min(1, this.visited.size / 100);
    add('explore', 'explore|open', VERB.explore, { extra: 0.15 + cur * 0.25 * unexplored + 0.1 * this.emo.v.sadness - 0.2 * fear });
    const lh = this.lastHeard;
    if (lh && world.tick - lh.tick < 240 && !this.percepts.some(p => p.target && p.target[1] === lh.aid)) {
      const dist = cheb(lh.x, lh.y, this.x, this.y), bd = this.bond[lh.aid] || 0, kid = this.isYoung(world.tick) && this.parents.includes(lh.aid);
      // innate: turn toward the calls of one's own kind
      if (dist > 2) cands.push({ act: 'return', key: 'approach|other-being', desc: 'go toward where a sound came from', target: { x: lh.x, y: lh.y, sig: 'sound-source' }, held: null, held2: null, dist, u: 0.05 + 0.7 * this.emo.v.loneliness + 0.5 * bd + (kid ? 0.6 : 0) - dist * 0.006, n: 0, repeat: 1 });
    }
    const seenNow = new Set(this.percepts.map(p => p.sig));
    for (const sig in this.places) {
      const locs = this.places[sig]; if (seenNow.has(sig) || !locs.length) continue;
      let bk = null, bu = 0.05;
      for (const k in this.learner.stats) if (k.endsWith('|' + sig) || k.endsWith('>' + sig) || (drowsy && k.endsWith(':' + sig))) { const [u] = this.learner.utility(k, urg, 0, fear); if (u > bu) { bk = k; bu = u; } }
      if (bk) {
        const loc = locs.reduce((m, e) => Math.abs(e[0] - this.x) + Math.abs(e[1] - this.y) < Math.abs(m[0] - this.x) + Math.abs(m[1] - this.y) ? e : m);
        const dist = cheb(loc[0], loc[1], this.x, this.y);
        const pr = this.prime, pb = pr && !pr.threat && world.tick < pr.until && normRef(sig) === pr.ref ? pr.w : 0;
        cands.push({ act: 'return', key: bk, desc: `go back toward where you once found ${sig.replace(/-/g, ' ')}`, target: { x: loc[0], y: loc[1], sig }, held: null, held2: null, dist, u: bu * 0.9 - dist * 0.005 + pb, n: 0, repeat: 1 });
      }
    }
    if (g) {
      let dest = null, why = '';
      const carrying = held.some(h => g.refs && g.refs.includes(normRef(describeThing(h)[0])));
      if (g.follow) { const o = sim.agent(g.follow); if (o && o.body.alive && cheb(o.x, o.y, this.x, this.y) > 1) { dest = { target: ['agent', o.aid], x: o.x, y: o.y, sig: 'voice-goal', kind: 'follow' }; why = 'go to ' + o.aid + ', as the voice asked'; } }
      else if (g.site && carrying && cheb(this.x, this.y, g.site[0], g.site[1]) > 0) { dest = { x: g.site[0], y: g.site[1], sig: 'voice-goal', kind: 'site' }; why = 'carry it to the spot the voice showed'; }
      else if (g.loc && !(g.refs && this.percepts.some(p => g.refs.includes(normRef(p.sig)) && p.dist <= 4))) { dest = { x: g.loc[0], y: g.loc[1], sig: 'voice-goal', kind: 'loc' }; why = 'go where the voice showed me' + (g.en ? ' (' + g.en + ')' : ''); }
      if (dest) { const dist = cheb(dest.x, dest.y, this.x, this.y); cands.push({ act: 'return', key: 'voice|goal', desc: why, target: dest, held: null, held2: null, dist, u: g.w + 0.25, n: 0, repeat: 1 }); }
    }
    return cands;
  }
  _nearSig(world) {
    if (world.builtCover(this.x, this.y) >= 0.5) return 'near:shelter';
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
    if (t.target && t.target[0] === 'agent') { const o = sim.agent(t.target[1]); return o ? [o.x, o.y] : null; }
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
    let reach = (act === 'enter' || act === 'return') ? 0 : 1; if (act === 'approach' || (c.key === 'voice|goal' && c.target.kind !== 'site')) reach = 1;
    if (dist > reach) { c.moving = true; if (!this._stepToward(sim, xy[0], xy[1])) { c.stuck = (c.stuck || 0) + 1; if (c.stuck > 6) this.intent = null; } return; }
    c.moving = false;
    if (act === 'return') {
      // arrived: if the thing is no longer here, forget this place for it
      const tg = c.target, l = this.places[tg.sig];
      if (l && !this.percepts.some(p => p.sig === tg.sig && cheb(p.x, p.y, tg.x, tg.y) <= 2)) { const i = l.findIndex(e => e[0] === tg.x && e[1] === tg.y); if (i >= 0) l.splice(i, 1); }
    }
    if (c.key === 'voice|goal' && this.goal) {
      const gk = c.target.kind;
      if (gk === 'loc') { this.goal.loc = null; if (!this.goal.pats.length) sim.voiceOutcome(this, this.goal, {}, { desc: 'go there', arrived: true }); }
    }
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
    // involuntary vocal reactions: the sound chosen is whatever this being links to the thing, or a new one
    let relief = 0; for (const ch in eff) if (eff[ch] < 0) relief -= eff[ch];
    if (relief > 0.12 || (novel && first)) { if (world.rng.random() < 0.45) sim.vocalize(this, tgt, 'excited'); }
    else if ((eff.pain || 0) > 0.1 || (eff.sickness || 0) > 0.1) sim.vocalize(this, tgt, 'alarm');
    if (this.prime && tgt === this.prime.ref) sim.primeOutcome(this, eff);
    if (this.goal && keyMatches(key, this.goal.pats) && (first || last)) { if (c.act === 'mouth') this.voice_ingest.push(world.tick); sim.voiceOutcome(this, this.goal, eff, c, res); }
    sim.observeAction(this, c, eff, note, novel);
  }
  _apply(sim, c) {
    const world = sim.world, act = c.act, b = this.body, r = world.rng;
    const h = c.held ? world.things.get(c.held) : null, h2 = c.held2 ? world.things.get(c.held2) : null, t = c.target;
    let tgt = null, tileXY = null, agentT = null;
    if (t && t.target) {
      if (t.target[0] === 'thing') { tgt = world.things.get(t.target[1]); if (!tgt) return null; }
      else if (t.target[0] === 'tile') tileXY = [t.target[1], t.target[2]];
      else if (t.target[0] === 'agent') { agentT = sim.agent(t.target[1]); if (!agentT) return null; }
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
          if (p.berries > 0 && freeHand()) { p.berries--; this._harvest(sim, tgt); makeInHand(k === 'bush_red' ? 'berry_red' : 'berry_purple'); res.note = 'A small sphere came away in my hand.'; res.novel = 'sphere'; }
          else res.note = 'Leaves rustled; nothing came away.';
        } else if (k === 'tree') {
          if ((p.fruit || 0) > 0 && r.random() < 0.5 && freeHand()) { p.fruit--; this._harvest(sim, tgt); makeInHand('fruit'); res.note = 'I shook it and an orb came loose into my hand.'; res.novel = 'orb'; }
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
          if (p.berries > 0) { p.berries--; this._harvest(sim, food); this._ingest(sim, c.key, ITEMS[k === 'bush_red' ? 'berry_red' : 'berry_purple']); res.note = 'I bit a sphere straight from the tangle; juice burst in my mouth.'; }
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
        this.firstTime(sim, 'fire_by_friction', `${this.aid} produced fire by friction.`);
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
      else if (tileXY) dest = tileXY;
      const before = world.builtCover(dest[0], dest[1]);
      world.moveThing(h, dest[0], dest[1]); res.note = 'I set it down.';
      this._noteDrop(sim, h, c.key, dest);
      const after = world.builtCover(dest[0], dest[1]);
      if (after >= 0.5 && before < 0.5) { res.note = 'The pieces leaned together and left a still, dim space underneath.'; res.novel = 'shelter'; this.firstTime(sim, 'first_shelter', `${this.aid} leaned enough pieces together to make a shelter.`); }
      if (h.p.burning) {
        const fl = world.at(...dest).filter(x => x.p.flammability && x !== h);
        if (fl.length || [GRASS, FOREST].includes(world.tile(...dest))) {
          world.ignite(dest[0], dest[1], 40, 'carried'); res.note = 'I set the burning thing down, and the brightness spread to what lay there.'; res.novel = 'flicker';
          this.firstTime(sim, 'fire_transfer', `${this.aid} spread fire with a carried flame.`);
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
        this.firstTime(sim, 'composite', `${this.aid} bound two objects into one.`);
      }
    } else if (act === 'give') {
      const o = agentT;
      if (!h || !o || o.held.length >= 2 || !o.body.alive) res.note = 'The other being did not take it.';
      else {
        this._release(world, h); world._gDel(h.id, h.x, h.y); h.held_by = o.aid; o.held.push(h.id); o.receivedGift(sim, this, h);
        res.note = 'The other being took it from me.'; this.firstTime(sim, 'gift', `${this.aid} gave something to ${o.aid}.`);
      }
    } else if (act === 'enter') {
      if (tileXY && !world.inside(...tileXY)) {
        res.note = 'An invisible nothing stopped me. I cannot go further; everything simply ends.'; res.novel = 'edge';
        this.emo.bump('curiosity', 0.1); this.emo.bump('fear', 0.05); this.firstTime(sim, 'edge', `${this.aid} reached the edge of the world.`);
      } else if (tileXY) {
        res.note = { R: 'Cold moving wetness pulled at my legs.', S: 'Cold still wetness rose around my legs.', D: 'I sank into deep cold wetness and had to thrash to stay up.', c: 'Hard grey walls closed in around me; the wind fell silent.' }[world.tile(...tileXY)] || 'I stepped in.';
      }
    } else if (act === 'rest') this._restTick(sim, c);
    else if (act === 'sleep') {
      b.asleep = true; this.sleep_start = world.tick; this.sleep_disc = this.disc(); this.sleep_key = c.key; this.action_label = 'sleeping';
      const bc0 = world.builtCover(this.x, this.y);
      for (const id of [...this.held]) { const th = world.things.get(id); if (!th || th.p.burning) continue; this._release(world, th); th.p.placed = true; const [hs] = describeThing(th); this._noteDrop(sim, th, `set_down|${hs}`, [this.x, this.y]); }
      if (bc0 < 0.5 && world.builtCover(this.x, this.y) >= 0.5) this.firstTime(sim, 'first_shelter', `Things ${this.aid} let fall where it sleeps now lean together into a shelter.`);
      this.remember(sim, 'action', 'I lay down and closed my eyes; the world went away.', 0); return null;
    } else if (act === 'call') {
      // a deliberate cry: what it is about is the strongest thing felt right now
      const d = this.disc(); let ch = 'loneliness', v = 0;
      for (const k of ['hunger', 'thirst', 'cold', 'pain', 'loneliness']) if (d[k] > v) { v = d[k]; ch = k; }
      if (this.emo.v.fear > v) ch = 'fear';
      if (ch === 'hunger' || ch === 'thirst') this.begging = world.tick;
      const n = sim.vocalize(this, 'feel:' + ch, 'cry');
      res.note = n ? 'I cried out; someone could hear me.' : 'I cried out; the sound rang around me and nobody answered.';
    }
    return res;
  }
  _harvest(sim, plant) {
    const by = plant.p.sown_by; if (!by) return;
    if (by === this.aid) {
      // it gathers where it once left food: a faint link back to leaving food on the ground
      for (const k of ['set_down|red-sphere', 'set_down|orb', 'set_down|purple-sphere']) if (this.learner.stats[k]) this.learner.delayed(k, 'hunger', -0.03);
      this.firstTime(sim, 'first_harvest', `${this.aid} ate from a plant that grew where it had left food.`);
    } else sim.milestone('harvest_other', `${this.aid} ate from a plant that grew from food ${by} had left.`, this.aid);
  }
  _noteDrop(sim, h, key, dest) {
    const tick = sim.world.tick;
    if (h.kind === 'berry_red' || h.kind === 'berry_purple' || h.kind === 'fruit') { h.p.dropped_by = this.aid; h.p.drop_key = key; }
    this.built = (this.built || []).filter(e => tick - e[0] < 4 * DAY).concat([[tick, key, dest[0], dest[1]]]).slice(-30);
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
    const urge = (b.thirst > 0.8 && world.rng.random() < 0.03) || (b.hunger > 0.85 && world.rng.random() < 0.03);
    let wake = b.fatigue < 0.06 || b.acute_pain > 0.3 || (b.temp < 35.6 && world.rng.random() < 0.02) || urge;
    if (world.tick - (this.sleep_start ?? world.tick) > 1200) wake = true;
    if (!wake) return;
    b.asleep = false;
    if (urge) b.fatigue = Math.min(b.fatigue, 0.8); // a desperate need drives the body up, however tired
    if (this.sleep_disc) {
      const d1 = this.disc(), eff = {};
      for (const ch of ['fatigue', 'cold', 'heat', 'wet', 'pain']) if (Math.abs(d1[ch] - this.sleep_disc[ch]) > 1e-3) eff[ch] = r4(d1[ch] - this.sleep_disc[ch]);
      this.learner.update(this.sleep_key || 'sleep|near:open', eff, { tick: world.tick });
      const felt = effectWords(eff);
      this.remember(sim, 'action', 'I opened my eyes again after the stillness.' + (felt.length ? ' ' + felt.join(', ').replace(/^./, c => c.toUpperCase()) + '.' : ''), -Object.values(eff).reduce((a, b) => a + b, 0), null, ['sleep'].concat(Object.keys(eff)));
      sim.mem.consolidate(this.aid, (this.sleep_start || world.tick) - DAY);
      const bc = world.builtCover(this.x, this.y);
      if (bc >= 0.3) {
        const mine = (this.built || []).filter(e => Math.abs(e[2] - this.x) <= 1 && Math.abs(e[3] - this.y) <= 1);
        // a faint link from waking sheltered back to the setting-down that made it
        for (const e of mine) { this.learner.delayed(e[1], 'cold', -0.06 * bc); this.learner.delayed(e[1], 'wet', -0.04 * bc); }
        if (mine.length) this.remember(sim, 'sensation', 'I woke beneath the pieces I had put down; the wind and wet had not reached me.', 0.4, 0.5, ['shelter']);
        if (bc >= 0.5) this.firstTime(sim, 'slept_shelter', `${this.aid} slept under a built shelter.`);
      }
    }
    this.sleep_disc = null; this.intent = null;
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
        if (killed) { out.novel = 'kill'; this.firstTime(sim, 'first_kill', `${this.aid} killed a ${k}.`); }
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
      this.firstTime(sim, 'knapping', `${this.aid} fractured a stone into a sharp flake.`);
      if (brittle.p.cores <= 0) { this._destroy(sim, brittle); out.note += ' The rest crumbled.'; }
    }
    if ((brittle || (tool && tool.kind === 'flint')) && hardT >= 0.85 && (p.hardness || 0) >= 0.85 && r.random() < 0.18) {
      out.note += ' Bright sparks leapt from the blow.'; out.novel = out.novel || 'spark';
      for (const th of world.at(this.x, this.y)) {
        const tp = th.p;
        if ((tp.flammability || 0) > 0.9 && (tp.dryness || 0) > 0.75 && th.held_by === null && r.random() < 0.35) {
          world.ignite(this.x, this.y, 30 + 100 * tp.flammability, 'spark'); out.note += ' The dry blades caught: a bright flicker sprang up!'; out.novel = 'flicker';
          this.firstTime(sim, 'fire_by_spark', `${this.aid} made fire from sparks.`); break;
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
        this.firstTime(sim, 'butchery', `${this.aid} cut flesh from a carcass with an edge.`);
        if (p.hide && r.random() < 0.4) { p.hide = 0; world.addItem('hide', this.x, this.y); }
      } else if (r.random() < 0.1) { world.addItem('bone', this.x, this.y); out.note += ' Something hard and pale broke loose.'; out.novel = 'bone'; }
    } else if (k === 'fire') {
      p.fuel -= 20; out.note += ' Glowing bits scattered.';
      if (tool && (tool.p.flammability || 0) > 0.3 && (tool.p.dryness || 0) > 0.4) {
        tool.p.burning = 80; out.note += ' The end of what I held caught and now burns.'; out.novel = 'torch';
        this.firstTime(sim, 'torch', `${this.aid} carried away a burning object.`);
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
    this.emo.bump('loneliness', -0.15); this.bond[by.aid] = clamp((this.bond[by.aid] || 0) + 0.02);
    if (this.emo.trust_other > 0.3) { this.emo.bump('happiness', 0.05); this.emo.attachment = clamp(this.emo.attachment + 0.01); } else this.emo.bump('fear', 0.05);
    if (this.body.asleep && sim.world.rng.random() < 0.5) this.body.asleep = false;
    this.remember(sim, 'social', `Another being (${by.aid}) ` + (rough ? 'gripped me.' : 'touched me gently.'), rough ? -0.05 : 0.2, null, ['other-being']);
  }
  feltStrike(sim, by, force) {
    this.body.hurt(0.15 + force * 0.4, 0.04 + force * 0.1); this.body.asleep = false;
    this.emo.bump('anger', 0.25); this.emo.bump('fear', 0.15); this.emo.trust_other = clamp(this.emo.trust_other - 0.15);
    this.bond[by.aid] = Math.max(0, (this.bond[by.aid] || 0) - 0.2);
    this.learner.update('touch|other-being', { pain: 0.1 }, { weight: 0.3, tick: sim.world.tick });
    this.remember(sim, 'social', `Another being (${by.aid}) struck me! Pain flared.`, -0.8, null, ['other-being', 'pain']);
    sim.history('violence', `${by.aid} struck ${this.aid}.`, by.aid); this.salient_flag = true;
    sim.vocalize(this, 'feel:pain', 'alarm');
  }
  receivedGift(sim, by, th) {
    const [sig, desc] = describeThing(th);
    this.emo.trust_other = clamp(this.emo.trust_other + 0.06); this.emo.attachment = clamp(this.emo.attachment + 0.03); this.emo.bump('happiness', 0.08);
    this.bond[by.aid] = clamp((this.bond[by.aid] || 0) + 0.05); by.bond[this.aid] = clamp((by.bond[this.aid] || 0) + 0.03);
    this.remember(sim, 'social', `Another being (${by.aid}) gave me ${desc}.`, 0.5, null, ['other-being', sig]);
  }
  toJSON() {
    const d = {};
    for (const k in this) if (!['percepts', 'candidates', 'visited', 'intent'].includes(k)) d[k] = this[k];
    d.visited = [...this.visited];
    return d;
  }
  static fromJSON(d) {
    const a = new Agent(d.aid, d.x, d.y, d.born);
    for (const k in d) if (!['body', 'emo', 'learner', 'visited'].includes(k)) a[k] = d[k];
    Object.assign(a.body, d.body); Object.assign(a.emo, d.emo); a.learner.stats = d.learner.stats || {};
    a.visited = new Set(d.visited || []);
    a.intent = null; a.percepts = []; a.candidates = [];
    return a;
  }
}

/* ------------------------------------------------------------- knowledge */
function knowledge(agent, limit = 12) {
  const out = [];
  for (const key in agent.learner.stats) {
    const s = agent.learner.stats[key], felt = effectWords(s.eff);
    if (s.n >= 1.5 && (felt.length || s.novel > 0.3)) out.push([s.n, key, felt, s]);
  }
  out.sort((a, b) => b[0] - a[0]);
  return out.slice(0, limit).map(([n, key, felt, s]) => {
    const [act, what] = splitKey(key), tgt = keyTarget(what), tool = what.includes('>') ? what.split('>')[0] : null;
    let res = felt.length ? felt.join(', ') : 'something new tends to appear'; if (s.novel > 0.3 && felt.length) res += '; something new tends to appear';
    return `- ${act.replace('_', ' ')} [${tgt.replace(/-/g, ' ')}]${tool ? ' using ' + tool.replace(/-/g, ' ') : ''}: ${res} (${Math.round(n)} experiences)`;
  });
}

/* ---------------------------------------------------------------- sounds
 * A being can produce syllables. It has no words at birth. When it needs a
 * sound for something it either uses the sound it most strongly links to
 * that thing, or makes up a new one. A listener links a heard sound to
 * whatever it can itself perceive at that moment (cross-situational
 * learning), so meanings converge only if they keep co-occurring.
 */
const SYLL = ['ka', 'mu', 'ti', 'ro', 'pe', 'su', 'na', 'lo', 'gi', 'ba', 'we', 'zu', 'ha', 'ne', 'do', 'ri'];
const normRef = sig => !sig ? sig : sig.startsWith('bound(') ? 'bound' : sig.split('/')[0];
function vocEntry(agent, sound, origin, tick) {
  let e = agent.voc[sound];
  if (!e) {
    e = agent.voc[sound] = { m: {}, said: 0, heard: 0, origin, first: tick };
    const ks = Object.keys(agent.voc);
    if (ks.length > 60) { // forget the faintest sound
      let wk = null, ws = 1e9;
      for (const k of ks) { if (k === sound) continue; let t = 0; for (const r in agent.voc[k].m) t += agent.voc[k].m[r]; if (t < ws) { ws = t; wk = k; } }
      if (wk) delete agent.voc[wk];
    }
  }
  return e;
}
function soundMeaning(agent, sound) {
  const e = agent.voc[sound]; if (!e) return null;
  let tot = 0, best = null, bw = 0;
  for (const r in e.m) { tot += e.m[r]; if (e.m[r] > bw) { bw = e.m[r]; best = r; } }
  return best ? { ref: best, conf: bw / tot, strength: bw } : null;
}
function wordFor(agent, ref, min = 0.4) {
  let best = null, bs = 0;
  for (const s in agent.voc) {
    const e = agent.voc[s], w = e.m[ref] || 0; if (w <= 0) continue;
    let tot = 0; for (const r in e.m) tot += e.m[r];
    const sc = w * w / tot; if (sc > bs) { bs = sc; best = s; }
  }
  return bs >= min ? best : null;
}
function inventSound(rng, agent) {
  for (let i = 0; i < 20; i++) { const s = rng.choice(SYLL) + (rng.random() < 0.6 ? rng.choice(SYLL) : ''); if (!agent.voc[s]) return s; }
  return rng.choice(SYLL) + rng.choice(SYLL) + rng.choice(SYLL);
}

/* ------------------------------------------------------------ translator
 * The translator belongs to the observer, not to the beings. Its English
 * glossary maps perceived appearances to English words. To read a being it
 * looks only at that being's own learned associations; to speak to a being
 * it swaps English words for the being's own sounds where they exist.
 */
const GLOSS = {
  'moving-surface': ['water (flowing)', 'water', 'river', 'stream', 'drink'], 'still-surface': ['water (still)', 'water', 'lake', 'pond', 'drink'], 'dark-surface': ['deep water', 'deep', 'water', 'lake'],
  'ground-blades': ['grass', 'grass'], 'hollow': ['cave', 'cave', 'shelter', 'hole'], 'void': ['edge of the world', 'edge'], 'black-ground': ['burnt ground', 'ash', 'burnt'],
  'tangle+red-spheres': ['red-berry bush', 'bush', 'berries', 'red berries', 'food'], 'tangle+purple-spheres': ['purple-berry bush', 'purple berries', 'bush'], 'tangle': ['bare bush', 'bush'],
  'red-sphere': ['red berry', 'berry', 'berries', 'red berry', 'food'], 'purple-sphere': ['purple berry', 'purple berry', 'purple berries'],
  'column+orbs': ['fruit tree', 'tree', 'fruit tree'], 'column': ['tree', 'tree', 'trees', 'wood'], 'black-column': ['burnt tree', 'burnt tree'], 'orb': ['fruit', 'fruit', 'apple', 'food'],
  'flicker': ['fire', 'fire', 'flame', 'flames', 'warm', 'warmth', 'heat'], 'grey-powder': ['ash', 'ash'], 'great-mass': ['boulder', 'boulder'],
  'grey-creature': ['wolf', 'wolf', 'wolves', 'predator'], 'small-darting-creature': ['rabbit', 'rabbit', 'bunny'], 'tall-creature': ['deer', 'deer'], 'silver-flicker': ['fish (live)', 'fish'],
  'still-small-darting-creature': ['dead rabbit', 'dead rabbit'], 'still-tall-creature': ['dead deer', 'dead deer'], 'still-grey-creature': ['dead wolf', 'dead wolf'], 'still-silver-flicker': ['dead fish', 'dead fish'],
  'long-brown-piece': ['stick', 'stick', 'branch', 'wood'], 'grey-lump': ['stone', 'stone', 'rock'], 'glassy-lump': ['flint', 'flint'], 'glassy-shard': ['sharp flake', 'blade', 'knife', 'sharp'],
  'blades': ['handful of grass', 'grass'], 'brown-cap': ['brown mushroom', 'mushroom'], 'pale-cap': ['pale mushroom', 'pale mushroom'],
  'red-mass': ['raw meat', 'meat'], 'browned-mass': ['cooked meat', 'cooked', 'cooked meat'], 'charred-mass': ['burnt food', 'burnt food'], 'foul-mass': ['rotten food', 'rotten'], 'silver-body': ['fish', 'fish'],
  'shelter': ['shelter (built)', 'shelter', 'hut', 'home', 'house'], 'pile': ['pile of things', 'pile', 'heap'],
  'pale-piece': ['bone', 'bone'], 'furred-sheet': ['hide', 'hide', 'fur', 'skin'], 'bound': ['tool', 'tool'],
  'other-being': ['another being', 'friend', 'partner', 'mate', 'other', 'others', 'together'], 'small-being': ['child', 'child', 'baby', 'kid', 'children'], 'still-other-being': ['dead being', 'dead', 'body'],
  'feel:hunger': ['hunger', 'hungry', 'hunger', 'eat'], 'feel:thirst': ['thirst', 'thirsty', 'thirst'], 'feel:pain': ['pain / danger', 'pain', 'hurt', 'danger', 'bad', 'no', 'stop'],
  'feel:fear': ['fear / run', 'fear', 'afraid', 'scared', 'run', 'flee'], 'feel:cold': ['cold', 'cold'], 'feel:fatigue': ['tiredness', 'tired', 'sleep', 'rest'],
  'feel:sickness': ['sickness', 'sick', 'poison', 'poisonous'], 'feel:loneliness': ['loneliness / come here', 'lonely', 'alone', 'come', 'here', 'help'],
};
const EN2REF = {};
for (const ref in GLOSS) for (const w of GLOSS[ref].slice(1)) (EN2REF[w] || (EN2REF[w] = [])).push(ref);
const STOP = new Set("a an the is are am be to of and or you your yours i me my mine we us our it its it's this that these those there here's go get find look at in on for with please will can can't do does did don't have has was were just some very so but if then they them their he she him her what where when why how who which not".split(' '));
const glossRef = ref => GLOSS[ref] ? GLOSS[ref][0] : (ref || '').replace(/^feel:/, 'feeling ').replace(/-/g, ' ').replace(/\+/g, ' with ');
function glossSound(agent, sound) {
  const m = soundMeaning(agent, sound);
  if (!m || m.strength < 0.8) return { sound, text: 'no settled meaning yet', conf: 0, ref: null };
  return { sound, text: glossRef(m.ref), conf: m.conf, ref: m.ref };
}
function translateIn(agent, text) {
  const toks = (String(text).toLowerCase().match(/[a-z']+/g) || []).slice(0, 40), parts = [];
  for (let i = 0; i < toks.length; i++) {
    let en = toks[i], refs = null;
    if (i + 1 < toks.length && EN2REF[en + ' ' + toks[i + 1]]) { en = en + ' ' + toks[i + 1]; refs = EN2REF[en]; i++; }
    else if (STOP.has(en)) { parts.push({ en, skip: true }); continue; }
    else refs = EN2REF[en] || (en.endsWith('s') ? EN2REF[en.slice(0, -1)] : null);
    if (!refs) { parts.push({ en, ref: null, sound: agent.voc[en] ? en : null }); continue; }
    let pick = refs[0], snd = null;
    for (const r of refs) { const s = wordFor(agent, r); if (s) { pick = r; snd = s; break; } }
    parts.push({ en, ref: pick, sound: snd });
  }
  const heard = parts.filter(p => !p.skip).map(p => p.sound || p.en.split(' ').pop());
  return { parts, heard };
}
const ACT_EN = { mouth: 'putting in the mouth', grab: 'grabbing', strike: 'hitting', touch: 'touching', enter: 'stepping into', rub: 'rubbing', set_down: 'putting down', drape: 'wearing', combine: 'binding', give: 'giving', sleep: 'sleeping', rest: 'resting', approach: 'going near', flee: 'running from', call: 'crying out', explore: 'wandering' };
const FEEL_EN = { hunger: 'hungry', thirst: 'thirsty', fatigue: 'tired', pain: 'in pain', cold: 'cold', heat: 'too hot', sickness: 'sick', wet: 'wet', loneliness: 'lonely' };
const CH_EN = { hunger: ['hunger goes away', 'makes me hungrier'], thirst: ['thirst goes away', 'makes me thirstier'], fatigue: ['I feel rested', 'tires me'], pain: ['pain eases', 'it hurts'], cold: ['I get warmer', 'I get colder'], heat: ['I cool down', 'I get hotter'], sickness: ['sickness eases', 'makes me sick'], wet: ['I dry off', 'I get wet'], loneliness: ['I feel less alone', 'I feel more alone'] };
function readMind(sim, agent) {
  const tick = sim.world.tick, d = agent.disc(), e = agent.emo.v;
  const feels = Object.keys(FEEL_EN).filter(k => d[k] > 0.35).sort((a, b) => d[b] - d[a]).map(k => (d[k] > 0.75 ? 'very ' : '') + FEEL_EN[k]);
  const emotions = Object.keys(e).filter(k => e[k] > 0.3).sort((a, b) => e[b] - e[a]).map(k => (e[k] > 0.65 ? 'strong ' : '') + k);
  const knows = [];
  const rows = Object.entries(agent.learner.stats).filter(([, s]) => s.n >= 1.5).sort((a, b) => b[1].n - a[1].n);
  for (const [key, s] of rows) {
    const [act, what] = splitKey(key), tgt = keyTarget(what), tool = what.includes('>') ? what.split('>')[0] : null;
    if (act === 'explore' || tgt.startsWith('near:')) continue;
    const fx = Object.entries(s.eff).filter(([ch, v]) => Math.abs(v) >= 0.02 && CH_EN[ch]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 2).map(([ch, v]) => CH_EN[ch][v < 0 ? 0 : 1]);
    if (s.delayed && s.delayed.sickness / Math.max(1, s.own) > 0.02 && !fx.includes('makes me sick')) fx.push('later makes me sick');
    if (!fx.length && s.novel < 0.3) continue;
    const onto = what.includes('@') ? ' onto ' + glossRef(what.split('@')[1]) : '';
    knows.push({ text: `${ACT_EN[act] || act} ${glossRef(normRef(tgt))}${tool ? ' with ' + glossRef(normRef(tool)) : ''}${onto}: ${fx.length ? fx.join(', ') : 'something new happens'}`, n: Math.round(s.n), watched: s.seen > s.own });
    if (knows.length >= 14) break;
  }
  const words = Object.keys(agent.voc).map(snd => { const g = glossSound(agent, snd), v = agent.voc[snd]; return { sound: snd, means: g.text, ref: g.ref, conf: Math.round(g.conf * 100), uses: v.said + v.heard, origin: v.origin }; })
    .filter(w => w.ref).sort((a, b) => b.conf * Math.log(2 + b.uses) - a.conf * Math.log(2 + a.uses)).slice(0, 24);
  const vf = agent.voice_follow || { helped: 0, misled: 0 };
  const bonds = Object.entries(agent.bond).filter(([, v]) => v > 0.05).sort((a, b) => b[1] - a[1]).map(([aid, v]) => ({ aid, strength: Math.round(v * 100), kin: agent.parents.includes(aid) ? 'parent' : agent.children.includes(aid) ? 'child' : '' }));
  return {
    id: agent.aid, alive: agent.body.alive, age: Math.floor(agent.age(tick)), gen: agent.gen, young: agent.isYoung(tick),
    doing: agent.action_label, feels, emotions, knows, words,
    voice: { trust: Math.round(agent.emo.trust_voice * 100), heard: agent.voice_log.length, helped: vf.helped, misled: vf.misled },
    bonds, recent: sim.mem.m[agent.aid] ? sim.mem.m[agent.aid].slice(-6).map(r => r.text) : [],
  };
}

/* ------------------------------------------- universal translator: your words to their minds
 * The translator understands English and knows the world. It turns what you
 * say into something a being can take in directly: an intention to do
 * something, a picture of the thing and the direction it lies, or a warning.
 * The being decides whether to act on it (trust), and whatever then happens
 * is learned from its own body, exactly like anything else it does.
 */
const OBJ = {}; // English word -> appearance refs (things only, no feelings)
for (const ref in GLOSS) if (!ref.startsWith('feel:')) for (const w of GLOSS[ref].slice(1).concat([GLOSS[ref][0]])) (OBJ[w] || (OBJ[w] = [])).includes(ref) || OBJ[w].push(ref);
Object.assign(OBJ, {
  food: ['tangle+red-spheres', 'red-sphere', 'orb', 'column+orbs'], berry: ['tangle+red-spheres', 'red-sphere'], berries: ['tangle+red-spheres', 'red-sphere'], 'red berries': ['tangle+red-spheres', 'red-sphere'], 'red berry': ['tangle+red-spheres', 'red-sphere'],
  'purple berries': ['tangle+purple-spheres', 'purple-sphere'], 'purple berry': ['tangle+purple-spheres', 'purple-sphere'], fruit: ['orb', 'column+orbs'], apple: ['orb', 'column+orbs'], apples: ['orb', 'column+orbs'],
  water: ['moving-surface', 'still-surface'], river: ['moving-surface'], stream: ['moving-surface'], lake: ['still-surface', 'dark-surface'], pond: ['still-surface'],
  stick: ['long-brown-piece'], sticks: ['long-brown-piece'], branch: ['long-brown-piece'], branches: ['long-brown-piece'], wood: ['long-brown-piece'], log: ['long-brown-piece'],
  rock: ['grey-lump'], rocks: ['grey-lump'], stone: ['grey-lump'], stones: ['grey-lump'], flint: ['glassy-lump'], meat: ['red-mass', 'browned-mass'], fish: ['silver-flicker', 'silver-body'],
  wolf: ['grey-creature'], wolves: ['grey-creature'], rabbit: ['small-darting-creature'], rabbits: ['small-darting-creature'], deer: ['tall-creature'], mushroom: ['brown-cap', 'pale-cap'], mushrooms: ['brown-cap', 'pale-cap'],
  fire: ['flicker'], cave: ['hollow'], shelter: ['shelter', 'hollow'], hut: ['shelter'], home: ['shelter'], house: ['shelter'], grass: ['ground-blades', 'blades'], hide: ['furred-sheet'], fur: ['furred-sheet'], bone: ['pale-piece'],
  tree: ['column+orbs', 'column'], trees: ['column+orbs', 'column'], baby: ['small-being'], child: ['small-being'], children: ['small-being'], friend: ['other-being'], others: ['other-being'], mate: ['other-being'],
});
for (const k of ['eat', 'drink', 'hunger', 'thirst', 'danger', 'bad', 'no', 'stop', 'run', 'come', 'here', 'help', 'sleep', 'rest', 'warm', 'warmth', 'heat', 'together', 'other', 'edge', 'deep', 'cooked', 'sharp', 'blade', 'knife', 'body', 'dead']) delete OBJ[k];
const VERBS = [
  ['avoid', /^(avoid|don'?t|dont|never|stay away|keep away|beware)$/], ['drink', /^(drink|drinks|drinking|sip)$/], ['eat', /^(eat|eats|eating|taste|bite|chew|consume)$/],
  ['build', /^(build|built|make a shelter|construct|stack|pile)$/], ['plant', /^(plant|plants|planting|sow|seed|seeds|grow)$/], ['fire', /^(light|ignite|spark|kindle)$/],
  ['cook', /^(cook|cooks|cooking|roast|burn)$/], ['grab', /^(grab|take|pick|get|collect|gather|carry|hold|bring|fetch)$/], ['hit', /^(hit|strike|kill|hunt|attack|smash|knock)$/],
  ['rub', /^(rub|scrape|drill|twist)$/], ['put', /^(put|drop|place|set|leave|lay)$/], ['sleep', /^(sleep|rest|nap|lie)$/], ['flee', /^(run|flee|escape|hide)$/],
  ['give', /^(give|share|feed|offer)$/], ['wear', /^(wear|cover|wrap)$/], ['explore', /^(explore|wander|search|roam)$/], ['follow', /^(follow|join|find|meet|stay)$/], ['go', /^(go|walk|move|head|travel|come|swim|climb)$/],
];
const DIRS = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0], northeast: [1, -1], northwest: [-1, -1], southeast: [1, 1], southwest: [-1, 1], up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const ACT_DESC = { drink: 'drink', eat: 'eat', build: 'build a shelter by leaning sticks together in one spot', plant: 'leave berries or fruit on open ground so they take root', fire: 'make fire by rubbing a dry stick hard against wood', cook: 'put meat into the fire', grab: 'pick up', hit: 'hit', rub: 'rub', put: 'put down', sleep: 'sleep', flee: 'move away from', give: 'give', wear: 'wear', explore: 'explore somewhere new', follow: 'go to', go: 'go', avoid: 'stay away from' };
function interpretCommand(text, ids = []) {
  let raw = String(text).slice(0, 500); const out = { cmds: [], questions: [], unknown: [], to: null };
  const voc = raw.match(/^\s*([A-Z][0-9]?)\s*[,:]\s*/); if (voc && ids.includes(voc[1])) { out.to = voc[1]; raw = raw.slice(voc[0].length); }
  const sentences = raw.split(/(?<=[.!?;])\s+|\s*\b(?:and then|then|also)\b\s*|\s*,\s*(?=(?:and\s+)?(?:don'?t|do|go|eat|drink|build|make|plant|cook|get|take|pick|run|stay|avoid|never|give|follow|find|sleep|rest)\b)/i).map(s => s && s.trim()).filter(Boolean);
  for (const sent of sentences) {
    const isQ = /\?\s*$/.test(sent) || /^(what|how|who|where|why|are|do|does|is|can|did|have|which)\b/i.test(sent);
    const low = sent.toLowerCase().replace(/[^a-z' ]/g, ' ');
    const toks = low.split(/\s+/).filter(Boolean);
    let being = null;
    for (const mt of sent.matchAll(/\b([A-Z][0-9]?)\b/g)) {
      const t = mt[1], rest = sent.slice(mt.index + t.length);
      if (!ids.includes(t) || t === 'I' || (t === 'A' && /^\s+[a-z]/.test(rest))) continue;
      being = t; break;
    }
    let neg = /\b(don'?t|dont|do not|never|avoid|stay away|keep away|beware|not)\b/.test(low) || /\b(danger|dangerous|poison|poisonous|bad|deadly)\b/.test(low);
    let act = null;
    if (/\bmake (a )?(fire|flame)|\bstart (a )?fire|\bfire\b.*\b(make|start|light)/.test(low)) act = 'fire';
    else if (/\b(make|build) (a |an )?(shelter|hut|home|house|camp)/.test(low)) act = 'build';
    else { const v = VERBS.find(([n, re]) => n !== 'avoid' && toks.some(t => re.test(t))); if (v) act = v[0]; }
    const refs = []; let dir = null;
    for (let i = 0; i < toks.length; i++) {
      const two = toks[i] + ' ' + (toks[i + 1] || '');
      if (OBJ[two]) { refs.push({ en: two, refs: OBJ[two] }); i++; continue; }
      if (DIRS[toks[i]]) { dir = toks[i]; continue; }
      if (OBJ[toks[i]]) refs.push({ en: toks[i], refs: OBJ[toks[i]] });
      else if (toks[i].endsWith('s') && OBJ[toks[i].slice(0, -1)]) refs.push({ en: toks[i], refs: OBJ[toks[i].slice(0, -1)] });
    }
    if (isQ) {
      const q = /\b(feel|how are|okay|ok|hungry|thirsty|cold|tired|hurt|sick|lonely|happy|scared|afraid)\b/.test(low) ? 'feel'
        : /\bdoing\b/.test(low) ? 'doing' : /\b(see|around you|near you)\b/.test(low) ? 'see' : /\bwhere\b/.test(low) && refs.length ? 'where'
        : /\b(trust|believe)\b/.test(low) ? 'trust' : /\b(who am i|what am i|who is speaking|know me|hear me|who is this|am i)\b/.test(low) ? 'voice'
        : /\b(name|who are you|what are you)\b/.test(low) ? 'self' : refs.length ? 'about' : /\b(know|learn|learned|remember)\b/.test(low) ? 'know' : 'feel';
      out.questions.push({ q, refs: refs.length ? refs[0].refs : null, en: refs.length ? refs[0].en : null, text: sent });
      continue;
    }
    if (neg && refs.length) { for (const r of refs) out.cmds.push({ act: 'avoid', refs: r.refs, en: r.en, text: sent }); continue; }
    if (!act && !refs.length && !dir && !being) { if (toks.length) out.unknown.push(sent); continue; }
    if (!act) { // a bare thing: what would one do with it
      const r = refs[0] ? refs[0].refs[0] : null;
      act = !r ? 'go' : /surface/.test(r) ? 'drink' : ['tangle+red-spheres', 'red-sphere', 'orb', 'column+orbs', 'browned-mass'].includes(r) ? 'eat' : r === 'grey-creature' ? 'avoid' : r === 'shelter' || r === 'hollow' ? 'sleep' : r === 'flicker' ? 'go' : /being/.test(r) ? 'follow' : 'grab';
    }
    if (act === 'drink' && !refs.length) refs.push({ en: 'water', refs: OBJ.water });
    if (act === 'eat' && !refs.length) refs.push({ en: 'food', refs: OBJ.food });
    if (act === 'cook' && !refs.some(r => r.refs.includes('flicker'))) refs.push({ en: 'fire', refs: ['flicker'] });
    out.cmds.push({ act, refs: refs.length ? refs[0].refs : null, en: refs.length ? refs[0].en : null, tool: refs[1] ? refs[1].refs : null, dir, being, text: sent });
  }
  const withRefs = out.cmds.find(c => c.refs && c.act !== 'flee');
  for (const c of out.cmds) if (c.act === 'flee' && !c.refs && withRefs) { c.refs = withRefs.refs; c.en = withRefs.en; }
  return out;
}
const BUSH = { 'red-sphere': 'tangle+red-spheres', 'purple-sphere': 'tangle+purple-spheres', orb: 'column+orbs' };
function patsFor(cmd) {
  const R = cmd.refs || [], P = [];
  const each = (act, list) => { for (const r of list) P.push([act, r]); };
  switch (cmd.act) {
    case 'drink': each('mouth', R.length ? R : ['moving-surface', 'still-surface']); break;
    case 'eat': each('mouth', R); for (const r of R) if (BUSH[r]) P.push(['mouth', BUSH[r]], ['grab', BUSH[r]]); break;
    case 'grab': each('grab', R); for (const r of R) if (BUSH[r]) P.push(['grab', BUSH[r]]); break;
    case 'hit': each('strike', R); break;
    case 'rub': each('rub', R.length ? R : ['long-brown-piece']); break;
    case 'put': each('set_down', R); each('grab', R); break;
    case 'build': P.push(['grab', 'long-brown-piece'], ['set_down', 'long-brown-piece'], ['grab', 'furred-sheet'], ['set_down', 'furred-sheet']); break;
    case 'plant': P.push(['grab', 'tangle+red-spheres'], ['grab', 'column+orbs'], ['grab', 'orb'], ['grab', 'red-sphere'], ['set_down', 'red-sphere'], ['set_down', 'orb']); break;
    case 'fire': P.push(['grab', 'long-brown-piece'], ['rub', 'long-brown-piece']); break;
    case 'cook': P.push(['set_down', 'red-mass'], ['set_down', 'silver-body'], ['grab', 'red-mass'], ['grab', 'silver-body'], ['grab', 'still-small-darting-creature']); break;
    case 'sleep': P.push(['sleep', null], ['rest', null], ['enter', 'shelter'], ['enter', 'hollow']); break;
    case 'flee': if (R.length) each('flee', R); else P.push(['explore', null]); break;
    case 'give': P.push(['give', null]); break;
    case 'wear': P.push(['drape', null], ['grab', 'furred-sheet']); break;
    case 'explore': P.push(['explore', null]); break;
    case 'follow': P.push(['approach', 'other-being'], ['approach', 'small-being'], ['touch', 'other-being']); break;
  }
  return P;
}
function keyMatches(key, pats) {
  const [act, what] = splitKey(key), parts = what.split(/[>@]/).map(normRef);
  return pats.some(([a, r]) => a === act && (r === null || parts.includes(r) || (r && what.split('>').pop().split('@')[0].startsWith(r))));
}
const compass = (dx, dy) => { if (!dx && !dy) return 'right here'; const a = Math.atan2(dy, dx) * 180 / Math.PI; return ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'][Math.round(((a + 360) % 360) / 45) % 8]; };
function nearestOf(world, x, y, refs, dir, maxR = 40) {
  let best = null;
  const ok = (tx, ty) => !dir || ((Math.sign(tx - x) === DIRS[dir][0] || !DIRS[dir][0]) && (Math.sign(ty - y) === DIRS[dir][1] || !DIRS[dir][1]));
  const consider = (tx, ty, ref) => { if (!ok(tx, ty)) return; const d = cheb(tx, ty, x, y); if (!best || d < best.d) best = { x: tx, y: ty, d, ref }; };
  const tileRef = { [RIVER]: 'moving-surface', [SHALLOW]: 'still-surface', [DEEP]: 'dark-surface', [CAVE]: 'hollow' };
  if (refs.some(r => Object.values(tileRef).includes(r))) for (let yy = Math.max(0, y - maxR); yy <= Math.min(world.h - 1, y + maxR); yy++) for (let xx = Math.max(0, x - maxR); xx <= Math.min(world.w - 1, x + maxR); xx++) { const r = tileRef[world.tile(xx, yy)]; if (r && refs.includes(r)) consider(xx, yy, r); }
  if (refs.includes('shelter')) for (const th of world.near(x, y, maxR)) if (th.p.placed && world.builtCover(th.x, th.y) >= 0.5) consider(th.x, th.y, 'shelter');
  for (const th of world.near(x, y, maxR)) { if (th.held_by !== null) continue; const r = normRef(describeThing(th)[0]); if (refs.includes(r) || refs.some(q => BUSH[q] === r)) consider(th.x, th.y, r); }
  return best;
}
const plainEff = s => { const fx = Object.entries(s.eff).filter(([ch, v]) => Math.abs(v) >= 0.02 && CH_EN[ch]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 2).map(([ch, v]) => CH_EN[ch][v < 0 ? 0 : 1]); if (s.delayed && s.delayed.sickness / Math.max(1, s.own) > 0.02) fx.push('later it made me sick'); return fx; };
function experienceWith(agent, pats) {
  let n = 0, good = 0, bad = 0; const fx = new Set();
  for (const k in agent.learner.stats) if (keyMatches(k, pats)) {
    const s = agent.learner.stats[k]; n += s.n; for (const f of plainEff(s)) fx.add(f);
    for (const ch in s.eff) { if (s.eff[ch] < -0.02) good += -s.eff[ch]; if (s.eff[ch] > 0.02 && ['pain', 'sickness'].includes(ch)) bad += s.eff[ch]; }
    if (s.delayed && s.delayed.sickness) bad += s.delayed.sickness / Math.max(1, s.own);
  }
  return { n, good, bad, fx: [...fx].slice(0, 3) };
}
function answerQuestion(sim, a, q) {
  const m = readMind(sim, a), t = sim.world.tick;
  switch (q.q) {
    case 'feel': {
      const and = l => l.length > 1 ? l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1] : l[0];
      const f = m.feels.slice(0, 3), e = m.emotions.slice(0, 2).map(x => x.replace(/^strong /, ''));
      return (f.length ? `I feel ${and(f)}.` : 'My body is at ease.') + (e.length ? ` Inside I have ${and(e.map(x => ({ curiosity: 'curiosity', happiness: 'gladness', fear: 'fear', sadness: 'sadness', anger: 'anger', loneliness: 'loneliness' }[x] || x)))}.` : '');
    }
    case 'doing': return `I am ${m.doing.replace(/^(go|step|put|grab|strike|rub|touch|sit|wander|cry|lie|set|hold|move|drape|press)\b/, w => ({ go: 'going', step: 'stepping', put: 'putting', grab: 'grabbing', strike: 'hitting', rub: 'rubbing', touch: 'touching', sit: 'sitting', wander: 'wandering', cry: 'crying', lie: 'lying', set: 'setting', hold: 'holding', move: 'moving', drape: 'draping', press: 'pressing' }[w]))}.`;
    case 'know': return m.knows.length ? 'What I have learned: ' + m.knows.slice(0, 5).map(k => k.text).join('; ') + '.' : 'I have not learned anything for certain yet.';
    case 'about': {
      const pats = ['mouth', 'grab', 'strike', 'touch', 'rub', 'enter', 'sleep', 'approach'].flatMap(ac => q.refs.map(r => [ac, r]));
      const ks = m.knows.filter(k => q.refs.some(r => k.text.includes(glossRef(r)))).slice(0, 3);
      if (ks.length) return `About ${q.en}: ` + ks.map(k => k.text).join('; ') + '.';
      return experienceWith(a, pats).n ? `I have met ${q.en}, but nothing clear came of it.` : `I have never tried anything with ${q.en}.`;
    }
    case 'where': {
      for (const r of q.refs) { const l = a.places[r]; if (l && l.length) { const e = l.reduce((p, c) => cheb(c[0], c[1], a.x, a.y) < cheb(p[0], p[1], a.x, a.y) ? c : p); return `I remember ${q.en} ${compass(e[0] - a.x, e[1] - a.y)} of here, about ${cheb(e[0], e[1], a.x, a.y)} steps.`; } }
      return `I don't remember where ${q.en} is.`;
    }
    case 'see': { const seen = [...new Set(a.percepts.filter(p => p.sig !== 'void').sort((x, y) => x.dist - y.dist).map(p => p.target && p.target[0] === 'agent' ? p.target[1] : glossRef(normRef(p.sig))))].slice(0, 6); return seen.length ? `I see ${seen.join(', ')}.` : 'I see nothing much.'; }
    case 'trust': return `I trust you ${pct(a.emo.trust_voice)}. Following you helped me ${m.voice.helped} time${m.voice.helped !== 1 ? 's' : ''} and hurt me ${m.voice.misled}.`;
    case 'voice': return m.voice.heard > 1 ? `You are the voice with no body. I have heard you ${m.voice.heard} times. I don't know what you are.` : "I hear you, but I see no one. I don't know what you are.";
    case 'self': return `I have no name. You call me ${a.aid}. I am ${m.age} days old${a.parents.length ? ', and came from ' + a.parents.join(' and ') : ''}.`;
  }
  return 'I don\'t understand the question.';
}
const pct = v => v < 0.2 ? 'barely' : v < 0.45 ? 'a little' : v < 0.7 ? 'quite a lot' : 'deeply';

/* ------------------------------------------------------------ simulation */
const DEFAULT_CFG = { world_w: 84, world_h: 64, season_days: 6, tps: 8, hearing_range: 12, max_pop: 14 };
const idName = n => String.fromCharCode(65 + (n % 26)) + (n >= 26 ? Math.floor(n / 26) + 1 : '');
class Simulation {
  constructor(opts = {}) {
    this.cfg = Object.assign({}, DEFAULT_CFG, opts.cfg || {});
    this.mem = new MemoryStore();
    this.voiceItems = []; this.voiceSeq = 0; this.graves = [];
    this.onChange = opts.onChange || (() => {});
    if (opts.state) this._load(opts.state);
    else {
      this.meta = { seed: opts.seed || (Math.floor(Math.random() * 1e6) + 1), created: Date.now(), name: opts.name || 'Experiment', nextId: 2, firsts: {}, shared: {} };
      this.world = new World(this.meta.seed, this.cfg.world_w, this.cfg.world_h, this.cfg.season_days);
      this.agents = this._spawn();
      this.history('genesis', 'Two blank beings opened their eyes for the first time. They know nothing and have no words.', null);
    }
  }
  _spawn() {
    const w = this.world, r = new RNG(w.seed * 7 + 1), land = [GRASS, SOIL, FOREST, SAND];
    for (let i = 0; i < 4000; i++) {
      const x = r.int(8, w.w - 9), y = r.int(8, w.h - 9); if (!land.includes(w.tile(x, y))) continue;
      let water = false;
      for (let yy = Math.max(0, y - 14); yy < Math.min(w.h, y + 15) && !water; yy += 2) for (let xx = Math.max(0, x - 14); xx < Math.min(w.w, x + 15); xx += 2) if (WATER.has(w.tile(xx, yy))) { water = true; break; }
      if (!water) continue;
      for (let j = 0; j < 200; j++) {
        const ang = r.random() * 6.283, dd = r.uniform(5, 10), x2 = Math.floor(x + dd * Math.cos(ang)), y2 = Math.floor(y + dd * Math.sin(ang));
        if (w.inside(x2, y2) && land.includes(w.tile(x2, y2))) return [new Agent('A', x, y, w.tick - ADULT_AGE * DAY), new Agent('B', x2, y2, w.tick - ADULT_AGE * DAY)];
      }
    }
    return [new Agent('A', w.w >> 1, w.h >> 1, -ADULT_AGE * DAY), new Agent('B', (w.w >> 1) + 6, w.h >> 1, -ADULT_AGE * DAY)];
  }
  others(a) { return this.agents.filter(x => x !== a); }
  agent(id) { return this.agents.find(x => x.aid === id); }
  living() { return this.agents.filter(a => a.body.alive); }
  history(kind, text, aid) { this.mem.log(this.world.tick, 'history', { kind, text }, aid); }
  milestone(flag, text, aid) { if (!this.meta.firsts[flag]) { this.meta.firsts[flag] = this.world.tick; this.history(flag, text, aid); } }

  /* ---- sound */
  vocalize(a, ref, why, force = false) {
    const w = this.world, tick = w.tick;
    if (!a.body.alive || a.body.asleep) return 0;
    if (!force && tick - a.last_voc < 20) return 0;
    a.last_voc = tick; ref = normRef(ref);
    let sound = wordFor(a, ref), how = 'own word';
    const known = Object.keys(a.voc);
    if (known.length && w.rng.random() < (a.isYoung(tick) ? 0.2 : 0.04)) { sound = w.rng.choice(known); how = 'babble'; }
    if (!sound) { sound = inventSound(w.rng, a); how = 'new'; }
    const e = vocEntry(a, sound, how === 'new' ? 'self' : (a.voc[sound] && a.voc[sound].origin) || 'self', tick);
    e.said++; e.m[ref] = (e.m[ref] || 0) + 0.6;
    const hearers = [];
    const range = this.cfg.hearing_range * (why === 'cry' || why === 'alarm' ? 1.8 : 1);
    for (const o of this.others(a)) if (o.body.alive && cheb(o.x, o.y, a.x, a.y) <= range) { this._hear(o, a, sound, ref, why); hearers.push(o.aid); }
    this.mem.log(tick, 'sound', { sound, why, ref, how, hearers }, a.aid);
    a.remember(this, 'said', `I made the sound "${sound}".` + (hearers.length ? '' : ' No one was near.'), 0.02, 0.12, ['speech']);
    a.firstTime(this, 'first_sound', `${a.aid} made a sound on purpose for the first time: "${sound}".`);
    return hearers.length;
  }
  _hear(o, speaker, sound, ref, why) {
    const w = this.world, tick = w.tick, e = vocEntry(o, sound, 'other', tick); e.heard++;
    o.lastHeard = { x: speaker.x, y: speaker.y, tick, aid: speaker.aid };
    if (o.body.asleep) { if (why === 'alarm' && w.rng.random() < 0.6) o.body.asleep = false; else return; }
    // the listener links the sound to what it can itself perceive right now
    const d = cheb(o.x, o.y, speaker.x, speaker.y), sees = d <= viewRadius(w, o.x, o.y), scene = {};
    if (sees) {
      if (ref.startsWith('feel:')) scene[ref] = 0.8; // cries and flinches are visible
      else for (const p of o.percepts) if (normRef(p.sig) === ref && cheb(p.x, p.y, speaker.x, speaker.y) <= 3) { scene[ref] = 1; break; }
      const near = o.percepts.filter(p => cheb(p.x, p.y, speaker.x, speaker.y) <= 2 && normRef(p.sig) !== ref && p.sig !== 'void');
      for (let i = 0; i < 2 && near.length; i++) { const p = near.splice(w.rng.range(near.length), 1)[0]; const r = normRef(p.sig); scene[r] = Math.max(scene[r] || 0, 0.25); }
    }
    const dd = o.disc(); let top = null, tv = 0.55; for (const ch of ['hunger', 'thirst', 'cold', 'pain']) if (dd[ch] > tv) { tv = dd[ch]; top = 'feel:' + ch; }
    if (top) scene[top] = Math.max(scene[top] || 0, 0.15);
    for (const r in scene) e.m[r] = Math.round(((e.m[r] || 0) + scene[r]) * 1000) / 1000;
    const m = soundMeaning(o, sound);
    o.remember(this, 'heard', `${speaker.aid} made the sound "${sound}".`, 0.05, why === 'alarm' ? 0.4 : 0.2, ['speech', 'other-being'].concat(m ? [m.ref] : []));
    if (m && m.conf > 0.35 && m.strength > 1.2) this._understand(o, sound, m, 'other', 0.3 + (o.bond[speaker.aid] || 0));
    if (why === 'cry' && (ref === 'feel:hunger' || ref === 'feel:thirst')) speaker.begging = tick;
    this.onChange('sound');
  }
  _understand(a, sound, m, src, k) {
    const tick = this.world.tick, ref = m.ref;
    const harmful = ref === 'feel:pain' || ref === 'feel:fear' || a._harmAssoc(ref) > 0.05;
    if (ref.startsWith('feel:')) {
      if (!harmful) return;
      a.emo.bump('fear', 0.08 * k);
      const threat = a.percepts.find(p => a._harmAssoc(p.sig) > 0.05);
      if (threat) a.prime = { ref: threat.sig, sound, src, w: 0.8 * k, until: tick + 120, threat: true };
      a.salient_flag = true; return;
    }
    a.prime = harmful ? { ref, sound, src, w: 0.8 * k, until: tick + 120, threat: true } : { ref, sound, src, w: 0.25 + 0.6 * k, until: tick + 300, threat: false };
    a.salient_flag = true;
  }
  primeOutcome(a, eff) {
    const pr = a.prime; if (!pr || this.world.tick > pr.until) return;
    let good = 0; for (const ch in eff) good -= eff[ch];
    const e = a.voc[pr.sound];
    if (good > 0.03) {
      if (e) e.m[pr.ref] = (e.m[pr.ref] || 0) + 0.6;
      if (pr.src === 'voice') {
        a.emo.trust_voice = clamp(a.emo.trust_voice + 0.06); (a.voice_follow || (a.voice_follow = { helped: 0, misled: 0 })).helped++;
        a.remember(this, 'voice', `I followed the sound from nowhere ("${pr.sound}") and it went well.`, 0.4, 0.5, ['voice']);
        a.firstTime(this, 'voice_helped', `Following the voice helped ${a.aid} for the first time.`);
      } else { a.emo.trust_other = clamp(a.emo.trust_other + 0.02); a.firstTime(this, 'sound_helped', `${a.aid} acted on another being's sound "${pr.sound}" and it paid off.`); }
    } else if (good < -0.03) {
      if (e && e.m[pr.ref]) e.m[pr.ref] *= 0.7;
      if (pr.src === 'voice') { a.emo.trust_voice = clamp(a.emo.trust_voice - 0.08); (a.voice_follow || (a.voice_follow = { helped: 0, misled: 0 })).misled++; a.remember(this, 'voice', `I followed the sound from nowhere ("${pr.sound}") and it hurt me.`, -0.5, 0.6, ['voice']); }
    } else return;
    a.prime = null;
  }

  /* ---- the observer's voice, through the universal translator
   * The translator carries meaning, not sounds: the being receives the
   * intention, a picture of the thing and where the nearest one lies, or a
   * warning. Whether it acts on it depends on how far it trusts the voice and
   * on what its own experience says; what then happens to its body is
   * learned like anything else, and changes that trust.
   */
  creatorVoice(target, text) {
    text = String(text).trim().slice(0, 500); if (!text) return [];
    const w = this.world, tick = w.tick, out = [];
    const parsed = interpretCommand(text, this.living().map(a => a.aid));
    if (target === 'all' && parsed.to) target = parsed.to;
    const targets = target === 'all' ? this.living() : this.living().filter(a => a.aid === target);
    for (const a of targets) {
      const item = { id: ++this.voiceSeq, v: 3, aid: a.aid, tick, text, understood: [], says: '', reply: null, outcome: null };
      this.voiceItems.push(item); if (this.voiceItems.length > 200) this.voiceItems.shift();
      a.voice_log.push({ id: item.id, tick, heard: text }); if (a.voice_log.length > 30) a.voice_log.shift();
      this.mem.log(tick, 'voice', { voice_id: item.id, text }, a.aid);
      const lines = [];
      if (a.body.asleep) { a.body.asleep = false; a.body.fatigue = Math.min(a.body.fatigue, 0.8); lines.push('You woke me.'); }
      a.emo.bump('curiosity', 0.05); a.emo.bump('fear', 0.04 * (1 - a.emo.trust_voice));
      // it also hears your words as sounds, and links them to what they meant
      for (const c of parsed.cmds.concat(parsed.questions)) if (c.en && c.refs && !c.en.includes(' ')) { const e = vocEntry(a, c.en, 'voice', tick); e.heard++; e.m[c.refs[0]] = Math.round(((e.m[c.refs[0]] || 0) + 0.5) * 1000) / 1000; }
      let mainRef = null; a.goalQueue = [];
      for (const cmd of parsed.cmds.slice(0, 3)) { const r = this._deliver(a, cmd, item); if (r.say) lines.push(r.say); if (!mainRef && r.ref) mainRef = r.ref; }
      if (a.goalQueue.length) { a.goal = null; this._nextGoal(a); }
      for (const q of parsed.questions.slice(0, 3)) { item.understood.push('question: ' + q.text); lines.push(answerQuestion(this, a, q)); }
      if (!parsed.cmds.length && !parsed.questions.length) {
        item.understood.push('nothing the translator could carry');
        lines.push("I hear you, but I can't tell what you want. Tell me what to do or ask me something.");
      }
      if (parsed.unknown.length && (parsed.cmds.length || parsed.questions.length)) item.understood.push('not carried: ' + parsed.unknown.join(' / '));
      item.says = lines.join(' ');
      a.remember(this, 'voice', `The voice from nowhere spoke and its meaning came straight into my mind: ${item.understood.join('; ')}.`, 0.05, 0.6, ['voice']);
      // it answers aloud in its own sounds; the translator shows what it meant
      const before = this.mem.lseq; this.vocalize(a, mainRef || (parsed.questions.length ? 'feel:' + (Object.entries(a.disc()).sort((x, y) => y[1] - x[1])[0][0]) : 'feel:loneliness'), 'reply', true);
      const lg = this.mem.logs[this.mem.logs.length - 1];
      if (lg && lg.id >= before && lg.ch === 'sound') item.reply = { sound: lg.sound, gloss: glossSound(a, lg.sound) };
      if (!this.meta.firsts.voice) this.milestone('voice', "The observer's voice was heard for the first time.", a.aid);
      out.push(item);
    }
    this.onChange('voice');
    return out;
  }
  _deliver(a, cmd, item) {
    const w = this.world, tick = w.tick, trust = a.emo.trust_voice, R = cmd.refs || [];
    if (cmd.act === 'avoid') {
      const exp = experienceWith(a, ['mouth', 'grab', 'touch', 'enter', 'approach', 'strike'].flatMap(ac => R.map(r => [ac, r])));
      a.avoids = (a.avoids || []).filter(av => av.until > tick && av.en !== cmd.en);
      a.avoids.push({ refs: R.concat(R.map(r => BUSH[r]).filter(Boolean)), en: cmd.en, w: 0.3 + 1.4 * trust, until: tick + 3 * DAY, item: item.id }); if (a.avoids.length > 6) a.avoids.shift();
      if (a.goal && a.goal.refs && a.goal.refs.some(r => R.includes(r))) a.goal = null;
      a.intent = null; a.salient_flag = true;
      item.understood.push(`stay away from ${cmd.en}`);
      const say = exp.bad > 0.02 ? `Yes. I know ${cmd.en}: ${exp.fx.join(', ') || 'it hurt me'}. I'll keep away.`
        : exp.good > 0.05 ? `But for me ${cmd.en}: ${exp.fx.join(', ')}. ${trust >= 0.45 ? "If you say so, I'll keep away." : "I'm not sure you're right."}`
        : trust >= 0.45 ? `I'll keep away from ${cmd.en}.` : trust >= 0.25 ? `I don't know you well. I may keep away from ${cmd.en}.` : `I don't trust you. I may not listen.`;
      return { say, ref: R[0] || 'feel:pain' };
    }
    const pats = patsFor(cmd), exp = experienceWith(a, pats);
    let wgt = 0.3 + 1.4 * trust, say;
    const fx = exp.fx.join(', ');
    if (exp.bad > exp.good + 0.02) { if (trust > 0.8) { wgt *= 0.4; say = `I remember that: ${fx || 'it hurt me'}. I don't want to, but I trust you, so I'll try.`; } else { wgt = 0; say = `I remember that: ${fx || 'it hurt me'}. I won't do it.`; } }
    else if (exp.good > 0.05) { wgt *= 1.3; say = `Yes. I know this: ${fx}.`; }
    else say = trust >= 0.45 ? "I've never done that. I'll try." : trust >= 0.25 ? "I've never done that, and I'm unsure of you. Maybe." : "I don't trust you. I probably won't.";
    const d = a.disc();
    if (cmd.act === 'drink' && d.thirst < 0.2) say += " I'm not thirsty.";
    if (cmd.act === 'eat' && d.hunger < 0.2) say += " I'm not hungry.";
    if (cmd.act === 'sleep' && !(a.body.fatigue > 0.45 || (w.daylight < 0.2 && a.body.fatigue > 0.25))) say += " I'm not tired, so I can only rest.";
    if (wgt === 0) { item.understood.push(`${ACT_DESC[cmd.act] || cmd.act}${cmd.en ? ' ' + cmd.en : ''}`); item.outcome = 'It refused: its own experience says no.'; return { say, ref: 'feel:pain' }; }
    const goal = { act: cmd.act, pats, en: cmd.en, refs: R.length ? R.concat(R.map(r => BUSH[r]).filter(Boolean)) : null, loc: null, site: null, follow: null, w: wgt, until: tick + (['build', 'fire', 'plant', 'cook', 'follow'].includes(cmd.act) ? DAY : DAY / 3), item: item.id, done: 0 };
    goal.dur = goal.until - tick;
    let where = '';
    if (cmd.being && cmd.being !== a.aid && this.agent(cmd.being) && this.agent(cmd.being).body.alive) { goal.follow = cmd.being; goal.pats = goal.pats.length ? goal.pats : [['touch', 'other-being'], ['touch', 'small-being']]; where = ` I know where ${cmd.being} is.`; }
    else if (cmd.act === 'follow') { const o = this.others(a).filter(o => o.body.alive).sort((x, y) => cheb(x.x, x.y, a.x, a.y) - cheb(y.x, y.y, a.x, a.y))[0]; if (o) { goal.follow = o.aid; where = ` ${o.aid} is ${compass(o.x - a.x, o.y - a.y)}, ${cheb(o.x, o.y, a.x, a.y)} steps.`; } else where = ' There is no one else.'; }
    const findRefs = cmd.act === 'build' ? ['long-brown-piece'] : cmd.act === 'fire' ? ['long-brown-piece'] : cmd.act === 'sleep' ? (R.length ? R : ['shelter', 'hollow']) : cmd.act === 'cook' ? ['flicker'] : cmd.act === 'plant' ? ['red-sphere', 'orb', 'tangle+red-spheres', 'column+orbs'] : R;
    if (!goal.follow && findRefs.length && !['flee', 'explore', 'give'].includes(cmd.act)) {
      const n = nearestOf(w, a.x, a.y, findRefs, cmd.dir, cmd.act === 'sleep' ? 25 : 40);
      if (n) { if (n.d > 1) { goal.loc = [n.x, n.y]; where = ` I see where: ${compass(n.x - a.x, n.y - a.y)}, about ${n.d} steps.`; } else where = ' It is right here.'; if (!goal.refs || ['build', 'fire', 'cook', 'plant', 'sleep'].includes(cmd.act)) goal.refs = findRefs; }
      else if (cmd.act !== 'sleep') where = ` But there is no ${cmd.act === 'cook' ? 'fire' : cmd.act === 'build' || cmd.act === 'fire' ? 'wood' : cmd.en || 'such thing'} anywhere near me${cmd.dir ? ' to the ' + cmd.dir : ''}.`;
    }
    if (cmd.act === 'go' && cmd.dir && !goal.loc && !goal.follow) { const [dx, dy] = DIRS[cmd.dir]; goal.loc = [clamp(a.x + dx * 15, 0, w.w - 1), clamp(a.y + dy * 15, 0, w.h - 1)]; where = ` Going ${cmd.dir}.`; }
    if (cmd.act === 'build') {
      let site = null; for (const th of w.near(a.x, a.y, 6)) if (th.p.placed && th.held_by === null) { const dd = cheb(th.x, th.y, a.x, a.y); if (!site || dd < site[2]) site = [th.x, th.y, dd]; }
      goal.site = site ? [site[0], site[1]] : [a.x, a.y]; goal.refs = ['long-brown-piece', 'furred-sheet'];
      where += site ? ' I will lean them on the heap nearby.' : ' I will lean them together here.';
    }
    if (cmd.act === 'flee' && R.length) a.avoids.push({ refs: R, en: cmd.en, w: wgt, until: tick + DAY / 3, item: item.id });
    a.goalQueue.push(goal); a.intent = null; a.salient_flag = true;
    item.understood.push(`${ACT_DESC[cmd.act] || cmd.act}${cmd.en && !['build', 'fire', 'plant', 'cook'].includes(cmd.act) ? ' ' + cmd.en : ''}${goal.follow && cmd.act !== 'follow' ? ' with ' + goal.follow : goal.follow ? ' ' + goal.follow : ''}${cmd.dir ? ' (' + cmd.dir + ')' : ''}`);
    a.remember(this, 'voice', `The voice put an urge in my mind: ${item.understood[item.understood.length - 1]}.`, 0.1, 0.6, ['voice'].concat(R));
    return { say: say + where, ref: R[0] || (cmd.act === 'drink' ? 'moving-surface' : cmd.act === 'eat' ? 'feel:hunger' : null) };
  }
  _nextGoal(a) { const g = (a.goalQueue || []).shift() || null; if (g) g.until = this.world.tick + g.dur; a.goal = g; if (g) { a.intent = null; a.salient_flag = true; } }
  _endGoal(a, g) { if (a.goal === g) this._nextGoal(a); }
  voiceOutcome(a, g, eff, c, res) {
    const item = this.voiceItems.find(v => v.id === g.item), tick = this.world.tick;
    const vf = a.voice_follow || (a.voice_follow = { helped: 0, misled: 0 });
    const set = t => { if (item) item.outcome = t; };
    if (!eff) { if (item && !item.outcome) set(g.done ? 'It tried, then moved on.' : g.w < 0.5 ? "It didn't do it: it didn't trust you enough." : "It didn't get to it in time."); this._endGoal(a, g); this.onChange('voice'); return; }
    if (c.arrived) { set('It went where you said.'); this._endGoal(a, g); this.onChange('voice'); return; }
    g.done++;
    let good = 0, bad = 0; for (const ch in eff) { if (eff[ch] < 0) good -= eff[ch]; else if (['pain', 'sickness', 'cold'].includes(ch)) bad += eff[ch]; }
    const FN = { hunger: 'hunger', thirst: 'thirst', pain: 'pain', sickness: 'sickness', cold: 'cold', heat: 'heat', fatigue: 'tiredness', wet: 'wetness', loneliness: 'loneliness' };
    const felt = Object.entries(eff).filter(([ch, v]) => FN[ch] && Math.abs(v) >= 0.01).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])).slice(0, 3).map(([ch, v]) => FN[ch] + (v < 0 ? ' eased' : ' grew'));
    const DID = { mouth: g.act === 'drink' ? 'drank' : 'ate', grab: 'took hold of it', set_down: 'set it down', rub: 'rubbed wood together', strike: 'hit it', touch: 'touched them', give: 'gave food', drape: 'put it on', enter: 'went in', explore: 'went off', flee: 'ran', sleep: 'lay down', rest: 'rested' };
    const what = DID[c.act] || c.act;
    if (bad > 0.03 && bad > good) {
      a.emo.trust_voice = clamp(a.emo.trust_voice - 0.08); vf.misled++;
      a.remember(this, 'voice', `I did what the voice wanted (${what}) and it hurt me. I trust it less.`, -0.5, 0.6, ['voice']);
      set(`It ${what}: ${felt.join(', ')}. Its trust in you fell.`); this._endGoal(a, g);
    } else if (good > 0.03) {
      a.emo.trust_voice = clamp(a.emo.trust_voice + 0.05); vf.helped++;
      a.remember(this, 'voice', `I did what the voice wanted (${what}) and it went well.`, 0.4, 0.5, ['voice']);
      a.firstTime(this, 'voice_helped', `Following the voice helped ${a.aid} for the first time.`);
      set(`It ${what}: ${felt.join(', ')}. Its trust in you grew.`);
      if (['eat', 'drink', 'sleep', 'grab', 'hit', 'give', 'wear', 'put', 'cook'].includes(g.act) && a.goal === g) a.goal = null;
    } else {
      set(`It ${what}.${res && res.note ? ' It says: “' + res.note + '”' : ''}`);
      if (['grab', 'give', 'wear', 'put', 'hit'].includes(g.act) && a.goal === g) a.goal = null;
    }
    if (g.act === 'build' && g.site && c.act === 'set_down') { const n = this.world.at(g.site[0], g.site[1]).filter(t => t.p.placed).length; set(`Building: ${n} piece${n !== 1 ? 's' : ''} leaned together so far, about ${Math.min(99, Math.round(this.world.builtCover(g.site[0], g.site[1]) * 200))}% of a shelter.`); }
    if (g.act === 'build' && g.site && this.world.builtCover(g.site[0], g.site[1]) >= 0.5) { set('It built a shelter where you showed it.'); this._endGoal(a, g); }
    if (g.act === 'fire' && this.world.near(a.x, a.y, 1).some(t => t.kind === 'fire')) { set('It made fire!'); this._endGoal(a, g); }
    this.onChange('voice');
  }

  /* ---- watching others */
  observeAction(actor, c, eff, note, novel) {
    const w = this.world;
    for (const o of this.others(actor)) {
      if (!o.body.alive || o.body.asleep) continue;
      const d = cheb(o.x, o.y, actor.x, actor.y); if (d > viewRadius(w, o.x, o.y)) continue;
      const signs = [];
      if (Object.values(eff).some(v => v < -0.03)) signs.push('its movements relaxed, as if eased');
      if ((eff.pain || 0) > 0.05) signs.push('it flinched and cried out');
      if (novel) signs.push('something changed: ' + note.slice(0, 120));
      const desc = c.desc.replace(/yourself/g, 'itself').replace(/your /g, 'its ').replace(/you /g, 'it ');
      const vis = {}; for (const k in eff) if (Math.abs(eff[k]) > 0.03) vis[k] = eff[k] * 0.7;
      o.learner.update(c.key, vis, { novel, weight: o.isYoung(w.tick) ? 0.55 : 0.35, note: '(watched) ' + note.slice(0, 80), tick: w.tick });
      o.remember(this, 'observed', `I watched ${actor.aid} ${desc}.` + (signs.length ? ' ' + signs.join('; ') + '.' : ''), signs.length ? 0.2 : 0, null, ['other-being', splitKey(c.key)[1]]);
    }
  }

  /* ---- life cycle */
  onDeath(a, cause) {
    const tick = this.world.tick;
    a.body.alive = false; a.body.cause_of_death = a.body.cause_of_death || cause; a.died = tick; a.action_label = `dead (${cause})`; a.intent = null;
    for (const id of [...a.held]) { const th = this.world.things.get(id); if (th) { th.held_by = null; th.x = a.x; th.y = a.y; this.world._gAdd && this.world._gAdd(th.id, th.x, th.y); } }
    a.held = [];
    this.history('death', `${a.aid} died (${cause}) at ${Math.floor(a.age(tick))} days old.`, a.aid);
    for (const o of this.living()) { const b = o.bond[a.aid] || 0; if (b > 0.05) { o.emo.bump('sadness', 0.2 + b * 0.6); o.remember(this, 'event', `${a.aid} stopped moving and will not wake.`, -0.6, 0.5, ['still-other-being']); } }
    if (!this.living().length) this.history('extinction', 'No living beings remain.', null);
  }
  _lifecycle() {
    const w = this.world, tick = w.tick, living = this.living();
    for (const a of living) if (a.preg && tick - a.preg.since >= GESTATION * DAY) this._birth(a);
    if (tick % 30) return;
    for (const a of living) {
      const age = a.age(tick);
      if (age > OLD_AGE && w.rng.random() < (age - OLD_AGE) * 0.0004) { a.body.health = 0; a.body.cause_of_death = 'old age'; this.onDeath(a, 'old age'); }
      if (a.preg) a.body.rate = Math.max(a.body.rate, 1.2);
    }
    // remove bodies that have lain for three days
    for (const a of this.agents.filter(a => !a.body.alive && tick - (a.died || 0) > 3 * DAY)) {
      this.graves.push({ aid: a.aid, gen: a.gen, born: a.born, died: a.died, cause: a.body.cause_of_death, parents: a.parents });
      this.agents.splice(this.agents.indexOf(a), 1); delete this.mem.m[a.aid];
    }
    if (tick % 360 === 0) this._sharedWords();
    if (tick % DAY === 0 && living.length < this.cfg.max_pop) {
      const n = living.length, p = n <= 1 ? 0.2 : n < 6 ? 1 / 24 : 0;
      if (w.rng.random() < p) this._stranger();
    }
    if (living.length >= this.cfg.max_pop) return;
    for (let i = 0; i < living.length; i++) for (let j = i + 1; j < living.length; j++) {
      const a = living[i], b = living[j];
      if (a.preg || b.preg || a.isYoung(tick) || b.isYoung(tick) || a.age(tick) > OLD_AGE - 10 || b.age(tick) > OLD_AGE - 10) continue;
      if (a.parents.includes(b.aid) || b.parents.includes(a.aid) || (a.parents.length === 2 && a.parents.every(p => b.parents.includes(p)))) continue;
      if (cheb(a.x, a.y, b.x, b.y) > 1 || (a.bond[b.aid] || 0) < 0.25 || (b.bond[a.aid] || 0) < 0.25) continue;
      const ok = x => x.body.health > 0.6 && x.body.hunger < 0.65 && x.body.thirst < 0.65 && tick - x.last_birth > 4 * DAY;
      if (!ok(a) || !ok(b) || w.rng.random() > 0.03) continue;
      const carrier = w.rng.random() < 0.5 ? a : b, mate = carrier === a ? b : a;
      carrier.preg = { since: tick, with: mate.aid };
      this.milestone('first_pregnancy', `${carrier.aid} is carrying a child (with ${mate.aid}).`, carrier.aid);
      return;
    }
  }
  _stranger() {
    // another blank being wanders in from beyond the edge of the world
    const w = this.world, r = w.rng, land = [GRASS, SOIL, FOREST, SAND];
    for (let i = 0; i < 300; i++) {
      const side = r.range(4), x = side === 0 ? r.int(1, 4) : side === 1 ? w.w - r.int(2, 5) : r.int(2, w.w - 3), y = side === 2 ? r.int(1, 4) : side === 3 ? w.h - r.int(2, 5) : r.int(2, w.h - 3);
      if (!w.inside(x, y) || !land.includes(w.tile(x, y))) continue;
      const id = idName(this.meta.nextId++), a = new Agent(id, x, y, w.tick - (ADULT_AGE + r.int(0, 20)) * DAY);
      a.stranger = true; this.agents.push(a); this.mem.m[id] = [];
      this.history('stranger', `A stranger, ${id}, wandered in from beyond the edge. It knows nothing of this place and has no words.`, id);
      return a;
    }
    return null;
  }
  _birth(m) {
    const w = this.world, tick = w.tick, id = idName(this.meta.nextId++), mateId = m.preg.with, mate = this.agent(mateId);
    const c = new Agent(id, m.x, m.y, tick);
    c.parents = [m.aid, mateId]; c.gen = Math.max(m.gen, mate ? mate.gen : 0) + 1;
    c.body.hunger = 0.15; c.body.thirst = 0.15; c.emo.v.curiosity = 0.75;
    c.bond[m.aid] = 0.8; m.bond[id] = 0.8; m.children.push(id);
    if (mate && mate.body.alive) { c.bond[mateId] = 0.4; mate.bond[id] = 0.5; mate.children.push(id); }
    this.agents.push(c); this.mem.m[id] = [];
    m.preg = null; m.last_birth = tick; m.body.fatigue = clamp(m.body.fatigue + 0.3);
    m.remember(this, 'event', 'A small being came out of me. It is shaped like me.', 0.6, 0.9, ['small-being']);
    c.remember(this, 'event', 'Light, cold air, and a large warm being beside me.', 0, 0.9, ['other-being']);
    this.history('birth', `${id} was born to ${m.aid} and ${mateId} (generation ${c.gen}).`, id);
    this.milestone('first_birth', `The first child, ${id}, was born.`, id);
  }
  _sharedWords() {
    const living = this.living(), use = {};
    for (const a of living) for (const s in a.voc) { const m = soundMeaning(a, s); if (m && m.conf > 0.5 && m.strength > 2.5) (use[s + '|' + m.ref] || (use[s + '|' + m.ref] = [])).push(a.aid); }
    for (const k in use) if (use[k].length >= 2 && !this.meta.shared[k]) {
      this.meta.shared[k] = this.world.tick; const [s, ref] = k.split('|');
      this.history('shared_word', `${use[k].join(' and ')} now use the sound "${s}" for the same thing (translator: ${glossRef(ref)}).`, null);
    }
  }
  sharedLanguage() {
    const living = this.living(), use = {};
    for (const a of living) for (const s in a.voc) { const m = soundMeaning(a, s); if (m && m.conf > 0.4 && m.strength > 1.5) (use[s + '|' + m.ref] || (use[s + '|' + m.ref] = [])).push(a.aid); }
    return Object.entries(use).filter(([, v]) => v.length >= 2).map(([k, v]) => { const [sound, ref] = k.split('|'); return { sound, ref, means: glossRef(ref), speakers: v }; }).sort((a, b) => b.speakers.length - a.speakers.length);
  }

  step() {
    const ev = this.world.step(this.living());
    this._worldEvents(ev);
    for (const a of this.agents) {
      if (!a.body.alive) continue;
      a.held = a.held.filter(t => this.world.things.has(t));
      a.huddle = a.body.asleep && this.others(a).some(o => o.body.alive && cheb(o.x, o.y, a.x, a.y) <= 1) ? 4 : 0;
      if (a.prime && this.world.tick > a.prime.until) a.prime = null;
    }
    for (const a of this.world.rng.shuffle(this.agents.slice())) a.step(this);
    this._lifecycle();
  }
  _worldEvents(events) {
    const w = this.world;
    for (const e of events) {
      const k = e.kind;
      for (const a of this.living()) {
        const d = 'x' in e ? cheb(e.x, e.y, a.x, a.y) : 999, sees = d <= viewRadius(w, a.x, a.y) && !a.body.asleep;
        if (k === 'bite' && e.agent === a.aid) {
          a.body.hurt(0.35, 0.12); a.body.asleep = false; a.emo.bump('fear', 0.3);
          a.learner.update('approach|grey-creature', { pain: 0.3 }, { tick: w.tick });
          a.remember(this, 'event', 'Something tore into me with teeth! A lean grey creature.', -0.9, null, ['grey-creature', 'pain']);
          a.salient_flag = true;
          if (a.last_bite_day !== w.day) { a.last_bite_day = w.day; this.history('attack', `A wolf bit ${a.aid}.`, a.aid); }
          this.vocalize(a, 'grey-creature', 'alarm', true);
        } else if (k === 'bite' && sees) {
          a.learner.update('approach|grey-creature', { pain: 0.15 }, { weight: 0.35, tick: w.tick }); a.emo.bump('fear', 0.1);
          a.remember(this, 'observed', `A lean grey creature tore into ${e.agent}.`, -0.4, 0.5, ['grey-creature']);
        } else if (k === 'lightning') {
          if (d <= 1) { a.body.hurt(0.6, 0.35); a.remember(this, 'event', 'A blinding white flash struck right by me; my body convulsed in pain.', -1, null, ['flash', 'pain']); this.history('lightning', `Lightning struck beside ${a.aid}.`, a.aid); }
          else if (d <= 25) { a.emo.bump('fear', d > 8 ? 0.08 : 0.2); if (d <= 10) a.remember(this, 'event', 'A jagged white flash split the dark and a great boom shook me.', -0.3, null, ['flash']); }
        } else if (k === 'ignition' && (e.cause === 'lightning' || e.cause === 'spread') && sees) {
          a.remember(this, 'event', 'Where the flash struck, a bright flickering appeared, crackling and spreading.', 0, 0.6, ['flicker', 'flash']);
          a.emo.bump('fear', 0.1); a.emo.bump('curiosity', 0.1);
        } else if (k === 'ignition' && sees) a.remember(this, 'event', 'A bright flickering sprang up nearby.', 0.1, 0.5, ['flicker']);
        else if (k === 'fire_out' && sees) a.remember(this, 'event', 'The bright flickering died away' + (e.rain ? ' under the falling drops.' : ', leaving grey powder.'), 0, 0.3, ['flicker']);
        else if (k === 'animal_death' && sees) a.remember(this, 'event', 'A creature nearby fell still and did not rise.', -0.1, null, ['creature']);
        else if (k === 'weather' && !a.body.asleep && ['rain', 'storm', 'snow'].includes(e.state))
          a.remember(this, 'event', { rain: 'Cold drops began to fall from above.', storm: 'Wind roared and heavy drops began lashing down.', snow: 'Cold white flakes began drifting down.' }[e.state], -0.05, 0.15, ['sky']);
      }
      if (k === 'ignition' && e.cause === 'lightning') this.history('natural_fire', `Lightning started a fire at (${e.x},${e.y}).`, null);
      if (k === 'sprout' && e.by) this.milestone('first_sprout', `A ${e.kind === 'tree' ? 'fruit tree' : 'berry bush'} began growing where ${e.by} had left food.`, e.by);
    }
    for (const a of this.living()) if (w.fireAt(a.x, a.y)) { a.body.hurt(0.4, 0.05); a.salient_flag = true; }
  }
  toJSON() {
    return { v: 2, meta: this.meta, cfg: this.cfg, world: this.world, agents: this.agents, mem: this.mem, voiceItems: this.voiceItems, voiceSeq: this.voiceSeq, graves: this.graves };
  }
  _load(s) {
    if (s.v !== 2) { const e = new Error('This world was made by an older version.'); e.code = 'old_format'; throw e; }
    this.meta = s.meta; Object.assign(this.cfg, s.cfg || {});
    this.world = World.fromJSON(s.world);
    this.agents = s.agents.map(Agent.fromJSON);
    Object.assign(this.mem, s.mem);
    this.voiceSeq = s.voiceSeq || 0; this.voiceItems = s.voiceItems || []; this.graves = s.graves || [];
  }
}

const Genesis = { DAY, ADULT_AGE, viewRadius, World, Agent, Simulation, Body, Learner, MemoryStore, describeThing, perceive, effectWords, knowledge, readMind, translateIn, glossSound, glossRef, soundMeaning, wordFor, interpretCommand, GLOSS, DEFAULT_CFG, WATER, clamp };
if (typeof module !== 'undefined' && module.exports) module.exports = Genesis; else root.Genesis = Genesis;
})(typeof self !== 'undefined' ? self : this);
