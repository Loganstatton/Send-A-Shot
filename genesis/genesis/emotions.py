"""Emotional state: persistent numbers that rise and fall with events and
shape what the being does next.

Two sources move them:
1. Appraisal rules on concrete events (relief, pain, failure streaks,
   novelty, collapse, long silence...). These are computational, not text.
2. The mind's own appraisal of what something meant to it, reported by the
   language model as small bounded adjustments (e.g. how a message from the
   voice struck it). These are clamped and logged.

These states influence behaviour (prompt context, routine priorities, how far
it explores, how readily it acts on the voice). They are not evidence of
subjective feeling, and the interface never claims they are.
"""
from __future__ import annotations

EMOTIONS = ["happiness", "sadness", "fear", "anger", "curiosity", "loneliness", "hope", "confusion", "excitement",
            "frustration", "trust", "suspicion", "attachment", "awe", "gratitude", "boredom", "satisfaction", "existential_uncertainty"]
# trust, suspicion, attachment and gratitude are directed at the voice / presence

DECAY_PER_HOUR = {"excitement": 0.25, "fear": 0.15, "anger": 0.12, "confusion": 0.06, "awe": 0.05, "frustration": 0.05,
                  "happiness": 0.04, "sadness": 0.02, "satisfaction": 0.02, "boredom": 0.05, "curiosity": 0.03,
                  "hope": 0.01, "gratitude": 0.005, "loneliness": 0.0, "trust": 0.0, "suspicion": 0.0, "attachment": 0.0,
                  "existential_uncertainty": 0.002}


def clamp(v, lo=0.0, hi=1.0):
    return lo if v < lo else hi if v > hi else v


