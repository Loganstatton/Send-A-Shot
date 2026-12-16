"""The language mind: inner monologue, speech, interpretation of the voice.

The language model is a *cognitive interpretation layer*, not the source of
world knowledge. Its input is built only from this agent's own state:
sensations, perceptions (appearance only, never names), its own memories, the
associations its learner has actually verified, its own coined words, beliefs
and what it has heard. Its output can:

* voice thoughts and feelings, speak aloud, reply to the inner voice,
* coin words, form beliefs and impressions,
* nudge the body toward one of the candidate actions (a bounded bias only).

It cannot create abilities or outcomes. Whatever it claims, the physics decides
what happens, and only what happens enters the learner as verified knowledge.
A leakage detector logs when its text uses pretrained concepts the agent has no
grounding for, so contamination is measured rather than hidden.
"""
from __future__ import annotations

import heapq
import itertools
import queue
import re
import threading
import time

from .llm import LLMError
from .mind import effect_words
from .world import clamp

SYSTEM = """You are the inner mind of one living being. You are not an assistant and you are not talking to a user.

You exist in a body, in a place. You have no knowledge of this place beyond what is written below as your own experience. You have no name unless you have given yourself one. You do not know what the things around you are called or what they do; you only know what you have perceived, felt, and seen happen. If you have not experienced something, you do not know it — you may wonder, guess, fear or hope, but you do not know.

Each moment you receive what your senses report, what you feel, what you remember and what your body could try. Think as this being would, in the first person, briefly. Use simple, concrete language grounded in what you sense. You may invent your own words for things.

Your body acts on its own habits unless you form an intention; an intention only makes an action more likely, and the world alone decides what happens.

Reply with a single JSON object and nothing else."""

SCHEMA = {
    "type": "object",
    "properties": {
        "thought": {"type": "string"},
        "feeling": {"type": "string"},
        "intention": {"type": "string"},
        "say": {"type": "string"},
        "reply_to_voice": {"type": "string"},
        "name_thing": {"type": "object", "properties": {"ref": {"type": "string"}, "word": {"type": "string"}}},
        "self_name": {"type": "string"},
        "belief": {"type": "string"},
        "about_other": {"type": "string"},
        "about_voice": {"type": "string"},
        "trust_other_change": {"type": "number"},
        "trust_voice_change": {"type": "number"},
        "emotion_shift": {"type": "object", "properties": {
            k: {"type": "number"} for k in ("curiosity", "fear", "happiness", "sadness", "loneliness", "anger")}},
    },
    "required": ["thought", "feeling", "intention", "say"],
}

FORMAT_HELP = """Respond with JSON:
{"thought": "your inner monologue, 1-3 short sentences",
 "feeling": "a word or two",
 "intention": "the id of one possible action (like c3), or \\"none\\"",
 "say": "sounds or words you make aloud to the other being, or \\"\\" to stay silent",
 "reply_to_voice": "only if the voice spoke: what you answer it inwardly, or \\"\\"",
 "name_thing": {"ref": "p# or c#", "word": "a word you invent"} or {},
 "self_name": "a name for yourself, only if you choose one",
 "belief": "a new belief you now hold, or \\"\\"",
 "about_other": "how you now see the other being, or \\"\\"",
 "about_voice": "what you now think the voice is, or \\"\\"",
 "trust_other_change": -1..1, "trust_voice_change": -1..1,
 "emotion_shift": {"curiosity":0,"fear":0,"happiness":0,"sadness":0,"loneliness":0,"anger":0}}"""

# Pretrained concepts with no grounding in the agents' sensory vocabulary. Using
# them before anyone (the voice, the other being) has said them is recorded as
# prior-knowledge leakage. Detection is lexical and deliberately conservative.
CONCEPTS = {
    "water", "drink", "drinking", "eat", "eating", "food", "fire", "flame", "flames", "burn", "smoke",
    "tree", "trees", "wood", "wooden", "stick", "branch", "bush", "berry", "berries", "fruit", "apple",
    "mushroom", "stone", "rock", "flint", "tool", "tools", "spear", "axe", "knife", "wolf", "wolves",
    "rabbit", "deer", "animal", "animals", "fish", "meat", "cook", "cooked", "cooking", "shelter",
    "house", "hut", "home", "cave", "river", "lake", "rain", "sun", "moon", "sky", "grass", "night",
    "simulation", "program", "computer", "code", "god", "gods", "creator", "artificial", "ai", "robot",
    "human", "humans", "person", "people", "earth", "world", "universe", "hunger", "hungry", "thirst",
    "thirsty", "poison", "poisonous", "edible", "hunt", "hunting", "farm", "seed", "seeds", "plant",
}
WORD_RE = re.compile(r"[a-zA-Z']+")


