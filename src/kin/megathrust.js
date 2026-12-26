// Earthquake cycle of a subduction zone, for the tsunami scene. Pure functions of (rock point, slip state q); no drawing here.
//
// The sinking plate slides along one smooth curve at constant thickness (same curve tool as src/kin/subduction.js).
// The overriding plate rests on it. While the boundary is locked its front is dragged along: it is pushed toward the land and pressed down.
// When the boundary breaks, the front slides back up the sloping boundary, so it moves toward the sea AND up. Farther inland the plate was
// squeezed and bowed upward; it stretches again and sinks a little.
//
// q = slip state. Rock column X (its x at q = 0) stands at x(X, q) = X - slip * q * (1 at the front .. 0 inland).
//   Its foot slides on the boundary. Stretching by lambda = dx/dX changes its height by `poisson` times the amount that would keep the area:
//   rock is elastic here, not flowing.
//
// p = { x0: world x of the hinge, yFloor, dips: see makePath, toe: front edge (column X), wedge: length over which the front thins out,
//       slip, from, to: size of the jump and the columns between which it fades out, tip: { share, to } optional: less slip at the very front, poisson, bend: { at, wl, wr, amp } bowing of the locked plate,
//       plate: { thickness, crust } of the sinking plate, surface(X), crust(X), base(X) of the overriding plate at q = 0, feed0 }
import { smooth, smoothD } from './util.js';
import { makePath, pathAt, pathLAtX } from './subduction.js';

export function createMegathrust(p) {
  const { x0, yFloor, dips, toe, slip, from, to, poisson, bend, plate, crust, base, feed0 } = p;
  const path = makePath({ yFloor, dips, lMax: 9 }), a3 = [0, 0, 0];
  const slabY = (x) => pathAt(path, pathLAtX(path, x - x0), a3)[1];
  const surface = (X) => { const k = smooth(toe - 0.02, toe + p.wedge, X); return k >= 1 ? p.surface(X) : slabY(X) + 0.004 + (p.surface(X) - slabY(X) - 0.004) * k; };            // the front of the plate thins out to an edge
  // share of the full slip: all of it between the tip and `from`, fading out toward the land; at the very front only tip.share (many ruptures lose strength there)
  const tip = p.tip || { share: 1, to: toe + 1 }, front = (X) => tip.share + (1 - tip.share) * smooth(toe, tip.to, X);
  const hold = (X) => front(X) * (1 - smooth(from, to, X)), holdD = (X) => (1 - tip.share) * smoothD(toe, tip.to, X) * (1 - smooth(from, to, X)) - front(X) * smoothD(from, to, X);
  const bow = (X) => Math.exp(-(((X - bend.at) / (X < bend.at ? bend.wl : bend.wr)) ** 2)) * smooth(toe, toe + 1, X);
  const columnX = (X, q) => X - slip * q * hold(X);
  const lambda = (X, q) => 1 - slip * q * holdD(X);
  /** Column that now stands at x. */
  function columnAt(x, q) { let X = x; for (let i = 0; i < 12; i++) { const f = columnX(X, q) - x; if (Math.abs(f) < 1e-9) break; X -= f / lambda(X, q); } return X; }
  const height0 = (X) => surface(X) - slabY(X);                               // height of the column above the sinking plate at q = 0
  function columnTop(X, q) { return slabY(columnX(X, q)) + height0(X) * (1 + poisson * (1 / lambda(X, q) - 1)) - bend.amp * q * bow(X); }
  /** Rock point: X = column, d = depth below the surface at q = 0. The foot of the column follows the boundary, the top bends freely. */
  function upperPos(X, d, q, out) {
    const x = columnX(X, q), foot = slabY(x), top = columnTop(X, q), h0 = Math.max(height0(X), 1e-4);
    out[0] = x; out[1] = d <= 0 ? top - d : foot + (top - foot) * (1 - d / h0); return out;
  }
  const toeX = (q) => columnX(toe, q);
  // what fillSlabGrid (src/kin/subduction.js) needs to know about the sinking plate; t is a pair (feed, q)
  const slab = {
    p: { plate }, path, feed: (t) => feed0 + t.feed, toeL: (t) => pathLAtX(path, toeX(t.q) - x0),
    slabPos(s, d, t, out) { pathAt(path, s + feed0 + t.feed, a3); out[0] = a3[0] - d * Math.sin(a3[2]) + x0; out[1] = a3[1] - d * Math.cos(a3[2]); return out; },
  };
  /** Grid of the overriding plate for the section. mat = (column, depth, layer, height above the sinking plate), like fillUpperGrid. */
  function fillUpper(body, q, xRight, above = 0.7, fringe = 0.1) {
    const { nx, ny, pos, mat } = body, rows = Math.round((ny - 2) * 0.55), out = [0, 0];
    for (let i = 0; i < nx; i++) {
      const u = i / (nx - 1), X = toe + (xRight - toe) * u * (0.6 + 0.4 * u), h0 = Math.max(height0(X), 1e-4);
      const dBase = Math.min(h0, surface(X) - base(X)), free = smooth(0, 0.06, h0 - dBase), dEnd = dBase + fringe * free, c0 = Math.max(crust(X), 1e-4), dMoho = Math.min(c0, dBase);
      for (let j = 0; j < ny; j++) {
        const k = (j + i * ny) * 2, m = k * 2;
        const d = j === 0 ? -above * smooth(0, 0.25, X - toe) - 0.03 : j <= rows ? dMoho * ((j - 1) / (rows - 1)) : dMoho + (dEnd - dMoho) * ((j - rows) / (ny - 1 - rows));
        upperPos(X, d, q, out); pos[k] = out[0]; pos[k + 1] = out[1];
        mat[m] = X; mat[m + 1] = d; mat[m + 2] = d <= dMoho ? d / c0 : 1 + (d - dMoho) / Math.max(dEnd - dMoho, 1e-4); mat[m + 3] = h0 - d;
        if (body.tex) { body.tex[k] = X; body.tex[k + 1] = d - surface(X); }
      }
    }
  }
  return { p, path, slabY, columnX, columnAt, lambda, columnTop, upperPos, toeX, slab, fillUpper, height0, surface };
}
