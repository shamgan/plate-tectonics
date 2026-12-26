// Kinematics of a subduction zone. Pure functions of (material point, t); no drawing here.
//
// Two frames are used:
//   world frame   x as on the screen.
//   trench frame  x' = x - shift(t). The hinge of the bending plate rests at x' = 0. shift(t) moves to the left with time
//                 (trench retreat), so on the screen BOTH plates travel toward each other.
//
// Sinking plate. Its top surface slides along one smooth curve C(l) in the trench frame, l = arc length measured from the hinge.
//   A rock point (s, d) - s = distance along the plate from its leading edge (s <= 0), d = depth below the plate top - sits at
//       pos(s, d, t) = C(l) + d * N(l),   l = s + feed(t),   N = downward normal of C.
//   So distances along the plate top and the plate thickness are preserved exactly at every moment.
//
// Overriding plate. A rock column X (its x' at t = 0) moves to x'(X, t). Where columns are squeezed together, lambda = dx'/dX < 1 and the
//   column becomes 1/lambda times taller, so its area is preserved. Inland the extra thickness is shared between a higher surface and a
//   deeper root (isostasy). Near the trench the columns rest on the sinking plate, so the trench depth follows from the geometry.
import { clamp, smooth, smoothD, smoothMax } from './util.js';

/**
 * The picture shows the leading edge of the sinking plate as a ragged break (see oceanic() in src/engine/section.js), so up to this much of the plate
 * behind s = 0 may be missing. A scene must keep feed(t) - RAGGED_EDGE beyond the front of the overriding plate, or mantle rock would reach the sea floor.
 */
export const RAGGED_EDGE = 0.34;

const DEG = Math.PI / 180;
const DL = 0.01;

/** Table of the curve C(l): dips = [{from, to, deg}], every entry adds a smooth increase of the dip between two arc lengths. */
export function makePath({ yFloor, dips, lMin = -2, lMax = 9 }) {
  const n = Math.round((lMax - lMin) / DL) + 1;
  const X = new Float64Array(n), Y = new Float64Array(n), A = new Float64Array(n);
  const dip = (l) => { let a = 0; for (const p of dips) a += p.deg * DEG * smooth(p.from, p.to, l); return a; };
  let x = lMin, y = yFloor;
  for (let i = 0; i < n; i++) {
    const l = lMin + i * DL;
    X[i] = x; Y[i] = y; A[i] = dip(l);
    const m = dip(l + DL / 2), e = dip(l + DL);            // Simpson step
    x += (DL / 6) * (Math.cos(A[i]) + 4 * Math.cos(m) + Math.cos(e));
    y -= (DL / 6) * (Math.sin(A[i]) + 4 * Math.sin(m) + Math.sin(e));
  }
  const k0 = -lMin / DL, shiftX = X[Math.round(k0)];
  for (let i = 0; i < n; i++) X[i] -= shiftX;              // the hinge is x' = 0
  return { lMin, lMax, n, X, Y, A };
}

/** out = [x', y, dip] on the plate top at arc length l. Straight continuation outside the table. */
export function pathAt(path, l, out) {
  const { lMin, n, X, Y, A } = path;
  const f = (l - lMin) / DL;
  if (f <= 0) { out[0] = X[0] + (l - lMin); out[1] = Y[0]; out[2] = 0; return out; }
  const i = Math.min(Math.floor(f), n - 2), k = f - i;
  out[0] = X[i] + (X[i + 1] - X[i]) * k; out[1] = Y[i] + (Y[i + 1] - Y[i]) * k; out[2] = A[i] + (A[i + 1] - A[i]) * k;
  return out;
}

/** Arc length at which the plate top reaches x' (x' grows monotonically with l because the dip stays below 90 degrees). */
export function pathLAtX(path, xr) {
  const { lMin, n, X } = path;
  if (xr <= X[0]) return lMin + (xr - X[0]);
  let a = 0, b = n - 1;
  if (xr >= X[b]) return path.lMax;
  while (b - a > 1) { const m = (a + b) >> 1; if (X[m] <= xr) a = m; else b = m; }
  return lMin + (a + (xr - X[a]) / (X[b] - X[a])) * DL;
}

