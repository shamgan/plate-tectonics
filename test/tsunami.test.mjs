// The water solver on its own, and the tsunami scene as pupils see it (everything is read from the same key frames that the picture is drawn from).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSolver } from '../src/sim/swe.js';
import { ETA_SCALE } from '../src/sim/flood.js';
import { createScene, SAFETY_FROM } from '../src/scenes/tsunami.js';
import { at, block, groundAt, model, Q_AFTER, Q_LOCKED, seaTime, slipState, T_QUAKE } from '../src/scenes/tsunami-water.js';
import { REFUGE, makeTown, shoreX } from '../src/scenes/tsunami-coast.js';
import { makeFrame } from '../src/engine/frame.js';
import { makeRng } from '../src/kin/util.js';
import { tsunami } from '../src/texts.js';

const even = (nx, dx) => Float64Array.from({ length: nx + 1 }, (_, i) => i * dx);
const uneven = (nx) => { const e = new Float64Array(nx + 1); for (let i = 0; i < nx; i++) e[i + 1] = e[i] + 0.03 + 0.02 * Math.sin(i * 0.13); return e; };

test('solver: a lake at rest over a bumpy bottom with islands stays at rest', () => {
  const rng = makeRng(5), nx = 90, nz = 50, s = createSolver({ xEdges: uneven(nx), nz, dz: 0.04 });
  for (let k = 0; k < nx * nz; k++) s.bed[k] = -0.4 * rng() + (rng() > 0.85 ? 0.35 : 0);
  s.fill(0); const v0 = s.volume(); while (s.time < 6) s.step(); let level = 0, flow = 0, wet = 0;
  for (let k = 0; k < nx * nz; k++) if (s.h[k] > 1e-4) { wet++; level = Math.max(level, Math.abs(s.h[k] + s.bed[k])); flow = Math.max(flow, Math.abs(s.hu[k]), Math.abs(s.hv[k])); }
  assert.ok(wet > 3000 && wet < nx * nz); assert.ok(level < 1e-8, `level off by ${level}`); assert.ok(flow < 1e-8, `flow ${flow}`); assert.ok(Math.abs(s.volume() / v0 - 1) < 1e-10);
});

test('solver: water is neither made nor lost while it breaks, floods dry ground and drains back; depths are never negative', () => {
  const nx = 100, nz = 40, s = createSolver({ xEdges: uneven(nx), nz, dz: 0.05, friction: 0.01 });
  for (let j = 0, k = 0; j < nz; j++) for (let i = 0; i < nx; i++, k++) { s.bed[k] = -0.5 + 0.009 * i + 0.07 * Math.sin(i * 0.4) * Math.sin(j * 0.5); s.h[k] = Math.max((i < 25 ? 0.35 : -0.15) - s.bed[k], 0); }
  const v0 = s.volume(); while (s.time < 15) { s.step(); let low = 1; for (const q of s.h) low = Math.min(low, q); assert.ok(low >= 0); assert.ok(Number.isFinite(s.volume())); }
  assert.ok(Math.abs(s.volume() / v0 - 1) < 0.01, `volume changed by ${s.volume() / v0 - 1}`);
});

test('solver: long low waves run with the speed sqrt(g h), in both directions', () => {
  for (const H of [0.5, 0.06]) {
    const nx = 240, nz = 24, s = createSolver({ xEdges: even(nx, 0.03), nz, dz: 0.03 }), c = Math.sqrt(H); s.bed.fill(-H);
    for (let j = 0, k = 0; j < nz; j++) for (let i = 0; i < nx; i++, k++) s.h[k] = H + 0.004 * H * Math.exp(-(((i - 120) * 0.03) ** 2) / 0.08);
    const T = 2 / c; while (s.time < T) s.step(T - s.time); const top = (a, b) => { let m = a; for (let i = a; i < b; i++) if (s.h[12 * nx + i] > s.h[12 * nx + m]) m = i; return (m - 120) * 0.03; };
    assert.ok(Math.abs(top(120, 240) - 2) < 0.07); assert.ok(Math.abs(top(0, 120) + 2) < 0.07);
  }
});

