"""The creator's world console.

Plain-language requests are translated by the local model into a small set of
validated commands. Each command is checked and executed by ordinary code; if
a request cannot be expressed with the supported commands, it is refused with
a reason instead of being faked. Every request and its result goes into the
administrator log, which the inhabitant can never read.

The inhabitant is told nothing. If an intervention happens within its view
while it is awake, it perceives the change as it would any sudden change.
"""
from __future__ import annotations

from .perception import DIR_VEC, view_radius
from .world import (ANIMAL_KINDS, APPEARANCE, BEACH, CAVE, FOREST, GRASS, LAKE, MATERIALS, MIN_PER_DAY, MIN_PER_YEAR, MOUNTAIN, OCEAN, ROCK, TILE_M)

OPS = {
    "set_weather": "args {kind: clear|cloudy|rain|storm|snow|fog, hours}",
    "set_sky_color": "args {color: a colour word, or null for normal}",
    "place_object": "args {kind: one of " + ", ".join(sorted([k for k in APPEARANCE if k not in ('composite', 'carving')] + list(ANIMAL_KINDS))) + "; direction; distance_m; count}. A 'dog' is a living companion that follows the inhabitant and must be fed and watered by him",
    "terrain": "args {feature: mountain|hill|island|lake|forest|meadow, direction, distance_m, size_m}",
    "cave": "args {direction, distance_m} makes a rock outcrop with a cave mouth (full shelter from rain and cold) at that spot; distance 0 puts it right where he stands",
    "start_fire": "args {direction (or \"fire\" for the fire nearest him, to add to it), distance_m, hours: how long it should burn, 1-12 (default about 5)}",
    "eclipse": "args {in_hours}",
    "stop_sun": "args {}", "resume_sun": "args {}",
    "set_moons": "args {count}",
    "gravity": "args {factor (0 = none, 1 = normal), seconds}",
    "advance_time": "args {amount, unit: hours|days|months|years}",
    "restore_structure": "args {} restores the most recent structure the inhabitant built that has since been destroyed",
    "body": "args {effects: list of wake|heal|warm|dry|feed|water|rest|all} acts directly on the inhabitant's own body (wake him, heal injuries and sickness, warm and dry him, fill his belly, quench thirst, restore energy)",
    "unsupported": "args {reason} use when the request cannot be done with these commands",
}

SCHEMA = {"type": "object", "properties": {"commands": {"type": "array", "items": {"type": "object", "properties": {
    "op": {"type": "string", "enum": list(OPS)}, "args": {"type": "object"}}, "required": ["op", "args"]}}}, "required": ["commands"]}

SYSTEM = ("You translate an administrator's request about a simulated world into commands. Use only these operations:\n" +
          "\n".join(f"- {k}: {v}" for k, v in OPS.items()) +
          "\nDirections are compass words (north, north-east, ...), relative to the inhabitant; distance_m is in metres. "
          "For 'here', 'right where he is', 'on him' or 'next to him' use direction 'here' and distance_m 0. "
          "A 'mysterious structure' is a monolith. Several commands are allowed, but include only what the request asks for. Never invent effects that no operation can produce; "
          "use 'unsupported' with a reason for anything you cannot express. Answer with JSON only.")


def translate(llm, request: str) -> list[dict]:
    out = llm.chat_json(SYSTEM, f"Request: {request}", SCHEMA, purpose="world_command", temperature=0.1, max_tokens=500)
    return [c for c in out.get("commands", []) if isinstance(c, dict) and c.get("op") in OPS]


def _target(world, being, args):
    dname = str(args.get("direction") or "").strip().lower().replace(" ", "-")
    if dname in ("fire", "his-fire", "the-fire", "into-the-fire", "into-his-fire"):
        fires = sorted(world.fires.values(), key=lambda f: max(abs(f["x"] - being.x), abs(f["y"] - being.y)))
        if fires and max(abs(fires[0]["x"] - being.x), abs(fires[0]["y"] - being.y)) <= 10:
            return fires[0]["x"], fires[0]["y"], ""
        dname = ""
    d = DIR_VEC.get(dname)
    if d is None:  # "here", "right where he is", "" or anything unknown means his own spot, never a guess
        d = (0, 0)
    dist_m = float(args.get("distance_m", 20 if d != (0, 0) else 0) or 0)
    steps = max(0 if d == (0, 0) else 1, round(dist_m / TILE_M))
    tx, ty = being.x + d[0] * steps, being.y + d[1] * steps
    note = ""
    if not world.inside(tx, ty):
        cx, cy = max(0, min(world.w - 1, tx)), max(0, min(world.h - 1, ty))
        note = f" (the world is only {world.w * TILE_M} m across, so it was placed at its edge, {max(abs(cx - being.x), abs(cy - being.y)) * TILE_M} m away)"
        tx, ty = cx, cy
    return tx, ty, note


