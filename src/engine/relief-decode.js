// Decoder for assets/gen/<name>_h.bin (written by tools/gen/relief_encode.c; keep the two in step).
// The heights are not stored as an image on purpose: private windows of Firefox and Safari add noise to pixels read back from a canvas.

const CONTEXTS = 24;

function context(a) {
  if (a < 2) return a;
  const l = 31 - Math.clz32(a);
  const c = 2 * l + ((a >> (l - 1)) & 1);
  return c < CONTEXTS ? c : CONTEXTS - 1;
}

/** Exact integer levels 0 .. 2^bits-1, row by row (row = z, column = x). */
export function decodeLevels(bytes, { width: W, height: H, coef }) {
  const [c0, c1, c2, c3, c4, c5, c6] = coef;
  const S = W + 4;
  const P = new Int32Array(S * (H + 2)), E = new Int32Array(S * (H + 2)), out = new Uint16Array(W * H);
  const A = new Int32Array(CONTEXTS), N = new Int32Array(CONTEXTS).fill(1);
  for (let k = 0; k < CONTEXTS; k++) A[k] = 4 << Math.trunc(k / 3);
  let pos = 0, acc = 0, have = 0;                              // `have` unread bits in the low end of acc
  const bits = (n) => {
    while (have < n) { acc = ((acc & 0xffff) << 8) | (pos < bytes.length ? bytes[pos] : 0); pos++; have += 8; }
    have -= n;
    return (acc >>> have) & ((1 << n) - 1);
  };
  for (let y = 0; y < H; y++) {
    const r = (y + 2) * S + 2, u = r - S, v = u - S;
    P[r - 1] = P[r - 2] = P[u];
    for (let x = 0; x < W; x++) {
      const i = r + x, n = u + x, w = P[i - 1], a = P[n], b = P[n - 1], c = P[n + 1];
      const p = w + ((c0 * (a - w) + c1 * (b - w) + c2 * (c - w) + c3 * (P[i - 2] - w) + c4 * (P[v + x] - w) + c5 * (P[v + x + 1] - w) + c6 * (P[n + 2] - w) + 128) >> 8);
      const t = context(2 * (E[i - 1] + E[n]) + E[n - 1] + E[n + 1] + ((Math.abs(w - b) + Math.abs(a - b) + Math.abs(c - a)) >> 3));
      let k = 0;
      while ((N[t] << k) < A[t]) k++;
      let h = 0;
      while (h < 20 && bits(1) === 0) h++;
      const z = h < 20 ? (h << k) | (k ? bits(k) : 0) : (bits(9) << 9) | bits(9);
      const d = z & 1 ? -((z + 1) >> 1) : z >> 1;
      A[t] += z;
      if (++N[t] === 64) { N[t] >>= 1; A[t] >>= 1; }
      P[i] = p + d; E[i] = d < 0 ? -d : d; out[y * W + x] = P[i];
    }
    P[r + W] = P[r + W + 1] = P[r + W - 1];
    E[r + W] = E[r + W + 1] = E[r + W - 1];
  }
  return out;
}

/**
 * Heights 0..1 as Float32Array(width*height), row = z, column = x.
 * Flat ground would show the 4096 levels as faint terraces under a low sun, so cells whose neighbours are at most two levels
 * away are relaxed, never by more than half a level: the result still rounds to exactly the stored values.
 */
export function decodeRelief(bytes, meta, smooth = 10) {
  const { width: W, height: H, bits } = meta;
  const q = decodeLevels(bytes, meta), level = (1 << bits) - 1, cells = [];
  let h = Float32Array.from(q), g = Float32Array.from(q);
  for (let y = 0; y < H && smooth > 0; y++) {
    const up = ((y + H - 1) % H) * W, dn = ((y + 1) % H) * W, r = y * W;
    for (let x = 1; x < W - 1; x++) {
      const c = q[r + x];
      if (Math.abs(q[r + x - 1] - c) < 3 && Math.abs(q[r + x + 1] - c) < 3 && Math.abs(q[up + x] - c) < 3 && Math.abs(q[dn + x] - c) < 3) cells.push(r + x);
    }
  }
  const T = W * H;
  for (let s = 0; s < smooth; s++) {
    for (const i of cells) {
      const m = 0.25 * (h[i - 1] + h[i + 1] + h[i >= W ? i - W : i + T - W] + h[i + W < T ? i + W : i + W - T]);
      g[i] = Math.min(q[i] + 0.49, Math.max(q[i] - 0.49, m));
    }
    [h, g] = [g, h];
  }
  for (let i = 0; i < T; i++) h[i] /= level;
  return h;
}
