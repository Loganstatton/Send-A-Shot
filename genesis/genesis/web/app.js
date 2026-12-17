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
function fmtDur(min) {
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m} min`;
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
    renderHeader(); renderStatus();
    if (Date.now() - lastTabRender > 2500 && !tabBusy()) renderTab();
  } catch (e) { $("#clock").innerHTML = `<span class="bad">Can't reach the game right now (it may be restarting). Retrying…</span>`; }
}
async function pollMap() { try { const m = await api("map"); if (m.terrain) MAP = m; drawMap(); } catch (e) { } }

// ------------------------------------------------------------------ activity feed
const FEED_ICON = { thought: "💭", reflection: "🪞", chapter: "📖", action: "✋", being_speaks: "🗣️", voice_reply: "🗣️", creator_message: "📣",
  collapse: "💫", jump: "⏩", intervention: "🌍", goal: "🎯", discovery: "✨", creation: "🛠️", construction: "🛖", belief: "🤔",
  named_self: "🏷️", environment: "🌦️", error: "⚠️", emotion: "❤️" };
const FEED_LABEL = { creator_message: "You said", voice_reply: "He answered you", being_speaks: "He spoke", collapse: "Body", intervention: "You changed the world" };
function feedText(it) {
  if (it.kind === "action") {
    const m = /^([a-z_]+)(?: \((.*?)\))?: (.*)$/s.exec(it.text || "");
    if (m) return `<span class="verb">${esc(m[1].replace("_", " "))}</span>${m[2] ? ` <span class="muted small">${esc(m[2])}</span>` : ""} → ${esc(m[3])}`;
  }
  if (it.kind === "voice_reply") {
    const head = it.text ? esc(it.text) : '<span class="muted">(he chose not to answer)</span>';
    return `${head}${String(it.mode || "").includes("dream") ? ' <span class="tag">in a dream</span>' : ""}
      <div class="small muted">How he took your words: ${esc(it.interpretation)}</div>`;
  }
  return esc(it.text);
}
async function pollFeed() {
  try {
    const items = await api("feed?since=" + feedSeq);
    const box = $("#feed"); const atTop = box.parentElement.scrollTop < 30;
    for (const it of items) {
      feedSeq = Math.max(feedSeq, it.seq);
      const div = document.createElement("div");
      div.className = "item k-" + it.kind;
      const lab = FEED_LABEL[it.kind] ? `<b>${FEED_LABEL[it.kind]}:</b> ` : "";
      div.innerHTML = `<span class="ic">${FEED_ICON[it.kind] || "•"}</span><div><span class="t">${esc(it.time)}${it.fidelity ? " · " + esc(it.fidelity) : ""}</span><span class="x">${lab}${feedText(it)}</span></div>`;
      box.prepend(div);
    }
    while (box.children.length > 400) box.lastChild.remove();
    if (atTop) box.parentElement.scrollTop = 0;
  } catch (e) { }
}
document.querySelectorAll("[data-ff]").forEach(b => b.onclick = () => {
  document.querySelectorAll("[data-ff]").forEach(x => x.classList.toggle("on", x === b));
  $("#feed").classList.toggle("mind", b.dataset.ff === "mind");
});
// Don't re-render a tab while the user is typing in it.
function tabBusy() { const a = document.activeElement; return a && $("#tab").contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName); }

// ------------------------------------------------------------------ header / time bar
const WX = { clear: "☀️", cloudy: "☁️", rain: "🌧️", storm: "⛈️", snow: "🌨️", fog: "🌫️" };
function renderHeader() {
  const err = S.error ? ` <span class="bad small">· ${esc(S.error)}</span>` : "";
  const night = (S.daylight ?? 1) < 0.1;
  const wx = (S.weather.kind === "clear" && night ? "🌙" : WX[S.weather.kind] || "") + " " + esc(S.weather.kind);
  $("#clock").innerHTML = `${esc(S.time)}<span class="wx">${wx} · ${Math.round(S.temperature)}°C${S.sky.color ? " · sky " + esc(S.sky.color) : ""}</span>${err}`;
  document.querySelectorAll("[data-speed]").forEach(b => b.classList.toggle("on", +b.dataset.speed === S.speed));
  let note = S.speed ? `running ${S.perf.effective_speed || S.speed}×` : "paused";
  if (S.speed && S.perf.effective_speed < S.speed * 0.5 && S.perf.effective_speed > 0) note += " (slowed by thinking)";
  if (S.job && S.job.status === "running") {
    const j = S.job, eta = j.eta_s != null ? ` · ~${Math.max(1, Math.round(j.eta_s / 60))} min left` : "";
    note = `⏩ fast-forwarding: day ${Math.floor(j.done / DAY)} of ${Math.round(j.minutes / DAY)}${eta}`;
  }
  if (S.thinking) note += " · thinking…";
  $("#speedNote").textContent = note;
}
document.querySelectorAll("[data-speed]").forEach(b => b.onclick = () => setSpeed(+b.dataset.speed));
function setSpeed(v) { api("speed", { speed: v }).then(pollState).catch(x => toast(x.message, true)); }

