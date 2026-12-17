// GENESIS observer client. Everything shown here comes from the running simulation's API;
// nothing in this file generates thoughts, dialogue or history.
"use strict";
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const DAY = 1440, YEAR = 120 * DAY;

async function api(path, body) {
  const opt = body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const r = await fetch("/api/" + path, opt);
  const j = await r.json().catch(() => ({ error: "bad response" }));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
function toast(msg, bad) {
  const t = $("#toast"); t.textContent = msg; t.style.color = bad ? "var(--bad)" : ""; t.classList.add("show");
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove("show"), 3500);
}
function fmtT(t) {
  const y = Math.floor(t / YEAR), d = Math.floor((t % YEAR) / DAY), h = Math.floor((t % DAY) / 60), m = t % 60;
  return `Y${y} D${d + 1} ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
function bar(label, v, need) {
  const p = Math.max(0, Math.min(1, v)) * 100;
  return `<div><span class="small muted">${esc(label)} ${v.toFixed(2)}</span><div class="bar${need ? " need" : ""}"><i style="width:${p}%"></i></div></div>`;
}

// ------------------------------------------------------------------ state polling
let S = null, MAP = null, feedSeq = 0, tab = "talk", lastTabRender = 0;
async function pollState() {
  try {
    const st = await api("state");
    if (!st.being) { $("#speedNote").textContent = "the mind is thinking…"; return; }
    S = st;
    renderHeader(); renderInfo();
    if (Date.now() - lastTabRender > 2500 && !tabBusy()) renderTab();
  } catch (e) { $("#clock").innerHTML = `<span class="bad">Lost connection to the simulation: ${esc(e.message)}</span>`; }
}
async function pollMap() { try { const m = await api("map"); if (m.terrain) MAP = m; drawMap(); } catch (e) { } }
async function pollFeed() {
  try {
    const items = await api("feed?since=" + feedSeq);
    const box = $("#feed"); const atTop = box.parentElement.scrollTop < 30;
    for (const it of items) {
      feedSeq = Math.max(feedSeq, it.seq);
      const div = document.createElement("div");
      div.className = "item k-" + it.kind;
      let extra = "";
      if (it.kind === "voice_reply") extra = ` <span class="muted small">[${esc(it.mode)}; read the voice as: ${esc(it.interpretation)}; thought: ${esc(it.thought)}]</span>`;
      if (it.fidelity) extra += ` <span class="tag">${esc(it.fidelity)}</span>`;
      const text = it.kind === "voice_reply" && !it.text ? "(no reply)" : it.text;
      div.innerHTML = `<span class="t">${esc(it.time)}</span><span class="tag">${esc(it.kind.replace("_", " "))}</span><span class="x">${esc(text)}</span>${extra}`;
      box.prepend(div);
    }
    while (box.children.length > 400) box.lastChild.remove();
    if (atTop) box.parentElement.scrollTop = 0;
  } catch (e) { }
}
// Don't re-render a tab while the user is typing in it.
function tabBusy() { const a = document.activeElement; return a && $("#tab").contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName); }

// ------------------------------------------------------------------ header / time bar
function renderHeader() {
  const err = S.error ? ` <span class="bad">· ${esc(S.error)}</span>` : "";
  $("#clock").innerHTML = `${esc(S.time)} <span class="muted small">· ${esc(S.weather.kind)} · ${S.temperature}°C${S.sky.color ? " · sky " + esc(S.sky.color) : ""}</span>${err}`;
  document.querySelectorAll("[data-speed]").forEach(b => b.classList.toggle("on", +b.dataset.speed === S.speed));
  if (document.activeElement !== $("#fidelity")) $("#fidelity").value = S.fidelity;
  let note = S.speed ? `target ${S.speed}× · actual ${S.perf.effective_speed}×` : "paused";
  if (S.speed && S.perf.effective_speed < S.speed * 0.5 && S.perf.effective_speed > 0) note += " (limited by thinking time)";
  if (S.job && S.job.status === "running") {
    const j = S.job, eta = j.eta_s != null ? ` · about ${Math.max(1, Math.round(j.eta_s / 60))} min left` : "";
    note = `fast-forwarding (${j.fidelity}): day ${Math.floor(j.done / DAY)} of ${Math.round(j.minutes / DAY)}${eta}`;
  }
  if (S.thinking) note += " · the mind is thinking…";
  $("#speedNote").textContent = note;
}
document.querySelectorAll("[data-speed]").forEach(b => b.onclick = () => setSpeed(+b.dataset.speed));
$("#customSpeed").onchange = e => { const v = +e.target.value; if (v >= 0) setSpeed(v); };
$("#fidelity").onchange = e => api("fidelity", { fidelity: e.target.value }).then(pollState).catch(x => toast(x.message, true));
function setSpeed(v) { api("speed", { speed: v }).then(pollState).catch(x => toast(x.message, true)); }

// ------------------------------------------------------------------ info panel
function renderInfo() {
  const b = S.being, body = b.body;
  const state = b.unconscious ? '<span class="bad">collapsed / unconscious</span>' : b.asleep ? "asleep" : esc(b.activity || "—");
  const top = Object.entries(b.emotions).sort((a, c) => c[1] - a[1]).slice(0, 5)
    .map(([k, v]) => `${esc(k)} <span class="muted">${v.toFixed(2)}</span>`).join(" · ");
  $("#info").innerHTML = `
    <h2>${esc(b.name || "The inhabitant (unnamed)")}</h2>
    <div class="small muted">Existed for ${esc(b.age)} · at (${b.x}, ${b.y}) · ${S.model ? "mind: " + esc(S.model) : ""}</div>
    <div style="margin:6px 0"><b>Now:</b> ${state}</div>
    ${b.intention ? `<div><b>Intends:</b> ${esc(b.intention)}</div>` : ""}
    ${b.last_thought ? `<div class="muted" style="font-style:italic;margin:4px 0">“${esc(b.last_thought)}”</div>` : ""}
    <div class="grid2" style="margin-top:8px">
      ${bar("energy", body.energy)}${bar("satiety", body.satiety)}
      ${bar("hydration", body.hydration)}${bar("warmth", body.warmth)}
      ${bar("pain", body.pain, 1)}${bar("sickness", body.sickness, 1)}
      ${bar("integrity", body.integrity)}${bar("wet", body.wet, 1)}
    </div>
    <div class="small"><b>Feels:</b> ${top}</div>
    <div class="small"><b>Holding:</b> ${b.held.length ? b.held.map(esc).join(", ") : "nothing"}</div>
    ${b.sensations.length ? `<div class="small muted">${b.sensations.map(esc).join(" · ")}</div>` : ""}`;
}

// ------------------------------------------------------------------ map
const TCOL = { "~": "#0b2440", o: "#1a4a6e", r: "#2a6a92", b: "#a89a6a", g: "#3d5d2c", f: "#1f3d1f", k: "#5d5a55", M: "#8a8580", c: "#24201c", s: "#5a4630" };
let follow = true, zoom = 9, cam = [36, 36], drag = null;
$("#follow").onclick = () => { follow = !follow; $("#follow").classList.toggle("on", follow); drawMap(); };
$("#zoomIn").onclick = () => { zoom = Math.min(32, zoom * 1.3); drawMap(); };
$("#zoomOut").onclick = () => { zoom = Math.max(3, zoom / 1.3); drawMap(); };
const cv = $("#map");
cv.addEventListener("pointerdown", e => { drag = [e.clientX, e.clientY, ...cam]; follow = false; $("#follow").classList.remove("on"); });
addEventListener("pointerup", () => drag = null);
addEventListener("pointermove", e => { if (!drag) return; cam = [drag[2] - (e.clientX - drag[0]) / zoom, drag[3] - (e.clientY - drag[1]) / zoom]; drawMap(); });
cv.addEventListener("wheel", e => { e.preventDefault(); zoom = Math.max(3, Math.min(32, zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15))); drawMap(); }, { passive: false });
function drawMap() {
  if (!MAP || !MAP.terrain) return;
  const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
  const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = "#05060a"; g.fillRect(0, 0, W, H);
  if (follow) cam = [MAP.being[0] + .5, MAP.being[1] + .5];
  const ox = W / 2 - cam[0] * zoom, oy = H / 2 - cam[1] * zoom;
  for (let y = 0; y < MAP.h; y++) {
    const row = MAP.terrain[y];
    for (let x = 0; x < MAP.w; x++) {
      const px = ox + x * zoom, py = oy + y * zoom;
      if (px < -zoom || py < -zoom || px > W || py > H) continue;
      g.fillStyle = TCOL[row[x]] || "#333"; g.fillRect(px, py, zoom + .5, zoom + .5);
    }
  }
  for (const o of MAP.objects) {
    const px = ox + (o.x + .5) * zoom, py = oy + (o.y + .5) * zoom;
    if (px < 0 || py < 0 || px > W || py > H) continue;
    let c = "#6a9a4a", r = zoom * .18;
    if (o.b) { c = "#ff8a2a"; r = zoom * .35; }
    else if (o.k === "structure") { c = o.sh >= .5 ? "#d8b878" : "#a08860"; r = zoom * .4; }
    else if (o.k === "tree") { c = "#2f5a2a"; r = zoom * .3; }
    else if (/bush/.test(o.k)) c = o.s > 0 ? "#b04a6a" : "#4a6a3a";
    else if (["deer", "rabbit", "boar", "fish", "bird", "wolf"].includes(o.k)) c = "#d0c0a0";
    else if (o.k === "monolith" || o.k === "gold_cube") { c = "#f0d060"; r = zoom * .4; }
    g.fillStyle = c; g.beginPath(); g.arc(px, py, Math.max(1.2, r), 0, 7); g.fill();
  }
  // night and the being's view radius
  const dark = 1 - (MAP.daylight ?? 1);
  if (dark > 0.05) { g.fillStyle = `rgba(2,3,10,${Math.min(.6, dark * .6)})`; g.fillRect(0, 0, W, H); }
  const bx = ox + (MAP.being[0] + .5) * zoom, by = oy + (MAP.being[1] + .5) * zoom;
  g.strokeStyle = "rgba(201,164,106,.35)"; g.beginPath(); g.arc(bx, by, (MAP.view || 1) * zoom, 0, 7); g.stroke();
  g.fillStyle = "#fff"; g.beginPath(); g.arc(bx, by, Math.max(3, zoom * .38), 0, 7); g.fill();
  g.strokeStyle = "#c9a46a"; g.lineWidth = 2; g.stroke(); g.lineWidth = 1;
}
addEventListener("resize", drawMap);

// ------------------------------------------------------------------ tabs
document.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => {
  tab = b.dataset.tab;
  document.querySelectorAll("[data-tab]").forEach(x => x.classList.toggle("active", x === b));
  renderTab(true);
});
const TABS = {};
async function renderTab(force) {
  if (!S) return;
  lastTabRender = Date.now();
  const el = $("#tab");
  try { const html = await TABS[tab](force); if (html !== undefined && (force || !tabBusy())) el.innerHTML = html; }
  catch (e) { el.innerHTML = `<div class="bad">${esc(e.message)}</div>`; }
}
// Event delegation for buttons inside tabs.
$("#tab").addEventListener("click", e => { const a = e.target.closest("[data-act]"); if (a) ACT[a.dataset.act](a); });
const ACT = {};

// --- Communication (divine channel)
TABS.talk = async () => {
  const tl = await api("timeline?n=120&kinds=creator_message,voice_reply,being_speaks");
  const rows = tl.map(m => {
    if (m.kind === "creator_message") return `<div class="msg you"><div class="who">You · ${fmtT(m.t)}</div>${esc(m.text)}</div>`;
    if (m.kind === "voice_reply") {
      const d = m.data || {};
      const md = d.mode || "", dream = md.includes("dream") ? " (in a dream, while blacked out)" : "";
      const head = (md.startsWith("stay_silent") || !m.text ? "It chose not to answer" : md.startsWith("speak_aloud") ? "It answered aloud" : "It answered inwardly") + dream;
      return `<div class="msg it"><div class="who">${head} · ${fmtT(m.t)}</div>${m.text ? esc(m.text) : ""}
        <div class="small muted">How it read the voice: ${esc(d.interpretation)}${d.thought ? "<br>Its thought: " + esc(d.thought) : ""}</div></div>`;
    }
    return `<div class="msg it"><div class="who">It addressed the voice on its own · ${fmtT(m.t)}</div>${esc(m.text)}</div>`;
  }).reverse().join("");
  const tv = S.self_model.the_voice;
  return `<h2>Divine communication</h2>
    <div class="small muted">Your words arrive in its mind as an unexplained inner event. It is not told who you are, and it does not have to believe, obey or answer. It can also speak to you first.</div>
    <textarea id="msgText" placeholder="Speak into its mind…"></textarea>
    <div class="row"><button data-act="send">Send</button><span class="small muted">${S.being.unconscious ? "It is unconscious; the message waits until it wakes." : S.being.asleep ? "It is asleep; the message will wake it." : ""}</span></div>
    ${tv ? `<h3>What it currently thinks the voice is</h3><div>${esc(tv)}</div>` : ""}
    <div class="small muted">Trust ${S.being.emotions.trust?.toFixed(2)} · suspicion ${S.being.emotions.suspicion?.toFixed(2)} · attachment ${S.being.emotions.attachment?.toFixed(2)} · gratitude ${S.being.emotions.gratitude?.toFixed(2)}</div>
    <h3>Exchange</h3>${rows || '<div class="muted">Nothing yet.</div>'}`;
};
ACT.send = async () => {
  const t = $("#msgText").value.trim(); if (!t) return;
  try { const r = await api("message", { text: t }); $("#msgText").value = ""; toast(r.note); renderTab(true); } catch (e) { toast(e.message, true); }
};

// --- World commands (admin)
TABS.world = async () => {
  const a = await api("admin");
  const log = a.log.slice().reverse().map(l => `<tr><td>${fmtT(l.t)}</td><td>${esc(l.request)}</td><td class="small">${l.commands.map(c => esc(c.op + " " + JSON.stringify(c.args || {}))).join("<br>")}</td><td class="small">${esc(l.result)}</td></tr>`).join("");
  const ops = Object.entries(a.ops).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="small muted">${esc(v)}</td></tr>`).join("");
  return `<h2>World commands</h2>
    <div class="small muted">Describe a change in plain language. The local model turns it into structured commands, which are checked before running. The inhabitant is never told; it only experiences the result if it can perceive it. This log is visible only to you.</div>
    <textarea id="cmdText" placeholder="e.g. make it rain for six hours"></textarea>
    <div class="row"><button data-act="cmd">Translate and apply</button></div><div id="cmdOut"></div>
    <h3>Admin log</h3><table><tr><th>When</th><th>Request</th><th>Commands</th><th>Result</th></tr>${log || '<tr><td colspan=4 class="muted">No interventions yet.</td></tr>'}</table>
    <h3>Supported operations</h3><table>${ops}</table>`;
};
ACT.cmd = async (btn) => {
  const t = $("#cmdText").value.trim(); if (!t) return;
  btn.disabled = true; $("#cmdOut").innerHTML = '<div class="muted">Translating with the local model…</div>';
  try {
    const r = await api("command", { text: t });
    $("#cmdOut").innerHTML = `<div class="job"><b>Commands:</b><pre class="small">${esc(JSON.stringify(r.commands, null, 1))}</pre><b>Results:</b><br>${r.results.map(esc).join("<br>")}</div>`;
    $("#cmdText").value = "";
    setTimeout(() => renderTab(true), 2500);
  } catch (e) { $("#cmdOut").innerHTML = `<div class="bad">${esc(e.message)}</div>`; }
  btn.disabled = false;
};

