// Small maths helpers shared by all kinematic models. Pure functions only.
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, k) => a + (b - a) * k;
export const smooth = (a, b, x) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
/** d(smooth)/dx */
export const smoothD = (a, b, x) => { const k = (x - a) / (b - a); return k <= 0 || k >= 1 ? 0 : (6 * k * (1 - k)) / (b - a); };
/** Smooth maximum with compact support: equals max(a,b) exactly when |a-b| >= k. */
export const smoothMax = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.max(a, b) + h * h * k * 0.25; };
export const smoothMin = (a, b, k) => -smoothMax(-a, -b, k);

/** Deterministic random numbers (mulberry32). */
export function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
