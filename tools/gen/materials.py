#!/usr/bin/env python3
"""Seamless photographic material tiles, made from the photographs in assets/photo.

Every tile keeps photographed detail. What is computed is where that detail comes from (image quilting, folding, flow lines),
the large-scale evenness of the light, and the colour grade. Output: <name>_c.webp (sRGB colour) and
<name>_n.webp (R = normal x, G = normal y, +y up, B = roughness). All operations wrap around the tile edges.

Usage: materials.py <photo dir> <work dir with the compiled quilt> <out dir> [name ...]
"""
import os, subprocess, sys
import cv2
import numpy as np
from webp import write

N = 1024
PHOTO, WORK, OUT = sys.argv[1:4]
ONLY = sys.argv[4:]
F = np.float32

# ---------------------------------------------------------------- helpers (everything is periodic)
_f = np.fft.fftfreq(N) * N
FX, FY = np.meshgrid(np.fft.rfftfreq(N) * N, _f)

def blur(a, s, sy=None):
    """periodic Gaussian blur, sigma in pixels (s along x, sy along y)"""
    sy = s if sy is None else sy
    k = np.exp(-2 * (np.pi / N) ** 2 * ((FX * s) ** 2 + (FY * sy) ** 2))
    return np.fft.irfft2(np.fft.rfft2(a) * k, s=(N, N)).astype(F)

def flat(a, s=80):
    """remove large-scale light differences; mean 0"""
    return a - blur(a, s)

def noise(seed, lo, hi, beta=1.6, stretch=1.0):
    """periodic band-limited noise, zero mean, unit variance; wavelengths from N/hi to N/lo pixels; stretch > 1 elongates along x"""
    r = np.random.default_rng(seed); k = np.hypot(FX * stretch, FY / 1.0)
    sp = (r.normal(size=k.shape) + 1j * r.normal(size=k.shape)) * np.where((k >= lo) & (k <= hi), np.maximum(k, 1) ** (-beta), 0)
    n = np.fft.irfft2(sp, s=(N, N)); return ((n - n.mean()) / n.std()).astype(F)

YY, XX = np.mgrid[0:N, 0:N].astype(F)

def warp(a, dx, dy):
    a = np.asarray(a, F); mx, my = np.mod(XX + dx, N), np.mod(YY + dy, N)
    p = np.pad(a, ((2, 3), (2, 3)) + ((0, 0),) * (a.ndim - 2), mode='wrap')
    return cv2.remap(p, (mx + 2).astype(F), (my + 2).astype(F), cv2.INTER_CUBIC)

def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return (t * t * (3 - 2 * t)).astype(F)

def unit(a):
    return (a - a.mean()) / (a.std() + 1e-9)

def integrate(nx, ny_up):
    """height field from a normal map (least squares, periodic)"""
    h, w = nx.shape; nx = nx - nx.mean(); q = ny_up - ny_up.mean()          # dh/dx = -nx, dh/drow = +ny
    u, v = np.meshgrid(np.fft.rfftfreq(w) * 2 * np.pi, np.fft.fftfreq(h) * 2 * np.pi); d = u * u + v * v; d[0, 0] = 1
    H = (-1j * u * np.fft.rfft2(-nx) - 1j * v * np.fft.rfft2(q)) / d; H[0, 0] = 0
    return np.fft.irfft2(H, s=(h, w)).astype(F)

# ---------------------------------------------------------------- photographs: L, a, b, height (unit variance), roughness 0..1
def read(name): return cv2.imread(os.path.join(PHOTO, name), cv2.IMREAD_UNCHANGED)
def lab(bgr): return cv2.cvtColor(bgr[..., :3].astype(F) / 255, cv2.COLOR_BGR2Lab)
def nrm(img, flip): g = img.astype(F) / 127.5 - 1; return integrate(g[..., 2], -g[..., 1] if flip else g[..., 1])

def wblur(f, s, mask):
    """periodic blur that ignores masked pixels"""
    k = int(3 * s); w = np.ones(f.shape, F) if mask is None else mask.astype(F)
    g = lambda q: cv2.GaussianBlur(cv2.copyMakeBorder(q.astype(F), k, k, k, k, cv2.BORDER_WRAP), (0, 0), s)[k:-k, k:-k]
    return g(f * w) / np.maximum(g(w), 1e-3)

