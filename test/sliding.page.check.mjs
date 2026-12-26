// Browser check of sliding.html (slow, software rendering): node test/sliding.page.check.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from '../tools/serve.mjs';
const { chromium } = createRequire(import.meta.url)('/opt/npm-tools/node_modules/playwright');
const GL = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'], server = await serve(+process.env.PORT || 0), url = `${server.url}/sliding.html`, ok = (name) => console.log('ok  ' + name);
const b = await chromium.launch({ args: GL });
const open = async (options) => { const ctx = await b.newContext(options), p = await ctx.newPage(), errors = []; p.setDefaultTimeout(120000); p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => ['error', 'warning'].includes(m.type()) && !/GPU stall/.test(m.text()) && errors.push(m.text())); await p.goto(url + '?q=low'); await p.waitForFunction(() => window.__sim); await p.evaluate(() => window.__sim.ready); return { ctx, p, errors }; };
const state = (p) => p.evaluate(() => { const q = window.__sim.state; return { t: q.t, playing: q.playing, labels: q.labels, arrows: q.arrows }; });
{ // a small phone
  const { ctx, p, errors } = await open({ viewport: { width: 360, height: 640 }, reducedMotion: 'reduce', hasTouch: true, isMobile: true });
  assert.deepEqual(await state(p), { t: 0, playing: false, labels: false, arrows: true }); ok('opens paused at the start, labels off on a phone');
  const box = await p.evaluate(() => ({ w: document.documentElement.scrollWidth, small: [...document.querySelectorAll('button, input')].map((e) => { const r = e.getBoundingClientRect(); return [e.textContent, r.width, r.height]; }).filter((q) => Math.min(q[1], q[2]) < 43.5), text: [...document.querySelectorAll('.panel *')].filter((e) => e.children.length === 0 && e.textContent.trim()).map((e) => parseFloat(getComputedStyle(e).fontSize)).filter((v) => v < 14), cut: [...document.querySelectorAll('.stages .btn, .tools .btn')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent) }));
  assert.equal(box.w, 360); assert.deepEqual(box.small, []); assert.deepEqual(box.text, []); assert.deepEqual(box.cut, []); ok('360 px: no sideways scroll, controls at least 44 px, text at least 14 px, no button text cut off');
  const EARLY = 'המרחקים והזמן אינם בקנה מידה: שנים רבות מוצגות בשניות.', FULL = 'העיוות וההיסט מוגדלים. שנים רבות של הצטברות מאמץ מוצגות בשניות.', note = () => p.locator('.foot > p').first().textContent();
  assert.equal(await note(), EARLY); for (const [t, text] of [[0.3, EARLY], [0.585, EARLY], [0.6, FULL], [1, FULL], [0.2, EARLY]]) { await p.evaluate((q) => window.__sim.setTime(q), t); assert.equal(await note(), text, `t=${t}`); }
  assert.equal(await p.locator('.cases').count(), 0); assert.ok(!/דרך/.test(await p.locator('.panel').textContent())); ok('scale note: the full wording, which names strain and offset, only from stage 3 on; no case switch');
  await p.getByRole('button', { name: '4. המצב בסוף' }).click(); assert.equal((await state(p)).t, 1); assert.match(await p.locator('.caption').textContent(), /השוו את הכביש ואת שורת העצים/);
  await p.getByRole('button', { name: '3. עקבו אחר השבר' }).click(); assert.deepEqual([(await state(p)).t, (await state(p)).playing], [0.598, false]); ok('stage buttons; with reduced motion nothing starts by itself');
  await p.getByRole('button', { name: 'כיתובים' }).click(); await p.evaluate(() => { window.__sim.setTime(0.65); }); await p.waitForTimeout(1500); const shown = await p.evaluate(() => [...document.querySelectorAll('.tag')].filter((e) => e.style.visibility === 'visible').map((e) => { const r = e.getBoundingClientRect(); return [e.textContent, r.left, r.right, r.top, r.bottom]; }));
  assert.ok(shown.length >= 3 && shown.length <= 4, shown.map((q) => q[0]).join()); for (const q of shown) assert.ok(q[1] >= 0 && q[2] <= 360); for (const a of shown) for (const c of shown) if (a !== c) assert.ok(a[2] <= c[1] || c[2] <= a[1] || a[4] <= c[3] || c[4] <= a[3], `${a[0]} covers ${c[0]}`); ok('labels on a phone: only those of the stage, none on top of another');
  // shadows of the boulders that roll down: the same after a jump on the time line as after passing through the earthquake
  const shadow = (times) => p.evaluate((list) => { const s = window.__sim, w = s.engine.world, r = s.engine.renderer, rt = w.props.shadow; for (const t of list) { s.state.t = t; s.renderOnce(); } const px = new Uint8Array(rt.width * rt.height * 4); r.readRenderTargetPixels(rt, 0, 0, rt.width, rt.height, px); let h = 0; for (let i = 0; i < px.length; i += 4) if (px[i] > 8) h = (Math.imul(h, 31) + i + px[i]) | 0; return h; }, times);
  const jump = await shadow([0.3, 1]), passed = await shadow([0.3, 0.7, 1]), start = await shadow([0.3]); assert.equal(jump, passed); assert.notEqual(jump, start); ok('shadows of the boulders are right after a jump on the time line');
  await p.evaluate(() => { window.__sim.setCamera('section'); window.__sim.setTime(1); }); await p.waitForTimeout(1500); await p.screenshot({ path: 'shots/tmp/sliding_360_section.png' }); await p.evaluate(() => window.__sim.setCamera('main'));
  await p.screenshot({ path: 'shots/tmp/sliding_360.png', fullPage: true }); assert.deepEqual(errors, []); await ctx.close();
}
{ // the earthquake button plays the earthquake
  const { ctx, p, errors } = await open({ viewport: { width: 420, height: 560 } }); await p.waitForTimeout(1500); assert.deepEqual([(await state(p)).t, (await state(p)).playing], [0, false]); ok('waits for the learner to press play');
  await p.getByRole('button', { name: '3. עקבו אחר השבר' }).click(); await p.waitForFunction(() => window.__sim.state.t > 0.63); ok('the third stage button runs through the rupture'); assert.deepEqual(errors, []); ok('no errors or warnings in the console'); await ctx.close();
}
await b.close(); server.close();
