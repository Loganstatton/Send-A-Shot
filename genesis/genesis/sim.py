"""The simulation: one world, one inhabitant, a clock you control.

Fidelity levels (always shown in the interface):
  high        - every decision is made by the model; world steps of up to 10 min.
  accelerated - the model decides when a plan runs out or something salient happens;
                queued plan steps and bodily habits run without it; reflection
                and consolidation happen less often.
  historical  - for long jumps: the model sets intentions and a daily routine
                for each period (a week, a month or a season), reflects and
                consolidates once per period; every action in between is
                executed through the same physics and recorded.

Nothing is ever written into history that the simulation did not process.
"""
from __future__ import annotations

from . import vision as _vision

import collections
import hashlib
import threading
import time

from . import actions as A
from . import companion
from .llm import LLMError
from .memory import Memory
from .mind import Being, Mind
from .perception import perceive, view_radius
from .store import Store, now_iso
from .world import MIN_PER_DAY, MIN_PER_YEAR, WATER, World, fmt_time, clock, season_of

LOGGED_KINDS = {"thought", "reflection", "chapter", "voice_reply", "being_speaks", "creator_message", "discovery", "creation",
                "construction", "goal", "named_self", "environment", "collapse", "intervention", "jump", "error", "belief"}


class Simulation:
    def __init__(self, store: Store, llm, seed=None, settings=None):
        self.store = store
        self.llm = llm
        self.settings = settings or {}
        self.lock = threading.RLock()
        self._incoming = collections.deque()  # creator messages that arrived while the mind was busy
        self._view_cache = {}
        self.listeners = []
        self.feed: list[dict] = []          # recent cognition / activity for the live panel
        self.speed = 0.0                    # sim seconds per real second; 0 = paused
        self.fidelity = "high"
        self.status = "idle"
        self.error = ""
        self.job = None                     # running time jump
        self._routine, self._routine_passes = [], {}
        if store.has_world():
            self._load()
        else:
            self.world = World(seed)
            self.being = Being(self.world)
            self.meta = {"name": store.slot, "created": now_iso(), "seed": self.world.seed, "real_seconds_run": 0.0,
                         "sim_minutes_by_fidelity": {"high": 0, "accelerated": 0, "historical": 0}}
            self.memory = Memory(store.db, embedder=llm.embed if llm else None)
            self.store.timeline_add(self.world.minute, "environment", "The world begins. The inhabitant comes into existence.")
            self.save()
        self.mind = Mind(self.being, self.memory, llm, log=self._log)
        self._last_save = time.time()

    # ------------------------------------------------------------ persistence
    def _load(self):
        self.world = World.from_dict(self.store.get("world"))
        self.being = Being.from_dict(self.store.get("being"))
        self.meta = self.store.get("meta", {})
        self.memory = Memory(self.store.db, embedder=self.llm.embed if self.llm else None)
        self.memory.working = self.store.get("working", [])
        self.feed = self.store.get("feed", [])          # the live panel survives a restart
        self._seq = self.feed[-1]["seq"] if self.feed else 0

    def save(self, backup=False):
        with self.lock:
            self.store.db.execute("BEGIN")
            try:
                self.store.put("world", self.world.to_dict())
                self.store.put("being", self.being.to_dict())
                self.store.put("working", self.memory.working)
                self.store.put("feed", self.feed[-300:])
                self.meta["sim_time"] = fmt_time(self.world.minute)
                self.meta["self_name"] = self.memory.self_model().get("name")
                self.store.put("meta", self.meta)
                self.store.db.execute("COMMIT")
            except Exception:
                self.store.db.execute("ROLLBACK")
                raise
            if backup:
                self.store.backup()
            self._last_save = time.time()

    # ------------------------------------------------------------ logging
    def _log(self, kind, t, text, **data):
        self._seq = getattr(self, "_seq", 0) + 1
        item = {"seq": self._seq, "t": t, "time": fmt_time(t), "kind": kind, "text": text, **data}
        self.feed.append(item); del self.feed[:-300]
        if kind in LOGGED_KINDS:
            self.store.timeline_add(t, kind, text, data)
        for fn in list(self.listeners):
            try: fn(item)
            except Exception: pass

    # ------------------------------------------------------------ the loop
    def advance(self, minutes: int, fidelity: str | None = None, should_stop=None):
        """Advance simulated time by `minutes`, running the mind whenever it is free.
        Blocks while the model is thinking; that is the honest cost of cognition."""
        fid = fidelity or self.fidelity
        end = self.world.minute + int(minutes)
        while self.world.minute < end:
            if should_stop and should_stop():
                break
            with self.lock:
                b, w = self.being, self.world
                if self._handle_body_and_inbox(fid):
                    continue
                if b.interrupts and b.busy_until > w.minute and not b.body.unconscious(w.minute):
                    b.busy_until = w.minute  # something happened: break off resting, waiting or sleeping and take notice
                if b.busy_until <= w.minute and not b.body.unconscious(w.minute):
                    b.body.sleep_at = 0      # no longer lying down to sleep
                    if b.body.asleep:
                        self._woke(fid)
                    try:
                        self._cognition(fid)
                        self.error = ""
                    except LLMError as e:
                        self.error = str(e)
                        self._log("error", w.minute, f"The mind could not think: {e}")
                        self.speed = 0.0
                        raise
                target = min(end, max(b.busy_until, w.minute + 1))
                if b.body.unconscious(w.minute):
                    target = min(end, b.body.unconscious_until)
                step = min(target - w.minute, 60 if fid != "high" else 10)
                self._world_step(max(1, step), fid)
        if time.time() - self._last_save > 30:
            self.save()

    def _world_step(self, minutes, fid):
        w, b = self.world, self.being
        active = b.busy_until > w.minute and b.current not in ("rest", "wait", "sleep", "unwind")
        w.step(minutes)
        for txt in companion.tick(w, b, minutes):
            if not b.body.asleep and not b.body.sleep_at and not b.body.unconscious(w.minute):
                b.interrupts.append(txt)
            self._log("companion", w.minute, txt)
        self.meta.setdefault("sim_minutes_by_fidelity", {}).setdefault(fid, 0)
        self.meta["sim_minutes_by_fidelity"][fid] += minutes
        worn = w.objects.get(b.worn)
        worn_warmth = {"hide": 0.8, "leaf": 0.2, "dry_grass": 0.3, "fiber": 0.3}.get(worn.get("material"), 0.1) if worn else 0
        b.body.tick(minutes, w, b.x, b.y, worn_warmth, active, b.emotions.v.get("fear", 0.0))
        bd = b.body
        if bd.asleep and not bd.unconscious(w.minute) and b.busy_until > w.minute:
            if bd.energy >= 0.99 and bd.slept_minutes >= 60 and (w.daylight() > 0.2 or bd.slept_minutes >= 10 * 60):
                b.busy_until = w.minute                      # rested and it is day (or a very long sleep): it wakes by itself
            elif bd.sleep_q < 0.5 and b.rng.random() < (0.5 - bd.sleep_q) * 0.8 * minutes / 60:
                b.busy_until = w.minute; bd.woke_early = True  # sleep too poor to hold: it wakes in the night
        h = minutes / 60
        b.emotions.decay(h)
        alone = (w.minute - b.last_voice_t) / 60 if b.last_voice_t is not None else (w.minute - b.born) / 60
        idle = b.current in ("rest", "wait", None)
        b.emotions.appraise_tick(h, b.body.needs(), idle, alone, bool(self.memory.goals(n=1)))
        if companion.comfort(w, b):   # a dog that trusts him, close at hand: he is not entirely alone
            b.emotions.bump("loneliness", -0.03 * h); b.emotions.bump("attachment", 0.01 * h)
        for i in b.held:
            o = w.objects.get(i)
            if o: o["x"], o["y"] = b.x, b.y
        # environmental events the being can perceive interrupt routine activity
        r = view_radius(w, b.x, b.y)
        for ev in w.events:
            if ev["kind"] == "rotted_away" and ev.get("holder") == b.id:
                b.held = [i for i in b.held if i in w.objects]
                if not b.body.unconscious(w.minute): b.interrupts.append(ev["text"])
            if ev["kind"] in ("storm_start", "lightning", "fire_start", "fire_spread", "structure_collapse", "eclipse", "plant_grown", "gravity_return", "fire_out", "fire_burnt_out", "companion_died", "clay_cracked", "structure_worn"):
                if (b.body.asleep or b.body.sleep_at) and not ev.get("loud") and ev["kind"] not in ("fire_spread", "structure_collapse"):
                    continue  # quiet things (a fire dying down, a plant growing) do not wake a sleeper; he finds them when he wakes
                near = ev.get("x") is None or max(abs(ev["x"] - b.x), abs(ev["y"] - b.y)) <= (25 if ev.get("loud") else r)
                if near and not b.body.unconscious(w.minute):
                    b.interrupts.append(ev["text"])
                    if ev.get("loud"): b.emotions.appraise_event("loud", w.minute, text=ev["text"])
                    if ev["kind"] == "structure_collapse" and ev.get("owner") == b.id:
                        b.emotions.appraise_event("own_structure_lost", w.minute)
                    if ev["kind"] == "companion_died":
                        b.emotions.bump("sadness", 0.6, "the dog died", w.minute); b.emotions.bump("loneliness", 0.4)
                        self.memory.add_episode(w.minute, b.x, b.y, "event", "The dog died. It lay still and its sides stopped moving.", importance=0.95)
                        self._log("companion", w.minute, "the dog died")
                    if ev["kind"] == "plant_grown":
                        p = w.objects.get(ev.get("obj"))
                        if p and p.get("planted_by") == b.id:
                            b.emotions.appraise_event("plant_grew_where_planted", w.minute)
                            self._log("discovery", w.minute, "something it planted has grown")
            if ev["kind"] in ("storm_start", "eclipse", "first_snow", "season", "lightning", "fire_spread") :
                self.store.timeline_add(w.minute, "environment", ev["text"], {"x": ev.get("x"), "y": ev.get("y")})
        # daily: forgetting
        if w.minute // MIN_PER_DAY != getattr(self, "_last_fade_day", None):
            self._last_fade_day = w.minute // MIN_PER_DAY
            self.memory.fade(1)

    def _handle_body_and_inbox(self, fid) -> bool:
        b, w, mem = self.being, self.world, self.memory
        while self._incoming:
            self._deliver(self._incoming.popleft())
        # delayed sickness from something eaten
        for s in list(b.pending_sickness):
            if s["at"] <= w.minute:
                b.pending_sickness.remove(s)
                b.body.sickness = min(1.0, b.body.sickness + s["amount"])
                b.body.hurt(s["amount"] * 0.2)
                # conditioned aversion: whatever was eaten in the last hours becomes suspect to its habits
                for m, f in b.foods.items():
                    if f.get("last_t") and w.minute - f["last_t"] < 6 * 60:
                        f["sick"] = f.get("sick", 0) + 1
                txt = "A wave of nausea rises; your gut cramps and you feel sick."
                b.interrupts.append(txt)
                mem.add_episode(w.minute, b.x, b.y, "sensation", "I suddenly felt sick: nausea and cramping.", importance=0.55)
                b.emotions.bump("fear", 0.1, "sickness", w.minute)
        if b.body.unconscious_until and w.minute >= b.body.unconscious_until:
            b.body.wake_from_collapse(); b.body.unconscious_until = 0
            mem.add_episode(w.minute, b.x, b.y, "sensation", f"I woke up. I had lost all awareness; I do not know how long for. It was {_daypart(w)} when I woke.", importance=0.7)
            b.emotions.appraise_event("woke_from_collapse", w.minute)
            b.interrupts.append("You come back to awareness. You had lost consciousness.")
            self._log("collapse", w.minute, "The inhabitant regained consciousness.")
        if b.body.check_collapse(w.minute):
            b.plan = []; b.busy_until = b.body.unconscious_until
            mem.add_episode(w.minute, b.x, b.y, "sensation", "Everything went dark; my body gave out.", importance=0.8)
            b.emotions.appraise_event("collapse", w.minute)
            self._log("collapse", w.minute, "The inhabitant collapsed and lost consciousness.")
            return False
        if b.inbox:
            msg = b.inbox.pop(0)
            dream = b.body.unconscious(w.minute)
            if not dream and b.body.asleep:
                b.body.asleep = False
                mem.note(w.minute, "I was woken by words in my mind.", "voice")
            try:
                reply = self.mind.respond_to_voice(w, msg, fid, dream=dream)
            except LLMError as e:
                b.inbox.insert(0, msg)
                self.error = str(e); self._log("error", w.minute, f"The mind could not think: {e}"); self.speed = 0.0
                raise
            # the reply itself is logged once, by the mind, as voice_reply
            if dream:  # blacked out: the words reached it as a dream, and are remembered on waking
                b.interrupts.append(f"You remember a dream from the darkness: words came to you, \u00ab{msg['text']}\u00bb.")
                b.plan = []
                return False  # it stays unconscious; time goes on
            b.busy_until = w.minute + 2; b.current = None
            return True
        return False

    def _cognition(self, fid):
        b, w, mind = self.being, self.world, self.mind
        # consolidation once a day, during or after sleep
        day = w.minute // MIN_PER_DAY
        if day > b.last_consolidate_day and (b.body.energy > 0.8 or fid == "historical"):
            if fid != "historical" or day - b.last_consolidate_day >= self._period_days():
                mind.consolidate(w, fid)
                b.last_consolidate_day = day
        # reflection when enough has happened
        thresh = {"high": 3.0, "accelerated": 5.0, "historical": 1e9}[fid]
        if b.importance_since_reflect >= thresh or (fid != "historical" and w.minute - b.last_reflect > 3 * MIN_PER_DAY and b.importance_since_reflect > 1):
            mind.reflect(w, fid)
        if b.interrupts:
            for txt in b.interrupts[-4:]:
                self.memory.note(w.minute, txt, "event")
                self.memory.add_episode(w.minute, b.x, b.y, "event", txt, importance=0.45)
            b.interrupts = []
            b.plan = []
            action, source = mind.decide(w, fid), "llm"
        elif fid != "high" and (habit := self._habit()) is not None:
            action, source = habit, "habit"
        elif b.plan:
            action, source = b.plan.pop(0), "plan"
        elif fid != "high" and self._needs_unmet() and w.minute - getattr(b, "last_need_think", -10**9) >= 240:
            b.last_need_think = w.minute  # hungry or thirsty and no habit covers it: think, rather than wait it out
            action, source = mind.decide(w, fid), "llm"
        elif fid == "historical":
            action, source = self._historical_idle(), "habit"
        else:
            action, source = mind.decide(w, fid), "llm"
        res = mind.perform(w, action, source, fid)
        b.current = action.get("action")
        if res.get("ate"):
            b.foods[res["ate"]]["last_t"] = w.minute
        if res.get("gained") and action.get("action") == "take":
            o = w.objects.get(res["gained"])
            if o: b.places.setdefault(f"_food_{o['material']}", {"name": f"_food_{o['material']}", "x": b.x, "y": b.y, "named_at": w.minute, "habit": True})
        if not res["ok"] and source != "llm":
            b.plan = []  # the plan no longer fits reality; think again
        b.busy_until = w.minute + max(1 if fid == "high" else 5, int(res["minutes"]))

    def _woke(self, fid):
        """Waking from sleep: it feels how well it slept and why, and can learn from it."""
        b, w, bd = self.being, self.world, self.being.body
        bd.asleep, bd.sleep_at = False, 0
        mins, early = bd.slept_minutes, getattr(bd, "woke_early", False)
        bd.woke_early = False
        if mins < 45:
            return
        q = bd.slept_quality / mins
        why = " and ".join(bd.sleep_trouble[:2])
        if q >= 0.9:
            txt = "You wake rested. You slept deeply."
        elif q >= 0.6:
            txt = "You wake. Your sleep was fair" + (f", though {why} disturbed it." if why else ".")
        else:
            txt = ("You wake in the night. " if early else "You wake, still heavy-limbed. ") + "Your sleep was broken and poor" + (f": {why} kept waking you." if why else ".")
        fire = any(max(abs(f["x"] - b.x), abs(f["y"] - b.y)) <= 1 for f in w.fires.values())
        if fid == "high":
            b.interrupts.append(txt)
        else:
            self.memory.note(w.minute, txt, "sensation")    # compressed time: remembered, without stopping to think about it
        if q >= 0.95 and (fire or w.shelter_at(b.x, b.y) >= 0.5):
            self.mind._learn_once("Sleeping warm, dry and sheltered" + (", beside a fire," if fire else "") + " gives deep rest", 0.75, w.minute)
        elif q < 0.6 and bd.sleep_trouble:
            self.mind._learn_once(f"{bd.sleep_trouble[0].capitalize()} spoils my sleep", 0.7, w.minute)
        bd.slept_minutes, bd.slept_quality = 0, 0.0

    def _needs_unmet(self):
        n = self.being.body.needs()
        return n["hunger"] > 0.6 or n["thirst"] > 0.6

    def _historical_idle(self):
        """Between routine passes during a historical jump: follow the day's rhythm."""
        b, w = self.being, self.world
        day = w.minute // MIN_PER_DAY
        if self._routine and w.daylight() > 0.3 and self._routine_passes.get(day, 0) < 2:
            self._routine_passes = {day: self._routine_passes.get(day, 0) + 1}
            b.plan = [dict(r) for r in self._routine[1:]]
            return dict(self._routine[0])
        if w.daylight() < 0.1 and b.body.energy <= 0.75:  # the same threshold at which sleep actually comes
            return {"action": "sleep", "args": {"hours": 8}}
        return {"action": "wait", "args": {"hours": 2}}

    # ------------------------------------------------------------ habits (procedural, learned)
    def _period_days(self):
        return getattr(self, "_jump_period_days", 7)

    def _habit(self):
        """Bodily upkeep from what the being has learned works. Used when time is compressed."""
        b, w = self.being, self.world
        n = b.body.needs()
        night = w.daylight() < 0.1
        if n["thirst"] > 0.5 and b.water_seen:
            if any(w.tile(b.x + dx, b.y + dy) in WATER for dx in (-1, 0, 1) for dy in (-1, 0, 1)):
                return {"action": "drink", "args": {}}
            x, y = min(b.water_seen, key=lambda p: abs(p[0] - b.x) + abs(p[1] - b.y))
            b.places["_habit"] = {"name": "_habit", "x": x, "y": y, "habit": True}
            return {"action": "go_to", "args": {"target": "_habit"}}
        if n["hunger"] > 0.5:
            good = {m for m, f in b.foods.items() if f.get("eaten", 0) and f.get("nutrition", 0) > 0.02 and f.get("sick", 0) * 2 < f["eaten"]}
            held = [i for i in b.held if w.objects.get(i, {}).get("material") in good]
            if held:
                return {"action": "eat", "args": {"item": f"o{held[0]}"}}
            near = [o for o in w.near(b.x, b.y, 1) if o.get("material") in good and not o.get("plant")]
            if near:
                return {"action": "eat", "args": {"item": f"o{near[0]['id']}"}}
            yields = {"tree": "fruit", "berry_bush": "berry", "dark_bush": "dark_berry", "reeds": "fiber", "root_plant": "root"}
            plants = [o for o in w.near(b.x, b.y, 1) if o.get("plant") and o.get("stock") and yields.get(o["kind"]) in good]
            if plants:
                return {"action": "take", "args": {"target": f"o{plants[0]['id']}"}}
            for k in [k for k in b.places if k.startswith("_food_")]:
                p = b.places[k]
                if max(abs(p["x"] - b.x), abs(p["y"] - b.y)) <= 1:
                    # standing at a remembered food spot with nothing there: let the habit go and say so
                    del b.places[k]
                    b.interrupts.append(f"You came back to where you found {k[6:].replace('_', ' ')} before, but there is none here any more.")
                    return None
            spots = [p for k, p in b.places.items() if k.startswith("_food_") and k[6:] in good]
            if spots:
                p = min(spots, key=lambda p: abs(p["x"] - b.x) + abs(p["y"] - b.y))
                if (p["x"], p["y"]) != (b.x, b.y) and max(abs(p["x"] - b.x), abs(p["y"] - b.y)) > 1:
                    return {"action": "go_to", "args": {"target": p["name"]}}
        if (n["fatigue"] > 0.6 or (night and b.body.energy < 0.7)) and not b.body.asleep:
            return {"action": "sleep", "args": {"hours": 8}}
        return None

    # ------------------------------------------------------------ creator channels
    def send_message(self, text):
        text = str(text).strip()[:2000]
        if not text:
            return
        msg = {"text": text, "real_time": now_iso()}
        if self.lock.acquire(timeout=0.5):
            try: self._deliver(msg)
            finally: self.lock.release()
        else:
            self._incoming.append(msg)  # the mind is busy thinking; delivered at the next step

    def _deliver(self, msg):
        msg["t"] = self.world.minute
        self.being.inbox.append(msg)
        self._log("creator_message", self.world.minute, msg["text"])

    # ------------------------------------------------------------ time jumps
    def plan_jump(self, minutes, fidelity="auto"):
        if fidelity == "auto":
            fidelity = "high" if minutes <= MIN_PER_DAY else "accelerated" if minutes <= 7 * MIN_PER_DAY else "historical"
        if fidelity == "historical":
            period = 7 if minutes <= 5 * MIN_PER_YEAR else 30 if minutes <= 50 * MIN_PER_YEAR else 120
        else:
            period = None
        return fidelity, period

    def jump(self, minutes, fidelity="auto", progress=None, should_stop=None):
        """Run the simulation forward. Every minute is processed; only the level of cognitive detail changes."""
        fidelity, period = self.plan_jump(minutes, fidelity)
        w, b = self.world, self.being
        start, t0r = w.minute, time.time()
        self._log("jump", start, f"Time jump of {_span(minutes)} started ({fidelity} fidelity" + (f", plans made every {period} days" if period else "") + ").",
                  fidelity=fidelity, minutes=minutes)
        self.store.snapshot(start, f"before jump of {_span(minutes)}", w.to_dict())
        end = start + minutes
        try:
            if fidelity != "historical":
                chunk = 60 if fidelity == "high" else 6 * 60
                while w.minute < end and not (should_stop and should_stop()):
                    self.advance(min(chunk, end - w.minute), fidelity, should_stop)
                    if progress: progress(w.minute - start, minutes, time.time() - t0r, fidelity)
            else:
                self._jump_period_days = period
                while w.minute < end and not (should_stop and should_stop()):
                    days = min(period, max(1, (end - w.minute) // MIN_PER_DAY))
                    self._routine = self.mind.plan_period(w, days, "historical")
                    self._routine_passes = {}
                    pend = min(end, w.minute + days * MIN_PER_DAY)
                    while w.minute < pend and not (should_stop and should_stop()):
                        self.advance(min(6 * 60, pend - w.minute), "historical", should_stop)
                        if progress: progress(w.minute - start, minutes, time.time() - t0r, fidelity)
                    with self.lock:
                        self.mind.consolidate(w, "historical")
                        b.last_consolidate_day = w.minute // MIN_PER_DAY
                        if b.importance_since_reflect > 0.5:
                            self.mind.reflect(w, "historical")
                    if (w.minute - start) // (30 * MIN_PER_DAY) != (w.minute - start - days * MIN_PER_DAY) // (30 * MIN_PER_DAY):
                        self.store.snapshot(w.minute, "during jump", w.to_dict())
                        self.save()
        finally:
            done = w.minute - start
            self._log("jump", w.minute, f"Time jump ended after {_span(done)} of simulated time in {time.time() - t0r:.0f} s real time ({fidelity} fidelity)"
                      + ("" if done >= minutes else " - stopped early") + ".", fidelity=fidelity, minutes=done)
            self.store.snapshot(w.minute, f"after jump of {_span(done)}", w.to_dict())
            self.save(backup=True)

    # ------------------------------------------------------------ views
    def state(self):
        # The UI must not freeze while the model thinks: if the mind holds the lock, show the last state.
        if not self.lock.acquire(timeout=0.3):
            st = dict(self._view_cache.get("state") or {"status": "thinking"})
            # live values that are safe to read without the lock, so a running jump shows its progress
            m = self.world.minute
            st.update(thinking=True, time=fmt_time(m), clock=clock(m), job=self.job, speed=self.speed, llm=self._llm_info())
            if "being" in st:
                bd = self.being.body
                st["being"] = dict(st["being"], x=self.being.x, y=self.being.y, age=fmt_age(m - self.being.born),
                                   asleep=bd.asleep, unconscious=bd.unconscious(m),
                                   wakes_in=max(0, bd.unconscious_until - m) if bd.unconscious(m) else 0,
                                   body={k: round(v, 2) for k, v in dict(bd.__dict__).items() if isinstance(v, float)})
            return st
        try:
            st = self._state(); st["thinking"] = False
            self._view_cache["state"] = st
            return st
        finally:
            self.lock.release()

    def _llm_info(self):
        if not self.llm:
            return None
        d = self.llm.stats.to_dict()
        if hasattr(self.llm, "cost_usd"):
            d.update(est_cost_usd=self.llm.cost_usd(), calls_today=self.llm.calls_today(), max_calls_per_day=self.llm.max_calls_per_day)
        return d

    def _state(self):
        with self.lock:
            w, b, mem = self.world, self.being, self.memory
            sm = mem.self_model()
            perc = perceive(w, b)
            return {
                "meta": self.meta, "clock": clock(w.minute), "time": fmt_time(w.minute), "speed": self.speed, "fidelity": self.fidelity,
                "status": self.status, "error": self.error, "job": self.job,
                "weather": w.weather, "sky": {k: v for k, v in w.sky.items()}, "daylight": w.daylight(),
                "temperature": round(w.temperature(b.x, b.y), 1),
                "being": {
                    "name": sm.get("name"), "age": fmt_age(w.minute - b.born), "x": b.x, "y": b.y,
                    "activity": b.current, "intention": b.intention, "last_thought": b.last_thought,
                    "asleep": b.body.asleep, "lying": bool(b.body.asleep or b.body.sleep_at), "unconscious": b.body.unconscious(w.minute),
                    "wakes_in": max(0, b.body.unconscious_until - w.minute) if b.body.unconscious(w.minute) else 0,
                    "body": {k: round(v, 2) for k, v in b.body.__dict__.items() if isinstance(v, float)},
                    "sensations": b.body.sensations(), "emotions": b.emotions.v, "temperament": b.emotions.temperament,
                    "skills": {k: round(v, 2) for k, v in sorted(b.skills.items(), key=lambda kv: -kv[1])},
                    "held": [w.describe(w.objects[i]) for i in b.held if i in w.objects],
                    "places": [p for k, p in b.places.items() if not p.get("habit")],
                    "stats": b.stats, "voice_heard": b.voice_heard, "perception": perc,
                    "facing": _vision.facing_word(b), "sees": bool(getattr(self.llm, "sees", False)),
                },
                "self_model": sm, "journal": mem.thoughts(3, kind="journal")[::-1], "goals": mem.goals(), "beliefs": mem.beliefs(0.0)[:40],
                "knowledge": mem.knowledge(None, 40), "memory_counts": mem.counts(), "retrieval": mem.retrieval_mode(),
                "llm": self._llm_info(), "model": getattr(self.llm, "model", None),
            }

    def map_data(self):
        if not self.lock.acquire(timeout=0.3):
            m = self._view_cache.get("map")
            return dict(m, being=[self.being.x, self.being.y]) if m else {}
        try:
            self._view_cache["map"] = self._map_data(); return self._view_cache["map"]
        finally:
            self.lock.release()

    def _map_data(self):
        with self.lock:
            w = self.world
            objs = [{"id": o["id"], "k": o["kind"], "x": o["x"], "y": o["y"], "b": bool(o.get("burning")), "s": o.get("stock", 0), "sh": o.get("shelter", 0),
                     **({"n": len(o.get("parts") or []), "st": o.get("stability", 0)} if o["kind"] == "structure" else {}),
                     **({"sz": round(o.get("size", 1), 2)} if o.get("plant") else {}),
                     **({"nm": o.get("name"), "dd": bool(o.get("dead")), "zz": bool(o.get("asleep"))} if o["kind"] == "dog" else {})}
                    for o in w.objects.values() if o["held_by"] is None and (o.get("plant") or o.get("animal") or o.get("burning")
                                                                             or o["kind"] in MAP_KINDS or o["kind"] == "dog")]
            places = [{"name": p["name"], "x": p["x"], "y": p["y"]} for p in self.being.places.values() if not p.get("habit")]
            terrain = ["".join(r) for r in w.terrain]
            elev = [[round(v, 3) for v in r] for r in w.elev]
            tv = hashlib.md5(("".join(terrain) + repr(elev)).encode()).hexdigest()[:12]
            return {"w": w.w, "h": w.h, "terrain": terrain, "elev": elev, "tv": tv, "objects": objs, "being": [self.being.x, self.being.y],
                    "places": places, "season": season_of(w.minute),
                    "view": view_radius(w, self.being.x, self.being.y), "daylight": w.daylight(), "weather": w.weather["kind"], "sky": w.sky.get("color")}


# loose things worth showing on the observer's map: food and the materials for fire, tools and shelter
MAP_KINDS = {"structure", "monolith", "gold_cube", "fruit", "berry", "dark_berry", "root", "meat", "mushroom", "pale_mushroom",
             "branch", "log", "leaves", "dry_grass", "flint", "hide"}


def fmt_age(minutes):
    d = minutes / MIN_PER_DAY
    if d < 1: return f"{minutes // 60} hours"
    if d < 120: return f"{d:.1f} days"
    return f"{d / 120:.2f} years"


def _span(minutes):
    if minutes < 120: return f"{minutes} minutes"
    if minutes < 2 * MIN_PER_DAY: return f"{minutes / 60:.1f} hours"
    if minutes < MIN_PER_YEAR: return f"{minutes / MIN_PER_DAY:.0f} days"
    return f"{minutes / MIN_PER_YEAR:.1f} years"


def _daypart(w):
    h = (w.minute % MIN_PER_DAY) / 60
    return "night" if h < 5 or h > 21 else "morning" if h < 11 else "midday" if h < 15 else "evening"
