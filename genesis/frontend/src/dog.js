// Brown's body: a rigged shaggy dog (assets/models/dog.glb, modelled for GENESIS), posed procedurally from what the
// simulation reports about him: moving, asleep, dead. Model axes: +X nose, +Y up, +Z his right side.
import * as THREE from "three";

const Q = () => new THREE.Quaternion(), V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const rz = a => Q().setFromAxisAngle(V(0, 0, 1), a), ry = a => Q().setFromAxisAngle(V(0, 1, 0), a), rx = a => Q().setFromAxisAngle(V(1, 0, 0), a);

export class DogBody {
  constructor(assets, parent, onReady) {
    this.t = Math.random() * 10; this.speed = 0; this.ready = false;
    assets.ready.then(() => assets.model("model.dog")).then(({ scene }) => {
      const bones = {}; scene.traverse(o => { if (o.isBone) bones[o.name] = o; if (o.isMesh) { o.frustumCulled = false; if (o.material.alphaTest > 0) o.material.alphaToCoverage = true; if (o.name === "fur") this.fur = o; } });
      scene.updateMatrixWorld(true);
      const inv = scene.matrixWorld.clone().invert(), M = new THREE.Matrix4();
      const restQ = b => { M.multiplyMatrices(inv, b.matrixWorld); const p = V(), q = Q(), s = V(); M.decompose(p, q, s); return q; };
      this.J = {};
      for (const n in bones) { const b = bones[n]; this.J[n] = { b, A: (b.parent?.isBone ? restQ(b.parent) : Q()).invert(), B: restQ(b), p0: b.position.clone() }; }
      for (const n of ["hips", "spine", "chest", "neck", "head", "tail1", "upperarmL", "thighR", "hockL"]) if (!this.J[n]) throw new Error("dog skeleton is missing " + n);
      this.model = scene; parent.add(scene); this.ready = true; onReady?.();
    }).catch(e => { this.failed = String(e?.message || e); console.warn("dog model unavailable, using the stand-in:", e); });
  }
  // Coat layers drawn: fewer on low graphics profiles (each layer is one shell of the fur).
  setLayers(n) { if (!this.fur) return; const g = this.fur.geometry, x = this.fur.userData.layerIndices; if (x) g.setDrawRange(0, x * n); }
  paws() { return ["frontpawL", "frontpawR", "hindpawL", "hindpawR"].map(n => this.J[n].b.getWorldPosition(new THREE.Vector3())); }
  _set(n, d) { const j = this.J[n]; if (j) j.b.quaternion.copy(j.A).multiply(d).multiply(j.B); }
  // moving: 0..1; lie: 0..1 (asleep, chin on paws); dead: lying still on his side (the parent group is turned)
  update(dt, { speed = 0, lie = 0, dead = false, time = 0, pitch = 0 }) {
    if (!this.ready) return;
    this.t += dt;
    const t = this.t, S = dead ? 0 : Math.min(1, speed / 1.2), L = dead ? 0 : lie, st = 1 - L;   // dead: the group lies him on his side, legs out
    // gait: a walk with diagonal pairs, quicker strides at a trot
    const ph = (this.ph = (this.ph || 0) + dt * (5 + 4 * S) * (S > 0.02 ? 1 : 0));
    const leg = (o) => { const c = Math.cos(ph + o), sw = Math.max(0, Math.sin(ph + o)); return { a: 0.38 * c * S, f: 0.9 * sw * S }; };
    const FL = leg(0), HR = leg(0.15), FR = leg(Math.PI), HL = leg(Math.PI + 0.15);
    const breath = Math.sin(time * 2.1 + 1) * 0.5 + 0.5;
    // body: lowered to the ground when lying, a slight bob while walking
    const hips = this.J.hips, drop = 0.32 * L - Math.abs(Math.sin(ph)) * 0.012 * S;
    hips.b.position.copy(hips.p0); this.model.position.y = -drop;
    this.pitch = (this.pitch ?? pitch) + (pitch - (this.pitch ?? pitch)) * Math.min(1, dt * 5); this.model.rotation.z = dead ? 0 : this.pitch;   // follows the slope under his feet
    this._set("hips", rz(-0.05 * L));
    this._set("spine", rz(0.03 * breath * L));
    this._set("chest", rz(0.04 * L + Math.sin(ph) * 0.03 * S));
    // head: carried up and looking about; lying, the chin rests on the forepaws
    const look = Math.sin(time * 0.37 + 2) * 0.25 * st * (1 - S);
    this._set("neck", rz(-0.55 * L + 0.05 * S).multiply(ry(look)));
    this._set("head", rz(0.25 * L - Math.sin(ph * 2) * 0.03 * S));
    this._set("earL", rx(-0.1 + Math.sin(ph * 2) * 0.08 * S)); this._set("earR", rx(0.1 - Math.sin(ph * 2) * 0.08 * S));
    // tail: wags while he is up; curled round beside him when he lies down; still when dead
    const wag = dead ? 0 : Math.sin(time * 9) * 0.35 * st;
    this._set("tail1", ry(wag + 0.7 * L).multiply(rz(-0.3 * st + 0.35 * L)));
    this._set("tail2", ry(wag * 0.8 + 0.6 * L)); this._set("tail3", ry(wag * 0.6 + 0.5 * L));
    // legs: standing and walking blend into lying with the forelegs stretched forward and the hind legs folded under
    const mix = (a, b) => a * st + b * L, up = -(this.pitch || 0) * st;   // legs kept upright on a slope
    this._set("upperarmL", rz(mix(FL.a, 1.15) + up)); this._set("upperarmR", rz(mix(FR.a, 1.1) + up));
    this._set("forearmL", rz(mix(-FL.f * 0.4, 0.25))); this._set("forearmR", rz(mix(-FR.f * 0.4, 0.3)));
    this._set("frontpawL", rz(mix(-FL.f, 0.1))); this._set("frontpawR", rz(mix(-FR.f, 0.1)));
    this._set("thighL", rz(mix(HL.a, 0.75) + up)); this._set("thighR", rz(mix(HR.a, 0.7) + up));
    this._set("shinL", rz(mix(HL.f * 0.7, -1.9))); this._set("shinR", rz(mix(HR.f * 0.7, -1.85)));
    this._set("hockL", rz(mix(-HL.f * 0.5, 1.45))); this._set("hockR", rz(mix(-HR.f * 0.5, 1.4)));
    this._set("hindpawL", rz(mix(HL.f * 0.4, -0.2))); this._set("hindpawR", rz(mix(HR.f * 0.4, -0.2)));
  }
}
