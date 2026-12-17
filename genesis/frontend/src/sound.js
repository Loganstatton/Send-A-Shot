// World sound, synthesised in the browser (no recordings, nothing to license).
// Every sound follows something the simulation reports: wind and weather, water near the camera, fire, his footsteps.
export class Sound {
  constructor(world) { this.world = world; this.ctx = null; this.vol = 0.6; }
  enable(vol) {
    this.vol = vol ?? this.vol;
    if (!this.ctx) {
      const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
      const ctx = this.ctx = new C();
      const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
      let b = 0; for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; b = (b + 0.02 * w) / 1.02; d[i] = b * 3.5; } // brown-ish noise
      const white = ctx.createBuffer(1, len, ctx.sampleRate), wd = white.getChannelData(0); for (let i = 0; i < len; i++) wd[i] = Math.random() * 2 - 1;
      this.master = ctx.createGain(); this.master.connect(ctx.destination);
      const loop = (buffer, type, freq, q) => {
        const s = ctx.createBufferSource(); s.buffer = buffer; s.loop = true;
        const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
        const g = ctx.createGain(); g.gain.value = 0; s.connect(f).connect(g).connect(this.master); s.start(); return { g, f };
      };
      this.wind = loop(buf, "lowpass", 500, 0.7);
      this.rain = loop(white, "highpass", 2200, 0.4);
      this.water = loop(buf, "bandpass", 700, 0.6);
      this.fire = loop(white, "bandpass", 1500, 2);
      this.white = white;
    }
    this.ctx.resume(); this.on = true; this.setVolume(this.vol);
  }
  disable() { this.on = false; if (this.master) this.master.gain.value = 0; }
  setVolume(v) { this.vol = v; if (this.master && this.on) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.2); }
  update(S) {
    if (!this.on || !this.ctx || !S) return;
    const w = this.world, t = this.ctx.currentTime, k = S.weather?.kind, wind = S.weather?.wind ?? 0.2;
    const camH = w.camera.position.y - w.surfaceAt(w.camera.position.x, w.camera.position.z);
    const near = Math.max(0, 1 - camH / 160);
    this.wind.g.gain.setTargetAtTime((0.08 + wind * 0.35 + (k === "storm" ? 0.25 : 0)) * (0.5 + (1 - near) * 0.5), t, 1);
    this.wind.f.frequency.setTargetAtTime(300 + wind * 700, t, 1);
    this.rain.g.gain.setTargetAtTime(k === "rain" ? 0.12 * near : k === "storm" ? 0.2 * near : 0, t, 1);
    // water: how much sea, lake or river lies around the point the camera looks at
    let water = 0;
    if (w.map) {
      const c = w.toTile(w.controls.target.x, w.controls.target.z);
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const r = w.map.terrain[c.y + dy]; if (r && "~or".includes(r[c.x + dx])) water++; }
    }
    this.water.g.gain.setTargetAtTime(Math.min(1, water / 20) * 0.18 * near, t, 1);
    let fire = 0;
    for (const f of w.fires.values()) fire = Math.max(fire, 1 - f.g.position.distanceTo(w.controls.target) / 40);
    this.fire.g.gain.setTargetAtTime(Math.max(0, fire) * 0.08 * near, t, 0.5);
    clearInterval(this.steps);
    if (w.being.moving > 0.5 && near > 0.6) this.steps = setInterval(() => this._step(), 420);
  }
  _step() {
    if (!this.on || this.world.being.moving < 0.5) return clearInterval(this.steps);
    const ctx = this.ctx, s = ctx.createBufferSource(); s.buffer = this.white;
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 500 + Math.random() * 300;
    const g = ctx.createGain(), t = ctx.currentTime; g.gain.setValueAtTime(0.18, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    s.connect(f).connect(g).connect(this.master); s.start(t, Math.random()); s.stop(t + 0.15);
  }
  thunder() {
    if (!this.on || !this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + 0.4 + Math.random() * 1.5, s = ctx.createBufferSource(); s.buffer = this.white;
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(60, t + 3);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.8, t + 0.08); g.gain.exponentialRampToValueAtTime(0.001, t + 3.5);
    s.connect(f).connect(g).connect(this.master); s.start(t); s.stop(t + 3.6);
  }
}
