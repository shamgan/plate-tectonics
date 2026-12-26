// Kinematics of a strike-slip fault: one full earthquake cycle. Pure functions, no drawing.
//
// The fault is the vertical plane x = 0 and runs along z (toward the viewer = +z). Rock is named by the place it had at the start, (x, y, z);
// it only ever moves along z, so the two sides can never part or overlap. The left side (x < 0) moves toward the viewer, the right side
// away from the viewer: whoever stands on one side and looks across sees the other side move to the LEFT (left-lateral, like the Dead Sea fault).
//
//   while the fault is locked:  u = -side * U * load * bend(|x|)         side = -1 left, +1 right; bend = arctan curve, 0 at the fault, 1 at the edge of the block
//   after the rupture:          u = -side * U * load                     straight again, broken at the fault
//   in between, every point jumps from the first to the second. The jump runs along the fault, away from the focus, and takes the whole height of
//   the rock at once: if it also climbed from the focus to the ground, the front would part like an eye for a moment, as if a hole had opened.
//   from t1 on the fault is locked again, and a new, slow strain is added on top: the plates never rest.
//
// The same formulas are needed on the graphics card. SLIP_GLSL holds them; test/sliding.test.mjs checks that both versions agree.
import { clamp } from './util.js';

const ACROSS = 0.35;                         // the pieces straighten this much later per unit away from the fault than along it
const step3 = (a, b, x) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };

export function createStrikeSlip(p) {
  const { U, L, X, focus, vS, vP, rise, t0, tRupture, t1, again, duration, wave } = p, full = Math.atan(X / L);
  /** Far-field motion as a share of U: starts gently, then steady until the rupture. */
  const load = (t) => {
    const w = 0.12, k = clamp((t - t0) / (tRupture - t0), 0, 1), area = 1 - w / 2;
    return (k < w ? (k * k) / (2 * w) : k - w / 2) / area;
  };
  /** The next build-up, as a share of U: it has begun again at t1 and reaches `again` at t = 1. */
  const load2 = (t) => { const w = 0.25, k = clamp((t - t1) / (1 - t1), 0, 1); return (again * (k < w ? (k * k) / (2 * w) : k - w / 2)) / (1 - w / 2); };
  /** Seconds since the rupture began; negative before. */
  const tau = (t) => (t - tRupture) * duration;
  const bend = (ax) => Math.atan(ax / L) / full;
  const dist = (x, y, z) => Math.hypot(x - focus[0], y - focus[1], z - focus[2]);
  /** 0 = still strained, 1 = strain released. The front runs outward along the fault at the speed of shear waves; y does not matter. */
  const released = (x, y, z, s) => step3(0, rise, s - Math.hypot((x - focus[0]) * ACROSS, z - focus[2]) / vS);
  /** Displacement along z. side = -1 left, +1 right (needed at x = 0, where both sides meet). */
  const slip = (side, x, y, z, t) => { const s = tau(t), b = bend(Math.abs(x)), r = s <= 0 ? 0 : released(x, y, z, s); return -side * U * (load(t) * (b + (1 - b) * r) + load2(t) * b); };
  const train = (q) => (q <= 0 ? 0 : step3(0, 0.10, q) * Math.exp(-q * wave.decay) * Math.sin((q * 6.2831853) / wave.length));
  /** Up and down motion of the ground while the waves pass, at a place in the world. */
  const ripple = (x, y, z, t) => {
    const s = tau(t); if (s <= 0) return 0; const r = dist(x, y, z), fade = 1 - step3(wave.fade0, wave.fade1, s);
    return (wave.amp * fade * (train(vS * s - r) + 0.4 * train(vP * s - r))) / (1 + 0.35 * r);
  };
  /** Quick sideways trembling after the shear wave has arrived. Both sides of the fault tremble together, so no gap opens. */
  const tremble = (x, y, z, t) => { const s = tau(t); if (s <= 0) return 0; const q = s - dist(x, y, z) / vS; return q <= 0 ? 0 : wave.shake * step3(0, 0.08, q) * Math.exp(-q * 1.5) * Math.sin(q * 52) * (1 - step3(wave.fade0, wave.fade1, s)); };
  /** Where the rock point (x, y, z) of one side is at time t. */
  const carry = (side, x, y, z, t) => { const w = z + slip(side, x, y, z, t); return [x + tremble(x, y, w, t), y + ripple(x, y, w, t), w]; };
  return { p, load, load2, tau, bend, released, slip, ripple, tremble, carry, dist };
}

/** Needs the uniforms uSlip (U, L, load, tau), uAgain (load2), uSlip2 (X, vS, vP, rise), uFocus4 (x, y, z, shake), uWave (amp, length, decay, fade), all filled by slipUniforms(). */
export const SLIP_GLSL = /* glsl */`
uniform vec4 uSlip, uSlip2, uWave, uFocus4; uniform float uAgain;
#define uFocus uFocus4.xyz
float step3(float a, float b, float x) { float k = clamp((x - a) / (b - a), 0.0, 1.0); return k * k * (3.0 - 2.0 * k); }
float slipOf(float side, vec3 p) {
  float b = atan(abs(p.x) / uSlip.y) / atan(uSlip2.x / uSlip.y);
  float r = uSlip.w <= 0.0 ? 0.0 : step3(0.0, uSlip2.w, uSlip.w - length((p.xz - uFocus.xz) * vec2(${ACROSS}, 1.0)) / uSlip2.y);
  return -side * uSlip.x * (uSlip.z * (b + (1.0 - b) * r) + uAgain * b);
}
/** Seconds since the ground on the fault line at depth z into the block broke. */
float brokenFor(float z) { return uSlip.w - abs(z - uFocus.z) / uSlip2.y; }
float train(float q) { return q <= 0.0 ? 0.0 : step3(0.0, 0.10, q) * exp(-q * uWave.z) * sin(q * 6.2831853 / uWave.y); }
float rippleOf(vec3 w) {
  if (uSlip.w <= 0.0) return 0.0;
  float r = distance(w, uFocus);
  return uWave.x * uWave.w * (train(uSlip2.y * uSlip.w - r) + 0.4 * train(uSlip2.z * uSlip.w - r)) / (1.0 + 0.35 * r);
}
float trembleOf(vec3 w) { float q = uSlip.w - distance(w, uFocus) / uSlip2.y; return uSlip.w <= 0.0 || q <= 0.0 ? 0.0 : uFocus4.w * step3(0.0, 0.08, q) * exp(-q * 1.5) * sin(q * 52.0) * uWave.w; }
`;

/** Values for the uniforms above. out = {slip:[4], slip2:[4], wave:[4], focus:[4], again} */
export function slipUniforms(m, t, out) {
  const { U, L, X, focus, vS, vP, rise, wave } = m.p, s = m.tau(t);
  out.slip[0] = U; out.slip[1] = L; out.slip[2] = m.load(t); out.slip[3] = s; out.again = m.load2(t);
  out.slip2[0] = X; out.slip2[1] = vS; out.slip2[2] = vP; out.slip2[3] = rise;
  out.wave[0] = wave.amp; out.wave[1] = wave.length; out.wave[2] = wave.decay; out.wave[3] = 1 - step3(wave.fade0, wave.fade1, s);
  for (let i = 0; i < 3; i++) out.focus[i] = focus[i]; out.focus[3] = wave.shake;
  return out;
}
