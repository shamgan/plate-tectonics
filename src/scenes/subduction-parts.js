// What the two subduction scenes (andes, mariana) share: surface profile of the sinking plate, earthquakes, melt, eruption columns.
import { clamp, lerp, smooth } from '../kin/util.js';
import { bow } from '../kin/strike.js';
import { columnLabel, pathAt, pathLAtY } from '../kin/subduction.js';

export const PROFILE_COLUMNS = 512;

/** Rock column with a given label (see columnLabel). */
export function columnWithLabel(model, label) { let a = model.Xtoe, b = a + 9; for (let i = 0; i < 50; i++) { const m = (a + b) / 2; if (columnLabel(model, m) < label) a = m; else b = m; } return (a + b) / 2; }

/**
 * Returns fill(t, profile). Left of the plate boundary every column shows the sinking plate; right of it `upper(t, X, label, out)` fills
 * out = {A, B, C, D, green, sediment, heat} for the rock column X of the overriding plate.
 */
export function makeProfile({ model, block, floorWeight = 1, upper }) {
  const N = PROFILE_COLUMNS, { lMin, X: PX } = model.path, dx = (block.xMax - block.xMin) / (N - 1), p3 = [0, 0, 0], o = {};
  let hint = 0;
  const lOf = (xr) => {                                                     // same as pathLAtX, but fast for growing x'
    if (xr <= PX[0]) return lMin + (xr - PX[0]);
    if (hint >= PX.length - 1 || PX[hint] > xr) hint = 0;
    while (PX[hint + 1] < xr) hint++;
    return lMin + (hint + (xr - PX[hint]) / (PX[hint + 1] - PX[hint])) * 0.01;
  };
  return (t, prof) => {
    const row1 = N * 4, row2 = N * 8, sh = model.shift(t), xt = model.toeX(t), L = model.feed(t);
    for (let i = 0; i < N; i++) {
      const x = block.xMin + i * dx, xr = x - sh, k = i * 4;
      if (x < xt) {
        const l = lOf(xr), fill = smooth(xt - 0.32, xt, x);
        const seam = x + dx >= xt ? clamp((xt - x) / dx, 0, 0.99) : 0;      // where the plate boundary lies inside this column
        prof[k] = pathAt(model.path, l, p3)[1]; prof[k + 1] = l - L; prof[k + 2] = 0; prof[k + 3] = seam;
        prof[row1 + k] = 0; prof[row1 + k + 1] = 0; prof[row1 + k + 2] = 0; prof[row1 + k + 3] = floorWeight * (1 - 0.75 * fill);
        prof[row2 + k] = 0; prof[row2 + k + 1] = 0.35 + 0.65 * fill; prof[row2 + k + 2] = 0; prof[row2 + k + 3] = -1;
      } else {
        const X = model.columnAt(xr, t), lab = columnLabel(model, X); upper(t, X, lab, o);
        prof[k] = model.columnTop(X, t); prof[k + 1] = lab; prof[k + 2] = 0; prof[k + 3] = 1;
        prof[row1 + k] = o.A; prof[row1 + k + 1] = o.B; prof[row1 + k + 2] = o.C; prof[row1 + k + 3] = o.D;
        prof[row2 + k] = o.green; prof[row2 + k + 1] = o.sediment; prof[row2 + k + 2] = o.heat; prof[row2 + k + 3] = -1;
      }
    }
  };
}

const QUAKE_LIFE = 0.07;

/** Earthquakes: every one belongs to a rock point of the sinking plate and moves with it. They start at the trench and reach deeper with time. */
export function makeQuakes({ model, rng, count = 20, from = 0.25 }) {
  const p2 = [0, 0], quakes = [];
  for (let i = 0; i < count; i++) {
    const k = i / (count - 1), t0 = from + (0.98 - from) * k + (rng() - 0.5) * 0.012;
    const L = model.feed(t0), lToe = model.toeL(t0), first = lToe + 0.06, last = L - 0.42;       // from the trench down to where the plate is still whole
    const l = lerp(first, last, [0.2, 0.8, 0.05, 1, 0.5, 0.9, 0.3, 0.65][i % 8]), inside = i % 3 === 2;
    quakes.push({ t0, s: l - L, d: inside ? 0.1 + 0.14 * rng() : 0.0, size: 0.6 + 0.4 * rng(), z: 0 });
  }
  return {
    count,
    /** Dots that stay at every focus after the shock, so that the pattern can build up. */
    marks(t, list) {
      quakes.forEach((q, i) => { const m = list[i]; m.size = smooth(q.t0, q.t0 + 0.012, t); if (m.size > 0) { model.slabPos(q.s, q.d, t, p2); m.x = p2[0]; m.y = p2[1]; } });
    },
    fill(t, list) {
      let n = 0;
      for (const q of quakes) {
        const age = (t - q.t0) / QUAKE_LIFE; if (age <= 0 || age >= 1 || n >= list.length) continue;
        model.slabPos(q.s, q.d, t, p2); const e = list[n++]; e.x = p2[0]; e.y = p2[1]; e.z = q.z; e.age = age; e.size = q.size;
      }
      for (; n < list.length; n++) list[n].size = 0;
    },
    /** Position of the most recent earthquake, or null. */
    latest(t) { let now = null; for (const q of quakes) { const age = (t - q.t0) / QUAKE_LIFE; if (age > 0 && age < 1.1 && t > 0.2) now = q; } return now && model.slabPos(now.s, now.d, t, [0, 0]); },
  };
}

