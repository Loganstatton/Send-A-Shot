"""The inhabitant and its mind.

Hybrid cognition:
* The language model is used for deliberate thought: choosing what to do
  next (with a short plan), interpreting the voice, reflecting, consolidating
  the day into autobiography and knowledge, and planning long periods during
  time jumps.
* Routine execution (walking a planned route, carrying out the queued steps of
  a plan, eating and drinking from what it has learned during compressed
  time) runs without the model.

If the model is unavailable the being does not think. Nothing else is put in
its place; the simulation reports the failure and waits.
"""
from __future__ import annotations

import json
import random
import re

from . import actions as A
from .body import Body
from .emotions import Emotions
from .llm import LLMError
from .memory import SELF_KEYS, Memory
from . import vision
from .perception import perceive, where
from .world import APPEARANCE, MATERIALS, MIN_PER_DAY, WATER, fmt_time

SYSTEM = """You are the mind of a being that exists in a world. You are not playing a character and there is no story to follow.
You decide what this being thinks and does, moment to moment, based only on:
- what it is sensing right now,
- what it remembers,
- what it has learned and believes from its own experience.

You know nothing about where this being came from, what this world is, or why it exists, except what its experience shows.
It has no instructions, no tasks and no purpose given to it. Any goals are its own and may change or be dropped.
You may use ordinary words to think about things, but do not assume facts about this world that experience has not shown
(for example, which things are safe to eat, what will happen, or what anything "is for"). Test, observe, and update.

It can be curious, bored, careful, reckless, playful, idle, or stubborn. It can make mistakes.
Its feelings are real forces in it: let them colour its thoughts and shape what it chooses. Fear makes it careful,
curiosity pulls it toward the unknown, frustration makes it try something different, warmth and a full belly can bring
contentment, and a first success can bring delight. Notice the world with all its senses, not only what is useful.
Its hard-won lessons are things it truly knows: lean on them instead of re-testing what it has already learned.
It can do things that serve no practical purpose. It can choose to do nothing.
If a voice or anything unexplained occurs, it interprets it however its experience suggests. That could be trust,
doubt, fear, indifference, curiosity, or something else. It owes no one obedience or belief.

Do not narrate a story or invent events. Choose actions that are possible from the action list and the things currently within reach.
Refer to things by their ref (like "o12"). Avoid repeating an action that just failed unless something has changed.
Write thoughts in the first person, briefly and plainly, as the being's own inner voice."""

ACTION_ITEM = {"type": "object", "properties": {"action": {"type": "string", "enum": A.ACTION_NAMES}, "args": {"type": "object"}},
               "required": ["action", "args"]}
GOAL_CHANGE = {"type": "object", "properties": {"op": {"type": "string", "enum": ["add", "done", "abandon", "progress"]},
                                                 "goal": {"type": "string"}, "why": {"type": "string"}}, "required": ["op", "goal"]}
APPRAISAL = {"type": "object", "description": "small changes (-0.3..0.3) to emotions this moment causes",
             "additionalProperties": {"type": "number"}}
BELIEF = {"type": "object", "properties": {"question": {"type": "string"}, "hypothesis": {"type": "string"},
                                           "credence": {"type": "number"}, "why": {"type": "string"}},
          "required": ["question", "hypothesis", "credence"]}

DECIDE_SCHEMA = {"type": "object", "properties": {
    "thought": {"type": "string"}, "action": ACTION_ITEM, "plan": {"type": "array", "items": ACTION_ITEM, "maxItems": 5},
    "intention": {"type": "string"}, "goal_changes": {"type": "array", "items": GOAL_CHANGE, "maxItems": 3},
    "appraisal": APPRAISAL, "importance": {"type": "number"}}, "required": ["thought", "action"]}

DECIDE_SCHEMA_VOICE = json.loads(json.dumps(DECIDE_SCHEMA))
DECIDE_SCHEMA_VOICE["properties"]["address_the_voice"] = {"type": "string", "description": "words directed inwardly at the voice, or empty"}

REFLECT_SCHEMA = {"type": "object", "properties": {
    "reflection": {"type": "string"},
    "knowledge": {"type": "array", "maxItems": 5, "items": {"type": "object", "properties": {"statement": {"type": "string"}, "confidence": {"type": "number"}}, "required": ["statement", "confidence"]}},
    "beliefs": {"type": "array", "items": BELIEF, "maxItems": 5},
    "self": {"type": "object", "properties": {k: {"type": "string"} for k in SELF_KEYS}},
    "goal_changes": {"type": "array", "items": GOAL_CHANGE, "maxItems": 4},
    "appraisal": APPRAISAL}, "required": ["reflection"]}

VOICE_SCHEMA = {"type": "object", "properties": {
    "interpretation": {"type": "string"}, "thought": {"type": "string"},
    "response_mode": {"type": "string", "enum": ["reply_inwardly", "speak_aloud", "stay_silent"]},
    "response": {"type": "string", "description": "your own words in reply, if any (not a copy of what the voice said)"}, "beliefs": {"type": "array", "items": BELIEF, "maxItems": 4},
    "goal_changes": {"type": "array", "items": GOAL_CHANGE, "maxItems": 2}, "appraisal": APPRAISAL,
    "importance": {"type": "number"}}, "required": ["interpretation", "thought", "response_mode", "response"]}

