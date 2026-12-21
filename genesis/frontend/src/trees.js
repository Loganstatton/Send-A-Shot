// Forest: realistic trees and bushes for every tree and bush the simulation has, generated once in the browser with
// ez-tree (MIT, Daniel Greenheck) and drawn as shared, instanced shapes. Bark and leaf textures come from the asset
// library (CC0 / MIT, see assets/LICENSES.md). Trees near the camera use full detail; distant ones a lighter version.
// Which shape a tree gets follows the simulation: its size picks small/medium/large, winter and dead trees lose
// their leaves, and season tints the canopy. Nothing is drawn that the simulation does not have.
import * as THREE from "three";
import { Tree, TreePreset } from "ez-tree-src";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const hash = n => { n = (n ^ 61) ^ (n >>> 16); n = n + (n << 3); n = n ^ (n >>> 4); n = Math.imul(n, 0x27d4eb2d); n = n ^ (n >>> 15); return (n >>> 0) / 4294967296; };

// species → preset per size class, the bark/leaf textures, and the height (world units) the shape is scaled to
const SPECIES = {
  pine: { presets: ["Pine Small", "Pine Medium", "Pine Large"], bark: "pine", leaves: "pine", heights: [5.5, 8.5, 11] },
  oak: { presets: ["Oak Small", "Oak Medium", "Oak Large"], bark: "oak", leaves: "oak", heights: [4.5, 7, 9] },
  ash: { presets: ["Ash Small", "Ash Medium", "Ash Large"], bark: "oak", leaves: "ash", heights: [4.5, 7.5, 9.5] },
  aspen: { presets: ["Aspen Small", "Aspen Medium", "Aspen Large"], bark: "oak", leaves: "ash", heights: [5, 8, 10.5] },
  bush: { presets: ["Bush 1", "Bush 2"], bark: "oak", leaves: "oak", heights: [1.5, 1.7] },
};
const SEASON_TINT = { broad: { autumn: "#d8a24a", spring: "#c9e09a" }, pine: { winter: "#b8c4b4" }, bush: { autumn: "#c49a52", winter: "#8f8a6a" } };

function lighter(json) { // the middle-distance version: fewer rings, segments and twigs, fewer but larger leaf cards
  const j = structuredClone(json), b = j.branch;
  for (const k of Object.keys(b.sections)) b.sections[k] = Math.max(2, Math.round(b.sections[k] * 0.3));
  for (const k of Object.keys(b.segments)) b.segments[k] = Math.max(3, Math.round(b.segments[k] * 0.4));
  for (const k of Object.keys(b.children)) if (+k >= 1) b.children[k] = Math.max(1, Math.round(b.children[k] * 0.6));
  j.leaves.count = Math.max(2, Math.round(j.leaves.count * 0.5)); j.leaves.size *= 1.6;
  return j;
}
function generate(name, seed, far) {
  const t = new Tree(); const json = structuredClone(TreePreset[name]); json.seed = seed;
  t.loadFromJson(far ? lighter(json) : json);
  const b = t.branchesMesh.geometry, l = t.leavesMesh.geometry;
  t.branchesMesh.material.dispose(); t.leavesMesh.material.dispose();
  return { b, l };
}

