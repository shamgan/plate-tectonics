// The page around the picture: builds the controls, runs the clock, connects the learner to the engine.
import { shared } from '../texts.js';
import { Engine } from '../engine/engine.js';
import { LADDER, pickTier } from '../engine/quality.js';
import { Pacer } from './pacer.js';
import { assetURL } from '../engine/assets.js';
import { makeRng } from '../kin/util.js';

const el = (tag, attrs = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) if (k.startsWith('aria-') && v != null) e.setAttribute(k, String(v)); else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v); e.append(...kids); return e; };
const icon = (d) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); const p = document.createElementNS(s.namespaceURI, 'path'); p.setAttribute('d', d); s.append(p); return s; };
const PLAY = 'M7 4.5v15l13-7.5z', PAUSE = 'M6 4.5h4.5v15H6zM13.5 4.5H18v15h-4.5z', AGAIN = 'M12 5V1.5L6.5 7 12 12.5V9a5 5 0 1 1-5 5H4a8 8 0 1 0 8-9z';

/**
 * page = {
 *   texts,                    // the page's part of texts.js: title, question, note?, noteBefore? (shown until a stage without `note: 'noteBefore'`)
 *   cases: [{ id, label, create, texts }],   // create = createScene of a scene module, or null when the case is not built yet
 *   still,                    // path of a picture to show when WebGL2 is missing
 *   extra: (shell) => {},     // optional: more controls for one page
 *   views: [{ name, label }], // optional: more views than the two that every page has (names from scene.cameras)
 *   onStage: (stage, index) => {},   // optional: called when another stage of the time line begins
 *   onTime: (t) => {},        // optional: called whenever the time line has moved
 *   cases[].early: (quality) => {},  // optional: starts work that can go on beside the loading of the pictures
 * }
 */
