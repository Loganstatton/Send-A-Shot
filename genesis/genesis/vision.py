"""What the inhabitant's eyes see: a small first-person picture of the world.

Drawn here in plain Python (no GPU, no browser) from the same world state the
rest of the simulation uses: the land's height and kind, the sky and weather,
the light of day or fire, and the things around him. It is shown to his mind
alongside the words of his senses, so he can notice what nobody listed for him.
The picture never contains anything the world does not hold.
"""
from __future__ import annotations

import math
import struct
import zlib

from .world import (BEACH, CAVE, FOREST, GRASS, LAKE, MOUNTAIN, OCEAN, RIVER, ROCK, SOIL, TILE_M, WATER, season_of)

W, H = 384, 192
FOV = math.radians(84)
HEIGHT_M = 60.0          # elev 0..1 becomes 0..60 m
EYE_M = 1.7
HORIZON = H * 0.46

GROUND = {GRASS: (86, 132, 58), FOREST: (52, 92, 44), BEACH: (206, 190, 146), ROCK: (122, 116, 108), MOUNTAIN: (138, 132, 126),
          CAVE: (72, 66, 60), SOIL: (104, 78, 54), OCEAN: (38, 78, 126), LAKE: (48, 98, 136), RIVER: (62, 112, 150)}
WINTER_GRASS = (126, 128, 92)

FACING_WORDS = {(0, -1): "north", (1, -1): "north-east", (1, 0): "east", (1, 1): "south-east",
                (0, 1): "south", (-1, 1): "south-west", (-1, 0): "west", (-1, -1): "north-west"}


def _mix(a, b, t):
    t = 0.0 if t < 0 else 1.0 if t > 1 else t
    return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t)


def _scale(c, k):
    return (c[0] * k, c[1] * k, c[2] * k)


def _png(rows):
    raw = b"".join(b"\x00" + bytes(r) for r in rows)
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xffffffff)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", W, H, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def facing_word(being) -> str:
    return FACING_WORDS.get(tuple(getattr(being, "facing", (0, -1)) or (0, -1)), "north")


