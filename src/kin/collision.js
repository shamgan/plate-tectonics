// Kinematics of two continents that meet. Pure functions of (rock point, t); no drawing here.
//
// Frames
//   world         x as on the screen.
//   suture frame  x' = x - shift(t). The front edge of the right continent rests at x' = 0.
//
// Left plate. A rock point has plate coordinates (s, d): s = distance along the plate, 0 = the old edge of the continent, s < 0 inside the
//   continent, s > 0 the scrap of ocean floor in front of it; d = depth below the datum line of the plate (sea level at rest), d < 0 above it.
//   The plate slides along a curve C(l, t) with l = s + feed(t), l = arc length:   pos = C(l) + d * N(l),  N = downward normal.
//   Lengths and thickness are therefore kept at every moment, whatever the curve looks like. The curve itself is the bending of the plate under
//   the rock that is piled on it: the plate goes down by (1 - uplift) of the added thickness, smoothed over the bending width of the plate.
//
// Thrust sheets. The upper crust of the left continent comes off along faults d = f_k(s): a deep flat (the detachment), a curved ramp, and the old
//   land surface in front of the ramp. When fault k slips by u, everything above it moves by
//       (s, d) -> (s - u,  d + f_k(s - u) - f_k(s)).
//   This is a shear along vertical lines: it keeps areas exactly, keeps the sheet lying on its fault and bends the layers over the ramp
//   (a fault-bend fold). The faults slip one after another from the back to the front, so a sheet that lies further back rides on the later ones.
//
// Right plate. Columns X move to x'(X, t); a column squeezed to lambda of its width becomes 1 / lambda times as tall. Near its front the crust rests
//   on the left plate.
import { clamp, lerp, smooth, smoothMax, smoothMin } from './util.js';

const DEG = Math.PI / 180;
const DL = 0.02, L0 = -9.2, L1 = 5.4, NL = Math.round((L1 - L0) / DL) + 1;

/** Integral of smooth(a, b, x) from -infinity to x. */
const smoothI = (a, b, x) => { const w = b - a, k = clamp((x - a) / w, 0, 1); return w * k * k * k * (1 - k / 2) + Math.max(x - b, 0); };

/** Running mean with a Gaussian of width sigma (in samples), as three box filters. */
function blur(src, out, tmp, sigma) {
  const n = src.length, r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2)), w = 1 / (2 * r + 1);
  let a = src, b = tmp;
  for (let pass = 0; pass < 3; pass++) {
    let sum = a[0] * r; for (let i = 0; i < r; i++) sum += a[Math.min(i, n - 1)];
    for (let i = 0; i < n; i++) { sum += a[Math.min(i + r, n - 1)]; b[i] = sum * w; sum -= a[Math.max(i - r, 0)]; }
    if (pass === 0) { a = tmp; b = out; } else if (pass === 1) { tmp.set(out); a = tmp; b = out; }
  }
  return out;
}

/**
 * p = {
 *   shift0                         world x of the front of the right continent at t = 0
 *   feed0, lock, tLock             arc length of the old continental edge at t = 0 and when the crust starts to come off (the contact), and that moment
 *   endSpeed, rightShare           closing speed at the end as a share of the speed before the contact; share of the closing that the right plate travels on the screen
 *   left: { land, sea, shelf, crust, detach, lid, oceanLength, oceanLid, slant }   heights are positive upward, depths positive downward;
 *           slant = how far the front of the plate leans back between the base of the crust and the base of the plate (the ocean floor tears off along it)
 *   thrusts: [{ root, width, slip }]  from the back to the front; root = s where the ramp leaves the detachment
 *   bend: [{from, to, deg}]        the curve before the continents meet, as in subduction.js
 *   uplift: [a, b], flex           share of the added thickness that goes up, early and at the end (when the heavy scrap has gone); bending width of the plate
 *   smoothGround, smoothLabel      width over which rivers even out the ground; width over which the labels of the ground pass from sheet to sheet
 *   right: { surface(X), crust(X),   ground and crust thickness at t = 0
 *     edge                         x of its far edge in the picture
 *     from, to, ease, easeFrom, easeTo            where it is squeezed: sets in between from and to and loses the share ease between easeFrom and easeTo
 *     buoyancy, fold: {amp, wave}  extra lift of the warm right plate; folds of its layers
 *     lid, lidGrow, push, pushWidth }             depth of its warm base, how far that sinks, how far the left plate pushes its mantle part back
 *   suture: { band, reach, mud }     thickness and length of the dark seam between the plates; area of the mud in the closing sea
 *   breakOff: { t, pivot, speed, drift, turn }  when the scrap of ocean floor tears off, and how it sinks: at an even speed (units per run)
 * }
 */
