"""Local observer server: serves the dashboard and runs the clock.

Listens on 127.0.0.1 only. The inhabitant has no access to anything here;
it only exists inside the simulation objects.
"""
from __future__ import annotations

import gzip
import hmac
import json
import mimetypes
mimetypes.add_type("font/woff2", ".woff2"); mimetypes.add_type("text/javascript", ".js")
for _t, _e in (("application/wasm", ".wasm"), ("model/gltf-binary", ".glb"), ("model/gltf+json", ".gltf"), ("image/ktx2", ".ktx2"), ("image/vnd.radiance", ".hdr"), ("text/markdown", ".md")):
    mimetypes.add_type(_t, _e)
import os
import socket
import threading
import time
import traceback
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from . import creator, store as S
from .llm import LLMError
from .sim import Simulation
from .world import MIN_PER_DAY, MIN_PER_YEAR

WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")
UNITS = {"minutes": 1, "hours": 60, "days": MIN_PER_DAY, "months": 30 * MIN_PER_DAY, "years": MIN_PER_YEAR}


class App:
    def __init__(self, cfg, llm):
        self.cfg, self.llm = cfg, llm
        self.sim = None
        self.stop = False
        self.last_client = time.time()
        self.job_stop = False
        self.job_thread = None
        self.perf = {"effective_speed": 0.0, "tick_real_s": 0.0}
        self.budget_wait = None
        self.error_wait = None   # (speed, retry time) after a model failure, cloud mode only  # speed to restore when a spent daily model budget renews
        self.open_slot(cfg["slot"])
        threading.Thread(target=self._runner, daemon=True).start()

    def open_slot(self, slot, seed=None):
        if self.sim:
            self.sim.save(backup=True); self.sim.store.close()
        st = S.Store(self.cfg["saves_dir"], slot)
        self.sim = Simulation(st, self.llm, seed=seed)
        if st.recovered_from:
            self.sim._log("error", self.sim.world.minute, f"The save was damaged and was restored from backup {os.path.basename(st.recovered_from)}.")
        self.cfg["slot"] = st.slot

    # ------------------------------------------------------------ clock
    def _runner(self):
        carry, last, last_backup = 0.0, time.time(), time.time()
        win = []  # (real time, sim minute) samples for measuring the speed actually achieved
        while not self.stop:
            time.sleep(0.25)
            now = time.time(); dt = now - last; last = now
            sim = self.sim
            if not sim or self.job_thread:
                continue
            if self.error_wait and time.time() >= self.error_wait[1]:
                if sim.speed <= 0:  # unattended server: try thinking again after a pause (nothing is substituted meanwhile)
                    sim.speed = self.error_wait[0]
                    sim._log("environment", sim.world.minute, "Retrying after the mind failed to think.")
                self.error_wait = None
            if self.budget_wait and sim.speed <= 0 and getattr(self.llm, "budget_ok", lambda: True)():
                sim.speed, sim.error, self.budget_wait = self.budget_wait, "", None  # new day: the mind may think again
                sim._log("environment", sim.world.minute, "The daily model budget was renewed; the clock resumes.")
            if not self.cfg.get("background_simulation") and now - self.last_client > 45:
                continue  # nobody is watching and background simulation is off
            if sim.speed <= 0:
                self.perf["effective_speed"] = 0.0; win.clear()
                continue
            carry += sim.speed * dt / 60.0
            if carry < 1:
                continue
            mins = int(carry); carry -= mins
            t0 = time.time(); m0 = sim.world.minute
            spd = sim.speed
            try:
                sim.status = "running"
                sim.advance(mins)
            except LLMError as e:
                sim.status = "mind unavailable"; carry = 0
                if "Daily budget" in str(e):
                    self.budget_wait = spd
                elif self.cfg.get("auto_resume_seconds"):
                    self.error_wait = (spd, time.time() + self.cfg["auto_resume_seconds"])
            except Exception as e:
                sim.status = "error"; sim.error = f"{e}"; sim.speed = 0; traceback.print_exc(); carry = 0
                if self.cfg.get("auto_resume_seconds") and spd > 0:
                    # an unattended server tries again after a pause rather than staying frozen until someone notices
                    self.error_wait = (spd, time.time() + self.cfg["auto_resume_seconds"])
            el = max(1e-3, time.time() - t0)
            self.perf["tick_real_s"] = round(el, 2)
            win.append((time.time(), sim.world.minute))
            while len(win) > 2 and win[-1][0] - win[0][0] > 6: win.pop(0)
            if len(win) >= 2 and win[-1][0] > win[0][0]:
                self.perf["effective_speed"] = round((win[-1][1] - win[0][1]) * 60 / (win[-1][0] - win[0][0]), 1)
            if el > 2 and carry > sim.speed * 5 / 60:  # thinking took longer than the clock: don't pile up a backlog
                carry = 0
            if now - last_backup > self.cfg.get("backup_minutes", 15) * 60:
                sim.save(backup=True); last_backup = now

    def start_jump(self, minutes, fidelity, resume=0.0):
        if self.job_thread:
            raise RuntimeError("A time jump is already running.")
        sim = self.sim
        f, period = sim.plan_jump(minutes, fidelity)
        sim.job = {"minutes": minutes, "done": 0, "fidelity": f, "period_days": period, "started": time.time(), "real_s": 0, "status": "running",
                   "from_t": sim.world.minute}
        self.job_stop = False

        def prog(done, total, real, fid):
            sim.job.update(done=done, real_s=round(real), fidelity=fid,
                           eta_s=round(real / done * (total - done)) if done else None)

        def run():
            try:
                sim.jump(minutes, f, progress=prog, should_stop=lambda: self.job_stop)
                sim.job["status"] = "stopped" if self.job_stop else "finished"
            except LLMError as e:
                sim.job["status"] = f"stopped: the mind could not think ({e})"
            except Exception as e:
                traceback.print_exc(); sim.job["status"] = f"error: {e}"
            finally:
                self.job_thread = None
                if resume and not sim.error and sim.speed == 0:
                    sim.speed = resume  # the clock carries on at the speed it had before the jump
        self.job_thread = threading.Thread(target=run, daemon=True)
        self.job_thread.start()
        return sim.job