const tmp = [0, 0, 0];
export function pathYAtX(path, xr) { return pathAt(path, pathLAtX(path, xr), tmp)[1]; }

/** Arc length at which the plate top reaches depth y (y negative). */
export function pathLAtY(path, y) {
  let a = 0, b = path.lMax;
  for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (pathAt(path, m, tmp)[1] > y) a = m; else b = m; }
  return (a + b) / 2;
}

/**
 * p = {
 *   path: makePath(...),
 *   feed0, feed1,          arc length of the leading edge at t = 0 and t = 1
 *   shift0, retreat,       world x of the hinge at t = 0, and how far it moves to the left until t = 1
 *   plate: {thickness, crust},
 *   upper: {
 *     toe0, toe1,          arc length of the front edge of the overriding plate at t = 0 and from t = toeEnd on
 *     toeEnd, toeSpread,   width (in X) over which that front shortening is spread
 *     shorten, sFrom, sTo, far-field shortening and the X range that takes it up
 *     surface(q), crust(q) initial surface height and crust thickness, q = X - X_toe
 *     restFrom, restTo     q range over which the columns stop resting on the sinking plate
 *     uplift,              share of the added crust thickness that goes up
 *     base(xt)             base of the overriding plate as a function of x' - x'_toe
 *     fold: {amp, wave}    folding of the shortened crust
 *   },
 *   wedgeFlow: {speed, reach, lift, drag}   optional: return flow of the mantle beside the plate tip }
 */