_cache = {}
def photo(key):
    if key in _cache: return _cache[key]
    m = None
    if key == 'rock':                                                        # ambientCG Rock023: bedded cliff
        i, n = read('t3d_rock023_alb_ht.png'), read('t3d_rock023_nrm_rgh.png'); c, h, r = lab(i), i[..., 3].astype(F), n[..., 3] / 255.
    elif key == 'grass':                                                     # ambientCG Ground037
        i, n = read('t3d_ground037_alb_ht.png'), read('t3d_ground037_nrm_rgh.png'); c, h, r = lab(i), i[..., 3].astype(F), n[..., 3] / 255.
    elif key == 'gravel':                                                    # Babylon.js rockyGround
        c, h = lab(read('bab_rockyGround_basecolor.png')), nrm(read('bab_rockyGround_normal.png'), True); r = np.full(h.shape, .9, F)
    elif key == 'ledge':                                                     # Godot demo rock; the file repeats 2 x 2, one period is used
        c = lab(read('gd_rock_albedo.jpg'))[:512, :512]; d = read('gd_rock_depth.jpg')[:512, :512, 0].astype(F)
        h = unit(d) * .8 + unit(c[..., 0] - cv2.GaussianBlur(c[..., 0], (0, 0), 12)) * .35; r = np.full(h.shape, .85, F)
        m = np.ones(h.shape, np.uint8); m[428:, 282:] = 0; m[:20, 282:] = 0; m[428:, :12] = 0        # a striking oval scar that would give the repeat away
    elif key == 'boulder':                                                   # Godot demo stone wall: only the granite faces inside the stones
        c = lab(read('gd_texture_rock_albedo.png')); s = cv2.GaussianBlur(c[..., 0], (0, 0), 7); m = cv2.erode((s > 47).astype(np.uint8), np.ones((9, 9)))
        h = c[..., 0] - s; r = np.full(h.shape, .8, F)
    elif key == 'cracked':                                                   # Babylon.js ground: dry, cracked soil
        c = lab(read('bab_ground.jpg')); h = c[..., 0] - cv2.GaussianBlur(c[..., 0], (0, 0), 20, borderType=cv2.BORDER_REFLECT); r = np.full(h.shape, .95, F)
    elif key == 'sand':                                                      # Babylon.js sand
        c = lab(read('bab_sand.jpg')); h = cv2.GaussianBlur(c[..., 0], (0, 0), 1.2); r = np.full(h.shape, .95, F)
    elif key == 'mud':                                                       # Godot demo sand; grey discs in the file are masked out
        i = read('gd_sand_albedo.jpg'); c = lab(i); h = nrm(read('gd_sand_normal.jpg'), True); r = np.full(h.shape, .9, F)
        f = i.astype(F); v = cv2.blur((f - cv2.blur(f, (9, 9))) ** 2, (9, 9)).sum(-1); m = 1 - cv2.dilate((v < 60).astype(np.uint8), np.ones((25, 25)))
        # even out the light of the photograph first, so that patches from different places fit together
    big = max(c.shape[:2]) * .09; ev = lambda f: f - wblur(f, big, m) + np.float32(f.mean() if m is None else f[m > 0].mean())
    _cache[key] = dict(L=ev(c[..., 0]), a=ev(c[..., 1]), b=ev(c[..., 2]), h=unit(ev(unit(h).astype(F))).astype(F), r=np.asarray(r, F), mask=m)
    return _cache[key]

