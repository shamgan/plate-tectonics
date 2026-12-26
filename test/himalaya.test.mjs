import test from 'node:test';
import assert from 'node:assert/strict';
import { createScene, model } from '../src/scenes/himalaya.js';
import { makeRng } from '../src/kin/util.js';
import { makeFrame, PROFILE_N } from '../src/engine/frame.js';
import { groundOf } from './ground.mjs';

const make = () => createScene({ rng: makeRng(7), quality: 'high', texts: {} });
const T = [0, 0.08, 0.15, 0.2, 0.24, 0.3, 0.36, 0.42, 0.5, 0.6, 0.7, 0.8, 0.9, 1], CONTACT = model.p.tLock;
const { K, faults, ranges } = model, LAND = model.p.left.land, MOHO = model.p.left.crust;
const vertex = (b, i, j) => { const k = (j + i * b.ny) * 2; return [b.pos[k], b.pos[k + 1]]; };
const layer = (b, i, j) => b.mat[(j + i * b.ny) * 4 + 2];
const tri = (u, v, w) => ((v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0])) / 2;
const cell = (b, i, j) => { const [A, B, C, D] = [vertex(b, i, j), vertex(b, i + 1, j), vertex(b, i + 1, j + 1), vertex(b, i, j + 1)]; return [tri(A, B, C), tri(A, C, D)]; };
const body = (f, id) => f.bodies.find((b) => b.id === id);
const sheetIds = Array.from({ length: K }, (_, k) => 'sheet' + (k + 1));
const height = (x, t) => model.pick(model.solve(t).H, x);                        // smooth height of the ground, before valleys are cut
/** Depth of the base of the crust below a place x' of the left plate. */
function leftMoho(x, t) {
  model.solve(t); let a = -6, b = 0; const p = [0, 0];
  for (let i = 0; i < 40; i++) { const m = (a + b) / 2; model.onPlate(m, MOHO, p); if (p[0] - model.shift(t) < x) a = m; else b = m; }
  return model.onPlate(a, MOHO, p)[1];
}
const axis = (() => { let best = 0, top = -9; for (let x = -1.6; x < 0; x += 0.02) { const h = height(x, 1); if (h > top) { top = h; best = x; } } return best; })();

test('crust area is conserved within 3 %, for every body and in total', () => {
  const sc = make(), f = makeFrame(sc), start = {};
  for (const t of T) {
    sc.update(t, f); let total = 0; const now = {};
    for (const id of ['left', ...sheetIds, 'right']) {
      const b = body(f, id); let a = 0;
      for (let i = 0; i < b.nx - 1; i++) {
        if (id === 'right' && vertex(b, i, 1)[0] - model.shift(t) < 0) continue;   // in front of the seam the grid only shows where the worn-away rock was
        for (let j = 1; j < b.ny - 1; j++) if (layer(b, i, j) < 0.9999 && layer(b, i, j + 1) < 1.0001) a += Math.abs(cell(b, i, j)[0] + cell(b, i, j)[1]);
      }
      now[id] = a; total += a;
    }
    now.total = total; if (t === 0) Object.assign(start, now);
    for (const [id, a] of Object.entries(now)) assert.ok(Math.abs(a / start[id] - 1) < 0.03, `${id} t=${t}: area ratio ${a / start[id]}`);
  }
});

test('at the axis of the range the crust becomes at least 1.7 times as thick', () => {
  const before = height(-3, 0) - leftMoho(-3, 0), after = height(axis, 1) - leftMoho(axis, 1);
  assert.ok(Math.abs(before - (LAND + MOHO)) < 0.01, `start ${before}`); assert.ok(after / before >= 1.7, `x'=${axis} thickness ${before} -> ${after}`);
  let last = 0; for (let t = 0.35; t <= 1; t += 0.05) { let c = 0; for (let x = -1.8; x <= 0; x += 0.05) c += (height(x, t) - leftMoho(x, t)) / 37; assert.ok(c > last, `mean thickness below the range, t=${t}: ${last} -> ${c}`); last = c; }
});