// --- Time
TABS.time = async () => {
  const j = S.job;
  let job = "";
  if (j) {
    const pct = j.minutes ? Math.round(j.done / j.minutes * 100) : 0;
    job = `<div class="job"><b>Time jump: ${esc(j.status)}</b> · ${esc(j.fidelity)} fidelity${j.period_days ? ` (plans every ${j.period_days} days)` : ""}
      <div class="bar"><i style="width:${pct}%"></i></div>
      <div class="small">${pct}% · ${Math.round(j.done / DAY)} of ${Math.round(j.minutes / DAY)} days · ${j.real_s}s real${j.eta_s != null && j.status === "running" ? ` · about ${j.eta_s}s left` : ""}</div>
      ${j.status === "running" ? '<button data-act="stopJump">Stop</button>' : ""}</div>`;
  }
  const presets = [[1, "hours", "1 hour"], [1, "days", "1 day"], [1, "months", "1 month"], [1, "years", "1 year"], [10, "years", "10 years"], [100, "years", "100 years"]];
  return `<h2>Time</h2>
    <div class="small muted">Every simulated minute is processed by the world. What changes is how often the mind thinks:
    <b>high</b> = it thinks about each action; <b>accelerated</b> = learned habits and multi-step plans run between its decisions;
    <b>historical</b> = it plans each week or month, its routine is carried out minute by minute, and it reflects at the end of each period.
    Auto picks high up to a day, accelerated up to 7 days, historical beyond. The fidelity used is recorded in the history.</div>
    ${job}
    <h3>Jump forward</h3>
    <div class="row">${presets.map(p => `<button data-act="jump" data-a="${p[0]}" data-u="${p[1]}">+${p[2]}</button>`).join("")}</div>
    <div class="row"><input id="jAmt" type="number" min="1" value="3" style="width:80px">
      <select id="jUnit"><option>minutes</option><option selected>hours</option><option>days</option><option>months</option><option>years</option></select>
      <select id="jFid"><option value="auto">auto fidelity</option><option value="high">high</option><option value="accelerated">accelerated</option><option value="historical">historical</option></select>
      <button data-act="jump" data-custom="1">Jump</button></div>
    <div class="small muted">Jumps pause the clock. Long jumps take real time because the model still has to think; the estimate above is measured, not guessed.</div>
    <h3>Clock</h3><div>Speed ${S.speed}× (simulated seconds per real second) · measured ${S.perf.effective_speed}× · fidelity while running: ${esc(S.fidelity)}</div>`;
};
ACT.jump = async (b) => {
  const body = b.dataset.custom ? { amount: +$("#jAmt").value, unit: $("#jUnit").value, fidelity: $("#jFid").value }
    : { amount: +b.dataset.a, unit: b.dataset.u, fidelity: $("#jFid") ? $("#jFid").value : "auto" };
  try { await api("jump", body); toast("Time jump started"); await pollState(); renderTab(true); } catch (e) { toast(e.message, true); }
};
ACT.stopJump = () => api("jump/stop", {}).then(() => toast("Stopping after the current step…")).catch(e => toast(e.message, true));