def quilted(key, patch, overlap, seed, cand=400, lock=-1, tor=1):
    p = photo(key); H, W = p['L'].shape; m = p['mask']; tor = 0 if key == 'boulder' else tor
    f = [p['L'] * 2.55, p['a'] * 2 + 128, p['b'] * 2 + 128, np.clip(p['h'] * 28 + 128, 0, 255), (np.ones((H, W)) if m is None else m) * 255]
    src, idx = os.path.join(WORK, f'q_{key}_{seed}.raw'), os.path.join(WORK, f'q_{key}_{seed}.idx')
    np.clip(np.stack(f, -1), 0, 255).astype(np.uint8).tofile(src)
    subprocess.check_call([os.path.join(WORK, 'quilt'), src, *map(str, (H, W, 5, tor, N, patch, overlap, cand, seed, lock)), idx])
    ix = np.fromfile(idx, np.int32).reshape(N, N); os.remove(src); os.remove(idx)
    # rebuild from the gradients of the photograph: across a seam the brightness then continues instead of jumping
    dx, dy = np.exp(2j * np.pi * FX / N) - 1, np.exp(2j * np.pi * FY / N) - 1; den = np.abs(dx) ** 2 + np.abs(dy) ** 2; den[0, 0] = 1; out = {}
    for k in 'Labhr':
        t = p[k].ravel()[ix]; gx, gy = (np.roll(p[k], -1, 1) - p[k]).ravel()[ix], (np.roll(p[k], -1, 0) - p[k]).ravel()[ix]
        S = (np.conj(dx) * np.fft.rfft2(gx) + np.conj(dy) * np.fft.rfft2(gy)) / den; S[0, 0] = t.sum(); out[k] = np.fft.irfft2(S, s=(N, N)).astype(F)
    return out

def plain(key): return {k: photo(key)[k] for k in 'Labhr'}
def moved(m, dx, dy): return {k: warp(v, dx, dy) for k, v in m.items()}

# ---------------------------------------------------------------- output
STATS = {}
KB = dict(granite_strata=(200, 105), basement=(200, 108), basalt=(103, 108), peridotite=(172, 118), asthenosphere=(85, 105), cliff=(182, 145), scree=(160, 135),
          soil_grass=(126, 96), dry_soil=(155, 105), sand=(103, 105), seabed_mud=(120, 125), lava_crust=(55, 132), snow=(0, 52), lava_crust_e=(22, 0))   # size budgets in kB: colour, normal
def save(name, L, a, b, h=None, rough=.85, bump=.33):
    """bump = root-mean-square slope of the normal map"""
    lab_ = np.dstack([np.clip(L, 0, 100), a, b]).astype(F)
    bgr = np.clip(cv2.cvtColor(lab_, cv2.COLOR_Lab2BGR), 0, 1)
    return write(os.path.join(OUT, name + '_c.webp'), bgr * 255, KB[name][0]), save_normal(name, h, rough, bump)

