// Everything the tsunami scene works out in advance: the rock model, the time line, the water (src/sim) and what the water does to the town.
// No drawing and no page in here, so it runs in a worker (tsunami-worker.js), in the page and in the tests.
import { clamp, lerp, smooth } from '../kin/util.js';
import { createMegathrust } from '../kin/megathrust.js';
import { createFlood, warpGrid, ETA_SCALE } from '../sim/flood.js';
import { SHORE, coastHeight, makeTown, meanSurface } from './tsunami-coast.js';

export const block = { xMin: -4.4, xMax: 4.6, D: 3.8, yBottom: -2.0 };
export const model = createMegathrust({
  x0: -3.15, yFloor: -0.5, feed0: 7.6,
  dips: [{ from: -0.9, to: -0.1, deg: -1.4 }, { from: -0.2, to: 0.8, deg: 19.5 }, { from: 2, to: 5, deg: 4 }],
  toe: -2.23, wedge: 0.9, slip: 0.175, tip: { share: 0.45, to: -1.0 }, from: -1.6, to: 1.2, poisson: 0.33, bend: { at: 1.4, wl: 0.65, wr: 0.5, amp: 0.055 },
  plate: { thickness: 0.55, crust: 0.09 },
  surface: meanSurface, crust: (X) => 0.20 + 0.16 * smooth(-1.2, 1.0, X), base: (X) => -1.42 + 0.06 * Math.sin(X * 1.3),
});
export const Q_START = -0.12;                                                  // slip state: strained when the picture opens,
export const Q_LOCKED = -0.5;                                                  // more so just before the earthquake,
export const Q_AFTER = 0.5;                                                    // released after it
export const RISE = 0.6;                                                       // how long the sea floor moves, in solver time

// ---- time line ------------------------------------------------------------------------------------------------------------
// t runs evenly on the screen; solver time runs slowly where there is much to see (the lifting sea floor, the sea drawing back) and faster in between.
export const DURATION = 57;
export const T_QUAKE = 6 / DURATION;
const KNOTS = [[6, 0], [8.4, 0.62], [10.5, 1.2], [16.5, 2.45], [22, 3.45], [27.5, 4.5], [30.5, 5.35], [39, 9.4], [44, 13.8], [50, 20.0], [57, 25.6]].map(([s, tau]) => [s / DURATION, tau]);
const slopes = (() => {                                                        // monotone cubic through the knots: time never runs backwards
  const n = KNOTS.length, d = [], m = []; for (let i = 0; i < n - 1; i++) d.push((KNOTS[i + 1][1] - KNOTS[i][1]) / (KNOTS[i + 1][0] - KNOTS[i][0]));
  for (let i = 0; i < n; i++) m.push(i === 0 ? d[0] : i === n - 1 ? d[n - 2] : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])); return m;
})();
/** Solver time shown at t. 0 = the moment the boundary breaks. */
export function seaTime(t) {
  if (t <= T_QUAKE) return 0; let i = 0; while (i < KNOTS.length - 2 && t > KNOTS[i + 1][0]) i++;
  const [a, ya] = KNOTS[i], [b, yb] = KNOTS[i + 1], w = b - a, k = Math.min((t - a) / w, 1), k2 = k * k, k3 = k2 * k;
  return (2 * k3 - 3 * k2 + 1) * ya + (k3 - 2 * k2 + k) * w * slopes[i] + (3 * k2 - 2 * k3) * yb + (k3 - k2) * w * slopes[i + 1];
}
/** Position on the time line (0..1) of a second on the screen. */
export const at = (s) => s / DURATION;
export const slipState = (t) => (t < T_QUAKE ? lerp(Q_START, Q_LOCKED, t / T_QUAKE) : Q_LOCKED + (Q_AFTER - Q_LOCKED) * smooth(0, RISE, seaTime(t)));

/** Height of the ground at a place of the screen for slip state q, without the small relief of the hills and of the open sea floor. */
export function groundAt(x, z, q) {
  if (x < model.toeX(q)) return model.slabY(x);
  const X = model.columnAt(x, q); return model.columnTop(X, q) + coastHeight(X, z) - meanSurface(X);
}

