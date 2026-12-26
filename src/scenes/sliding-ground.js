// The land of the sliding scene: a dry rift valley between two mountain fronts, with a wadi, a road and a row of palms across the fault.
// Everything is laid out once, in the coordinates the rock had at the start. Nothing here depends on time: src/kin/strikeslip.js moves it.
import { clamp, lerp, makeRng, smooth } from '../kin/util.js';

export const BLOCK = { xMin: -4, xMax: 4, D: 4.2, yBottom: -2.15 };
export const ROAD = { z: -1.02, half: 0.048 };
export const PALMS = { z: -1.66, from: -2.0, to: 2.2, step: 0.262 };
/** Middle line and half width of the dry stream bed. It leaves the eastern hills, crosses the fault and turns along the foot of the western hills. */
export const wadiZ = (x) => -2.62 + 0.075 * Math.sin(x * 2.1 + 0.6) + 0.035 * Math.sin(x * 5.3 + 1.0) - 1.75 * Math.pow(smooth(-0.9, -2.5, x), 1.5);
export const wadiHalf = (x) => 0.108 + 0.034 * Math.sin(x * 1.7 + 2.0) + 0.020 * Math.sin(x * 6.1);

const SIZE = 7, Z0 = 3.2, ZLEN = 4.2, AMP = 0.50;                          // the relief map 'desert' covers 7 units; its two mountain fronts are moved to the edges of the block
const uLeft = (x) => 0.345 + (x + 2.35) / SIZE, uRight = (x) => 0.925 + (x - 2.6) / SIZE, vOf = (z) => (Z0 - z) / ZLEN;

/** Smooth value noise, tile free, for the small forms the map does not have. */
function makeNoise(seed) {
  const h = (i, j) => { let n = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ seed; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const one = (x, y) => { const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v); return lerp(lerp(h(i, j), h(i + 1, j), a), lerp(h(i, j + 1), h(i + 1, j + 1), a), b); };
  return (x, y, oct = 3) => { let s = 0, w = 0.5, t = 0; for (let k = 0; k < oct; k++) { s += w * one(x, y); t += w; x = x * 2.03 + 17.1; y = y * 2.03 + 9.7; w *= 0.5; } return s / t; };
}

/**
 * relief = { sample(u, v), flow(u, v) } from the map 'desert'. Returns heights and masks on a grid of (nx + 1) x (nz + 1) nodes; column = x, row = -z.
 *   h: height; flow: drainage 0..1; soft: loose ground 0..1 (0 = bare rock); marl: pale badland rock 0..1; wadi: 1 in the stream bed
 */
