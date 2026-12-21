// Atmosphere: a moving cloud deck driven by the simulation's weather, and the camera's post-processing (ambient
// occlusion in creases and contact points, then tone mapping).
// Everything here is generated in the browser; nothing is downloaded.
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";

// ------------------------------------------------------------------ clouds
// One large layer high over the land, following the camera. Its cover, darkness and drift come from the weather the
// simulation reports (cloud 0..1, wind, rain/storm/snow/fog); light comes from the sun's real direction and colour.
export class CloudDeck {
  constructor(scene) {
    this.u = {
      time: { value: 0 }, cover: { value: 0.3 }, dark: { value: 0 }, wind: { value: new THREE.Vector2(1, 0.3) },
      sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color(1, 1, 1) }, skyCol: { value: new THREE.Color(0.6, 0.7, 0.8) },
      day: { value: 1 }, horizon: { value: new THREE.Color(0.7, 0.75, 0.8) }, offset: { value: new THREE.Vector2() },
    };
    const m = new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
      vertexShader: `varying vec3 vW; varying vec2 vUv; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `uniform float time, cover, dark, day; uniform vec2 wind, offset; uniform vec3 sunDir, sunCol, skyCol, horizon; varying vec3 vW; varying vec2 vUv;
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
        float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++) { s += a * n(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; } return s; }
        void main(){
          vec2 p = (vW.xz + offset) * 0.0016 + wind * time * 0.004;
          float base = fbm(p + fbm(p * 0.5 + 3.0) * 0.6);
          float th = 1.0 - cover;                                    // more cover, lower threshold
          float d = smoothstep(th - 0.08, th + 0.22, base);
          if (d < 0.003) discard;
          // light: thin edges glow with the sun behind them; thick cores are greyer; rain clouds are dark underneath
          float thick = smoothstep(th, th + 0.45, fbm(p * 1.7 + 5.0) * 0.5 + base * 0.6);
          vec3 lit = mix(vec3(1.0), sunCol, 0.35) * (0.55 + 0.45 * day);
          vec3 shade = mix(skyCol * 0.9, vec3(0.42, 0.45, 0.5), dark) * (0.35 + 0.65 * day);
          vec3 col = mix(lit, shade, clamp(thick * (0.55 + dark * 0.45), 0.0, 1.0));
          // fade into the horizon haze far away, so the deck never shows an edge
          vec3 toC = vW - cameraPosition; float dist = length(toC.xz);
          float edge = 1.0 - smoothstep(1100.0, 1900.0, dist);
          col = mix(col, horizon, smoothstep(500.0, 1700.0, dist) * 0.7);
          gl_FragColor = vec4(col, d * edge * (0.75 + 0.25 * dark));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(4200, 4200, 1, 1).rotateX(Math.PI / 2), m);
    this.mesh.renderOrder = -1; this.mesh.frustumCulled = false; scene.add(this.mesh);
    this.drift = new THREE.Vector2();
  }
  // weather: { cloud, wind, kind }; light: sun direction/colour, sky and horizon colours, daylight 0..1
  update(dt, cam, wx, light) {
    const u = this.u, kind = wx.kind || "clear", wet = kind === "rain" || kind === "storm" || kind === "snow";
    const want = Math.min(0.97, 0.12 + (wx.cloud ?? 0.2) * 0.8 + (wet ? 0.12 : 0) + (kind === "storm" ? 0.1 : 0));
    u.cover.value += (want - u.cover.value) * Math.min(1, dt * 0.3);
    const dk = kind === "storm" ? 1 : kind === "rain" ? 0.75 : kind === "snow" ? 0.45 : kind === "fog" ? 0.4 : Math.max(0, (wx.cloud ?? 0) - 0.6);
    u.dark.value += (dk - u.dark.value) * Math.min(1, dt * 0.3);
    u.time.value += dt * (0.4 + (wx.wind ?? 0.2) * 2.5);
    this.mesh.position.set(cam.x, 380, cam.z);   // the deck follows the camera; the pattern is laid out in world space, so it stays put
    u.sunDir.value.copy(light.sunDir); u.sunCol.value.copy(light.sunCol); u.skyCol.value.copy(light.sky); u.horizon.value.copy(light.horizon); u.day.value = light.day;
  }
}

// ------------------------------------------------------------------ post-processing
// Used on the stronger graphics profiles only. Ambient occlusion is worked out at half resolution from the depth the
// scene already wrote (so cut-out leaves and grass shade correctly), then softened, and the final pass tone-maps and
// converts to the screen's colours.
class HalfGTAO extends GTAOPass { setSize(w, h) { super.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1)); } }

export class PostFX {
  constructor(renderer, scene, camera) {
    this.renderer = renderer; this.scene = scene; this.camera = camera;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const mk = () => { const t = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: renderer.capabilities.isWebGL2 ? 4 : 0 });
      t.depthTexture = new THREE.DepthTexture(size.x, size.y); t.depthTexture.type = THREE.UnsignedIntType; return t; };
    this.composer = new EffectComposer(renderer, mk());
    this.composer.renderTarget2.dispose(); this.composer.renderTarget2 = mk(); this.composer.readBuffer = this.composer.renderTarget1; this.composer.writeBuffer = this.composer.renderTarget2;
    this.composer.addPass(new RenderPass(scene, camera));
    this.ao = new HalfGTAO(scene, camera, size.x, size.y, { depthTexture: this.composer.renderTarget1.depthTexture });
    this.ao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.5, thickness: 1.2, scale: 1.0, samples: 12 });
    this.ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
    this.ao.blendIntensity = 0.85;
    this.composer.addPass(this.ao);
    this.composer.addPass(new OutputPass());
    this.enabled = true;
  }
  setSize(w, h, ratio) { this.composer.setPixelRatio(ratio); this.composer.setSize(w, h); }
  render(dt) {
    // the depth the AO reads is whichever buffer the scene was just drawn into
    const d = this.composer.readBuffer.depthTexture;
    if (this.ao.depthTexture !== d) { this.ao.depthTexture = d; this.ao.gtaoMaterial.uniforms.tDepth.value = d; this.ao.pdMaterial.uniforms.tDepth.value = d; }
    this.composer.render(dt);
  }
  dispose() { this.composer.dispose(); this.ao.dispose(); }
}
