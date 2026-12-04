"""Original sound for the Founding Believer reveal (synthesized, no samples), timed to fb_reveal.py at 30 fps:
  f1–20 the pack drops in · f34–63 it shakes and the seam crackles · f64 RIP · f64–93 the card spins out
  f94 THE HIT · then a shimmering bed while it floats.

  post-venv/bin/python fb_audio.py out.wav
"""
import sys
import numpy as np
from scipy import signal

SR = 48000; LEN = 200 / 30 + 0.4; N = int(SR * LEN)
rng = np.random.default_rng(74)
L = np.zeros(N); R = np.zeros(N)
def at(sec): return int(sec * SR)
def fr(f): return (f - 1) / 30.0
def env_exp(n, d): return np.exp(-np.arange(n) / (d * SR))
def bp(x, lo, hi, o=4): return signal.sosfilt(signal.butter(o, [lo, hi], btype='band', fs=SR, output='sos'), x)
def lp(x, f, o=4): return signal.sosfilt(signal.butter(o, f, btype='low', fs=SR, output='sos'), x)
def hp(x, f, o=4): return signal.sosfilt(signal.butter(o, f, btype='high', fs=SR, output='sos'), x)
def add(sig, start, gain=1.0, pan=0.0):
    s0 = at(start); n = min(len(sig), N - s0)
    if n <= 0: return
    gl, gr = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
    L[s0:s0 + n] += sig[:n] * gain * gl * 1.414; R[s0:s0 + n] += sig[:n] * gain * gr * 1.414

def whoosh(dur, lo, hi, level):
    n = at(dur); tt = np.arange(n) / SR; x = rng.standard_normal(n); out = np.zeros(n)
    for i in range(0, n, 1200):
        c = lo + (hi - lo) * np.sin(np.pi * min(1, i / n)) ** 2
        out[i:i + 1200] = bp(x[i:i + 1200], max(60, c * 0.5), min(c * 1.5, 20000), o=2)
    return out * np.sin(np.pi * tt / dur) ** 1.5 * level
def impact(level, f0, decay=0.45):
    n = at(1.6); tt = np.arange(n) / SR
    body = np.sin(2 * np.pi * np.cumsum(f0 * 0.6 + f0 * 2.2 * np.exp(-tt / 0.05)) / SR) * env_exp(n, decay)
    return (body + lp(rng.standard_normal(n), 220) * env_exp(n, 0.07) * 0.7) * level
def crackle(dur, density, level):
    n = at(dur); out = np.zeros(n)
    for _ in range(int(density * dur)):
        s = rng.integers(0, n - 600); m = rng.integers(80, 500)
        out[s:s + m] += hp(rng.standard_normal(m), 2500) * env_exp(m, 0.002) * rng.uniform(0.3, 1.0)
    return out * level
def shimmer(dur, notes, level):
    n = at(dur); tt = np.arange(n) / SR; out = np.zeros(n)
    for i, nn in enumerate(notes):
        f = 440 * 2 ** ((nn - 69) / 12)
        tone = np.sin(2 * np.pi * f * tt + 0.3 * np.sin(2 * np.pi * 5.5 * tt)) + 0.35 * np.sin(2 * np.pi * 2.003 * f * tt)
        out += tone * np.clip(tt / (0.05 + 0.04 * i), 0, 1) * np.exp(-tt / 2.2)
    return out * level / len(notes)

# 1) the drop: a falling whoosh, a soft landing thud, a low drone that builds under the shake
add(whoosh(0.7, 2500, 300, 0.16), fr(1), pan=0.15)
add(impact(0.35, 70, 0.3), fr(20))
n = at(fr(64) - fr(14)); tt = np.arange(n) / SR; sw = (tt / tt[-1]) ** 2
drone = (np.sin(2 * np.pi * 41 * tt) * (0.05 + 0.2 * sw) + lp(signal.sawtooth(2 * np.pi * 82 * tt) + 0.6 * signal.sawtooth(2 * np.pi * 82.7 * tt), 900) * (0.02 + 0.07 * sw))
add(drone, fr(14))
# 2) the shake: a rattle that speeds up, the seam crackling louder
for k, f in enumerate(range(34, 64, 3)):
    p = (f - 34) / 30
    m = at(0.05); rat = bp(rng.standard_normal(m), 900, 4000) * env_exp(m, 0.012) * (0.06 + 0.16 * p)
    add(rat, fr(f), pan=0.25 if k % 2 else -0.25)
add(crackle(fr(64) - fr(40), 220, 0.12) * np.linspace(0.2, 1.0, at(fr(64) - fr(40))), fr(40))
add(whoosh(0.5, 400, 9000, 0.12)[::-1].copy(), fr(64) - 0.5)                 # a reverse suck into the rip
# 3) RIP: foil tearing (band-limited noise bursts), a crack, a blast of sparkle
m = at(0.35); tear = np.zeros(m)
for i in range(0, m, 700): tear[i:i + 700] = bp(rng.standard_normal(700), 1200 + rng.uniform(0, 2500), 7000, o=2) * rng.uniform(0.4, 1.0)
add(tear * np.exp(-np.arange(m) / (0.12 * SR)) * 0.5, fr(64))
add(impact(0.55, 90, 0.25), fr(64))
add(crackle(0.9, 700, 0.18) * np.exp(-np.arange(at(0.9)) / (0.3 * SR)), fr(64), pan=0.2)
# 4) the card spins out: two whooshes (one per turn), panned
add(whoosh(0.45, 300, 7000, 0.15), fr(66), pan=-0.4)
add(whoosh(0.4, 500, 8000, 0.13), fr(78), pan=0.4)
add(whoosh(0.35, 600, 9000, 0.10), fr(87), pan=-0.2)
# 5) THE HIT: a deep boom, a bright chord, sparkle
add(impact(1.0, 46, 0.6), fr(94))
add(impact(0.35, 120, 0.15), fr(94))
add(crackle(1.2, 500, 0.16) * np.exp(-np.arange(at(1.2)) / (0.45 * SR)), fr(94), pan=-0.2)
add(shimmer(3.4, [68, 75, 80, 84, 87], 0.22), fr(94))                        # Ab major, bright and open
# 6) the float: a soft shimmer bed + the light sweep
add(shimmer(3.0, [56, 63, 68], 0.1), fr(110))
add(whoosh(1.4, 1500, 9000, 0.05), fr(118), pan=-0.5)

mix = np.stack([L, R], 1)
mix = mix / max(1e-9, np.abs(mix).max()) * 0.89
fade = np.ones(N); fade[-at(0.35):] = np.linspace(1, 0, at(0.35))
mix *= fade[:, None]
from scipy.io import wavfile
wavfile.write(sys.argv[1], SR, (mix * 32767).astype(np.int16))
print('audio ->', sys.argv[1])
