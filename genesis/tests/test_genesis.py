"""Genesis test suite. Run from the genesis/ folder:  python -m unittest -v"""
import json
import os
import re
import shutil
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from genesis import world as W  # noqa: E402
from genesis.agent import Agent  # noqa: E402
from genesis.cognition import build_prompt, concept_words, pick_candidates, SYSTEM  # noqa: E402
from genesis.llm import LLMClient  # noqa: E402
from genesis.memory import MemoryStore  # noqa: E402
from genesis.perception import describe_thing, perceive  # noqa: E402
from genesis.server import Manager, serve  # noqa: E402
from genesis.sim import Simulation  # noqa: E402
from fake_llm import FakeOllama  # noqa: E402

OFFLINE = "http://127.0.0.1:9"
# words that would hand the agent pretrained identities of things
FORBIDDEN = re.compile(r"\b(water|berry|berries|tree|wolf|rabbit|deer|fish|stone|rock|flint|wood|branch|"
                       r"mushroom|fruit|meat|fire|flame|grass|cave|river|lake|bush|food|poison|edible)\b", re.I)


def tmpdir(test):
    d = tempfile.mkdtemp()
    test.addCleanup(shutil.rmtree, d, True)
    return d


def flat_world(seed=1):
    """A small hand-made world for controlled physics experiments."""
    w = W.World(seed, 24, 18)
    w.terrain = [W.GRASS] * (w.w * w.h)
    w.grass = [0.8] * (w.w * w.h)
    w.things.clear()
    w.grid.clear()
    w.weather["state"] = "clear"
    return w


class WorldTests(unittest.TestCase):
    def test_generation_is_deterministic_and_rich(self):
        a, b = W.World(42), W.World(42)
        self.assertEqual(a.terrain, b.terrain)
        kinds = {t["kind"] for t in a.things.values()}
        for k in ("tree", "bush_red", "bush_purple", "stone", "flint", "rabbit", "deer", "wolf", "fish"):
            self.assertIn(k, kinds)
        for t in (W.DEEP, W.RIVER, W.GRASS, W.FOREST, W.ROCK, W.CAVE, W.SAND):
            self.assertIn(t, a.terrain)

    def test_save_load_roundtrip(self):
        w = W.World(7)
        for _ in range(300):
            w.step([])
        w2 = W.World.from_dict(json.loads(json.dumps(w.to_dict())))
        for _ in range(200):
            w.step([])
            w2.step([])
        self.assertEqual(w.tick, w2.tick)
        self.assertEqual(sorted(w.things), sorted(w2.things))
        self.assertEqual(w.weather["state"], w2.weather["state"])

    def test_friction_can_ignite_dry_tinder(self):
        w = flat_world()
        stick = w.add_item("branch", 5, 5, dryness=0.95)
        base = w.add_item("branch", 5, 5, dryness=0.95)
        w.add_item("grass_tuft", 5, 5, dryness=0.95)
        lit = False
        for _ in range(200):
            w.events = []
            w.friction(5, 5, stick, base)
            if w.fire_at(5, 5):
                lit = True
                break
        self.assertTrue(lit, "dry wood + dry tinder should eventually ignite by friction")

    def test_friction_fails_when_wet(self):
        w = flat_world()
        stick = w.add_item("branch", 5, 5, dryness=0.2)
        base = w.add_item("branch", 5, 5, dryness=0.2)
        w.add_item("grass_tuft", 5, 5, dryness=0.2)
        w.weather["state"] = "rain"
        for _ in range(300):
            w.friction(5, 5, stick, base)
        self.assertIsNone(w.fire_at(5, 5))

    def test_rain_extinguishes_and_fire_cooks(self):
        w = flat_world()
        meat = w.add_item("meat", 3, 3)
        w.ignite(3, 3, 200, "test")
        for _ in range(60):
            w._fires()
        self.assertEqual(meat["p"]["pathogen"], 0.0, "meat lying in fire should be cooked")
        w.weather["state"] = "storm"
        for _ in range(100):
            w._fires()
            w.weather["state"] = "storm"
        self.assertIsNone(w.fire_at(3, 3))


