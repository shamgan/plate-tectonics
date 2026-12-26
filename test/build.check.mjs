// Browser check of the built files: node test/build.check.mjs [page]   (run node tools/build.mjs first)
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('/opt/npm-tools/node_modules/playwright');
const page = process.argv[2] || 'convergence.html', file = fileURLToPath(new URL('../dist/' + page, import.meta.url)), ok = (m) => console.log('ok  ' + m);
assert.ok((await stat(file)).size < 12e6); ok(`${page}: ${((await stat(file)).size / 1e6).toFixed(2)} MB`);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const watch = (p, log, net) => { p.setDefaultTimeout(150000); p.on('pageerror', (e) => log.push(e.message)); p.on('console', (m) => m.type() === 'error' && log.push(m.text())); p.on('request', (r) => { if (!/^(data|blob):/.test(r.url())) net.push(r.url()); }); };

{ // opened from the disk
  const p = await browser.newPage({ viewport: { width: 900, height: 700 } }), log = [], net = []; watch(p, log, net);
  await p.goto(`file://${file}?still&q=low#fps`); await p.waitForFunction(() => window.__sim); await p.evaluate(() => window.__sim.ready); await p.evaluate(() => window.__sim.setTime(1));
  const s = await p.evaluate(() => window.__sim.stats()); assert.ok(s.width > 0 && s.tier === 'low' && s.step === 0); assert.equal(net.length, 1, net.join()); assert.deepEqual(log, []);
  assert.ok(await p.locator('.meter').isVisible()); await p.screenshot({ path: 'shots/tmp/built.png' }); ok('file://: draws, no requests, no errors'); await p.close();
}
{ // with the clock running
  const p = await browser.newPage({ viewport: { width: 420, height: 560 } }), log = [], net = []; watch(p, log, net);
  await p.goto(`file://${file}?q=low#fps`); await p.waitForFunction(() => window.__sim); await p.evaluate(() => window.__sim.ready); assert.equal(await p.evaluate(() => window.__sim.state.playing), false); await p.getByRole('button', { name: 'הפעלה' }).click(); await p.waitForFunction(() => window.__sim.state.t > 0.01);
  const s = await p.evaluate(() => window.__sim.stats()); assert.ok(s.playing); assert.deepEqual(log, []); ok('file://: runs ' + JSON.stringify(s)); await p.close();
}
{ // inside a sandboxed frame with a strict policy: no network, no origin, scripts inline or blob:, pictures data: or blob:
  const policy = "default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src data: blob:";
  const server = createServer(async (q, r) => {
    if (q.url.startsWith('/in')) { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': policy }); r.end(await readFile(file)); } else { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<iframe sandbox="allow-scripts" src="/in?still&q=low" style="width:800px;height:640px;border:0"></iframe>'); }
  }).listen(0, '127.0.0.1'); await new Promise((d) => server.on('listening', d));
  const p = await browser.newPage({ viewport: { width: 820, height: 660 } }), log = []; watch(p, log, []);
  await p.goto(`http://127.0.0.1:${server.address().port}/`); const f = await (await p.waitForSelector('iframe')).contentFrame();
  await f.waitForFunction(() => window.__sim); await f.evaluate(() => window.__sim.ready); await f.evaluate(() => { window.__sim.setTime(0.8); });
  assert.deepEqual(log.filter((l) => !/favicon/.test(l)), []); assert.equal(await f.locator('.fallback').count(), 0); ok('sandboxed frame with a strict policy: draws, no errors'); await p.screenshot({ path: 'shots/tmp/sandbox.png' }); server.close();
}
await browser.close();