/**
 * Melt that starts just above the sinking plate, rises as separate drops, gathers in thin sheets at the base of the crust and in a flat chamber
 * in the crust, and goes up through cracks. X = rock column of the volcano, depths = plate-top depths between which melt forms.
 */
export function makeMelt({ model, rng, X, depths, chamberD, top, spread = 0.2, on = { drops: 0.4, sill: [0.47, 0.7], chamber: [0.56, 0.86], dikes: [0.55, 0.63, 0.7, 0.82] } }) {
  const { path } = model, p2 = [0, 0], p3 = [0, 0, 0], mohoD = model.crust0(X), drops = [], DROPS = 190, RISE = 0.17;
  const lMelt0 = pathLAtY(path, depths[0]), lMelt1 = pathLAtY(path, depths[1]);
  for (let i = 0; i < DROPS; i++) {
    const g = (rng() + rng()) / 2;
    drops.push({ g, birth: on.drops + (1 - on.drops) * ((i + rng()) / DROPS), off: rng(), w1: rng() * 6.28, w2: rng() * 6.28, r: 0.0080 + 0.0110 * rng() * rng(), to: (rng() + rng() - 1), rise: RISE * (0.8 + 0.5 * rng()) });
  }
  const lens = (n, w, h, r0, r1) => Array.from({ length: n }, () => {
    const a = rng() * 6.283, q = Math.sqrt(rng());
    return { x: Math.cos(a) * q * w, y: Math.sin(a) * q * h * (1 - 0.5 * q), r: lerp(r0, r1, rng()), k: q };
  });
  // a flat chamber, hottest in the middle: more and bigger drops toward its centre
  const chamberPts = lens(70, spread, 0.045, 0.012, 0.026).map((p) => ({ ...p, r: p.r * (1.25 - 0.55 * p.k) }));
  // thin lenses at the base of the crust: different length, height and tilt
  const sillPts = [];
  for (let i = 0; i < 6; i++) {
    const cx = (rng() * 2 - 1) * spread * 1.25, cy = (rng() - 0.35) * 0.075, len = spread * (0.18 + 0.42 * rng()), tilt = (rng() - 0.5) * 0.45, thick = 0.0052 + 0.0045 * rng(), n = Math.round(10 + (len / spread) * 26);
    for (let j = 0; j < n; j++) { const u = (j / (n - 1)) * 2 - 1, e = Math.sqrt(1 - u * u * 0.92); sillPts.push({ x: cx + u * len, y: cy + u * len * tilt + (rng() - 0.5) * 0.004, r: thick * e, k: Math.min(Math.abs(cx) / (spread * 1.3) * 0.6 + Math.abs(u) * 0.4, 1) }); }
  }
  // cracks: a jagged line that wanders and comes back to its end point, and a width that keeps changing
  const crack = (n, jag) => {
    const pts = []; let x = 0, r = 1;
    for (let i = 0; i < n; i++) { x += (rng() - 0.5) * jag; r = clamp(r + (rng() - 0.5) * 0.8, 0.35, 1.6); pts.push({ x, r }); }
    const e = pts[n - 1].x; pts.forEach((p, i) => { p.x -= (e * i) / (n - 1); }); return pts;
  };
  const dikes = [
    { from: 'sill', x0: -0.05, x1: -0.03, pts: crack(80, 0.012), on: on.dikes[0], r: 0.0044 },
    { from: 'sill', x0: 0.12, x1: 0.07, pts: crack(80, 0.012), on: on.dikes[1], r: 0.0037 },
    { from: 'chamber', x0: 0.0, x1: 0.0, pts: crack(170, 0.007), on: on.dikes[2], r: 0.0043 },
    { from: 'chamber', x0: 0.09, x1: 0.15, pts: crack(150, 0.009), on: on.dikes[3], r: 0.0031 },
  ];
  return {
    mohoD, chamberD,
    spec: [{ kind: 'droplets', max: DROPS }, { kind: 'chamber', max: chamberPts.length + sillPts.length }, { kind: 'dike', max: dikes.reduce((n, d) => n + d.pts.length, 0) }],
    fill(t, melt) {
      const sh = model.shift(t), L = model.feed(t), xa = model.columnX(X, t);
      model.upperPos(X, mohoD, t, p2); const yMoho = p2[1] - 0.03;
      model.upperPos(X, chamberD, t, p2); const yCh = p2[1], xw = p2[0];
      let n = 0, pts = melt[0].pts;                                         // drops
      for (const q of drops) {
        const age = (t - q.birth) / q.rise, l = lerp(lMelt0, lMelt1, q.g);
        if (age <= 0 || age >= 1.12 || L < l + 0.4) continue;               // the plate must be there first
        pathAt(path, l, p3);
        const x0 = p3[0] - 0.02, y0 = p3[1] + 0.035, k = Math.pow(Math.min(age, 1), 1.25), xEnd = xa + q.to * spread;
        const sway = (Math.sin(q.w1 + k * 5) * 0.025 + Math.sin(q.w2 + k * 11) * 0.01) * smooth(0, 0.3, k);
        const y = lerp(y0, yMoho, k), x = lerp(x0, xEnd, k * k * (3 - 2 * k)) + sway;
        const size = smooth(0, 0.18, age) * (1 - smooth(1, 1.12, age));
        pts[n * 3] = x + sh; pts[n * 3 + 1] = y; pts[n * 3 + 2] = q.r * size * (0.7 + 0.6 * k); n++;
      }
      melt[0].count = n; melt[0].intensity = 1;
      n = 0; pts = melt[1].pts;                                             // chamber in the crust, thin sheets at the base of the crust
      const g1 = smooth(on.chamber[0], on.chamber[1], t), g2 = smooth(on.sill[0], on.sill[1], t);
      for (const q of chamberPts) { const s = smooth(q.k * 0.7, q.k * 0.7 + 0.3, g1); if (s <= 0) continue; pts[n * 3] = xw + q.x * (0.5 + 0.5 * g1); pts[n * 3 + 1] = yCh + q.y * (0.4 + 0.6 * g1); pts[n * 3 + 2] = q.r * s; n++; }
      for (const q of sillPts) { const s = smooth(q.k * 0.7, q.k * 0.7 + 0.3, g2); if (s <= 0) continue; pts[n * 3] = xw + q.x; pts[n * 3 + 1] = yMoho + q.y; pts[n * 3 + 2] = q.r * s; n++; }
      melt[1].count = n; melt[1].intensity = 1;
      n = 0; pts = melt[2].pts;                                             // cracks open from the bottom to the top
      for (const d of dikes) {
        const open = clamp((t - d.on) / 0.07, 0, 1); if (open <= 0) continue;
        const a = d.from === 'sill' ? yMoho : yCh + 0.03, b = d.from === 'sill' ? yCh - 0.03 : top, m = d.pts.length;
        for (let i = 0; i < m; i++) {
          const k = i / (m - 1); if (k > open) break;
          const p = d.pts[i], pulse = 0.72 + 0.28 * Math.sin(k * 9 - t * 160 + d.on * 40);
          pts[n * 3] = xw + lerp(d.x0, d.x1, k) + p.x; pts[n * 3 + 1] = lerp(a, b, k); pts[n * 3 + 2] = d.r * p.r * pulse * smooth(0, 0.15, open - k + 0.1); n++;
        }
      }
      melt[2].count = n; melt[2].intensity = 1;
    },
  };
}

/** Volcano summits of a relief map: {u, v} in the map -> {label, z} in the scene. place = the relief entry of the scene {x0, w, z0, zLen}. */
export const summitsOf = (list, place) => list.map((s) => ({ ...s, label: place.x0 + (s.u - 0.5) * place.w, z: place.z0 - s.v * place.zLen }));

/** Eruption columns that stay on their summits. sites = [{label, z, on, strength, seed}] */
export function makePlumes({ model, sites, phases }) {
  for (const s of sites) s.X = columnWithLabel(model, s.label);
  return (t, list) => sites.forEach((s, i) => {
    const q = list[i]; q.x = model.columnX(s.X, t) + model.shift(t) + bow(s.z, phases); q.z = Math.min(s.z, -0.01); q.seed = s.seed; q.strength = s.strength * smooth(s.on, s.on + 0.1, t);
  });
}
