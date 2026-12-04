"""Founding Believer card artwork for the 3D reveal (fb_reveal.py): the face and
the back, 1250x1750 PNG (a 5:7 trading card). The facts on the face come from
the player's own record: artist, genre, backer number, lock date, the price
and Score when they backed, and the app's serial format.

  post-venv/bin/python fb_card.py OUT_DIR [--artist NAME --genre G --rank N --locked "DEC 3, 2026" --price 10.10 --score 57]
"""
import math, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = sys.argv[1]
a = sys.argv[2:]
def arg(n, d): return a[a.index(n) + 1] if n in a else d
ARTIST = arg('--artist', 'Banditdamack'); GENRE = arg('--genre', 'HIP-HOP/RAP')
RANK = int(arg('--rank', '2')); LOCKED = arg('--locked', 'DEC 3, 2026')
PRICE = float(arg('--price', '10.10')); SCORE = arg('--score', '57')
TIER = 'GENESIS FOUNDER' if RANK == 1 else 'FOUNDING BELIEVER' if RANK <= 10 else 'EARLY BELIEVER' if RANK <= 50 else 'FIRST WAVE'
EDITION = {'GENESIS FOUNDER': 'GENESIS', 'FOUNDING BELIEVER': 'FOUNDING', 'EARLY BELIEVER': 'EARLY ACCESS', 'FIRST WAVE': 'FIRST WAVE'}[TIER]
SERIAL = 'FB-' + (''.join(w[0] for w in ARTIST.split())[:3].upper() or 'NX') + '-' + str(RANK).zfill(6)

W, H = 1250, 1750
F = lambda w, s: ImageFont.truetype(os.path.join(HERE, 'fonts', f'Inter-{w}.ttf'), s)
GOLD, GOLD_HI, GOLD_LO = (255, 206, 120), (255, 236, 190), (178, 120, 52)
EMBER, PAPER, MUTED, FAINT = (253, 104, 68), (246, 243, 236), (186, 176, 165), (140, 130, 120)
os.makedirs(OUT, exist_ok=True)
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)

def gold_gradient(w, h, angle=35):
    a_ = math.radians(angle)
    t = ((np.mgrid[0:h, 0:w][1] * math.cos(a_) + np.mgrid[0:h, 0:w][0] * math.sin(a_)) / (w * math.cos(a_) + h * math.sin(a_)))
    bands = 0.5 + 0.5 * np.sin(t * math.pi * 5.0)
    lo, hi = np.array(GOLD_LO, np.float32), np.array(GOLD_HI, np.float32)
    return (lo + (hi - lo) * bands[..., None] ** 0.8).clip(0, 255).astype(np.uint8)

def rounded_mask(w, h, r):
    m = Image.new('L', (w, h), 0); ImageDraw.Draw(m).rounded_rectangle((0, 0, w - 1, h - 1), r, fill=255); return m

def tracked(draw, xy, text, font, fill, tracking=0.0, anchor='la'):
    x, y = xy
    if anchor[0] in 'mr':
        total = sum(draw.textlength(c, font=font) for c in text) + tracking * (len(text) - 1)
        x -= total if anchor[0] == 'r' else total / 2
    for c in text:
        draw.text((x, y), c, font=font, fill=fill, anchor='l' + anchor[1]); x += draw.textlength(c, font=font) + tracking

