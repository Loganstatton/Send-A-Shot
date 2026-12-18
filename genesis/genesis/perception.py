"""What the inhabitant can sense. It never sees world state directly: only
what is in reach of its eyes, ears, skin and body."""
from __future__ import annotations

import math

from .world import (BEACH, CAVE, FOREST, GRASS, LAKE, MOUNTAIN, OCEAN, RIVER, ROCK, SOIL, TERRAIN_NAMES, WATER, season_of)

DIRS = [("north", 0, -1), ("north-east", 1, -1), ("east", 1, 0), ("south-east", 1, 1),
        ("south", 0, 1), ("south-west", -1, 1), ("west", -1, 0), ("north-west", -1, -1)]
DIR_VEC = {n: (dx, dy) for n, dx, dy in DIRS}


def direction_word(dx: int, dy: int) -> str:
    if dx == 0 and dy == 0:
        return "here"
    a = math.degrees(math.atan2(dy, dx))  # 0 = east, 90 = south
    idx = int(((a + 90 + 22.5) % 360) // 45)
    return DIRS[idx][0]


def where(dx: int, dy: int) -> str:
    d = max(abs(dx), abs(dy))
    if d == 0:
        return "right here"
    return f"{d} step{'s' if d > 1 else ''} {direction_word(dx, dy)}"


def view_radius(world, x, y) -> int:
    dl = world.daylight()
    r = 2 + 7 * dl
    if world.weather["kind"] == "fog": r *= 0.4
    elif world.weather["kind"] in ("rain", "snow"): r *= 0.75
    elif world.weather["kind"] == "storm": r *= 0.5
    r += max(0.0, world.elev[y][x] - 0.45) * 20  # high ground sees far
    if any(max(abs(f["x"] - x), abs(f["y"] - y)) <= 1 for f in world.fires.values()):
        r = max(r, 3)
    if world.tile(x, y) == CAVE: r = min(r, 2)
    return max(1, int(r))


def perceive(world, being) -> dict:
    x, y = being.x, being.y
    r = view_radius(world, x, y)
    out = {"ground": TERRAIN_NAMES.get(world.tile(x, y), "ground"), "view_radius": r}
    if world.tile(x, y) == CAVE:  # one tile is the whole cave: say he is in it, or he keeps looking for an "inside"
        out["ground"] = "dry rock floor inside a shallow cave. Rock walls and a roof are around you; wind and rain cannot reach you here. The cave goes no deeper than where you stand"
    # landscape by direction
    land = []
    for name, dx, dy in DIRS:
        seen = {}
        for d in range(1, r + 1):
            tx, ty = x + dx * d, y + dy * d
            if not world.inside(tx, ty):
                seen.setdefault("edge", d); break
            t = world.tile(tx, ty)
            seen.setdefault(t, d)
            if t in (MOUNTAIN,) and d > 1: break
        parts = []
        for t, d in sorted(seen.items(), key=lambda kv: kv[1]):
            if t == "edge":
                parts.append(f"open sea stretching away without end ({d} steps)")
            elif t in (RIVER, LAKE, OCEAN, MOUNTAIN, CAVE, FOREST, ROCK) or d == 1:
                parts.append(f"{TERRAIN_NAMES[t]} ({d} step{'s' if d > 1 else ''})")
        if parts:
            land.append(f"{name}: " + ", ".join(parts[:3]))
    out["landscape"] = land
    # things
    things, far = [], []
    for o in world.near(x, y, r):
        dx, dy = o["x"] - x, o["y"] - y
        d = max(abs(dx), abs(dy))
        if o.get("floating"):
            desc = world.describe(o) + ", drifting in the air"
        else:
            desc = world.describe(o)
        if d <= 2:
            things.append({"ref": f"o{o['id']}", "what": desc, "where": where(dx, dy), "d": d,
                           "within_reach": d <= 1})  # hands reach one step; farther things need a step closer first
        elif o.get("animal") or o["kind"] in ("structure", "monolith", "gold_cube") or o.get("burning") or (o["kind"] == "tree" and o.get("stock")):
            far.append({"ref": f"o{o['id']}", "what": desc, "where": where(dx, dy)})
    # identical things in one place are one sight ("13 heaps of grey ash"), so a pile of ash cannot crowd out everything else
    groups = {}
    for t in things:
        g = groups.setdefault((t["what"], t["where"]), dict(t, n=0))
        g["n"] += 1
    things = []
    for g in groups.values():
        if g["n"] > 1:
            g["what"] = f"{g['what']} (and {g['n'] - 1} more like it)"
        things.append({k: v for k, v in g.items() if k != "n"})
    things.sort(key=lambda t: (t["d"], t["where"]))
    for t in things: t.pop("d", None)
    out["near"] = things[:24]
    out["in_view"] = far[:12]
    # sky and weather
    out["sky"] = sky_words(world)
    t = world.temperature(x, y)
    out["air"] = ("freezing" if t < 0 else "cold" if t < 8 else "cool" if t < 15 else "mild" if t < 22 else "warm" if t < 28 else "hot") + \
                 ("; strong wind" if world.weather["wind"] > 0.6 else "; a breeze" if world.weather["wind"] > 0.25 else "")
    fd = min((max(abs(f["x"] - x), abs(f["y"] - y)) for f in world.fires.values()), default=99)
    if fd == 0: out["air"] += "; the fire is right beside you and its heat is on your face, hands and body"
    elif fd == 1: out["air"] += "; you feel the heat of a fire one step away"
    elif fd == 2: out["air"] += "; faint warmth reaches you from a fire two steps away"
    sh = world.shelter_at(x, y)
    if sh >= 0.5: out["cover"] = "there is cover over you"
    # sounds and sights of recent events
    heard = []
    for ev in world.events:
        if not ev.get("text") or (ev.get("holder") is not None and ev["holder"] != being.id):
            continue  # silent bookkeeping events would otherwise show up as blank sounds
        if ev.get("x") is None:
            heard.append(ev["text"]); continue
        d = max(abs(ev["x"] - x), abs(ev["y"] - y))
        if d <= r or (ev.get("loud") and d <= 25):
            heard.append(ev["text"] + ("" if d <= 1 else f" ({where(ev['x'] - x, ev['y'] - y)})"))
    if any(world.tile(x + dx, y + dy) == RIVER for _, dx, dy in DIRS):
        heard.append("the rush of flowing water")
    if any(world.tile(x + dx * 2, y + dy * 2) == OCEAN for _, dx, dy in DIRS):
        heard.append("waves breaking")
    out["sounds"] = heard[:10]
    out["senses"] = senses(world, being)
    return out


def senses(world, being) -> list[str]:
    """Light, sound, smell and touch as he would meet them, drawn only from what is really around him.
    Short plain sentences; never anything that is not actually there."""
    x, y = being.x, being.y
    t, dl, w = world.tile(x, y), world.daylight(), world.weather["kind"]
    wind, season, h = world.weather["wind"], season_of(world.minute), world.sun_hour()
    temp = world.temperature(x, y)
    fd = min((max(abs(f["x"] - x), abs(f["y"] - y)) for f in world.fires.values()), default=99)
    near = world.near(x, y, 3)
    def within(r, pred): return any(max(abs(o["x"] - x), abs(o["y"] - y)) <= r and pred(o) for o in near)
    out = []
    # light
    if fd <= 2 and dl < 0.5:
        out.append("orange firelight flickers over " + ("the rock walls and roof around you" if t == CAVE else "the ground around you") + ", and shadows jump")
    elif t == CAVE:
        out.append("the light inside the cave is dim and grey" if dl > 0.5 else "inside the cave it is almost completely dark")
    elif dl <= 0.05:
        out.append("darkness; you can make out only shapes close by")
    elif dl < 0.5:
        out.append("the light is low and soft, colours fading" if h > 12 else "pale early light is creeping over the land")
    elif w == "clear":
        out.append("bright sunlight; shadows lie sharp on the ground" if 9 <= h <= 15 else "long slanting sunlight turns everything golden")
    if (dl > 0.3 and w not in ("rain", "storm", "snow") and wind <= 0.6 and t != LAKE
            and any(world.tile(x + dx, y + dy) == LAKE for dx in (-1, 0, 1) for dy in (-1, 0, 1))):
        out.append("the still water beside you is smooth as glass, mirroring the sky and whatever leans over it")
    if season == "winter" and dl > 0.05 and w in ("clear", "cloudy") and h < 10 and temp < 2 and t not in (CAVE,) + tuple(WATER):
        out.append("a thin white frost stiffens the grass and glitters where the light hits it")
    if w == "snow" and t != CAVE:
        out.append("snowflakes drift down and melt on your skin")
    # sound
    if fd <= 2:
        out.append("the crackle and pop of burning wood" + (" echoes off the stone" if t == CAVE else ""))
    if w == "storm":
        out.append("thunder rolls and the wind howls")
    elif w == "rain":
        out.append("rain drums on the rock above you" if t == CAVE else "rain patters on the ground and on your skin")
    elif wind > 0.6 and t != CAVE:
        out.append("the wind roars in your ears")
    elif wind > 0.3 and t != CAVE:
        out.append("wind hisses through the " + ("trees" if t == FOREST else "grass" if t == GRASS else "air"))
    elif t == CAVE and fd > 2:
        out.append("it is very quiet in here; small sounds echo")
    if within(3, lambda o: o.get("animal") and not o.get("dead") and o["kind"] != "fish" and not o.get("companion")):
        out.append("something small moves and rustles nearby")
    from .companion import senses as _dog_senses
    out.extend(_dog_senses(world, being))
    # smell
    if fd <= 3:
        out.append("the sharp smell of woodsmoke")
    if within(1, lambda o: o.get("rot", 0) > 0.6):
        out.append("a sour, rotten smell")
    if within(1, lambda o: o.get("material") in ("berry", "fruit")):
        out.append("a faint sweet smell of fruit")
    if any(world.tile(x + dx, y + dy) == OCEAN for dx in range(-3, 4) for dy in range(-3, 4)):
        out.append("salt on the air")
    elif w in ("rain", "storm") or (t in (GRASS, FOREST, SOIL) and world.weather.get("cloud", 0) > 0.8):
        out.append("the smell of wet earth")
    # touch: under foot and on the skin
    foot = {GRASS: "soft grass under your feet", FOREST: "springy leaf litter under your feet", BEACH: "gritty sand under your feet",
            ROCK: "hard bare rock under your feet", MOUNTAIN: "loose, steep stone under your feet", CAVE: "cold dry stone under you",
            SOIL: "loose turned earth under your feet"}.get(t)
    if t in WATER: foot = "cold water around your legs"
    if foot: out.append(foot)
    if being.body.wet > 0.6:
        out.append("your skin is cold and slick with water")
    if fd > 1 and t != CAVE and temp < 4 and wind > 0.2:
        out.append("the cold air bites at your skin")
    return out[:8]


def sky_words(world) -> str:
    dl = world.daylight()
    w = world.weather["kind"]
    h = world.sun_hour()
    parts = []
    if world.sky.get("color"):
        parts.append(f"the sky is {world.sky['color']}")
    if dl <= 0.05:
        if world.weather["cloud"] < 0.6:
            moons = world.sky.get("moons", 1)
            phase = (world.minute // (24 * 60)) % 28
            moon = "no moon" if phase in (0, 1, 27) else ("a full moon" if 12 <= phase <= 16 else "a partial moon")
            parts.append("night; stars fill the sky" + (f", {moon}" if moons == 1 else f", {moons} moons"))
        else:
            parts.append("dark night under clouds")
    else:
        if world.weather["cloud"] < 0.6:
            pos = "low in the east" if h < 9 else "high overhead" if h < 15 else "low in the west"
            if world.sky.get("sun_stopped"): pos += ", and it has not moved"
            parts.append(f"daylight; the sun is {pos}" if dl > 0.5 else "dim light at the edge of day")
        else:
            parts.append("grey daylight" if dl > 0.5 else "dim light under clouds")
    parts.append({"clear": "clear", "cloudy": "overcast", "rain": "raining", "storm": "a storm rages", "snow": "snowing", "fog": "foggy"}[w])
    return "; ".join(parts)
