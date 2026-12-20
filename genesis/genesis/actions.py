"""Physical actions. The mind proposes an action; this module works out what
physically happens from material properties and the being's practised skill.
There are no recipes: results follow from hardness, brittleness, flexibility,
flammability, heat, wetness and so on, and are reported as sensations."""
from __future__ import annotations

import re

from .perception import DIR_VEC, where
import random as _random
from .world import CAVE, ROCK, MOUNTAIN, TERRAIN_NAMES, LAKE, MATERIALS, MOVE_COST, OCEAN, RIVER, SOIL, WATER, GRASS, FOREST, BEACH, MIN_PER_DAY

ACTIONS_HELP = """move {direction: north|north-east|east|south-east|south|south-west|west|north-west, steps: 1-20}
go_to {target: a thing ref like "o12", or the name of a place you have named}
look {direction}                         turn your head and look that way (north, north-east, ...)
examine {target}                         look closely, touch, smell, weigh it in your hands ("ground" feels the place you stand; "myself" looks over your own body)
take {target}                            pick something up (you can carry limited weight); "grass" pulls up the grass you stand on; "leaves" strips leafy twigs from a tree or bush beside you
drop {item}
eat {item}                               put something in your mouth and swallow it
drink {}                                 drink from water next to you
strike {tool, target}                    hit target with a held tool ("hand" to use your fist; target may be "ground")
rub {item, against}                      rub a held item hard against another (or against 'rock' on bare rock), again and again
cut {tool, target}                       draw an edge across something
bind {items: [ref, ref], binder}         tie two things together with something flexible
carve {tool, target, shape}              shape something with a tool; shape = what you intend to make
shape {target, shape}                    mould something soft with your hands
dig {}                                   dig into the ground where you stand
plant {item}                             push something into the ground here
build {item, onto, as}                   set a held item into a structure here (onto: a structure ref, or "new");
                                         as (optional) = frame, wall, roof, door, hearth, floor, plaster, or repair
dismantle {target}                       take a structure apart
wear {item}                              put something on your body
put {item, into}                         put a held item into "fire", "water", or onto/into a thing ref
throw {item, direction}
mark {target, text}                      scratch signs into a surface; text = what you mean them to record
speak {text}                             make sounds aloud with your voice
name_place {name}                        give the place where you stand a name, so you can return to it
name {target, name}                      give a name to an animal or a thing within reach
unwind {}                                lie back and let your mind go quiet: watch the sky or the fire, listen, hum to yourself
rest {hours}  sleep {hours}  wait {hours}  (you can lie down to sleep whenever you like)
reflect {}                               stop and think about your experiences
"""

ACTION_NAMES = ["move", "go_to", "look", "examine", "take", "drop", "eat", "drink", "strike", "rub", "cut", "bind", "carve", "shape", "dig",
                "plant", "build", "dismantle", "wear", "put", "throw", "mark", "speak", "name_place", "name", "rest", "sleep", "wait", "reflect", "unwind"]

# How hard each kind of activity works the body (1 = ordinary handling and walking on easy ground).
EXERTION = {"move": 1.3, "go_to": 1.3, "dig": 2.6, "rub": 2.4, "strike": 1.8, "cut": 1.5, "carve": 1.5, "build": 2.0, "dismantle": 2.0,
            "throw": 1.4, "plant": 1.4, "bind": 1.0, "shape": 0.9, "take": 1.0, "put": 0.8, "drop": 0.6, "wear": 0.6, "mark": 0.9,
            "examine": 0.6, "look": 0.4, "eat": 0.5, "drink": 0.5, "speak": 0.5, "name_place": 0.4, "reflect": 0.4}


def exertion(world, being, name):
    """Effort of an activity, heavier when carrying a load."""
    load = min(1.0, carried_mass(world, being) / max(1.0, being.body.carry_limit))
    return EXERTION.get(name, 1.0) * (1 + (0.8 * load if name in ("move", "go_to") else 0.3 * load))


class Result(dict):
    """ok, minutes, text (what was sensed), plus optional effects."""


def _r(ok, minutes, text, **kw):
    return Result(ok=ok, minutes=minutes, text=text, **kw)


def resolve(world, being, ref, reach=1, held_only=False):
    if not ref or not isinstance(ref, str):
        return None
    m = re.match(r"\s*o?(\d+)", ref)  # tolerate stray characters a model sometimes appends ("o621'}")
    if not m:
        return _resolve_by_name(world, being, ref, reach, held_only)
    o = world.objects.get(int(m.group(1)))
    if not o:
        return None
    if o["held_by"] == being.id:
        return o
    if held_only or o["held_by"] is not None:
        return None
    if max(abs(o["x"] - being.x), abs(o["y"] - being.y)) <= reach:
        return o
    return None


_STOP = {"a", "an", "the", "of", "some", "my", "this", "that", "piece", "bit", "with", "and"}


def _resolve_by_name(world, being, ref, reach, held_only):
    """'root', 'the glassy stone', 'dry grass': match a plain name against what he holds, then what is in reach."""
    words = [w for w in re.findall(r"[a-z]+", ref.lower()) if w not in _STOP and len(w) > 1]
    if not words:
        return None
    def fits(o):
        text = (world.describe(o) + " " + o["kind"].replace("_", " ") + " " + str(o.get("material") or "")).lower()
        return all(w in text or w.rstrip("s") in text for w in words)
    held = [world.objects[i] for i in being.held if i in world.objects and fits(world.objects[i])]
    if held or held_only:
        return held[0] if held else None
    near = [o for o in world.near(being.x, being.y, reach) if fits(o)]
    near.sort(key=lambda o: max(abs(o["x"] - being.x), abs(o["y"] - being.y)))
    return near[0] if near else None


def carried_mass(world, being):
    return sum(world.objects[i].get("mass", 0.5) for i in being.held if i in world.objects)


def skill(being, name):
    return being.skills.get(name, 0.0)


def practice(being, name, amount=0.02):
    being.skills[name] = min(1.0, being.skills.get(name, 0.0) + amount * (1 - being.skills.get(name, 0.0)))


PRIMARY_ARG = {"take": "target", "examine": "target", "go_to": "target", "dismantle": "target", "move": "direction", "look": "direction",
               "eat": "item", "drop": "item", "put": "item", "wear": "item", "plant": "item", "build": "item", "throw": "item",
               "speak": "text", "name_place": "name", "name": "target", "sleep": "hours", "rest": "hours", "wait": "hours", "unwind": "hours"}


def normalize(action):
    """An action as the mind wrote it, made into {action, args}. A model sometimes writes the args as plain text or a
    list, or gives only the action's name; that is understood rather than allowed to stop the simulation."""
    if isinstance(action, str):
        action = {"action": action}
    if not isinstance(action, dict):
        return {"action": "", "args": {}}
    name = str(action.get("action") or "").strip()
    args = action.get("args")
    if name in ("give", "feed", "offer"):   # holding food out to an animal is putting it where the animal is
        name = "put"
        if isinstance(args, dict):
            args = dict(args); args.setdefault("into", args.pop("to", None) or args.pop("target", None) or args.pop("animal", None))
    if isinstance(args, str):
        try:
            import json as _json
            args = _json.loads(args)
        except ValueError:
            pass
    if isinstance(args, list):
        args = args[0] if len(args) == 1 else {"items": args} if name == "bind" else (args[0] if args else {})
    if isinstance(args, (str, int, float)) and not isinstance(args, bool):
        args = {PRIMARY_ARG.get(name, "target"): args} if str(args).strip() else {}
    if not isinstance(args, dict):
        args = {}
    clean = {}
    for k, v in args.items():   # a model sometimes wraps a ref in a list or sends null; keep messages readable
        if k != "items":
            while isinstance(v, (list, tuple)) and len(v) == 1:
                v = v[0]
            if v is None or isinstance(v, (dict, list, tuple)):
                continue
        clean[k] = v
    return {"action": name, "args": clean}


def execute(world, being, action: dict) -> Result:
    action = normalize(action)
    name = action["action"]
    args = action["args"]
    fn = globals().get("act_" + name)
    if name not in ACTION_NAMES or not fn:
        return _r(False, 1, f"You cannot do '{name}'.")
    try:
        return fn(world, being, args)
    except (KeyError, TypeError, ValueError, AttributeError) as e:
        return _r(False, 1, f"You fumble and fail to do that ({e}).")


# ------------------------------------------------------------------ movement
def step_cost(world, being, nx, ny):
    t = world.tile(nx, ny)
    if not world.inside(nx, ny):
        return None
    if t == OCEAN:
        # shallow coastal sea can be waded; open sea cannot
        return 8 if world.elev[ny][nx] > 0.06 else None
    if t == LAKE:
        return 8
    return MOVE_COST[t]


def _cave_note(world, before, being):
    was, now = world.tile(*before) == CAVE, world.tile(being.x, being.y) == CAVE
    if now and not was: return " You step in under the rock: you are inside the cave now, out of the wind and rain. It goes no deeper than this."
    if was and not now: return " You step out of the cave into the open."
    if now: return " You are inside the cave."
    return ""


def act_move(world, being, a):
    start = (being.x, being.y)
    d = DIR_VEC.get(str(a.get("direction", "")).lower())
    if not d:
        return _r(False, 1, "You are not sure which way that is.")
    steps = max(1, min(20, int(a.get("steps", 1) or 1)))
    mins, moved, stop, waded = 0, 0, "", False
    for _ in range(steps):
        nx, ny = being.x + d[0], being.y + d[1]
        c = step_cost(world, being, nx, ny)
        if c is None:
            stop = "Deep water (or the edge of everything) blocks the way; you cannot go further." if world.inside(nx, ny) else "Open sea without end blocks the way."
            break
        if world.tile(nx, ny) in WATER:
            being.body.wet = 1.0; waded = True
        being.x, being.y = nx, ny; being.facing = d
        mins += c; moved += 1
        for i in being.held:
            o = world.objects.get(i)
            if o: o["x"], o["y"] = nx, ny
    if not moved:
        return _r(False, 1, stop)
    practice(being, "travel", 0.002 * moved)
    return _r(True, mins, f"You walk {moved} step{'s' if moved > 1 else ''} {a.get('direction')}." + (" " + stop if stop else "")
              + (" You wade through water and are soaked to the skin." if waded else "") + _cave_note(world, start, being), moved=moved)


def act_look(world, being, a):
    d = DIR_VEC.get(str(a.get("direction", "")).lower().replace(" ", "-"))
    if not d:
        return _r(False, 1, "You are not sure which way that is.")
    being.facing = d
    return _r(True, 1, f"You turn and look {a.get('direction')}.")


