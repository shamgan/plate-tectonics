// S1: oceanic plate meets continental plate (example: the Andes).
// All motion comes from src/kin/subduction.js; this file sets the numbers, the surface profile, melt, earthquakes, plumes, labels.
import { clamp, lerp, smooth } from '../kin/util.js';
import { bow, strikePhases } from '../kin/strike.js';
import { makePath, pathAt, createSubduction, fillSlabGrid, fillUpperGrid } from '../kin/subduction.js';
import { columnWithLabel, makeMelt, makePlumes, makeProfile, makeQuakes, summitsOf } from './subduction-parts.js';

const block = { xMin: -4.6, xMax: 5.0, D: 4.2, yBottom: -3.0 };

export const path = makePath({
  yFloor: -0.34,
  dips: [
    { from: -0.9, to: -0.1, deg: -1.6 },   // slight outer rise before the bend
    { from: -0.1, to: 1.25, deg: 19.6 },
    { from: 1.25, to: 4.3, deg: 23 },      // steeper with depth, up to 41 degrees
  ],
});
const toe0 = 1.0, toeY = pathAt(path, toe0, [0, 0, 0])[1], s0 = smooth(-0.35, 0.8, 0);

export const model = createSubduction({
  path,
  feed0: 1.75, feed1: 5.6,                 // at the start the plates already touch: the ocean plate reaches under the edge of the continent
  shift0: -0.6, retreat: 1.35,             // the trench moves to the left, so both plates travel equally fast on the screen
  plate: { thickness: 0.72, crust: 0.11 },
  upper: {
    toe0, toe1: 1.6, toeEnd: 0.4, toeSpread: 2.4,
    shorten: 1.3, sFrom: 1.15, sTo: 5.4,
    surface: (q) => lerp(toeY, -0.1, (smooth(-0.35, 0.8, q) - s0) / (1 - s0)) + 0.1 * smooth(0.65, 1.15, q) + 0.09 * smooth(0.95, 1.9, q),
    crust: (q) => 0.22 + 0.18 * smooth(0.5, 1.7, q),
    restFrom: 0.3, restTo: 1.15, uplift: 0.4,
    base: (x) => -(0.88 + 0.34 * smooth(1.8, 3.4, x)),
    fold: { amp: 0.034, wave: 11 },
  },
});

// Volcanoes: summits in the relief map 'arc' (u across, v along the coast). The first one is cut by the front section.
const ARC = { x0: 1.75, w: 5.0, z0: 0.449, zLen: 5.0 }, STRIKE = { amp: 0.09, seed: 3 }, PHASES = strikePhases(STRIKE);
const SUMMITS = summitsOf([{ u: 0.535, v: 0.092 }, { u: 0.490, v: 0.467 }, { u: 0.458, v: 0.689 }], ARC);
const ARC_LABEL = SUMMITS[0].label, X_ARC = columnWithLabel(model, ARC_LABEL);      // rock column under the volcano that the front section cuts
const X_RIGHT = model.Xtoe + 7.7, S_LEFT = -9.6;

// t = when the stage begins; show = where its button goes: a moment at which the caption can be answered; focus = labels a narrow picture shows
const stages = [
  { t: 0, show: 0, key: 'before', focus: ['lithoOcean', 'lithoContinent', 'asthenosphere'] },
  { t: 0.12, show: 0.34, key: 'meeting', focus: ['lithoOcean', 'lithoContinent', 'trench'] },
  { t: 0.50, show: 0.72, key: 'depth', focus: ['magma', 'focus', 'lithoOcean'] },
  { t: 0.86, show: 1, key: 'landscape', focus: ['range', 'trench', 'magma'] },
];

