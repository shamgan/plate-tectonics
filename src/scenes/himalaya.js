// S3: two continental plates meet (example: the Himalaya).
// All motion comes from src/kin/collision.js; this file sets the numbers, the ground, earthquakes, labels and arrows. No melt and no smoke: none form here.
import { clamp, lerp, smooth } from '../kin/util.js';
import { bow, strikePhases } from '../kin/strike.js';
import { createCollision, fillFoot, fillSheet, fillSeam, fillMud, fillRightCrust, fillRightLid, fillScrap } from '../kin/collision.js';

const N = 512;
const block = { xMin: -4.6, xMax: 5.0, D: 4.2, yBottom: -3.0 };          // the same block as in the two other cases

export const model = createCollision({
  shift0: 1.0, feed0: -1.0, lock: 0.55, tLock: 0.23, endSpeed: 0.55, rightShare: 0.5,
  left: { land: 0.06, sea: -0.34, shelf: 0.75, crust: 0.42, detach: 0.27, lid: 1.18, slant: 0.5, oceanLength: 1.2, oceanLid: 0.52 },
  thrusts: [{ root: -1.0, width: 0.75, slip: 0.55 }, { root: -1.9, width: 0.75, slip: 0.5 }, { root: -2.75, width: 0.75, slip: 0.4 }, { root: -3.5, width: 0.75, slip: 0.3 }],
  bend: [{ from: -0.9, to: 0.05, deg: 9 }, { from: 0, to: 1.0, deg: 14 }, { from: 0.8, to: 2.8, deg: 22 }],
  uplift: [0.18, 0.23], flex: 0.35, smoothGround: 0.17, smoothLabel: 0.14, fold: 0.012,
  right: {
    surface: (X) => lerp(-0.42, 0.065, smooth(-0.15, 0.62, X)), crust: () => 0.44, lid: 1.2, lidGrow: 0.32, push: 0.5, pushWidth: 5,
    edge: block.xMax, buoyancy: 1.75, from: -0.1, to: 1.1, ease: 0.6, easeFrom: 3.0, easeTo: 7.0, fold: { amp: 0.055, wave: 7 },
  },
  suture: { band: 0.05, reach: 1.5, mud: 0.13 },
  breakOff: { t: 0.30, pivot: [1.4, -0.7], speed: 4.0, drift: 0.4, turn: 24 },
});
const { K } = model;

// Relief maps. The labels of the ground (see collision.js) are the x of the maps.
const RANGE = { map: 'range', x0: -1.6, w: 8.6, z0: 0.60 * 3.2, zLen: 3.2, amp: 0.66, base: 0 };
const PLATEAU = { map: 'plateau', x0: 2.95, w: 6.2, z0: 1.6, zLen: 3.4, amp: 0.24, base: 0 };
// mean height of the map 'range' across the mountains, u = 0, 0.05 ... 1: the uplift already holds this rock, so part of it is taken off again
const RANGE_MEAN = [0, 0.003, 0.026, 0.06, 0.093, 0.131, 0.199, 0.32, 0.407, 0.497, 0.622, 0.643, 0.477, 0.327, 0.231, 0.175, 0.12, 0.063, 0.025, 0.005, 0];
const rangeMean = (u) => { const f = clamp(u, 0, 0.9999) * 20, i = Math.floor(f); return lerp(RANGE_MEAN[i], RANGE_MEAN[i + 1], f - i); };
const STRIKE = { amp: 0.09, seed: 5 }, PHASES = strikePhases(STRIKE);

const stages = [                                                            // the same time line as in the two other cases
  { t: 0, show: 0, key: 'before', focus: ['lithoContinent', 'crustContinent', 'asthenosphere'] },
  { t: 0.12, show: 0.40, key: 'meeting', focus: ['lithoContinent', 'seaFloorRemnant'] },
  { t: 0.50, show: 0.72, key: 'depth', focus: ['strata', 'fault', 'seaFloorRemnant'] },
  { t: 0.86, show: 1, key: 'landscape', focus: ['range', 'plateau', 'crustContinent'] },
];

