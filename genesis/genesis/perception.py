"""Turns world state into what a being can sense.

This is the main barrier against pretrained knowledge. Agents never receive an
object's kind ("berry", "water", "wolf"). They receive:

* a *signature*: a short appearance key ("red-sphere", "moving-surface"),
  used by the learner to group experiences. Two things that look the same share
  a signature, even if one nourishes and one poisons.
* a *description*: plain sensory language built only from appearance, sound,
  smell, motion and warmth.

The observer dashboard may show the true kind; the agents never get it.
"""
from __future__ import annotations

from . import world as W

CREATURES = {
    "rabbit": ("small-darting-creature", "a small furry creature with long ears that twitches and darts"),
    "deer": ("tall-creature", "a tall slender four-legged creature with branching growths on its head"),
    "wolf": ("grey-creature", "a lean grey four-legged creature with a long snout and watchful eyes"),
    "fish": ("silver-flicker", "quick silver flickers just beneath the shimmering surface"),
}


def dry_word(d):
    return "dry and brittle" if d > 0.75 else ("damp" if d < 0.35 else "")


def describe_thing(th):
    """(signature, description) for a thing, from appearance only."""
    k, p = th["kind"], th["p"]
    if k == "tree":
        if not p.get("alive"):
            return "black-column", "a blackened, bare column that smells of smoke"
        fruit = p.get("fruit", 0) > 0
        sig = "column+orbs" if fruit else "column"
        d = "a tall rough brown column crowned with a rustling mass of green"
        if fruit:
            d += ", heavy yellow-green orbs hanging from it"
        return sig, d
    if k in ("bush_red", "bush_purple"):
        if p.get("berries", 0) <= 0:
            return "tangle", "a low tangle of leaves and thin stems"
        if k == "bush_red":
            return "tangle+red-spheres", "a low leafy tangle hung with small glossy red spheres"
        return "tangle+purple-spheres", "a low leafy tangle hung with small dull dark-purple spheres"
    if k == "boulder":
        return "great-mass", "a huge grey mass that will not move"
    if k == "fire":
        big = p.get("intensity", 0.5) > 0.6
        return "flicker", ("a large roaring" if big else "a small") + \
            " flickering brightness that sways, crackles and pours out heat"
    if k == "carcass":
        csig, cdesc = CREATURES.get(p.get("of"), ("creature", "a creature"))
        return "still-" + csig, f"{cdesc.split(' that ')[0].split(' with ')[0]}, lying limp and still; it smells"
    if k in W.ANIMALS:
        return CREATURES[k]
    if k == "composite":
        parts = sorted(set(p.get("parts", [])))
        return "bound(" + "+".join(parts) + ")", \
            "a joined object: " + " bound to ".join(sorted(set(p.get("part_desc", parts))))
    # items
    dw = dry_word(p.get("dryness", 0.5))
    if k == "branch":
        sig = "long-brown-piece" + ("/dry" if p.get("dryness", 0.5) > 0.75 else "/damp" if p.get("dryness", 0.5) < 0.35 else "")
        return sig, f"a long thin brown piece, light and rigid{', ' + dw if dw else ''}"
    if k == "stone":
        return "grey-lump", "a heavy grey lump, smooth and cool"
    if k == "flint":
        return "glassy-lump", "a dark glassy lump with sharp-edged ridges"
    if k == "flake":
        return "glassy-shard", "a thin glassy shard with a keen edge"
    if k == "grass_tuft":
        sig = "blades" + ("/dry" if p.get("dryness", 0.5) > 0.75 else "")
        return sig, "a handful of thin blades" + (", dry and rustling" if p.get("dryness", 0.5) > 0.75 else ", soft and green")
    if k == "berry_red":
        return "red-sphere", "a small glossy red sphere"
    if k == "berry_purple":
        return "purple-sphere", "a small dull dark-purple sphere"
    if k == "fruit":
        return "orb", "a heavy yellow-green orb with soft skin"
    if k == "mushroom_brown":
        return "brown-cap", "a small brown capped growth"
    if k == "mushroom_pale":
        return "pale-cap", "a pale capped growth with faint red flecks"
    if k in ("meat", "fish"):
        if p.get("spoil", 0) > 0.8:
            return "foul-mass", "a soft greyish mass with a foul smell"
        if p.get("cooked", 0) > 2.0:
            return "charred-mass", "a blackened, hard, bitter-smelling lump"
        if p.get("cooked", 0) > 0.6:
            return "browned-mass", "a browned, firm mass that smells rich and warm"
        if k == "fish":
            return "silver-body", "a slick limp silver body"
        return "red-mass", "a red, wet, soft mass that smells of blood"
    if k == "bone":
        return "pale-piece", "a hard pale curved piece"
    if k == "hide":
        return "furred-sheet", "a soft, furred, flexible sheet"
    if k == "ash":
        return "grey-powder", "a little heap of fine grey powder"
    return "thing", "something you cannot make sense of"


