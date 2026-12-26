import test from 'node:test';
import assert from 'node:assert/strict';
import { createScene, model, label, MARKERS } from '../src/scenes/opening.js';
import { bow, strikePhases } from '../src/kin/strike.js';
import { makeRng } from '../src/kin/util.js';
import { AGE_RAMP, ageOnFloor } from '../src/engine/ridge.js';
import { makeFrame, PROFILE_N } from '../src/engine/frame.js';

const make = () => createScene({ rng: makeRng(7), quality: 'high', texts: {} });
const T = [0, 0.1, 0.25, 0.4, 0.5, 0.63, 0.75, 0.9, 1], RATE = model.p.rate, HALF = model.p.half;
const near = (a, b, e, msg) => assert.ok(Math.abs(a - b) <= e, `${msg}: ${a} and ${b}`);
/** Rock label q (distance from the axis at t = 0) of every profile column, read back from the arrays the picture is made of. */
const columns = (sc, f) => Array.from({ length: PROFILE_N }, (_, i) => {
  const x = sc.block.xMin + (i / (PROFILE_N - 1)) * (sc.block.xMax - sc.block.xMin), side = x < 0 ? -1 : 1;
  return { x, side, q: f.profile[i * 4 + 1] - label(side, 0), H: f.profile[i * 4], age: f.profile[(PROFILE_N * 2 + i) * 4 + 3] };
});

test('both plates move away from the axis at the same rate', () => {
  const sc = make(), f = makeFrame(sc), g = makeFrame(sc);
  for (const [t0, t1] of [[0, 0.2], [0.3, 0.55], [0.8, 1]]) {
    sc.update(t0, f); sc.update(t1, g); const a = columns(sc, f), b = columns(sc, g);
    for (let i = 0; i < PROFILE_N; i++) {
      near(a[i].q - b[i].q, RATE * (t1 - t0), 1e-4, `column ${i}`);                                     // the rock at a fixed place was that much closer to the axis
      near(a[i].q, a[PROFILE_N - 1 - i].q, 1e-4, 'mirror image'); near(a[i].H, a[PROFILE_N - 1 - i].H, 1e-6, 'same depth on both sides');
    }
  }
  const [l, r] = make().arrows(0.5); near(l.dx, -r.dx, 1e-9, 'arrows');
});

test('the marked rocks stay on the same piece of floor and move outward all the time, each pair equally far on both sides', () => {
  const sc = make(), f = makeFrame(sc), ph = strikePhases(sc.strike); let last = 0; assert.equal(MARKERS.length, 4);
  for (let k = 0; k <= 100; k++) {
    const t = k / 100; sc.update(t, f); const d = [];
    f.stones.forEach((s, i) => {
      if (t < MARKERS[i].born + 0.005) { assert.ok(s.r < 0.01, 'not made yet'); return; }                    // at the very moment of birth it lies on the line between the plates
      const m = MARKERS[i], b = sc.block, sm = (a, c, v) => { const u = Math.min(Math.max((v - a) / (c - a), 0), 1); return u * u * (3 - 2 * u); };
      const x = s.x - bow(s.z, ph) * sm(0, 1.4, s.x - b.xMin) * (1 - sm(-1.4, 0, s.x - b.xMax));              // what the height map does with the bend of the axis
      const c = ((x - b.xMin) / (b.xMax - b.xMin)) * (PROFILE_N - 1), i0 = Math.floor(c), q0 = f.profile[i0 * 4 + 1], q1 = f.profile[i0 * 4 + 5];
      near(q0 + (q1 - q0) * (c - i0), label(m.side, m.q), 1e-3, `t=${t} rock ${m.num} lies on its own floor`);
      assert.equal(Math.sign(x), m.side); d.push(Math.abs(x)); assert.ok(s.z < -s.r && s.z > -b.D);
    });
    near(d[0], d[1], 1e-6, 'same distance'); if (d.length > 2) { near(d[2], d[3], 1e-6, 'same distance, new pair'); near(d[0] - d[2], MARKERS[0].q - MARKERS[2].q, 1e-6, 'the two pairs keep their distance'); }
    if (k) assert.ok(d[0] > last + 0.9 * RATE / 100, `t=${t}`); last = d[0];
  }
  assert.ok(last < HALF - 0.3, 'still in the picture at the end'); near(last, MARKERS[0].q + RATE, 1e-6, 'way travelled');
});

