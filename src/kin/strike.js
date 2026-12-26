// The plate boundary is not a ruler line: the whole profile is shifted along x by a gentle curve of z. bow(0) = 0, so the front section is
// always the plain profile. The same formula is written in GLSL in src/engine/glsl.js (PROFILE).
// curve (optional) bends the whole boundary into an arc: that far to the left in the middle of the block, 0 at the front and the back; depth = block.D.
export function strikePhases(s) { return s ? [s.amp, s.seed * 1.7, s.seed * 2.9 + 1, s.seed * 4.1 + 2, s.curve || 0, s.depth || 1] : [0, 0, 0, 0, 0, 1]; }
export function bow(z, [amp, a, b, c, curve = 0, depth = 1]) {
  return curve * 4 * (z / depth) * (1 + z / depth) + amp * (Math.sin(z * 1.9 + a) - Math.sin(a) + 0.45 * (Math.sin(z * 4.3 + b) - Math.sin(b)) + 0.2 * (Math.sin(z * 9.7 + c) - Math.sin(c)));
}