// --- Mind
TABS.mind = async () => {
  const sm = S.self_model, b = S.being;
  const selfRows = Object.entries(sm).filter(([, v]) => v).map(([k, v]) => `<tr><th>${esc(k.replace("_", " "))}</th><td>${esc(v)}</td></tr>`).join("");
  const byQ = {};
  for (const x of S.beliefs) (byQ[x.question] = byQ[x.question] || []).push(x);
  const beliefs = Object.entries(byQ).map(([q, hs]) => `<div style="margin:6px 0"><b>${esc(q)}</b>${hs.map(h => `<div class="small">${bar(h.hypothesis, h.credence)}</div>`).join("")}</div>`).join("");
  const goals = S.goals.map(g => `<tr><td>${esc(g.text)}<div class="small muted">${esc(g.why)}</div></td><td class="small">${esc(g.progress ?? "")}</td></tr>`).join("");
  const emo = Object.entries(b.emotions).sort((a, c) => c[1] - a[1]).map(([k, v]) => bar(k, v)).join("");
  const skills = Object.entries(b.skills).map(([k, v]) => `${esc(k)} ${v}`).join(" · ");
  return `<h2>Mind</h2>
    <h3>Self-model <span class="small muted">(written by the model itself, may be empty early on)</span></h3>
    <table>${selfRows || '<tr><td class="muted">It has not formed a self-description yet.</td></tr>'}</table>
    <h3>Goals it has set</h3><table>${goals || '<tr><td class="muted">None.</td></tr>'}</table>
    <h3>Competing hypotheses</h3>${beliefs || '<div class="muted">None yet.</div>'}
    <h3>Emotional state</h3><div class="grid2">${emo}</div>
    <h3>Skills (grow with practice)</h3><div class="small">${skills || "none yet"}</div>
    <h3>Places it knows</h3><div class="small">${b.places.map(p => esc(p.name || p.what || JSON.stringify(p))).join(" · ") || "none named"}</div>
    <h3>Activity counts</h3><div class="small muted">${esc(JSON.stringify(b.stats))}</div>`;
};

