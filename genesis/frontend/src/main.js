// GENESIS observer. Everything shown comes from the running simulation's API: this file never writes
// thoughts, dialogue or history, and it shows no feature that does not work.
import { World3D } from "./world3d.js";
import { ICONS } from "./icons.gen.js";
import { Sound } from "./sound.js";
import { PROFILES, PROFILE_ORDER, detectProfile } from "./graphics.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ic = n => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ""}</svg>`;
const DAY = 1440, YEAR = 120 * DAY;
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
const isPhone = () => matchMedia("(max-width: 760px)").matches;

// ------------------------------------------------------------------ preferences (this device only)
const PREF = Object.assign({ quality: "auto", gfxv: 2, dynres: true, diag: false, indicator: true, subtitles: true, sound: false, volume: 0.6, exposure: 1, cam: "follow" },
  JSON.parse(localStorage.getItem("genesis.prefs") || "{}"));
// the old Low/Medium/High/Ultra choice was picked before profiles existed: let detection choose once, the person can still override
if ((PREF.gfxv || 1) < 2) { PREF.quality = "auto"; PREF.gfxv = 2; }
const savePrefs = () => localStorage.setItem("genesis.prefs", JSON.stringify(PREF));

// ------------------------------------------------------------------ helpers
async function api(path, body) {
  const opt = body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const r = await fetch("/api/" + path, opt);
  const j = await r.json().catch(() => ({ error: "bad response" }));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
function toast(msg, bad) {
  const t = $("#toast"); t.textContent = msg; t.classList.toggle("bad", !!bad); t.classList.add("show");
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove("show"), 3800);
}
function fmtT(t) {
  const y = Math.floor(t / YEAR), d = Math.floor((t % YEAR) / DAY), h = Math.floor((t % DAY) / 60), m = t % 60;
  return `Y${y} · Day ${d + 1} · ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
function fmtDur(min) {
  if (min >= YEAR) return `${(min / YEAR).toFixed(min >= 10 * YEAR ? 0 : 1)} years`;
  if (min >= 2 * DAY) return `${Math.round(min / DAY)} days`;
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m} min`;
}
const meter = (v, tone) => `<div class="meter ${tone || ""}"><i style="width:${Math.round(Math.max(0, Math.min(1, v)) * 100)}%"></i></div>`;
function dirWords(dx, dy) {
  if (!dx && !dy) return "right where he is";
  const steps = Math.max(Math.abs(dx), Math.abs(dy)), a = Math.atan2(dy, dx) * 180 / Math.PI;
  const names = ["east", "south-east", "south", "south-west", "west", "north-west", "north", "north-east"];
  return `${steps} step${steps > 1 ? "s" : ""} ${names[((Math.round(a / 45) % 8) + 8) % 8]}`;
}

// ------------------------------------------------------------------ the 3D world
let S = null, MAP = null;
const world = new World3D($("#world"), { onPick: p => onPick(p) });
const DETECTED = detectProfile(world.renderer);
const applyGraphics = () => { world.dyn.enabled = PREF.dynres; world.setQuality(PREF.quality === "auto" ? DETECTED.id : PREF.quality); };
applyGraphics(); world.setIndicator(PREF.indicator); world.setExposure(PREF.exposure);
const sound = new Sound(world);
world.onThunder = () => sound.thunder();
if (PREF.sound) addEventListener("pointerdown", () => sound.enable(PREF.volume), { once: true });

// ------------------------------------------------------------------ polling
let lastSpeed = 1, prevJob = null;
async function pollState() {
  try {
    const st = await api("state");
    if (!st.being) return;
    S = st; world.setState(S);
    if (S.speed > 0) lastSpeed = S.speed;
    renderTop(); renderStatus(); sound.update(S);
    if (prevJob?.status === "running" && S.job && S.job.status !== "running") { toast("Time jump " + S.job.status); dockDot("time", true); }
    prevJob = S.job;
    if (panel && !busy() && Date.now() - lastPanel > 3000) renderPanel();
  } catch (e) {
    $("#clock").innerHTML = `<span class="c-bad">Can't reach the world right now (it may be restarting). Retrying…</span>`;
  }
}
async function pollMap() {
  try {
    const m = await api("map" + (world.tv ? "?tv=" + world.tv : ""));
    if (m.terrain || MAP) { MAP = m.terrain ? m : { ...MAP, ...m }; world.setMap(m); }
    if (world.terrain) $("#loading").classList.add("gone");
  } catch (e) { }
}

// ------------------------------------------------------------------ feed and subtitles
const FEED = []; let feedSeq = 0, firstFeed = true;
const shortTime = s => String(s || "").replace(/^Year (\d+), day (\d+) \([a-z]+\), /, (m, y, d) => `Day ${d} · `);
const SPOKEN = { thought: "His thought", reflection: "He reflects", being_speaks: "He speaks", voice_reply: "His answer to you", creator_message: "You" };
async function pollFeed() {
  try {
    const items = await api("feed?since=" + feedSeq);
    if (items.length && items[items.length - 1].seq < feedSeq) FEED.length = 0;
    for (const it of items) {
      feedSeq = Math.max(feedSeq, it.seq); FEED.push(it);
      if (!firstFeed) {
        if (it.kind === "voice_reply" || it.kind === "being_speaks") { world.pulseVoice(); if (panel !== "talk") dockDot("talk", true); }
        if (it.kind === "being_speaks" && panel !== "talk") toast("He is speaking to you. Open Communicate to answer.");
        if (SPOKEN[it.kind] && it.text) subtitle(SPOKEN[it.kind], it.text);
      }
    }
    if (firstFeed) { const last = [...items].reverse().find(i => SPOKEN[i.kind] && i.kind !== "creator_message" && i.text); if (last) subtitle(SPOKEN[last.kind], last.text); }
    firstFeed = false;
    FEED.splice(0, Math.max(0, FEED.length - 300));
    if (items.length && panel === "observe" && !busy()) renderPanel();
  } catch (e) { }
}
function subtitle(who, text) {
  if (!PREF.subtitles && !document.body.classList.contains("cine")) return;
  const el = $("#subtitle"); el.innerHTML = `<span class="who">${esc(who)}</span><span class="tx">${esc(text)}</span>`;
  el.hidden = false; el.style.opacity = 1;
  clearTimeout(subtitle.h); subtitle.h = setTimeout(() => { el.style.opacity = 0; setTimeout(() => el.hidden = true, 300); }, Math.min(16000, 5000 + text.length * 45));
}

// ------------------------------------------------------------------ top bar
const WXI = { clear: "sun", cloudy: "cloud", rain: "cloud-rain", storm: "cloud-lightning", snow: "cloud-snow", fog: "cloud-fog" };
const SPEEDS = [1, 10, 100, 1000];
$("#speeds").innerHTML = SPEEDS.map(v => `<button data-speed="${v}" title="${v}× real time">${v}×</button>`).join("");
$("#speeds").onclick = e => { const b = e.target.closest("[data-speed]"); if (b) setSpeed(+b.dataset.speed); };
$("#btnPause").onclick = () => setSpeed(S && S.speed > 0 ? 0 : lastSpeed || 1);
$("#btnSettings").innerHTML = ic("settings"); $("#btnSettings").onclick = () => openSettings();
$("#btnFull").innerHTML = ic("maximize"); $("#btnFull").onclick = toggleFull;
$("#panelClose").innerHTML = ic("x"); $("#modalClose").innerHTML = ic("x");
function toggleFull() { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.(); }
document.addEventListener("fullscreenchange", () => $("#btnFull").innerHTML = ic(document.fullscreenElement ? "minimize" : "maximize"));
function setSpeed(v) { api("speed", { speed: v }).then(pollState).catch(x => toast(x.message, true)); }
function renderTop() {
  $("#universe").textContent = S.slot ? "World · " + S.slot.replace(/_/g, " ") : "";
  const c = S.clock, hm = (/(\d\d:\d\d)\s*$/.exec(S.time) || [])[1] || "";
  const night = (S.daylight ?? 1) < 0.1, wk = S.weather.kind;
  const wx = `${ic(wk === "clear" && night ? "moon" : WXI[wk] || "cloud")}<span class="x-sm">${cap(wk)}</span> ${Math.round(S.temperature)}°C`;
  let job = "";
  if (S.job && S.job.status === "running") job = `<span class="sep">·</span><span class="job">${ic("fast-forward")} jumping ${Math.round(S.job.done / S.job.minutes * 100)}%</span>`;
  const status = S.error ? `<span class="sep">·</span><span class="c-bad x-sm">${esc(S.error)}</span>` : S.thinking ? `<span class="sep x-sm">·</span><span class="muted x-sm">thinking…</span>` : "";
  $("#clock").innerHTML = `<span class="x-sm">Year ${c.year}</span><span class="sep x-sm">·</span><span>Day ${c.day_of_year + 1}</span><span class="sep">·</span><span class="x-sm">${cap(c.season)}</span><span class="sep x-sm">·</span><span>${hm}</span><span class="sep">·</span>${wx}${job}${status}`;
  $$("#speeds [data-speed]").forEach(b => b.classList.toggle("on", +b.dataset.speed === S.speed));
  $("#btnPause").innerHTML = ic(S.speed > 0 ? "pause" : "play"); $("#btnPause").classList.toggle("on", S.speed === 0);
  $("#btnPause").title = S.speed > 0 ? "Pause (Space)" : "Resume (Space)";
}