// ---- the scene ---------------------------------------------------------------------------------------------------------------
const scene = createScene({ quality: 'low' }); scene.prepareNow(); const { flood } = scene, stage = (key) => scene.stages.find((s) => s.key === key), endOf = (key) => scene.stages[scene.stages.findIndex((s) => s.key === key) + 1]?.t ?? 1;
const { nx, nz, frames, times, xc, eta } = flood, n = nx * nz, WET = 0.0045;
const bedAt = (k, c) => flood.bed0[c] + flood.lift[c] * flood.ramp(times[k]), depth = (k, c) => eta[k * n + c] / ETA_SCALE - bedAt(k, c);
/** Where the edge of the sea stands in front of the town (row at z), at key frame k: the first cell from the sea to the land that is dry. */
function waterLine(k, z) { const j = Math.floor(-z / flood.dz) * nx; let i = 0; while (xc[i] < 0.9) i++; while (i < nx && depth(k, j + i) > WET) i++; return xc[i]; }
const TOWN = [-0.5, -0.8, -1.2, -1.6];

test('scene: the water volume stays the same from the first to the last key frame', () => {
  assert.ok(flood.volume0 > 1); assert.ok(Math.abs(flood.volume1 / flood.volume0 - 1) < 0.01); for (const e of eta) assert.ok(Math.abs(e) < 32767);
});

test('scene: without the movement of the sea floor nothing would happen (only the ground pushes the water)', () => {
  const s = createSolver({ xEdges: flood.grid.edges, nz, dz: flood.dz }); s.bed.set(flood.bed0); s.fill(0); while (s.time < 3) s.step();
  let m = 0; for (const q of s.hu) m = Math.max(m, Math.abs(q)); assert.ok(m < 1e-7, `flow ${m}`);
  const lift = flood.lift; let up = 0, down = 0; for (let k = 0; k < n; k++) { up = Math.max(up, lift[k]); down = Math.min(down, lift[k]); } assert.ok(up > 0.07 && down < -0.02, `${up} ${down}`);
  const c = flood.cell(-1.1, -1); let first = 0; while (times[first] < 0.3) first++;                          // the surface rises together with the sea floor under it
  assert.ok(eta[first * n + c] / ETA_SCALE > 0.5 * flood.lift[c] * flood.ramp(times[first]));
});

test('scene: in front of the town the sea draws back far before the flood comes, and the sea bed lies bare', () => {
  for (const z of TOWN) {
    const x0 = waterLine(0, z); assert.ok(Math.abs(x0 - shoreX(z)) < 0.06, `start ${x0} ${shoreX(z)}`);
    let kMin = 0, xMin = 9, kFlood = -1; for (let k = 0; k < frames; k++) { const x = waterLine(k, z); if (x > x0 + 0.06) { kFlood = k; break; } if (x < xMin) { xMin = x; kMin = k; } }
    assert.ok(xMin < x0 - 0.35, `z=${z}: the sea drew back only ${x0 - xMin}`); assert.ok(kFlood > kMin && kMin > 0); assert.ok(times[kFlood] - times[kMin] > 0.3);
    let far = 0; for (let k = kFlood; k < frames && times[k] < 11; k++) far = Math.max(far, waterLine(k, z)); assert.ok(far > x0 + 0.7, `z=${z}: the flood reached only ${far - x0} inland`);
  }
});

test('scene: stage 4 begins while the sea is still there, the pupil sees it go, and its button leads to the bare sea bed', () => {
  const { t, show } = stage('coast'), k0 = Math.round(scene.frameAt(t)), kShow = Math.round(scene.frameAt(show)); assert.equal(stage('coast').view, 'coast');
  for (const z of TOWN) {
    const x0 = waterLine(0, z); let most = 0; for (let k = 0; k <= scene.frameAt(endOf('coast')); k++) most = Math.max(most, x0 - waterLine(k, z));
    assert.ok(x0 - waterLine(k0, z) < 0.35 * most, `z=${z}: ${((x0 - waterLine(k0, z)) / most).toFixed(2)} of the retreat is over when the stage begins`); assert.ok(x0 - waterLine(kShow, z) > 0.33, `z=${z}: the button shows only ${x0 - waterLine(kShow, z)}`);
  }
  let seconds = 0; for (let k = k0; k < scene.frameAt(endOf('coast')); k++) if (waterLine(k, -0.8) < waterLine(0, -0.8) - 0.2) seconds += ((1 - T_QUAKE) / (frames - 1)) * scene.duration; assert.ok(seconds > 6, `only ${seconds} s`);
  assert.ok(SAFETY_FROM > t && SAFETY_FROM < show, 'the safety sentence comes inside the stage, after its beginning'); assert.ok(waterLine(Math.round(scene.frameAt(SAFETY_FROM)), -0.8) < waterLine(0, -0.8) - 0.2, 'the sea bed must lie bare when it comes');
});