// ------------------------------------------------------------------ status card (how he is doing, in plain words)
// Each vital: value shown 0..1 where higher is better, with a word and a colour.
function vitals(body) {
  const lvl = (v, words) => { for (const [lim, w, c] of words) if (v < lim) return [w, c]; return words[words.length - 1].slice(1); };
  const warm = body.warmth;
  const warmWord = warm < 0.12 ? ["Freezing", "bad"] : warm < 0.3 ? ["Cold", "warn"] : warm <= 0.8 ? ["Comfortable", "good"] : warm <= 0.9 ? ["Hot", "warn"] : ["Overheating", "bad"];
  return [
    { key: "food", icon: "🍖", lab: "Food", v: body.satiety, w: lvl(body.satiety, [[0.1, "Starving", "bad"], [0.35, "Hungry", "warn"], [0.75, "Fed", "good"], [2, "Full", "good"]]) },
    { key: "water", icon: "💧", lab: "Water", v: body.hydration, w: lvl(body.hydration, [[0.15, "Parched", "bad"], [0.4, "Thirsty", "warn"], [2, "Fine", "good"]]) },
    { key: "warmth", icon: "🔥", lab: "Warmth", v: warm, w: warmWord },
    { key: "health", icon: "❤️", lab: "Health", v: body.integrity, w: lvl(body.integrity, [[0.15, "Critical", "bad"], [0.5, "Hurt", "warn"], [2, "Healthy", "good"]]) },
    { key: "energy", icon: "⚡", lab: "Energy", v: body.energy, w: lvl(body.energy, [[0.2, "Exhausted", "bad"], [0.45, "Tired", "warn"], [2, "Rested", "good"]]) },
    { key: "dry", icon: "☔", lab: "Dry", v: 1 - body.wet, w: lvl(1 - body.wet, [[0.4, "Soaked", "bad"], [0.8, "Damp", "warn"], [2, "Dry", "good"]]) },
  ];
}
const NEED_HELP = { food: "food", water: "water", warmth: "warmth (fire, shelter or staying dry)", health: "rest and recovery", energy: "sleep", dry: "to get out of the wet" };
function renderStatus() {
  const b = S.being, body = b.body, V = vitals(body);
  let chip;
  if (b.unconscious) chip = `<span class="chip bad">💫 Blacked out${b.wakes_in ? ` · wakes in ${fmtDur(b.wakes_in)}` : ""}</span>`;
  else if (b.asleep) chip = `<span class="chip">😴 Asleep</span>`;
  else chip = `<span class="chip good">👁️ Awake${b.activity ? " · " + esc(b.activity.replace("_", " ")) : ""}</span>`;
  const worst = V.filter(x => x.w[1] !== "good").sort((a, c) => (a.w[1] === "bad" ? 0 : 1) - (c.w[1] === "bad" ? 0 : 1) || a.v - c.v);
  const need = worst.length ? `<div class="needline">He most needs: <b class="c-${worst[0].w[1]}">${worst.slice(0, 3).map(x => NEED_HELP[x.key]).join(", ")}</b></div>`
    : `<div class="needline good">He's doing fine right now.</div>`;
  const extra = [];
  if (body.pain > 0.05) extra.push(`<span class="tag">🤕 pain ${Math.round(body.pain * 100)}%</span>`);
  if (body.sickness > 0.05) extra.push(`<span class="tag">🤢 sick ${Math.round(body.sickness * 100)}%</span>`);
  const feels = Object.entries(b.emotions).sort((a, c) => c[1] - a[1]).slice(0, 3).filter(e => e[1] > 0.15).map(([k]) => esc(k)).join(", ");
  $("#status").innerHTML = `
    <div class="st-top"><span class="st-name">${esc(b.name || "The inhabitant")}</span>${chip}
      <span class="small muted">age ${esc(b.age)}</span></div>
    ${need}
    <div class="vitals">${V.map(x => `<div class="vital"><div class="top"><span class="lab">${x.icon} ${x.lab}</span><span class="word c-${x.w[1]}">${x.w[0]}</span></div>
      <div class="meter m-${x.w[1]}"><i style="width:${Math.round(Math.max(0, Math.min(1, x.v)) * 100)}%"></i></div></div>`).join("")}</div>
    ${b.last_thought ? `<div class="thought">“${esc(b.last_thought)}”</div>` : ""}
    <div class="minor">${extra.join(" ")}${b.intention ? `<b>Plans to:</b> ${esc(b.intention)}<br>` : ""}
      <b>Holding:</b> ${b.held.length ? b.held.map(h => `<span class="tag">${esc(h)}</span>`).join("") : "nothing"}${feels ? ` · <b>Feels:</b> ${feels}` : ""}</div>`;
}

