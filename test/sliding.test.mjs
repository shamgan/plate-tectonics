// S5, sliding past each other: the motion, the earthquake and the land it moves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SLIP_GLSL, slipUniforms } from '../src/kin/strikeslip.js';
import { createScene, slip } from '../src/scenes/sliding.js';
import { bakeGround, bakeLight, BLOCK, groundAt, looseRocks, PALMS, plantAll, ROAD, wadiZ } from '../src/scenes/sliding-ground.js';
import { decodeRelief } from '../src/engine/relief-decode.js';
import { sliding as TEXTS } from '../src/texts.js';

const scene = createScene(), { U, tRupture, duration, focus, X } = slip.p, times = Array.from({ length: 201 }, (_, i) => i / 200), before = times.filter((t) => t <= tRupture);
const places = []; for (const y of [0.1, -0.5, -1.3, -2.1]) for (const z of [0, -1, -2.5, -4.2]) places.push([y, z]);
const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m || ''} ${a} vs ${b}`);

test('locked: the rock is whole across the fault, however much it is strained', () => {
  for (const t of before) for (const [y, z] of places) {
    assert.equal(Math.abs(slip.slip(-1, 0, y, z, t)), 0); assert.equal(Math.abs(slip.slip(1, 0, y, z, t)), 0);
    near(slip.slip(-1, -1e-4, y, z, t), slip.slip(1, 1e-4, y, z, t), 1e-3, 'neighbours on both sides');
  }
});

test('locked: a straight line bends into an S that grows without a pause while the far ends keep moving', () => {
  let last = 0;
  for (const t of before.filter((q) => q > slip.p.t0 + 0.005)) {
    const far = -slip.slip(1, X, 0, -1, t); assert.ok(far > last, `far field moves at t=${t}`); last = far;
    let u = 0; for (let x = 0.1; x <= X; x += 0.1) { const v = -slip.slip(1, x, 0, -1, t); assert.ok(v > u, 'monotone away from the fault'); u = v; near(slip.slip(-1, -x, 0, -1, t), v, 1e-12, 'both sides alike'); }
    const half = -slip.slip(1, slip.p.L, 0, -1, t) / far; assert.ok(half > 0.45 && half < 0.6, 'the bend is close to the fault');
  }
  // steady: the second and the third quarter of the build-up move the far field equally far
  const at = (k) => slip.load(slip.p.t0 + k * (tRupture - slip.p.t0)); near(at(0.5) - at(0.25), at(0.75) - at(0.5), 1e-9);
});

test('after the rupture the strain is gone: straight pieces, and the offset equals the accumulated motion of the plates', () => {
  const calm = slip.p.t1; for (const [y, z] of places) for (let x = 0; x <= X; x += 0.05) { near(slip.slip(1, x, y, z, calm), -U, 1e-12); near(slip.slip(-1, -x, y, z, calm), U, 1e-12); }
  const accumulated = slip.slip(-1, -X, 0, -1, tRupture) - slip.slip(1, X, 0, -1, tRupture), offset = slip.slip(-1, 0, 0, -1, calm) - slip.slip(1, 0, 0, -1, calm);
  near(offset, accumulated, 1e-12); near(offset, 2 * U, 1e-12);
});

test('then the next build-up begins: the plates go on, slowly, while the fault is locked again', () => {
  assert.ok(slip.p.again >= 0.05 && slip.p.again <= 0.08); let last = -slip.slip(1, X, 0, -1, slip.p.t1);
  for (const t of times.filter((q) => q > slip.p.t1 + 0.004)) { const far = -slip.slip(1, X, 0, -1, t); assert.ok(far > last, `far field moves at t=${t}`); last = far; near(slip.slip(-1, 0, 0, -1, t) - slip.slip(1, 0, 0, -1, t), 2 * U, 1e-12, 'the offset at the fault stays'); }
  near(last, U * (1 + slip.p.again), 1e-12);
  near(slip.p.t1, tRupture + slip.p.wave.fade1 / duration, 0.01, 'it begins when the shaking ends');
});

test('left-lateral: seen from either side, the other side has moved to the left', () => {
  const up = [0, 1, 0], left = (f) => [up[1] * f[2] - up[2] * f[1], up[2] * f[0] - up[0] * f[2], up[0] * f[1] - up[1] * f[0]];       // up x forward
  for (const t of [0.4, tRupture, 0.7, 1]) for (const side of [-1, 1]) {                                                       // side = where the observer stands, looking across the fault
    const me = slip.slip(side, side * 2, 0, -1, t), other = slip.slip(-side, -side * 2, 0, -1, t); assert.ok((other - me) * left([-side, 0, 0])[2] > 0.1 * U, `observer on side ${side}, t=${t}`);
  }
  // in the picture (camera in front, z toward the viewer): the left half comes nearer, the right half goes away
  assert.ok(scene.cameras.main.pos[2] > 0 && slip.slip(-1, -2, 0, -1, 1) > 0 && slip.slip(1, 2, 0, -1, 1) < 0);
  const [a, b] = scene.arrows(0.3); assert.ok(a.x < 0 && a.dz > 0 && b.x > 0 && b.dz < 0 && a.dx === 0 && b.dx === 0, 'arrows point the same way as the motion, and only along the fault');
});

test('no gap opens and nothing overlaps, at any time', () => {
  const wall = (side, y, w, t) => { let z = w; for (let i = 0; i < 80; i++) z += 0.5 * (w - slip.carry(side, 0, y, z, t)[2]); return slip.carry(side, 0, y, z, t); };       // the rock of one side that lies at the fault at place w
  for (const t of [...times, ...Array.from({ length: 40 }, (_, i) => tRupture + i * 0.002)]) for (const y of [0.05, -0.6, -1.32, -2.1]) for (const w of [-0.5, -1.3, -2.6, -3.7]) {
    const a = wall(-1, y, w, t), b = wall(1, y, w, t); near(a[2], w, 1e-3); near(b[2], w, 1e-3); near(a[0], b[0], 1e-4, `both walls touch at t=${t}`); near(a[1], b[1], 1e-4, 'and stand at the same height');
  }
  for (const t of times) for (const z of [-0.2, -2]) for (const side of [-1, 1]) { let last = -9; for (let i = 0; i <= 80; i++) { const x = side < 0 ? -4 + i * 0.05 : i * 0.05, q = slip.carry(side, x, 0, z, t)[0]; assert.ok(q > last, 'rock keeps its order'); last = q; } }
  assert.equal(scene.water, false); assert.ok(!scene.spec.melt && !scene.spec.plumes, 'no magma');
});

test('the front breaks over its whole height at once: at no moment does a hole open in the middle of the rock', () => {
  const fine = Array.from({ length: 401 }, (_, i) => tRupture + (i * 0.005) / duration);                                        // every 5 ms for two seconds
  for (const t of [...times, ...fine]) for (const z of [0, -1, -2.5, -4.2]) {
    const offset = (y) => slip.slip(-1, 0, y, z, t) - slip.slip(1, 0, y, z, t), all = [0.1, -0.5, focus[1], -1.8, BLOCK.yBottom].map(offset); assert.ok(Math.max(...all) - Math.min(...all) < 0.05 * U, `t=${t} z=${z}: ${all.map((v) => v.toFixed(3))}`);
  }
});

test('slow build-up, sudden slip', () => {
  const offset = (s) => { const t = tRupture + s / duration; return (slip.slip(-1, 0, 0, 0, t) - slip.slip(1, 0, 0, 0, t)) / (2 * U); };
  let a = 0, b = 0; for (let s = 0; s < 3; s += 0.005) { if (!a && offset(s) > 0.05) a = s; if (!b && offset(s) > 0.95) b = s; }
  const build = (tRupture - slip.p.t0) * duration; assert.ok(b - a < 0.3, `slip takes ${b - a} s`); assert.ok(build > 12 && build / (b - a) > 40, `build-up takes ${build} s`);
});

test('the slip starts at the focus and spreads outward', () => {
  const when = (x, y, z) => { for (let s = 0; s < 4; s += 0.01) if (slip.released(x, y, z, s) > 0.5) return s; return 9; };
  const first = when(...focus); assert.ok(first < 0.15);
  let last = first; for (const z of [-0.5, -1.5, -3, -4.2]) { const s = when(0, focus[1], z); assert.ok(s > last); last = s; }
  assert.ok(when(1.5, 0, 0) < when(0, 0, -1.5), 'the pieces straighten faster than the tear runs along the road');
  last = first; for (const x of [0.5, 1.5, 3, 4]) { const s = when(x, focus[1], 0); assert.ok(s > last); last = s; }
  assert.equal(when(0, 0, 0), first, 'the ground above breaks together with the rock at the focus');
  assert.equal(focus[0], 0, 'the focus lies on the fault'); assert.equal(focus[2], 0, 'and in the front face, where it can be seen');
});

test('waves: none before the rupture, spreading after it, quiet again at the end', () => {
  for (const t of before) assert.equal(slip.ripple(1, 0, -1, t), 0);
  const front = (s) => { let far = 0; for (let r = 0; r < 6; r += 0.02) if (Math.abs(slip.ripple(0, focus[1] + 0, -r, tRupture + s / duration)) > 1e-4) far = r; return far; };
  assert.ok(front(0.3) < front(0.6) && front(0.6) < front(1.0)); near((front(1.0) - front(0.5)) / 0.5, slip.p.vP, 0.4, 'speed of the first wave');
  for (const [y, z] of places) { assert.equal(Math.abs(slip.ripple(1, y, z, 1)), 0); assert.equal(Math.abs(slip.tremble(1, y, z, 1)), 0); }
});

test('the graphics card uses the same formulas', () => {
  // the shader text is turned into JavaScript and compared with the functions above
  const js = SLIP_GLSL.replace(/uniform[^;]+;/g, '').replace(/#define.*$/gm, '')
    .replace(/float (\w+)\(([^)]*)\)/g, (_, n, a) => `function ${n}(${a.replace(/\b(float|vec3) /g, '')})`).replace(/\bfloat /g, 'let ')
    .replace(/length\(\(p\.xz - uFocus\.xz\) \* vec2\(([\d.]+), ([\d.]+)\)\)/, 'len(sub(p, uFocus), [$1, 0, $2])')
    .replace(/distance\((\w+), uFocus\)/g, 'len(sub($1, uFocus), [1, 1, 1])').replace(/\b(atan|sin|exp|abs)\(/g, 'Math.$1(').replace(/uFocus4\.w/g, 'uFocus.w');
  const make = new Function('uSlip', 'uSlip2', 'uWave', 'uFocus', 'uAgain', `const clamp = (x, a, b) => Math.min(Math.max(x, a), b), sub = (a, b) => [a.x - b.x, a.y - b.y, a.z - b.z], len = (v, k) => Math.hypot(v[0] * k[0], v[1] * k[1], v[2] * k[2]);${js}; return { slipOf, rippleOf, trembleOf, brokenFor };`);
  const xyzw = ([x, y, z, w]) => ({ x, y, z, w }), out = { slip: [], slip2: [], wave: [], focus: [] };
  for (const t of [0, 0.2, 0.61, 0.6225, 0.626, 0.64, 0.66, 0.7, 0.8, 0.9, 1]) {
    slipUniforms(slip, t, out); const g = make(xyzw(out.slip), xyzw(out.slip2), xyzw(out.wave), xyzw(out.focus), out.again); for (const z of [0, -1.4, -4]) near(g.brokenFor(z), slip.tau(t) - Math.abs(z) / slip.p.vS, 1e-9, 'time since the ground broke');
    for (const [y, z] of places) for (const x of [-3.7, -0.4, 0, 0.3, 2]) for (const side of x === 0 ? [-1, 1] : [Math.sign(x)]) {
      near(g.slipOf(side, { x, y, z }), slip.slip(side, x, y, z, t), 1e-9, 'slip'); near(g.rippleOf({ x, y, z }), slip.ripple(x, y, z, t), 1e-9, 'ripple'); near(g.trembleOf({ x, y, z }), slip.tremble(x, y, z, t), 1e-9, 'trembling');
    }
  }
});

const meta = JSON.parse(readFileSync(new URL('../assets/gen/desert.json', import.meta.url))), map = decodeRelief(new Uint8Array(readFileSync(new URL('../assets/gen/desert_h.bin', import.meta.url))), meta), S = 1024;
const relief = { flow: () => 0, sample: (u, v) => map[Math.floor((v - Math.floor(v)) * S) % S * S + Math.floor((u - Math.floor(u)) * S) % S] }, ground = bakeGround(relief, 512, 256);

test('the land: road, palms and stream bed cross the fault, on open and nearly level ground', () => {
  const plants = plantAll(ground, 'high'), palms = plants.palms;
  assert.ok(palms.filter((p) => p.x < 0).length >= 6 && palms.filter((p) => p.x > 0).length >= 6); assert.ok(new Set(palms.map((p) => p.kind)).size === 3, 'three crowns'); const sizes = palms.map((p) => p.size); assert.ok(Math.max(...sizes) / Math.min(...sizes) > 1.3, 'uneven heights'); for (const p of palms) near(p.z, PALMS.z, 0.02, 'the row is straight at the start');
  let lo = 9, hi = -9; for (let x = -1.5; x <= 1.5; x += 0.05) { const h = groundAt(ground, x, ROAD.z); lo = Math.min(lo, h); hi = Math.max(hi, h); } assert.ok(hi - lo < 0.06, `road rises ${hi - lo}`);
  for (let x = -0.8; x <= 3; x += 0.1) { assert.ok(wadiZ(x) < -2.2 && wadiZ(x) > -3.1); assert.ok(groundAt(ground, x, wadiZ(x)) < groundAt(ground, x, wadiZ(x) + 0.35), `stream bed lies lower at x=${x}`); }
  assert.ok(groundAt(ground, -3, -3) > 0.2 && Math.max(groundAt(ground, 3.5, -3.4), groundAt(ground, 3.3, -1.9), groundAt(ground, 3.7, -3.8)) > 0.1, 'hills on both sides');
  for (const list of Object.values(plants)) for (const p of list) assert.ok(p.x > BLOCK.xMin && p.x < BLOCK.xMax && p.z < 0 && p.z > -BLOCK.D && Number.isFinite(p.h)); for (const h of ground.h) assert.ok(Number.isFinite(h));
  for (const r of looseRocks(ground, 14)) assert.ok(groundAt(ground, r.path[0], r.path[1]) > groundAt(ground, r.path.at(-2), r.path.at(-1)), 'stones roll down');
  const l = bakeLight(ground, [-0.62, 0.52, 0.58].map((v) => v / Math.hypot(0.62, 0.52, 0.58))); for (const k of ['vis', 'ao', 'ridge']) for (const v of l[k]) assert.ok(v >= 0 && v <= 1);
});

test('labels, stages and time line', () => {
  assert.deepEqual(scene.stages.map((s) => s.key), Object.keys(TEXTS.sliding.stages)); for (let i = 1; i < 4; i++) assert.ok(scene.stages[i].t > scene.stages[i - 1].t);
  assert.ok(scene.stages[2].t < tRupture && tRupture - scene.stages[2].t < 0.05, 'the third stage begins just before the rupture');
  const seen = new Set();
  for (const t of [0.635, 0.645, 0.65]) { const l = scene.labels(t).find((q) => q.key === 'waves'); near(slip.dist(l.x, l.y, l.z), slip.p.vS * slip.tau(t), 0.06, 'the label of the waves points at the crest'); }
  for (const t of times) { for (const l of scene.labels(t)) { seen.add(l.text || l.key); assert.ok(TEXTS.sliding.labels[l.text || l.key], l.key); for (const k of ['x', 'z']) assert.ok(Number.isFinite(l[k])); } if (t < tRupture) assert.ok(!scene.labels(t).some((l) => l.key === 'focus' || l.key === 'epicentre' || l.key === 'waves'), 'nothing is given away before the rupture'); assert.deepEqual(scene.labels(t), scene.labels(t)); }
  assert.deepEqual([...seen].sort(), Object.keys(TEXTS.sliding.labels).sort());
});
