// Browser check of tsunami.html (slow, software rendering): node test/tsunami.page.check.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from '../tools/serve.mjs';
import { tsunami } from '../src/texts.js';
import { SAFETY_FROM } from '../src/scenes/tsunami.js';
const { chromium } = createRequire(import.meta.url)('/opt/npm-tools/node_modules/playwright');
const GL = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'], server = await serve(+process.env.PORT || 0), url = `${server.url}/tsunami.html`;
const ok = (name) => console.log('ok  ' + name), T = tsunami.tsunami.stages, KEYS = Object.keys(T), MAIN = 'מבט מרחבי';

let b = await chromium.launch({ args: GL });
const open = async (width, height, phone, extra = '&still') => {
  const ctx = await b.newContext({ viewport: { width, height }, reducedMotion: extra ? 'reduce' : 'no-preference', hasTouch: phone, isMobile: phone }), p = await ctx.newPage(), errors = []; p.setDefaultTimeout(180000);
  p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => m.type() === 'error' && errors.push(m.text())); await p.goto(url + '?q=low' + extra); await p.waitForFunction(() => window.__sim); return { ctx, p, errors };
};
const stageButton = (p, i) => p.getByRole('button', { name: `${i + 1}. ${T[KEYS[i]].title}` });
for (const [width, height, phone] of [[360, 740, true], [1366, 768, false]]) {
  const { ctx, p, errors } = await open(width, height, phone);
  assert.equal(await p.locator('.skeleton').isVisible(), true); await p.evaluate(() => window.__sim.ready); assert.equal(await p.locator('.skeleton').isVisible(), false); ok(`${width} px: skeleton until the sea is computed`);
  assert.equal(await p.evaluate(() => window.__sim.engine.scene.live.madeIn), 'worker'); ok('the sea was computed in a worker');
  const s = () => p.evaluate(() => { const q = window.__sim.state; return [q.t, q.playing, q.labels]; }); assert.deepEqual(await s(), [0, false, !phone]); ok('opens paused at the start, labels off on a phone');
  const layout = () => p.evaluate(() => { const box = (e) => e.getBoundingClientRect(), seen = (e) => box(e).width > 1; return { w: document.documentElement.scrollWidth, play: box(document.querySelector('.play')).top + scrollY, small: [...document.querySelectorAll('button, input')].map((e) => [e.textContent, box(e).width, box(e).height]).filter((q) => Math.min(q[1], q[2]) < 43.5), text: [...document.querySelectorAll('.panel *')].filter((e) => e.children.length === 0 && e.textContent.trim() && seen(e)).map((e) => parseFloat(getComputedStyle(e).fontSize)).filter((v) => v < 14) }; });
  const safety = p.locator('.safety'), spoken = p.locator('.spoken[aria-live]'), first = await layout();
  for (const [i, key] of KEYS.entries()) {
    await stageButton(p, i).click(); assert.equal(await p.locator('.caption').textContent(), `${T[key].title}: ${T[key].text}`); assert.equal(await safety.isVisible(), i >= 3, `safety text in stage ${i + 1}`); assert.equal(await spoken.textContent(), i >= 3 ? tsunami.safety : '');
    const l = await layout(); assert.equal(l.w, width); assert.deepEqual(l.text, []); if (phone) assert.deepEqual(l.small, []); assert.ok(Math.abs(l.play - first.play) < 1, `the controls jump by ${l.play - first.play} px in stage ${i + 1}`);
  }
  ok('every stage button shows its caption; safety text (also in the live region) with the bare sea bed and after it; nothing jumps; sizes are right in every stage');
  for (const [t, on] of [[SAFETY_FROM - 0.01, false], [SAFETY_FROM + 0.001, true]]) { await p.evaluate((v) => window.__sim.setTime(v), t); assert.equal(await safety.isVisible(), on); assert.equal(await stageButton(p, 3).getAttribute('aria-current'), 'step'); } ok('the safety text comes inside stage 4, when the sea bed lies bare');
  assert.equal(await safety.textContent(), tsunami.safety); const [a, c] = [await safety.boundingBox(), await p.locator('.stage').boundingBox()]; assert.ok(a.y >= c.y + c.height, 'the safety text must not lie on the picture'); if (!phone) assert.ok(a.y + a.height <= height); ok('safety text: word for word, beside the picture, not on it');
  const coast = p.getByRole('button', { name: tsunami.viewCoast, exact: true }); await coast.click(); assert.equal(await coast.getAttribute('aria-pressed'), 'true'); await p.getByRole('button', { name: MAIN }).click(); ok('coast view and back');
  assert.match(await p.locator('.foot').textContent(), /הגבהים והיישוב מוגדלים/); assert.deepEqual(errors, []); ok('no errors in the console'); await ctx.close();
}
for (const [width, height] of [[740, 360], [667, 375], [844, 390]]) { // a phone held sideways: caption and safety sentence stay in sight, one above the other, also when the panel is scrolled
  const { ctx, p, errors } = await open(width, height, true); await p.evaluate(() => window.__sim.ready);
  for (const i of [0, 3, 4, 5]) {
    await stageButton(p, i).click(); await p.evaluate(() => { const q = document.querySelector('.panel'); q.scrollTop = 9999; }); await p.waitForTimeout(50);
    const [cap, safe, pic] = [await p.locator('.caption').boundingBox(), await p.locator('.safety').boundingBox(), await p.locator('.stage').boundingBox()]; assert.ok(cap.height > 18 && cap.y >= 0 && cap.y + cap.height <= height, `${width}x${height}, stage ${i + 1}: caption ${JSON.stringify(cap)}`);
    if (i >= 3) assert.ok(safe.y >= cap.y + cap.height - 0.5 && safe.y + safe.height <= height && (safe.x >= pic.x + pic.width - 0.5 || safe.x + safe.width <= pic.x + 0.5), `safety ${JSON.stringify(safe)}`);
    const over = await p.evaluate(() => { const q = document.querySelector('.caption').getBoundingClientRect(), e = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return !!e.closest('.caption'); }); assert.ok(over, 'something lies on the caption');
  }
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width); assert.deepEqual(errors, []); await p.screenshot({ path: `shots/tmp/tsunami_${width}.png` }); ok(`${width}x${height}: caption and safety text stay in sight`); await ctx.close();
}
{ // turning the phone and changing the tab while the sea is being computed must not start a draw
  const { ctx, p, errors } = await open(360, 740, true, ''); for (let k = 0; k < 40 && await p.locator('.skeleton').isVisible(); k++) { await p.setViewportSize(k % 2 ? { width: 360, height: 740 } : { width: 740, height: 360 }); await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await p.waitForTimeout(200); }
  await p.evaluate(() => window.__sim.ready); await p.waitForTimeout(500); assert.deepEqual(errors, []); assert.equal(await stageButton(p, 0).getAttribute('aria-current'), 'step'); ok('resizing while loading: no error, stage 1 is marked'); await ctx.close();
}
{ // without workers the page does the work itself
  const ctx = await b.newContext({ viewport: { width: 420, height: 560 } }), p = await ctx.newPage(); p.setDefaultTimeout(180000); await p.addInitScript(() => { window.Worker = class { constructor() { throw new Error('no workers here'); } }; }); await p.goto(url + '?q=low&still'); await p.waitForFunction(() => window.__sim); await p.evaluate(() => window.__sim.ready);
  assert.equal(await p.evaluate(() => window.__sim.engine.scene.live.madeIn), 'page'); assert.equal(await p.locator('.fallback').count(), 0); ok('without workers the sea is computed in the page'); await ctx.close();
}
{ // the clock runs, the view goes to the coast by itself, but not after the learner has turned the picture
  const p = await b.newPage({ viewport: { width: 420, height: 560 } }); p.setDefaultTimeout(180000); await p.goto(url + '?q=low'); await p.waitForFunction(() => window.__sim); await p.evaluate(() => window.__sim.ready); await p.waitForTimeout(1500); assert.equal(await p.evaluate(() => window.__sim.state.t), 0);
  const view = () => p.locator('.views [aria-pressed=true]').textContent(); await p.evaluate(() => window.__sim.setTime(0.283)); await p.getByRole('button', { name: 'הפעלה' }).click(); await p.waitForFunction(() => window.__sim.state.t > 0.292); await p.getByRole('button', { name: 'עצירה' }).click(); assert.equal(await view(), tsunami.viewCoast); ok('the view moves to the coast when the sea begins to draw back');
  await p.getByRole('button', { name: MAIN }).click(); await stageButton(p, 4).click(); assert.equal(await view(), MAIN); ok('and stays where the learner has put it'); await p.close();
}
await b.close(); b = await chromium.launch({ args: ['--disable-3d-apis'] });
{ const p = await b.newPage({ viewport: { width: 1000, height: 700 } }); await p.goto(url); await p.locator('.fallback').waitFor(); assert.match(await p.locator('.fallback').evaluate((e) => getComputedStyle(e).backgroundImage), /tsunami\.jpg/); ok('without WebGL2: still picture and message'); }
await b.close(); server.close();