test('rocks 3 and 4 are made at the axis during the run, on new floor: lava first, then stone; they never touch each other', () => {
  const sc = make(), f = makeFrame(sc), [, , a, b] = MARKERS; assert.ok(a.q < 0 && a.q === b.q && a.born > 0.2 && a.born < 0.35); near(model.xOf(1, b.q, b.born), 0, 1e-12, 'born at the axis');
  for (const m of MARKERS) assert.ok(m.num > 2 ? m.q < 0 : m.q > 0);
  for (let t = b.born + 0.002; t <= 1; t += 0.004) { sc.update(t, f); const [, , l, r] = f.stones; assert.ok(r.r * 1.09 * 2 < r.x - l.x + 1e-9 || r.room * 1.12 >= r.r * 0.9, `t=${t}`); assert.ok(r.room <= Math.abs(model.distance(b.q, t)) / 1.1); if (t > b.born + 0.08) { assert.equal(r.heat, 0); near(r.r, b.r, 1e-9, 'full size'); } }
  sc.update(b.born + 0.005, f); assert.ok(f.stones[3].heat > 0.9);
});

test('new floor: its width equals twice the rate times the time, and the old floor is not stretched', () => {
  const sc = make(), f = makeFrame(sc), dx = (sc.block.xMax - sc.block.xMin) / (PROFILE_N - 1);
  for (const t of T) {
    sc.update(t, f); const c = columns(sc, f); near(c.filter((p) => p.q < 0).length * dx, 2 * RATE * t, 2.1 * dx, `t=${t} width of the new floor`);
    for (let i = 1; i < PROFILE_N; i++) if (c[i].side === c[i - 1].side) near(Math.abs(c[i].q - c[i - 1].q), dx, 1e-4, 'one unit of rock takes one unit of place');
  }
});

test('new crust in the cut: its area equals rate x time x thickness on each side', () => {
  const sc = make(), f = makeFrame(sc), crust = model.p.plate.crust;
  for (const t of [0.2, 0.5, 0.8, 1]) {
    sc.update(t, f);
    for (const b of f.bodies) {
      const side = b.id === 'left' ? -1 : 1; let area = 0;
      for (let i = 0; i < b.nx - 1; i++) {                                                                 // width of the strip of new rock between two columns, times the depth range that is crust
        const k = i * b.ny * 4, k2 = k + b.ny * 4, q0 = b.mat[k] - label(side, 0), q1 = b.mat[k2] - label(side, 0), x0 = b.pos[i * b.ny * 2], x1 = b.pos[(i + 1) * b.ny * 2];
        const part = q0 < 0 && q1 < 0 ? 1 : q0 >= 0 && q1 >= 0 ? 0 : -Math.min(q0, q1) / Math.abs(q1 - q0); area += (x1 - x0) * part * crust;
        assert.ok(x1 > x0); near(b.mat[k + 1] - b.mat[k + 5], b.pos[i * b.ny * 2 + 3] - b.pos[i * b.ny * 2 + 1], 1e-5, 'depth in the rock equals depth in the picture');
      }
      near(area, RATE * t * crust, 0.01 * crust, `t=${t} ${b.id}`);
    }
  }
});

test('the age grows with the distance from the axis, on both sides alike, and rock grows older as it travels', () => {
  const sc = make(), f = makeFrame(sc);
  for (const t of T) {
    sc.update(t, f); const c = columns(sc, f);
    for (let i = 1; i < PROFILE_N; i++) { if (c[i].x < 0) assert.ok(c[i].age < c[i - 1].age); else if (c[i - 1].x > 0) assert.ok(c[i].age > c[i - 1].age); near(c[i].age, model.ageAt(c[i].x) * RATE / HALF, 1e-6, 'age'); near(c[i].age, c[PROFILE_N - 1 - i].age, 1e-6, 'mirror image'); }
  }
  for (const q of [-2.4, -1, 0, 1]) { near(model.xOf(1, q, model.birth(q)), 0, 1e-12, 'made at the axis'); assert.equal(model.exists(q, model.birth(q) - 0.01), false); near(model.ageAt(model.xOf(-1, q, 0.9)), 0.9 - model.birth(q), 1e-12, 'age is the time since then'); }
});

