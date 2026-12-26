// Screenshots of a simulation page with the clock stopped.
//   node tools/shot.mjs --page convergence.html --case andes --out shots/andes --size 1280x720 --q high  name:t:camera[:options] ...
//   options, comma separated: labels, arrows, noage (age colours off), page (whole page instead of the picture), pos=x/y/z, target=x/y/z, clock=seconds, sun=x/y/z (light tests)
//   node tools/shot.mjs --set andes|sliding      the full picture set of a scene (1600x900 and the phone page)
//   node tools/shot.mjs --set tsunami coast_flood ...   only some pictures of a set that has names (see SETS)
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { serve } from './serve.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require('/opt/npm-tools/node_modules/playwright');

const args = process.argv.slice(2), opt = { page: 'convergence.html', out: 'shots/tmp', size: '1280x720', q: 'high' }, jobs = [];
for (let i = 0; i < args.length; i++) if (args[i].startsWith('--')) opt[args[i].slice(2)] = args[++i]; else jobs.push(args[i]);
/** Scenes with a page and a list of pictures of their own. phoneAt = moment and view of the phone picture. */
const SETS = {
  sliding: { page: 'sliding.html', jobs: ['main_t000:0:main', 'main_before_rupture:.619:main', 'main_rupture_start:.626:main', 'main_rupture:.652:main', 'main_after:.70:main', 'main_t100:1:main', 'section_before:.619:section', 'section_rupture:.645:section:arrows', 'section_after:1:section:labels,arrows', 'labels_rupture:.65:main:labels,arrows', 'labels_t100:1:main:labels,arrows', 'close_bent:.619:fault', 'close_broken:.95:fault', 'close_wall:1:wall', 'page:.3:main:page,labels,arrows'] },
  tsunami: { page: 'tsunami.html', phoneAt: [0.456, 'coast'], jobs: ['main_1_before:.02:main', 'main_2_quake:.135:main', 'main_3_spreading:.263:main:arrows', 'main_4_withdrawal:.456:main', 'main_5_flood:.63:main', 'main_6_second:.888:main', 'coast_before:.02:coast', 'coast_quake:.128:coast', 'coast_retreat:.36:coast', 'coast_withdrawal:.456:coast', 'coast_arrival:.52:coast', 'coast_flood:.66:coast', 'coast_second:.888:coast', 'section_quake:.135:section:labels,arrows', 'section_spreading:.263:section:arrows', 'labels:.135:main:labels,arrows', 'page:.456:coast:page,labels'] },
};
if (SETS[opt.set]) { const q = SETS[opt.set]; Object.assign(opt, { page: q.page, out: `shots/${opt.set}`, size: opt.size === '1280x720' ? '1600x900' : opt.size, phone: '1', phoneAt: q.phoneAt }); if (!jobs.length) jobs.push(...q.jobs); else { const all = [...q.jobs]; jobs.splice(0, jobs.length, ...all.filter((j) => jobs.some((n) => j.startsWith(n)))); opt.phone = jobs.length ? '' : '1'; } }
else if (opt.set) {
  opt.case = opt.set; opt.out = `shots/${opt.set}`; opt.size = opt.size === '1280x720' ? '1600x900' : opt.size; opt.phone = '1';
  jobs.push('main_t000:0:main', 'main_t025:.25:main', 'main_t050:.5:main', 'main_t075:.75:main', 'main_t100:1:main', 'section_t050:.5:section', 'section_t100:1:section', 'labels_t100:1:main:labels,arrows');
  if (opt.set === 'opening') { opt.page = 'opening.html'; jobs.push('age_off_t100:1:main:noage', 'close_rift:.5:rift', 'close_rift_age_off:.5:rift:noage'); } else jobs.push('close_range:1:range|islands', { himalaya: 'close_sheets:1:sheets' }[opt.set] || 'close_trench:1:trench');
}
const [W, H] = opt.size.split('x').map(Number);
await mkdir(opt.out, { recursive: true });
const server = await serve();
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
async function open(viewport, extra = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, ...extra }), page = await ctx.newPage(); page.setDefaultTimeout(600000);
  page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !m.text().includes('GPU stall')) console.log('[page]', m.text().slice(0, 3000)); }); page.on('pageerror', (e) => { console.log('[error]', e.message); process.exitCode = 1; browser.close(); });
  await page.goto(`${server.url}/${opt.page}?still&q=${extra.q || opt.q}${opt.case ? `&case=${opt.case}` : ''}`); await page.waitForFunction(() => window.__sim); await page.evaluate(() => window.__sim.ready); return page;
}
try {
  if (jobs.length) {
    const page = await open({ width: W, height: H });
    // the picture alone fills the window, except for shots of the whole page
    const style = await page.addStyleTag({ content: '.stage{position:fixed!important;inset:0;z-index:9;max-height:none!important;aspect-ratio:auto!important;height:100%!important}' });
    for (const job of jobs) {
      const [name, t, cam = 'main', o = ''] = job.split(':'), set = Object.fromEntries(o.split(',').filter(Boolean).map((q) => { const [k, v] = q.split('='); return [k, v ?? true]; }));
      await style.evaluate((s, on) => { s.disabled = on; }, !!set.page);
      const start = Date.now();
      await page.evaluate(({ t, cam, set }) => {
        const s = window.__sim, v3 = (q) => q.split('/').map(Number);
        s.setUI({ labels: !!set.labels, arrows: !!set.arrows, age: !set.noage }); s.state.clock = +(set.clock || 0); s.state.t = t; if (set.sun) { s.engine.u.uSun.value.set(...v3(set.sun)).normalize(); s.engine.t = -1; }
        const r = document.querySelector('.stage').getBoundingClientRect(); s.engine.resize(Math.round(r.width), Math.round(r.height));
        const name = cam.split('|').find((c) => s.engine.scene.cameras[c]); if (!set.pos && !name) throw new Error('this scene has no camera ' + cam); s.setCamera(set.pos ? { pos: v3(set.pos), target: v3(set.target) } : name); const e = s.renderOnce(); if (e) console.error('GL error ' + e);
      }, { t: +t, cam, set });
      await page.evaluate(() => document.fonts.ready); if (set.page) await page.waitForTimeout(400);                         // buttons change colour softly
      await page.screenshot({ path: `${opt.out}/${name}.png`, timeout: 600000 }); console.log(`${opt.out}/${name}.png  ${Date.now() - start} ms`);
    }
  }
  if (opt.phone) {
    const page = await open({ width: 390, height: 844 }, { deviceScaleFactor: 2, isMobile: true, hasTouch: true, q: 'low' });
    await page.evaluate(([t, cam]) => { if (cam) window.__sim.setCamera(cam); window.__sim.setTime(t); }, opt.phoneAt || [1]); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(400);
    await page.addStyleTag({ content: '.stage{position:relative!important}' });                 // a sticky picture is drawn in the wrong place in a picture of the whole page
    await page.screenshot({ path: `${opt.out}/phone.png`, fullPage: true, timeout: 600000 }); console.log(`${opt.out}/phone.png`, await page.evaluate(() => `scrollWidth ${document.documentElement.scrollWidth}`));
  }
} finally { await browser.close(); server.close(); }