export function createCollision(p) {
  const { left, right, thrusts } = p, K = thrusts.length;
  // ---- motion --------------------------------------------------------------------------------------------------------
  // One number drives everything: closed(t) = how much nearer the two far edges have come. The plates approach at an even speed; from the contact on
  // the speed falls steadily to a share `endSpeed` of it. The closing is taken up by the left plate sliding under (feed) and by the right plate
  // getting shorter (right.shorter at its far edge). On the screen both plates share the closing in fixed parts, so both slow down together.
  const total = thrusts.reduce((a, q) => a + q.slip, 0), feed1 = p.lock + total;
  const v0 = (p.lock - p.feed0) / p.tLock, T = 1 - p.tLock;
  const closed = (t) => v0 * t - (v0 * (1 - p.endSpeed) * Math.max(t - p.tLock, 0) ** 2) / (2 * T);
  const c1 = closed(1) - closed(p.tLock), soft = 0.12, share = (c1 - total) / ((c1 * c1) / (c1 + soft));
  const shorter = (t) => { const c = Math.max(closed(t) - closed(p.tLock), 0); return (share * c * c) / (c + soft); };
  const feed = (t) => p.feed0 + closed(t) - shorter(t);
  const shift = (t) => p.shift0 - p.rightShare * closed(t) + shorter(t);
  const uplift = (t) => lerp(p.uplift[0], p.uplift[1], clamp((feed(t) - p.lock) / total, 0, 1));

  // ---- rest shape of the left plate ------------------------------------------------------------------------------------
  const surfaceD = (s) => lerp(-left.land, -left.sea, smooth(-left.shelf, 0, s));               // ground or sea floor
  const detachD = (s) => lerp(left.detach, -left.sea, smooth(-left.shelf - 0.25, 0, s));         // the weak layer along which the upper crust comes off
  const baseD = (s) => lerp(left.lid, -left.sea + left.oceanLid, smooth(-1.0, 0.1, s));
  const faults = thrusts.map((q, k) => ({ ...q, tip: q.root - q.width, before: thrusts.slice(0, k).reduce((a, r) => a + r.slip, 0) }));
  /** Depth of fault k at s: detachment, curved ramp, old land surface. */
  function faultD(k, s) {
    const q = faults[k]; if (s >= q.root) return detachD(s); if (s <= q.tip) return surfaceD(s);
    return lerp(detachD(s), surfaceD(s), smooth(0, q.width, q.root - s));
  }
  /** Slip on every fault: they share the way that the left plate has gone since the continents locked. A new fault starts while the one behind it still slips, and slowly takes over. */
  const pushed = (t) => clamp(feed(t) - p.lock, 0, total);
  const takeOver = (k, way) => { const c = faults[k].before, a = 0.35 * faults[k - 1].slip; return smoothI(c - a, c + a, way); };
  const slip = (k, t) => { const way = pushed(t), u = (k === 0 ? way : takeOver(k, way)) - (k === K - 1 ? 0 : takeOver(k + 1, way)); return u < 1e-9 ? 0 : u; };
  const sheetTopD = (k, s) => (k === 0 ? surfaceD(s) : Math.max(surfaceD(s), faultD(k - 1, s)));
  const sheetRange = (k) => [faults[k].tip, k === 0 ? 0 : faults[k - 1].root];
  const footTopD = (s) => Math.max(surfaceD(s), faultD(K - 1, s));

  // ---- the state at one moment ------------------------------------------------------------------------------------------------
  const arr = () => new Float64Array(NL);
  const S = { t: -1, on: 0, feed: 0, shift: 0, u: new Float64Array(K), sum: new Float64Array(K), P: arr(), X: arr(), A: arr(), C: arr(), sup: arr(), supS: arr(), supK: new Int8Array(NL), H: arr(), raw: arr(), label: arr(), fill: -9 };
  const want = arr(), tmp = arr(), still = arr(), px = arr(), py = arr(), p0 = arr(), raw = arr();
  {                                                               // the curve before the meeting
    const dip = (l) => { let a = 0; for (const q of p.bend) a += q.deg * DEG * smooth(q.from, q.to, l); return a; };
    let y = 0; for (let i = 0; i < NL; i++) { still[i] = y; y -= Math.sin(dip(L0 + (i + 0.5) * DL)) * DL; }
  }
  const pick = (a, l) => { const f = clamp((l - L0) / DL, 0, NL - 1.0001), i = Math.floor(f); return a[i] + (a[i + 1] - a[i]) * (f - i); };

  /** Moves a point of sheet k from its old plate coordinates to those after all slips. out = [s, d]. */
  function carry(k, s, d, out) {
    for (let j = k; j < K; j++) { const u = S.u[j]; if (u > 0) { d += faultD(j, s - u) - faultD(j, s); s -= u; } }
    out[0] = s; out[1] = d; return out;
  }
  const c2 = [0, 0];
  /** Highest rock of the left plate at plate coordinate s, after the slips: out = {d, s0, sheet}, s0 = where that rock was at t = 0; sheet K = has not moved. */
  function topAt(s, out) {
    for (let k = 0; k < K; k++) {
      const s0 = s + S.sum[k], [r0, r1] = ranges[k];
      if (S.u[k] <= 0 || s0 < r0 || s0 > r1) continue;            // sheets that have not come off yet are still part of the land in front
      carry(k, s0, sheetTopD(k, s0), c2); out.d = c2[1]; out.s0 = s0; out.sheet = k; return out;
    }
    let m = K - 1; while (m >= 0 && S.u[m] <= 0) m--;             // where a sheet has gone, the fault below it is bare
    out.d = m < 0 ? surfaceD(s) : Math.max(surfaceD(s), faultD(m, s)); out.s0 = s; out.sheet = K; return out;
  }
  const ranges = thrusts.map((_, k) => sheetRange(k)), top = { d: 0, s0: 0, sheet: -1 };
  const joined = (t) => smooth(p.tLock - 0.2, p.tLock + 0.22, t);

  /** Height that the right plate takes by floating: more crust = higher ground and a deeper root. under = crust of the left plate below it. */
  const floating = (X, t, under) => lerp(right.surface(X), left.land, joined(t) * (1 - smooth(0.6, 1.6, X))) + uplift(t) * right.buoyancy * (crust0(X) * (1 / lambda(X, t) - 1) + under);
  const bandAt = (xr, t) => p.suture.band * smooth(p.tLock - 0.22, p.tLock + 0.05, t) * (1 - smooth(0.25, Math.min(p.suture.reach, Math.max(feed(t) - 0.05, 0.3)), xr));

  function solve(t) {
    if (S.t === t) return S;
    S.t = t; S.feed = feed(t); S.shift = shift(t);
    for (let k = 0; k < K; k++) S.u[k] = slip(k, t);
    for (let k = K - 1, a = 0; k >= 0; k--) { a += S.u[k]; S.sum[k] = a; }
    const edge = S.feed, on = S.on = joined(t), P = S.P, X = S.X, A = S.A, i0 = Math.round(-L0 / DL);

    // 1. how far the plate must bend down under its load, at every place along it
    for (let i = 0; i < NL; i++) {
      const l = L0 + i * DL, s = l - edge;
      if (s > 0.02) { want[i] = want[i - 1]; continue; }
      topAt(s, top);
      if (l < 0) want[i] = -(1 - uplift(t)) * (surfaceD(s) - top.d);
      else { const C = columnAt(l, t); want[i] = floating(C, t, Math.max(left.crust - top.d - 0.12, 0)) - crust0(C) / lambda(C, t) - bandAt(l, t) + top.d; }
    }
    blur(want, P, tmp, p.flex / DL);
    const iEdge = clamp(Math.floor((Math.min(edge, L1 - 1) - L0) / DL), 1, NL - 2), hang = Math.min(edge, p.lock);
    for (let i = 0; i <= iEdge; i++) P[i] = lerp(still[i], P[i], on);
    const yEdge = P[iEdge], yHang = pick(still, hang);
    const held = 1 - smooth(p.breakOff.t, p.breakOff.t + 0.2, t), slope = (P[iEdge] - P[Math.max(iEdge - 12, 0)]) / 12;
    for (let i = iEdge + 1; i < NL; i++) P[i] = yEdge + lerp(slope * (i - iEdge), pick(still, hang + (i - iEdge) * DL) - yHang, held);    // the ocean floor hangs on the edge of the continent until it breaks off
    if (on > 0) { p0.set(P); blur(p0, P, tmp, lerp(1, 22, on)); }
    // dip, and x' along the curve
    for (let i = 0; i < NL; i++) { const a = Math.max(i - 1, 0), b = Math.min(i + 1, NL - 1); A[i] = Math.asin(clamp((P[a] - P[b]) / ((b - a) * DL), -0.95, 0.95)); }
    for (let i = 0; i < NL; i++) { const a = Math.max(i - 2, 0), b = Math.min(i + 2, NL - 1); S.C[i] = clamp((A[b] - A[a]) / ((b - a) * DL), -0.8, 0.8); }
    X[i0] = 0;
    for (let i = i0 + 1; i < NL; i++) X[i] = X[i - 1] + Math.cos((A[i] + A[i - 1]) / 2) * DL;
    for (let i = i0 - 1; i >= 0; i--) X[i] = X[i + 1] - Math.cos((A[i] + A[i + 1]) / 2) * DL;

    // 2. top of the left plate (land, sheets, ocean floor) at equal steps of x'
    let last = -99, n = 0;
    for (let i = 0; i < NL; i++) {
      const s = L0 + i * DL - edge; topAt(s, top);
      const d = depthOn(S.C[i], top.d), x = X[i] - d * Math.sin(A[i]); if (x <= last + 1e-6) continue; last = x;
      px[n] = x; py[n] = P[i] - d * Math.cos(A[i]); raw[n] = top.s0; S.supK[n] = top.sheet; n++;
    }
    for (let i = 0, j = 0; i < NL; i++) {
      const x = L0 + i * DL; while (j < n - 2 && px[j + 1] < x) j++;
      const k = clamp((x - px[j]) / (px[j + 1] - px[j]), 0, 1), jump = Math.abs(raw[j + 1] - raw[j]) > 0.1;
      S.sup[i] = py[j] + (py[j + 1] - py[j]) * k; S.supS[i] = jump ? raw[k < 0.5 ? j : j + 1] : raw[j] + (raw[j + 1] - raw[j]) * k;
    }

    // 3. ground: left plate, right plate, and the mud that fills the closing sea
    for (let i = 0; i < NL; i++) {
      const x = L0 + i * DL;
      if (x < 0) { S.H[i] = S.sup[i]; tmp[i] = labelLeft(S.supS[i]); } else { const C = columnAt(x, t); S.H[i] = rightTop(C, x, t); tmp[i] = labelRight(C); }
    }
    const mud = p.suture.mud * lerp(0.3, 1, smooth(0, p.tLock, t)) * (1 - smooth(p.tLock, p.tLock + 0.08, t)), ia = i0 - Math.round(2.6 / DL), ib = i0 + Math.round(0.9 / DL);
    S.fill = -9; S.raw.set(S.H);
    if (mud > 1e-4) {
      let lo = -1, hi = lerp(-0.085, left.land - 0.02, smooth(p.tLock - 0.085, p.tLock - 0.02, t));                          // a shallow sea stays until the coasts have nearly met
      for (let q = 0; q < 26; q++) { const m = (lo + hi) / 2; let a = 0; for (let i = ia; i < ib; i++) a += Math.max(m - S.H[i], 0) * DL; if (a < mud) lo = m; else hi = m; }
      S.fill = lo; for (let i = ia; i < ib; i++) S.H[i] = smoothMax(S.H[i], lo, 0.03);
    }
    if (on > 0) for (let i = 0; i < i0; i++) S.H[i] = lerp(S.H[i], smoothMax(S.H[i], left.land - 0.004, 0.03), on);                      // rivers fill the bend in front of the mountains with gravel
    p0.set(S.H); blur(p0, S.H, raw, p.smoothGround / DL); blur(tmp, S.label, raw, p.smoothLabel / DL);
    return S;
  }
  /** Rock squeezed on the inner side of a bend gets thicker, on the outer side thinner: this keeps the area of every column. c = change of the dip per unit of length. */
  function depthOn(c, d) { const e = clamp(d, -0.5, 0.45), q = c * e; return d + q * e * 0.5 * (1 + q); }
  /** World position of the plate coordinates (s, d) on the bent plate. Call solve(t) first. */
  function onPlate(s, d, out) {
    const f = clamp((s + S.feed - L0) / DL, 0, NL - 1.0001), i = Math.floor(f), k = f - i, a = S.A[i] + (S.A[i + 1] - S.A[i]) * k;
    d = depthOn(S.C[i] + (S.C[i + 1] - S.C[i]) * k, d);
    out[0] = S.X[i] + (S.X[i + 1] - S.X[i]) * k - d * Math.sin(a) + S.shift; out[1] = S.P[i] + (S.P[i + 1] - S.P[i]) * k - d * Math.cos(a); return out;
  }

  /** The same in two steps, for many points of one column: frameAt(s, fr) once, then onFrame(fr, d, out) for every depth. */
  function frameAt(s, fr) {
    const f = clamp((s + S.feed - L0) / DL, 0, NL - 1.0001), i = Math.floor(f), k = f - i, a = S.A[i] + (S.A[i + 1] - S.A[i]) * k;
    fr.x = S.X[i] + (S.X[i + 1] - S.X[i]) * k + S.shift; fr.y = S.P[i] + (S.P[i + 1] - S.P[i]) * k; fr.sin = Math.sin(a); fr.cos = Math.cos(a); fr.c = S.C[i] + (S.C[i + 1] - S.C[i]) * k; return fr;
  }
  function onFrame(fr, d, out) { d = depthOn(fr.c, d); out[0] = fr.x - d * fr.sin; out[1] = fr.y - d * fr.cos; return out; }

  // ---- right plate ---------------------------------------------------------------------------------------------------------------
  const edge1 = right.edge - shift(1), farX = edge1 + shorter(1);                                                                  // rock column that is at the edge of the picture at the end
  const squeezeI = (X) => smoothI(right.from, right.to, X) - right.ease * smoothI(right.easeFrom, right.easeTo, X);           // most of the shortening is taken up near the seam
  const strain = (t) => shorter(t) / squeezeI(farX);
  function columnX(X, t) { return X - strain(t) * squeezeI(X); }
  function lambda(X, t) { return 1 - strain(t) * (smooth(right.from, right.to, X) - right.ease * smooth(right.easeFrom, right.easeTo, X)); }
  function columnAt(xr, t) {
    let X = xr; const e = strain(t); if (e <= 0) return X;
    for (let i = 0; i < 30; i++) { const f = X - e * squeezeI(X) - xr; if (Math.abs(f) < 1e-10) break; X -= f / lambda(X, t); }
    return X;
  }
  const crustTable = new Float64Array(260);                       // crust thickness of the right plate at t = 0: near its front it ends on the ocean floor
  function crust0(X) { const f = clamp(X / 0.01, 0, 258.999), i = Math.floor(f); return crustTable[i] + (crustTable[i + 1] - crustTable[i]) * (f - i); }
  /** Height of the smooth top of column X, which is now at x'. */
  function rightTop(X, x, t) {
    const c = crust0(X) / lambda(X, t), own = floating(X, t, 0), far = Math.max(S.feed - 0.35, 0.64);
    const rests = 1 - smooth(far - 0.5, far, x); if (rests <= 0) return own;
    return lerp(own, pick(S.sup, x) + bandAt(x, t) + c, rests);
  }

  /** The seam goes on above the ground at x' < 0 and steepens, so it comes out in the valley behind the peaks; the rock above has been worn away. */
  const seamAbove = (x, t) => { solve(t); const y = pick(S.sup, 0), slope = clamp((y - pick(S.sup, 0.08)) / 0.08, 0.6, 1.3); return y + Math.min(-slope * x + 9 * x * x, 1.4); };

  /** Where the mantle part of the right plate ends below, as long as the ocean floor hangs there: the top of the left plate and of the ocean floor in front of it. */
  const lidFloor = (x) => { const e = S.feed, hang = Math.min(e, p.lock); return x <= e ? pick(S.sup, x) : pick(S.sup, e) + pick(still, hang + (x - e) * 1.08) - pick(still, hang); };

  // ---- labels: fixed numbers for every piece of ground, half way between its place at the start and at the end ----------------------------------
  const LAST = 1;
  function labelLeft(s0) {
    let k = K, sum = 0;                                           // sheet of this rock and the way it has gone at the end
    for (let j = K - 1; j >= 0; j--) if (s0 >= faults[j].tip) { k = j; sum += faults[j].slip; }
    const next = k === 0 ? 0 : faults[k - 1].tip - faults[k - 1].slip;                                    // rock beyond this line ends up below the next sheet
    return (Math.min(Math.min(s0, k === 0 ? s0 : next) - sum + feed1, 0) + Math.min(s0 + p.feed0, 9)) / 2;
  }
  const seam = labelLeft(-p.lock);
  /** Label of a right column inside the cut: the middle of its way, so the grain of the rock is neither drawn out at the start nor squeezed at the end. */
  const rockLabel = (X) => (X + columnX(X, LAST)) / 2;
  const labelRight = (X) => (X + columnX(X, LAST)) / 2 + seam;

  // the crust of the right plate lies on the ocean floor when the run starts
  for (let i = 0; i < 260; i++) crustTable[i] = right.crust(i * 0.01);
  solve(0); { const c = []; for (let i = 0; i < 260; i++) c.push(smoothMin(right.crust(i * 0.01), Math.max(right.surface(i * 0.01) - pick(S.sup, i * 0.01), 0), 0.16)); crustTable.set(c); } S.t = -1;

  // ---- the scrap of ocean floor: carried by the plate, then torn off and sinking ----------------------------------------------------------------
  const B = p.breakOff, frozen = {};
  { solve(B.t); frozen.P = S.P.slice(); frozen.X = S.X.slice(); frozen.A = S.A.slice(); frozen.C = S.C.slice(); frozen.feed = S.feed; frozen.shift = S.shift; S.t = -1; }
  function scrapPos(s, d, t, out) {
    if (t <= B.t) { solve(t); return onPlate(s, d, out); }
    const f = clamp((s + frozen.feed - L0) / DL, 0, NL - 1.0001), i = Math.floor(f), k = f - i, a = lerp(frozen.A[i], frozen.A[i + 1], k); d = depthOn(lerp(frozen.C[i], frozen.C[i + 1], k), d);
    const x = lerp(frozen.X[i], frozen.X[i + 1], k) - d * Math.sin(a) + frozen.shift, y = lerp(frozen.P[i], frozen.P[i + 1], k) - d * Math.cos(a);
    const q = smoothI(-0.02, 0.05, t - B.t) / (1 - B.t), turn = -B.turn * DEG * q, c = Math.cos(turn), n = Math.sin(turn), dx = x - B.pivot[0], dy = y - B.pivot[1];
    out[0] = B.pivot[0] + dx * c - dy * n + B.drift * q; out[1] = B.pivot[1] + dx * n + dy * c - B.speed * (1 - B.t) * q; return out;
  }

  return {
    p, feed1, closed, S, K, faults, ranges, total, L0, DL, NL, feed, shift, strain, pushed, slip, surfaceD, detachD, baseD, faultD, sheetTopD, footTopD, carry, topAt, solve, onPlate, frameAt, onFrame, scrapPos, pick,
    columnX, columnAt, lambda, crust0, rightTop, floating, bandAt, seamAbove, lidFloor, labelLeft, labelRight, rockLabel, joined,
  };
}