export function bakeGround(relief, nx, nz) {
  const W = nx + 1, H = nz + 1, n = W * H, h = new Float32Array(n), flow = new Float32Array(n), soft = new Float32Array(n), marl = new Float32Array(n), wadi = new Float32Array(n);
  const noise = makeNoise(5), dx = (BLOCK.xMax - BLOCK.xMin) / nx, dz = BLOCK.D / nz;
  const raw = (x, z, out) => {
    const v = vOf(z), k = smooth(-0.85, 0.05, x), warp = 0;
    const a = k < 1 ? relief.sample(uLeft(x) + warp, v) : 0, b = k > 0 ? relief.sample(uRight(x), v) : 0;
    // the hills step back from the road, which uses a side valley, and are lower at the very front, so that they do not hide the plain
    const pass = lerp(0.10, 1, smooth(0.10, 0.62, Math.abs(z - ROAD.z))) * (x > 0 ? lerp(0.12, 1, smooth(0.08, 0.34, Math.abs(z - wadiZ(x)))) : 1), front = lerp(0.62, 1, smooth(0.0, -1.9, z));
    const hill = (1 - k) * smooth(0.03, 0.10, a) * a + k * smooth(0.03, 0.10, b) * b, plain = (1 - k) * Math.min(a, 0.05) + k * Math.min(b, 0.05);
    out[0] = AMP * (plain * 0.9 + hill * pass * front) ; out[1] = lerp(relief.flow(uLeft(x), v), relief.flow(uRight(x), v), k); out[2] = hill * pass * front;
    return out;
  };
  const o = [0, 0, 0], roadH = new Float32Array(W);
  for (let i = 0; i < W; i++) { const x = BLOCK.xMin + i * dx; let s = 0, w = 0; for (let q = -14; q <= 14; q++) { const g = Math.exp(-q * q / 70); s += g * raw(clamp(x + q * 0.03, BLOCK.xMin, BLOCK.xMax), ROAD.z, o)[0]; w += g; } roadH[i] = s / w + 0.006; }
  // floor of the stream bed: the smoothed ground along its middle line, never rising downstream (the water came from the right)
  const bedH = new Float32Array(W); let low = 9;
  for (let i = W - 1; i >= 0; i--) { const x = BLOCK.xMin + i * dx; let s = 0, w = 0; for (let q = -8; q <= 8; q++) { const xq = clamp(x + q * 0.03, BLOCK.xMin, BLOCK.xMax); s += raw(xq, clamp(wadiZ(xq), -BLOCK.D, 0), o)[0]; w++; } low = Math.min(low, s / w - 0.030 + 0.0022 * Math.max(x + 1.5, 0)); bedH[i] = low; }
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = BLOCK.xMin + i * dx, z = -j * dz, c = j * W + i, ax = Math.abs(x); raw(x, z, o);
    let y = o[0]; const hill = o[2], loose = 1 - smooth(0.02, 0.09, hill);
    // gravel plain: low bars and rills that run from the hills to the valley axis
    const warp = noise(x * 1.3 + 40, z * 1.3, 2) * 1.6;
    const bars = noise(x * 1.7 + 3, z * 9 + warp * 2.0, 4) - 0.5; y += loose * (0.012 * bars + 0.008 * (noise(x * 14, z * 14, 3) - 0.5));
    // old fault trace: a low swell and shallow sags on the line, as at the Arava fault
    const line = Math.exp(-Math.pow(ax / 0.055, 2)), wide = Math.exp(-Math.pow(ax / 0.20, 2)), along = noise(7.7, z * 3.1, 2) - 0.45;
    y += loose * (0.018 * along * line + 0.010 * along * wide);
    // stream bed: flat floor with gravel bars, steep low banks
    const wz = wadiZ(x), wh = Math.max(wadiHalf(x), 0.035), slopeW = Math.abs((wadiZ(x + 0.01) - wadiZ(x - 0.01)) / 0.02), d = Math.abs(z - wz) / Math.sqrt(1 + slopeW * slopeW) + (noise(x * 9, z * 9, 3) - 0.5) * 0.035;
    const bed = 1 - smooth(wh - 0.018, wh + 0.030, d);
    if (bed > 0) { const floor = Math.min(y, bedH[i]) + 0.016 * (noise(x * 6 + 11, z * 21, 3) - 0.35); y = lerp(y, floor, bed); }
    // road bed on a low bank
    const dr = Math.abs(z - ROAD.z), onRoad = 1 - smooth(ROAD.half + 0.012, ROAD.half + 0.075, dr); if (onRoad > 0) y = lerp(y, roadH[i], onRoad);
    h[c] = y; flow[c] = o[1]; soft[c] = loose; wadi[c] = bed * loose;
    const b1 = Math.hypot((x + 1.68) / 0.55, (((vOf(z) % 1) + 1) % 1 - 0.36) / 0.2), b2 = Math.hypot((x - 1.65) / 0.62, (((vOf(z) % 1) + 1) % 1 - 0.71) / 0.2); marl[c] = 1 - smooth(0.75, 1.15, Math.min(b1, b2));
  }
  return { nx, nz, W, H, dx, dz, h, flow, soft, marl, wadi };
}

/** Height of the undisturbed ground at (x, z), between the grid nodes. */
export function groundAt(g, x, z) {
  const u = clamp((x - BLOCK.xMin) / g.dx, 0, g.nx - 1e-4), v = clamp(-z / g.dz, 0, g.nz - 1e-4), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, o = j * g.W + i, h = g.h;
  return (h[o] * (1 - a) + h[o + 1] * a) * (1 - b) + (h[o + g.W] * (1 - a) + h[o + g.W + 1] * a) * b;
}