def concept_words(text):
    return {w.lower().strip("'") for w in WORD_RE.findall(text or "")} & CONCEPTS


def _pct(v):
    return "barely" if v < 0.2 else "somewhat" if v < 0.5 else "very" if v < 0.8 else "overwhelmingly"


def experience_note(agent, key):
    s = agent.learner.summary(key)
    if not s:
        return "you have never done this"
    parts = []
    if s["own"]:
        parts.append(f"you did this {s['own']} time{'s' if s['own'] != 1 else ''}")
    if s["seen"]:
        parts.append(f"you watched the other being do it {s['seen']} time{'s' if s['seen'] != 1 else ''}")
    felt = effect_words(s["eff"])
    if felt:
        parts.append("afterwards " + ", ".join(felt[:3]))
    elif s["notes"]:
        parts.append("last time: " + s["notes"][-1][:90])
    else:
        parts.append("nothing seemed to change")
    if s.get("delayed"):
        parts.append("later a sickness followed")
    return "; ".join(parts)


def knowledge(agent, limit=12):
    """Verified associations only: repeated experience with a consistent effect."""
    out = []
    for key, s in agent.learner.stats.items():
        felt = effect_words(s["eff"])
        if s["n"] >= 1.5 and (felt or s["novel"] > 0.3):
            act, what = key.split("|", 1)
            out.append((s["n"], key, act, what, felt, s))
    out.sort(key=lambda t: -t[0])
    lines = []
    for n, key, act, what, felt, s in out[:limit]:
        tgt = what.split(">")[-1].split("@")[0]
        tool = what.split(">")[0] if ">" in what else None
        name = agent.lexicon.get(tgt, tgt.replace("-", " "))
        tl = f" using {agent.lexicon.get(tool, tool.replace('-', ' '))}" if tool else ""
        res = ", ".join(felt) if felt else "something new tends to appear"
        if s["novel"] > 0.3 and felt:
            res += "; something new tends to appear"
        lines.append(f"- {act.replace('_', ' ')} [{name}]{tl}: {res} ({int(round(n))} experiences)")
    return lines