// --- Memory inspection
let memQ = "";
TABS.memory = async () => {
  const m = await api("memory" + (memQ ? "?q=" + encodeURIComponent(memQ) : ""));
  const eps = m.episodes.slice().reverse().map(e => `<tr><td class="small">${fmtT(e.t)}</td><td><span class="tag">${esc(e.kind)}</span>${esc(e.what)}${e.outcome ? ` <span class="muted">→ ${esc(e.outcome)}</span>` : ""}</td><td class="small">${(e.importance ?? 0).toFixed(2)}${e.strength != null ? " / " + e.strength.toFixed(2) : ""}</td></tr>`).join("");
  const kn = m.knowledge.map(k => `<tr><td>${esc(k.statement)}</td><td class="small">${(k.confidence ?? 0).toFixed(2)}</td></tr>`).join("");
  const ch = m.chapters.slice().reverse().map(c => `<div class="msg"><div class="who">${fmtT(c.t0)} – ${fmtT(c.t1)}</div>${esc(c.summary)}</div>`).join("");
  const sh = m.self_history.map(h => `<tr><td class="small">${fmtT(h.t)}</td><td>${esc(h.key)}</td><td class="small">${esc(h.old || "—")} → ${esc(h.new)}</td></tr>`).join("");
  const el = m.emotion_log.slice().reverse().map(x => `<tr><td class="small">${fmtT(x.t)}</td><td>${esc(x.emotion)} ${x.from} → ${x.to}</td><td class="small muted">${esc(x.why)}</td></tr>`).join("");
  const done = m.goals_done.concat(m.goals_abandoned).map(g => `<tr><td>${esc(g.text)}</td><td>${esc(g.status)}</td></tr>`).join("");
  return `<h2>Memory</h2>
    <div class="small muted">Counts: ${esc(Object.entries(m.counts).map(([k, v]) => k + " " + v).join(", "))} · retrieval: ${esc(m.retrieval)}</div>
    <div class="row"><input id="memQ" placeholder="Search its memories the way it would recall them" value="${esc(memQ)}" style="flex:1"><button data-act="memSearch">Recall</button></div>
    <h3>${memQ ? "Recalled for “" + esc(memQ) + "”" : "Recent episodes"} <span class="small muted">(importance / strength)</span></h3>
    <table>${eps || '<tr><td class="muted">None.</td></tr>'}</table>
    <h3>Life chapters (consolidated autobiography)</h3>${ch || '<div class="muted">No chapters yet; they are written when memories are consolidated.</div>'}
    <h3>Things it believes it has learned</h3><table>${kn || '<tr><td class="muted">None.</td></tr>'}</table>
    <h3>How its self-model changed</h3><table>${sh || '<tr><td class="muted">No changes.</td></tr>'}</table>
    <h3>Finished and abandoned goals</h3><table>${done || '<tr><td class="muted">None.</td></tr>'}</table>
    <h3>Emotional shifts</h3><table>${el}</table>`;
};
ACT.memSearch = () => { memQ = $("#memQ").value.trim(); renderTab(true); };