export function createSubduction(p) {
  const { path, plate, upper } = p;
  const a3 = [0, 0, 0];
  const Xtoe = pathAt(path, upper.toe0, a3)[0];
  const xToe1 = pathAt(path, upper.toe1, a3)[0];

  const feed = (t) => p.feed0 + (p.feed1 - p.feed0) * t;
  const shift = (t) => p.shift0 - p.retreat * t;
  const toeMove = (t) => (xToe1 - Xtoe) * smooth(0, upper.toeEnd, t);
  const shorten = (t) => upper.shorten * t;

  // ---- sinking plate -------------------------------------------------------------------------------------------------
  /** World position of the rock point (s, d). */
  function slabPos(s, d, t, out) {
    pathAt(path, s + feed(t), a3);
    const c = Math.cos(a3[2]), n = Math.sin(a3[2]);
    out[0] = a3[0] - d * n + shift(t); out[1] = a3[1] - d * c;
    return out;
  }
  // ---- overriding plate ----------------------------------------------------------------------------------------------
  const toeW = upper.toeSpread;
  /** x' of column X. */
  function columnX(X, t) {
    return X + toeMove(t) * (1 - smooth(Xtoe, Xtoe + toeW, X)) - shorten(t) * smooth(Xtoe + upper.sFrom, Xtoe + upper.sTo, X);
  }
  /** dx'/dX: 1 = not deformed, 0.5 = squeezed to half its width. */
  function lambda(X, t) {
    return 1 - toeMove(t) * smoothD(Xtoe, Xtoe + toeW, X) - shorten(t) * smoothD(Xtoe + upper.sFrom, Xtoe + upper.sTo, X);
  }
  /** Column X that is now at x'. */
  function columnAt(xr, t) {
    let X = xr + shorten(t) * smooth(xToe1 + upper.sFrom, xToe1 + upper.sTo, xr);
    let lo = xr - toeMove(t) - 1e-9, hi = xr + shorten(t) + 1e-9;
    for (let i = 0; i < 24; i++) {
      const f = columnX(X, t) - xr;
      if (Math.abs(f) < 1e-10) break;
      if (f > 0) hi = X; else lo = X;
      const next = X - f / lambda(X, t);
      X = next > lo && next < hi ? next : (lo + hi) / 2;
    }
    return X;
  }
  const crust0 = (X) => {
    const q = X - Xtoe;
    return Math.min(upper.crust(q), Math.max(upper.surface(q) - pathYAtX(path, X), 0));   // near the front the crust ends on the sinking plate
  };
  const surface0 = (X) => upper.surface(X - Xtoe);
  /** Height of the (smooth, tectonic) surface of column X. */
  function columnTop(X, t) {
    const lam = lambda(X, t), x = columnX(X, t), h0 = surface0(X), c0 = crust0(X);
    const iso = h0 + upper.uplift * c0 * (1 / lam - 1);
    const rest = 1 - smooth(Xtoe + upper.restFrom, Xtoe + upper.restTo, X);
    if (rest <= 0) return iso;
    const onSlab = pathYAtX(path, x) + (h0 - pathYAtX(path, X)) / lam;
    return iso + (onSlab - iso) * rest;
  }
  /**
   * Height of the plate boundary at x'. It exists only where the sinking plate has already arrived: ahead of its leading edge the value drops far down,
   * so the overriding plate keeps its full thickness there and nothing hints at the way the other plate will take.
   */
  function boundaryY(xr, t) {
    const l = pathLAtX(path, xr), reach = feed(t) - 0.42;
    return pathAt(path, l, a3)[1] - 3 * smooth(reach - 0.10, reach, l);
  }
  /** Lowest point of the overriding plate at x': the sinking plate or the warm base of the plate, whichever is higher. */
  function columnBottom(xr, t) {
    return smoothMax(boundaryY(xr, t), upper.base(xr - Xtoe - toeMove(t)), 0.06);
  }
  const fold = upper.fold || { amp: 0, wave: 1 };
  /** Everything that is the same for all rock points of column X at time t. */
  function column(X, t, out) {
    out.lam = lambda(X, t); out.c0 = crust0(X); out.xr = columnX(X, t); out.x = out.xr + shift(t); out.top = columnTop(X, t);
    out.fold = fold.amp * (1 / out.lam - 1) * (Math.sin(X * fold.wave + 1.1 * Math.sin(X * 3.1)) + 0.5 * Math.sin(X * fold.wave * 0.57 + 1.7));
    return out;
  }
  /** Height of the rock point at depth d (depth below the surface at t = 0) of a column. */
  function columnY(c, d) {
    let y = c.top - d / c.lam;
    if (d > 0 && d < c.c0) { const w = Math.sin((Math.PI * d) / c.c0); y += c.fold * w * w; }   // folds: sheared up and down column by column, so the area stays the same
    return y;
  }
  const one = {};
  /** World position of rock point (X, d) of the overriding plate. */
  function upperPos(X, d, t, out) { column(X, t, one); out[0] = one.x; out[1] = columnY(one, d); return out; }

  const wedge = p.wedgeFlow || { speed: 1.9, reach: 1.6, lift: 0.8, drag: 1 };
  // ---- slow flow of the hot rock around the plates --------------------------------------------------------------------
  /** Velocity (units per whole run) of the solid mantle at a world point. */
  function mantleFlow(x, y, t, out) {
    const xr = x - shift(t), L = feed(t), vs = p.feed1 - p.feed0, vr = -p.retreat;
    const tip = pathAt(path, L, a3), tx = tip[0], ty = tip[1], ta = tip[2];
    const l = clamp(pathLAtX(path, xr), -2, L);
    pathAt(path, l, a3);
    const c = Math.cos(a3[2]), n = Math.sin(a3[2]);
    const h = (y - a3[1]) * c + (xr - a3[0]) * n;                            // signed distance above the plate top
    const below = h < 0;
    const dist = below ? Math.max(-h - plate.thickness, 0) : h;
    const near = wedge.drag * Math.exp(-dist / 0.55) * (1 - smooth(-0.1, 0.9, xr - tx));
    let vx = near * (vs * c) + vr * 0.25, vy = -near * vs * n;               // dragged along with the plate
    const cx = tx + 0.55, cy = ty + 0.55, dx = xr - cx, dy = y - cy, r2 = dx * dx + dy * dy;
    const swirl = wedge.speed * Math.exp(-r2 / wedge.reach);                  // return flow: warm rock is drawn into the wedge above the plate
    vx += swirl * dy * -1; vy += swirl * dx * wedge.lift;
    const pushed = 0.45 * wedge.drag * Math.exp(-((xr - tx) ** 2 + (y - ty) ** 2) / 0.35);
    vx += pushed * Math.cos(ta); vy -= pushed * Math.sin(ta);
    out[0] = vx; out[1] = vy;
    return out;
  }

  return {
    p, path, Xtoe, feed, shift, toeMove, shorten, slabPos, columnX, lambda, columnAt, crust0, surface0, columnTop, columnBottom, boundaryY,
    column, columnY, upperPos, mantleFlow,
    toeX: (t) => Xtoe + toeMove(t) + shift(t),
    toeL: (t) => pathLAtX(path, Xtoe + toeMove(t)),
    trenchDepth: (t) => pathYAtX(path, Xtoe + toeMove(t)),
  };
}

