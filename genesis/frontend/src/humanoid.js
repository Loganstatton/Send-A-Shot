// The inhabitant's body. A realistic rigged human (assets/models/man.glb, built from MakeHuman's CC0 assets to
// match his seeded looks: olive skin, long reddish-brown hair and beard, pale blue eyes, a hide about the hips).
// Its skeleton is posed procedurally from only what the simulation reports (current action, asleep, blacked out,
// cold, what he wears and holds). No invented gestures. If the model cannot load, a simple stand-in figure is drawn
// and the diagnostics panel names the failed asset.
import * as THREE from "three";

const SKIN = 0xb8906a, HIDE = 0x6e4a2e, HAIR = 0x5a3322;
const Q = () => new THREE.Quaternion(), V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const qx = a => Q().setFromAxisAngle(V(1, 0, 0), a);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

function limb(len, r, mat) { // stand-in figure: pivot at the top, hangs down
  const g = new THREE.Group(), m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len - r * 2, 4, 8), mat);
  m.position.y = -len / 2; m.castShadow = true; g.add(m); return g;
}

export class Humanoid {
  constructor(assets) {
    // The pose rig: invisible groups in the figure's own space (+Z forward, +Y up, his left at +X). Poses are set on
    // these; the skeleton copies them. The stand-in meshes hang on the same groups.
    const skin = new THREE.MeshStandardMaterial({ color: SKIN, roughness: .8 });
    const r = this.root = new THREE.Group();
    const body = this.body = new THREE.Group(); body.position.y = 0.98; r.add(body);       // hips
    const torso = this.torso = new THREE.Group(); body.add(torso);
    const neck = this.neck = new THREE.Group(); neck.position.y = 0.66; torso.add(neck);
    this.armL = limb(0.62, 0.055, skin); this.armL.position.set(0.25, 0.58, 0); torso.add(this.armL);
    this.armR = limb(0.62, 0.055, skin); this.armR.position.set(-0.25, 0.58, 0); torso.add(this.armR);
    this.legL = limb(0.95, 0.075, skin); this.legL.position.set(0.1, -0.02, 0); body.add(this.legL);
    this.legR = limb(0.95, 0.075, skin); this.legR.position.set(-0.1, -0.02, 0); body.add(this.legR);
    const stand = this.stand = [];
    const add = (parent, m) => { m.castShadow = true; parent.add(m); stand.push(m); return m; };
    const chest = add(torso, new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 0.42, 4, 10), skin)); chest.position.y = 0.33; chest.scale.set(1.15, 1, .75);
    const head = add(neck, new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), skin)); head.position.y = 0.13; head.scale.set(.92, 1.08, 1);
    const hair = add(neck, new THREE.Mesh(new THREE.SphereGeometry(0.137, 14, 10, 0, Math.PI * 2, 0, 1.4), new THREE.MeshStandardMaterial({ color: HAIR, roughness: 1 }))); hair.position.y = 0.15; hair.rotation.x = -0.35;
    this.hideStand = add(torso, new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.23, 0.34, 12, 1, true), new THREE.MeshStandardMaterial({ color: HIDE, roughness: 1, side: THREE.DoubleSide })));
    this.hideStand.position.y = 0.36; this.hideStand.visible = false;
    const loin = add(body, new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.16, 12), new THREE.MeshStandardMaterial({ color: 0x5a3e28, roughness: 1 }))); loin.position.y = -0.02;
    for (const g of [this.armL, this.armR, this.legL, this.legR]) stand.push(g.children[0]);
    // something held in the right hand, only when he holds something
    this.tool = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.03, 0.7, 6), new THREE.MeshStandardMaterial({ color: 0x5a4430, roughness: 0.9 }));
    this.tool.castShadow = true; this.tool.position.set(0, -0.62, 0.1); this.tool.rotation.x = 1.3; this.tool.visible = false; this.armR.add(this.tool);

    this.pos = V(); this.target = V(); this.facing = 0; this.t = 0; this.moving = 0;
    this.act = "wait"; this.holds = false; this.lying = false; this.cold = 0; this.lie = 0; this.wearsHide = false;
    this.bend = { kL: 0, kR: 0, eL: 0.15, eR: 0.15, fL: 0, fR: 0 };
    this.model = null; this.modelState = assets ? "loading" : "none";
    if (assets) this._load(assets);
  }

  async _load(assets) {
    try {
      await assets.ready;
      const { scene } = await assets.model("model.man");
      this._rig(scene);
      this.modelState = "ready";
    } catch (e) {
      this.modelState = "failed"; console.warn("body model unavailable, using the stand-in figure:", e);
    }
  }

  // Measure the skeleton at rest and set up the copy from the pose rig to its bones.
  _rig(scene) {
    const bones = {}; scene.traverse(o => { if (o.isBone) bones[o.name] = o; });
    const need = ["pelvis", "spine_01", "spine_02", "spine_03", "neck_01", "head", "upperarm_l", "upperarm_r", "lowerarm_l", "lowerarm_r",
      "hand_r", "thigh_l", "thigh_r", "calf_l", "calf_r", "foot_l", "foot_r"];
    for (const n of need) if (!bones[n]) throw new Error("skeleton is missing " + n);
    scene.traverse(o => {
      if (!o.isMesh) return;
      o.frustumCulled = false;   // the skinned body moves well outside its rest bounds when he lies down
      const m = o.material;
      if (m.alphaTest > 0) m.alphaToCoverage = true;
      if (/hidewrap/.test(o.name)) this.hideMesh = o;
    });
    scene.updateMatrixWorld(true);
    const inv = scene.matrixWorld.clone().invert(), M = new THREE.Matrix4();
    const rest = b => { M.multiplyMatrices(inv, b.matrixWorld); const p = V(), q = Q(), s = V(); M.decompose(p, q, s); return { p, q }; };
    const R = {}; for (const n in bones) R[n] = rest(bones[n]);
    // each posed bone: local = inverse(parent rest) * delta * (own rest), with delta a rotation in the figure's space
    this.joints = {};
    for (const n of need) {
      const b = bones[n], pr = b.parent?.isBone ? rest(b.parent).q : Q();
      this.joints[n] = { b, A: pr.clone().invert(), B: R[n].q.clone(), q0: b.quaternion.clone() };
    }
    const pel = bones.pelvis; this.pelvis = { b: pel, p0: R.pelvis.p.clone(), parentInv: pel.parent ? M.multiplyMatrices(inv, pel.parent.matrixWorld).clone().invert() : new THREE.Matrix4() };
    // the model stands in an A-pose; these turn each arm and leg to hang straight down, as the pose rig's limbs do
    const dir = (a, b) => R[b].p.clone().sub(R[a].p).normalize();
    const hang = (a, b, x) => Q().setFromUnitVectors(dir(a, b), V(x, -1, 0).normalize());
    this.C = { armL: hang("upperarm_l", "lowerarm_l", 0.05), armR: hang("upperarm_r", "lowerarm_r", -0.05), legL: hang("thigh_l", "calf_l", 0.03), legR: hang("thigh_r", "calf_r", -0.03) };
    this.Ci = {}; for (const k in this.C) this.Ci[k] = this.C[k].clone().invert();
    this.thighLen = R.thigh_l.p.distanceTo(R.calf_l.p); this.shinLen = R.calf_l.p.distanceTo(R.foot_l.p) + R.foot_l.p.y;
    // the held thing sits across the right palm
    const holder = new THREE.Group(), hq = R.hand_r.q.clone().invert();
    holder.quaternion.copy(hq.clone().multiply(this.Ci.armR).multiply(qx(1.3)));
    holder.position.copy(V(0, -0.08, 0.03).applyQuaternion(hq.clone().multiply(this.Ci.armR)));
    bones.hand_r.add(holder); this.tool.position.set(0, 0, 0); this.tool.rotation.set(0, 0, 0); holder.add(this.tool);
    this.model = scene; this.root.add(scene);
    for (const m of this.stand) m.visible = false;
    if (this.hideMesh) this.hideMesh.visible = this.wearsHide;
  }

  setTarget(x, y, z, snap) {
    if (snap || this.pos.distanceTo(V(x, y, z)) > 60) { this.pos.set(x, y, z); this.root.position.copy(this.pos); }
    this.target.set(x, y, z);
  }
  setState(s) {
    const b = s?.being; if (!b) return;
    this.act = b.unconscious ? "out" : b.asleep ? "sleep" : (b.activity || "wait");
    this.lying = b.unconscious || b.asleep || b.lying;   // lying down to sleep counts, even before sleep comes
    this.cold = b.body ? Math.max(0, (0.3 - b.body.warmth) / 0.3) : 0;
    this.wearsHide = (b.held || []).some(h => /hide/i.test(h) && /wear/i.test(h));
    this.hideStand.visible = this.wearsHide && !this.model;
    if (this.hideMesh) this.hideMesh.visible = this.wearsHide;
    this.holds = (b.held || []).some(h => /branch|stick|spear|flint|stone|axe|knife|tool/i.test(h));
  }
  update(dt, world) {
    this.t += dt;
    // walk toward the simulation's position; the figure never goes anywhere the simulation did not put him
    const d = V().subVectors(this.target, this.pos); d.y = 0;
    const dist = d.length(), speed = 2.2;
    if (dist > 0.05) {
      const step = Math.min(dist, speed * dt * (dist > 8 ? dist / 4 : 1));
      this.pos.addScaledVector(d.normalize(), step);
      const want = Math.atan2(d.x, d.z); let da = want - this.facing; da = Math.atan2(Math.sin(da), Math.cos(da)); this.facing += da * Math.min(1, dt * 8);
    }
    this.moving += ((dist > 0.15 ? 1 : 0) - this.moving) * Math.min(1, dt * 6);
    this.pos.y = world.surfaceAt(this.pos.x, this.pos.z);
    this.root.position.copy(this.pos); this.root.rotation.y = this.facing;
    this.lie += ((this.lying ? 1 : 0) - this.lie) * Math.min(1, dt * 2);
    this.tool.visible = this.holds && this.lie < 0.3;   // lying down he has set it beside him
    this._pose(dt);
    if (this.model) this._skin();
  }

  // Knee bend that puts the foot on the ground under a hip at height h with the thigh swung forward by a.
  _knee(h, a) {
    const T = this.thighLen || 0.45, S = this.shinLen || 0.52, kh = h - T * Math.cos(a);
    return kh >= S ? Math.max(0, a) * 0.15 : a + Math.acos(clamp(kh / S, -1, 1));
  }

  _pose(dt) {
    const t = this.t, m = this.moving, a = this.act;
    const P = { torso: 0, neck: 0, aL: [0, 0, .08], aR: [0, 0, -.08], lL: 0, lR: 0, hy: 0.975, eL: 0.15, eR: 0.15, kL: null, kR: null };
    const breathe = Math.sin(t * 1.6) * 0.015;
    if (m > 0.05) { // walking: knees fold through the swing, elbows swing a little bent
      const ph = t * 7.5, s = Math.sin(ph) * 0.5 * m;
      P.lL = s; P.lR = -s; P.aL[0] = -s * .7; P.aR[0] = s * .7; P.hy = 0.965 + Math.abs(Math.cos(ph)) * 0.015 * m; P.torso = 0.05 * m;
      // the knee folds while the leg swings forward (its angle falling), and stays nearly straight while it carries him
      P.kL = m * (0.08 + 0.85 * Math.pow(Math.max(0, -Math.cos(ph)), 1.5)); P.kR = m * (0.08 + 0.85 * Math.pow(Math.max(0, Math.cos(ph)), 1.5));
      P.eL = 0.25 + Math.max(0, s) * 0.5; P.eR = 0.25 + Math.max(0, -s) * 0.5;
    } else switch (a) {
      case "dig": { const k = Math.sin(t * 4); P.torso = 0.9; P.hy = 0.62; P.lL = -1.2; P.lR = -0.6; P.aL = [-1.3 + k * .4, 0, .1]; P.aR = [-1.3 - k * .4, 0, -.1]; P.eL = 0.5 - k * .3; P.eR = 0.5 + k * .3; break; }
      case "eat": { const k = (Math.sin(t * 5) + 1) / 2; P.aR = [-1.0 + k * .2, 0.3, -.15]; P.eR = 1.9 + k * .4; P.neck = .2; break; }
      case "drink": { P.torso = 1.1; P.hy = 0.5; P.lL = -1.5; P.lR = -1.4; P.aL = [-1.1, 0, .2]; P.aR = [-1.1, 0, -.2]; P.eL = P.eR = 0.3; P.neck = -.3; break; }
      case "take": case "drop": case "put": case "plant": { const k = (Math.sin(t * 2.5) + 1) / 2; P.torso = .5 + k * .5; P.hy = 0.92 - k * .25; P.lL = -k * .5; P.lR = -k * .3; P.aR = [-1.0 - k * .5, 0, -.1]; P.eR = 0.2; break; }
      case "examine": case "mark": { P.neck = .35 + Math.sin(t * .8) * .1; P.aR = [-0.7, 0.2, -.2]; P.aL = [-0.6, -0.2, .2]; P.eL = P.eR = 1.4; P.torso = .15; break; }
      case "strike": case "carve": case "shape": case "cut": { const k = Math.abs(Math.sin(t * 6)); P.torso = .6; P.hy = .5; P.lL = -1.7; P.lR = -1.5; P.aR = [-1.2 + k * .7, 0, -.2]; P.aL = [-1.0, 0, .3]; P.eR = 0.9 - k * .5; P.eL = 0.8; break; }
      case "rub": { const k = Math.sin(t * 10) * .2; P.torso = .55; P.hy = .5; P.lL = -1.7; P.lR = -1.7; P.aR = [-1.0 + k, 0, -.3]; P.aL = [-1.0 - k, 0, .3]; P.eL = P.eR = 1.1; break; }
      case "build": case "bind": case "dismantle": { const k = Math.sin(t * 3); P.torso = .25; P.aR = [-1.9 + k * .3, 0, -.2]; P.aL = [-1.8 - k * .3, 0, .2]; P.eL = P.eR = 0.7; P.neck = -.2; break; }
      case "throw": { const k = Math.sin(t * 3); P.aR = [-2.3 + k, 0, -.2]; P.eR = 0.6 - k * .4; break; }
      case "speak": { P.neck = -.15 + Math.sin(t * 6) * .04; P.aR = [-.4, 0, -.3]; P.eR = 0.8; break; }
      case "rest": case "wait": case "reflect": { // sitting on the ground, knees up, forearms resting on them
        P.hy = 0.15; P.lL = -2.25; P.lR = -2.2; P.kL = 2.1; P.kR = 2.0; P.torso = .3;
        P.aL = [-.85, 0, .12]; P.aR = [-.85, 0, -.12]; P.eL = P.eR = 1.0; P.neck = a === "reflect" ? .25 : .05; break;
      }
    }
    // cold: arms wrapped around, shivering
    if (this.cold > 0.05 && m < 0.5 && !["dig", "drink", "strike", "rub", "build", "take"].includes(a)) { P.aL = [-.2, -1.35, .15]; P.aR = [-.2, 1.35, -.15]; P.eL = P.eR = 1.55; P.torso = Math.max(P.torso, .15); }
    const shiver = this.cold * Math.sin(t * 38) * 0.02;
    if (P.kL === null) { P.kL = this._knee(P.hy, -P.lL); P.kR = this._knee(P.hy, -P.lR); }
    const L = this.lie, lerp = (x, y) => x * (1 - L) + y * L, B = this.bend;
    const feet = (kL, kR) => { B.fL = clamp(-(this.legL.rotation.x + kL), -0.7, 0.9); B.fR = clamp(-(this.legR.rotation.x + kR), -0.7, 0.9); };
    // lying down blends over everything: asleep he curls on his side; blacked out he lies sprawled on his back
    if (a === "out") {
      this.body.position.y = P.hy * (1 - L) + 0.16 * L + breathe * (1 - L) * .3;
      this.body.rotation.set(-1.52 * L, 0, shiver);
      this.torso.rotation.x = P.torso * (1 - L) + breathe * L; this.torso.scale.set(1, 1, 1);
      this.neck.rotation.x = P.neck * (1 - L) - .2 * L; this.neck.rotation.z = shiver * 3;
      this.armL.rotation.set(lerp(P.aL[0], -.1), lerp(P.aL[1], 0), lerp(P.aL[2], .9));
      this.armR.rotation.set(lerp(P.aR[0], -.1), lerp(P.aR[1], 0), lerp(P.aR[2], -.6));
      this.legL.rotation.x = lerp(P.lL, -.1); this.legR.rotation.x = lerp(P.lR, .3);
      B.kL = lerp(P.kL, 0.15); B.kR = lerp(P.kR, 0.05); B.eL = lerp(P.eL, 0.3); B.eR = lerp(P.eR, 0.5);
      feet(B.kL, B.kR); B.fL = lerp(B.fL, 0.6); B.fR = lerp(B.fR, 0.5);
      return;
    }
    // sleep: slow deep breaths, about one every five seconds, and now and then a small shift of the legs
    const sb = Math.sin(t * 1.25), deep = (sb + 1) / 2, stir = Math.max(0, Math.sin(t * 0.13) - 0.97) * 12;
    this.body.position.y = P.hy * (1 - L) + 0.2 * L + breathe * (1 - L) * .3 + deep * 0.012 * L;
    this.body.rotation.set(0, 0, shiver * (1 - L) - 1.5 * L);
    this.torso.rotation.x = P.torso * (1 - L) + (0.32 + deep * 0.045) * L;
    this.torso.scale.set(1, 1, 1 + deep * 0.05 * L);
    this.neck.rotation.x = P.neck * (1 - L) + 0.38 * L; this.neck.rotation.z = shiver * 3 * (1 - L);
    this.armL.rotation.set(lerp(P.aL[0], -2.3), lerp(P.aL[1], 0), lerp(P.aL[2], 0.25));   // the lower arm folded up under his head
    this.armR.rotation.set(lerp(P.aR[0], -1.0), lerp(P.aR[1], 0), lerp(P.aR[2], -0.15)); // the upper arm resting across in front
    this.legL.rotation.x = lerp(P.lL, -1.15 + stir * 0.15); this.legR.rotation.x = lerp(P.lR, -0.85 - stir * 0.1);   // knees drawn up
    B.kL = lerp(P.kL, 1.7); B.kR = lerp(P.kR, 1.3); B.eL = lerp(P.eL, 2.1); B.eR = lerp(P.eR, 0.9);
    feet(B.kL, B.kR); B.fL = lerp(B.fL, 0.4); B.fR = lerp(B.fR, 0.4);
  }

  // Copy the pose rig onto the skeleton.
  _skin() {
    const J = this.joints, C = this.C, Ci = this.Ci, B = this.bend;
    const set = (n, delta) => { const j = J[n]; j.b.quaternion.copy(j.A).multiply(delta).multiply(j.B); };
    const conj = (k, r) => Ci[k].clone().multiply(r).multiply(C[k]);   // a bend in the hanging limb's frame, moved into the A-pose frame
    // hips: height and turn
    const pel = this.pelvis, hp = pel.p0.clone(); hp.y += this.body.position.y - 0.98;
    pel.b.position.copy(hp.applyMatrix4(pel.parentInv));
    set("pelvis", this.body.quaternion);
    // back and neck share the rig's single bends between their bones
    const third = Q().slerp(this.torso.quaternion, 1 / 3), half = Q().slerp(this.neck.quaternion, 0.5);
    set("spine_01", third); set("spine_02", third); set("spine_03", third);
    set("neck_01", half); set("head", half);
    set("upperarm_l", this.armL.quaternion.clone().multiply(C.armL)); set("upperarm_r", this.armR.quaternion.clone().multiply(C.armR));
    set("lowerarm_l", conj("armL", qx(-B.eL))); set("lowerarm_r", conj("armR", qx(-B.eR)));
    set("thigh_l", this.legL.quaternion.clone().multiply(C.legL)); set("thigh_r", this.legR.quaternion.clone().multiply(C.legR));
    set("calf_l", conj("legL", qx(B.kL))); set("calf_r", conj("legR", qx(B.kR)));
    set("foot_l", conj("legL", qx(B.fL))); set("foot_r", conj("legR", qx(B.fR)));
  }
}