// ---- grids for the section ------------------------------------------------------------------------------------------------------------
// mat of the continental bodies = (place along the plate, depth below the old land surface, layer, height above the fault below).
//   layer: 0..1 inside the crust, 1..2 from the base of the crust to the base of the plate.
// Neighbouring bodies overlap a little below the one that is painted later, so no gap can open between them.
const LAP = 0.035, FAR = 9, out = [0, 0], way = [0, 0], fr = { x: 0, y: 0, sin: 0, cos: 1, c: 0 };

/** Left plate below the thrust faults: foreland, lower crust and mantle part. */
export function fillFoot(model, body, t, { sLeft, above = 0.5, fringe = 0.1 }) {
  const { nx, ny, pos, mat, tex } = body, { left } = model.p, crustRows = Math.round((ny - 2) * 0.5), tip = model.faults[model.K - 1].tip, gone = model.S; model.solve(t);
  for (let i = 0; i < nx; i++) {
    const u = i / (nx - 1), s = sLeft * (1 - u) * (1 - 0.45 * u), top = model.footTopD(s), base = model.baseD(s) + fringe;
    const free = 1 - smooth(tip - 0.35, tip, s) * (gone.u[model.K - 1] > 0 ? 1 : 0), up = lerp(LAP, above, Math.max(free, s < tip ? 0.2 : 0)) * (s > -0.9 ? 1 - smooth(-0.9, -0.6, s) : 1);
    model.frameAt(s, fr);
    for (let j = 0; j < ny; j++) {
      const k = (j + i * ny) * 2, m = k * 2;
      const d = j === 0 ? top - Math.max(up, s > tip ? LAP : 0) : j <= crustRows ? lerp(top, Math.max(left.crust, top + 0.02), (j - 1) / (crustRows - 1)) : lerp(left.crust, base, (j - crustRows) / (ny - 1 - crustRows));
      model.onFrame(fr, d, out); pos[k] = out[0]; pos[k + 1] = out[1];
      mat[m] = s; mat[m + 1] = d + left.land; mat[m + 2] = d <= left.crust ? (d + left.land) / (left.crust + left.land) : 1 + (d - left.crust) / (base - fringe - left.crust); mat[m + 3] = FAR;
      if (tex) { tex[k] = s; tex[k + 1] = d + left.land; }
    }
  }
}

