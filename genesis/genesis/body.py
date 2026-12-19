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
        self.exertion = 1.0      # how hard the current activity works the body (1 = ordinary)
        self.calm = 0.0          # settled, drowsy state from winding down; makes sleep come sooner
        self.sleep_at = 0        # minute when sleep will come while lying down (0 = not lying down to sleep)
        self.sleep_q = 1.0       # how restful sleep is right now (0.25 poor .. 1.15 deep)
        self.sleep_trouble = []  # what is spoiling sleep right now
        self.slept_minutes = 0
        self.slept_quality = 0.0  # sum of quality x minutes this sleep

    # ------------------------------------------------------------ physiology
    def sleep_quality(self, world, x, y, fear=0.0):
        """How restful sleep is here and now, and what is spoiling it."""
        q, trouble = 1.0, []
        shelter = world.shelter_at(x, y)
        fire_near = any(max(abs(f["x"] - x), abs(f["y"] - y)) <= 1 for f in world.fires.values())
        if self.warmth < 0.3: q -= 0.35; trouble.append("the cold")
        elif self.warmth < 0.4: q -= 0.15; trouble.append("the chill")
        if self.warmth > 0.85: q -= 0.2; trouble.append("the heat")
        if self.wet > 0.5: q -= 0.25; trouble.append("being wet")
        if self.satiety < 0.15: q -= 0.2; trouble.append("hunger")
        if self.hydration < 0.15: q -= 0.15; trouble.append("thirst")
        if self.pain > 0.2: q -= 0.3 * self.pain; trouble.append("pain")
        if self.sickness > 0.2: q -= 0.25 * self.sickness; trouble.append("a sick stomach")
        if fear > 0.3: q -= 0.3 * (fear - 0.3) + 0.05; trouble.append("fear")
        if world.weather["kind"] == "storm" and shelter < 0.5: q -= 0.2; trouble.append("the storm")
        elif world.weather["kind"] in ("rain", "snow") and shelter < 0.5: q -= 0.1; trouble.append("the " + world.weather["kind"])
        if world.daylight() > 0.5 and shelter < 0.5: q -= 0.1; trouble.append("the daylight")
        if fire_near and self.warmth >= 0.35: q += 0.1
        if shelter >= 0.5: q += 0.05
        hut = world.hut_at(x, y)
        if hut and hut.get("floor", 0) >= 0.7: q += 0.05       # soft dry bedding, off the cold ground
        if hut and hut.get("door") and hut.get("walls", 0) >= 0.8: q += 0.05   # closed in, safe from the dark
        from .companion import dogs
        if any(max(abs(d["x"] - x), abs(d["y"] - y)) <= 1 and d.get("bond", 0) > 0.2 for d in dogs(world)): q += 0.05
        return max(0.25, min(1.15, q)), trouble

    def tick(self, minutes: int, world, x: int, y: int, worn_warmth: float = 0.0, active: bool = True, fear: float = 0.0):
        h = minutes / 60
        if self.sleep_at and world.minute >= self.sleep_at and not self.asleep:
            self.asleep, self.sleep_at = True, 0          # lying still, sleep finally comes
        work = max(0.3, self.exertion) if active else 1.0
        self.satiety = max(0.0, self.satiety - 0.012 * h * (1.3 * (0.6 + 0.4 * work) if active else 0.8))
        self.hydration = max(0.0, self.hydration - 0.02 * h * (1.4 if world.temperature(x, y) > 25 else 1.0) * (0.7 + 0.3 * work if active else 1.0))
        self.calm = max(0.0, self.calm - 0.4 * h)
        if self.asleep:
            self.sleep_q, self.sleep_trouble = self.sleep_quality(world, x, y, fear)
            self.energy = min(1.0, self.energy + 0.09 * h * self.sleep_q)
            self.slept_minutes += minutes; self.slept_quality += self.sleep_q * minutes
        else:
            self.energy = max(0.0, self.energy - (0.035 * work if active else 0.015) * h)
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
        hut = world.hut_at(x, y)
        ins = hut.get("insulation", 0) if hut else 0.0
        inside = 14 * hut.get("inside_heat", 0) * (0.3 + 0.7 * ins) if hut else 0.0   # a closed hut keeps a fire's warmth
        felt = t + 12 * worn_warmth + 6 * shelter + 10 * ins + inside - 10 * self.wet - 6 * world.weather["wind"] * (1 - max(shelter, ins))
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
            self.integrity = min(1.0, self.integrity + (0.03 * self.sleep_q if self.asleep else 0.012) * h)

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
        if self.calm > 0.4 and not s: s.append("you feel calm, slow and drowsy")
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
