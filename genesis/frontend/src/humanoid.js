// The inhabitant's body: a simple procedural figure whose poses follow only what the simulation reports
// (current action, asleep, blacked out, cold). No invented gestures.
import * as THREE from "three";

const SKIN = 0xc79a76, HIDE = 0x6e4a2e, HAIR = 0x2a1d14;

function limb(len, r, mat) { // pivot at the top, hangs down
  const g = new THREE.Group(), m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len - r * 2, 4, 8), mat);
  m.position.y = -len / 2; m.castShadow = true; g.add(m); return g;
}

export class Humanoid {
  constructor() {
    const skin = new THREE.MeshStandardMaterial({ color: SKIN, roughness: .8 });
    this.skin = skin;
    const r = this.root = new THREE.Group();
    const body = this.body = new THREE.Group(); body.position.y = 0.98; r.add(body);       // hips
    const torso = this.torso = new THREE.Group(); body.add(torso);
    const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 0.42, 4, 10), skin); chest.position.y = 0.33; chest.scale.set(1.15, 1, .75); chest.castShadow = true; torso.add(chest);
    const neck = this.neck = new THREE.Group(); neck.position.y = 0.66; torso.add(neck);
    const head = this.head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), skin); head.position.y = 0.13; head.scale.set(.92, 1.08, 1); head.castShadow = true; neck.add(head);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.137, 14, 10, 0, Math.PI * 2, 0, 1.4), new THREE.MeshStandardMaterial({ color: HAIR, roughness: 1 })); hair.position.y = 0.15; hair.rotation.x = -0.35; neck.add(hair);
    this.hide = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.23, 0.34, 12, 1, true), new THREE.MeshStandardMaterial({ color: HIDE, roughness: 1, side: THREE.DoubleSide }));
    this.hide.position.y = 0.36; this.hide.visible = false; torso.add(this.hide);
    const loin = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.16, 12), new THREE.MeshStandardMaterial({ color: 0x5a3e28, roughness: 1 })); loin.position.y = -0.02; body.add(loin);
    this.armL = limb(0.62, 0.055, skin); this.armL.position.set(0.25, 0.58, 0); torso.add(this.armL);
    this.armR = limb(0.62, 0.055, skin); this.armR.position.set(-0.25, 0.58, 0); torso.add(this.armR);
    this.legL = limb(0.95, 0.075, skin); this.legL.position.set(0.1, -0.02, 0); body.add(this.legL);
    this.legR = limb(0.95, 0.075, skin); this.legR.position.set(-0.1, -0.02, 0); body.add(this.legR);
    // something held in the right hand, only when he holds something
    this.tool = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, 0.7, 5), new THREE.MeshStandardMaterial({ color: 0x5a4430 })); this.tool.position.set(0, -0.62, 0.1); this.tool.rotation.x = 1.3; this.tool.visible = false; this.armR.add(this.tool);
    this.pos = new THREE.Vector3(); this.target = new THREE.Vector3(); this.facing = 0; this.t = 0; this.moving = 0;
    this.act = "wait"; this.lying = false; this.cold = 0; this.lie = 0;
  }
  setTarget(x, y, z, snap) {
    if (snap || this.pos.distanceTo(new THREE.Vector3(x, y, z)) > 60) { this.pos.set(x, y, z); this.root.position.copy(this.pos); }
    this.target.set(x, y, z);
  }
  setState(s) {
    const b = s?.being; if (!b) return;
    this.act = b.unconscious ? "out" : b.asleep ? "sleep" : (b.activity || "wait");
    this.lying = b.unconscious || b.asleep;
    this.cold = b.body ? Math.max(0, (0.3 - b.body.warmth) / 0.3) : 0;
    this.hide.visible = (b.held || []).some(h => /hide/i.test(h) && /wear/i.test(h));
    this.tool.visible = (b.held || []).some(h => /branch|stick|spear|flint|stone|axe|knife|tool/i.test(h));
  }
  update(dt, world) {
    this.t += dt;
    // walk toward the simulation's position; the figure never goes anywhere the simulation did not put him
    const d = new THREE.Vector3().subVectors(this.target, this.pos); d.y = 0;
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
    this._pose(dt);
  }
  _pose() {
    const t = this.t, m = this.moving, a = this.act, P = { body: [0, 0, 0], torso: 0, neck: 0, aL: [0, 0, .08], aR: [0, 0, -.08], lL: 0, lR: 0, hy: 0.98 };
    const breathe = Math.sin(t * 1.6) * 0.015;
    if (m > 0.05) { // walking
      const s = Math.sin(t * 7.5) * 0.55 * m;
      P.lL = s; P.lR = -s; P.aL[0] = -s * .8; P.aR[0] = s * .8; P.hy = 0.98 + Math.abs(Math.cos(t * 7.5)) * 0.04 * m; P.torso = 0.06 * m;
    } else switch (a) {
      case "dig": { const k = Math.sin(t * 4); P.torso = 0.9; P.hy = 0.72; P.lL = -0.9; P.lR = -0.5; P.aL = [-1.4 + k * .4, 0, .1]; P.aR = [-1.4 - k * .4, 0, -.1]; break; }
      case "eat": { const k = (Math.sin(t * 5) + 1) / 2; P.aR = [-2.2 + k * .4, 0, -.25]; P.neck = .2; break; }
      case "drink": { P.torso = 1.1; P.hy = 0.62; P.lL = -1.2; P.lR = -1.2; P.aL = [-1.1, 0, .2]; P.aR = [-1.1, 0, -.2]; P.neck = -.3; break; }
      case "take": case "drop": case "put": case "plant": { const k = (Math.sin(t * 2.5) + 1) / 2; P.torso = .5 + k * .5; P.hy = 0.9 - k * .2; P.aR = [-1.0 - k * .6, 0, -.1]; break; }
      case "examine": case "mark": { P.neck = .35 + Math.sin(t * .8) * .1; P.aR = [-1.2, 0, -.3]; P.aL = [-1.0, 0, .3]; P.torso = .15; break; }
      case "strike": case "carve": case "shape": case "cut": { const k = Math.abs(Math.sin(t * 6)); P.torso = .7; P.hy = .55; P.lL = -1.6; P.lR = -1.6; P.aR = [-1.6 + k * .9, 0, -.2]; P.aL = [-1.3, 0, .3]; break; }
      case "rub": { const k = Math.sin(t * 10) * .2; P.torso = .6; P.hy = .55; P.lL = -1.6; P.lR = -1.6; P.aR = [-1.3 + k, 0, -.35]; P.aL = [-1.3 - k, 0, .35]; break; }
      case "build": case "bind": case "dismantle": { const k = Math.sin(t * 3); P.torso = .25; P.aR = [-2.4 + k * .3, 0, -.2]; P.aL = [-2.3 - k * .3, 0, .2]; P.neck = -.2; break; }
      case "throw": { const k = Math.sin(t * 3); P.aR = [-2.5 + k, 0, -.2]; break; }
      case "speak": { P.neck = -.15 + Math.sin(t * 6) * .04; P.aR = [-.4, 0, -.3]; break; }
      case "rest": case "wait": case "reflect": { P.hy = 0.48; P.lL = -1.5; P.lR = -1.5; P.torso = .2; P.aL = [-.7, 0, .15]; P.aR = [-.7, 0, -.15]; P.neck = a === "reflect" ? .25 : .1; break; }
    }
    // cold: arms wrapped around, shivering
    if (this.cold > 0.05 && m < 0.5 && !["dig", "drink", "strike", "rub", "build", "take"].includes(a)) { P.aL = [-.9, -.9, 1.1]; P.aR = [-.9, .9, -1.1]; }
    const shiver = this.cold * Math.sin(t * 38) * 0.02;
    // lying down blends over everything: asleep he curls on his side; blacked out he lies sprawled on his back
    const L = this.lie, lerp = (a, b) => a * (1 - L) + b * L;
    if (this.act === "out") {
      this.body.position.y = P.hy * (1 - L) + 0.16 * L + breathe * (1 - L) * .3;
      this.body.rotation.set(-1.52 * L, 0, shiver);
      this.torso.rotation.x = P.torso * (1 - L) + breathe * L;
      this.neck.rotation.x = P.neck * (1 - L) - .2 * L; this.neck.rotation.z = shiver * 3;
      this.armL.rotation.set(lerp(P.aL[0], -.1), lerp(P.aL[1], 0), lerp(P.aL[2], .9));
      this.armR.rotation.set(lerp(P.aR[0], -.1), lerp(P.aR[1], 0), lerp(P.aR[2], -.6));
      this.legL.rotation.x = lerp(P.lL, -.1); this.legR.rotation.x = lerp(P.lR, .3);
      return;
    }
    // sleep: slow deep breaths, about one every five seconds, and now and then a small shift of the legs
    const sb = Math.sin(t * 1.25), deep = (sb + 1) / 2, stir = Math.max(0, Math.sin(t * 0.13) - 0.97) * 12;
    this.body.position.y = P.hy * (1 - L) + 0.2 * L + breathe * (1 - L) * .3 + deep * 0.012 * L;
    this.body.rotation.set(0, 0, shiver * (1 - L) - 1.5 * L);
    this.torso.rotation.x = P.torso * (1 - L) + (0.32 + deep * 0.045) * L;
    this.torso.scale.set(1, 1, 1 + deep * 0.05 * L);
    this.neck.rotation.x = P.neck * (1 - L) + 0.38 * L; this.neck.rotation.z = shiver * 3 * (1 - L);
    this.armL.rotation.set(lerp(P.aL[0], -2.5), lerp(P.aL[1], 0), lerp(P.aL[2], 0.25));   // the lower arm folded up under his head
    this.armR.rotation.set(lerp(P.aR[0], -1.15), lerp(P.aR[1], 0), lerp(P.aR[2], -0.15)); // the upper arm resting across in front
    this.legL.rotation.x = lerp(P.lL, -1.05 + stir * 0.15); this.legR.rotation.x = lerp(P.lR, -0.8 - stir * 0.1);   // knees drawn up
  }
}