export class Forest {
  constructor(scene, assets, renderer) {
    this.scene = scene; this.assets = assets; this.renderer = renderer; this.impostors = new Map(); this.root = new THREE.Group(); scene.add(this.root);
    this.time = { value: 0 }; this.wind = { value: 0.3 };
    this.shapes = new Map(); this.meshes = []; this.items = []; this.ready = false; this.nearDist = 70;
    this._materials();
  }
  _materials() {
    const A = this.assets, tex = (id, o) => A.texture(id, o).catch(() => null), waits = [];
    this.bark = {}; this.leaf = {};
    for (const b of ["pine", "oak"]) {
      const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 });
      waits.push(Promise.all(["color", "normal", "roughness", "ao"].map(k => tex(`bark.${b}.${k}`))).then(([c, n, r, ao]) => {
        Object.assign(m, { map: c, normalMap: n, roughnessMap: r, aoMap: ao }); m.needsUpdate = true;
      }));
      this.bark[b] = m;
    }
    for (const l of ["pine", "oak", "ash"]) {
      const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, side: THREE.DoubleSide, alphaTest: 0.45, alphaToCoverage: true, transparent: false });
      waits.push(tex(`leaves.${l}`, { aniso: 4 }).then(t => { if (t) { t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; m.map = t; m.needsUpdate = true; } }));
      // wind: leaves sway with height and a per-tree phase; the simulation's wind sets how hard
      m.onBeforeCompile = sh => {
        sh.uniforms.uTime = this.time; sh.uniforms.uWind = this.wind;
        sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nuniform float uTime; uniform float uWind;")
          .replace("#include <begin_vertex>", `#include <begin_vertex>
#ifdef USE_INSTANCING
  vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
#else
  vec3 ip = vec3(0.0);
#endif
  float ph = ip.x * 0.37 + ip.z * 0.53, hgt = max(transformed.y, 0.0);
  float sw = (sin(uTime * 1.3 + ph) * 0.6 + sin(uTime * 2.9 + ph * 1.7 + transformed.x) * 0.25) * uWind * hgt * 0.012;
  transformed.x += sw; transformed.z += sw * 0.6;
  transformed += normal * sin(uTime * 6.0 + transformed.y * 3.0 + ph) * 0.015 * uWind;`);
      };
      m.customProgramCacheKey = () => "leaf-wind";
      this.leaf[l] = m;
    }
    // once every texture is in, distant trees can be baked into pictures; rebuild so they are used
    Promise.all(waits).then(() => { this.texturesReady = true; if (this.args) this.build(...this.args); });
  }
  // A picture of a tree shape, seen from the side, on two crossed upright cards: what a tree looks like far away.
  _impostor(sp, size, bare) {
    const key = sp + size + (bare ? "b" : "");
    if (this.impostors.has(key)) return this.impostors.get(key);
    if (!this.texturesReady || !this.renderer) return null;
    const sh = this._shape(sp, size, false), S = SPECIES[sp];
    const sc = new THREE.Scene(); const dl = new THREE.DirectionalLight(0xffffff, 1.2); dl.position.set(0.3, 1, 1); sc.add(new THREE.HemisphereLight(0xffffff, 0x8a8070, 2.2), dl);
    const bm = new THREE.Mesh(sh.b, this.bark[S.bark]); sc.add(bm);
    if (!bare) { const lm = new THREE.Mesh(sh.l, this.leaf[S.leaves].clone()); lm.material.onBeforeCompile = () => {}; lm.material.alphaToCoverage = false; sc.add(lm); }
    const box = new THREE.Box3().setFromObject(sc), w = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * 1.04, h = (box.max.y - box.min.y) * 1.02;
    const cam = new THREE.OrthographicCamera(-w / 2, w / 2, box.max.y + h * 0.01, box.min.y, 0.1, 200); cam.position.set(0, 0, 60); cam.lookAt(0, 0, 0);
    const H = 256, W = Math.max(64, Math.min(256, Math.round(H * w / h / 16) * 16));
    const rt = new THREE.WebGLRenderTarget(W, H, { samples: 4 }); rt.texture.colorSpace = THREE.SRGBColorSpace;
    const r = this.renderer, prevT = r.getRenderTarget(), prevC = r.getClearColor(new THREE.Color()), prevA = r.getClearAlpha(), prevS = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false; r.setRenderTarget(rt); r.setClearColor(0x000000, 0); r.clear(); r.render(sc, cam);
    r.setRenderTarget(prevT); r.setClearColor(prevC, prevA); r.shadowMap.autoUpdate = prevS;
    // the same tree seen from straight above, laid flat at canopy height, for map and bird's-eye views
    const D = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * 1.02;
    const camTop = new THREE.OrthographicCamera(-D / 2, D / 2, D / 2, -D / 2, 0.1, 400); camTop.position.set(0, box.max.y + 50, 0); camTop.up.set(0, 0, -1); camTop.lookAt(0, 0, 0);
    const rtTop = new THREE.WebGLRenderTarget(128, 128, { samples: 4 }); rtTop.texture.colorSpace = THREE.SRGBColorSpace;
    r.shadowMap.autoUpdate = false; r.setRenderTarget(rtTop); r.setClearColor(0x000000, 0); r.clear(); r.render(sc, camTop);
    r.setRenderTarget(prevT); r.setClearColor(prevC, prevA); r.shadowMap.autoUpdate = prevS;
    const topY = bare ? box.max.y * 0.8 : (sh.canopy.y + sh.canopy.h * 0.25);
    const topGeo = new THREE.PlaneGeometry(D, D).rotateX(-Math.PI / 2).translate(0, topY, 0);
    const topMat = new THREE.MeshStandardMaterial({ map: rtTop.texture, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.9 });
    const card = (rot) => { const g = new THREE.PlaneGeometry(w, h).translate(0, (box.min.y + box.max.y) / 2, 0); g.rotateY(rot); return g; };
    const geo = mergeGeometries([card(0), card(Math.PI / 2)]); const nz = geo.attributes.normal;
    for (let i = 0; i < nz.count; i++) nz.setXYZ(i, 0, 1, 0);   // lit like the canopy top, the same from every side
    const mat = new THREE.MeshStandardMaterial({ map: rt.texture, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.9 });
    const imp = { geo, mat, rt, topGeo, topMat, rtTop }; this.impostors.set(key, imp); return imp;
  }
  // one shared shape per species / size / detail level, generated on demand and scaled to its height
  _shape(species, size, far) {
    const key = species + size + (far ? "f" : "n");
    if (this.shapes.has(key)) return this.shapes.get(key);
    const S = SPECIES[species], name = S.presets[Math.min(size, S.presets.length - 1)];
    const { b, l } = generate(name, 1000 + size * 17 + species.length * 131, far);
    b.computeBoundingBox(); const bb = b.boundingBox, h = bb.max.y - bb.min.y || 1, k = S.heights[Math.min(size, S.heights.length - 1)] / h;
    b.scale(k, k, k); l.scale(k, k, k); b.translate(0, -bb.min.y * k - 0.05, 0); l.translate(0, -bb.min.y * k - 0.05, 0);
    l.computeBoundingBox(); const lb = l.boundingBox;
    const shape = { b, l, canopy: { y: (lb.min.y + lb.max.y) / 2, r: Math.max(lb.max.x - lb.min.x, lb.max.z - lb.min.z) * 0.35, h: lb.max.y - lb.min.y }, tris: (b.index.count + l.index.count) / 3 };
    this.shapes.set(key, shape); return shape;
  }
  static speciesOf(p) {
    if (p.k !== "tree") return "bush";
    const r = hash(p.id * 11); return r < 0.38 ? "pine" : r < 0.62 ? "oak" : r < 0.82 ? "ash" : "aspen";
  }
  static sizeOf(p) { if (p.k !== "tree") return Math.floor(hash(p.id * 3) * 2); const s = p.sz ?? 1; return s < 0.6 ? 0 : s < 1.0 ? 1 : 2; }
  canopyOf(p) { const sp = Forest.speciesOf(p), sh = this._shape(sp, Forest.sizeOf(p), false); return sh.canopy; }

  // (Re)build all instanced meshes from the simulation's plants. place(p) → [x,y,z] on the ground.
  build(plants, season, place, profile) {
    this.args = [plants, season, place, profile]; this.ready = false;
    for (const m of this.meshes) { this.root.remove(m); m.dispose(); }
    this.meshes = []; this.groups = new Map(); this.profile = profile;
    this.nearDist = profile.grass >= 32 ? 70 : profile.grass >= 18 ? 55 : profile.grass >= 8 ? 38 : 24;
    this.midDist = this.nearDist * 2.4;
    const tint = new THREE.Color(), o = new THREE.Object3D();
    for (const p of plants) {
      const sp = Forest.speciesOf(p), size = Forest.sizeOf(p);
      const bare = p.b || (season === "winter" && sp !== "pine");
      const key = sp + size + (bare ? "b" : "");
      if (!this.groups.has(key)) this.groups.set(key, { sp, size, bare, list: [] });
      const [x, y, z] = place(p);
      const s = (p.k === "tree" ? 0.8 + (p.sz ?? 1) * 0.22 : 0.85 + (p.sz ?? 1) * 0.2) * (0.9 + hash(p.id) * 0.2);
      o.position.set(x, y, z); o.rotation.set(0, hash(p.id * 5) * 6.283, 0); o.scale.setScalar(s); o.updateMatrix();
      const fam = sp === "pine" ? "pine" : sp === "bush" ? "bush" : "broad";
      tint.set(SEASON_TINT[fam]?.[season] || "#ffffff").multiplyScalar(0.88 + hash(p.id * 13) * 0.24);
      if (p.b) tint.set("#5a4a3a");
      this.groups.get(key).list.push({ m: o.matrix.clone(), c: tint.clone(), pos: new THREE.Vector3(x, y, z) });
    }
    for (const g of this.groups.values()) {
      const S = SPECIES[g.sp], n = g.list.length; g.lod = [];
      for (const far of [false, true]) {
        const sh = this._shape(g.sp, g.size, far);
        const bm = new THREE.InstancedMesh(sh.b, this.bark[S.bark], n), lm = g.bare ? null : new THREE.InstancedMesh(sh.l, this.leaf[S.leaves], n);
        for (const m of [bm, lm]) if (m) {
          m.castShadow = profile.shadow > 0 && (!far || profile.shadow >= 2048); m.receiveShadow = true; m.count = 0; m.frustumCulled = false;
          this.root.add(m); this.meshes.push(m);
        }
        if (lm) g.list.forEach((t, i) => lm.setColorAt(i, t.c));
        g.lod.push({ bm, lm });
      }
      const imp = this._impostor(g.sp, g.size, g.bare);
      if (imp) {
        const im = new THREE.InstancedMesh(imp.geo, imp.mat, n); im.count = 0; im.frustumCulled = false; im.castShadow = profile.shadow >= 2048; im.receiveShadow = true;
        const it = new THREE.InstancedMesh(imp.topGeo, imp.topMat, n); it.count = 0; it.frustumCulled = false; it.receiveShadow = true;
        g.list.forEach((t, i) => { im.setColorAt(i, t.c); it.setColorAt(i, t.c); }); this.root.add(im, it); this.meshes.push(im, it); g.imp = im; g.impTop = it;
      } else g.imp = g.impTop = null;
    }
    this.lastSplit = -1; this.ready = true;
  }
  // every few frames: trees close to the camera get full detail, the rest the light version
  update(dt, camPos, wind) {
    this.time.value += dt; this.wind.value += ((0.15 + (wind ?? 0.2) * 1.4) - this.wind.value) * Math.min(1, dt);
    if (!this.ready) return;
    if (this.lastPos && this.lastPos.distanceToSquared(camPos) < 16 && this.lastSplit >= 0) return;
    this.lastPos = (this.lastPos || new THREE.Vector3()).copy(camPos); this.lastSplit = 1;
    const nd2 = this.nearDist * this.nearDist, md2 = this.midDist * this.midDist;
    for (const g of this.groups.values()) {
      if (!g.lod) continue;
      const [N, F] = g.lod, I = g.imp; let n = 0, f = 0, k = 0;
      for (const t of g.list) {
        const d2 = t.pos.distanceToSquared(camPos);
        if (I && d2 >= md2) { I.setMatrixAt(k, t.m); I.setColorAt(k, t.c); g.impTop.setMatrixAt(k, t.m); g.impTop.setColorAt(k++, t.c); continue; }
        const near = d2 < nd2, L = near ? N : F, i = near ? n++ : f++;
        L.bm.setMatrixAt(i, t.m); if (L.lm) { L.lm.setMatrixAt(i, t.m); L.lm.setColorAt(i, t.c); }
      }
      for (const [L, c] of [[N, n], [F, f]]) {
        L.bm.count = c; L.bm.instanceMatrix.needsUpdate = true;
        if (L.lm) { L.lm.count = c; L.lm.instanceMatrix.needsUpdate = true; if (L.lm.instanceColor) L.lm.instanceColor.needsUpdate = true; }
      }
      if (I) for (const M of [I, g.impTop]) { M.count = k; M.instanceMatrix.needsUpdate = true; if (M.instanceColor) M.instanceColor.needsUpdate = true; }
    }
  }
}