/** Thrust sheet k (0 = the one at the back). */
export function fillSheet(model, body, t, k, { above = 0.95 } = {}) {
  const { nx, ny, pos, mat, tex } = body, { left, fold } = model.p, [r0, r1] = model.ranges[k], S = model.solve(t), moved = S.u[k], run = S.sum[k] / Math.max(model.total, 1e-6);
  const slope = 0.62, sharp = smooth(0, 0.08, moved);
  for (let i = 0; i < nx; i++) {
    const s = lerp(r0, r1, i / (nx - 1)), top = model.sheetTopD(k, s), bottom = model.faultD(k, s), thick = Math.max(bottom - top, 0);
    const buried = k > 0 && S.u[k - 1] > 0 ? smooth(model.faults[k - 1].tip - 0.02, model.faults[k - 1].tip + 0.02, s) : 0;
    const up = Math.max(LAP, Math.min(above, (s - r0) * slope + ((s - r0) * 1.7) ** 3 + 0.01) * (1 - buried));          // the fault goes on upward and steepens
    const wave = fold * run * (Math.sin(s * 9.5 + k * 2.1) + 0.6 * Math.sin(s * 17 + k)) * smooth(0, 0.2, s - r0) * smooth(0, 0.35, r1 - s);
    model.carry(k, s, 0, way); model.frameAt(way[0], fr); const down = way[1];           // all rock of a column makes the same way
    for (let j = 0; j < ny; j++) {
      const q = (j + i * ny) * 2, m = q * 2, d = j === 0 ? top - up : lerp(top, bottom, (j - 1) / (ny - 2)), h = bottom - d;
      model.onFrame(fr, d + down - wave * smooth(0, 0.2, h), out); pos[q] = out[0]; pos[q + 1] = out[1];
      mat[m] = s; mat[m + 1] = d + left.land; mat[m + 2] = (d + left.land) / (left.crust + left.land); mat[m + 3] = h + (1 - sharp) * FAR;
      if (tex) { tex[q] = s; tex[q + 1] = d + left.land; }
    }
  }
}