def _route(world, being, tx, ty, near=False):
    """Cheapest walkable route (Dijkstra over the tile grid) to (tx, ty), or to a tile next to it when `near`.
    Returns the tiles to step on, or [] if there is no way."""
    import heapq
    start = (being.x, being.y)
    def done(p): return p == (tx, ty) or (near and max(abs(tx - p[0]), abs(ty - p[1])) <= 1)
    if done(start): return []
    dist, prev, pq = {start: 0}, {}, [(0, start)]
    while pq:
        d, p = heapq.heappop(pq)
        if d > dist.get(p, 1e18): continue
        if done(p):
            path = []
            while p != start: path.append(p); p = prev[p]
            return path[::-1]
        for ox in (-1, 0, 1):
            for oy in (-1, 0, 1):
                q = (p[0] + ox, p[1] + oy)
                if q == p: continue
                c = step_cost(world, being, *q)
                if c is None: continue
                if world.tile(*q) in WATER and not done(q):
                    c += 25  # wading soaks you: go around unless there is no other way
                nd = d + c
                if nd < dist.get(q, 1e18):
                    dist[q], prev[q] = nd, p; heapq.heappush(pq, (nd, q))
    return []


def act_go_to(world, being, a):
    tgt = a.get("target")
    tx = ty = None
    o = None
    if isinstance(tgt, str) and tgt.startswith("o") and tgt[1:].isdigit():
        o = world.objects.get(int(tgt[1:]))
        if o and o["held_by"] is None:
            tx, ty = o["x"], o["y"]
    if tx is None:
        place = being.places.get(str(tgt).strip().lower()) if tgt else None
        if place:
            tx, ty = place["x"], place["y"]
    if tx is None:
        if not tgt:
            return _r(False, 1, "You need somewhere to go: a thing you can see (like o12) or a place you have named.")
        return _r(False, 1, f"You do not know how to get to '{tgt}'.")
    mins, moved, start, waded = 0, 0, (being.x, being.y), False
    for nx, ny in _route(world, being, tx, ty, near=o is not None)[:40]:
        c = step_cost(world, being, nx, ny)
        being.facing = (max(-1, min(1, nx - being.x)), max(-1, min(1, ny - being.y)))
        being.x, being.y = nx, ny; mins += c; moved += 1
        if world.tile(being.x, being.y) in WATER: being.body.wet = 1.0; waded = True
        for i in being.held:
            h = world.objects.get(i)
            if h: h["x"], h["y"] = being.x, being.y
    arrived = (being.x, being.y) == (tx, ty) or (o is not None and max(abs(tx - being.x), abs(ty - being.y)) <= 1)
    if not moved and not arrived:
        return _r(False, 1, "You cannot find a way there.")
    practice(being, "travel", 0.002 * moved)
    left = max(abs(tx - being.x), abs(ty - being.y))
    return _r(True, max(1, mins), ("You arrive." if arrived else f"You travel {moved} steps; it is still {left} steps away.")
              + (" The way led through water: you waded and are soaked to the skin." if waded else "") + _cave_note(world, start, being),
              moved=moved, arrived=arrived)


# ------------------------------------------------------------------ handling
GROUND_WORDS = ("ground", "here", "floor", "earth", "soil", "cave", "place", "around", "spot", "terrain", "dirt", "sand", "rock")


def _examine_ground(world, being):
    x, y = being.x, being.y
    t = world.tile(x, y)
    bits = [f"You crouch and feel the ground where you stand: {TERRAIN_NAMES.get(t, 'ground')}"]
    if t == CAVE:
        bits.append("dry, cold stone under you, rock walls and a low roof close around; no wind or rain reaches in, and it goes no deeper than this")
    elif t == SOIL:
        bits.append("loose earth that has already been dug over")
    elif t in (GRASS, FOREST):
        bits.append("living grass and earth" + (" under trees that break the wind a little" if t == FOREST else ""))
    if t != CAVE:
        sh = world.shelter_at(x, y)
        bits.append("there is cover over you" if sh >= 0.5 else "nothing overhead shelters you")
        wet = world.weather["kind"] in ("rain", "storm", "snow") and sh < 0.5
        bits.append("it is wet" if wet else "it is dry")
    things = [world.describe(o) for o in world.at(x, y)]
    bits.append(("lying here: " + ", ".join(things[:6])) if things else "nothing lies here")
    return _r(True, 2, "; ".join(bits) + ".")


HAIR = ["black", "dark brown", "brown", "reddish brown", "sandy"]
EYES = ["dark brown", "brown", "grey", "green", "pale blue"]
SKIN = ["pale", "olive", "tanned brown", "deep brown", "dark"]


def looks_for(seed):
    """Its own appearance, fixed from the world's seed (a separate generator, so nothing else in the world shifts)."""
    r = _random.Random(seed * 31 + 5)
    return {"hair": r.choice(HAIR), "eyes": r.choice(EYES), "skin": r.choice(SKIN),
            "face": r.choice(["a narrow face", "a broad face", "a long face with high cheekbones", "a round face", "a square jaw"]),
            "mark": r.choice(["a small scar through one eyebrow", "a dark mole on one cheek", "a crooked nose", "freckles across the nose", "no marks at all"])}


SELF_WORDS = ("myself", "self", "my body", "body", "my hands", "hands", "hand", "my face", "face", "me", "skin", "reflection", "my reflection")


def still_water_near(world, x, y):
    """Calm, lit still water next to it that would show a reflection."""
    if world.daylight() < 0.3 and min((max(abs(f["x"] - x), abs(f["y"] - y)) for f in world.fires.values()), default=99) > 1:
        return None
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            if world.tile(x + dx, y + dy) == LAKE:
                if world.weather["kind"] in ("rain", "storm") or world.weather["wind"] > 0.6:
                    return "broken"
                if world.weather["kind"] == "snow" or world.temperature(x + dx, y + dy) < -4:
                    return "ice"
                return "still"
    return None


def _examine_self(world, being, ref):
    b, body = being, being.body
    age_days = (world.minute - b.born) / MIN_PER_DAY
    if not getattr(b, "looks", None):
        b.looks = looks_for(world.seed)   # a being from before appearances existed
    looks = b.looks
    bits = []
    hands = ["your hands are " + ("scraped and scabbed" if body.integrity < 0.7 else "rough and calloused" if sum(b.skills.values()) > 1 else "unmarked")]
    if body.wet > 0.5: hands.append("wet")
    if body.warmth < 0.3: hands.append("numb with cold and shaking")
    bits.append(", ".join(hands))
    if body.satiety < 0.2: bits.append("your belly is hollow and your ribs show under your skin")
    elif body.satiety > 0.8: bits.append("your belly is full")
    if body.warmth < 0.3: bits.append("your skin is covered in gooseflesh")
    if body.integrity < 0.5: bits.append("bruises and cuts mark your arms and legs, and they ache when you move")
    if body.pain > 0.3: bits.append("something hurts when you touch it")
    hair = "short" if age_days < 20 else "shaggy, past your ears" if age_days < 90 else "long and tangled, past your shoulders"
    beard = "your chin is smooth" if age_days < 3 else "stubble rasps on your jaw" if age_days < 15 else "a beard has grown over your jaw"
    bits.append(f"when you touch your head, your hair is {hair}; {beard}")
    text = "You look yourself over: " + "; ".join(bits) + "."
    water = still_water_near(world, b.x, b.y)
    asked_face = any(w in ref for w in ("face", "reflection"))
    if water == "still" and looks:
        text += (f" As you lean over the still water, a face looks up at you from beneath its surface: {looks['face']}, {looks['skin']} skin, "
                 f"{looks['eyes']} eyes, {looks['hair']} hair that is {hair.split(',')[0]}" + (", and a beard" if age_days >= 15 else "")
                 + (f", {looks['mark']}" if looks.get("mark") != "no marks at all" else "")
                 + (", hollow cheeks" if body.satiety < 0.2 else "") + (", wet hair plastered down" if body.wet > 0.5 else "")
                 + ". When you move your head, it moves. When you lift a hand, a hand rises in the water.")
        return _r(True, 3, text, saw_face=True)
    if water == "broken":
        text += " The water next to you is too broken by wind and rain to show anything clearly."
    elif water == "ice":
        text += " The water next to you is frozen over and shows only a dull blur."
    elif asked_face:
        text += " You cannot see your own face; your fingers find " + (looks.get("face") or "a face") + "."
    return _r(True, 3, text)


def act_examine(world, being, a):
    o = resolve(world, being, a.get("target"), reach=1)
    if not o:
        ref = str(a.get("target") or "").lower().strip()
        if ref in SELF_WORDS or any(ref.startswith(w + " ") or ref.endswith(" " + w) for w in ("my", "myself", "face", "hands", "reflection")):
            return _examine_self(world, being, ref)
        if not ref or any(w in ref for w in GROUND_WORDS) and not re.match(r"\s*o?\d", ref):
            return _examine_ground(world, being)
        return _r(False, 1, "You cannot reach that to examine it. Only things one step away or closer, or what you hold, can be examined; you can also examine \"ground\" to feel where you stand.")
    if o.get("material") == "clay":
        dry = o.get("dryness", 0)
        feel = ["soft and cold and damp; it takes the print of your fingers" if dry < 0.35 else
                "firm and cool, like stiff leather; it no longer bends, but a fingernail still marks it" if dry < 0.85 else
                "dry, light and pale; it rings faintly when you tap it, and is fragile"]
        if o.get("heat", 0) > 0.5: feel.append("hot")
        if o.get("shape"): feel.append(f"shaped as {o['shape']}")
        return _r(True, 3, f"{world.describe(o).capitalize()}: " + ", ".join(feel) + ".", examined=o["id"])
    if o.get("companion"):
        from .companion import examine as _dog_examine
        return _r(True, 3, _dog_examine(world, o), examined=o["id"], calmed=o.get("bond", 0) > 0.2)
    m = MATERIALS.get(o.get("material") or "", {})
    feel = []
    if m:
        dens = m["density"]
        feel.append("heavy for its size" if dens > 3 else "light for its size" if dens < 0.8 else "of ordinary weight")
        feel.append("very hard" if m["hardness"] >= 6 else "hard" if m["hardness"] >= 3 else "soft")
        if m["flexibility"] > 0.6: feel.append("it bends easily")
        elif m["brittleness"] > 0.7: feel.append("it feels like it could chip or crack")
        if m["conductivity"] > 0.5: feel.append("cold to the touch")
        if o.get("material") == "unknown": feel = ["perfectly smooth, it does not warm under your hand, and nothing you do leaves any mark"]
    if o.get("burning"): feel.append("it is on fire")
    elif o.get("heat", 0) > 0.5: feel.append("hot")
    if o.get("cooked"): feel.append("it has been cooked")
    if o.get("holds_water"): feel.append("it holds water")
    if o.get("sharpness", 0) > 0.5: feel.append("it has a sharp edge")
    if o.get("wet", 0) > 0.5 and world.prop(o, "flammability") > 0.3: feel.append("too wet to burn until it dries")
    elif world.prop(o, "flammability") >= 0.8 and o.get("wet", 0) < 0.2 and not o.get("burning"): feel.append("dry enough to catch a spark")
    if o.get("wet", 0) > 0.5 and not world.prop(o, "flammability") > 0.3: feel.append("wet")
    smell = {"meat": "it smells of blood", "fish": "it smells strongly", "berry": "it smells sweet", "dark_berry": "it smells faintly bitter",
             "fruit": "it smells sweet and ripe", "pale_mushroom": "it smells earthy and sharp", "mushroom": "it smells earthy"}.get(o.get("material"))
    if smell: feel.append(smell)
    if o.get("rot", 0) > 0.8: feel.append("it is soft and rotten and will not last much longer")
    elif o.get("rot", 0) > 0.5: feel.append("it is starting to rot")
    if o.get("marks"): feel.append("scratched signs on it: " + "; ".join(f'"{m}"' for m in o["marks"][-3:]))
    if o.get("plant") and o.get("stock"): feel.append(f"there is something to pick from it ({o['stock']})")
    elif o.get("plant") and o["kind"] in ("tree", "berry_bush", "dark_bush", "root_plant"):
        feel.append("there is nothing to pick or dig from it right now")
    if o["kind"] == "structure": feel.append(f"made of {len(o.get('parts', []))} things; it feels {'solid' if o.get('stability', 0) > 0.6 else 'shaky'}")
    if o.get("mass"): feel.append(f"you could {'easily' if o['mass'] < 5 else 'barely' if o['mass'] < 30 else 'not'} lift it")
    if not feel: feel.append("small and ordinary; nothing more to learn by handling it")
    return _r(True, 3, f"{world.describe(o).capitalize()}: " + ", ".join(feel) + ".", examined=o["id"])


