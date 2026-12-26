import test from 'node:test';
import assert from 'node:assert/strict';
import { filmTime } from '../tools/film-time.mjs';

const PLANS = { subduction: [[0, 0.12, 0.5, 0.86], 16], tsunami: [[0, 0.1, 0.22, 0.36, 0.54, 0.72], 18], opening: [[0, 0.1, 0.6], 15], uneven: [[0, 0.02, 0.03, 0.9], 14] };
for (const [name, [starts, seconds]] of Object.entries(PLANS)) test(`${name}: the clock runs from 0 to 1, never back, without jumps, and every caption can be read`, () => {
  const f = filmTime(starts, seconds), N = Math.round(seconds * 30), shown = starts.map(() => 0); let last = f(0), top = 0;
  assert.equal(last.t, 0); assert.equal(f(1.5).t, 0); assert.equal(f(seconds).t, 1); assert.equal(f(seconds - 2.3).t, 1);
  for (let i = 0; i < N; i++) { const q = f(i / 30); assert.ok(q.t >= last.t - 1e-12); top = Math.max(top, q.t - last.t); assert.ok(q.stage === last.stage || q.stage === last.stage + 1); shown[q.stage]++; last = q; }
  assert.ok(top < 0.06, `largest step ${top}`); for (const [i, c] of shown.entries()) assert.ok(c / 30 >= Math.min(2.4, seconds / starts.length) - 0.07, `stage ${i} is shown ${c / 30} s`);
  starts.forEach((t, i) => { if (!i) return; let s = 0; while (f(s).stage < i) s += 0.001; assert.ok(Math.abs(f(s).t - t) < 0.004, `stage ${i} begins at ${f(s).t}, not ${t}`); });
});
