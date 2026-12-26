// S2: an old and a young oceanic plate meet (example: the Mariana Islands).
// The older plate on the left is colder, denser, thicker and lies deeper; it bends down more steeply than under the Andes. The overriding plate stays
// under water; volcanoes grow on it from the sea floor, and only some of them get above the surface.
import { lerp, smooth } from '../kin/util.js';
import { bow, strikePhases } from '../kin/strike.js';
import { makePath, pathAt, createSubduction, fillSlabGrid, fillUpperGrid } from '../kin/subduction.js';
import { columnWithLabel, makeMelt, makePlumes, makeProfile, makeQuakes, summitsOf } from './subduction-parts.js';

const block = { xMin: -4.6, xMax: 5.0, D: 4.2, yBottom: -3.0 };             // same block and camera as the other two cases

export const path = makePath({
  yFloor: -0.50,
  dips: [
    { from: -0.9, to: -0.1, deg: -1.8 },   // slight outer rise before the bend
    { from: -0.1, to: 1.25, deg: 23 },
    { from: 1.3, to: 4.2, deg: 34 },       // 55 degrees at depth
  ],
});
const TOE0 = 1.0, toeY = pathAt(path, TOE0, [0, 0, 0])[1], FLOOR = -0.37;  // FLOOR = sea floor of the young plate

export const model = createSubduction({
  path,
  feed0: 1.85, feed1: 5.0,                 // the old plate is the SLOWER one on the screen, so speed cannot explain which plate sinks
  shift0: -0.35, retreat: 1.7,
  plate: { thickness: 0.86, crust: 0.11 },
  upper: {
    toe0: TOE0, toe1: 1.42, toeEnd: 0.4, toeSpread: 2.4,
    shorten: 0.35, sFrom: 1.0, sTo: 5.0,
    surface: (q) => lerp(toeY, FLOOR, Math.pow(smooth(-0.45, 1.05, q) - smooth(-0.45, 1.05, 0), 1) / (1 - smooth(-0.45, 1.05, 0))),
    crust: (q) => 0.12 + 0.07 * smooth(0.7, 1.3, q) * (1 - smooth(2.1, 3.0, q)),       // a little thicker where the volcanoes will stand
    restFrom: 0.3, restTo: 1.1, uplift: 0.4,
    base: (x) => FLOOR - 0.53 - 0.05 * smooth(1.6, 3.2, x),
    fold: { amp: 0, wave: 1 },
  },
  wedgeFlow: { speed: 0.35, reach: 4, lift: 0.1, drag: 0.45 },      // slow and wide, so the bands of the mantle bend gently
});

// Volcanoes: summits of the relief map 'arc'. The biggest one is cut by the front section; most of the others stay under water.
const ARC = { x0: 1.238, w: 6.2, z0: 0.504, zLen: 5.6 }, STRIKE = { amp: 0.05, seed: 5, curve: 0.55, depth: block.D }, PHASES = strikePhases(STRIKE);
const SUMMITS = summitsOf([{ u: 0.535, v: 0.092 }, { u: 0.458, v: 0.689 }, { u: 0.497, v: 0.766 }], ARC);
// the front volcano is lower than in the map (a wide cone, not a spike), two that would stay just under water grow a little higher: {u, v, more = share added, r = radius in the map}
const LIFT = [{ u: 0.535, v: 0.092, more: -0.20, r: 0.05 }, { u: 0.539, v: 0.309, more: 0.17, r: 0.075 }, { u: 0.485, v: 0.246, more: 0.20, r: 0.03 }];
const ARC_LABEL = SUMMITS[0].label, X_ARC = columnWithLabel(model, ARC_LABEL);
const X_RIGHT = model.Xtoe + 7.2, S_LEFT = -9.4;

const stages = [
  { t: 0, show: 0, key: 'before', focus: ['lithoOceanOld', 'lithoOceanYoung', 'asthenosphere'] },
  { t: 0.12, show: 0.34, key: 'meeting', focus: ['lithoOceanOld', 'lithoOceanYoung', 'trench'] },
  { t: 0.50, show: 0.72, key: 'depth', focus: ['magma', 'focus', 'lithoOceanOld'] },
  { t: 0.86, show: 1, key: 'landscape', focus: ['islands', 'trench', 'magma'] },
];