def _pull_grass(world, being):
    """Handfuls of the grass he stands in: dead and dry in autumn and winter, green and sappy otherwise."""
    from .world import season_of
    if world.tile(being.x, being.y) != GRASS:
        return _r(False, 1, "There is no grass growing where you stand.")
    wet = world.weather["kind"] in ("rain", "storm", "snow") and world.shelter_at(being.x, being.y) < 0.5
    if season_of(world.minute) in ("autumn", "winter") and not wet:
        if carried_mass(world, being) + 0.5 > being.body.carry_limit:
            return _r(False, 2, "Your arms are too full to carry that as well.")
        n = world.add("dry_grass", being.x, being.y, mass=0.5)
        n["held_by"] = being.id; being.held.append(n["id"])
        return _r(True, 5, "You tear up handfuls of the dead, pale grass around your feet. It is dry and light and crackles in your hands.", gained=n["id"])
    if wet:
        return _r(True, 5, "You tear up a handful of grass, but it is soaked and limp; it would not burn. You let it fall.")
    return _r(True, 5, "You tear up a handful of grass. It is green and full of sap, and would not catch a spark. You let it fall.")


def season_of_world(world):
    from .world import season_of
    return season_of(world.minute)


def _strip_leaves(world, being, plant):
    """Broad leaves and leafy twigs pulled from a tree or bush: a light, springy bundle (roofing, bedding, a covering)."""
    if season_of_world(world) == "winter":
        return _r(False, 2, "Its branches are bare; there are no leaves to pull in winter.")
    if carried_mass(world, being) + 1.0 > being.body.carry_limit:
        return _r(False, 2, "Your arms are too full to carry that as well.")
    n = world.add("leaves", being.x, being.y, mass=1.0)
    n["held_by"] = being.id; being.held.append(n["id"])
    return _r(True, 4, "You strip off an armful of leafy twigs and broad leaves. They are light and springy.", gained=n["id"])


def act_take(world, being, a):
    ref0 = str(a.get("target") or "")
    if ref0 and not re.match(r"\s*o?\d", ref0):  # by name: something lying in reach, not what is already in hand
        saved, being.held = being.held, []
        try: o = _resolve_by_name(world, being, ref0, 1, False)
        finally: being.held = saved
    else:
        o = resolve(world, being, a.get("target"))
    if not o:
        ref = str(a.get("target") or "").lower()
        if "grass" in ref and not re.match(r"\s*o?\d", ref):
            return _pull_grass(world, being)
        if any(w in ref for w in ("leaf", "leaves", "foliage", "twig")):
            src = next((p for p in world.near(being.x, being.y, 1) if p.get("plant") and p["kind"] in ("tree", "berry_bush", "dark_bush") and not p.get("burnt")), None)
            if src: return _strip_leaves(world, being, src)
        if ref and not re.match(r"\s*o?\d", ref):
            return _r(False, 1, f"There is no '{ref}' within reach to pick up. Only things listed within reach (by their ref, like o12) can be taken.")
        return _r(False, 1, "You cannot reach that.")
    if o["held_by"] == being.id:
        return _r(False, 1, "You already hold it.")
    if o.get("plant"):
        if o.get("stock", 0) > 0:
            o["stock"] -= 1
            kind = {"tree": "fruit", "berry_bush": "berry", "dark_bush": "dark_berry", "reeds": "fiber", "root_plant": "root"}[o["kind"]]
            if kind == "root":
                if skill(being, "digging") < 0.1 and being.rng.random() < 0.5:
                    practice(being, "digging", 0.05); o["stock"] += 1
                    return _r(False, 15, "You tug at the plant; the stem snaps and the root stays in the ground.")
            n = world.add(kind, being.x, being.y)
            n["held_by"] = being.id; being.held.append(n["id"])
            practice(being, "gathering", 0.02)
            return _r(True, 3, f"You pull off {world.describe(n)}.", gained=n["id"])
        what = {"tree": "fruit", "berry_bush": "berries", "dark_bush": "berries", "reeds": "usable stems", "root_plant": "roots"}.get(o["kind"])
        if what and o["kind"] in ("tree", "berry_bush", "dark_bush") and not o.get("burnt") and season_of_world(world) != "winter":
            return _r(False, 2, f"There are no {what} on it to take right now, only leaves (take \"leaves\" to strip some)."
                      + (" The tree itself is rooted far too firmly to move." if o["kind"] == "tree" else ""))
        if what:
            return _r(False, 2, f"There are no {what} on it to take right now." + (" The tree itself is rooted far too firmly to move." if o["kind"] == "tree" else ""))
        return _r(False, 2, "Nothing comes away in your hands.")
    if o.get("companion"):
        return _r(False, 2, "The dog wriggles in your arms and licks your face; it is too heavy and squirming to carry. You set it back down.")
    if o.get("animal") and not o.get("dead"):
        if o["kind"] == "fish":
            if being.rng.random() < 0.05 + 0.3 * skill(being, "fishing"):
                o["dead"] = True; o["animal"] = False; o["kind"] = "fish"; o["material"] = "fish"; o["mass"] = 1
                o["held_by"] = being.id; being.held.append(o["id"]); practice(being, "fishing", 0.05)
                return _r(True, 20, "Your hands close around a slippery fish and you pull it out, still twitching.", gained=o["id"])
            practice(being, "fishing", 0.03)
            return _r(False, 20, "The silver shapes slip away from your grasping hands.")
        o["x"] = min(world.w - 1, max(0, o["x"] + being.rng.choice((-2, 2))))
        return _r(False, 3, "The animal bolts away from your hands.")
    if o["kind"] in ("structure", "monolith") or (o.get("mass", 0) > 60):
        return _r(False, 2, "It is far too heavy to lift.")
    if o.get("mass", 0.5) > being.body.carry_limit:
        return _r(False, 2, "It is too heavy for you to lift and carry. You could still drag or roll it a short way, for instance into a fire beside it.")
    if carried_mass(world, being) + o.get("mass", 0.5) > being.body.carry_limit:
        return _r(False, 2, "Your arms are too full to carry that as well.")
    if o.get("burning") and o["kind"] not in ("branch", "stick"):
        being.body.hurt(0.25)
        return _r(False, 1, "Searing heat bites your hand and you snatch it back.", pain=0.25)
    o["held_by"] = being.id; o["x"], o["y"] = being.x, being.y
    o.pop("floating", None)
    being.held.append(o["id"])
    return _r(True, 1, f"You pick up {world.describe(o)}.")


def act_drop(world, being, a):
    o = resolve(world, being, a.get("item"), held_only=True)
    if not o:
        return _r(False, 1, "You are not holding that.")
    being.held.remove(o["id"]); o["held_by"] = None; o["x"], o["y"] = being.x, being.y
    if being.worn == o["id"]: being.worn = None
    if world.tile(being.x, being.y) in WATER:
        return _r(True, 1, "It " + ("floats on the water." if world.prop(o, "density") < 1 else "sinks out of sight."))
    return _r(True, 1, "You set it down.")


def act_eat(world, being, a):
    o = resolve(world, being, a.get("item"))
    if not o:
        ref = str(a.get("item") or "")
        if ref and not re.match(r"\s*o?\d", ref):
            return _r(False, 1, f"You have no {ref} in your hands or within reach.")
        return _r(False, 1, "You cannot reach that.")
    if o.get("plant") or o.get("animal") and not o.get("dead") or o["kind"] in ("structure",):
        return _r(False, 2, "You cannot fit that in your mouth.")
    m = MATERIALS.get(o.get("material") or "", {})
    hard = m.get("hardness", 5)
    if hard > 2.5:
        being.body.hurt(0.1)
        return _r(False, 1, "You bite down on it; it is hard and hurts your teeth. You cannot eat it.", pain=0.1)
    nut = m.get("nutrition", 0) * (1.5 if o.get("cooked") else 1)
    tox = m.get("toxicity", 0) * (0.2 if o.get("cooked") else 1) + (0.4 if o.get("rot", 0) > 0.7 else 0)
    if o.get("burning"):
        being.body.hurt(0.3); return _r(False, 1, "It burns your mouth.", pain=0.3)
    taste = {"berry": "sweet and juicy", "dark_berry": "bitter", "fruit": "sweet, soft and filling", "root": "starchy and earthy",
             "mushroom": "earthy", "pale_mushroom": "sharp and strange", "meat": "tough, bloody" if not o.get("cooked") else "rich and warm",
             "fish": "slimy" if not o.get("cooked") else "flaky and rich", "leaf": "bitter and stringy", "seed": "hard and dry",
             "dry_grass": "dry and scratchy", "fiber": "stringy", "ash": "chalky", "clay": "gritty", "sand": "gritty"}.get(o.get("material"), "strange")
    world.remove(o["id"])
    if o["id"] in being.held: being.held.remove(o["id"])
    being.body.satiety = min(1.0, being.body.satiety + nut)
    being.body.hydration = min(1.0, being.body.hydration + (0.03 if o.get("material") in ("berry", "fruit", "dark_berry") else 0))
    being.pending_sickness.append({"at": world.minute + being.rng.randint(60, 240), "amount": tox, "what": world.describe(o)}) if tox > 0.05 else None
    return _r(True, 5, f"You eat it. It tastes {taste}." + (" The emptiness in your belly eases." if nut > 0.05 else ""), ate=o.get("material"), nutrition=nut)