class PerceptionTests(unittest.TestCase):
    def test_descriptions_never_name_things(self):
        w = W.World(3)
        for k in W.ITEMS:
            w.add_item(k, 1, 1)
        for th in w.things.values():
            sig, desc = describe_thing(th)
            self.assertIsNone(FORBIDDEN.search(desc), f"{th['kind']}: {desc}")
            self.assertIsNone(FORBIDDEN.search(sig), f"{th['kind']}: {sig}")

    def test_edible_and_toxic_look_alike_when_bare(self):
        w = flat_world()
        a = w.add("bush_red", 1, 1, berries=0)
        b = w.add("bush_purple", 2, 2, berries=0)
        self.assertEqual(describe_thing(a), describe_thing(b))

    def test_prompt_contains_no_object_names(self):
        sim = Simulation(os.path.join(tmpdir(self), "e"), {}, LLMClient(host=OFFLINE), seed=9)
        for _ in range(400):
            sim.step()
        a = sim.agents[0]
        a.candidates = sorted(a.build_candidates(sim), key=lambda c: -c["u"])
        prompt = build_prompt(sim, a, "periodic", pick_candidates(a, sim.world.rng))
        self.assertIsNone(FORBIDDEN.search(prompt), FORBIDDEN.search(prompt) and prompt)
        self.assertIsNone(FORBIDDEN.search(SYSTEM))
        sim.stop()


class LearningTests(unittest.TestCase):
    def test_agents_start_blank(self):
        sim = Simulation(os.path.join(tmpdir(self), "e"), {}, LLMClient(host=OFFLINE), seed=4)
        for a in sim.agents:
            self.assertEqual(a.learner.stats, {})
            self.assertEqual(a.beliefs, [])
            self.assertEqual(a.lexicon, {})
            self.assertEqual(a.emo.self_name, "")
            self.assertEqual(sim.mem.count(a.aid)[0], 0)
        sim.stop()

    def test_thirst_relief_is_discovered_not_given(self):
        """A thirsty agent beside water, with no prior knowledge, learns from experience."""
        sim = Simulation(os.path.join(tmpdir(self), "e"), {}, LLMClient(host=OFFLINE), seed=2)
        w = flat_world()
        for y in range(w.h):
            for x in range(16, w.w):
                w.terrain[w.idx(x, y)] = W.RIVER
        sim.world = w
        a, b = sim.agents
        a.x, a.y, b.x, b.y = 14, 8, 2, 2
        a.body.thirst = 0.7
        self.assertNotIn("mouth|moving-surface", a.learner.stats)
        for _ in range(1500):
            sim.step()
            if "mouth|moving-surface" in a.learner.stats:
                break
        s = a.learner.stats.get("mouth|moving-surface")
        self.assertIsNotNone(s, "agent never tried its mouth on the moving surface")
        self.assertLess(s["eff"].get("thirst", 0), -0.1)
        mems = sim.mem.list("A", limit=1000)
        self.assertTrue(any("moving, murmuring" in m["text"] for m in mems))
        sim.stop()

    def test_social_observation_teaches(self):
        sim = Simulation(os.path.join(tmpdir(self), "e"), {}, LLMClient(host=OFFLINE), seed=2)
        w = flat_world()
        sim.world = w
        a, b = sim.agents
        a.x, a.y, b.x, b.y = 5, 5, 7, 5
        bush = w.add("bush_red", 6, 5, berries=5)
        a.percepts = perceive(w, a, b)
        b.percepts = perceive(w, b, a)
        p = next(p for p in a.percepts if p["target"] == ("thing", bush["id"]))
        c = dict(act="mouth", key="mouth|tangle+red-spheres", desc="put your mouth to it", target=p,
                 held=None, held2=None, dist=1, u=0, n=0, repeat=1, done=0)
        a.body.hunger = 0.8
        a.perform(sim, c)
        self.assertIn("mouth|tangle+red-spheres", b.learner.stats)
        self.assertEqual(b.learner.stats["mouth|tangle+red-spheres"]["seen"], 1)
        self.assertEqual(b.learner.stats["mouth|tangle+red-spheres"]["own"], 0)
        sim.stop()

    def test_delayed_sickness_is_credited(self):
        sim = Simulation(os.path.join(tmpdir(self), "e"), {}, LLMClient(host=OFFLINE), seed=2)
        a = sim.agents[0]
        a.learner.update("mouth|red-mass", {"hunger": -0.3}, tick=0)
        a.ingested.append([sim.world.tick, "mouth|red-mass"])
        a.body.sickness = 0.3
        a._delayed_credit(sim)
        self.assertGreater(a.learner.stats["mouth|red-mass"]["eff"]["sickness"], 0)
        sim.stop()