// --- History
let histKind = "";
TABS.history = async () => {
  const kinds = ["", "thought", "reflection", "chapter", "discovery", "creation", "construction", "goal", "belief", "named_self", "environment", "collapse", "intervention", "jump", "error", "voice_reply", "creator_message"];
  const tl = await api("timeline?n=400" + (histKind ? "&kinds=" + histKind : ""));
  const rows = tl.slice().reverse().map(e => `<tr><td class="small">${fmtT(e.t)}</td><td><span class="tag">${esc(e.kind)}</span>${e.data && e.data.fidelity ? `<span class="tag">${esc(e.data.fidelity)}</span>` : ""}</td><td>${esc(e.text)}</td></tr>`).join("");
  return `<h2>History</h2>
    <div class="small muted">Everything here was recorded as it happened in the simulation. Nothing is written after the fact.</div>
    <div class="row"><select id="histKind">${kinds.map(k => `<option value="${k}" ${k === histKind ? "selected" : ""}>${k || "all kinds"}</option>`).join("")}</select></div>
    <table>${rows || '<tr><td class="muted">Nothing recorded yet.</td></tr>'}</table>`;
};
$("#tab").addEventListener("change", e => { if (e.target.id === "histKind") { histKind = e.target.value; e.target.blur(); renderTab(true); } });

