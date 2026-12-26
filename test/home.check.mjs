// The way from the start page to every simulation and back, from the disk and in a sandboxed frame: node test/home.check.mjs   (run node tools/build.mjs first)
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { simulationPages } from '../tools/build.mjs';
const { chromium } = createRequire(import.meta.url)('/opt/npm-tools/node_modules/playwright');
const dist = fileURLToPath(new URL('../dist/', import.meta.url)), pages = await simulationPages(), ok = (m) => console.log('ok  ' + m), BACK = 'כל ההדמיות';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
async function walk(name, open) {
  const { page, frame } = await open('index.html#fps'), f = frame || page, hrefs = await f.locator('.sims a').evaluateAll((l) => l.map((a) => a.getAttribute('href'))); assert.ok(hrefs.every((h) => h.endsWith('#fps') && h.includes('?home')));
  for (const p of pages) {
    await f.locator(`.sims h2 a[href^="${p}"]`).click(); await f.locator('.panel .back').waitFor(); assert.ok(f.url().includes(p + '?home')); assert.ok(await f.evaluate(() => /fps/.test(location.hash) && !document.querySelector('.meter').hidden));
    await f.evaluate(() => window.__sim.ready); const got = await f.evaluate(() => ({ id: window.__sim.state.caseId, n: document.querySelectorAll('.cases button').length }));
    assert.equal(got.n, p === 'convergence.html' ? 3 : 0); if (p !== 'convergence.html') assert.equal(got.id, p.replace('.html', ''));
    await f.getByRole('link', { name: BACK }).click(); await f.locator('.sims').waitFor(); assert.ok(f.url().endsWith('index.html#fps'));
  }
  ok(`${name}: ${pages.length} pages there and back, #fps goes along, every page opens its own scene`); await page.close();
}
const make = async () => { const page = await browser.newPage({ viewport: { width: 700, height: 600 } }); page.setDefaultTimeout(120000); return page; };
await walk('from the disk', async (start) => { const page = await make(); await page.goto(`file://${dist}${start}`); return { page }; });
const policy = "default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src data: blob:";
const server = createServer(async (q, r) => {
  const name = new URL(q.url, 'http://x').pathname.slice(1); if (!name) { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<iframe sandbox="allow-scripts" src="/index.html#fps" style="width:680px;height:560px;border:0"></iframe>'); return; }
  try { const b = await readFile(dist + name); r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': policy }); r.end(b); } catch { r.writeHead(404); r.end(); }
}).listen(0, '127.0.0.1'); await new Promise((d) => server.on('listening', d));
await walk('in a sandboxed frame', async () => { const page = await make(); await page.goto(`http://127.0.0.1:${server.address().port}/`); const frame = await (await page.waitForSelector('iframe')).contentFrame(); await frame.locator('.sims').waitFor(); return { page, frame }; });
{ const page = await make(); await page.goto(`file://${dist}${pages[0]}?still&q=low`); await page.locator('.panel').waitFor(); assert.equal(await page.locator('.back').count(), 0); ok('a page that is opened alone has no way back'); }
await browser.close(); server.close();
