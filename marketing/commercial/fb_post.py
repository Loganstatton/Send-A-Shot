"""Post for the Founding Believer reveal: bloom, tone map, grade, lens, grain,
and the closing title ("FOUNDING BELIEVER" / "You're Backer #2").

  post-venv/bin/python fb_post.py IN_DIR OUT_DIR [--rank 2] [--artist NAME] [--hit 94]
Reads Blender's linear .hdr frames (any resolution), writes PNGs at the same size.
"""
import glob, os, re, sys
os.environ['OPENCV_IO_ENABLE_OPENEXR'] = '1'
import cv2, numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
IN, OUT = sys.argv[1], sys.argv[2]
a = sys.argv[3:]
def arg(n, d): return a[a.index(n) + 1] if n in a else d
RANK, ARTIST, HIT = int(arg('--rank', '2')), arg('--artist', 'Banditdamack'), int(arg('--hit', '94'))
RIP = HIT - 30
os.makedirs(OUT, exist_ok=True)

def smooth(x): x = min(max(x, 0.0), 1.0); return x * x * (3 - 2 * x)
def ease_out(x, p=3): x = min(max(x, 0.0), 1.0); return 1 - (1 - x) ** p

def bloom(lin, amount):
    lum = lin.max(axis=2, keepdims=True)
    bright = lin * np.clip((lum - 1.0) / 2.5, 0, 1) ** 2
    acc = np.zeros_like(lin); small = bright
    for i, w in enumerate((0.30, 0.27, 0.23, 0.19, 0.15, 0.11)):
        small = cv2.pyrDown(small); up = small
        for _ in range(i + 1): up = cv2.pyrUp(up)
        acc += w * cv2.resize(up, (lin.shape[1], lin.shape[0]))
    return lin + acc * amount

def aces(x):
    return np.clip((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0, 1)

def tonemap(x):
    lum = x.max(axis=2, keepdims=True)
    hue = x * (aces(lum) / np.maximum(lum, 1e-5))          # keep sparks gold, not white
    w = np.clip((lum - 0.8) / 3.0, 0, 1) * 0.7
    return aces(x) * (1 - w) + hue * w

def flash(f):
    """A short exposure kick on the rip and the hit."""
    k = 0.0
    for f0, amt in ((RIP, 0.55), (HIT, 0.45)):
        if f0 <= f <= f0 + 10: k = max(k, amt * (1 - (f - f0) / 10) ** 2)
    return k

FONT = lambda w, s: ImageFont.truetype(os.path.join(HERE, 'fonts', f'Inter-{w}.ttf'), s)
GOLD, WHITE, MUTED = (255, 206, 120), (246, 243, 236), (190, 178, 166)
def title(img, f, W, H):
    t0 = HIT + 22
    if f < t0: return img
    s = W / 1080
    pil = Image.fromarray(img); layer = Image.new('RGBA', pil.size, (0, 0, 0, 0)); d = ImageDraw.Draw(layer)
    def line(text, font, color, y, delay, tracking=0.0):
        p = ease_out((f - t0 - delay) / 12)
        if p <= 0: return
        total = sum(d.textlength(c, font=font) for c in text) + tracking * (len(text) - 1)
        x = W / 2 - total / 2; yy = y + (1 - p) * 26 * s
        for c in text:
            d.text((x, yy), c, font=font, fill=(*color, int(255 * p)), anchor='lm'); x += d.textlength(c, font=font) + tracking
    line('FOUNDING BELIEVER' if RANK <= 10 else 'EARLY BELIEVER', FONT('ExtraBold', int(34 * s)), GOLD, H * 0.835, 0, tracking=9 * s)
    line(f"You're Backer #{RANK}", FONT('Black', int(92 * s)), WHITE, H * 0.882, 4, tracking=-1.5 * s)
    line(f'on {ARTIST}. Yours for good, even if you sell.', FONT('Medium', int(32 * s)), MUTED, H * 0.928, 9)
    return np.array(Image.alpha_composite(pil.convert('RGBA'), layer).convert('RGB'))

files = sorted(glob.glob(os.path.join(IN, 'f*.hdr')))
for p in files:
    f = int(re.search(r'f(\d+)', os.path.basename(p)).group(1))
    lin = cv2.imread(p, cv2.IMREAD_UNCHANGED)[:, :, ::-1].astype(np.float32)      # BGR -> RGB
    if arg('--width', None):                     # a fast low-res render: upscale before grading so bloom and type are full-res
        tw = int(arg('--width', '1080')); lin = cv2.resize(lin, (tw, round(lin.shape[0] * tw / lin.shape[1])), interpolation=cv2.INTER_LANCZOS4)
    H, W = lin.shape[:2]
    k = flash(f)
    x = bloom(lin, 0.8 + 0.6 * k) * (1.0 + 0.6 * k)
    for ch, sc_ in ((0, 1.0016), (2, 0.9984)):                                    # a touch of lateral CA
        M = np.float32([[sc_, 0, (1 - sc_) * W / 2], [0, sc_, (1 - sc_) * H / 2]])
        x[:, :, ch] = cv2.warpAffine(x[:, :, ch], M, (W, H), borderMode=cv2.BORDER_REFLECT)
    disp = tonemap(np.maximum(x, 0)) ** (1 / 2.2)
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    vig = (1 - 0.42 * (((xx - W / 2) / (W * 0.75)) ** 2 + ((yy - H / 2) / (H * 0.62)) ** 2)).clip(0.45, 1)[..., None]
    disp = disp * vig
    lift = np.array([16, 9, 8], np.float32)[None, None, :] / 255.0
    disp = lift + disp * (1 - lift)
    disp = np.clip((disp - 0.5) * 1.05 + 0.5, 0, 1)
    rng = np.random.default_rng(f)
    disp = disp + cv2.resize(rng.normal(0, 0.011, (H // 2, W // 2)).astype(np.float32), (W, H))[..., None] * (1 - disp)
    img = (np.clip(disp, 0, 1) * 255).astype(np.uint8)
    img = title(img, f, W, H)
    Image.fromarray(img).save(os.path.join(OUT, f'f{f:04d}.png'))
print('post ->', OUT, len(files))
