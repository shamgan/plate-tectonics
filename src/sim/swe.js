// Two-dimensional shallow-water solver with wetting and drying. Pure functions and typed arrays, no drawing here.
//
//   dh/dt + d(hu)/dx + d(hv)/dz = 0,   momentum driven by the slope of the water surface, slowed down by friction on the ground.
//
// Finite volumes: second order (limited slopes, MUSCL-Hancock), HLL fluxes, hydrostatic reconstruction (Audusse et al. 2004). This scheme keeps a
// lake exactly at rest over any bottom, never makes negative depths, and lets the shoreline move over dry land. x and z are advanced one after
// the other. The ground may move while the water runs (setBed): the water column on it is lifted or lowered, nothing else is imposed on the sea.
//
// The grid is finer near the coast: columns have their own widths dx[i]; rows have the same width dz.

const DRY = 1e-5;          // thinner films of water do not move

/**
 * opts = { xEdges: Float64Array(nx + 1), nz, dz, g, friction: Float32Array(nx*nz) | number, open: {left, right, front, back}, cfl }
 * Row j = 0 lies at the front (z = 0), rows run to the back. A side is a wall unless it is open (waves leave through it).
 */
export function createSolver(opts) {
  const { xEdges, nz, dz, g = 1, cfl = 0.8 } = opts, nx = xEdges.length - 1, n = nx * nz, open = opts.open || {};
  const h = new Float64Array(n), hu = new Float64Array(n), hv = new Float64Array(n), bed = new Float64Array(n);
  const rough = typeof opts.friction === 'object' ? opts.friction : new Float32Array(n).fill(opts.friction || 0);
  const M = Math.max(nx, nz) + 4, A = () => new Float64Array(M);
  const invX = A(), invZ = A().fill(1 / dz); for (let i = 0; i < nx; i++) invX[i + 2] = 1 / (xEdges[i + 1] - xEdges[i]);
  invX[1] = invX[2]; invX[0] = invX[2]; invX[nx + 2] = invX[nx + 3] = invX[nx + 1];
  const area = new Float64Array(nx); for (let i = 0; i < nx; i++) area[i] = (xEdges[i + 1] - xEdges[i]) * dz;
  // one line of cells with two ghost cells at each end
  const lh = A(), lm = A(), lt = A(), lz = A(), lw = A(), lu = A(), lv = A();
  const hm = A(), hp = A(), zm = A(), zp = A(), um = A(), up = A(), vm = A(), vp = A();
  let speed = 0, sweepSwap = false;

  /** Advances one line by dt. m = momentum along the line, t = momentum across it. Cells 2 .. len+1 are real. Returns nothing; writes lh, lm, lt. */
  function line(len, dt, inv, openA, openB) {
    const a = 2, b = len + 1; let w0 = a, w1 = b;
    while (w0 <= b && lh[w0] <= DRY) w0++; if (w0 > b) return false;           // a dry line has nothing to do; of the others only the wet part (and its neighbours) is worked on
    while (lh[w1] <= DRY) w1--; const from = w0 - 2 < a ? a : w0 - 2, to = w1 + 2 > b ? b : w1 + 2;
    for (let k = 1; k <= 2; k++) {                                            // ghost cells: a mirror for walls, a copy for open sides
      const s = openA ? a : a + k - 1, e = openB ? b : b - k + 1, sa = openA ? 1 : -1, sb = openB ? 1 : -1;
      lh[a - k] = lh[s]; lm[a - k] = sa * lm[s]; lt[a - k] = lt[s]; lz[a - k] = lz[s];
      lh[b + k] = lh[e]; lm[b + k] = sb * lm[e]; lt[b + k] = lt[e]; lz[b + k] = lz[e];
    }
    for (let i = from - 2; i <= to + 2; i++) {
      const q = lh[i]; lw[i] = q + lz[i];
      if (q > DRY) { const k = q > 2e-3 ? 1 / q : 2 * q / (q * q + 4e-6); lu[i] = lm[i] * k; lv[i] = lt[i] * k; } else { lu[i] = 0; lv[i] = 0; }
    }
    // limited slopes, half a time step ahead, values at both faces of every cell
    for (let i = from - 1; i <= to + 1; i++) {
      const q = lh[i]; let dh = 0, dw = 0, du = 0, dv = 0;
      if (q > 1e-4) {
        let p = q - lh[i - 1], r = lh[i + 1] - q; if (p * r > 0) { const c = 0.5 * (p + r); p = p < 0 ? -p : p; r = r < 0 ? -r : r; const l = 1.5 * (p < r ? p : r); dh = c > l ? l : c < -l ? -l : c; const cap = 1.9 * q; dh = dh > cap ? cap : dh < -cap ? -cap : dh; }
        if (lh[i - 1] > DRY && lh[i + 1] > DRY) {
          p = lw[i] - lw[i - 1]; r = lw[i + 1] - lw[i]; if (p * r > 0) { const c = 0.5 * (p + r); p = p < 0 ? -p : p; r = r < 0 ? -r : r; const l = 1.5 * (p < r ? p : r); dw = c > l ? l : c < -l ? -l : c; }
          p = lu[i] - lu[i - 1]; r = lu[i + 1] - lu[i]; if (p * r > 0) { const c = 0.5 * (p + r); p = p < 0 ? -p : p; r = r < 0 ? -r : r; const l = p < r ? p : r; du = c > l ? l : c < -l ? -l : c; }
          p = lv[i] - lv[i - 1]; r = lv[i + 1] - lv[i]; if (p * r > 0) { const c = 0.5 * (p + r); p = p < 0 ? -p : p; r = r < 0 ? -r : r; const l = p < r ? p : r; dv = c > l ? l : c < -l ? -l : c; }
        } else { dh = 0; dw = 0; }
      }
      const c = 0.5 * dt * inv[i], u = lu[i]; let qs = q - c * (q * du + u * dh); if (qs < 0.5 * Math.abs(dh)) qs = 0.5 * Math.abs(dh);
      const us = u - c * (u * du + g * dw), vs = lv[i] - c * u * dv, ws = qs + lz[i];
      hm[i] = qs - 0.5 * dh; hp[i] = qs + 0.5 * dh; zm[i] = ws - 0.5 * dw - hm[i]; zp[i] = ws + 0.5 * dw - hp[i];
      um[i] = us - 0.5 * du; up[i] = us + 0.5 * du; vm[i] = vs - 0.5 * dv; vp[i] = vs + 0.5 * dv;
    }
    // fluxes through the faces; f0, f1, f2 belong to the face left of cell i
    let f0 = 0, f1 = 0, f2 = 0, hR = 0, top = speed;
    for (let i = from; i <= to + 1; i++) {
      const l = i - 1, zf = zp[l] > zm[i] ? zp[l] : zm[i]; let hl = hp[l] + zp[l] - zf, hr = hm[i] + zm[i] - zf; if (hl < 0) hl = 0; if (hr < 0) hr = 0;
      let e0 = 0, e1 = 0, e2 = 0;
      if (hl > DRY || hr > DRY) {
        const ul = up[l], ur = um[i], cl = Math.sqrt(g * hl), cr = Math.sqrt(g * hr);
        let sl, sr;
        if (hl <= DRY) { sl = ur - 2 * cr; sr = ur + cr; } else if (hr <= DRY) { sl = ul - cl; sr = ul + 2 * cl; }
        else { const cs = 0.5 * (cl + cr) + 0.25 * (ul - ur), us = 0.5 * (ul + ur) + cl - cr, c = cs > 0 ? cs : 0; sl = ul - cl < us - c ? ul - cl : us - c; sr = ur + cr > us + c ? ur + cr : us + c; }
        const ql = hl * ul, qr = hr * ur, pl = ql * ul + 0.5 * g * hl * hl, pr = qr * ur + 0.5 * g * hr * hr;
        if (sl >= 0) { e0 = ql; e1 = pl; } else if (sr <= 0) { e0 = qr; e1 = pr; } else { const k = 1 / (sr - sl); e0 = (sr * ql - sl * qr + sl * sr * (hr - hl)) * k; e1 = (sr * pl - sl * pr + sl * sr * (qr - ql)) * k; }
        e2 = e0 > 0 ? e0 * vp[l] : e0 * vm[i];
        const s = Math.max(-sl, sr) * (inv[i] > inv[l] ? inv[i] : inv[l]); if (s > top) top = s;
      }
      if (i > from) {                                                         // cell l now knows both of its faces
        const c = dt * inv[l]; let q = lh[l] - c * (e0 - f0); if (q < 0) q = 0;
        lm[l] += c * (f1 - e1 + 0.5 * g * (hl * hl - hp[l] * hp[l] - hR * hR + hm[l] * hm[l]) - 0.5 * g * (hm[l] + hp[l]) * (zp[l] - zm[l]));
        lt[l] -= c * (e2 - f2); lh[l] = q;
        if (q <= DRY) { lm[l] = 0; lt[l] = 0; }
      }
      f0 = e0; f1 = e1; f2 = e2; hR = hr;
    }
    speed = top; return true;
  }
  function sweepX(dt) {
    for (let j = 0, o = 0; j < nz; j++, o += nx) {
      for (let i = 0; i < nx; i++) { const k = o + i; lh[i + 2] = h[k]; lm[i + 2] = hu[k]; lt[i + 2] = hv[k]; lz[i + 2] = bed[k]; }
      if (line(nx, dt, invX, open.left, open.right)) for (let i = 0; i < nx; i++) { const k = o + i; h[k] = lh[i + 2]; hu[k] = lm[i + 2]; hv[k] = lt[i + 2]; }
    }
  }
  function sweepZ(dt) {
    for (let i = 0; i < nx; i++) {
      for (let j = 0, k = i; j < nz; j++, k += nx) { lh[j + 2] = h[k]; lm[j + 2] = hv[k]; lt[j + 2] = hu[k]; lz[j + 2] = bed[k]; }
      if (line(nz, dt, invZ, open.front, open.back)) for (let j = 0, k = i; j < nz; j++, k += nx) { h[k] = lh[j + 2]; hv[k] = lm[j + 2]; hu[k] = lt[j + 2]; }
    }
  }
  function rub(dt) {
    for (let k = 0; k < n; k++) {
      const q = h[k]; if (q <= DRY) { hu[k] = hv[k] = 0; continue; } if (rough[k] === 0) continue;
      const a = hu[k], b = hv[k], s = Math.sqrt(a * a + b * b); if (s === 0) continue;
      const f = 1 / (1 + dt * rough[k] * s / (q * q)); hu[k] = a * f; hv[k] = b * f;                      // quadratic friction, implicit, so it can only slow down
    }
  }
  /** Largest stable time step for the present state. */
  function stableStep() {
    let top = 1e-9;
    for (let j = 0, k = 0; j < nz; j++) for (let i = 0; i < nx; i++, k++) {
      const q = h[k]; if (q <= DRY) continue; const c = Math.sqrt(g * q), r = q > 2e-3 ? 1 / q : 2 * q / (q * q + 4e-6);
      const a = (Math.abs(hu[k]) * r + c) * invX[i + 2], b = (Math.abs(hv[k]) * r + c) / dz; if (a > top) top = a; if (b > top) top = b;
    }
    return cfl / top;
  }
  const S = {
    nx, nz, dz, g, h, hu, hv, bed, area, xEdges, time: 0, steps: 0,
    /** Fills the basin up to a level. */
    fill(level) { for (let k = 0; k < n; k++) { h[k] = Math.max(level - bed[k], 0); hu[k] = hv[k] = 0; } },
    volume() { let v = 0; for (let j = 0, k = 0; j < nz; j++) for (let i = 0; i < nx; i++, k++) v += h[k] * area[i]; return v; },
    stableStep,
    /** One time step, not longer than `most`. `move(time, bed)` may change the bed for the new time before the water reacts. Returns dt. */
    step(most = Infinity, move) {
      // the speeds met by the last sweep give the next step; the full scan is only needed at the start
      const dt = Math.min(speed > 0 ? cfl / speed : stableStep(), most); speed = 0;
      if (move) move(S.time + dt, bed);
      if (sweepSwap) { sweepZ(dt); sweepX(dt); } else { sweepX(dt); sweepZ(dt); } sweepSwap = !sweepSwap;
      rub(dt); S.time += dt; S.steps++; if (speed === 0) speed = 1e-9; return dt;
    },
  };
  return S;
}
