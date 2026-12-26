#!/usr/bin/env python3
"""Contact sheets from the files that ship. shots/materials.jpg: every tile repeated 2 x 2 (seams would show) and every relief map
hill-shaded; shots/relief_<name>.jpg: hillshade at full size; shots/relief_views.jpg: the same maps seen at an angle.
Usage: sheet.py <gen dir> <work dir with preview> <shots dir>"""
import json, os, subprocess, sys
import cv2
import numpy as np
GEN, WORK, SHOTS = sys.argv[1:4]; HERE = os.path.dirname(os.path.abspath(__file__))
RELIEF = ['range', 'arc', 'hills', 'abyssal', 'desert', 'plateau', 'rift']
STYLE = dict(range=(0, 1.15), arc=(3, 1.5), hills=(3, 1.5), abyssal=(2, 1.1), rift=(2, 1.0), desert=(1, 1.0), plateau=(0, 1.2))     # preview palette, height factor
TILES = ['granite_strata', 'basement', 'basalt', 'peridotite', 'asthenosphere', 'cliff', 'scree', 'soil_grass', 'dry_soil', 'sand', 'seabed_mud', 'lava_crust']
rd = lambda n: cv2.imread(os.path.join(GEN, n + '.webp'))

def label(img, text):
    bar = np.full((30, img.shape[1], 3), 24, np.uint8); cv2.putText(bar, text, (8, 21), cv2.FONT_HERSHEY_SIMPLEX, .55, (235, 235, 235), 1, cv2.LINE_AA); return np.vstack([bar, img])

def lit(c, n, z=1.0):
    n = n.astype(np.float32) / 127.5 - 1; x, y = n[..., 2] * z, n[..., 1] * z; w = np.sqrt(np.clip(1 - x * x - y * y, 0, 1))
    s = np.clip(-.45 * x + .50 * y + .74 * w, 0, 2) / .74; return np.clip(((c / 255.) ** 2.2 * s[..., None]) ** (1 / 2.2) * 255, 0, 255)

def twice(img, size=512):                              # the seam runs through the middle of the picture
    img = np.tile(img, (2, 2, 1)); return cv2.resize(img.astype(np.float32), (size, size), interpolation=cv2.INTER_AREA).clip(0, 255).astype(np.uint8)

def hillshade(h, az=315, el=38):
    """h in world units on a 2048 x 1024 grid; sun + cast shadows + a little sky light"""
    H, W = h.shape; dx = 7 / W; p = np.pad(h, 1, mode='wrap'); gx = (p[1:-1, 2:] - p[1:-1, :-2]) / (2 * dx); gy = (p[2:, 1:-1] - p[:-2, 1:-1]) / (2 * dx)
    a, e = np.radians(az), np.radians(el); sx, sy, sz = np.sin(a) * np.cos(e), -np.cos(a) * np.cos(e), np.sin(e); k = 1 / np.sqrt(1 + gx * gx + gy * gy)
    d = np.clip((-gx * sx - gy * sy + sz) * k, 0, 1); yy, xx = np.mgrid[0:H, 0:W].astype(np.float32); sh = np.ones_like(h); t = 1.5; q = np.vstack([h, h[:1]]).astype(np.float32)
    while t < 260:
        v = cv2.remap(q, np.clip(xx + np.float32(np.sin(a) * t), 0, W - 1), np.mod(yy - np.float32(np.cos(a) * t), H), cv2.INTER_LINEAR)
        sh = np.minimum(sh, np.clip(1 - (v - h - np.tan(e) * t * dx) / (.002 + .06 * t * dx), 0, 1)); t *= 1.12
    return np.clip((.92 * d * sh + .22 * k) * 255, 0, 255).astype(np.uint8)

rows, tiles, views = [], [], []
for n in TILES:
    c = rd(n + '_c'); L = cv2.cvtColor((c / 255).astype(np.float32), cv2.COLOR_BGR2Lab)[..., 0].mean(); tiles.append(label(twice(lit(c, rd(n + '_n'))), f'{n}   L*={L:.0f}'))
glow = np.dstack([rd('lava_crust_e')[..., 0] * k for k in (.10, .42, 1.0)])
tiles.append(label(twice(np.clip(lit(cv2.resize(rd('lava_crust_c'), (512, 512)), cv2.resize(rd('lava_crust_n'), (512, 512))) + glow, 0, 255)), 'lava_crust with emissive mask'))
tiles.append(label(twice(lit(np.full((1024, 1024, 3), (238, 232, 226), np.uint8), rd('snow_n'), 1.6)), 'snow detail normal (x 1.6)'))
tiles.append(label(twice(lit(np.full((512, 512, 3), (120, 92, 40), np.uint8), rd('water_normals'), 1.6)), 'water_normals (x 1.6)'))
s = rd('smoke').astype(np.float32); den = np.clip(s[..., 2] - .45 * (255 - s[..., 1]) - .15 * s[..., 0], 0, 255); tiles.append(label(twice(np.repeat(den[..., None], 3, 2)), 'smoke  R - .45 (1-G) - .15 B'))
for k in range(0, 16, 4): rows.append(np.hstack(tiles[k:k + 4]))
shades = []
for n in RELIEF:
    m = json.load(open(os.path.join(GEN, n + '.json'))); f = os.path.join(WORK, n + '.dec'); subprocess.check_call(['node', os.path.join(HERE, 'decode.mjs'), GEN, n, f])
    style, k = STYLE[n]; h = np.fromfile(f, np.float32).reshape(1024, 1024); p = cv2.copyMakeBorder(h, 0, 0, 2, 2, cv2.BORDER_WRAP if m['periodicX'] else cv2.BORDER_REPLICATE)
    big = cv2.resize(p, (2056, 1024), interpolation=cv2.INTER_LINEAR)[:, 4:-4] * m['heightUnits'] * k; img = hillshade(big); cv2.imwrite(os.path.join(SHOTS, f'relief_{n}.jpg'), img, [cv2.IMWRITE_JPEG_QUALITY, 92])
    shades.append(label(cv2.cvtColor(cv2.resize(img, (1024, 512), interpolation=cv2.INTER_AREA), cv2.COLOR_GRAY2BGR), f'{n}   7 x 3.5 units, {m["heightUnits"]:.2f} units high (shown x {k})'))
    ppm = os.path.join(WORK, n + '.ppm'); subprocess.check_call([os.path.join(WORK, 'preview'), f, '1024', '1024', str(m['heightUnits'] * k), str(int(m['periodicX'])), str(style), ppm, '1024', '512', '1.2', '1.5', '4.9', '3.5', '0.05', '1.9', '38'])
    views.append(label(cv2.imread(ppm), n))
for k in range(0, 6, 2): rows.append(np.hstack(shades[k:k + 2]))
cv2.imwrite(os.path.join(SHOTS, 'materials.jpg'), np.vstack(rows), [cv2.IMWRITE_JPEG_QUALITY, 88])
cv2.imwrite(os.path.join(SHOTS, 'relief_views.jpg'), np.vstack([np.hstack(views[k:k + 2]) for k in range(0, 6, 2)]), [cv2.IMWRITE_JPEG_QUALITY, 90])