// --- Saves
TABS.saves = async () => {
  const a = await api("admin");
  const slots = a.slots.map(s => `<tr><td>${esc(s.slot)}${s.slot === S.slot ? ' <span class="tag">open</span>' : ""}${s.damaged ? ' <span class="bad">damaged</span>' : ""}</td><td class="small">${esc(s.sim_time || "")}</td><td class="small muted">${esc(s.modified)}</td>
    <td>${s.slot === S.slot ? "" : `<button data-act="open" data-slot="${esc(s.slot)}">Open</button>`}</td></tr>`).join("");
  const cps = a.checkpoints.map(c => `<tr><td>${esc(c.name)}</td><td class="small muted">${esc(c.modified)}</td><td><button data-act="branch" data-cp="${esc(c.name)}">Branch timeline from here</button></td></tr>`).join("");
  const snaps = a.snapshots.slice(-12).reverse().map(s => `<tr><td class="small">${fmtT(s.t)}</td><td class="small">${esc(s.label)}</td></tr>`).join("");
  return `<h2>Saves</h2>
    <div class="small muted">Slot <b>${esc(S.slot)}</b>. The world saves automatically and keeps rotating backups; a damaged save is restored from the newest healthy backup on load.</div>
    <div class="row"><button data-act="save">Save now</button><input id="cpName" placeholder="checkpoint name"><button data-act="checkpoint">Create checkpoint</button></div>
    <div class="row"><label><input type="checkbox" id="bgSim" ${S.background ? "checked" : ""}> Keep simulating when no browser is watching</label></div>
    <h3>Checkpoints in this world</h3><table>${cps || '<tr><td class="muted">None yet.</td></tr>'}</table>
    <h3>Worlds (save slots)</h3><table>${slots}</table>
    <div class="row"><input id="newSlot" placeholder="new world name"><input id="newSeed" type="number" placeholder="seed (optional)"><button data-act="newWorld">Create new world</button></div>
    <h3>Automatic world snapshots (latest 12)</h3><table>${snaps}</table>`;
};
ACT.save = () => api("save", {}).then(() => toast("Saved")).catch(e => toast(e.message, true));
ACT.checkpoint = () => api("checkpoint", { name: $("#cpName").value.trim() || undefined }).then(r => { toast("Checkpoint " + r.name); renderTab(true); }).catch(e => toast(e.message, true));
ACT.branch = (b) => {
  const name = prompt("Name for the new timeline (a new save slot):", S.slot + "-" + b.dataset.cp); if (!name) return;
  api("branch", { checkpoint: b.dataset.cp, new_slot: name, open: confirm("Open the new timeline now?") })
    .then(r => { toast("Created timeline " + r.slot); resetView(); }).catch(e => toast(e.message, true));
};
ACT.open = (b) => api("open", { slot: b.dataset.slot }).then(() => { toast("Opened " + b.dataset.slot); resetView(); }).catch(e => toast(e.message, true));
ACT.newWorld = () => {
  const name = $("#newSlot").value.trim(); if (!name) return toast("Give the world a name", true);
  const seed = $("#newSeed").value ? +$("#newSeed").value : undefined;
  api("open", { slot: name, seed }).then(() => { toast("Created " + name); resetView(); }).catch(e => toast(e.message, true));
};
$("#tab").addEventListener("change", e => {
  if (e.target.id === "bgSim") api("settings", { background_simulation: e.target.checked }).then(() => toast("Saved setting")).catch(x => toast(x.message, true));
});
function resetView() { feedSeq = 0; $("#feed").innerHTML = ""; pollState(); pollMap(); renderTab(true); }

