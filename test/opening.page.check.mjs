// Browser check of opening.html (slow, software rendering): node test/opening.page.check.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from '../tools/serve.mjs';
const { chromium } = createRequire(import.meta.url)('/opt/npm-tools/node_modules/playwright');
const GL = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'], server = await serve(), url = `${server.url}/opening.html`;
const ok = (name) => console.log('ok  ' + name);

let b = await chromium.launch({ args: GL });
{
  const ctx = await b.newContext({ viewport: { width: 360, height: 640 }, reducedMotion: 'reduce', hasTouch: true, isMobile: true }), p = await ctx.newPage(), errors = []; p.setDefaultTimeout(120000);
  p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await p.goto(url + '?q=low'); await p.waitForFunction(() => window.__sim); await p.evaluate(() => window.__sim.ready);
  const s = () => p.evaluate(() => { const q = window.__sim.state; return { t: q.t, playing: q.playing, labels: q.labels, arrows: q.arrows, age: window.__sim.engine.u.uRidge.value.z }; });
  assert.deepEqual(await s(), { t: 0, playing: false, labels: false, arrows: true, age: 1 }); ok('waits for the learner; age colours are on, labels off on a phone');
  const box = await p.evaluate(() => ({ w: document.documentElement.scrollWidth, small: [...document.querySelectorAll('button, input')].map((e) => [e.textContent, e.getBoundingClientRect().height, e.getBoundingClientRect().width]).filter((q) => q[1] < 43.5 || q[2] < 43.5), text: [...document.querySelectorAll('.panel *')].filter((e) => e.children.length === 0 && e.textContent.trim()).map((e) => parseFloat(getComputedStyle(e).fontSize)).filter((v) => v < 14) }));
  assert.equal(box.w, 360); assert.deepEqual(box.small, []); assert.deepEqual(box.text, []); ok('360 px: no sideways scroll, controls at least 44 px, text at least 14 px');

  const legend = await p.evaluate(() => { const k = document.querySelector('.agekey'), r = k.getBoundingClientRect(), c = document.querySelector('.stage').getBoundingClientRect(), [y, o] = [...k.querySelectorAll('span')], bar = k.querySelector('.agebar'); return { text: k.textContent, below: r.top >= c.bottom, right: y.getBoundingClientRect().left > bar.getBoundingClientRect().right && o.getBoundingClientRect().right < bar.getBoundingClientRect().left, bar: getComputedStyle(bar).backgroundImage, width: bar.getBoundingClientRect().width }; });
  assert.equal(legend.text, 'גיל הסלעיםצעירעתיק'); assert.ok(legend.below && legend.right && legend.width > 80); assert.match(legend.bar, /to left/); ok('legend from young (right) to old (left), outside the picture');
  const colour = (x) => p.evaluate((x) => { const e = window.__sim.engine, g = e.renderer.getContext(), v = { x, y: e.field.heightAt(e.frame, x, -0.35), z: -0.35 }, [sx, sy] = e.overlay.project(v, e.orbit.camera, e.width, e.height); window.__sim.renderOnce(); const n = 9, o = new Uint8Array(n * n * 4); g.readPixels(Math.round(sx * e.pixelRatio) - 4, Math.round((e.height - sy) * e.pixelRatio) - 4, n, n, g.RGBA, g.UNSIGNED_BYTE, o); let r = 0, q = 0; for (let i = 0; i < o.length; i += 4) { r += o[i]; q += o[i + 2]; } return (r - q) / (n * n); }, x);
  await p.evaluate(() => { window.__sim.setTime(1); window.__sim.renderOnce(); });
  const warm = [await colour(-3.9), await colour(-0.45), await colour(0.45), await colour(3.9)]; assert.ok(warm[1] > warm[0] + 40 && warm[2] > warm[3] + 40, `red minus blue: ${warm}`); ok('the strip along the front is yellow near the axis and blue far from it, on both sides');
  await p.getByRole('button', { name: 'גיל הסלעים', exact: true }).click(); assert.equal((await s()).age, 0); const bare = [await colour(-0.45), await colour(0.45)]; assert.ok(bare[0] < warm[1] - 25 && bare[1] < warm[2] - 25, `${bare}`); assert.ok(await p.locator('.agekey[data-off]').count()); ok('age colours can be switched off');
  await p.getByRole('button', { name: 'גיל הסלעים', exact: true }).click(); assert.equal((await s()).age, 1);

  const rest = await p.evaluate(() => { const sim = window.__sim, e = sim.engine, out = []; for (let k = 0; k <= 10; k++) { sim.setTime(k / 10); sim.renderOnce(); e.stones.parts.forEach((o, i) => { if (!o.visible) return; const q = e.frame.stones[i], c = o.material.uniforms.uAt.value, r = o.material.uniforms.uSize.value; out.push([(c.y - 0.88 * r - e.field.heightAt(e.frame, q.x, q.z)) / r, c.x - q.x]); }); } return out; });
  assert.equal(rest.length, 11 * 2 + 8 * 2);
  for (const [gap, off] of rest) { assert.ok(gap < 0.05 && gap > -0.75, `foot of a rock ${gap} radii above the floor`); assert.ok(Math.abs(off) < 1e-6); } ok('the marked rocks touch the floor at every moment');
  await p.getByRole('button', { name: '2. הלוחות נעים' }).click(); assert.ok(Math.abs((await s()).t - 0.5) < 1e-6); assert.match(await p.locator('.caption').textContent(), /הלוחות נעים: עקבו אחר הסלעים המסומנים/); ok('stage buttons');
  await p.getByRole('button', { name: 'כיתובים' }).click(); await p.evaluate(() => window.__sim.renderOnce()); const tags = await p.evaluate(() => [...document.querySelectorAll('.tag')].filter((e) => e.style.visibility === 'visible').map((e) => e.textContent)); assert.ok(tags.includes('סלע מסומן 1') && tags.includes('סלע מסומן 2')); assert.ok(!tags.some((q) => /[a-z]/i.test(q)), `${tags}`); ok('marked rocks carry their label and number');
  const badges = await p.evaluate(() => [...document.querySelectorAll('.badge')].filter((e) => e.style.visibility === 'visible').map((e) => [e.textContent, parseFloat(getComputedStyle(e).fontSize)])); assert.deepEqual(badges.map((q) => q[0]).sort(), ['1', '2', '3', '4']); assert.ok(badges.every((q) => q[1] >= 14)); ok('numbers of the rocks as 14 px text on a phone');
  const covered = await p.evaluate(() => {                                    // share of every rock that lies under a label, over the whole run and in both views
    const sim = window.__sim, e = sim.engine, bad = []; for (const cam of ['main', 'section']) { sim.setCamera(cam); for (let k = 0; k <= 20; k++) { sim.setTime(k / 20); sim.renderOnce(); const st = document.querySelector('.stage').getBoundingClientRect(), tags = [...document.querySelectorAll('.tag')].filter((q) => q.style.visibility === 'visible').map((q) => q.getBoundingClientRect());
      for (const q of e.scene.rocks()) { const [x, y] = e.overlay.project(q, e.orbit.camera, e.width, e.height), R = e.overlay.radius(q, e.orbit.camera, e.height), X = st.left + x, Y = st.top + y; if (!q.heat && R < 11) bad.push(`rock ${q.num} only ${2 * R} px wide`); if (tags.some((g) => Math.hypot(X - Math.min(Math.max(X, g.left), g.right), Y - Math.min(Math.max(Y, g.top), g.bottom)) < R * 0.9)) bad.push(`${cam} ${k / 20} rock ${q.num}`); } } } sim.setCamera('main'); return bad; });
  assert.deepEqual(covered, []); ok('no label hides a marked rock at 360 px, whole run, both views');
  assert.deepEqual(errors, []); ok('no errors in the console'); await ctx.close();
}
{ // the order of the colours in the finished, lit picture must be the order of the legend
  const p = await b.newPage({ viewport: { width: 1000, height: 640 } }); p.setDefaultTimeout(200000); await p.goto(url + '?still&q=low'); await p.waitForFunction(() => window.__sim); await p.evaluate(() => window.__sim.ready);
  for (const t of [0, 0.35, 0.7, 1]) {
    const rows = await p.evaluate((t) => {
      const s = window.__sim, e = s.engine, g = e.renderer.getContext(); s.setTime(t); s.renderOnce(); const W = g.drawingBufferWidth, H = g.drawingBufferHeight, px = new Uint8Array(W * H * 4); s.renderOnce(); g.readPixels(0, 0, W, H, g.RGBA, g.UNSIGNED_BYTE, px);
      const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }, f = (q) => (q > 0.008856 ? Math.cbrt(q) : 7.787 * q + 16 / 116), { rate, bands } = e.scene.ridge, out = [];
      for (const side of [-1, 1]) { const row = []; for (let i = 0; i + 1 < bands.length; i++) {
        const a = Math.max(bands[i] + rate * t, 0.06), c = Math.min(bands[i + 1] + rate * t, 4.4); if (c - a < 0.16) continue; const m = [0, 0, 0]; let n = 0;
        for (let u = 0; u < 14; u++) for (let v = 0; v < 18; v++) { const x = side * (a + 0.05 + ((c - a - 0.10) * (u + 0.5)) / 14), z = -0.08 - (0.80 * v) / 18; if (e.frame.stones.some((r) => r.size && Math.hypot(x - r.x, z - r.z) < r.size * 1.9)) continue; const q = e.overlay.project({ x, y: e.field.heightAt(e.frame, x, z), z }, e.orbit.camera, W, H), o = ((H - 1 - Math.round(q[1])) * W + Math.round(q[0])) * 4; for (let j = 0; j < 3; j++) m[j] += lin(px[o + j]); n++; }
        const [r, y, b2] = m.map((q) => q / n), X = f((0.4124 * r + 0.3576 * y + 0.1805 * b2) / 0.9505), Y = f(0.2126 * r + 0.7152 * y + 0.0722 * b2), Z = f((0.0193 * r + 0.1192 * y + 0.9505 * b2) / 1.089); row.push([(Math.atan2(200 * (Y - Z), 500 * (X - Y)) * 180) / Math.PI, 116 * Y - 16]); }
        out.push(row); }
      return out; }, t);
    for (const row of rows) { const note = `t=${t}: ${row.map((q) => q.map(Math.round).join('/')).join(' ')}`; assert.ok(row.length >= 8, note); assert.ok(row[0][0] > 80, note); assert.ok(row[0][1] - row[row.length - 1][1] > 28, note); for (let i = 1; i < row.length; i++) { assert.ok(row[i][0] < row[i - 1][0], 'hue ' + note); assert.ok(row[i][1] < row[i - 1][1] + 2.5, 'lightness ' + note); } }
  }
  ok('in the lit picture the bands follow the legend: hue from yellow to blue without a step back, no band more than 2.5 L* lighter than the younger one beside it, on both sides, at four moments'); await p.close();
}
await b.close(); b = await chromium.launch({ args: ['--disable-3d-apis'] });
{ const p = await b.newPage({ viewport: { width: 1000, height: 700 } }); await p.goto(url); await p.locator('.fallback').waitFor(); assert.match(await p.locator('.fallback').evaluate((e) => getComputedStyle(e).backgroundImage), /opening\.jpg/); assert.equal((await p.request.get(`${server.url}/assets/still/opening.jpg`)).status(), 200); ok('without WebGL2: still picture and message'); }
await b.close(); server.close();