# ================================================================ FACE
face = Image.new('RGB', (W, H))
face.paste(Image.fromarray(gold_gradient(W, H)), (0, 0))                       # gold frame (the 3D edge is chrome-gold too)
IN = 34
inner_w, inner_h = W - 2 * IN, H - 2 * IN
bg = np.zeros((inner_h, inner_w, 3), np.float32)
iy, ix = np.mgrid[0:inner_h, 0:inner_w].astype(np.float32)
bg[...] = np.array((14, 9, 8), np.float32)
glow = np.exp(-(((ix - inner_w * 0.5) / (inner_w * 0.7)) ** 2 + ((iy - inner_h * 0.25) / (inner_h * 0.45)) ** 2))
bg += glow[..., None] * np.array((48, 22, 12), np.float32)
# guilloche: fine interference rings, like banknote/security print
r1 = np.hypot(ix - inner_w * 0.2, iy - inner_h * 1.1); r2 = np.hypot(ix - inner_w * 0.85, iy - inner_h * 1.2)
gl = (0.5 + 0.5 * np.sin(r1 * 0.11) * np.sin(r2 * 0.105)) ** 6
bg += gl[..., None] * np.array((40, 26, 12), np.float32) * (iy / inner_h)[..., None]
inner = Image.fromarray(bg.clip(0, 255).astype(np.uint8))
face.paste(inner, (IN, IN), rounded_mask(inner_w, inner_h, 26))
d = ImageDraw.Draw(face)

# top bar: tier + backer number
trophy_y = IN + 58
tracked(d, (IN + 44, trophy_y), TIER, F('ExtraBold', 34), GOLD, tracking=6, anchor='lm')
tracked(d, (W - IN - 44, trophy_y), f'#{RANK}', F('Black', 64), GOLD_HI, tracking=-1, anchor='rm')

# art window
AX, AY, AW, AH = IN + 30, IN + 112, W - 2 * IN - 60, 880
ay, ax = np.mgrid[0:AH, 0:AW].astype(np.float32)
art = np.zeros((AH, AW, 3), np.float32)
g1 = np.exp(-(((ax - AW * 0.3) / (AW * 0.55)) ** 2 + ((ay - AH * 0.25) / (AH * 0.6)) ** 2))
art[...] = np.array((22, 8, 8), np.float32)
art += g1[..., None] * np.array((190, 60, 34), np.float32)
art += np.exp(-(((ax - AW * 0.85) / (AW * 0.4)) ** 2 + ((ay - AH * 0.9) / (AH * 0.5)) ** 2))[..., None] * np.array((120, 70, 20), np.float32)
# light rays from the top left
ang = np.arctan2(ay + 80, ax + 60)
rays = (0.5 + 0.5 * np.sin(ang * 38)) ** 8 * np.clip(1 - np.hypot(ax, ay) / (AW * 1.2), 0, 1)
art += rays[..., None] * np.array((80, 40, 18), np.float32)
art_img = Image.fromarray(art.clip(0, 255).astype(np.uint8))
ad = ImageDraw.Draw(art_img)
# big initial
ad.text((46, -40), ARTIST[0].upper(), font=F('Black', 470), fill=(250, 238, 224))
# waveform
n = 46; bw = (AW - 80) / n
for i in range(n):
    h_ = 40 + abs(math.sin(i * 0.7) * 120 + math.sin(i * 1.9) * 56 + math.sin(i * 0.23) * 40)
    x0 = 40 + i * bw
    for k in range(int(h_)):
        t = k / max(h_, 1)
        col = tuple(int(EMBER[j] + (GOLD[j] - EMBER[j]) * t) for j in range(3))
        ad.line((x0 + 3, AH - 44 - k, x0 + bw - 5, AH - 44 - k), fill=col)
# genre chip
cf = F('Bold', 28); cw = ad.textlength(GENRE, font=cf) + 44
ad.rounded_rectangle((AW - cw - 26, 26, AW - 26, 26 + 54), 27, fill=(16, 10, 9))
ad.text((AW - cw / 2 - 26, 53), GENRE, font=cf, fill=PAPER, anchor='mm')
face.paste(art_img, (AX, AY), rounded_mask(AW, AH, 20))
d.rounded_rectangle((AX - 3, AY - 3, AX + AW + 2, AY + AH + 2), 22, outline=GOLD, width=4)

# name plate
NY = AY + AH + 30
d.rounded_rectangle((AX, NY, AX + AW, NY + 190), 18, fill=(34, 22, 16), outline=(150, 108, 56), width=2)
nf = F('ExtraBold', 96)
while d.textlength(ARTIST, font=nf) > AW - 70: nf = F('ExtraBold', nf.size - 4)
d.text((AX + 36, NY + 34), ARTIST, font=nf, fill=PAPER)
tracked(d, (AX + 38, NY + 158), f'BACKED {LOCKED}  ·  BACKER #{RANK}', F('Bold', 28), MUTED, tracking=2.5, anchor='lm')