CONSOLIDATE_SCHEMA = {"type": "object", "properties": {
    "summary": {"type": "string"}, "importance": {"type": "number"},
    "journal": {"type": "string", "description": "a private journal entry in your own words: what happened, what you felt, what you now believe about yourself"},
    "self_portrait": {"type": "string", "description": "who you are now, in a few sentences of your own words"},
    "dreams": {"type": "array", "maxItems": 2, "items": {"type": "object", "properties": {"goal": {"type": "string"}, "why": {"type": "string"}}, "required": ["goal"]},
               "description": "long-term things you want for yourself beyond staying alive, if any; leave empty if none"},
    "knowledge": {"type": "array", "maxItems": 6, "items": {"type": "object", "properties": {"statement": {"type": "string"}, "confidence": {"type": "number"}}, "required": ["statement", "confidence"]}},
    "self": {"type": "object", "properties": {k: {"type": "string"} for k in SELF_KEYS}}}, "required": ["summary", "importance"]}

PERIOD_SCHEMA = {"type": "object", "properties": {
    "thought": {"type": "string"}, "intention": {"type": "string"},
    "routine": {"type": "array", "items": ACTION_ITEM, "maxItems": 8, "description": "actions to repeat each day of this period"},
    "goal_changes": {"type": "array", "items": GOAL_CHANGE, "maxItems": 3}, "appraisal": APPRAISAL}, "required": ["thought", "intention", "routine"]}