export const SIZES = { low: { nx: 200, nz: 84, frames: 156 }, high: { nx: 248, nz: 104, frames: 216 } };
// The sea goes on beyond the left edge of the picture, up to a far shore. The waves that leave the picture come back from there: that is the later wave.
export const makeGrid = (nx) => warpGrid(nx, -6.9, block.xMax, { x1: 1.15, x2: 3.45, w: 0.18, boost: 1.8 });

/** The water alone, not yet computed (call run or runNow). */
export function makeFlood(town, size = SIZES.high, onFrame) {
  const grid = makeGrid(size.nx), dz = block.D / size.nz, e = grid.edges;
  const insideHouse = (px, pz) => town.houses.some((h) => { const dx = px - h.x, d = pz - h.z; if (dx * dx + d * d > h.r * h.r) return false; const c = Math.cos(h.yaw), s = Math.sin(h.yaw); return Math.abs(dx * s + d * c) < h.l / 2 && Math.abs(dx * c - d * s) < h.w / 2; });
  const built = (i, j, x, z) => {                                               // share of a cell that is covered by houses
    if (x < SHORE) return 0; let c = 0; for (let a = 0; a < 16; a++) if (insideHouse(e[i] + ((e[i + 1] - e[i]) * ((a & 3) + 0.5)) / 4, z + dz * (((a >> 2) + 0.5) / 4 - 0.5))) c++; return c / 16;
  };
  return createFlood({
    grid, nz: size.nz, D: block.D, times: Array.from({ length: size.frames }, (_, k) => seaTime(T_QUAKE + ((1 - T_QUAKE) * k) / (size.frames - 1))),
    bed: (i, j, x, z) => groundAt(x, z, Q_LOCKED), lift: (i, j, x, z) => groundAt(x, z, Q_AFTER) - groundAt(x, z, Q_LOCKED), rise: RISE, landFrom: SHORE,
    // houses and wooded slopes slow the water down, so most of it runs around the houses and it does not shoot up the hills
    friction: (y, i, j, x, z) => (y > 0 ? 0.004 + 0.05 * built(i, j, x, z) + 0.09 * smooth(0.055, 0.10, y) : 0.0015), onFrame,
  });
}

/** Finds the cell of a place; keeps the last column as a hint, because things move slowly. */
const finder = (sea) => (x, z) => { let a = 0, e = sea.nx; while (e - a > 1) { const c = (a + e) >> 1; if (sea.xEdges[c] <= x) a = c; else e = c; } return clamp(Math.floor(-z / sea.dz), 0, sea.nz - 1) * sea.nx + a; };

/**
 * What the water does to the town. One record per key frame:
 *   boats, debris   x, z, yaw, tilt, afloat (0..1) of every piece; debrisFrom = key frame in which a piece comes loose
 *   peak            highest level (world height) that the water has reached so far at every house: the mud mark
 *   houseGone, palmGone, pierGone   key frame in which it gives way (1e6 = it stays)
 */