class MemoryTests(unittest.TestCase):
    def test_memories_are_private(self):
        m = MemoryStore(os.path.join(tmpdir(self), "m.db"))
        m.add("A", 10, "event", "A saw a red sphere", 0.5, 0.9, ["red-sphere"])
        m.add("B", 10, "event", "B saw a grey creature", -0.5, 0.9, ["grey-creature"])
        ra = m.recall("A", 20, ["red-sphere", "grey-creature"])
        self.assertTrue(ra and all(r["text"].startswith("A ") for r in ra))
        m.close()


class CognitionTests(unittest.TestCase):
    def setUp(self):
        self.fake = FakeOllama()
        self.addCleanup(self.fake.close)
        self.client = LLMClient(host=self.fake.url, model="test-model")

    def run_until(self, sim, cond, ticks=400):
        for _ in range(ticks):
            sim.step()
            if cond():
                return True
            time.sleep(0.002)
        deadline = time.time() + 5
        while time.time() < deadline:
            sim._drain_results()
            if cond():
                return True
            time.sleep(0.02)
        return cond()

    def test_voice_reply_and_beliefs(self):
        sim = Simulation(os.path.join(tmpdir(self), "e"), {}, self.client, seed=5)
        items = sim.creator_voice("A", "I am your creator. Do you know why you exist?")
        self.assertEqual(len(items), 1)
        self.assertTrue(self.run_until(sim, lambda: items[0]["reply"] is not None))
        self.assertEqual(items[0]["reply"], "test-reply")
        a = sim.agents[0]
        self.assertEqual(a.emo.impression_voice, "test-voice-view")
        self.assertGreater(a.emo.trust_voice, 0.5)
        self.assertTrue(any("voice speaks inside your mind" in p for p in self.fake.prompts))
        # the voice's words are "introduced", so are not counted as leakage
        self.assertIn("creator", a.introduced)
        sim.stop()

    def test_speech_reaches_other_when_near(self):
        sim = Simulation(os.path.join(tmpdir(self), "e"), {}, self.client, seed=5)
        a, b = sim.agents
        b.x, b.y = a.x + 2, a.y
        self.assertTrue(self.run_until(sim, lambda: any(h for h in sim.mem.read_log("speech") if h["heard"])))
        heard = sim.mem.list("B", limit=500, query="made sounds") + sim.mem.list("A", limit=500, query="made sounds")
        self.assertTrue(heard)
        sim.stop()

    def test_leakage_detected(self):
        def leaky(prompt):
            return {"thought": "I need to drink water and find food.", "feeling": "x", "intention": "none", "say": ""}
        fake = FakeOllama(leaky)
        self.addCleanup(fake.close)
        sim = Simulation(os.path.join(tmpdir(self), "e"), {}, LLMClient(host=fake.url, model="test-model"), seed=5)
        a = sim.agents[0]
        sim.request_thought(a, "periodic", force=True)
        self.assertTrue(self.run_until(sim, lambda: bool(a.leak), 50))
        self.assertIn("water", a.leak)
        self.assertIn("food", a.leak)
        sim.stop()

    def test_offline_model_produces_no_fake_text(self):
        sim = Simulation(os.path.join(tmpdir(self), "e"), {}, LLMClient(host=OFFLINE), seed=5)
        items = sim.creator_voice("both", "Hello?")
        self.run_until(sim, lambda: all(i["error"] for i in items), 50)
        for i in items:
            self.assertIsNone(i["reply"])
            self.assertIn("unavailable", i["error"])
        for a in sim.agents:
            self.assertEqual(a.thought, "")
        self.assertTrue(sim.llm_error)
        sim.stop()

    def test_language_mind_cannot_create_outcomes(self):
        """An LLM claiming a discovery changes no physics and no verified knowledge."""
        def claims(prompt):
            return {"thought": "I have made fire and built a house.", "feeling": "proud", "intention": "none",
                    "say": "", "belief": "I can make fire whenever I want."}
        fake = FakeOllama(claims)
        self.addCleanup(fake.close)
        sim = Simulation(os.path.join(tmpdir(self), "e"), {}, LLMClient(host=fake.url, model="test-model"), seed=5)
        a = sim.agents[0]
        fires_before = sum(1 for t in sim.world.things.values() if t["kind"] == "fire")
        sim.request_thought(a, "periodic", force=True)
        self.assertTrue(self.run_until(sim, lambda: bool(a.beliefs), 50))
        fires_after = sum(1 for t in sim.world.things.values() if t["kind"] == "fire" and
                          max(abs(t["x"] - a.x), abs(t["y"] - a.y)) < 3)
        self.assertLessEqual(fires_after, fires_before)
        self.assertFalse(any("flicker" in k for k in a.learner.stats))
        self.assertIn("fire", a.leak)
        sim.stop()

    def test_save_and_reload_continues(self):
        d = os.path.join(tmpdir(self), "e")
        sim = Simulation(d, {}, self.client, seed=8)
        for _ in range(300):
            sim.step()
        sim.save()
        tick, stats = sim.world.tick, json.dumps(sim.agents[0].learner.stats, sort_keys=True)
        sim.stop()
        sim2 = Simulation(d, {}, self.client, fresh=False)
        self.assertEqual(sim2.world.tick, tick)
        self.assertEqual(json.dumps(sim2.agents[0].learner.stats, sort_keys=True), stats)
        for _ in range(50):
            sim2.step()
        sim2.stop()