def act_drink(world, being, a):
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            t = world.tile(being.x + dx, being.y + dy)
            if t in (RIVER, LAKE):
                being.body.hydration = 1.0
                return _r(True, 5, "You drink the cool water until your thirst is gone.", drank=True)
            if t == OCEAN and world.inside(being.x + dx, being.y + dy):
                being.body.hydration = max(0.0, being.body.hydration - 0.1); being.body.sickness = min(1.0, being.body.sickness + 0.1)
                return _r(True, 3, "You gulp the water: it is bitter and salty, and leaves you thirstier and queasy.", drank=False)
    for o in world.near(being.x, being.y, 1):
        if o.get("holds_water"):
            o["holds_water"] = False
            being.body.hydration = min(1.0, being.body.hydration + 0.5)
            return _r(True, 3, "You drink the water held in the vessel.", drank=True)
    return _r(False, 1, "There is no water within reach.")


# ------------------------------------------------------------------ physics of making
def _tool(world, being, ref):
    if ref in (None, "", "hand", "hands", "fist"):
        return None
    return resolve(world, being, ref, held_only=True)


def _flee(world, animal):
    """A startled animal bolts a few steps, but only over ground it can move on: a fish stays in the water."""
    from .world import ANIMAL_KINDS
    spec = ANIMAL_KINDS.get(animal["kind"], {})
    spot = world.random_tile(spec.get("terrain") or {world.tile(animal["x"], animal["y"])}, near=(animal["x"], animal["y"]), radius=3)
    if spot: animal["x"], animal["y"] = spot


def act_strike(world, being, a):
    tool = _tool(world, being, a.get("tool"))
    if a.get("tool") not in (None, "", "hand", "hands", "fist") and not tool:
        return _r(False, 1, "You are not holding that.")
    tref = a.get("target")
    target = None if tref == "ground" else resolve(world, being, tref)
    if not target and isinstance(tref, str) and re.search(r"water|fish|stream|river|lake|sea|silver|pool|shallows", tref, re.I):
        fish = [o for o in world.near(being.x, being.y, 1) if o["kind"] == "fish" and o.get("animal") and not o.get("dead")]
        wet = any(world.tile(being.x + dx, being.y + dy) in WATER for dx in (-1, 0, 1) for dy in (-1, 0, 1))
        if fish:
            target = fish[0]
        elif wet:
            practice(being, "hunting", 0.01)
            dark = world.daylight() < 0.25
            return _r(True, 3, "You stab into the water. Nothing is there: " + ("in this dark you cannot see whether any fish are near at all."
                      if dark else "no fish are close enough to reach from here. Fish are where you see silver shapes moving; stand right beside them."))
        else:
            return _r(False, 1, "There is no water within reach to strike at. Stand right at its edge first.")
    if tref != "ground" and not target:
        return _r(False, 1, "You cannot reach that.")
    th = world.prop(tool, "hardness") if tool else 2.0
    tm = (tool or {}).get("mass", 1.0) if tool else 1.5
    force = tm ** 0.5 * (0.6 + 0.6 * skill(being, "striking"))
    practice(being, "striking", 0.02)
    if target is None:
        if tool and tool.get("material") in ("flint", "pyrite"):
            return _sparks(world, being, tool, None)
        return _r(True, 2, "You strike the ground. Dust jumps." if tool else "You punch the ground and hurt your knuckles.", pain=0 if tool else 0.05)
    if target.get("companion"):
        target["bond"] = max(0.0, target.get("bond", 0) - 0.3)
        target["hp"] = target.get("hp", 1) - 0.15 * (1 + force)
        return _r(True, 2, "The dog yelps and cowers away from you, ears flat, watching you warily.")
    if target.get("animal") and not target.get("dead"):
        spec_danger = {"boar": 0.5, "deer": 0.1}.get(target["kind"], 0)
        sharp = (tool or {}).get("sharpness", 0)
        # a point reaches the animal before it can bolt; a long shaft (something bound to a branch) reaches further still
        p_hit = 0.15 + 0.4 * skill(being, "hunting") + 0.25 * min(1.0, sharp / 0.6) + (0.1 if (tool or {}).get("reach") else 0)
        if target["kind"] == "fish":    # quick, and the water bends where they seem to be; hard to see at all in poor light
            p_hit *= 0.6 * (0.3 + 0.7 * min(1.0, world.daylight() / 0.5))
        hit = being.rng.random() < p_hit
        practice(being, "hunting", 0.03)
        out = ""
        if spec_danger and being.rng.random() < spec_danger:
            being.body.hurt(spec_danger * 0.6); out = " It turns on you and hurts you before fleeing."
        if hit:
            target["hp"] = target.get("hp", 1) - (0.5 + force * 0.3 + 1.0 * sharp)
            if target["hp"] <= 0:
                target["dead"] = True; target["animal"] = False; target["kind_was"] = target["kind"]
                if target["kind"] == "fish":
                    world.add("fish", being.x, being.y, mass=1)
                    world.remove(target["id"])
                    return _r(True, 10, "The point goes through it. You lift a dead fish out of the water, still twitching, and drop it at your feet." + out, killed=True)
                world.add("meat", target["x"], target["y"], mass=max(1, target["mass"] * 0.3))
                if target["mass"] > 20: world.add("hide", target["x"], target["y"], mass=4); world.add("bone", target["x"], target["y"])
                world.remove(target["id"])
                return _r(True, 10, "Your blow lands and the animal falls still. It is no longer moving." + out, killed=True, pain=spec_danger * 0.6 if out else 0)
            _flee(world, target)
            return _r(True, 5, "You hit it; it cries out and runs." + out)
        _flee(world, target)
        return _r(False, 5, "It dodges and runs." + out)
    tgh = world.prop(target, "hardness")
    # striking a fire stone down onto tinder hits the ground under it: that throws sparks into the tinder
    if tool and tool.get("material") in ("flint", "pyrite") and tgh < 3 and world.prop(target, "flammability") >= 0.5:
        return _sparks(world, being, tool, None)
    # sparks from striking pyrite or flint against hard stone
    mats = {(tool or {}).get("material"), target.get("material")}
    if tool and "pyrite" in mats and ("flint" in mats or "stone" in mats):
        return _sparks(world, being, tool, target)
    brittle = world.prop(target, "brittleness")
    if tool and th >= tgh - 2 and brittle > 0.6:
        practice(being, "knapping", 0.01)        # each blow teaches the hand a little, even when nothing breaks off
    if tool and th >= tgh - 2 and brittle > 0.6 and being.rng.random() < 0.25 + 0.5 * skill(being, "knapping") * force:
        practice(being, "knapping", 0.05)
        sh = world.add("shard", being.x, being.y, material=target["material"], mass=0.2, sharpness=round(0.4 + 0.6 * skill(being, "knapping"), 2))
        target["mass"] = max(0.1, target.get("mass", 1) - 0.2)
        return _r(True, 3, "A thin piece flakes off with a crack. Its edge is keen enough to cut skin.", made=sh["id"])
    if tool and tool.get("material") in ("stone", "flint") and target.get("material") == "stone" and target["kind"] == "stone":
        practice(being, "knapping", 0.01)
        roll = being.rng.random()
        if roll < 0.12 + 0.2 * skill(being, "knapping"):
            sh = world.add("shard", being.x, being.y, material="stone", mass=0.3, sharpness=round(0.32 + 0.1 * skill(being, "knapping"), 2))
            target["mass"] = max(0.3, target.get("mass", 2) - 0.3)
            return _r(True, 3, "The stone splits with a crack. One broken piece has a rough but real edge: enough to saw through stems "
                      "or whittle wood, though nothing like a glassy stone.", made=sh["id"])
        if roll < 0.35:
            return _r(True, 2, "Stone cracks against stone; a chip flies off but it is blunt and crumbly. Harder, squarer blows near an edge might split it.")
    if target["kind"] in ("tree",) and tool and tool.get("sharpness", 0) > 0.4:
        practice(being, "woodwork", 0.03)
        if being.rng.random() < 0.15 + 0.4 * skill(being, "woodwork"):
            b = world.add("branch", target["x"], target["y"])
            return _r(True, 15, "After many blows a branch comes free and falls.", made=b["id"])
        return _r(True, 15, "Chips of wood fly from the tree but nothing comes free yet.")
    if target["kind"] == "branch" and tool and th > 3 and being.rng.random() < 0.4:
        target["kind"] = "stick"; target["mass"] = max(0.5, target.get("mass", 3) / 2)
        world.add("stick", being.x, being.y, mass=target["mass"])
        return _r(True, 3, "The branch snaps in two.")
    if target["kind"] == "structure":
        target["stability"] = max(0, target.get("stability", 0.5) - 0.1 * force)
        if target["stability"] < 0.1:
            world.collapse(target, "The structure gives way under your blows and falls apart.")
            return _r(True, 5, "The structure gives way under your blows and falls apart.")
        return _r(True, 3, "The structure shudders.")
    if target.get("material") == "unknown":
        return _r(True, 2, "Your blow rings against it without a sound of damage. It is completely unmarked.")
    if not tool and tgh > 3:
        being.body.hurt(0.08)
        return _r(True, 1, "You hit it with your bare hand. It hurts.", pain=0.08)
    return _r(True, 2, "Thud. Nothing much changes.")


def _sparks(world, being, tool, target):
    practice(being, "firemaking", 0.04)
    tinder = [o for o in world.at(being.x, being.y) + [world.objects[i] for i in being.held if i in world.objects]
              if world.prop(o, "flammability") >= 0.8 and o.get("wet", 0) < 0.2 and o is not tool and o is not target]
    if world.weather["kind"] in ("rain", "storm", "snow") and world.shelter_at(being.x, being.y) < 0.5:
        return _r(True, 2, "Bright sparks jump from the stone, but they die at once in the wet.")
    if tinder and being.rng.random() < 0.15 + 0.5 * skill(being, "firemaking"):
        world.ignite(tinder[0], 0.3)
        world.events.append({"t": world.minute, "kind": "made_fire", "x": being.x, "y": being.y, "text": "", "loud": False})
        return _r(True, 3, "Bright sparks jump from the stone and land in the dry stuff beside you. A thread of smoke rises, then a small flame. "
                  + ("It flares fast and is already burning down; it will be gone in minutes unless something bigger catches." if world.prop(tinder[0], "flammability") >= 0.9 else ""), fire=True)
    if tinder:
        return _r(True, 2, "Bright sparks jump from the stone. One lands on the dry stuff but does not catch this time.")
    damp = [o for o in world.at(being.x, being.y) + [world.objects[i] for i in being.held if i in world.objects]
            if world.prop(o, "flammability") >= 0.8 and o is not tool and o is not target]
    if damp:
        return _r(True, 2, "Bright sparks land on the grass here but it is damp; they die on it at once.")
    return _r(True, 2, "Bright sparks jump from the stone and vanish. Nothing here is dry and fine enough for a spark to catch in.")