/** Dark band squeezed between the plates: mud and pieces of the old ocean floor. mat = (x', depth below the ground, height above the left plate, thickness). */
export function fillSeam(model, body, t) {
  const { nx, ny, pos, mat } = body, S = model.solve(t), x0 = -0.8, x1 = Math.max(Math.min(model.p.suture.reach + 0.1, S.feed), 0.1);
  for (let i = 0; i < nx; i++) {
    const x = lerp(x0, x1, i / (nx - 1)), low = x < 0 ? model.seamAbove(x, t) : model.pick(S.sup, x), b = model.bandAt(Math.max(x, 0), t), ground = model.pick(S.H, x);
    for (let j = 0; j < ny; j++) {
      const k = (j + i * ny) * 2, m = k * 2, y = j === ny - 1 ? low + b + LAP * smooth(0.001, 0.01, b) : low - 0.002 + b * (j / (ny - 2));
      pos[k] = x + S.shift; pos[k + 1] = y; mat[m] = x; mat[m + 1] = ground - y; mat[m + 2] = y - low; mat[m + 3] = b;
    }
  }
}

/** Mud that settles in the closing sea and lies flat on both slopes. */
export function fillMud(model, body, t) {
  const { nx, ny, pos, mat } = body, S = model.solve(t), x0 = -2.8, x1 = 1.0;
  for (let i = 0; i < nx; i++) {
    const x = lerp(x0, x1, i / (nx - 1)), low = model.pick(S.raw, x), wet = S.fill > low + 0.001, high = wet ? S.fill + LAP : low - 0.004;
    for (let j = 0; j < ny; j++) {
      const k = (j + i * ny) * 2, m = k * 2, y = lerp(low - 0.004, high, j / (ny - 1));
      pos[k] = x + S.shift; pos[k + 1] = y; mat[m] = x; mat[m + 1] = S.fill - y; mat[m + 2] = y - low; mat[m + 3] = 0;
    }
  }
}

