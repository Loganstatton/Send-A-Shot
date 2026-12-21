// The wild animals' bodies: rigged deer, boar, rabbits and fish (assets/models/*.glb, modelled for GENESIS), posed
// procedurally from what the simulation reports: moving, resting, dead. Model axes: +X nose, +Y up, +Z right side.
// The coats are grown here as shells over the body from a per-vertex fur length stored in the model (_fur),
// so the files stay small; one coat geometry per species is shared by every animal of that kind.
import * as THREE from "three";

const Q = () => new THREE.Quaternion(), V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const rz = a => Q().setFromAxisAngle(V(0, 0, 1), a), ry = a => Q().setFromAxisAngle(V(0, 1, 0), a), rx = a => Q().setFromAxisAngle(V(1, 0, 0), a);

// strands: tight clumps over a dense undercoat (a tileable texture, built once)
let strandTex = null;
function strands() {
  if (strandTex) return strandTex;
  const S = 256, px = new Uint8Array(S * S * 4), dens = new Float32Array(S * S);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let c = 0; c < 900; c++) {
    const cx = rnd() * S, cy = rnd() * S, rr = 2 + rnd() * 4;
    for (let y = -8; y <= 8; y++) for (let x = -8; x <= 8; x++) {
      const d = Math.hypot(x, y) / rr; if (d > 1) continue;
      const i = ((Math.floor(cy + y) + S) % S) * S + (Math.floor(cx + x) + S) % S; dens[i] = Math.max(dens[i], (1 - d) * (0.6 + rnd() * 0.4));
    }
  }
  for (let i = 0; i < S * S; i++) {
    const v = 0.85 + rnd() * 0.25; px[i * 4] = 200 * v; px[i * 4 + 1] = 185 * v; px[i * 4 + 2] = 168 * v;
    px[i * 4 + 3] = (0.5 + 0.5 * Math.min(1, dens[i] * 0.85 + rnd() * 0.25)) * 255;
  }
  strandTex = new THREE.DataTexture(px, S, S); strandTex.colorSpace = THREE.SRGBColorSpace;
  strandTex.wrapS = strandTex.wrapT = THREE.RepeatWrapping; strandTex.magFilter = THREE.LinearFilter; strandTex.minFilter = THREE.LinearMipmapLinearFilter;
  strandTex.generateMipmaps = true; strandTex.needsUpdate = true;
  return strandTex;
}