test('scene: button 6 shows the second wave: the sea has fallen back to the beach and a new foaming front stands off it', () => {
  const k = Math.round(scene.frameAt(stage('after').show)); assert.ok(times[k] > 15);
  for (const z of [-0.5, -0.8, -1.2]) {
    const x0 = shoreX(z), row = Math.floor(-z / flood.dz) * nx; assert.ok(waterLine(k, z) < x0 + 0.12, `z=${z}: water still ${waterLine(k, z) - x0} inland`);
    let top = 0, foam = 0; for (let i = 0; i < nx; i++) if (xc[i] > x0 - 1.0 && xc[i] < x0 + 0.05 && depth(k, row + i) > WET) { top = Math.max(top, eta[k * n + row + i] / ETA_SCALE); foam = Math.max(foam, flood.look[(k * n + row + i) * 3] / 255); } assert.ok(top > 0.03 && foam > 0.4, `z=${z}: level ${top}, foam ${foam}`);
  }
});

test('scene: after the first flood the sea falls back and a second wave comes over the beach', () => {
  const z = -0.8, x0 = shoreX(z), sea = flood.cell(x0 - 0.12, z); let k = 0; const level = (q) => eta[q * n + sea] / ETA_SCALE;
  while (times[k] < 6.5) k++; const first = Math.max(...Array.from({ length: frames }, (_, q) => (times[q] > 5 && times[q] < 10 ? level(q) : -1)));
  let low = 9, kLow = k; for (; k < frames && times[k] < 19; k++) if (level(k) < low) { low = level(k); kLow = k; }
  let again = -9; for (k = kLow; k < frames; k++) again = Math.max(again, level(k));
  assert.ok(first > 0.045, `first ${first}`); assert.ok(low < 0, `the sea did not fall back: ${low}`); assert.ok(again > 0.04, `second ${again}`);
});

test('scene: long and low in the deep sea, slower in the shallows', () => {
  const row = Math.floor(1.0 / flood.dz) * nx, cellAt = (x) => { let i = 0; while (xc[i] < x) i++; return row + i; };
  const pass = (x) => { const c = cellAt(x); let top = -9, when = 0; for (let k = 0; k < frames && times[k] < 7.5; k++) if (times[k] > 0.7 && eta[k * n + c] > top) { top = eta[k * n + c]; when = times[k]; } return when; };
  const speed = (a, b) => Math.abs(b - a) / (pass(b) - pass(a)), deep = speed(-2.9, -3.9), slope = speed(-0.6, 0.2), bay = speed(1.1, 1.9); assert.ok(slope < 0.9 * deep && bay < 0.7 * deep, `speed ${deep} ${slope} ${bay}`);
  let k = 0; while (times[k] < 2.2) k++; const from = cellAt(-3.9), to = cellAt(-1.2); let top = 0, wide = 0; for (let c = from; c < to; c++) top = Math.max(top, eta[k * n + c]); for (let c = from; c < to; c++) if (eta[k * n + c] > top / 2) wide += flood.grid.edges[c - row + 1] - flood.grid.edges[c - row];
  assert.ok(wide > 8 * (top / ETA_SCALE), `length ${wide}, height ${top / ETA_SCALE}`);
});

test('stage 3, what the pupil compares: the marked height of the wave near the coast is always at least 1.4 times that in the deep sea', () => {
  const { t, show } = stage('spreading'), at3 = scene.heights(show); assert.equal(at3.length, 2, 'both marks must be there when the button is pressed'); let seen = 0;
  for (let u = t + 0.001; u < endOf('spreading'); u += 0.002) { const m = scene.heights(u); if (m.length < 2) continue; seen++; const [deep, land] = m; assert.ok(deep.x < -2 && land.x > -1.2); assert.ok(land.high - land.low >= 1.4 * (deep.high - deep.low), `t=${u}: ${land.high - land.low} against ${deep.high - deep.low}`); assert.ok(land.low < 0 && land.high > 0); }
  assert.ok(seen > 40); assert.equal(scene.heights(t - 0.01).length, 0); assert.equal(scene.heights(endOf('spreading') + 0.01).length, 0);
  // the marks stand on the water that is drawn
  const [deep] = at3, k = Math.round(scene.frameAt(show)); assert.ok(Math.abs(eta[k * n + flood.cell(deep.x, -0.02)] / ETA_SCALE - deep.high) < 0.006);
});

