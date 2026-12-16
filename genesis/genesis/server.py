"""Observer dashboard server: JSON API + static web UI. Standard library only.

The UI is served to a browser (desktop or phone). The browser only draws; all
simulation and all AI inference run in this Python process and in the local
model server on the GPU.
"""
from __future__ import annotations

import json
import os
import re
import secrets
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from .cognition import knowledge, experience_note
from .perception import describe_thing
from .sim import Simulation

WEB = os.path.join(os.path.dirname(__file__), "web")
KIND_CODES = {k: i for i, k in enumerate([
    "tree", "bush_red", "bush_purple", "boulder", "fire", "carcass", "rabbit", "deer", "wolf", "fish",
    "branch", "stone", "flint", "flake", "grass_tuft", "berry_red", "berry_purple", "fruit",
    "mushroom_brown", "mushroom_pale", "meat", "bone", "hide", "ash", "composite"])}
NAME_RE = re.compile(r"^[A-Za-z0-9 _\-]{1,40}$")


class Manager:
    """Owns the experiments directory and the currently running simulation."""

    def __init__(self, base_dir, cfg, client):
        self.base = base_dir
        os.makedirs(base_dir, exist_ok=True)
        self.cfg = cfg
        self.client = client
        self.sim = None
        self.lock = threading.Lock()

    def list(self):
        out = []
        for name in sorted(os.listdir(self.base)):
            p = os.path.join(self.base, name, "state.json")
            if os.path.exists(p):
                try:
                    with open(p, encoding="utf-8") as f:
                        st = json.load(f)
                    out.append({"name": name, "seed": st["meta"]["seed"], "created": st["meta"]["created"],
                                "day": st["world"]["tick"] // 1440, "saved": st.get("saved"),
                                "alive": [a["body"]["alive"] for a in st["agents"]],
                                "current": self.sim is not None and self.sim.meta["name"] == name})
                except (OSError, ValueError, KeyError):
                    continue
        return out

    def _swap(self, sim):
        if self.sim:
            self.sim.stop()
        self.sim = sim
        sim.start()

    def open(self, name):
        with self.lock:
            path = os.path.join(self.base, name)
            if not os.path.exists(os.path.join(path, "state.json")):
                raise ValueError(f"no experiment named {name}")
            self._swap(Simulation(path, self.cfg, self.client, fresh=False))

    def new(self, name=None, seed=None):
        with self.lock:
            if not name:
                name = time.strftime("experiment-%Y%m%d-%H%M%S")
            if not NAME_RE.match(name):
                raise ValueError("name may contain letters, digits, spaces, - and _ only")
            path = os.path.join(self.base, name)
            if os.path.exists(path):
                raise ValueError(f"experiment {name} already exists")
            self._swap(Simulation(path, self.cfg, self.client, seed=seed, fresh=True))

    def reload(self):
        with self.lock:
            path = self.sim.exp_dir
            self.sim.save()
            self._swap(Simulation(path, self.cfg, self.client, fresh=False))


def frame(sim, with_things=True):
    w = sim.world
    agents = []
    for a in sim.agents:
        b = a.body
        held = []
        for tid in a.held:
            th = w.things.get(tid)
            if th:
                held.append(th["kind"])
        agents.append({
            "id": a.aid, "x": a.x, "y": a.y, "alive": b.alive, "asleep": b.asleep, "name": a.emo.self_name,
            "action": a.action_label, "thought": a.thought, "feeling": a.feeling,
            "thinking": a.think_pending, "held": held, "cause": b.cause_of_death,
            "needs": {"hunger": b.hunger, "thirst": b.thirst, "fatigue": b.fatigue, "pain": b.pain,
                      "sickness": b.sickness, "health": b.health, "temp": round(b.temp, 2), "wet": b.wet,
                      "injury": b.injury},
            "emo": {k: round(v, 3) for k, v in a.emo.v.items()},
            "trust_other": round(a.emo.trust_other, 3), "attachment": round(a.emo.attachment, 3),
            "trust_voice": round(a.emo.trust_voice, 3),
        })
    out = {"tick": w.tick, "day": w.day, "hour": round(w.hour, 2), "season": w.season,
           "daylight": round(w.daylight, 2), "weather": w.weather["state"], "dryness": round(w.dryness, 2),
           "temp": round(w.ambient_temp(), 1), "agents": agents, "paused": sim.paused, "speed": sim.speed,
           "pending": sim.scheduler.pending(), "llm_error": sim.llm_error, "terrain_rev": len(w.burnt_at),
           "experiment": sim.meta["name"]}
    if with_things:
        things = []
        for th in w.things.values():
            if th["held_by"] is not None:
                continue
            p = th["p"]
            flag = 0
            if th["kind"] in ("bush_red", "bush_purple"):
                flag = p.get("berries", 0)
            elif th["kind"] == "tree":
                flag = (1 if p.get("alive") else 0) + (2 if p.get("fruit", 0) else 0)
            elif th["kind"] == "fire":
                flag = round(p.get("intensity", 0.5), 2)
            things.append([th["id"], KIND_CODES.get(th["kind"], 24), th["x"], th["y"], flag])
        out["things"] = things
    return out