test('age bands: uneven, in order, cover everything that is ever in the picture; new ones are made during the run', () => {
  const { bands, rate, half } = make().ridge; assert.equal(bands[0], -rate); assert.ok(bands[bands.length - 1] > half);
  const w = bands.slice(1).map((b, i) => b - bands[i]); assert.ok(Math.min(...w) > 0.15 && Math.max(...w) / Math.min(...w) > 2);
  assert.ok(bands.filter((b) => b < 0).length >= 6, 'bands made after t = 0');
  assert.ok(Math.min(...w) > 4 * (bands[bands.length - 1] - bands[0]) / 512, 'the table of the shader is fine enough');
});

test('age colours: every step is darker than the one before, also with the three kinds of colour blindness, in the legend and on the floor', () => {
  // linear RGB matrices of Machado et al. 2009, full deficiency
  const SEE = { normal: [1, 0, 0, 0, 1, 0, 0, 0, 1], protan: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998], deutan: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881], tritan: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039] };
  const light = (c, m) => { const [r, g, b] = [0, 1, 2].map((j) => Math.max(m[j * 3] * c[0] + m[j * 3 + 1] * c[1] + m[j * 3 + 2] * c[2], 0)); return 116 * Math.cbrt(0.2126 * r + 0.7152 * g + 0.0722 * b) - 16; };
  const linear = (h) => [1, 3, 5].map((i) => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  const { bands, rate, half } = make().ridge;
  for (const [kind, m] of Object.entries(SEE)) {
    for (let i = 1; i < AGE_RAMP.length; i++) assert.ok(light(linear(AGE_RAMP[i - 1]), m) - light(linear(AGE_RAMP[i]), m) > 5, `legend, ${kind}, step ${i}`);
    for (const t of [0, 0.3, 0.5, 0.8, 1]) {
      const now = bands.map((b) => b + rate * t), L = []; for (let i = 0; i + 1 < bands.length; i++) if (now[i + 1] > 0 && now[i] < half) L.push(light(ageOnFloor((Math.max(now[i], 0) + now[i + 1]) / 2 / half), m));
      assert.ok(L.length >= 8 && L[0] - L[L.length - 1] > 25, `${kind}: range ${L[0] - L[L.length - 1]}`); for (let i = 1; i < L.length; i++) assert.ok(L[i - 1] - L[i] > 1.2, `floor, ${kind}, t=${t}, band ${i}: ${L.map((v) => v.toFixed(1))}`);
    }
  }
});

test('outside the valley the sea floor sinks with age, by the square root; the plate grows thicker', () => {
  const s = model.p.valley.shoulder;
  for (let x = s + 0.02; x < HALF; x += 0.02) { assert.ok(model.surface(x + 0.02) < model.surface(x), `x=${x}`); assert.ok(model.thickness(x + 0.02) > model.thickness(x)); }
  const k = (x) => (model.surface(x) - model.surface(1)) / (Math.sqrt(x) - 1); near(k(4.4), k(1.6), 0.02, 'square root law');
  assert.ok(model.surface(0) < model.surface(s) - 0.10, 'a valley along the axis'); for (let x = 0; x < HALF; x += 0.1) assert.equal(model.surface(x), model.surface(-x));
  for (let x = -HALF; x <= HALF; x += 0.05) assert.ok(model.surface(x) < -0.1, 'under water');
});

test('the ridge stands high above the old floor, higher than its fault blocks, and the blocks get lower outside the valley', () => {
  const sc = make(), f = makeFrame(sc); sc.update(0.5, f); let crest = -9; for (let x = 0; x < HALF; x += 0.02) crest = Math.max(crest, model.surface(x));
  const amp = sc.relief.C.amp, w = (x) => f.profile[(PROFILE_N + Math.round(((x - sc.block.xMin) / (sc.block.xMax - sc.block.xMin)) * (PROFILE_N - 1))) * 4 + 2];
  const drop = crest - model.surface(HALF); assert.ok(drop > 0.42, `${drop}`); assert.ok(w(3) * amp < 0.32 * drop, `blocks ${w(3) * amp}`); assert.ok(w(2.2) < 0.55 * w(0.84) + 0.02);
});

