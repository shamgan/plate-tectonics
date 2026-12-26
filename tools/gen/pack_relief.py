#!/usr/bin/env python3
"""Turns the simulation output into assets/gen: <name>_h.bin (12-bit heights, lossless coder), <name>_m.webp (flow, sky view,
sediment) and <name>.json (what the decoder needs). Usage: pack_relief.py <work dir with relief_encode and *.f32> <out dir> <name>"""
import json, os, subprocess, sys
import numpy as np
from webp import write
W0, H0, N, BITS = 2048, 1024, 1024, 12
EDGE_FADE = ('range', 'arc')                   # these two stand alone on a plate: height and slope go to zero at both x edges
work, out, name = sys.argv[1:4]
BITS = 11 if name in ('rift', 'pillow') else BITS   # young sea floor is rough everywhere: the finest step would be lost in it, and the files stay smaller
load = lambda k: np.fromfile(os.path.join(work, f'{name}.{k}.f32'), np.float32).reshape(H0, W0)
half = lambda a: (a[:, ::2] + a[:, 1::2]) / 2  # simulated on square cells, stored 1024 x 1024

h = half(load('h'))
if name in EDGE_FADE:
    x = (np.arange(N) + .5) / N * 7; t = np.clip(np.minimum(x, 7 - x) / .45, 0, 1); h = np.maximum(h, 0) * (t * t * (3 - 2 * t))
lo, hi = float(h.min()), float(h.max()); level = (1 << BITS) - 1
q = np.round((h - lo) / (hi - lo) * level).astype(np.int64)

# predictor: least-squares weights of seven neighbours already decoded, in 1/256
P = np.pad(q, ((2, 0), (2, 2)), mode='edge').astype(float); g = lambda dy, dx: P[2 + dy:2 + dy + N, 2 + dx:2 + dx + N]
west = g(0, -1); D = np.stack([g(*o) - west for o in ((-1, 0), (-1, -1), (-1, 1), (0, -2), (-2, 0), (-2, 1), (-1, 2))], -1)
c = np.round(np.linalg.lstsq(D[::5, ::3].reshape(-1, 7), (q - west)[::5, ::3].ravel(), rcond=None)[0] * 256).astype(int)
raw = os.path.join(work, name + '.u16'); q.astype('<u2').tofile(raw)
subprocess.check_call([os.path.join(work, 'relief_encode'), raw, str(N), str(N), *map(str, c), os.path.join(out, name + '_h.bin')])

area = load('a'); area = np.maximum(area[:, ::2], area[:, 1::2])
flow = np.clip(np.log10(area / 2e-4) / 4.7, 0, 1); sky = half(load('o')); sed = half(load('s')); sed = sed / (sed + .01)
write(os.path.join(out, name + '_m.webp'), np.dstack([sed, sky, flow]) * 255, quality=52, soften=0)
json.dump(dict(name=name, width=N, height=N, bits=BITS, coef=c.tolist(), sizeX=7, sizeZ=3.5, periodicX=name not in EDGE_FADE,
               heightUnits=round(hi - lo, 4), baseLevel=round(-lo / (hi - lo), 4), mean=round(float((h.mean() - lo) / (hi - lo)), 4)),
          open(os.path.join(out, name + '.json'), 'w'))
print(f'{name}: {hi - lo:.3f} units high, {os.path.getsize(os.path.join(out, name + "_h.bin")) // 1000} + {os.path.getsize(os.path.join(out, name + "_m.webp")) // 1000} kB')