_ROCK_WORDS = ("rock", "ground", "boulder", "cliff", "cave wall", "wall", "mountain", "bare rock", "stone")


def _rock_underfoot(world, being):
    return any(world.tile(being.x + dx, being.y + dy) in (ROCK, MOUNTAIN, CAVE) for dx in (-1, 0, 1) for dy in (-1, 0, 1))


def _abrade(world, being, o, rough, on_rock=False):
    """Grinding wood or bone against hard rough stone slowly wears it to a point, or renews a dull stone edge."""
    practice(being, "woodwork" if o.get("material") == "wood" else "knapping", 0.02)
    being.body.energy = max(0.0, being.body.energy - 0.03)
    if o.get("material") in ("flint", "stone", "obsidian") and o["kind"] == "shard":
        if o.get("sharpness", 0) >= 0.6:
            return _r(True, 15, "You hone the edge on the rock; it is already as keen as grinding can make it.")
        o["sharpness"] = round(min(0.6, o.get("sharpness", 0) + 0.15), 2)
        return _r(True, 15, "You grind the dull edge against the rock. Grit squeals; the edge comes back keener.")
    if o.get("material") not in ("wood", "bone") or o["kind"] in ("log",):
        return None
    if o.get("sharpness", 0) >= 0.4:
        return _r(True, 20, "You grind it more, but the point is as sharp as rubbing on stone can make it. A keen stone edge could whittle it finer.")
    o["abraded"] = round(o.get("abraded", 0) + 0.34 * (1 + skill(being, "woodwork")), 2)
    surface = "the rough rock" if on_rock else "the stone"
    if o["abraded"] >= 1:
        o["sharpness"] = 0.4; o.pop("abraded", None)
        return _r(True, 20, f"You grind the end against {surface} again and again. At last it has worn down to a hard, rough point.")
    return _r(True, 20, f"You grind the end against {surface}. Pale dust comes off; it is slowly wearing toward a point.")


def act_rub(world, being, a):
    o = resolve(world, being, a.get("item"), held_only=True)
    against = a.get("against")
    b = resolve(world, being, against)
    if o and not b and isinstance(against, str) and any(w in against.lower() for w in _ROCK_WORDS) and _rock_underfoot(world, being):
        r = _abrade(world, being, o, True, on_rock=True)
        if r: return r
        return _r(True, 20, "You rub it on the bare rock. It scuffs, but nothing useful changes.")
    if not o or not b:
        if o and isinstance(against, str) and any(w in against.lower() for w in _ROCK_WORDS):
            return _r(False, 1, "There is no bare rock here to rub against. Find a stone, or go where the ground is rock.")
        return _r(False, 1, "You need to hold one thing and reach another to rub them together.")
    if world.prop(b, "hardness") >= 5 and b.get("material") in ("stone", "flint", "obsidian", "pyrite", "copper_ore") \
            and world.prop(o, "hardness") < world.prop(b, "hardness") + (1 if o["kind"] == "shard" else 0):
        r = _abrade(world, being, o, True)
        if r: return r
    practice(being, "firemaking", 0.02)
    dry = min(1 - o.get("wet", 0), 1 - b.get("wet", 0))
    wood = o.get("material") == "wood" and b.get("material") == "wood"
    heat = 0.25 * dry * (1 + 2 * skill(being, "firemaking")) * (1.5 if wood else 0.4)
    b["heat"] = min(1.0, b.get("heat", 0) + heat)
    being.body.energy = max(0.0, being.body.energy - 0.03)
    if b["heat"] >= 0.9 and world.prop(b, "flammability") > 0.4 and dry > 0.6:
        tinder = [t for t in world.at(being.x, being.y) + [world.objects[i] for i in being.held if i in world.objects]
                  if world.prop(t, "flammability") >= 0.8 and t.get("wet", 0) < 0.2]
        target = tinder[0] if tinder else b
        if world.ignite(target, 0.3):
            world.events.append({"t": world.minute, "kind": "made_fire", "x": being.x, "y": being.y, "text": "", "loud": False})
            return _r(True, 20, "The wood grows hot, then smokes. A glowing ember appears and catches: there is flame.", fire=True)
    if b["heat"] > 0.5:
        return _r(True, 20, "After long rubbing the surfaces grow very hot and smell of burning.")
    if b["heat"] > 0.2:
        return _r(True, 20, "The surfaces grow warm under your hands. Your arms ache.")
    return _r(True, 20, "You rub and rub. Your arms tire; nothing seems to change.")


def act_cut(world, being, a):
    tool = resolve(world, being, a.get("tool"), held_only=True)
    target = resolve(world, being, a.get("target"))
    if not tool or not target:
        return _r(False, 1, "You need a held tool and something within reach.")
    sharp = tool.get("sharpness", 0)
    practice(being, "cutting", 0.03)
    if sharp < 0.3:
        return _r(True, 3, "You drag it across, but it has no edge; nothing is cut.")
    if target.get("plant") and target["kind"] in ("reeds",):
        f = world.add("fiber", being.x, being.y)
        return _r(True, 8, "The edge slices through the stems. You have long tough fibers.", made=f["id"])
    if target.get("material") == "hide" or target["kind"] in ("dry_grass", "leaves"):
        f = world.add("fiber", being.x, being.y)
        return _r(True, 10, "You cut long strips from it.", made=f["id"])
    if target["kind"] == "branch":
        target["kind"] = "stick"; target["mass"] = 1
        return _r(True, 10, "You trim the branch into a straight, clean stick.")
    if target["kind"] == "stick" and sharp > 0.3:
        target["sharpness"] = max(target.get("sharpness", 0), 0.4)
        return _r(True, 10, "You whittle the end of the stick to a point.")
    if target.get("material") in ("meat", "fish"):
        return _r(True, 5, "The edge cuts the flesh into smaller pieces.")
    if world.prop(target, "hardness") > world.prop(tool, "hardness"):
        tool["sharpness"] = max(0, sharp - 0.2)
        return _r(True, 3, "The edge skids off and goes a little dull.")
    return _r(True, 5, "You cut into it.")


def _shaft(p):
    """A pole long enough to give reach: a stick or branch, even after it has been notched or pointed."""
    return p["kind"] in ("stick", "branch") or p.get("kind_was") in ("stick", "branch") or \
        (p["kind"] == "carving" and p.get("material") == "wood" and p.get("mass", 0) >= 0.7)


def act_bind(world, being, a):
    refs = a.get("items") or []
    if len(refs) != 2:
        return _r(False, 1, "You need two things to tie together.")
    x1, x2 = resolve(world, being, refs[0]), resolve(world, being, refs[1])
    binder = resolve(world, being, a.get("binder"))
    if not x1 or not x2 or not binder or len({x1["id"], x2["id"], binder["id"]}) < 3:
        return _r(False, 1, "You need two separate things and a third to tie them with, all within reach.")
    if world.prop(binder, "flexibility") < 0.6:
        return _r(False, 5, "What you are trying to tie with is too stiff to wrap around anything.")
    practice(being, "binding", 0.04)
    seated = any(re.search(r"notch|groove|slot|seat|split|socket|cleft|hole", str(p.get("carved") or p.get("shape") or ""), re.I) for p in (x1, x2))
    if being.rng.random() > 0.35 + 0.6 * skill(being, "binding") + (0.3 if seated else 0):
        return _r(False, 15, "You wrap and knot, but the binding slips loose." + ("" if seated else " Nothing holds the pieces from sliding against each other."))
    parts = [x1, x2]
    comp = world.add("composite", being.x, being.y, material=max(parts, key=lambda p: world.prop(p, "strength"))["material"],
                     mass=x1.get("mass", 1) + x2.get("mass", 1) + 0.2,
                     sharpness=max(x1.get("sharpness", 0), x2.get("sharpness", 0)),
                     reach=sum(1 for p in parts if _shaft(p)),
                     part_desc=[world.describe(x1), world.describe(x2)], parts=[dict(x1), dict(x2), dict(binder)])
    for p in (x1, x2, binder):
        if p["id"] in being.held: being.held.remove(p["id"])
        world.remove(p["id"])
    comp["held_by"] = being.id; being.held.append(comp["id"])
    return _r(True, 20, f"You tie them firmly together. You hold {world.describe(comp)}.", made=comp["id"])


def act_carve(world, being, a):
    tool = resolve(world, being, a.get("tool"), held_only=True)
    target = resolve(world, being, a.get("target"))
    shape = str(a.get("shape") or "").strip()[:80]
    if not tool or not target or not shape:
        return _r(False, 1, "You need a held tool, something within reach, and an idea of the shape.")
    if tool.get("sharpness", 0) < 0.3 and world.prop(tool, "hardness") <= world.prop(target, "hardness"):
        return _r(False, 10, "Your tool will not bite into it.")
    if target.get("material") == "unknown":
        return _r(False, 10, "Not even a scratch appears on it.")
    if target.get("animal") and not target.get("dead"):
        return _r(False, 2, "It will not hold still for that.")
    if target.get("plant") or target["kind"] in ("structure", "fire") or target["id"] in world.fires:
        return _r(False, 3, "That is too big and rooted to carve as it stands; carve a loose piece of it instead.")
    if target["id"] == tool["id"]:
        return _r(False, 1, "You cannot carve a thing with itself; you need a second, sharper tool.")
    if target.get("animal"):
        return _r(False, 5, "It is soft flesh; to get something you can shape, cut it apart first.")
    practice(being, "carving", 0.04)
    quality = round(min(1.0, 0.2 + skill(being, "carving") * 0.8 + being.rng.random() * 0.2), 2)
    word = "rough" if quality < 0.4 else "recognisable" if quality < 0.7 else "fine"
    bare = shape.split(" ", 1)[1] if shape.lower().startswith(("a ", "an ", "the ")) and " " in shape else shape
    if target["kind"] in ("stick", "branch", "bone", "log", "composite") and re.search(
            r"notch|groove|slot|seat|socket|cleft|hole|point|tip|handle|grip|hook|barb|split|end", shape, re.I) \
            and not re.search(r"bowl|cup|figure|statue|spoon|doll|animal|face", shape, re.I):
        # working a feature into a pole leaves it a pole: a notched or pointed shaft is still a shaft
        target["carved"] = shape; target["quality"] = quality
        if re.search(r"point|tip|barb", shape, re.I) and tool.get("sharpness", 0) >= 0.3:
            target["sharpness"] = max(target.get("sharpness", 0), round(0.4 + 0.2 * quality, 2))
        return _r(True, 40, f"You work at it with the edge and make a {word} {bare} in it. It is still {world.describe(target)}.",
                  made=target["id"], art=shape)
    target["kind_was"] = target["kind"]
    target["kind"] = "carving"; target["shape"] = shape; target["quality"] = quality; target["mass"] = max(0.2, target.get("mass", 1) * 0.7)
    return _r(True, 60, f"After long work you have shaped it into a {word} {bare}.", made=target["id"], art=shape)


