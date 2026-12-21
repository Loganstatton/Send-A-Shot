// Environment kit: photographed (scanned) rocks, branches, logs, stones, ferns, shrubs and grass from
// Poly Haven (CC0), reduced for the browser and packed into three files (assets/env/*.glb, see assets/LICENSES.md).
// Each piece is available by name as a geometry (based at its origin, resting on y = 0) and its photographed material.
// Until the packs arrive the world keeps its simple shapes; if a pack fails it says so in the diagnostics.
import * as THREE from "three";

const PACKS = ["env.rocks", "env.debris", "env.plants"];

export class EnvKit {
  constructor(assets) {
    this.parts = {}; this.failed = [];
    this.ready = assets.ready.then(() => Promise.all(PACKS.map(id => assets.model(id).then(({ scene }) => {
      scene.updateMatrixWorld(true);
      scene.traverse(o => {
        if (!o.isMesh) return;
        // the files store positions and UVs as compressed integers; widen them to plain floats before resizing anything
        const g = new THREE.BufferGeometry(); if (o.geometry.index) g.setIndex(o.geometry.index.clone());
        for (const [k, a] of Object.entries(o.geometry.attributes)) {
          const n = a.count, sz = a.itemSize, f = new Float32Array(n * sz);
          for (let i = 0; i < n; i++) for (let j = 0; j < sz; j++) f[i * sz + j] = a.getComponent(i, j);
          g.setAttribute(k, new THREE.BufferAttribute(f, sz));
        }
        g.applyMatrix4(o.matrixWorld); g.computeBoundingBox(); g.computeBoundingSphere();
        const m = o.material;
        if (m.alphaTest > 0 || m.transparent) { m.transparent = false; m.alphaTest = Math.max(0.45, m.alphaTest); m.alphaToCoverage = true; m.side = THREE.DoubleSide; }
        this.parts[o.name] = { geo: g, mat: m, size: g.boundingBox.getSize(new THREE.Vector3()) };
      });
    }).catch(e => { this.failed.push(id); console.warn("environment pack unavailable:", id, e); }))))
      .then(() => { this.ok = Object.keys(this.parts).length > 0; return this; });
  }
  has(n) { return !!this.parts[n]; }
  get(n) { return this.parts[n]; }
  // the names of every piece whose name starts with the prefix ("rock" → rockA … rockL)
  family(prefix) { return Object.keys(this.parts).filter(n => n.startsWith(prefix)).sort(); }
}
