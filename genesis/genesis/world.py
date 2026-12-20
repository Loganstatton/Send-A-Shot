"""The universe: terrain, materials, objects, plants, animals, weather, sky and time.

The world runs by itself. It knows nothing about minds; minds only touch it
through actions (actions.py) and only learn about it through perception
(perception.py).

Units: one tile is 10 m across; time is counted in simulated minutes.
"""
from __future__ import annotations

import math
import random
import re

MIN_PER_HOUR = 60
MIN_PER_DAY = 24 * 60
DAYS_PER_SEASON = 30
DAYS_PER_YEAR = 4 * DAYS_PER_SEASON
MIN_PER_YEAR = DAYS_PER_YEAR * MIN_PER_DAY
SEASONS = ["spring", "summer", "autumn", "winter"]
TILE_M = 10

# Terrain codes
OCEAN, LAKE, RIVER, BEACH, GRASS, FOREST, ROCK, MOUNTAIN, CAVE, SOIL = "~", "o", "r", "b", "g", "f", "k", "M", "c", "s"
WATER = {OCEAN, LAKE, RIVER}
TERRAIN_NAMES = {OCEAN: "the sea", LAKE: "still water", RIVER: "flowing water", BEACH: "sand", GRASS: "grassland",
                 FOREST: "forest", ROCK: "bare rock", MOUNTAIN: "steep mountain slope", CAVE: "a shallow cave", SOIL: "dug soil"}
MOVE_COST = {OCEAN: 0, LAKE: 0, RIVER: 4, BEACH: 2, GRASS: 2, FOREST: 3, ROCK: 3, MOUNTAIN: 6, CAVE: 2, SOIL: 2}

# Materials and their physical properties. Nothing here says what a material
# is "for"; what can be done with it follows from these numbers.
#   density g/cm3, hardness 0-10, brittleness 0-1, flexibility 0-1,
#   flammability 0-1, conductivity 0-1, strength (load it bears) 0-10,
#   nutrition 0-1, toxicity 0-1, durability (days before it decays, None = lasting)
MATERIALS = {
    "wood":      dict(density=0.6, hardness=3, brittleness=0.2, flexibility=0.3, flammability=0.7, conductivity=0.1, strength=5, nutrition=0, toxicity=0, durability=900),
    "dry_grass": dict(density=0.2, hardness=0.5, brittleness=0.1, flexibility=0.9, flammability=1.0, conductivity=0.05, strength=0.5, nutrition=0, toxicity=0, durability=200),
    "fiber":     dict(density=0.4, hardness=0.5, brittleness=0.05, flexibility=1.0, flammability=0.8, conductivity=0.05, strength=1.5, nutrition=0, toxicity=0, durability=300),
    "leaf":      dict(density=0.3, hardness=0.2, brittleness=0.1, flexibility=0.9, flammability=0.5, conductivity=0.05, strength=0.3, nutrition=0.02, toxicity=0, durability=40),
    "stone":     dict(density=2.6, hardness=6, brittleness=0.3, flexibility=0, flammability=0, conductivity=0.3, strength=9, nutrition=0, toxicity=0, durability=None),
    "flint":     dict(density=2.6, hardness=7, brittleness=0.9, flexibility=0, flammability=0, conductivity=0.3, strength=7, nutrition=0, toxicity=0, durability=None),
    "pyrite":    dict(density=5.0, hardness=6, brittleness=0.5, flexibility=0, flammability=0, conductivity=0.6, strength=7, nutrition=0, toxicity=0, durability=None),
    "clay":      dict(density=1.8, hardness=1, brittleness=0.1, flexibility=0.7, flammability=0, conductivity=0.2, strength=2, nutrition=0, toxicity=0, durability=None),
    "fired_clay": dict(density=1.9, hardness=5, brittleness=0.6, flexibility=0, flammability=0, conductivity=0.2, strength=6, nutrition=0, toxicity=0, durability=None),
    "copper_ore": dict(density=4.5, hardness=4, brittleness=0.4, flexibility=0, flammability=0, conductivity=0.6, strength=6, nutrition=0, toxicity=0, durability=None),
    "copper":    dict(density=8.9, hardness=3, brittleness=0.05, flexibility=0.5, flammability=0, conductivity=1.0, strength=7, nutrition=0, toxicity=0, durability=None),
    "bone":      dict(density=1.9, hardness=5, brittleness=0.4, flexibility=0.05, flammability=0.1, conductivity=0.1, strength=5, nutrition=0, toxicity=0, durability=3000),
    "hide":      dict(density=0.9, hardness=0.5, brittleness=0.02, flexibility=0.9, flammability=0.3, conductivity=0.05, strength=3, nutrition=0, toxicity=0, durability=600),
    "berry":     dict(density=1.0, hardness=0.2, brittleness=0.1, flexibility=0.2, flammability=0, conductivity=0.1, strength=0, nutrition=0.06, toxicity=0, durability=6),
    "dark_berry": dict(density=1.0, hardness=0.2, brittleness=0.1, flexibility=0.2, flammability=0, conductivity=0.1, strength=0, nutrition=0.03, toxicity=0.35, durability=6),
    "fruit":     dict(density=0.9, hardness=0.5, brittleness=0.1, flexibility=0.1, flammability=0, conductivity=0.1, strength=0, nutrition=0.15, toxicity=0, durability=10),
    "root":      dict(density=1.1, hardness=1.5, brittleness=0.2, flexibility=0.2, flammability=0, conductivity=0.1, strength=0.5, nutrition=0.12, toxicity=0.05, durability=40),
    "seed":      dict(density=1.1, hardness=1, brittleness=0.2, flexibility=0, flammability=0.2, conductivity=0.1, strength=0, nutrition=0.03, toxicity=0, durability=400),
    "mushroom":  dict(density=0.5, hardness=0.2, brittleness=0.3, flexibility=0.2, flammability=0, conductivity=0.1, strength=0, nutrition=0.08, toxicity=0.0, durability=5),
    "pale_mushroom": dict(density=0.5, hardness=0.2, brittleness=0.3, flexibility=0.2, flammability=0, conductivity=0.1, strength=0, nutrition=0.04, toxicity=0.6, durability=5),
    "meat":      dict(density=1.05, hardness=0.5, brittleness=0.05, flexibility=0.4, flammability=0.05, conductivity=0.1, strength=0, nutrition=0.3, toxicity=0.15, durability=3),
    "fish":      dict(density=1.05, hardness=0.4, brittleness=0.05, flexibility=0.5, flammability=0.05, conductivity=0.1, strength=0, nutrition=0.25, toxicity=0.1, durability=2),
    "ash":       dict(density=0.5, hardness=0.1, brittleness=0.9, flexibility=0, flammability=0, conductivity=0.1, strength=0, nutrition=0, toxicity=0.05, durability=None),
    "charcoal":  dict(density=0.3, hardness=1, brittleness=0.8, flexibility=0, flammability=0.9, conductivity=0.2, strength=0.5, nutrition=0, toxicity=0, durability=None),
    "sand":      dict(density=1.6, hardness=1, brittleness=0.9, flexibility=0, flammability=0, conductivity=0.2, strength=1, nutrition=0, toxicity=0, durability=None),
    # created only by the creator; behaves by its own numbers like anything else
    "gold":      dict(density=19.3, hardness=2.5, brittleness=0.02, flexibility=0.4, flammability=0, conductivity=0.9, strength=6, nutrition=0, toxicity=0, durability=None),
    "unknown":   dict(density=3.0, hardness=10, brittleness=0, flexibility=0, flammability=0, conductivity=0, strength=10, nutrition=0, toxicity=0, durability=None),
}