TILE_DESC = {
    W.RIVER: ("moving-surface", "a moving, murmuring clear surface"),
    W.SHALLOW: ("still-surface", "a wide, still, shimmering surface"),
    W.DEEP: ("dark-surface", "a dark, deep stretch of still shimmering surface"),
    W.CAVE: ("hollow", "a dark hollow opening into a hard grey slope"),
}


def heat_word(h):
    if h > 1.5:
        return "almost too hot to touch, a faint wisp rising"
    if h > 0.8:
        return "hot"
    if h > 0.3:
        return "warm"
    return ""


def view_radius(world, x, y):
    light = world.daylight
    r = 2 + int(5 * light)
    for f in world.near(x, y, 6):
        if f["kind"] == "fire":
            r = max(r, 6 - max(abs(f["x"] - x), abs(f["y"] - y)) + 2)
    return r


def perceive(world, agent, other):
    """Everything the agent can currently sense. Returns list of percept dicts.

    Each percept: ref, sig, desc, dist, x, y, target, and 'kind' (observer only,
    never shown to the agent).
    """
    x, y = agent.x, agent.y
    r = view_radius(world, x, y)
    out = []
    seen_tiles = set()
    for th in world.near(x, y, r):
        if th["kind"] == "fish" and max(abs(th["x"] - x), abs(th["y"] - y)) > 2:
            continue
        sig, desc = describe_thing(th)
        hw = heat_word(th["p"].get("heat", 0))
        if hw:
            desc += f" ({hw})"
        d = max(abs(th["x"] - x), abs(th["y"] - y))
        out.append(dict(sig=sig, desc=desc, dist=d, x=th["x"], y=th["y"],
                        target=("thing", th["id"]), kind=th["kind"],
                        mobile=bool(th["p"].get("animal"))))
    # nearest instance of each notable terrain feature
    best = {}
    for yy in range(y - r, y + r + 1):
        for xx in range(x - r, x + r + 1):
            d = max(abs(xx - x), abs(yy - y))
            if not world.inside(xx, yy):
                key = "void"
                if key not in best or d < best[key][0]:
                    best[key] = (d, xx, yy)
                continue
            t = world.tile(xx, yy)
            key = None
            if t in TILE_DESC:
                key = t
            elif t in (W.GRASS, W.FOREST, W.SOIL) and world.grass[world.idx(xx, yy)] > 0.3:
                key = "blades"
            elif t == W.BURNT:
                key = "burnt"
            if key and (key not in best or d < best[key][0]):
                best[key] = (d, xx, yy)
    for key, (d, xx, yy) in best.items():
        if key == "void":
            sig, desc = "void", "a featureless grey nothingness where everything simply stops"
        elif key == "blades":
            sig, desc = "ground-blades", "thin green blades growing thickly from the ground"
        elif key == "burnt":
            sig, desc = "black-ground", "blackened ground that smells of smoke"
        else:
            sig, desc = TILE_DESC[key]
        seen_tiles.add(sig)
        out.append(dict(sig=sig, desc=desc, dist=d, x=xx, y=yy, target=("tile", xx, yy),
                        kind="tile:" + str(key), mobile=False))
    if other is not None:
        d = max(abs(other.x - x), abs(other.y - y))
        if d <= r:
            if not other.body.alive:
                desc = "the other being, shaped like you, lying utterly still and silent"
                sig = "still-other-being"
            else:
                desc = "the other being, shaped like you" + (", lying with eyes closed" if other.body.asleep else "")
                sig = "other-being"
            out.append(dict(sig=sig, desc=desc, dist=d, x=other.x, y=other.y,
                            target=("agent", other.aid), kind="agent", mobile=True))
    out.sort(key=lambda p: p["dist"])
    for i, p in enumerate(out):
        p["ref"] = f"p{i + 1}"
    return out


def ambient_impressions(world, x, y):
    """Non-object sensations of the surroundings, in sensory language."""
    s = []
    light = world.daylight
    if light <= 0.05:
        s.append("It is dark; you can see only what is very close.")
    elif light < 0.6:
        s.append("The light is dim.")
    else:
        s.append("It is bright; a blazing disc hangs above.")
    st = world.weather["state"]
    s.append({
        "clear": "The air is still and open above you.",
        "cloudy": "A grey mass covers everything above.",
        "rain": "Cold drops fall from above.",
        "storm": "Heavy drops lash down, wind roars, and sudden flashes and booms split the dark above.",
        "snow": "Cold white flakes drift down from above.",
    }[st])
    t = world.ambient_temp(x, y)
    if t < 3:
        s.append("The air bites with cold.")
    elif t < 11:
        s.append("The air is cool.")
    elif t > 27:
        s.append("The air is heavy and hot.")
    tile = world.tile(x, y)
    if tile in W.WATER:
        s.append("You are standing in cold, enveloping wetness." if tile != W.DEEP
                 else "You are floating in deep wetness; your limbs work hard to keep you up.")
    elif tile == W.CAVE:
        s.append("Hard grey walls surround you; it is sheltered and quiet here.")
    return s