def agent_detail(sim, aid):
    a = sim.agent(aid)
    if a is None:
        return None
    w = sim.world
    cands = sorted(a.candidates, key=lambda c: -c["u"])[:12]
    total, lt = sim.mem.count(aid)
    learned = sorted(a.learner.stats.items(), key=lambda kv: -kv[1]["n"])[:80]
    held = []
    for tid in a.held:
        th = w.things.get(tid)
        if th:
            held.append({"kind": th["kind"], "appearance": describe_thing(th)[1]})
    return {
        "id": a.aid, "name": a.emo.self_name, "alive": a.body.alive, "cause": a.body.cause_of_death,
        "x": a.x, "y": a.y, "action": a.action_label, "thought": a.thought, "feeling": a.feeling,
        "sensations": a.body.sensations(a.emo.v["loneliness"]),
        "body": {k: (round(v, 3) if isinstance(v, float) else v) for k, v in a.body.to_dict().items()},
        "emo": a.emo.v, "temperament": a.emo.base,
        "social": {"trust_other": a.emo.trust_other, "attachment": a.emo.attachment,
                   "impression_other": a.emo.impression_other, "trust_voice": a.emo.trust_voice,
                   "impression_voice": a.emo.impression_voice},
        "beliefs": a.beliefs[-40:], "lexicon": a.lexicon, "knowledge": knowledge(a, 40),
        "learned": [{"key": k, "n": round(s["n"], 1), "own": s["own"], "seen": s["seen"], "eff": s["eff"],
                     "novel": round(s["novel"], 2), "notes": s["notes"], "delayed": s.get("delayed")}
                    for k, s in learned],
        "leakage": a.leak, "introduced": sorted(a.introduced),
        "stm": list(a.stm), "memory_count": total, "long_term_count": lt or 0,
        "percepts": [{k: p[k] for k in ("ref", "sig", "desc", "dist", "kind")} for p in a.percepts[:20]],
        "candidates": [{"desc": c["desc"], "key": c["key"], "u": round(c["u"], 3), "dist": c["dist"],
                        "experience": experience_note(a, c["key"])} for c in cands],
        "llm_intent": a.llm_intent, "held": held, "voice": a.voice_log[-20:],
        "places_known": len(a.places), "explored_cells": len(a.visited), "firsts": a.first,
    }


