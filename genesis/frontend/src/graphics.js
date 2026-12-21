// Graphics profiles, device detection, dynamic resolution and the measured diagnostics overlay.
// Everything reported in the diagnostics panel is measured in this browser; nothing is estimated or invented.

// What each profile turns on. The renderer reads these numbers; adding a feature means adding a field here.
export const PROFILES = {
  ultra: {
    label: "Ultra", hint: "Desktop with a strong graphics card. Full resolution, 4K shadows, densest vegetation, longest view.",
    pixelRatio: [1, 2], shadow: 4096, grass: 32, furLayers: 14, view: 1.0, aniso: 16, targetFps: 60, dynamic: true, post: true,
  },
  high: {
    label: "High", hint: "Most desktops and laptops. Sharp shadows, dense vegetation.",
    pixelRatio: [0.85, 1.5], shadow: 2048, grass: 18, furLayers: 12, view: 0.85, aniso: 8, targetFps: 60, dynamic: true, post: true,
  },
  mobileHigh: {
    label: "Mobile High", hint: "Recent phones and tablets. Soft shadows, lighter vegetation, shorter view.",
    pixelRatio: [0.75, 1.75], shadow: 1024, grass: 8, furLayers: 8, view: 0.65, aniso: 4, targetFps: 45, dynamic: true, post: false,
  },
  mobilePerf: {
    label: "Mobile Performance", hint: "Older phones or a hot battery. No shadows, sparse grass, lowest resolution.",
    pixelRatio: [0.6, 1], shadow: 0, grass: 3, furLayers: 5, view: 0.5, aniso: 2, targetFps: 30, dynamic: true, post: false,
  },
};
export const PROFILE_ORDER = ["ultra", "high", "mobileHigh", "mobilePerf"];
const LEGACY = { low: "mobilePerf", medium: "mobileHigh", high: "high", ultra: "ultra" };
export const profileId = q => PROFILES[q] ? q : (LEGACY[q] || "high");

// The GPU's own name, where the browser reveals it (Chrome/Edge/Firefox on desktop do; iOS says "Apple GPU").
export function gpuName(renderer) {
  try {
    const gl = renderer.getContext(), ext = gl.getExtension("WEBGL_debug_renderer_info");
    return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  } catch { return "unknown"; }
}
export const isMobileDevice = () => /iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent) && screen.width < 1400);

// Pick a starting profile from what the device says about itself. The person can always override it in Settings.
export function detectProfile(renderer) {
  const g = gpuName(renderer).toLowerCase(), mem = navigator.deviceMemory || 0, cores = navigator.hardwareConcurrency || 4;
  const software = /swiftshader|llvmpipe|software|basic render/.test(g);
  const why = [];
  let p;
  if (software) { p = "mobilePerf"; why.push("software renderer (no graphics card in use)"); }
  else if (isMobileDevice()) {
    const strong = /apple gpu/.test(g) ? (devicePixelRatio >= 3 && cores >= 6) || (mem >= 6) : /adreno \(tm\) (7[3-9]\d|8\d\d)|mali-g7[1-9]|mali-g[6-9]\d\d|immortalis|xclipse/.test(g) || mem >= 8;
    p = strong ? "mobileHigh" : "mobilePerf"; why.push("phone or tablet", strong ? "recent GPU" : "GPU unknown or modest");
  } else {
    const big = /rtx|radeon rx [5-9]\d{3}|rx [67]\d{3}|radeon pro|arc a[57]|apple m\d (pro|max|ultra)/.test(g);
    const integrated = /intel|uhd|iris|mali|adreno|apple m\d(?! (pro|max|ultra))|vega \d|radeon\(tm\) graphics/.test(g);
    p = big ? "ultra" : integrated ? "mobileHigh" : "high"; why.push(big ? "dedicated graphics card" : integrated ? "integrated graphics" : "desktop");
  }
  return { id: p, gpu: gpuName(renderer), why: why.join(", ") };
}

// Dynamic resolution: lowers the render scale when frames run late and raises it again when there is headroom.
// Only the 3D canvas is affected; the interface text always stays sharp.
export class DynamicResolution {
  constructor() { this.scale = 1; this.acc = 0; this.n = 0; this.cool = 0; this.enabled = true; }
  reset() { this.scale = 1; this.acc = 0; this.n = 0; this.cool = 1.5; }
  // dt in seconds (a real frame interval). Returns true when the scale changed.
  update(dt, profile) {
    if (!this.enabled || !profile.dynamic || dt <= 0 || dt > 0.5) return false;
    this.acc += dt; this.n++; this.cool -= dt;
    if (this.acc < 1.0 || this.cool > 0) return false;
    const ms = this.acc / this.n * 1000, budget = 1000 / profile.targetFps; this.acc = 0; this.n = 0;
    const [lo, hi] = profile.pixelRatio, max = Math.min(hi, devicePixelRatio || 1), min = Math.min(lo, max);
    const cur = this.scale * max;
    let next = cur;
    if (ms > budget * 1.2) next = Math.max(min, cur * 0.85);
    else if (ms < budget * 1.05 && cur < max) next = Math.min(max, cur * 1.08);  // vsync caps frames at the budget, so "on budget" means headroom
    if (Math.abs(next - cur) < 0.01) return false;
    this.scale = next / max; this.cool = 1.0; return true;
  }
}

// Rolling frame statistics: average, and the slowest 1% (what stutter feels like).
export class FrameStats {
  constructor(n = 240) { this.buf = new Float32Array(n); this.i = 0; this.full = false; }
  push(ms) { this.buf[this.i++] = ms; if (this.i >= this.buf.length) { this.i = 0; this.full = true; } }
  summary() {
    const a = Array.from(this.full ? this.buf : this.buf.subarray(0, this.i)); if (!a.length) return null;
    const avg = a.reduce((s, v) => s + v, 0) / a.length; a.sort((x, y) => y - x);
    return { avg, fps: 1000 / avg, worst1: a[Math.floor(a.length * 0.01)], n: a.length };
  }
}