export function createScene(ctx) {
  const rng = ctx.rng;

  // ---- earthquakes: every focus is a point of a fault, at the time when this fault slips ------------------------------------------------
  const quakes = [], QUAKE_LIFE = 0.07, QN = 20;
  for (let i = 0; i < QN; i++) {
    const t0 = model.p.tLock + 0.03 + (0.945 - model.p.tLock) * (i / (QN - 1)) + (rng() - 0.5) * 0.012, way = model.pushed(t0 + 0.004);
    let k = 0; while (k < K - 1 && way > model.faults[k].before + model.faults[k].slip) k++;
    const q = model.faults[k], deep = i % 3 === 1;                         // on the curved ramp, or further back on the flat fault below the mountains
    const s = deep ? lerp(q.root + 0.05, Math.min(q.root + 1.6, -0.35), 0.15 + 0.8 * rng()) : lerp(q.root, q.tip, 0.12 + 0.5 * rng());
    quakes.push({ t0, k, s, d: model.faultD(k, s), size: 0.55 + 0.45 * rng(), z: 0 });
  }

  // rock points that carry the labels of the two plates; rock leaves the picture or comes in on the way, so each stage has its own point
  const S_FAR = [[-3.95, 0], [-3.9, 0.46], [-3.4, 0.78]].map(([x, t]) => x - model.shift(t) - model.feed(t)), X_FAR = [[4.45, 0], [4.55, 0.46], [4.5, 0.78]].map(([x, t]) => model.columnAt(x - model.shift(t), t));
  const X1 = 9.2;                                                          // rock column that is still outside the block at the end
  const sheets = Array.from({ length: K }, (_, i) => K - 1 - i);           // painted from the front sheet to the back one, which lies on top
  const g = (n) => Math.round(n * (ctx.quality === 'low' ? 0.7 : 1));       // coarser grids on phones
  const spec = {
    bodies: [
      { id: 'rightLid', material: 'collisionB', nx: g(130), ny: 16, tex: true }, { id: 'scrap', material: 'collisionScrap', nx: g(90), ny: 14, tex: true },
      { id: 'left', material: 'collisionA', nx: g(280), ny: 34, tex: true }, ...sheets.map((k) => ({ id: 'sheet' + (k + 1), material: 'collisionA', nx: g(130), ny: 18, tex: true })),
      { id: 'seam', material: 'collisionSeam', nx: g(130), ny: 7 }, { id: 'right', material: 'collisionB', nx: g(260), ny: 24, tex: true }, { id: 'mud', material: 'collisionMud', nx: g(130), ny: 5 },
    ],
    melt: [], quakes: 6, marks: QN, plumes: 0,
  };

  function fillProfile(t, prof) {
    const S = model.solve(t), row1 = N * 4, row2 = N * 8, dx = (block.xMax - block.xMin) / (N - 1), age = lerp(0.62, 1, model.pushed(t) / model.total), shadow = smooth(0.1, 0.6, model.pushed(t));           // valleys need time to be cut; the back of the rising range dries out
    for (let i = 0; i < N; i++) {
      const xr = block.xMin + i * dx - S.shift, k = i * 4, lab = model.pick(S.label, xr), H = model.pick(S.H, xr), right = smooth(-0.6, 0.0, lab), sea = smooth(-0.02, -0.1, H);
      // Erosion cuts what has been lifted: the relief grows with the height of the ground, at the pace of the uplift. The dry land on the right has its low
      // hills, valleys and lakes from the start; the same ones become the mountains and basins of the plateau.
      const range = Math.pow(clamp((H - 0.062) / 0.165, 0, 1), 0.85) * age * S.on * (1 - smooth(-0.45, 0.7, lab));
      const plateau = right * lerp(0.28, 1, clamp((H - 0.066) / 0.10, 0, 1));
      prof[k] = H - RANGE.amp * range * 0.36 * rangeMean((lab - RANGE.x0) / RANGE.w + 0.5); prof[k + 1] = lab; prof[k + 2] = 0; prof[k + 3] = 1;
      prof[row1 + k] = range; prof[row1 + k + 1] = 0; prof[row1 + k + 2] = (1 - clamp(range, 0, 1)) * (1 - right) * lerp(1, 0.25, sea); prof[row1 + k + 3] = plateau * lerp(1, 0.25, sea);
      prof[row2 + k] = lerp(0.66, 0.12, Math.max(smooth(-1.0, -0.55, lab), shadow * smooth(-1.75, -1.25, lab))); prof[row2 + k + 1] = sea; prof[row2 + k + 2] = 0; prof[row2 + k + 3] = -1;
    }
  }

  function fillQuakes(t, list) {
    let n = 0;
    for (const q of quakes) {
      const age = (t - q.t0) / QUAKE_LIFE; if (age <= 0 || age >= 1 || n >= list.length) continue;
      focus(q, t, p2); const e = list[n++]; e.x = p2[0]; e.y = p2[1]; e.z = q.z; e.age = age; e.size = q.size;
    }
    for (; n < list.length; n++) list[n].size = 0;
  }
  /** Dots that stay at every focus: in the end they trace the faults. */
  function fillMarks(t, list) { quakes.forEach((q, i) => { const m = list[i]; m.size = smooth(q.t0, q.t0 + 0.012, t); if (m.size > 0) { focus(q, t, p2); m.x = p2[0]; m.y = p2[1]; } }); }
  const p2 = [0, 0], p3 = [0, 0];
  /** The focus stays on the rock below the fault; later faults may carry that rock on. */
  function focus(q, t, out) { model.solve(t); if (q.k < K - 1) { model.carry(q.k + 1, q.s, q.d, out); return model.onPlate(out[0], out[1], out); } return model.onPlate(q.s, q.d, out); }
  /** A point inside sheet k: along = 0..1 from its tip to its back, down = 0..1 from its top to the fault below. */
  function inSheet(k, along, down, t, out) {
    model.solve(t); const [a, b] = model.ranges[k], s = lerp(a, b, along); model.carry(k, s, lerp(model.sheetTopD(k, s), model.faultD(k, s), down), out); return model.onPlate(out[0], out[1], out);
  }

  return {
    id: 'himalaya', block, duration: 26, water: true, stages, spec, model, snowLine: 0.37, land: { lakes: 1, rivers: 1 }, calm: 1, murk: 1.5,
    relief: { A: RANGE, C: { map: 'hills', x0: -2.9, w: 6.0, z0: 0.4, zLen: 3.4, amp: 0.1, base: 0.28 }, D: PLATEAU,
      E: { map: 'plateau', x0: 0, w: 2.9, z0: 0.3, zLen: 1.4, amp: 0.07, base: 0.35 } },                      // small ridges and gullies on the slopes of the range
    mustLabel: 'seaFloorRemnant',                                          // shown on a phone even when the labels are off: without a name the scrap could pass for a sinking continent
    strike: STRIKE,
    cameras: {
      main: { pos: [5.0, 7.2, 13.4], target: [0.2, -1.0, -1.9], fit: true },
      section: { pos: [0.75, 0.012, 9.6], target: [0.75, -0.80, 0], fit: false },
      range: { pos: [-5.6, 1.75, 3.9], target: [-0.35, 0.1, -1.35], fit: false },
      sheets: { pos: [-0.75, 0.42, 4.4], target: [-0.5, -0.1, 0], fit: false },
    },
    update(t, frame) {
      const b = frame.bodies; let n = 0;
      fillRightLid(model, b[n++], t, { X1 }); fillScrap(model, b[n++], t, {}); fillFoot(model, b[n++], t, { sLeft: -8.3 });
      for (const k of sheets) fillSheet(model, b[n++], t, k);
      fillSeam(model, b[n++], t); fillRightCrust(model, b[n++], t, { X1 }); fillMud(model, b[n++], t);
      fillProfile(t, frame.profile); fillQuakes(t, frame.quakes); fillMarks(t, frame.marks);
      frame.water.level = 0;
    },
    /** Slow flow of the hot rock: drawn along by the left plate, and down with the sinking scrap. */
    flow(x, y, t, out) {
      const S = model.solve(t); model.scrapPos(0.8, 0.5, t, p3);
      const v = 2.6 * Math.exp(-Math.max(-y - 1.2, 0) / 0.6) * (1 - smooth(-0.6, 0.6, x - S.shift - S.feed)), dx = x - p3[0], dy = y - p3[1], near = Math.exp(-(dx * dx + dy * dy) / 0.8) * smooth(0.02, 0.3, t);
      out[0] = v + near * (0.8 - 2.2 * dy); out[1] = -near * (2.6 - 2.2 * Math.abs(dx)) + 0.25 * Math.sin(x * 1.3) * Math.exp(-Math.max(y + 2.2, 0)); return out;
    },
    labels(t) {
      const S = model.solve(t), out = [], left = (s, d) => model.onPlate(s, d, [0, 0]), add = (key, p, side, id) => out.push({ key, id, x: p[0], y: p[1], z: 0, side });
      const m = t < 0.46 ? 0 : t < 0.78 ? 1 : 2, sL = S_FAR[m], Xr = X_FAR[m], xR = model.columnX(Xr, t), cr = model.crust0(Xr) / model.lambda(Xr, t), topR = model.rightTop(Xr, xR, t);
      add('lithoContinent', left(sL, 0.95), 'bottom', 'lithoLeft'); add('lithoContinent', [xR + S.shift, topR - cr - 0.60], 'bottom', 'lithoRight');
      add('crustContinent', left(sL - 0.25, 0.3), 'left', 'crustLeft'); add('crustContinent', [xR + S.shift + 0.2, topR - 0.7 * cr], 'right', 'crustRight');
      add('asthenosphere', [-2.9, -2.1], 'bottom');
      model.scrapPos(0.35, 0.60, t, p3); if (p3[1] > block.yBottom + 0.1) add('seaFloorRemnant', [...p3], 'left');
      if (t > 0.12) add('strata', inSheet(1, 0.5, 0.45, t, [0, 0]), 'top');
      if (t > 0.3) { const k = t < 0.5 ? 0 : t < 0.75 ? 1 : 2, q = model.faults[k], s = lerp(q.root, q.tip, 0.42), p = [0, 0]; focus({ k, s, d: model.faultD(k, s) }, t, p); add('fault', p, 'left'); }
      if (t > 0.55) { out.push({ key: 'range', x: S.shift - 0.82 + bow(-0.9, PHASES), y: null, z: -0.9, side: 'top' }); out.push({ key: 'plateau', x: 3.0 + bow(-1.1, PHASES), y: null, z: -1.1, side: 'top' }); }
      let now = null; for (const q of quakes) { const age = (t - q.t0) / QUAKE_LIFE; if (age > 0 && age < 1.1) now = q; }
      if (now) add('focus', focus(now, t, [0, 0]), 'bottom');
      return out;
    },
    /** Speed and direction of the rock at two places, now: the arrows get shorter as the plates slow down. */
    arrows(t) {
      const k = 0.34, h = 1e-3, t0 = Math.max(t - h, 0), t1 = Math.min(t + h, 1), S = model.solve(t), s = -2.75 - S.shift - S.feed, xr = 3.65 - S.shift, X = model.columnAt(xr, t);
      const left = (q, o) => { model.solve(q); return model.onPlate(s, 0.62, o); }, a = left(t, [0, 0]), b0 = left(t0, [0, 0]), b1 = left(t1, [0, 0]), at = (q) => model.columnX(X, q) + model.shift(q);
      model.solve(t); const cr = model.crust0(X) / model.lambda(X, t);
      return [{ x: a[0], y: a[1], z: 0, dx: ((b1[0] - b0[0]) / (t1 - t0)) * k, dy: 0, dz: 0 }, { x: 3.65, y: model.rightTop(X, xr, t) - cr - 0.36, z: 0, dx: ((at(t1) - at(t0)) / (t1 - t0)) * k, dy: 0, dz: 0 }];
    },
  };
}