// The criterion for the crust is its thickness (test above). The root need not be deeper than the exaggerated summits are high; this compares it with the smooth ground only.
test('the base of the crust goes down more than the smooth ground (without peaks) goes up, under the range and under the plateau', () => {
  const up = height(axis, 1) - LAND, down = -MOHO - leftMoho(axis, 1); assert.ok(up > 0.12 && down > up, `range: up ${up} down ${down}`);
  const X = model.columnAt(3.2, 1), base = (t) => { const x = model.columnX(X, t); model.solve(t); return model.rightTop(X, x, t) - model.crust0(X) / model.lambda(X, t); };
  const upP = height(3.2, 1) - height(model.columnX(X, 0), 0), downP = base(0) - base(1); assert.ok(upP > 0.06 && downP > 1.4 * upP, `plateau: up ${upP} down ${downP}`);
});

test('layers are continuous inside every thrust sheet, and the sheet keeps its rock', () => {
  const sc = make(), f = makeFrame(sc); sc.update(0, f); const rest = sheetIds.map((id) => ({ pos: body(f, id).pos.slice(), mat: body(f, id).mat.slice() }));
  for (const t of T) {
    sc.update(t, f);
    sheetIds.forEach((id, k) => {
      const b = body(f, id); let area = 0;
      for (let i = 0; i < b.nx - 1; i++) for (let j = 1; j < b.ny; j++) {
        const p = vertex(b, i, j), q = vertex(b, i + 1, j), m = (j + i * b.ny) * 2, n = m + b.ny * 2, r = rest[k].pos;
        const was = Math.hypot(r[n] - r[m], r[n + 1] - r[m + 1]), is = Math.hypot(q[0] - p[0], q[1] - p[1]); assert.ok(is < was * 1.8 + 1e-3 && is > was * 0.5 - 1e-3, `${id} t=${t} column ${i} row ${j}: step ${was} -> ${is}`);
        assert.equal(b.mat[m * 2], rest[k].mat[m * 2]); assert.equal(b.mat[m * 2 + 1], rest[k].mat[m * 2 + 1]);       // the same rock at every grid point
        if (j < b.ny - 1) area += cell(b, i, j)[0];
      }
      assert.ok(area < 0);
    });
  }
});

test('every sheet lies on its fault without a gap, and beds are cut and offset there', () => {
  const a = [0, 0], c = [0, 0];
  for (const t of T) { model.solve(t); for (let k = 0; k < K; k++) for (let s = ranges[k][0]; s <= ranges[k][1]; s += 0.05) {
    model.carry(k, s, model.faultD(k, s), a); const u = model.S.u[k], s1 = s - u; model.carry(k + 1, s1, model.faultD(k, s1), c);
    assert.ok(Math.hypot(a[0] - c[0], a[1] - c[1]) < 1e-9, `sheet ${k + 1} t=${t} s=${s}`);
  } }
  model.solve(1);
  for (let k = 0; k < K; k++) {                                                   // a bed 0.12 below the old land surface: where fault k cuts it, on both sides
    const d = 0.12 - LAND; let lo = faults[k].tip, hi = faults[k].root; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (model.faultD(k, m) < d) lo = m; else hi = m; }
    model.carry(k, lo, d, a); model.onPlate(a[0], a[1], a); model.carry(k + 1, lo, d, c); model.onPlate(c[0], c[1], c);
    assert.ok(Math.hypot(a[0] - c[0], a[1] - c[1]) > 0.85 * faults[k].slip && a[1] > c[1] + 0.03, `fault ${k + 1}: ${a} ${c}`);
  }
});

test('the sheets come off one after another, from the seam outward', () => {
  let first = Array(K).fill(9); for (let t = 0; t <= 1; t += 0.01) for (let k = 0; k < K; k++) if (model.slip(k, t) > 0.01) first[k] = Math.min(first[k], t);
  for (let k = 1; k < K; k++) assert.ok(first[k] > first[k - 1] + 0.05, first.join(' ')); assert.ok(Math.abs(model.pushed(1) - model.total) < 1e-6 && first[0] > CONTACT);
  for (let k = 1; k < K; k++) { const t = first[k]; assert.ok(model.slip(k - 1, t) < 0.9 * faults[k - 1].slip, `fault ${k} still slips when the next one starts`); }
});