export function createScene(ctx) {
  const rng = ctx.rng, p2 = [0, 0];
  const quakes = makeQuakes({ model, rng });
  const melt = makeMelt({ model, rng, X: X_ARC, depths: [-1.15, -1.62], chamberD: 0.075, top: 0.55, spread: 0.17 });
  const plumeSites = [{ ...SUMMITS[0], on: 0.8, strength: 0.42, seed: 4 }, { ...SUMMITS[1], on: 0.9, strength: 0.4, seed: 7 }];
  const fillPlumes = makePlumes({ model, sites: plumeSites, phases: PHASES });
  const spec = {
    bodies: [{ id: 'young', material: 'oceanicUpper', nx: 240, ny: 34, tex: true }, { id: 'old', material: 'oceanic', nx: 300, ny: 22 }],
    melt: melt.spec, quakes: 6, marks: quakes.count, plumes: plumeSites.length,
  };
  const fillProfile = makeProfile({
    model, block, floorWeight: 0.7,                                         // old sea floor: its hills are half buried by mud
    upper(t, X, lab, o) {
      o.A = 0; o.D = 0;
      o.B = smooth(0.44, 0.96, t) * smooth(0.45, 0.85, lab) * (1 - smooth(2.6, 3.3, lab));      // the volcanoes grow from the sea floor
      o.C = lerp(0.2, 1, smooth(0.3, 1.3, lab)) * (1 - 0.75 * o.B);
      o.green = 0.95; o.sediment = 0.25 + 0.5 * (1 - smooth(0.0, 0.7, lab));
      o.heat = smooth(0.84, 0.96, t) * smooth(ARC_LABEL - 0.25, ARC_LABEL - 0.1, lab) * (1 - smooth(ARC_LABEL + 0.1, ARC_LABEL + 0.25, lab));
    },
  });
  // rock points that carry the labels; the young plate leaves the picture on the way, so its label changes to a second point at the third stage
  const S_LITHO = -5.0, S_CRUST = -5.6, X_FAR = [[4.4, 0], [4.5, 0.46]].map(([x, t]) => model.columnAt(x - model.shift(t), t));

  return {
    id: 'mariana', block, duration: 26, water: true, stages, spec, model,
    relief: {
      B: { map: 'arc', ...ARC, amp: 0.69, base: 0.0, lift: LIFT },
      C: { map: 'abyssal', x0: 1.3, w: 8.4, z0: 1.7, zLen: 4.2, amp: 0.12, base: 0.46 },
      D: { map: 'abyssal', x0: 0, w: 8.4, z0: 0, zLen: 4.2, amp: 0.12, base: 0.46 },
    },
    strike: STRIKE, snowLine: 9, reef: 0.8, lush: 1, murk: 0.75, wind: [0.60, 0.22],       // the smoke drifts away from the chain of islands
    cameras: {
      main: { pos: [5.0, 7.2, 13.4], target: [0.2, -1.0, -1.9], fit: true },
      section: { pos: [0.75, 0.012, 9.6], target: [0.75, -0.80, 0], fit: false },
      islands: { pos: [3.7, 2.5, 2.6], target: [0.62, -0.18, -1.35], fit: false },
      trench: { pos: [1.5, 1.75, 4.0], target: [-0.75, -0.5, -0.55], fit: false },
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
      const out = [], o = model.slabPos(S_LITHO, 0.5, t, [0, 0]), oc = model.slabPos(S_CRUST, 0.06, t, [0, 0]), y = model.upperPos(t < 0.46 ? X_FAR[0] : X_FAR[1], 0.34, t, [0, 0]);
      out.push({ key: 'lithoOceanOld', x: o[0], y: o[1], z: 0, side: 'bottom' }, { key: 'crustOcean', x: oc[0], y: oc[1], z: 0, side: 'left' }, { key: 'lithoOceanYoung', x: y[0], y: y[1], z: 0, side: 'bottom' });
      out.push({ key: 'asthenosphere', x: -2.9, y: -2.1, z: 0, side: 'bottom' });
      if (t > 0.3) out.push({ key: 'trench', x: model.toeX(t) - 0.03, y: model.trenchDepth(t) + 0.08, z: 0, side: 'top' });
      if (t > 0.86) { const s = plumeSites[1]; out.push({ key: 'islands', x: model.columnX(s.X, t) + model.shift(t) + bow(s.z, PHASES), y: null, z: s.z, side: 'top' }); }
      if (t > 0.5) { model.upperPos(X_ARC, t < 0.7 ? melt.mohoD : melt.chamberD, t, p2); out.push({ key: 'magma', x: p2[0] + 0.1, y: p2[1] - (t < 0.7 ? 0.03 : 0), z: 0, side: 'right' }); }
      const now = quakes.latest(t); if (now) out.push({ key: 'focus', x: now[0], y: now[1], z: 0, side: 'right' });
      return out;
    },
    arrows(t) {
      const L = model.feed(t), { feed0, feed1, retreat } = model.p, v = feed1 - feed0, vC = retreat + model.shorten(1), k = 0.34, out = [];
      const o = model.slabPos(-2.75 - model.shift(t) - L, 0.5, t, [0, 0]), c = model.upperPos(model.columnAt(3.2 - model.shift(t), t), 0.3, t, [0, 0]);
      out.push({ x: o[0], y: o[1], z: 0, dx: (v - retreat) * k, dy: 0, dz: 0 }, { x: c[0], y: c[1], z: 0, dx: -vC * k, dy: 0, dz: 0 });
      if (t > 0.3) { const sl = model.slabPos(-0.95, 0.40, t, [0, 0]), a = pathAt(path, L - 0.95, [0, 0, 0])[2]; out.push({ x: sl[0], y: sl[1], z: 0, dx: v * Math.cos(a) * k * 0.6, dy: -v * Math.sin(a) * k * 0.6, dz: 0 }); }   // along the plate: it slides down its own slope
      return out;
    },
  };
}