test('scene: the high place behind the town and the houses on it stay dry', () => {
  const max = new Float32Array(n); for (let k = 0; k < frames; k++) for (let c = 0; c < n; c++) max[c] = Math.max(max[c], depth(k, c));
  for (const [dx, dz] of [[0, 0], [0.1, 0.08], [-0.08, 0.1], [0.1, -0.1]]) assert.ok(max[flood.cell(REFUGE.x + dx, REFUGE.z + dz)] <= 0.001);
  assert.ok(max[flood.cell(shoreX(-1) + 0.3, -1)] > 0.03);                     // while the town below is flooded
});

test('scene: boats lie on the bottom when the sea has gone and float again later', () => {
  const data = flood.boats, count = scene.town.boats.length, up = (k, i) => data[(k * count + i) * 5 + 4]; let k = 0; while (times[k] < 4.5) k++; let later = k; while (times[later] < 7.5) later++;
  let grounded = 0, lifted = 0; for (let i = 0; i < count; i++) { if (scene.town.boats[i].x > shoreX(scene.town.boats[i].z)) continue; if (up(0, i) > 0.9 && up(k, i) < 0.1) { grounded++; if (up(later, i) > 0.9) lifted++; } }
  assert.ok(grounded >= 6, `${grounded}`); assert.equal(lifted, grounded); for (const v of data) assert.ok(Number.isFinite(v));
});

test('plates: the front of the upper plate jumps up and toward the sea, the shelf and the coast sink a little, the foot stays on the sinking plate', () => {
  const a = Q_LOCKED, b = Q_AFTER, out = [0, 0]; assert.ok(model.toeX(b) < model.toeX(a) - 0.06); assert.ok(groundAt(-1.0, 0, b) - groundAt(-1.0, 0, a) > 0.06);
  let low = 0, where = 0, up = 0, down = 0; for (let x = -2.6; x < 4; x += 0.02) { const d = groundAt(x, 0, b) - groundAt(x, 0, a); if (d < low) { low = d; where = x; } if (d > 0) up += d; else down -= d; }
  assert.ok(low > -0.06 && low < -0.02, `the sea bed sinks by ${low} at ${where}`); assert.ok(down < 0.65 * up, `sunk ${down} against lifted ${up}`); const coast = groundAt(2.0, 0, b) - groundAt(2.0, 0, a); assert.ok(coast < -0.004 && coast > -0.04, `${coast}`);
  for (const q of [a, 0, b]) for (let X = model.p.toe; X < 1.4; X += 0.1) { const h = model.height0(X); assert.ok(h >= 0); model.upperPos(X, h, q, out); assert.ok(Math.abs(out[1] - model.slabY(out[0])) < 1e-6); assert.ok(model.lambda(X, q) > 0.8 && model.lambda(X, q) < 1.2); }
  assert.ok(slipState(0) > slipState(T_QUAKE - 1e-6), 'the front is pressed down slowly before the earthquake'); assert.ok(slipState(0.99) > 0.49);
});

test('earthquake: every flash lies on the locked boundary between the two plates, above the hot rock', () => {
  const f = makeFrame(scene); let seen = 0;
  for (const X of scene.breaks) assert.ok(X >= -1.9 && X <= -0.35, `${X}`);
  for (let t = T_QUAKE; t < T_QUAKE + 0.1; t += 0.002) { scene.update(t, f); for (const q of f.quakes) if (q.size > 0) { seen++; assert.ok(Math.abs(q.y - model.slabY(q.x)) < 1e-6); assert.ok(q.y > model.p.base(q.x) + 0.08, `focus at ${q.y}, foot of the plate at ${model.p.base(q.x)}`); } } assert.ok(seen > 50);
});

