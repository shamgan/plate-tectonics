// Browser check of the page around the picture (slow, software rendering): node test/page.check.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from '../tools/serve.mjs';
const { chromium } = createRequire(import.meta.url)('/opt/npm-tools/node_modules/playwright');
const GL = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'], server = await serve(), url = `${server.url}/convergence.html`;
const ok = (name) => console.log('ok  ' + name);

let b = await chromium.launch({ args: GL });
{ // the page never starts by itself, also without reduced motion; the picture shows where the keyboard is
  const p = await b.newPage({ viewport: { width: 900, height: 700 } }); p.setDefaultTimeout(120000); await p.goto(url + '?q=low'); await p.waitForFunction(() => window.__sim); await p.evaluate(() => window.__sim.ready); await p.waitForTimeout(2500);
  assert.deepEqual(await p.evaluate(() => [window.__sim.state.t, window.__sim.state.playing]), [0, false]); ok('waits for the learner to press play');
  await p.keyboard.press('Tab'); const f = await p.evaluate(() => { const e = document.activeElement, c = getComputedStyle(e); return [e.tagName, c.outlineStyle, parseFloat(c.outlineOffset)]; }); assert.equal(f[0], 'CANVAS'); assert.equal(f[1], 'solid'); assert.ok(f[2] < 0); ok('visible focus on the picture'); await p.close();
}
{ // controls, on a small phone screen
  const ctx = await b.newContext({ viewport: { width: 360, height: 640 }, reducedMotion: 'reduce', hasTouch: true, isMobile: true }), p = await ctx.newPage(), errors = []; p.setDefaultTimeout(120000);
  p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await p.goto(url + '?q=low'); await p.waitForFunction(() => window.__sim); await p.evaluate(() => window.__sim.ready);
  const s = () => p.evaluate(() => { const q = window.__sim.state; return { t: q.t, playing: q.playing, labels: q.labels, arrows: q.arrows, speed: q.speed }; });
  assert.deepEqual(await s(), { t: 0, playing: false, labels: false, arrows: true, speed: 1 }); ok('opens paused at the start, labels off on a phone');
  const box = await p.evaluate(() => ({ w: document.documentElement.scrollWidth, small: [...document.querySelectorAll('button, input')].map((e) => { const r = e.getBoundingClientRect(); return [e.textContent, r.width, r.height]; }).filter((q) => Math.min(q[1], q[2]) < 43.5), text: [...document.querySelectorAll('.panel *')].filter((e) => e.children.length === 0 && e.textContent.trim()).map((e) => parseFloat(getComputedStyle(e).fontSize)).filter((v) => v < 14), dir: document.documentElement.dir, tall: document.documentElement.scrollHeight > innerHeight }));
  assert.equal(box.w, 360); assert.deepEqual(box.small, []); assert.deepEqual(box.text, []); assert.equal(box.dir, 'rtl'); assert.ok(box.tall); ok('360 px: no sideways scroll, controls at least 44 px in both directions, text at least 14 px');
  await p.getByRole('button', { name: '3. בעומק' }).click(); assert.ok(Math.abs((await s()).t - 0.72) < 0.001); assert.match(await p.locator('.caption').textContent(), /בעומק: הביטו בחתך/); ok('stage button moves the clock and the caption');
  await p.getByRole('button', { name: 'כיתובים' }).click(); assert.equal((await s()).labels, true); await p.getByRole('button', { name: 'מהירות 2' }).click(); assert.equal((await s()).speed, 2); ok('labels and speed');
  await p.locator('input[type=range]').focus(); await p.keyboard.press('Home'); assert.equal((await s()).t, 0); ok('time line works from the keyboard');
  await p.getByRole('button', { name: 'הפעלה' }).click(); assert.equal((await s()).playing, true); await p.waitForFunction(() => window.__sim.state.t > 0); await p.getByRole('button', { name: 'עצירה' }).click(); assert.equal((await s()).playing, false); ok('play and pause');
  await p.evaluate(() => window.scrollTo(0, 400)); await p.waitForTimeout(100);
  const seen = await p.evaluate(() => { const r = document.querySelector('.stage').getBoundingClientRect(), v = document.querySelector('.tools').getBoundingClientRect(); return { y: scrollY, top: r.top, bottom: r.bottom, view: v.top, high: innerHeight }; });
  assert.ok(seen.y > 150 && Math.abs(seen.top) < 1 && seen.bottom <= seen.high * 0.55 && seen.view < seen.high, JSON.stringify(seen)); await p.evaluate(() => window.scrollTo(0, 0));
  const row = await p.evaluate(() => { const b = [...document.querySelectorAll('.cases button')].map((e) => e.getBoundingClientRect()), r = document.querySelector('.stage').getBoundingClientRect(); return { rows: new Set(b.map((q) => Math.round(q.top))).size, gap: b[0].top - r.bottom, low: Math.max(...b.map((q) => q.bottom)) }; });
  assert.ok(row.rows === 1 && row.gap < 24 && row.low < 640, JSON.stringify(row)); ok('the picture stays in sight while the page scrolls, the cases stand in one row directly below it');
  { // a case whose files do not load says so and leaves the picture alone; the next try works; the second visit compiles nothing
    const go = async (n) => { await p.locator('.cases button').nth(n).click(); await p.waitForFunction(() => !document.querySelector('[aria-busy]')); return p.evaluate(() => [window.__sim.state.caseId, document.querySelector('.caption').textContent]); };
    await p.evaluate(() => { const e = window.__sim.engine; e.keepLoad = e.loadRelief; e.loadRelief = () => Promise.reject(new Error('test: no network')); }); const [id, text] = await go(1); assert.equal(id, 'andes'); assert.match(text, /טעינת ההדמיה נכשלה/); errors.splice(0, errors.length, ...errors.filter((e) => !/no network/.test(e)));
    await p.evaluate(() => { const e = window.__sim.engine; e.loadRelief = e.keepLoad; }); assert.equal((await go(1))[0], 'mariana'); ok('a case that does not load says so, and can be tried again');
    const programs = () => p.evaluate(() => window.__sim.engine.renderer.info.programs.map((q) => q.id).sort().join()); await go(0); const a = await programs(); await go(1); await go(0); assert.equal(await programs(), a); ok('changing the case back and forth compiles no shader again');
  }
  assert.ok(await p.locator('.cases button:not(:disabled)').count() >= 1); assert.deepEqual(errors, []); ok('no errors in the console');
  await ctx.close();
}
await b.close(); b = await chromium.launch({ args: ['--disable-3d-apis'] });
{ const p = await b.newPage({ viewport: { width: 1000, height: 700 } }); await p.goto(url); await p.locator('.fallback').waitFor(); assert.match(await p.locator('.fallback').textContent(), /הדפדפן אינו תומך/); assert.match(await p.locator('.fallback').evaluate((e) => getComputedStyle(e).backgroundImage), /convergence\.jpg/); ok('without WebGL2: still picture and message'); await p.screenshot({ path: 'shots/tmp/fallback.png' }); }
await b.close(); server.close();
