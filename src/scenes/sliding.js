// S5: two plates slide past each other (example: the Dead Sea fault). One full earthquake cycle: the fault is locked, the rock bends for many
// years, then it slips within seconds, and the next cycle begins. Motion: src/kin/strikeslip.js. Land: ./sliding-ground.js. Drawing: src/engine/fault/world.js.
import { createStrikeSlip } from '../kin/strikeslip.js';
import { smooth } from '../kin/util.js';
import { FaultWorld } from '../engine/fault/world.js';
import { bakeGround, bakeLight, BLOCK, groundAt, looseRocks, PALMS, plantAll, ROAD } from './sliding-ground.js';

const FOCUS = [0, -1.32, 0], DURATION = 30, T_RUPTURE = 0.62;

export const slip = createStrikeSlip({
  U: 0.42,                                   // each side moves 0.42 units along z, 0.84 against each other
  L: 0.42,                                   // width of the bend: half of it happens within this distance from the fault
  X: BLOCK.xMax, focus: FOCUS,
  vS: 2.3, vP: 4.0, rise: 0.20,              // speeds of the two kinds of waves in units per second; seconds a point needs to jump
  t0: 0.05, tRupture: T_RUPTURE, duration: DURATION,
  t1: 0.78, again: 0.07,                     // as soon as the shaking is over the plates load the fault again: 7 % of the first build-up until the end
  wave: { amp: 0.034, length: 0.20, decay: 1.6, shake: 0.007, fade0: 2.6, fade1: 4.8 },
});

/** The years that go by while the fault is locked: nine winters. Dry again before the rupture, which takes only seconds. */
const YEARS = 9, season = (t) => { const k = (t - 0.05) / (0.585 - 0.05); return k <= 0 || k >= 1 ? 0 : Math.max(0, Math.sin(k * YEARS * 2 * Math.PI - Math.PI / 2) * 0.62 + 0.38); };

const at = (side, x, y, z, t) => slip.slip(side, x, y, z, t) + z;

export function createScene() {
  return {
    id: 'sliding', block: BLOCK, duration: DURATION, water: false, slip, season, ghost: (t) => smooth(0.80, 0.825, t),
    // t = when the stage begins; show = where its button goes; play = the button starts the clock: how fast it happens can only be seen in motion; focus = labels a narrow picture shows;
    // note = another scale note: the full one names strain and offset, which is the answer, so it waits until they have been seen
    stages: [
      { t: 0, show: 0, key: 'before', note: 'noteBefore', focus: ['road', 'fault', 'crustContinent'] },
      { t: 0.05, show: 0.575, key: 'loading', note: 'noteBefore', focus: ['road', 'fault'] },
      { t: 0.59, show: 0.598, play: true, key: 'rupture', focus: ['focus', 'epicentre', 'waves', 'fault'] },
      { t: 0.80, show: 1, key: 'after', focus: ['road', 'fault', 'focus'] },
    ],
    spec: {}, relief: { A: { map: 'desert' } }, world: (engine, scene) => new FaultWorld(engine, scene),
    land: { bake: bakeGround, light: bakeLight, heightAt: groundAt, plants: plantAll, loose: (g) => looseRocks(g, 14).map((q, i) => ({ ...q, dust: i % 2 === 0 ? 0.24 + 0.16 * q.seed : 0 })), road: [ROAD.z, ROAD.half, PALMS.z, 0] },
    // warm light of a late afternoon from the left; the cut faces get it a little more from the front
    light: { sun: [-0.62, 0.52, 0.58], key: [-0.50, 0.52, 0.70], sunCol: [3.55, 2.80, 2.00], skyCol: [0.42, 0.55, 0.80], groundCol: [0.46, 0.36, 0.26] },
    cameras: {
      main: { pos: [6.4, 9.4, 10.2], target: [0, -0.4, -1.9], fit: true, block: { ...BLOCK, zMax: 0.42 } },
      // from the right front, so that the wall of the fault is seen as a broad face after the slip, and the bend of the front before it
      section: { pos: [6.2, 2.8, 10.0], target: [0, -0.8, 0], fit: true, exact: true, block: { ...BLOCK, D: 2.4, zMax: 0.42 }, tall: { pos: [5.4, 3.2, 10.0], target: [0, -0.8, 0], fit: true, exact: true, block: { ...BLOCK, D: 1.0, zMax: 0.42 } } },
      fault: { pos: [0.95, 0.80, 0.55], target: [-0.03, 0.02, -1.12], fit: false },            // close to the ground along the fault
      wall: { pos: [2.9, 0.55, 4.3], target: [0.55, -0.72, 0], fit: false },                      // the wall of the fault after the slip
    },
    update() {},                             // nothing to fill in: the block is drawn from slip and land alone
    labels(t) {
      const s = slip.tau(t), out = [], front = (x, y) => ({ x, y, z: at(x < 0 ? -1 : 1, x, y, 0, t) });
      out.push({ key: 'fault', x: 0, y: null, z: -3.3, side: 'top' }, { key: 'faultFront', text: 'fault', ...front(-0.02, -0.62), side: 'left' }, { key: 'road', x: -1.3, y: null, z: at(-1, -1.3, 0, ROAD.z, t), side: 'bottom' }, { key: 'crustContinent', ...front(2.5, -1.45), side: 'right' });
      if (s > 0) out.push({ key: 'focus', x: 0, y: FOCUS[1], z: 0, side: 'left' }, { key: 'epicentre', x: -0.004, y: null, z: -0.002, side: 'top' });
      if (s > 0.25 && s < 1.7) {                                               // on the crest of the slow wave, up to the right of the focus; the front of that side stands back, so the circle on it is smaller
        const R = slip.p.vS * s - 0.03, z = at(1, 1, -1, 0, t), r = Math.sqrt(Math.max(R * R - z * z, 0)), x = r * 0.90, y = FOCUS[1] + r * 0.435; if (y < -0.1 && r > 0.1) out.push({ key: 'waves', ...front(x, y), side: 'right' });
      }
      return out;
    },
    /** On the plain behind the trees; in a low view, where the plain is a thin strip, on the front edge; close to the fault, beside it. */
    arrows(t, camera) {
      if (camera && Math.hypot(camera.position.x, camera.position.y, camera.position.z + 1.1) < 3) return [{ x: -0.36, y: 0.05, z: -0.86, dx: 0, dy: 0, dz: 0.34 }, { x: 0.52, y: 0.05, z: -0.98, dx: 0, dy: 0, dz: -0.34 }];
      const low = camera && camera.position.y < 0.45 * Math.hypot(camera.position.x, camera.position.z), x = low ? 1.5 : 1, L = low ? 1.3 : 0.9;
      return [{ x: -0.85 * x, y: 0.09, z: low ? 0.10 : -3.45, dx: 0, dy: 0, dz: L }, { x: 1.15 * x, y: 0.09, z: low ? -0.75 : -3.45, dx: 0, dy: 0, dz: -L }];
    },
  };
}
