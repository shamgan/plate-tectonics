// Sea-floor spreading. Pure functions, no pictures.
//
// Two plates leave the axis (x = 0) at the same steady rate. A piece of floor made at time tb lies at x = +-rate * (t - tb).
// Every rock point is named by its label q = distance from the axis at t = 0. Floor that is already there at t = 0 has q > 0; floor that is made
// later has q = -rate * tb < 0: it does not exist before tb and appears AT the axis. The label never changes, so everything that belongs to the
// rock (relief, boulders, age bands, photo) is looked up by q and rides away with it. Nothing is stretched: |dx| = |dq|.
//
// What depends on the place and not on the rock is what the rock passes through: the axial valley, the flank that sinks as the plate cools, the
// thickness of the plate. Both follow the square root of the age.
import { clamp, smooth } from './util.js';

export function createSpreading(p) {
  const { rate, half, crest, subside, valley, plate } = p;
  const run = (t) => rate * t;                                              // distance travelled since t = 0
  const distance = (q, t) => q + run(t);                                    // from the axis; negative = not made yet
  const xOf = (side, q, t) => side * distance(q, t);
  const exists = (q, t) => distance(q, t) >= 0;
  const birth = (q) => -q / rate;                                           // time at which the rock left the axis
  const ageAt = (x) => Math.abs(x) / rate;                                  // same unit as t
  const age01 = (x) => clamp(Math.abs(x) / half, 0, 1);                     // 0 = just made, 1 = oldest in the block
  const root = (a) => Math.sqrt(Math.sqrt(a * a + 0.0025) / half);          // square root of the age, without a spike at the axis
  /** Depth of the cooling plate, without the valley. */
  const flank = (x) => -(crest + subside * root(Math.abs(x)));
  /** 1 on the inner floor of the valley, 0 outside its walls. */
  const inValley = (x) => 1 - smooth(valley.floor, valley.shoulder, Math.abs(x));
  const surface = (x) => flank(x) - valley.depth * inValley(x);
  /** How far the relief of a piece of floor has grown: faults begin at the edge of the inner floor and are finished at the shoulder. */
  const faulted = (x) => 0.13 + 0.87 * smooth(valley.floor * 0.55, valley.shoulder * 0.8, Math.abs(x));
  const thickness = (x) => plate.atAxis + (plate.atEdge - plate.atAxis) * Math.sqrt(clamp(Math.abs(x) / half, 0, 2));
  const base = (x) => surface(x) - thickness(x);
  /** Rock point (side, label, depth under the floor) -> [x, y]. */
  const pos = (side, q, d, t, out = [0, 0]) => { out[0] = xOf(side, q, t); out[1] = surface(out[0]) - d; return out; };
  /**
   * Slow flow of the solid mantle under plates that part (Batchelor's corner flow, free of divergence): it rises under the axis
   * and turns sideways until it moves along with the plates.
   */
  const y0 = surface(0) - plate.atAxis, k = (2 * rate) / Math.PI;
  const mantleFlow = (x, y, out) => {
    const Y = Math.max(y0 - y, 0.02), r2 = x * x + Y * Y;
    out[0] = k * (Math.atan(x / Y) - (x * Y) / r2); out[1] = k * ((Y * Y) / r2); return out;
  };
  return { p, run, distance, xOf, exists, birth, ageAt, age01, flank, inValley, surface, faulted, thickness, base, pos, mantleFlow };
}

/**
 * Bounds of the age bands as labels q, from the youngest (made at t = 1) to the oldest. The widths are uneven, like the record of the magnetic
 * reversals, so a band can be recognised on both sides and followed by eye. The same list serves both plates: they are mirror images.
 */
export function ageBands(rate, half, widths) {
  const out = [-rate]; for (let i = 0; out[out.length - 1] < half + 0.2; i++) out.push(out[out.length - 1] + widths[i % widths.length]);
  return out;
}

/** Grid of one plate. mat = (rock label for the photos, depth under the smooth floor, distance from the axis, depth / thickness). */
export function fillRidgeGrid(model, body, t, { side, label, above = 0.34, fringe = 0.1 }) {
  const { nx, ny, pos, mat } = body, far = model.p.half + 0.2, start = -0.006;                       // the two plates overlap by a hair, so no gap shows
  for (let i = 0; i < nx; i++) {
    const a = start + (far - start) * (i / (nx - 1)) ** 1.5, x = side * a, top = model.surface(x), T = model.thickness(x), q = a - model.run(t);
    const c = side > 0 ? i : nx - 1 - i;                                    // columns always run from left to right
    for (let j = 0; j < ny; j++) {
      const k = (j + c * ny) * 2, m = k * 2, d = j === 0 ? -above : ((j - 1) / (ny - 2)) * (T + fringe);
      pos[k] = x; pos[k + 1] = top - d; mat[m] = label(side, q); mat[m + 1] = d; mat[m + 2] = Math.max(a, 0); mat[m + 3] = d / T;
    }
  }
}
