// S4: two oceanic plates part at a mid-ocean ridge (example: the Mid-Atlantic Ridge, a slow ridge with a deep valley along its axis).
// All motion comes from src/kin/spreading.js; this file sets the numbers, the surface profile, melt, earthquakes, marked rocks, labels.
import { clamp, lerp, smooth } from '../kin/util.js';
import { bow, strikePhases } from '../kin/strike.js';
import { createSpreading, ageBands, fillRidgeGrid } from '../kin/spreading.js';

const N = 512;
const block = { xMin: -4.6, xMax: 4.6, D: 3.8, yBottom: -2.45 };

export const model = createSpreading({
  rate: 3.0, half: block.xMax, crest: 0.0, subside: 0.80,
  valley: { depth: 0.40, floor: 0.17, shoulder: 0.84 },
  plate: { atAxis: 0.10, atEdge: 0.80, crust: 0.125 },
});
const BANDS = ageBands(model.p.rate, block.xMax, [0.34, 0.58, 0.27, 0.46, 0.70, 0.30, 0.50, 0.38, 0.64, 0.28, 0.54, 0.42]);

// Photos and relief maps are looked up by a label that is different on the two plates, so one side is not a mirrored copy of the other.
export const label = (side, q) => (side > 0 ? 20 + q : 61.7 + q);
const STRIKE = { amp: 0.055, seed: 5 }, PHASES = strikePhases(STRIKE);

// The marked rocks, in pairs, equally far from the axis. 1 and 2 rest on the floor of the valley when the run begins. 3 and 4 are made during the run:
// a mound of lava swells out of the axis, cools down to rock, gets its number and rides away on the new floor.
const Z = -0.62, R = 0.135;
export const MARKERS = [{ side: -1, q: 0.36, num: 1 }, { side: 1, q: 0.36, num: 2 }, { side: -1, q: -0.84, num: 3 }, { side: 1, q: -0.84, num: 4 }].map((m) => ({ ...m, z: Z, r: R, born: m.q < 0 ? model.birth(m.q) : -9 }));
/** Highest place of the ridge: the shoulders of the valley. */
const CREST = (() => { let best = 0; for (let x = 0; x < 2; x += 0.01) if (model.surface(x) > model.surface(best)) best = x; return best; })();

// Relief: fault blocks ('rift') and the hummocky lava between them ('pillow'). u, v = flat places of the map on which the marked rocks stand.
const W = 7 * 1.16, ZL = 3.5 * 1.16, at = (m, u, v) => ({ map: 'rift', w: W, zLen: ZL, amp: 0.262, base: 0.41, x0: label(m.side, m.q) - (u - 0.5) * W, z0: v * ZL + m.z });

// t = when the stage begins; show = where its button goes: a moment at which the caption can be answered; focus = labels a narrow picture shows
const stages = [
  { t: 0, show: 0, key: 'ridge', focus: ['marker1', 'marker2', 'ridge'] },
  { t: 0.08, show: 0.5, key: 'moving', focus: ['marker1', 'marker2', 'magma'] },
  { t: 0.72, show: 1, key: 'ages', focus: ['marker1', 'marker2', 'ridge'] },
];