class Emotions:
    def __init__(self, rng):
        # temperament: small random differences, fixed at birth; not a personality script
        self.temperament = {"reactivity": round(rng.uniform(0.7, 1.3), 2), "openness": round(rng.uniform(0.7, 1.3), 2),
                            "sociality": round(rng.uniform(0.7, 1.3), 2), "persistence": round(rng.uniform(0.7, 1.3), 2)}
        self.v = {e: 0.0 for e in EMOTIONS}
        self.v.update(curiosity=0.4 * self.temperament["openness"], confusion=0.5, existential_uncertainty=0.3, trust=0.0, suspicion=0.0)
        self.baseline = {e: 0.0 for e in EMOTIONS}
        self.baseline.update(curiosity=0.25 * self.temperament["openness"], happiness=0.15)
        self.fail_streak = 0
        self.log: list[dict] = []  # notable changes

    def bump(self, name, amount, why="", t=None):
        if name not in self.v or not amount:
            return
        k = self.temperament["reactivity"] if amount > 0 and name in ("fear", "anger", "excitement", "sadness") else 1.0
        old = self.v[name]
        self.v[name] = round(clamp(old + amount * k), 4)
        if abs(self.v[name] - old) >= 0.08 and why:
            self.log.append({"t": t, "emotion": name, "from": round(old, 2), "to": round(self.v[name], 2), "why": why[:160]})
            del self.log[:-300]

    def decay(self, hours):
        for e, r in DECAY_PER_HOUR.items():
            if r:
                b = self.baseline.get(e, 0)
                self.v[e] = round(self.v[e] + (b - self.v[e]) * min(1.0, r * hours), 4)

    # ------------------------------------------------------------ appraisal rules
    def appraise_tick(self, hours, body_needs, idle, alone_hours, has_goal):
        """Slow drifts from bodily state and circumstances."""
        prev = getattr(self, "_prev_needs", None) or body_needs
        self._prev_needs = dict(body_needs)
        eased = {k: prev.get(k, 0) - v for k, v in body_needs.items()}
        if eased.get("cold", 0) > 0.2:
            self.bump("happiness", 0.15, "warmth returned to a cold body"); self.bump("fear", -0.1); self.bump("satisfaction", 0.08)
        if max(body_needs.values() or [0]) < 0.2 and self.v["fear"] < 0.2:
            self.bump("satisfaction", 0.01 * hours); self.bump("hope", 0.005 * hours)
        worst = max(body_needs.values()) if body_needs else 0
        if worst > 0.6:
            self.bump("sadness", 0.01 * hours); self.bump("happiness", -0.03 * hours); self.bump("fear", 0.01 * hours * worst)
        elif worst < 0.2:
            self.bump("happiness", 0.01 * hours)
        if idle and not has_goal:
            self.bump("boredom", 0.04 * hours / self.temperament["persistence"])
        else:
            self.bump("boredom", -0.05 * hours)
        # loneliness grows slowly in isolation; it is lower when the voice has been around recently
        self.bump("loneliness", 0.002 * hours * self.temperament["sociality"] if alone_hours > 24 else -0.01 * hours)
        if self.v["boredom"] > 0.5:
            self.bump("curiosity", 0.01 * hours)

    def appraise_result(self, res, before_needs, after_needs, novel, t):
        relief = sum(max(0.0, before_needs[k] - after_needs[k]) for k in before_needs)
        harm = sum(max(0.0, after_needs[k] - before_needs[k]) for k in ("pain", "sickness"))
        if relief > 0.15:
            self.bump("happiness", min(0.25, relief * 0.4), "relief of a bodily need", t)
            self.bump("satisfaction", min(0.2, relief * 0.2), "", t)
        if harm > 0.05 or res.get("pain"):
            self.bump("fear", min(0.3, (harm + res.get("pain", 0)) * 0.8), "was hurt", t)
            self.bump("happiness", -0.1)
        if not res.get("ok"):
            self.fail_streak += 1
            if self.fail_streak >= 3:
                self.bump("frustration", 0.05 * self.fail_streak / self.temperament["persistence"], f"{self.fail_streak} failures in a row", t)
        else:
            if self.fail_streak >= 3:
                self.bump("satisfaction", 0.15, "succeeded after repeated failure", t)
                self.bump("frustration", -0.2)
            self.fail_streak = 0
        if novel:
            self.bump("curiosity", 0.08 * self.temperament["openness"], f"something new: {novel}", t)
            self.bump("excitement", 0.12, f"something new: {novel}", t)
            self.bump("boredom", -0.2)
        if res.get("fire"):
            self.bump("awe", 0.2, "flame appeared", t); self.bump("excitement", 0.2)
        if res.get("collapsed"):
            self.bump("frustration", 0.2, "structure collapsed", t); self.bump("sadness", 0.1)
        if res.get("structure") and not res.get("collapsed"):
            self.bump("satisfaction", 0.04, "", t)
        if res.get("art"):
            self.bump("satisfaction", 0.12, f"made {res['art']}", t)

    def appraise_event(self, kind, t, **kw):
        if kind == "loud":
            self.bump("fear", 0.12, kw.get("text", "a sudden loud event"), t); self.bump("excitement", 0.08)
        elif kind == "unexplained":
            self.bump("confusion", 0.25, kw.get("text", "something without explanation"), t)
            self.bump("awe", 0.15); self.bump("fear", 0.08); self.bump("curiosity", 0.15)
            self.bump("existential_uncertainty", 0.06)
        elif kind == "voice":
            self.bump("confusion", 0.12, "a voice that is not its own", t); self.bump("curiosity", 0.12)
            self.bump("loneliness", -0.15); self.bump("excitement", 0.1)
        elif kind == "own_structure_lost":
            self.bump("sadness", 0.2, "lost something it built", t); self.bump("frustration", 0.15)
        elif kind == "collapse":
            self.bump("fear", 0.35, "its body gave out", t); self.bump("existential_uncertainty", 0.12)
        elif kind == "woke_from_collapse":
            self.bump("confusion", 0.3, "woke after losing consciousness", t); self.bump("existential_uncertainty", 0.1)
            self.bump("hope", 0.05)
        elif kind == "plant_grew_where_planted":
            self.bump("satisfaction", 0.2, "something it planted grew", t); self.bump("hope", 0.15); self.bump("excitement", 0.1)

    def apply_appraisal(self, deltas: dict, why: str, t):
        """Bounded adjustments reported by the mind's own interpretation."""
        if not isinstance(deltas, dict):
            return
        for k, d in deltas.items():
            if k in self.v and isinstance(d, (int, float)):
                self.bump(k, max(-0.3, min(0.3, float(d))), why, t)

    def top(self, n=6, thresh=0.15):
        return [(k, round(v, 2)) for k, v in sorted(self.v.items(), key=lambda kv: -kv[1]) if v >= thresh][:n]

    def words(self) -> str:
        parts = []
        for k, v in self.top(8, 0.12):
            lvl = "intense " if v > 0.7 else "strong " if v > 0.45 else "" if v > 0.25 else "faint "
            parts.append(lvl + k.replace("_", " ") + (" (toward the voice)" if k in ("trust", "suspicion", "attachment", "gratitude") else ""))
        return ", ".join(parts) or "calm"

    def to_dict(self):
        return {"temperament": self.temperament, "v": self.v, "baseline": self.baseline, "fail_streak": self.fail_streak, "log": self.log[-300:]}

    @classmethod
    def from_dict(cls, d, rng):
        e = cls(rng); e.temperament = d["temperament"]; e.v.update(d["v"]); e.baseline.update(d["baseline"])
        e.fail_streak = d.get("fail_streak", 0); e.log = d.get("log", []); return e