def to_markdown(exp):
    L = [f"# Genesis experiment: {exp['meta']['name']}", "",
         f"Seed {exp['meta']['seed']} — reached day {exp['day']} (tick {exp['tick']}).", ""]
    for a in exp["agents"]:
        L += [f"## Subject {a['id']}" + (f" (calls itself '{a['self_name']}')" if a["self_name"] else ""),
              f"Alive: {a['alive']}" + (f" — died of {a['cause_of_death']}" if a["cause_of_death"] else ""),
              f"Trust in other: {a['trust_other']:.2f}, attachment: {a['attachment']:.2f}, "
              f"trust in voice: {a['trust_voice']:.2f}", "",
              f"Impression of the other: {a['impression_other'] or '—'}",
              f"Impression of the voice: {a['impression_voice'] or '—'}", "", "### Verified knowledge"]
        L += a["knowledge"] or ["(none)"]
        L += ["", "### Beliefs"] + [f"- {b['text']} ({b['source']})" for b in a["beliefs"]] or ["(none)"]
        L += ["", "### Words coined"] + [f"- {w}: {s}" for s, w in a["lexicon"].items()]
        L += ["", "### Prior-knowledge leakage (pretrained concepts used without grounding)"]
        L += [f"- {w}: {v['count']}x" for w, v in sorted(a["leakage"].items(), key=lambda kv: -kv[1]["count"])]
        L.append("")
    L += ["## Timeline", ""]
    for e in exp["log"]:
        day = e["tick"] // 1440
        hh = (e["tick"] % 1440) // 60
        mm = e["tick"] % 60
        t = f"D{day} {hh:02d}:{mm:02d}"
        ch = e["channel"]
        if ch == "history":
            L.append(f"- **{t}** — {e['text']}")
        elif ch == "speech":
            L.append(f"- {t} **{e['agent']} says:** \"{e['words']}\"" + ("" if e.get("heard") else " *(unheard)*"))
        elif ch == "thought":
            L.append(f"- {t} {e['agent']} thinks: *{e.get('thought', '')}*")
        elif ch == "voice":
            L.append(f"- {t} **VOICE → {e['agent']}:** \"{e['text']}\"")
        elif ch == "voice_reply":
            L.append(f"- {t} {e['agent']} answers the voice: \"{e.get('reply') or ''}\"")
        elif ch == "belief":
            L.append(f"- {t} {e['agent']} comes to believe: {e['text']}")
    for a in exp["agents"]:
        L += ["", f"## Memories of Subject {a['id']}", ""]
        for m in sorted(a["memories"], key=lambda m: m["id"]):
            L.append(f"- D{m['tick'] // 1440} [{m['kind']}] {m['text']}")
    return "\n".join(L)