def make_handler(app: App):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _send(self, code, body, ctype="application/json", cache=False):
            data = body if isinstance(body, bytes) else json.dumps(body, default=str).encode()
            gz = len(data) > 1400 and "gzip" in self.headers.get("Accept-Encoding", "") and not ctype.startswith(("image/", "font/"))
            if gz:
                data = gzip.compress(data, 5)
            self.send_response(code)
            self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(data)))
            if gz: self.send_header("Content-Encoding", "gzip"); self.send_header("Vary", "Accept-Encoding")
            # versioned static files (?v=...) may be cached; everything live must not be
            self.send_header("Cache-Control", "public, max-age=31536000, immutable" if cache else "no-store")
            self.end_headers(); self.wfile.write(data)

        def _allowed(self):
            """The PC itself is always allowed. Other devices (phone mode) need the access key once; it is then kept in a cookie."""
            if self.client_address[0] in ("127.0.0.1", "::1") or urlparse(self.path).path == "/healthz":
                return True
            key = app.cfg.get("access_key")
            if not key:
                return False
            u = urlparse(self.path); q = parse_qs(u.query)
            if hmac.compare_digest(q.get("key", [""])[0], key):
                self.send_response(303)
                self.send_header("Set-Cookie", f"genesis_key={key}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict")
                self.send_header("Location", "/"); self.send_header("Content-Length", "0"); self.end_headers()
                return None  # answered with a redirect
            c = SimpleCookie(self.headers.get("Cookie", ""))
            return "genesis_key" in c and hmac.compare_digest(c["genesis_key"].value, key)

        def _gate(self):
            ok = self._allowed()
            if ok is False:
                self._send(403, b"<h3>GENESIS: open the full link (with ?key=...) shown in the window on your PC.</h3>", "text/html")
            return bool(ok)

        def do_GET(self):
            if not self._gate(): return
            u = urlparse(self.path); q = {k: v[0] for k, v in parse_qs(u.query).items()}
            if u.path == "/healthz":
                return self._send(200, {"ok": True})
            app.last_client = time.time()
            sim = app.sim
            try:
                if u.path == "/" or not u.path.startswith("/api/"):
                    p = os.path.normpath(os.path.join(WEB, (u.path.lstrip("/") or "index.html")))
                    if not p.startswith(WEB) or not os.path.isfile(p):
                        return self._send(404, {"error": "not found"})
                    with open(p, "rb") as f:
                        return self._send(200, f.read(), mimetypes.guess_type(p)[0] or "application/octet-stream", cache="v" in q)
                if u.path == "/api/state":
                    st = sim.state(); st["perf"] = app.perf; st["slot"] = sim.store.slot; st["background"] = app.cfg.get("background_simulation")
                    return self._send(200, st)
                if u.path == "/api/view":
                    from . import vision
                    with sim.lock:
                        png = vision.render(sim.world, sim.being)
                    return self._send(200, png, "image/png")
                if u.path == "/api/map":
                    m = sim.map_data()
                    if m and q.get("tv") and q["tv"] == m.get("tv"):  # the client already has this terrain
                        m = {k: v for k, v in m.items() if k not in ("terrain", "elev")}
                    return self._send(200, m)
                if u.path == "/api/feed":
                    since = float(q.get("since", 0))
                    top = sim.feed[-1]["seq"] if sim.feed else 0
                    if since > top: since = 0  # the page is ahead of a restarted server: send it all again
                    return self._send(200, [f for f in sim.feed if f["seq"] > since][-200:])
                if u.path == "/api/timeline":
                    kinds = q.get("kinds", "").split(",") if q.get("kinds") else None
                    after = int(float(q["after"])) if q.get("after") else None
                    return self._send(200, sim.store.timeline(min(3000, int(q.get("n", 300))), kinds, after=after))
                if u.path == "/api/memory":
                    mem = sim.memory
                    return self._send(200, {
                        "episodes": mem.recall(q["q"], sim.world.minute, k=30) if q.get("q") else mem.recent_episodes(60),
                        "knowledge": mem.knowledge(q.get("q"), 60), "beliefs": mem.beliefs(), "chapters": mem.chapters(200),
                        "self_history": mem.self_history(), "goals_done": mem.goals("done", 30), "goals_abandoned": mem.goals("abandoned", 30),
                        "conversation": mem.conversation(200), "emotion_log": sim.being.emotions.log[-80:],
                        "thoughts": mem.thoughts(80), "counts": mem.counts(), "retrieval": mem.retrieval_mode()})
                if u.path == "/api/admin":
                    return self._send(200, {"log": sim.store.admin_log(), "snapshots": sim.store.snapshots(), "checkpoints": sim.store.checkpoints(),
                                            "slots": S.list_slots(app.cfg["saves_dir"]), "ops": creator.OPS})
                return self._send(404, {"error": "unknown endpoint"})
            except Exception as e:
                traceback.print_exc()
                return self._send(500, {"error": str(e)})

        def do_POST(self):
            if not self._gate(): return
            u = urlparse(self.path)
            n = int(self.headers.get("Content-Length") or 0)
            try:
                body = json.loads(self.rfile.read(n) or b"{}")
            except ValueError:
                return self._send(400, {"error": "bad json"})
            app.last_client = time.time()
            sim = app.sim
            try:
                if u.path == "/api/message":
                    sim.send_message(body.get("text", ""))
                    return self._send(200, {"ok": True, "note": "Delivered into its awareness the next time it is conscious."})
                if u.path == "/api/command":
                    req = str(body.get("text", "")).strip()[:600]
                    if not req: return self._send(400, {"error": "empty"})
                    cmds = body.get("commands") or (creator.body_request(req) if body.get("on_him") else None) or creator.translate(app.llm, req)
                    with sim.lock:
                        results, jump = creator.execute(sim, cmds)
                        sim.store.admin_add(sim.world.minute, req, cmds, "; ".join(results))
                        sim._log("intervention", sim.world.minute, f"{req} -> {'; '.join(results)}", admin=True)
                    job = app.start_jump(jump, "auto") if jump else None
                    return self._send(200, {"commands": cmds, "results": results, "job": job})
                if u.path == "/api/speed":
                    sim.speed = max(0.0, float(body.get("speed", 0)))
                    sim.meta["speed"] = sim.speed  # remembered across restarts
                    return self._send(200, {"speed": sim.speed})
                if u.path == "/api/fidelity":
                    if body.get("fidelity") in ("high", "accelerated"):
                        sim.fidelity = body["fidelity"]
                    return self._send(200, {"fidelity": sim.fidelity})
                if u.path == "/api/jump":
                    mins = int(float(body.get("amount", 1)) * UNITS.get(body.get("unit", "hours"), 60))
                    resume, sim.speed = sim.speed, 0
                    return self._send(200, app.start_jump(mins, body.get("fidelity", "auto"), resume=resume))
                if u.path == "/api/jump/stop":
                    app.job_stop = True
                    return self._send(200, {"ok": True})
                if u.path == "/api/save":
                    sim.save(backup=True); return self._send(200, {"ok": True})
                if u.path == "/api/checkpoint":
                    sim.save(); name = sim.store.checkpoint(body.get("name") or time.strftime("cp-%Y%m%d-%H%M%S"))
                    sim._log("jump", sim.world.minute, f"Checkpoint '{name}' created.")
                    return self._send(200, {"name": name})
                if u.path == "/api/branch":
                    sim.save()
                    new = S.branch(app.cfg["saves_dir"], sim.store.slot, body["checkpoint"], body["new_slot"])
                    if body.get("open"): app.open_slot(new)
                    return self._send(200, {"slot": new})
                if u.path == "/api/open":
                    if app.job_thread: return self._send(409, {"error": "a time jump is running"})
                    app.open_slot(body["slot"], seed=body.get("seed")); return self._send(200, {"slot": app.sim.store.slot})
                if u.path == "/api/settings":
                    if "background_simulation" in body:
                        app.cfg["background_simulation"] = bool(body["background_simulation"])
                    from . import config as C
                    C.save(app.cfg)
                    return self._send(200, {"ok": True})
                return self._send(404, {"error": "unknown endpoint"})
            except (LLMError, RuntimeError, FileNotFoundError, FileExistsError, KeyError, ValueError) as e:
                return self._send(400, {"error": str(e)})
            except Exception as e:
                traceback.print_exc()
                return self._send(500, {"error": str(e)})
    return H


