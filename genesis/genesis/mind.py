"""Body, emotions and the embodied learner.

The body produces raw discomfort signals. It does not know what would relieve
them; neither does the learner, at first. The learner is a homeostatic,
curiosity-driven associative model: it records what actually happened to the
body after each (action, appearance) pair and predicts it next time. That is
the only place verified world knowledge lives.
"""
from __future__ import annotations

import math

from .world import clamp

CHANNELS = ["hunger", "thirst", "fatigue", "pain", "cold", "heat", "sickness", "wet", "loneliness"]

FELT = {  # how each channel feels from the inside; no causes, no remedies
    "hunger": ["a faint hollowness inside", "a hollow, gnawing ache in your middle",
               "a fierce, clawing emptiness in your middle that makes you weak"],
    "thirst": ["a slight dryness in your mouth", "your mouth and throat feel dry and tight",
               "your throat burns with dryness and your head throbs"],
    "fatigue": ["a little heaviness in your limbs", "your limbs feel heavy and slow",
                "an overwhelming heaviness pulls at your eyes and body"],
    "pain": ["a dull ache", "a sharp pain", "an agonising pain that fills your awareness"],
    "cold": ["your skin feels cool", "you shiver and your skin prickles",
             "you shake violently and your fingers are numb"],
    "heat": ["you feel warm", "heat presses on you and you are sweating",
             "you are dizzy and burning with heat"],
    "sickness": ["a slight unease inside", "nausea churns inside you",
                 "you are wracked by violent churning and weakness"],
    "wet": ["your surface is a little damp", "you are soaked and chilled", "you are drenched through"],
    "loneliness": ["a faint sense of something missing", "an aching emptiness when you are alone",
                   "a desperate longing for the other being"],
}


class Body:
    def __init__(self):
        self.hunger = 0.25
        self.thirst = 0.3
        self.fatigue = 0.15
        self.acute_pain = 0.0
        self.temp = 37.0
        self.health = 1.0
        self.injury = 0.0
        self.sickness = 0.0
        self.toxin = 0.0
        self.pathogen = 0.0
        self.incubation = 0
        self.wet = 0.0
        self.asleep = False
        self.alive = True
        self.cause_of_death = None
        self.insulation = 0.0  # from things draped over the body

    @property
    def pain(self):
        return clamp(self.acute_pain + self.injury * 0.8 + self.sickness * 0.3)

    def discomfort(self, loneliness=0.0):
        return {
            "hunger": self.hunger, "thirst": self.thirst, "fatigue": self.fatigue,
            "pain": self.pain, "cold": clamp((36.6 - self.temp) / 2.5),
            "heat": clamp((self.temp - 37.6) / 2.0), "sickness": self.sickness,
            "wet": self.wet, "loneliness": loneliness,
        }

    def hurt(self, amount, injury=0.0):
        self.acute_pain = clamp(self.acute_pain + amount)
        self.injury = clamp(self.injury + injury)

    def step(self, world, x, y, warmth, moving, in_water):
        """Advance physiology by one tick. Returns a cause of death or None."""
        if not self.alive:
            return None
        amb = world.ambient_temp(x, y) + warmth
        cover = world.cover(x, y)
        exposure = world.exposed_wetness(x, y)
        if in_water:
            self.wet = 1.0
        else:
            self.wet = clamp(self.wet + exposure * 0.05 - 0.006 - (0.02 if warmth > 4 else 0))
        eff = amb - 7 * self.wet * (1 - self.insulation) - 3 * world.weather["wind"] * (1 - cover)
        eff += 4 * self.insulation + (2 if moving else 0) + (3 if self.asleep and cover > 0.5 else 0)
        if eff < 12:
            self.temp -= (12 - eff) * 0.0006 * (1 - 0.6 * self.insulation)
        elif eff > 31:
            self.temp += (eff - 31) * 0.0007
        self.temp += (37.0 - self.temp) * 0.006  # metabolic regulation
        cold = self.temp < 36.3
        hot = self.temp > 37.8
        self.hunger = clamp(self.hunger + (1 / 3200) * (1.2 if cold else 1.0) * (1.15 if moving else 1.0))
        self.thirst = clamp(self.thirst + (1 / 1800) * (1.6 if hot else 1.0) * (1 + self.sickness))
        if self.asleep:
            self.fatigue = clamp(self.fatigue - 1 / 260)
        else:
            self.fatigue = clamp(self.fatigue + (1 / 1000) * (1.6 if in_water else 1.0) * (1.2 if moving else 0.8))
        # toxins act fast, pathogens are delayed: causality is not always immediate
        if self.toxin > 0:
            self.sickness = clamp(self.sickness + self.toxin * 0.03)
            self.toxin = max(0.0, self.toxin - 0.01)
        if self.pathogen > 0:
            self.incubation += 1
            if self.incubation > 240:
                self.sickness = clamp(self.sickness + self.pathogen * 0.004)
                self.pathogen = max(0.0, self.pathogen - 0.002)
        else:
            self.incubation = 0
        self.sickness = max(0.0, self.sickness - 0.0007)
        self.acute_pain = max(0.0, self.acute_pain - 0.03)
        if self.hunger < 0.9 and self.thirst < 0.9:
            self.injury = max(0.0, self.injury - 0.00025)
        dmg = 0.0
        if self.thirst > 0.85:
            dmg += (self.thirst - 0.82) * 0.0025
        if self.hunger > 0.9:
            dmg += (self.hunger - 0.88) * 0.003
        if self.temp < 35.0:
            dmg += (35.0 - self.temp) * 0.002
        if self.temp > 39.5:
            dmg += (self.temp - 39.5) * 0.003
        if self.sickness > 0.5:
            dmg += (self.sickness - 0.45) * 0.001
        if self.injury > 0.7:
            dmg += (self.injury - 0.65) * 0.002
        if in_water and world.tile(x, y) == "D" and self.fatigue > 0.85:
            dmg += 0.01
        if dmg == 0 and self.hunger < 0.6 and self.thirst < 0.6 and 36 < self.temp < 38.5:
            self.health = clamp(self.health + 0.0005)
        self.health = clamp(self.health - dmg)
        if self.fatigue >= 0.99 and not self.asleep:
            self.asleep = True  # the body gives out
        if self.health <= 0:
            self.alive = False
            worst = max([("thirst", self.thirst > 0.85), ("starvation", self.hunger > 0.9),
                         ("cold", self.temp < 35), ("heat", self.temp > 39.5),
                         ("sickness", self.sickness > 0.5), ("injury", self.injury > 0.7)],
                        key=lambda t: t[1])
            self.cause_of_death = worst[0] if worst[1] else "unknown"
            return self.cause_of_death
        return None

    def sensations(self, loneliness):
        out = []
        for ch, v in self.discomfort(loneliness).items():
            if v < 0.25:
                continue
            words = FELT[ch]
            out.append(words[0] if v < 0.5 else words[1] if v < 0.8 else words[2])
        if self.health < 0.4:
            out.append("a deep weakness, as if something inside you is fading")
        if not out:
            out.append("your body feels at ease")
        return out

    def to_dict(self):
        return dict(self.__dict__)

    @classmethod
    def from_dict(cls, d):
        b = cls()
        b.__dict__.update(d)
        return b