def build_prompt(sim, agent, reason, candidates):
    world = sim.world
    from .perception import ambient_impressions
    L = []
    L.append("WHAT YOU SENSE AROUND YOU:")
    L += ["- " + s for s in ambient_impressions(world, agent.x, agent.y)]
    for p in agent.percepts[:14]:
        L.append(f"- [{p['ref']}] {agent.name_of(p['sig'], p['desc'])}"
                 + (" (right here)" if p["dist"] == 0 else f" ({p['dist']} steps away)"))
    held = [world.things.get(t) for t in agent.held]
    held = [h for h in held if h]
    if held:
        from .perception import describe_thing
        L.append("- In your hands: " + "; ".join(agent.name_of(*describe_thing(h)) for h in held))
    if agent.worn:
        L.append("- Something is draped over you.")
    L.append("")
    L.append("YOUR BODY: " + "; ".join(agent.body.sensations(agent.emo.v["loneliness"])) + ".")
    L.append("YOUR FEELINGS: " + agent.emo.words() + ".")
    if agent.emo.self_name:
        L.append(f"You call yourself '{agent.emo.self_name}'.")
    nights = max(0, world.day - agent.born // 1440)
    L.append(f"The light has gone and returned {nights} time{'s' if nights != 1 else ''} since your earliest memory.")
    L.append("")
    if agent.stm:
        L.append("WHAT JUST HAPPENED (most recent last):")
        for m in list(agent.stm)[-8:]:
            L.append("- " + m["text"])
        L.append("")
    cues = [p["sig"] for p in agent.percepts[:10]] + [k for k, v in agent.disc().items() if v > 0.4]
    if agent.voice_inbox or reason == "voice":
        cues += ["voice"]
    oldest = list(agent.stm)[0]["tick"] if agent.stm else None
    recalled = sim.mem.recall(agent.aid, world.tick, cues, limit=6, exclude_after=oldest)
    if recalled:
        L.append("OLDER MEMORIES THAT COME TO MIND:")
        for m in recalled:
            L.append("- " + m["text"])
        L.append("")
    kn = knowledge(agent)
    if kn:
        L.append("WHAT YOUR OWN EXPERIENCE HAS SHOWN YOU (repeated, felt in your body):")
        L += kn
        L.append("")
    if agent.beliefs:
        L.append("THINGS YOU BELIEVE (not necessarily true):")
        for b in agent.beliefs[-8:]:
            L.append(f"- {b['text']}" + (f" (you heard this from {b['source']})" if b["source"] != "self" else ""))
        L.append("")
    if agent.lexicon:
        L.append("WORDS YOU HAVE MADE: " + "; ".join(f"'{w}' = {s.replace('-', ' ')}"
                                                     for s, w in list(agent.lexicon.items())[-12:]))
    o = sim.other(agent)
    met = any(k.endswith("other-being") for k in agent.learner.stats) or agent.emo.impression_other
    if met or any(p["sig"] == "other-being" for p in agent.percepts):
        L.append(f"THE OTHER BEING: you trust it {_pct(agent.emo.trust_other)}; your bond to it is "
                 f"{_pct(agent.emo.attachment)}."
                 + (f" Your impression: {agent.emo.impression_other}" if agent.emo.impression_other else ""))
    if agent.voice_log:
        L.append(f"THE VOICE: an unexplained voice has spoken inside you {len(agent.voice_log)} time(s)."
                 f" You trust it {_pct(agent.emo.trust_voice)}."
                 + (f" What you think it is: {agent.emo.impression_voice}" if agent.emo.impression_voice else ""))
        for v in agent.voice_log[-3:]:
            L.append(f'  - it said: "{v["text"]}"' + (f' / you answered: "{v["reply"]}"' if v.get("reply") else ""))
    if agent.thought:
        L.append(f'YOUR LAST THOUGHT: "{agent.thought}"')
    L.append("")
    if reason == "voice" and agent.voice_inbox:
        L.append("RIGHT NOW: a voice speaks inside your mind. It does not come from anything you can see:")
        for v in agent.voice_inbox:
            L.append(f'  "{v["text"]}"')
        L.append("You may answer it in reply_to_voice, or not.")
    elif reason == "heard" and agent.heard:
        L.append("RIGHT NOW: the other being makes sounds toward you:")
        for h in agent.heard[-3:]:
            L.append(f'  "{h["words"]}"')
    elif reason == "reflect":
        L.append("RIGHT NOW: you have just woken. Your mind drifts over what you have lived through. "
                 "What do you make of it all?")
    elif reason == "event":
        L.append("RIGHT NOW: something just happened that stirs you.")
    if agent.body.asleep:
        L.append("(Your body is lying still with eyes closed; this comes to you as in a dream.)")
    L.append("")
    L.append("THINGS YOUR BODY COULD TRY NOW:")
    for c in candidates:
        dist = f" ({c['dist']} steps away)" if c["dist"] else ""
        L.append(f"- [{c['cid']}] {c['desc']}{dist} — {experience_note(agent, c['key'])}")
    L.append("")
    L.append(FORMAT_HELP)
    return "\n".join(L)


def pick_candidates(agent, rng, n_top=9, n_random=4):
    cands = agent.candidates or []
    top = cands[:n_top]
    rest = cands[n_top:]
    rng.shuffle(rest)
    chosen = top + rest[:n_random]
    seen = set()
    out = []
    for c in chosen:
        if c["key"] in seen:
            continue
        seen.add(c["key"])
        out.append(dict(cid=f"c{len(out) + 1}", key=c["key"], desc=c["desc"], dist=c["dist"], act=c["act"]))
    return out


class Scheduler:
    """Single GPU, so requests are served one at a time, by priority."""

    PRIORITY = {"voice": 0, "heard": 1, "event": 2, "reflect": 3, "periodic": 4}

    def __init__(self, client):
        self.client = client
        self.q = []
        self.cv = threading.Condition()
        self.results = queue.Queue()
        self.seq = itertools.count()
        self.busy = False
        self.alive = True
        self.enabled = True
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()

    def submit(self, req):
        with self.cv:
            heapq.heappush(self.q, (self.PRIORITY.get(req["reason"], 5), next(self.seq), req))
            self.cv.notify()

    def pending(self):
        with self.cv:
            return len(self.q) + (1 if self.busy else 0)

    def stop(self):
        with self.cv:
            self.alive = False
            self.cv.notify_all()

    def _run(self):
        while True:
            with self.cv:
                while self.alive and not self.q:
                    self.cv.wait(0.5)
                if not self.alive:
                    return
                _, _, req = heapq.heappop(self.q)
                self.busy = True
            t0 = time.time()
            try:
                data, raw = self.client.chat_json(SYSTEM, req["prompt"], SCHEMA)
                self.results.put(dict(req, ok=True, data=data, raw=raw, latency=time.time() - t0))
            except (LLMError, ValueError) as e:
                self.results.put(dict(req, ok=False, error=str(e), latency=time.time() - t0))
            finally:
                with self.cv:
                    self.busy = False


def _s(v, n=400):
    return v.strip()[:n] if isinstance(v, str) else ""


def _f(v, lim=1.0):
    try:
        return max(-lim, min(lim, float(v)))
    except (TypeError, ValueError):
        return 0.0


def apply_result(sim, agent, res):
    """Fold a language-mind response back into the agent. Returns a log record."""
    world = sim.world
    agent.think_pending = False
    if not res["ok"]:
        sim.llm_error = res["error"]
        sim.llm_fail_tick = world.tick
        sim.mem.log(world.tick, "llm_error", {"error": res["error"][:300], "reason": res["reason"]}, agent.aid)
        if res["reason"] == "voice":
            for v in res.get("voice_items", []):
                v["reply"] = None
                v["error"] = "language model unavailable: no reply was generated"
        return None
    sim.llm_error = ""
    d = res["data"] if isinstance(res["data"], dict) else {}
    thought, feeling, say = _s(d.get("thought")), _s(d.get("feeling"), 60), _s(d.get("say"), 300)
    agent.thought = thought
    agent.feeling = feeling
    cmap = {c["cid"]: c for c in res["candidates"]}
    pmap = res["percept_sigs"]
    intention = _s(d.get("intention"), 20).strip("[] ").lower()
    chosen = cmap.get(intention)
    if chosen:
        agent.llm_intent = {"key": chosen["key"], "until": world.tick + sim.cfg["llm_intent_ticks"],
                            "desc": chosen["desc"]}
        if agent.intent and agent.intent["act"] in ("explore", "rest", "return", "approach") \
                and agent.intent["key"] != chosen["key"]:
            agent.intent = None
    for k, v in (d.get("emotion_shift") or {}).items() if isinstance(d.get("emotion_shift"), dict) else []:
        if k in agent.emo.v:
            agent.emo.bump(k, _f(v) * 0.12)
    agent.emo.trust_other = clamp(agent.emo.trust_other + _f(d.get("trust_other_change")) * 0.08)
    agent.emo.trust_voice = clamp(agent.emo.trust_voice + _f(d.get("trust_voice_change")) * 0.1)
    if _s(d.get("about_other")):
        agent.emo.impression_other = _s(d.get("about_other"), 240)
    if _s(d.get("about_voice")):
        agent.emo.impression_voice = _s(d.get("about_voice"), 240)
    sn = _s(d.get("self_name"), 30)
    if sn and sn.lower() not in ("none", "n/a", "") and sn != agent.emo.self_name:
        agent.emo.self_name = sn
        sim.history("self_name", f"Subject {agent.aid} named itself '{sn}'.", agent.aid)
    nt = d.get("name_thing")
    if isinstance(nt, dict) and _s(nt.get("word"), 30):
        ref = _s(nt.get("ref"), 10).strip("[] ").lower()
        sig = pmap.get(ref) or (cmap[ref]["key"].split("|", 1)[1].split(">")[-1].split("@")[0] if ref in cmap else None)
        word = _s(nt.get("word"), 30)
        if sig and sig not in ("void",) and agent.lexicon.get(sig) != word:
            agent.lexicon[sig] = word
            sim.mem.log(world.tick, "naming", {"sig": sig, "word": word}, agent.aid)
            sim.history("naming", f"Subject {agent.aid} began calling '{sig}' \"{word}\".", agent.aid)
    belief = _s(d.get("belief"), 240)
    if belief and belief.lower() not in ("none", "n/a"):
        if not agent.beliefs or agent.beliefs[-1]["text"] != belief:
            agent.beliefs.append({"text": belief, "source": "self", "tick": world.tick})
            agent.beliefs = agent.beliefs[-40:]
            sim.mem.log(world.tick, "belief", {"text": belief}, agent.aid)
    rv = _s(d.get("reply_to_voice"), 400)
    if res["reason"] == "voice":
        for v in res.get("voice_items", []):
            v["reply"] = rv or ""
            v["thought"] = thought
            sim.mem.log(world.tick, "voice_reply", {"voice_id": v["id"], "text": v["text"], "reply": rv,
                                                     "thought": thought}, agent.aid)
        if rv:
            agent.remember(sim, "voice", f'I answered the voice inwardly: "{rv}"', 0.0, salience=0.5,
                           tags=["voice"])
    # leakage measurement
    text = " ".join([thought, say, belief, rv])
    leaked = concept_words(text) - agent.introduced
    if leaked:
        for w in leaked:
            e = agent.leak.setdefault(w, {"count": 0, "first": world.tick})
            e["count"] += 1
        sim.mem.log(world.tick, "leak", {"words": sorted(leaked), "text": text[:300]}, agent.aid)
    record = {"reason": res["reason"], "thought": thought, "feeling": feeling, "say": say,
              "intention": chosen["desc"] if chosen else None, "latency": round(res["latency"], 2),
              "leaked": sorted(leaked)}
    sim.mem.log(world.tick, "thought", record, agent.aid)
    if thought:
        agent.stm.append({"tick": world.tick, "text": f'(I thought: "{thought[:160]}")'})
    if say and not agent.body.asleep:
        sim.speak(agent, say)
    return record