test('no melt, no volcanoes, no smoke', () => {
  const sc = make(), f = makeFrame(sc); assert.equal(sc.spec.melt.length, 0); assert.equal(sc.spec.plumes, 0);
  for (let k = 0; k <= 50; k++) { sc.update(k / 50, f); assert.equal(f.melt.length + f.plumes.length, 0); for (let i = 0; i < PROFILE_N; i++) { assert.equal(f.profile[(PROFILE_N + i) * 4 + 1], 0); assert.equal(f.profile[(2 * PROFILE_N + i) * 4 + 2], 0); } }
  assert.ok(!sc.relief.B); for (const t of T) for (const l of sc.labels(t)) assert.notEqual(l.key, 'magma');
});

test('earthquakes happen on the thrust faults, at shallow to medium depth, after the continents have met', () => {
  const sc = make(), f = makeFrame(sc), p = [0, 0], c = [0, 0]; let n = 0, low = 0;
  for (let q = 0; q <= 300; q++) {
    const t = q / 300; sc.update(t, f);
    for (const e of f.quakes) if (e.size > 0) {
      n++; let best = 9; low = Math.min(low, e.y); assert.ok(t > CONTACT, `t=${t}`);
      for (let k = 0; k < K; k++) if (model.S.u[k] > 0) for (let s = -4.6; s < 0; s += 0.01) { model.carry(k + 1, s, model.faultD(k, s), c); model.onPlate(c[0], c[1], p); best = Math.min(best, Math.hypot(p[0] - e.x, p[1] - e.y)); }
      assert.ok(best < 0.012, `t=${t} focus ${best} away from every active fault`); assert.ok(e.y > -0.95 && e.y < 0.25, `depth ${e.y}`);
    }
  }
  assert.ok(n > 100 && low < -0.35, `${n} ${low}`);
});

test('dots stay at the foci and move with the rock; the label of the sinking scrap stays on it', () => {
  const sc = make(), f = makeFrame(sc); sc.update(CONTACT, f); assert.equal(f.marks.filter((m) => m.size > 0).length, 0); sc.update(1, f); assert.equal(f.marks.filter((m) => m.size > 0.9).length, f.marks.length);
  for (const m of f.marks) assert.ok(m.y > -0.95 && m.y < 0.25);
  for (let q = 0; q <= 40; q++) {
    const t = q / 40, l = sc.labels(t).find((a) => a.key === 'seaFloorRemnant'); sc.update(t, f); const b = body(f, 'scrap'); let near = 9;
    for (let i = 0; i < b.nx; i++) for (let j = 1; j < b.ny; j++) { const [x, y] = vertex(b, i, j); if (l) near = Math.min(near, Math.hypot(x - l.x, y - l.y)); }
    if (l) assert.ok(near < 0.06, `t=${t} ${near}`); else assert.ok(t > 0.75, `no label at t=${t}`);
  }
});

test('neither continent sinks deep; only the scrap of ocean floor does', () => {
  const sc = make(), f = makeFrame(sc);
  for (const t of T) {
    sc.update(t, f); let crust = 9, plate = 9;
    for (const id of ['left', 'right', 'rightLid', ...sheetIds]) { const b = body(f, id); for (let i = 0; i < b.nx; i++) for (let j = 0; j < b.ny; j++) { const y = vertex(b, i, j)[1]; plate = Math.min(plate, y); if (layer(b, i, j) <= 1 && id !== 'rightLid') crust = Math.min(crust, y); } }
    assert.ok(crust > -0.95 && plate > -1.85, `t=${t} crust ${crust} plate ${plate}`);
  }
  const b = body(f, 'scrap'); let top = -9; for (let i = 0; i < b.nx; i++) top = Math.max(top, vertex(b, i, 1)[1]); assert.ok(top < -2.4, `scrap ${top}`);
});

test('the sea narrows, gets shallower and is gone when the mountains grow', () => {
  const sc = make(), f = makeFrame(sc); let wide = 999, deep = -9;
  for (const t of [0, 0.03, 0.06, 0.09, 0.12, 0.15, 0.18, 0.21, 0.24, 0.3, 0.5, 0.75, 1]) {
    sc.update(t, f); let n = 0, min = 9; for (let i = 0; i < PROFILE_N; i++) { const h = f.profile[i * 4]; if (h < 0) n++; min = Math.min(min, h); }
    if (t === 0) assert.ok(n > 60 && n < 130 && min < -0.25, `start ${n} ${min}`); assert.ok(n <= wide && min >= deep - 0.004, `t=${t} width ${n} depth ${min}`); wide = n; deep = Math.min(min, 0);
    if (t >= CONTACT) assert.ok(n === 0 && min > 0.02, `t=${t} ${min}`);
  }
});