// ------------------------------------------------------------------ status card
function vitals(body) {
  const lvl = (v, words) => { for (const [lim, w, c] of words) if (v < lim) return [w, c]; return words[words.length - 1].slice(1); };
  const warm = body.warmth;
  return [
    { key: "food", icon: "utensils", lab: "Food", v: body.satiety, w: lvl(body.satiety, [[0.1, "Starving", "bad"], [0.35, "Hungry", "warn"], [0.75, "Fed", "good"], [9, "Full", "good"]]) },
    { key: "water", icon: "droplet", lab: "Water", v: body.hydration, w: lvl(body.hydration, [[0.15, "Parched", "bad"], [0.4, "Thirsty", "warn"], [9, "Fine", "good"]]) },
    { key: "warmth", icon: "thermometer", lab: "Warmth", v: warm, w: warm < 0.12 ? ["Freezing", "bad"] : warm < 0.3 ? ["Cold", "warn"] : warm <= 0.8 ? ["Comfortable", "good"] : warm <= 0.9 ? ["Hot", "warn"] : ["Overheating", "bad"] },
    { key: "health", icon: "heart", lab: "Health", v: body.integrity, w: lvl(body.integrity, [[0.15, "Critical", "bad"], [0.5, "Hurt", "warn"], [9, "Healthy", "good"]]) },
    { key: "energy", icon: "zap", lab: "Energy", v: body.energy, w: lvl(body.energy, [[0.2, "Exhausted", "bad"], [0.45, "Tired", "warn"], [9, "Rested", "good"]]) },
    { key: "dry", icon: "umbrella", lab: "Dry", v: 1 - body.wet, w: lvl(1 - body.wet, [[0.4, "Soaked", "bad"], [0.8, "Damp", "warn"], [9, "Dry", "good"]]) },
  ];
}
const NEED = { food: "food", water: "water", warmth: "warmth: fire, shelter, staying dry", health: "rest to recover", energy: "sleep", dry: "to get out of the wet" };
function stateChip(b) {
  if (b.unconscious) return `<span class="chip bad">${ic("eye-off")} Blacked out${b.wakes_in ? " · wakes in " + fmtDur(b.wakes_in) : ""}</span>`;
  if (b.asleep) return `<span class="chip">${ic("moon")} Asleep</span>`;
  if (b.lying) return `<span class="chip">${ic("moon")} Lying awake</span>`;
  return `<span class="chip good">${ic("eye")} Awake</span>`;
}
const VERB = { go_to: "walking", move: "walking", dig: "digging", eat: "eating", drink: "drinking", take: "picking something up", drop: "putting something down",
  examine: "examining something", strike: "striking stones", rub: "rubbing sticks for fire", build: "building", bind: "tying things together", cut: "cutting",
  carve: "carving", shape: "shaping", plant: "planting", wait: "waiting", rest: "resting", sleep: "sleeping", reflect: "thinking it over", speak: "speaking",
  throw: "throwing", mark: "making a mark", name_place: "naming a place", wear: "putting something on", put: "putting something somewhere", dismantle: "taking something apart" };
let statusMin = isPhone();
function renderStatus() {
  const b = S.being, V = vitals(b.body);
  const worst = V.filter(x => x.w[1] !== "good").sort((a, c) => (a.w[1] === "bad" ? 0 : 1) - (c.w[1] === "bad" ? 0 : 1) || a.v - c.v);
  const need = worst.length ? `Most needs <b class="c-${worst[0].w[1]}">${worst.slice(0, 2).map(x => NEED[x.key]).join("; ")}</b>` : `<span class="c-good">He's doing fine right now.</span>`;
  const doing = b.unconscious || b.asleep ? "" : `<div class="st-doing">${b.activity ? `<b>${b.lying ? "Lying down, waiting for sleep to come" : cap(VERB[b.activity] || b.activity.replace(/_/g, " "))}</b>` : ""}${b.intention ? ` · ${esc(b.intention)}` : ""}</div>`;
  $("#status").classList.toggle("min", statusMin);
  $("#status").innerHTML = `
    <div class="st-top"><span class="st-name">${esc(b.name || "The inhabitant")}</span>${stateChip(b)}
      <button class="icon-btn st-min" id="stMin" title="${statusMin ? "Show" : "Hide"} details">${ic(statusMin ? "chevron-down" : "chevron-up")}</button></div>
    <div class="st-body"><div class="needline">${need}</div>
    <div class="vitals">${V.map(x => `<div class="vital"><div class="top"><span>${ic(x.icon)}${x.lab}</span><span class="word c-${x.w[1]}">${x.w[0]}</span></div>${meter(x.v, x.w[1])}</div>`).join("")}</div>
    ${doing}</div>`;
  $("#stMin").onclick = () => { statusMin = !statusMin; renderStatus(); };
}

// ------------------------------------------------------------------ camera toolbar
const CAMS = [["follow", "crosshair", "Follow him"], ["third", "video", "Behind him"], ["first", "scan-eye", "Through his eyes"], ["orbit", "orbit", "Slow orbit"],
  ["cinematic", "film", "Cinematic (C)"], ["god", "compass", "Free camera: WASD to move, drag to pan"], ["map", "map", "World map (M)"]];
$("#cam").innerHTML = `<button class="icon-btn keep" id="camFocus" title="Find him">${ic("locate")}</button><button class="icon-btn" id="camMore" title="Camera modes" style="display:none">${ic("layers")}</button><hr>` +
  CAMS.map(([m, i, t]) => `<button class="icon-btn opt" data-cam="${m}" title="${t}" aria-label="${t}">${ic(i)}</button>`).join("");
if (isPhone()) $("#camMore").style.display = "";
$("#camFocus").onclick = () => { if (document.body.classList.contains("cine")) setCam("follow"); world.focusBeing(); setCamButtons(); };
$("#camMore").onclick = () => $("#cam").classList.toggle("expand");
$("#cam").addEventListener("click", e => { const b = e.target.closest("[data-cam]"); if (b) { setCam(b.dataset.cam); if (isPhone()) $("#cam").classList.remove("expand"); } });
function setCam(m) {
  world.setMode(m); PREF.cam = m === "cinematic" ? PREF.cam : m; savePrefs();
  document.body.classList.toggle("cine", m === "cinematic");
  if (m === "cinematic") { closePanel(); hideTip(); toast("Cinematic view. Press Esc or C to leave."); }
  setCamButtons();
}
function setCamButtons() { $$("#cam [data-cam]").forEach(b => b.classList.toggle("on", b.dataset.cam === world.mode)); }
setCam(PREF.cam && PREF.cam !== "map" ? PREF.cam : "follow");