/** Crust of the right plate. */
export function fillRightCrust(model, body, t, { X1, above = 0.7 }) {
  const { nx, ny, pos, mat, tex } = body, S = model.solve(t), { fold, crust } = model.p.right, c1 = crust(9);
  for (let i = 0; i < nx; i++) {
    const u = i / (nx - 1), X = lerp(-0.8, X1, u * (0.5 + 0.5 * u)), front = X < 0, x = front ? X : model.columnX(X, t), lam = model.lambda(Math.max(X, 0), t), c0 = Math.max(model.crust0(Math.max(X, 0)), 1e-4), lamMid = (1 + model.lambda(Math.max(X, 0), 1)) / 2;
    const top = front ? model.seamAbove(X, t) + model.bandAt(0, t) + c0 / lam : model.rightTop(X, x, t), bend = fold.amp * (1 / lam - 1) * smooth(0.1, 0.7, X) * (Math.sin(X * fold.wave + 1.3 * Math.sin(X * 2.3)) * (0.75 + 0.45 * Math.sin(X * 1.7 + 1)) + 0.55 * Math.sin(X * fold.wave * 0.53 + 1.7)), label = model.rockLabel(X);
    for (let j = 0; j < ny; j++) {
      const k = (j + i * ny) * 2, m = k * 2, d = j === 0 ? -above : c0 * ((j - 1) / (ny - 2)), w = 1 - smooth(0.4, 1, d / c0);
      pos[k] = x + S.shift; pos[k + 1] = top - d / lam + bend * w;
      mat[m] = label; mat[m + 1] = d / lamMid; mat[m + 2] = d / Math.max(c0, 0.85 * c1); mat[m + 3] = (c0 - d) / lam + FAR * smooth(S.feed - 0.6, S.feed + 0.1, x) ** 2;
      if (tex) { tex[k] = label; tex[k + 1] = (d - model.p.right.surface(X)) / lamMid; }
    }
  }
}

