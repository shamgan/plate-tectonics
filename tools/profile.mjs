// Cost of every pass of one frame (software rendering here, so only the proportions matter): node tools/profile.mjs [tier] [WxH] [t]
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';
const { chromium } = createRequire(import.meta.url)('/opt/npm-tools/node_modules/playwright');
const [tier = 'low', size = '585x440', t = '1'] = process.argv.slice(2), [width, height] = size.split('x').map(Number);
const server = await serve(), browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await browser.newPage({ viewport: { width, height } }); p.setDefaultTimeout(600000); p.on('pageerror', (e) => console.log(e.message));
await p.goto(`${server.url}/convergence.html?still&q=${tier}`); await p.waitForFunction(() => window.__sim); await p.evaluate(() => window.__sim.ready);
await p.addStyleTag({ content: '.stage{position:fixed!important;inset:0;aspect-ratio:auto!important;height:100%!important;max-height:none!important}' });
const out = await p.evaluate((t) => {
  const s = window.__sim, e = s.engine, r = e.renderer, gl = r.getContext(), px = new Uint8Array(4), res = {};
  e.resize(innerWidth, innerHeight); s.setCamera('main'); s.state.t = t; s.renderOnce();
  const sync = (rt) => { r.setRenderTarget(rt); if (rt) { const b = rt.texture.type === 1016 ? new Uint16Array(4) : px; r.readRenderTargetPixels(rt, 0, 0, 1, 1, b); } else gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
  const time = (name, fn, rt) => { sync(rt); const a = performance.now(); fn(); sync(rt); fn(); sync(rt); res[name] = Math.round((performance.now() - a) / 2); };
  time('height map', () => e.field.heightPass.render(r, e.field.rt), e.field.rt); time('sun and occlusion', () => e.field.lightPass.render(r, e.field.light), e.field.light); time('melt map', () => e.melt.render(e.frame), e.melt.rt);
  const only = (g) => { for (const o of [e.terrain.mesh, e.section.group, e.water.group, e.plumes.group]) o.visible = o === g; r.setRenderTarget(e.rt); r.clear(true, true, false); r.render(e.scene3, e.orbit.camera); };
  time('empty', () => only(null), e.rt); time('backdrop', () => e.backdrop.render(r, e.rt, e.orbit.camera), e.rt); time('ground, shading', () => e.terrain.prepare(r, e.orbit.camera), e.terrain.shaded); time('ground, drawing', () => only(e.terrain.mesh), e.rt); time('cut', () => only(e.section.group), e.rt); time('water', () => only(e.water.group), e.rt); time('smoke', () => only(e.plumes.group), e.rt);
  for (const o of [e.terrain.mesh, e.section.group, e.water.group, e.plumes.group]) o.visible = true;
  time('finish', () => e.post.render(r, e.rt, null), null); e.t = -1; time('whole frame', () => { e.t = -1; e.render(t, 26); }, null); return res;
}, +t);
console.log(tier, size, out); await browser.close(); server.close();