EMOTIONS = ["curiosity", "fear", "happiness", "sadness", "loneliness", "anger"]


class Emotions:
    """Six affect dimensions plus social attitudes toward the other being and the voice.

    Each emotion decays toward a baseline. Baselines drift slowly toward the
    lived average, so temperament (an anxious being, a curious one) emerges from
    history rather than being assigned.
    """

    def __init__(self):
        self.v = {"curiosity": 0.6, "fear": 0.1, "happiness": 0.3, "sadness": 0.1,
                  "loneliness": 0.1, "anger": 0.0}
        self.base = dict(self.v)
        self.trust_other = 0.5
        self.attachment = 0.0
        self.trust_voice = 0.5
        self.impression_other = ""
        self.impression_voice = ""
        self.self_name = ""

    def bump(self, name, amount):
        self.v[name] = clamp(self.v[name] + amount)

    def step(self, near_other, other_alive):
        for k in EMOTIONS:
            self.v[k] += (self.base[k] - self.v[k]) * 0.004
            self.base[k] += (self.v[k] - self.base[k]) * 0.00004
        if near_other and other_alive:
            self.v["loneliness"] = clamp(self.v["loneliness"] - 0.004 * (0.5 + self.attachment))
            self.attachment = clamp(self.attachment + 0.00003 * (0.5 + self.trust_other))
        else:
            self.v["loneliness"] = clamp(self.v["loneliness"] + 0.0006 * (0.3 + self.attachment * 2))

    def words(self):
        out = []
        for k in EMOTIONS:
            v = self.v[k]
            if v > 0.25:
                out.append(("strong " if v > 0.65 else "some ") + k)
        return ", ".join(out) or "calm"

    def to_dict(self):
        return dict(self.__dict__)

    @classmethod
    def from_dict(cls, d):
        e = cls()
        e.__dict__.update(d)
        return e