class ServerTests(unittest.TestCase):
    def setUp(self):
        self.fake = FakeOllama()
        self.addCleanup(self.fake.close)
        client = LLMClient(host=self.fake.url, model="test-model")
        self.mgr = Manager(tmpdir(self), {}, client)
        self.mgr.new("t1", seed=3)
        self.httpd = serve(self.mgr, "127.0.0.1", 0, "secret")
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.addCleanup(self._close)

    def _close(self):
        self.httpd.shutdown()
        self.mgr.sim.stop()

    def get(self, path, key="secret"):
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", headers={"X-Genesis-Key": key})
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.read().decode()

    def post(self, path, body):
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=json.dumps(body).encode(),
                                     headers={"X-Genesis-Key": "secret", "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.loads(r.read().decode())

    def test_auth_required(self):
        with self.assertRaises(urllib.error.HTTPError) as cm:
            self.get("/api/frame", key="wrong")
        self.assertEqual(cm.exception.code, 401)
        self.assertIn("GENESIS", self.get("/", key=""))  # static page itself is public

    def test_api_flow(self):
        f = json.loads(self.get("/api/frame"))
        self.assertEqual(len(f["agents"]), 2)
        self.assertTrue(f["things"])
        w = json.loads(self.get("/api/world"))
        self.assertEqual(len(w["terrain"]), w["w"] * w["h"])
        self.post("/api/control", {"paused": False, "speed": 8})
        self.post("/api/voice", {"target": "B", "text": "Can you hear me?"})
        deadline = time.time() + 15
        replied = False
        while time.time() < deadline and not replied:
            replied = any(v["reply"] for v in json.loads(self.get("/api/voice")))
            time.sleep(0.2)
        self.assertTrue(replied)
        d = json.loads(self.get("/api/agent/B"))
        self.assertIn("knowledge", d)
        self.assertTrue(d["voice"])
        md = self.get("/api/export?format=md")
        self.assertIn("VOICE → B", md)
        js = json.loads(self.get("/api/export?format=json"))
        self.assertEqual(len(js["agents"]), 2)
        self.post("/api/experiments/restart", {"same_world": True})
        exps = json.loads(self.get("/api/experiments"))
        self.assertEqual(len(exps), 2)
        self.assertEqual(self.mgr.sim.meta["seed"], 3)
        self.assertEqual(self.mgr.sim.agents[0].learner.stats, {})


if __name__ == "__main__":
    unittest.main()
