"""The inhabitant's body: needs, sensations and recovery.

The body cannot die. Extreme hunger, cold or injury lead to weakness and, at
worst, a period of unconsciousness, after which it slowly recovers. The mind is
never told this; it can only find it out.
"""
from __future__ import annotations

from .world import MIN_PER_DAY, WATER


class Body:
    def __init__(self):
        self.energy = 0.9      # 1 rested .. 0 exhausted
        self.satiety = 0.7     # 1 full .. 0 starving
        self.hydration = 0.8   # 1 .. 0
        self.warmth = 0.6      # body comfort: 0 freezing .. 0.5 comfortable .. 1 overheating
        self.pain = 0.0
        self.sickness = 0.0
        self.integrity = 1.0   # physical condition; low means badly hurt
        self.wet = 0.0
        self.asleep = False
        self.unconscious_until = 0
        self.times_unconscious = 0
        self.carry_limit = 30.0  # kg

    # ------------------------------------------------------------ physiology
    def tick(self, minutes: int, world, x: int, y: int, worn_warmth: float = 0.0, active: bool = True):
        h = minutes / 60
        self.satiety = max(0.0, self.satiety - 0.012 * h * (1.3 if active else 0.8))
        self.hydration = max(0.0, self.hydration - 0.02 * h * (1.4 if world.temperature(x, y) > 25 else 1.0))
        if self.asleep:
            self.energy = min(1.0, self.energy + 0.09 * h)
        else:
            self.energy = max(0.0, self.energy - (0.035 if active else 0.015) * h)
        t = world.temperature(x, y)
        shelter = world.shelter_at(x, y)
        kind = world.weather["kind"]
        fire_near = any(max(abs(f["x"] - x), abs(f["y"] - y)) <= 1 for f in world.fires.values())
        if kind in ("rain", "storm", "snow") and shelter < 0.5 and not (fire_near and kind == "snow"):
            self.wet = min(1.0, self.wet + (0.1 if kind == "snow" else 0.3) * h)  # snow mostly stays on the surface
        else:
            self.wet = max(0.0, self.wet - 0.25 * h * (4 if fire_near else 2 if t > 15 else 1))  # a fire dries you fast
        if world.tile(x, y) in WATER:
            self.wet = 1.0
        felt = t + 12 * worn_warmth + 6 * shelter - 10 * self.wet - 6 * world.weather["wind"] * (1 - shelter)
        target = min(1.0, max(0.0, 0.5 + (felt - 18) / 30))
        self.warmth += (target - self.warmth) * min(1.0, 0.5 * h)
        # sickness passes slowly; pain fades
        self.sickness = max(0.0, self.sickness - 0.04 * h)
        self.pain = max(0.0, self.pain - 0.08 * h)
        # condition worsens under severe strain and recovers otherwise
        strain = 0.0
        if self.satiety < 0.05: strain += 0.01
        if self.hydration < 0.05: strain += 0.02
        if self.warmth < 0.12: strain += 0.02
        if self.warmth > 0.92: strain += 0.01
        if self.sickness > 0.6: strain += 0.01
        if strain:
            self.integrity = max(0.0, self.integrity - strain * h)
        elif self.satiety > 0.2 and self.hydration > 0.2:
            self.integrity = min(1.0, self.integrity + (0.03 if self.asleep else 0.012) * h)

    def check_collapse(self, now: int) -> bool:
        """Returns True if the body just collapsed (it does not die)."""
        if self.unconscious_until > now:
            return False
        if self.integrity <= 0.03 or self.energy <= 0.0:
            self.unconscious_until = now + (8 * 60 if self.integrity <= 0.03 else 4 * 60)
            self.asleep = True
            self.times_unconscious += 1
            return True
        return False

    def wake_from_collapse(self):
        # the body does not die; it pulls itself back together
        self.integrity = max(self.integrity, 0.25)
        self.satiety = max(self.satiety, 0.08)
        self.hydration = max(self.hydration, 0.1)
        self.warmth = max(self.warmth, 0.25)
        self.energy = max(self.energy, 0.3)
        self.asleep = False

    def unconscious(self, now: int) -> bool:
        return self.unconscious_until > now

    def hurt(self, amount: float):
        self.pain = min(1.0, self.pain + amount)
        self.integrity = max(0.0, self.integrity - amount * 0.5)

    # ------------------------------------------------------------ sensation
    def sensations(self) -> list[str]:
        s = []
        if self.satiety < 0.15: s.append("a deep gnawing emptiness in your belly, and weakness")
        elif self.satiety < 0.35: s.append("an empty, gnawing feeling in your belly")
        if self.hydration < 0.15: s.append("a burning dryness in your mouth and throat; your head swims")
        elif self.hydration < 0.35: s.append("your mouth is dry")
        if self.energy < 0.15: s.append("crushing heaviness; your eyes keep closing")
        elif self.energy < 0.35: s.append("heaviness in your limbs")
        if self.warmth < 0.15: s.append("you are shaking violently with cold")
        elif self.warmth < 0.3: s.append("you are cold")
        elif self.warmth > 0.88: s.append("you are overheating")
        elif self.warmth > 0.75: s.append("you are hot")
        if self.wet > 0.6: s.append("you are soaked")
        if self.pain > 0.5: s.append("sharp pain")
        elif self.pain > 0.15: s.append("an ache where you were hurt")
        if self.sickness > 0.4: s.append("nausea and cramping in your gut")
        elif self.sickness > 0.15: s.append("a queasy stomach")
        if self.integrity < 0.3: s.append("your whole body feels badly damaged")
        return s

    def needs(self) -> dict:
        """Urgency 0..1 of each need, used by the routine system and appraisal."""
        return {
            "hunger": max(0.0, 1 - self.satiety / 0.6), "thirst": max(0.0, 1 - self.hydration / 0.6),
            "fatigue": max(0.0, 1 - self.energy / 0.5), "cold": max(0.0, (0.35 - self.warmth) / 0.35),
            "heat": max(0.0, (self.warmth - 0.75) / 0.25), "pain": self.pain, "sickness": self.sickness,
        }

    def to_dict(self):
        return dict(self.__dict__)

    @classmethod
    def from_dict(cls, d):
        b = cls(); b.__dict__.update(d); return b