// --- Performance
TABS.perf = async () => {
  const l = S.llm || {};
  return `<h2>Performance</h2>
    <table>
      <tr><th>Model</th><td>${esc(S.model || "none")}</td></tr>
      <tr><th>Model calls</th><td>${l.calls ?? 0} (${l.failures ?? 0} failed)</td></tr>
      <tr><th>Average / last latency</th><td>${l.avg_latency ?? "—"} s / ${l.last_latency ?? "—"} s</td></tr>
      <tr><th>Generation speed</th><td>${l.tokens_per_sec ?? "—"} tokens/s</td></tr>
      <tr><th>Tokens in / out</th><td>${l.prompt_tokens ?? 0} / ${l.output_tokens ?? 0}</td></tr>
      ${l.est_cost_usd != null ? `<tr><th>Estimated API cost</th><td>$${l.est_cost_usd.toFixed(4)} since the server started · ${l.calls_today} of ${l.max_calls_per_day} calls used today (UTC)</td></tr>` : ""}
      <tr><th>Last model error</th><td class="${l.last_error ? "bad" : ""}">${esc(l.last_error || "none")}</td></tr>
      <tr><th>Clock</th><td>target ${S.speed}× · measured ${S.perf.effective_speed}× · last tick ${S.perf.tick_real_s}s</td></tr>
      <tr><th>Memory retrieval</th><td>${esc(S.retrieval)}</td></tr>
      <tr><th>Memory store</th><td>${esc(Object.entries(S.memory_counts).map(([k, v]) => k + " " + v).join(", "))}</td></tr>
      <tr><th>Decisions</th><td>${esc(JSON.stringify(S.being.stats))}</td></tr>
      <tr><th>Status</th><td>${esc(S.status)}${S.error ? ` <span class="bad">${esc(S.error)}</span>` : ""}</td></tr>
    </table>
    <div class="small muted">If the model fails, the inhabitant does nothing and the clock stops. No scripted behaviour is substituted.</div>`;
};

// ------------------------------------------------------------------ loops
pollState().then(() => renderTab(true)); pollMap(); pollFeed();
setInterval(pollState, 1500); setInterval(pollMap, 2500); setInterval(pollFeed, 1200);