# stats
SY = NY + 220
cells = (('PRICE THEN', f'${PRICE:,.2f}'), ('SCORE THEN', SCORE), ('EDITION', EDITION))
cw3 = (AW - 2 * 20) / 3
for i, (lab, val) in enumerate(cells):
    x0 = AX + i * (cw3 + 20)
    d.rounded_rectangle((x0, SY, x0 + cw3, SY + 150), 16, fill=(22, 15, 12), outline=(110, 84, 52), width=2)
    tracked(d, (x0 + 26, SY + 42), lab, F('Bold', 24), FAINT, tracking=3, anchor='lm')
    vf = F('ExtraBold', 50)
    while d.textlength(val, font=vf) > cw3 - 46: vf = F('ExtraBold', vf.size - 2)
    d.text((x0 + 26, SY + 104), val, font=vf, fill=PAPER, anchor='lm')

# a gold rule and the promise that matters
RY = SY + 150 + 46
d.line((AX + 4, RY, AX + AW - 4, RY), fill=(150, 108, 56), width=2)
tracked(d, (W / 2, RY + 46), 'PERMANENT EARLY-BACKER RECORD', F('ExtraBold', 26), GOLD, tracking=6, anchor='mm')

# footer: serial + logo
FY = H - IN - 62
tracked(d, (AX + 4, FY), f'{SERIAL}  ·  LOCKED {LOCKED}', F('Bold', 26), FAINT, tracking=3, anchor='lm')
lf = F('Black', 52); lw = d.textlength('NEXT', font=lf)
d.text((AX + AW - 26 - lw, FY), 'NEXT', font=lf, fill=PAPER, anchor='lm')
d.ellipse((AX + AW - 18, FY - 2, AX + AW - 4, FY + 12), fill=EMBER)
face.save(os.path.join(OUT, 'fb-face.png'))

# ================================================================ BACK
back = Image.new('RGB', (W, H))
back.paste(Image.fromarray(gold_gradient(W, H, 55)), (0, 0))
b = np.zeros((inner_h, inner_w, 3), np.float32)
b[...] = np.array((12, 8, 7), np.float32)
b += np.exp(-(((ix - inner_w / 2) / (inner_w * 0.55)) ** 2 + ((iy - inner_h / 2) / (inner_h * 0.42)) ** 2))[..., None] * np.array((70, 26, 12), np.float32)
lat = ((np.abs(((ix + iy) % 56) - 28) < 1.2) | (np.abs(((ix - iy) % 56) - 28) < 1.2)).astype(np.float32)
b += lat[..., None] * np.array((60, 42, 18), np.float32)
r = np.hypot(ix - inner_w / 2, iy - inner_h / 2)
b += ((0.5 + 0.5 * np.sin(r * 0.09)) ** 10)[..., None] * np.array((34, 22, 10), np.float32) * np.clip(1 - r / (inner_w * 0.75), 0, 1)[..., None]
back.paste(Image.fromarray(b.clip(0, 255).astype(np.uint8)), (IN, IN), rounded_mask(inner_w, inner_h, 26))
bd = ImageDraw.Draw(back)
lf = F('Black', 250); lw = bd.textlength('NEXT', font=lf)
cx, cy = W / 2 - 30, H / 2 - 40
bd.text((cx - lw / 2, cy), 'NEXT', font=lf, fill=PAPER, anchor='lm')
bd.ellipse((cx + lw / 2 + 22, cy + 30, cx + lw / 2 + 82, cy + 90), fill=EMBER)
tracked(bd, (W / 2, cy + 190), 'FOUNDING EDITION', F('ExtraBold', 40), GOLD, tracking=14, anchor='mm')
back.save(os.path.join(OUT, 'fb-back.png'))
print('card ->', OUT)
