"""A companion animal: a dog that stays with him, needs food and water, and grows attached to whoever cares for it.

It follows him, drinks by itself when he leads it to fresh water, and eats meat or fish he gives it (fruit, berries
and roots only when it is hungry). It grows weak if he neglects it, and can starve. Its state reaches him only as
things he could notice: whining, panting, ribs showing, a wagging tail, warmth against his side at night.
"""
from .world import LAKE, RIVER, OCEAN, MOUNTAIN, MIN_PER_YEAR

ARRIVAL_AGE = 1.5                     # years old when it comes to him: a young grown dog
LIFESPAN = (10.0, 14.0)               # a dog's ordinary span of years; each dog draws its own


def _life(world, o):
    """Its birth and its allotted years, fixed the first time they are needed (dogs from before this have none yet)."""
    if "born_t" not in o:
        o["born_t"] = world.minute - int(ARRIVAL_AGE * MIN_PER_YEAR)
        o["lifespan"] = round(world.rng.uniform(*LIFESPAN), 2)
    return o["born_t"], o["lifespan"]


def age_years(world, o):
    return (world.minute - _life(world, o)[0]) / MIN_PER_YEAR


def _old(world, o):
    """0 while in its prime, rising to 1 over the last few years of its life."""
    born, span = _life(world, o)
    return max(0.0, min(1.0, (age_years(world, o) - (span - 4)) / 4))

DOG_FOODS = {"meat": 0.45, "fish": 0.35}            # what a dog eats gladly
DOG_SCRAPS = {"root": 0.2, "fruit": 0.15, "berry": 0.08, "mushroom": 0.08}   # what it eats when hungry: it fills, but not as meat does
FRESH = (LAKE, RIVER)


def dogs(world):
    return [o for o in world.objects.values() if o.get("companion") and not o.get("dead")]


def make_dog(world, x, y, owner):
    o = world.add("dog", x, y, animal=True, companion=True, hp=1.0, mass=18, satiety=0.8, hydration=0.8,
                  bond=0.3, owner=owner, starving=0.0)
    _life(world, o)
    return o


def describe(o) -> str:
    d = "a shaggy brown dog with a wagging tail"
    if o.get("name"): d = f"{o['name']}, " + d
    if o.get("dead"): return d.replace(" with a wagging tail", "") + " lying still"
    return d


def _near_fresh(world, x, y):
    return any(world.tile(x + dx, y + dy) in FRESH for dx in (-1, 0, 1) for dy in (-1, 0, 1))


def _step_toward(world, o, tx, ty, steps):
    for _ in range(steps):
        if max(abs(o["x"] - tx), abs(o["y"] - ty)) <= 1: return
        nx = o["x"] + (tx > o["x"]) - (tx < o["x"]); ny = o["y"] + (ty > o["y"]) - (ty < o["y"])
        if not world.inside(nx, ny) or world.tile(nx, ny) in (OCEAN, MOUNTAIN):
            nx, ny = tx, ty                     # it finds its own way round and catches up with him
        o["x"], o["y"] = nx, ny