// ------------------------------------------------------------------ what is where (shared by the tap card and Find)
const TNAME = { "~": "the sea (salt water)", o: "a lake (fresh water)", r: "a river (fresh water)", b: "beach", g: "grassland", f: "forest", k: "bare rock", M: "mountain", c: "a cave (full shelter)", s: "dug soil" };
function describe(o) {
  if (o.b) return "fire";
  switch (o.k) {
    case "structure": return o.sh >= 0.5 ? "a shelter he built (keeps the rain off)" : "something he started building (no roof yet)";
    case "deer": return "a deer (runs away; meat and hide)"; case "rabbit": return "a rabbit (runs away; meat)";
    case "boar": return "a boar (dangerous, fights back)"; case "fish": return "fish";
    case "dog": return o.dd ? "his dog (dead)" : (o.nm ? `${o.nm}, his dog` : "his dog");
    case "tree": return o.s > 0 ? `a fruit tree (${o.s} fruit)` : "a tree (no fruit now)";
    case "berry_bush": return o.s > 0 ? `a berry bush (${o.s} berries)` : "a berry bush (bare now)";
    case "dark_bush": return o.s > 0 ? `a dark berry bush (${o.s}; may not be safe)` : "a dark berry bush (bare)";
    case "root_plant": return o.s > 0 ? `a root plant (${o.s} roots to dig up)` : "a root plant (nothing to dig now)";
    case "reeds": return "reeds (fibre for tying)"; case "sprout": return "a sprout";
    case "fruit": return "fallen fruit"; case "berry": return "berries on the ground"; case "dark_berry": return "dark berries (may not be safe)";
    case "root": return "a dug-up root"; case "meat": return "meat"; case "mushroom": return "a mushroom"; case "pale_mushroom": return "a pale mushroom (may not be safe)";
    case "branch": return "a branch (wood)"; case "log": return "a log"; case "leaves": return "leaves (roofing)"; case "dry_grass": return "dry grass (tinder, roofing)";
    case "flint": return "flint (sharp stone, sparks)"; case "hide": return "an animal hide (warm to wear)"; case "monolith": return "a monolith"; case "gold_cube": return "a gold cube";
  }
  return o.k.replace(/_/g, " ");
}
const isFood = o => ["fruit", "berry", "root", "meat", "mushroom"].includes(o.k) || (["tree", "berry_bush", "root_plant"].includes(o.k) && o.s > 0);
const FINDERS = {
  food: { label: "food", icon: "apple", test: isFood },
  water: { label: "fresh water", icon: "droplet", tiles: "or" },
  shelter: { label: "shelter", icon: "house", tiles: "c", test: o => o.k === "structure" && o.sh >= 0.5 },
  wood: { label: "wood or tinder", icon: "tree-pine", test: o => ["branch", "log", "dry_grass"].includes(o.k) },
  animal: { label: "animals", icon: "rabbit", test: o => ["rabbit", "deer", "fish", "boar", "dog"].includes(o.k) },
};
function adviceFor(x, y, what) {
  const [bx, by] = MAP.being, d = Math.max(Math.abs(x - bx), Math.abs(y - by)), dir = dirWords(x - bx, y - by);
  const thing = what.replace(/ \(.*/, "");
  return d === 0 ? `There is ${thing} right where you are.` : `Go ${dir.replace(/^\d+ steps? /, "")} about ${d} steps. You will find ${thing} there.`;
}
let FOUND = null;
function findNearest(kind) {
  if (!MAP) return;
  const f = FINDERS[kind], [bx, by] = MAP.being, d = (x, y) => Math.max(Math.abs(x - bx), Math.abs(y - by));
  let best = null;
  if (f.test) for (const o of MAP.objects) if (f.test(o) && (!best || d(o.x, o.y) < best.d)) best = { x: o.x, y: o.y, d: d(o.x, o.y), what: describe(o) };
  if (f.tiles) for (let y = 0; y < MAP.h; y++) for (let x = 0; x < MAP.w; x++)
    if (f.tiles.includes(MAP.terrain[y][x]) && (!best || d(x, y) < best.d)) best = { x, y, d: d(x, y), what: kind === "water" ? "fresh water to drink" : "a cave to shelter in" };
  FOUND = best ? { ...best, kind, label: f.label } : { none: true, kind, label: f.label };
  if (best) { world.showFind(best.x, best.y); setCamButtons(); } else world.clearFind();
  renderPanel();
}

// ------------------------------------------------------------------ tap on the world
let pickFor = null;
function onPick(p) {
  if (!MAP || p.x < 0 || p.y < 0 || p.x >= MAP.w || p.y >= MAP.h) return hideTip();
  if (pickFor) { const f = pickFor; pickFor = null; document.body.style.cursor = ""; return f(p); }
  const [bx, by] = MAP.being, here = p.x === bx && p.y === by;
  const things = MAP.objects.filter(o => Math.abs(o.x - p.x) <= 0 && Math.abs(o.y - p.y) <= 0).map(describe);
  const place = (MAP.places || []).find(q => q.x === p.x && q.y === p.y);
  const top = things.find(t => !/^a tree \(no|bare|nothing to dig|a sprout|reeds/.test(t)) || things[0];
  const tip = $("#tip");
  tip.innerHTML = `<button class="icon-btn x" data-close>${ic("x")}</button>
    <div class="t1">${here ? "He is here · " : ""}${esc(cap(TNAME[MAP.terrain[p.y][p.x]] || ""))}</div>
    ${place ? `<div class="small c-good">He calls this place “${esc(place.name)}”</div>` : ""}
    <div class="small muted">${here ? "" : esc(dirWords(p.x - bx, p.y - by)) + " from him · " + Math.max(Math.abs(p.x - bx), Math.abs(p.y - by)) * 10 + " m"}</div>
    ${things.length ? `<ul>${things.slice(0, 6).map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : `<div class="small muted" style="margin-top:6px">Nothing notable here.</div>`}
    ${!here ? `<div class="row"><button class="btn sm" data-tell="${esc(adviceFor(p.x, p.y, top || TNAME[MAP.terrain[p.y][p.x]] || "this place"))}">${ic("message-circle")} Tell him the way</button></div>` : ""}`;
  tip.hidden = false;
  const ev = window.event;
  if (!isPhone() && ev) { tip.style.left = Math.min(innerWidth - 290, ev.clientX + 14) + "px"; tip.style.top = Math.min(innerHeight - tip.offsetHeight - 100, ev.clientY + 14) + "px"; }
}
function hideTip() { $("#tip").hidden = true; }
$("#tip").addEventListener("click", e => {
  if (e.target.closest("[data-close]")) hideTip();
  const t = e.target.closest("[data-tell]"); if (t) { hideTip(); tellHim(t.dataset.tell); }
});
let pendingMsg = "";
function tellHim(text) { pendingMsg = text; openPanel("talk"); }

// ------------------------------------------------------------------ dock and panels
const PANELS = [["observe", "eye", "Observe"], ["inhabitant", "user", "Inhabitant"], ["mind", "brain", "Mind"], ["talk", "message-circle", "Communicate"],
  ["world", "globe", "World"], ["time", "clock", "Time"], ["chronicle", "book-open", "Chronicle"]];
const PHONE_DOCK = ["observe", "inhabitant", "talk", "time", "chronicle"];
$("#dock").innerHTML = PANELS.map(([k, i, n]) => `<button data-panel="${k}" class="${PHONE_DOCK.includes(k) ? "" : "desk"}">${ic(i)}<span>${n === "Communicate" && isPhone() ? "Talk" : n}</span></button>`).join("")
  + `<button data-panel="more" class="more">${ic("ellipsis")}<span>More</span></button>`;
$("#dock").onclick = e => { const b = e.target.closest("[data-panel]"); if (b) panel === b.dataset.panel ? closePanel() : openPanel(b.dataset.panel); };
function dockDot(k, on) { $(`#dock [data-panel="${k}"]`)?.classList.toggle("dot", on); }
let panel = null, lastPanel = 0;
const TITLE = Object.fromEntries(PANELS.map(([k, , n]) => [k, n])); TITLE.more = "More";
function openPanel(name) {
  panel = name; dockDot(name, false); hideTip();
  if (document.body.classList.contains("cine")) setCam("follow");
  $("#panelTitle").textContent = TITLE[name]; $("#panel").classList.add("open"); $("#panel").classList.remove("full"); $("#panel").setAttribute("aria-hidden", "false");
  document.body.classList.add("panel-open");
  $$("#dock [data-panel]").forEach(b => b.classList.toggle("on", b.dataset.panel === name || (name !== "more" && isPhone() && b.dataset.panel === "more" && !PHONE_DOCK.includes(name))));
  $("#panelBody").scrollTop = 0; renderPanel(true);
}
function closePanel() {
  panel = null; $("#panel").classList.remove("open", "full"); $("#panel").setAttribute("aria-hidden", "true"); document.body.classList.remove("panel-open");
  $$("#dock [data-panel]").forEach(b => b.classList.remove("on"));
}
$("#panelClose").onclick = closePanel;
function busy() { const a = document.activeElement; return a && ($("#panel").contains(a) || $("#modal").contains(a)) && /INPUT|TEXTAREA|SELECT/.test(a.tagName); }
async function renderPanel(force) {
  if (!panel || !S) return;
  lastPanel = Date.now(); const name = panel;
  try {
    const html = await R[name](force);
    if (html !== undefined && panel === name && (force || !busy())) {
      const body = $("#panelBody"), top = body.scrollTop; body.innerHTML = html; body.scrollTop = top;
      AFTER[name]?.();
    }
  } catch (e) { $("#panelBody").innerHTML = `<div class="c-bad">${esc(e.message)}</div>`; }
}
$("#panelBody").addEventListener("click", e => { const a = e.target.closest("[data-act]"); if (a) ACT[a.dataset.act](a, e); });
$("#panelBody").addEventListener("change", e => CHANGE[e.target.id]?.(e.target));
$("#panelBody").addEventListener("input", e => INPUT[e.target.id]?.(e.target));
const R = {}, ACT = {}, AFTER = {}, CHANGE = {}, INPUT = {};

// swipe the bottom sheet (phones)
(() => {
  let y0 = null, h0 = 0; const g = $("#grab"), p = $("#panel");
  g.addEventListener("pointerdown", e => { y0 = e.clientY; h0 = p.offsetHeight; g.setPointerCapture(e.pointerId); p.style.transition = "none"; });
  g.addEventListener("pointermove", e => { if (y0 === null) return; const dy = e.clientY - y0; p.style.transform = dy > 0 ? `translateY(${dy}px)` : ""; if (dy < 0) p.style.height = Math.min(innerHeight - 60, h0 - dy) + "px"; });
  g.addEventListener("pointerup", e => {
    if (y0 === null) return; const dy = e.clientY - y0; y0 = null; p.style.transition = ""; p.style.transform = ""; p.style.height = "";
    if (dy > 90) closePanel(); else if (dy < -60) p.classList.add("full"); else if (Math.abs(dy) < 5) p.classList.toggle("full");
  });
})();

// --- More (phones)
R.more = () => `<div class="quick" style="grid-template-columns:1fr 1fr">${[["mind", "brain", "Mind"], ["world", "globe", "World"]].map(([k, i, n]) => `<button class="btn" data-act="go" data-p="${k}" style="min-height:64px">${ic(i)} ${n}</button>`).join("")}
  <button class="btn" data-act="settings" style="min-height:64px">${ic("settings")} Settings</button><button class="btn" data-act="full" style="min-height:64px">${ic("maximize")} Full screen</button></div>
  <h3>Speed</h3><div class="seg" style="width:100%">${[0, ...SPEEDS].map(v => `<button style="flex:1" data-act="speed" data-v="${v}" class="${S.speed === v ? "on" : ""}">${v ? v + "×" : "Pause"}</button>`).join("")}</div>`;
ACT.go = b => openPanel(b.dataset.p); ACT.settings = () => openSettings(); ACT.full = () => toggleFull(); ACT.speed = b => setSpeed(+b.dataset.v);

// --- Observe: what he is doing right now, the camera, and help finding things
const FEED_ICON = { thought: "brain", reflection: "sparkles", chapter: "book-open", action: "hand", being_speaks: "message-circle", voice_reply: "message-circle", creator_message: "send",
  collapse: "triangle-alert", jump: "fast-forward", intervention: "wand-sparkles", goal: "target", discovery: "sparkles", creation: "hammer", construction: "house", belief: "brain",
  named_self: "user", companion: "heart", journal: "book-open", self_image: "scan-eye", environment: "cloud", error: "triangle-alert", emotion: "heart", episode: "history" };
const LABEL = { companion: "His dog", journal: "His journal", self_image: "How he sees himself now", creator_message: "You said", voice_reply: "He answered you", being_speaks: "He spoke to you", collapse: "His body", intervention: "You changed the world" };
function actionHTML(text) {
  const m = /^([a-z_]+)(?: \((.*?)\))?: (.*)$/s.exec(text || "");
  return m ? `<span class="verb">${esc(cap(VERB[m[1]] || m[1].replace(/_/g, " ")))}</span>${m[2] ? ` <span class="muted small">${esc(m[2])}</span>` : ""} · ${esc(m[3])}` : esc(text);
}
function evHTML(kind, when, text, extra, count) {
  const body = kind === "action" ? actionHTML(text) : (LABEL[kind] ? `<b>${LABEL[kind]}:</b> ` : "") + (text ? esc(text) : '<span class="muted">(no words)</span>');
  return `<div class="ev k-${kind}"><div class="ico">${ic(FEED_ICON[kind] || "activity")}</div><div><div class="when">${esc(when)}${count > 1 ? `<span class="count">×${count}</span>` : ""}</div><div class="txt">${body}</div>${extra || ""}</div></div>`;
}
let feedMind = false;
R.observe = () => {
  const b = S.being;
  let found = "";
  if (FOUND) found = FOUND.none ? `<div class="card">No ${esc(FOUND.label)} anywhere in the world right now.</div>`
    : `<div class="card gold"><b>Nearest ${esc(FOUND.label)}</b>: ${esc(FOUND.what)}<div class="small muted">${esc(dirWords(FOUND.x - MAP.being[0], FOUND.y - MAP.being[1]))} from him (${FOUND.d * 10} m). Marked in the world with a beam and a path.</div>
       <div class="row"><button class="btn primary sm" data-act="tell" data-t="${esc(adviceFor(FOUND.x, FOUND.y, FOUND.what))}">${ic("message-circle")} Tell him this</button><button class="btn sm ghost" data-act="clearFind">Clear</button></div></div>`;
  const items = FEED.slice().reverse().filter(i => !feedMind || ["thought", "reflection", "journal", "self_image", "being_speaks", "voice_reply", "creator_message", "chapter"].includes(i.kind)).slice(0, 80);
  return `<h3>Right now</h3>
    <div class="card">${b.unconscious ? "He is blacked out." : b.asleep ? "He is asleep." : b.lying ? "He is lying down, still awake, waiting for sleep to come." : `${esc(cap(VERB[b.activity] || (b.activity || "idle").replace(/_/g, " ")))}.`} ${b.intention ? `<span class="muted">He plans to: ${esc(b.intention)}</span>` : ""}
      ${b.last_thought ? `<div style="margin-top:8px;font-style:italic">“${esc(b.last_thought)}”</div>` : ""}</div>
    <h3>Find the nearest</h3>
    <div class="row">${Object.entries(FINDERS).map(([k, f]) => `<button class="btn sm ${FOUND?.kind === k ? "primary" : ""}" data-act="find" data-k="${k}">${ic(f.icon)} ${cap(f.label.replace(" or tinder", ""))}</button>`).join("")}</div>
    ${found}
    <h3 style="display:flex;align-items:center">Live activity <span style="flex:1"></span><span class="seg"><button data-act="feedAll" class="${feedMind ? "" : "on"}">All</button><button data-act="feedMind" class="${feedMind ? "on" : ""}">Thoughts and words</button></span></h3>
    ${items.map(i => evHTML(i.kind, shortTime(i.time) + (i.fidelity && i.fidelity !== "high" ? " · " + i.fidelity : ""), i.text,
      i.kind === "voice_reply" && i.interpretation ? `<div class="small muted">How he took your words: ${esc(i.interpretation)}</div>` : "")).join("") || '<div class="empty">Waiting for activity…</div>'}
    <h3>Camera</h3><div class="hint">Drag to look around, scroll or pinch to zoom, double-click the ground to fly there. In the free camera, WASD or the arrow keys move you (Shift for faster). Tap the ground to see what is there.</div>`;
};
ACT.find = b => findNearest(b.dataset.k);
ACT.clearFind = () => { FOUND = null; world.clearFind(); renderPanel(true); };
ACT.tell = b => tellHim(b.dataset.t);
ACT.feedAll = () => { feedMind = false; renderPanel(true); }; ACT.feedMind = () => { feedMind = true; renderPanel(true); };

// --- Inhabitant: the body and what it senses
R.inhabitant = () => {
  const b = S.being, body = b.body, V = vitals(body), p = b.perception || {};
  const list = a => (a || []).map(x => typeof x === "string" ? x : `${x.what}${x.where ? " — " + x.where : ""}`);
  return `<div class="row" style="margin-top:2px">${stateChip(b)}<span class="tag">Age ${esc(b.age)}</span>${b.voice_heard ? `<span class="tag">Has heard your voice ${b.voice_heard} times</span>` : ""}</div>
    <h3>Through his eyes <span class="muted" style="text-transform:none;letter-spacing:0">(looking ${esc(b.facing || "north")}${b.sees ? "" : " · his mind is not receiving pictures"})</span></h3>
    ${b.unconscious || b.asleep
      ? `<div class="eyes closed"><div>${ic("eye-off")}<b>His eyes are closed</b><span>${b.unconscious ? "He has blacked out" : "He is asleep"}, so he sees nothing. He'll see again when he wakes.</span></div></div>`
      : `<img class="eyes" alt="What he sees" src="/api/view?m=${S.clock.minute}">`}
    <h3>Body</h3>
    ${V.map(x => `<div class="bigmeter"><div class="top"><span>${ic(x.icon)} ${x.lab}</span><span class="c-${x.w[1]}">${x.w[0]} <span class="muted small">${x.v.toFixed(2)}</span></span></div>${meter(x.v, x.w[1])}</div>`).join("")}
    ${body.pain > 0.02 ? `<div class="bigmeter"><div class="top"><span>Pain</span><span class="c-warn">${Math.round(body.pain * 100)}%</span></div>${meter(body.pain, "warn")}</div>` : ""}
    ${body.sickness > 0.02 ? `<div class="bigmeter"><div class="top"><span>Sickness</span><span class="c-warn">${Math.round(body.sickness * 100)}%</span></div>${meter(body.sickness, "warn")}</div>` : ""}
    ${(b.sensations || []).length ? `<div class="card small">${b.sensations.map(esc).join("<br>")}</div>` : ""}
    <h3>Holding</h3><div>${b.held.length ? b.held.map(h => `<span class="tag gold">${esc(h)}</span>`).join("") : '<span class="muted">Nothing</span>'}</div>
    <h3>What he can sense</h3>
    <dl class="kv"><dt>Ground</dt><dd>${esc(p.ground || "")}</dd><dt>Air</dt><dd>${esc(p.air || "")}</dd><dt>Sky</dt><dd>${esc(p.sky || "")}</dd><dt>Can see</dt><dd>${p.view_radius ?? "?"} steps</dd>
    ${(p.senses || []).length ? `<dt>Senses</dt><dd>${p.senses.map(esc).join("; ")}</dd>` : ""}
    ${(p.sounds || []).length ? `<dt>Hears</dt><dd>${p.sounds.map(esc).join("; ")}</dd>` : ""}</dl>
    ${list(p.near).length ? `<h3>Within reach</h3><ul class="small">${list(p.near).map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    ${list(p.in_view).length ? `<h3>In view</h3><ul class="small">${list(p.in_view).slice(0, 14).map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    ${list(p.landscape).length ? `<h3>Around him</h3><div class="small muted">${list(p.landscape).map(esc).join(" · ")}</div>` : ""}
    <h3>Places he has named</h3><div>${b.places.map(q => `<span class="tag">${esc(q.name)}</span>`).join("") || '<span class="muted small">None yet</span>'}</div>
    <h3>Skills <span class="muted" style="text-transform:none;letter-spacing:0">(grow with practice)</span></h3>
    <div class="grid2">${Object.entries(b.skills).sort((a, c) => c[1] - a[1]).map(([k, v]) => `<div><div class="top small" style="display:flex;justify-content:space-between"><span>${esc(cap(k))}</span><span class="muted">${v.toFixed(2)}</span></div>${meter(v, "gold")}</div>`).join("") || '<span class="muted small">None yet</span>'}</div>
    <h3>Temperament</h3><div class="small muted">${Object.entries(b.temperament || {}).map(([k, v]) => `${esc(cap(k))} ${v}`).join(" · ")}</div>`;
};

// --- Mind
const SELF = { who_i_am: "Who he thinks he is", wants: "What he wants", fears: "What he fears", purpose: "What he lives for", values: "What matters to him", abilities: "What he knows he can do", limitations: "What he knows he can't do",
  reality: "What he believes is real", history: "His own account of his story", the_voice: "What he thinks your voice is" };
let mindMem = null, mindMemT = 0;
function spark(points, w = 360, h = 46, lo = 0, hi = 1) {
  if (points.length < 2) return "";
  const t0 = points[0][0], t1 = points[points.length - 1][0] || t0 + 1, X = t => (t - t0) / Math.max(1, t1 - t0) * (w - 4) + 2, Y = v => h - 3 - (v - lo) / (hi - lo) * (h - 6);
  const d = points.map((p, i) => `${i ? "L" : "M"}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join("");
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="#D6B67A" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`;
}
R.mind = async () => {
  if (!mindMem || Date.now() - mindMemT > 20000) { mindMem = await api("memory"); mindMemT = Date.now(); }
  const b = S.being, sm = S.self_model, e = b.emotions;
  const journal = (S.journal || []).map((j, i) => `<div class="card journal${i ? " old" : ""}"><div class="small muted">${esc(fmtT(j.t))}</div>${esc(j.text)}</div>`).join("");
  const selfRows = Object.entries(SELF).filter(([k]) => sm[k] && k !== "the_voice").map(([k, l]) => `<div class="card"><div class="small muted">${l}</div>${esc(sm[k])}</div>`).join("");
  const rel = ["trust", "suspicion", "attachment", "gratitude"].map(k => `<div><div class="small" style="display:flex;justify-content:space-between"><span>${cap(k)}</span><span class="muted">${(e[k] ?? 0).toFixed(2)}</span></div>${meter(e[k] ?? 0, k === "suspicion" ? "warn" : "gold")}</div>`).join("");
  const byQ = {};
  for (const x of S.beliefs) (byQ[x.question] = byQ[x.question] || []).push(x);
  const beliefs = Object.entries(byQ).slice(-10).reverse().map(([q, hs]) => `<div class="belief"><div class="q">${esc(q)}</div>${hs.sort((a, c) => c.credence - a.credence).map(h => `<div class="hyp"><div>${esc(h.hypothesis)}${meter(h.credence, "gold")}</div><span class="muted">${Math.round(h.credence * 100)}%</span></div>`).join("")}</div>`).join("");
  const goals = S.goals.map(g => `<div class="card${g.priority >= 0.85 ? " gold" : ""}">${g.priority >= 0.85 ? '<div class="small muted">A long-term dream</div>' : ""}<b>${esc(g.text)}</b><div class="small muted">${esc(g.why)}</div>${g.progress ? `<div class="small" style="margin-top:4px">${esc(g.progress)}</div>` : ""}</div>`).join("");
  const emo = Object.entries(e).filter(([k]) => !["trust", "suspicion", "attachment", "gratitude"].includes(k)).sort((a, c) => c[1] - a[1]).slice(0, 8)
    .map(([k, v]) => `<div><div class="small" style="display:flex;justify-content:space-between"><span>${esc(cap(k.replace(/_/g, " ")))}</span><span class="muted">${v.toFixed(2)}</span></div>${meter(v, "gold")}</div>`).join("");
  // emotion history: only the changes the simulation recorded
  const log = mindMem.emotion_log || [], series = {};
  for (const x of log) (series[x.emotion] = series[x.emotion] || []).push([x.t, x.to]);
  const graphs = Object.entries(series).filter(([, p]) => p.length >= 3).sort((a, c) => c[1].length - a[1].length).slice(0, 4)
    .map(([k, p]) => `<div><div class="small">${esc(cap(k.replace(/_/g, " ")))} <span class="muted">· ${p.length} recorded changes</span></div>${spark(p)}</div>`).join("");
  return `<h3>His relationship with you</h3>
    <div class="card gold">${sm.the_voice ? esc(sm.the_voice) : '<span class="muted">He has not formed a view of your voice yet.</span>'}
      <div class="small muted" style="margin-top:6px">He has heard your voice ${b.voice_heard || 0} times.</div></div>
    <div class="grid2">${rel}</div>
    <h3>His private journal</h3>${journal || '<div class="empty">He writes in it once a day, after he sleeps. Nothing yet.</div>'}
    <h3>How he sees himself</h3>${sm.self_portrait ? `<div class="card gold portrait"><div class="small muted">In his own words</div>“${esc(sm.self_portrait)}”</div>` : ""}${selfRows || (sm.self_portrait ? "" : '<div class="empty">He has not described himself yet.</div>')}
    <h3>What he is trying to do</h3>${goals || '<div class="empty">No goals set.</div>'}
    <h3>How he feels</h3><div class="grid2">${emo}</div>
    ${graphs ? `<h3>Feelings over time</h3><div class="hint">Drawn from the emotional changes the simulation recorded, nothing interpolated.</div>${graphs}` : ""}
    <h3>Open questions he is weighing</h3>${beliefs || '<div class="empty">None yet.</div>'}
    <h3>Things he believes he has learned</h3>${S.knowledge.slice(-12).reverse().map(k => `<div class="hyp"><div class="small">${esc(k.statement)}</div><span class="muted small">${Math.round((k.confidence ?? 0) * 100)}%</span></div>`).join("") || '<div class="empty">Nothing yet.</div>'}`;
};

// --- Communicate
R.talk = async force => {
  const tl = await api("timeline?n=120&kinds=creator_message,voice_reply,being_speaks,intervention");
  const rows = tl.slice().reverse().map(m => {
    if (m.kind === "intervention") return `<div class="msg you act"><div class="who">You did · ${fmtT(m.t)}</div>${esc(m.text.replace(" -> ", " → "))}</div>`;
    if (m.kind === "creator_message") return `<div class="msg you"><div class="who">You · ${fmtT(m.t)}</div>${esc(m.text)}</div>`;
    if (m.kind === "voice_reply") {
      const d = m.data || {}, md = d.mode || "", dream = md.includes("dream") ? " · in a dream" : "";
      const head = (md.startsWith("stay_silent") || !m.text ? "He chose not to answer" : md.startsWith("speak_aloud") ? "He answered aloud" : "He answered in his head") + dream;
      return `<div class="msg"><div class="who">${head} · ${fmtT(m.t)}</div>${m.text ? esc(m.text) : ""}
        <div class="sub">How he read your voice: ${esc(d.interpretation)}${d.thought ? `<br>His thought: ${esc(d.thought)}` : ""}</div></div>`;
    }
    return `<div class="msg"><div class="who">He spoke to you on his own · ${fmtT(m.t)}</div>${esc(m.text)}</div>`;
  }).join("");
  const b = S.being, note = b.unconscious ? "He is blacked out: your words reach him as a dream, and he remembers it when he wakes." : b.asleep ? "He is asleep; your words will wake him." : "";
  const draft = force ? pendingMsg || ($("#msgText")?.value ?? "") : ($("#msgText")?.value ?? "");
  pendingMsg = "";
  return `<p class="lead">Your words arrive in his mind as a voice from nowhere. He isn't told who you are, and he doesn't have to believe, obey or answer. Short, concrete advice works best.</p>
    <textarea id="msgText" placeholder="e.g. There are roots to dig six steps north-west of you.   *heal*">${esc(draft)}</textarea>
    <div class="row"><button class="btn primary" data-act="send">${ic("send")} Send</button><span class="hint">${note || "Tip: tap the ground or use Find in Observe, then “Tell him”."}</span></div>
    <p class="hint">Put an action between stars to make it happen to him instead of saying it: <b>*wake up*</b>, <b>*heal*</b>, <b>*warm him*</b>, <b>*dry*</b>, <b>*feed*</b>, <b>*water*</b>, <b>*rest*</b> or <b>*restore everything*</b>. You can mix them with words, e.g. “Build a fire. *warm him*”.</p>
    <h3>Your conversation</h3>${rows || '<div class="empty">Nothing yet.</div>'}`;
};
AFTER.talk = () => { const t = $("#msgText"); if (t && t.value && document.activeElement !== t && !isPhone()) t.focus(); };
ACT.send = async btn => {
  const t = $("#msgText").value.trim(); if (!t) return;
  btn.disabled = true;
  const acts = [...t.matchAll(/\*([^*]+)\*/g)].map(m => m[1].trim()).filter(Boolean);
  const words = t.replace(/\*[^*]*\*/g, " ").replace(/\s+/g, " ").trim();
  try {
    const done = [];
    for (const a of acts) { const r = await api("command", { text: a, on_him: true }); done.push(...r.results); }
    if (words) { const r = await api("message", { text: words }); if (!acts.length) toast(r.note); world.pulseVoice(); }
    if (acts.length) toast(done.join(" · ") || "Nothing changed.");
    $("#msgText").value = ""; await pollState(); renderPanel(true);
  } catch (e) { toast(e.message, true); }
  btn.disabled = false;
};

// --- World console
const WORLD_IDEAS = [
  ["Weather", "cloud-rain", ["Make it rain for 6 hours", "Clear skies for a whole day", "A snowstorm for 3 hours", "Thick fog until morning", "A thunderstorm for 2 hours"]],
  ["Sky", "sun", ["Turn the sky red", "An eclipse in 2 hours", "Give the world a second moon", "Stop the sun", "Let the sun move again"]],
  ["Place things", "package", ["Put 5 roots 20 m north of him", "Leave some branches and dry grass near him", "Put a deer 40 m east of him", "Put flint 10 m south of him", "A mysterious monolith 50 m west"]],
  ["Land", "mountain", ["Make a cave 10 m from him", "Raise a hill 60 m north of him", "Make a small lake 50 m east", "Grow a forest 80 m south", "A meadow 40 m west"]],
  ["Fire", "flame", ["Start a fire 10 m from him"]],
  ["Gravity", "orbit", ["Turn gravity off for 10 seconds", "Make gravity half as strong for a minute"]],
  ["Restore", "undo-2", ["Restore the last shelter he built that was destroyed"]],
];
let worldCat = 0, worldOut = "";
R.world = async () => {
  const a = await api("admin");
  const log = a.log.slice(-20).reverse().map(l => `<div class="card"><div class="small muted">${fmtT(l.t)}</div><b>${esc(l.request)}</b><div class="small">${esc(l.result)}</div>
    <details><summary>Developer details</summary><pre>${esc(JSON.stringify(l.commands, null, 1))}</pre></details></div>`).join("");
  const draft = $("#cmdText")?.value ?? "";
  return `<p class="lead">Describe a change in plain words. It is turned into the world's own commands and checked before it runs. He is never told; he only notices what he can perceive. Directions are measured from where he stands.</p>
    <div class="seg" style="flex-wrap:wrap">${WORLD_IDEAS.map(([n, i], k) => `<button data-act="wcat" data-k="${k}" class="${k === worldCat ? "on" : ""}">${n}</button>`).join("")}</div>
    <div class="row">${WORLD_IDEAS[worldCat][2].map(t => `<button class="btn sm" data-act="idea" data-t="${esc(t)}">${esc(t)}</button>`).join("")}</div>
    <textarea id="cmdText" placeholder="e.g. make it rain for six hours">${esc(draft)}</textarea>
    <div class="row"><button class="btn primary" data-act="cmd">${ic("wand-sparkles")} Apply</button><button class="btn" data-act="pickLoc">${ic("map-pin")} Pick a place in the world</button></div>
    <div id="cmdOut">${worldOut}</div>
    <h3>Your changes</h3>${log || '<div class="empty">No changes yet.</div>'}
    <details><summary>Everything the world can do</summary><table>${Object.entries(a.ops).filter(([k]) => k !== "unsupported").map(([k, v]) => `<tr><td>${esc(k.replace(/_/g, " "))}</td><td class="muted">${esc(v)}</td></tr>`).join("")}</table></details>`;
};
ACT.wcat = b => { worldCat = +b.dataset.k; renderPanel(true); };
ACT.idea = b => { $("#cmdText").value = b.dataset.t; $("#cmdText").focus(); };
ACT.pickLoc = () => {
  const draft = $("#cmdText").value;
  toast("Tap a place in the world"); document.body.style.cursor = "crosshair";
  if (isPhone()) closePanel();
  pickFor = p => {
    const [bx, by] = MAP.being, d = Math.max(Math.abs(p.x - bx), Math.abs(p.y - by)) * 10, dir = dirWords(p.x - bx, p.y - by).replace(/^\d+ steps? /, "");
    world.showFind(p.x, p.y);
    openPanel("world");
    setTimeout(() => { const t = $("#cmdText"); if (t) { t.value = (draft ? draft.replace(/\s*$/, " ") : "") + (d ? `${d} m ${dir} of him` : "right where he is"); t.focus(); } }, 50);
  };
};
ACT.cmd = async btn => {
  const t = $("#cmdText").value.trim(); if (!t) return;
  btn.disabled = true; $("#cmdOut").innerHTML = worldOut = '<div class="card muted">Working it out…</div>';
  try {
    const r = await api("command", { text: t });
    worldOut = `<div class="card gold"><b>Done</b><div>${r.results.map(esc).join("<br>") || "Nothing changed."}</div><details><summary>Developer details</summary><pre>${esc(JSON.stringify(r.commands, null, 1))}</pre></details></div>`;
    $("#cmdText").value = ""; world.clearFind();
    setTimeout(() => renderPanel(true), 1200);
  } catch (e) { worldOut = `<div class="card c-bad">${esc(e.message)}</div>`; }
  $("#cmdOut").innerHTML = worldOut; btn.disabled = false;
};

// --- Time
const QUICK = [[1, "hours", "1 hour"], [1, "days", "1 day"], [7, "days", "1 week"], [1, "months", "1 month"], [1, "years", "1 year"], [10, "years", "10 years"], [100, "years", "100 years"]];
const IMPORTANT = ["companion", "journal", "self_image", "chapter", "discovery", "creation", "construction", "named_self", "goal", "belief", "collapse", "voice_reply", "being_speaks", "reflection", "error"];
const summaries = {};
async function jumpSummary(j) {
  const key = j.from_t + ":" + j.done;
  if (summaries[key]) return summaries[key];
  const tl = (await api(`timeline?n=1500&after=${j.from_t}&kinds=${IMPORTANT.join(",")}`)).filter(e => e.t >= j.from_t);
  const count = k => tl.filter(e => e.kind === k).length;
  const facts = [["chapter", "life chapters he wrote"], ["discovery", "discoveries"], ["creation", "things he made"], ["construction", "building steps"], ["goal", "goal changes"], ["belief", "belief changes"], ["collapse", "times his body gave out"], ["being_speaks", "times he spoke to you"], ["voice_reply", "answers to you"], ["reflection", "reflections"], ["named_self", "names he chose"]]
    .map(([k, l]) => [count(k), l]).filter(([n]) => n).map(([n, l]) => `<span class="tag gold">${n} ${l}</span>`).join("");
  const chapters = tl.filter(e => e.kind === "chapter").slice(-4).map(e => `<div class="chapter"><div class="when">${fmtT(e.t)}</div>${esc(e.text)}</div>`).join("");
  const key2 = tl.filter(e => ["discovery", "creation", "construction", "named_self", "collapse"].includes(e.kind)).slice(-10).reverse().map(e => evHTML(e.kind, fmtT(e.t), e.text)).join("");
  return summaries[key] = `<h3>What happened in that time</h3><div class="hint">Only what the simulation recorded during the jump (${fmtT(j.from_t)} onward).</div>
    <div style="margin:8px 0">${facts || '<span class="muted small">Nothing notable was recorded.</span>'}</div>${chapters}${key2}`;
}
R.time = async () => {
  const j = S.job; let job = "", summary = "";
  if (j) {
    const pct = j.minutes ? Math.round(j.done / j.minutes * 100) : 0, run = j.status === "running";
    job = `<div class="card ${run ? "gold" : ""}"><div style="display:flex;justify-content:space-between"><b>${run ? "Jumping forward" : "Last jump: " + esc(j.status)}</b><span class="muted small">${esc(j.fidelity)}${j.period_days ? ` · plans every ${j.period_days} days` : ""}</span></div>
      <div class="progress"><i style="width:${pct}%"></i></div>
      <div class="small muted">${pct}% · ${fmtDur(j.done)} of ${fmtDur(j.minutes)} · ${Math.round(j.real_s)} s real time${j.eta_s != null && run ? ` · about ${fmtDur(Math.max(1, j.eta_s / 60) * 1)} left` : ""}</div>
      ${run ? `<div class="row"><button class="btn" data-act="stopJump">${ic("x")} Cancel</button></div>` : ""}</div>`;
    if (!run && j.from_t != null) summary = await jumpSummary(j).catch(() => "");
  }
  const running = j && j.status === "running";
  return `<h3>Jump forward</h3>
    <div class="quick">${QUICK.map(q => `<button class="btn" data-act="jump" data-a="${q[0]}" data-u="${q[1]}" ${running ? "disabled" : ""}>+${q[2]}</button>`).join("")}<button class="btn" data-act="customJump" ${running ? "disabled" : ""}>Custom</button></div>
    <div class="row" id="customRow" hidden><input id="jAmt" type="number" min="1" value="3" style="width:80px">
      <select id="jUnit"><option>minutes</option><option selected>hours</option><option>days</option><option>months</option><option>years</option></select>
      <select id="jFid"><option value="auto">Auto detail</option><option value="high">Full detail</option><option value="accelerated">Habits between decisions</option><option value="historical">Historical (plans by week or month)</option></select>
      <button class="btn primary" data-act="jump" data-custom="1">Jump</button></div>
    ${job}${summary}
    <h3>How time passes</h3>
    <div class="row"><span class="seg">${[0, ...SPEEDS].map(v => `<button data-act="speed" data-v="${v}" class="${S.speed === v ? "on" : ""}">${v ? v + "×" : "Pause"}</button>`).join("")}</span></div>
    <div class="row"><input id="customSpeed" type="number" min="0" step="1" placeholder="Custom ×" style="width:120px"><button class="btn" data-act="customSpeed">Set speed</button></div>
    <div class="small muted">Measured: ${S.perf.effective_speed}× ${S.speed && S.perf.effective_speed < S.speed * 0.5 && S.perf.effective_speed > 0 ? "(slowed while he thinks)" : ""}</div>
    <h3>How often he thinks</h3>
    <div class="row"><select id="fidelity"><option value="high" ${S.fidelity === "high" ? "selected" : ""}>About every action</option><option value="accelerated" ${S.fidelity === "accelerated" ? "selected" : ""}>Habits and plans between decisions</option></select></div>
    <div class="hint">Every simulated minute is always processed. Long jumps take real time because he still has to think; the estimate is measured, not guessed. Auto uses full detail up to a day, habits up to a week, and historical planning beyond.</div>`;
};
ACT.jump = async b => {
  const body = b.dataset.custom ? { amount: +$("#jAmt").value, unit: $("#jUnit").value, fidelity: $("#jFid").value } : { amount: +b.dataset.a, unit: b.dataset.u, fidelity: "auto" };
  try { await api("jump", body); toast("Time jump started"); await pollState(); renderPanel(true); } catch (e) { toast(e.message, true); }
};
ACT.customJump = () => { $("#customRow").hidden = !$("#customRow").hidden; };
ACT.customSpeed = () => { const v = +$("#customSpeed").value; if (v >= 0) setSpeed(v); };
ACT.stopJump = () => api("jump/stop", {}).then(() => toast("Stopping after the current step…")).catch(e => toast(e.message, true));
CHANGE.fidelity = el => api("fidelity", { fidelity: el.value }).then(pollState).catch(x => toast(x.message, true));

// --- Chronicle: history and memory together
let chrTab = "all", chrQ = "", chrCache = null, chrT = 0;
R.chronicle = async force => {
  if (force || !chrCache || Date.now() - chrT > 15000) {
    const [tl, mem] = await Promise.all([api("timeline?n=500"), api("memory" + (chrTab === "memories" && chrQ ? "?q=" + encodeURIComponent(chrQ) : ""))]);
    chrCache = { tl, mem }; chrT = Date.now();
  }
  const { tl, mem } = chrCache, q = chrQ.toLowerCase(), match = s => !q || String(s).toLowerCase().includes(q);
  let body = "";
  if (chrTab === "story") {
    body = mem.chapters.slice().reverse().filter(c => match(c.summary)).map(c => `<div class="chapter"><div class="when">${fmtT(c.t0)} to ${fmtT(c.t1)}</div>${esc(c.summary)}</div>`).join("")
      || '<div class="empty">No chapters yet. He writes them when he consolidates his memories.</div>';
  } else if (chrTab === "learned") {
    const kn = mem.knowledge.filter(k => match(k.statement)).map(k => `<div class="hyp"><div>${esc(k.statement)}</div><span class="muted small">${Math.round((k.confidence ?? 0) * 100)}%</span></div>`).join("");
    const sh = mem.self_history.filter(h => match(h.new)).slice(-20).reverse().map(h => `<div class="card"><div class="small muted">${fmtT(h.t)} · ${esc(SELF[h.key] || h.key)}</div>${esc(h.new)}</div>`).join("");
    const gd = mem.goals_done.concat(mem.goals_abandoned).filter(g => match(g.text)).map(g => `<div class="hyp"><div>${esc(g.text)}</div><span class="tag ${g.status === "done" ? "gold" : ""}">${esc(g.status)}</span></div>`).join("");
    body = `<h3>Lessons</h3>${kn || '<div class="empty">None.</div>'}<h3>Finished and abandoned goals</h3>${gd || '<div class="empty">None.</div>'}<h3>How his view of himself changed</h3>${sh || '<div class="empty">No changes.</div>'}`;
  } else {
    // events and memories in one list, newest first, with repeats folded together
    let rows = chrTab === "memories" ? [] : tl.map(e => ({ t: e.t, kind: e.kind, text: e.text }));
    if (chrTab !== "events") rows = rows.concat(mem.episodes.filter(e => chrTab === "memories" || e.kind === "action").map(e => ({ t: e.t, kind: "episode", text: `${e.what}${e.outcome ? " → " + e.outcome : ""}`, sig: e.kind + ":" + e.what })));
    rows = rows.filter(r => match(r.text)).sort((a, c) => c.t - a.t);
    const groups = [];
    for (const r of rows) {
      const sig = r.sig || r.kind + ":" + r.text, g = groups[groups.length - 1];
      if (g && g.sig === sig) { g.n++; g.t0 = r.t; } else groups.push({ ...r, sig, n: 1, t0: r.t });
    }
    body = groups.slice(0, 250).map(g => evHTML(g.kind, g.n > 1 ? `${fmtT(g.t0)} to ${fmtT(g.t)}` : fmtT(g.t), g.text, "", g.n)).join("") || '<div class="empty">Nothing found.</div>';
  }
  const c = mem.counts || {};
  return `<div class="seg" style="width:100%;margin-bottom:10px">${[["all", "Everything"], ["story", "His story"], ["events", "Events"], ["memories", "Memories"], ["learned", "Learned"]].map(([k, n]) => `<button style="flex:1" data-act="chr" data-k="${k}" class="${chrTab === k ? "on" : ""}">${n}</button>`).join("")}</div>
    <div class="row"><input id="chrQ" type="search" placeholder="${chrTab === "memories" ? "Recall memories the way he would…" : "Search the chronicle"}" value="${esc(chrQ)}" style="flex:1">${chrTab === "memories" ? `<button class="btn" data-act="recall">${ic("search")} Recall</button>` : ""}</div>
    <div class="hint" style="margin-bottom:6px">Everything here was recorded as it happened. ${c.episodes ? `He holds ${c.episodes} memories, ${c.chapters || 0} life chapters and ${c.knowledge || 0} lessons.` : ""} Repeated moments are folded together.</div>
    ${body}`;
};
ACT.chr = b => { chrTab = b.dataset.k; renderPanel(true); };
ACT.recall = () => { chrQ = $("#chrQ").value.trim(); renderPanel(true); };
INPUT.chrQ = el => { if (chrTab === "memories") return; chrQ = el.value; clearTimeout(INPUT.h); INPUT.h = setTimeout(async () => { const pos = el.selectionStart; await renderPanel(false); const n = $("#chrQ"); if (n) { n.focus(); n.setSelectionRange(pos, pos); } }, 250); };

// ------------------------------------------------------------------ settings (saves, display, sound, statistics)
let setTab = "display";
async function openSettings() { $("#modal").hidden = false; await renderSettings(); }
function closeSettings() { $("#modal").hidden = true; }
$("#modalClose").onclick = closeSettings;
$("#modal").addEventListener("click", e => { if (e.target === $("#modal")) closeSettings(); const a = e.target.closest("[data-sact]"); if (a) SACT[a.dataset.sact](a); });
$("#modal").addEventListener("change", e => SCHANGE[e.target.id]?.(e.target));
$("#modal").addEventListener("input", e => SINPUT[e.target.id]?.(e.target));
const SACT = {}, SCHANGE = {}, SINPUT = {};
async function renderSettings() {
  const tabs = [["display", "Display"], ["sound", "Sound"], ["saves", "Saves"], ["stats", "Statistics"]];
  let body = "";
  if (setTab === "display") body = `
    <h3>Graphics</h3><div class="seg wrap">${["auto", ...PROFILE_ORDER].map(q => `<button data-sact="quality" data-q="${q}" class="${PREF.quality === q ? "on" : ""}">${q === "auto" ? "Auto" : PROFILES[q].label}</button>`).join("")}</div>
    <div class="hint" style="margin-top:6px">${PREF.quality === "auto" ? `Auto chose <b>${PROFILES[DETECTED.id].label}</b> for this device (${esc(DETECTED.why)}). ` : ""}${esc(PROFILES[world.quality].hint)}</div>
    <label class="row"><input type="checkbox" id="optDyn" ${PREF.dynres ? "checked" : ""}> Lower the 3D resolution automatically when frames run slow</label>
    <label class="row"><input type="checkbox" id="optDiag" ${PREF.diag ? "checked" : ""}> Show performance diagnostics (measured on this device; key \`)</label>
    <h3>Brightness</h3><input id="exposure" type="range" min="0.6" max="1.8" step="0.05" value="${PREF.exposure}" style="width:100%">
    <h3>On screen</h3>
    <label class="row"><input type="checkbox" id="optRing" ${PREF.indicator ? "checked" : ""}> Gold ring under him so he is easy to spot</label>
    <label class="row"><input type="checkbox" id="optSubs" ${PREF.subtitles ? "checked" : ""}> Show his thoughts and words as subtitles</label>
    <h3>Keyboard</h3><div class="small muted">Space pause · F full screen · C cinematic · M map · Esc close · 1–7 open panels · WASD move the free camera</div>`;
  else if (setTab === "sound") body = `
    <label class="row"><input type="checkbox" id="optSound" ${PREF.sound ? "checked" : ""}> Play world sounds</label>
    <h3>Volume</h3><input id="volume" type="range" min="0" max="1" step="0.05" value="${PREF.volume}" style="width:100%">
    <div class="hint">Wind, rain, thunder, water, fire and footsteps, synthesised in your browser from what is happening in the world. There are no animal calls or music yet.</div>`;
  else if (setTab === "saves") {
    const a = await api("admin");
    const slots = a.slots.map(s => `<tr><td>${esc(s.slot)}${s.slot === S.slot ? ' <span class="tag gold">open</span>' : ""}${s.damaged ? ' <span class="c-bad">damaged</span>' : ""}</td><td class="muted">${esc(s.sim_time || "")}</td><td>${s.slot === S.slot ? "" : `<button class="btn sm" data-sact="open" data-slot="${esc(s.slot)}">Open</button>`}</td></tr>`).join("");
    const cps = a.checkpoints.map(c => `<tr><td>${esc(c.name)}</td><td class="muted">${esc(c.modified)}</td><td><button class="btn sm" data-sact="branch" data-cp="${esc(c.name)}">Branch from here</button></td></tr>`).join("");
    body = `<div class="hint">World <b>${esc(S.slot)}</b> saves automatically and keeps rotating backups. A damaged save is restored from the newest healthy backup.</div>
      <div class="row"><button class="btn" data-sact="save">${ic("save")} Save now</button><input id="cpName" placeholder="Checkpoint name"><button class="btn" data-sact="checkpoint">Create checkpoint</button></div>
      <label class="row"><input type="checkbox" id="bgSim" ${S.background ? "checked" : ""}> Keep the world running when nobody is watching</label>
      <h3>Checkpoints</h3><table>${cps || '<tr><td class="muted">None yet.</td></tr>'}</table>
      <h3>Worlds</h3><table>${slots}</table>
      <div class="row"><input id="newSlot" placeholder="New world name"><input id="newSeed" type="number" placeholder="Seed (optional)" style="width:140px"><button class="btn" data-sact="newWorld">Create</button></div>`;
  } else {
    const l = S.llm || {};
    body = `<dl class="kv"><dt>Model</dt><dd>${esc(S.model || "none")}</dd><dt>Model calls</dt><dd>${l.calls ?? 0} (${l.failures ?? 0} failed)</dd>
      <dt>Latency</dt><dd>${l.avg_latency ?? "—"} s average · ${l.last_latency ?? "—"} s last</dd><dt>Tokens</dt><dd>${l.prompt_tokens ?? 0} in · ${l.output_tokens ?? 0} out</dd>
      ${l.est_cost_usd != null ? `<dt>Estimated cost</dt><dd>$${l.est_cost_usd.toFixed(4)} since the server started · ${l.calls_today} of ${l.max_calls_per_day} calls today</dd>` : ""}
      <dt>Last model error</dt><dd class="${l.last_error ? "c-bad" : ""}">${esc(l.last_error || "none")}</dd>
      <dt>Clock</dt><dd>target ${S.speed}× · measured ${S.perf.effective_speed}×</dd><dt>Memory</dt><dd>${esc(Object.entries(S.memory_counts).map(([k, v]) => k + " " + v).join(", "))} · retrieval by ${esc(S.retrieval)}</dd>
      <dt>Decisions</dt><dd>${esc(Object.entries(S.being.stats).map(([k, v]) => k.replace(/_/g, " ") + " " + v).join(", "))}</dd>
      <dt>Status</dt><dd>${esc(S.status)}${S.error ? ` <span class="c-bad">${esc(S.error)}</span>` : ""}</dd>
      <dt>Renderer</dt><dd>${esc(world.renderer.capabilities.isWebGL2 ? "WebGL 2" : "WebGL 1")} · ${esc(world.profile.label)} · ${Math.round(world.fps || 0)} fps · ${esc(world.gpu)}</dd></dl>
      <div class="hint" style="margin-top:10px">If the model fails, he does nothing and the clock stops. No scripted behaviour is substituted.</div>`;
  }
  $("#modalBody").innerHTML = `<div class="seg settab">${tabs.map(([k, n]) => `<button data-sact="tab" data-k="${k}" class="${setTab === k ? "on" : ""}">${n}</button>`).join("")}</div>${body}`;
}
SACT.tab = b => { setTab = b.dataset.k; renderSettings(); };
SACT.quality = b => { PREF.quality = b.dataset.q; savePrefs(); applyGraphics(); renderSettings(); };
SCHANGE.optDyn = el => { PREF.dynres = el.checked; savePrefs(); applyGraphics(); };
SCHANGE.optDiag = el => { PREF.diag = el.checked; savePrefs(); showDiag(); };
SINPUT.exposure = el => { PREF.exposure = +el.value; world.setExposure(PREF.exposure); savePrefs(); };
SCHANGE.optRing = el => { PREF.indicator = el.checked; world.setIndicator(el.checked); savePrefs(); };
SCHANGE.optSubs = el => { PREF.subtitles = el.checked; savePrefs(); };
SCHANGE.optSound = el => { PREF.sound = el.checked; savePrefs(); el.checked ? sound.enable(PREF.volume) : sound.disable(); };
SINPUT.volume = el => { PREF.volume = +el.value; savePrefs(); sound.setVolume(PREF.volume); };
SCHANGE.bgSim = el => api("settings", { background_simulation: el.checked }).then(() => toast("Saved")).catch(x => toast(x.message, true));
SACT.save = () => api("save", {}).then(() => toast("Saved")).catch(e => toast(e.message, true));
SACT.checkpoint = () => api("checkpoint", { name: $("#cpName").value.trim() || undefined }).then(r => { toast("Checkpoint " + r.name); renderSettings(); }).catch(e => toast(e.message, true));
SACT.branch = b => {
  const name = prompt("Name for the new timeline (a new world):", S.slot + "-" + b.dataset.cp); if (!name) return;
  api("branch", { checkpoint: b.dataset.cp, new_slot: name, open: confirm("Open the new timeline now?") }).then(r => { toast("Created " + r.slot); resetView(); }).catch(e => toast(e.message, true));
};
SACT.open = b => { if (!confirm(`Switch to the world "${b.dataset.slot}"? The current world is saved and keeps its state.`)) return; api("open", { slot: b.dataset.slot }).then(() => { toast("Opened " + b.dataset.slot); resetView(); }).catch(e => toast(e.message, true)); };
SACT.newWorld = () => {
  const name = $("#newSlot").value.trim(); if (!name) return toast("Give the world a name", true);
  if (!confirm(`Create and switch to a new world "${name}"? The current world is saved and stays available here.`)) return;
  const seed = $("#newSeed").value ? +$("#newSeed").value : undefined;
  api("open", { slot: name, seed }).then(() => { toast("Created " + name); resetView(); }).catch(e => toast(e.message, true));
};
function resetView() { feedSeq = 0; FEED.length = 0; firstFeed = true; world.tv = null; closeSettings(); pollState(); pollMap(); renderPanel(true); }

// ------------------------------------------------------------------ keyboard
addEventListener("keydown", e => {
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) { if (e.key === "Escape") document.activeElement.blur(); return; }
  if (e.key === "Escape") { if (!$("#modal").hidden) closeSettings(); else if (document.body.classList.contains("cine")) setCam("follow"); else if (panel) closePanel(); else { hideTip(); pickFor = null; document.body.style.cursor = ""; } }
  else if (e.key === " ") { e.preventDefault(); setSpeed(S && S.speed > 0 ? 0 : lastSpeed || 1); }
  else if (e.key === "f") toggleFull();
  else if (e.key === "`") { PREF.diag = !PREF.diag; savePrefs(); showDiag(); }
  else if (e.key === "c") setCam(world.mode === "cinematic" ? "follow" : "cinematic");
  else if (e.key === "m") setCam(world.mode === "map" ? "follow" : "map");
  else if (/^[1-7]$/.test(e.key)) { const k = PANELS[+e.key - 1][0]; panel === k ? closePanel() : openPanel(k); }
});

// ------------------------------------------------------------------ performance diagnostics (measured, never estimated)
let diagTimer = null;
function showDiag() {
  $("#diag").hidden = !PREF.diag; clearInterval(diagTimer); diagTimer = null;
  if (!PREF.diag) return;
  const fmt = n => n == null ? "—" : n >= 1e6 ? (n / 1e6).toFixed(2) + " M" : n >= 1e3 ? (n / 1e3).toFixed(1) + " k" : String(Math.round(n));
  const draw = () => {
    const d = world.diagnostics(), a = d.assets, mem = performance.memory;
    $("#diag").innerHTML = `<b>${esc(d.profile)}</b> · WebGL ${d.webgl}<br>${esc(d.gpu)}
      <br>${d.fps ? d.fps.toFixed(0) : "—"} fps · ${d.frameMs ? d.frameMs.toFixed(1) : "—"} ms avg · ${d.worst1 ? d.worst1.toFixed(1) : "—"} ms slowest 1%
      <br>${fmt(d.calls)} draw calls · ${fmt(d.triangles)} triangles${d.lines ? " · " + fmt(d.lines) + " lines" : ""}
      <br>${d.geometries} geometries · ${d.textures} textures · ${d.programs} shaders
      <br>${d.buffer[0]}×${d.buffer[1]} px · pixel ratio ${d.pixelRatio.toFixed(2)}${d.scale < 0.999 ? ` (dynamic ${Math.round(d.scale * 100)}%)` : ""} · shadows ${d.shadow || "off"}
      ${mem ? `<br>JS heap ${(mem.usedJSHeapSize / 1048576).toFixed(0)} MB` : ""}
      <br>assets ${a.loaded.length}/${a.listed} loaded (${(a.bytes / 1048576).toFixed(1)} MB)${a.pending.length ? ` · ${a.pending.length} loading` : ""}${a.failed.length ? `<br><span class="c-bad">failed: ${a.failed.map(([k]) => esc(k)).join(", ")}</span>` : ""}`;
  };
  draw(); diagTimer = setInterval(draw, 500);
}
showDiag();

// ------------------------------------------------------------------ start
pollState(); pollMap(); pollFeed();
setInterval(pollState, 1500); setInterval(pollMap, 2500); setInterval(pollFeed, 1200);