test('town: the flood takes about a third of the low houses near the beach, the mud mark is the highest water, the high place loses nothing', () => {
  const { town } = scene, H = town.houses.length, end = (frames - 1) * H, lost = town.houses.filter((h, i) => flood.houseGone[i] < frames), low = town.houses.filter((h) => h.low);
  assert.ok(low.length >= 18); assert.ok(lost.length / low.length > 0.25 && lost.length / low.length < 0.45, `${lost.length} of ${low.length}`); for (const h of lost) assert.ok(h.low && h.floors === 1);
  const seen = scene.frameAt(stage('after').show); town.houses.forEach((h, i) => { if (h.weak) assert.ok(flood.houseGone[i] < seen && flood.houseGone[i] > scene.frameAt(stage('flood').t)); }); assert.ok(flood.pierGone < seen);
  town.houses.forEach((h, i) => { const dry = Math.hypot(h.x - REFUGE.x, h.z - REFUGE.z) < 0.25; if (dry) assert.ok(flood.peak[end + i] < -1); for (let k = 1; k < frames; k++) assert.ok(flood.peak[k * H + i] >= flood.peak[(k - 1) * H + i]); });
  assert.ok(town.houses.filter((h, i) => flood.peak[end + i] > groundAt(h.x, h.z, Q_AFTER) + 0.02).length > 0.7 * H, 'most of the town was flooded'); assert.ok([...flood.debrisFrom].filter((k) => k < frames).length > 40); for (const v of flood.debris) assert.ok(Number.isFinite(v));
});

test('page: the note, the view button and the arrows', () => {
  assert.match(tsunami.note, /והיישוב מוגדלים/); assert.equal(tsunami.viewCoast, 'מבט חוף'); const inQuake = scene.arrows(T_QUAKE + at(1.5)); assert.ok(inQuake.some((a) => a.dy > 0.2 && a.x < 0) && inQuake.some((a) => a.dy < 0 && a.x > 1 && Math.abs(a.dy) < 0.25), 'one arrow up at the front, a smaller one down on the shelf');
  for (let t = 0; t < 1; t += 0.004) for (const a of scene.arrows(t)) assert.ok(a.x - Math.abs(a.dx) / 2 > block.xMin, `arrow cut off at t=${t}`);
});

test('time line: solver time never runs backwards, stages fit the texts, every stage button lies inside its stage', () => {
  let last = -1; for (let i = 0; i <= 2000; i++) { const s = seaTime(i / 2000); assert.ok(s >= last); last = s; }
  scene.stages.forEach((s, i) => { assert.ok(tsunami.tsunami.stages[s.key]); const end = scene.stages[i + 1]?.t ?? 1, show = s.show ?? s.t; assert.ok(show >= s.t && show < end); });
  for (const t of [0, 0.12, 0.3, 0.5, 0.8, 1]) for (const l of scene.labels(t)) { assert.ok(tsunami.tsunami.labels[l.key], l.key); assert.ok(Number.isFinite(l.x) && Number.isFinite(l.z)); }
});

test('frames: same t gives the same frame, no holes in the numbers, plates reach the edges of the block', () => {
  const a = makeFrame(scene), b = makeFrame(scene); scene.update(0.9, b);
  for (const t of [0, 0.05, 0.11, 0.115, 0.13, 0.2, 0.44, 0.7, 1]) {
    scene.update(t, a); scene.update(t, b); assert.deepEqual(a.profile, b.profile); for (const v of a.profile) assert.ok(Number.isFinite(v));
    for (const body of a.bodies) { let lo = 9, hi = -9; for (let i = 0; i < body.pos.length; i += 2) { assert.ok(Number.isFinite(body.pos[i]) && Number.isFinite(body.pos[i + 1])); lo = Math.min(lo, body.pos[i]); hi = Math.max(hi, body.pos[i]); } if (body.id === 'ocean') assert.ok(lo < block.xMin); else assert.ok(hi > block.xMax); }
  }
});

test('town: houses stand on dry flat ground, apart from each other and from the streets', () => {
  const town = makeTown(); assert.ok(town.houses.length > 60 && town.palms.length > 60 && town.boats.length >= 12);
  town.houses.forEach((h, i) => { assert.ok(h.x > shoreX(h.z) + 0.09); town.houses.forEach((o, j) => { if (j > i) assert.ok(Math.hypot(h.x - o.x, h.z - o.z) > 0.04, `${i} ${j}`); }); });
});
