// Runs the shallow-water solver once and keeps key frames of it: water level, flow, foam, muddy water and wet ground. The picture is drawn from
// these frames, so the learner can move freely in time. Everything seen on the water comes from here; nothing is keyed by hand.
//
// The work is done in small slices (run()), so the page stays responsive while it loads.
import { smooth } from '../kin/util.js';
import { createSolver } from './swe.js';

const softplus = (a) => (a > 30 ? a : Math.log1p(Math.exp(a)));
/** Grid along x that is finer between x1 and x2. at(x) = 0..1 across the grid; the same formula runs in GLSL (SEA_GRID in src/engine/livesea.js). */
export function warpGrid(nx, xMin, xMax, { x1, x2, w, boost }) {
  const f = (x) => x + boost * w * (softplus((x - x1) / w) - softplus((x - x2) / w)), f0 = f(xMin), f1 = f(xMax), edges = new Float64Array(nx + 1);
  for (let i = 0; i <= nx; i++) { let a = xMin, b = xMax; const t = f0 + ((f1 - f0) * i) / nx; for (let k = 0; k < 48; k++) { const c = (a + b) / 2; if (f(c) < t) a = c; else b = c; } edges[i] = (a + b) / 2; }
  edges[0] = xMin; edges[nx] = xMax;
  return { edges, at: (x) => (f(x) - f0) / (f1 - f0), shader: [x1, x2, w, boost, f0, f1] };
}

export const ETA_SCALE = 16000;
export const FLOW_SCALE = 90;                               // how levels and speeds are packed into integers
const WET = 0.0018;                                                             // thinner water counts as wet ground

/**
 * o = { grid: warpGrid(...), nz, D, times: [solver time of every key frame, rising, times[0] = 0],
 *   bed(i, j, x, z) ground before the earthquake, blocks(i, j, x, z) height of houses standing on it, lift(i, j, x, z) how far the earthquake raises it, rise: duration of the earthquake,
 *   friction(bed, i, j, x, z), level: 0, landFrom: x, onFrame(k, sea, {u, v, foam}) }
 * The rows run from the front (z = 0) to the back, so the second speed v is counted toward the back (v > 0 = toward smaller z).
 */