// One coat per species: L shells, each a copy of the furred triangles pushed out along the normals, drooping a little,
// darker at the roots and thinning towards the tips. Bare skin (antlers, hooves, snout) gets no shells.
const coats = new Map();
function coat(kind, geo, cfg) {
  if (coats.has(kind)) return coats.get(kind);
  const P = geo.attributes.position, N = geo.attributes.normal, UV = geo.attributes.uv, C = geo.attributes.color, F = geo.attributes._fur;
  const SI = geo.attributes.skinIndex, SW = geo.attributes.skinWeight, I = geo.index, nv = P.count, L = cfg.layers;
  const tri = []; for (let t = 0; t < I.count; t += 3) { const a = I.getX(t), b = I.getX(t + 1), c = I.getX(t + 2); if (F.getX(a) + F.getX(b) + F.getX(c) > 0) tri.push(a, b, c); }
  const oP = new Float32Array(nv * L * 3), oN = new Float32Array(nv * L * 3), oU = new Float32Array(nv * L * 2), oC = new Float32Array(nv * L * 4);
  const oJ = new Uint16Array(nv * L * 4), oW = new Float32Array(nv * L * 4), idx = new Uint32Array(tri.length * L), un = 1 / cfg.under;
  for (let l = 0; l < L; l++) {
    const f = (l + 1) / L;
    for (let i = 0; i < nv; i++) {
      const k = l * nv + i, len = F.getX(i), out = len * f + (len ? 0.0015 : 0), droop = len * f * f * 0.5, comb = len * f * 0.3;
      const nx = N.getX(i), ny = N.getY(i), nz = N.getZ(i);
      oP[k * 3] = P.getX(i) + nx * out - comb; oP[k * 3 + 1] = P.getY(i) + ny * out - droop; oP[k * 3 + 2] = P.getZ(i) + nz * out;
      oN[k * 3] = nx; oN[k * 3 + 1] = ny; oN[k * 3 + 2] = nz;
      if (UV) { oU[k * 2] = UV.getX(i); oU[k * 2 + 1] = UV.getY(i); }
      for (let j = 0; j < 4; j++) { oJ[k * 4 + j] = SI.getComponent(i, j); oW[k * 4 + j] = SW.getComponent(i, j); }
      const sh = (0.5 + 0.5 * f) * (1 + 0.08 * f * f) * un * 1.5;   // darker at the roots, lighter tips (the strand map darkens by about a third)
      oC[k * 4] = (C ? C.getX(i) : 0.4) * sh; oC[k * 4 + 1] = (C ? C.getY(i) : 0.3) * sh; oC[k * 4 + 2] = (C ? C.getZ(i) : 0.2) * sh;
      oC[k * 4 + 3] = len === 0 ? 0 : 1.08 - 0.55 * f;
    }
    for (let t = 0; t < tri.length; t++) idx[l * tri.length + t] = l * nv + tri[t];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(oP, 3)); g.setAttribute("normal", new THREE.BufferAttribute(oN, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(oU, 2)); g.setAttribute("color", new THREE.BufferAttribute(oC, 4));
  g.setAttribute("skinIndex", new THREE.BufferAttribute(oJ, 4)); g.setAttribute("skinWeight", new THREE.BufferAttribute(oW, 4));
  g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeBoundingSphere();
  const map = strands().clone(); map.repeat.set(cfg.scale, cfg.scale); map.needsUpdate = true;
  const mat = new THREE.MeshStandardMaterial({ map, vertexColors: true, alphaTest: 0.5, alphaToCoverage: true, roughness: 0.85, metalness: 0 });
  const c = { geo: g, mat, perLayer: tri.length, layers: L }; coats.set(kind, c); return c;
}

const FEET = { quad: ["ftL", "ftR", "htL", "htR"], fish: [] };

export class WildBody {
  constructor(assets, parent, kind, onReady) {
    this.kind = kind; this.t = Math.random() * 10; this.ph = Math.random() * 6; this.ready = false; this.seed = Math.random() * 100;
    assets.ready.then(() => assets.model("model." + kind)).then(({ scene }) => {
      const bones = {}; let body = null;
      scene.traverse(o => { if (o.isBone) bones[o.name] = o; if (o.isMesh) { o.frustumCulled = false; if (o.name === kind + "_body" || o.geometry?.attributes?._fur) body = o; } });
      scene.updateMatrixWorld(true);
      const inv = scene.matrixWorld.clone().invert(), M = new THREE.Matrix4();
      const restQ = b => { M.multiplyMatrices(inv, b.matrixWorld); const p = V(), q = Q(), s = V(); M.decompose(p, q, s); return q; };
      this.J = {};
      for (const n in bones) { const b = bones[n]; this.J[n] = { b, A: (b.parent?.isBone ? restQ(b.parent) : Q()).invert(), B: restQ(b), p0: b.position.clone() }; }
      const need = kind === "fish" ? ["head", "body1", "body2", "tail1"] : ["hips", "spine", "chest", "neck", "head", "upperarmL", "thighR", "hockL", "ftL", "htR"];
      for (const n of need) if (!this.J[n]) throw new Error(kind + " skeleton is missing " + n);
      // the feet's rest height above the ground, so planting puts each one back where it was modelled
      this.feet = (kind === "fish" ? [] : FEET.quad).map(n => { const p = V().setFromMatrixPosition(bones[n].matrixWorld).applyMatrix4(inv); return { b: bones[n], y0: p.y }; });
      const cfg = (body?.userData?.fur) || null;
      if (body && cfg && body.geometry.attributes._fur && body.isSkinnedMesh) {
        const c = coat(kind, body.geometry, cfg);
        const fur = new THREE.SkinnedMesh(c.geo, c.mat); fur.name = "fur"; fur.frustumCulled = false; fur.castShadow = false; fur.receiveShadow = true;
        body.parent.add(fur); fur.position.copy(body.position); fur.quaternion.copy(body.quaternion); fur.scale.copy(body.scale);
        fur.bind(body.skeleton, body.bindMatrix); this.fur = fur; this.coat = c;
      }
      this.model = scene; parent.add(scene); this.ready = true; onReady?.();
    }).catch(e => { this.failed = String(e?.message || e); console.warn(kind + " model unavailable, using the stand-in:", e); });
  }
  // Coat layers drawn (fewer on low graphics profiles); the geometry is shared per species.
  static setLayers(n) { for (const c of coats.values()) c.geo.setDrawRange(0, c.perLayer * Math.min(c.layers, Math.max(1, Math.round(n * c.layers / 14)))); }
  // the coat only matters up close: far away the body's own colours carry it
  setFurVisible(v) { if (this.fur) this.fur.visible = v; }
  feetPos() { return this.feet.map(f => ({ p: f.b.getWorldPosition(V()), y0: f.y0 })); }
  _set(n, d) { const j = this.J[n]; if (j) j.b.quaternion.copy(j.A).multiply(d).multiply(j.B); }
  update(dt, o) { if (!this.ready) return; this.t += dt; if (this.kind === "fish") this._swim(dt, o); else if (this.kind === "rabbit") this._hop(dt, o); else this._walk(dt, o); }

  // deer and boar: a walk with diagonal pairs; idle, the head goes down to graze and comes up to look about
  _walk(dt, { speed = 0, lie = 0, dead = false, time = 0, pitch = 0 }) {
    const deer = this.kind === "deer", S = dead ? 0 : Math.min(1, speed / (deer ? 1.4 : 1.1)), L = dead ? 0 : lie, st = 1 - L;
    const ph = (this.ph += dt * (deer ? 4.2 + 3 * S : 5.5 + 4 * S) * (S > 0.02 ? 1 : 0));
    const leg = o => { const c = Math.cos(ph + o), sw = Math.max(0, Math.sin(ph + o)); return { a: (deer ? 0.32 : 0.36) * c * S, f: (deer ? 0.85 : 0.7) * sw * S }; };
    const FL = leg(0), HR = leg(0.2), FR = leg(Math.PI), HL = leg(Math.PI + 0.2);
    this.model.position.y = -(deer ? 0.5 : 0.3) * L;
    this.pitch = (this.pitch ?? pitch) + (pitch - (this.pitch ?? pitch)) * Math.min(1, dt * 5); this.model.rotation.z = dead ? 0 : this.pitch;
    const breath = Math.sin(time * (deer ? 1.6 : 1.9) + this.seed) * 0.5 + 0.5;
    this._set("spine", rz(0.02 * breath));
    this._set("chest", rz(Math.sin(ph) * 0.025 * S));
    // grazing: a slow cycle of head down (feeding) and up (watching), only while standing still
    const cyc = Math.sin(time * 0.21 + this.seed), graze = dead ? 0 : Math.max(0, cyc) ** 0.6 * (1 - S) * st;
    const look = Math.sin(time * 0.53 + this.seed * 2) * 0.35 * (1 - graze) * (1 - S) * st;
    this._set("neck", rz(-(deer ? 1.05 : 0.45) * graze - 0.25 * L + 0.04 * S).multiply(ry(look)));
    this._set("head", rz(-(deer ? 0.35 : 0.2) * graze + 0.15 * L - Math.sin(ph * 2) * 0.03 * S));
    const flick = Math.max(0, Math.sin(time * 1.7 + this.seed * 3)) ** 12;
    this._set("earL", rx(-0.15 * flick)); this._set("earR", rx(0.15 * flick));
    this._set("tail1", rz(dead ? 0 : (deer ? 0.25 : 0.4) * Math.sin(time * 7) * flick));
    // legs: lying, the forelegs fold under the chest and the hind legs under the belly
    const mix = (a, b) => a * st + b * L, up = -(this.pitch || 0) * st;
    this._set("upperarmL", rz(mix(FL.a, 0.5) + up)); this._set("upperarmR", rz(mix(FR.a, 0.55) + up));
    this._set("forearmL", rz(mix(-FL.f * 0.5, -2.3))); this._set("forearmR", rz(mix(-FR.f * 0.5, -2.25)));
    this._set("frontpawL", rz(mix(-FL.f * 0.8, 0.3))); this._set("frontpawR", rz(mix(-FR.f * 0.8, 0.3)));
    this._set("thighL", rz(mix(HL.a, 0.9) + up)); this._set("thighR", rz(mix(HR.a, 0.85) + up));
    this._set("shinL", rz(mix(HL.f * 0.6, -1.5))); this._set("shinR", rz(mix(HR.f * 0.6, -1.45)));
    this._set("hockL", rz(mix(-HL.f * 0.6, 1.9))); this._set("hockR", rz(mix(-HR.f * 0.6, 1.85)));
    this._set("hindpawL", rz(mix(HL.f * 0.3, -0.2))); this._set("hindpawR", rz(mix(HR.f * 0.3, -0.2)));
  }

  // rabbit: bounds with the hind feet together while moving; sitting, the nose twitches and the ears turn
  _hop(dt, { speed = 0, lie = 0, dead = false, time = 0, pitch = 0 }) {
    const S = dead ? 0 : Math.min(1, speed / 0.9), L = dead ? 0 : lie;
    if (S > 0.05 || (this.hp ?? 0) % 1 > 0.02) this.hp = (this.hp ?? 0) + dt * 2.6 * Math.max(S, 0.6);
    const u = (this.hp ?? 0) % 1, air = Math.sin(Math.PI * Math.min(1, u / 0.65)) * (u < 0.65 ? 1 : 0), A = Math.min(1, S * 2) * (dead ? 0 : 1);
    this.lift = air * 0.09 * A;
    this.model.position.y = this.lift - 0.03 * L;
    this.pitch = (this.pitch ?? pitch) + (pitch - (this.pitch ?? pitch)) * Math.min(1, dt * 5);
    this.model.rotation.z = dead ? 0 : this.pitch + (air * 0.25 - (u > 0.65 ? 0.12 : 0)) * A;
    const twitch = Math.sin(time * 23) * 0.04 * (1 - A), turn = Math.sin(time * 0.7 + this.seed) * 0.3 * (1 - A);
    this._set("head", rz(twitch).multiply(ry(turn * 0.5)));
    this._set("neck", ry(turn * 0.4));
    this._set("earL", rx(-0.1 + Math.sin(time * 0.9 + this.seed) * 0.15).multiply(rz(-0.5 * L + air * 0.3 * A)));
    this._set("earR", rx(0.1 - Math.sin(time * 1.1 + this.seed) * 0.15).multiply(rz(-0.5 * L + air * 0.3 * A)));
    this._set("spine", rz(-air * 0.15 * A));
    // hind legs push off together and stretch out behind in the air; forelegs reach forward to land
    const push = air * A;
    for (const s of ["L", "R"]) {
      this._set("thigh" + s, rz(-0.7 * push)); this._set("shin" + s, rz(0.3 * push)); this._set("hock" + s, rz(-0.5 * push));
      this._set("upperarm" + s, rz(0.7 * push)); this._set("forearm" + s, rz(-0.2 * push));
    }
  }

  // fish: a travelling wave down the body, stronger and quicker when it darts; dead, it lies still
  _swim(dt, { speed = 0, dead = false, time = 0 }) {
    const S = dead ? 0 : Math.min(1, speed / 0.8), w = (this.ph += dt * (dead ? 0 : 5 + 9 * S)), a = dead ? 0 : 0.12 + 0.25 * S;
    this._set("head", ry(Math.sin(w) * a * 0.25));
    this._set("body1", ry(Math.sin(w - 0.9) * a * 0.5));
    this._set("body2", ry(Math.sin(w - 1.8) * a * 0.8));
    this._set("tail1", ry(Math.sin(w - 2.7) * a * 1.2));
    this.model.position.y = dead ? 0 : Math.sin(time * 0.8 + this.seed) * 0.02;
  }
}