test('below the ground there is always crust or mud, never bare mantle', () => {
  const sc = make(), f = makeFrame(sc), inside = (p, [a, b, c]) => { const x = tri(a, b, p), y = tri(b, c, p), z = tri(c, a, p); return (x >= 0 && y >= 0 && z >= 0) || (x <= 0 && y <= 0 && z <= 0); };
  const rockAt = (x, y) => {
    for (let n = f.bodies.length - 1; n >= 0; n--) { const b = f.bodies[n]; for (let i = 0; i < b.nx - 1; i++) { const x0 = Math.min(b.pos[i * b.ny * 2], b.pos[(i * b.ny + b.ny - 1) * 2]), x1 = Math.max(b.pos[(i + 1) * b.ny * 2], b.pos[((i + 1) * b.ny + b.ny - 1) * 2]); if (x < x0 - 0.3 || x > x1 + 0.3) continue; for (let j = 0; j < b.ny - 1; j++) { const [A, B, C, D] = [vertex(b, i, j), vertex(b, i + 1, j), vertex(b, i + 1, j + 1), vertex(b, i, j + 1)]; if (inside([x, y], [A, B, C]) || inside([x, y], [A, C, D])) return { id: b.id, layer: layer(b, i, j) }; } } }
    return { id: 'asthenosphere', layer: 9 };
  };
  for (const t of [0, 0.1, 0.18, 0.23, 0.3, 0.45, 0.6, 0.8, 1]) {
    sc.update(t, f);
    for (let x = -4.5; x < 4.95; x += 0.09) for (const d of [0.004, 0.05]) {
      const r = rockAt(x, model.pick(model.S.H, x - model.S.shift) - d); if (['seam', 'mud'].includes(r.id)) continue;
      if (r.id === 'scrap') { assert.ok(t < 0.2, `t=${t}`); continue; } assert.ok(r.id !== 'asthenosphere' && r.id !== 'rightLid' && r.layer < 1, `t=${t} x=${x} d=${d}: ${r.id} ${r.layer}`);
    }
  }
});

test('no inverted grid cells in the plates and sheets', () => {
  const sc = make(), f = makeFrame(sc);
  for (const t of T) { sc.update(t, f); for (const id of ['left', 'right', 'rightLid', 'scrap', ...sheetIds]) { const b = body(f, id); let bad = 0; for (let i = 0; i < b.nx - 1; i++) for (let j = 0; j < b.ny - 1; j++) for (const a of cell(b, i, j)) if (a > 2e-6) bad++; assert.equal(bad, 0, `${id} t=${t}: ${bad}`); } }
});

test('nothing jumps: rock moves by small steps, the ground too', () => {
  const sc = make(), f = makeFrame(sc), dt = 1 / 400; let old = null, H = null;
  for (let q = 0; q <= 400; q++) {
    sc.update(q * dt, f);
    if (old) f.bodies.forEach((b, n) => { if (b.id === 'mud' || b.id === 'seam' || b.id === 'rightLid') return; for (let k = 0; k < b.pos.length; k += 2) { if ((k / 2) % b.ny === 0 || (b.id === 'right' && b.pos[k] < model.S.shift)) continue; const m = Math.hypot(b.pos[k] - old[n][k], b.pos[k + 1] - old[n][k + 1]); assert.ok(m < 0.035, `${b.id} t=${q * dt} moved ${m}`); } });
    if (H) for (let i = 0; i < PROFILE_N; i++) assert.ok(Math.abs(f.profile[i * 4] - H[i]) < 0.02, `ground t=${q * dt} column ${i}: ${H[i]} -> ${f.profile[i * 4]}`);
    old = f.bodies.map((b) => b.pos.slice()); H = Array.from({ length: PROFILE_N }, (_, i) => f.profile[i * 4]);
  }
});