export function createFlood(o) {
  const { grid, nz, D, times } = o, xe = grid.edges, nx = xe.length - 1, n = nx * nz, dz = D / nz, K = times.length;
  const bed0 = new Float64Array(n), extra = new Float64Array(n), lift = new Float64Array(n), rough = new Float32Array(n), xc = new Float64Array(nx), idx = new Float64Array(nx);
  for (let i = 0; i < nx; i++) { xc[i] = (xe[i] + xe[i + 1]) / 2; idx[i] = 1 / (xe[i + 1] - xe[i]); }
  for (let j = 0, k = 0; j < nz; j++) for (let i = 0; i < nx; i++, k++) { const z = -(j + 0.5) * dz; bed0[k] = o.bed(i, j, xc[i], z); extra[k] = o.blocks ? o.blocks(i, j, xc[i], z) : 0; lift[k] = o.lift(i, j, xc[i], z); rough[k] = o.friction(bed0[k], i, j, xc[i], z); }
  const sea = createSolver({ xEdges: xe, nz, dz, friction: rough, open: o.open || {}, cfl: 0.8 });
  for (let k = 0; k < n; k++) sea.bed[k] = bed0[k] + extra[k]; sea.fill(o.level || 0); const volume0 = sea.volume();
  const under = new Float32Array(n);                                            // how far below dry ground the level is kept: more on steep ground, where the picture knows lower places inside the cell
  for (let j = 0, k = 0; j < nz; j++) for (let i = 0; i < nx; i++, k++) { let d = 0; for (const e of [i > 0 ? -1 : 0, i < nx - 1 ? 1 : 0, j > 0 ? -nx : 0, j < nz - 1 ? nx : 0]) d = Math.max(d, Math.abs(bed0[k + e] - bed0[k])); under[k] = extra[k] + 0.02 + d; }
  let raised = 0;
  const ramp = (t) => smooth(0, o.rise, t);
  /** The moving sea floor: the only thing that ever pushes the water. */
  const move = (t, bed) => { const r = ramp(t), d = r - raised; if (d === 0) return; for (let k = 0; k < n; k++) bed[k] += lift[k] * d; raised = r; };

  const eta = new Int16Array(n * K), flow = new Int8Array(n * K * 2), look = new Uint8Array(n * K * 3);                           // look = foam, mud, wet ground
  const foam = new Float32Array(n), mud = new Float32Array(n), wet = new Float32Array(n), foam2 = new Float32Array(n), mud2 = new Float32Array(n), u = new Float32Array(n), v = new Float32Array(n), lev = new Float32Array(n), lev2 = new Float32Array(n), mark = new Uint8Array(n), mark2 = new Uint8Array(n);
  for (let k = 0; k < n; k++) wet[k] = sea.h[k] > WET ? 1 : 1 - smooth(0.004, 0.013, bed0[k]);

  /** Foam and mud drift with the water; new foam appears where the front breaks, new mud where fast water runs over shallow ground. */
  function drift(dt) {
    const { h, hu, hv, bed } = sea;
    for (let k = 0; k < n; k++) { const q = h[k]; if (q > 4e-4) { u[k] = hu[k] / q; v[k] = hv[k] / q; } else u[k] = v[k] = 0; }
    const age = Math.exp(-dt / 0.55), settle = Math.exp(-dt / 50), dry = Math.exp(-dt / 60);
    for (let j = 0, k = 0; j < nz; j++) for (let i = 0; i < nx; i++, k++) {
      const q = h[k];
      if (q <= WET) { foam2[k] = foam[k] * age * 0.6; mud2[k] = mud[k]; wet[k] *= dry; continue; }
      wet[k] = 1;
      let a = i - u[k] * dt * idx[i], b = j - (v[k] * dt) / dz; a = a < 0 ? 0 : a > nx - 1.001 ? nx - 1.001 : a; b = b < 0 ? 0 : b > nz - 1.001 ? nz - 1.001 : b;      // where this water was one frame ago
      const i0 = a | 0, j0 = b | 0, fx = a - i0, fz = b - j0, p = j0 * nx + i0, w0 = (1 - fx) * (1 - fz), w1 = fx * (1 - fz), w2 = (1 - fx) * fz, w3 = fx * fz;
      const l = i > 0 ? k - 1 : k, r = i < nx - 1 ? k + 1 : k, d = j > 0 ? k - nx : k, e = j < nz - 1 ? k + nx : k;
      const squeeze = -((u[r] - u[l]) * idx[i] * 0.5 + (v[e] - v[d]) / (2 * dz)), s = Math.hypot(u[k], v[k]);                                                     // water piling up
      const top = q + bed[k], sx = (h[r] > WET ? h[r] + bed[r] : bed[r]) - (h[l] > WET ? h[l] + bed[l] : bed[l]), sz = (h[e] > WET ? h[e] + bed[e] : top) - (h[d] > WET ? h[d] + bed[d] : top);
      const steep = Math.hypot(sx * idx[i] * 0.5, sz / (2 * dz)), shallow = 1 - smooth(0.10, 0.20, q);
      // the tongue of water that runs over dry ground: churned up over its first cells
      const i3 = u[k] > 0 ? Math.min(i + 3, nx - 1) - i : -Math.min(i, 3), i1 = Math.sign(i3), j2 = v[k] > 0 ? (j < nz - 2 ? 2 * nx : 0) : j > 1 ? -2 * nx : 0;
      const edge = h[k + i1] <= WET || h[k + i3] <= WET || h[k + j2] <= WET ? 0.95 * smooth(0.08, 0.24, s) * smooth(WET, 0.008, q) : 0;
      const breaks = Math.max(smooth(0.5, 2.4, squeeze), smooth(0.35, 1.0, steep) * smooth(0.12, 0.35, s), edge) * shallow;
      foam2[k] = Math.max((foam[p] * w0 + foam[p + 1] * w1 + foam[p + nx] * w2 + foam[p + nx + 1] * w3) * age, breaks, 0.42 * smooth(0.45, 1.1, s) * shallow);
      const m = (mud[p] * w0 + mud[p + 1] * w1 + mud[p + nx] * w2 + mud[p + nx + 1] * w3) * settle, load = smooth(0.10, 0.45, s) * (1 - smooth(0.05, 0.13, q)) * (xc[i] > o.landFrom ? 1 : 0.75);
      mud2[k] = Math.max(m + (1 - m) * (1 - Math.exp(-dt * 2.6 * load)), 0.62 * breaks * (1 - smooth(0.07, 0.13, q)));
    }
    foam.set(foam2); mud.set(mud2);
  }
  /**
   * Water level for the picture. A cell without water gets the level of the water beside it, so that the drawn surface runs on into the slope and
   * meets it in a smooth line. Where the ground lies lower than that water (the front of a flood on flat ground) it gets a level just under the ground.
   */
  function levels(out, at) {
    const { h, bed } = sea;
    for (let k = 0; k < n; k++) { if (h[k] > WET) { lev[k] = h[k] + bed[k]; mark[k] = 1; } else { lev[k] = bed[k] - under[k]; mark[k] = 0; } }
    for (let pass = 0; pass < 4; pass++) {
      lev2.set(lev); mark2.set(mark);
      for (let j = 0, k = 0; j < nz; j++) for (let i = 0; i < nx; i++, k++) {
        if (mark[k]) continue; let s = 0, c = 0;
        if (i > 0 && mark[k - 1]) { s += lev[k - 1]; c++; } if (i < nx - 1 && mark[k + 1]) { s += lev[k + 1]; c++; } if (j > 0 && mark[k - nx]) { s += lev[k - nx]; c++; } if (j < nz - 1 && mark[k + nx]) { s += lev[k + nx]; c++; }
        if (!c) continue; s /= c; if (s < bed[k] - 0.002) { lev2[k] = s; mark2[k] = 1; } else lev2[k] = bed[k] - extra[k] - 0.004;
      }
      lev.set(lev2); mark.set(mark2);
    }
    // the breaking front is one cell wide, so it would show the steps of the grid: smooth it along and across, but not beside houses
    for (let pass = 0; pass < 3; pass++) {
      lev2.set(lev);
      for (let j = 1; j < nz - 1; j++) for (let i = 1, k = j * nx + 1; i < nx - 1; i++, k++) {
        if (!(mark[k] | mark[k - 1] | mark[k + 1] | mark[k - nx] | mark[k + nx])) continue;
        const c = lev[k], a = lev[k - nx], b = lev[k + nx], l = lev[k - 1], r = lev[k + 1]; if (Math.max(Math.abs(a - c), Math.abs(b - c), Math.abs(l - c), Math.abs(r - c)) < 0.007 || extra[k] + extra[k - 1] + extra[k + 1] + extra[k - nx] + extra[k + nx] > 0) continue;
        lev2[k] = 0.44 * c + 0.20 * (a + b) + 0.08 * (l + r);
      }
      lev.set(lev2);
    }
    for (let k = 0; k < n; k++) out[at + k] = Math.max(-32767, Math.min(32767, Math.round(lev[k] * ETA_SCALE)));
  }
  let frame = 0, before = 0;
  function store() {
    const at = frame * n; levels(eta, at);
    for (let j = 0, k = 0; j < nz; j++) for (let i = 0; i < nx; i++, k++) {                                  // the first dry cells carry the look of the front, so foam and mud reach its very edge
      foam2[k] = foam[k]; mud2[k] = mud[k]; if (sea.h[k] > WET) continue;
      for (const o of [i > 0 ? -1 : 0, i < nx - 1 ? 1 : 0, j > 0 ? -nx : 0, j < nz - 1 ? nx : 0, i > 1 ? -2 : 0]) if (sea.h[k + o] > WET) { foam2[k] = Math.max(foam2[k], foam[k + o]); mud2[k] = Math.max(mud2[k], mud[k + o]); }
    }
    for (let k = 0; k < n; k++) {
      flow[(at + k) * 2] = Math.max(-127, Math.min(127, u[k] * FLOW_SCALE)); flow[(at + k) * 2 + 1] = Math.max(-127, Math.min(127, v[k] * FLOW_SCALE));
      const l = (at + k) * 3; look[l] = Math.min(foam2[k], 1) * 255; look[l + 1] = mud2[k] * 255; look[l + 2] = wet[k] * 255;
    }
    if (o.onFrame) o.onFrame(frame, sea, { u, v, foam }); frame++;
  }
  /** Goes on for about `ms` milliseconds. Returns true when all frames are there. */
  function work(ms) {
    const end = performance.now() + ms;
    while (frame < K) {
      const goal = times[frame]; let guard = 0;
      while (sea.time < goal - 1e-9 && guard++ < 5000) { sea.step(goal - sea.time, move); if ((guard & 7) === 7 && performance.now() > end) return false; }
      const dt = goal - before; if (dt > 0) drift(dt); before = goal; store(); if (performance.now() > end) return frame >= K;
    }
    return true;
  }
  return {
    nx, nz, dz, frames: K, times, grid, xc, sea, bed0, lift, rise: o.rise, volume0, ramp, eta, flow, look, work,
    progress: () => frame / K,
    async run(onProgress = () => {}, slice = 14, pause = () => new Promise((r) => setTimeout(r, 0))) { while (!work(slice)) { onProgress(frame / K); await pause(); } onProgress(1); },
    runNow() { while (!work(1e9)); },
    cell(x, z) { let a = 0, b = nx; while (b - a > 1) { const c = (a + b) >> 1; if (xe[c] <= x) a = c; else b = c; } return Math.min(Math.max(Math.floor(-z / dz), 0), nz - 1) * nx + a; },
  };
}
