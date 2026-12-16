"""An embodied agent: motor primitives, action selection and experience.

Action selection is a softmax over candidate (motor primitive, perceived thing)
pairs. Each candidate's value comes from the learner's experience-based
predictions weighted by current bodily urgency, a curiosity pull toward the
untried, emotional modulation, and a bounded bias from the language mind's
stated intention. There are no scripted routines: drinking, eating, making
fire, sheltering are not actions. Only primitives exist ("put mouth to",
"grab", "strike with", "rub against", "set down", "join", "drape over self",
"lie down"...) and the world decides what they do.
"""
from __future__ import annotations

import math
from collections import deque

from . import world as W
from .mind import Body, Emotions, Learner, CHANNELS, urgency, effect_words
from .perception import perceive, describe_thing, view_radius
from .world import clamp

VERB = {
    "grab": "grab", "mouth": "put your mouth to", "strike": "strike", "rub": "rub",
    "touch": "touch", "set_down": "set down", "drape": "drape over yourself",
    "combine": "press together and bind", "give": "hold out to the other being",
    "enter": "step into", "rest": "sit still", "sleep": "lie down and close your eyes",
    "explore": "wander somewhere unfamiliar", "call": "cry out loudly", "flee": "move away from",
    "approach": "go near", "return": "go back toward where you once saw",
}