class _View:
    def __init__(self, world, being):
        self.w, self.b = world, being
        f = tuple(getattr(being, "facing", (0, -1)) or (0, -1))
        self.ang = math.atan2(f[1], f[0])
        self.ex, self.ey = (being.x + 0.5) * TILE_M, (being.y + 0.5) * TILE_M
        self.dl = world.daylight()
        self.kind = world.weather["kind"]
        self.season = season_of(world.minute)
        self.snowy = self.kind == "snow" or (self.season == "winter" and world.temperature() < -2)
        self.cloud = world.weather.get("cloud", 0.3)
        self.fires = [(f["x"], f["y"], f["size"]) for f in world.fires.values()]
        self.in_cave = world.tile(being.x, being.y) == CAVE
        self.eye = self.height(self.ex, self.ey) + EYE_M
        self.maxd = {"fog": 60, "rain": 140, "snow": 110, "storm": 100}.get(self.kind, 220) * (0.35 + 0.65 * max(self.dl, 0.25))
        self.focal = (W / 2) / math.tan(FOV / 2)
        self.sky_top, self.sky_hor = self.sky_colours()
        self.fogc = _mix(self.sky_hor, (150, 150, 150), 0.5 if self.kind in ("fog", "rain", "snow", "storm") else 0)

    # ---------------------------------------------------------------- the land
    def height(self, mx, my):
        w = self.w
        fx, fy = mx / TILE_M - 0.5, my / TILE_M - 0.5
        x0, y0 = int(math.floor(fx)), int(math.floor(fy))
        tx, ty = fx - x0, fy - y0
        def e(x, y):
            x = 0 if x < 0 else w.w - 1 if x >= w.w else x
            y = 0 if y < 0 else w.h - 1 if y >= w.h else y
            t = w.terrain[y][x]
            v = w.elev[y][x]
            if t in WATER: v = min(v, 0.06 if t == OCEAN else v)
            return v
        h = (e(x0, y0) * (1 - tx) * (1 - ty) + e(x0 + 1, y0) * tx * (1 - ty) + e(x0, y0 + 1) * (1 - tx) * ty + e(x0 + 1, y0 + 1) * tx * ty)
        return h * HEIGHT_M

    def ground_colour(self, mx, my, dist, slope):
        w = self.w
        x, y = int(mx // TILE_M), int(my // TILE_M)
        if not w.inside(x, y):
            c = GROUND[OCEAN]
        else:
            t = w.terrain[y][x]
            c = GROUND.get(t, GROUND[GRASS])
            if t in (GRASS, FOREST) and self.season == "winter": c = WINTER_GRASS if t == GRASS else (70, 88, 60)
            if self.snowy and t not in WATER: c = _mix(c, (232, 236, 240), 0.75 if self.kind == "snow" else 0.35)
            if t == MOUNTAIN and w.elev[y][x] > 0.72 and self.season in ("winter", "autumn"): c = _mix(c, (238, 240, 244), 0.8)
            if t in WATER and self.dl > 0.3: c = _mix(c, self.sky_hor, 0.25)
        n = ((int(mx * 1.7) * 73856093 ^ int(my * 1.7) * 19349663) & 1023) / 1023 - 0.5  # grain so ground has texture
        c = _scale(c, 0.78 + max(-0.25, min(0.3, slope * 0.06)) + n * 0.12 * max(0.0, 1 - dist / 80))
        return self.lit(c, mx, my, dist)

    def lit(self, c, mx, my, dist):
        light = 0.1 + 0.9 * self.dl
        if self.cloud > 0.6: light *= 0.8
        glow = 0.0
        for fx, fy, sz in self.fires:
            d = math.hypot((fx + 0.5) * TILE_M - mx, (fy + 0.5) * TILE_M - my)
            if d < 14: glow = max(glow, 0.7 * sz * (1 - d / 14) ** 1.5)
        c = _scale(c, light)
        if glow: c = (c[0] + 210 * glow * (1 - light * 0.6), c[1] + 110 * glow * (1 - light * 0.6), c[2] + 30 * glow * (1 - light * 0.6))
        return _mix(c, self.fogc, (dist / self.maxd) ** 1.4)

    # ---------------------------------------------------------------- sky
    def sky_colours(self):
        dl = self.dl
        h = self.w.sun_hour()
        day_top, day_hor = (96, 148, 214), (186, 208, 228)
        night_top, night_hor = (8, 10, 22), (20, 24, 40)
        top, hor = _mix(night_top, day_top, dl), _mix(night_hor, day_hor, dl)
        if 0.05 < dl < 0.8:  # dawn or dusk glow at the horizon
            hor = _mix(hor, (232, 150, 92), 0.55 * (1 - abs(dl - 0.4) / 0.4))
        if self.cloud > 0.6:
            grey = _scale((150, 152, 158), 0.15 + 0.85 * dl)
            top, hor = _mix(top, grey, 0.8), _mix(hor, _scale((170, 170, 172), 0.15 + 0.85 * dl), 0.8)
        if self.w.sky.get("color"):
            tint = {"red": (190, 60, 50), "green": (70, 170, 90), "purple": (130, 70, 170), "orange": (220, 130, 50),
                    "yellow": (220, 200, 80), "pink": (220, 140, 170), "black": (10, 10, 10), "white": (235, 235, 235)}.get(str(self.w.sky["color"]).lower())
            if tint: top, hor = _mix(top, tint, 0.6), _mix(hor, tint, 0.5)
        return top, hor

    # ---------------------------------------------------------------- objects
    def sprites(self):
        out = []
        r = 22
        for o in self.w.near(self.b.x, self.b.y, r):
            if o.get("floating") and o["kind"] in ("structure",): continue
            j = ((o["id"] * 7919) % 100) / 100, ((o["id"] * 104729) % 100) / 100
            mx = (o["x"] + 0.15 + 0.7 * j[0]) * TILE_M
            my = (o["y"] + 0.15 + 0.7 * j[1]) * TILE_M
            if (o["x"], o["y"]) == (self.b.x, self.b.y):
                # things where he stands lie around his feet
                mx = self.ex + math.cos(self.ang + (j[0] - 0.5) * 0.9) * (2.6 + 2.0 * j[1])
                my = self.ey + math.sin(self.ang + (j[0] - 0.5) * 0.9) * (2.6 + 2.0 * j[1])
            dx, dy = mx - self.ex, my - self.ey
            fwd = dx * math.cos(self.ang) + dy * math.sin(self.ang)
            side = -dx * math.sin(self.ang) + dy * math.cos(self.ang)
            if fwd < 0.6 or fwd > self.maxd: continue
            sx = W / 2 + side / fwd * self.focal
            if sx < -60 or sx > W + 60: continue
            base = self.height(mx, my) + (2.5 if o.get("floating") else 0)
            out.append((fwd, sx, base, o))
        out.sort(key=lambda s: -s[0])
        return out


def render(world, being) -> bytes:
    v = _View(world, being)
    img = [[0] * (W * 3) for _ in range(H)]
    depth = [[1e9] * W for _ in range(H)]
    # sky
    for y in range(H):
        t = min(1.0, y / HORIZON) if HORIZON else 1
        c = _mix(v.sky_top, v.sky_hor, t ** 0.8)
        row = img[y]
        for x in range(W):
            row[x * 3:x * 3 + 3] = (int(c[0]), int(c[1]), int(c[2]))
    _sun_moon_stars(v, img)
    # land, column by column, front to back
    for col in range(W):
        a = v.ang + math.atan((col - W / 2) / v.focal)
        ca, sa = math.cos(a), math.sin(a)
        corr = math.cos(a - v.ang)
        ybuf = H
        z, prevh = 0.8, None
        while z < v.maxd and ybuf > 0:
            mx, my = v.ex + ca * z, v.ey + sa * z
            hgt = v.height(mx, my)
            sy = int(HORIZON + (v.eye - hgt) / (z * corr) * v.focal)
            if sy < ybuf:
                slope = (hgt - prevh) / max(0.3, z * 0.02) if prevh is not None else 0
                c = v.ground_colour(mx, my, z, slope)
                pix = (int(min(255, c[0])), int(min(255, c[1])), int(min(255, c[2])))
                for y in range(max(0, sy), ybuf):
                    img[y][col * 3:col * 3 + 3] = pix
                    depth[y][col] = z
                ybuf = max(0, sy)
            prevh = hgt
            z += 0.25 + z * 0.012
    # things
    for fwd, sx, base, o in v.sprites():
        _draw_thing(v, img, depth, fwd, sx, base, o)
    if v.kind in ("rain", "storm", "snow"):
        _precip(v, img)
    if v.in_cave:
        _cave_frame(v, img)
    return _png(img)


# ---------------------------------------------------------------- drawing helpers
def _put(img, depth, x, y, c, z):
    if 0 <= x < W and 0 <= y < H and z < depth[y][x]:
        img[y][x * 3:x * 3 + 3] = (int(min(255, max(0, c[0]))), int(min(255, max(0, c[1]))), int(min(255, max(0, c[2]))))
        depth[y][x] = z


def _rect(v, img, depth, sx, sy, w, h, c, z):
    for y in range(int(sy - h), int(sy) + 1):
        for x in range(int(sx - w / 2), int(sx + w / 2) + 1):
            _put(img, depth, x, y, c, z)


def _ellipse(v, img, depth, cx, cy, rx, ry, c, z, shade=True):
    rx, ry = max(rx, 0.6), max(ry, 0.6)
    for y in range(int(cy - ry), int(cy + ry) + 1):
        for x in range(int(cx - rx), int(cx + rx) + 1):
            dx, dy = (x - cx) / rx, (y - cy) / ry
            if dx * dx + dy * dy <= 1:
                k = (1.0 - 0.25 * (dy + 1) / 2 + 0.1 * -dx) if shade else 1
                _put(img, depth, x, y, _scale(c, k), z)


def _tri(v, img, depth, cx, base, w, h, c, z):
    for y in range(int(base - h), int(base) + 1):
        frac = (y - (base - h)) / max(1, h)
        half = w / 2 * frac
        for x in range(int(cx - half), int(cx + half) + 1):
            _put(img, depth, x, y, _scale(c, 0.9 + 0.2 * frac), z)


def _draw_thing(v, img, depth, fwd, sx, base, o):
    k = o["kind"]
    px = v.focal / fwd                     # pixels per metre at this distance
    sy = HORIZON + (v.eye - base) / fwd * v.focal
    mx = v.ex + math.cos(v.ang) * fwd; my = v.ey + math.sin(v.ang) * fwd
    lit = lambda c: v.lit(c, mx, my, fwd)
    burning = o.get("burning")
    if k == "tree":
        s = o.get("size", 1.0) or 1.0
        trunk = (60, 40, 25) if o.get("burnt") else (92, 64, 40)
        _rect(v, img, depth, sx, sy, max(1, 0.5 * px), 3.5 * s * px, lit(trunk), fwd)
        if not o.get("burnt"):
            leaf = (40, 86, 40) if not (v.season == "winter" and not v.snowy) else (60, 80, 52)
            if v.snowy: leaf = _mix(leaf, (225, 230, 235), 0.4)
            _ellipse(v, img, depth, sx, sy - 5 * s * px, 2.4 * s * px, 3.0 * s * px, lit(leaf), fwd - 0.2)
            if o.get("stock"):
                for i in range(3):
                    _ellipse(v, img, depth, sx + (i - 1) * 1.1 * s * px, sy - (4.2 + (i % 2)) * s * px, 0.25 * px, 0.25 * px, lit((220, 190, 60)), fwd - 0.4, False)
    elif k in ("berry_bush", "dark_bush"):
        _ellipse(v, img, depth, sx, sy - 0.5 * px, 0.9 * px, 0.6 * px, lit((50, 100, 46)), fwd)
        if o.get("stock"):
            berry = (200, 40, 50) if k == "berry_bush" else (70, 30, 80)
            for i in range(4):
                _ellipse(v, img, depth, sx + (i - 1.5) * 0.4 * px, sy - (0.4 + 0.3 * (i % 2)) * px, 0.1 * px, 0.1 * px, lit(berry), fwd - 0.1, False)
    elif k in ("root_plant", "sprout"):
        _ellipse(v, img, depth, sx, sy - 0.25 * px, 0.35 * px, 0.3 * px, lit((70, 130, 56)), fwd)
    elif k == "reeds":
        for i in range(5):
            _rect(v, img, depth, sx + (i - 2) * 0.25 * px, sy, max(1, 0.06 * px), (1.2 + 0.2 * (i % 2)) * px, lit((110, 140, 70)), fwd)
    elif k == "dry_grass":
        _ellipse(v, img, depth, sx, sy - 0.15 * px, 0.4 * px, 0.18 * px, lit((200, 172, 92)), fwd)
    elif k in ("stick", "branch", "log", "charcoal"):
        ln = {"stick": 1.0, "branch": 2.2, "log": 2.6, "charcoal": 0.4}[k]; th = {"stick": 0.08, "branch": 0.14, "log": 0.5, "charcoal": 0.2}[k]
        col = (30, 28, 26) if k == "charcoal" else (96, 66, 40)
        _ellipse(v, img, depth, sx, sy - th / 2 * px, ln / 2 * px, max(1, th / 2 * px), lit(col), fwd)
    elif k in ("stone", "flint", "pyrite", "copper_ore", "shard"):
        col = {"flint": (40, 40, 48), "pyrite": (170, 150, 80), "copper_ore": (90, 110, 90)}.get(k, (130, 126, 120))
        _ellipse(v, img, depth, sx, sy - 0.12 * px, 0.25 * px, 0.15 * px, lit(col), fwd)
    elif k in ("fruit", "berry", "dark_berry", "root", "mushroom", "pale_mushroom", "meat", "fish"):
        col = {"fruit": (226, 190, 60), "berry": (200, 40, 50), "dark_berry": (70, 30, 80), "root": (220, 210, 180),
               "mushroom": (150, 110, 80), "pale_mushroom": (225, 225, 215), "meat": (150, 50, 50), "fish": (160, 170, 180)}[k]
        _ellipse(v, img, depth, sx, sy - 0.1 * px, 0.14 * px, 0.12 * px, lit(col), fwd)
    elif k in ("rabbit", "deer", "boar", "dog") and (o.get("animal") or k == "dog"):
        hgt, wd, col = {"rabbit": (0.3, 0.35, (120, 100, 80)), "deer": (1.4, 1.5, (140, 100, 62)), "boar": (0.9, 1.3, (70, 56, 46)),
                        "dog": (0.6 if not o.get("dead") else 0.3, 0.9, (128, 88, 52))}[k]
        _ellipse(v, img, depth, sx, sy - hgt * 0.55 * px, wd / 2 * px, hgt / 2 * px, lit(col), fwd)
    elif k == "structure":
        hgt = max(0.8, o.get("height", 1) or 1)
        _tri(v, img, depth, sx, sy, 2.6 * px, hgt * px, lit((110, 86, 56)), fwd)
        if o.get("shelter", 0) >= 0.5:
            _tri(v, img, depth, sx, sy, 0.9 * px, hgt * 0.5 * px, (20, 16, 12), fwd - 0.05)
    elif k == "monolith":
        _rect(v, img, depth, sx, sy, 1.2 * px, 4.5 * px, (12, 12, 14), fwd)
    elif k == "gold_cube":
        _rect(v, img, depth, sx, sy, 0.8 * px, 0.8 * px, (230, 190, 60), fwd)
    else:
        _ellipse(v, img, depth, sx, sy - 0.15 * px, 0.25 * px, 0.15 * px, lit((140, 130, 110)), fwd)
    if burning:
        size = 0.6 + 1.2 * (v.w.fires.get(o["id"], {}).get("size", 0.5))
        _tri(v, img, depth, sx, sy - 0.1 * px, 0.9 * size * px, 1.3 * size * px, (250, 150, 40), fwd - 0.3)
        _tri(v, img, depth, sx, sy - 0.1 * px, 0.45 * size * px, 0.8 * size * px, (255, 230, 120), fwd - 0.35)


def _sun_moon_stars(v, img):
    w = v.w
    if v.cloud > 0.6: return
    h = w.sun_hour()
    if v.dl > 0.05:
        az = math.pi * (h - 6) / 12          # east at 6, south at 12, west at 18 (y grows southward)
        alt = max(0.02, math.sin(math.pi * (h - 6) / 12)) * 0.75
        sun_ang = az  # measured like atan2(dy, dx): east 0, south +pi/2
        rel = (sun_ang - v.ang + math.pi) % (2 * math.pi) - math.pi
        if abs(rel) < FOV / 2 + 0.1:
            sx = W / 2 + math.tan(rel) * v.focal
            sy = HORIZON - math.tan(alt) * v.focal
            for y in range(int(sy - 9), int(sy + 10)):
                for x in range(int(sx - 9), int(sx + 10)):
                    d = math.hypot(x - sx, y - sy)
                    if 0 <= x < W and 0 <= y < H:
                        if d < 5: img[y][x * 3:x * 3 + 3] = (255, 248, 220)
                        elif d < 9:
                            o = img[y][x * 3:x * 3 + 3]; t = (9 - d) / 4 * 0.5
                            img[y][x * 3:x * 3 + 3] = [int(o[i] + (255 - o[i]) * t) for i in range(3)]
    else:
        seed = 12345
        for i in range(70):
            seed = (seed * 1103515245 + 12345) & 0x7fffffff
            x = seed % W; seed = (seed * 1103515245 + 12345) & 0x7fffffff
            y = seed % int(HORIZON * 0.9)
            b = 120 + seed % 135
            img[y][x * 3:x * 3 + 3] = (b, b, b)


def _cave_frame(v, img):
    rock = (110, 98, 88)
    glow = any(max(abs(fx - v.b.x), abs(fy - v.b.y)) <= 1 for fx, fy, _ in v.fires)
    for y in range(H):
        for x in range(W):
            # an uneven arch of rock: the roof above, walls at the sides
            nx = (x - W / 2) / (W / 2)
            roof = H * (0.16 + 0.42 * nx * nx) + 6 * math.sin(x * 0.11) + 3 * math.sin(x * 0.37 + 1)
            wall = abs(nx) > 0.84 + 0.05 * math.sin(y * 0.2)
            if y < roof or wall:
                k = 0.45 + 0.25 * math.sin(x * 0.05 + y * 0.09)
                c = _scale(rock, k * (0.35 + 0.65 * v.dl))
                if glow: c = (c[0] * 0.6 + 120, c[1] * 0.6 + 62, c[2] * 0.6 + 20)
                img[y][x * 3:x * 3 + 3] = (int(min(255, c[0])), int(min(255, c[1])), int(min(255, c[2])))


def _precip(v, img):
    seed = 777
    n = {"rain": 260, "storm": 420, "snow": 200}[v.kind]
    for i in range(n):
        seed = (seed * 1103515245 + 12345) & 0x7fffffff
        x = seed % W; seed = (seed * 1103515245 + 12345) & 0x7fffffff
        y = seed % H
        if v.kind == "snow":
            if 0 <= x < W: img[y][x * 3:x * 3 + 3] = (235, 238, 242)
        else:
            for k in range(4):
                yy, xx = y + k, x - k // 2
                if 0 <= yy < H and 0 <= xx < W:
                    o = img[yy][xx * 3:xx * 3 + 3]
                    img[yy][xx * 3:xx * 3 + 3] = [min(255, int(c * 0.6 + 80)) for c in o]