# How each kind of object looks to the senses. The words are plain sensory
# descriptions; there are no hidden "uses".
APPEARANCE = {
    "branch": "a long branch", "stick": "a straight stick", "log": "a heavy log", "dry_grass": "a bundle of dry grass",
    "fiber": "a hank of tough plant fibers", "leaves": "a pile of broad leaves", "stone": "a rounded stone",
    "flint": "a dark glassy stone with sharp ridges", "shard": "a thin stone shard with a keen edge",
    "pyrite": "a heavy brassy stone that glints", "clay": "a lump of soft wet clay", "fired_clay": "a hard reddish fired-clay shape",
    "copper_ore": "a greenish heavy stone", "copper": "a soft reddish metal lump", "bone": "a pale bone", "hide": "a furred hide",
    "berry": "a handful of red berries", "dark_berry": "a handful of dark purple berries", "fruit": "a round yellow fruit",
    "root": "a thick pale root", "seed": "a few hard seeds", "mushroom": "a brown mushroom", "pale_mushroom": "a pale spotted mushroom",
    "meat": "a lump of raw meat", "fish": "a dead fish", "ash": "a heap of grey ash", "charcoal": "lumps of black charcoal",
    "sand": "a handful of sand", "composite": "a joined object", "carving": "a carved object", "gold_cube": "a perfect golden cube",
    "monolith": "a smooth seamless structure of unknown material",
}
DEFAULT_MATERIAL = {"branch": "wood", "stick": "wood", "log": "wood", "leaves": "leaf", "shard": "flint", "gold_cube": "gold", "monolith": "unknown",
                    "carving": "wood", "composite": "wood"}

PLANT_KINDS = {
    # kind: (terrain where it grows, what it yields, season it yields)
    "tree": ({FOREST, GRASS}, "fruit", {"summer", "autumn"}),
    "berry_bush": ({FOREST, GRASS}, "berry", {"summer", "autumn"}),
    "dark_bush": ({FOREST}, "dark_berry", {"summer", "autumn"}),
    "reeds": ({BEACH, GRASS}, "fiber", {"spring", "summer", "autumn"}),
    "root_plant": ({GRASS, SOIL}, "root", {"autumn", "winter"}),
}
ANIMAL_KINDS = {
    "rabbit": dict(mass=2, speed=3, terrain={GRASS, FOREST}, desc="a small long-eared animal", flees=True, danger=0),
    "deer": dict(mass=60, speed=3, terrain={GRASS, FOREST}, desc="a tall slender animal with branching antlers", flees=True, danger=0.1),
    "boar": dict(mass=80, speed=2, terrain={FOREST}, desc="a heavy bristled animal with tusks", flees=False, danger=0.5),
    "fish": dict(mass=1, speed=2, terrain={LAKE, RIVER, OCEAN}, desc="silver shapes moving under the water", flees=True, danger=0),
    "dog": dict(mass=18, speed=3, terrain={GRASS, FOREST, BEACH, ROCK, SOIL, CAVE}, desc="a shaggy brown dog with a wagging tail", flees=False, danger=0),
}