/** Speed on the screen (units per run) of the rock that is now at the left and at the right edge of the picture. */
function edgeSpeeds(sc, t) {
  const h = 1e-3, a = Math.max(t - h, 0), b = Math.min(t + h, 1), p = [0, 0]; model.solve(t); const s = sc.block.xMin - model.S.feed - model.S.shift, X = model.columnAt(sc.block.xMax - model.shift(t), t);
  const left = (q) => { model.solve(q); return model.onPlate(s, 0.6, p)[0]; }, right = (q) => model.columnX(X, q) + model.shift(q);
  return [(left(b) - left(a)) / (b - a), (right(b) - right(a)) / (b - a)];
}

test('the plates slow down after the contact: the closing speed never rises and ends well below the speed before it; the arrows show the speed', () => {
  const sc = make(), before = (() => { const [l, r] = edgeSpeeds(sc, CONTACT - 0.05); return l - r; })(); let last = before * 1.01, end = 0;
  for (let t = CONTACT; t <= 1.0001; t += 0.02) { const [l, r] = edgeSpeeds(sc, Math.min(t, 1)); assert.ok(l > 0.5 && r < -0.5, `t=${t} ${l} ${r}`); assert.ok(l - r <= last * 1.01, `t=${t}: ${last} -> ${l - r}`); last = Math.min(last, l - r); end = l - r; }
  assert.ok(end < 0.7 * before, `${before} -> ${end}`);
  const len = (t) => sc.arrows(t).map((a) => Math.abs(a.dx)), a0 = len(0.1), a1 = len(1); a0.forEach((v, i) => assert.ok(a1[i] < v * 0.85 && a1[i] > 0.3 * v, `${v} ${a1[i]}`));
  for (const t of [0.1, 0.5, 0.9]) { const [l, r] = edgeSpeeds(sc, t), [a, b] = sc.arrows(t); assert.ok(Math.abs(a.dx / 0.34 - l) < 0.15 * l && b.dx / 0.34 < 0.55 * r && b.dx / 0.34 > 1.05 * r, `t=${t}: left ${l} ${a.dx / 0.34}, right ${r} ${b.dx / 0.34}`); }
});

test('the mountains only grow: the highest ground never falls by more than 2 % after the contact, and the snow does not melt away in between', () => {
  const sc = make(), f = makeFrame(sc), ground = groundOf(sc), b = sc.block, NX = 160, NZ = 60; let best = 0, snow = 0, end = 0;
  for (let q = 0; q <= 38; q++) {
    const t = 0.24 + 0.02 * q; sc.update(t, f); let top = -9, white = 0;
    for (let i = 0; i < NX; i++) for (let j = 0; j < NZ; j++) { const h = ground(f, b.xMin + ((i + 0.5) / NX) * (b.xMax - b.xMin), (-(j + 0.5) / NZ) * b.D); top = Math.max(top, h); if (h > sc.snowLine) white++; }
    white /= NX * NZ; assert.ok(top > best * 0.98, `t=${t}: ${best} -> ${top}`); assert.ok(white > snow * 0.93 - 0.001, `t=${t}: snow ${snow} -> ${white}`); best = Math.max(best, top); snow = Math.max(snow, white); end = top;
  }
  assert.ok(end > 0.55 && snow > 0.05, `${end} ${snow}`);
});

test('the land of the right plate keeps its valleys and lakes from start to end: their relief is there at t = 0 and only grows', () => {
  const sc = make(), f = makeFrame(sc);
  for (const lab of [0.4, 1.0, 1.8, 2.6]) {                                         // labels are fixed to the rock
    let last = 0; for (const t of T) {
      sc.update(t, f); let i = 1; while (i < PROFILE_N - 1 && !(f.profile[i * 4 + 1] >= lab && f.profile[i * 4 + 1] < lab + 0.2)) i++; if (i >= PROFILE_N - 1) continue;      // not in the picture yet
      const w = f.profile[(PROFILE_N + i) * 4 + 3], old = f.profile[(PROFILE_N + i) * 4 + 2]; assert.ok(w >= 0.25 && w > last - 0.02, `label ${lab} t=${t}: ${last} -> ${w}`); assert.ok(old < 0.01, `no other landscape below it: ${old}`); last = Math.max(last, w);
    }
    assert.ok(last > 0.6, `label ${lab}: ${last}`);
  }
});

