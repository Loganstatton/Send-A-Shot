"""The physical world of Genesis.

Everything here is mechanics, not knowledge. Objects carry physical
properties (mass, hardness, dryness, nutrition, toxicity...), and the rules
below decide what happens when those properties meet: friction makes heat,
dry flammable things ignite above a threshold, rain cools and wets, fire
spreads and consumes fuel, food spoils, animals graze, breed, hunt and flee.

Nothing in this module knows anything about the agents' minds. The agents
only ever receive what perception.py renders from this state.
"""
from __future__ import annotations

import math
import random
from collections import defaultdict

DAY = 1440  # ticks per simulated day (1 tick = 1 simulated minute)

# Terrain codes (single characters so the map serialises compactly).
DEEP, SHALLOW, RIVER, SAND, GRASS, SOIL, FOREST, HILL, ROCK, CAVE, BURNT = (
    "D", "S", "R", "s", "g", "d", "f", "h", "m", "c", "b")
WATER = {DEEP, SHALLOW, RIVER}
MOVE_COST = {DEEP: 3, SHALLOW: 2, RIVER: 2, SAND: 1, GRASS: 1, SOIL: 1,
             FOREST: 2, HILL: 2, ROCK: 4, CAVE: 1, BURNT: 1}
SEASONS = ["spring", "summer", "autumn", "winter"]

# Physical item templates. Every value is a physical property; none of them is
# a recipe. "pliable" things can bind, "hardness" resists and transmits force,
# "brittle" things fracture into sharp pieces, "flammability" is how readily
# dry material sustains combustion.
ITEMS = {
    "branch":        dict(material="wood", mass=1.4, hardness=0.4, length=1.2, flammability=0.6),
    "stone":         dict(material="stone", mass=2.0, hardness=0.9, length=0.3),
    "flint":         dict(material="stone", mass=1.0, hardness=0.95, length=0.25, brittle=1.0),
    "flake":         dict(material="stone", mass=0.2, hardness=0.9, sharpness=0.85, length=0.15),
    "grass_tuft":    dict(material="plant", mass=0.1, hardness=0.05, pliable=0.9, flammability=0.95, nutrition=0.005),
    "berry_red":     dict(material="plant", mass=0.05, nutrition=0.07, hydration=0.02),
    "berry_purple":  dict(material="plant", mass=0.05, nutrition=0.03, hydration=0.02, toxicity=0.35),
    "fruit":         dict(material="plant", mass=0.3, nutrition=0.14, hydration=0.06),
    "mushroom_brown": dict(material="fungus", mass=0.1, nutrition=0.06),
    "mushroom_pale": dict(material="fungus", mass=0.1, nutrition=0.05),  # toxicity rolled per item
    "meat":          dict(material="flesh", mass=1.0, nutrition=0.3, pathogen=0.55, spoil=0.0),
    "fish":          dict(material="flesh", mass=0.6, nutrition=0.2, pathogen=0.3, spoil=0.0),
    "bone":          dict(material="bone", mass=0.4, hardness=0.7, length=0.5, sharpness=0.2),
    "hide":          dict(material="hide", mass=1.0, pliable=0.7, insulation=0.5, flammability=0.2),
    "ash":           dict(material="ash", mass=0.05),
}
ANIMALS = {
    "rabbit": dict(hp=0.3, speed=2, flee=4, meat=1, mass=2.5),
    "deer":   dict(hp=1.2, speed=2, flee=6, meat=4, mass=40),
    "wolf":   dict(hp=1.0, speed=1, flee=0, meat=2, mass=30),
    "fish":   dict(hp=0.2, speed=3, flee=1, meat=1, mass=0.6),
}
NEIGH8 = [(-1, -1), (0, -1), (1, -1), (-1, 0), (1, 0), (-1, 1), (0, 1), (1, 1)]


def clamp(v, lo=0.0, hi=1.0):
    return lo if v < lo else hi if v > hi else v


