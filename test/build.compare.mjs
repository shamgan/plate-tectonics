// Does the built page show the same picture as the source page?   node test/build.compare.mjs [page ...] [--keep]
// Builds every simulation page (--keep: takes dist/ as it is), draws the same moments of every case in both and compares the pixels.
// A build can go wrong without any error message: once all magma was missing because one constant was undefined.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildPage, simulationPages } from '../tools/build.mjs';
import { serve } from '../tools/serve.mjs';
const { chromium } = createRequire(import.meta.url)('/opt/npm-tools/node_modules/playwright');

const args = process.argv.slice(2), keep = args.includes('--keep'), asked = args.filter((a) => !a.startsWith('--')), pages = asked.length ? asked : await simulationPages();
const MOMENTS = [[0, 'main'], [0.5, 'main'], [0.72, 'section'], [1, 'section'], [1, 'main']], W = 640, H = 400;
const server = await serve(), browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
async function open(url) {
  const p = await browser.newPage({ viewport: { width: W, height: H } }); p.setDefaultTimeout(300000); const log = []; p.on('pageerror', (e) => log.push(e.message)); p.on('console', (m) => m.type() === 'error' && log.push(m.text()));
  await p.goto(url); await p.waitForFunction(() => window.__sim); await p.evaluate(() => window.__sim.ready); await p.addStyleTag({ content: `.stage{position:fixed!important;inset:0;z-index:99;width:${W}px!important;height:${H}px!important;max-height:none!important;aspect-ratio:auto!important}` });
  await p.evaluate(() => document.fonts.ready); return { p, log };
}
const draw = async ({ p }, id, t, cam) => { await p.evaluate(async ({ id, t, cam }) => { const s = window.__sim; if (s.state.caseId !== id) await s.setCase(id); s.setUI({ labels: true, arrows: true }); s.state.t = t; s.state.clock = 0; s.renderOnce(); s.setCamera(cam); s.renderOnce(); }, { id, t, cam }); return p.screenshot({ type: 'png', timeout: 300000 }); };
const judge = await browser.newPage(), compare = (a, b) => judge.evaluate(async ([a, b]) => {
  const read = async (s) => { const i = new Image(); i.src = 'data:image/png;base64,' + s; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
  const p = await read(a), q = await read(b); let bad = 0, max = 0; for (let i = 0; i < p.length; i += 4) { const d = Math.max(Math.abs(p[i] - q[i]), Math.abs(p[i + 1] - q[i + 1]), Math.abs(p[i + 2] - q[i + 2])); if (d > 12) bad++; if (d > max) max = d; } return { bad, max };
}, [a.toString('base64'), b.toString('base64')]);

const failures = []; await mkdir('shots/compare', { recursive: true });
for (const page of pages) {
  if (!keep) await buildPage(page);
  const source = await open(`${server.url}/${page}?still&q=low`), built = await open(`file://${fileURLToPath(new URL('../dist/' + page, import.meta.url))}?still&q=low`), cases = await source.p.evaluate(() => window.__sim.cases.map((c) => c.id));
  for (const id of cases) for (const [t, cam] of MOMENTS) {
    const a = await draw(source, id, t, cam), b = await draw(built, id, t, cam), { bad, max } = await compare(a, b), name = `${id}_${cam}_${t}`, ok = bad <= 12;      // 12 of 256000 pixels
    console.log(`${ok ? 'ok ' : 'BAD'} ${page} ${id} ${cam} t=${t}: ${bad} pixels differ, largest difference ${max}`); if (!ok) { failures.push(name); await writeFile(`shots/compare/${name}_source.png`, a); await writeFile(`shots/compare/${name}_built.png`, b); }
  }
  for (const l of [...source.log, ...built.log]) failures.push(`${page}: ${l}`); await source.p.close(); await built.p.close();
}
await browser.close(); server.close();
assert.deepEqual(failures, [], 'the built page shows something else than the source page (pictures in shots/compare)'); console.log('ok  the built pages show the same pictures as the source pages');