// ------------------------------------------------------------------ map
const TCOL = { "~": "#0d2a4a", o: "#1d5580", r: "#2e78a8", b: "#b9a874", g: "#46693a", f: "#24472a", k: "#6a6660", M: "#9a958e", c: "#2a2420", s: "#6a5236" };
const TNAME = { "~": "sea (salt water)", o: "lake (fresh water)", r: "river (fresh water)", b: "beach", g: "grassland", f: "forest (some cover)", k: "bare rock", M: "mountain", c: "cave (full shelter)", s: "dug soil" };
// What each thing is drawn as, a plain name, and how it matters to him.
function glyph(o) {
  if (o.b) return ["🔥", "fire", 100];
  switch (o.k) {
    case "structure": return o.sh >= 0.5 ? ["🛖", "a shelter he built (keeps rain off)", 90] : ["🪵", "something he started building (no roof yet)", 60];
    case "deer": return ["🦌", "deer (runs away; meat and hide)", 80];
    case "rabbit": return ["🐇", "rabbit (runs away; meat)", 80];
    case "boar": return ["🐗", "boar (dangerous, fights back)", 85];
    case "fish": return ["🐟", "fish", 75];
    case "tree": return o.s > 0 ? ["🍎", `fruit tree (${o.s} fruit)`, 70] : ["🌳", "tree (no fruit now)", 20];
    case "berry_bush": return o.s > 0 ? ["🫐", `berry bush (${o.s} berries)`, 70] : ["🌿", "berry bush (bare now)", 15];
    case "dark_bush": return o.s > 0 ? ["🍇", `dark berry bush (${o.s}; may not be safe)`, 65] : ["🌿", "dark berry bush (bare)", 15];
    case "root_plant": return o.s > 0 ? ["🥔", `root plant (${o.s} roots to dig up)`, 72] : ["🌱", "root plant (nothing to dig now)", 15];
    case "reeds": return ["🌾", "reeds (fiber for tying)", 25];
    case "sprout": return ["🌱", "sprout", 10];
    case "fruit": return ["🍎", "fallen fruit", 68];
    case "berry": return ["🫐", "berries on the ground", 68];
    case "dark_berry": return ["🍇", "dark berries (may not be safe)", 64];
    case "root": return ["🥔", "a dug-up root", 68];
    case "meat": return ["🍖", "meat", 69];
    case "mushroom": return ["🍄", "mushroom", 62];
    case "pale_mushroom": return ["🍄", "pale mushroom (may not be safe)", 61];
    case "branch": case "log": return ["🪵", o.k === "log" ? "log" : "branch (wood)", 30];
    case "leaves": return ["🍃", "leaves (roofing)", 28];
    case "dry_grass": return ["🌾", "dry grass (tinder, roofing)", 27];
    case "flint": return ["🪨", "flint (sharp stone, sparks)", 29];
    case "hide": return ["🧥", "animal hide (warm to wear)", 50];
    case "monolith": return ["🗿", "monolith", 95];
    case "gold_cube": return ["🟨", "gold cube", 95];
  }
  return ["•", o.k.replace("_", " "), 5];
}
const DOTCOL = { food: "#e05a6a", animal: "#e8d6a8", wood: "#a07850", fire: "#ff8a2a", shelter: "#e8c878", plant: "#3f7a3a" };
function category(o) {
  if (o.b) return "fire";
  if (o.k === "structure") return "shelter";
  if (["deer", "rabbit", "boar", "fish"].includes(o.k)) return "animal";
  if (isFood(o)) return "food";
  if (["branch", "log", "dry_grass", "leaves"].includes(o.k)) return "wood";
  return "plant";
}
function isFood(o) {
  return ["fruit", "berry", "root", "meat", "mushroom"].includes(o.k) || (["tree", "berry_bush", "root_plant"].includes(o.k) && o.s > 0);
}
let follow = true, zoom = 22, cam = [36, 36], drag = null, pinch = null, FIND = null;
const pointers = new Map();
$("#follow").onclick = () => { follow = !follow; $("#follow").classList.toggle("on", follow); drawMap(); };
$("#zoomIn").onclick = () => { zoom = Math.min(48, zoom * 1.3); drawMap(); };
$("#zoomOut").onclick = () => { zoom = Math.max(4, zoom / 1.3); drawMap(); };
$("#legendBtn").onclick = () => { const l = $("#legend"); l.hidden = !l.hidden; if (!l.hidden) l.innerHTML = legendHTML(); };
const cv = $("#map");
cv.addEventListener("pointerdown", e => {
  cv.setPointerCapture(e.pointerId); pointers.set(e.pointerId, [e.clientX, e.clientY]);
  if (pointers.size === 2) { const [a, c] = [...pointers.values()]; pinch = [Math.hypot(a[0] - c[0], a[1] - c[1]), zoom]; drag = null; }
  else drag = [e.clientX, e.clientY, ...cam, false];
});
cv.addEventListener("pointermove", e => {
  if (!pointers.has(e.pointerId)) return;
  pointers.set(e.pointerId, [e.clientX, e.clientY]);
  if (pinch && pointers.size === 2) { const [a, c] = [...pointers.values()]; zoom = Math.max(4, Math.min(48, pinch[1] * Math.hypot(a[0] - c[0], a[1] - c[1]) / pinch[0])); drawMap(); return; }
  if (!drag) return;
  if (!drag[4] && Math.hypot(e.clientX - drag[0], e.clientY - drag[1]) > 6) { drag[4] = true; follow = false; $("#follow").classList.remove("on"); }
  if (drag[4]) { cam = [drag[2] - (e.clientX - drag[0]) / zoom, drag[3] - (e.clientY - drag[1]) / zoom]; drawMap(); }
});
const endPtr = e => {
  const wasTap = drag && !drag[4] && pointers.size === 1;
  pointers.delete(e.pointerId); if (pointers.size < 2) pinch = null;
  if (wasTap) showTip(e); else $("#mapTip").hidden = true;
  drag = null;
};
cv.addEventListener("pointerup", endPtr); cv.addEventListener("pointercancel", endPtr);
cv.addEventListener("wheel", e => { e.preventDefault(); zoom = Math.max(4, Math.min(48, zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15))); drawMap(); }, { passive: false });
function view() { const W = cv.clientWidth, H = cv.clientHeight; return { W, H, ox: W / 2 - cam[0] * zoom, oy: H / 2 - cam[1] * zoom }; }
function dirWords(dx, dy) {
  if (!dx && !dy) return "right where he is";
  const steps = Math.max(Math.abs(dx), Math.abs(dy));
  const a = Math.atan2(dy, dx) * 180 / Math.PI; // screen y grows southwards
  const names = ["east", "south-east", "south", "south-west", "west", "north-west", "north", "north-east"];
  return `${steps} step${steps > 1 ? "s" : ""} ${names[((Math.round(a / 45) % 8) + 8) % 8]}`;
}
function thingsAt(x, y) { return MAP.objects.filter(o => o.x === x && o.y === y).map(o => glyph(o)).sort((a, c) => c[2] - a[2]); }
function showTip(e) {
  if (!MAP) return;
  const r = cv.getBoundingClientRect(), { ox, oy } = view();
  const x = Math.floor((e.clientX - r.left - ox) / zoom), y = Math.floor((e.clientY - r.top - oy) / zoom);
  if (x < 0 || y < 0 || x >= MAP.w || y >= MAP.h) return;
  const [bx, by] = MAP.being, here = x === bx && y === by;
  const items = thingsAt(x, y), place = (MAP.places || []).find(p => p.x === x && p.y === y);
  const tip = $("#mapTip");
  tip.innerHTML = `<b>${here ? "🧍 He is here · " : ""}${esc(TNAME[MAP.terrain[y][x]] || "")}</b>${place ? ` · he calls it “${esc(place.name)}”` : ""}
    <div class="muted">${here ? "" : esc(dirWords(x - bx, y - by)) + " from him"}</div>
    ${items.length ? items.slice(0, 6).map(g => `<div>${g[0]} ${esc(g[1])}</div>`).join("") : '<div class="muted">nothing notable</div>'}`;
  tip.hidden = false;
  const px = Math.min(r.width - 280, Math.max(4, e.clientX - r.left + 12)), py = Math.min(r.height - tip.offsetHeight - 50, Math.max(4, e.clientY - r.top + 12));
  tip.style.left = px + "px"; tip.style.top = py + "px";
}
// "Find nearest …": shows where it is and the directions you could pass on to him.
const FINDERS = {
  food: { label: "food", test: o => isFood(o) },
  animal: { label: "animal", test: o => ["rabbit", "deer", "fish", "boar"].includes(o.k) },
  wood: { label: "wood or tinder", test: o => ["branch", "log", "dry_grass"].includes(o.k) },
  shelter: { label: "shelter", tiles: "c", test: o => o.k === "structure" && o.sh >= 0.5 },
  water: { label: "fresh water", tiles: "or" },
};
document.querySelectorAll("[data-find]").forEach(b => b.onclick = () => findNearest(b.dataset.find));
function findNearest(kind) {
  if (!MAP) return;
  const f = FINDERS[kind], [bx, by] = MAP.being, d = (x, y) => Math.max(Math.abs(x - bx), Math.abs(y - by));
  let best = null;
  for (const o of f.test ? MAP.objects : []) if (f.test(o) && (!best || d(o.x, o.y) < best.d)) best = { x: o.x, y: o.y, d: d(o.x, o.y), what: glyph(o) };
  if (f.tiles) for (let y = 0; y < MAP.h; y++) for (let x = 0; x < MAP.w; x++)
    if (f.tiles.includes(MAP.terrain[y][x]) && (!best || d(x, y) < best.d)) best = { x, y, d: d(x, y), what: [kind === "water" ? "💧" : "🕳️", kind === "water" ? "fresh water to drink" : "a cave to shelter in"] };
  const out = $("#findOut");
  if (!best) { FIND = null; out.innerHTML = `<span class="x" data-close>✕</span>No ${f.label} anywhere on the map right now.`; out.hidden = false; drawMap(); return; }
  FIND = best; follow = false; $("#follow").classList.remove("on");
  cam = [(bx + best.x) / 2 + .5, (by + best.y) / 2 + .5];
  const fit = Math.min(cv.clientWidth, cv.clientHeight) / (2 * best.d + 6); zoom = Math.max(6, Math.min(zoom, fit, 40));
  const dir = dirWords(best.x - bx, best.y - by);
  const thing = best.what[1].replace(/ \(.*/, ""), named = /^(a |an |fresh |fallen |meat|berries|dry |leaves|animal )/.test(thing) ? thing : "a " + thing;
  const advice = best.d === 0 ? `There is ${named} right where you are.` : `Go ${dir.replace(/^\d+ steps? /, "")} about ${best.d} steps. You will find ${named} there.`;
  out.innerHTML = `<span class="x" data-close>✕</span>${best.what[0]} <b>Nearest ${esc(f.label)}:</b> ${esc(best.what[1])}<br><span class="muted">${esc(dir)} from him</span>
    <div class="row"><button data-tell="${esc(advice)}">💬 Tell him this</button></div>`;
  out.hidden = false; drawMap();
}
$("#findOut").addEventListener("click", e => {
  if (e.target.closest("[data-close]")) { $("#findOut").hidden = true; FIND = null; drawMap(); }
  const t = e.target.closest("[data-tell]");
  if (t) { pendingMsg = t.dataset.tell; openTab("talk", true); }
});
function legendHTML() {
  const sw = Object.entries(TNAME).filter(([k]) => k !== "s").map(([k, n]) => `<span class="sw" style="background:${TCOL[k]}"></span><span>${esc(n)}</span>`).join("");
  const sym = [["🧍", "him"], ["🍎🫐🥔🍖🍄", "food (tap for how much)"], ["🌳🌿🌱", "trees and plants with nothing to eat now"], ["🦌🐇🐗🐟", "animals"],
    ["🪵🌾🍃🪨", "materials: wood, tinder, leaves, flint"], ["🛖", "a shelter with a roof"], ["🔥", "fire"]].map(([i, n]) => `<span>${i}</span><span>${n}</span>`).join("");
  return `<b>Ground</b><div class="g" style="margin:4px 0 8px">${sw}</div><b>Symbols</b><div class="g" style="grid-template-columns:auto 1fr;margin-top:4px">${sym}</div>
    <div class="muted" style="margin-top:6px">The faint ring around him is how far he can see. Tap anywhere on the map to see what is there.</div>`;
}
function drawMap() {
  if (!MAP || !MAP.terrain) return;
  const dpr = devicePixelRatio || 1, { W, H } = view();
  if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
  const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = "#05060a"; g.fillRect(0, 0, W, H);
  if (follow) cam = [MAP.being[0] + .5, MAP.being[1] + .5];
  const { ox, oy } = view();
  for (let y = 0; y < MAP.h; y++) {
    const row = MAP.terrain[y];
    for (let x = 0; x < MAP.w; x++) {
      const px = ox + x * zoom, py = oy + y * zoom;
      if (px < -zoom || py < -zoom || px > W || py > H) continue;
      g.fillStyle = TCOL[row[x]] || "#333"; g.fillRect(px, py, zoom + .5, zoom + .5);
      if (row[x] === "c" && zoom >= 10) { g.font = `${zoom * .75}px serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("🕳️", px + zoom / 2, py + zoom / 2); }
    }
  }
  if (zoom >= 18) { // faint grid so steps can be counted
    g.strokeStyle = "rgba(0,0,0,.18)"; g.lineWidth = 1; g.beginPath();
    for (let x = Math.max(0, Math.floor(-ox / zoom)); x <= MAP.w; x++) { const px = ox + x * zoom; if (px > W) break; g.moveTo(px, 0); g.lineTo(px, H); }
    for (let y = Math.max(0, Math.floor(-oy / zoom)); y <= MAP.h; y++) { const py = oy + y * zoom; if (py > H) break; g.moveTo(0, py); g.lineTo(W, py); }
    g.stroke();
  }
  // one symbol per tile: the most important thing there
  const top = new Map();
  for (const o of MAP.objects) {
    const key = o.x + "," + o.y, gl = glyph(o), cur = top.get(key);
    if (!cur || gl[2] > cur.gl[2]) top.set(key, { o, gl });
  }
  g.textAlign = "center"; g.textBaseline = "middle";
  top.delete(MAP.being[0] + "," + MAP.being[1]); // his own tile shows him, not what lies under him
  for (const { o, gl } of top.values()) {
    const px = ox + (o.x + .5) * zoom, py = oy + (o.y + .5) * zoom;
    if (px < -zoom || py < -zoom || px > W + zoom || py > H + zoom) continue;
    if (zoom >= 12) { g.font = `${zoom * .72}px serif`; g.fillText(gl[0], px, py); }
    else { g.fillStyle = DOTCOL[category(o)]; g.beginPath(); g.arc(px, py, Math.max(1.3, zoom * .28), 0, 7); g.fill(); }
  }
  // places he named
  g.font = `600 ${Math.max(10, Math.min(14, zoom * .55))}px system-ui`;
  for (const p of MAP.places || []) {
    const px = ox + (p.x + .5) * zoom, py = oy + p.y * zoom - 4;
    g.lineWidth = 3; g.strokeStyle = "rgba(0,0,0,.8)"; g.strokeText(p.name, px, py); g.fillStyle = "#f3e2b8"; g.fillText(p.name, px, py);
  }
  // night
  const dark = 1 - (MAP.daylight ?? 1);
  if (dark > 0.05) { g.fillStyle = `rgba(2,3,10,${Math.min(.45, dark * .45)})`; g.fillRect(0, 0, W, H); }
  const bx = ox + (MAP.being[0] + .5) * zoom, by = oy + (MAP.being[1] + .5) * zoom;
  // route to a found thing
  if (FIND) {
    const fx = ox + (FIND.x + .5) * zoom, fy = oy + (FIND.y + .5) * zoom;
    g.setLineDash([6, 5]); g.strokeStyle = "#f3d48a"; g.lineWidth = 2.5; g.beginPath(); g.moveTo(bx, by); g.lineTo(fx, fy); g.stroke(); g.setLineDash([]);
    g.strokeStyle = "#f3d48a"; g.lineWidth = 2; g.beginPath(); g.arc(fx, fy, Math.max(8, zoom * .7), 0, 7); g.stroke();
  }
  // him and how far he can see
  g.strokeStyle = "rgba(243,212,138,.45)"; g.lineWidth = 1.5; g.beginPath(); g.arc(bx, by, ((MAP.view || 1) + .5) * zoom, 0, 7); g.stroke();
  const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 300), R = Math.max(11, zoom * .7);
  g.fillStyle = `rgba(255,236,180,${0.15 + 0.2 * pulse})`; g.beginPath(); g.arc(bx, by, R + 6, 0, 7); g.fill();
  g.fillStyle = "#1b1710"; g.beginPath(); g.arc(bx, by, R, 0, 7); g.fill();
  g.strokeStyle = "#f3d48a"; g.lineWidth = 2.5; g.beginPath(); g.arc(bx, by, R, 0, 7); g.stroke();
  g.font = `${R * 1.25}px serif`; g.fillText(S && S.being && S.being.unconscious ? "😵" : S && S.being && S.being.asleep ? "😴" : "🧍", bx, by + 1);
  g.font = "600 11px system-ui"; g.lineWidth = 3; g.strokeStyle = "rgba(0,0,0,.85)";
  const lab = S && S.being && S.being.unconscious ? "HIM (out cold)" : "HIM";
  g.strokeText(lab, bx, by - R - 10); g.fillStyle = "#fff"; g.fillText(lab, bx, by - R - 10);
}
addEventListener("resize", drawMap);
setInterval(() => { if (MAP) drawMap(); }, 700); // keeps the marker pulsing

// ------------------------------------------------------------------ tabs
function openTab(name, scroll) {
  tab = name;
  document.querySelectorAll("[data-tab]").forEach(x => x.classList.toggle("active", x.dataset.tab === name));
  renderTab(true).then(() => { if (name === "talk" && pendingMsg) { $("#msgText").value = pendingMsg; pendingMsg = ""; $("#msgText").focus(); } });
  if (scroll) $("#tab").scrollIntoView({ behavior: "smooth", block: "start" });
}
document.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => openTab(b.dataset.tab));
let pendingMsg = "";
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
  return `<h2>Talk to him</h2>
    <div class="small muted">Your words arrive in his mind as a voice from nowhere. He isn't told who you are, and he doesn't have to believe, obey or answer. Short, concrete advice works best. Tip: use “Find nearest” on the map, then “Tell him this”.</div>
    <textarea id="msgText" placeholder="e.g. There are roots to dig 6 steps north-west of you."></textarea>
    <div class="row"><button data-act="send">Send</button><span class="small muted">${S.being.unconscious ? "He is blacked out: your words reach him as a dream, and he remembers it when he wakes." : S.being.asleep ? "He is asleep; your words will wake him." : ""}</span></div>
    ${tv ? `<h3>What he thinks your voice is</h3><div>${esc(tv)}</div>` : ""}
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
    <h3>Clock</h3><div>Speed ${S.speed}× (game seconds per real second) · measured ${S.perf.effective_speed}×</div>
    <div class="row"><input id="customSpeed" type="number" min="0" step="1" placeholder="custom ×"><button data-act="customSpeed">Set speed</button>
      <select id="fidelity" title="How often the mind thinks while the clock runs">
        <option value="high" ${S.fidelity === "high" ? "selected" : ""}>he thinks about every action</option>
        <option value="accelerated" ${S.fidelity === "accelerated" ? "selected" : ""}>habits and plans between decisions (cheaper)</option></select></div>`;
};
ACT.jump = async (b) => {
  const body = b.dataset.custom ? { amount: +$("#jAmt").value, unit: $("#jUnit").value, fidelity: $("#jFid").value }
    : { amount: +b.dataset.a, unit: b.dataset.u, fidelity: $("#jFid") ? $("#jFid").value : "auto" };
  try { await api("jump", body); toast("Time jump started"); await pollState(); renderTab(true); } catch (e) { toast(e.message, true); }
};
ACT.customSpeed = () => { const v = +$("#customSpeed").value; if (v >= 0) setSpeed(v); };
$("#tab").addEventListener("change", e => { if (e.target.id === "fidelity") api("fidelity", { fidelity: e.target.value }).then(pollState).catch(x => toast(x.message, true)); });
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
