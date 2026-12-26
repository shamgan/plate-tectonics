// Films of the simulations: H.264 MP4 with the caption of the current stage in a calm band below the picture.
//   node tools/film.mjs                      every case of every page that exists
//   node tools/film.mjs andes mariana        only these cases (a page name such as tsunami.html also works)
//   --size 1920x1080  --fps 30  --seconds 16  --q high|film (finer relief, 2 to 3 times slower, hardly visible)  --over 1.5 (draws more pixels than the film has: smooth edges, less flicker)  --drift 4 (slow turn of the camera, degrees)  --no-arrows  --labels
//   --only 0,120,479   render just these frames and stop (to look at them or to measure the time); --estimate prints the total for all films
//   --fresh            do not reuse frames of an earlier run
// Frames are kept in film/frames/<case>/ while a film is being made, so an interrupted run goes on where it stopped.
// They are thrown away when the project or the options have changed. Result: film/<case>.mp4 and film/<case>.jpg (last picture).
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { simulationPages } from './build.mjs';
import { filmTime } from './film-time.mjs';
import { serve } from './serve.mjs';
const { chromium } = createRequire(import.meta.url)('/opt/npm-tools/node_modules/playwright');

const ROOT = fileURLToPath(new URL('..', import.meta.url)), FLAGS = ['fresh', 'no-arrows', 'labels', 'estimate'], opt = { size: '1920x1080', fps: '30', q: 'high', over: '1.5', drift: '4' }, asked = [];
for (let i = 2, a = process.argv; i < a.length; i++) if (a[i].startsWith('--')) { const k = a[i].slice(2); opt[k] = FLAGS.includes(k) ? true : a[++i]; } else asked.push(a[i]);
const [W, H] = opt.size.split('x').map(Number), FPS = +opt.fps, SCALE = H / 1080, MAX_BYTES = 25e6;
if (Math.abs(W / H - 16 / 9) > 0.01 || W % 2 || H % 2) throw new Error('--size must be 16:9 with even numbers');

// The page itself is the film: the controls are hidden, the caption, legend, safety text and the note about scale stay, larger.
const STYLE = `
html, body { width: 1920px; height: 1080px; overflow: hidden; }
.stage { position: fixed !important; inset: 0 0 156px 0; width: 1920px !important; height: 924px !important; min-height: 0; max-height: none !important; aspect-ratio: auto !important; }
.panel { position: fixed !important; inset: 924px 0 0 0; height: 156px; padding: 0 56px !important; border: 0 !important; display: grid !important; grid-template-columns: 1fr auto !important; grid-template-rows: auto auto; align-content: center; align-items: center; gap: 8px 48px !important; background: #f3f6f8 !important; }
.panel > * { display: none !important; }
.panel > .say { display: contents !important; } .say > .notice:not([data-on]) { display: none !important; }
.panel > .caption, .say > .caption { display: block !important; grid-area: 1 / 1; font-size: 33px; line-height: 1.25; min-height: 0; }
.panel > .film-title { display: block !important; grid-area: 1 / 2; font-size: 24px; font-weight: 600; color: #4d5b67; text-align: left; }
.panel > .film-note { display: block !important; grid-area: 2 / 1 / 3 / 3; font-size: 20px; line-height: 1.3; color: #4d5b67; margin: 0; }
.say > .notice[data-on] { display: grid !important; grid-area: 2 / 1 / 3 / 3; justify-self: start; } .notice .safety { font-size: 25px !important; }
.panel:has(.notice[data-on]) > .film-note { display: none !important; }
.panel > .agekey { display: inline-flex !important; grid-area: 2 / 2; font-size: 21px !important; } .panel:has(> .agekey) > .film-note { grid-area: 2 / 1; }
.tag { font-size: 21px !important; padding: 4px 12px 5px !important; }
.meter { display: none !important; }`;

const server = await serve(), stampOf = async () => {
  // everything that can change a picture: code, pages, assets, options
  const list = execFileSync('git', ['ls-files', '-s', '--', 'src', 'lib', 'assets/gen', '*.html'], { cwd: ROOT, encoding: 'utf8' }), dirty = execFileSync('git', ['diff', 'HEAD', '--', 'src', 'lib', 'assets/gen', '*.html'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1e9 });
  const { fresh, only, estimate, ...rest } = opt; return createHash('md5').update(list + dirty + STYLE + JSON.stringify(rest) + await readFile(join(ROOT, 'tools/film-time.mjs'), 'utf8')).digest('hex');
};
let browser;
async function openCase(pageName, id) {
  if (browser) await browser.close().catch(() => {});
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await (await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: SCALE })).newPage(); p.setDefaultTimeout(600000);
  p.on('pageerror', (e) => console.log('[error]', e.message));
  await p.goto(`${server.url}/${pageName}?still&q=${opt.q}${id ? `&case=${id}` : ''}`); await p.waitForFunction(() => window.__sim); await p.evaluate(() => window.__sim.ready); if (!id) return p;
  await p.addStyleTag({ content: STYLE });
  await p.evaluate(({ id, arrows, labels, drift, ratio }) => {
    const s = window.__sim, e = s.engine; Object.defineProperty(e, 'pixelRatio', { get: () => ratio, set() {} });
    const panel = document.querySelector('.panel'), one = s.cases.length < 2, add = (cls, text) => { const q = document.createElement('p'); q.className = cls; q.textContent = text; panel.append(q); };
    add('film-title', one ? document.title : s.cases.find((c) => c.id === id).label); add('film-note', document.querySelector('.foot p').textContent);
    s.setUI({ labels, arrows }); const caption = document.querySelector('.caption'), ease = (k) => k * k * (3 - 2 * k), mix = (a, b, k) => a + (b - a) * k;
    // the camera of every stage (scenes may name one, otherwise the main view), blended while a stage begins, plus a very slow turn
    window.__frame = (f) => {
      const box = document.querySelector('.stage').getBoundingClientRect(); e.resize(Math.round(box.width), Math.round(box.height));
      const st = e.scene.stages, pose = (i) => e.orbit.resolve(e.scene.cameras[st[Math.max(i, 0)].view || 'main'], e.scene.block), a = pose(f.stage - 1), b = pose(f.stage), k = ease(Math.min(f.since / 2.2, 1)), g = { yaw: mix(a.yaw, b.yaw, k), pitch: mix(a.pitch, b.pitch, k), dist: mix(a.dist, b.dist, k) * 1.012, target: a.target.lerp(b.target, k) };
      g.yaw += (drift * Math.PI / 180) * (f.share - 0.5); e.orbit.set(g);
      s.state.t = f.t; s.state.clock = f.time - f.t * e.scene.duration;                                       // waves and smoke run with the time of the film
      const err = s.renderOnce(); if (err) throw new Error('GL error ' + err);
      caption.style.opacity = f.stage === 0 ? 1 : Math.min(f.since / 0.35, 1);
    };
  }, { id, arrows: !opt['no-arrows'], labels: !!opt.labels, drift: +opt.drift, ratio: SCALE * +opt.over });
  await p.evaluate(() => document.fonts.ready); return p;
}

