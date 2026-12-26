#!/usr/bin/env python3
"""Procedural tiles: water_normals.webp (wind sea from a wave spectrum) and smoke.webp (billow density). Usage: fields.py <out dir>"""
import os, sys
import cv2
import numpy as np
from webp import write
N = 512; OUT = sys.argv[1]
f = np.fft.fftfreq(N) * N; KX, KY = np.meshgrid(f, f); K = np.hypot(KX, KY); K[0, 0] = 1

def water():
    """one frame of a Gaussian sea: k^-4.9 energy, spread around the wind direction (+x), short chop in all directions.
    R, G = normal x, y (+y up), B = wave height"""
    r = np.random.default_rng(7); th = np.arctan2(KY, KX)
    E = np.exp(-(9 / K) ** 2) * K ** -4.9 * (np.abs(np.cos(th * .5)) ** 9 + .06) * np.exp(-(K / 120) ** 2)
    H = np.sqrt(E) * (r.normal(size=K.shape) + 1j * r.normal(size=K.shape)); H[0, 0] = 0
    w = lambda S: np.fft.ifft2(S).real
    h = w(H); u = 2 * np.pi / N; s = .16 / np.sqrt((w(1j * KX * u * H) ** 2 + w(1j * KY * u * H) ** 2).mean())
    # choppy crests: shift the surface horizontally toward the crests (Tessendorf), then read the slopes from the displaced surface
    dx, dy = w(-1j * KX / K * H) * s, w(-1j * KY / K * H) * s; Y, X = np.mgrid[0:N, 0:N]
    pad = lambda a: np.pad(a, 16, mode='wrap').astype(np.float32)
    h2 = cv2.remap(pad(h * s), (X + 16 - 1.5 * dx).astype(np.float32), (Y + 16 - 1.5 * dy).astype(np.float32), cv2.INTER_CUBIC)
    gx = (np.roll(h2, -1, 1) - np.roll(h2, 1, 1)) / 2; gy = (np.roll(h2, -1, 0) - np.roll(h2, 1, 0)) / 2; k = 1 / np.sqrt(1 + gx * gx + gy * gy)
    img = np.dstack([.5 + h2 / (6 * h2.std()), .5 + .5 * gy * k, .5 - .5 * gx * k])
    return img

def noise(seed, lo, hi, beta):
    r = np.random.default_rng(seed); n = np.fft.ifft2(np.where((K >= lo) & (K <= hi), K ** -beta, 0) * (r.normal(size=K.shape) + 1j * r.normal(size=K.shape))).real; return (n / n.std()).astype(np.float32)

def worley(seed, n, X, Y):
    """distance to the nearest of n x n jittered points, periodic; rounded bumps when inverted"""
    r = np.random.default_rng(seed); g = N / n; j = r.uniform(0, 1, (2, n, n)); cx, cy = np.floor(X / g).astype(int), np.floor(Y / g).astype(int); d = np.full((N, N), 1e9)
    for a in range(-1, 2):
        for b in range(-1, 2):
            yy, xx = (cy + a) % n, (cx + b) % n; d = np.minimum(d, np.hypot(X - (cx + b + j[0, yy, xx]) * g, Y - (cy + a + j[1, yy, xx]) * g))
    return np.clip(1 - (d / g) ** 2 * 1.1, 0, 1)

def smoke():
    """R = large billows, G = cauliflower detail to erode them with, B = thin torn wisps"""
    Y, X = np.mgrid[0:N, 0:N].astype(np.float32); wx, wy = noise(1, 2, 12, 1.8), noise(2, 2, 12, 1.8)
    P, Q = X + 4.5 * wx + 2 * noise(21, 10, 40, 1.2), Y + 4.5 * wy + 2 * noise(22, 10, 40, 1.2)
    R = .50 * worley(3, 5, P, Q) + .30 * worley(4, 11, P, Q) + .16 * worley(5, 23, P, Q) + .08 * worley(6, 47, P, Q) + .06 * noise(7, 1, 8, 1.6)
    G = .50 * worley(8, 14, P, Q) + .30 * worley(9, 29, P, Q) + .20 * worley(10, 59, P, Q)
    psi = noise(11, 2, 14, 1.9); sx, sy = (np.roll(psi, -1, 0) - np.roll(psi, 1, 0)) * 60, -(np.roll(psi, -1, 1) - np.roll(psi, 1, 1)) * 60      # curl of a stream function
    B = noise(12, 4, 120, 1.3); pad = lambda a: np.pad(a, 32, mode='wrap').astype(np.float32)
    for _ in range(6): B = cv2.remap(pad(B), (X + 32 + np.clip(sx, -8, 8)).astype(np.float32), (Y + 32 + np.clip(sy, -8, 8)).astype(np.float32), cv2.INTER_CUBIC)
    s = lambda a: np.clip((a - np.percentile(a, .5)) / (np.percentile(a, 99.5) - np.percentile(a, .5)), 0, 1)
    return np.dstack([s(B), s(G), s(R)])

for name, img, q in (('water_normals', water(), 88), ('smoke', smoke(), 74)):
    write(os.path.join(OUT, name + '.webp'), np.clip(img, 0, 1) * 255, quality=q, soften=0)
