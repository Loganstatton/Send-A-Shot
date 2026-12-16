"""The simulation: world + two agents + language minds + persistence."""
from __future__ import annotations

import json
import os
import random
import threading
import time

from . import world as W
from .agent import Agent
from .cognition import Scheduler, apply_result, build_prompt, pick_candidates, concept_words
from .memory import MemoryStore
from .world import World

DEFAULT_CFG = {
    "world_w": 112, "world_h": 84, "season_days": 6,
    "base_tps": 8,                 # ticks (simulated minutes) per real second at 1x
    "think_interval": 60,          # ticks between routine thoughts per agent
    "event_think_gap": 12,         # min ticks between event-driven thoughts
    "llm_intent_weight": 0.6,      # how strongly a stated intention biases the body (0 = ablation)
    "llm_intent_ticks": 90,
    "hearing_range": 12,
    "sync_minds": True,            # hold the world still while a mind is thinking
    "autosave_ticks": 1440,
}


class Simulation:
    def __init__(self, exp_dir, cfg, client, seed=None, fresh=True):
        self.exp_dir = exp_dir
        os.makedirs(exp_dir, exist_ok=True)
        self.cfg = dict(DEFAULT_CFG)
        self.cfg.update(cfg or {})
        self.client = client
        self.lock = threading.RLock()
        self.paused = True
        self.speed = 1.0
        self.llm_error = ""
        self.voice_seq = 0
        self.voice_items = []
        self.running = False
        self.thread = None
        state_path = os.path.join(exp_dir, "state.json")
        self.mem = MemoryStore(os.path.join(exp_dir, "memory.db"))
        if not fresh and os.path.exists(state_path):
            self._load(state_path)
        else:
            seed = seed if seed is not None else random.randrange(1, 10**9)
            self.meta = {"name": os.path.basename(exp_dir), "seed": seed, "created": time.time()}
            self.world = World(seed, self.cfg["world_w"], self.cfg["world_h"], self.cfg["season_days"])
            self.agents = self._spawn()
            self.history("genesis", "Two blank minds opened their eyes for the first time.", None)
            self.save()
        self.cog_rng = random.Random(self.meta["seed"] + 17)
        self.scheduler = Scheduler(client)
        self.scheduler.enabled = True

    # --------------------------------------------------------------- setup
    def _spawn(self):
        w = self.world
        r = random.Random(w.seed * 7 + 1)
        land = {W.GRASS, W.SOIL, W.FOREST, W.SAND}
        for _ in range(4000):
            x, y = r.randrange(8, w.w - 8), r.randrange(8, w.h - 8)
            if w.tile(x, y) not in land:
                continue
            water = any(w.tile(xx, yy) in W.WATER
                        for yy in range(max(0, y - 18), min(w.h, y + 19), 2)
                        for xx in range(max(0, x - 18), min(w.w, x + 19), 2))
            if not water:
                continue
            for _ in range(200):
                ang = r.random() * 6.283
                d = r.uniform(10, 18)
                x2, y2 = int(x + d * __import__("math").cos(ang)), int(y + d * __import__("math").sin(ang))
                if w.inside(x2, y2) and w.tile(x2, y2) in land:
                    a, b = Agent("A", x, y), Agent("B", x2, y2)
                    a.born = b.born = w.tick
                    return [a, b]
        a, b = Agent("A", w.w // 2, w.h // 2), Agent("B", w.w // 2 + 10, w.h // 2)
        return [a, b]

    def other(self, agent):
        for a in self.agents:
            if a is not agent:
                return a
        return None

    def agent(self, aid):
        for a in self.agents:
            if a.aid == aid:
                return a
        return None

    # -------------------------------------------------------------- record
    def history(self, kind, text, aid):
        self.mem.log(self.world.tick, "history", {"kind": kind, "text": text}, aid)

    def speak(self, agent, words):
        o = self.other(agent)
        heard = False
        if o and o.body.alive:
            d = max(abs(o.x - agent.x), abs(o.y - agent.y))
            if d <= self.cfg["hearing_range"]:
                heard = True
                o.introduced |= concept_words(words)
                o.heard_sound(self, agent, words)
                self.request_thought(o, "heard")
        agent.remember(self, "said", f'I made sounds aloud: "{words}"' + ("" if heard else " No one answered."),
                       0.05, salience=0.3, tags=["speech", "other-being"])
        self.mem.log(self.world.tick, "speech", {"words": words, "heard": heard}, agent.aid)
        if not any(e for e in agent.first if e == "first_speech"):
            agent.first_time(self, "first_speech", f'Subject {agent.aid} spoke aloud for the first time: "{words[:80]}"')

    def observe_action(self, actor, c, eff, note, novel):
        o = self.other(actor)
        if not o or not o.body.alive or o.body.asleep:
            return
        from .perception import view_radius
        d = max(abs(o.x - actor.x), abs(o.y - actor.y))
        if d > view_radius(self.world, o.x, o.y):
            return
        signs = []
        if any(v < -0.03 for v in eff.values()):
            signs.append("its movements relaxed, as if eased")
        if eff.get("pain", 0) > 0.05:
            signs.append("it flinched and cried out")
        if novel:
            signs.append("something changed: " + note[:120])
        desc = c["desc"].replace("yourself", "itself").replace("your ", "its ").replace("you ", "it ")
        text = f"I watched the other being {desc}." + (" " + "; ".join(signs) + "." if signs else "")
        visible = {k: v * 0.7 for k, v in eff.items() if abs(v) > 0.03}
        o.learner.update(c["key"], visible, novel=novel, weight=0.35, note="(watched) " + note[:80],
                         tick=self.world.tick)
        o.remember(self, "observed", text, 0.2 if signs else 0.0, tags=["other-being", c["key"].split("|")[1]])
        if novel and d <= 6:
            self.request_thought(o, "event")

    def observe_social(self, actor, target, kind):
        pass

    # ------------------------------------------------------------ cognition
    def request_thought(self, agent, reason, force=False):
        if not agent.body.alive or not self.scheduler.enabled:
            return False
        if self.llm_error and reason in ("periodic", "event") and \
                self.world.tick - getattr(self, "llm_fail_tick", -10**9) < 240:
            return False  # language model offline: retry occasionally, never fake a thought
        if agent.think_pending:
            return False
        tick = self.world.tick
        if not force and reason in ("event", "heard") and tick - agent.last_think < self.cfg["event_think_gap"]:
            return False
        if agent.body.asleep and reason not in ("voice", "reflect"):
            return False
        if not agent.candidates:
            agent.candidates = sorted(agent.build_candidates(self), key=lambda c: -c["u"])
        cands = pick_candidates(agent, self.cog_rng)  # never perturb the world's random stream
        voice_items = list(agent.voice_inbox) if reason == "voice" else []
        prompt = build_prompt(self, agent, reason, cands)
        if reason == "voice":
            agent.voice_inbox = []
        elif reason == "heard":
            agent.heard = []
        agent.think_pending = True
        agent.last_think = tick
        self.scheduler.submit({"aid": agent.aid, "reason": reason, "prompt": prompt, "candidates": cands,
                               "percept_sigs": {p["ref"]: p["sig"] for p in agent.percepts},
                               "voice_items": voice_items, "tick": tick})
        return True

    def creator_voice(self, target, text):
        text = text.strip()[:1000]
        targets = self.agents if target == "both" else [a for a in self.agents if a.aid == target]
        out = []
        with self.lock:
            for a in targets:
                if not a.body.alive:
                    continue
                self.voice_seq += 1
                item = {"id": self.voice_seq, "aid": a.aid, "tick": self.world.tick, "text": text,
                        "reply": None, "thought": None, "error": None}
                self.voice_items.append(item)
                self.voice_items = self.voice_items[-200:]
                a.voice_log.append(item)
                a.voice_log = a.voice_log[-30:]
                a.voice_inbox.append(item)
                a.introduced |= concept_words(text)
                a.remember(self, "voice", f'A voice spoke inside me, from nowhere: "{text}"', 0.0,
                           salience=0.7, tags=["voice"])
                a.emo.bump("curiosity", 0.08)
                a.emo.bump("fear", 0.04 * (1 - a.emo.trust_voice))
                self.mem.log(self.world.tick, "voice", {"voice_id": item["id"], "text": text}, a.aid)
                if a.think_pending:
                    a.pending_voice = True
                else:
                    self.request_thought(a, "voice", force=True)
                out.append(item)
            if len([1 for v in self.voice_items]) == len(out):
                self.history("voice", "The creator's voice was heard for the first time.", target)
        return out

    def _drain_results(self):
        while True:
            try:
                res = self.scheduler.results.get_nowait()
            except Exception:  # noqa: BLE001 - queue.Empty
                return
            a = self.agent(res["aid"])
            if a is None:
                continue
            apply_result(self, a, res)
            if getattr(a, "pending_voice", False) and a.voice_inbox:
                a.pending_voice = False
                self.request_thought(a, "voice", force=True)

    # ----------------------------------------------------------------- tick
    def step(self):
        with self.lock:
            events = self.world.step(self.agents)
            self._world_events(events)
            for a in self.agents:
                a.held = [t for t in a.held if t in self.world.things]
                o = self.other(a)
                a._huddle = 4 if (o and o.body.alive and a.body.asleep and
                                  max(abs(o.x - a.x), abs(o.y - a.y)) <= 1) else 0
            order = list(self.agents)
            self.world.rng.shuffle(order)
            for a in order:
                was_alive = a.body.alive
                a.step(self)
                if was_alive and not a.body.alive:
                    o = self.other(a)
                    if o and o.body.alive:
                        o.emo.bump("sadness", 0.3)
            for a in self.agents:
                if not a.body.alive:
                    continue
                tick = self.world.tick
                if a.voice_inbox and not a.think_pending:
                    self.request_thought(a, "voice", force=True)
                elif a.heard and not a.think_pending:
                    self.request_thought(a, "heard")
                elif tick - a.last_think >= self.cfg["think_interval"] and not a.body.asleep:
                    self.request_thought(a, "periodic")
            self._drain_results()
            if self.world.tick % self.cfg["autosave_ticks"] == 0:
                self.save()

    def _world_events(self, events):
        w = self.world
        from .perception import view_radius
        for e in events:
            k = e["kind"]
            for a in self.agents:
                if not a.body.alive:
                    continue
                d = max(abs(e.get("x", -999) - a.x), abs(e.get("y", -999) - a.y)) if "x" in e else 999
                sees = d <= view_radius(w, a.x, a.y) and not a.body.asleep
                if k == "bite" and e["agent"] == a.aid:
                    a.body.hurt(0.35, 0.12)
                    a.body.asleep = False
                    a.emo.bump("fear", 0.3)
                    a.learner.update("approach|grey-creature", {"pain": 0.3}, tick=w.tick)
                    a.remember(self, "event", "Something tore into me with teeth! A lean grey creature.", -0.9,
                               tags=["grey-creature", "pain"])
                    a.salient_flag = True
                    if getattr(a, "_last_bite_day", -1) != w.day:
                        a._last_bite_day = w.day
                        self.history("attack", f"A wolf bit Subject {a.aid} (first bite today).", a.aid)
                    self.request_thought(a, "event")
                elif k == "lightning":
                    if d <= 1:
                        a.body.hurt(0.6, 0.35)
                        a.remember(self, "event", "A blinding white flash struck right by me; my body convulsed in pain.",
                                   -1.0, tags=["flash", "pain"])
                        self.history("lightning", f"Lightning struck beside Subject {a.aid}.", a.aid)
                    elif d <= 25:
                        a.emo.bump("fear", 0.08 if d > 8 else 0.2)
                        if d <= 10:
                            a.remember(self, "event", "A jagged white flash split the dark and a great boom shook me.",
                                       -0.3, tags=["flash"])
                elif k == "ignition" and e.get("cause") in ("lightning", "spread") and sees:
                    a.remember(self, "event", "Where the flash struck, a bright flickering appeared, crackling and spreading.",
                               0.0, salience=0.6, tags=["flicker", "flash"])
                    a.emo.bump("fear", 0.1)
                    a.emo.bump("curiosity", 0.1)
                    self.request_thought(a, "event")
                elif k == "ignition" and sees:
                    a.remember(self, "event", "A bright flickering sprang up nearby.", 0.1, salience=0.5,
                               tags=["flicker"])
                elif k == "fire_out" and sees:
                    a.remember(self, "event", "The bright flickering died away" +
                               (" under the falling drops." if e.get("rain") else ", leaving grey powder."),
                               0.0, salience=0.3, tags=["flicker"])
                elif k == "animal_death" and sees:
                    a.remember(self, "event", "A creature nearby fell still and did not rise.", -0.1,
                               tags=["creature"])
                elif k == "weather" and not a.body.asleep and e["state"] in ("rain", "storm", "snow"):
                    a.remember(self, "event", {"rain": "Cold drops began to fall from above.",
                                               "storm": "Wind roared and heavy drops began lashing down.",
                                               "snow": "Cold white flakes began drifting down."}[e["state"]],
                               -0.05, salience=0.15, tags=["sky"])
            if k == "ignition" and e.get("cause") == "lightning":
                self.history("natural_fire", f"Lightning started a fire at ({e['x']},{e['y']}).", None)
        for a in self.agents:
            if a.body.alive and self.world.fire_at(a.x, a.y):
                a.body.hurt(0.4, 0.05)
                a.salient_flag = True

    # ----------------------------------------------------------------- loop
    def start(self):
        if self.thread and self.thread.is_alive():
            return
        self.running = True
        self.thread = threading.Thread(target=self._loop, daemon=True)
        self.thread.start()

    def stop(self):
        self.running = False
        if self.thread:
            self.thread.join(timeout=5)
        self.scheduler.stop()
        self.save()
        self.mem.close()

    def _loop(self):
        debt = 0.0
        last = time.time()
        while self.running:
            now = time.time()
            dt = now - last
            last = now
            if self.paused or all(not a.body.alive for a in self.agents):
                debt = 0.0
                time.sleep(0.05)
                continue
            if self.cfg["sync_minds"] and self.scheduler.pending() > 0 and self.client_ok():
                debt = 0.0
                time.sleep(0.02)
                self._drain_locked()
                continue
            debt += dt * self.cfg["base_tps"] * self.speed
            n = min(int(debt), 400)
            debt -= n
            t0 = time.time()
            for _ in range(n):
                self.step()
                if time.time() - t0 > 0.25:
                    debt = 0
                    break
                if self.cfg["sync_minds"] and self.scheduler.pending() > 0 and self.client_ok():
                    debt = 0
                    break
            time.sleep(0.01)

    def _drain_locked(self):
        with self.lock:
            self._drain_results()

    def client_ok(self):
        return not self.llm_error

    # ---------------------------------------------------------- persistence
    def save(self):
        with self.lock:
            st = {"meta": self.meta, "cfg": self.cfg, "world": self.world.to_dict(),
                  "agents": [a.to_dict() for a in self.agents], "voice_seq": self.voice_seq,
                  "voice_items": self.voice_items[-200:], "saved": time.time()}
            path = os.path.join(self.exp_dir, "state.json")
            tmp = path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(st, f)
            os.replace(tmp, path)
            self.mem.commit()
            return path

    def _load(self, path):
        with open(path, encoding="utf-8") as f:
            st = json.load(f)
        self.meta = st["meta"]
        saved_cfg = st.get("cfg", {})
        for k in ("world_w", "world_h", "season_days"):
            if k in saved_cfg:
                self.cfg[k] = saved_cfg[k]
        self.world = World.from_dict(st["world"])
        self.agents = [Agent.from_dict(a) for a in st["agents"]]
        self.voice_seq = st.get("voice_seq", 0)
        self.voice_items = st.get("voice_items", [])
        # link voice items to agent logs by id so replies update both
        by_id = {v["id"]: v for v in self.voice_items}
        for a in self.agents:
            a.voice_log = [by_id.get(v["id"], v) for v in a.voice_log]
            a.voice_inbox = [by_id.get(v["id"], v) for v in a.voice_inbox]

    # -------------------------------------------------------------- export
    def export(self):
        with self.lock:
            from .cognition import knowledge
            agents = []
            for a in self.agents:
                agents.append({
                    "id": a.aid, "self_name": a.emo.self_name, "alive": a.body.alive,
                    "cause_of_death": a.body.cause_of_death,
                    "lexicon": a.lexicon, "beliefs": a.beliefs, "knowledge": knowledge(a, 100),
                    "learner": a.learner.stats, "impression_other": a.emo.impression_other,
                    "impression_voice": a.emo.impression_voice, "trust_other": a.emo.trust_other,
                    "trust_voice": a.emo.trust_voice, "attachment": a.emo.attachment,
                    "temperament": a.emo.base, "leakage": a.leak,
                    "memories": self.mem.list(a.aid, limit=100000),
                })
            return {"meta": self.meta, "cfg": self.cfg, "day": self.world.day, "tick": self.world.tick,
                    "agents": agents,
                    "log": self.mem.read_log(None, 0, 1_000_000)}