def act_shape(world, being, a):
    target = resolve(world, being, a.get("target"))
    shape = str(a.get("shape") or "").strip()[:80]
    if not target or not shape:
        return _r(False, 1, "You need something soft within reach and a shape in mind.")
    if world.prop(target, "flexibility") < 0.5 or world.prop(target, "hardness") > 1.5:
        return _r(False, 5, "It is too hard to mould with your hands.")
    if target.get("material") == "clay" and target.get("dryness", 0) >= 0.35:
        return _r(False, 3, "It has dried too stiff to mould; it would crack. Wet clay is soft enough to shape.")
    practice(being, "pottery", 0.04)
    target["shape"] = shape
    if target.get("material") == "clay" and any(w in shape.lower() for w in ("bowl", "pot", "cup", "vessel", "jar", "container")):
        target["vessel"] = True
    return _r(True, 30, f"You press and smooth it into a {shape}.", made=target["id"], art=shape)


def act_dig(world, being, a):
    t = world.tile(being.x, being.y)
    tool = next((world.objects[i] for i in being.held if world.objects.get(i, {}).get("sharpness", 0) > 0.3 or world.objects.get(i, {}).get("kind") in ("stick", "composite")), None)
    practice(being, "digging", 0.03)
    if t in WATER:
        return _r(False, 2, "Your hands sink into mud and water.")
    if t in ("k", "M", CAVE):
        if being.rng.random() < 0.2 + (0.3 if tool else 0):
            kind = being.rng.choice(["stone", "stone", "flint", "copper_ore", "pyrite"])
            o = world.add(kind, being.x, being.y)
            return _r(True, 40, f"You scrape at the rock and pry loose {world.describe(o)}.", made=o["id"])
        return _r(True, 30, "The rock is too hard; your fingers are raw.", pain=0.05)
    mins = 30 if tool else 60
    plant = next((o for o in world.near(being.x, being.y, 1) if o.get("kind") == "root_plant" and o.get("stock", 0) > 0), None)
    if plant:
        plant["stock"] -= 1
        o = world.add("root", being.x, being.y)
        return _r(True, mins, "You dig around the plant's base and pull up a thick pale root.", made=o["id"])
    bare = next((o for o in world.near(being.x, being.y, 1) if o.get("kind") == "root_plant"), None)
    if bare:  # a root plant here, but its roots are all dug out: say so instead of a bare "you dig"
        if t in (GRASS, FOREST): world.terrain[being.y][being.x] = SOIL
        return _r(True, mins, "You dig around the leafy plant's base. Its roots have all been taken; nothing thick is left under it for now.")
    if t in (GRASS, FOREST, BEACH):
        world.terrain[being.y][being.x] = SOIL if t != BEACH else BEACH
        found = being.rng.random()
        if t == BEACH:
            o = world.add("sand", being.x, being.y); return _r(True, mins, "You scoop out a hollow in the sand.", made=o["id"])
        if found < 0.25:
            o = world.add("root", being.x, being.y); return _r(True, mins, "You turn the earth and find a thick pale root.", made=o["id"])
        if found < 0.4:
            o = world.add("stone", being.x, being.y); return _r(True, mins, "You turn the earth and find a stone.", made=o["id"])
        return _r(True, mins, "You turn over dark soft earth. Small things wriggle away.")
    if t == SOIL:
        if any(world.tile(being.x + dx, being.y + dy) == RIVER for dx in (-1, 0, 1) for dy in (-1, 0, 1)):
            o = world.add("clay", being.x, being.y); return _r(True, mins, "Near the water the earth turns into sticky clay.", made=o["id"])
        found = being.rng.random()
        if found < 0.08:
            o = world.add("stone", being.x, being.y); return _r(True, mins, "You dig deeper and strike a stone.", made=o["id"])
        return _r(True, mins, "You dig deeper into earth that has already been turned. There is nothing new in it; this spot is dug out.")
    return _r(True, mins, "You scrape at the ground but find nothing.")


def act_plant(world, being, a):
    o = resolve(world, being, a.get("item"), held_only=True)
    if not o:
        return _r(False, 1, "You are not holding that.")
    t = world.tile(being.x, being.y)
    if t not in (GRASS, FOREST, SOIL):
        return _r(False, 2, "The ground here will not take it.")
    being.held.remove(o["id"]); world.remove(o["id"])
    grows = {"berry": "berry_bush", "dark_berry": "dark_bush", "fruit": "tree", "seed": "berry_bush", "root": "root_plant"}.get(o.get("material"))
    if grows and being.rng.random() < (0.5 if t == SOIL else 0.25):
        world.add("sprout", being.x, being.y, plant=True, grows_into=grows, size=0.05, stock=0, planted_by=being.id, planted_at=world.minute)
    practice(being, "farming", 0.03)
    return _r(True, 5, "You push it into the earth and cover it.", planted=o.get("material"))


STRUCT_BASE = {"stability": 0.5, "shelter": 0.0}


_LONG = ("branch", "stick", "log", "composite")
_COVER_MATS = ("leaf", "hide", "dry_grass")
ROLES = ("frame", "wall", "roof", "door", "hearth", "floor", "plaster", "footing", "binding")
_ROLE_WORDS = {"frame": "frame", "pole": "frame", "post": "frame", "support": "frame", "wall": "wall", "walls": "wall", "side": "wall",
               "weave": "wall", "wattle": "wall", "roof": "roof", "cover": "roof", "thatch": "roof", "ceiling": "roof",
               "door": "door", "doorway": "door", "entrance": "door", "flap": "door", "hearth": "hearth", "fireplace": "hearth",
               "firepit": "hearth", "fire pit": "hearth", "ring": "hearth", "floor": "floor", "bed": "floor", "bedding": "floor",
               "plaster": "plaster", "daub": "plaster", "mud": "plaster", "seal": "plaster", "footing": "footing", "base": "footing",
               "foundation": "footing", "binding": "binding", "lashing": "binding", "tie": "binding", "repair": "repair", "patch": "repair",
               "mend": "repair", "fix": "repair"}


def _is_long(p): return p.get("kind") in _LONG
def _is_cover(p): return p.get("kind") in ("leaves", "hide", "dry_grass") or p.get("material") in _COVER_MATS
def _is_heavy(p): return p.get("material") in ("stone", "fired_clay") or p.get("kind") in ("stone", "fired_clay")
def _is_clay(p): return p.get("material") == "clay"


def _role_of(p):
    """Older huts have no roles on their parts: read them the way they were built."""
    r = p.get("role")
    if r: return r
    if _is_long(p): return "frame"
    if _is_cover(p): return "roof"
    if p.get("material") == "fiber": return "binding"
    return "footing"


def _pick_role(s, item, asked):
    """Where a piece goes: what he asked for if it can go there, otherwise the obvious place for it."""
    roles = [_role_of(p) for p in s.get("parts", [])]
    count = roles.count
    long_, cover, fiber = _is_long(item), _is_cover(item), item.get("material") == "fiber"
    clay, heavy = _is_clay(item), _is_heavy(item)
    if asked:
        if asked == "frame" and not long_: return None, "Only poles, branches or sticks can stand as a frame."
        if asked == "wall" and not (long_ or cover): return None, "A wall is woven from sticks and branches, or hung with leaves, grass or hide."
        if asked == "wall" and count("frame") < 3: return None, "There is nothing to fix a wall to yet: set at least three poles as a frame first."
        if asked == "roof" and not (cover or long_): return None, "A roof needs leaves, grass or hide, laid over poles."
        if asked == "roof" and count("frame") < 3: return None, "There is no frame to hold a roof yet: set at least three poles first."
        if asked == "door" and not (cover or long_): return None, "A door is a hide, a bundle of leaves or grass, or a lashed panel of sticks."
        if asked == "door" and count("wall") < 3: return None, "There is no wall to hang a door in yet; a door closes a gap in walls."
        if asked == "hearth" and not heavy: return None, "A hearth is a ring of stones or fired clay that will not burn."
        if asked == "floor" and not (cover or heavy): return None, "A floor is laid with leaves, dry grass, hide or flat stones."
        if asked == "plaster" and not clay: return None, "Only wet clay or mud can be smeared on as plaster."
        if asked == "plaster" and count("wall") < 2: return None, "There is no woven wall to smear it on yet."
        if asked == "plaster" and item.get("dryness", 0) >= 0.6: return None, "This clay has dried too stiff to smear; plaster needs soft wet clay."
        if asked == "binding" and not fiber: return None, "Only something flexible can lash the frame."
        return asked, None
    if fiber: return "binding", None
    if clay: return ("plaster" if count("wall") >= 2 and item.get("dryness", 0) < 0.6 else "footing"), None
    if heavy: return "footing", None
    if long_: return ("frame" if count("frame") < 6 else "wall"), None
    if cover: return ("roof" if count("frame") >= 3 and count("roof") < 6 else "floor" if count("roof") >= 6 else "roof"), None
    return "footing", None


