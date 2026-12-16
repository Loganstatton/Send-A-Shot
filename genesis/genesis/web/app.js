/* Genesis observatory. Draws what the Python simulation reports; computes nothing about the minds. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const params = new URLSearchParams(location.search);
  if (params.get("key")) localStorage.setItem("genesisKey", params.get("key"));
  const KEY = params.get("key") || localStorage.getItem("genesisKey") || "";

  async function api(path, body) {
    const opt = { headers: { "X-Genesis-Key": KEY } };
    if (body !== undefined) { opt.method = "POST"; opt.body = JSON.stringify(body); opt.headers["Content-Type"] = "application/json"; }
    const r = await fetch(path, opt);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || r.statusText);
    return j;
  }

  // ------------------------------------------------------------------ state
  const S = {
    frame: null, world: null, terrain: null, things: [], cam: { x: 56, y: 42, z: 7 }, follow: "A",
    labels: false, tab: "subjects", sel: { mind: "A", knowledge: "A", memory: "A" },
    voiceTarget: "both", dlg: "speech", logs: { dialogue: 0, history: 0 }, status: null, frameN: 0,
  };
  const KINDS = ["tree", "bush_red", "bush_purple", "boulder", "fire", "carcass", "rabbit", "deer", "wolf", "fish",
    "branch", "stone", "flint", "flake", "grass_tuft", "berry_red", "berry_purple", "fruit", "mushroom_brown",
    "mushroom_pale", "meat", "bone", "hide", "ash", "composite"];
  const TCOL = { D: [22, 52, 92], S: [40, 92, 132], R: [52, 112, 160], s: [196, 178, 128], g: [78, 122, 62],
    d: [112, 96, 66], f: [44, 88, 48], h: [120, 112, 96], m: [92, 90, 92], c: [30, 26, 28], b: [44, 40, 36] };
  const TS = 8;

  // ------------------------------------------------------------------ world
  async function loadWorld() {
    const w = await api("/api/world");
    S.world = w;
    const c = document.createElement("canvas");
    c.width = w.w * TS; c.height = w.h * TS;
    const g = c.getContext("2d");
    const img = g.createImageData(c.width, c.height);
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let y = 0; y < w.h; y++) for (let x = 0; x < w.w; x++) {
      const t = w.terrain[y * w.w + x];
      const col = TCOL[t] || [255, 0, 255];
      for (let py = 0; py < TS; py++) for (let px = 0; px < TS; px++) {
        const n = (rnd() - 0.5) * (t === "D" || t === "S" ? 8 : 18);
        const i = ((y * TS + py) * c.width + (x * TS + px)) * 4;
        img.data[i] = col[0] + n; img.data[i + 1] = col[1] + n; img.data[i + 2] = col[2] + n; img.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    // cave mouths and river ripples
    for (let y = 0; y < w.h; y++) for (let x = 0; x < w.w; x++) {
      const t = w.terrain[y * w.w + x];
      if (t === "c") { g.fillStyle = "#000"; g.beginPath(); g.ellipse(x * TS + 4, y * TS + 5, 3.5, 2.6, 0, 0, 7); g.fill(); }
      if (t === "R") { g.strokeStyle = "rgba(200,230,255,.25)"; g.beginPath(); g.moveTo(x * TS + 1, y * TS + 4); g.lineTo(x * TS + 6, y * TS + 3); g.stroke(); }
    }
    S.terrain = c;
  }

  // ----------------------------------------------------------------- canvas
  const cv = $("#view"), ctx = cv.getContext("2d");
  function resize() {
    const r = cv.getBoundingClientRect(), d = window.devicePixelRatio || 1;
    cv.width = Math.max(1, r.width * d); cv.height = Math.max(1, r.height * d);
    ctx.setTransform(d, 0, 0, d, 0, 0);
  }
  new ResizeObserver(resize).observe(cv);
  const view = () => { const r = cv.getBoundingClientRect(); return { w: r.width, h: r.height }; };
  const toScreen = (x, y) => { const v = view(); return [(x - S.cam.x) * S.cam.z + v.w / 2, (y - S.cam.y) * S.cam.z + v.h / 2]; };
  const toWorld = (sx, sy) => { const v = view(); return [(sx - v.w / 2) / S.cam.z + S.cam.x, (sy - v.h / 2) / S.cam.z + S.cam.y]; };
  const rainDrops = Array.from({ length: 140 }, () => [Math.random(), Math.random(), Math.random()]);

  function draw(t) {
    requestAnimationFrame(draw);
    const v = view();
    ctx.fillStyle = "#3a3d42"; ctx.fillRect(0, 0, v.w, v.h); // the grey nothing beyond the world
    if (!S.terrain || !S.frame) return;
    const f = S.frame;
    if (S.follow) {
      const a = f.agents.find((a) => a.id === S.follow);
      if (a) { S.cam.x += (a.x + 0.5 - S.cam.x) * 0.15; S.cam.y += (a.y + 0.5 - S.cam.y) * 0.15; }
    }
    const z = S.cam.z;
    const [ox, oy] = toScreen(0, 0);
    ctx.imageSmoothingEnabled = z < TS;
    ctx.drawImage(S.terrain, ox, oy, S.world.w * z, S.world.h * z);
    const pulse = (Math.sin(t / 140) + 1) / 2;
    for (const [id, kc, x, y, flag] of S.things) {
      const k = KINDS[kc];
      const [sx, sy] = toScreen(x + 0.5, y + 0.5);
      if (sx < -20 || sy < -20 || sx > v.w + 20 || sy > v.h + 20) continue;
      drawThing(k, sx, sy, z, flag, pulse, id);
      if (S.labels && z >= 10 && !["tree"].includes(k)) {
        ctx.fillStyle = "rgba(255,255,255,.7)"; ctx.font = "9px sans-serif"; ctx.fillText(k.replace("_", " "), sx + z * 0.4, sy - z * 0.3);
      }
    }
    // night, with light around fires
    const dark = Math.min(0.78, (1 - f.daylight) * 0.8);
    if (dark > 0.02) {
      const lc = getLight(v);
      lc.g.globalCompositeOperation = "source-over";
      lc.g.clearRect(0, 0, v.w, v.h);
      lc.g.fillStyle = `rgba(6,10,28,${dark})`; lc.g.fillRect(0, 0, v.w, v.h);
      lc.g.globalCompositeOperation = "destination-out";
      for (const [, kc, x, y, flag] of S.things) {
        if (KINDS[kc] !== "fire") continue;
        const [sx, sy] = toScreen(x + 0.5, y + 0.5), r = z * (4 + 3 * flag) * (0.95 + 0.05 * pulse);
        const gr = lc.g.createRadialGradient(sx, sy, 0, sx, sy, r);
        gr.addColorStop(0, "rgba(0,0,0,1)"); gr.addColorStop(1, "rgba(0,0,0,0)");
        lc.g.fillStyle = gr; lc.g.beginPath(); lc.g.arc(sx, sy, r, 0, 7); lc.g.fill();
      }
      ctx.drawImage(lc.c, 0, 0, v.w, v.h);
    }
    for (const a of f.agents) drawAgent(a, z); // observer always sees the subjects
    if (["rain", "storm", "snow"].includes(f.weather)) {
      ctx.strokeStyle = f.weather === "snow" ? "rgba(255,255,255,.8)" : "rgba(170,200,255,.45)";
      ctx.fillStyle = "rgba(255,255,255,.85)";
      const n = f.weather === "storm" ? 140 : 80, sp = f.weather === "snow" ? 0.0002 : 0.0012;
      for (let i = 0; i < n; i++) {
        const d = rainDrops[i]; const x = d[0] * v.w, y = ((d[1] + t * sp * (0.7 + d[2])) % 1) * v.h;
        if (f.weather === "snow") { ctx.fillRect(x, y, 2, 2); } else { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 2, y + 9); ctx.stroke(); }
      }
    }
    placeBubbles();
  }
  let light = null;
  function getLight(v) {
    if (!light) { const c = document.createElement("canvas"); light = { c, g: c.getContext("2d") }; }
    if (light.c.width !== Math.round(v.w) || light.c.height !== Math.round(v.h)) { light.c.width = v.w; light.c.height = v.h; }
    return light;
  }

  function dot(x, y, r, col) { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, Math.max(0.8, r), 0, 7); ctx.fill(); }
  function drawThing(k, x, y, z, flag, pulse, id) {
    const u = z / 8;
    switch (k) {
      case "tree": {
        const alive = flag & 1;
        dot(x + u, y + u * 1.5, 4.2 * u, "rgba(0,0,0,.25)");
        dot(x, y, 4 * u, alive ? "#2f6b34" : "#3b3430");
        if (alive) dot(x - u, y - u, 2.4 * u, "#3e8344");
        if (flag & 2) { dot(x + 1.5 * u, y + u, 0.9 * u, "#e2d35a"); dot(x - 1.2 * u, y + 1.5 * u, 0.9 * u, "#e2d35a"); }
        break;
      }
      case "bush_red": case "bush_purple":
        dot(x, y, 2.6 * u, "#3d7a3a");
        for (let i = 0; i < Math.min(flag, 6); i++) dot(x + Math.cos(i * 2.1) * 1.6 * u, y + Math.sin(i * 2.1) * 1.6 * u, 0.6 * u, k === "bush_red" ? "#e0403a" : "#6a3c8c");
        break;
      case "boulder": dot(x, y, 3.2 * u, "#7d7d80"); dot(x - u, y - u, 1.4 * u, "#97979b"); break;
      case "fire": {
        const r = (2 + 2.5 * flag) * u * (0.85 + 0.2 * pulse);
        const g = ctx.createRadialGradient(x, y, 0, x, y, r * 2.4);
        g.addColorStop(0, "rgba(255,220,120,.9)"); g.addColorStop(0.4, "rgba(255,120,40,.6)"); g.addColorStop(1, "rgba(255,80,20,0)");
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r * 2.4, 0, 7); ctx.fill();
        dot(x, y, r * 0.6, "#fff3c0");
        break;
      }
      case "carcass": dot(x, y, 2 * u, "#6b3b33"); break;
      case "rabbit": dot(x, y, 1.3 * u, "#cbb89a"); dot(x + 0.9 * u, y - 0.9 * u, 0.5 * u, "#cbb89a"); break;
      case "deer": dot(x, y, 2 * u, "#a0703f"); dot(x + 1.6 * u, y - 1.1 * u, 0.9 * u, "#a0703f"); break;
      case "wolf": dot(x, y, 1.9 * u, "#5d6168"); dot(x + 1.5 * u, y - 0.4 * u, 1 * u, "#5d6168"); dot(x + 1.7 * u, y - 0.6 * u, 0.3 * u, "#e8e070"); break;
      case "fish": if (pulse > 0.3) dot(x + Math.sin(id) * 2 * u, y, 0.8 * u, "rgba(220,235,255,.8)"); break;
      case "branch": ctx.strokeStyle = "#8a5d33"; ctx.lineWidth = Math.max(1, u); ctx.beginPath(); ctx.moveTo(x - 2 * u, y + u); ctx.lineTo(x + 2 * u, y - u); ctx.stroke(); break;
      case "stone": dot(x, y, 1.3 * u, "#9a9a9a"); break;
      case "flint": dot(x, y, 1.1 * u, "#2c3036"); break;
      case "flake": dot(x, y, 0.7 * u, "#c9d6e3"); break;
      case "grass_tuft": dot(x, y, 0.9 * u, "#b7c46a"); break;
      case "berry_red": dot(x, y, 0.6 * u, "#e0403a"); break;
      case "berry_purple": dot(x, y, 0.6 * u, "#6a3c8c"); break;
      case "fruit": dot(x, y, 0.9 * u, "#e2d35a"); break;
      case "mushroom_brown": dot(x, y, 0.8 * u, "#8a6a4a"); break;
      case "mushroom_pale": dot(x, y, 0.8 * u, "#e6dcd0"); break;
      case "meat": dot(x, y, 0.9 * u, "#b0443a"); break;
      case "bone": dot(x, y, 0.7 * u, "#efe8d8"); break;
      case "hide": dot(x, y, 1.1 * u, "#8f6d4c"); break;
      case "ash": dot(x, y, 0.8 * u, "#777"); break;
      default: ctx.strokeStyle = "#e0b070"; ctx.lineWidth = Math.max(1, u); ctx.strokeRect(x - u, y - u, 2 * u, 2 * u);
    }
  }
  function drawAgent(a, z) {
    const [x, y] = toScreen(a.x + 0.5, a.y + 0.5);
    const col = a.id === "A" ? "#f2b45a" : "#8db8ff";
    const r = Math.max(4, z * 0.55);
    ctx.globalAlpha = a.alive ? 1 : 0.45;
    if (a.thinking) { ctx.strokeStyle = col; ctx.globalAlpha *= 0.5; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, r + 5 + Math.sin(performance.now() / 200) * 2, 0, 7); ctx.stroke(); ctx.globalAlpha = a.alive ? 1 : 0.45; }
    dot(x, y, r + 2, "#0b0f14"); dot(x, y, r, col);
    if (a.asleep) { ctx.fillStyle = "#fff"; ctx.font = `${Math.max(9, z)}px sans-serif`; ctx.fillText("z", x + r, y - r); }
    ctx.fillStyle = "#fff"; ctx.font = "bold 11px sans-serif"; ctx.textAlign = "center";
    ctx.fillText(a.name ? `${a.id} · ${a.name}` : a.id, x, y + r + 13); ctx.textAlign = "start";
    ctx.globalAlpha = 1;
  }
  const lastSaid = { A: null, B: null };
  function placeBubbles() {
    if (!S.frame) return;
    for (const a of S.frame.agents) {
      const el = $("#thought" + a.id);
      const said = lastSaid[a.id];
      const fresh = said && S.frame.tick - said.tick < 90;
      if ((!a.thought && !fresh) || !a.alive) { el.classList.add("hidden"); continue; }
      const [x, y] = toScreen(a.x + 0.5, a.y);
      const v = view();
      if (x < 0 || x > v.w || y < 0 || y > v.h) { el.classList.add("hidden"); continue; }
      el.classList.remove("hidden"); el.className = "bubble " + a.id;
      el.style.left = Math.min(Math.max(x, 90), v.w - 90) + "px"; el.style.top = Math.max(y - 12, 60) + "px";
      el.innerHTML = (a.thought ? esc(a.thought.slice(0, 140)) : "") + (fresh ? `<span class="say">“${esc(said.words.slice(0, 120))}”</span>` : "");
    }
  }

  // --------------------------------------------------------- pan / zoom / tap
  const ptrs = new Map(); let pinch = null, downAt = null;
  cv.addEventListener("pointerdown", (e) => { cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.offsetX, e.offsetY]); downAt = [e.offsetX, e.offsetY, performance.now()]; });
  cv.addEventListener("pointermove", (e) => {
    if (!ptrs.has(e.pointerId)) return;
    const prev = ptrs.get(e.pointerId); ptrs.set(e.pointerId, [e.offsetX, e.offsetY]);
    if (ptrs.size === 2) {
      const [p, q] = Array.from(ptrs.values()); const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (pinch) zoomBy(d / pinch, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2); pinch = d;
    } else if (ptrs.size === 1) {
      const dx = e.offsetX - prev[0], dy = e.offsetY - prev[1];
      if (Math.abs(e.offsetX - downAt[0]) + Math.abs(e.offsetY - downAt[1]) > 6) setFollow("");
      S.cam.x -= dx / S.cam.z; S.cam.y -= dy / S.cam.z;
    }
  });
  const up = (e) => {
    ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null;
    if (downAt && Math.abs(e.offsetX - downAt[0]) + Math.abs(e.offsetY - downAt[1]) < 6 && performance.now() - downAt[2] < 400) tap(e.offsetX, e.offsetY);
    downAt = null;
  };
  cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
  cv.addEventListener("wheel", (e) => { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.offsetX, e.offsetY); }, { passive: false });
  function zoomBy(f, sx, sy) {
    const [wx, wy] = toWorld(sx, sy);
    S.cam.z = Math.min(40, Math.max(2, S.cam.z * f));
    const [nx, ny] = toWorld(sx, sy); S.cam.x += wx - nx; S.cam.y += wy - ny;
  }
  function tap(sx, sy) {
    if (!S.frame) return;
    const [wx, wy] = toWorld(sx, sy);
    const a = S.frame.agents.find((a) => Math.hypot(a.x + 0.5 - wx, a.y + 0.5 - wy) < Math.max(1.5, 12 / S.cam.z));
    if (a) { setFollow(a.id); selectAgent(a.id); showTab("mind"); }
  }
  $("#zoomIn").onclick = () => { const v = view(); zoomBy(1.4, v.w / 2, v.h / 2); };
  $("#zoomOut").onclick = () => { const v = view(); zoomBy(1 / 1.4, v.w / 2, v.h / 2); };
  $("#labelsBtn").onclick = (e) => { S.labels = !S.labels; e.target.classList.toggle("on", S.labels); };
  function setFollow(id) { S.follow = id; $$("[data-follow]").forEach((b) => b.classList.toggle("on", b.dataset.follow === id)); }
  $$("[data-follow]").forEach((b) => (b.onclick = () => setFollow(b.dataset.follow)));
  setFollow("A");
  $("#panelToggle").onclick = () => { document.body.classList.toggle("sheet-up"); };

  // ------------------------------------------------------------------ tabs
  function showTab(name) {
    S.tab = name;
    $$("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === name));
    $$(".tab").forEach((t) => t.classList.toggle("on", t.id === "tab-" + name));
    refreshTab(true);
  }
  $$("#tabs button").forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
  function selectAgent(id) { for (const k of Object.keys(S.sel)) S.sel[k] = id; $$(".seg[data-sel] button").forEach((b) => b.classList.toggle("on", b.dataset.a === id)); }
  $$(".seg[data-sel] button").forEach((b) => (b.onclick = () => { selectAgent(b.dataset.a); refreshTab(true); }));

  // -------------------------------------------------------------- controls
  $("#playBtn").onclick = async () => { if (!S.frame) return; await api("/api/control", { paused: !S.frame.paused }); poll(); };
  $("#speedSel").onchange = (e) => api("/api/control", { speed: parseFloat(e.target.value) });

  // ----------------------------------------------------------------- polling
  async function poll() {
    try {
      const withThings = S.frameN++ % 2 === 0 || !S.things.length;
      const f = await api("/api/frame?things=" + (withThings ? 1 : 0));
      if (f.things) S.things = f.things;
      if (!S.world || f.terrain_rev !== S.world.rev || (S.frame && S.frame.experiment !== f.experiment)) await loadWorld();
      if (S.frame && S.frame.experiment !== f.experiment) { S.logs = { dialogue: 0, history: 0 }; $("#dialogue").innerHTML = ""; $("#history").innerHTML = ""; }
      S.frame = f;
      renderTop(f);
      if (S.tab === "subjects") renderSubjects(f);
    } catch (e) {
      if (String(e.message).includes("access key")) banner("This observatory needs the access key printed in the Genesis window (open the full link with ?key=…).");
      else banner("Lost contact with the simulation: " + e.message);
    }
  }
  function banner(t) { const b = $("#banner"); if (!t) { b.classList.add("hidden"); return; } b.textContent = t; b.classList.remove("hidden"); }
  function renderTop(f) {
    const hh = Math.floor(f.hour), mm = Math.floor((f.hour % 1) * 60);
    $("#clock").textContent = `Day ${f.day} · ${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")} · ${f.season} · ${f.weather} · ${f.temp}°C`;
    $("#expName").textContent = f.experiment;
    $("#playBtn").textContent = f.paused ? "▶" : "❚❚";
    const sp = $("#speedSel"); if (document.activeElement !== sp) sp.value = String(f.speed);
    const dot = $("#llmDot");
    dot.className = "dot " + (f.llm_error ? "bad" : f.pending ? "busy" : "ok");
    dot.title = f.llm_error ? "language model offline: " + f.llm_error : f.pending ? `${f.pending} thought(s) in progress` : "language model ready";
    if (f.llm_error) banner("Language minds offline — no thoughts, speech or replies are being generated (nothing is faked). " + f.llm_error.slice(0, 140));
    else if (f.agents.every((a) => !a.alive)) banner("Both subjects have died. The world persists. Start a new experiment in the Lab tab.");
    else banner("");
  }

  const pct = (v) => Math.round(Math.max(0, Math.min(1, v)) * 100);
  function bars(obj, cls, keys) {
    return `<div class="bars">${keys.map(([k, label, val]) => `<span>${label}</span><span class="bar ${cls}"><i style="width:${pct(val ?? obj[k])}%"></i></span><span class="small">${pct(val ?? obj[k])}</span>`).join("")}</div>`;
  }
  const NEEDS = [["hunger", "Hunger"], ["thirst", "Thirst"], ["fatigue", "Fatigue"], ["pain", "Pain"], ["sickness", "Sickness"], ["wet", "Wet"]];
  const EMOS = [["curiosity", "Curiosity"], ["fear", "Fear"], ["happiness", "Happiness"], ["sadness", "Sadness"], ["loneliness", "Loneliness"], ["anger", "Anger"]];
  function renderSubjects(f) {
    $("#subjects").innerHTML = f.agents.map((a) => `
      <div class="card ${a.id}">
        <h3><span class="swatch"></span>Subject ${a.id}${a.name ? ` <span class="tag">calls itself “${esc(a.name)}”</span>` : ""}
          <span class="tag">${a.alive ? (a.asleep ? "asleep" : a.thinking ? "thinking…" : "awake") : "dead — " + esc(a.cause)}</span></h3>
        <div class="small">Doing: ${esc(a.action)}${a.held.length ? " · holding " + esc(a.held.join(", ")) : ""}</div>
        ${a.thought ? `<div class="thought">“${esc(a.thought)}”</div><div class="small">feeling: ${esc(a.feeling)}</div>` : `<div class="small">${f.llm_error ? "(no inner monologue: language model offline)" : "(no thought yet)"}</div>`}
        <div class="cols">
          <div><h4>Body</h4>${bars(a.needs, "need", NEEDS)}
            <div class="bars"><span>Health</span><span class="bar"><i style="width:${pct(a.needs.health)}%"></i></span><span class="small">${pct(a.needs.health)}</span>
            <span>Body temp</span><span></span><span class="small">${a.needs.temp.toFixed(1)}°</span></div></div>
          <div><h4>Emotion</h4>${bars(a.emo, "emo", EMOS)}
            <div class="bars"><span>Trust other</span><span class="bar"><i style="width:${pct(a.trust_other)}%"></i></span><span class="small">${pct(a.trust_other)}</span>
            <span>Attachment</span><span class="bar"><i style="width:${pct(a.attachment)}%"></i></span><span class="small">${pct(a.attachment)}</span>
            <span>Trust voice</span><span class="bar"><i style="width:${pct(a.trust_voice)}%"></i></span><span class="small">${pct(a.trust_voice)}</span></div></div>
        </div>
      </div>`).join("");
  }

  async function renderMind(id) {
    const d = await api("/api/agent/" + id);
    $("#mind").innerHTML = `
      <div class="card ${id}"><h3><span class="swatch"></span>Subject ${id}${d.name ? ` “${esc(d.name)}”` : ""} <span class="tag">${d.alive ? "" : "dead — " + esc(d.cause)}</span></h3>
        ${d.thought ? `<div class="thought">“${esc(d.thought)}”</div>` : ""}
        <div class="small">Doing: ${esc(d.action)}</div>
        ${d.llm_intent ? `<div class="small">Stated intention: ${esc(d.llm_intent.desc)}</div>` : ""}
        <h4>What it feels (as rendered to it)</h4><ul class="plain">${d.sensations.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>
      </div>
      <h4>Perception <span class="small">(appearance only; true identity shown in grey is never given to the subject)</span></h4>
      <ul class="plain">${d.percepts.map((p) => `<li>${esc(p.desc)} <span class="small">· ${p.dist} steps · <code>${esc(p.sig)}</code> · <i>${esc(p.kind)}</i></span></li>`).join("")}</ul>
      <h4>Decision values now</h4>
      <table class="k"><tr><th>Possible action</th><th>value</th><th>experience</th></tr>
      ${d.candidates.map((c) => `<tr><td>${esc(c.desc)}</td><td class="mono">${c.u.toFixed(2)}</td><td class="small">${esc(c.experience)}</td></tr>`).join("")}</table>
      <h4>Beliefs</h4><ul class="plain">${d.beliefs.slice().reverse().map((b) => `<li>${esc(b.text)} <span class="small">(${esc(b.source)}, day ${Math.floor(b.tick / 1440)})</span></li>`).join("") || "<li class='small'>none yet</li>"}</ul>
      <h4>About the other being</h4><div>${esc(d.social.impression_other) || "<span class='small'>no impression yet</span>"}</div>
      <div class="small">trust ${pct(d.social.trust_other)} · attachment ${pct(d.social.attachment)}</div>
      <h4>About the voice</h4><div>${esc(d.social.impression_voice) || "<span class='small'>no view yet</span>"}</div>
      <div class="small">trust ${pct(d.social.trust_voice)}</div>
      <h4>Words it has coined</h4><div>${Object.entries(d.lexicon).map(([s, w]) => `<span class="pill">“${esc(w)}” = ${esc(s)}</span>`).join("") || "<span class='small'>none</span>"}</div>
      <h4>Emergent temperament (slow emotional baselines)</h4>${bars(d.temperament, "emo", EMOS)}
      <h4>Prior-knowledge leakage</h4>
      <div class="small">Pretrained concept words the language model used with no grounding in this subject's experience or in anything it was told.</div>
      <div>${Object.entries(d.leakage).sort((a, b) => b[1].count - a[1].count).map(([w, v]) => `<span class="pill warn">${esc(w)} ×${v.count}</span>`).join("") || "<span class='small'>none detected</span>"}</div>
      <h4>Recent experience (short-term memory)</h4><ul class="plain">${d.stm.slice().reverse().map((m) => `<li>${esc(m.text)}</li>`).join("")}</ul>
      <h4>Body (raw)</h4><div class="small mono">${esc(Object.entries(d.body).filter(([k]) => typeof d.body[k] !== "object").map(([k, v]) => `${k}=${v}`).join("  "))}</div>
      <div class="small">Memories: ${d.memory_count} (${d.long_term_count} long-term) · places remembered: ${d.places_known} · regions explored: ${d.explored_cells}</div>`;
  }

  async function renderKnowledge(id) {
    const d = await api("/api/agent/" + id);
    $("#knowledge").innerHTML = `
      <p class="hint">Verified knowledge comes only from this subject's own actions or from watching the other being. Every entry is backed by recorded experience; nothing was pre-seeded.</p>
      <h4>What experience has shown it</h4><ul class="plain">${d.knowledge.map((k) => `<li>${esc(k)}</li>`).join("") || "<li class='small'>nothing verified yet</li>"}</ul>
      <h4>Firsts (observer labels)</h4><div>${d.firsts.map((f) => `<span class="pill">${esc(f)}</span>`).join("") || "<span class='small'>none</span>"}</div>
      <h4>All learned associations</h4>
      <table class="k"><tr><th>action | appearance</th><th>n</th><th>effects on body</th></tr>
      ${d.learned.map((l) => `<tr><td class="mono">${esc(l.key)}</td><td class="mono">${l.own}${l.seen ? "+" + l.seen + "w" : ""}</td><td class="small">${esc(Object.entries(l.eff).map(([k, v]) => `${k} ${v > 0 ? "+" : ""}${v.toFixed(3)}`).join(", ") || (l.novel > 0.2 ? "new things appear" : "—"))}${l.delayed ? " · delayed: " + esc(JSON.stringify(l.delayed)) : ""}</td></tr>`).join("")}</table>`;
  }

  async function renderMemory(id) {
    const q = $("#memQ").value.trim(), lt = $("#memLT").checked ? 1 : 0;
    const rows = await api(`/api/memories?agent=${id}&limit=150&lt=${lt}` + (q ? "&q=" + encodeURIComponent(q) : ""));
    $("#memory").innerHTML = rows.map((m) => `<div class="item"><div class="meta">D${Math.floor(m.tick / 1440)} ${clock(m.tick)} · ${esc(m.kind)} · salience ${m.salience.toFixed(2)}${m.long_term ? " · long-term" : ""}</div>${esc(m.text)}</div>`).join("") || "<div class='small'>no memories</div>";
  }
  $("#memQ").oninput = () => renderMemory(S.sel.memory); $("#memLT").onchange = () => renderMemory(S.sel.memory);
  const clock = (t) => { const m = t % 1440; return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"); };

  async function pullLog(chan, cursorKey, el, fmt) {
    const rows = await api(`/api/log?channel=${chan}&after=${S.logs[cursorKey]}&limit=300`);
    if (!rows.length) return;
    S.logs[cursorKey] = rows[rows.length - 1].id;
    const html = rows.map(fmt).filter(Boolean).reverse().join("");
    if (html) el.insertAdjacentHTML("afterbegin", html);
    while (el.children.length > 600) el.lastChild.remove();
  }
  function fmtDialogue(e) {
    const who = `<b class="who-${e.agent}">${e.agent}</b>`, meta = `<div class="meta">D${Math.floor(e.tick / 1440)} ${clock(e.tick)}</div>`;
    if (e.channel === "speech" && S.dlg !== "thought") return `<div class="item">${meta}${who} says: “${esc(e.words)}”${e.heard ? "" : " <span class='small'>(no one heard)</span>"}</div>`;
    if (e.channel === "thought" && S.dlg !== "speech") return `<div class="item">${meta}${who} <i>thinks:</i> ${esc(e.thought)} <span class="small">${e.intention ? "→ " + esc(e.intention) : ""} ${e.leaked && e.leaked.length ? "· leak: " + esc(e.leaked.join(", ")) : ""}</span></div>`;
    if (e.channel === "naming" && S.dlg === "all") return `<div class="item">${meta}${who} coins “${esc(e.word)}” for <code>${esc(e.sig)}</code></div>`;
    if (e.channel === "belief" && S.dlg === "all") return `<div class="item">${meta}${who} comes to believe: ${esc(e.text)}</div>`;
    if (e.channel === "llm_error" && S.dlg === "all") return `<div class="item">${meta}<span class="small">language model error for ${e.agent}: ${esc(e.error)}</span></div>`;
    return "";
  }
  $$("#dlgFilter button").forEach((b) => (b.onclick = () => {
    S.dlg = b.dataset.f; $$("#dlgFilter button").forEach((x) => x.classList.toggle("on", x === b));
    S.logs.dialogue = 0; $("#dialogue").innerHTML = ""; refreshTab(true);
  }));
  const fmtHistory = (e) => `<div class="item"><div class="meta">Day ${Math.floor(e.tick / 1440)} ${clock(e.tick)}</div>${e.agent ? `<b class="who-${esc(e.agent)}">${esc(e.agent)}</b> ` : ""}${esc(e.text)}</div>`;

  async function trackSpeech() {
    const rows = await api("/api/log?channel=speech&limit=4&newest=1");
    for (const r of rows) lastSaid[r.agent] = r;
  }

  // ------------------------------------------------------------------ voice
  $$("#voiceTarget button").forEach((b) => (b.onclick = () => { S.voiceTarget = b.dataset.t; $$("#voiceTarget button").forEach((x) => x.classList.toggle("on", x === b)); }));
  $("#voiceForm").onsubmit = async (e) => {
    e.preventDefault();
    const t = $("#voiceText").value.trim(); if (!t) return;
    try { await api("/api/voice", { target: S.voiceTarget, text: t }); $("#voiceText").value = ""; renderVoice(); }
    catch (err) { alert(err.message); }
  };
  $("#voiceText").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#voiceForm").requestSubmit(); } });
  async function renderVoice() {
    const items = await api("/api/voice");
    $("#voiceLog").innerHTML = items.slice().reverse().map((v) => `<div class="item">
      <div class="meta">D${Math.floor(v.tick / 1440)} ${clock(v.tick)} · to ${v.aid}</div>
      <div class="who-V">You: “${esc(v.text)}”</div>
      ${v.error ? `<div class="small">${esc(v.error)}</div>` : v.reply === null ? `<div class="small">…waiting for Subject ${v.aid}'s mind</div>` :
      `<div><b class="who-${v.aid}">${v.aid}</b> answers inwardly: ${v.reply ? "“" + esc(v.reply) + "”" : "<span class='small'>(chooses not to answer)</span>"}</div>
       ${v.thought ? `<div class="small"><i>thinks: ${esc(v.thought)}</i></div>` : ""}`}</div>`).join("") || "<div class='small'>You have not spoken yet.</div>";
  }

  // -------------------------------------------------------------------- lab
  async function renderLab() {
    const [st, exps] = await Promise.all([api("/api/status"), api("/api/experiments")]);
    const k = KEY ? "&key=" + encodeURIComponent(KEY) : "";
    $("#lab").innerHTML = `
      <div class="card"><h3>Language model</h3>
        <div class="small">${esc(st.llm.provider)} · <b>${esc(st.llm.model)}</b> at ${esc(st.llm.host)}</div>
        <div class="small">${st.llm_reachable ? (st.model_present ? "reachable, model installed" : "reachable, model NOT installed: " + esc(st.llm_message)) : "NOT reachable: " + esc(st.llm_message)}</div>
        <div class="small">calls ${st.llm.calls} · failures ${st.llm.failures} · avg latency ${st.llm.avg_latency ?? "—"} s</div>
        ${st.llm.last_error ? `<div class="small">last error: ${esc(st.llm.last_error)}</div>` : ""}</div>
      <div class="card"><h3>Experimental controls</h3>
        <div class="grid-form"><label>Hold time while a mind is thinking (denser cognition)</label><input type="checkbox" id="cSync" ${st.cfg.sync_minds ? "checked" : ""}></div>
        <div class="grid-form"><label>Language minds enabled</label><input type="checkbox" id="cMinds" checked></div>
        <div class="grid-form"><label>Intention → body influence (0 = ablation: body ignores language mind)</label><input type="number" id="cW" min="0" max="3" step="0.1" value="${st.cfg.llm_intent_weight}" style="width:80px"></div>
        <div class="grid-form"><label>Routine thought every N simulated minutes</label><input type="number" id="cT" min="10" max="2000" step="10" value="${st.cfg.think_interval}" style="width:80px"></div>
      </div>
      <div class="card"><h3>This experiment: ${esc(st.experiment.name)}</h3>
        <div class="small">world seed ${st.experiment.seed}</div>
        <div class="row" style="flex-wrap:wrap;margin-top:8px">
          <button class="btn" id="bSave">Save now</button>
          <button class="btn" id="bReload">Reload last save</button>
          <a class="btn" href="/api/export?format=json${k}">Export JSON</a>
          <a class="btn" href="/api/export?format=md${k}">Export transcript (.md)</a>
        </div>
        <div class="row" style="flex-wrap:wrap">
          <button class="btn danger" id="bRestartSame">Restart: blank minds, same world</button>
          <button class="btn danger" id="bRestartNew">Restart: blank minds, new world</button>
        </div>
        <div class="small">Restarting creates a new experiment; this one stays saved.</div></div>
      <div class="card"><h3>New experiment</h3>
        <div class="row"><input type="text" id="nName" placeholder="name (optional)"><input type="number" id="nSeed" placeholder="seed" style="width:110px"><button class="btn primary" id="bNew">Create</button></div></div>
      <div class="card"><h3>All experiments</h3><ul class="plain">${exps.map((e) => `<li>${esc(e.name)} <span class="small">· day ${e.day} · seed ${e.seed} · ${e.alive.map((a, i) => "AB"[i] + (a ? " alive" : " dead")).join(", ")}</span>
        ${e.current ? "<span class='pill'>running</span>" : `<button class="btn" data-open="${esc(e.name)}">Open</button>`}</li>`).join("")}</ul></div>`;
    const ctl = (b) => api("/api/control", b).catch((e) => alert(e.message));
    $("#cSync").onchange = (e) => ctl({ sync_minds: e.target.checked });
    $("#cMinds").onchange = (e) => ctl({ minds_enabled: e.target.checked });
    $("#cW").onchange = (e) => ctl({ llm_intent_weight: parseFloat(e.target.value) });
    $("#cT").onchange = (e) => ctl({ think_interval: parseInt(e.target.value, 10) });
    const act = async (path, body, confirmMsg) => {
      if (confirmMsg && !confirm(confirmMsg)) return;
      try { await api(path, body); S.world = null; renderLab(); poll(); } catch (e) { alert(e.message); }
    };
    $("#bSave").onclick = () => act("/api/save", {});
    $("#bReload").onclick = () => act("/api/reload", {}, "Reload the last saved state?");
    $("#bRestartSame").onclick = () => act("/api/experiments/restart", { same_world: true }, "Start a new experiment with blank minds in the same world?");
    $("#bRestartNew").onclick = () => act("/api/experiments/restart", { same_world: false }, "Start a new experiment with blank minds in a new world?");
    $("#bNew").onclick = () => act("/api/experiments/new", { name: $("#nName").value.trim(), seed: $("#nSeed").value });
    $$("[data-open]").forEach((b) => (b.onclick = () => act("/api/experiments/open", { name: b.dataset.open })));
  }

  // ------------------------------------------------------------ tab refresh
  let lastSlow = 0;
  async function refreshTab(force) {
    const now = performance.now();
    if (!force && now - lastSlow < 2000) return;
    lastSlow = now;
    try {
      if (S.tab === "mind") await renderMind(S.sel.mind);
      else if (S.tab === "knowledge") await renderKnowledge(S.sel.knowledge);
      else if (S.tab === "memory" && (force || !$("#memQ").value)) await renderMemory(S.sel.memory);
      else if (S.tab === "dialogue") await pullLog("speech,thought,naming,belief,llm_error", "dialogue", $("#dialogue"), fmtDialogue);
      else if (S.tab === "history") await pullLog("history", "history", $("#history"), fmtHistory);
      else if (S.tab === "voice") await renderVoice();
      else if (S.tab === "lab" && force) await renderLab();
    } catch (e) { /* shown via banner on next poll */ }
  }

  (async function start() {
    resize();
    requestAnimationFrame(draw);
    await poll();
    if (S.frame) { const a = S.frame.agents[0]; S.cam.x = a.x; S.cam.y = a.y; }
    setInterval(poll, 300);
    setInterval(() => refreshTab(false), 1000);
    setInterval(() => trackSpeech().catch(() => {}), 1500);
  })();
})();
