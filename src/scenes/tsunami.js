// S6: an earthquake under the sea and the tsunami that follows it.
// Rock: src/kin/megathrust.js. Water and what it does to the town: tsunami-water.js (computed once, in a worker if possible). Place: tsunami-coast.js.
// This file joins them for the picture: ground profile, earthquake, marks, labels, arrows, views.
import { clamp, lerp, smooth } from '../kin/util.js';
import { pathAt, pathLAtX, fillSlabGrid } from '../kin/subduction.js';
import { ETA_SCALE } from '../sim/flood.js';
import { runInWorker } from '../engine/background.js';
import { PAINT_BOX, paintTown } from './tsunami-paint.js';
import { REFUGE, coastHeight, makeTown, meanSurface, shoreX } from './tsunami-coast.js';
import { DURATION, Q_LOCKED, Q_START, RISE, SIZES, T_QUAKE, at, block, groundAt, makeGrid, model, seaTime, slipState, startWater } from './tsunami-water.js';

const N = 512, COAST_MAP = 'tsunamiCoast';                                    // a relief map made here, not a file
const stages = [
  { t: 0, key: 'before', focus: ['coast', 'town', 'seaSurface'] },
  { t: at(5), key: 'quake', show: at(7.7), focus: ['seaFloor', 'focus', 'sinkingPlate'] },
  { t: at(10.5), key: 'spreading', show: at(15), focus: ['seaSurface', 'seaFloor'] },
  { t: at(16.5), key: 'coast', show: at(26), view: 'coast', focus: ['coast', 'town'] },          // begins while most of the sea is still there: the pupil sees it go
  { t: at(29), key: 'flood', show: at(34.5), view: 'coast', focus: ['town'] },
  { t: at(39), key: 'after', show: at(50.6), view: 'coast', focus: ['town'] },                   // the sea has fallen back and a new front comes
];
/** The safety sentence appears when the sea bed lies bare, not while the camera is still on its way. */
export const SAFETY_FROM = at(23);
const slabFeed = (t) => model.p.slip * (Q_START - Q_LOCKED) * Math.min(t / T_QUAKE, 1) + 0.04 * smooth(0, RISE, seaTime(t));           // locked: both plates move together

const WORKER = 'src/scenes/tsunami-worker.js';
let early = null;
/** Starts the water before anything else is loaded, so that it is computed beside the pictures. */
export function startEarly(quality) { if (early && early.quality === quality) return; const e = { quality, k: 0, tell: null }; early = e; e.done = runInWorker(WORKER, quality, (k) => { e.k = k; if (e.tell) e.tell(k); }).catch(() => null); }