test('the seam comes out behind the peaks: the highest ground at the front belongs to the left plate', () => {
  const sc = make(), f = makeFrame(sc), ground = groundOf(sc);
  for (const t of [0.4, 0.5, 0.6, 0.72, 0.85, 1]) { sc.update(t, f); let top = -9, x = 0; for (let q = -4.5; q < 4.9; q += 0.02) { const h = ground(f, q, 0); if (h > top) { top = h; x = q; } } const xr = x - model.shift(t); assert.ok(xr < -0.2 && top < model.seamAbove(xr, t), `t=${t} summit at ${xr}`); }
});

test('the scrap of ocean floor is short and sinks at an even pace, not faster than the plate under the Andes', () => {
  const B = model.p.breakOff, y = (t) => model.scrapPos(0.4, 0.6, t, [0, 0])[1]; assert.ok(model.p.left.oceanLength <= 1.25);
  const v = []; for (let t = B.t + 0.08; t < 0.97; t += 0.05) v.push((y(t) - y(t + 0.02)) / 0.02); assert.ok(Math.max(...v) < 4.6 && Math.max(...v) < 1.15 * Math.min(...v), v.map((q) => q.toFixed(2)).join(' '));
  const label = make(); assert.equal(label.mustLabel, 'seaFloorRemnant');
});

test('both plates move toward each other and always reach the edges of the block', () => {
  const p = [0, 0], q = [0, 0]; model.solve(0); model.onPlate(-6, 0.6, p); model.solve(1); model.onPlate(-6, 0.6, q);
  const X = model.columnAt(4, 1), right = model.columnX(X, 1) + model.shift(1) - X - model.shift(0); assert.ok(q[0] - p[0] > 1.5 && right < -1.5, `${q[0] - p[0]} ${right}`);
  const sc = make(), f = makeFrame(sc);
  for (const t of T) { sc.update(t, f); let lo = 9, hi = -9, hl = -9; for (const [id, fn] of [['left', (x) => { lo = Math.min(lo, x); }], ['right', (x) => { hi = Math.max(hi, x); }], ['rightLid', (x) => { hl = Math.max(hl, x); }]]) { const b = body(f, id); for (let i = 0; i < b.pos.length; i += 2) fn(b.pos[i]); } assert.ok(lo < sc.block.xMin - 0.1 && hi > sc.block.xMax + 0.05 && hl > sc.block.xMax + 0.05, `t=${t} ${lo} ${hi} ${hl}`); }
});

test('update(t) is deterministic and independent of the order of calls; no NaN at 200 times', () => {
  const seen = (f) => JSON.stringify([...f.quakes, ...f.marks].filter((q) => q.size > 0));                                     // unused slots keep old numbers and are not drawn
  const a = make(), fa = makeFrame(a); for (const t of [0.9, 0.1, 0.62]) a.update(t, fa); const keep = { p: fa.profile.slice(), b: fa.bodies.map((b) => b.pos.slice()), q: seen(fa) };
  const b = make(), fb = makeFrame(b); b.update(0.3, fb); b.update(0.62, fb);
  assert.deepEqual(fb.profile, keep.p); assert.equal(seen(fb), keep.q); fb.bodies.forEach((x, i) => assert.deepEqual(x.pos, keep.b[i]));
  const ok = (arr) => { for (let i = 0; i < arr.length; i++) if (!Number.isFinite(arr[i])) return false; return true; }, o = [0, 0];
  for (let k = 0; k < 200; k++) {
    const t = k / 199; b.update(t, fb); assert.ok(ok(fb.profile), `profile t=${t}`); for (const q of fb.bodies) assert.ok(ok(q.pos) && ok(q.mat) && (!q.tex || ok(q.tex)), `${q.id} t=${t}`);
    for (const l of [...b.labels(t), ...b.arrows(t)]) for (const [n, v] of Object.entries(l)) if (typeof v === 'number') assert.ok(Number.isFinite(v), n);
    b.flow(0.5, -1.4, t, o); assert.ok(ok(o));
  }
});