export function startPage(page) {
  const query = new URLSearchParams(location.search), still = query.has('still'), calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wide = matchMedia('(min-width: 761px)').matches, T = page.texts, S = shared;
  const state = { t: 0, playing: false, speed: 1, labels: wide, arrows: true, caseId: null, dirty: true, clock: 0 };
  document.title = T.title;

  // ---- build the page ------------------------------------------------------------------------------------------------
  const canvas = el('canvas', { tabindex: 0, role: 'img', 'aria-label': `${T.title}. ${S.hint}` }), overlay = el('div'), bar = el('i');
  const skeleton = el('div', { class: 'skeleton', role: 'status' }, el('div', { class: 'block' }), el('div', { class: 'bar' }, bar), el('div', {}, S.loading));
  const stage = el('div', { class: 'stage' }, canvas, overlay, skeleton), meter = el('output', { class: 'meter', hidden: true });
  if (/\bfps\b/.test(location.hash)) { meter.hidden = false; stage.append(meter); }                       // read-out for tests: add #fps to the address
  const caption = el('p', { class: 'caption', 'aria-live': 'polite' }), slider = el('input', { type: 'range', min: 0, max: 1000, value: 0, step: 1, 'aria-label': S.timeline });
  const playText = el('span', {}, S.play), playIcon = icon(PLAY), play = el('button', { class: 'btn play', type: 'button' }, playIcon, playText);
  const again = el('button', { class: 'btn', type: 'button' }, icon(AGAIN), S.restart), chips = el('div', { class: 'stages' });
  const toggle = (label, on, fn) => { const b = el('button', { class: 'btn', type: 'button', 'aria-pressed': on }, label); b.onclick = () => { const v = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', v); fn(v); invalidate(); }; return b; };
  const bLabels = toggle(S.labels, state.labels, (v) => { state.labels = v; }), bArrows = toggle(S.arrows, state.arrows, (v) => { state.arrows = v; });
  const speeds = [0.5, 1, 2].map((v) => { const b = el('button', { class: 'btn', type: 'button', 'aria-pressed': v === 1, 'aria-label': `${S.speed} ${v}` }, `${v}×`); b.onclick = () => { state.speed = v; speeds.forEach((q) => q.setAttribute('aria-pressed', q === b)); }; return b; });
  let viewNow = 'main', guided = true;                                        // guided: stages with a `view` of their own may turn the camera, until the learner takes it
  const view = (name, label) => { const b = el('button', { class: 'btn', type: 'button', 'aria-pressed': name === 'main' }, label); b.onclick = () => { guided = false; showView(name); }; b.dataset.view = name; return b; };
  const views = [view('main', S.viewMain), view('section', S.viewSection), ...(page.views || []).map((v) => view(v.name, v.label))], reset = el('button', { class: 'btn', type: 'button' }, S.reset);
  const showView = (name, gently = false) => { viewNow = name; views.forEach((q) => q.setAttribute('aria-pressed', q.dataset.view === name)); engine.setView(name, calm, gently); invalidate(); };
  const guide = () => { const v = scene.stages[stageNow].view || 'main'; if (!still && guided && !engine.orbit.touched && v !== viewNow && scene.stages.some((q) => q.view)) showView(v, true); };
  reset.onclick = () => { showView(viewNow); if (scene.stages.some((q) => q.view)) { guided = true; guide(); } };
  const speed = el('div', { class: 'speed', role: 'group', 'aria-label': S.speed }, el('span', {}, S.speed), ...speeds);
  const tools = el('div', { class: 'tools' }, bLabels, bArrows, el('div', { class: 'views', role: 'group', 'aria-label': S.views }, ...views), reset);
  const cases = el('div', { class: 'cases', role: 'group', 'aria-label': T.question });
  const caseButtons = new Map(); for (const c of page.cases) if (page.cases.length > 1) { const b = el('button', { class: 'btn', type: 'button', disabled: !c.create, 'aria-pressed': false }, c.label); b.onclick = () => chooseCase(c.id, b); caseButtons.set(c.id, b); cases.append(b); }
  const note = el('p', {}, T.noteBefore || T.note || S.note);
  // ?home: the learner came from the start page, so there is a way back. A page that is embedded alone has none.
  const back = query.has('home') ? el('a', { class: 'back', href: 'index.html' + (/\bfps\b/.test(location.hash) ? '#fps' : '') }, S.allSims) : '';
  const panel = el('main', { class: 'panel' },
    el('div', { class: 'head' }, back, el('h1', {}, T.title), el('p', { class: 'question' }, T.question), page.cases.length > 1 ? cases : ''),
    caption, el('p', { class: 'hint' }, S.hint), el('div', { class: 'row run' }, play, again, el('div', { class: 'time' }, slider), speed), el('div', { class: 'row' }, chips, tools),
    el('div', { class: 'foot' }, note, el('p', {}, S.credit), el('details', { class: 'credits' }, el('summary', {}, S.credits), el('p', {}, S.creditsText))));
  document.body.append(stage, panel);

  // ---- behaviour -----------------------------------------------------------------------------------------------------
  let engine, scene, caseTexts, stageButtons = [], stageNow = -1, raf = 0, last = 0, idle = 0, pacer;
  const times = new Float32Array(90); let timeN = 0;
  /** Mean time between the last 90 frames and what is drawn in them. */
  function stats() {
    const n = Math.min(timeN, times.length); let sum = 0, worst = 0; for (let i = 0; i < n; i++) { sum += times[i]; worst = Math.max(worst, times[i]); }
    const ms = n ? sum / n : 0; return { frameMs: +ms.toFixed(2), fps: ms ? +(1000 / ms).toFixed(1) : 0, worstMs: +worst.toFixed(1), frames: timeN, width: engine.pw, height: engine.ph, pixelRatio: +engine.pixelRatio.toFixed(2), tier: engine.tierName, step: engine.ladder, steps: LADDER.length - 1, playing: state.playing, t: +state.t.toFixed(3), gpu: engine.gpu };
  }
  function showMeter() { const q = stats(); meter.textContent = `${q.fps} fps  ${q.frameMs} ms  ${q.width}x${q.height}  ${q.tier} ${q.step}/${q.steps}`; }
  const duration = () => scene.duration;
  const invalidate = () => { state.dirty = true; schedule(); };
  const schedule = () => { if (!still && !raf && !document.hidden && scene) raf = requestAnimationFrame(tick); };
  function setPlaying(on) {
    if (on && state.t >= 1) state.t = 0;
    state.playing = on; playText.textContent = on ? S.pause : S.play; playIcon.firstChild.setAttribute('d', on ? PAUSE : PLAY); last = 0; schedule();
  }
  function syncUI() {
    const v = Math.round(state.t * 1000); if (+slider.value !== v) slider.value = v;
    if (page.onTime) page.onTime(state.t);
    let k = 0; scene.stages.forEach((s, i) => { if (state.t >= s.t - 1e-6) k = i; });
    if (k !== stageNow) {
      stageNow = k; stageButtons.forEach((b, i) => (i === k ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current')));
      const s = caseTexts.stages[scene.stages[k].key]; caption.replaceChildren(el('b', {}, s.title), ': ' + s.text); engine.overlay.focus = scene.stages[k].focus || null; note.textContent = T[scene.stages[k].note] || T.note || S.note; slider.setAttribute('aria-valuetext', s.title);
      if (page.onStage) page.onStage(scene.stages[k], k); guide();
    }
  }
  function draw() {
    engine.pixelRatio = still ? Math.min(window.devicePixelRatio || 1, 3) : engine.pixelRatio;
    const r = stage.getBoundingClientRect(); engine.resize(Math.round(r.width), Math.round(r.height));
    engine.overlay.showLabels = state.labels; engine.overlay.showArrows = state.arrows; syncUI();
    engine.render(state.t, state.t * duration() + state.clock); state.dirty = false;
  }
  function tick(now) {
    raf = 0; if (last && now - last < 1000) { times[timeN++ % times.length] = now - last; if (!meter.hidden && timeN % 20 === 0) showMeter(); } const dt = last ? Math.min((now - last) / 1000, 0.1) : 0; if (last) adapt(now - last); last = now;
    if (state.playing) { state.t = Math.min(state.t + (dt * state.speed) / duration(), 1); if (state.t >= 1) setPlaying(false); }
    else if (!calm) state.clock += dt;                                       // the sea and the smoke keep moving while the rock waits
    const flying = engine.orbit.update(dt);
    idle = state.playing || flying || state.dirty ? 0 : idle + 1;               // half the frame rate while only the waves move
    if (idle % 2 === 0) draw();
    if (state.playing || flying || !calm) schedule(); else last = 0;
  }
  /** Keeps the motion fluent: less detail when frames take too long, more again when there is time to spare. */
  function adapt(ms) { if (state.playing) { const step = pacer.frame(ms); if (step !== engine.ladder) engine.setLadder(step); } }
  function setTime(t) { state.t = Math.min(Math.max(+t || 0, 0), 1); syncUI(); invalidate(); }
  const built = new Map(); let wanted = null;
  async function setCase(id, onProgress) {
    const c = page.cases.find((q) => q.id === id && q.create); if (!c) return false;
    wanted = id; if (!built.has(id)) built.set(id, c.create({ rng: makeRng(7), quality: engine.tierName, texts: c.texts }));
    const next = built.get(id), share = next.prepare ? 0.35 : 1, tell = onProgress || (() => {}); await engine.loadRelief(next, (k) => tell(k * share)); if (wanted !== id) return false;                       // another case was chosen meanwhile
    if (next.prepare) { await next.prepare((k) => tell(share + (1 - share) * k)); if (wanted !== id) return false; }                              // a scene may have to compute something first
    scene = next; caseTexts = c.texts; state.caseId = id; stageNow = -1;                                                 // only now: a draw (resize, tab change) must never meet a scene that is not ready
    engine.setScene(scene, c.texts.labels); caseButtons.forEach((b, k) => b.setAttribute('aria-pressed', k === id));
    // a stage button goes to the moment at which its caption can be answered (show), not to the moment the stage begins (t); play = the clock starts there
    stageButtons = scene.stages.map((s, i) => { const b = el('button', { class: 'btn', type: 'button' }, `${i + 1}. ${c.texts.stages[s.key].title}`); b.onclick = () => { setPlaying(false); setTime(s.show ?? s.t + 0.002); if (s.play && !calm) setPlaying(true); }; return b; }); chips.replaceChildren(...stageButtons);
    invalidate(); return true;
  }
  /** The learner presses a case button: it shows that something is happening, and says so when the files of the case do not load. */
  async function chooseCase(id, button) {
    if (id === state.caseId && wanted === id) return; button.setAttribute('aria-busy', 'true');
    try { await setCase(id); await new Promise((r) => (still ? r() : requestAnimationFrame(() => requestAnimationFrame(r)))); }
    catch (e) { console.error(e); if (wanted === id) { wanted = state.caseId; stageNow = -1; caption.replaceChildren(S.loadError); } }           // the case before it stays in the picture
    finally { button.removeAttribute('aria-busy'); }
  }
  play.onclick = () => setPlaying(!state.playing); again.onclick = () => { if (!engine.orbit.touched) guided = true; setTime(0); setPlaying(true); };
  slider.onkeydown = (e) => { const d = { ArrowLeft: 10, ArrowDown: -10, ArrowRight: -10, ArrowUp: 10, PageUp: 50, PageDown: -50 }[e.key]; if (d) { e.preventDefault(); setPlaying(false); setTime((+slider.value + d) / 1000); } };      // the time line runs from right to left
  slider.oninput = () => { setPlaying(false); setTime(slider.value / 1000); };
  document.addEventListener('visibilitychange', () => { last = 0; if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else schedule(); });
  new ResizeObserver(() => invalidate()).observe(stage);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); cancelAnimationFrame(raf); }); canvas.addEventListener('webglcontextrestored', () => location.reload());

  const sim = { state, stats, cases: page.cases.filter((c) => c.create).map((c) => ({ id: c.id, label: c.label })), renderOnce() { state.dirty = true; draw(); return engine.renderer.getContext().getError(); }, setTime(t) { setTime(t); if (still) draw(); }, setCase, setUI(o) { for (const [k, b] of [['labels', bLabels], ['arrows', bArrows]]) if (k in o) { state[k] = !!o[k]; b.setAttribute('aria-pressed', !!o[k]); } if (page.onUI) page.onUI(o, sim); invalidate(); }, setCamera(v) { if (views.some((b) => b.dataset.view === v)) { viewNow = v; views.forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === v)); } engine.setView(v, true); invalidate(); }, get engine() { return engine; } };
  sim.ready = (async () => {
    try {
      engine = new Engine(canvas, overlay, pickTier()); const first = page.cases.find((c) => c.create && c.id === query.get('case')) || page.cases.find((c) => c.create); if (first.early) first.early(engine.tierName);
      const show = (k) => { bar.style.width = `${Math.round(k * 100)}%`; };
      await engine.load(show); engine.ladder = 0; pacer = new Pacer({ steps: LADDER.length, goal: engine.tierName === 'low' ? 40 : 25 });
      await setCase(first.id, (k) => show(0.6 + 0.4 * k));
      engine.orbit.attach(canvas, invalidate); if (page.extra) page.extra({ sim, tools, panel, stage, el, toggle, invalidate, state });
      draw(); await new Promise((r) => (still ? r() : requestAnimationFrame(r))); skeleton.hidden = true;
    } catch (e) {
      console.error(e); skeleton.hidden = true; const f = el('div', { class: 'fallback', role: 'alert' }, el('p', {}, engine ? S.loadError : S.noWebgl)); if (page.still) f.style.backgroundImage = `url("${assetURL(page.still)}")`; stage.append(f); throw e;
    }
  })();
  window.__sim = sim; return sim;
}