def tick(world, being, minutes) -> list[str]:
    """Advance every dog; returns what he notices at the moment it happens (eating, drinking, dying)."""
    out = []
    for o in dogs(world):
        if o["held_by"] is not None: continue
        _, span = _life(world, o)
        old = _old(world, o)
        o["satiety"] = max(0.0, o.get("satiety", 0.8) - minutes / (36 * 60))     # hungry again after about a day
        o["hydration"] = max(0.0, o.get("hydration", 0.8) - minutes / (20 * 60))  # thirsty within the day
        near_him = max(abs(o["x"] - being.x), abs(o["y"] - being.y))
        # follow him; a dog that trusts him stays at his heel, a wary one hangs back a little
        if near_him > (1 if o.get("bond", 0) > 0.2 else 3):
            _step_toward(world, o, being.x, being.y, max(2, int(minutes * (3 - 2 * old))))   # old legs are slower
        near_him = max(abs(o["x"] - being.x), abs(o["y"] - being.y))
        # when he lies down, a dog that trusts him comes and lies right against him, not a stone's throw off
        if near_him <= 1 and o.get("bond", 0) > 0.2 and (being.body.asleep or being.body.sleep_at or being.current in ("rest", "sleep", "unwind")) \
                and o.get("hydration", 1) >= 0.3 and o.get("satiety", 1) >= 0.3:
            o["x"], o["y"] = being.x, being.y; near_him = 0
            o["asleep"] = bool(being.body.asleep or being.body.sleep_at)
        else:
            o["asleep"] = False
        # drink
        if o["hydration"] < 0.75 and _near_fresh(world, o["x"], o["y"]):
            was = o["hydration"]; o["hydration"] = 1.0
            if near_him <= 3 and was < 0.5: out.append("The dog laps noisily at the water for a long time, then shakes itself, spraying you.")
        # or from water he carries to it in a vessel
        if o["hydration"] < 0.75:
            bowl = next((f for f in world.near(o["x"], o["y"], 1) if f.get("holds_water")), None)
            if bowl:
                bowl["holds_water"] = False; o["hydration"] = 1.0
                if near_him <= 2:
                    o["bond"] = min(1.0, o.get("bond", 0) + 0.04)
                    out.append(f"The dog buries its muzzle in {world.describe(bowl)} and laps until the water is gone, then licks your hand.")
        # eat food lying where it can reach it
        for f in world.near(o["x"], o["y"], 1):
            if f["held_by"] is not None or f.get("plant") or f.get("animal") or f.get("burning"): continue
            m = f.get("material")
            gain = DOG_FOODS.get(m) or (DOG_SCRAPS.get(m) if o["satiety"] < 0.65 else None)
            if not gain or o["satiety"] > 0.9: continue
            if f.get("cooked"): gain *= 1.3
            if m in DOG_FOODS: gain *= min(2.0, max(0.5, f.get("mass", 1)))
            o["satiety"] = min(1.0, o["satiety"] + gain)
            world.remove(f["id"])
            if near_him <= 2:
                o["bond"] = min(1.0, o.get("bond", 0) + 0.06)
                out.append(f"The dog snatches up {world.describe(f)} and gulps it down, then looks up at you, tail wagging.")
            break
        # neglect wears it down as it would a real dog: a few days without water kill it, food lasts far longer -
        # weeks of going without before it starves to death; fed and watered it recovers
        o["starving"] = o.get("starving", 0) + minutes if o["satiety"] <= 0 else 0
        o["parched"] = o.get("parched", 0) + minutes if o["hydration"] <= 0 else 0
        if o["parched"]:
            o["hp"] = o.get("hp", 1.0) - minutes / (3 * 24 * 60)
        elif o["starving"]:
            o["hp"] = o.get("hp", 1.0) - minutes / (21 * 24 * 60)
        else:
            o["hp"] = min(1.0, o.get("hp", 1.0) + minutes / (24 * 60))
        if near_him <= 2:
            o["bond"] = min(1.0, o.get("bond", 0) + minutes / (60 * 24 * 20))  # time spent together
        # old age: when its years are spent it dies quietly, most often in its sleep
        if age_years(world, o) >= span and o["hp"] > 0:
            o["hp"] = 0; o["old_age"] = True
        if o["hp"] <= 0:
            o["dead"] = True; o["animal"] = False; o["companion"] = False; o["died_t"] = world.minute
            text = ("The old dog lies still beside you. It has died quietly, worn out by its years; its sides no longer rise and fall."
                    if o.get("old_age") else "The dog lies still. Its sides no longer rise and fall.")
            world._emit("companion_died", o["x"], o["y"], text=text, loud=True, obj=o["id"])
    return out


def senses(world, being) -> list[str]:
    """What his companion looks, sounds and feels like right now."""
    out = []
    for o in dogs(world):
        d = max(abs(o["x"] - being.x), abs(o["y"] - being.y))
        if d > 3: continue
        s, h = o.get("satiety", 1), o.get("hydration", 1)
        old = _old(world, o)
        if o.get("hp", 1) < 0.5 or o.get("parched", 0) > 24 * 60:
            out.append("the dog is listless and weak; it barely lifts its head" + ("; its ribs show" if o.get("starving", 0) > 5 * 24 * 60 else ""))
        elif o.get("starving", 0) > 5 * 24 * 60:
            out.append("the dog has grown thin; its ribs show, and it watches your hands for food")
        elif h < 0.35:
            out.append("the dog pants hard, tongue hanging out, and keeps sniffing about as if looking for water")
        elif s < 0.35:
            out.append("the dog whines and nudges your hands, sniffing for food")
        elif being.body.asleep or being.current in ("rest", "sleep", "unwind"):
            out.append("the dog lies curled against you, warm, its breathing slow")
        elif d <= 1 and old > 0.5:
            out.append("the old dog limps stiffly at your side, grey around the muzzle, tail still swinging slowly")
        elif d <= 1:
            out.append("the dog trots at your side, tail wagging" if o.get("bond", 0) > 0.4 else "the dog follows a few steps behind you, watching you")
    return out


def examine(world, o) -> str:
    feel = ["warm and furry under your hand"]
    s, h = o.get("satiety", 1), o.get("hydration", 1)
    feel.append("you can feel every rib; it has had too little food for days" if o.get("starving", 0) > 5 * 24 * 60 else
                "its belly is round and full" if s > 0.7 else "it feels lean" if s > 0.35 else "its belly is empty; it is hungry")
    feel.append("its nose is cold and wet" if h > 0.4 else "its nose is dry and its tongue sticky; it needs water")
    b = o.get("bond", 0)
    feel.append("it leans its whole weight into you and licks your hand" if b > 0.6 else
                "it licks your fingers and its tail thumps" if b > 0.3 else "it lets you touch it but stays tense, ready to pull away")
    old, yrs = _old(world, o), age_years(world, o)
    if yrs < 3: feel.append("it is young and full of energy")
    elif old > 0.6: feel.append("its muzzle has gone grey, its eyes are cloudy and its joints are stiff; it is old now")
    elif old > 0: feel.append("there is grey coming in around its muzzle")
    if o.get("hp", 1) < 0.5: feel.append("it is weak and trembling")
    return f"{describe(o).capitalize()}: " + ", ".join(feel) + "."


def comfort(world, being):
    """A trusted dog close by eases loneliness and helps him settle."""
    for o in dogs(world):
        if max(abs(o["x"] - being.x), abs(o["y"] - being.y)) <= 1 and o.get("bond", 0) > 0.2:
            return o
    return None