/** Sunlight and open sky for every node: shadows by a sweep away from the sun, ambient occlusion by looking for the horizon. Rock does not move enough to change them. */
export function bakeLight(g, sun) {
  const { W, H, dx, dz, h } = g, n = W * H, vis = new Float32Array(n), ao = new Float32Array(n), ridge = new Float32Array(n), top = new Float32Array(n);
  // shadow line: carried from node to node along the sun's direction
  const len = Math.hypot(sun[0], sun[2]), sx = sun[0] / len, sz = sun[2] / len, fall = sun[1] / len, alongX = Math.abs(sx) / dx >= Math.abs(sz) / dz;
  const di = alongX ? Math.sign(sx) : (sx / dx) / (Math.abs(sz) / dz), dj = alongX ? (-sz / dz) / (Math.abs(sx) / dx) : -Math.sign(sz), step = Math.hypot(di * dx, dj * dz);
  const at = (f, i, j) => { const a = Math.floor(i), b = Math.floor(j), u = i - a, v = j - b; if (a < 0 || b < 0 || a + (u > 0) >= W || b + (v > 0) >= H) return -9; const o = b * W + a, r = u > 0 ? 1 : 0, s = v > 0 ? W : 0; return (f[o] * (1 - u) + f[o + r] * u) * (1 - v) + (f[o + s] * (1 - u) + f[o + r + s] * u) * v; };
  const run = (i, j) => { const o = j * W + i, a = at(top, i + di, j + dj), s = a < -8 ? h[o] : a - step * fall; top[o] = Math.max(h[o], s); vis[o] = 1 - smooth(-0.002, 0.016, s - h[o]); };
  if (alongX) for (let q = 0; q < W; q++) { const i = di > 0 ? W - 1 - q : q; for (let j = 0; j < H; j++) run(i, j); }
  else for (let q = 0; q < H; q++) { const j = dj > 0 ? H - 1 - q : q; for (let i = 0; i < W; i++) run(i, j); }
  const DIR = 8, RAD = [0.016, 0.04, 0.10, 0.25];
  const steps = []; for (let k = 0; k < DIR; k++) for (const r of RAD) { const a = (k + 0.5) / DIR * 6.2831853; steps.push([Math.round(Math.cos(a) * r / dx), Math.round(Math.sin(a) * r / dz), 1 / r, k]); }
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const o = j * W + i, y = h[o]; let sum = 0, best = 0, mean = 0;
    for (let q = 0; q < steps.length; q++) {
      const s = steps[q], a = Math.min(Math.max(i + s[0], 0), W - 1), b = Math.min(Math.max(j + s[1], 0), H - 1), d = h[b * W + a] - y;
      if (d * s[2] > best) best = d * s[2]; if (q % RAD.length === 1) mean += d; if (q % RAD.length === RAD.length - 1) { sum += 1 / (1 + best * best); best = 0; }
    }
    ao[o] = sum / DIR; ridge[o] = clamp(0.5 - (mean / DIR) * 16, 0, 1);
  }
  return { vis, ao, ridge };
}

