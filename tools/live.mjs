// Runs a page with its clock on and reports errors, progress and frame times: node tools/live.mjs [page] [WxH] [seconds] [query]
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';
const { chromium } = createRequire(import.meta.url)('/opt/npm-tools/node_modules/playwright');
const [page = 'convergence.html', size = '640x700', secs = '20', query = 'q=low'] = process.argv.slice(2), [width, height] = size.split('x').map(Number);
const server = await serve(), browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await browser.newPage({ viewport: { width, height } }); const errors = [];
p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); p.on('pageerror', (e) => errors.push(e.message));
await p.goto(`${server.url}/${page}?${query}`); await p.waitForFunction(() => window.__sim); await p.evaluate(() => window.__sim.ready);
const out = await p.evaluate(async (ms) => {
  const s = window.__sim, e = s.engine, a = s.state.t, n0 = e.renderer.info.render.frame, start = performance.now(); await new Promise((r) => setTimeout(r, ms));
  const frames = e.renderer.info.render.frame - n0, wall = performance.now() - start;
  let t0 = performance.now(); for (let i = 0; i < 100; i++) e.scene.update(i / 100, e.frame); const upd = (performance.now() - t0) / 100;
  t0 = performance.now(); if (!e.world) for (let i = 0; i < 100; i++) e.section.update(i / 100, e.orbit.camera); const sec = (performance.now() - t0) / 100;
  t0 = performance.now(); for (let i = 0; i < 100; i++) e.overlay.update(e.scene, e.texts, i / 100, e.orbit.camera, e.width, e.height, (x, z) => (e.world ? e.world.heightAt(x, z) : e.field.heightAt(e.frame, x, z))); const ov = (performance.now() - t0) / 100;
  return { from: a, to: s.state.t, playing: s.state.playing, renderCalls: frames, wall, pixelRatio: e.pixelRatio, cpuSceneMs: upd, cpuSectionMs: sec, cpuOverlayMs: ov };
}, +secs * 1000);
console.log(out, 'errors:', errors); await browser.close(); server.close();