async function film(job, stamp) {
  const { page: pageName, id } = job, dir = join(ROOT, 'film/frames', id), file = (i) => join(dir, String(i).padStart(5, '0') + '.jpg');
  const stampFile = join(dir, 'stamp'); if (opt.fresh || !existsSync(stampFile) || (await readFile(stampFile, 'utf8')) !== stamp) { await rm(dir, { recursive: true, force: true }); await mkdir(dir, { recursive: true }); await writeFile(stampFile, stamp); }
  const stages = job.stages, seconds = opt.seconds ? +opt.seconds : Math.min(12 + stages.length, 18), n = Math.round(seconds * FPS), time = filmTime(stages.map((s) => s.t), seconds);
  const want = opt.only ? String(opt.only).split(',').map(Number).filter((i) => i < n) : Array.from({ length: n }, (_, i) => i), todo = want.filter((i) => !existsSync(file(i)));
  console.log(`${id}: ${seconds} s, ${n} frames, ${todo.length} to draw`);
  let p = null, spent = 0, done = 0, fails = 0;
  for (let j = 0; j < todo.length;) {
    const i = todo[j];
    try {
      p ||= await openCase(pageName, id); const start = Date.now();
      await p.evaluate((f) => window.__frame(f), time(i / FPS)); await p.screenshot({ path: file(i) + '.part', type: 'jpeg', quality: 95, timeout: 600000 }); await rename(file(i) + '.part', file(i));
      const ms = Date.now() - start; if (done || todo.length === 1) spent += ms; done++; j++; fails = 0;                  // the first frame also prepares the shaders
      const mean = spent / Math.max(done - (todo.length === 1 ? 0 : 1), 1); if (done % 20 === 0 || opt.only) console.log(`  frame ${i}  ${ms} ms, mean ${Math.round(mean)} ms, ${Math.round((mean * (todo.length - j)) / 60000)} min left`); job.mean = mean;
    } catch (e) { if (++fails > 3) throw e; console.log(`  frame ${i} failed (${e.message.split('\n')[0]}), new browser`); p = null; }
  }
  job.frames = n; if (opt.only) return;
  const out = join(ROOT, `film/${id}.mp4`), size = async (crf, rate) => {
    const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-framerate', String(FPS), '-i', join(dir, '%05d.jpg'), '-vf', 'scale=in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-profile:v', 'high', '-crf', String(crf), '-maxrate', `${rate}k`, '-bufsize', `${rate * 2}k`, '-g', String(FPS * 2), '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-movflags', '+faststart', '-an', out], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error('ffmpeg: ' + r.stderr); return (await stat(out)).size;
  };
  const rate = Math.floor((MAX_BYTES * 8 * 0.92) / seconds / 1000); let crf = 18, bytes = await size(crf, rate); while (bytes > MAX_BYTES && crf < 30) bytes = await size(crf += 2, rate);
  await copyFile(file(n - 1), join(ROOT, `film/${id}.jpg`)); await rm(dir, { recursive: true, force: true });
  console.log(`film/${id}.mp4  ${(bytes / 1e6).toFixed(1)} MB, quality ${crf}, ${job.mean ? `${Math.round(job.mean)} ms per frame` : 'frames were ready'}`);
}

try {
  const jobs = []; for (const pageName of await simulationPages()) {
    const p = await openCase(pageName, null), cases = await p.evaluate(async () => { const s = window.__sim, out = []; for (const c of s.cases) { await s.setCase(c.id); out.push({ id: c.id, stages: s.engine.scene.stages.map((q) => ({ t: q.t })) }); } return out; });
    for (const c of cases) if (!asked.length || asked.includes(c.id) || asked.includes(pageName)) jobs.push({ page: pageName, ...c });
  }
  for (const a of asked) if (!jobs.some((j) => j.id === a || j.page === a)) throw new Error(`There is no case or page "${a}"`);
  const stamp = await stampOf(); for (const j of jobs) await film(j, stamp);
  if (opt.estimate) { const s = jobs.reduce((n, j) => n + (j.mean || 0) * j.frames, 0) / 1000; console.log(`All ${jobs.length} films: ${jobs.reduce((n, j) => n + j.frames, 0)} frames, about ${(s / 3600).toFixed(1)} hours here`); }
} finally { if (browser) await browser.close().catch(() => {}); server.close(); }
