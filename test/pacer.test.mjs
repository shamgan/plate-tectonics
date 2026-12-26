import test from 'node:test';
import assert from 'node:assert/strict';
import { Pacer } from '../src/ui/pacer.js';

/** Runs the pacer for some seconds. cost(step) = ms a frame needs; the screen shows frames only every `tick` ms. */
function run(p, seconds, cost, tick = 1000 / 60) { let t = 0; const seen = []; while (t < seconds * 1000) { const ms = Math.max(1, Math.ceil(cost(p.step) / tick - 1e-6)) * tick; t += ms; p.frame(ms); seen.push(p.step); } return seen; }
const heavy = (full) => (s) => full * [1, 0.8, 0.62, 0.5, 0.4, 0.3, 0.22][s];

test('a light picture on a 60 Hz screen stays at full detail', () => { const p = new Pacer({ steps: 7, goal: 25 }); assert.ok(run(p, 60, () => 9).every((s) => s === 0)); });
test('a phone held at a steady 30 frames keeps full detail', () => { const p = new Pacer({ steps: 7, goal: 40 }); assert.ok(run(p, 120, () => 6, 1000 / 30).every((s) => s === 0)); });
test('a computer held at 30 frames tries once for a few seconds and goes back to full detail', () => { const p = new Pacer({ steps: 7, goal: 25 }), s = run(p, 120, () => 6, 1000 / 30); assert.equal(s.at(-1), 0); assert.ok(s.filter((x) => x > 0).length < 200, 'only one short trial'); });
test('a heavy picture goes down until it is fluent, and does not swing back and forth', () => {
  const p = new Pacer({ steps: 7, goal: 25 }), s = run(p, 90, heavy(45)); assert.ok(heavy(45)(s.at(-1)) <= 25 * 1.35, `step ${s.at(-1)}`);
  const late = s.slice(-600); let changes = 0; late.forEach((x, i) => { if (i && x !== late[i - 1]) changes++; }); assert.ok(changes <= 4, `${changes} changes at the end`);
});
test('when the load is gone it climbs back to full detail', () => { const p = new Pacer({ steps: 7, goal: 25 }); run(p, 40, heavy(60)); assert.ok(p.step > 1); run(p, 240, () => 8); assert.equal(p.step, 0); });
test('a very slow machine reaches the lightest step within 25 seconds', () => { const p = new Pacer({ steps: 7, goal: 25 }); run(p, 25, heavy(600)); assert.equal(p.step, 6); });
test('a pause (hidden page) changes nothing', () => { const p = new Pacer({ steps: 7, goal: 25 }); p.frame(16); p.frame(90000); p.frame(16); assert.equal(p.step, 0); });