def season_of(minute: int) -> str:
    return SEASONS[(minute // MIN_PER_DAY // DAYS_PER_SEASON) % 4]


def clock(minute: int) -> dict:
    day = minute // MIN_PER_DAY
    return {"minute": minute, "year": day // DAYS_PER_YEAR, "day_of_year": day % DAYS_PER_YEAR, "day": day,
            "hour": (minute % MIN_PER_DAY) / 60, "season": season_of(minute)}


def fmt_time(minute: int) -> str:
    c = clock(minute)
    h = int(c["hour"]); m = minute % 60
    return f"Year {c['year']}, day {c['day_of_year'] + 1} ({c['season']}), {h:02d}:{m:02d}"


class _Noise:
    """Seeded value noise for terrain."""
    def __init__(self, rng: random.Random, size: int = 64):
        self.size = size
        self.g = [[rng.random() for _ in range(size)] for _ in range(size)]

    def at(self, x: float, y: float) -> float:
        s = self.size
        x0, y0 = int(math.floor(x)) % s, int(math.floor(y)) % s
        x1, y1 = (x0 + 1) % s, (y0 + 1) % s
        fx, fy = x - math.floor(x), y - math.floor(y)
        fx, fy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
        a = self.g[y0][x0] * (1 - fx) + self.g[y0][x1] * fx
        b = self.g[y1][x0] * (1 - fx) + self.g[y1][x1] * fx
        return a * (1 - fy) + b * fy

    def fbm(self, x: float, y: float, oct: int = 4) -> float:
        t, amp, f, norm = 0.0, 1.0, 1.0, 0.0
        for _ in range(oct):
            t += amp * self.at(x * f, y * f); norm += amp; amp *= 0.5; f *= 2.0
        return t / norm


class World:
    def __init__(self, seed: int | None = None, w: int = 72, h: int = 72):
        self.seed = seed if seed is not None else random.randrange(1, 10**9)
        self.rng = random.Random(self.seed)
        self.w, self.h = w, h
        self.minute = 6 * 60  # first dawn
        self.terrain: list[list[str]] = []
        self.elev: list[list[float]] = []
        self.objects: dict[int, dict] = {}
        self.next_id = 1
        self.weather = {"kind": "clear", "wind": 0.2, "cloud": 0.1, "until": 0, "forced_until": 0}
        self.sky = {"color": None, "sun_stopped": False, "moons": 1, "eclipse_at": None, "gravity": 1.0, "gravity_until": 0}
        self.events: list[dict] = []        # events of the last step, consumed by perception/minds
        self.history_events: list[dict] = []  # environmental history (natural)
        self.fires: dict[int, dict] = {}
        self._gen()

    # ------------------------------------------------------------ generation
    def _gen(self):
        r = self.rng
        n1, n2 = _Noise(r), _Noise(r)
        cx, cy = self.w / 2, self.h / 2
        for y in range(self.h):
            row, erow = [], []
            for x in range(self.w):
                d = math.hypot((x - cx) / cx, (y - cy) / cy)
                e = n1.fbm(x / 14, y / 14) * 1.25 - d * 0.75 + 0.15  # island falls off to the sea at the edges
                m = n2.fbm(x / 10 + 50, y / 10 + 50)
                erow.append(round(e, 3))
                if e < 0.12: t = OCEAN
                elif e < 0.17: t = BEACH
                elif e > 0.68: t = MOUNTAIN
                elif e > 0.56: t = ROCK
                elif m > 0.55: t = FOREST
                else: t = GRASS
                row.append(t)
            self.terrain.append(row); self.elev.append(erow)
        # lakes in hollows
        for _ in range(3):
            x, y = r.randrange(10, self.w - 10), r.randrange(10, self.h - 10)
            if self.terrain[y][x] in (GRASS, FOREST):
                for dy in range(-2, 3):
                    for dx in range(-3, 4):
                        if dx * dx / 9 + dy * dy / 4 <= 1 and self.inside(x + dx, y + dy) and self.terrain[y + dy][x + dx] in (GRASS, FOREST):
                            self.terrain[y + dy][x + dx] = LAKE
        # a river from the highest ground down to the sea
        peaks = sorted(((self.elev[y][x], x, y) for y in range(self.h) for x in range(self.w)), reverse=True)
        _, x, y = peaks[r.randrange(0, 20)]
        for _ in range(400):
            if self.terrain[y][x] == OCEAN:
                break
            if self.terrain[y][x] not in (LAKE,):
                self.terrain[y][x] = RIVER
            best = None
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                nx, ny = x + dx, y + dy
                if self.inside(nx, ny) and self.terrain[ny][nx] != RIVER:
                    v = self.elev[ny][nx] + r.random() * 0.02
                    if best is None or v < best[0]:
                        best = (v, nx, ny)
            if not best:
                break
            _, x, y = best
        # caves at the foot of mountains
        for y in range(self.h):
            for x in range(self.w):
                if self.terrain[y][x] == ROCK and r.random() < 0.015 and any(self.tile(x + dx, y + dy) == MOUNTAIN for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
                    self.terrain[y][x] = CAVE
        # plants, loose materials, animals
        for y in range(self.h):
            for x in range(self.w):
                t = self.terrain[y][x]
                if t == FOREST:
                    if r.random() < 0.35: self.add("tree", x, y, plant=True, size=r.uniform(0.5, 1.0), stock=0)
                    if r.random() < 0.06: self.add("berry_bush", x, y, plant=True, size=1, stock=0)
                    if r.random() < 0.04: self.add("dark_bush", x, y, plant=True, size=1, stock=0)
                    if r.random() < 0.25: self.add("branch", x, y)
                    if r.random() < 0.05: self.add(r.choice(["mushroom", "pale_mushroom"]), x, y)
                elif t == GRASS:
                    if r.random() < 0.04: self.add("tree", x, y, plant=True, size=r.uniform(0.3, 1.0), stock=0)
                    if r.random() < 0.05: self.add("berry_bush", x, y, plant=True, size=1, stock=0)
                    if r.random() < 0.03: self.add("root_plant", x, y, plant=True, size=1, stock=0)
                    if r.random() < 0.08: self.add("dry_grass", x, y)
                    if r.random() < 0.05: self.add("stone", x, y)
                elif t == BEACH:
                    if r.random() < 0.08: self.add("reeds", x, y, plant=True, size=1, stock=0)
                    if r.random() < 0.06: self.add("stone", x, y)
                    if r.random() < 0.03: self.add("branch", x, y, wet=1.0)  # driftwood
                elif t in (ROCK, MOUNTAIN, CAVE):
                    if r.random() < 0.12: self.add("stone", x, y)
                    if r.random() < 0.05: self.add("flint", x, y)
                    if r.random() < 0.015: self.add("pyrite", x, y)
                    if r.random() < 0.01: self.add("copper_ore", x, y)
                elif t == RIVER:
                    if r.random() < 0.15: self.add("clay", x, y)
        for kind, n in (("rabbit", 14), ("deer", 6), ("boar", 3), ("fish", 18)):
            for _ in range(n):
                spot = self.random_tile(ANIMAL_KINDS[kind]["terrain"])
                if spot:
                    self.add(kind, *spot, animal=True, hp=1.0, mass=ANIMAL_KINDS[kind]["mass"])
        self._season_stock(initial=True)

    # ------------------------------------------------------------ helpers
    def inside(self, x, y): return 0 <= x < self.w and 0 <= y < self.h
    def tile(self, x, y): return self.terrain[y][x] if self.inside(x, y) else OCEAN

    def random_tile(self, kinds, near=None, radius=None):
        for _ in range(500):
            if near:
                x, y = near[0] + self.rng.randint(-radius, radius), near[1] + self.rng.randint(-radius, radius)
            else:
                x, y = self.rng.randrange(self.w), self.rng.randrange(self.h)
            if self.inside(x, y) and self.terrain[y][x] in kinds:
                return x, y
        return None

    def add(self, kind, x, y, **props) -> dict:
        oid = self.next_id; self.next_id += 1
        mat = props.pop("material", None) or DEFAULT_MATERIAL.get(kind) or (kind if kind in MATERIALS else None)
        o = {"id": oid, "kind": kind, "x": x, "y": y, "material": mat, "held_by": None, "age": 0}
        if mat and mat in MATERIALS:
            o["mass"] = props.pop("mass", {"log": 40, "branch": 3, "stick": 1, "stone": 2, "flint": 1, "shard": 0.2, "pyrite": 1.5,
                                           "clay": 2, "gold_cube": 20, "monolith": 5000}.get(kind, 0.5))
        o.update(props)
        o.setdefault("wet", 0.0)
        o.setdefault("heat", 0.0)
        self.objects[oid] = o
        return o

    def remove(self, oid):
        self.objects.pop(oid, None)
        self.fires.pop(oid, None)

    def at(self, x, y):
        return [o for o in self.objects.values() if o["held_by"] is None and o["x"] == x and o["y"] == y]

    def near(self, x, y, r):
        return [o for o in self.objects.values() if o["held_by"] is None and abs(o["x"] - x) <= r and abs(o["y"] - y) <= r]

    def prop(self, o, key):
        m = MATERIALS.get(o.get("material") or "", {})
        return o.get(key, m.get(key, 0) or 0)

    def describe(self, o) -> str:
        k = o["kind"]
        if k == "dog":
            from .companion import describe as _dog
            return _dog(o)
        if o.get("animal"):
            d = ANIMAL_KINDS[k]["desc"]
            return d + (" lying still" if o.get("dead") else "")
        if o.get("plant"):
            if k == "tree":
                d = "a " + ("tall " if o.get("size", 1) > 0.7 else "young ") + "tree"
                if o.get("stock"): d += " with round yellow fruit hanging from it"
                if o.get("burnt"): d = "a blackened burnt tree trunk"
                return d
            if k == "berry_bush": return "a low bush" + (" hung with red berries" if o.get("stock") else "")
            if k == "dark_bush": return "a dark-leaved bush" + (" hung with purple berries" if o.get("stock") else "")
            if k == "reeds": return "a stand of tall reeds"
            if k == "root_plant": return "a leafy plant with a thick stem" + (" (its leaves have withered)" if o.get("stock") else "")
            if k == "sprout": return "a small green sprout"
        if k == "structure":
            return self._describe_structure(o)
        if k == "composite":
            return "a joined object made of " + " and ".join(o.get("part_desc", []))
        if o.get("material") in ("clay", "fired_clay") and k in ("clay", "fired_clay"):
            what = o.get("shape") or "lump"
            what = what if not what.lower().startswith(("a ", "an ")) else what.split(" ", 1)[1]
            if o["material"] == "fired_clay":
                d = f"a hard reddish fired-clay {what}" + (", split by a crack" if o.get("cracked") else "")
            else:
                dry = o.get("dryness", 0)
                state = "soft wet" if dry < 0.35 else "firm, leather-hard" if dry < 0.85 else "dry, pale"
                d = f"a {what} of {state} clay"
            return d + (" (hot)" if o.get("heat", 0) > 0.5 else "")
        if k == "carving":
            return f"a carved {o.get('material')} object" + (f" shaped as {o['shape']}" if o.get("shape") else "")
        base = APPEARANCE.get(k, k.replace("_", " "))
        if k == "shard" and o.get("material") == "stone":
            base = "a broken piece of grey stone with a rough edge" if o.get("sharpness", 0) >= 0.3 else "a broken piece of grey stone, its edge worn dull"
        elif k == "shard" and o.get("sharpness", 1) < 0.3:
            base = "a thin stone shard, its edge gone dull"
        if o.get("cooked"): base = base.replace("raw ", "")
        extras = []
        if o.get("burning"): extras.append("burning")
        elif o.get("heat", 0) > 0.5: extras.append("hot")
        if o.get("cooked"): extras.append("cooked")
        if o.get("wet", 0) > 0.5: extras.append("wet")
        elif self.prop(o, "flammability") > 0.4 and o.get("wet", 0) < 0.1 and k not in ("dry_grass",): extras.append("dry")
        if o.get("rot", 0) > 0.6: extras.append("rotting")
        if o.get("sharpness", 0) > 0.5 and k != "shard": extras.append("with a sharp edge")
        elif o.get("sharpness", 0) >= 0.35 and k in ("stick", "branch", "bone"): extras.append("worked to a point")
        elif o.get("abraded") and k in ("stick", "branch", "bone"): extras.append("one end partly ground down")
        if o.get("carved"): extras.append("carved with " + re.sub(r"^(a|an|the) ", "", str(o["carved"]), flags=re.I))
        if o.get("marks"): extras.append("marked with " + str(len(o["marks"])) + " scratched sign" + ("s" if len(o["marks"]) > 1 else ""))
        return base + (" (" + ", ".join(extras) + ")" if extras else "")

    def _describe_structure(self, o):
        parts = len(o.get("parts", []))
        sh, walls, roof = o.get("shelter", 0), o.get("walls", 0), o.get("roof", 0)
        if o.get("label_seen"):
            head = o["label_seen"]
        elif walls >= 0.5 and roof >= 0.5:
            head = f"a hut of {parts} pieces"
        elif o.get("frame", 0) >= 3:
            head = f"a frame of {o['frame']} poles ({parts} pieces in all)"
        else:
            return f"a structure of {parts} things put together"
        bits = []
        if walls >= 1: bits.append("walls closed all the way round")
        elif walls >= 0.5: bits.append("walls around most of it")
        elif walls > 0: bits.append("a partly woven wall")
        if o.get("daub", 0) >= 0.2:
            bits.append(("mud-plastered" if o.get("daub", 0) >= 0.7 else "partly mud-plastered")
                        + (" (the mud still damp)" if o.get("daub_dry", 1) < 0.8 else ""))
        if roof >= 1: bits.append("a full roof")
        elif sh >= 0.5: bits.append("a covered space under it")
        elif roof > 0: bits.append("a thin, gappy roof")
        if o.get("door"): bits.append("a door across the doorway")
        elif walls >= 0.5: bits.append("an open doorway")
        if o.get("hearth"): bits.append("a stone hearth inside")
        if o.get("floor", 0) >= 0.7: bits.append("a covered floor")
        w = o.get("wear", 0)
        if w > 0.75: bits.append("sagging and badly in need of repair")
        elif w > 0.45: bits.append("weathered, with loose and rotting pieces")
        if o.get("inside_heat", 0) > 0.35 and o.get("insulation", 0) > 0.3: bits.append("warm inside")
        return head + (": " + ", ".join(bits) if bits else "")

    def hut_at(self, x, y):
        return next((o for o in self.at(x, y) if o["kind"] == "structure"), None)

    def _structure_climate(self, o, dt):
        """A walled hut holds the warmth of a fire long after it dies down; mud walls dry, and wet daub washes in rain."""
        ins = o.get("insulation", 0)
        fire = next((f for f in self.fires.values() if f["x"] == o["x"] and f["y"] == o["y"]), None)
        h = o.get("inside_heat", 0.0)
        if fire and ins > 0:
            h += (min(1.0, 0.4 + fire["size"]) - h) * min(1.0, 0.02 * dt * (0.5 + ins))
        else:
            half = 60 * (1 + 7 * ins)
            h *= 0.5 ** (dt / half)
        o["inside_heat"] = round(h, 3)
        if o.get("daub", 0) > 0 and o.get("daub_dry", 1) < 1:
            raining = self.weather["kind"] in ("rain", "storm")
            if raining and o.get("roof", 0) < 0.5:
                o["daub_dry"] = max(0.0, o["daub_dry"] - 0.004 * dt)
            else:
                rate = 0.4 + 0.6 * self.daylight() + 0.4 * self.weather.get("wind", 0) + (1.0 if fire else 0)
                o["daub_dry"] = min(1.0, o["daub_dry"] + rate * dt / 1500)
            dry_daub = o["daub"] * (0.4 + 0.6 * o["daub_dry"])
            o["insulation"] = round(min(1.0, 0.25 * o.get("shelter", 0) * o.get("roof", 0) + o.get("walls", 0) * (0.35 + 0.25 * dry_daub)
                                        + (0.15 if o.get("door") and o.get("walls", 0) >= 0.5 else 0)), 2)

    # ------------------------------------------------------------ environment
    def daylight(self) -> float:
        if self.sky.get("eclipse_at") is not None and abs(self.minute - self.sky["eclipse_at"]) < 40:
            return 0.08
        if self.sky.get("sun_stopped"):
            h = self.sky.get("sun_stopped_hour", 12.0)
        else:
            h = (self.minute % MIN_PER_DAY) / 60
        season = season_of(self.minute)
        rise, set_ = {"spring": (6, 19), "summer": (5, 21), "autumn": (6.5, 18.5), "winter": (8, 16.5)}[season]
        if h < rise - 1 or h > set_ + 1: return 0.0
        if h < rise + 1: return max(0.0, (h - (rise - 1)) / 2)
        if h > set_ - 1: return max(0.0, ((set_ + 1) - h) / 2)
        return 1.0

    def sun_hour(self) -> float:
        return self.sky.get("sun_stopped_hour", 12.0) if self.sky.get("sun_stopped") else (self.minute % MIN_PER_DAY) / 60

    def temperature(self, x=None, y=None) -> float:
        season = season_of(self.minute)
        base = {"spring": 12, "summer": 22, "autumn": 11, "winter": 1}[season]
        h = self.sun_hour()
        base += 5 * math.sin((h - 9) / 24 * 2 * math.pi)
        w = self.weather["kind"]
        base += {"rain": -3, "storm": -5, "snow": -4, "fog": -1}.get(w, 0) - 4 * self.weather["wind"]
        if x is not None:
            base -= max(0, self.elev[y][x] - 0.5) * 25
            if self.tile(x, y) == CAVE: base = 0.5 * base + 0.5 * 11
            for f in self.fires.values():
                d = max(abs(f["x"] - x), abs(f["y"] - y))
                if d <= 2: base += f["size"] * (14 if d == 0 else 6 / d)
        return base

    def shelter_at(self, x, y) -> float:
        s = 0.0
        if self.tile(x, y) == CAVE: s = 1.0
        if self.tile(x, y) == FOREST: s = max(s, 0.3)
        for o in self.at(x, y):
            if o["kind"] == "structure": s = max(s, o.get("shelter", 0))
        return s

    # ------------------------------------------------------------ dynamics
    def step(self, minutes: int):
        """Advance the world. Large steps are cut into pieces so slow processes stay consistent."""
        self.events = []
        remaining = minutes
        while remaining > 0:
            dt = min(remaining, 10 if (self.fires or remaining <= 60) else 60)
            self._step(dt)
            remaining -= dt

    def _emit(self, kind, x=None, y=None, text="", loud=False, natural=True, **kw):
        ev = {"t": self.minute, "kind": kind, "x": x, "y": y, "text": text, "loud": loud, **kw}
        self.events.append(ev)
        if natural and kind in ("storm_start", "fire_spread", "structure_collapse", "flood", "first_snow", "tree_fall", "lightning", "eclipse", "season"):
            self.history_events.append(ev); del self.history_events[:-2000]

    def _step(self, dt):
        before_day = self.minute // MIN_PER_DAY
        before_season = season_of(self.minute)
        self.minute += dt
        if self.sky.get("gravity_until") and self.minute >= self.sky["gravity_until"]:
            self.sky["gravity"] = 1.0; self.sky["gravity_until"] = 0
            self._emit("gravity_return", text="Everything that was drifting falls back to the ground.", loud=True, natural=False)
        if self.sky.get("eclipse_at") is not None:
            if abs(self.minute - self.sky["eclipse_at"]) < dt and self.daylight() < 0.1:
                self._emit("eclipse", text="The sun darkens in the middle of the day as something passes across it.", loud=True)
            if self.minute > self.sky["eclipse_at"] + 60:
                self.sky["eclipse_at"] = None
        self._weather(dt)
        self._fire(dt)
        self._objects(dt)
        self._animals(dt)
        if self.minute // MIN_PER_DAY != before_day:
            self._daily()
        if season_of(self.minute) != before_season:
            self._emit("season", text=f"The season turns to {season_of(self.minute)}.")
            self._season_stock()

    def _weather(self, dt):
        w, r = self.weather, self.rng
        if self.minute >= w.get("forced_until", 0) and self.minute >= w["until"]:
            season = season_of(self.minute)
            options = {"spring": [("clear", 4), ("cloudy", 3), ("rain", 3), ("storm", 0.6), ("fog", 1)],
                       "summer": [("clear", 6), ("cloudy", 2), ("rain", 1.5), ("storm", 1), ("fog", 0.3)],
                       "autumn": [("clear", 3), ("cloudy", 3), ("rain", 3), ("storm", 0.8), ("fog", 1.5)],
                       "winter": [("clear", 3), ("cloudy", 3), ("snow", 3), ("rain", 0.8), ("storm", 0.4), ("fog", 1)]}[season]
            tot = sum(p for _, p in options); pick = r.random() * tot
            for k, p in options:
                pick -= p
                if pick <= 0: break
            old = w["kind"]
            w.update(kind=k, wind=round(r.uniform(0.05, 0.4) + (0.5 if k == "storm" else 0), 2),
                     cloud={"clear": 0.1, "cloudy": 0.7, "rain": 0.9, "storm": 1.0, "snow": 0.9, "fog": 0.6}[k],
                     until=self.minute + r.randint(3, 30) * 60)
            if k != old:
                if k == "storm": self._emit("storm_start", text="Dark clouds pile up; wind roars and rain lashes down.", loud=True)
                elif k == "snow" and old != "snow": self._emit("first_snow", text="Cold white flakes begin to fall.")
                else:
                    txt = {"clear": "The clouds break apart and the sky clears.", "cloudy": "Clouds cover the sky.",
                           "rain": "Rain begins to fall.", "fog": "A thick fog rolls in.", "snow": "Snow begins to fall."}[k]
                    if old == "storm" and k == "rain": txt = "The storm eases into steady rain."
                    elif old in ("rain", "storm", "snow") and k not in ("rain", "storm", "snow"):
                        txt = {"rain": "The rain stops.", "storm": "The storm passes and the wind drops.", "snow": "The snow stops falling."}[old] + " " + txt
                    self._emit("weather", text=txt)
        if w["kind"] == "storm" and r.random() < 0.004 * dt:
            x, y = r.randrange(self.w), r.randrange(self.h)
            self._emit("lightning", x, y, text="A blinding flash and a deafening crack split the sky.", loud=True)
            for o in self.at(x, y):
                if o["kind"] == "tree" and not o.get("burnt"):
                    self.ignite(o, 0.8)
                    break

    def ignite(self, o, size=0.4, text="Flames leap up."):
        if o.get("burning") or self.prop(o, "flammability") <= 0: return False
        o["burning"] = True
        o["fuel"] = o.get("fuel", (o.get("mass") or 1) * self.prop(o, "flammability") * (30 if o.get("kind") == "tree" else 1))
        self.fires[o["id"]] = {"x": o["x"], "y": o["y"], "size": size}
        if o["held_by"] is None:
            self._emit("fire_start", o["x"], o["y"], text=text, obj=o["id"])
        return True

    def _fire(self, dt):
        raining = self.weather["kind"] in ("rain", "storm", "snow")
        for oid in list(self.fires):
            o = self.objects.get(oid)
            if not o:
                self.fires.pop(oid, None); continue
            f = self.fires[oid]
            if o["held_by"] is not None:
                f["x"], f["y"] = o["x"], o["y"]
            hut = self.hut_at(o["x"], o["y"]) if o["held_by"] is None and o["kind"] != "structure" else None
            burn = dt / 10 * (0.6 if raining else 1.0) * (0.65 if hut and hut.get("hearth") else 1.0)   # a hearth's stones hold the heat in
            o["fuel"] -= burn
            if hut and not hut.get("hearth") and hut.get("roof", 0) > 0 and f["size"] > 0.5 and hut.get("wet", 0) < 0.3 \
                    and self.rng.random() < 1 - (1 - 0.0004 * f["size"]) ** dt:
                if self.ignite(hut, 0.6, text="Sparks from the fire catch in the roof above it. The roof is burning."):
                    self._emit("fire_spread", o["x"], o["y"], text="Sparks catch in the roof; the structure is burning.", loud=True)
            f["size"] = min(1.0, 0.2 + o["fuel"] / 10)
            if raining and o["held_by"] is None and self.shelter_at(o["x"], o["y"]) < 0.5 and self.rng.random() < 0.02 * dt:
                o["fuel"] = 0; o["rained_out"] = True
                self._emit("fire_out", o["x"], o["y"], text="Hissing, the rain puts the fire out.", obj=oid)
            # cooking and heating things in the same place
            for t in self.at(o["x"], o["y"]):
                if t is o: continue
                t["heat"] = min(1.0, t.get("heat", 0) + 0.05 * dt)
                t["wet"] = max(0.0, t.get("wet", 0) - 0.05 * dt)
                if t["material"] in ("meat", "fish", "root") and t["heat"] > 0.6 and not t.get("cooked"):
                    t["cooked"] = True
                if t["material"] == "clay" and t["heat"] > 0.9:
                    if not t.get("firing"): t["fired_wet"] = t.get("dryness", 0) < 0.7   # still damp when the heat hit it
                    t["firing"] = t.get("firing", 0) + dt
                    if t["firing"] > 120:
                        t["material"] = "fired_clay"; t["kind"] = "fired_clay" if t["kind"] == "clay" else t["kind"]
                        if t.pop("fired_wet", False) and self.rng.random() < 0.75:
                            # water trapped inside turns to steam and splits it, as it does with real pots fired too soon
                            t["cracked"] = True; t["vessel"] = False
                            self._emit("clay_cracked", t["x"], t["y"], text="A sharp crack comes from the fire, like a stone splitting.", obj=t["id"])
                if t["material"] == "copper_ore" and f["size"] > 0.8 and t.get("heat", 0) >= 1.0 and o["material"] == "charcoal":
                    t["smelt"] = t.get("smelt", 0) + dt
                    if t["smelt"] > 180:
                        t["material"] = "copper"; t["kind"] = "copper"
                # dry things lying in the flames catch: small kindling quickly, heavy logs only once the fire is established
                fl = self.prop(t, "flammability")
                if fl > 0.3 and t.get("wet", 0) < 0.3 and not t.get("burning") and t["kind"] not in ("structure",) and not t.get("plant"):
                    small = (t.get("mass") or 1) <= 3
                    p = 0.55 * fl if small else (0.06 * fl if f["size"] >= 0.4 else 0.0)
                    if p and self.rng.random() < 1 - (1 - p) ** dt:
                        self.ignite(t, 0.3 if small else 0.6, text=f"The flames spread to {self.describe(t)} lying in them; the fire grows.")
            # spreading to neighbouring tiles in dry windy weather
            if not raining and o["held_by"] is None and self.rng.random() < 0.0015 * dt * (0.5 + self.weather["wind"]) * f["size"]:
                nx, ny = o["x"] + self.rng.randint(-1, 1), o["y"] + self.rng.randint(-1, 1)
                for t in self.at(nx, ny):
                    if t.get("kind") in ("tree", "dry_grass", "structure", "berry_bush", "dark_bush") and self.prop(t, "flammability") > 0.2 and t.get("wet", 0) < 0.3:
                        if self.ignite(t, 0.5):
                            self._emit("fire_spread", nx, ny, text="The fire spreads.", loud=True)
                        break
            if o["fuel"] <= 0:
                self.fires.pop(oid, None)
                o["burning"] = False
                if o["kind"] != "structure" and not o.pop("rained_out", False):  # without this the being never learns its fire went out
                    self._emit("fire_burnt_out", o["x"], o["y"], text=f"The fire in {self.describe(o)} burns down and goes out.", obj=oid)
                if o["kind"] == "tree":
                    o["burnt"] = True; o["stock"] = 0
                    self.add("charcoal", o["x"], o["y"], mass=2)
                elif o["kind"] == "structure":
                    self._emit("structure_collapse", o["x"], o["y"], text="The burning structure falls in on itself.", loud=True, obj=oid)
                    self.remove(oid); self.add("ash", o["x"], o["y"]); self.add("charcoal", o["x"], o["y"], mass=1)
                else:
                    x, y, held = o["x"], o["y"], o["held_by"]
                    self.remove(oid)
                    a = self.add("charcoal" if o["material"] == "wood" and self.rng.random() < 0.5 else "ash", x, y, mass=0.3)
                    if held is not None:
                        a["held_by"] = held  # it stays in the hand that held it

    def _dry_clay(self, o, dt, rained_on):
        """Wet clay loses its water to the air: fastest in sun and wind or beside a fire, slowly in shade or a cave,
        hardly at all at night; rain soaks it again. About a day of sun takes a thin bowl to leather-hard, two to bone-dry."""
        d = o.get("dryness", 0.0)
        if rained_on and o["held_by"] is None and self.tile(o["x"], o["y"]) != CAVE:
            o["dryness"] = max(0.0, d - 0.01 * dt); return
        shade = self.shelter_at(o["x"], o["y"]) if o["held_by"] is None else 0.5
        sun = self.daylight() * {"clear": 1.0, "cloudy": 0.55, "fog": 0.3}.get(self.weather["kind"], 0.2)
        rate = 0.15 + sun * (1 - 0.7 * shade) + 0.4 * self.weather.get("wind", 0)
        if o.get("heat", 0) > 0.2: rate += 3.0 * o["heat"]           # warmth by or in a fire drives the water out
        if o.get("shape"): rate *= 1.4                               # thin walls dry faster than a lump
        o["dryness"] = min(1.0, d + rate * dt / 1100)

    def _objects(self, dt):
        days = dt / MIN_PER_DAY
        raining = self.weather["kind"] in ("rain", "storm")
        g = self.sky.get("gravity", 1.0)
        roofed = set()
        if raining:  # one pass to find roofed tiles instead of a scan per object
            roofed = {(s["x"], s["y"]) for s in self.objects.values()
                      if s["kind"] == "structure" and s["held_by"] is None and s.get("shelter", 0) >= 0.5}
        for o in list(self.objects.values()):
            o["age"] = o.get("age", 0) + dt
            if raining and o["held_by"] is None and (o["x"], o["y"]) not in roofed and self.tile(o["x"], o["y"]) != CAVE:
                o["wet"] = min(1.0, o.get("wet", 0) + 0.01 * dt)
            elif o.get("wet", 0) > 0:
                o["wet"] = max(0.0, o["wet"] - 0.002 * dt * (2 if self.weather["kind"] == "clear" else 1))
            if o.get("material") == "clay":
                self._dry_clay(o, dt, raining and (o["x"], o["y"]) not in roofed)
            if o.get("heat", 0) > 0 and not o.get("burning"):
                o["heat"] = max(0.0, o["heat"] - 0.01 * dt)
            if o["held_by"] is None and self.tile(o["x"], o["y"]) == RIVER and not o.get("plant") and not o.get("animal") and o["kind"] != "structure":
                if self.prop(o, "density") < 1.0 and self.rng.random() < 0.05 * dt:
                    self._drift(o)
            if g < 0.2 and o["held_by"] is None and not o.get("plant") and o["kind"] != "structure":
                o["floating"] = True
            elif o.get("floating"):
                o["floating"] = False
            dur = MATERIALS.get(o.get("material") or "", {}).get("durability")
            if dur and not o.get("plant") and not o.get("animal") and o["kind"] not in ("structure",):
                rate = 1.0 / dur * (3 if o.get("wet", 0) > 0.5 and o["material"] in ("berry", "fruit", "meat", "fish", "mushroom", "pale_mushroom", "dark_berry") else 1)
                if o.get("cooked"): rate *= 0.5
                o["rot"] = o.get("rot", 0) + rate * days
                if o["rot"] >= 1.0:
                    if o["held_by"] is not None:  # otherwise it would silently vanish from his hands
                        self._emit("rotted_away", o["x"], o["y"], text=f"{APPEARANCE.get(o['kind'], o['kind']).capitalize()} you were carrying has rotted into a soft stinking mess; you let it fall.",
                                   holder=o["held_by"], obj=o["id"])
                    if o["held_by"] is None and o["material"] in ("berry", "fruit", "dark_berry") and self.tile(o["x"], o["y"]) in (GRASS, FOREST, SOIL) and self.rng.random() < 0.15:
                        self.add("sprout", o["x"], o["y"], plant=True, grows_into={"berry": "berry_bush", "fruit": "tree", "dark_berry": "dark_bush"}[o["material"]], size=0.05, stock=0)
                    self.remove(o["id"])
        # structures weather and can fail
        for o in [s for s in self.objects.values() if s["kind"] == "structure"]:
            o["wear"] = o.get("wear", 0) + days * (1 / max(30, o.get("durability", 300))) * (3 if self.weather["kind"] == "storm" else 1)
            self._structure_climate(o, dt)
            if o["wear"] > 0.7 and not o.get("warned_wear"):
                o["warned_wear"] = True
                self._emit("structure_worn", o["x"], o["y"], text="The structure creaks; pieces of it have rotted and slipped. It needs repair or it will fall.",
                           obj=o["id"], owner=o.get("builder"))
            if self.weather["kind"] == "storm" and self.rng.random() < 0.0004 * dt * (1 - o.get("stability", 0.5)):
                self.collapse(o, "The wind tears at the structure and it comes down.")
            elif o.get("wear", 0) > 1.0:
                self.collapse(o, "Weakened by time, the structure sags and falls apart.")

    def _drift(self, o):
        best = None
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nx, ny = o["x"] + dx, o["y"] + dy
            if self.inside(nx, ny) and self.tile(nx, ny) in (RIVER, OCEAN, LAKE):
                v = self.elev[ny][nx]
                if best is None or v < best[0]: best = (v, nx, ny)
        if best:
            o["x"], o["y"] = best[1], best[2]

    def collapse(self, o, text):
        self._emit("structure_collapse", o["x"], o["y"], text=text, loud=True, obj=o["id"], owner=o.get("builder"))
        for p in o.get("parts", []):
            p = dict(p); p["x"], p["y"] = o["x"] + self.rng.randint(-1, 1), o["y"] + self.rng.randint(-1, 1)
            if not self.inside(p["x"], p["y"]): p["x"], p["y"] = o["x"], o["y"]
            p["id"] = self.next_id; self.next_id += 1; p["held_by"] = None
            self.objects[p["id"]] = p
        self.remove(o["id"])

    def _animals(self, dt):
        r = self.rng
        for o in list(self.objects.values()):
            if not o.get("animal") or o.get("dead") or o["held_by"] is not None or o.get("companion"):
                continue
            spec = ANIMAL_KINDS[o["kind"]]
            if r.random() < 0.02 * dt:
                nx, ny = o["x"] + r.randint(-1, 1), o["y"] + r.randint(-1, 1)
                if self.inside(nx, ny) and self.tile(nx, ny) in spec["terrain"]:   # off the edge reads as sea; never swim out of the world
                    o["x"], o["y"] = nx, ny

    def _daily(self):
        r = self.rng
        season = season_of(self.minute)
        for o in list(self.objects.values()):
            if o.get("plant"):
                if o["kind"] == "sprout":
                    o["size"] += 0.02 if season in ("spring", "summer") else 0.004
                    if o["size"] >= 0.3:
                        o["kind"] = o.pop("grows_into", "berry_bush"); o["size"] = 0.3
                        self._emit("plant_grown", o["x"], o["y"], text="A young plant has grown where there was only a sprout.", obj=o["id"])
                elif o["kind"] == "tree" and not o.get("burnt"):
                    o["size"] = min(1.2, o.get("size", 1) + (0.002 if season in ("spring", "summer") else 0))
                    if r.random() < 0.02:
                        bx, by = o["x"] + r.randint(-1, 1), o["y"] + r.randint(-1, 1)
                        if self.inside(bx, by): self.add("branch", bx, by)
                    if season == "autumn" and o.get("stock") and r.random() < 0.15:
                        o["stock"] -= 1; self.add("fruit", o["x"], o["y"])
            if o.get("animal") and o.get("dead"):
                o["rot"] = o.get("rot", 0) + 0.25
                if o["rot"] > 1: self.remove(o["id"])
        # animal populations recover
        for kind, cap in (("rabbit", 16), ("deer", 7), ("boar", 3), ("fish", 20)):
            alive = sum(1 for o in self.objects.values() if o["kind"] == kind and o.get("animal") and not o.get("dead"))
            if alive < cap and r.random() < (0.3 if season in ("spring", "summer") else 0.05):
                spot = self.random_tile(ANIMAL_KINDS[kind]["terrain"])
                if spot: self.add(kind, *spot, animal=True, hp=1.0, mass=ANIMAL_KINDS[kind]["mass"])
        # trees seed new trees, grass dries in summer
        if r.random() < 0.3:
            trees = [o for o in self.objects.values() if o["kind"] == "tree" and not o.get("burnt")]
            if trees:
                t = r.choice(trees); x, y = t["x"] + r.randint(-2, 2), t["y"] + r.randint(-2, 2)
                if self.tile(x, y) in (GRASS, FOREST) and not any(o["kind"] == "tree" for o in self.at(x, y)):
                    self.add("sprout", x, y, plant=True, grows_into="tree", size=0.05, stock=0)
        if season in ("summer", "autumn") and r.random() < 0.5:
            spot = self.random_tile({GRASS})
            if spot: self.add("dry_grass", *spot)
        if r.random() < 0.2:
            t = self.random_tile({FOREST})
            if t: self.add("branch", *t)

    def _season_stock(self, initial=False):
        season = season_of(self.minute)
        for o in self.objects.values():
            if o.get("plant") and o["kind"] in PLANT_KINDS:
                _, _, seasons = PLANT_KINDS[o["kind"]]
                o["stock"] = (self.rng.randint(2, 6) if o["kind"] != "tree" else self.rng.randint(1, 4)) if season in seasons else 0

    # ------------------------------------------------------------ persistence
    def to_dict(self) -> dict:
        return {"seed": self.seed, "w": self.w, "h": self.h, "minute": self.minute, "terrain": ["".join(r) for r in self.terrain],
                "elev": self.elev, "objects": list(self.objects.values()), "next_id": self.next_id, "weather": self.weather,
                "sky": self.sky, "fires": {str(k): v for k, v in self.fires.items()}, "history_events": self.history_events[-500:],
                "rng": _rng_state(self.rng)}

    @classmethod
    def from_dict(cls, d: dict) -> "World":
        w = cls.__new__(cls)
        w.seed, w.w, w.h, w.minute = d["seed"], d["w"], d["h"], d["minute"]
        w.rng = random.Random(); w.rng.setstate(_rng_unstate(d["rng"]))
        w.terrain = [list(r) for r in d["terrain"]]; w.elev = d["elev"]
        w.objects = {o["id"]: o for o in d["objects"]}; w.next_id = d["next_id"]
        w.weather, w.sky = d["weather"], d["sky"]
        w.fires = {int(k): v for k, v in d.get("fires", {}).items()}
        w.events = []; w.history_events = d.get("history_events", [])
        w._return_strays()
        return w

    def _return_strays(self):
        """Anything that ended up beyond the edge of the world (an old bug let fish swim off it) is brought back."""
        for o in list(self.objects.values()):
            if o.get("held_by") is not None or self.inside(o["x"], o["y"]):
                continue
            spec = ANIMAL_KINDS.get(o["kind"]) if o.get("animal") else None
            spot = self.random_tile(spec["terrain"]) if spec else None
            if spot: o["x"], o["y"] = spot
            else: o["x"], o["y"] = min(self.w - 1, max(0, o["x"])), min(self.h - 1, max(0, o["y"]))


def _rng_state(r):
    s = r.getstate(); return [s[0], list(s[1]), s[2]]


def _rng_unstate(s):
    return (s[0], tuple(s[1]), s[2])