class ValueNoise:
    def __init__(self, seed, scale):
        self.seed = seed
        self.scale = scale

    def _h(self, x, y):
        n = (x * 374761393 + y * 668265263 + self.seed * 2147483647) & 0xFFFFFFFF
        n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
        return ((n ^ (n >> 16)) & 0xFFFF) / 65535.0

    def at(self, x, y):
        x /= self.scale
        y /= self.scale
        x0, y0 = math.floor(x), math.floor(y)
        fx, fy = x - x0, y - y0
        sx, sy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
        a, b = self._h(x0, y0), self._h(x0 + 1, y0)
        c, d = self._h(x0, y0 + 1), self._h(x0 + 1, y0 + 1)
        return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy


def fractal(seed, x, y, scale, octaves=4):
    total, amp, norm = 0.0, 1.0, 0.0
    for o in range(octaves):
        total += ValueNoise(seed + o * 101, scale / (2 ** o)).at(x, y) * amp
        norm += amp
        amp *= 0.5
    return total / norm


class World:
    def __init__(self, seed=1, w=112, h=84, season_days=6):
        self.seed = seed
        self.w, self.h = w, h
        self.season_days = season_days
        self.rng = random.Random(seed)
        self.tick = 6 * 60  # begin at dawn of day 0
        self.things = {}
        self.grid = defaultdict(set)
        self.next_id = 1
        self.events = []  # world-level events for this tick: dicts consumed by sim
        self.weather = {"state": "clear", "wind": 0.2, "since": 0}
        self.dryness = 0.5
        self.burnt_at = {}
        self.terrain = []
        self.elev = []
        self.grass = []
        self._generate()

    # ------------------------------------------------------------------ time
    @property
    def day(self):
        return self.tick // DAY

    @property
    def hour(self):
        return (self.tick % DAY) / 60.0

    @property
    def season(self):
        return SEASONS[(self.day // self.season_days) % 4]

    @property
    def daylight(self):
        h = self.hour
        if 7 <= h <= 18:
            v = 1.0
        elif 5 <= h < 7:
            v = (h - 5) / 2
        elif 18 < h <= 20:
            v = 1 - (h - 18) / 2
        else:
            v = 0.0
        if self.weather["state"] in ("rain", "snow"):
            v *= 0.75
        elif self.weather["state"] == "storm":
            v *= 0.5
        return v

    def ambient_temp(self, x=None, y=None):
        base = {"spring": 12, "summer": 24, "autumn": 11, "winter": -1}[self.season]
        diurnal = 6 * math.cos((self.hour - 15) / 24 * 2 * math.pi)
        wx = {"clear": 0, "cloudy": -1.5, "rain": -3, "storm": -5, "snow": -3}[self.weather["state"]]
        t = base + diurnal + wx
        if x is not None:
            t -= 8 * max(0.0, self.elev[self.idx(x, y)] - 0.6)
            if self.terrain[self.idx(x, y)] == CAVE:
                t = 0.4 * t + 0.6 * 11  # caves are buffered toward ~11C
        return t

    # --------------------------------------------------------------- terrain
    def idx(self, x, y):
        return y * self.w + x

    def inside(self, x, y):
        return 0 <= x < self.w and 0 <= y < self.h

    def tile(self, x, y):
        return self.terrain[self.idx(x, y)]

    def set_tile(self, x, y, t):
        self.terrain[self.idx(x, y)] = t

    def _generate(self):
        w, h, s = self.w, self.h, self.seed
        for y in range(h):
            for x in range(w):
                e = fractal(s, x, y, 40)
                # mountains rise toward one edge so the world has structure
                e = 0.75 * e + 0.25 * fractal(s + 7, x, y, 90, 2)
                self.elev.append(e)
        lo, hi = min(self.elev), max(self.elev)
        self.elev = [(e - lo) / (hi - lo) for e in self.elev]
        for y in range(h):
            for x in range(w):
                e = self.elev[self.idx(x, y)]
                m = fractal(s + 31, x, y, 28)
                if e < 0.2:
                    t = DEEP
                elif e < 0.27:
                    t = SHALLOW
                elif e < 0.31:
                    t = SAND
                elif e > 0.8:
                    t = ROCK
                elif e > 0.68:
                    t = HILL
                elif m > 0.56:
                    t = FOREST
                elif m < 0.33:
                    t = SOIL
                else:
                    t = GRASS
                self.terrain.append(t)
        # rivers: walk downhill from high ground to water
        for _ in range(3):
            cands = [(x, y) for y in range(h) for x in range(w)
                     if 0.66 < self.elev[self.idx(x, y)] < 0.78]
            if not cands:
                break
            x, y = self.rng.choice(cands)
            for _step in range(400):
                if self.tile(x, y) in (DEEP, SHALLOW):
                    break
                self.set_tile(x, y, RIVER)
                best = None
                for dx, dy in [(0, 1), (1, 0), (0, -1), (-1, 0)]:
                    nx, ny = x + dx, y + dy
                    if not self.inside(nx, ny):
                        continue
                    if self.tile(nx, ny) == RIVER:
                        continue
                    v = self.elev[self.idx(nx, ny)] + self.rng.random() * 0.03
                    if best is None or v < best[0]:
                        best = (v, nx, ny)
                if best is None:
                    break
                x, y = best[1], best[2]
        # caves where rock meets hill
        edge = [(x, y) for y in range(1, h - 1) for x in range(1, w - 1)
                if self.tile(x, y) in (ROCK, HILL)
                and any(self.tile(x + dx, y + dy) in (GRASS, FOREST, SOIL, SAND) for dx, dy in NEIGH8)]
        self.rng.shuffle(edge)
        for x, y in edge[:max(3, len(edge) // 40)]:
            self.set_tile(x, y, CAVE)
        self.grass = [0.8 if t in (GRASS, SOIL, FOREST) else 0.0 for t in self.terrain]
        self._populate()

    def _rand_tile(self, kinds, tries=500):
        for _ in range(tries):
            x, y = self.rng.randrange(self.w), self.rng.randrange(self.h)
            if self.tile(x, y) in kinds:
                return x, y
        return None

    def _populate(self):
        r = self.rng
        n = self.w * self.h
        for _ in range(n // 14):
            p = self._rand_tile({FOREST}) if r.random() < 0.8 else self._rand_tile({GRASS})
            if p:
                fruit = r.random() < 0.18
                self.add("tree", *p, fruit_tree=fruit, fruit=0, branches=r.randint(2, 6),
                         dryness=0.3, alive=True, mass=500)
        for _ in range(n // 90):
            p = self._rand_tile({GRASS, FOREST, SOIL})
            if p:
                self.add("bush_red", *p, berries=r.randint(0, 6), mass=50)
        for _ in range(n // 110):
            p = self._rand_tile({GRASS, FOREST, SOIL, SAND})
            if p:
                self.add("bush_purple", *p, berries=r.randint(0, 6), mass=50)
        for _ in range(n // 60):
            p = self._rand_tile({SOIL, SAND, HILL, GRASS, ROCK})
            if p:
                self.add_item("stone", *p)
        for _ in range(n // 220):
            p = self._rand_tile({HILL, ROCK, SAND})
            if p:
                self.add_item("flint", *p)
        for _ in range(n // 70):
            p = self._rand_tile({FOREST, GRASS})
            if p:
                self.add_item("branch", *p, dryness=r.uniform(0.3, 0.9), length=r.uniform(0.6, 1.8))
        for _ in range(n // 160):
            p = self._rand_tile({FOREST})
            if p:
                if r.random() < 0.5:
                    self.add_item("mushroom_brown", *p)
                else:
                    self.add_item("mushroom_pale", *p, toxicity=r.choice([0.0, 0.0, 0.45, 0.6]))
        for _ in range(8):
            p = self._rand_tile({HILL, ROCK, SAND})
            if p:
                self.add("boulder", *p, mass=300, hardness=0.95)
        for kind, count, where in (("rabbit", 18, {GRASS, SOIL, FOREST}),
                                   ("deer", 7, {GRASS, FOREST}),
                                   ("wolf", 3, {FOREST, HILL}),
                                   ("fish", 14, {DEEP, SHALLOW})):
            for _ in range(count):
                p = self._rand_tile(where)
                if p:
                    self.spawn_animal(kind, *p)

    # ---------------------------------------------------------------- things
    def add(self, kind, x, y, **props):
        tid = self.next_id
        self.next_id += 1
        th = {"id": tid, "kind": kind, "x": x, "y": y, "p": props, "held_by": None}
        self.things[tid] = th
        self.grid[(x, y)].add(tid)
        return th

    def add_item(self, kind, x, y, **override):
        props = dict(ITEMS[kind])
        props.setdefault("dryness", 0.5)
        props["item"] = True
        props.update(override)
        return self.add(kind, x, y, **props)

    def spawn_animal(self, kind, x, y):
        a = ANIMALS[kind]
        return self.add(kind, x, y, animal=True, hp=a["hp"], hunger=self.rng.uniform(0, 0.4),
                        cd=0, age=0, mass=a["mass"])

    def remove(self, tid):
        th = self.things.pop(tid, None)
        if th and th["held_by"] is None:
            self.grid[(th["x"], th["y"])].discard(tid)
        return th

    def move_thing(self, th, x, y):
        if th["held_by"] is None:
            self.grid[(th["x"], th["y"])].discard(th["id"])
            self.grid[(x, y)].add(th["id"])
        th["x"], th["y"] = x, y

    def at(self, x, y):
        return [self.things[i] for i in self.grid.get((x, y), ()) if i in self.things]

    def near(self, x, y, r):
        out = []
        for yy in range(max(0, y - r), min(self.h, y + r + 1)):
            for xx in range(max(0, x - r), min(self.w, x + r + 1)):
                ids = self.grid.get((xx, yy))
                if ids:
                    out.extend(self.things[i] for i in ids if i in self.things)
        return out

    def fire_at(self, x, y):
        for th in self.at(x, y):
            if th["kind"] == "fire":
                return th
        return None

    def cover(self, x, y):
        """Shelter from rain and wind, from terrain and things piled here."""
        if self.tile(x, y) == CAVE:
            return 1.0
        c = 0.0
        for th in self.at(x, y):
            p = th["p"]
            if p.get("item") and p.get("placed"):
                c += p.get("mass", 0) * (0.5 + p.get("length", 0))
            if th["kind"] == "tree" and p.get("alive"):
                c += 4 if self.season != "winter" else 1.5
        return clamp(c / 14.0)

    def exposed_wetness(self, x, y):
        p = {"rain": 0.6, "storm": 1.0, "snow": 0.4}.get(self.weather["state"], 0.0)
        return p * (1 - self.cover(x, y))

    # ------------------------------------------------------------ physics
    def emit(self, kind, **data):
        self.events.append(dict(kind=kind, tick=self.tick, **data))

    def ignite(self, x, y, fuel, cause):
        f = self.fire_at(x, y)
        if f:
            f["p"]["fuel"] += fuel
            return f
        f = self.add("fire", x, y, fuel=fuel, intensity=0.6, mass=0)
        self.emit("ignition", x=x, y=y, cause=cause)
        return f

    def friction(self, x, y, a, b, effort=1.0):
        """Rubbing thing a against thing b at tile (x, y). Returns heat added.

        Heat builds on the contact spot (stored on the tile-level 'rub' prop of
        the lower thing) and bleeds away each tick. Hard, dry, rough contacts
        build heat fastest; wet material barely warms. If heat passes an
        ignition point that depends on the dryness of available tinder, fire
        starts. No outcome is guaranteed: it depends on materials and weather.
        """
        pa, pb = a["p"], b["p"]
        dry = min(pa.get("dryness", 0.5), pb.get("dryness", 0.5))
        hard = (pa.get("hardness", 0.3) + pb.get("hardness", 0.3)) / 2
        both_wood = pa.get("material") == "wood" and pb.get("material") == "wood"
        gain = effort * 0.045 * hard * (dry ** 2) * (1.6 if both_wood else 0.6)
        if self.exposed_wetness(x, y) > 0.2:
            gain *= 0.2
        heat = pb.get("heat", 0.0) + gain
        pb["heat"] = heat
        pb["heat_tick"] = self.tick
        # what could catch? tinder on the tile, or the rubbed things themselves
        cands = [t for t in self.at(x, y) if t["p"].get("flammability")]
        for t in (a, b):
            if t["p"].get("flammability") and t not in cands:
                cands.append(t)
        for t in cands:
            p = t["p"]
            point = 1.0 + (1 - p.get("dryness", 0.5)) * 3 + (1 - p.get("flammability", 0)) * 2
            if heat > point:
                self.emit("friction_ignition", x=x, y=y, thing=t["kind"])
                self.ignite(x, y, 30 + 120 * p.get("flammability", 0), "friction")
                pb["heat"] = 0
                break
        return gain

    def _cool_things(self):
        for th in list(self.things.values()):
            p = th["p"]
            if p.get("heat") and self.tick - p.get("heat_tick", 0) > 2:
                p["heat"] = max(0.0, p["heat"] - 0.08)

    def _weather(self):
        r = self.rng
        st = self.weather["state"]
        season = self.season
        rainy = {"spring": 0.12, "summer": 0.06, "autumn": 0.14, "winter": 0.1}[season]
        roll = r.random()
        if st == "clear":
            nxt = "cloudy" if roll < 0.15 else "clear"
        elif st == "cloudy":
            if roll < rainy * 2.5:
                nxt = "storm" if r.random() < (0.35 if season == "summer" else 0.15) else "rain"
            elif roll < 0.45:
                nxt = "clear"
            else:
                nxt = "cloudy"
        elif st in ("rain", "snow"):
            nxt = "cloudy" if roll < 0.12 else st
        else:  # storm
            nxt = "rain" if roll < 0.2 else "storm"
        if nxt == "rain" and self.ambient_temp() < 0:
            nxt = "snow"
        if nxt != st:
            self.weather["state"] = nxt
            self.weather["since"] = self.tick
            self.emit("weather", state=nxt)
        self.weather["wind"] = clamp(self.weather["wind"] + r.uniform(-0.1, 0.1) +
                                     (0.1 if nxt == "storm" else -0.02), 0.05, 1)
        wet = {"rain": -0.05, "storm": -0.08, "snow": -0.03, "cloudy": 0.0, "clear": 0.02}[nxt]
        if season == "summer" and nxt == "clear":
            wet += 0.015
        self.dryness = clamp(self.dryness + wet, 0.05, 0.98)

    def _ecology(self):
        r = self.rng
        season = self.season
        growing = season in ("spring", "summer")
        for th in list(self.things.values()):
            k, p = th["kind"], th["p"]
            if k in ("bush_red", "bush_purple"):
                rate = 0.05 if growing else (0.02 if season == "autumn" else 0.0)
                if p["berries"] < 8 and r.random() < rate:
                    p["berries"] += 1
                if season == "winter" and p["berries"] > 0 and r.random() < 0.05:
                    p["berries"] -= 1
            elif k == "tree" and p.get("alive"):
                if p.get("fruit_tree"):
                    if season in ("summer", "autumn") and p["fruit"] < 6 and r.random() < 0.03:
                        p["fruit"] += 1
                    if season == "winter":
                        p["fruit"] = 0
                if p["branches"] < 8 and r.random() < 0.01:
                    p["branches"] += 1
                if (self.weather["state"] == "storm" or season == "autumn") and p["branches"] > 0 \
                        and r.random() < 0.01:
                    p["branches"] -= 1
                    nx, ny = th["x"] + r.randint(-1, 1), th["y"] + r.randint(-1, 1)
                    if self.inside(nx, ny) and self.tile(nx, ny) not in WATER:
                        self.add_item("branch", nx, ny, dryness=self.dryness * 0.6,
                                      length=r.uniform(0.5, 1.8))
                p["dryness"] = clamp(0.2 + self.dryness * 0.5)
            elif k == "tree" and not p.get("alive"):
                if season == "spring" and r.random() < 0.003:
                    p.update(alive=True, branches=1, dryness=0.3)
            elif p.get("item"):
                if th["held_by"] is None:
                    target = self.dryness if self.cover(th["x"], th["y"]) < 0.5 else 0.85
                    if self.fire_at(th["x"], th["y"]) or self._fire_adjacent(th["x"], th["y"]):
                        target = 1.0
                    p["dryness"] = clamp(p.get("dryness", 0.5) + (target - p.get("dryness", 0.5)) * 0.1)
                if "spoil" in p:
                    p["spoil"] += 0.004 * (1.5 if self.ambient_temp() > 15 else 0.6)
                    p["pathogen"] = clamp(p.get("pathogen", 0) + 0.003)
                    if p["spoil"] > 1.5:
                        self.remove(th["id"]) if th["held_by"] is None else None
            elif k == "carcass":
                p["rot"] = p.get("rot", 0) + 0.01
                if p["rot"] > 1.0 or p["meat"] <= 0:
                    self.remove(th["id"])
        # grass biomass and regrowth of burnt ground
        gr = 0.02 if growing else (0.004 if season == "autumn" else 0.0)
        for i, t in enumerate(self.terrain):
            if t in (GRASS, SOIL, FOREST):
                self.grass[i] = min(1.0, self.grass[i] + gr)
        for key, when in list(self.burnt_at.items()):
            if self.tick - when > DAY * 4 and growing and r.random() < 0.1:
                x, y = key
                self.set_tile(x, y, GRASS)
                del self.burnt_at[key]
        # mushrooms appear after rain in forests; finite stones are never respawned
        if self.weather["state"] in ("rain", "storm") and r.random() < 0.08:
            p = self._rand_tile({FOREST}, 50)
            if p:
                if r.random() < 0.5:
                    self.add_item("mushroom_brown", *p)
                else:
                    self.add_item("mushroom_pale", *p, toxicity=r.choice([0.0, 0.45, 0.6]))
        # animal breeding in spring
        if season == "spring":
            counts = defaultdict(int)
            for th in self.things.values():
                if th["p"].get("animal"):
                    counts[th["kind"]] += 1
            caps = {"rabbit": 30, "deer": 10, "wolf": 5, "fish": 24}
            for th in list(self.things.values()):
                k = th["kind"]
                if th["p"].get("animal") and counts[k] < caps[k] and th["p"]["hunger"] < 0.5 \
                        and r.random() < {"rabbit": 0.02, "deer": 0.006, "wolf": 0.003, "fish": 0.01}[k]:
                    self.spawn_animal(k, th["x"], th["y"])
                    counts[k] += 1

    def _fire_adjacent(self, x, y):
        for dx, dy in NEIGH8:
            nx, ny = x + dx, y + dy
            if self.inside(nx, ny) and self.fire_at(nx, ny):
                return True
        return False

    def _fires(self):
        r = self.rng
        wet = self.exposed_wetness
        for f in [t for t in self.things.values() if t["kind"] == "fire"]:
            p, x, y = f["p"], f["x"], f["y"]
            p["fuel"] -= 1
            # consume flammable things on this tile; cook food that lies in it
            for th in self.at(x, y):
                tp = th["p"]
                if th is f:
                    continue
                if tp.get("item") and tp.get("flammability", 0) > 0.1:
                    if r.random() < 0.05 * tp["flammability"] * (0.3 + tp.get("dryness", 0.5)):
                        p["fuel"] += 60 * tp["mass"] * tp["flammability"]
                        self.remove(th["id"])
                        self.add_item("ash", x, y)
                elif "nutrition" in tp and tp.get("material") in ("flesh", "plant", "fungus"):
                    tp["cooked"] = tp.get("cooked", 0) + 0.02
                    if tp["cooked"] > 0.6:
                        tp["pathogen"] = 0.0
                    if tp["cooked"] > 2.0:
                        tp["nutrition"] = max(0.01, tp["nutrition"] * 0.98)
                elif th["kind"] == "tree" and tp.get("alive"):
                    p["fuel"] += 2
                    if r.random() < 0.004:
                        tp["alive"] = False
                        tp["fruit"] = 0
                        tp["branches"] = 0
                        self.emit("tree_burned", x=x, y=y)
            rainf = wet(x, y)
            if rainf > 0.1:
                p["fuel"] -= 6 * rainf
            p["intensity"] = clamp(p["fuel"] / 120.0, 0.1, 1.0)
            # spread across dry ground when the world is dry and windy
            if self.dryness > 0.6 and r.random() < 0.004 * self.weather["wind"] * self.dryness * p["intensity"]:
                dx, dy = r.choice(NEIGH8)
                nx, ny = x + dx, y + dy
                if self.inside(nx, ny) and self.tile(nx, ny) in (GRASS, FOREST) and not self.fire_at(nx, ny):
                    self.ignite(nx, ny, 25, "spread")
                    self.set_tile(nx, ny, BURNT)
                    self.burnt_at[(nx, ny)] = self.tick
                    self.grass[self.idx(nx, ny)] = 0
            if p["fuel"] <= 0:
                self.remove(f["id"])
                self.emit("fire_out", x=x, y=y, rain=rainf > 0.1)
        # lightning
        if self.weather["state"] == "storm" and r.random() < 0.0025:
            x, y = r.randrange(self.w), r.randrange(self.h)
            self.emit("lightning", x=x, y=y)
            if self.tile(x, y) in (FOREST, GRASS) or any(t["kind"] == "tree" for t in self.at(x, y)):
                if r.random() < 0.3 + self.dryness * 0.5:
                    self.ignite(x, y, 120, "lightning")

    # --------------------------------------------------------------- animals
    def _step_animal(self, a, agents):
        r = self.rng
        p, k = a["p"], a["kind"]
        spec = ANIMALS[k]
        p["hunger"] = clamp(p["hunger"] + 0.0006)
        p["age"] += 1
        if p["cd"] > 0:
            p["cd"] -= 1
            return
        p["cd"] = spec["speed"] - 1 + (1 if r.random() < 0.3 else 0)
        x, y = a["x"], a["y"]

        def step_to(tx, ty, away=False):
            best, bd = None, None
            for dx, dy in NEIGH8 + [(0, 0)]:
                nx, ny = x + dx, y + dy
                if not self.inside(nx, ny):
                    continue
                t = self.tile(nx, ny)
                if k == "fish":
                    if t not in (DEEP, SHALLOW):
                        continue
                elif t in (DEEP, ROCK) or (t in WATER and r.random() < 0.7):
                    continue
                if self.fire_at(nx, ny):
                    continue
                d = (nx - tx) ** 2 + (ny - ty) ** 2
                d = -d if away else d
                d += r.random() * 0.5
                if bd is None or d < bd:
                    best, bd = (nx, ny), d
            if best:
                self.move_thing(a, *best)

        living_agents = [ag for ag in agents if ag.body.alive]
        if k == "fish":
            step_to(x + r.randint(-3, 3), y + r.randint(-3, 3))
            return
        # fear of fire is a physical response of these animals, not of the agents
        for f in self.near(x, y, 4):
            if f["kind"] == "fire":
                step_to(f["x"], f["y"], away=True)
                return
        if k in ("rabbit", "deer"):
            threats = [(ag.x, ag.y) for ag in living_agents if abs(ag.x - x) + abs(ag.y - y) <= spec["flee"]]
            threats += [(t["x"], t["y"]) for t in self.near(x, y, spec["flee"]) if t["kind"] == "wolf"]
            if threats:
                tx, ty = threats[0]
                step_to(tx, ty, away=True)
                return
            gi = self.idx(x, y)
            if self.grass[gi] > 0.2 and p["hunger"] > 0.2:
                self.grass[gi] -= 0.1
                p["hunger"] = clamp(p["hunger"] - 0.15)
            else:
                step_to(x + r.randint(-4, 4), y + r.randint(-4, 4))
            if p["hunger"] >= 1.0 and r.random() < 0.01:
                self._die(a, "starved")
            return
        if k == "wolf":
            night = self.daylight < 0.3
            prey = None
            if p["hunger"] > 0.45:
                cands = [t for t in self.near(x, y, 10) if t["kind"] in ("rabbit", "deer")]
                if night and p["hunger"] > 0.6:
                    for ag in living_agents:
                        if abs(ag.x - x) + abs(ag.y - y) <= 6:
                            cands.append(ag)
                if cands:
                    prey = min(cands, key=lambda t: abs(_x(t) - x) + abs(_y(t) - y))
            if p["hunger"] >= 1.0 and r.random() < 0.004:
                self._die(a, "starved")
                return
            if prey is None:
                step_to(x + r.randint(-3, 3), y + r.randint(-3, 3))
                return
            px, py = _x(prey), _y(prey)
            if max(abs(px - x), abs(py - y)) <= 1:
                if isinstance(prey, dict):
                    if r.random() < (0.35 if prey["kind"] == "rabbit" else 0.12):
                        self._die(prey, "killed by predator")
                        p["hunger"] = clamp(p["hunger"] - 0.7)
                else:
                    if r.random() < 0.4:
                        self.emit("bite", agent=prey.aid, x=px, y=py)
                        p["hunger"] = clamp(p["hunger"] - 0.15)
                        p["cd"] = 25  # a bite, then a wary retreat
            else:
                step_to(px, py)

    def _die(self, a, cause):
        spec = ANIMALS[a["kind"]]
        x, y = a["x"], a["y"]
        self.remove(a["id"])
        if a["kind"] == "fish":
            self.add_item("fish", x, y)
        else:
            self.add("carcass", x, y, of=a["kind"], meat=spec["meat"], mass=spec["mass"], rot=0.0,
                     hide=1 if a["kind"] in ("deer", "wolf") else 0)
        self.emit("animal_death", animal=a["kind"], cause=cause, x=x, y=y)

    def damage_animal(self, a, dmg, by=None):
        a["p"]["hp"] -= dmg
        if a["p"]["hp"] <= 0:
            self._die(a, f"struck by {by}" if by else "struck")
            return True
        return False

    # ----------------------------------------------------------------- step
    def step(self, agents=()):
        self.events = []
        self.tick += 1
        if self.tick % 30 == 0:
            self._weather()
        if self.tick % 20 == 0:
            self._ecology()
            self._cool_things()
        self._fires()
        for a in [t for t in self.things.values() if t["p"].get("animal")]:
            if a["id"] in self.things:
                self._step_animal(a, agents)
        return self.events

    # ----------------------------------------------------------- persistence
    def to_dict(self):
        st = self.rng.getstate()
        return {
            "seed": self.seed, "w": self.w, "h": self.h, "season_days": self.season_days,
            "tick": self.tick, "next_id": self.next_id, "weather": self.weather,
            "dryness": self.dryness, "terrain": "".join(self.terrain),
            "elev": [round(e, 4) for e in self.elev], "grass": [round(g, 3) for g in self.grass],
            "burnt_at": [[k[0], k[1], v] for k, v in self.burnt_at.items()],
            "things": list(self.things.values()),
            "rng": [st[0], list(st[1]), st[2]],
        }

    @classmethod
    def from_dict(cls, d):
        w = cls.__new__(cls)
        w.seed, w.w, w.h = d["seed"], d["w"], d["h"]
        w.season_days = d["season_days"]
        w.tick, w.next_id = d["tick"], d["next_id"]
        w.weather, w.dryness = d["weather"], d["dryness"]
        w.terrain = list(d["terrain"])
        w.elev, w.grass = d["elev"], d["grass"]
        w.burnt_at = {(a, b): v for a, b, v in d["burnt_at"]}
        w.rng = random.Random()
        r = d["rng"]
        w.rng.setstate((r[0], tuple(r[1]), r[2]))
        w.things, w.grid, w.events = {}, defaultdict(set), []
        for th in d["things"]:
            w.things[th["id"]] = th
            if th["held_by"] is None:
                w.grid[(th["x"], th["y"])].add(th["id"])
        return w


def _x(t):
    return t["x"] if isinstance(t, dict) else t.x


def _y(t):
    return t["y"] if isinstance(t, dict) else t.y