export function createScene(ctx = {}) {
  const quality = SIZES[ctx.quality] ? ctx.quality : 'high', size = SIZES[quality], town = makeTown(), grid = makeGrid(size.nx), last = size.frames - 1;
  const live = { town, paint: paintTown(town), paintBox: PAINT_BOX, flood: null, madeIn: 'page' };                      // madeIn: where the water was computed (for tests)
  const p2 = [0, 0], a3 = [0, 0, 0], st = { feed: 0, q: 0 };
  const FOCUS = { X: -0.75 }, spec = {                                          // on the locked part of the boundary, well above the hot rock
    bodies: [{ id: 'margin', material: 'continentalA', nx: 230, ny: 42, tex: true }, { id: 'ocean', material: 'oceanic', nx: 260, ny: 20 }],
    melt: [], quakes: 6, plumes: 0, marks: 1,
  };
  // the break starts at the focus and runs along the boundary to both sides: place (from the focus), delay, strength
  const breaks = [[0, 0, 1], [0.34, 0.10, 0.4], [-0.38, 0.11, 0.45], [-0.76, 0.21, 0.45], [-1.1, 0.31, 0.4]], QUAKE_LIFE = 5.2 / DURATION;

  /** Takes over the computed water. */
  function adopt(r) {
    const { nx, nz, dz } = r, xe = grid.edges;
    live.flood = { ...r, grid, ramp: (tau) => smooth(0, r.rise, tau), cell: (x, z) => { let a = 0, b = nx; while (b - a > 1) { const c = (a + b) >> 1; if (xe[c] <= x) a = c; else b = c; } return clamp(Math.floor(-z / dz), 0, nz - 1) * nx + a; } };
  }
  function fillProfile(t, q, prof) {
    const row1 = N * 4, row2 = N * 8, dx = (block.xMax - block.xMin) / (N - 1), xt = model.toeX(q), feed = model.p.feed0 + slabFeed(t);
    for (let i = 0; i < N; i++) {
      const x = block.xMin + i * dx, k = i * 4;
      if (x < xt) {
        const l = pathLAtX(model.path, x - model.p.x0), seam = x + dx >= xt ? clamp((xt - x) / dx, 0, 0.99) : 0, fill = smooth(xt - 0.3, xt, x);
        prof[k] = pathAt(model.path, l, a3)[1]; prof[k + 1] = l - feed + 5; prof[k + 2] = 0; prof[k + 3] = seam;
        prof[row1 + k] = prof[row1 + k + 1] = prof[row1 + k + 2] = 0; prof[row1 + k + 3] = 1 - 0.8 * fill;
        prof[row2 + k] = 0; prof[row2 + k + 1] = 0.4 + 0.6 * fill; prof[row2 + k + 2] = 0; prof[row2 + k + 3] = -1;
      } else {
        const X = model.columnAt(x, q);
        prof[k] = model.columnTop(X, q); prof[k + 1] = X; prof[k + 2] = 0; prof[k + 3] = 1;
        prof[row1 + k] = smooth(3.7, 4.35, X); prof[row1 + k + 1] = 0; prof[row1 + k + 2] = 1; prof[row1 + k + 3] = 0;
        prof[row2 + k] = 0.10; prof[row2 + k + 1] = 1 - smooth(-0.4, 1.4, X) * 0.4; prof[row2 + k + 2] = 0; prof[row2 + k + 3] = -1;             // dry land: scrub and trees are drawn one by one
      }
    }
  }
  function fillQuakes(t, list, q) {
    let n = 0;
    for (const [dx, delay, power] of breaks) {
      const age = (t - T_QUAKE - (delay * 2.4) / DURATION) / QUAKE_LIFE; if (age <= 0 || age >= 1) continue;
      const e = list[n++], x = model.columnX(FOCUS.X + dx, q); e.x = x; e.y = model.slabY(x); e.z = -0.01; e.age = age; e.size = power;
    }
    for (; n < list.length; n++) list[n].size = 0;
  }
  /** Position in the list of key frames, with fraction. */
  const frameAt = (t) => clamp((t - T_QUAKE) / (1 - T_QUAKE), 0, 1) * last;

  /** Height of the water at a place, from the key frames. */
  function levelAt(t, x, z) { const { flood } = live, f = frameAt(t), k = Math.min(Math.floor(f), last - 1), c = flood.cell(x, z), n = flood.nx * flood.nz; return lerp(flood.eta[k * n + c], flood.eta[(k + 1) * n + c], f - k) / ETA_SCALE; }
  /** Both first waves at the cut front: { x, low, high } from trough to crest; null when a wave is not there (or no longer in the picture). */
  function wavesAt(t) {
    const { waves } = live.flood, f = frameAt(t), k = Math.min(Math.floor(f), last - 1), w = f - k;
    return [0, 3].map((o) => { const a = k * 6 + o, b = a + 6; if (waves[a + 2] <= waves[a + 1] || waves[b + 2] <= waves[b + 1]) return null; const m = (c) => lerp(waves[a + c], waves[b + c], w), h = { x: m(0), low: m(1), high: m(2) }; return h.high - h.low > 0.02 && h.x > block.xMin + 0.12 ? h : null; });
  }
  Object.assign(live, {
    frameAt,
    /** The earthquake in the town: seconds since the shaking has reached it (negative = not yet). */
    shaking: (t) => (t - T_QUAKE) * DURATION - 0.5,
    puffs: [...town.houses.filter((h, i) => i % 7 === 2).map((h) => ({ x: h.x, z: h.z, size: 0.050 + 0.03 * h.seed, delay: 0.15 + 0.5 * h.seed })),
      ...[[1.62, -2.72, 0.13], [1.56, -2.90, 0.15], [1.80, -2.63, 0.10], [3.32, -0.62, 0.11], [3.42, -1.62, 0.12], [3.86, -2.10, 0.13], [3.96, -0.55, 0.12]].map(([x, z, size], i) => ({ x, z, size, delay: 0.1 + 0.09 * i }))],
    // Thin dashed lines: the calm sea level on the cut front, and the water line of the calm sea on the ground.
    guides: [
      { on: 0, pts: Array.from({ length: 60 }, (_, i) => [lerp(block.xMin, shoreX(0), i / 59), 0, 0.004]) },
      { on: T_QUAKE + at(2.4), drape: true, pts: Array.from({ length: 240 }, (_, i) => { const z = -0.012 - (3.76 * i) / 239; return [shoreX(z) + 0.004, 0, z]; }) },
    ],
  });

  return {
    id: 'tsunami', block, duration: DURATION, water: true, stages, spec, model, town, frameAt, seaTime, slipState, wavesAt, safetyFrom: SAFETY_FROM,
    live,                                                                      // tells the engine to draw a moving sea and the town (src/engine/live.js)
    get flood() { return live.flood; },
    snowLine: 9, quakeReach: 1.0,
    relief: {
      A: { map: 'hills', x0: 3.4, w: 6.0, z0: 0.4, zLen: 4.2, amp: 0.20, base: 0.30 },
      C: { map: COAST_MAP, x0: 1.2, w: 7.0, z0: 0.1, zLen: 4.0, amp: 1, base: 0.4 },
      D: { map: 'abyssal', x0: 0, w: 8.4, z0: 0, zLen: 4.2, amp: 0.11, base: 0.44 },
    },
    /** Relief map made here instead of loaded: how far the ground at (X, z) lies above or below the mean profile. */
    ownRelief: {
      [COAST_MAP]: {
        W: 768, H: 432,
        height: (i, j) => { const X = 1.2 + ((i + 0.5) / 768 - 0.5) * 7.0, z = 0.1 - ((j + 0.5) / 432) * 4.0; return coastHeight(X, z) - meanSurface(X) + 0.4; },
        flow: () => 0, cavity: () => 0.9,
      },
    },
    cameras: {
      main: { pos: [3.6, 6.6, 11.6], target: [0.2, -0.6, -1.7], fit: true },
      section: { pos: [0.05, 0.05, 9.2], target: [0.05, -0.66, 0], fit: false },
      coast: { pos: [0.92, 1.28, 1.10], target: [2.14, 0.0, -1.30], fit: false, tall: { pos: [0.80, 1.36, 1.06], target: [1.92, 0.0, -1.24] } },
    },
    /** Computes the water. Called once while the page loads; a worker may already be at it (startEarly). */
    async prepare(onProgress) {
      if (live.flood) return; let r = null;
      if (early && early.quality === quality) { early.tell = onProgress; onProgress(early.k); r = await early.done; early = null; if (r) live.madeIn = 'worker'; }
      if (!r) { const job = startWater(quality); while (!job.work(14)) { onProgress(job.progress()); await new Promise((q) => setTimeout(q, 0)); } r = job.result(); }
      adopt(r); onProgress(1);
    },
    /** The same at once, for tests. */
    prepareNow() { const job = startWater(quality); while (!job.work(1e9)); adopt(job.result()); },
    update(t, frame) {
      const q = slipState(t); st.feed = slabFeed(t); st.q = q; frame.water.level = 0; frame.water.at = frameAt(t);
      const quaking = t > T_QUAKE && t < T_QUAKE + 0.16, key = q * 1000 + st.feed; frame.same = !quaking && frame.key === key; if (frame.same) return; frame.key = quaking ? NaN : key;                 // after the earthquake only the sea moves
      fillProfile(t, q, frame.profile);
      model.fillUpper(frame.bodies[0], q, 6.4); fillSlabGrid(model.slab, frame.bodies[1], st, { sLeft: -(model.p.feed0 + 2.4), above: 0.1 });
      fillQuakes(t, frame.quakes, q); const m = frame.marks[0], fx = model.columnX(FOCUS.X, q); m.x = fx; m.y = model.slabY(fx); m.size = t > T_QUAKE ? 1.3 : 0;
    },
    flow: (x, y, t, out) => { out[0] = 0; out[1] = 0; return out; },
    /** Stage 3: how high both waves are, from trough to crest, at the cut front. Drawn enlarged above the waves, both by the same factor. */
    heights: (t) => (t >= stages[2].t && t < stages[3].t && live.flood ? wavesAt(t).filter(Boolean).map((h) => ({ ...h, z: 0 })) : []),
    labels(t) {
      const q = slipState(t), out = [], fx = model.columnX(FOCUS.X, q);
      model.slab.slabPos(-6.55, 0.30, { feed: slabFeed(t), q }, p2);
      out.push({ key: 'sinkingPlate', x: p2[0], y: p2[1], z: 0, side: 'bottom' });
      out.push({ key: 'seaFloor', x: -1.35, y: groundAt(-1.35, 0, q), z: 0, side: 'left' });
      out.push({ key: 'seaSurface', x: -3.1, y: levelAt(t, -3.1, -1.9) + 0.01, z: -1.9, side: 'top' });
      if (t >= T_QUAKE && t < T_QUAKE + 10 / DURATION) out.push({ key: 'focus', x: fx, y: model.slabY(fx), z: 0, side: 'bottom' });
      out.push({ key: 'coast', x: shoreX(-0.70) + 0.035, y: null, z: -0.70, side: 'left' });
      out.push({ key: 'town', x: shoreX(-1.35) + 0.52, y: null, z: -1.35, side: 'top' });
      return out;
    },
    arrows(t) {
      const q = slipState(t), out = [], tau = seaTime(t); st.feed = slabFeed(t); st.q = q;
      if (t < T_QUAKE + at(5)) { const a = model.slab.slabPos(-7.45, 0.26, st, [0, 0]), b = model.slab.slabPos(-7.05, 0.26, st, [0, 0]); out.push({ x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, z: 0, dx: 0.62, dy: ((b[1] - a[1]) / (b[0] - a[0])) * 0.62, dz: 0 }); }
      if (t >= T_QUAKE && t < T_QUAKE + at(4.5)) {
        model.upperPos(-1.05, 0.16, q, p2); out.push({ x: p2[0], y: p2[1], z: 0, dx: -0.20, dy: 0.30, dz: 0 });                  // the front of the upper plate: up and toward the sea
        model.upperPos(1.32, 0.13, q, p2); out.push({ x: p2[0], y: p2[1], z: 0, dx: 0, dy: -0.17, dz: 0 });                      // the sea bed near the coast sinks a little
      }
      if (tau > 0.9 && t < stages[3].t && live.flood) {                                              // the waves run in both directions
        const [l, r] = wavesAt(t), z = -2.7;
        if (r) out.push({ x: r.x + 0.34, y: 0.10, z, dx: 0.42, dy: 0, dz: 0 }); if (l && l.x > -3.55) out.push({ x: l.x - 0.36, y: 0.10, z, dx: -0.6, dy: 0, dz: 0 });       // never cut off at the edge
      }
      return out;
    },
    refuge: REFUGE, breaks: breaks.map(([dx]) => FOCUS.X + dx),
  };
}