class Learner:
    """Associative outcome model over (action, appearance) keys.

    For each key it keeps the running mean of the body-change that followed
    (per discomfort channel), how often a new thing appeared, and short notes
    of outcomes. Values come only from experience or from watching the other
    being. Nothing is pre-seeded.
    """

    def __init__(self):
        self.stats = {}

    def update(self, key, effects, novel=None, weight=1.0, note=None, tick=0):
        s = self.stats.setdefault(key, {"n": 0.0, "own": 0, "seen": 0, "eff": {}, "novel": 0.0,
                                        "notes": [], "first": tick, "last": tick})
        s["n"] += weight
        if weight >= 1:
            s["own"] += 1
        else:
            s["seen"] += 1
        s["last"] = tick
        lr = weight / max(1.0, s["n"])
        for ch in CHANNELS:
            old = s["eff"].get(ch, 0.0)
            new = old + (effects.get(ch, 0.0) - old) * lr
            if abs(new) > 1e-4:
                s["eff"][ch] = round(new, 4)
            else:
                s["eff"].pop(ch, None)
        # an outcome is interesting the first times it appears, then familiar
        seen = s.setdefault("outcomes", {})
        nv = 0.0
        if novel:
            nv = 1.0 / (1.0 + seen.get(novel, 0))
            seen[novel] = seen.get(novel, 0) + 1
        s["novel"] += (nv - s["novel"]) * lr
        if note:
            s["notes"] = (s["notes"] + [note])[-3:]

    def delayed(self, key, ch, amount, weight=0.6, tick=0):
        """Credit a delayed outcome (e.g. sickness hours later) to an earlier act."""
        s = self.stats.get(key)
        if not s:
            return
        old = s["eff"].get(ch, 0.0)
        s["eff"][ch] = round(old + (amount - old) * weight / max(1.0, s["n"]), 4)
        s.setdefault("delayed", {})
        s["delayed"][ch] = round(s["delayed"].get(ch, 0.0) + amount, 3)

    def aggregates(self):
        """Action-level average effects and per-appearance familiarity.

        Lets experience generalise: if putting several things in the mouth
        eased the hollow ache, an untried thing in the mouth inherits a weak
        version of that expectation. Derived from experience only.
        """
        act, sig = {}, {}
        for key, s in self.stats.items():
            a, what = key.split("|", 1)
            tgt = what.split(">")[-1].split("@")[0]
            sig[tgt] = sig.get(tgt, 0.0) + s["n"]
            e = act.setdefault(a, {"n": 0.0, "eff": {}})
            e["n"] += 1
            for ch, d in s["eff"].items():
                e["eff"][ch] = e["eff"].get(ch, 0.0) + d
        for e in act.values():
            e["eff"] = {ch: d / e["n"] for ch, d in e["eff"].items()}
        return {"act": act, "sig": sig}

    def utility(self, key, urgency, curiosity, fear, agg=None, restless=0.0):
        s = self.stats.get(key)
        n = s["n"] if s else 0.0
        u = 0.0
        a, what = key.split("|", 1)

        def value(eff):
            v = 0.0
            for ch, d in eff.items():
                w = urgency.get(ch, 0.1)
                if ch in ("pain", "sickness") and d > 0:
                    w = max(w, 0.6 + 1.5 * fear)  # anticipated harm looms larger when afraid
                v -= w * d
            return v

        if s:
            u += value(s["eff"]) + s["novel"] * 0.35 * curiosity
        if agg and a in agg["act"] and n < 3:
            u += value(agg["act"][a]["eff"]) * 0.5 / (1.0 + n)
        sig_n = agg["sig"].get(what.split(">")[-1].split("@")[0], 0.0) if agg else 0.0
        nov = 0.25 / math.sqrt(1.0 + n) + 0.2 / math.sqrt(1.0 + sig_n)
        if a in ("explore", "approach", "flee", "call"):
            nov = 0.0  # movement is not itself a thing to be tried
        if ">" in what:
            nov *= 0.5  # combinations are many; each is individually less pulling
        # discomfort without a known remedy makes a being restless and inventive
        u += curiosity * nov * (1.0 + 0.8 * restless)
        return u, n

    def summary(self, key):
        s = self.stats.get(key)
        if not s:
            return None
        return s

    def to_dict(self):
        return self.stats

    @classmethod
    def from_dict(cls, d):
        l = cls()
        l.stats = d
        return l


def urgency(disc, fear):
    u = {}
    for ch, v in disc.items():
        u[ch] = 0.08 + 2.0 * v * v + 4.0 * v ** 4  # steep near the edge of survival
    u["pain"] = 0.4 + fear + 2 * disc["pain"]
    return u


def effect_words(eff):
    """Describe a learned effect in felt terms (no remedies or causes named)."""
    out = []
    names = {"hunger": "the hollow ache", "thirst": "the dryness in your throat",
             "fatigue": "the heaviness", "pain": "pain", "cold": "the cold", "heat": "the heat",
             "sickness": "the inner churning", "wet": "the wetness", "loneliness": "the emptiness of being alone"}
    for ch, d in sorted(eff.items(), key=lambda kv: -abs(kv[1])):
        if abs(d) < 0.01:
            continue
        if d < 0:
            out.append(f"{names[ch]} eased" + (" a lot" if d < -0.15 else ""))
        else:
            out.append(f"{names[ch]} grew" + (" sharply" if d > 0.15 else ""))
    return out