export function createScene(ctx) {
  const rng = ctx.rng, axisY = model.surface(0), crust = model.p.plate.crust, yLens = axisY - 0.098;

  // ---- melt ---------------------------------------------------------------------------------------------------------------
  // Droplets form where hot mantle rises: in a triangle under the axis. They drift up and inward, along the sides of the triangle.
  const yTop = axisY - crust - 0.01, yLow = -1.92, HALF = 0.92, DROPS = 820, drops = [];
  for (let i = 0; i < DROPS; i++) {
    const s = rng() * 2 - 1, deep = rng() ** 0.6;
    drops.push({ s: Math.sign(s) * Math.abs(s) ** 1.15, from: lerp(yTop - 0.35, yLow, deep), birth: -0.26 + 1.26 * ((i + rng()) / DROPS), rise: 0.15 + 0.10 * rng() * (0.5 + deep), w1: rng() * 6.28, w2: rng() * 6.28, r: 0.0030 + 0.0042 * rng() * rng() });
  }
  // the lens: points so close to each other that they join to one flat, smooth body
  const lens = Array.from({ length: 72 }, (_, i) => { const u = (i / 71) * 2 - 1; return { x: u * 0.145 + 0.010, y: 0.003 * Math.sin(u * 2.1 + 0.6), r: 0.0014 + 0.0068 * Math.sqrt(1 - u * u) }; });
  const throat = Array.from({ length: 30 }, (_, i) => { const k = i / 29; return { k, x: 0.016 * Math.sin(k * 5 + 1) * (1 - k) + 0.02 * k, r: 0.0018 + 0.0012 * Math.sin(k * 3.1) }; });
  // Cracks filled with melt: short, one after another, always at the axis. Each one freezes while the plates carry it off.
  const DIKES = 26, SLOTS = 3, GLOW = 0.05, NP = 26;
  const dikes = Array.from({ length: DIKES }, (_, i) => {
    const pts = []; let x = 0; for (let j = 0; j < NP; j++) { x += (rng() - 0.5) * 0.007; pts.push({ x, r: 0.6 + 0.6 * rng() }); }
    return { t0: -0.03 + 1.02 * ((i + 0.35 * rng()) / DIKES), side: i % 2 ? 1 : -1, x0: (i % 2 ? 1 : -1) * 0.09 * rng(), top: 0.55 + 0.65 * rng(), pts };
  });

  // ---- earthquakes: small and shallow, on the faults of the valley walls ------------------------------------------------------
  const QN = 18, QUAKE_LIFE = 0.042;
  const quakes = Array.from({ length: QN }, (_, i) => {
    const a = 0.10 + 0.42 * rng(), side = rng() < 0.5 ? -1 : 1, t0 = 0.015 + 0.955 * ((i + 0.6 * rng()) / QN);
    return { t0, side, q: a - model.run(t0), d: 0.05 + 0.15 * rng(), size: 0.5 + 0.3 * rng() };
  });

  const spec = {
    bodies: [{ id: 'left', material: 'oceanicRidge', nx: 150, ny: 26 }, { id: 'right', material: 'oceanicRidge', nx: 150, ny: 26 }],
    melt: [{ kind: 'droplets', max: DROPS }, { kind: 'chamber', max: lens.length + throat.length }, ...Array.from({ length: SLOTS }, () => ({ kind: 'dike', max: NP }))],
    quakes: 6, plumes: 0, stones: MARKERS.length,
  };

  function fillProfile(t, prof) {
    const row1 = N * 4, row2 = N * 8, dx = (block.xMax - block.xMin) / (N - 1), run = model.run(t);
    for (let i = 0; i < N; i++) {
      const x = block.xMin + i * dx, side = x < 0 ? -1 : 1, a = Math.abs(x), k = i * 4, w = model.faulted(x) * (1 - 0.5 * smooth(0.85, 2.0, a));       // when a block has left the valley the plate bends back and half of the step is lost
      prof[k] = model.surface(x); prof[k + 1] = label(side, a - run); prof[k + 2] = 0;
      prof[k + 3] = side < 0 ? (x + dx >= 0 ? clamp(-x / dx, 0, 0.99) : 0) : 1;                         // the axis lies between two columns
      prof[row1 + k] = 0; prof[row1 + k + 1] = 0.78 - 0.50 * smooth(0.2, 1.3, a) - 0.12 * smooth(1.5, 4.2, a); prof[row1 + k + 2] = side > 0 ? w : 0; prof[row1 + k + 3] = side < 0 ? w : 0;
      prof[row2 + k] = 0; prof[row2 + k + 1] = smooth(0.4, 4.2, a);                                       // mud settles slowly: the older, the more
      prof[row2 + k + 2] = Math.exp(-((a / 0.085) ** 2)); prof[row2 + k + 3] = model.age01(x);
    }
  }

  function fillMelt(t, melt) {
    let n = 0, pts = melt[0].pts;
    for (const q of drops) {
      const age = (t - q.birth) / q.rise; if (age <= 0 || age >= 1) continue;
      const k = age ** 1.15, y = lerp(q.from, yTop, k), open = (yTop - y) / (yTop - yLow);                 // open = half width of the triangle at this height
      const sway = (Math.sin(q.w1 + k * 6) * 0.022 + Math.sin(q.w2 + k * 13) * 0.008) * Math.min(1, open * 4);
      const size = smooth(0, 0.2, age) * (1 - smooth(0.93, 1, age));
      pts[n * 3] = q.s * HALF * open + sway; pts[n * 3 + 1] = y; pts[n * 3 + 2] = q.r * size * (0.75 + 0.55 * k); n++;
    }
    melt[0].count = n; melt[0].intensity = 1;
    n = 0; pts = melt[1].pts; const breathe = 0.94 + 0.06 * Math.sin(t * 47);
    for (const q of lens) { pts[n * 3] = q.x * breathe; pts[n * 3 + 1] = yLens + q.y; pts[n * 3 + 2] = q.r * breathe; n++; }
    for (const q of throat) { pts[n * 3] = q.x; pts[n * 3 + 1] = lerp(yTop, yLens - 0.01, q.k); pts[n * 3 + 2] = q.r * (0.8 + 0.2 * Math.sin(t * 120 - q.k * 6)); n++; }
    melt[1].count = n; melt[1].intensity = 1;
    for (let s = 0; s < SLOTS; s++) { melt[2 + s].count = 0; melt[2 + s].intensity = 0; }
    for (let i = 0; i < DIKES; i++) {
      const d = dikes[i], age = (t - d.t0) / GLOW; if (age <= 0 || age >= 1) continue;
      const m = melt[2 + (i % SLOTS)], cool = 1 - smooth(0.35, 1, age), open = smooth(0, 0.22, age), x = d.x0 + d.side * model.run(t - d.t0) * smooth(0, 1, age); n = 0;
      for (let j = 0; j < NP; j++) {
        const k = j / (NP - 1); if (k > open) break;
        m.pts[n * 3] = x + d.pts[j].x; m.pts[n * 3 + 1] = lerp(yLens + 0.008, axisY + 0.02, k * d.top); m.pts[n * 3 + 2] = 0.0021 * d.pts[j].r * (0.35 + 0.65 * cool); n++;
      }
      m.count = n; m.intensity = 0.95 * cool;
    }
  }

  function fillQuakes(t, list) {
    let n = 0;
    for (const q of quakes) {
      const age = (t - q.t0) / QUAKE_LIFE; if (age <= 0 || age >= 1 || n >= list.length) continue;
      const e = list[n++]; e.x = model.xOf(q.side, q.q, t); e.y = model.surface(e.x) - q.d; e.z = 0; e.age = age; e.size = q.size;
    }
    for (; n < list.length; n++) list[n].size = 0;
  }

  /** Where a marked rock stands. y comes from the height map of the engine, so it always rests on the ground. */
  let stones = [];
  const markerX = (m, t) => {
    const at = model.xOf(m.side, m.q, t), b = bow(m.z, PHASES); let x = at + b;
    for (let i = 0; i < 6; i++) x = at + b * smooth(0, 1.4, x - block.xMin) * (1 - smooth(-1.4, 0, x - block.xMax));       // the axis runs straight at the edges of the block
    return x;
  };
  return {
    id: 'opening', block, duration: 24, water: true, stages, spec, model,
    relief: {
      B: { map: 'pillow', w: 5.3, zLen: 2.65, x0: 1.1, z0: 0.9, amp: 0.150, base: 0.33 },
      C: at(MARKERS[1], 0.207, 0.582), D: at(MARKERS[0], 0.535, 0.578),
    },
    strike: STRIKE, sun: [-0.40, 0.74, 0.54], sky: [0.64, 0.69, 0.82],                          // high and half along the ridge, so that both flanks look alike
    ridge: { half: block.xMax, rate: model.p.rate, bands: BANDS, apex: [0, yTop] },          // switches on the sea-floor shading, the age bands and the rocks (engine/ridge.js)
    sea: { front: 0.03, back: 0.20, from: -1.0, to: -3.8 },                 // clear water: how strongly it colours at the front edge and at the back
    cameras: {
      main: { pos: [2.6, 8.6, 11.0], target: [0, -0.8, -1.7], fit: true, tall: { pos: [1.6, 11.2, 8.4], target: [0, -0.8, -1.7], fit: true, exact: true } },
      section: { pos: [0, 0.95, 9.6], target: [0, -0.80, 0], fit: true, exact: true, block: { ...block, D: 0 } },       // the whole front, on every screen
      rift: { pos: [0.9, 1.05, 2.5], target: [0.02, -0.42, -0.55], fit: false },
    },
    update(t, frame) {
      fillProfile(t, frame.profile);
      fillRidgeGrid(model, frame.bodies[0], t, { side: -1, label }); fillRidgeGrid(model, frame.bodies[1], t, { side: 1, label });
      fillMelt(t, frame.melt); fillQuakes(t, frame.quakes);
      for (let i = 0; i < MARKERS.length; i++) {
        const m = MARKERS[i], s = frame.stones[i], age = t - m.born;
        s.x = age < 0 ? 0 : markerX(m, t); s.z = m.z; s.num = m.num; s.r = age < 0 ? 0 : m.r * smooth(0, 0.06, age); s.heat = 1 - smooth(0.015, 0.075, age); s.room = Math.max(model.distance(m.q, t), 0) / 1.12;
      }
      stones = frame.stones;
      frame.water.level = 0;
    },
    flow: (x, y, t, out) => model.mantleFlow(x, y, out),
    labels(t) {
      const out = [], a = (side, q, d) => { const p = model.pos(side, q, d, t); return { x: p[0], y: p[1], z: 0 }; };
      const zr = -3.3, xr = bow(zr, PHASES), yr = model.surface(CREST) + 0.17, wr = 1.55;                       // the whole swell is the ridge, not only the valley in it
      out.push({ key: 'ridge', x: xr, y: yr, z: zr, side: 'top', bracket: [{ x: xr - wr, y: yr, z: zr }, { x: xr + wr, y: yr, z: zr }] });
      // rock points that carry the labels; the plates leave the picture on the way, so a younger point takes over on the way
      const late = t >= 0.5;
      const ql = 0.80 - Math.min(Math.floor(t * 3), 2), xl = model.xOf(1, ql, t), l0 = { x: xl, y: null, z: 0 }, l1 = { x: xl, y: model.base(xl), z: 0 };              // crust AND the mantle part under it
      out.push({ key: 'lithoOcean', x: xl, y: model.surface(xl) - 0.62 * model.thickness(xl), z: 0, side: 'right', bracket: [l0, l1] }, { key: 'crustOcean', ...a(-1, late ? -0.30 : 1.20, 0.07), side: 'left' });
      out.push({ key: 'asthenosphere', x: -2.7, y: -1.75, z: 0, side: 'bottom' }, { key: 'magma', x: 0.10, y: yLens - 0.42, z: 0, side: 'bottomRight' });
      for (const r of this.rocks()) if (r.heat < 0.2) out.push({ key: 'marker' + r.num, text: 'marker', suffix: ' ' + r.num, ...r, side: 'top' });
      let now = null; for (const q of quakes) { const age = (t - q.t0) / QUAKE_LIFE; if (age > 0 && age < 1.6) now = q; }                          // the most recent earthquake
      if (now) { const x = model.xOf(now.side, now.q, t); out.unshift({ key: 'focus', x, y: model.surface(x) - now.d, z: 0, side: now.side < 0 ? 'bottomLeft' : 'bottomRight' }); }                     // first in the row: its line must stay short and keep away from the melt
      return out;
    },
    /** The marked rocks as they are drawn now: centre and radius. Labels keep clear of them; a narrow picture shows their numbers as text. */
    rocks: () => stones.filter((s) => s.size > 0).map((s) => ({ x: s.x, y: s.y + 0.60 * s.size, z: s.z, r: s.size, num: s.num, heat: s.heat })),
    arrows(t) {
      const y = (x) => model.surface(x) - 0.34, v = 0.9, out = [];
      for (const s of [-1, 1]) out.push({ x: s * 2.4, y: y(2.4), z: 0, dx: s * v, dy: 0, dz: 0 });
      return out;
    },
  };
}