export function trackTown(town, frames) {
  const F = 5, NEVER = 1e6, H = town.houses.length;
  const boats = new Float32Array(frames * town.boats.length * F), debris = new Float32Array(frames * town.debris.length * F), debrisFrom = new Float32Array(town.debris.length).fill(NEVER);
  const peak = new Float32Array(frames * H).fill(-9), houseGone = new Float32Array(H).fill(NEVER), palmGone = new Float32Array(town.palms.length).fill(NEVER), out = { boats, debris, debrisFrom, peak, houseGone, palmGone, pierGone: NEVER };
  const start = (b, free) => ({ x: b.x, z: b.z, yaw: b.yaw, tilt: 0, up: free ? 0 : 1, vx: 0, vz: 0, free }), sb = town.boats.map((b) => start(b, false)), sd = town.debris.map((b) => start(b, true));
  const highest = new Float32Array(H).fill(-9), deepest = new Float32Array(H); let last = 0, find = null, spots = null, pierCell = 0;
  /** Moves one floating thing by dt. draft = depth it needs to float, rope = how far it may swing while it is tied, swirl = small eddies carry it. */
  function float(b, q, dt, sea, u, v, draft, rope, avoid, swirl = false) {
    const steps = Math.max(1, Math.ceil(dt / 0.04)), d = dt / steps;
    for (let n = 0; n < steps; n++) {
      const c = find(q.x, q.z), h = sea.h[c], fx = u[c], fz = -v[c], speed = Math.hypot(fx, fz), afloat = h > draft;
      if (afloat && speed > 0.30 && h > draft * 2.2 && b.seed > 0.35) q.free = true;                                        // the rope breaks
      q.up += ((afloat ? 1 : 0) - q.up) * Math.min(d * 7, 1); q.tilt += ((afloat ? 0 : (b.seed > 0.5 ? 1 : -1) * (0.26 + 0.2 * b.seed)) - q.tilt) * Math.min(d * 6, 1);
      const grip = afloat ? 5 : 40, eddy = swirl && afloat ? 0.05 + 0.35 * Math.min(speed, 0.5) : 0, turnAt = sea.time * (0.5 + b.seed) + b.seed * 40; let ax = afloat ? fx * (swirl ? 0.55 + 0.6 * b.seed : 1) + eddy * Math.sin(turnAt) : 0, az = afloat ? fz + eddy * Math.cos(turnAt * 1.3) : 0;
      if (!q.free) { const dx = b.x - q.x, dz = b.z - q.z, r = Math.hypot(dx, dz); if (r > rope) { ax = lerp(ax, 0, 0.9) + (dx / r) * (r - rope) * 9; az = lerp(az, 0, 0.9) + (dz / r) * (r - rope) * 9; } }
      for (const o of avoid) { const dx = q.x - o.x, dz = q.z - o.z, m = o.r + b.len * 0.42; if (Math.abs(dx) > m || Math.abs(dz) > m) continue; const r = Math.hypot(dx, dz) || 1e-3; if (r < m) { ax += (dx / r) * (m - r) * 14; az += (dz / r) * (m - r) * 14; } }
      q.vx += (ax - q.vx) * Math.min(d * grip, 1); q.vz += (az - q.vz) * Math.min(d * grip, 1); q.x += q.vx * d; q.z = Math.min(q.z + q.vz * d, -0.05);
      if (afloat && speed > 0.05) { let turn = Math.atan2(-fz, fx) - q.yaw; turn -= Math.PI * Math.round(turn / Math.PI); q.yaw += turn * Math.min(d * speed * 5, 0.2); }
    }
  }
  const standing = [];
  return {
    out,
    onFrame(k, sea, { u, v }) {
      const dt = sea.time - last; last = sea.time;
      if (!find) {
        find = finder(sea); pierCell = find(lerp(town.pier.x0, town.pier.x1, 0.5), town.pier.z);
        spots = town.houses.map((h) => { const c = Math.cos(h.yaw), s = Math.sin(h.yaw), g = 0.012; return [[1, 1], [1, -1], [-1, 1], [-1, -1], [0, 1], [0, -1], [1, 0], [-1, 0]].map(([a, b]) => { const x = a * (h.w / 2 + g), z = b * (h.l / 2 + g); return find(h.x + x * c + z * s, h.z - x * s + z * c); }); });
      }
      town.houses.forEach((h, i) => {
        let top = -9, deep = 0; for (const c of spots[i]) if (sea.h[c] > 0.003) { top = Math.max(top, sea.h[c] + sea.bed[c]); deep = Math.max(deep, sea.h[c]); }
        highest[i] = Math.max(highest[i], top); peak[k * H + i] = highest[i];
        // a weak house gives way when the water stands over its walls, or at the highest water if it never does
        if (h.weak && houseGone[i] === NEVER && (deep > h.wall * 1.05 || (deepest[i] > 0.012 && deep < deepest[i] * 0.92))) houseGone[i] = k;
        deepest[i] = Math.max(deepest[i], deep);
      });
      town.palms.forEach((p, i) => { if (p.weak && palmGone[i] === NEVER && sea.h[find(p.x, p.z)] > 0.035) palmGone[i] = k; });
      if (out.pierGone === NEVER && sea.h[pierCell] + sea.bed[pierCell] > town.pier.y + 0.012) out.pierGone = k;
      town.debris.forEach((b, i) => { if (debrisFrom[i] === NEVER && (b.from >= 0 ? k > houseGone[b.from] : b.from === -2 ? k > out.pierGone : sea.h[find(b.x, b.z)] > 0.016)) debrisFrom[i] = k; });
      standing.length = 0; town.houses.forEach((h, i) => { if (houseGone[i] > k) standing.push(h); });
      sb.forEach((q, i) => { float(town.boats[i], q, dt, sea, u, v, town.boats[i].len * 0.085, 0.045, standing); boats.set([q.x, q.z, q.yaw, q.tilt, q.up], (k * sb.length + i) * F); });
      sd.forEach((q, i) => { if (k >= debrisFrom[i]) float(town.debris[i], q, dt, sea, u, v, 0.004, 9, standing, true); debris.set([q.x, q.z, q.yaw, q.tilt, q.up], (k * sd.length + i) * F); });
    },
  };
}