def make_handler(mgr, token):
    class H(BaseHTTPRequestHandler):
        server_version = "Genesis/1.0"

        def log_message(self, *a):
            pass

        def _send(self, code, body, ctype="application/json", extra=None):
            if isinstance(body, (dict, list)):
                body = json.dumps(body, default=str).encode()
            elif isinstance(body, str):
                body = body.encode()
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def _authorized(self, q):
            if not token:
                return True
            got = self.headers.get("X-Genesis-Key") or (q.get("key") or [""])[0]
            return secrets.compare_digest(got, token)

        def _body(self):
            n = int(self.headers.get("Content-Length") or 0)
            if n > 100_000:
                raise ValueError("body too large")
            return json.loads(self.rfile.read(n).decode() or "{}")

        def do_GET(self):
            u = urlparse(self.path)
            q = parse_qs(u.query)
            if not u.path.startswith("/api/"):
                return self._static(u.path)
            if not self._authorized(q):
                return self._send(401, {"error": "access key required"})
            sim = mgr.sim
            try:
                if u.path == "/api/status":
                    ok, present, models, msg = mgr.client.status()
                    return self._send(200, {"llm": mgr.client.stats(), "llm_reachable": ok,
                                            "model_present": present, "models": models, "llm_message": msg,
                                            "experiment": sim.meta, "cfg": sim.cfg,
                                            "sync_minds": sim.cfg["sync_minds"]})
                if u.path == "/api/world":
                    with sim.lock:
                        w = sim.world
                        return self._send(200, {"w": w.w, "h": w.h, "terrain": "".join(w.terrain),
                                                "rev": len(w.burnt_at)})
                if u.path == "/api/frame":
                    with sim.lock:
                        return self._send(200, frame(sim, (q.get("things") or ["1"])[0] == "1"))
                if u.path.startswith("/api/agent/"):
                    with sim.lock:
                        d = agent_detail(sim, u.path.rsplit("/", 1)[1])
                    return self._send(200 if d else 404, d or {"error": "no such agent"})
                if u.path == "/api/memories":
                    aid = (q.get("agent") or ["A"])[0]
                    return self._send(200, sim.mem.list(
                        aid, limit=min(500, int((q.get("limit") or ["100"])[0])),
                        offset=int((q.get("offset") or ["0"])[0]), query=(q.get("q") or [None])[0],
                        long_term_only=(q.get("lt") or ["0"])[0] == "1"))
                if u.path == "/api/log":
                    return self._send(200, sim.mem.read_log(
                        (q.get("channel") or [None])[0], int((q.get("after") or ["0"])[0]),
                        min(1000, int((q.get("limit") or ["200"])[0])), (q.get("agent") or [None])[0],
                        newest=(q.get("newest") or ["0"])[0] == "1"))
                if u.path == "/api/voice":
                    with sim.lock:
                        return self._send(200, sim.voice_items[-100:])
                if u.path == "/api/experiments":
                    return self._send(200, mgr.list())
                if u.path == "/api/export":
                    exp = sim.export()
                    name = sim.meta["name"].replace(" ", "_")
                    if (q.get("format") or ["json"])[0] == "md":
                        return self._send(200, to_markdown(exp), "text/markdown; charset=utf-8",
                                          {"Content-Disposition": f'attachment; filename="{name}.md"'})
                    return self._send(200, json.dumps(exp, indent=1, default=str), "application/json",
                                      {"Content-Disposition": f'attachment; filename="{name}.json"'})
                return self._send(404, {"error": "not found"})
            except Exception as e:  # noqa: BLE001
                return self._send(500, {"error": str(e)})

        def do_POST(self):
            u = urlparse(self.path)
            q = parse_qs(u.query)
            if not self._authorized(q):
                return self._send(401, {"error": "access key required"})
            try:
                body = self._body()
                sim = mgr.sim
                if u.path == "/api/control":
                    with sim.lock:
                        if "paused" in body:
                            sim.paused = bool(body["paused"])
                        if "speed" in body:
                            sim.speed = max(0.25, min(128.0, float(body["speed"])))
                        if "sync_minds" in body:
                            sim.cfg["sync_minds"] = bool(body["sync_minds"])
                        if "llm_intent_weight" in body:
                            sim.cfg["llm_intent_weight"] = max(0.0, min(3.0, float(body["llm_intent_weight"])))
                        if "think_interval" in body:
                            sim.cfg["think_interval"] = max(10, min(2000, int(body["think_interval"])))
                        if "minds_enabled" in body:
                            sim.scheduler.enabled = bool(body["minds_enabled"])
                    return self._send(200, {"ok": True})
                if u.path == "/api/voice":
                    target = body.get("target", "both")
                    text = str(body.get("text", "")).strip()
                    if target not in ("A", "B", "both") or not text:
                        return self._send(400, {"error": "target must be A, B or both, and text non-empty"})
                    return self._send(200, sim.creator_voice(target, text))
                if u.path == "/api/save":
                    return self._send(200, {"path": sim.save()})
                if u.path == "/api/reload":
                    mgr.reload()
                    return self._send(200, {"ok": True})
                if u.path == "/api/experiments/new":
                    seed = body.get("seed")
                    mgr.new(body.get("name") or None, int(seed) if seed not in (None, "") else None)
                    return self._send(200, {"ok": True, "name": mgr.sim.meta["name"]})
                if u.path == "/api/experiments/open":
                    mgr.open(body["name"])
                    return self._send(200, {"ok": True})
                if u.path == "/api/experiments/restart":
                    seed = mgr.sim.meta["seed"] if body.get("same_world", True) else None
                    base = re.sub(r"-r\d+$", "", mgr.sim.meta["name"])
                    i = 2
                    while os.path.exists(os.path.join(mgr.base, f"{base}-r{i}")):
                        i += 1
                    mgr.new(f"{base}-r{i}", seed)
                    return self._send(200, {"ok": True, "name": mgr.sim.meta["name"]})
                return self._send(404, {"error": "not found"})
            except ValueError as e:
                return self._send(400, {"error": str(e)})
            except Exception as e:  # noqa: BLE001
                return self._send(500, {"error": str(e)})

        def _static(self, path):
            if path in ("", "/"):
                path = "/index.html"
            full = os.path.realpath(os.path.join(WEB, path.lstrip("/")))
            if not full.startswith(os.path.realpath(WEB)) or not os.path.isfile(full):
                return self._send(404, "not found", "text/plain")
            ctype = {"html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8",
                     "css": "text/css; charset=utf-8", "svg": "image/svg+xml",
                     "json": "application/json", "webmanifest": "application/manifest+json"}.get(
                full.rsplit(".", 1)[-1], "application/octet-stream")
            with open(full, "rb") as f:
                return self._send(200, f.read(), ctype)

    return H


def serve(mgr, host, port, token):
    httpd = ThreadingHTTPServer((host, port), make_handler(mgr, token))
    httpd.daemon_threads = True
    return httpd