/** Places of palms, acacias, bushes and boulders. h0 is the ground under them. */
export function plantAll(g, quality) {
  const rng = makeRng(23), palms = [], shoots = [], acacias = [], rocks = [], shrubs = [], put = (list, x, z, size, more = {}) => list.push({ x, z, h: groundAt(g, x, z), size, turn: rng() * 6.283, seed: rng(), ...more });
  const maskAt = (f, x, z) => f[clamp(Math.round(-z / g.dz), 0, g.nz) * g.W + clamp(Math.round((x - BLOCK.xMin) / g.dx), 0, g.nx)];
  for (let x = PALMS.from, k = 0; x < PALMS.to; x += PALMS.step * (0.70 + 0.48 * rng()), k++) {              // planted in one line long ago: uneven distances and heights, a few trees missing, shoots at the foot of some
    const px = Math.abs(x) < 0.06 ? 0.09 : x, z = PALMS.z + (rng() - 0.5) * 0.02, size = 0.158 * lerp(0.76, 1.25, rng()), gone = Math.abs(x) > 0.9 && k % 6 === 2; if (gone) { put(shoots, px, z, 0.055 + 0.03 * rng()); continue; }
    put(palms, px, z, size, { lean: (rng() - 0.5) * 0.16, kind: Math.floor(rng() * 3) });
    if (rng() < 0.45) for (let j = 0, m = 1 + Math.floor(rng() * 2); j < m; j++) { const a = rng() * 6.283; put(shoots, px + Math.cos(a) * 0.028, z + Math.sin(a) * 0.022, 0.045 + 0.035 * rng()); }
  }
  const clear = (x, z) => Math.abs(z - ROAD.z) > 0.10 && Math.abs(z - PALMS.z) > 0.16 && maskAt(g.soft, x, z) > 0.85;
  for (let k = 0; k < 900 && acacias.length < (quality === 'low' ? 26 : 38); k++) {                      // acacias stand along the stream bed, a few on the plain
    const x = lerp(-3.4, 3.6, rng()), side = rng() < 0.5 ? -1 : 1, near = rng() < 0.78, z = near ? wadiZ(x) + side * (wadiHalf(x) + 0.015 + 0.13 * rng()) : lerp(-4.0, -0.1, rng());
    if (z > -0.08 || z < -4.1 || !clear(x, z) || acacias.some((q) => Math.hypot(q.x - x, q.z - z) < 0.15)) continue; put(acacias, x, z, lerp(0.045, 0.085, rng() * (near ? 1 : 0.6)));
  }
  for (let k = 0; k < 4000 && rocks.length < 150; k++) {
    const x = lerp(-3.9, 3.9, rng()), z = lerp(-4.1, -0.05, rng()), s = maskAt(g.soft, x, z), w = maskAt(g.wadi, x, z);
    if (Math.abs(z - ROAD.z) < 0.09 || Math.abs(z - PALMS.z) < 0.10 || !(w > 0.5 || (s > 0.2 && s < 0.98) || rng() < 0.02)) continue; put(rocks, x, z, lerp(0.007, 0.022, rng() * rng()));
  }
  // low bushes: thickest along the stream bed and on the line of the fault, where water rises in the crushed rock
  const noise = makeNoise(77), many = quality === 'low' ? 700 : 1700;
  for (let k = 0; k < 60000 && shrubs.length < many; k++) {
    const onLine = rng() < 0.012, x = onLine ? (rng() - 0.5) * 0.07 : lerp(-3.95, 3.95, rng()), z = lerp(-4.17, -0.03, rng()), s = maskAt(g.soft, x, z), w = maskAt(g.wadi, x, z), dw = Math.abs(z - wadiZ(x)) - wadiHalf(x);
    const chance = onLine ? 0.8 : (0.05 + 0.75 * Math.exp(-Math.max(dw, 0) / 0.09) + 0.5 * smooth(0.55, 0.75, noise(x * 1.1, z * 4.5, 3)) + 0.55 * Math.exp(-Math.pow((z - PALMS.z) / 0.045, 2)) * (x > PALMS.from - 0.1 && x < PALMS.to + 0.1 ? 1 : 0)) * smooth(0.5, 0.9, s) + 0.03;
    if (w > 0.55 || Math.abs(z - ROAD.z) < 0.075 || rng() > chance || Math.abs(x) < 0.006) continue; put(shrubs, x, z, lerp(0.007, 0.021, rng() * rng()));
  }
  return { palms, shoots, acacias, rocks, shrubs };
}

/** A few boulders that come loose in the earthquake: they start on a slope, follow the steepest way down and stop on the plain. path = [x, z, x, z, ...], one point per 0.02 units. */
export function looseRocks(g, count) {
  const rng = makeRng(61), out = [];
  for (let k = 0; k < 6000 && out.length < count; k++) {
    let x = lerp(-3.8, 3.8, rng()), z = lerp(-3.6, -0.15, rng()); if (Math.abs(x) < 0.8) continue; const y0 = groundAt(g, x, z), path = [x, z]; let vx = 0, vz = 0;
    for (let s = 0; s < 70; s++) { const e = 0.012, gx = (groundAt(g, x + e, z) - groundAt(g, x - e, z)) / (2 * e), gz = (groundAt(g, x, z + e) - groundAt(g, x, z - e)) / (2 * e), l = Math.hypot(gx, gz); if (s === 0 && l < 0.45) break; if (l < 0.03) break; vx = vx * 0.6 - gx / l; vz = vz * 0.6 - gz / l; const v = Math.hypot(vx, vz); x += (vx / v) * 0.02; z += (vz / v) * 0.02; if (z > -0.06 || z < -4.1 || Math.abs(x) > 3.9) break; path.push(x, z); }
    if (path.length < 36 || y0 - groundAt(g, x, z) < 0.12 || out.some((q) => Math.hypot(q.path[0] - path[0], q.path[1] - path[1]) < 0.25)) continue;
    out.push({ path, size: lerp(0.011, 0.021, rng()), wait: 0.1 + 0.8 * rng(), speed: lerp(0.55, 0.95, rng()), seed: rng() });
  }
  return out;
}