/**
 * Height of both waves from trough to crest, for every key frame, read from the water at the cut front (the first rows).
 * Six numbers: x, trough, crest of the wave that runs out to the deep sea, then of the one that runs to the coast. crest < trough = there is none.
 */
export function measureWaves(flood) {
  const { nx, nz, frames, xc, eta, bed0, lift } = flood, n = nx * nz, out = new Float32Array(frames * 6), lev = new Float64Array(nx), wet = new Uint8Array(nx);
  for (let k = 0; k < frames; k++) {
    const ramp = flood.ramp(flood.times[k]);
    for (let i = 0; i < nx; i++) { let s = 0; for (let j = 0; j < 3; j++) s += eta[k * n + j * nx + i]; lev[i] = s / 3 / ETA_SCALE; wet[i] = lev[i] > bed0[nx + i] + lift[nx + i] * ramp + 0.004 ? 1 : 0; }
    const top = (a, b) => { let m = -1; for (let i = 1; i < nx - 1; i++) if (xc[i] > a && xc[i] < b && wet[i] && lev[i] >= lev[i - 1] && lev[i] > lev[i + 1] && (m < 0 || lev[i] > lev[m])) m = i; return m; };
    const put = (o, c, from, to) => {
      if (c < 0) { out.set([0, 0, -1], k * 6 + o); return; } let low = 9; for (let i = from; i <= to; i++) if (wet[i] && xc[i] > block.xMin) low = Math.min(low, lev[i]);
      const p = lev[c - 1] - 2 * lev[c] + lev[c + 1], f = p < 0 ? clamp((0.5 * (lev[c - 1] - lev[c + 1])) / p, -0.5, 0.5) : 0; out.set([xc[c] + f * (xc[c + 1] - xc[c]), low, lev[c]], k * 6 + o);
    };
    const deep = top(-4.35, -1.7), land = top(-1.1, SHORE + 0.1); put(0, deep, 0, deep); let shore = land; while (shore > 0 && shore < nx - 1 && wet[shore + 1]) shore++; put(3, land, land, shore);
  }
  // the crest jumps from cell to cell: smooth its way over neighbouring frames
  for (const o of [0, 1, 2, 3, 4, 5]) for (let pass = 0; pass < 2; pass++) { const c = Float32Array.from({ length: frames }, (_, k) => out[k * 6 + o]), kind = o < 3 ? 2 : 5, ok = (k) => k >= 0 && k < frames && out[k * 6 + kind] > -1; for (let k = 0; k < frames; k++) if (ok(k)) { let s = 0, w = 0; for (let d = -2; d <= 2; d++) if (ok(k + d) && Math.abs(c[k + d] - c[k]) < 0.25) { s += c[k + d]; w++; } out[k * 6 + o] = s / w; } }
  return out;
}

/** All of it for one quality tier: { work(ms) -> done?, progress(), result() }. The result holds only numbers and typed arrays. */
export function startWater(quality) {
  const size = SIZES[quality] || SIZES.high, town = makeTown(), track = trackTown(town, size.frames), flood = makeFlood(town, size, track.onFrame);
  return {
    work: flood.work, progress: flood.progress,
    result() {
      const { nx, nz, dz, frames, times, xc, bed0, lift, rise, volume0, eta, flow, look } = flood;
      return { nx, nz, dz, frames, times: Float64Array.from(times), xc, bed0, lift, rise, volume0, volume1: flood.sea.volume(), eta, flow, look, waves: measureWaves(flood), ...track.out };
    },
  };
}
/** The typed arrays of a result, to hand them over from a worker without copying. */
export const buffersOf = (r) => Object.values(r).filter((v) => ArrayBuffer.isView(v)).map((v) => v.buffer);