test('melt only in a triangle under the axis and in the crust above it; never in the plates further out', () => {
  const sc = make(), f = makeFrame(sc); let n = 0, low = 0;
  for (let k = 0; k <= 100; k++) {
    sc.update(k / 100, f);
    f.melt.forEach((m, g) => { for (let i = 0; i < m.count; i++) { const x = m.pts[i * 3], y = m.pts[i * 3 + 1]; n++; low = Math.min(low, y); if (g === 0) assert.ok(Math.abs(x) < 0.05 + 0.75 * (model.surface(0) - y), `droplet outside the triangle ${x}, ${y}`); else assert.ok(Math.abs(x) < 0.30 && y > model.surface(0) - 0.2 && y < model.surface(0) + 0.05, `${x}, ${y}`); assert.ok(m.pts[i * 3 + 2] < 0.03, 'small'); } });
    assert.ok(f.melt[0].count > 60 && f.melt[0].count < 260, `${f.melt[0].count} droplets`);
  }
  assert.ok(n > 5000 && low < -1.5);
});

test('the mantle rises under the axis, turns aside and keeps its volume', () => {
  const o = [0, 0], v = (x, y) => [...model.mantleFlow(x, y, o)];
  assert.ok(v(0, -1.5)[1] > 1 && Math.abs(v(0, -1.5)[0]) < 1e-9); assert.ok(v(3.5, -1.1)[0] > 1.5 && v(-3.5, -1.1)[0] < -1.5); assert.ok(v(3.5, -1.1)[1] < 0.3);
  for (const x of [-2, -0.6, 0.3, 1.4]) for (const y of [-1, -1.6, -2.2]) { const e = 1e-4, div = (v(x + e, y)[0] - v(x - e, y)[0] + v(x, y + e)[1] - v(x, y - e)[1]) / (2 * e); near(div, 0, 1e-4, 'divergence'); }
});

test('earthquakes are shallow and close to the axis', () => {
  const sc = make(), f = makeFrame(sc); let n = 0;
  for (let k = 0; k <= 300; k++) { sc.update(k / 300, f); for (const q of f.quakes) if (q.size > 0) { n++; const d = model.surface(q.x) - q.y; assert.ok(d > 0.03 && d < 0.25 && Math.abs(q.x) < model.p.valley.shoulder, `${q.x} ${d}`); } }
  assert.ok(n > 100);
});

test('no inverted grid cells; the plates reach the edges of the block and meet at the axis', () => {
  const sc = make(), f = makeFrame(sc);
  for (const t of T) {
    sc.update(t, f);
    for (const b of f.bodies) {
      let lo = 9, hi = -9; for (let i = 0; i < b.nx; i++) for (let j = 0; j < b.ny; j++) { const k = (i * b.ny + j) * 2; lo = Math.min(lo, b.pos[k]); hi = Math.max(hi, b.pos[k]); if (j) assert.ok(b.pos[k + 1] < b.pos[k - 1]); if (i) assert.ok(b.pos[k] > b.pos[k - b.ny * 2]); }
      if (b.id === 'left') assert.ok(lo < sc.block.xMin - 0.1 && hi >= 0 && hi < 0.02); else assert.ok(hi > sc.block.xMax + 0.1 && lo <= 0 && lo > -0.02);
    }
  }
});

test('update(t) is deterministic; no NaN for 200 values of t; labels and arrows are finite', () => {
  const a = make(), b = make(), fa = makeFrame(a), fb = makeFrame(b); for (const t of [0.9, 0.1, 0.62]) a.update(t, fa); b.update(0.62, fb);
  assert.deepEqual(fa.profile, fb.profile); const live = (f) => f.quakes.filter((q) => q.size > 0).map((q) => ({ ...q })); assert.deepEqual(live(fa), live(fb)); assert.deepEqual(fa.stones, fb.stones); fa.bodies.forEach((x, i) => { assert.deepEqual(x.pos, fb.bodies[i].pos); assert.deepEqual(x.mat, fb.bodies[i].mat); });
  fa.melt.forEach((x, i) => { assert.equal(x.count, fb.melt[i].count); assert.deepEqual(x.pts.slice(0, x.count * 3), fb.melt[i].pts.slice(0, x.count * 3)); });
  const ok = (arr, n = arr.length) => { for (let i = 0; i < n; i++) if (!Number.isFinite(arr[i])) return false; return true; };
  for (let k = 0; k < 200; k++) {
    const t = k / 199; a.update(t, fa); assert.ok(ok(fa.profile)); for (const q of fa.bodies) assert.ok(ok(q.pos) && ok(q.mat)); for (const m of fa.melt) assert.ok(ok(m.pts, m.count * 3));
    for (const l of [...a.labels(t), ...a.arrows(t)]) for (const [n, v] of Object.entries(l)) if (typeof v === 'number') assert.ok(Number.isFinite(v), n);
  }
});
