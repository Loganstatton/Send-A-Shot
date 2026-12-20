"""Automated tests.

The tests use TestDoubleLLM, a deterministic stand-in that exists ONLY in this
file so the simulation machinery can be tested without a GPU. The program
itself never uses it: when the real model fails, GENESIS stops thinking and
reports the error (tested below).
Real-model tests live in `python -m genesis check`.
"""
import http.cookiejar
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from genesis import actions as A, creator, store as S  # noqa: E402
from genesis.world import fmt_time  # noqa: E402
from genesis.llm import LLMError, LLMStats  # noqa: E402
from genesis.memory import Memory  # noqa: E402
from genesis.mind import Being  # noqa: E402
from genesis.sim import Simulation  # noqa: E402
from genesis.world import MIN_PER_DAY, MIN_PER_YEAR, World  # noqa: E402


class TestDoubleLLM:
    """Deterministic stand-in for tests only."""
    model = "test-double"
    embed_ok = False

    def __init__(self, fail=False):
        self.fail = fail
        self.calls = []
        self.stats = LLMStats()

    def embed(self, texts):
        return None

    def chat_json(self, system, user, schema, purpose="", **kw):
        self.calls.append(purpose)
        if self.fail:
            raise LLMError("test: model unavailable")
        if getattr(self, "next_reply", None) is not None:
            r, self.next_reply = self.next_reply, None
            return r
        if purpose == "decide":
            refs = [l.split("]")[0].split("[")[-1] for l in user.split("Within reach or close: ")[-1].split(";")] if "Within reach" in user else []
            n = len(self.calls)
            if refs and n % 3 == 1:
                act = {"action": "examine", "args": {"target": refs[0]}}
            elif refs and n % 3 == 2:
                act = {"action": "take", "args": {"target": refs[0]}}
            else:
                act = {"action": "move", "args": {"direction": ["north", "east", "south", "west"][n % 4], "steps": 2}}
            return {"thought": "I look around.", "action": act, "plan": [{"action": "wait", "args": {"hours": 0.5}}],
                    "intention": "find out what is here", "goal_changes": [{"op": "add", "goal": "learn what is around me", "why": "test"}],
                    "appraisal": {"curiosity": 0.05}, "importance": 0.3}
        if purpose == "voice":
            return {"interpretation": "words from nowhere", "thought": "What was that?", "response_mode": "reply_inwardly",
                    "response": "Who are you?", "beliefs": [{"question": "What is the voice?", "hypothesis": "something outside me", "credence": 0.4, "why": "it came from nowhere"}],
                    "appraisal": {"confusion": 0.1, "suspicion": 0.1}, "importance": 0.9}
        if purpose == "reflect":
            return {"reflection": "Things here can be picked up.", "knowledge": [{"statement": "Many things here can be picked up", "confidence": 0.6}],
                    "beliefs": [{"question": "What is this world?", "hypothesis": "a place with ground and sky", "credence": 0.5, "why": "seen"}],
                    "self": {"name": "Tester", "abilities": "I can walk and carry things"}, "goal_changes": [], "appraisal": {}}
        if purpose == "consolidate":
            return {"summary": "I walked and picked things up.", "importance": 0.3, "knowledge": [{"statement": "Walking takes time", "confidence": 0.7}]}
        if purpose == "plan_period":
            return {"thought": "I will keep exploring.", "intention": "explore",
                    "routine": [{"action": "move", "args": {"direction": "east", "steps": 3}}, {"action": "move", "args": {"direction": "west", "steps": 3}}]}
        if purpose == "world_command":
            return {"commands": [{"op": "place_object", "args": {"kind": "gold_cube", "direction": "north", "distance_m": 10}},
                                 {"op": "set_weather", "args": {"kind": "rain", "hours": 72}}]}
        raise AssertionError(f"unexpected purpose {purpose}")


def tmpdir():
    d = tempfile.mkdtemp(prefix="genesis_t_")
    return d