def _recompute_structure(world, s):
    parts = s.get("parts", [])
    roles = [(_role_of(p), p) for p in parts]
    n = lambda r: sum(1 for x, _ in roles if x == r)
    frame = n("frame"); roof_n = n("roof")
    wall_n = sum(1.0 if _is_long(p) else 0.7 for r, p in roles if r == "wall")
    heavy = sum(1 for r, p in roles if r == "footing" and (_is_heavy(p) or _is_clay(p)))
    binds = n("binding")
    plaster = n("plaster")
    hearth = sum(1 for r, p in roles if r == "hearth")
    floor_n = n("floor")
    door = n("door") > 0
    mass = sum(p.get("mass", 1) for p in parts)
    s["frame"] = frame
    s["walls"] = round(min(1.0, wall_n / 8), 2) if frame >= 3 else 0.0
    s["roof"] = round(min(1.0, roof_n / 6), 2) if frame >= 3 else 0.0
    s["daub"] = round(min(1.0, plaster / 4) * s["walls"], 2)
    if plaster and "daub_dry" not in s: s["daub_dry"] = 0.0
    s["door"] = door and s["walls"] >= 0.3
    s["hearth"] = hearth >= 3
    s["floor"] = round(min(1.0, floor_n / 3), 2)
    s["height"] = round(min(8.0, 0.3 * heavy + 0.25 * (frame + 0.3 * wall_n) + 0.05 * roof_n), 2)
    support = 0.3 * frame + 0.1 * wall_n + 0.5 * heavy + 0.6 * binds + 0.3 * s["daub"] + s.get("skill", 0) * 2
    load = 0.02 * mass * s["height"] + 0.15 * roof_n + 0.03 * plaster
    s["stability"] = round(max(0.0, min(1.0, 0.3 + (support - load) / 6)), 2)
    s["shelter"] = round(min(1.0, s["roof"] * (0.5 + 0.5 * min(frame, 6) / 6)) if frame >= 3 else 0.0, 2)   # bare poles keep no rain off
    dry_daub = s["daub"] * (0.4 + 0.6 * s.get("daub_dry", 1.0))
    s["insulation"] = round(min(1.0, 0.25 * s["shelter"] * s["roof"] + s["walls"] * (0.35 + 0.25 * dry_daub)
                                + (0.15 if s["door"] and s["walls"] >= 0.5 else 0)), 2)
    # mud-sealed walls on a stone footing, lashed and roofed, stand for years; bare poles and leaves for a season or so
    s["durability"] = round(120 + 40 * min(heavy, 6) + 30 * min(binds, 6) + 60 * s.get("skill", 0) + 250 * s["daub"]
                            + 60 * s["roof"] * (1 if roof_n and any(p.get("material") in ("hide", "dry_grass") for r, p in roles if r == "roof") else 0.3))
    s["mass"] = mass


_ROLE_SAY = {"frame": "You stand it up as part of the frame.", "wall": "You weave it in as part of a wall.",
             "roof": "You lay it over the top as roofing.", "door": "You fit it into the gap in the wall as a door you can push aside.",
             "hearth": "You set it down inside as part of a ring of stones for a fire.", "floor": "You spread it on the ground inside as floor.",
             "plaster": "You smear the wet clay over the woven wall, pressing it into the gaps. It will need to dry.",
             "footing": "You set it at the base, where it weighs the structure down.", "binding": "You lash the poles together with it."}


def act_build(world, being, a):
    item = resolve(world, being, a.get("item"), held_only=True)
    if not item:
        return _r(False, 1, "You are not holding that.")
    onto = a.get("onto")
    asked_raw = str(a.get("as") or a.get("role") or a.get("part") or "").strip().lower()
    asked = _ROLE_WORDS.get(asked_raw) or next((v for k, v in _ROLE_WORDS.items() if k in asked_raw.split()), None) if asked_raw else None
    if asked_raw and not asked:
        return _r(False, 1, "As what? A piece can go in as frame, wall, roof, door, hearth, floor, plaster, or be used to repair.")
    named = bool(onto) and str(onto).strip().lower() not in ("new", "here", "this", "it")
    s = resolve(world, being, onto, reach=1) if named else None     # a structure beside him can be built onto too
    if s is not None and s["kind"] != "structure":
        s = None
    if s is None and named and any(o["kind"] == "structure" for o in world.near(being.x, being.y, 3)):
        return _r(False, 1, "That structure is not within reach; stand right beside it first. (Use onto \"new\" to start a new one here.)")
    if s is None:
        s = next((o for o in world.at(being.x, being.y) if o["kind"] == "structure"), None) if onto != "new" else None
        if s is None and onto != "new" and asked not in (None, "frame", "footing"):
            s = next((o for o in world.near(being.x, being.y, 1) if o["kind"] == "structure"), None)
    if asked == "repair":
        if s is None:
            return _r(False, 1, "There is no structure here to repair.")
        if not (_is_long(item) or _is_cover(item) or _is_clay(item) or item.get("material") == "fiber"):
            return _r(False, 1, "That is no use for patching; fresh poles, leaves, grass, hide, fibre or wet clay are.")
        before = s.get("wear", 0)
        if before < 0.05:
            return _r(True, 5, "You look it over; it is sound and needs nothing yet.")
        being.held.remove(item["id"]); world.remove(item["id"])
        practice(being, "building", 0.03)
        s["wear"] = round(max(0.0, before - (0.3 if _is_clay(item) or _is_long(item) else 0.2) * (0.7 + 0.6 * skill(being, "building"))), 3)
        s.pop("warned_wear", None)
        state = "It is sound again." if s["wear"] < 0.2 else "It is firmer, though still weathered." if s["wear"] < 0.6 else "It helps, but it is still badly worn."
        return _r(True, 30, f"You replace rotten pieces, tighten what has slipped and patch the gaps. {state}", structure=s["id"])
    if s is None:
        if asked not in (None, "frame", "footing"):
            return _r(False, 1, "There is no structure here to add that to yet. Start one with poles (as frame).")
        s = world.add("structure", being.x, being.y, material="wood", parts=[], builder=being.id, started=world.minute, **STRUCT_BASE)
    role, why = _pick_role(s, item, asked)
    if not role:
        return _r(False, 2, why)
    being.held.remove(item["id"]); world.remove(item["id"])
    part = dict(item); part["held_by"] = None; part["role"] = role
    s["parts"].append(part)
    if role == "plaster":        # fresh mud is wet; the whole daub has to dry again around it
        n = sum(1 for p in s["parts"] if _role_of(p) == "plaster")
        s["daub_dry"] = round(s.get("daub_dry", 0.0) * (n - 1) / n, 2)
    s["skill"] = round(skill(being, "building"), 2)
    practice(being, "building", 0.03)
    old = {k: s.get(k, 0) for k in ("shelter", "walls", "roof", "daub", "hearth", "door", "floor", "insulation")}
    _recompute_structure(world, s)
    txt = f"{_ROLE_SAY[role]} ({len(s['parts'])} pieces now.)"
    if s["stability"] < 0.25 and being.rng.random() < 0.5:
        world.collapse(s, "The structure wobbles and collapses in a heap.")
        return _r(True, 10, txt + " It wobbles, then everything collapses in a heap.", collapsed=True)
    if s["shelter"] >= 0.5 > old["shelter"]:
        txt += " Now there is a covered space underneath, out of the rain."
    if s["roof"] >= 1 > old.get("roof", 0):
        txt += " The roof is closed over; rain will not get through it."
    if s["walls"] >= 0.5 > old["walls"]:
        txt += " The walls now close in most of the space; the wind barely reaches inside."
    elif s["walls"] >= 1 > old["walls"]:
        txt += " The walls are closed all the way round, apart from the doorway."
    if s["daub"] >= 0.5 > old["daub"]:
        txt += " Much of the wall is now sealed with mud."
    if s["hearth"] and not old["hearth"]:
        txt += " The stones make a ring where a fire can burn safely, away from the walls and roof."
    if s["door"] and not old["door"]:
        txt += " With the door across it, the doorway is closed."
    if s["floor"] >= 1 > old["floor"]:
        txt += " The floor inside is covered, dry and soft to lie on."
    if s["stability"] < 0.4:
        txt += " It feels shaky."
    if s["height"] >= 3:
        txt += f" It stands about {s['height']:.0f} times your height."
    return _r(True, 20 if role == "plaster" else 10, txt, structure=s["id"])


def act_dismantle(world, being, a):
    s = resolve(world, being, a.get("target"))
    if not s or s["kind"] != "structure":
        return _r(False, 1, "There is no structure within reach.")
    for p in s.get("parts", []):
        p = dict(p); p["id"] = world.next_id; world.next_id += 1; p["x"], p["y"] = being.x, being.y; p["held_by"] = None
        world.objects[p["id"]] = p
    world.remove(s["id"])
    return _r(True, 20, "You pull it apart into its pieces.")


def act_wear(world, being, a):
    o = resolve(world, being, a.get("item"), held_only=True)
    if not o:
        return _r(False, 1, "You are not holding that.")
    if world.prop(o, "flexibility") < 0.6 or o.get("mass", 1) > 8:
        return _r(False, 2, "It will not wrap around your body.")
    being.worn = o["id"]
    warm = {"hide": 0.8, "leaf": 0.2, "dry_grass": 0.3, "fiber": 0.3}.get(o.get("material"), 0.1)
    return _r(True, 5, "You wrap it around yourself." + (" It holds in your body's warmth." if warm > 0.5 else ""))