class Agent:
    def __init__(self, aid, x, y):
        self.aid = aid
        self.x, self.y = x, y
        self.body = Body()
        self.emo = Emotions()
        self.learner = Learner()
        self.held = []
        self.worn = None
        self.places = {}
        self.visited = set()
        self.intent = None
        self.move_cd = 0
        self.stm = deque(maxlen=14)
        self.lexicon = {}
        self.beliefs = []
        self.thought = ""
        self.feeling = ""
        self.ingested = []
        self.last_sick = 0.0
        self.percepts = []
        self.candidates = []
        self.llm_intent = None
        self.last_think = -10_000
        self.think_pending = False
        self.leak = {}
        self.introduced = set()
        self.voice_inbox = []
        self.voice_log = []
        self.heard = []
        self.pending_voice = False
        self._huddle = 0
        self.sleep_key = "sleep|near:open"
        self.first = []
        self.sleep_start = None
        self.sleep_disc = None
        self.last_reflect_day = -1
        self.action_label = "just came into being"
        self.born = 0
        self.wander_target = None
        self.salient_flag = False
        self.consumed_voice = 0

    # ------------------------------------------------------------ helpers
    def other(self, sim):
        return sim.other(self)

    def disc(self):
        return self.body.discomfort(self.emo.v["loneliness"])

    def name_of(self, sig, desc):
        w = self.lexicon.get(sig)
        return f"{desc} (you call it '{w}')" if w else desc

    def remember(self, sim, kind, text, valence=0.0, salience=None, tags=()):
        arousal = self.emo.v["fear"] + self.emo.v["happiness"] * 0.5 + self.emo.v["anger"] * 0.5
        if salience is None:
            salience = clamp(0.08 + abs(valence) * (0.6 + arousal))
        self.stm.append({"tick": sim.world.tick, "text": text})
        sim.mem.add(self.aid, sim.world.tick, kind, text, valence, salience, tags)
        if salience > 0.35:
            self.salient_flag = True

    def first_time(self, sim, flag, text):
        """Observer-side history of firsts. Labels are for the scientist, not the agent."""
        if flag not in self.first:
            self.first.append(flag)
            sim.history(flag, text, self.aid)

    # ----------------------------------------------------------- per tick
    def step(self, sim):
        world = sim.world
        if not self.body.alive:
            return
        other = self.other(sim)
        self.percepts = perceive(world, self, other)
        self._update_places(world)
        self.visited.add((self.x // 6, self.y // 6))
        near_other = other is not None and other.body.alive and \
            max(abs(other.x - self.x), abs(other.y - self.y)) <= 3
        self.emo.step(near_other, other is not None and other.body.alive)
        warmth = self._warmth(world)
        moving = self.intent is not None and self.intent.get("moving", False)
        in_water = world.tile(self.x, self.y) in W.WATER
        death = self.body.step(world, self.x, self.y, warmth, moving, in_water)
        self._burning_held(sim)
        self._appraise_body(sim)
        self._delayed_credit(sim)
        if death:
            self.remember(sim, "death", "Everything grows dim and distant...", -1.0, 1.0)
            sim.history("death", f"Subject {self.aid} died ({death}).", self.aid)
            self.action_label = f"dead ({death})"
            return
        if self.body.asleep:
            self._sleep_tick(sim)
            return
        if self.move_cd > 0:
            self.move_cd -= 1
            return
        if self.intent and (sim.world.tick - self.intent["start"] > 150 or self.salient_flag
                            and self.intent["act"] in ("explore", "rest", "return")):
            self.intent = None
        self.salient_flag = False
        if self.intent is None:
            self._choose(sim)
        if self.intent:
            self._pursue(sim)

    def _warmth(self, world):
        w = 0.0
        for f in world.near(self.x, self.y, 3):
            if f["kind"] == "fire":
                d = max(abs(f["x"] - self.x), abs(f["y"] - self.y))
                w += (14 if d == 0 else 10 / d) * f["p"].get("intensity", 0.5)
        for tid in self.held:
            th = sim_thing(world, tid)
            if th and th["p"].get("burning"):
                w += 3
        o = getattr(self, "_huddle", 0)
        return w + o

    def _update_places(self, world):
        for p in self.percepts:
            if p["mobile"] or p["sig"] in ("void",):
                continue
            lst = self.places.setdefault(p["sig"], [])
            for e in lst:
                if abs(e[0] - p["x"]) <= 2 and abs(e[1] - p["y"]) <= 2:
                    e[2] = world.tick
                    break
            else:
                lst.append([p["x"], p["y"], world.tick])
                if len(lst) > 6:
                    lst.sort(key=lambda e: -e[2])
                    del lst[6:]

    def _appraise_body(self, sim):
        b, e = self.body, self.emo
        d = self.disc()
        worst = max(d["hunger"], d["thirst"], d["cold"], d["sickness"], d["pain"])
        if b.acute_pain > 0.25:
            e.bump("fear", 0.01)
        if worst > 0.7:
            e.bump("sadness", 0.0008)
            e.bump("happiness", -0.001)
            e.bump("fear", 0.0006)
        elif worst < 0.3:
            e.bump("happiness", 0.0004)
        if self.world_dark(sim) and not self._warmth(sim.world):
            e.bump("fear", 0.0003)
        if b.health < 0.35:
            e.bump("fear", 0.002)

    def world_dark(self, sim):
        return sim.world.daylight < 0.15

    def _delayed_credit(self, sim):
        """Eligibility trace: a sickness onset is credited to recent ingestions."""
        s = self.body.sickness
        tick = sim.world.tick
        self.ingested = [e for e in self.ingested if tick - e[0] < 700]
        if s - self.last_sick > 0.08:
            if self.ingested:
                total = 0.0
                weights = []
                for t0, key in self.ingested:
                    wgt = math.exp(-(tick - t0) / 300.0)
                    weights.append((key, wgt))
                    total += wgt
                for key, wgt in weights:
                    self.learner.delayed(key, "sickness", 0.3 * wgt / total, tick=tick)
                recent = ", ".join(sorted({self._key_desc(k) for k, _ in weights}))
                self.remember(sim, "sensation",
                              f"A churning sickness rose inside me. Earlier I had put in my mouth: {recent}.",
                              -0.6, tags=["sickness"] + [k.split("|")[1] for k, _ in weights])
            else:
                self.remember(sim, "sensation", "A churning sickness rose inside me for no reason I could tell.",
                              -0.5, tags=["sickness"])
            self.emo.bump("fear", 0.1)
            self.emo.bump("sadness", 0.05)
            self.last_sick = s
        elif s < self.last_sick:
            self.last_sick = s

    def _key_desc(self, key):
        act, sig = key.split("|", 1)
        return sig

    # ---------------------------------------------------------- choosing
    def build_candidates(self, sim):
        world = sim.world
        d = self.disc()
        urg = urgency(d, self.emo.v["fear"])
        cur = self.emo.v["curiosity"]
        fear = self.emo.v["fear"]
        held = [sim_thing(world, t) for t in self.held]
        held = [h for h in held if h]
        cands = []
        agg = self.learner.aggregates()
        restless = max(d["hunger"], d["thirst"], d["cold"], d["sickness"], d["loneliness"] * 0.6)
        restless = max(0.0, restless - 0.3)

        def add(act, key, desc, target=None, held_id=None, held2=None, dist=0, extra=0.0, repeat=1):
            u, n = self.learner.utility(key, urg, cur, fear, agg, restless)
            u += extra - dist * 0.012
            if self.llm_intent and self.llm_intent["key"] == key and \
                    sim.world.tick < self.llm_intent["until"]:
                u += sim.cfg["llm_intent_weight"]
            cands.append(dict(act=act, key=key, desc=desc, target=target, held=held_id, held2=held2,
                              dist=dist, u=u, n=n, repeat=repeat))

        near_sig = self._near_sig(world)
        groups = {}
        for p in self.percepts:
            groups.setdefault(p["sig"], [])
            if len(groups[p["sig"]]) < 2:
                groups[p["sig"]].append(p)
        visible = [p for ps in list(groups.values())[:16] for p in ps]
        for p in visible:
            sig, dist, tgt = p["sig"], p["dist"], p["target"]
            label = self.name_of(sig, p["desc"])
            kind = p["kind"]
            if sig == "void":
                add("enter", "enter|void", f"{VERB['enter']} {label}", p, dist=dist)
                continue
            if tgt[0] == "tile":
                if sig in ("moving-surface", "still-surface", "dark-surface"):
                    add("mouth", f"mouth|{sig}", f"{VERB['mouth']} {label}", p, dist=dist)
                    add("enter", f"enter|{sig}", f"{VERB['enter']} {label}", p, dist=dist)
                    add("touch", f"touch|{sig}", f"{VERB['touch']} {label}", p, dist=dist)
                elif sig == "ground-blades":
                    add("grab", f"grab|{sig}", f"pull at {label}", p, dist=dist)
                    add("mouth", f"mouth|{sig}", f"{VERB['mouth']} {label}", p, dist=dist)
                elif sig == "hollow":
                    add("enter", f"enter|{sig}", f"{VERB['enter']} {label}", p, dist=dist)
                continue
            if tgt[0] == "agent":
                if sig == "other-being":
                    add("touch", f"touch|{sig}", f"{VERB['touch']} {label}", p, dist=dist,
                        extra=0.25 * self.emo.attachment)
                    add("approach", f"approach|{sig}", f"{VERB['approach']} {label}", p, dist=dist,
                        extra=0.6 * self.emo.v["loneliness"] * (0.4 + self.emo.trust_other) if dist > 2 else -1)
                    add("strike", f"strike|{sig}", f"{VERB['strike']} {label}", p, dist=dist,
                        extra=0.5 * self.emo.v["anger"] - 0.3 * self.emo.attachment - 0.2)
                    for h in held:
                        hs, hd = describe_thing(h)
                        add("give", f"give|{hs}", f"hold out {self.name_of(hs, hd)} to the other being", p,
                            held_id=h["id"], dist=dist, extra=0.2 * self.emo.attachment)
                else:
                    add("touch", f"touch|{sig}", f"{VERB['touch']} {label}", p, dist=dist)
                continue
            # things
            if p["mobile"]:
                add("strike", f"strike|{sig}", f"{VERB['strike']} {label}", p, dist=dist, repeat=3)
                add("grab", f"grab|{sig}", f"{VERB['grab']} {label}", p, dist=dist)
                harm = self._harm_assoc(sig)
                if harm > 0.02 and dist <= 6:
                    add("flee", f"flee|{sig}", f"{VERB['flee']} {label}", p, dist=0,
                        extra=harm * (1 + 3 * fear))
                for h in held:
                    hs, hd = describe_thing(h)
                    add("strike", f"strike|{hs}>{sig}", f"strike {label} with {self.name_of(hs, hd)}", p,
                        held_id=h["id"], dist=dist, repeat=3)
                continue
            add("grab", f"grab|{sig}", f"{VERB['grab']} {label}", p, dist=dist)
            add("mouth", f"mouth|{sig}", f"{VERB['mouth']} {label}", p, dist=dist)
            add("touch", f"touch|{sig}", f"{VERB['touch']} {label}", p, dist=dist)
            add("strike", f"strike|{sig}", f"{VERB['strike']} {label} with your hand", p, dist=dist)
            for h in held:
                hs, hd = describe_thing(h)
                hl = self.name_of(hs, hd)
                add("strike", f"strike|{hs}>{sig}", f"strike {label} with {hl}", p, held_id=h["id"],
                    dist=dist, repeat=4)
                add("rub", f"rub|{hs}>{sig}", f"rub {hl} hard against {label}, again and again", p,
                    held_id=h["id"], dist=dist, repeat=40)
                if kind == "fire":
                    add("set_down", f"set_down|{hs}@flicker", f"set {hl} into {label}", p,
                        held_id=h["id"], dist=dist)
        for h in held:
            hs, hd = describe_thing(h)
            hl = self.name_of(hs, hd)
            add("mouth", f"mouth|{hs}", f"put {hl} (which you are holding) in your mouth", None, held_id=h["id"])
            add("set_down", f"set_down|{hs}", f"set down {hl} here", None, held_id=h["id"],
                extra=-0.05)
            if h["p"].get("pliable", 0) > 0.5 or h["kind"] == "hide":
                add("drape", f"drape|{hs}", f"drape {hl} over yourself", None, held_id=h["id"])
        if len(held) == 2:
            a, b = held
            sa, da = describe_thing(a)
            sb, db = describe_thing(b)
            la, lb = self.name_of(sa, da), self.name_of(sb, db)
            add("rub", f"rub|{sa}>{sb}", f"rub {la} hard against {lb}, again and again", None,
                held_id=a["id"], held2=b["id"], repeat=40)
            add("strike", f"strike|{sa}>{sb}", f"strike {lb} with {la}", None,
                held_id=a["id"], held2=b["id"], repeat=4)
            add("combine", "combine|" + "+".join(sorted([sa, sb])), f"press {la} and {lb} together and bind them",
                None, held_id=a["id"], held2=b["id"])
        add("rest", f"rest|{near_sig}", "sit still here for a while", None, repeat=40, extra=-0.05)
        add("sleep", f"sleep|{near_sig}", VERB["sleep"], None,
            extra=(self.body.fatigue - 0.5) * 0.6)
        add("call", "call|open", "cry out loudly", None,
            extra=0.5 * self.emo.v["loneliness"] - 0.3)
        unexplored = 1.0 - min(1.0, len(self.visited) / 120.0)
        add("explore", "explore|open", VERB["explore"], None,
            extra=0.15 + cur * 0.25 * unexplored + 0.1 * self.emo.v["sadness"] - 0.2 * fear)
        # remembered places whose appearance was valuable
        seen_now = {p["sig"] for p in self.percepts}
        for sig, locs in self.places.items():
            if sig in seen_now or not locs:
                continue
            best_key, best_u = None, 0.15
            for k, s in self.learner.stats.items():
                if k.endswith("|" + sig) or k.endswith(">" + sig):
                    u, _ = self.learner.utility(k, urg, 0.0, fear)
                    if u > best_u:
                        best_key, best_u = k, u
            if best_key:
                loc = min(locs, key=lambda e: abs(e[0] - self.x) + abs(e[1] - self.y))
                dist = max(abs(loc[0] - self.x), abs(loc[1] - self.y))
                desc = self.name_of(sig, sig.replace("-", " "))
                cands.append(dict(act="return", key=best_key, desc=f"go back toward where you once found {desc}",
                                  target={"x": loc[0], "y": loc[1], "sig": sig}, held=None, held2=None,
                                  dist=dist, u=best_u * 0.9 - dist * 0.005, n=0, repeat=1))
        return cands

    def _near_sig(self, world):
        best = None
        for p in self.percepts:
            if p["dist"] <= 2 and p["sig"] in ("flicker", "hollow", "other-being"):
                if best is None or p["dist"] < best[0]:
                    best = (p["dist"], p["sig"])
        if world.cover(self.x, self.y) > 0.5 and world.tile(self.x, self.y) != W.CAVE:
            return "near:covered"
        return "near:" + best[1] if best else "near:open"

    def _harm_assoc(self, sig):
        h = 0.0
        for k, s in self.learner.stats.items():
            if k.endswith("|" + sig) or k.endswith(">" + sig):
                h = max(h, s["eff"].get("pain", 0.0))
        return h

    def _choose(self, sim):
        cands = self.build_candidates(sim)
        self.candidates = sorted(cands, key=lambda c: -c["u"])
        if not cands:
            return
        temp = max(0.03, 0.05 + 0.1 * self.emo.v["curiosity"] - 0.03 * self.emo.v["fear"])
        mx = max(c["u"] for c in cands)
        ws = [math.exp((c["u"] - mx) / temp) for c in cands]
        r = sim.world.rng.random() * sum(ws)
        for c, wgt in zip(cands, ws):
            r -= wgt
            if r <= 0:
                break
        self.intent = dict(c, start=sim.world.tick, done=0, moving=False)
        self.action_label = c["desc"]

    # -------------------------------------------------------- pursuing
    def _target_xy(self, sim, c):
        t = c.get("target")
        if t is None:
            return self.x, self.y
        if "target" in t and t["target"][0] == "thing":
            th = sim.world.things.get(t["target"][1])
            if th is None:
                return None
            if th["held_by"] is not None and th["held_by"] != self.aid:
                return None
            return th["x"], th["y"]
        if "target" in t and t["target"][0] == "agent":
            o = self.other(sim)
            return (o.x, o.y) if o else None
        return t["x"], t["y"]

    def _pursue(self, sim):
        c = self.intent
        act = c["act"]
        if act == "explore":
            return self._explore(sim)
        if act == "flee":
            xy = self._target_xy(sim, c)
            if xy is None or c["done"] > 8:
                self.intent = None
                return
            c["done"] += 1
            return self._step_toward(sim, 2 * self.x - xy[0], 2 * self.y - xy[1])
        xy = self._target_xy(sim, c)
        if xy is None:
            self.intent = None
            return
        tx, ty = xy
        dist = max(abs(tx - self.x), abs(ty - self.y))
        reach = 0 if act in ("enter", "return") else 1
        if act == "approach":
            reach = 1
        if dist > reach:
            c["moving"] = True
            moved = self._step_toward(sim, tx, ty)
            if not moved:
                c["stuck"] = c.get("stuck", 0) + 1
                if c["stuck"] > 6:
                    self.intent = None
            return
        c["moving"] = False
        if act in ("return", "approach"):
            self.intent = None
            return
        self.perform(sim, c)
        c["done"] += 1
        if self.intent is c and (c["done"] >= c["repeat"] or c.get("stop")):
            self.intent = None

    def _passable(self, world, x, y, allow_water=False):
        if not world.inside(x, y):
            return False
        t = world.tile(x, y)
        if t == W.DEEP and not allow_water:
            return False
        if world.fire_at(x, y):
            return False
        return True

    def _step_toward(self, sim, tx, ty):
        world = sim.world
        best, bd = None, None
        allow_water = world.tile(tx, ty) in W.WATER if world.inside(tx, ty) else False
        for dx, dy in W.NEIGH8:
            nx, ny = self.x + dx, self.y + dy
            if not self._passable(world, nx, ny, allow_water or world.tile(self.x, self.y) == W.DEEP):
                continue
            dd = (nx - tx) ** 2 + (ny - ty) ** 2 + world.rng.random() * 0.3
            if world.tile(nx, ny) == W.ROCK:
                dd += 4
            if bd is None or dd < bd:
                best, bd = (nx, ny), dd
        if best is None:
            return False
        self.x, self.y = best
        self.move_cd = W.MOVE_COST.get(world.tile(*best), 1) - 1
        for tid in self.held:
            th = world.things.get(tid)
            if th:
                th["x"], th["y"] = self.x, self.y
        return True

    def _explore(self, sim):
        c = self.intent
        world = sim.world
        if self.wander_target is None or c["done"] == 0:
            best = None
            for _ in range(12):
                tx = clamp(self.x + world.rng.randint(-18, 18), 0, world.w - 1)
                ty = clamp(self.y + world.rng.randint(-18, 18), 0, world.h - 1)
                tx, ty = int(tx), int(ty)
                score = (0 if (tx // 6, ty // 6) in self.visited else 2) + world.rng.random()
                if best is None or score > best[0]:
                    best = (score, tx, ty)
            self.wander_target = best[1:]
        c["done"] += 1
        c["moving"] = True
        tx, ty = self.wander_target
        if (abs(tx - self.x) <= 1 and abs(ty - self.y) <= 1) or c["done"] > 40 or \
                not self._step_toward(sim, tx, ty):
            self.intent = None
            self.wander_target = None

    # -------------------------------------------------------- physics
    def perform(self, sim, c):
        """Apply a motor primitive. The world, not the agent, decides the outcome."""
        world = sim.world
        before = self.disc()
        res = self._apply(sim, c)
        if res is None:
            return
        after = self.disc()
        eff = {ch: round(after[ch] - before[ch], 4) for ch in CHANNELS if abs(after[ch] - before[ch]) > 1e-4}
        eff.update(res.get("eff_extra", {}))
        key = c["key"]
        if c["act"] in ("rest", "sleep"):
            return  # learned over the whole episode instead
        note = res.get("note", "")
        novel = res.get("novel")
        first = c.get("done", 0) == 0
        self.learner.update(key, eff, novel=novel, note=note, tick=world.tick,
                            weight=1.0 if first else 0.15)
        felt = effect_words(eff)
        last = c.get("done", 0) + 1 >= c.get("repeat", 1) or c.get("stop")
        if not (first or novel or felt or last):
            return
        if not first and not novel and not felt:
            self.remember(sim, "action", f"I kept at it ({c['done'] + 1} times). {note}", 0.0,
                          salience=0.08, tags=[key.split("|")[1].split(">")[-1]])
            return
        valence = -sum(eff.get(ch, 0) for ch in CHANNELS) * 3 + (0.3 if novel else 0)
        text = f"I tried to {c['desc']}. {note}"
        if felt:
            text += " Afterwards " + ", ".join(felt) + "."
        tags = [key.split("|")[1].split(">")[-1].split("@")[0]] + [ch for ch, v in eff.items() if abs(v) > 0.02]
        self.remember(sim, "action", text.strip(), valence, tags=tags)
        for ch, v in eff.items():
            if v < -0.03:
                self.emo.bump("happiness", min(0.15, -v))
            if ch == "pain" and v > 0.05:
                self.emo.bump("fear", v * 0.6)
        if novel:
            self.emo.bump("curiosity", 0.05)
            self.emo.bump("happiness", 0.03)
        sim.observe_action(self, c, eff, note, novel)

    def _apply(self, sim, c):
        world = sim.world
        act = c["act"]
        b = self.body
        h = world.things.get(c.get("held")) if c.get("held") else None
        h2 = world.things.get(c.get("held2")) if c.get("held2") else None
        t = c.get("target")
        tgt = None
        tile_xy = None
        agent_t = None
        if t is not None and "target" in t:
            if t["target"][0] == "thing":
                tgt = world.things.get(t["target"][1])
                if tgt is None:
                    return None
            elif t["target"][0] == "tile":
                tile_xy = (t["target"][1], t["target"][2])
            elif t["target"][0] == "agent":
                agent_t = self.other(sim)
        res = {"note": ""}
        r = world.rng

        def free_hand():
            return len(self.held) < 2

        def take(th):
            if th["held_by"] is None:
                world.grid[(th["x"], th["y"])].discard(th["id"])
            th["held_by"] = self.aid
            th["x"], th["y"] = self.x, self.y
            th["p"].pop("placed", None)
            self.held.append(th["id"])

        def make_in_hand(kind, **kw):
            th = world.add_item(kind, self.x, self.y, **kw)
            if free_hand():
                take(th)
                return th, True
            return th, False

        if act == "grab":
            if tile_xy:
                if world.tile(*tile_xy) in W.WATER:
                    res["note"] = "The cold wetness slipped through my fingers."
                else:
                    gi = world.idx(*tile_xy)
                    if world.grass[gi] > 0.3 and free_hand():
                        world.grass[gi] -= 0.15
                        dry = clamp(world.dryness * r.uniform(0.7, 1.05) if world.season in ("summer", "autumn")
                                    else world.dryness * 0.6)
                        th, _ = make_in_hand("grass_tuft", dryness=dry)
                        res["note"] = "A handful of thin blades came away in my hand."
                        res["novel"] = "blades"
                    else:
                        res["note"] = "Nothing came away."
            elif agent_t:
                agent_t.felt_touch(sim, self, rough=True)
                res["note"] = "I gripped the other being."
            elif tgt:
                k, p = tgt["kind"], tgt["p"]
                if p.get("item") or (k == "carcass" and p["mass"] <= 8):
                    if world.fire_at(tgt["x"], tgt["y"]):
                        b.hurt(0.3, 0.05)
                        res["note"] = "A searing bite of heat struck my hand."
                    if free_hand():
                        take(tgt)
                        res["note"] += " Now I hold it."
                    else:
                        res["note"] += " My hands are full."
                elif k in ("bush_red", "bush_purple"):
                    if p["berries"] > 0 and free_hand():
                        p["berries"] -= 1
                        make_in_hand("berry_red" if k == "bush_red" else "berry_purple")
                        res["note"] = "A small sphere came away in my hand."
                        res["novel"] = "sphere"
                    else:
                        res["note"] = "Leaves rustled; nothing came away."
                elif k == "tree":
                    if p.get("fruit", 0) > 0 and r.random() < 0.5 and free_hand():
                        p["fruit"] -= 1
                        make_in_hand("fruit")
                        res["note"] = "I shook it and an orb came loose into my hand."
                        res["novel"] = "orb"
                    elif p.get("branches", 0) > 0 and r.random() < 0.3:
                        p["branches"] -= 1
                        world.add_item("branch", self.x, self.y, dryness=p.get("dryness", 0.4),
                                       length=r.uniform(0.6, 1.8))
                        res["note"] = "I pulled and a long piece snapped off and fell."
                        res["novel"] = "branch"
                    else:
                        res["note"] = "I shook it; it barely moved."
                elif k == "fire":
                    b.hurt(0.45, 0.08)
                    res["note"] = "Searing heat bit into my hand and I snatched it back."
                elif p.get("animal"):
                    if k == "wolf":
                        b.hurt(0.35, 0.12)
                        res["note"] = "It snapped at me, teeth tearing my skin."
                        p["cd"] = 4
                    elif r.random() < {"rabbit": 0.06, "fish": 0.07, "deer": 0.0}.get(k, 0):
                        world._die(tgt, "caught")
                        res["note"] = "I seized it; it struggled, then went limp."
                        res["novel"] = "catch"
                        for th in world.at(tgt["x"], tgt["y"]):
                            if th["kind"] in ("carcass", "fish") and free_hand() and th["p"].get("mass", 1) <= 8:
                                take(th)
                                break
                    else:
                        res["note"] = "It slipped away from my grasp."
                        if k == "deer" and r.random() < 0.2:
                            b.hurt(0.25, 0.08)
                            res["note"] = "It lashed out and struck me as it fled."
                else:
                    res["note"] = "It is too heavy to move."
        elif act == "mouth":
            food = h if (h and not t) else tgt
            if tile_xy:
                if world.tile(*tile_xy) in W.WATER:
                    b.thirst = clamp(b.thirst - 0.3)
                    b.temp -= 0.05 if b.temp > 37.2 else 0
                    res["note"] = "Cold wetness filled my mouth and I swallowed."
                else:
                    gi = world.idx(*tile_xy)
                    world.grass[gi] = max(0, world.grass[gi] - 0.05)
                    b.hunger = clamp(b.hunger - 0.008)
                    res["note"] = "I chewed the blades; tough and faintly sweet."
            elif agent_t:
                agent_t.felt_touch(sim, self, rough=False)
                res["note"] = "I pressed my mouth to the other being."
            elif food is not None:
                k, p = food["kind"], food["p"]
                if k in ("bush_red", "bush_purple"):
                    if p["berries"] > 0:
                        p["berries"] -= 1
                        tmp = W.ITEMS["berry_red" if k == "bush_red" else "berry_purple"]
                        self._ingest(sim, c["key"], tmp)
                        res["note"] = "I bit a sphere straight from the tangle; juice burst in my mouth."
                    else:
                        res["note"] = "Bitter leaves."
                elif k == "carcass":
                    if p["meat"] > 0:
                        p["meat"] -= 0.25
                        self._ingest(sim, c["key"], dict(nutrition=0.1, pathogen=0.5 + p.get("rot", 0)))
                        res["note"] = "I tore at it with my teeth; warm, raw, and strong-tasting."
                elif k == "fire":
                    b.hurt(0.6, 0.12)
                    res["note"] = "Agonising heat seared my mouth."
                elif p.get("animal") or k in ("tree", "boulder"):
                    res["note"] = "Hard, unyielding; nothing came of it."
                elif "nutrition" in p and p.get("material") in ("plant", "fungus", "flesh"):
                    if p.get("heat", 0) > 1.2 or world.fire_at(food["x"], food["y"]):
                        b.hurt(0.2, 0.02)
                    self._ingest(sim, c["key"], p)
                    cooked = p.get("cooked", 0)
                    taste = "warm and rich" if 0.6 < cooked <= 2 else "bitter and charred" if cooked > 2 else \
                        "foul" if p.get("spoil", 0) > 0.8 else "soft"
                    res["note"] = f"I chewed and swallowed it; it was {taste}."
                    self._destroy(sim, food)
                elif p.get("sharpness", 0) > 0.5:
                    b.hurt(0.2, 0.04)
                    res["note"] = "Its edge cut my mouth."
                elif p.get("hardness", 0) > 0.6:
                    b.hurt(0.08)
                    res["note"] = "It was hard against my teeth and hurt."
                else:
                    res["note"] = "I chewed it; it gave nothing."
        elif act == "strike":
            tool = h
            other_obj = h2 if h2 else tgt
            if agent_t:
                force = self._force(tool)
                agent_t.felt_strike(sim, self, force)
                res["note"] = "I struck the other being."
                self.emo.bump("anger", -0.1)
            elif other_obj is not None:
                res.update(self._strike(sim, tool, other_obj))
        elif act == "rub":
            other_obj = h2 if h2 else tgt
            if h is None or other_obj is None:
                return None
            gain = world.friction(self.x, self.y, h, other_obj)
            b.fatigue = clamp(b.fatigue + 0.004)
            heat = other_obj["p"].get("heat", 0)
            from .perception import heat_word
            hw = heat_word(heat)
            fire_now = world.fire_at(self.x, self.y)
            if fire_now and any(e["kind"] == "friction_ignition" for e in world.events):
                res["note"] = "A thread of smoke, then a sudden bright flicker leapt up, crackling and hot!"
                res["novel"] = "flicker"
                c["stop"] = True
                self.first_time(sim, "fire_by_friction", f"Subject {self.aid} produced fire by friction.")
            elif hw:
                res["note"] = f"Where they rubbed, it grew {hw}."
                if heat > 0.3:
                    res["novel"] = "heat"
            else:
                res["note"] = "My arms grew tired; nothing seemed to change."
                if gain < 0.002 and c["done"] > 5:
                    c["stop"] = True
        elif act == "touch":
            if agent_t:
                agent_t.felt_touch(sim, self, rough=False)
                res["note"] = "I touched the other being; it was warm."
            elif tile_xy:
                ttype = world.tile(*tile_xy) if world.inside(*tile_xy) else None
                if ttype in W.WATER:
                    if b.temp > 37.4:
                        b.temp -= 0.1
                    res["note"] = "It was cold and wet and yielded around my hand."
                else:
                    res["note"] = "Nothing."
            elif tgt:
                k, p = tgt["kind"], tgt["p"]
                if k == "fire":
                    b.hurt(0.4, 0.06)
                    res["note"] = "Searing heat! I snatched my hand back."
                elif k == "wolf":
                    b.hurt(0.3, 0.1)
                    res["note"] = "It bit me."
                elif p.get("animal"):
                    res["note"] = "It flinched away."
                else:
                    hw = heat_word_of(p)
                    texture = "sharp" if p.get("sharpness", 0) > 0.5 else "hard" if p.get("hardness", 0) > 0.6 \
                        else "soft" if p.get("pliable", 0) > 0.5 else "rough"
                    res["note"] = f"It felt {texture}{', ' + hw if hw else ''}."
                    if p.get("sharpness", 0) > 0.5:
                        b.hurt(0.05)
        elif act == "set_down":
            if h is None:
                return None
            self._release(world, h)
            h["p"]["placed"] = True
            dest = (self.x, self.y)
            if t is not None and "target" in t and t["target"][0] == "thing":
                f = world.things.get(t["target"][1])
                if f:
                    dest = (f["x"], f["y"])
                    b.hurt(0.1)
            world.move_thing(h, *dest)
            res["note"] = "I set it down."
            if h["p"].get("burning"):
                fl = [x for x in world.at(*dest) if x["p"].get("flammability") and x is not h]
                if fl or world.tile(*dest) in (W.GRASS, W.FOREST):
                    world.ignite(dest[0], dest[1], 40, "carried")
                    res["note"] = "I set the burning thing down, and the brightness spread to what lay there."
                    res["novel"] = "flicker"
                    self.first_time(sim, "fire_transfer", f"Subject {self.aid} spread fire with a carried flame.")
            if world.fire_at(*dest):
                res["note"] += " It lay in the crackling brightness."
                if h["p"].get("flammability", 0) > 0.3:
                    h["p"]["burning"] = 0
        elif act == "drape":
            if h is None:
                return None
            self._release(world, h)
            world.grid[(h["x"], h["y"])].discard(h["id"])
            if self.worn:
                old = world.things.get(self.worn)
                if old:
                    old["held_by"] = None
                    world.move_thing(old, self.x, self.y)
                    world.grid[(self.x, self.y)].add(old["id"])
            h["held_by"] = self.aid + ":worn"
            self.worn = h["id"]
            ins = h["p"].get("insulation", h["p"].get("pliable", 0) * 0.12)
            b.insulation = ins
            res["note"] = "I draped it over myself." + (" It holds my warmth." if ins > 0.3 else "")
            res["novel"] = "drape" if ins > 0.3 else None
        elif act == "combine":
            if h is None or h2 is None:
                return None
            binder = None
            for cand in world.at(self.x, self.y):
                if cand["p"].get("pliable", 0) > 0.5 and cand["held_by"] is None:
                    binder = cand
                    break
            if binder is None and max(h["p"].get("pliable", 0), h2["p"].get("pliable", 0)) <= 0.5:
                res["note"] = "I pressed them together, but they fell apart again."
            else:
                if binder:
                    world.remove(binder["id"])
                pa, pb = h["p"], h2["p"]
                parts, pdesc = [], []
                for th in (h, h2):  # flatten: a joined thing is described by its base parts
                    if th["kind"] == "composite":
                        parts += th["p"]["parts"]
                        pdesc += th["p"]["part_desc"]
                    else:
                        sg, ds = describe_thing(th)
                        parts.append(sg.split("/")[0])
                        pdesc.append(ds.split(",")[0])
                props = dict(
                    item=True, material="composite", parts=sorted(set(parts)), part_desc=sorted(set(pdesc)),
                    mass=pa.get("mass", 0) + pb.get("mass", 0),
                    hardness=max(pa.get("hardness", 0), pb.get("hardness", 0)),
                    sharpness=max(pa.get("sharpness", 0), pb.get("sharpness", 0)),
                    length=pa.get("length", 0) + pb.get("length", 0),
                    flammability=min(pa.get("flammability", 0), pb.get("flammability", 0)),
                    dryness=min(pa.get("dryness", 0.5), pb.get("dryness", 0.5)))
                for th in (h, h2):
                    self._release(world, th)
                    world.remove(th["id"])
                comp = world.add("composite", self.x, self.y, **props)
                world.grid[(self.x, self.y)].discard(comp["id"])
                comp["held_by"] = self.aid
                self.held.append(comp["id"])
                res["note"] = "Bound with the pliable blades, the two became one joined thing."
                res["novel"] = "composite"
                self.first_time(sim, "composite", f"Subject {self.aid} bound two objects into one.")
        elif act == "give":
            o = agent_t
            if h is None or o is None or len(o.held) >= 2 or not o.body.alive:
                res["note"] = "The other being did not take it."
            else:
                self._release(world, h)
                h["held_by"] = o.aid
                o.held.append(h["id"])
                o.received_gift(sim, self, h)
                res["note"] = "The other being took it from me."
                self.first_time(sim, "gift", f"Subject {self.aid} gave an object to the other subject.")
        elif act == "enter":
            if tile_xy and not world.inside(*tile_xy):
                res["note"] = "An invisible nothing stopped me. I cannot go further; everything simply ends."
                res["novel"] = "edge"
                self.emo.bump("curiosity", 0.1)
                self.emo.bump("fear", 0.05)
                self.first_time(sim, "edge", f"Subject {self.aid} reached the edge of the world.")
            elif tile_xy:
                tt = world.tile(*tile_xy)
                res["note"] = {"R": "Cold moving wetness pulled at my legs.",
                               "S": "Cold still wetness rose around my legs.",
                               "D": "I sank into deep cold wetness and had to thrash to stay up.",
                               "c": "Hard grey walls closed in around me; the wind fell silent."}.get(tt, "I stepped in.")
        elif act == "rest":
            self._rest_tick(sim, c)
        elif act == "sleep":
            b.asleep = True
            self.sleep_start = world.tick
            self.sleep_disc = self.disc()
            self.sleep_key = c["key"]
            res["note"] = "I lay down and closed my eyes."
            self.action_label = "sleeping"
            self.remember(sim, "action", "I lay down and closed my eyes; the world went away.", 0.0)
            return None
        elif act == "call":
            o = self.other(sim)
            res["note"] = "I cried out; the sound rang around me."
            if o and o.body.alive and max(abs(o.x - self.x), abs(o.y - self.y)) <= 18:
                o.heard_sound(sim, self, None)
        return res

    def _rest_tick(self, sim, c):
        b = self.body
        if c["done"] == 0:
            c["disc0"] = self.disc()
        b.fatigue = clamp(b.fatigue - 1 / 900)
        self.action_label = "sitting still"
        if c["done"] + 1 >= c["repeat"] or self.salient_flag:
            d0, d1 = c["disc0"], self.disc()
            eff = {ch: round(d1[ch] - d0[ch], 4) for ch in ("fatigue", "cold", "heat", "wet", "loneliness", "pain")
                   if abs(d1[ch] - d0[ch]) > 1e-3}
            self.learner.update(c["key"], eff, tick=sim.world.tick)
            felt = effect_words(eff)
            where = c["key"].split(":", 1)[1]
            self.remember(sim, "action", f"I sat still for a while ({where.replace('-', ' ')} nearby)."
                          + (" Afterwards " + ", ".join(felt) + "." if felt else ""),
                          -sum(eff.values()) * 2, tags=[where] + list(eff))
            c["stop"] = True

    def _sleep_tick(self, sim, c=None):
        b = self.body
        world = sim.world
        self.action_label = "sleeping"
        wake = b.fatigue < 0.06 or b.acute_pain > 0.3 or (b.temp < 35.6 and world.rng.random() < 0.02) \
            or (b.thirst > 0.9 and world.rng.random() < 0.01) or (b.hunger > 0.95 and world.rng.random() < 0.01)
        if world.tick - (self.sleep_start or world.tick) > 1200:
            wake = True
        if not wake:
            return
        b.asleep = False
        if self.sleep_disc:
            d1 = self.disc()
            eff = {ch: round(d1[ch] - self.sleep_disc[ch], 4) for ch in ("fatigue", "cold", "heat", "wet", "pain")
                   if abs(d1[ch] - self.sleep_disc[ch]) > 1e-3}
            key = getattr(self, "sleep_key", "sleep|near:open")
            self.learner.update(key, eff, tick=world.tick)
            felt = effect_words(eff)
            self.remember(sim, "action", "I opened my eyes again after the stillness."
                          + (" " + ", ".join(felt).capitalize() + "." if felt else ""),
                          -sum(eff.values()), tags=["sleep"] + list(eff))
            sim.mem.consolidate(self.aid, self.sleep_start - DAY_TICKS)
        self.sleep_disc = None
        self.intent = None
        if world.day != self.last_reflect_day:
            self.last_reflect_day = world.day
            sim.request_thought(self, "reflect")

    def _force(self, tool):
        if tool is None:
            return 0.25
        p = tool["p"]
        return p.get("mass", 0.5) * 0.4 * (0.3 + p.get("hardness", 0.3)) * (1 + p.get("length", 0) * 0.6)

    def _strike(self, sim, tool, obj):
        world = sim.world
        b = self.body
        r = world.rng
        k, p = obj["kind"], obj["p"]
        force = self._force(tool)
        sharp = tool["p"].get("sharpness", 0) if tool else 0
        out = {"note": ""}
        if tool is None and p.get("hardness", 0.3) > 0.5:
            b.hurt(0.12)
            out["note"] = "My hand throbbed from the impact."
            return out
        if p.get("animal"):
            dmg = force * (0.5 + 2.5 * sharp)
            if r.random() < (0.8 if k != "rabbit" else 0.35):
                killed = world.damage_animal(obj, dmg, by=self.aid)
                out["note"] = "It fell still." if killed else "It cried out and recoiled."
                if killed:
                    out["novel"] = "kill"
                    self.first_time(sim, "first_kill", f"Subject {self.aid} killed a {k}.")
                if k == "wolf" and not killed:
                    obj["p"]["cd"] = 6
                    if r.random() < 0.55:
                        b.hurt(0.35, 0.12)
                        out["note"] += " It whirled and tore at me with its teeth."
                elif k == "deer" and not killed and r.random() < 0.25:
                    b.hurt(0.25, 0.08)
                    out["note"] += " It kicked out and struck me."
            else:
                out["note"] = "I missed; it darted away."
            return out
        # fracture: a brittle thing struck by (or against) something hard
        hard_t = tool["p"].get("hardness", 0) if tool else 0.1
        brittle = None
        if p.get("brittle") and hard_t >= 0.8:
            brittle = obj
        elif tool and tool["p"].get("brittle") and p.get("hardness", 0) >= 0.8:
            brittle = tool
        if brittle is not None and r.random() < 0.45:
            world.add_item("flake", self.x, self.y)
            brittle["p"]["cores"] = brittle["p"].get("cores", 4) - 1
            out["note"] = "With a sharp crack, a thin glassy piece split away."
            out["novel"] = "flake"
            self.first_time(sim, "knapping", f"Subject {self.aid} fractured a stone into a sharp flake.")
            if brittle["p"]["cores"] <= 0:
                self._destroy(sim, brittle)
                out["note"] += " The rest crumbled."
        if (brittle is not None or (tool and tool["kind"] == "flint")) and hard_t >= 0.85 and \
                p.get("hardness", 0) >= 0.85 and r.random() < 0.18:
            out["note"] += " Bright sparks leapt from the blow."
            out["novel"] = out.get("novel") or "spark"
            for th in world.at(self.x, self.y):
                tp = th["p"]
                if tp.get("flammability", 0) > 0.9 and tp.get("dryness", 0) > 0.75 and th["held_by"] is None:
                    if r.random() < 0.35:
                        world.ignite(self.x, self.y, 30 + 100 * tp["flammability"], "spark")
                        out["note"] += " The dry blades caught: a bright flicker sprang up!"
                        out["novel"] = "flicker"
                        self.first_time(sim, "fire_by_spark", f"Subject {self.aid} made fire from sparks.")
                        break
        if k == "tree" and p.get("alive"):
            chance = 0.35 if sharp > 0.5 and force > 0.2 else 0.06
            if p.get("branches", 0) > 0 and r.random() < chance:
                p["branches"] -= 1
                world.add_item("branch", self.x, self.y, dryness=p.get("dryness", 0.4), length=r.uniform(0.6, 1.6))
                out["note"] += " A long piece split off and fell."
                out["novel"] = out.get("novel") or "branch"
            elif p.get("fruit", 0) > 0 and r.random() < 0.3:
                p["fruit"] -= 1
                world.add_item("fruit", self.x, self.y)
                out["note"] += " An orb dropped to the ground."
                out["novel"] = out.get("novel") or "orb"
        elif k == "carcass":
            if sharp > 0.5 and p["meat"] >= 1:
                p["meat"] -= 1
                world.add_item("meat", self.x, self.y)
                out["note"] += " The edge parted it; a soft red mass came free."
                out["novel"] = "meat"
                self.first_time(sim, "butchery", f"Subject {self.aid} cut flesh from a carcass with an edge.")
                if p.get("hide") and r.random() < 0.4:
                    p["hide"] = 0
                    world.add_item("hide", self.x, self.y)
            elif r.random() < 0.1:
                world.add_item("bone", self.x, self.y)
                out["note"] += " Something hard and pale broke loose."
                out["novel"] = "bone"
        elif k == "fire":
            p["fuel"] -= 20
            out["note"] += " Glowing bits scattered."
            if tool and tool["p"].get("flammability", 0) > 0.3 and tool["p"].get("dryness", 0) > 0.4:
                tool["p"]["burning"] = 80
                out["note"] += " The end of what I held caught and now burns."
                out["novel"] = "torch"
                self.first_time(sim, "torch", f"Subject {self.aid} carried away a burning object.")
        if not out["note"]:
            out["note"] = "A dull impact; nothing changed."
        return out

    def _ingest(self, sim, key, p):
        b = self.body
        cooked = p.get("cooked", 0)
        bonus = 1.3 if 0.6 < cooked <= 2 else 1.0
        b.hunger = clamp(b.hunger - p.get("nutrition", 0) * bonus)
        b.thirst = clamp(b.thirst - p.get("hydration", 0))
        b.toxin += p.get("toxicity", 0)
        b.pathogen += p.get("pathogen", 0) * (0.3 + p.get("spoil", 0))
        self.ingested.append([sim.world.tick, key])
        if p.get("toxicity", 0) > 0.2:
            b.sickness = clamp(b.sickness + 0.05)  # bitter, immediate nausea is perceptible

    def _release(self, world, th):
        if th["id"] in self.held:
            self.held.remove(th["id"])
        th["held_by"] = None
        th["x"], th["y"] = self.x, self.y
        world.grid[(self.x, self.y)].add(th["id"])

    def _destroy(self, sim, th):
        if th["id"] in self.held:
            self.held.remove(th["id"])
            sim.world.things.pop(th["id"], None)
        else:
            sim.world.remove(th["id"])

    def _burning_held(self, sim):
        world = sim.world
        for tid in list(self.held):
            th = world.things.get(tid)
            if not th or "burning" not in th["p"]:
                continue
            th["p"]["burning"] -= 1 + (5 if world.exposed_wetness(self.x, self.y) > 0.2 else 0)
            if th["p"]["burning"] <= 0:
                self.held.remove(tid)
                world.things.pop(tid, None)
                self.remember(sim, "event", "The burning thing I carried went dark and crumbled.", -0.1)

    # ------------------------------------------------------- social input
    def felt_touch(self, sim, by, rough):
        self.emo.bump("loneliness", -0.15)
        if self.emo.trust_other > 0.3:
            self.emo.bump("happiness", 0.05)
            self.emo.attachment = clamp(self.emo.attachment + 0.01)
        else:
            self.emo.bump("fear", 0.05)
        if self.body.asleep and sim.world.rng.random() < 0.5:
            self.body.asleep = False
        self.remember(sim, "social", "The other being " + ("gripped me." if rough else "touched me gently."),
                      0.2 if not rough else -0.05, tags=["other-being"])
        sim.observe_social(by, self, "touch")

    def felt_strike(self, sim, by, force):
        self.body.hurt(0.15 + force * 0.4, 0.04 + force * 0.1)
        self.body.asleep = False
        self.emo.bump("anger", 0.25)
        self.emo.bump("fear", 0.15)
        self.emo.trust_other = clamp(self.emo.trust_other - 0.15)
        self.learner.update("touch|other-being", {"pain": 0.1}, weight=0.3, tick=sim.world.tick)
        self.remember(sim, "social", "The other being struck me! Pain flared.", -0.8, tags=["other-being", "pain"])
        sim.history("violence", f"Subject {by.aid} struck Subject {self.aid}.", by.aid)
        self.salient_flag = True

    def received_gift(self, sim, by, th):
        sig, desc = describe_thing(th)
        self.emo.trust_other = clamp(self.emo.trust_other + 0.06)
        self.emo.attachment = clamp(self.emo.attachment + 0.03)
        self.emo.bump("happiness", 0.08)
        self.remember(sim, "social", f"The other being gave me {self.name_of(sig, desc)}.", 0.5,
                      tags=["other-being", sig])

    def heard_sound(self, sim, by, words):
        if words:
            self.heard.append({"tick": sim.world.tick, "words": words})
            self.remember(sim, "heard", f'The other being made sounds: "{words}"', 0.1,
                          salience=0.4, tags=["other-being", "speech"])
        else:
            self.remember(sim, "heard", "The other being cried out loudly somewhere.", 0.0, tags=["other-being"])
            if self.body.asleep and sim.world.rng.random() < 0.6:
                self.body.asleep = False
        self.salient_flag = True

    # ---------------------------------------------------------- persistence
    def to_dict(self):
        d = {k: v for k, v in self.__dict__.items()
             if k not in ("body", "emo", "learner", "stm", "percepts", "candidates", "visited", "think_pending")}
        d["body"] = self.body.to_dict()
        d["emo"] = self.emo.to_dict()
        d["learner"] = self.learner.to_dict()
        d["stm"] = list(self.stm)
        d["visited"] = [list(v) for v in self.visited]
        d["introduced"] = sorted(self.introduced)
        return d

    @classmethod
    def from_dict(cls, d):
        a = cls(d["aid"], d["x"], d["y"])
        for k, v in d.items():
            if k in ("body", "emo", "learner", "stm", "visited"):
                continue
            setattr(a, k, v)
        a.body = Body.from_dict(d["body"])
        a.emo = Emotions.from_dict(d["emo"])
        a.learner = Learner.from_dict(d["learner"])
        a.stm = deque(d["stm"], maxlen=14)
        a.visited = {tuple(v) for v in d["visited"]}
        a.introduced = set(d.get("introduced", []))
        a.think_pending = False
        return a


DAY_TICKS = W.DAY


def sim_thing(world, tid):
    return world.things.get(tid)


def heat_word_of(p):
    from .perception import heat_word
    return heat_word(p.get("heat", 0))