class WorldPhysics(unittest.TestCase):
    def setUp(self):
        self.w = World(seed=42)
        self.b = Being(self.w)

    def test_go_to_arrives_within_reach(self):
        import random
        r, tried = random.Random(3), 0
        objs = [o for o in self.w.objects.values() if o["held_by"] is None]
        for _ in range(200):
            o = r.choice(objs)
            x, y = o["x"] + r.randint(-12, 12), o["y"] + r.randint(-12, 12)
            if not self.w.inside(x, y) or A.step_cost(self.w, self.b, x, y) is None or A.step_cost(self.w, self.b, o["x"], o["y"]) is None:
                continue
            self.b.x, self.b.y, self.b.held = x, y, []
            if max(abs(o["x"] - x), abs(o["y"] - y)) > 1 and not A._route(self.w, self.b, o["x"], o["y"], near=True):
                continue  # genuinely unreachable (e.g. across open sea)
            for _ in range(3):  # long detours take more than one trip
                A.execute(self.w, self.b, {"action": "go_to", "args": {"target": f"o{o['id']}"}})
            self.assertLessEqual(max(abs(o["x"] - self.b.x), abs(o["y"] - self.b.y)), 1)
            self.assertIsNotNone(A.resolve(self.w, self.b, f"o{o['id']}"))   # and can then touch it
            tried += 1
        self.assertGreater(tried, 50)

    def test_wait_zero_hours_is_a_moment_not_an_hour(self):
        w = World(3); b = Being(w)
        self.assertEqual(A.act_wait(w, b, {"hours": 0})["minutes"], 15)
        self.assertEqual(A.act_wait(w, b, {})["minutes"], 60)

    def test_json_after_a_sentence_is_read(self):
        from genesis.llm import _strip_fences
        self.assertEqual(json.loads(_strip_fences('I want to look.\n\n{"thought": "x", "a": {"b": 1}}')), {"thought": "x", "a": {"b": 1}})

    def test_route_goes_around_water_when_it_can(self):
        from genesis.world import WATER, GRASS, RIVER
        w = World(3); b = Being(w)
        for y in range(10, 15):
            for x in range(10, 20): w.terrain[y][x] = GRASS
        w.terrain[12][14] = w.terrain[11][14] = w.terrain[13][14] = RIVER
        b.x, b.y = 11, 12
        path = A._route(w, b, 17, 12)
        self.assertTrue(path)
        self.assertFalse(any(w.tile(*p) in WATER for p in path))

    def test_a_fire_dries_and_snow_soaks_slowly(self):
        w = World(3); b = Being(w); b.body.wet = 1.0
        w.weather["kind"] = "clear"
        w.fires[999] = {"x": b.x, "y": b.y, "size": 1.0}
        b.body.tick(60, w, b.x, b.y); self.assertLessEqual(b.body.wet, 0.0)
        w.fires.clear(); w.weather["kind"] = "snow"; b.body.wet = 0.0
        b.body.tick(60, w, b.x, b.y)
        if w.shelter_at(b.x, b.y) < 0.5: self.assertAlmostEqual(b.body.wet, 0.1, places=2)

    def test_digging_beside_a_root_plant_brings_up_a_root(self):
        w = World(3); b = Being(w)
        p = w.add("root_plant", b.x + 1, b.y, plant=True, stock=2)
        r = A.act_dig(w, b, {})
        self.assertIn("root", r["text"]); self.assertEqual(p["stock"], 1)

    def test_json_followed_by_more_text_is_read(self):
        from genesis.llm import _strip_fences
        self.assertEqual(json.loads(_strip_fences('{"thought": "eat {first}"} {"thought": "again"}')), {"thought": "eat {first}"})
        self.assertEqual(json.loads(_strip_fences('{"a": 1}\nThat is my choice.')), {"a": 1})

    def test_generation_is_deterministic_and_varied(self):
        w2 = World(seed=42)
        self.assertEqual(self.w.terrain, w2.terrain)
        kinds = {t for row in self.w.terrain for t in row}
        self.assertTrue({"~", "g"} <= kinds and ("f" in kinds or "k" in kinds))
        self.assertGreater(len(self.w.objects), 200)

    def test_roundtrip(self):
        self.w.step(300)
        w2 = World.from_dict(json.loads(json.dumps(self.w.to_dict())))
        self.assertEqual(w2.minute, self.w.minute); self.assertEqual(len(w2.objects), len(self.w.objects))
        self.assertEqual(w2.rng.random(), self.w.rng.random())

    def _hold(self, kind, **kw):
        o = self.w.add(kind, self.b.x, self.b.y, **kw); o["held_by"] = self.b.id; self.b.held.append(o["id"]); return o

    def test_rubbing_dry_wood_makes_fire_eventually(self):
        self.w.weather.update(kind="clear", forced_until=10**9)
        stick = self._hold("stick")
        log = self.w.add("log", self.b.x, self.b.y)
        self.w.add("dry_grass", self.b.x, self.b.y)
        fire = False
        for _ in range(40):
            r = A.execute(self.w, self.b, {"action": "rub", "args": {"item": f"o{stick['id']}", "against": f"o{log['id']}"}})
            if r.get("fire"):
                fire = True; break
        self.assertTrue(fire, "dry wood rubbed with tinder present should ignite")
        self.assertTrue(self.w.fires)

    def test_fire_burning_out_is_announced(self):
        self.w.weather.update(kind="clear", forced_until=10**9)
        g = self.w.add("dry_grass", self.b.x, self.b.y)
        self.w.ignite(g, 0.3)
        self.w.events.clear()
        for _ in range(30):
            self.w.step(1)
            if g["id"] not in self.w.fires: break
        self.assertNotIn(g["id"], self.w.fires)
        self.assertTrue(any(e["kind"] == "fire_burnt_out" for e in self.w.events), "a fire that runs out of fuel must say so")

    def test_digging_a_dug_out_root_plant_says_so(self):
        p = self.w.add("root_plant", self.b.x, self.b.y, plant=True, stock=0)
        r = A.execute(self.w, self.b, {"action": "dig", "args": {}})
        self.assertIn("roots have all been taken", r["text"])
        r = A.execute(self.w, self.b, {"action": "examine", "args": {"target": f"o{p['id']}"}})
        self.assertIn("nothing to pick or dig", r["text"])

    def test_creator_can_make_a_cave(self):
        from genesis import creator
        class Sim: pass
        sim = Sim(); sim.world, sim.being = self.w, self.b
        res, _ = creator.execute(sim, [{"op": "cave", "args": {"direction": "east", "distance_m": 10}}])
        self.assertIn("cave made", res[0])
        self.assertEqual(self.w.shelter_at(self.b.x + 1, self.b.y), 1.0)

    def _hold(self, kind, **kw):
        o = self.w.add(kind, self.b.x, self.b.y, **kw); o["held_by"] = self.b.id; self.b.held.append(o["id"]); return o

    def test_sweep_every_outcome_is_told(self):
        w, b = self.w, self.b
        w.weather.update(kind="clear", forced_until=10**9)
        do = lambda name, **args: A.execute(w, b, {"action": name, "args": args})
        # sparks with nothing to catch say why
        for o in w.at(b.x, b.y): w.remove(o["id"])
        flint = self._hold("flint")
        b.skills["firemaking"] = 0
        self.assertIn("Nothing here is dry", do("strike", tool=f"o{flint['id']}", target="ground")["text"])
        # a wet stick put into a fire steams instead of catching at once
        g = w.add("dry_grass", b.x, b.y); w.ignite(g, 0.5)
        wet = self._hold("stick"); wet["wet"] = 1.0
        r = do("put", item=f"o{wet['id']}", into="fire")
        self.assertIn("too wet", r["text"]); self.assertFalse(wet.get("burning"))
        # examining a burning thing says so
        self.assertIn("on fire", do("examine", target=f"o{g['id']}")["text"])
        # dousing a burning stick says the flame went out and keeps the unburnt wood
        st = self._hold("stick"); w.ignite(st, 0.3); fuel = st["fuel"]
        b.x, b.y = next((x, y) for y in range(w.h) for x in range(w.w) if w.tile(x, y) == "g" and
                        any(w.tile(x + dx, y + dy) == "r" for dx in (-1, 0, 1) for dy in (-1, 0, 1)))
        r = do("put", item=f"o{st['id']}", into="water")
        self.assertIn("hisses out", r["text"]); self.assertEqual(st["fuel"], fuel)
        # digging already-turned soil says it is dug out instead of a bare "you dig deeper"
        b.x, b.y = next((x, y) for y in range(w.h) for x in range(w.w) if w.tile(x, y) == "g" and
                        not any(w.tile(x + dx, y + dy) == "r" for dx in (-1, 0, 1) for dy in (-1, 0, 1)))
        w.terrain[b.y][b.x] = "s"
        texts = [do("dig")["text"] for _ in range(6)]
        self.assertTrue(any("dug out" in t or "stone" in t for t in texts))

    def test_weather_ending_is_said(self):
        w = World(seed=5); w.weather.update(kind="rain", until=0, forced_until=0)
        seen = []
        for _ in range(400):
            w.events = []; w.step(60)
            seen += [e["text"] for e in w.events if e["kind"] == "weather"]
            if w.weather["kind"] in ("clear", "cloudy", "fog"): break
        self.assertTrue(any("stops" in t or "passes" in t for t in seen), seen)

    def test_food_rotting_in_hand_is_announced(self):
        f = self._hold("berry"); f["rot"] = 0.999
        self.w.events = []; self.w.step(60 * 24)
        ev = [e for e in self.w.events if e["kind"] == "rotted_away"]
        self.assertTrue(ev and ev[0]["holder"] == self.b.id)
        self.assertNotIn(f["id"], self.w.objects)

    def test_rain_putting_a_fire_out_is_said_once(self):
        for seed in range(30):
            w = World(seed=seed); w.weather.update(kind="rain", forced_until=10**9)
            x, y = next((x, y) for y in range(w.h) for x in range(w.w) if w.terrain[y][x] == "g")
            lg = w.add("branch", x, y); w.ignite(lg, 0.5)
            kinds = []
            for _ in range(60): w.step(1); kinds += [e["kind"] for e in w.events]
            if "fire_out" in kinds:
                self.assertNotIn("fire_burnt_out", kinds); return
        self.fail("rain never put a fire out")

    def test_creator_acts_on_his_body(self):
        from genesis import creator
        class Sim: pass
        sim = Sim(); sim.world, sim.being = self.w, self.b
        bd = self.b.body
        bd.integrity, bd.pain, bd.warmth, bd.wet, bd.satiety = 0.05, 0.8, 0.02, 1.0, 0.1
        bd.unconscious_until = self.w.minute + 300; bd.asleep = True
        res, _ = creator.execute(sim, creator.body_request("heal"))
        self.assertEqual(bd.integrity, 1.0); self.assertIn("blacked out", res[0])
        creator.execute(sim, creator.body_request("wake up"))
        self.assertFalse(bd.unconscious(self.w.minute + 1))
        creator.execute(sim, creator.body_request("warm him and give him food"))
        self.assertGreaterEqual(bd.warmth, 0.55); self.assertEqual(bd.wet, 0); self.assertEqual(bd.satiety, 1.0)
        self.assertIsNone(creator.body_request("dance"))

    def test_cave_says_he_is_inside_and_ground_can_be_examined(self):
        from genesis.perception import perceive
        w, b = self.w, self.b
        b.x, b.y = next((x, y) for y in range(1, w.h - 1) for x in range(1, w.w - 1) if w.tile(x, y) == "g" and w.tile(x, y + 1) == "g")
        w.terrain[b.y + 1][b.x] = "c"
        r = A.execute(w, b, {"action": "move", "args": {"direction": "south", "steps": 1}})
        self.assertIn("inside the cave", r["text"])
        self.assertIn("inside a shallow cave", perceive(w, b)["ground"])
        r = A.execute(w, b, {"action": "examine", "args": {"target": "ground"}})
        self.assertTrue(r["ok"]); self.assertIn("no deeper", r["text"])
        r = A.execute(w, b, {"action": "move", "args": {"direction": "north", "steps": 1}})
        self.assertIn("out of the cave", r["text"])

    def test_creator_here_means_his_own_spot_and_fire_lasts(self):
        from genesis import creator
        class Sim: pass
        sim = Sim(); sim.world, sim.being = self.w, self.b
        for d in ("here", "right where he is", "", None):
            self.assertEqual(creator._target(self.w, self.b, {"direction": d, "distance_m": 0})[:2], (self.b.x, self.b.y))
        res, _ = creator.execute(sim, [{"op": "start_fire", "args": {"direction": "here"}}])
        log = next(o for o in self.w.at(self.b.x, self.b.y) if o.get("burning"))
        self.assertGreater(log["fuel"], 10)

    def test_striking_flint_onto_tinder_throws_sparks(self):
        self.w.weather.update(kind="clear", forced_until=10**9)
        fl = self._hold("flint"); g = self.w.add("dry_grass", self.b.x, self.b.y)
        r = A.execute(self.w, self.b, {"action": "strike", "args": {"tool": f"o{fl['id']}", "target": f"o{g['id']}"}})
        self.assertIn("sparks", r["text"].lower())

    def test_he_feels_the_heat_of_a_fire_beside_him(self):
        from genesis.perception import perceive
        lg = self.w.add("log", self.b.x, self.b.y); self.w.ignite(lg, 0.7)
        self.assertIn("heat is on your face", perceive(self.w, self.b)["air"])

    def test_senses_are_rich_and_true(self):
        from genesis.perception import perceive
        w, b = self.w, self.b
        w.weather.update(kind="clear", wind=0.1, forced_until=10**9)
        w.terrain[b.y][b.x] = "c"
        lg = w.add("log", b.x, b.y); w.ignite(lg, 0.7)
        w.minute = (w.minute // 1440) * 1440 + 22 * 60
        s = " ".join(perceive(w, b)["senses"])
        for bit in ("firelight", "crackle", "woodsmoke", "stone"):
            self.assertIn(bit, s)
        w.fires.clear(); lg["burning"] = False
        self.assertNotIn("crackle", " ".join(perceive(w, b)["senses"]))

    def test_lessons_are_kept_from_experience(self):
        st = S.Store(tmpdir(), "lessons"); sim = Simulation(st, TestDoubleLLM(), seed=4)
        w, b = sim.world, sim.being
        w.weather.update(kind="clear", forced_until=10**9)
        b.skills["firemaking"] = 1.0
        fl = w.add("flint", b.x, b.y); fl["held_by"] = b.id; b.held.append(fl["id"])
        w.add("dry_grass", b.x, b.y)
        for _ in range(20):
            if sim.mind.perform(w, {"action": "strike", "args": {"tool": f"o{fl['id']}", "target": "ground"}}).get("fire"): break
        lessons = [k["statement"] for k in sim.memory.knowledge(None, 50)]
        self.assertIn("Fire can be made by striking the stone so its sparks fall into dry grass", lessons)
        ctx = sim.mind._context(w, __import__("genesis.perception", fromlist=["x"]).perceive(w, b), "")
        self.assertIn("HARD-WON LESSONS", ctx)
        st.close()

    def test_he_can_see_and_turn_his_head(self):
        from genesis import vision
        import struct
        png = vision.render(self.w, self.b)
        self.assertEqual(png[:8], b"\x89PNG\r\n\x1a\n")
        self.assertEqual(struct.unpack(">II", png[16:24]), (vision.W, vision.H))
        r = A.execute(self.w, self.b, {"action": "look", "args": {"direction": "south-west"}})
        self.assertTrue(r["ok"]); self.assertEqual(vision.facing_word(self.b), "south-west")
        self.w.terrain[self.b.y][self.b.x] = "c"; lg = self.w.add("log", self.b.x, self.b.y); self.w.ignite(lg, 0.7)
        self.assertNotEqual(vision.render(self.w, self.b), png)

    def test_pictures_reach_the_mind_when_it_can_see(self):
        st = S.Store(tmpdir(), "sight"); llm = TestDoubleLLM(); llm.sees = True
        seen = []
        orig = llm.chat_json
        def spy(system, user, schema, purpose="", **kw):
            if purpose == "decide": seen.append(kw.get("images"))
            return orig(system, user, schema, purpose, **kw)
        llm.chat_json = spy
        sim = Simulation(st, llm, seed=4)
        sim.mind.decide(sim.world)
        self.assertTrue(seen and seen[0] and seen[0][0][:4] == b"\x89PNG")
        st.close()

    def test_putting_something_on_the_ground_sets_it_down(self):
        g = self._hold("dry_grass")
        r = A.execute(self.w, self.b, {"action": "put", "args": {"item": f"o{g['id']}", "into": "ground"}})
        self.assertTrue(r["ok"]); self.assertIsNone(g["held_by"])

    def test_taking_grass_pulls_dead_winter_grass(self):
        w, b = self.w, self.b
        b.x, b.y = next((x, y) for y in range(w.h) for x in range(w.w) if w.tile(x, y) == "g")
        w.weather.update(kind="clear", forced_until=10**9)
        w.minute = 96 * 1440 + 12 * 60  # winter
        r = A.execute(w, b, {"action": "take", "args": {"target": "grass"}})
        self.assertTrue(r["ok"]); self.assertEqual(w.objects[b.held[-1]]["kind"], "dry_grass")
        w.minute = 10 * 1440 + 12 * 60  # spring
        self.assertIn("green", A.execute(w, b, {"action": "take", "args": {"target": "grass"}})["text"])
        self.assertIn("no 'pebble'", A.execute(w, b, {"action": "take", "args": {"target": "pebble"}})["text"])
        sp = w.add("sprout", b.x, b.y, plant=True, size=0.05, stock=0)
        self.assertNotIn(": .", A.execute(w, b, {"action": "examine", "args": {"target": f"o{sp['id']}"}})["text"])

    def test_things_can_be_named_instead_of_refs(self):
        r = self._hold("root")
        self.assertIs(A.resolve(self.w, self.b, "root"), r)
        self.assertIs(A.resolve(self.w, self.b, "a thick pale root"), r)
        res = A.execute(self.w, self.b, {"action": "eat", "args": {"item": "root"}})
        self.assertTrue(res["ok"], res["text"])
        self.assertIsNone(A.resolve(self.w, self.b, "unicorn"))

    def test_taking_from_a_bare_plant_says_it_is_bare(self):
        t = self.w.add("tree", self.b.x, self.b.y, plant=True, size=1.0, stock=0)
        r = A.execute(self.w, self.b, {"action": "take", "args": {"target": f"o{t['id']}"}})
        self.assertIn("no fruit on it", r["text"])

    def test_sticks_in_burning_grass_usually_catch(self):
        caught = 0
        for seed in range(20):
            w = World(seed=seed); w.weather.update(kind="clear", forced_until=10**9)
            x, y = next((x, y) for y in range(w.h) for x in range(w.w) if w.terrain[y][x] == "g")
            g = w.add("dry_grass", x, y); st = w.add("stick", x, y)
            w.ignite(g, 0.3)
            for _ in range(6): w.step(1)
            caught += bool(st.get("burning") or st["id"] not in w.objects)
        self.assertGreaterEqual(caught, 14, "a dry stick lying in burning grass should usually catch before the grass burns out")

    def test_wet_wood_does_not_ignite(self):
        stick = self._hold("stick", wet=1.0)
        log = self.w.add("log", self.b.x, self.b.y, wet=1.0)
        for _ in range(30):
            r = A.execute(self.w, self.b, {"action": "rub", "args": {"item": f"o{stick['id']}", "against": f"o{log['id']}"}})
            self.assertFalse(r.get("fire"))

    def test_knapping_flint_gives_sharp_shard(self):
        stone = self._hold("stone")
        flint = self.w.add("flint", self.b.x, self.b.y)
        shard = None
        for _ in range(60):
            r = A.execute(self.w, self.b, {"action": "strike", "args": {"tool": f"o{stone['id']}", "target": f"o{flint['id']}"}})
            if r.get("made"):
                shard = self.w.objects[r["made"]]; break
        self.assertIsNotNone(shard)
        self.assertGreater(shard["sharpness"], 0.3)

    def test_soft_stone_does_not_cut(self):
        stick = self._hold("stick")
        reeds = self.w.add("reeds", self.b.x, self.b.y, plant=True, stock=0)
        r = A.execute(self.w, self.b, {"action": "cut", "args": {"tool": f"o{stick['id']}", "target": f"o{reeds['id']}"}})
        self.assertIn("no edge", r["text"])

    def test_building_gives_shelter(self):
        for _ in range(4):
            o = self._hold("branch")
            A.execute(self.w, self.b, {"action": "build", "args": {"item": f"o{o['id']}"}})
        for _ in range(4):
            o = self._hold("leaves", material="leaf")
            A.execute(self.w, self.b, {"action": "build", "args": {"item": f"o{o['id']}"}})
        s = [o for o in self.w.at(self.b.x, self.b.y) if o["kind"] == "structure"]
        if s:  # it may have collapsed if unstable; a stable one shelters
            self.assertGreaterEqual(s[0]["shelter"], 0.5)
            self.assertGreaterEqual(self.w.shelter_at(self.b.x, self.b.y), 0.5)

    def test_toxic_food_makes_sick_later_not_at_once(self):
        o = self._hold("pale_mushroom")
        self.b.pending_sickness = []
        r = A.execute(self.w, self.b, {"action": "eat", "args": {"item": f"o{o['id']}"}})
        self.assertTrue(r["ok"]); self.assertEqual(self.b.body.sickness, 0)
        self.assertEqual(len(self.b.pending_sickness), 1)

    def test_cannot_eat_stone(self):
        o = self._hold("stone")
        r = A.execute(self.w, self.b, {"action": "eat", "args": {"item": f"o{o['id']}"}})
        self.assertFalse(r["ok"]); self.assertIn(o["id"], self.w.objects)

    def test_unreachable_things_cannot_be_used(self):
        far = self.w.add("stone", (self.b.x + 10) % self.w.w, self.b.y)
        r = A.execute(self.w, self.b, {"action": "take", "args": {"target": f"o{far['id']}"}})
        self.assertFalse(r["ok"])

    def test_unknown_action_is_rejected(self):
        r = A.execute(self.w, self.b, {"action": "teleport", "args": {}})
        self.assertFalse(r["ok"])

    def test_world_evolves_by_itself(self):
        n0 = sum(1 for o in self.w.objects.values() if o["kind"] == "sprout")
        self.w.step(60 * MIN_PER_DAY)
        kinds = {o["kind"] for o in self.w.objects.values()}
        self.assertTrue(any(ev for ev in self.w.history_events) or n0 != sum(1 for o in self.w.objects.values() if o["kind"] == "sprout") or "sprout" in kinds)


class BodyImmortality(unittest.TestCase):
    def test_body_collapses_and_recovers_but_never_dies(self):
        w = World(seed=5); b = Being(w)
        b.body.satiety = 0; b.body.hydration = 0
        collapsed = False
        for _ in range(400):
            w.minute += 30
            b.body.tick(30, w, b.x, b.y)
            if b.body.check_collapse(w.minute):
                collapsed = True; break
        self.assertTrue(collapsed)
        b.body.wake_from_collapse()
        self.assertGreater(b.body.integrity, 0.2)
        self.assertFalse(hasattr(b.body, "alive"))


class MemoryTests(unittest.TestCase):
    def setUp(self):
        self.m = Memory(sqlite3.connect(":memory:"))

    def test_recall_relevance_and_strengthening(self):
        self.m.add_episode(10, 0, 0, "action", "I ate the purple berries", outcome="I was sick later", importance=0.8)
        self.m.add_episode(20, 0, 0, "action", "I walked to the river", importance=0.2)
        r = self.m.recall("berries purple", 100, k=1)
        self.assertIn("purple", r[0]["what"])
        s = self.m.db.execute("SELECT recalls FROM episodes WHERE id=?", (r[0]["id"],)).fetchone()[0]
        self.assertEqual(s, 1)

    def test_reworded_goal_is_not_duplicated(self):
        a, new_a = self.m.add_goal("To explore the surroundings and understand the message.", "", 1)
        b, new_b = self.m.add_goal("explore the surroundings and understand the message", "", 2)
        c, new_c = self.m.add_goal("find water", "", 3)
        self.assertTrue(new_a); self.assertFalse(new_b); self.assertEqual(a, b); self.assertTrue(new_c)
        self.assertEqual(len(self.m.goals()), 2)

    def test_placeholder_is_not_a_name(self):
        self.m.set_self("name", "Unknown", 1)
        self.assertIsNone(self.m.self_model().get("name"))
        self.m.set_self("name", "Aru", 2)
        self.assertEqual(self.m.self_model()["name"], "Aru")

    def test_forgetting_keeps_important(self):
        a = self.m.add_episode(10, 0, 0, "action", "trivial step", importance=0.1)
        b = self.m.add_episode(10, 0, 0, "voice", "the voice spoke to me", importance=0.95)
        self.m.mark_consolidated([a, b])
        for _ in range(100):
            self.m.fade(1)
        ids = {r[0] for r in self.m.db.execute("SELECT id FROM episodes")}
        self.assertNotIn(a, ids); self.assertIn(b, ids)

    def test_beliefs_keep_history_and_compete(self):
        self.m.set_belief("What is the voice?", "my own mind", 0.6, 1, "no one there")
        self.m.set_belief("What is the voice?", "another being", 0.3, 1, "it spoke in words")
        self.m.set_belief("What is the voice?", "my own mind", 0.2, 5, "it knew things I did not")
        bs = self.m.beliefs()
        self.assertEqual(len(bs), 2)
        mine = next(b for b in bs if b["hypothesis"] == "my own mind")
        self.assertEqual(len(mine["history"]), 2); self.assertAlmostEqual(mine["credence"], 0.2)

    def test_self_model_change_history(self):
        self.m.set_self("name", "Ash", 1); self.m.set_self("name", "Ember", 2)
        self.assertEqual(self.m.self_model()["name"], "Ember")
        self.assertEqual(self.m.self_history()[0]["old"], "Ash")
        self.m.set_self("not_a_key", "x", 3)
        self.assertNotIn("not_a_key", self.m.self_model())


class SimulationTests(unittest.TestCase):
    def setUp(self):
        self.d = tmpdir()

    def tearDown(self):
        shutil.rmtree(self.d, ignore_errors=True)

    def test_an_event_breaks_off_resting(self):
        st = S.Store(self.d, "intr"); sim = Simulation(st, TestDoubleLLM(), seed=4)
        w, b = sim.world, sim.being
        sim.advance(5, "high")
        b.busy_until = w.minute + 300; b.current = "rest"
        b.interrupts.append("Flames leap up.")
        t0 = w.minute
        sim.advance(30, "high")
        self.assertFalse(b.interrupts)
        self.assertLess(b.busy_until, t0 + 300)
        st.close()

    def test_empty_food_spot_habit_is_dropped_with_a_note(self):
        st = S.Store(self.d, "foodspot"); sim = Simulation(st, TestDoubleLLM(), seed=4)
        w, b = sim.world, sim.being
        for o in w.near(b.x, b.y, 1): w.remove(o["id"])
        b.body.satiety = 0.0
        b.foods["fruit"] = {"eaten": 2, "sick": 0, "nutrition": 0.3}
        b.places["_food_fruit"] = {"name": "_food_fruit", "x": b.x, "y": b.y, "habit": True}
        self.assertIsNone(sim._habit())
        self.assertNotIn("_food_fruit", b.places)
        self.assertTrue(any("none here any more" in t for t in b.interrupts))
        r = A.execute(w, b, {"action": "eat", "args": {"item": "pale root"}})
        self.assertIn("no pale root", r["text"])
        st.close()

    def test_historical_idle_does_not_ask_for_sleep_that_cannot_come(self):
        st = S.Store(self.d, "idle"); sim = Simulation(st, TestDoubleLLM(), seed=4)
        w, b = sim.world, sim.being
        while w.daylight() >= 0.1: w.minute += 30
        b.body.energy = 0.8
        self.assertEqual(sim._historical_idle()["action"], "wait")
        b.body.energy = 0.5
        self.assertEqual(sim._historical_idle()["action"], "sleep")
        st.close()

    def test_hard_work_tires_more_than_easy_work(self):
        from genesis import actions as A
        st = S.Store(self.d, "effort"); sim = Simulation(st, TestDoubleLLM(), seed=4); w, b = sim.world, sim.being
        b.body.exertion = A.exertion(w, b, "dig"); e0 = b.body.energy
        b.body.tick(120, w, b.x, b.y, active=True); hard = e0 - b.body.energy
        b.body.energy = e0; b.body.exertion = A.exertion(w, b, "examine")
        b.body.tick(120, w, b.x, b.y, active=True); easy = e0 - b.body.energy
        self.assertGreater(hard, 3 * easy)
        st.close()

    def test_sleep_whenever_comfort_shapes_it_and_unwinding_helps(self):
        from genesis import actions as A
        st = S.Store(self.d, "sleep"); sim = Simulation(st, TestDoubleLLM(), seed=4); w, b = sim.world, sim.being
        while w.daylight() >= 0.1: w.minute += 30
        w.weather.update(kind="clear", wind=0.0, cloud=0.1)
        b.body.energy = 0.95; b.body.warmth = 0.5; b.body.wet = 0.0
        r = A.execute(w, b, {"action": "sleep", "args": {"hours": 8}})
        self.assertTrue(r["ok"]); self.assertIn("slow to come", r["text"])           # not tired, but it may still lie down
        slow = b.body.sleep_at - w.minute
        r = A.execute(w, b, {"action": "unwind", "args": {}})
        self.assertIn("stars", r["text"])
        A.execute(w, b, {"action": "sleep", "args": {"hours": 8}})
        self.assertLess(b.body.sleep_at - w.minute, slow)                           # calm brings sleep sooner
        # warm and dry sleep restores more than cold and wet sleep
        bd = b.body; bd.asleep = True
        bd.energy, bd.warmth, bd.wet = 0.3, 0.5, 0.0
        bd.tick(60, w, b.x, b.y, active=False); good = bd.energy - 0.3
        bd.energy, bd.warmth, bd.wet = 0.3, 0.2, 0.9
        q, trouble = bd.sleep_quality(w, b.x, b.y)
        self.assertIn("the cold", trouble); self.assertIn("being wet", trouble)
        bd.tick(60, w, b.x, b.y, active=False); bad = bd.energy - 0.3
        self.assertGreater(good, 1.5 * bad)
        st.close()

    def test_waking_says_how_it_slept_and_full_rest_ends_sleep(self):
        st = S.Store(self.d, "wake"); sim = Simulation(st, TestDoubleLLM(), seed=4); w, b = sim.world, sim.being
        while w.daylight() >= 0.1: w.minute += 30
        w.weather.update(kind="clear", wind=0.0, cloud=0.1)
        b.body.energy = 0.95; b.body.warmth = 0.5; b.body.wet = 0.0; b.body.satiety = b.body.hydration = 0.9
        r = sim.mind.perform(w, {"action": "sleep", "args": {"hours": 12}}); b.busy_until = w.minute + r["minutes"]; b.current = "sleep"
        start = w.minute
        while w.minute < start + 12 * 60 and b.busy_until > w.minute:
            sim._world_step(10, "high")
        self.assertLess(w.minute - start, 12 * 60)                                  # woke by itself once rested
        self.assertTrue(w.daylight() > 0.2 or w.minute - start >= 10 * 60)          # but not in the middle of the night
        sim._woke("high")
        self.assertTrue(any("You wake" in i for i in b.interrupts))
        st.close()

    def test_quiet_events_do_not_wake_a_sleeper(self):
        st = S.Store(self.d, "quiet"); sim = Simulation(st, TestDoubleLLM(), seed=4); w, b = sim.world, sim.being
        step = w.step
        def step_with_fire_out(m):
            step(m); w.events.append({"t": w.minute, "kind": "fire_out", "x": b.x, "y": b.y, "text": "The fire beside you goes out."})
        w.step = step_with_fire_out
        b.body.asleep = True; b.busy_until = w.minute + 480; b.current = "sleep"
        sim._world_step(1, "high")
        self.assertEqual(b.interrupts, [])
        b.body.asleep = False; b.body.sleep_at = 0
        sim._world_step(1, "high")
        self.assertTrue(b.interrupts)                                               # awake, he notices
        st.close()

    def test_oddly_written_actions_never_crash_the_simulation(self):
        st = S.Store(self.d, "odd"); sim = Simulation(st, TestDoubleLLM(), seed=7); w = sim.world
        for act in [{"action": "put", "args": "o5 into fire"}, "rest", {"action": "take", "args": ["o1"]},
                    {"action": "move", "args": "north"}, {"action": "examine", "args": '{"target": "ground"}'}, 42, {"action": "eat", "args": None}]:
            res = sim.mind.perform(w, act)
            self.assertIn("text", res)
        from genesis import actions as A
        self.assertEqual(A.normalize({"action": "move", "args": "north"})["args"], {"direction": "north"})
        self.assertEqual(A.normalize("sleep"), {"action": "sleep", "args": {}})
        st.close()

    def test_a_heap_of_ash_does_not_hide_other_things(self):
        from genesis.perception import perceive
        st = S.Store(self.d, "ash"); sim = Simulation(st, TestDoubleLLM(), seed=7); w, b = sim.world, sim.being
        for _ in range(30): w.add("ash", b.x, b.y + 1)
        stick = w.add("stick", b.x - 1, b.y + 1)
        near = perceive(w, b)["near"]
        self.assertTrue(any(t["ref"] == f"o{stick['id']}" for t in near))
        self.assertTrue(any("29 more like it" in t["what"] for t in near))
        st.close()

    def test_creator_can_add_an_all_night_log_to_his_fire(self):
        from genesis import creator
        st = S.Store(self.d, "log"); sim = Simulation(st, TestDoubleLLM(), seed=7); w, b = sim.world, sim.being
        br = w.add("branch", b.x + 1, b.y + 1, wet=0.0); w.ignite(br, 0.5)
        res, _ = creator.execute(sim, [{"op": "start_fire", "args": {"direction": "fire", "hours": 10}}])
        self.assertIn(f"({b.x + 1},{b.y + 1})", res[0]); self.assertIn("10 hours", res[0])
        w.step(9 * 60)
        self.assertTrue(any(w.objects[i]["kind"] == "log" for i in w.fires))       # still burning nine hours later
        st.close()

    def test_wading_is_felt_and_told(self):
        from genesis import actions as A
        from genesis.world import RIVER
        st = S.Store(self.d, "wade"); sim = Simulation(st, TestDoubleLLM(), seed=7); w, b = sim.world, sim.being
        x, y = next((x, y) for y in range(1, w.h - 1) for x in range(1, w.w - 2) if w.tile(x, y) == RIVER and w.tile(x - 1, y) not in A.WATER)
        b.x, b.y = x - 1, y; b.body.wet = 0.0
        r = A.execute(w, b, {"action": "move", "args": {"direction": "east", "steps": 1}})
        self.assertIn("soaked", r["text"]); self.assertEqual(b.body.wet, 1.0)
        st.close()

    def test_a_dog_from_the_creator_follows_eats_drinks_and_can_starve(self):
        from genesis import companion
        from genesis.world import RIVER
        st = S.Store(self.d, "dog"); sim = Simulation(st, TestDoubleLLM(), seed=8); w, b = sim.world, sim.being
        res = creator.execute(sim, [{"op": "place_object", "args": {"kind": "dog", "direction": "east", "distance_m": 20}}])
        self.assertIn("dog", res[0][0])
        dog = companion.dogs(w)[0]
        self.assertEqual(w.describe(dog), "a shaggy brown dog with a wagging tail")
        # it follows him wherever he goes
        b.x, b.y = (b.x + 6) % w.w, b.y
        companion.tick(w, b, 5)
        self.assertLessEqual(max(abs(dog["x"] - b.x), abs(dog["y"] - b.y)), 3)
        # he can hold food out to it, and it eats meat at once
        dog["satiety"] = 0.2; dog["x"], dog["y"] = b.x, b.y
        meat = w.add("meat", b.x, b.y, mass=1); meat["held_by"] = b.id; b.held.append(meat["id"])
        r = A.execute(w, b, {"action": "give", "args": {"item": f"o{meat['id']}", "to": f"o{dog['id']}"}})
        self.assertIn("hold it out to the dog", r["text"])
        said = companion.tick(w, b, 1)
        self.assertNotIn(meat["id"], w.objects); self.assertGreater(dog["satiety"], 0.5)
        self.assertTrue(any("gulps it down" in t for t in said))
        # hunger and thirst show as things he can notice, never as numbers
        dog["satiety"] = 0.3
        self.assertTrue(any("whines" in t for t in companion.senses(w, b)))
        self.assertIn("hungry", A.execute(w, b, {"action": "examine", "args": {"target": f"o{dog['id']}"}})["text"])
        # led to fresh water, it drinks by itself
        x, y = next((x, y) for y in range(1, w.h - 1) for x in range(1, w.w - 2) if w.tile(x, y) == RIVER and w.tile(x - 1, y) not in A.WATER)
        b.x, b.y = x - 1, y; dog["x"], dog["y"] = x - 1, y; dog["hydration"] = 0.2
        companion.tick(w, b, 1); self.assertEqual(dog["hydration"], 1.0)
        # it cannot be carried off like a rabbit, and it does not bolt
        self.assertIn("too heavy and squirming", A.execute(w, b, {"action": "take", "args": {"target": f"o{dog['id']}"}})["text"])
        # he can give it a name
        A.execute(w, b, {"action": "name", "args": {"target": f"o{dog['id']}", "name": "Ash"}})
        self.assertTrue(w.describe(dog).startswith("Ash, "))
        # water he carries in a fired bowl is drunk as gladly as water from the stream
        b.x, b.y = next((x, y) for y in range(2, w.h - 2) for x in range(2, w.w - 2)
                        if all(w.tile(x + dx, y + dy) not in A.WATER for dx in range(-3, 4) for dy in range(-3, 4)))
        dog["x"], dog["y"] = b.x, b.y; dog["hydration"] = 0.2
        bowl = w.add("fired_clay", b.x, b.y, shape="bowl", vessel=True, holds_water=True, mass=1)
        bowl["held_by"] = b.id; b.held.append(bowl["id"])
        A.execute(w, b, {"action": "give", "args": {"item": f"o{bowl['id']}", "to": f"o{dog['id']}"}})
        said = companion.tick(w, b, 1)
        self.assertEqual(dog["hydration"], 1.0); self.assertFalse(bowl["holds_water"]); self.assertTrue(any("laps" in t for t in said))
        # a day or two without food makes it hungry, not a bag of bones: it starves only over weeks
        dog["satiety"] = 0.3; dog["hp"] = 1.0
        for _ in range(48): dog["hydration"] = 1.0; companion.tick(w, b, 60)
        self.assertFalse(any("ribs" in t for t in companion.senses(w, b)))
        self.assertGreater(dog["hp"], 0.85)
        # neglected, with no food and no water, it dies within days
        b.x, b.y = next((x, y) for y in range(2, w.h - 2) for x in range(2, w.w - 2)
                        if all(w.tile(x + dx, y + dy) not in A.WATER for dx in range(-3, 4) for dy in range(-3, 4)))
        dog["x"], dog["y"] = b.x, b.y
        for o in list(w.objects.values()):
            if o["held_by"] is None and o.get("material") in ("meat", "fish", "root", "fruit", "berry", "mushroom") and abs(o["x"] - b.x) < 6 and abs(o["y"] - b.y) < 6:
                w.remove(o["id"])
        for _ in range(5 * 24): companion.tick(w, b, 60)
        self.assertTrue(dog.get("dead"))
        self.assertTrue(any(e["kind"] == "companion_died" for e in w.events))
        st.close()

    def test_a_well_kept_dog_lives_an_ordinary_dog_lifespan(self):
        from genesis import companion
        from genesis.world import MIN_PER_YEAR
        st = S.Store(self.d, "dogage"); sim = Simulation(st, TestDoubleLLM(), seed=8); w, b = sim.world, sim.being
        d = companion.make_dog(w, b.x, b.y, b.id)
        self.assertAlmostEqual(companion.age_years(w, d), 1.5, places=2)
        self.assertTrue(10 <= d["lifespan"] <= 14)
        self.assertIn("young", companion.examine(w, d))
        def kept(years):  # cared for: fed and watered every day
            for _ in range(int(years * MIN_PER_YEAR / MIN_PER_DAY)):
                w.minute += MIN_PER_DAY; d["satiety"] = d["hydration"] = 1.0; companion.tick(w, b, 60)
        kept(d["lifespan"] - 1.5 - 1)
        self.assertFalse(d.get("dead"))                       # well kept, it lives into old age
        self.assertIn("grey", companion.examine(w, d))
        kept(1.2)
        self.assertTrue(d.get("dead")); self.assertTrue(d.get("old_age"))
        self.assertTrue(any("worn out by its years" in e["text"] for e in w.events))
        # a dog from before ages existed gets a birth and a span the first time it is seen
        old = w.add("dog", b.x, b.y, animal=True, companion=True, hp=1.0, satiety=1, hydration=1, bond=0.3)
        companion.tick(w, b, 1); self.assertIn("lifespan", old)
        st.close()

    def test_a_trusted_dog_nearby_eases_loneliness(self):
        from genesis import companion
        st = S.Store(self.d, "dog2"); sim = Simulation(st, TestDoubleLLM(), seed=8); w, b = sim.world, sim.being
        b.emotions.v["loneliness"] = 0.6
        sim._world_step(60, "accelerated"); alone = b.emotions.v["loneliness"]
        d = companion.make_dog(w, b.x, b.y, b.id); d["bond"] = 0.5
        b.emotions.v["loneliness"] = 0.6
        sim._world_step(60, "accelerated")
        self.assertLess(b.emotions.v["loneliness"], alone)
        self.assertTrue(any("dog" in t for t in __import__("genesis.perception", fromlist=["senses"]).senses(w, b)))
        # when he lies down to sleep, the dog comes and lies on his spot, right against him
        d["x"] = b.x + 1; b.body.asleep = True
        companion.tick(w, b, 10)
        self.assertEqual((d["x"], d["y"]), (b.x, b.y))
        st.close()

    def test_creator_can_place_wild_animals(self):
        st = S.Store(self.d, "deer"); sim = Simulation(st, TestDoubleLLM(), seed=8)
        res = creator.execute(sim, [{"op": "place_object", "args": {"kind": "deer", "direction": "east", "distance_m": 40}}])
        self.assertTrue(res[0][0].startswith("placed 1 x deer"))
        deer = [o for o in sim.world.objects.values() if o.get("placed_by_creator")][0]
        self.assertTrue(deer.get("animal")); self.assertEqual(deer["mass"], 60)
        st.close()

    def test_clay_dries_in_the_sun_shows_its_shape_and_cracks_if_fired_wet(self):
        from genesis.world import GRASS, CAVE
        st = S.Store(self.d, "clay"); sim = Simulation(st, TestDoubleLLM(), seed=8); w, b = sim.world, sim.being
        w.weather.update(kind="clear", wind=0.2)
        x, y = next((x, y) for y in range(2, w.h - 2) for x in range(2, w.w - 2) if w.tile(x, y) == GRASS)
        b.x, b.y = x, y
        c = w.add("clay", x, y)
        self.assertEqual(w.describe(c), "a lump of soft wet clay")
        A.execute(w, b, {"action": "shape", "args": {"target": f"o{c['id']}", "shape": "thin small bowl"}})
        self.assertEqual(w.describe(c), "a thin small bowl of soft wet clay")        # he can tell it is his bowl
        w.minute = (w.minute // MIN_PER_DAY + 1) * MIN_PER_DAY + 8 * 60           # a sunny day
        for _ in range(9): w._objects(60); w.minute += 60
        self.assertIn("leather-hard", w.describe(c))
        self.assertIn("too stiff", A.execute(w, b, {"action": "shape", "args": {"target": f"o{c['id']}", "shape": "cup"}})["text"])
        w.minute += 15 * 60
        for _ in range(12): w._objects(60); w.minute += 60
        self.assertIn("dry, pale", w.describe(c))
        self.assertIn("rings faintly", A.execute(w, b, {"action": "examine", "args": {"target": f"o{c['id']}"}})["text"])
        # in the dark of a cave it dries far more slowly
        cx, cy = next((x, y) for y in range(2, w.h - 2) for x in range(2, w.w - 2) if w.tile(x, y) == GRASS and (x, y) != (b.x, b.y))
        w.terrain[cy][cx] = CAVE
        d2 = w.add("clay", cx, cy)
        for _ in range(9): w._objects(60)
        self.assertLess(d2["dryness"], 0.35)
        # a dried bowl fired whole becomes a vessel; a wet one most often splits
        def fire(o, seed):
            w.rng.seed(seed); f = w.add("log", o["x"], o["y"]); w.ignite(f, 1.0)
            for _ in range(200): w._fire(1)
            w.remove(f["id"]); w.fires.pop(f["id"], None)
        fire(c, 1)
        self.assertEqual(c["material"], "fired_clay"); self.assertTrue(c.get("vessel")); self.assertFalse(c.get("cracked"))
        self.assertTrue(w.describe(c).startswith("a hard reddish fired-clay thin small bowl"))
        cracked = 0
        for seed in range(8):
            wet = w.add("clay", x, y, shape="bowl", vessel=True); fire(wet, seed); cracked += bool(wet.get("cracked"))
            w.remove(wet["id"])
        self.assertGreaterEqual(cracked, 4)
        st.close()

    def test_building_onto_a_structure_beside_him_joins_it(self):
        from genesis.world import GRASS
        st = S.Store(self.d, "build"); sim = Simulation(st, TestDoubleLLM(), seed=8); w, b = sim.world, sim.being
        x, y = next((x, y) for y in range(3, w.h - 3) for x in range(3, w.w - 3) if all(w.tile(x + d, y) == GRASS for d in (0, 1)))
        for o in list(w.near(x, y, 4)):
            if o["kind"] == "structure": w.remove(o["id"])
        b.x, b.y = x, y
        def hold(kind):
            o = w.add(kind, b.x, b.y); o["held_by"] = b.id; b.held.append(o["id"]); return o
        r = A.execute(w, b, {"action": "build", "args": {"item": f"o{hold('branch')['id']}", "onto": "new"}})
        sid = r["structure"]
        b.x = x + 1                                           # he stands beside it, not on it
        r = A.execute(w, b, {"action": "build", "args": {"item": f"o{hold('branch')['id']}", "onto": f"o{sid}"}})
        self.assertEqual(r.get("structure"), sid); self.assertEqual(len(w.objects[sid]["parts"]), 2)
        b.x = x + 3                                           # too far: told so, and no stray new pile is started
        n = sum(1 for o in w.objects.values() if o["kind"] == "structure")
        r = A.execute(w, b, {"action": "build", "args": {"item": f"o{hold('branch')['id']}", "onto": f"o{sid}"}})
        self.assertIn("not within reach", r["text"]); self.assertEqual(n, sum(1 for o in w.objects.values() if o["kind"] == "structure"))
        st.close()

    def test_a_few_fruits_settle_a_hungry_dog_and_a_log_can_be_dragged_into_the_fire(self):
        from genesis import companion
        from genesis.world import GRASS
        st = S.Store(self.d, "fruitdog"); sim = Simulation(st, TestDoubleLLM(), seed=8); w, b = sim.world, sim.being
        x, y = next((x, y) for y in range(3, w.h - 3) for x in range(3, w.w - 3) if w.tile(x, y) == GRASS and w.tile(x + 1, y) == GRASS)
        b.x, b.y = x, y
        d = companion.make_dog(w, x, y, b.id); d["satiety"] = 0.2
        for _ in range(4):
            w.add("fruit", x, y); companion.tick(w, b, 1)
        self.assertFalse(any("whines" in t for t in companion.senses(w, b)))     # four fruits and it stops begging
        # a log is too heavy to carry: he is told so plainly, and can roll it into a fire beside it
        log = w.add("log", x + 1, y)
        self.assertIn("too heavy for you to lift", A.execute(w, b, {"action": "take", "args": {"target": f"o{log['id']}"}})["text"])
        fire = w.add("branch", x + 1, y); w.ignite(fire, 0.5)
        r = A.execute(w, b, {"action": "put", "args": {"item": f"o{log['id']}", "into": "fire"}})
        self.assertTrue(r["ok"]); self.assertTrue(log.get("burning"))
        st.close()

    def test_the_ways_forward_work_spear_hunting_throwing_leaves_roof(self):
        from genesis.world import GRASS
        st = S.Store(self.d, "tech"); sim = Simulation(st, TestDoubleLLM(), seed=11); w, b = sim.world, sim.being
        w.minute = 40 * MIN_PER_DAY + 10 * 60                                     # summer
        x, y = next((x, y) for y in range(3, w.h - 3) for x in range(3, w.w - 3) if all(w.tile(x + dx, y + dy) == GRASS for dx in (-1, 0, 1, 2, 3) for dy in (-1, 0, 1)))
        for o in list(w.near(x, y, 4)): w.remove(o["id"])
        b.x, b.y = x, y
        def hold(kind, **kw):
            o = w.add(kind, x, y, **kw); o["held_by"] = b.id; b.held.append(o["id"]); return o
        # a beginner's stone point bound to a branch is a real spear: it kills a rabbit with one good blow
        spear = hold("composite", material="flint", mass=3.4, sharpness=0.46, reach=1, part_desc=["a shard", "a branch"])
        kills = 0
        for i in range(30):
            rab = w.add("rabbit", x, y, animal=True, hp=1.0, mass=2)
            r = A.execute(w, b, {"action": "strike", "args": {"tool": f"o{spear['id']}", "target": f"o{rab['id']}"}})
            kills += bool(r.get("killed"))
            if rab["id"] in w.objects: w.remove(rab["id"])
        self.assertGreaterEqual(kills, 8)
        # thrown, it can bring an animal down at a distance
        b.skills["throwing"] = 0.8; hits = 0
        for i in range(20):
            rab = w.add("rabbit", x + 2, y, animal=True, hp=1.0, mass=2)
            if spear["id"] not in b.held: spear["held_by"] = b.id; b.held.append(spear["id"])
            r = A.execute(w, b, {"action": "throw", "args": {"item": f"o{spear['id']}", "direction": "east"}})
            hits += "strikes the animal" in r["text"]
            if rab["id"] in w.objects: w.remove(rab["id"])
        self.assertGreaterEqual(hits, 5)
        # cooked meat is no longer called raw
        m = w.add("meat", x, y, cooked=True); self.assertNotIn("raw", w.describe(m))
        # leaves can be stripped from a tree and roof a shelter
        for o in list(b.held): b.held.remove(o); w.objects[o]["held_by"] = None
        tree = w.add("tree", x + 1, y, plant=True, size=1.0, stock=0)
        r = A.execute(w, b, {"action": "take", "args": {"target": f"o{tree['id']}"}})
        self.assertIn('take "leaves"', r["text"])
        r = A.execute(w, b, {"action": "take", "args": {"target": "leaves"}}); self.assertTrue(r["ok"])
        leaves = w.objects[r["gained"]]; self.assertEqual(leaves["kind"], "leaves")
        s = None
        for i in range(6):
            br = hold("branch"); r = A.execute(w, b, {"action": "build", "args": {"item": f"o{br['id']}", "onto": f"o{s['id']}" if s else "new"}})
            s = w.objects[r["structure"]]
        A.execute(w, b, {"action": "build", "args": {"item": f"o{leaves['id']}", "onto": f"o{s['id']}"}})
        for i in range(5):
            A.execute(w, b, {"action": "take", "args": {"target": "leaves"}})
            lv = w.objects[b.held[-1]]
            A.execute(w, b, {"action": "build", "args": {"item": f"o{lv['id']}", "onto": f"o{s['id']}"}})
        self.assertGreaterEqual(s["shelter"], 0.9); self.assertGreaterEqual(w.shelter_at(x, y), 0.9)
        st.close()

    def test_no_flint_ways_grind_a_point_split_stone_and_odd_inputs(self):
        from genesis.world import GRASS, ROCK
        st = S.Store(self.d, "noflint"); sim = Simulation(st, TestDoubleLLM(), seed=12); w, b = sim.world, sim.being
        x, y = next((x, y) for y in range(3, w.h - 3) for x in range(3, w.w - 3) if w.tile(x, y) == GRASS and w.tile(x + 1, y) == ROCK)
        for o in list(w.near(x, y, 2)): w.remove(o["id"])
        b.x, b.y = x, y
        def hold(kind, **kw):
            o = w.add(kind, x, y, **kw); o["held_by"] = b.id; b.held.append(o["id"]); return o
        # a stick ground on a stone, or on the bare rock beside him, wears to a usable point
        stick = hold("stick"); stone = w.add("stone", x, y)
        texts = [A.execute(w, b, {"action": "rub", "args": {"item": f"o{stick['id']}", "against": f"o{stone['id']}"}})["text"] for _ in range(3)]
        self.assertEqual(stick.get("sharpness"), 0.4, texts); self.assertIn("point", w.describe(stick))
        stick2 = hold("stick")
        for _ in range(3): A.execute(w, b, {"action": "rub", "args": {"item": f"o{stick2['id']}", "against": "the rock"}})
        self.assertEqual(stick2.get("sharpness"), 0.4)
        # smashing ordinary stones together sometimes splits off a crude edge that can cut reeds
        hammer = hold("stone"); shard = None
        for _ in range(60):
            r = A.execute(w, b, {"action": "strike", "args": {"tool": f"o{hammer['id']}", "target": f"o{stone['id']}"}})
            if r.get("made"): shard = w.objects[r["made"]]; break
        self.assertIsNotNone(shard); self.assertGreaterEqual(shard["sharpness"], 0.3); self.assertIn("rough edge", w.describe(shard))
        shard["held_by"] = b.id; b.held.append(shard["id"]); w.objects[shard["id"]]["held_by"] = b.id
        reeds = w.add("reeds", x, y, plant=True, stock=2)
        r = A.execute(w, b, {"action": "cut", "args": {"tool": f"o{shard['id']}", "target": f"o{reeds['id']}"}})
        self.assertIn("fibers", r["text"])
        # notching a pointed stick keeps it a shaft; a notch seats the stone so the binding holds far more often
        pole = hold("branch", sharpness=0.4)
        r = A.execute(w, b, {"action": "carve", "args": {"tool": f"o{shard['id']}", "target": f"o{pole['id']}", "shape": "a notch at the end to seat a stone"}})
        self.assertEqual(pole["kind"], "branch"); self.assertIn("notch", w.describe(pole)); self.assertEqual(pole["sharpness"], 0.4)
        old = w.add("carving", x, y, material="wood", mass=2.1, shape="a notch at the end to seat a stone blade")   # one made before this fix
        fib = hold("fiber")
        r = A.execute(w, b, {"action": "bind", "args": {"items": [f"o{shard['id']}", f"o{old['id']}"], "binder": f"o{fib['id']}"}})
        tries = 1
        while not r["ok"] and tries < 10:
            fib = hold("fiber"); tries += 1
            r = A.execute(w, b, {"action": "bind", "args": {"items": [f"o{shard['id']}", f"o{old['id']}"], "binder": f"o{fib['id']}"}})
        self.assertTrue(r["ok"]); self.assertEqual(w.objects[r["made"]]["reach"], 1)
        shard = hold("shard", material="stone", sharpness=0.32)
        # carving a living animal or a standing tree is refused cleanly, not a crash
        rab = w.add("rabbit", x, y, animal=True, hp=1, mass=2); tree = w.add("tree", x, y, plant=True, size=1, stock=0)
        for t in (rab, tree):
            r = A.execute(w, b, {"action": "carve", "args": {"tool": f"o{shard['id']}", "target": f"o{t['id']}", "shape": "a point"}})
            self.assertFalse(r["ok"]); self.assertNotIn("fumble", r["text"])
            w.describe(t)
        # wrapped or missing arguments give plain messages
        r = A.execute(w, b, {"action": "go_to", "args": {"target": None}}); self.assertIn("somewhere to go", r["text"])
        r = A.execute(w, b, {"action": "eat", "args": {"item": ["o99999"]}}); self.assertNotIn("[", r["text"])
        st.close()

    def test_a_real_house_walls_mud_door_hearth_floor_and_repair(self):
        from genesis.world import GRASS
        from genesis.actions import _recompute_structure
        st = S.Store(self.d, "house"); sim = Simulation(st, TestDoubleLLM(), seed=3); w, b = sim.world, sim.being
        w.minute = 100 * MIN_PER_DAY + 20 * 60; w.weather.update(kind="clear", wind=0.5)          # a winter evening
        x, y = next((x, y) for y in range(3, w.h - 3) for x in range(3, w.w - 3) if all(w.tile(x + dx, y + dy) == GRASS for dx in (-1, 0, 1) for dy in (-1, 0, 1)))
        for o in list(w.near(x, y, 2)): w.remove(o["id"])
        b.x, b.y = x, y
        def build(kind, role=None, **kw):
            o = w.add(kind, x, y, **kw); o["held_by"] = b.id; b.held.append(o["id"])
            return A.execute(w, b, {"action": "build", "args": {"item": f"o{o['id']}", "as": role} if role else {"item": f"o{o['id']}"}})
        self.assertFalse(build("stick", "wall")["ok"])                      # nothing to hang a wall on yet
        for o in list(b.held): b.held.remove(o); w.remove(o)
        for _ in range(6): build("branch")
        s = w.hut_at(x, y); self.assertEqual(s["shelter"], 0.0)               # bare poles keep no rain off
        for _ in range(2): build("fiber")
        for _ in range(8): build("stick", "wall")
        for _ in range(6): build("leaves", "roof")
        for _ in range(4): build("clay", "plaster")
        self.assertIn("door", build("hide", "door")["text"])
        for _ in range(3): build("stone", "hearth")
        for _ in range(3): build("dry_grass", "floor")
        self.assertEqual((s["walls"], s["roof"], s["daub"], s["floor"]), (1.0, 1.0, 1.0, 1.0)); self.assertTrue(s["door"] and s["hearth"])
        d = w.describe(s)
        for word in ("hut", "mud-plastered", "door", "hearth", "floor"): self.assertIn(word, d)
        # the mud dries over a day or so, and dry daub insulates better
        wet_ins = s["insulation"]; w.step(36 * 60); self.assertGreater(s["daub_dry"], 0.8); self.assertGreater(s["insulation"], wet_ins)
        self.assertGreater(s["durability"], 400)                            # sealed, lashed walls last years
        # a fire in the hearth keeps the closed hut warm through a winter night after the flames die
        w.minute = 100 * MIN_PER_DAY + 20 * 60; b.body.warmth = 0.5; b.body.wet = 0
        logs = [w.add("log", x, y, mass=8) for _ in range(2)]; w.ignite(logs[0], 0.8)
        for _ in range(8 * 6): w.step(10); b.body.tick(10, w, x, y, active=False)
        self.assertFalse(w.fires); self.assertGreater(b.body.warmth, 0.4)
        # out in the open the same night is freezing
        b2 = b.body.__class__(); b2.warmth = 0.5
        ox, oy = next((x2, y2) for y2 in range(3, w.h - 3) for x2 in range(3, w.w - 3) if w.tile(x2, y2) == GRASS and not w.at(x2, y2) and abs(x2 - x) > 5)
        for _ in range(8 * 6): b2.tick(10, w, ox, oy, active=False)
        self.assertLess(b2.warmth, 0.2)
        # time wears it; patching it with fresh material sets it right
        s["wear"] = 0.8
        r = build("branch", "repair"); self.assertIn("patch", r["text"]); self.assertLess(s["wear"], 0.6)
        # a big fire under a roof with no hearth can set the roof alight
        s2 = w.add("structure", ox, oy, material="wood", parts=[{"kind": "branch", "material": "wood", "mass": 3}] * 6
                   + [{"kind": "leaves", "material": "leaf", "mass": 0.5}] * 6, stability=0.5, shelter=0)
        _recompute_structure(w, s2); fire = w.add("log", ox, oy, mass=30); w.ignite(fire, 1.0); w.fires[fire["id"]]["size"] = 1.0
        burnt = False
        for _ in range(400):
            w.step(10)
            if s2.get("burning") or s2["id"] not in w.objects: burnt = True; break
            fire["fuel"] = 30
        self.assertTrue(burnt)
        st.close()

    def test_fish_stay_in_the_world_and_can_be_speared(self):
        from genesis.world import World, RIVER, LAKE, OCEAN
        st = S.Store(self.d, "fish"); sim = Simulation(st, TestDoubleLLM(), seed=6); w, b = sim.world, sim.being
        # a long stretch of time never carries fish (or anything) off the edge of the map
        w.step(20 * MIN_PER_DAY)
        self.assertFalse([o for o in w.objects.values() if o["held_by"] is None and not w.inside(o["x"], o["y"])])
        # strays from before the fix come back when the world loads
        f = next(o for o in w.objects.values() if o["kind"] == "fish"); f["x"], f["y"] = -19, 11
        w2 = World.from_dict(w.to_dict()); self.assertTrue(w2.inside(w2.objects[f["id"]]["x"], w2.objects[f["id"]]["y"]))
        # by daylight, at the water's edge beside a fish, a spear takes it and the fish lands at his feet
        w.minute = 40 * MIN_PER_DAY + 12 * 60
        x, y = next((x, y) for y in range(2, w.h - 2) for x in range(2, w.w - 2) if w.tile(x, y) not in (RIVER, LAKE, OCEAN) and w.tile(x + 1, y) in (RIVER, LAKE))
        b.x, b.y = x, y
        spear = w.add("composite", x, y, material="flint", mass=3.4, sharpness=0.6, reach=1); spear["held_by"] = b.id; b.held.append(spear["id"])
        r = A.execute(w, b, {"action": "strike", "args": {"tool": f"o{spear['id']}", "target": "the water"}})
        self.assertNotIn("cannot reach", r["text"])
        got = None
        for _ in range(60):
            fish = next((o for o in w.objects.values() if o["kind"] == "fish" and o.get("animal")), None)
            fish["x"], fish["y"], fish["hp"] = x + 1, y, 1
            r = A.execute(w, b, {"action": "strike", "args": {"tool": f"o{spear['id']}", "target": "fish"}})
            self.assertIn(w.tile(fish["x"], fish["y"]), (RIVER, LAKE, OCEAN)) if fish["id"] in w.objects else None
            if r.get("killed"): got = next(o for o in w.at(x, y) if o["kind"] == "fish"); break
        self.assertIsNotNone(got); self.assertFalse(got.get("animal"))
        st.close()

    def test_live_feed_survives_a_restart(self):
        st = S.Store(self.d, "feed"); sim = Simulation(st, TestDoubleLLM(), seed=4)
        sim.advance(30, "high"); sim.save(); n = len(sim.feed); top = sim.feed[-1]["seq"]; st.close()
        self.assertGreater(n, 0)
        st = S.Store(self.d, "feed"); again = Simulation(st, TestDoubleLLM())
        self.assertEqual(len(again.feed), n)
        again._log("thought", again.world.minute, "after restart")
        self.assertEqual(again.feed[-1]["seq"], top + 1)                # numbering continues, so open pages keep up
        st.close()

    def test_collapsed_being_wakes_up_in_the_running_simulation(self):
        st = S.Store(self.d, "starve"); sim = Simulation(st, TestDoubleLLM(), seed=6)
        b = sim.being
        b.body.satiety = b.body.hydration = 0.0; b.body.integrity = 0.02
        sim.advance(60, "accelerated")
        self.assertTrue(b.body.unconscious(sim.world.minute))
        sim.advance(9 * 60, "accelerated")                       # longer than one blackout
        kinds = [f["text"] for f in sim.feed if f["kind"] == "collapse"]
        self.assertIn("The inhabitant regained consciousness.", kinds)
        st.close()

    def test_views_and_messages_do_not_wait_for_thinking(self):
        import threading, time as _t
        st = S.Store(self.d, "busy"); sim = Simulation(st, TestDoubleLLM(), seed=4)
        sim.state(); sim.map_data()                      # fill the view cache
        held, release = threading.Event(), threading.Event()
        def think():                                      # stands in for a slow model call holding the lock
            with sim.lock:
                held.set(); release.wait(10)
        th = threading.Thread(target=think); th.start(); held.wait(5)
        t0 = _t.time()
        s1 = sim.state(); m1 = sim.map_data(); sim.send_message("are you there?")
        self.assertLess(_t.time() - t0, 3)
        self.assertTrue(s1["thinking"]); self.assertIn("terrain", m1)
        sim.world.minute += 600; sim.job = {"status": "running", "done": 600}   # a jump moving on while the lock is held
        s2 = sim.state()
        self.assertEqual(s2["time"], fmt_time(sim.world.minute)); self.assertEqual(s2["job"]["done"], 600)
        self.assertEqual(len(sim.being.inbox), 0)        # queued, not yet delivered
        release.set(); th.join()
        sim.advance(10)
        self.assertTrue(any(f["kind"] == "creator_message" for f in sim.feed))
        st.close()

    def test_autonomous_loop_runs_without_input(self):
        st = S.Store(self.d, "a"); llm = TestDoubleLLM()
        sim = Simulation(st, llm, seed=7)
        sim.advance(6 * 60, "high")
        acts = [f for f in sim.feed if f["kind"] == "action"]
        self.assertGreater(len(acts), 3)
        self.assertIn("decide", llm.calls)
        self.assertTrue(sim.memory.goals())
        st.close()

    def test_model_failure_never_substitutes_behaviour(self):
        st = S.Store(self.d, "b"); llm = TestDoubleLLM(fail=True)
        sim = Simulation(st, llm, seed=7)
        n_actions = sim.being.stats["actions"]
        with self.assertRaises(LLMError):
            sim.advance(60, "high")
        self.assertEqual(sim.being.stats["actions"], n_actions)
        self.assertTrue(sim.error)
        st.close()

    def test_voice_is_perceived_and_answered_and_remembered(self):
        st = S.Store(self.d, "c"); llm = TestDoubleLLM()
        sim = Simulation(st, llm, seed=7)
        sim.send_message("Hello. I have been watching you.")
        sim.advance(30, "high")
        conv = sim.memory.conversation()
        self.assertEqual(conv[0]["who"], "creator"); self.assertEqual(conv[1]["text"], "Who are you?")
        self.assertTrue(any(b["question"] == "What is the voice?" for b in sim.memory.beliefs()))
        self.assertTrue(any("voice" in e["kind"] for e in sim.memory.recent_episodes(20)))
        st.close()

    def test_voice_reaches_an_unconscious_being_as_a_dream(self):
        st = S.Store(self.d, "dream"); llm = TestDoubleLLM()
        sim = Simulation(st, llm, seed=7); b, w = sim.being, sim.world
        b.body.unconscious_until = w.minute + 8 * 60; b.body.integrity = 0.3
        sim.send_message("Dig for roots near the river.")
        sim.advance(60, "high")
        self.assertTrue(b.body.unconscious(w.minute))                       # the dream does not wake it
        self.assertEqual(sim.memory.conversation()[1]["text"], "Who are you?")  # it answered inwardly, at once
        self.assertTrue(any("in a dream" in e["what"] for e in sim.memory.recent_episodes(20)))
        self.assertTrue(any("in a dream" in f.get("mode", "") for f in sim.feed if f["kind"] == "voice_reply"))
        self.assertTrue(any("Dig for roots" in i for i in b.interrupts))     # remembered when it wakes
        st.close()

    def test_being_may_reach_out_but_not_repeat_itself(self):
        st = S.Store(self.d, "reach"); sim = Simulation(st, TestDoubleLLM(), seed=7); m = sim.mind
        sim.being.voice_heard = 1; sim.being.last_voice_t = 0
        said = ["Still on probation. I credit nothing until I eat."]
        self.assertTrue(m._may_address(600, "Are you still there? Why have you gone quiet?", said))
        self.assertFalse(m._may_address(600, "Still on probation. I credit nothing until I have eaten.", said))
        sim.being.last_address_t = 590
        self.assertFalse(m._may_address(600, "Where are you?", said))       # already spoke this hour, no answer since
        self.assertFalse(m._may_address(700, "Where are you?", said))      # still unanswered: it waits before calling again
        self.assertTrue(m._may_address(590 + 12 * 60, "Where are you?", said))
        sim.being.last_voice_t = 650                                        # the voice answered: it may speak at once
        self.assertTrue(m._may_address(660, "Where are you?", said))
        st.close()

    def test_sees_own_face_only_in_still_lit_calm_water(self):
        from genesis import actions as A
        from genesis.world import LAKE
        st = S.Store(self.d, "face"); sim = Simulation(st, TestDoubleLLM(), seed=7); w, b = sim.world, sim.being
        lake = next((x, y) for y in range(2, w.h - 2) for x in range(2, w.w - 2) if w.tile(x, y) == LAKE
                    and any(w.tile(x + dx, y + dy) not in A.WATER for dx in (-1, 0, 1) for dy in (-1, 0, 1)))
        b.x, b.y = next((lake[0] + dx, lake[1] + dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1) if w.tile(lake[0] + dx, lake[1] + dy) not in A.WATER)
        w.minute = (w.minute // 1440) * 1440 + 12 * 60
        w.weather.update(kind="clear", wind=0.1)
        r = A.execute(w, b, {"action": "examine", "args": {"target": "myself"}})
        self.assertTrue(r.get("saw_face")); self.assertIn("a face looks up at you", r["text"]); self.assertIn(b.looks["eyes"], r["text"])
        self.assertNotIn("your face", r["text"])                            # it has to work out whose face it is
        self.assertTrue(any("mirroring" in x for x in __import__("genesis.perception", fromlist=["senses"]).senses(w, b)))
        sim.mind.perform(w, {"action": "examine", "args": {"target": "my reflection"}})
        self.assertTrue(any("saw a face" in f["text"] for f in sim.feed if f["kind"] == "discovery"))
        w.weather.update(kind="rain", wind=0.3)
        r = A.execute(w, b, {"action": "examine", "args": {"target": "my face"}})
        self.assertFalse(r.get("saw_face")); self.assertIn("too broken", r["text"])
        b.x, b.y = next((x, y) for y in range(w.h) for x in range(w.w) if w.tile(x, y) == "g" and
                        all(w.tile(x + dx, y + dy) != LAKE for dx in (-1, 0, 1) for dy in (-1, 0, 1)))
        r = A.execute(w, b, {"action": "examine", "args": {"target": "hands"}})
        self.assertTrue(r["ok"]); self.assertIn("your hands are", r["text"]); self.assertFalse(r.get("saw_face"))
        st.close()

    def test_nightly_journal_self_portrait_and_dreams(self):
        st = S.Store(self.d, "journal"); llm = TestDoubleLLM(); sim = Simulation(st, llm, seed=7); w, b, m = sim.world, sim.being, sim.mind
        for i in range(4):
            sim.memory.add_episode(w.minute + i, b.x, b.y, "action", f"I did thing {i}", importance=0.4)
        w.minute += 10
        llm.next_reply = {"summary": "A day.", "importance": 0.5, "journal": "Today I found that the water shows a face. I wonder if it is me.",
                          "self_portrait": "I am someone who watches and tries things.", "dreams": [{"goal": "Find where the river ends", "why": "I want to know"}]}
        m.consolidate(w)
        self.assertEqual(sim.memory.thoughts(1, kind="journal")[0]["text"][:20], "Today I found that t")
        self.assertEqual(sim.memory.self_model()["self_portrait"], "I am someone who watches and tries things.")
        g = [x for x in sim.memory.goals() if "river" in x["text"]]
        self.assertTrue(g and g[0]["priority"] >= 0.85)
        from genesis.perception import perceive
        ctx = m._context(w, perceive(w, b), "x")
        self.assertIn("HOW YOU SEE YOURSELF, IN YOUR OWN WORDS: I am someone", ctx)
        self.assertIn("PRIVATE JOURNAL", ctx); self.assertIn("a long-term dream of yours", ctx)
        self.assertTrue(any(f["kind"] == "journal" for f in sim.feed))
        b.emotions.v["curiosity"] = 0.8
        b.body.satiety = b.body.hydration = 0.9; b.body.energy = 0.9; b.body.warmth = 0.5
        self.assertIn("never been to the", m._context(w, perceive(w, b), "x"))
        st.close()

    def test_world_command_changes_world_and_is_admin_only(self):
        st = S.Store(self.d, "d"); llm = TestDoubleLLM()
        sim = Simulation(st, llm, seed=7)
        cmds = creator.translate(llm, "Place a golden cube near him and make it rain for three days")
        results, jump = creator.execute(sim, cmds)
        self.assertTrue(any(o["kind"] == "gold_cube" for o in sim.world.objects.values()))
        self.assertEqual(sim.world.weather["kind"], "rain")
        # the being is not told what changed or why
        self.assertFalse(any("creator" in i or "administrator" in i for i in sim.being.interrupts))
        sim.advance(10, "high")
        self.assertNotIn("gold_cube", json.dumps(sim.memory.conversation()))

    def test_far_placement_is_reported_honestly(self):
        st = S.Store(self.d, "e"); sim = Simulation(st, TestDoubleLLM(), seed=7)
        results, _ = creator.execute(sim, [{"op": "place_object", "args": {"kind": "monolith", "direction": "north", "distance_m": 8000}}])
        self.assertIn("placed at its edge", results[0])

    def test_time_jump_accelerated_processes_every_minute(self):
        st = S.Store(self.d, "f"); llm = TestDoubleLLM()
        sim = Simulation(st, llm, seed=7)
        t0 = sim.world.minute
        sim.jump(3 * MIN_PER_DAY, "accelerated")
        self.assertGreaterEqual(sim.world.minute, t0 + 3 * MIN_PER_DAY)
        self.assertGreater(sim.meta["sim_minutes_by_fidelity"]["accelerated"], 0)
        self.assertGreater(sim.being.stats["actions"], 10)
        kinds = [t["kind"] for t in st.timeline()]
        self.assertIn("jump", kinds)
        st.close()

    def test_time_jump_historical_uses_period_plans(self):
        st = S.Store(self.d, "g"); llm = TestDoubleLLM()
        sim = Simulation(st, llm, seed=7)
        sim.jump(40 * MIN_PER_DAY, "historical")
        self.assertIn("plan_period", llm.calls)
        self.assertIn("consolidate", llm.calls)
        self.assertGreater(sim.being.stats["routine_actions"], 20)
        self.assertGreater(sim.meta["sim_minutes_by_fidelity"]["historical"], 39 * MIN_PER_DAY)
        st.close()

    def test_persistence_checkpoint_branch_and_recovery(self):
        st = S.Store(self.d, "h"); sim = Simulation(st, TestDoubleLLM(), seed=7)
        sim.send_message("remember me")
        sim.advance(60, "high")
        sim.save(backup=True)
        cp = st.checkpoint("before")
        minute = sim.world.minute
        sm = sim.memory.self_model()
        st.close()
        # reload: identity and memories persist
        st2 = S.Store(self.d, "h"); sim2 = Simulation(st2, TestDoubleLLM())
        self.assertEqual(sim2.world.minute, minute)
        self.assertEqual(sim2.memory.self_model(), sm)
        self.assertTrue(any(c["text"] == "remember me" for c in sim2.memory.conversation()))
        st2.close()
        new = S.branch(self.d, "h", cp, "h_alt")
        st3 = S.Store(self.d, new); sim3 = Simulation(st3, TestDoubleLLM())
        self.assertEqual(sim3.world.minute, minute)
        st3.close()
        # corrupt the main save: it is restored from the backup
        p = os.path.join(self.d, "h", "genesis.db")
        for ext in ("-wal", "-shm"):
            if os.path.exists(p + ext): os.remove(p + ext)
        with open(p, "r+b") as f:
            f.seek(0); f.write(b"garbage" * 200)
        st4 = S.Store(self.d, "h")
        self.assertIsNotNone(st4.recovered_from)
        sim4 = Simulation(st4, TestDoubleLLM())
        self.assertGreater(sim4.world.minute, 0)
        st4.close()


class ClaudeClientTests(unittest.TestCase):
    """The cloud mind against a local stand-in for the Anthropic API: checks the real SDK request and our parsing."""
    def setUp(self):
        try:
            import anthropic  # noqa: F401
        except ImportError:
            self.skipTest("anthropic package not installed (cloud mode only)")
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        self.requests, self.replies = [], []
        outer = self
        class H(BaseHTTPRequestHandler):
            def log_message(self, *a): pass
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                body["_beta"] = self.headers.get("anthropic-beta")
                outer.requests.append(body)
                text, stop = outer.replies.pop(0)
                if stop == 400:
                    out = json.dumps({"type": "error", "error": {"type": "invalid_request_error", "message": text}}).encode()
                    self.send_response(400); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(out)))
                    self.end_headers(); self.wfile.write(out); return
                out = json.dumps({"id": "msg_1", "type": "message", "role": "assistant", "model": body["model"], "stop_reason": stop,
                                  "stop_sequence": None, "content": [{"type": "thinking", "thinking": "", "signature": "x"}, {"type": "text", "text": text}],
                                  "usage": {"input_tokens": 1000, "output_tokens": 200}}).encode()
                self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(out)))
                self.end_headers(); self.wfile.write(out)
        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        os.environ["ANTHROPIC_API_KEY"] = "test-key"
        os.environ["ANTHROPIC_BASE_URL"] = f"http://127.0.0.1:{self.srv.server_address[1]}"
        os.environ["NO_PROXY"] = "127.0.0.1"

    def tearDown(self):
        if hasattr(self, "srv"): self.srv.shutdown()
        for k in ("ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"): os.environ.pop(k, None)

    def test_json_answer_budget_and_refusal(self):
        from genesis.claude_llm import ClaudeClient
        from genesis.llm import LLMError
        c = ClaudeClient(max_calls_per_day=3)
        schema = {"type": "object", "properties": {"word": {"type": "string"}}, "required": ["word"]}
        self.replies = [('```json\n{"word": "hi"}\n```', "end_turn")]
        self.assertEqual(c.chat_json("sys", "u", schema, temperature=0.5), {"word": "hi"})
        req = self.requests[-1]
        self.assertEqual(req["model"], "claude-opus-5-5")
        self.assertNotIn("temperature", req)                     # current models reject it
        self.assertEqual(req.get("fallbacks"), "default")        # a refusal is retried on another model server-side
        self.assertEqual(req["thinking"], {"type": "adaptive"}); self.assertEqual(req["output_config"], {"effort": "low"})
        self.assertIn('"required":["word"]', req["system"])
        self.replies = [("", "refusal"), ('{"nope": 1}', "end_turn")]
        with self.assertRaises(LLMError):                       # refusal, then invalid JSON: no invented answer
            c.chat_json("sys", "u", schema, retries=1)
        with self.assertRaises(LLMError) as e:                  # 3 calls used: the daily cap stops the mind
            c.chat_json("sys", "u", schema)
        self.assertIn("Daily budget", str(e.exception))
        self.assertGreater(c.cost_usd(), 0)

    def test_refusal_fallback_turns_itself_off_if_rejected(self):
        from genesis.claude_llm import ClaudeClient
        c = ClaudeClient(max_calls_per_day=10)
        schema = {"type": "object", "properties": {"word": {"type": "string"}}, "required": ["word"]}
        self.replies = [("fallbacks: unknown field", 400), ('{"word": "hi"}', "end_turn")]
        self.assertEqual(c.chat_json("sys", "u", schema), {"word": "hi"})
        self.assertEqual(self.requests[0]["_beta"], "server-side-fallback-2026-07-01")
        self.assertNotIn("fallbacks", self.requests[1])          # the mind keeps thinking without it
        self.assertFalse(c.fallbacks)
        self.replies = [('{"word": "deep"}', "end_turn")]
        c.chat_json("sys", "u", schema, effort="medium")
        self.assertEqual(self.requests[-1]["output_config"], {"effort": "medium"})

    def test_missing_key_is_reported(self):
        from genesis.claude_llm import ClaudeClient
        from genesis.llm import LLMError
        os.environ.pop("ANTHROPIC_API_KEY")
        with self.assertRaises(LLMError) as e:
            ClaudeClient().chat_json("s", "u", {"type": "object", "required": []})
        self.assertIn("ANTHROPIC_API_KEY", str(e.exception))