def local_ips():
    """This PC's addresses that other devices can reach: home Wi-Fi/LAN and Tailscale (100.x)."""
    ips = set()
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as so:
            so.connect(("10.255.255.255", 1)); ips.add(so.getsockname()[0])
    except OSError:
        pass
    try:
        for ip in socket.gethostbyname_ex(socket.gethostname())[2]:
            ips.add(ip)
    except OSError:
        pass
    return sorted(ip for ip in ips if not ip.startswith("127.")) or ["<this PC's IP address>"]


def serve(cfg, llm, speed=None):
    app = App(cfg, llm)
    if speed is not None:
        app.sim.speed = app.sim.meta.get("speed", speed)  # the speed last chosen in the page wins over the default
    host = cfg.get("listen_host") or "127.0.0.1"
    srv = ThreadingHTTPServer((host, int(cfg["port"])), make_handler(app))
    url = f"http://127.0.0.1:{cfg['port']}/"
    print(f"\nGENESIS is running. Open {url} in your browser. Press Ctrl+C here to stop (it saves first).\n", flush=True)
    if host != "127.0.0.1" and not os.environ.get("RENDER"):
        print("PHONE MODE: on your phone, open one of these links (keep the key private):")
        for ip in local_ips():
            print(f"    http://{ip}:{cfg['port']}/?key={cfg['access_key']}")
        print("If Windows asks whether Python may use the network, allow it on Private networks.\n", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        app.stop = True; app.job_stop = True
        print("Saving...", flush=True)
        app.sim.save(backup=True); app.sim.store.close()
        print("Saved. Goodbye.")
    return app