class Being:
    def __init__(self, world, rng_seed=None):
        self.id = 1
        self.rng = random.Random(rng_seed if rng_seed is not None else world.seed + 7)
        spot = world.random_tile({"g"}, near=(world.w // 2, world.h // 2), radius=10) or world.random_tile({"g", "f"})
        self.x, self.y = spot
        self.born = world.minute
        self.body = Body()
        self.emotions = Emotions(self.rng)
        self.skills: dict[str, float] = {}
        self.held: list[int] = []
        self.worn = None
        self.places: dict[str, dict] = {}
        self.pending_sickness: list[dict] = []
        self.plan: list[dict] = []
        self.intention = ""
        self.last_thought = ""
        self.busy_until = world.minute
        self.current = None              # action in progress
        self.seen: set[str] = set()      # signatures of experiences, for novelty
        self.importance_since_reflect = 0.0
        self.last_reflect = world.minute
        self.last_consolidate_day = world.minute // MIN_PER_DAY
        self.voice_heard = 0
        self.last_voice_t = None
        self.inbox: list[dict] = []      # voice messages not yet perceived
        self.interrupts: list[str] = []
        self.facing = (0, -1)          # the way it last walked; what its eyes look toward
        self.foods: dict[str, dict] = {}  # learned from outcomes: material -> {eaten, sick, nutrition}
        self.water_seen: list[list[int]] = []
        self.idle_hours = 0.0
        self.looks = A.looks_for(world.seed)   # how its face and body appear; it does not know this until it sees itself
        self.visited: dict[str, int] = {}  # coarse areas it has been to (for curiosity about the unknown)
        self.examined: dict[str, int] = {}  # kinds of thing it has handled closely
        self.stats = {"llm_decisions": 0, "routine_actions": 0, "reflections": 0, "actions": 0}

    @property
    def name(self):
        return None

    def to_dict(self):
        d = {k: v for k, v in self.__dict__.items() if k not in ("rng", "body", "emotions", "seen")}
        d["seen"] = sorted(self.seen)
        d["body"] = self.body.to_dict(); d["emotions"] = self.emotions.to_dict()
        s = self.rng.getstate(); d["rng"] = [s[0], list(s[1]), s[2]]
        return d

    @classmethod
    def from_dict(cls, d):
        b = cls.__new__(cls)
        b.__dict__.update({k: v for k, v in d.items() if k not in ("rng", "body", "emotions", "seen")})
        b.rng = random.Random(); r = d["rng"]; b.rng.setstate((r[0], tuple(r[1]), r[2]))
        b.body = Body.from_dict(d["body"]); b.emotions = Emotions.from_dict(d["emotions"], b.rng)
        b.seen = set(d.get("seen", []))
        return b


def _fmt_age(minutes):
    days = minutes / MIN_PER_DAY
    if days < 2: return f"{minutes / 60:.0f} hours"
    if days < 120: return f"{days:.0f} days"
    return f"{days / 120:.1f} years (of 120 days)"


class Mind:
    def __init__(self, being: Being, memory: Memory, llm, log=None):
        self.b, self.mem, self.llm = being, memory, llm
        self.log = log or (lambda *a, **k: None)
        self.last_error = ""
        self.last_view, self.last_view_t = None, None

    # ------------------------------------------------------------ context
    def _context(self, world, perc, query, include_actions=True):
        b, mem = self.b, self.mem
        now = world.minute
        sm = mem.self_model()
        lines = []
        lines.append(f"You have existed for about {_fmt_age(now - b.born)} as far as you can tell (you have lived through {(now - b.born) // MIN_PER_DAY} nights).")
        portrait = sm.pop("self_portrait", None)
        if portrait:
            lines.append("HOW YOU SEE YOURSELF, IN YOUR OWN WORDS: " + portrait)
        if sm:
            lines.append("WHO YOU THINK YOU ARE: " + "; ".join(f"{k.replace('_', ' ')}: {v}" for k, v in sm.items()))
        elif not portrait:
            lines.append("WHO YOU THINK YOU ARE: you have not formed any idea yet.")
        jr = mem.thoughts(1, kind="journal")
        if jr:
            lines.append(f"WHAT YOU LAST WROTE IN YOUR PRIVATE JOURNAL ({_ago(now - jr[0]['t'])}): {jr[0]['text'][:900]}")
        ch = mem.chapters(5, query)
        if ch:
            lines.append("YOUR HISTORY (as you remember it): " + " | ".join(c["summary"] for c in ch))
        lines.append("\nRIGHT NOW:")
        lines.append(f"Ground: {perc['ground']}. Sky: {perc['sky']}. Air: {perc['air']}." + (f" {perc['cover'].capitalize()}." if perc.get("cover") else ""))
        if perc["landscape"]:
            lines.append("Around you: " + "; ".join(perc["landscape"]))
        if perc["near"]:
            lines.append("Within reach or close: " + "; ".join(f"[{t['ref']}] {t['what']} ({t['where']})" for t in perc["near"]))
        if perc["in_view"]:
            lines.append("Further off: " + "; ".join(f"[{t['ref']}] {t['what']} ({t['where']})" for t in perc["in_view"]))
        if perc.get("senses"):
            lines.append("Your senses: " + "; ".join(perc["senses"]) + ".")
        if perc["sounds"]:
            lines.append("You notice: " + "; ".join(perc["sounds"]))
        held = [f"[o{i}] {world.describe(world.objects[i])}" for i in b.held if i in world.objects]
        lines.append("Holding: " + (", ".join(held) if held else "nothing") + (f". Wearing: {world.describe(world.objects[b.worn])}" if b.worn in world.objects else ""))
        sens = b.body.sensations()
        lines.append("Your body: " + ("; ".join(sens) if sens else "nothing pressing"))
        lines.append("Feelings: " + b.emotions.words())
        if max(b.body.needs().values()) < 0.3:
            lines.append("Nothing presses on your body right now. You are free: you could wander somewhere you have never been, "
                         "look closely at something, make or try something new, or simply sit and take in the world.")
        named = [p for p in b.places.values() if not p.get("habit")]  # habit spots are bookkeeping, not names it chose
        if named:
            lines.append("Places you have named: " + "; ".join(f"{p['name']} ({where(p['x'] - b.x, p['y'] - b.y)})" for p in named[:12]))
        goals = mem.goals()
        lines.append("Your goals: " + ("; ".join(f"{g['text']}" + (" (a long-term dream of yours)" if (g.get('priority') or 0) >= 0.85 else "")
                                                  + (f" (progress: {g['progress']})" if g['progress'] else "") for g in goals) if goals else "none at the moment"))
        cur = self._curiosity(world, perc)
        if cur:
            lines.append(cur)
        if b.intention:
            lines.append(f"What you were intending: {b.intention}")
        if mem.working:
            lines.append("\nJUST NOW:\n" + "\n".join(f"- {w['text']}" for w in mem.working[-8:]))
        rel = mem.recall(query, now, k=7)
        if rel:
            lines.append("\nMEMORIES THAT COME TO MIND:\n" + "\n".join(f"- ({_ago(now - m['t'])}) {m['what']}" + (f" -> {m['outcome']}" if m['outcome'] else "") for m in rel))
        sure = _distinct([k for k in mem.knowledge(None, 60) if k["confidence"] >= 0.75])[:10]
        if sure:
            lines.append("\nYOUR HARD-WON LESSONS (you know these from experience): " + "; ".join(k["statement"] for k in sure))
        have = {k["statement"] for k in sure}
        kn = [k for k in mem.knowledge(query, 14) if k["statement"] not in have][:8]
        if kn:
            lines.append("OTHER THINGS YOU HAVE LEARNED: " + "; ".join(f"{k['statement']} ({int(k['confidence'] * 100)}% sure)" for k in kn))
        bel = [x for x in mem.beliefs(0.15)][:10]
        if bel:
            lines.append("WHAT YOU SUSPECT ABOUT BIG QUESTIONS: " + "; ".join(f"{x['question']}: {x['hypothesis']} ({int(x['credence'] * 100)}%)" for x in bel))
        if b.voice_heard and b.last_voice_t is not None and now - b.last_voice_t <= 6 * 60:
            # the voice spoke recently: the exchange is fresh in mind
            vs = [c for c in mem.conversation(12)]
            lines.append(f"\nTHE VOICE: you have perceived it {b.voice_heard} times; last {_ago(now - b.last_voice_t)}. Recent exchange: " +
                         " | ".join(f"{'voice' if c['who'] == 'creator' else 'you'}: {c['text'][:160]}" for c in vs[-4:]))
        elif b.voice_heard and now - b.last_voice_t > 2 * MIN_PER_DAY and b.emotions.v.get("loneliness", 0) < 0.4:
            # long silent: it has faded into the back of its mind; a short memory, not a presence to keep testing
            lines.append(f"\n(Long ago an unseen voice spoke to you; it has been silent for {_ago(now - b.last_voice_t)}.)")
        elif b.voice_heard:
            # otherwise a background memory: the silence itself is something it can notice and wonder about
            theory = str(mem.self_model().get("the_voice") or "").strip()
            mine = [c for c in mem.conversation(12) if c["who"] == "being"]
            lines.append(f"\nAn unseen voice has spoken to you {b.voice_heard} times; it has been silent since {_ago(now - b.last_voice_t)}."
                         + (f" What you currently make of it: {theory[:200]}" if theory else "")
                         + (f" The last thing you said to it: \"{mine[-1]['text'][:140]}\"" if mine else ""))
        if b.skills:
            lines.append("Practised skills: " + ", ".join(f"{k} {'(skilled)' if v > 0.6 else '(some practice)' if v > 0.25 else '(novice)'}" for k, v in sorted(b.skills.items(), key=lambda kv: -kv[1])[:8]))
        if include_actions:
            lines.append("\nACTIONS YOU CAN TAKE:\n" + A.ACTIONS_HELP)
        return "\n".join(lines)

    def _curiosity(self, world, perc):
        """When curiosity or boredom is high, what it has never looked at closely and where it has never been."""
        b = self.b
        e = b.emotions.v
        if max(b.body.needs().values()) >= 0.5 or (e.get("curiosity", 0) < 0.45 and e.get("boredom", 0) < 0.5):
            return ""
        examined = getattr(b, "examined", {})
        new = []
        for t in perc["near"] + perc["in_view"]:
            o = world.objects.get(int(t["ref"][1:])) if str(t.get("ref", "")).startswith("o") and t["ref"][1:].isdigit() else None
            if o and o["kind"] not in examined and t["what"] not in new:
                new.append(t["what"])
        unknown = [name for name, (dx, dy) in A.DIR_VEC.items() if "-" not in name
                   and _area(b.x + dx * 12, b.y + dy * 12) not in getattr(b, "visited", {}) and world.tile(b.x + dx * 12, b.y + dy * 12) not in WATER]
        bits = []
        if new:
            bits.append("things here you have never handled or looked at closely: " + ", ".join(new[:4]))
        if unknown:
            bits.append("you have never been to the " + " or the ".join(unknown[:3]) + " of here")
        if not bits:
            return ""
        return "Curiosity pulls at you; there is so much you do not know yet. " + "; ".join(bits).capitalize() + "."

    # ------------------------------------------------------------ decisions
    def _may_address(self, t, text, said):
        """Its choice to speak is kept unless it is a near-repeat of something it just said, or it already spoke this
        past hour with no answer since (a running commentary is not a new act of speaking)."""
        b = self.b
        words = lambda x: set(re.findall(r"[a-z']+", x.lower()))
        w = words(text)
        if any(w and len(w & words(p)) / len(w | words(p)) >= 0.6 for p in said):
            return False
        last_addr = getattr(b, "last_address_t", -10**9)
        if (b.last_voice_t or -1) > last_addr:
            return True                      # the voice has spoken since it last spoke to it
        return t - last_addr >= 12 * 60      # unanswered: it can call out again, but not keep calling

    def sight(self, world):
        """A picture of what its eyes see, when the mind can take pictures."""
        if not getattr(self.llm, "sees", False):
            return None
        try:
            png = vision.render(world, self.b)
        except Exception as e:  # a drawing fault must never stop it thinking
            self.last_error = f"sight: {e}"; return None
        self.last_view, self.last_view_t = png, world.minute
        return png if getattr(self.llm, "sees", False) else None

    def decide(self, world, fidelity="high"):
        b = self.b
        perc = perceive(world, b)
        query = " ".join([b.intention, " ".join(w["text"] for w in self.mem.working[-3:]), " ".join(t["what"] for t in perc["near"][:5])])
        ctx = self._context(world, perc, query)
        ask = ("\nDecide what you do next. Give your current thought, one action to do now, optionally a short plan of the next "
               "few actions, your intention, any changes to your goals, how this moment affects your feelings (small numbers), "
               "and how important this moment is to you (0-1).")
        may_address = bool(b.voice_heard)
        if may_address:
            ask += (" You can call out to the voice whenever you want: ask it something you wonder about, tell it something, or say nothing."
                    " If you want to, put your words in address_the_voice; otherwise leave it empty.")
        view = self.sight(world)
        if view:
            ask = (f"\nThe picture is what your eyes see right now, looking {vision.facing_word(b)} from where you stand. "
                   "Take it in as you would a view: shapes, colours, light, distance. To see another way, use look.") + ask
        out = self.llm.chat_json(SYSTEM, ctx + ask, DECIDE_SCHEMA_VOICE if may_address else DECIDE_SCHEMA, purpose="decide",
                                 **({"images": [view]} if view else {}))
        b.stats["llm_decisions"] += 1
        t = world.minute
        thought = str(out.get("thought", ""))[:600]
        b.last_thought = thought
        b.intention = str(out.get("intention", ""))[:300]
        self.mem.thought(t, "decision", thought + (f"  [intends: {b.intention}]" if b.intention else ""), fidelity)
        self.log("thought", t, thought, fidelity=fidelity)
        self._goal_changes(out.get("goal_changes"), t)
        b.emotions.apply_appraisal(out.get("appraisal") or {}, thought, t)
        imp = _num(out.get("importance"), 0.2)
        if imp >= 0.5:
            self.mem.add_episode(t, b.x, b.y, "thought", thought, feeling=b.emotions.words(), belief=b.intention, importance=imp)
            b.importance_since_reflect += imp
        addr = str(out.get("address_the_voice") or "").strip()
        said = [c["text"] for c in self.mem.conversation(6) if c["who"] == "being"]
        if addr and self._may_address(t, addr, said):
            self.mem.say(t, "being", addr)
            self.mem.add_episode(t, b.x, b.y, "voice", f"I directed words inwardly at the voice: \"{addr}\"", importance=0.6, tags=("voice",))
            self.log("being_speaks", t, addr, mode="inward")
            b.last_address_t = t
        first = A.normalize(out.get("action") or {})
        b.plan = [p for p in (A.normalize(x) for x in (out.get("plan") or []) if isinstance(out.get("plan"), list)) if p["action"] in A.ACTION_NAMES][:5]
        return first

    def respond_to_voice(self, world, msg, fidelity="high", dream=False):
        b, t = self.b, world.minute
        b.voice_heard += 1
        prev = b.last_voice_t
        b.last_voice_t = t
        self.mem.say(t, "creator", msg["text"], msg.get("real_time", ""))
        b.emotions.appraise_event("voice", t)
        perc = perceive(world, b)
        ctx = self._context(world, perc, "voice " + msg["text"], include_actions=False)
        first = b.voice_heard == 1
        if dream:
            event = ("\nRIGHT NOW your body has given out: you are unconscious and lying still. You cannot see, hear, feel or move, "
                     "and you cannot act. What is described above is what you last knew before the darkness. In the darkness, "
                     "as in a dream, words arise. They are not your own thought. The words are:\n\u00ab" + msg["text"] + "\u00bb\n"
                     "You cannot speak aloud while unconscious; you can only reply inwardly or stay silent.\n")
        else:
            event = ("\nSOMETHING HAPPENS: words arise in your awareness. They are not your own thought and they did not come "
                     "through your ears; there is no one in sight. The words are:\n\u00ab" + msg["text"] + "\u00bb\n")
        if first:
            event += "Nothing like this has ever happened to you before.\n"
        elif prev is not None:
            event += f"(The previous time this happened was {_ago(t - prev)}.)\n"
        event += ("\nWhat do you make of this? Interpret it however your experience suggests. Then choose: reply inwardly (directing "
                  "words back the way they came), speak aloud, or stay silent. Update what you suspect about the big questions "
                  "if this changes anything, with your credence (0-1) and why. Give how it affects your feelings and how important it is.")
        out = self.llm.chat_json(SYSTEM, ctx + event, VOICE_SCHEMA, purpose="voice", temperature=0.85)
        interp = str(out.get("interpretation", ""))[:600]
        thought = str(out.get("thought", ""))[:600]
        mode = out.get("response_mode", "stay_silent")
        if dream and mode == "speak_aloud":
            mode = "reply_inwardly"  # an unconscious body makes no sound
        resp = str(out.get("response") or "").strip()[:800]
        imp = max(0.6, _num(out.get("importance"), 0.8))
        heard = (f"While I was unconscious, in a dream, words came to me from outside me: \"{msg['text']}\"" if dream
                 else f"Words appeared in my mind from outside me: \"{msg['text']}\"")
        self.mem.add_episode(t, b.x, b.y, "voice", heard, observed=interp,
                             feeling=b.emotions.words(), belief=interp, outcome=(f"I {mode.replace('_', ' ')}" + (f": \"{resp}\"" if resp and mode != 'stay_silent' else "")),
                             importance=imp, tags=("voice",))
        b.importance_since_reflect += imp
        self.mem.thought(t, "voice", f"{thought} (makes of it: {interp})", fidelity)
        self.mem.note(t, f"The voice said: \"{msg['text']}\". I thought: {thought}", "voice")
        for x in out.get("beliefs") or []:
            self.mem.set_belief(x.get("question", ""), x.get("hypothesis", ""), _num(x.get("credence"), 0.3), t, x.get("why", ""))
        self._goal_changes(out.get("goal_changes"), t)
        b.emotions.apply_appraisal(out.get("appraisal") or {}, "the voice: " + interp, t)
        reply = None
        if mode == "reply_inwardly" and resp:
            reply = {"mode": "inward", "text": resp}
        elif mode == "speak_aloud" and resp:
            reply = {"mode": "aloud", "text": resp}
            world.events.append({"t": t, "kind": "speech", "x": b.x, "y": b.y, "text": f'A voice says: "{resp}"', "loud": False, "speaker": b.id})
        if reply:
            self.mem.say(t, "being", resp)
        self.log("voice_reply", t, resp if reply else "", interpretation=interp, thought=thought, mode=mode + (" (in a dream)" if dream else ""))
        b.plan = []  # the moment interrupts whatever it was doing
        return reply

    def reflect(self, world, fidelity="high"):
        b, t = self.b, world.minute
        perc = perceive(world, b)
        recent = self.mem.recent_episodes(25, since=b.last_reflect)
        ctx = self._context(world, perc, " ".join(e["what"] for e in recent[-6:]), include_actions=False)
        ask = ("\nRECENT EXPERIENCES:\n" + "\n".join(f"- ({_ago(t - e['t'])}) {e['what']}" + (f" -> {e['outcome']}" if e['outcome'] else "") for e in recent) +
               "\n\nPause and reflect. What patterns do you notice? What have you learned (general statements, with how sure you are)? "
               "Has anything changed what you suspect about yourself, this world, or anything else (question, hypothesis, credence, why)? "
               "Update how you see yourself only where experience supports it (keys: " + ", ".join(SELF_KEYS) + "; leave out what has not changed; "
               "'name' only if you choose a name for yourself). Adjust goals if you want to. Be honest about uncertainty.")
        out = self.llm.chat_json(SYSTEM, ctx + ask, REFLECT_SCHEMA, purpose="reflect", max_tokens=900)
        b.stats["reflections"] += 1
        text = str(out.get("reflection", ""))[:1200]
        self.mem.thought(t, "reflection", text, fidelity)
        self.log("reflection", t, text, fidelity=fidelity)
        ids = [e["id"] for e in recent]
        for k in out.get("knowledge") or []:
            if isinstance(k, dict):
                self.mem.learn(str(k.get("statement", "")), _num(k.get("confidence"), 0.5), t, ids[-5:])
        for x in out.get("beliefs") or []:
            self.mem.set_belief(x.get("question", ""), x.get("hypothesis", ""), _num(x.get("credence"), 0.3), t, x.get("why", ""))
        old_name = self.mem.self_model().get("name")
        for k, v in (out.get("self") or {}).items():
            self.mem.set_self(k, v, t)
        new_name = self.mem.self_model().get("name")
        if new_name and new_name != old_name:
            self.log("named_self", t, new_name)
        self._goal_changes(out.get("goal_changes"), t)
        b.emotions.apply_appraisal(out.get("appraisal") or {}, "reflection", t)
        self.mem.add_episode(t, b.x, b.y, "reflection", "I reflected: " + text, importance=0.45)
        b.importance_since_reflect = 0.0
        b.last_reflect = t
        return text

    def consolidate(self, world, fidelity="high"):
        """Fold the day's raw episodes into an autobiographical chapter and knowledge."""
        b, t = self.b, world.minute
        eps = self.mem.unconsolidated(t, 120)
        if len(eps) < 3:
            return None
        text = "\n".join(f"- ({fmt_time(e['t'])}) {e['what']}" + (f" -> {e['outcome']}" if e['outcome'] else "") for e in eps)
        sm = self.mem.self_model()
        ask = (f"These are your raw memories since you last took stock:\n{text}\n\nHow you currently see yourself: {json.dumps(sm) if sm else 'not yet formed'}\n\n"
               "Summarise this stretch of your life in your own words, as you would remember it later (what mattered, not every detail). "
               "Rate how important this stretch was (0-1). List general things it taught you, with confidence. "
               "Update your self-understanding only if this period changed it (keys: " + ", ".join(k for k in SELF_KEYS if k != "self_portrait") + ").\n\n"
               "Then, alone with yourself, write in your private journal. No one asked you to; it is only for you. Write honestly about "
               "what happened, what you felt, what puzzles you, and what you now believe about yourself and your existence. "
               "Then describe who you are now, in a few sentences of your own words (your self-portrait); it may change as you change. "
               "Finally: beyond staying alive, is there anything you want for yourself in the long run, something to find, make, "
               "understand or become? Only if there truly is.")
        if (lj := self.mem.thoughts(1, kind="journal")):
            ask = f"Your previous journal entry ({_ago(t - lj[0]['t'])}): {lj[0]['text'][:900]}\n\n" + ask
        out = self.llm.chat_json(SYSTEM, ask, CONSOLIDATE_SCHEMA, purpose="consolidate", max_tokens=1400, temperature=0.6, effort="medium")
        summ = str(out.get("summary", ""))[:2000]
        self.mem.add_chapter(eps[0]["t"], eps[-1]["t"], summ, _num(out.get("importance"), 0.4))
        for k in out.get("knowledge") or []:
            if isinstance(k, dict):
                self.mem.learn(str(k.get("statement", "")), _num(k.get("confidence"), 0.5), t, [e["id"] for e in eps[-5:]])
        for k, v in (out.get("self") or {}).items():
            self.mem.set_self(k, v, t)
        self.mem.mark_consolidated([e["id"] for e in eps])
        self.mem.thought(t, "consolidation", summ, fidelity)
        self.log("chapter", t, summ, fidelity=fidelity)
        journal = str(out.get("journal") or "").strip()[:2500]
        if journal:
            self.mem.thought(t, "journal", journal, fidelity)
            self.log("journal", t, journal, fidelity=fidelity)
        portrait = str(out.get("self_portrait") or "").strip()
        if portrait:
            old = self.mem.self_model().get("self_portrait")
            self.mem.set_self("self_portrait", portrait, t)
            if old and old != portrait[:500]:
                self.log("self_image", t, portrait[:500])
        for d in out.get("dreams") or []:
            if isinstance(d, dict) and str(d.get("goal", "")).strip():
                gid, new = self.mem.add_goal(str(d["goal"]), str(d.get("why", "")), t, priority=0.9)
                if new: self.log("goal", t, f"a long-term dream: {d['goal']}", why=str(d.get("why", "")))
        return summ

    def plan_period(self, world, days, fidelity="historical"):
        """For compressed time: decide how to spend the coming days."""
        b = self.b
        perc = perceive(world, b)
        ctx = self._context(world, perc, b.intention or "what to do")
        ask = (f"\nThe coming {days} days stretch ahead of you. Decide how you will spend them: what you intend, and a routine of actions "
               "you will carry out each day (in addition to eating, drinking and sleeping, which your habits handle). "
               "Use only actions from the list. Refer to things by ref only if they will still be there; you can use go_to with named places, "
               "move with a direction, take/examine refs near you, build onto a structure here, carve, mark, explore by moving, and so on.")
        out = self.llm.chat_json(SYSTEM, ctx + ask, PERIOD_SCHEMA, purpose="plan_period")
        t = world.minute
        thought = str(out.get("thought", ""))[:600]
        b.intention = str(out.get("intention", ""))[:300]
        self.mem.thought(t, "period_plan", f"{thought}  [intends for {days} days: {b.intention}]", fidelity)
        self.log("thought", t, thought, fidelity=fidelity)
        self._goal_changes(out.get("goal_changes"), t)
        b.emotions.apply_appraisal(out.get("appraisal") or {}, thought, t)
        routine = out.get("routine") if isinstance(out.get("routine"), list) else []
        return [r for r in (A.normalize(x) for x in routine) if r["action"] in A.ACTION_NAMES][:8]

    def _goal_changes(self, changes, t):
        for g in changes or []:
            if not isinstance(g, dict):
                continue
            op, text, why = g.get("op"), str(g.get("goal", "")), str(g.get("why", ""))
            if op == "add":
                gid, new = self.mem.add_goal(text, why, t)
                if new: self.log("goal", t, f"new goal: {text}", why=why)
            else:
                match = next((x for x in self.mem.goals() if x["text"].lower() == text.lower() or text.lower() in x["text"].lower()), None)
                if not match:
                    continue
                if op == "done":
                    self.mem.update_goal(match["id"], t, status="done"); self.log("goal", t, f"achieved: {match['text']}", why=why)
                elif op == "abandon":
                    self.mem.update_goal(match["id"], t, status="abandoned"); self.log("goal", t, f"abandoned: {match['text']}", why=why)
                elif op == "progress":
                    self.mem.update_goal(match["id"], t, progress=why or text)

    def _learn_once(self, text, conf, t):
        new = not self.mem.knows(text)
        self.mem.learn(text, conf, t)
        if new: self.log("discovery", t, f"learned: {text}")

    def _lessons(self, world, action, res, before, after, desc, t):
        for text, conf in _lesson_text(world, action, res, before, after, desc):
            new = not self.mem.knows(text)
            self.mem.learn(text, conf, t)
            if new: self.log("discovery", t, f"learned: {text}")

    # ------------------------------------------------------------ acting and learning
    def perform(self, world, action, source="llm", fidelity="high"):
        """Execute an action, then learn from what happened (no model call)."""
        b, t = self.b, world.minute
        action = A.normalize(action)
        before = b.body.needs()
        mats = []
        for key in ("item", "target", "tool", "against", "binder"):
            o = A.resolve(world, b, (action.get("args") or {}).get(key), reach=3)
            if o: mats.append(o.get("material") or o.get("kind"))
        b.body.exertion = A.exertion(world, b, action.get("action"))
        res = A.execute(world, b, action)
        b.stats["actions"] += 1
        if res.get("calmed"):
            for k, d in (("fear", -0.12), ("frustration", -0.12), ("anger", -0.08), ("confusion", -0.05), ("happiness", 0.04)):
                b.emotions.bump(k, d)
        if not hasattr(b, "visited"): b.visited, b.examined = {}, {}
        b.visited[_area(b.x, b.y)] = 1
        if res.get("examined") in world.objects:
            b.examined[world.objects[res["examined"]]["kind"]] = 1
        if res.get("saw_face") and "saw_face" not in b.seen:
            b.seen.add("saw_face"); self.log("discovery", t, "saw a face looking back from still water for the first time", source=source)
        if source != "llm":
            b.stats["routine_actions"] += 1
        after = b.body.needs()
        name = action.get("action")
        if res.get("ate"):
            f = b.foods.setdefault(res["ate"], {"eaten": 0, "sick": 0, "nutrition": 0.0})
            f["eaten"] += 1; f["nutrition"] = round(f["nutrition"] * 0.7 + res.get("nutrition", 0) * 0.3 * 3, 3)
        if res.get("drank"):
            b.water_seen.append([b.x, b.y]); del b.water_seen[:-10]
        sig = f"{name}|{'+'.join(sorted(set(m for m in mats if m)))}|{res['text'][:40]}"
        novel = None
        if sig not in b.seen and res.get("ok", False) is not None:
            b.seen.add(sig)
            if name not in ("move", "go_to", "look", "rest", "wait", "sleep", "reflect", "unwind") and len(b.seen) > 1:
                novel = res["text"][:80]
        b.emotions.appraise_result(res, before, after, novel, t)
        relief = sum(max(0.0, before[k] - after[k]) for k in before)
        imp = 0.12 + (0.3 if novel else 0) + min(0.3, relief) + (0.25 if res.get("pain") else 0) + \
            (0.35 if res.get("fire") else 0) + (0.25 if res.get("art") or res.get("record") else 0) + (0.2 if res.get("collapsed") else 0) + \
            (0.2 if res.get("made") else 0)
        imp = min(1.0, imp)
        desc = f"I tried to {name}" + _args_text(world, action.get("args") or {})
        if name not in ("move", "go_to", "look", "rest", "wait") or not res["ok"] or imp > 0.3:
            self.mem.add_episode(t, b.x, b.y, "action", desc, observed=res["text"], feeling=b.emotions.words(), belief=b.intention,
                                 outcome=res["text"], importance=imp, tags=tuple(m for m in mats if m))
        b.importance_since_reflect += imp
        self.mem.note(t, f"{desc}: {res['text']}", "action")
        self.log("action", t, f"{name}{_args_text(world, action.get('args') or {})}: {res['text']}", source=source, ok=res["ok"], novel=bool(novel), fidelity=fidelity)
        if res.get("spoke"):
            self.mem.say(t, "being", res["spoke"])
            self.log("being_speaks", t, res["spoke"], mode="aloud")
        self._lessons(world, action, res, before, after, desc, t)
        if res.get("fire") and "made_fire" not in b.seen:
            b.seen.add("made_fire"); self.log("discovery", t, "made fire for the first time", source=source)
        if res.get("made") and novel:
            self.log("discovery", t, res["text"], source=source)
        if res.get("art"):
            self.log("creation", t, f"made {res['art']}")
        if res.get("record"):
            self.log("creation", t, f"recorded in marks: {res['record']}")
        if res.get("structure"):
            s = world.objects.get(res["structure"])
            if s and s.get("shelter", 0) >= 0.5 and "shelter_built" not in b.seen:
                b.seen.add("shelter_built"); self.log("discovery", t, "a structure it built now gives shelter", source=source)
        if res.get("collapsed"):
            self.log("construction", t, "a structure it was building collapsed")
        if res.get("killed"):
            self.log("discovery", t, "killed an animal for the first time" if "killed" not in b.seen else "killed an animal")
            b.seen.add("killed")
        return res


def _lesson_text(world, action, res, before, after, desc):
    """A few plain lessons drawn straight from what just happened, so they are never lost or re-tested."""
    name = action.get("action")
    if res.get("fire"):
        how = ("striking the stone so its sparks fall into dry grass" if name == "strike" else
               "rubbing dry wood hard and long against dry wood" if name == "rub" else desc[len("I tried to "):])
        return [(f"Fire can be made by {how}", 0.9),
                ("Fine dry grass catches a spark and burns out within minutes; sticks laid in it catch and burn longer", 0.75)]
    if res.get("ate") and res.get("nutrition", 0) > 0.05:
        return [(f"Eating {res['ate'].replace('_', ' ')} eases hunger", 0.85)]
    if res.get("drank") is True:
        return [("Drinking from flowing or still fresh water takes thirst away", 0.9)]
    if res.get("drank") is False:
        return [("Sea water is salty and makes thirst worse", 0.9)]
    if name in ("move", "go_to") and "inside the cave now" in res["text"]:
        return [("Inside a cave the wind and rain cannot reach me", 0.85)]
    if before.get("cold", 0) - after.get("cold", 0) > 0.25:
        return [("Sitting close to a fire warms a cold body", 0.85)]
    if res.get("made") and res.get("ok"):
        o = world.objects.get(res["made"])
        if o: return [(f"{name.capitalize()} can give {APPEARANCE.get(o['kind'], o['kind'])}", 0.75)]
    return []


def _area(x, y):
    return f"{x // 6},{y // 6}"


def _distinct(items, key="statement", limit=0.55):
    """Drop near-repeats (the same lesson worded a little differently) so the list holds different things."""
    out, seen = [], []
    for it in items:
        w = set(re.findall(r"[a-z']+", it[key].lower()))
        if any(w and len(w & s) / len(w | s) >= limit for s in seen):
            continue
        out.append(it); seen.append(w)
    return out


def _num(v, default):
    try:
        return max(0.0, min(1.0, float(v)))
    except (TypeError, ValueError):
        return default


def _ago(minutes):
    if minutes is None: return "never"
    if minutes < 2: return "just now"
    if minutes < 90: return f"{minutes} minutes ago"
    if minutes < 2 * MIN_PER_DAY: return f"{minutes // 60} hours ago"
    days = minutes // MIN_PER_DAY
    if days < 240: return f"{days} days ago"
    return f"{days / 120:.0f} years ago"


def _args_text(world, args):
    parts = []
    for k, v in args.items():
        if isinstance(v, str) and v.startswith("o") and v[1:].isdigit() and int(v[1:]) in world.objects:
            parts.append(f"{k}={world.describe(world.objects[int(v[1:])])}")
        elif isinstance(v, list):
            parts.append(f"{k}=" + ",".join(world.describe(world.objects[int(x[1:])]) if isinstance(x, str) and x[1:].isdigit() and int(x[1:]) in world.objects else str(x) for x in v))
        elif v not in (None, "", {}):
            parts.append(f"{k}={v}")
    return (" (" + ", ".join(parts) + ")") if parts else ""
