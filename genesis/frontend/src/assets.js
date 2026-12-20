// Asset library: loads the licensed models, textures and sky images listed in assets/manifest.json.
// Every file is stored on this server (nothing is fetched from third parties at run time), and every
// entry in the manifest names its source, author and licence. assets/LICENSES.md is generated from it.
//
// Loading never blocks the world: until an asset arrives, the renderer keeps drawing what it already has,
// and a failed asset is reported by name in the diagnostics panel instead of being hidden.
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";
import { EXRLoader } from "three/examples/jsm/loaders/EXRLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";

export class Assets {
  constructor(renderer, base = "assets/") {
    this.renderer = renderer; this.base = base;
    this.manifest = { assets: {} }; this.cache = new Map();
    this.loaded = new Set(); this.failed = new Map(); this.pending = new Set(); this.bytes = 0;
    this.draco = new DRACOLoader().setDecoderPath(base + "decoders/draco/");
    this.ktx2 = new KTX2Loader().setTranscoderPath(base + "decoders/basis/").detectSupport(renderer);
    this.gltf = new GLTFLoader().setDRACOLoader(this.draco).setKTX2Loader(this.ktx2).setMeshoptDecoder(MeshoptDecoder);
    this.tex = new THREE.TextureLoader(); this.hdr = new HDRLoader(); this.exr = new EXRLoader();
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.maxAniso = renderer.capabilities.getMaxAnisotropy();
    this.ready = fetch(base + "manifest.json", { cache: "no-store" }).then(r => r.ok ? r.json() : { assets: {} })
      .catch(() => ({ assets: {} })).then(m => { this.manifest = m; return m; });
  }
  has(id) { return !!this.manifest.assets?.[id]; }
  entry(id) { return this.manifest.assets?.[id]; }
  url(e) { return this.base + e.file + (e.hash ? "?v=" + e.hash : ""); }
  _track(id, p) {
    this.pending.add(id);
    return p.then(v => { this.pending.delete(id); this.loaded.add(id); this.bytes += this.entry(id)?.bytes || 0; return v; },
      err => { this.pending.delete(id); this.failed.set(id, String(err?.message || err)); console.warn("asset failed:", id, err); throw err; });
  }
  _once(id, make) {
    if (!this.cache.has(id)) {
      const p = this.ready.then(() => { const e = this.entry(id); if (!e) throw new Error("not in manifest"); return this._track(id, make(e)); });
      p.catch(() => {}); this.cache.set(id, p);
    }
    return this.cache.get(id);
  }
  // A glTF scene. Returns a fresh copy each call (skinned meshes get their own skeleton) plus the shared animations.
  async model(id) {
    const g = await this._once(id, e => this.gltf.loadAsync(this.url(e)));
    const scene = cloneSkinned(g.scene);
    scene.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    return { scene, animations: g.animations, entry: this.entry(id) };
  }
  // A texture. Colour maps are sRGB; data maps (normal, roughness, height, AO) stay linear.
  async texture(id, { repeat = null, aniso = 8 } = {}) {
    const t = await this._once(id, e => (e.file.endsWith(".ktx2") ? this.ktx2 : this.tex).loadAsync(this.url(e)));
    const e = this.entry(id), tex = t.clone(); tex.source = t.source;
    tex.colorSpace = e.color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.anisotropy = Math.min(aniso, this.maxAniso);
    if (repeat) tex.repeat.set(repeat, repeat);
    tex.needsUpdate = true; return tex;
  }
  // An HDR sky image, pre-filtered for image-based lighting (soft ambient light and reflections from a real sky).
  environment(id) {
    const key = "env:" + id;
    if (!this.cache.has(key)) {
      const p = this._once(id, e => (e.file.endsWith(".exr") ? this.exr : this.hdr).loadAsync(this.url(e)))
        .then(t => { t.mapping = THREE.EquirectangularReflectionMapping; const rt = this.pmrem.fromEquirectangular(t); t.dispose(); return rt.texture; });
      p.catch(() => {}); this.cache.set(key, p);
    }
    return this.cache.get(key);
  }
  report() {
    return { listed: Object.keys(this.manifest.assets || {}).length, loaded: [...this.loaded], failed: [...this.failed], pending: [...this.pending], bytes: this.bytes };
  }
}
