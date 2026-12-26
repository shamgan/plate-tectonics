import test from 'node:test';
import assert from 'node:assert/strict';
import * as andes from '../src/scenes/andes.js';
import * as mariana from '../src/scenes/mariana.js';
import { pathYAtX, RAGGED_EDGE } from '../src/kin/subduction.js';
import { makeRng } from '../src/kin/util.js';
import { makeFrame, PROFILE_N } from '../src/engine/frame.js';

// dip = allowed dip at depth in degrees; grow = least rise of the surface and least sinking of the root of the overriding crust
for (const { id, scene, dip, grow } of [{ id: 'andes', scene: andes, dip: [30, 42], grow: [0.1, 0.15] }, { id: 'mariana', scene: mariana, dip: [50, 60], grow: [0.005, 0.005] }]) {
  const { createScene, model, path } = scene;
  const make = () => createScene({ rng: makeRng(7), quality: 'high', texts: {} });
  const T = [0, 0.1, 0.25, 0.4, 0.5, 0.63, 0.75, 0.9, 1];
  const at = (s, d, t) => model.slabPos(s, d, t, [0, 0]);
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const crossZ = (b, i, j) => {                       // signed areas of the two triangles of a grid cell
    const p = (a, c) => { const k = (a * b.ny + c) * 2; return [b.pos[k], b.pos[k + 1]]; };
    const [A, B, C, D] = [p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1)];
    const tri = (u, v, w) => ((v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0])) / 2;
    return [tri(A, B, C), tri(A, C, D)];
  };

  test(id + ': sinking plate keeps its length: segments along the plate top change by less than 1 %', () => {
    for (const t of T) for (let s = -6; s < -0.05; s += 0.1) {
      const len = dist(at(s, 0, t), at(s + 0.05, 0, t));
      assert.ok(Math.abs(len / 0.05 - 1) < 0.01, `t=${t} s=${s} ratio ${len / 0.05}`);
    }
  });

  test(id + ': sinking plate keeps its thickness within 2 %', () => {
    const H = model.p.plate.thickness;
    for (const t of T) for (let s = -6; s < -0.4; s += 0.1) {
      // true thickness = shortest distance from a point of the base to the plate top
      const base = at(s, H, t); let best = 9;
      for (let q = s - 0.4; q < Math.min(s + 0.4, 0); q += 0.004) best = Math.min(best, dist(base, at(q, 0, t)));
      assert.ok(Math.abs(best / H - 1) < 0.02, `t=${t} s=${s} thickness ${best}`);
    }
  });

  test(id + ': crust area of the overriding plate is conserved within 3 %', () => {
    const X1 = model.Xtoe + 6.5, n = 1500;
    const area = (t) => {                              // between the surface and the base of the crust, never below the sinking plate
      let sum = 0, px = 0, ph = 0;
      for (let i = 0; i <= n; i++) {
        const X = model.Xtoe + ((X1 - model.Xtoe) * i) / n, x = model.columnX(X, t), top = model.columnTop(X, t);
        const h = top - Math.max(top - model.crust0(X) / model.lambda(X, t), pathYAtX(path, x));
        if (i) sum += ((h + ph) / 2) * (x - px);
        px = x; ph = h;
      }
      return sum;
    };
    const a0 = area(0);
    for (const t of T) assert.ok(Math.abs(area(t) / a0 - 1) < 0.03, `t=${t} area ratio ${area(t) / a0}`);
  });

  test(id + ': crust thickens: the root goes deeper while the surface goes up', () => {
    const X = model.Xtoe + 2, top = (t) => model.columnTop(X, t), root = (t) => top(t) - model.crust0(X) / model.lambda(X, t);
    assert.ok(top(1) > top(0) + grow[0]); assert.ok(root(1) < root(0) - grow[1]);
  });

  test(id + ': no inverted grid cells in any body', () => {
    const sc = make(), f = makeFrame(sc);
    for (const t of T) {
      sc.update(t, f);
      for (const b of f.bodies) {
        let bad = 0;
        for (let i = 0; i < b.nx - 1; i++) for (let j = 0; j < b.ny - 1; j++) for (const a of crossZ(b, i, j)) if (a > 1e-7) bad++;
        assert.equal(bad, 0, `${b.id} t=${t}: ${bad} inverted triangles`);
      }
    }
  });

  test(id + ': the trench is deeper than the sea floor for t > 0.4, and the plate steepens smoothly with depth', () => {
    const sc = make(), f = makeFrame(sc);
    for (const t of [0.41, 0.6, 0.8, 1]) {
      sc.update(t, f);
      let min = 9, iMin = 0;
      for (let i = 0; i < PROFILE_N; i++) if (f.profile[i * 4] < min) { min = f.profile[i * 4]; iMin = i; }
      const far = f.profile[Math.max(0, iMin - 90) * 4];
      assert.ok(min < far - 0.15, `t=${t} trench ${min} sea floor ${far}`);
      const x = sc.block.xMin + (iMin / (PROFILE_N - 1)) * (sc.block.xMax - sc.block.xMin);
      assert.ok(Math.abs(x - model.toeX(t)) < 0.05, 'the deepest place is the plate boundary');
    }
    let prev = -1; for (let l = 0; l < 5; l += 0.05) { const i = Math.round((l + 2) / 0.01); assert.ok(path.A[i] >= prev - 1e-9); prev = path.A[i]; }
    prev *= 180 / Math.PI; assert.ok(prev > dip[0] && prev < dip[1], `dip at depth ${prev}`);
  });

  test(id + ': melt exists only above the sinking plate, never inside it', () => {
    const sc = make(), f = makeFrame(sc); let seen = 0;
    for (let k = 0; k <= 100; k++) {
      const t = k / 100; sc.update(t, f);
      for (const m of f.melt) for (let i = 0; i < m.count; i++) {
        const x = m.pts[i * 3], y = m.pts[i * 3 + 1]; seen++;
        assert.ok(t > 0.38, `melt already at t=${t}`);
        assert.ok(y > pathYAtX(path, x - model.shift(t)) + 0.01, `t=${t} melt below the plate top at ${x},${y}`);
      }
    }
    assert.ok(seen > 1000);
  });

  test(id + ': mantle rock never touches the sea or the air: plate rock lies under the whole surface at every moment', () => {
    const sc = make(), b = sc.block, thick = model.p.plate.thickness;
    for (let k = 0; k <= 100; k++) {
      const t = k / 100, sh = model.shift(t), tip = model.feed(t) - RAGGED_EDGE, toe = model.toeL(t);
      assert.ok(tip > toe + 0.08, `t=${t}: the sinking plate (${tip}) does not reach under the front edge of the continent (${toe})`);
      const xTip = path.X[Math.round((tip - path.lMin) / 0.01)];
      for (let i = 0; i <= 300; i++) {
        const xr = b.xMin + ((b.xMax - b.xMin) * i) / 300 - sh, onSlab = xr < xTip, slabTop = pathYAtX(path, xr);
        if (xr <= model.toeX(t) - sh) { assert.ok(onSlab, `t=${t} x'=${xr}: open sea floor without a plate`); continue; }
        const top = model.columnTop(model.columnAt(xr, t), t), bottom = model.columnBottom(xr, t);
        const rock = onSlab && bottom - slabTop < 0.02 ? top - (slabTop - thick) : top - bottom;                 // depth of plate rock below the surface
        assert.ok(rock > 0.2, `t=${t} x'=${xr}: only ${rock} of plate rock over the mantle`);
      }
    }
  });

  test(id + ': no empty slot waits for the sinking plate: ahead of it the overriding plate has its full thickness', () => {
    for (const t of T) {
      const reach = model.feed(t) - 0.30;
      for (let l = reach; l < reach + 1.2; l += 0.05) {
        const xr = path.X[Math.round((l - path.lMin) / 0.01)], base = model.p.upper.base(xr - model.Xtoe - model.toeMove(t));
        assert.ok(Math.abs(model.columnBottom(xr, t) - base) < 0.03, `t=${t} l=${l}: bottom ${model.columnBottom(xr, t)} base ${base}`);
      }
    }
  });

  test(id + ': earthquakes happen on or inside the sinking plate and reach greater depth with time', () => {
    const sc = make(), f = makeFrame(sc); let deepEarly = 0, deepLate = 0, n = 0;
    for (let k = 0; k <= 300; k++) {
      const t = k / 300; sc.update(t, f);
      for (const q of f.quakes) if (q.size > 0) {
        n++; const depthInPlate = pathYAtX(path, q.x - model.shift(t)) - q.y;
        assert.ok(depthInPlate > -0.01 && depthInPlate < 0.45, `t=${t} focus outside the plate: ${depthInPlate}`);
        if (t < 0.45) deepEarly = Math.min(deepEarly, q.y); if (t > 0.8) deepLate = Math.min(deepLate, q.y);
      }
    }
    assert.ok(n > 50 && deepLate < deepEarly - 0.5, `${deepEarly} ${deepLate}`);
  });

  test(id + ': the arrow on the sinking plate points along the plate', () => {
    for (const t of [0.35, 0.6, 1]) {
      const sc = make(), a = sc.arrows(t)[2], l = model.feed(t) - 0.95, i = Math.round((l - path.lMin) / 0.01), dip = Math.atan2(-a.dy, a.dx);
      assert.ok(Math.abs(dip - path.A[i]) < 0.02, `t=${t} arrow ${dip} plate ${path.A[i]}`);
    }
  });

  test(id + ': the plates always reach the edges of the block', () => {
    const sc = make(), f = makeFrame(sc);
    for (const t of T) { sc.update(t, f); for (const b of f.bodies) { let lo = 9, hi = -9; for (let i = 0; i < b.pos.length; i += 2) { lo = Math.min(lo, b.pos[i]); hi = Math.max(hi, b.pos[i]); } if (b.material === 'oceanic') assert.ok(lo < sc.block.xMin - 0.1); else assert.ok(hi > sc.block.xMax + 0.05, `t=${t} ${hi}`); } }
  });

  test(id + ': update(t) is deterministic and independent of the order of calls', () => {
    const a = make(), b = make(), fa = makeFrame(a), fb = makeFrame(b);
    for (const t of [0.9, 0.1, 0.62]) a.update(t, fa);
    b.update(0.62, fb);
    assert.deepEqual(fa.profile, fb.profile); assert.deepEqual(fa.quakes, fb.quakes); assert.deepEqual(fa.plumes, fb.plumes);
    fa.bodies.forEach((x, i) => { assert.deepEqual(x.pos, fb.bodies[i].pos); assert.deepEqual(x.mat, fb.bodies[i].mat); });
    fa.melt.forEach((x, i) => { assert.equal(x.count, fb.melt[i].count); assert.deepEqual(x.pts.slice(0, x.count * 3), fb.melt[i].pts.slice(0, x.count * 3)); });
  });

  test(id + ': no NaN for 200 values of t; labels and arrows have finite positions', () => {
    const sc = make(), f = makeFrame(sc), ok = (arr, n = arr.length) => { for (let i = 0; i < n; i++) if (!Number.isFinite(arr[i])) return false; return true; };
    const o = [0, 0];
    for (let k = 0; k < 200; k++) {
      const t = k / 199; sc.update(t, f);
      assert.ok(ok(f.profile), `profile t=${t}`);
      for (const b of f.bodies) assert.ok(ok(b.pos) && ok(b.mat), `${b.id} t=${t}`);
      for (const m of f.melt) assert.ok(ok(m.pts, m.count * 3));
      for (const q of [...f.quakes, ...f.plumes]) for (const v of Object.values(q)) assert.ok(Number.isFinite(v));
      for (const l of [...sc.labels(t), ...sc.arrows(t)]) for (const [n, v] of Object.entries(l)) if (typeof v === 'number') assert.ok(Number.isFinite(v), n);
      sc.flow(0.5, -1.4, t, o); assert.ok(ok(o));
    }
  });

  test(id + ': rock stays with its plate: a marked point of the sea floor moves right with the plate and ends under the continent', () => {
    const s = -1.6; let prev = -99;
    for (let k = 0; k <= 50; k++) { const p = at(s, 0, k / 50); assert.ok(p[0] > prev); prev = p[0]; }
    assert.ok(at(s, 0, 0)[0] < model.toeX(0)); assert.ok(at(s, 0, 1)[0] > model.toeX(1)); assert.ok(at(s, 0, 1)[1] < -1);
  });

  test(id + ': both plates approach each other at comparable speed, so speed does not explain which one sinks', () => {
    const vo = at(-5, 0, 1)[0] - at(-5, 0, 0)[0];
    const X = model.Xtoe + 6, vc = model.columnX(X, 1) + model.shift(1) - model.columnX(X, 0) - model.shift(0);
    assert.ok(vo > 0 && vc < 0); assert.ok(-vc > vo * 0.95, `${vo} ${vc}`);
  });
}