def execute(sim, commands: list[dict]) -> list[str]:
    w, b = sim.world, sim.being
    results, seen_changes, jump = [], [], None
    r = view_radius(w, b.x, b.y)
    def visible(x, y):
        return not b.body.asleep and not b.body.unconscious(w.minute) and max(abs(x - b.x), abs(y - b.y)) <= r
    for c in commands:
        op, a = c.get("op"), c.get("args") or {}
        try:
            if op == "set_weather":
                k = a.get("kind")
                if k not in ("clear", "cloudy", "rain", "storm", "snow", "fog"):
                    results.append(f"refused: unknown weather '{k}'"); continue
                h = max(0.5, min(24 * 30, float(a.get("hours", 6))))
                w.weather.update(kind=k, until=w.minute + int(h * 60), forced_until=w.minute + int(h * 60),
                                 cloud={"clear": 0.1, "cloudy": 0.7, "rain": 0.9, "storm": 1.0, "snow": 0.9, "fog": 0.6}[k],
                                 wind=0.9 if k == "storm" else w.weather["wind"])
                w.events.append({"t": w.minute, "kind": "weather", "x": None, "y": None, "text": {"rain": "Rain begins to fall.", "storm": "A storm breaks.", "snow": "Snow begins to fall.",
                                 "clear": "The sky clears.", "cloudy": "Clouds cover the sky.", "fog": "Fog rolls in."}[k]})
                results.append(f"weather set to {k} for {h:g} hours")
            elif op == "set_sky_color":
                w.sky["color"] = (str(a.get("color")).strip()[:30] or None) if a.get("color") else None
                if not b.body.asleep: seen_changes.append(f"The sky has changed colour: it is now {w.sky['color'] or 'its usual colour again'}.")
                results.append(f"sky colour: {w.sky['color'] or 'normal'}")
            elif op == "place_object":
                kind = str(a.get("kind", "")).strip().lower()
                kind = {"puppy": "dog", "hound": "dog", "rabbits": "rabbit", "bunny": "rabbit"}.get(kind, kind)
                if (kind not in APPEARANCE and kind not in ANIMAL_KINDS) or kind in ("composite", "carving"):
                    results.append(f"refused: cannot create '{kind}'"); continue
                tx, ty, note = _target(w, b, a)
                n = max(1, min(20, int(a.get("count", 1) or 1)))
                if kind == "dog": n = min(n, 3)
                for _ in range(n):
                    if kind == "dog":
                        from .companion import make_dog
                        o = make_dog(w, tx, ty, b.id); o["placed_by_creator"] = True
                    elif kind in ANIMAL_KINDS:
                        o = w.add(kind, tx, ty, animal=True, hp=1.0, mass=ANIMAL_KINDS[kind]["mass"], placed_by_creator=True)
                    else:
                        o = w.add(kind, tx, ty, placed_by_creator=True)
                results.append(f"placed {n} x {kind} at ({tx},{ty}){note}")
                if visible(tx, ty): seen_changes.append(f"Where there was nothing a moment ago, there is now {w.describe(o)} ({'right here' if (tx, ty) == (b.x, b.y) else 'nearby'}). You did not see it arrive.")
            elif op == "terrain":
                feat = a.get("feature")
                tx, ty, note = _target(w, b, a)
                size = max(1, min(20, round(float(a.get("size_m", 40)) / TILE_M / 2)))
                tile = {"mountain": MOUNTAIN, "hill": ROCK, "island": GRASS, "lake": LAKE, "forest": FOREST, "meadow": GRASS}.get(feat)
                if not tile:
                    results.append(f"refused: unknown terrain feature '{feat}'"); continue
                changed = 0
                for y in range(ty - size, ty + size + 1):
                    for x in range(tx - size, tx + size + 1):
                        if not w.inside(x, y) or (x, y) == (b.x, b.y) or (x - tx) ** 2 + (y - ty) ** 2 > size * size: continue
                        if feat == "island" and w.terrain[y][x] != OCEAN: continue
                        if feat != "island" and w.terrain[y][x] == OCEAN and feat != "lake": continue
                        w.terrain[y][x] = BEACH if feat == "island" and (x - tx) ** 2 + (y - ty) ** 2 > (size - 1) ** 2 else tile
                        w.elev[y][x] = {MOUNTAIN: 0.8, ROCK: 0.6, LAKE: 0.2}.get(tile, 0.3)
                        changed += 1
                        if feat == "forest" and w.rng.random() < 0.4: w.add("tree", x, y, plant=True, size=1.0, stock=0)
                        for o in w.at(x, y):
                            if feat in ("mountain", "lake") and o["kind"] not in ("structure",): w.remove(o["id"])
                results.append(f"terrain: {feat} of {changed} tiles around ({tx},{ty}){note}")
                if changed and visible(tx, ty): seen_changes.append(f"The land itself has changed: where it was not before, there is now {feat if feat != 'island' else 'new land rising from the water'}.")
            elif op == "cave":
                tx, ty, note = _target(w, b, a)
                if w.terrain[ty][tx] in (OCEAN, LAKE) or w.tile(tx, ty) in ("r",):
                    results.append(f"refused: ({tx},{ty}) is water; a cave needs dry ground{note}"); continue
                w.terrain[ty][tx] = CAVE
                w.elev[ty][tx] = max(w.elev[ty][tx], 0.3)
                for o in w.at(tx, ty):
                    if o.get("plant"): w.remove(o["id"])
                results.append(f"cave made at ({tx},{ty}){note}")
                if visible(tx, ty):
                    here = (tx, ty) == (b.x, b.y)
                    seen_changes.append("Rock has risen around you: you are now inside a cave, out of the wind and rain." if here
                                        else "Where there was none before, a rock outcrop now stands with a shallow cave in it, just deep enough to shelter in.")
            elif op == "start_fire":
                tx, ty, note = _target(w, b, a)
                o = w.add("log", tx, ty, wet=0.0)  # a proper log fire that lasts hours, not a flash of his tinder
                if a.get("hours"):
                    hrs = max(1.0, min(12.0, float(a["hours"])))
                    o["fuel"] = hrs * 6   # fuel burns at 0.1 a minute: a big log that smoulders on through the night
                    o["mass"] = max(o.get("mass") or 40, 40)
                w.ignite(o, 0.7, text="Flames leap up from a log that was not there before." if (tx, ty) == (b.x, b.y) or visible(tx, ty) else "Flames leap up.")
                results.append(f"fire started at ({tx},{ty}){note}; a log fire that burns for about {o['fuel'] * 10 / 60:.0f} hours")
            elif op == "eclipse":
                hrs = max(0.1, float(a.get("in_hours", 24)))
                t = w.minute + int(hrs * 60)
                # an eclipse needs daylight; move it to the next midday if it falls at night
                if not (10 <= (t % MIN_PER_DAY) / 60 <= 14):
                    t = (t // MIN_PER_DAY) * MIN_PER_DAY + 12 * 60 + (MIN_PER_DAY if (t % MIN_PER_DAY) / 60 > 14 else 0)
                w.sky["eclipse_at"] = t
                results.append(f"eclipse scheduled at day {t // MIN_PER_DAY}, 12:00")
            elif op == "stop_sun":
                w.sky["sun_stopped"] = True; w.sky["sun_stopped_hour"] = w.sun_hour(); results.append("the sun stops moving")
            elif op == "resume_sun":
                w.sky["sun_stopped"] = False; results.append("the sun moves again")
            elif op == "set_moons":
                w.sky["moons"] = max(0, min(5, int(a.get("count", 1)))); results.append(f"moons: {w.sky['moons']}")
            elif op == "gravity":
                f = max(0.0, min(3.0, float(a.get("factor", 0)))); s = max(1, min(3600, float(a.get("seconds", 10))))
                w.sky["gravity"] = f; w.sky["gravity_until"] = w.minute + max(1, round(s / 60))
                if f < 0.2 and not b.body.asleep: seen_changes.append("Your body becomes weightless; loose things around you lift and drift into the air.")
                results.append(f"gravity x{f} for {s:g} s (the clock moves in whole minutes, so it lasts {max(1, round(s / 60))} min)")
            elif op == "advance_time":
                unit = {"hours": 60, "days": MIN_PER_DAY, "months": 30 * MIN_PER_DAY, "years": MIN_PER_YEAR}.get(a.get("unit"), None)
                if not unit:
                    results.append("refused: unknown time unit"); continue
                jump = int(float(a.get("amount", 1)) * unit)
                results.append(f"time jump of {a.get('amount')} {a.get('unit')} requested (runs as a simulated jump)")
            elif op == "restore_structure":
                txt = restore_structure(sim)
                results.append(txt)
            elif op == "body":
                results.append(body_effects(sim, a.get("effects") or a.get("effect") or []))
            elif op == "unsupported":
                results.append("not possible: " + str(a.get("reason", "this cannot be done with the available commands")))
        except (TypeError, ValueError) as e:
            results.append(f"refused {op}: {e}")
    for s in seen_changes:
        b.interrupts.append(s)
        b.emotions.appraise_event("unexplained", w.minute, text=s)
    return results, jump


def restore_structure(sim):
    w, b = sim.world, sim.being
    for snap in reversed(sim.store.snapshots()):
        wd = sim.store.snapshot_world(snap["id"])
        for o in wd["objects"]:
            if o["kind"] == "structure" and o.get("builder") == b.id and o["id"] not in w.objects:
                o = dict(o); o["id"] = w.next_id; w.next_id += 1; o["wear"] = 0
                w.objects[o["id"]] = o
                if max(abs(o["x"] - b.x), abs(o["y"] - b.y)) <= view_radius(w, b.x, b.y) and not b.body.asleep:
                    b.interrupts.append("The structure you built stands again where it stood before, whole.")
                    b.emotions.appraise_event("unexplained", w.minute, text="a destroyed structure stands again")
                return f"restored a structure of {len(o.get('parts', []))} pieces at ({o['x']},{o['y']}) from snapshot '{snap['label']}'"
    return "nothing to restore: no destroyed structure built by the inhabitant was found in the snapshots"


BODY_WORDS = [("wake", ("wake", "awake", "conscious", "get up", "revive")),
              ("heal", ("heal", "health", "hurt", "injur", "pain", "cure", "sick", "better", "fix")),
              ("warm", ("warm", "cold", "freez", "heat")),
              ("dry", ("dry", "wet", "soak")),
              ("feed", ("feed", "food", "hungry", "hunger", "eat", "full", "belly")),
              ("water", ("water", "thirst", "drink", "hydrat")),
              ("rest", ("rest", "energy", "tired", "sleep", "strength", "stamina")),
              ("all", ("everything", "fully", "restore", "all better", "save him", "full health", "all"))]


def body_request(text: str):
    """Commands for a request aimed at his own body (typed between *asterisks*), or None if no word matches."""
    import re
    t = text.lower()
    effects = [e for e, words in BODY_WORDS if any(re.search(r"\b" + re.escape(w) + (r"\b" if e == "all" else ""), t) for w in words)]
    return [{"op": "body", "args": {"effects": effects}}] if effects else None


def body_effects(sim, effects):
    w, b = sim.world, sim.being
    bd = b.body
    if isinstance(effects, str): effects = [effects]
    eff = {str(e).strip().lower() for e in effects}
    if "all" in eff: eff = {"wake", "heal", "warm", "dry", "feed", "water", "rest"}
    eff &= {"wake", "heal", "warm", "dry", "feed", "water", "rest"}
    if not eff:
        return "refused: say what to do to him (wake, heal, warm, dry, feed, water, rest)"
    done, felt = [], []
    if "heal" in eff:
        bd.integrity, bd.pain, bd.sickness = 1.0, 0.0, 0.0; b.pending_sickness = []
        done.append("healed"); felt.append("the pain and weakness drain out of your body; you feel whole and sound")
    if "warm" in eff:
        bd.warmth = max(bd.warmth, 0.55); bd.wet = 0.0
        done.append("warmed and dried (the cold returns if he stays exposed)"); felt.append("warmth floods through you from nowhere and your skin is dry")
    elif "dry" in eff:
        bd.wet = 0.0; done.append("dried"); felt.append("the wet is suddenly gone from your skin")
    if "feed" in eff:
        bd.satiety = 1.0; done.append("fed"); felt.append("your belly is full, as if you had just eaten")
    if "water" in eff:
        bd.hydration = 1.0; done.append("thirst quenched"); felt.append("your thirst is gone")
    if "rest" in eff:
        bd.energy = 1.0; done.append("rested"); felt.append("tiredness lifts and strength returns to your limbs")
    out = cold = bd.unconscious(w.minute)
    if "wake" in eff:
        if bd.unconscious(w.minute):
            bd.unconscious_until = w.minute  # the simulation's own waking runs on the next tick and tells him
            bd.integrity = max(bd.integrity, 0.3)
            done.append("woken from his blackout"); out = False
        elif bd.asleep:
            bd.asleep = False; b.busy_until = w.minute; b.plan = []
            done.append("woken"); felt.insert(0, "you are suddenly wide awake")
        else:
            done.append("already awake")
    if felt and not (out or (bd.asleep and "wake" not in eff)):
        txt = "Something changes inside you: " + "; ".join(felt) + "."
        b.interrupts.append(txt)
        b.emotions.appraise_event("unexplained", w.minute, text=txt)
    note = " (he is blacked out, so he will not feel it until he wakes)" if cold and "wake" not in eff else ""
    return "Done to him: " + ", ".join(done) + note