/**
 * Fills a deforming grid of the sinking plate. body = {nx, ny, pos, mat}. mat = (s, d, l - l_toe, d / thickness).
 * Rows run from above the plate top (room for the relief, only on the free sea floor) down to the plate base plus a fringe.
 */
export function fillSlabGrid(model, body, t, { sLeft, above = 0.14, fringe = 0.1 }) {
  const { nx, ny, pos, mat } = body, out = [0, 0], L = model.feed(t), lToe = model.toeL(t), T = model.p.plate.thickness;
  const len = -sLeft;
  for (let i = 0; i < nx; i++) {
    const u = i / (nx - 1), s = -len * (1 - u) * (1 - 0.35 * u);              // columns are denser near the leading edge
    const l = s + L;
    const up = above * (1 - smooth(lToe - 0.04, lToe + 0.02, l));
    for (let j = 0; j < ny; j++) {
      const k = (j + i * ny) * 2, m = k * 2;
      const d = j === 0 ? -up : ((j - 1) / (ny - 2)) * (T + fringe);
      model.slabPos(s, d, t, out);
      pos[k] = out[0]; pos[k + 1] = out[1];
      mat[m] = s; mat[m + 1] = d; mat[m + 2] = l - lToe; mat[m + 3] = d / T;
    }
  }
}

/**
 * Fills a deforming grid of the overriding plate. mat = (label, scaled d, layer, distance above the sinking plate).
 * label, scaled d = where the rock point lies half way through the shortening: fixed numbers for every rock point, used to look up textures and
 *   relief. (Taking the middle of the run keeps the photos from looking stretched at either end of it.)
 * body.tex, when present, gets a second pair for rock without bedding: (label, scaled depth below sea level at t = 0).
 * layer = d / crust thickness inside the crust, 1 + (0..1) from the base of the crust to the base of the plate.
 */
export function fillUpperGrid(model, body, t, { xRight, above = 0.8, fringe = 0.1 }) {
  const { nx, ny, pos, mat } = body, col = {}, X0 = model.Xtoe, X1 = xRight;
  const crustRows = Math.round((ny - 2) * 0.55);
  for (let i = 0; i < nx; i++) {
    const u = i / (nx - 1), X = X0 + (X1 - X0) * u * (0.55 + 0.45 * u);
    model.column(X, t, col); col.c0 = Math.max(col.c0, 1e-4);
    const { lam, c0, top } = col, lamMid = (1 + model.lambda(X, 1)) / 2, bot = model.columnBottom(col.xr, t), slab = model.boundaryY(col.xr, t);
    const free = smooth(0, 0.06, bot - slab);                                 // the base fades out only where it does not touch the other plate
    const dBot = Math.max((top - bot) * lam + fringe * free, 0);
    const dMoho = Math.min(c0, dBot), label = columnLabel(model, X), h0 = model.surface0(X);
    for (let j = 0; j < ny; j++) {
      const k = (j + i * ny) * 2, m = k * 2;
      let d;
      if (j === 0) d = -above * smooth(0, 0.25, X - X0) - 0.03;
      else if (j <= crustRows) d = dMoho * ((j - 1) / (crustRows - 1));
      else d = dMoho + (dBot - dMoho) * ((j - crustRows) / (ny - 1 - crustRows));
      const y = model.columnY(col, d);
      pos[k] = col.x; pos[k + 1] = y;
      mat[m] = label; mat[m + 1] = d / lamMid; mat[m + 2] = d <= dMoho ? d / c0 : 1 + (d - dMoho) / (dBot - dMoho); mat[m + 3] = y - slab;
      if (body.tex) { body.tex[k] = label; body.tex[k + 1] = (d - h0) / lamMid; }
    }
  }
}

/** Fixed label of column X: its distance from the front edge, averaged between the start and the end of the run. */
export function columnLabel(model, X) { return (X - model.Xtoe + model.columnX(X, 1) - model.columnX(model.Xtoe, 1)) / 2; }