class ServerTests(unittest.TestCase):
    def test_phone_mode_requires_key(self):
        from genesis import server
        from http.server import ThreadingHTTPServer
        import urllib.error
        ip = server.local_ips()[0]
        if ip.startswith("<"):
            self.skipTest("no network address to test from")
        d = tmpdir()
        cfg = {"saves_dir": d, "slot": "phone", "port": 0, "access_key": "secret-key-123", "backup_minutes": 999}
        app = server.App(cfg, TestDoubleLLM())
        srv = ThreadingHTTPServer(("0.0.0.0", 0), server.make_handler(app))
        port = srv.server_address[1]
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        jar = http.cookiejar.CookieJar()
        op = urllib.request.build_opener(urllib.request.ProxyHandler({}), urllib.request.HTTPCookieProcessor(jar))
        base = f"http://{ip}:{port}"
        try:
            for path in ("/api/state", "/?key=wrong"):
                with self.assertRaises(urllib.error.HTTPError) as e:
                    op.open(base + path, timeout=10)
                self.assertEqual(e.exception.code, 403)
            page = op.open(base + "/?key=secret-key-123", timeout=10).read()   # sets the cookie, redirects to /
            self.assertTrue(page.startswith(b"<!DOCTYPE html>"))
            self.assertIn("being", json.loads(op.open(base + "/api/state", timeout=10).read()))
        finally:
            srv.shutdown(); app.stop = True; app.sim.store.close(); shutil.rmtree(d, ignore_errors=True)

    def test_http_api(self):
        from genesis import server
        from http.server import ThreadingHTTPServer
        d = tmpdir()
        cfg = {"saves_dir": d, "slot": "web", "port": 0, "background_simulation": True, "backup_minutes": 999}
        app = server.App(cfg, TestDoubleLLM())
        srv = ThreadingHTTPServer(("127.0.0.1", 0), server.make_handler(app))
        port = srv.server_address[1]
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{port}"
        def get(p): return json.loads(urllib.request.urlopen(base + p, timeout=10).read())
        def post(p, b):
            r = urllib.request.Request(base + p, data=json.dumps(b).encode(), headers={"Content-Type": "application/json"})
            return json.loads(urllib.request.urlopen(r, timeout=30).read())
        try:
            self.assertIn("being", get("/api/state"))
            self.assertIn("terrain", get("/api/map"))
            self.assertTrue(urllib.request.urlopen(base + "/", timeout=10).read().startswith(b"<!DOCTYPE html>"))
            post("/api/message", {"text": "hello"})
            post("/api/speed", {"speed": 600})
            time.sleep(2.5)
            post("/api/speed", {"speed": 0})
            feed = get("/api/feed?since=0")
            self.assertTrue(any(f["kind"] == "creator_message" for f in feed))
            r = post("/api/command", {"text": "put a golden cube north of him"})
            self.assertTrue(r["results"])
            self.assertTrue(get("/api/admin")["log"])
            post("/api/checkpoint", {"name": "cp1"})
            self.assertTrue(any(c["name"] == "cp1" for c in get("/api/admin")["checkpoints"]))
            j = post("/api/jump", {"amount": 1, "unit": "days", "fidelity": "accelerated"})
            for _ in range(200):
                time.sleep(0.1)
                if not app.job_thread: break
            self.assertEqual(get("/api/state")["job"]["status"], "finished")
            m = get("/api/memory")
            self.assertIn("episodes", m)
        finally:
            app.stop = True; srv.shutdown(); app.sim.store.close()
            shutil.rmtree(d, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
