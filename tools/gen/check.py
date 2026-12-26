#!/usr/bin/env python3
"""Measures everything in assets/gen and prints one JSON object; test/gen.test.mjs judges it. Usage: check.py <gen dir> <tmp dir>"""
import glob, json, os, subprocess, sys
import cv2
import numpy as np
GEN, TMP = sys.argv[1:3]; HERE = os.path.dirname(os.path.abspath(__file__)); R = dict(tiles={}, relief={}); os.environ.pop('VERBOSE', None)
R['bytes'] = sum(os.path.getsize(f) for f in glob.glob(os.path.join(GEN, '*')))

def seam(a):
    """for columns (x) and rows (y): mean jump across the tile border; inside: mean jump between neighbours, its 99th percentile over
    all lines, and the mean jump between pixels two apart (WebP stores colour at every second pixel, so that is its real resolution)"""
    a = a.astype(np.float32); a = a[..., None] if a.ndim == 2 else a; out = {}
    for k, ax in (('x', 1), ('y', 0)):
        d = np.abs(np.roll(a, -1, ax) - a).mean(2); line = d.mean(1 - ax); out[k] = [float(line[-1]), float(line[:-1].mean()), float(np.percentile(line[:-1], 99)), float(np.abs(np.roll(a, -2, ax) - a).mean())]
    return out

for f in sorted(glob.glob(os.path.join(GEN, '*.webp'))):
    n = os.path.basename(f)[:-5]
    if n.endswith('_m'): continue
    i = cv2.imread(f, cv2.IMREAD_UNCHANGED); t = dict(shape=list(i.shape), kb=os.path.getsize(f) // 1000, seam=seam(i))
    if n.endswith('_c'):
        L = cv2.cvtColor((i / 255).astype(np.float32), cv2.COLOR_BGR2Lab); t['lab'] = [float(v) for v in L.mean((0, 1))]
        b = cv2.resize(L[..., 0], (8, 8), interpolation=cv2.INTER_AREA); t['uneven'] = float(b.std())                 # light differences between large areas
    if n.endswith('_n') or n == 'water_normals':
        v = i.astype(np.float32) / 127.5 - 1; x, y = v[..., 2], v[..., 1]; t['meanNormal'] = [float(x.mean()), float(y.mean())]; t['overlong'] = float((x * x + y * y > 1).mean())
    R['tiles'][n] = t

for f in sorted(glob.glob(os.path.join(GEN, '*.json'))):
    m = json.load(open(f)); n = m['name']; TOP = (1 << m['bits']) - 1; o = os.path.join(TMP, n)
    subprocess.check_call(['node', os.path.join(HERE, 'decode.mjs'), GEN, n, o + '.f32']); subprocess.check_call(['node', os.path.join(HERE, 'decode.mjs'), GEN, n, o + '.u16', 'levels'])
    h = np.fromfile(o + '.f32', np.float32).reshape(1024, 1024); q = np.fromfile(o + '.u16', np.uint16).reshape(1024, 1024); aux = cv2.imread(os.path.join(GEN, n + '_m.webp'))
    s = seam(h * TOP); r = dict(meta=m, min=float(h.min()), max=float(h.max()), levels=int(len(np.unique(q))), seamZ=s['y'], seamX=s['x'], edgeX=float(max(h[:, 0].max(), h[:, -1].max())),
                             smoothing=float(np.abs(h * TOP - q).max()), aux=list(aux.shape), auxSeam=seam(aux)['y'], auxRange=[[int(c.min()), int(c.max())] for c in np.moveaxis(aux, 2, 0)])
    # drainage: water must be able to leave. Share of cells lower than all eight neighbours by more than one level (closed pits)
    p = np.stack([np.roll(h, (a, b), (0, 1)) for a in (-1, 0, 1) for b in (-1, 0, 1) if a or b]); r['pits'] = float((h < p.min(0) - 1 / TOP).mean())
    # branching: junctions where two rivers of similar size meet, per river cell; ridge/noise terrains have no such tree
    flow = aux[..., 2].astype(np.float32) / 255; river = (flow > .30).astype(np.uint8); r['river'] = float(river.mean())
    k, lab = cv2.connectedComponents(1 - river, connectivity=4); r['interfluves'] = int(k)
    dx, dz = m['sizeX'] / 1024, m['sizeZ'] / 1024; gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / (2 * dx) * m['heightUnits']; gz = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / (2 * dz) * m['heightUnits']
    sl = np.degrees(np.arctan(np.hypot(gx, gz)))[:, 2:-2]; r['slope'] = [float(np.percentile(sl, v)) for v in (50, 90, 99)]
    R['relief'][n] = r

# colour-blind check of the rocks that touch each other in the section (Machado et al. 2009, full deutan / protan / tritan loss)
CVD = dict(normal=np.eye(3), deutan=[[.367322, .860646, -.227968], [.280085, .672501, .047413], [-.011820, .042940, .968881]],
           protan=[[.152286, 1.052583, -.204868], [.114503, .786281, .099216], [-.003882, -.048116, 1.051998]], tritan=[[1.255528, -.076749, -.178779], [-.078411, .930809, .147602], [.004733, .691367, .303900]])
def mean_lab(n, M):
    c = (cv2.imread(os.path.join(GEN, n + '_c.webp'))[..., ::-1] / 255.); lin = np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4).mean((0, 1)); v = np.clip(np.asarray(M) @ lin, 0, 1)
    s = np.where(v <= .0031308, v * 12.92, 1.055 * v ** (1 / 2.4) - .055); return cv2.cvtColor(s[None, None, ::-1].astype(np.float32), cv2.COLOR_BGR2Lab)[0, 0]
rocks = ['basalt', 'asthenosphere', 'peridotite', 'basement', 'granite_strata']
R['ladder'] = {k: [float(mean_lab(n, M)[0]) for n in rocks] for k, M in CVD.items()}; R['rocks'] = rocks
print(json.dumps(R))