export function createScene(ctx) {
  const rng = ctx.rng;
  const p2 = [0, 0];
  const quakes = makeQuakes({ model, rng });
  const melt = makeMelt({ model, rng, X: X_ARC, depths: [-1.0, -1.5], chamberD: 0.17, top: 0.75 });
  const plumeSites = [{ ...SUMMITS[0], on: 0.72, strength: 1, seed: 1 }, { ...SUMMITS[1], on: 0.86, strength: 0.6, seed: 2 }, { ...SUMMITS[2], on: 0.92, strength: 0.72, seed: 3 }];
  const fillPlumes = makePlumes({ model, sites: plumeSites, phases: PHASES });
  const spec = {
    bodies: [{ id: 'continent', material: 'continentalA', nx: 260, ny: 46, tex: true }, { id: 'ocean', material: 'oceanic', nx: 300, ny: 22 }],
    melt: melt.spec, quakes: 6, marks: quakes.count, plumes: plumeSites.length,
  };

  /** Relief and climate of the continent. The range rises in step with the shortening of the rock columns, the volcanoes come later. */
  const fillProfile = makeProfile({
    model, block,
    upper(t, X, lab, o) {
      const lam = model.lambda(X, t), lam1 = model.lambda(X, 1), strain = clamp((1 / lam - 1) / Math.max(1 / lam1 - 1, 0.25), 0, 1);
      o.A = Math.pow(strain, 0.85) * smooth(0.9, 2.7, lab) * (1 - smooth(3.9, 4.9, lab));
      o.B = smooth(0.46, 0.94, t) * smooth(1.0, 1.45, lab) * (1 - smooth(3.0, 3.6, lab));
      o.C = lerp(0.25, 1, smooth(1.0, 2.6, lab)) * (1 - 0.7 * o.A); o.D = 0;
      o.green = 0.12 + 0.16 * smooth(1.5, 2.6, lab) + 0.2 * smooth(0.75, 0.95, lab) * (1 - smooth(1.2, 1.7, lab)) + 0.62 * smooth(3.1, 4.4, lab);
      o.sediment = 1 - smooth(0.0, 0.85, lab);
      o.heat = smooth(0.8, 0.95, t) * smooth(ARC_LABEL - 0.3, ARC_LABEL - 0.1, lab) * (1 - smooth(ARC_LABEL + 0.1, ARC_LABEL + 0.3, lab));
    },
  });
  // rock points that carry the labels; the continent leaves the picture on the way, so its labels change to a second point at the third stage
  const S_LITHO = -5.2, S_CRUST = -5.8, X_FAR = [[4.5, 0], [4.75, 0.46]].map(([x, t]) => model.columnAt(x - model.shift(t), t));

  return {
    id: 'andes', block, duration: 26, water: true, stages, spec, model,
    // which relief map feeds each height layer; x0 = label at the middle of the map, w = its width, z0/zLen = placement along the coast
    relief: {
      A: { map: 'range', x0: 2.75, w: 4.5, z0: 0.35, zLen: 4.2, amp: 0.43, base: 0.0 },
      B: { map: 'arc', ...ARC, amp: 0.52, base: 0.0, lift: [{ u: 0.535, v: 0.092, more: -0.17, r: 0.06 }] },
      C: { map: 'hills', x0: 0, w: 8.4, z0: 0.4, zLen: 4.2, amp: 0.17, base: 0.38 },
      E: { map: 'plateau', x0: 0, w: 2.9, z0: 0.3, zLen: 1.4, amp: 0.075, base: 0.35 },          // small ridges and gullies on the slopes of the range
      D: { map: 'abyssal', x0: 0, w: 8.4, z0: 0, zLen: 4.2, amp: 0.14, base: 0.46 },
    },
    strike: STRIKE,
    cameras: {
      main: { pos: [5.0, 7.2, 13.4], target: [0.2, -1.0, -1.9], fit: true },
      section: { pos: [0.75, 0.012, 9.6], target: [0.75, -0.80, 0], fit: false },                     // eye at sea level: the water surface is a line
      range: { pos: [3.0, 2.3, 4.3], target: [1.0, 0.3, -0.75], fit: false },
      trench: { pos: [1.5, 1.75, 4.0], target: [-0.75, -0.42, -0.55], fit: false },
    },
    update(t, frame) {
      fillProfile(t, frame.profile);
      fillUpperGrid(model, frame.bodies[0], t, { xRight: X_RIGHT });
      fillSlabGrid(model, frame.bodies[1], t, { sLeft: S_LEFT });
      melt.fill(t, frame.melt); quakes.fill(t, frame.quakes); quakes.marks(t, frame.marks); fillPlumes(t, frame.plumes);
      frame.water.level = 0;
    },
    flow: (x, y, t, out) => model.mantleFlow(x, y, t, out),
    labels(t) {
      const out = [], at = (b, s, d) => (b === 'o' ? model.slabPos(s, d, t, [0, 0]) : model.upperPos(s, d, t, [0, 0]));
      const o = at('o', S_LITHO, 0.42), oc = at('o', S_CRUST, 0.06), X = t < 0.46 ? X_FAR[0] : X_FAR[1], c = at('c', X, 0.98), cc = at('c', X - 0.35, 0.22);
      out.push({ key: 'lithoOcean', x: o[0], y: o[1], z: 0, side: 'bottom' }, { key: 'crustOcean', x: oc[0], y: oc[1], z: 0, side: 'left' });
      out.push({ key: 'lithoContinent', x: c[0], y: c[1], z: 0, side: 'bottom' }, { key: 'crustContinent', x: cc[0], y: cc[1], z: 0, side: 'right' });
      out.push({ key: 'asthenosphere', x: -2.9, y: -2.0, z: 0, side: 'bottom' });
      if (t > 0.3) out.push({ key: 'trench', x: model.toeX(t) - 0.03, y: model.trenchDepth(t) + 0.07, z: 0, side: 'top' });
      if (t > 0.84) out.push({ key: 'range', x: model.columnX(plumeSites[1].X, t) + model.shift(t) + bow(plumeSites[1].z, PHASES), y: null, z: plumeSites[1].z, side: 'right' });
      if (t > 0.5) { model.upperPos(X_ARC, t < 0.7 ? melt.mohoD : melt.chamberD, t, p2); out.push({ key: 'magma', x: p2[0] + 0.1, y: p2[1] - (t < 0.7 ? 0.03 : 0), z: 0, side: 'right' }); }
      const now = quakes.latest(t); if (now) out.push({ key: 'focus', x: now[0], y: now[1], z: 0, side: 'right' });
      return out;
    },
    arrows(t) {
      const L = model.feed(t), o = model.slabPos(-2.75 - model.shift(t) - L, 0.42, t, [0, 0]), vO = model.p.feed1 - model.p.feed0 - model.p.retreat, vC = model.p.retreat + model.shorten(1);
      const Xc = model.columnAt(3.3 - model.shift(t), t), c = model.upperPos(Xc, 0.62, t, [0, 0]), k = 0.34, v = vO + model.p.retreat;
      const sl = model.slabPos(-0.95, 0.36, t, [0, 0]), a = pathAt(path, L - 0.95, [0, 0, 0])[2], out = [];
      out.push({ x: o[0], y: o[1], z: 0, dx: vO * k, dy: 0, dz: 0 }, { x: c[0], y: c[1], z: 0, dx: -vC * k, dy: 0, dz: 0 });
      if (t > 0.3) out.push({ x: sl[0], y: sl[1], z: 0, dx: v * Math.cos(a) * k * 0.5, dy: -v * Math.sin(a) * k * 0.5, dz: 0 });       // along the plate: it slides down its own slope
      return out;
    },
  };
}