def act_put(world, being, a):
    o = resolve(world, being, a.get("item"), held_only=True)
    into = str(a.get("into") or "")
    if not o and into == "fire":
        # something too heavy to carry, lying beside the fire, can be dragged or rolled into it
        g = resolve(world, being, a.get("item"), reach=1)
        f = g and next((world.objects[i] for i, f in world.fires.items()
                        if max(abs(f["x"] - g["x"]), abs(f["y"] - g["y"])) <= 1 and world.objects.get(i, {}).get("held_by") is None), None)
        if g and f and g is not f and not (g.get("plant") or g.get("animal") or g["kind"] in ("structure", "monolith")) and g.get("mass", 0) <= 80:
            g["x"], g["y"] = f["x"], f["y"]
            if world.prop(g, "flammability") > 0.3 and g.get("wet", 0) < 0.3:
                world.ignite(g, 0.6, text="The flames take hold of what you dragged in.")
                return _r(True, 6, "You drag it over the ground and roll it into the fire. It catches; the flames climb.")
            return _r(True, 6, "You drag it into the fire.")
    if not o:
        return _r(False, 1, "You are not holding that.")
    if into == "fire":
        f = next((world.objects[i] for i, f in world.fires.items() if max(abs(f["x"] - being.x), abs(f["y"] - being.y)) <= 1 and world.objects.get(i, {}).get("held_by") is None), None)
        if not f:
            return _r(False, 1, "There is no fire within reach.")
        being.held.remove(o["id"]); o["held_by"] = None; o["x"], o["y"] = f["x"], f["y"]
        if world.prop(o, "flammability") > 0.3 and o.get("wet", 0) >= 0.3:
            return _r(True, 2, "It hisses and steams in the flames. It is too wet to catch yet; it may once it dries out.")
        if world.prop(o, "flammability") > 0.3:
            world.ignite(o, 0.5, text="The flames take hold of what you added.")
            return _r(True, 2, "It catches and the flames grow bigger.")
        return _r(True, 2, "You set it in the fire. It does not burn, but it begins to heat.")
    if into == "water":
        t = [(dx, dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1) if world.tile(being.x + dx, being.y + dy) in WATER]
        if not t:
            return _r(False, 1, "There is no water within reach.")
        dx, dy = t[0]
        if o.get("vessel") and o.get("material") == "fired_clay":
            o["holds_water"] = True
            return _r(True, 2, "You dip it; it comes up holding water.")
        doused = bool(o.get("burning"))
        if doused:
            world.fires.pop(o["id"], None); o["burning"] = False
        being.held.remove(o["id"]); o["held_by"] = None; o["x"], o["y"] = being.x + dx, being.y + dy; o["wet"] = 1.0
        if o.get("material") == "clay" and not o.get("vessel"):
            world.remove(o["id"]); return _r(True, 2, "It softens and washes away into the water.")
        return _r(True, 2, ("The flame hisses out. " if doused else "") + "It " + ("floats." if world.prop(o, "density") < 1 else "sinks to the bottom."))
    if any(w in into.lower() for w in ("ground", "floor", "here", "down", "feet", "earth")) and not re.match(r"\s*o?\d", into):
        return act_drop(world, being, {"item": a.get("item")})
    tgt = resolve(world, being, into)
    if not tgt:
        return _r(False, 1, "You cannot reach where you want to put it.")
    being.held.remove(o["id"]); o["held_by"] = None; o["x"], o["y"] = tgt["x"], tgt["y"]
    if tgt.get("companion"):
        from .companion import DOG_FOODS, DOG_SCRAPS
        m = o.get("material")
        if o.get("holds_water"):
            return _r(True, 2, "You set the water down in front of the dog.")
        if m in DOG_FOODS or m in DOG_SCRAPS and tgt.get("satiety", 1) < 0.65:
            return _r(True, 2, "You hold it out to the dog.")
        if tgt.get("satiety", 1) > 0.9 and m in DOG_FOODS:
            return _r(True, 2, "You hold it out to the dog. It sniffs it but is too full to want it now; you leave it by its paws.")
        return _r(True, 2, "You hold it out to the dog. It sniffs it and turns its head away; it does not want that. You leave it on the ground.")
    return _r(True, 2, f"You put it on {world.describe(tgt)}.")


def act_throw(world, being, a):
    o = resolve(world, being, a.get("item"), held_only=True)
    d = DIR_VEC.get(str(a.get("direction", "")).lower())
    if not o or not d:
        return _r(False, 1, "You need a held thing and a direction.")
    dist = max(1, int(6 - o.get("mass", 1) / 2))
    g = world.sky.get("gravity", 1.0)
    if g < 0.2: dist *= 6
    nx, ny = max(0, min(world.w - 1, being.x + d[0] * dist)), max(0, min(world.h - 1, being.y + d[1] * dist))
    being.held.remove(o["id"]); o["held_by"] = None; o["x"], o["y"] = nx, ny
    if g >= 0.2:
        # an animal in its path may be struck: a sharp point or a heavy stone, thrown by a practised arm, can bring it down
        for step in range(1, dist + 1):
            px, py = being.x + d[0] * step, being.y + d[1] * step
            prey = next((t for t in world.at(px, py) if t.get("animal") and not t.get("dead") and not t.get("companion") and t["kind"] != "fish"), None)
            if not prey: continue
            practice(being, "throwing", 0.03)
            sharp = o.get("sharpness", 0)
            if being.rng.random() < 0.12 + 0.35 * skill(being, "throwing") + 0.2 * min(1.0, sharp / 0.6) - 0.03 * (step - 1):
                o["x"], o["y"] = px, py
                prey["hp"] = prey.get("hp", 1) - (0.4 + 0.2 * min(3.0, o.get("mass", 1)) + 1.0 * sharp)
                if prey["hp"] <= 0:
                    prey["dead"] = True; prey["animal"] = False; prey["kind_was"] = prey["kind"]
                    world.add("meat", px, py, mass=max(1, prey["mass"] * 0.3))
                    if prey["mass"] > 20: world.add("hide", px, py, mass=4); world.add("bone", px, py)
                    world.remove(prey["id"])
                    return _r(True, 2, f"It flies {step} steps and strikes the animal. It falls and lies still.", killed=True)
                _flee(world, prey)
                return _r(True, 2, f"It flies {step} steps and strikes the animal; it cries out and runs, hurt.")
            prey["x"] = min(world.w - 1, max(0, prey["x"] + being.rng.choice((-2, 2))))
            txt = f"It flies {dist} steps and lands; the animal it was meant for startles and bolts."
            break
        else:
            txt = f"It flies {dist} steps and lands."
    else:
        txt = f"It flies {dist} steps and lands."
    if g < 0.2: txt = f"It sails away and keeps rising slowly instead of falling."
    if world.tile(nx, ny) in WATER: txt += " Splash."
    return _r(True, 1, txt)


def act_mark(world, being, a):
    o = resolve(world, being, a.get("target"))
    text = str(a.get("text") or "").strip()[:200]
    if not o or not text:
        return _r(False, 1, "You need a surface within reach and something to record.")
    tool = next((world.objects[i] for i in being.held if world.prop(world.objects.get(i, {}), "hardness") >= world.prop(o, "hardness") or world.objects.get(i, {}).get("sharpness", 0) > 0.3), None)
    if not tool and world.prop(o, "hardness") > 1.5:
        return _r(False, 5, "Your fingernails leave no mark. You need something harder to scratch with.")
    if o.get("material") == "unknown":
        return _r(False, 5, "Nothing leaves a mark on it.")
    o.setdefault("marks", []).append(text)
    practice(being, "writing", 0.05)
    return _r(True, 15, "You scratch signs into it to stand for what you mean.", marked=o["id"], record=text)


def act_speak(world, being, a):
    text = str(a.get("text") or "").strip()[:400]
    if not text:
        return _r(False, 1, "You open your mouth but make no sound.")
    world.events.append({"t": world.minute, "kind": "speech", "x": being.x, "y": being.y, "text": f'A voice says: "{text}"', "loud": False, "speaker": being.id})
    return _r(True, 1, "Your voice sounds in the air around you." + (" Nothing answers." if being.rng.random() < 0.7 else ""), spoke=text)


def act_name_place(world, being, a):
    name = str(a.get("name") or "").strip()[:40]
    if not name:
        return _r(False, 1, "You need a name.")
    being.places[name.lower()] = {"name": name, "x": being.x, "y": being.y, "named_at": world.minute}
    return _r(True, 1, f"You will remember this place as {name}.")


def act_name(world, being, a):
    """Giving something a name: an animal comes to know its name the more it hears it."""
    name = str(a.get("name") or "").strip()[:30]
    o = resolve(world, being, a.get("target"), reach=2)
    if not o:
        if name and not a.get("target"):
            return act_name_place(world, being, {"name": name})
        return _r(False, 1, "There is nothing like that close enough to name.")
    if not name:
        return _r(False, 1, "You need a name.")
    o["name"] = name
    if o.get("companion"):
        return _r(True, 2, f"You say \"{name}\" to the dog, again and again. It cocks its head at the sound.")
    return _r(True, 1, f"You will think of it as {name}.")


def act_rest(world, being, a):
    h = max(0.25, min(12.0, _hours(a, 1)))
    return _r(True, int(h * 60), "You rest.", resting=True)


def _hours(a, default):
    """Hours asked for; 0 means 'a moment' (the floor applies), only a missing value takes the default."""
    try:
        v = a.get("hours")
        return default if v is None or v == "" else float(v)
    except (TypeError, ValueError):
        return default


def act_wait(world, being, a):
    h = max(0.25, min(24.0, _hours(a, 1)))
    return _r(True, int(h * 60), "You stay where you are and watch.", resting=True)


def act_sleep(world, being, a):
    """He can lie down to sleep whenever he likes; how soon sleep comes depends on how tired, comfortable and calm he is."""
    h = max(1.0, min(14.0, _hours(a, 8)))
    bd = being.body
    onset = 5 if bd.energy < 0.5 else 15 if bd.energy < 0.75 else 35 if bd.energy < 0.9 else 60
    q, trouble = bd.sleep_quality(world, being.x, being.y, being.emotions.v.get("fear", 0.0) if hasattr(being, "emotions") else 0.0)
    onset += 12 * len([t for t in trouble if t != "the daylight"]) + (10 if "the daylight" in trouble else 0)
    onset = int(max(2, onset - 45 * bd.calm))
    bd.sleep_at = world.minute + onset
    bd.slept_minutes, bd.slept_quality = 0, 0.0
    if onset <= 10:
        text = "You lie down, and sleep comes quickly."
    elif onset <= 30:
        text = "You lie down; after a while, sleep comes."
    else:
        text = "You lie down. Sleep is slow to come" + (", you are not very tired" if bd.energy >= 0.75 else "") + "; you lie awake a long while first."
    if trouble:
        text += " " + " and ".join(trouble[:2]).capitalize() + " keep" + ("s" if len(trouble[:2]) == 1 else "") + " you from settling."
    return _r(True, onset + int(h * 60), text, slept=True, resting=True)


def act_unwind(world, being, a):
    """Letting the mind go quiet. It changes nothing in the world; it settles the body toward sleep."""
    h = max(0.25, min(2.0, _hours(a, 0.5)))
    x, y = being.x, being.y
    fire = any(max(abs(f["x"] - x), abs(f["y"] - y)) <= 1 for f in world.fires.values())
    wk, dl = world.weather["kind"], world.daylight()
    cave = world.tile(x, y) == CAVE
    if fire:
        text = "You sit and watch the flames shift and glow. The crackle fills your ears and your breathing slows."
    elif wk in ("rain", "storm") and (cave or world.shelter_at(x, y) >= 0.5):
        text = "You lie still and listen to the rain drumming. Its steady sound fills your head and your thoughts drift."
    elif dl < 0.1 and world.weather["cloud"] < 0.6 and not cave:
        text = "You lie back and watch the stars. You count them, lose your place, and start again, until they blur together."
    elif dl < 0.1:
        text = "You lie still in the dark and let your breathing slow, listening to the small sounds of the night."
    elif cave:
        text = "You sit in the dim quiet of the cave and let your breathing slow."
    else:
        text = "You lie back and watch the clouds drift. You hum a few low sounds to yourself, and the tightness in you loosens."
    from .companion import comfort as _dog_near
    dog = _dog_near(world, being)
    if dog:
        text += " The dog settles against you and rests its head on your leg; its warmth seeps into you."
    being.body.calm = min(1.0, being.body.calm + (0.6 if dog else 0.5) * min(1.0, h / 0.5))
    return _r(True, int(h * 60), text, resting=True, calmed=True)


def act_reflect(world, being, a):
    return _r(True, 20, "You sit still and think.", reflect=True)