/** Mantle part of the right plate. Its lower limit is a warm boundary, not a rock layer. The left plate pushes it back. */
export function fillRightLid(model, body, t, { X1, fringe = 0.1 }) {
  const { nx, ny, pos, mat, tex } = body, S = model.solve(t), R = model.p.right, R1 = R.push, push = R.push * smooth(model.p.lock, model.feed1, S.feed), W = R.pushWidth;
  for (let i = 0; i < nx; i++) {
    const u = i / (nx - 1), X = lerp(-0.7, X1, u), xc = model.columnX(X, t), x = xc + push * (1 - smooth(0.2, W, X));
    const C = model.columnAt(x, t), tip = x - S.feed - model.p.left.oceanLength, under = model.lidFloor(x) - 0.12 * (1 - smooth(-0.45, -0.25, tip)), moho = x < 0 ? under : model.rightTop(C, x, t) - model.crust0(C) / model.lambda(C, t);                         // further left it is hidden behind the ocean floor
    const free = smooth(model.p.breakOff.t + 0.05, model.p.breakOff.t + 0.27, t);
    const deep = -R.lid - R.lidGrow * smooth(0.3, 1, t) * (1 - smooth(3.2, 6, x));
    model.onPlate(Math.min(x - S.feed, 0), model.baseD(Math.min(x - S.feed, 0)), out); const slant = model.p.left.slant, behind = Math.max(out[1] + 0.12, deep), open = lerp(behind, deep, smooth(-slant - 0.1, -slant + 0.35, x - S.feed));   // further left it stays hidden behind the left plate
    const soft = Math.max(free, smooth(model.p.breakOff.t, model.p.breakOff.t + 0.07, t), smooth(-0.6, -0.4, tip), smooth(0, 0.15, deep - under));             // the base fades into the warm rock where no plate lies below it
    const ahead = lerp(under, deep, smooth(-0.55, 0.05, tip));                                         // in front of the ocean floor the plate has its full thickness
    const base = Math.max(deep, lerp(ahead, open, free)) - fringe * soft;
    for (let j = 0; j < ny; j++) {
      const k = (j + i * ny) * 2, m = k * 2, v = j / (ny - 1), y = lerp(moho + 0.06, Math.min(base, moho), v);
      pos[k] = x + S.shift; pos[k + 1] = y; mat[m] = X; mat[m + 1] = v * R.lid; mat[m + 2] = 1 + clamp(((moho - y) / Math.max(moho - base - fringe * soft, 0.05)) * lerp(0.6, 1, soft), 0, 1.3); mat[m + 3] = FAR;
      if (tex) { tex[k] = lerp(X, model.columnX(X, 1) + R1 * (1 - smooth(0.2, W, X)), 0.5); tex[k + 1] = 0.45 + (moho - y) / (moho - deep) * R.lid * 0.8; }
    }
  }
}