def save_normal(name, h, rough, bump):
    gx, gy = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / 2, (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / 2       # gy: down the image
    s = bump / np.sqrt((gx * gx + gy * gy).mean() + 1e-12)
    gx, gy = gx * s, gy * s; k = 1 / np.sqrt(1 + gx * gx + gy * gy)
    img = np.dstack([np.broadcast_to(np.clip(rough, 0, 1), h.shape), .5 + .5 * gy * k, .5 - .5 * gx * k])
    return write(os.path.join(OUT, name + '_n.webp'), img * 255, KB[name][1])

# ---------------------------------------------------------------- bedding that follows the partings visible in the photograph
def bed_curves(cost, rows, reach=26):
    """one minimum-cost, seamless left-to-right path near each row"""
    out = []
    for r in rows:
        ys = (np.arange(r - reach, r + reach + 1)) % N; c = cost[ys] + (np.abs(np.arange(-reach, reach + 1))[:, None] / reach) ** 3 * cost.std() * 2
        c = np.hstack([c, c, c]); D = c.copy(); K = c.shape[0]                 # three periods; the middle one is seamless
        for x in range(1, c.shape[1]):
            p = D[:, x - 1]; D[:, x] += np.minimum(p, np.minimum(np.r_[1e9, p[:-1]], np.r_[p[1:], 1e9]) + .15 * cost.std())
        path = np.zeros(c.shape[1], int); path[-1] = D[:, -1].argmin()
        for x in range(c.shape[1] - 2, -1, -1):
            j = path[x + 1]; lo, hi = max(j - 1, 0), min(j + 2, K); path[x] = lo + D[lo:hi, x].argmin()
        out.append((r - reach + path[N:2 * N]).astype(F))
    return out

def pick_rows(profile, gap, count):
    p = profile.copy(); rows = []
    for _ in range(count):
        r = int(p.argmin()); rows.append(r); d = np.abs((np.arange(N) - r + N // 2) % N - N // 2); p[d < gap] = 1e9
        if p.min() > 1e8: break
    return sorted(rows)

def bed_index(curves, soft=1.6):
    """weights[k] of bed k (between curve k and k+1, wrapping)"""
    n = len(curves); W = []
    for k in range(n):
        d = np.mod(YY - curves[k][None, :], N); t = np.mod(curves[(k + 1) % n] - curves[k], N)[None, :]
        w = np.where(d < t, np.minimum(d, t - d), -np.minimum(np.mod(-d, N), np.mod(d - t, N))); W.append(smooth(-soft, soft, w))
    W = np.stack(W); return W / W.sum(0)

# ---------------------------------------------------------------- the materials
def granite_strata():
    """continental crust: light, bedded; every bed is bounded by a parting that exists in the photograph"""
    p = plain('rock'); d = flat(p['L'], 45); d = np.where(d < -9, -9 + .35 * (d + 9), d)      # one very dark joint would show the repeat
    cost = blur(d, 1.5) + 3 * flat(p['h'], 45)
    cv = bed_curves(cost, pick_rows(blur(cost, 0, 3).mean(1) + 0, 56, 13)); W = bed_index(cv)
    pal = [(79, 2, 12), (71, 1, 6), (76, 5, 10), (65, 3, 13), (82, 1, 9), (70, 6, 11), (77, 2, 13), (62, 2, 8), (80, 3, 10), (73, 4, 14), (68, 1, 6), (78, 3, 12), (64, 6, 15)]
    col = [sum(W[k] * pal[k % len(pal)][c] for k in range(len(W))) for c in range(3)]
    lam = noise(3, 26, 110, 1.0, 9) * 1.6                                    # fine lamination inside the beds
    L = col[0] + 1.12 * d + lam; return dict(L=L, a=col[1] + .5 * flat(p['a'], 60) + .3 * lam, b=col[2] + .7 * flat(p['b'], 60) + .5 * lam, h=1.3 * np.tanh(flat(p['h'], 60) / 1.3), rough=.55 + .5 * p['r'], bump=.40)

def basement():
    """lower continental crust: folded gneiss, light and dark bands with granite grain"""
    p = quilted('rock', 192, 64, 5, lock=140); g = quilted('boulder', 80, 16, 6, 500)
    fold = 34 * noise(11, 1, 5, 1.5) + 11 * noise(12, 5, 14, 1.2) + 26 * np.sin(2 * np.pi * (XX / N * 3 + .10 * noise(13, 1, 3, 1)))
    side = 14 * noise(14, 2, 8, 1.4); q = moved(p, side, fold)
    r = np.random.default_rng(15); t = np.arange(N) / N; band = np.zeros(N)
    for k in range(9, 46): band += np.cos(2 * np.pi * (k * t + r.random())) * r.normal() / k ** .35
    band = np.interp(np.mod(YY + fold + 3 * noise(16, 20, 90, 1), N), np.arange(N + 1), np.r_[band, band[0]]).astype(F); band = np.tanh(unit(band) * 1.5)
    d = flat(q['L'], 50); gr = flat(g['L'], 12)
    L = 55.5 + 7.5 * band + .95 * d + .42 * gr
    return dict(L=L, a=3.2 + 3.2 * band + .4 * flat(q['a'], 50), b=5 + 4.2 * band + .5 * flat(q['b'], 50), h=q['h'] - blur(q['h'], 120) + .10 * unit(gr) + .15 * band, rough=.72 + .06 * band, bump=.36)

def basalt():
    """oceanic crust: dark; the cliff photograph is turned so its partings stand upright like a sheeted dike swarm"""
    p = plain('rock'); u = {k: np.rot90(v).copy() for k, v in p.items()}; g = plain('gravel')
    u = moved(u, 9 * noise(21, 1, 6, 1.6), 0 * XX); d = flat(u['L'], 40)
    cost = blur(d, 1.2) + 2 * flat(u['h'], 45); cv = bed_curves(np.rot90(cost, -1), pick_rows(blur(np.rot90(cost, -1), 0, 3).mean(1), 60, 12)); W = bed_index(cv)
    r = np.random.default_rng(22); v = r.uniform(-2.6, 2.6, len(W)); dike = np.rot90(sum(W[k] * v[k] for k in range(len(W))))
    L = 19 + dike + .55 * d + .22 * flat(g['L'], 30)
    return dict(L=L, a=-.4 + .15 * flat(u['a'], 40), b=-3.0 + .35 * flat(u['b'], 40), h=u['h'] - blur(u['h'], 120) + .25 * unit(flat(g['h'], 20)), rough=.62 + .2 * u['r'], bump=.40)

def peridotite():
    """lithospheric mantle: massive olive-grey rock, granular, with fractures"""
    p = quilted('ledge', 256, 128, 31, 2000); c = {k: np.rot90(v, 2).copy() for k, v in quilted('rock', 256, 128, 37, 300).items()}; g = quilted('boulder', 80, 16, 34, 500)
    p = moved(p, 26 * noise(32, 1, 6, 1.5), 26 * noise(33, 1, 6, 1.5)); c = moved(c, 30 * noise(38, 1, 6, 1.5), 60 * noise(39, 1, 5, 1.5))
    m = smooth(-.7, .7, noise(30, 2, 14, 1.2)); p = {k: flat(p[k], 60) * m + (.75 if k == 'L' else 1) * flat(c[k], 60) * (1 - m) for k in p}
    d, gr = flat(p['L'], 40), flat(g['L'], 10); pyx = smooth(1.3, 2.4, noise(35, 14, 70, .9))         # darker pyroxene patches
    L = 42 + 1.10 * d + .55 * gr - 5 * pyx + 1.6 * noise(36, 3, 20, 1.2)
    return dict(L=L, a=-3.2 + .12 * flat(p['a'], 40) + 1.5 * pyx, b=11.5 + .22 * flat(p['b'], 40) - 4 * pyx, h=p['h'] - blur(p['h'], 60) + .12 * unit(gr), rough=.74 - .1 * pyx, bump=.36)

def streamlines(src, vx, vy, length, step=2.2):
    """line-integral convolution: smears the photograph along the flow only"""
    acc, w = src.copy(), 1.0
    for sgn in (1, -1):
        x, y = np.zeros((N, N), F), np.zeros((N, N), F)
        for k in range(1, int(length / step)):
            ux, uy = warp(vx, x, y), warp(vy, x, y); x += sgn * step * ux; y += sgn * step * uy
            c = 1 - k * step / length; acc += c * warp(src, x, y); w += c
    return acc / w

def asthenosphere():
    """hot solid rock with a ductile fabric: photographed rock, folded and drawn out along slow flow lines; no glow"""
    p = quilted('ledge', 256, 128, 41, 3000)
    psi = YY + 30 * noise(42, 1, 4, 1.6) + 7 * noise(43, 4, 12, 1.4); gx = (np.roll(psi, -1, 1) - np.roll(psi, 1, 1)) / 2; gy = np.mod((np.roll(psi, -1, 0) - np.roll(psi, 1, 0)) / 2 + N / 4, N / 2) - N / 4
    m = np.hypot(gx, gy) + 1e-6; vx, vy = gy / m, -gx / m
    q = moved(p, 0 * XX, psi - YY); d, h = flat(q['L'], 36), flat(q['h'], 40)
    s, sh = streamlines(np.dstack([d, h]), vx, vy, 70).transpose(2, 0, 1)
    L = 30 + 2.6 * unit(s) + .62 * d + 1.2 * noise(44, 2, 9, 1.4)
    return dict(L=L, a=15 + 1.6 * unit(s) + .25 * flat(q['a'], 40), b=15.5 + 2.0 * unit(s) + .3 * flat(q['b'], 40), h=.55 * unit(sh) + .5 * unit(h), rough=.80, bump=.30)

def cliff():
    """exposed mountain rock"""
    p = quilted('rock', 192, 64, 51, 600, lock=200); q = quilted('ledge', 256, 128, 52, 500)
    m = smooth(-.4, .5, noise(53, 2, 14, 1.3)); d = flat(p['L'], 45) * (1 - .55 * m) + flat(q['L'], 45) * (.25 + .75 * m)
    L = 50 + 1.15 * d + 2.2 * noise(54, 3, 16, 1.2)
    return dict(L=L, a=2.2 + .5 * flat(p['a'], 60) + .20 * flat(q['a'], 45) * m, b=8.5 + .8 * flat(p['b'], 60) + .25 * flat(q['b'], 45) * m,
                h=flat(p['h'], 70) * (1 - .5 * m) + flat(q['h'], 70) * (.3 + .6 * m), rough=.85, bump=.50)

def scree():
    p = plain('gravel'); d = flat(p['L'], 60)
    return dict(L=53 + 1.55 * d, a=2.0 + .7 * flat(p['a'], 60), b=8.5 + .75 * flat(p['b'], 60), h=flat(p['h'], 60), rough=.92, bump=.48)

def soil_grass():
    """seen from high above: sod with darker shrubs; twigs and leaves of the close-up photograph are painted out with sod from elsewhere"""
    p = quilted('grass', 192, 64, 61, 500); s = {k: np.roll(v, (377, 211), (0, 1)) for k, v in p.items()}
    litter = lambda q: smooth(-1.5, 3.5, q['a'] + 11) * 1.0 + smooth(8, 18, flat(q['L'], 25))
    m = np.clip(blur(litter(p), 2.2) * 1.3, 0, 1); q = {k: p[k] * (1 - m) + s[k] * m for k in p}
    d = flat(q['L'], 40); d = np.tanh(d / 14) * 14
    # shrubs: ragged clumps whose outline follows the light and dark of the photographed sod
    grove = .8 * noise(63, 1, 7, 1.2) + .5 * noise(66, 6, 20, 1.0)
    bush = smooth(.55, 1.5, .8 * noise(62, 30, 130, .5) + .55 * grove - .75 * unit(blur(d, 1.5)) - .1); bush = np.clip(blur(bush, .8) * 1.1, 0, 1)
    L = 41 + .60 * d - 10 * bush + 1.8 * noise(64, 2, 14, 1.3)
    return dict(L=L, a=-5.5 - 1.8 * bush + .25 * flat(q['a'], 40), b=18.5 - 5 * bush + .3 * flat(q['b'], 40) + 1.6 * noise(65, 2, 12, 1.3), h=.4 * unit(d) + 1.6 * blur(bush, 1.6), rough=.95, bump=.34)

def dry_soil():
    p = quilted('cracked', 192, 64, 71, 600); d = flat(p['L'], 50); d = np.where(d < 0, np.tanh(d / 26) * 26, np.tanh(d / 15) * 15)
    return dict(L=66 + .62 * d, a=np.maximum(5.0 + .2 * flat(p['a'], 50), 2), b=18.5 + .28 * flat(p['b'], 50), h=blur(d, .8), rough=.95, bump=.30)

def sand():
    p = quilted('sand', 192, 64, 81, 500); d = flat(p['L'], 40)
    return dict(L=73 + .42 * d, a=4.0 + .3 * flat(p['a'], 40), b=19 + .35 * flat(p['b'], 40), h=.45 * unit(blur(d, 1)) + 1.0 * noise(82, 10, 60, 1.4, .6), rough=.96, bump=.18)

def seabed_mud():
    p = quilted('mud', 192, 64, 91, 900); d = flat(p['L'], 28)
    return dict(L=46 + .45 * d + 1.5 * noise(92, 3, 24, 1.2), a=.8 + .3 * flat(p['a'], 45), b=8.0 + .35 * flat(p['b'], 45), h=flat(p['h'], 60) + .12 * unit(blur(d, 1)), rough=.90, bump=.26)

def cells(seed, n):
    """periodic Voronoi: distance to the nearest border (pixels) and a random value per plate"""
    r = np.random.default_rng(seed); g = N / n; px = (np.arange(n)[None, :] + r.uniform(.05, .95, (n, n))) * g; py = (np.arange(n)[:, None] + r.uniform(.05, .95, (n, n))) * g; val = r.random((n, n))
    X, Y = XX + 13 * noise(seed + 1, 4, 40, 1.1), YY + 13 * noise(seed + 2, 4, 40, 1.1); cx, cy = np.floor(X / g).astype(int), np.floor(Y / g).astype(int)
    d1 = np.full((N, N), 1e9); d2 = d1.copy(); v = np.zeros((N, N)); 
    for j in range(-2, 3):
        for i in range(-2, 3):
            a, b = (cy + j) % n, (cx + i) % n; ex = np.mod(X - px[a, b] + N / 2, N) - N / 2; ey = np.mod(Y - py[a, b] + N / 2, N) - N / 2; d = np.hypot(ex, ey)
            c = d < d1; d2 = np.where(c, d1, np.minimum(d2, d)); v = np.where(c, val[a, b], v); d1 = np.where(c, d, d1)
    return ((d2 - d1) / 2).astype(F), v.astype(F)

def lava_crust():
    """cooled crust broken into plates; the third file marks where the inside still shows"""
    p = quilted('ledge', 256, 128, 101, 500); g = plain('gravel'); e1, v1 = cells(102, 7); e2, _ = cells(105, 19)
    open_ = smooth(-.5, 1.0, noise(108, 2, 7, 1.2)); fine = smooth(.2, 1.2, noise(109, 3, 9, 1.2))
    crack = np.maximum(np.exp(-(e1 / (2.2 + 5.5 * open_)) ** 1.5), .75 * fine * np.exp(-(e2 / 2.0) ** 1.5))
    d = flat(p['L'], 30) * .5 + flat(g['L'], 25) * .5
    L = 17 + .75 * d + 5 * (v1 - .5) - 9 * crack; glow = np.clip(crack * (.35 + .65 * open_) * (1 + .25 * unit(flat(p['L'], 12))), 0, 1)
    write(os.path.join(OUT, 'lava_crust_e.webp'), cv2.resize(glow, (512, 512), interpolation=cv2.INTER_AREA) * 255, KB['lava_crust_e'][0])
    return dict(L=np.maximum(L, 3), a=1.2 + 5 * crack + 1.5 * (v1 - .5), b=.8 + 3 * crack, h=.5 * flat(p['h'], 40) + .4 * unit(flat(g['h'], 25)) + 1.3 * np.minimum(e1, 16) / 16 + .5 * np.minimum(e2, 8) / 8 * fine, rough=.70 + .15 * v1, bump=.50)

def snow_normal():
    """wind-packed snow: soft drifts, low sastrugi drawn out along x, and the grain of the photographed sand"""
    p = quilted('mud', 192, 64, 111, 900); g = blur(flat(p['h'], 14), 1.4)
    s = warp(noise(112, 4, 80, 1.7, 3.0), 0 * XX, 10 * noise(113, 2, 7, 1.6))                       # long, low ridges combed by the wind
    h = 4.0 * noise(115, 2, 9, 2.0) + 1.25 * np.where(s > 0, s, .55 * s) + .28 * g
    save_normal('snow', h, .55 + .05 * unit(flat(p['h'], 14)).clip(-2, 2), .13)

if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for f in (granite_strata, basement, basalt, peridotite, asthenosphere, cliff, scree, soil_grass, dry_soil, sand, seabed_mud, lava_crust):
        if ONLY and f.__name__ not in ONLY: continue
        m = f(); L = m['L'] - 0; q = save(f.__name__, L, m['a'] + 0 * L, m['b'] + 0 * L, m['h'], m['rough'], m['bump'])
        print(f"{f.__name__:15s} L* mean {L.mean():5.1f} sd {L.std():4.1f}  WebP quality colour {q[0]}, normal {q[1]}", flush=True)
    if not ONLY or 'snow' in ONLY: snow_normal()