/** Scrap of ocean floor. mat = (distance to its deep end, depth below its top, distance to the plate boundary, d / thickness), tex.x = distance to the torn end. */
export function fillScrap(model, body, t, { fringe = 0.1, back = 1.1 }) {
  const { nx, ny, pos, mat, tex } = body, { left, breakOff } = model.p, L = left.oceanLength, torn = smooth(breakOff.t, breakOff.t + 0.05, t), S = model.solve(t), edge = S.feed;
  for (let i = 0; i < nx; i++) {
    const s = lerp(-back, L, i / (nx - 1)), T = s < 0 ? Math.max(left.oceanLid, model.baseD(s) + left.sea) : left.oceanLid;              // where it joins the continent it is as thick as the continent's front
    for (let j = 0; j < ny; j++) {
      const k = (j + i * ny) * 2, m = k * 2, d = j === 0 ? -0.1 * (1 - smooth(-0.15, -0.02, s + edge)) * (s > 0 ? 1 : 0) : ((j - 1) / (ny - 2)) * (T + fringe);
      model.scrapPos(s, d - left.sea, t, out); pos[k] = out[0]; pos[k + 1] = out[1];
      mat[m] = s - L; mat[m + 1] = d; mat[m + 2] = Math.max(s + edge, -3); mat[m + 3] = d / T; if (tex) { tex[k] = s + left.slant * clamp((d - left.sea - left.crust) / (left.lid - left.crust), 0, 1) + 0.08 + (1 - torn) * 0.5; tex[k + 1] = d; }
    }
  }
}
