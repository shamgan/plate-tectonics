// The engine: takes the arrays a scene fills and draws them. It knows heights, light, rock photos, water and smoke, but no geology.
import * as THREE from '../../lib/three.module.js';
import { target } from './pass.js';
import { LADDER, TIERS } from './quality.js';
import { MATERIALS, reliefFiles } from './materials.js';
import { loadMaterials, loadRelief, makeNoiseTexture, makeSmokeTexture } from './assets.js';
import { Live } from './live.js';
import { makeFrame } from './frame.js';
import { HeightField } from './heightfield.js';
import { Terrain } from './terrain.js';
import { Section } from './section.js';
import { Water } from './water.js';
import { Backdrop } from './backdrop.js';
import { MeltMap } from './melt.js';
import { Plumes } from './plumes.js';
import { Marks } from './marks.js';
import { Post } from './post.js';
import { OrbitCamera } from './camera.js';
import { NARROW, Overlay } from './overlay.js';
import { ridgeUniforms, setRidge, Stones } from './ridge.js';

const vec3 = (x, y, z) => ({ value: new THREE.Vector3(x, y, z) });

export class Engine {
  constructor(canvas, overlayRoot, tierName) {
    this.canvas = canvas; this.tierName = tierName; this.tier = TIERS[tierName];
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, powerPreference: 'high-performance' });
    const gl = this.renderer.getContext();
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('no float targets');
    const info = gl.getExtension('WEBGL_debug_renderer_info'); this.gpu = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    this.renderer.autoClear = false; this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; this.renderer.setPixelRatio(1);
    this.u = {
      uBlock: { value: new THREE.Vector4() }, uSun: vec3(-0.36, 0.46, 0.66), uKey: vec3(-0.70, 0.46, 0.50), uSunCol: vec3(3.05, 2.72, 2.24), uSkyCol: vec3(0.52, 0.66, 0.90), uGroundCol: vec3(0.34, 0.30, 0.26),
      uTime: { value: 0 }, uRun: { value: 0 }, uNoise: { value: makeNoiseTexture() }, uProfile: { value: null }, uStrike: { value: new THREE.Vector4() }, uCurve: { value: 0 }, uReef: { value: 0 }, uMurk: { value: 1 }, uBuilt: { value: 0 }, uQuakeReach: { value: 0.62 },
      uHeight: { value: null }, uAux: { value: null }, uLight: { value: null }, uMesh: { value: new THREE.Vector2(1, 1) }, uWater: { value: 0 }, uHaze: { value: new THREE.Vector4(10, 0.03, 1, 0.1) },
      uMelt: { value: null }, uMeltBox: { value: new THREE.Vector4(99, 0, 1, 1) }, uQuake: { value: Array.from({ length: 6 }, () => new THREE.Vector4()) },
      uAlb: { value: null }, uNrm: { value: null }, uMean: { value: MATERIALS.map(() => new THREE.Vector3(0.2, 0.2, 0.2)) },
    };
    Object.assign(this.u, ridgeUniforms(), { uSea: { value: new THREE.Vector4(1, 1, 0, -1) } });      // uSea: see scene.sea
    this.u.uSun.value.normalize(); this.u.uKey.value.normalize();
    this.orbit = new OrbitCamera(); this.overlay = overlayRoot ? new Overlay(overlayRoot) : null;
    this.scene3 = new THREE.Scene(); this.scene3.matrixWorldAutoUpdate = false;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, this.tier.dprMax); this.width = this.height = 0; this.t = -1; this.waveTime = 0; this.views = 'main'; this.cache = new Map();
  }
  /** Step 0 = everything; higher steps save time (see LADDER). */
  setLadder(n) {
    const T = this.tier, L = LADDER[n], full = Math.min(window.devicePixelRatio || 1, T.dprMax), was = LADDER[this.ladder ?? 0]; this.ladder = n;
    // on sharp screens the extra pixels go first
    this.pixelRatio = n === 0 ? full : Math.max(Math.min(full, 1.25) * L.ratio, 0.5); const k = (v, least) => Math.max(Math.round(v * L.steps), least);
    this.field.steps.uSunSteps.value = k(T.sunSteps, 12); this.field.steps.uAoDirs.value = k(T.aoDirs, 4); this.water.u.uSteps.value = k(T.waterSteps, 7); this.plumes.u.uSteps.value = k(T.plumeSteps, 12);
    if (this.world) { this.world.setLadder(L); return; }
    if (L.half !== was.half) { this.field.setSize(L.half ? T.height / 2 : T.height); this.terrain.setMesh(L.half ? T.mesh / 2 : T.mesh); this.t = -1; }
  }
  async load(onProgress = () => {}) {
    this.relief = {};
    const m = await loadMaterials(MATERIALS, this.tier.material, this.tier.anisotropy, (k) => onProgress(k * 0.6));
    this.u.uAlb.value = m.albedo; this.u.uNrm.value = m.normal; m.means.forEach((q, i) => this.u.uMean.value[i].copy(q));
    this.field = new HeightField(this.renderer, this.u, this.tier);
    this.terrain = new Terrain(this.u, this.tier); this.section = new Section(this.u); this.water = new Water(this.u, this.tier); this.backdrop = new Backdrop(this.u);
    this.melt = new MeltMap(this.renderer, this.u, this.tier.melt); this.plumes = new Plumes(this.u, makeSmokeTexture(), this.tier); this.post = new Post(); this.marks = new Marks(this.u);
    this.stones = new Stones(this.u); this.water.u.uWhere = this.terrain.u.uWhere;
    this.scene3.add(this.terrain.mesh, this.stones.group, this.section.group, this.water.group, this.marks.group, this.plumes.group);
  }
  /** Loads the relief maps a scene names. Call it before setScene. */
  async loadRelief(scene, onProgress = () => {}) {
    const names = [...new Set(Object.values(scene.relief).map((r) => r.map))].filter((n) => !this.relief[n]); let done = 0;
    for (const n of names) { const own = scene.ownRelief && scene.ownRelief[n]; this.relief[n] = own ? await Live.relief(own, this.tier) : await loadRelief(reliefFiles(n), this.tier.relief); onProgress(++done / names.length); }
  }
  setScene(scene, texts) {
    this.scene = scene; this.texts = texts; this.frame = makeFrame(scene); const b = scene.block;
    if (this.world) { this.world.dispose(); this.world = null; }
    if (scene.world) {                                                      // a scene with its own way of drawing (src/engine/fault/world.js); camera, labels and finishing stay the same
      this.world = scene.world(this, scene); if (this.rt) this.world.resize(this.pw, this.ph); if (this.overlay) this.overlay.clear(); this.t = -1; this.setView('main', true); return;
    }
    this.u.uBlock.value.set(b.xMin, b.xMax, b.D, b.yBottom); this.u.uWater.value = scene.water ? 0 : -99;
    this.u.uSun.value.set(...(scene.sun || [-0.36, 0.46, 0.66])).normalize(); this.u.uSkyCol.value.set(...(scene.sky || [0.52, 0.66, 0.90]));
    const sea = scene.sea; if (sea) this.u.uSea.value.set(sea.front, sea.back, sea.from, sea.to); else this.u.uSea.value.set(1, 1, 0, -1);
    if (scene.ridge) setRidge(this.u, scene); this.terrain.setScene(scene); this.stones.setScene(scene);
    this.terrain.u.uSnow.value = scene.snowLine ?? 0.5; this.terrain.u.uLand.value.set(scene.land?.lakes ?? 0, scene.land?.rivers ?? 0); this.terrain.u.uLush.value = scene.lush ?? 0; this.u.uMurk.value = scene.murk ?? 1; this.u.uQuakeReach.value = scene.quakeReach ?? 0.62; this.u.uBuilt.value = scene.relief.B && scene.relief.B.volcanic !== false && scene.spec.plumes ? scene.relief.B.amp : 0; this.field.setScene(scene, this.relief); this.section.setScene(scene, this.frame); this.water.setScene(scene.live ? { water: false } : scene); this.plumes.setScene(scene); this.marks.setScene(scene);
    if (scene.live) (this.live ??= new Live(this)).setScene(scene);                                        // moving sea and town, see live.js
    if (this.overlay) this.overlay.clear(); this.t = -1; this.setView('main', true);
  }
  resize(w, h) {
    const W = Math.max(1, Math.round(w * this.pixelRatio)), H = Math.max(1, Math.round(h * this.pixelRatio)); if (W === this.pw && H === this.ph) return;
    const aspectChanged = Math.abs(w / h - this.orbit.camera.aspect) > 0.01; this.width = w; this.height = h; this.pw = W; this.ph = H;
    this.renderer.setSize(W, H, false);
    if (this.rt) this.rt.dispose();
    this.rt = target(W, H, { samples: this.tier.samples, depthBuffer: true, minFilter: THREE.LinearFilter }); this.post.resize(W, H); (this.world || this.terrain).resize(W, H);
    this.orbit.camera.aspect = w / h; this.orbit.camera.updateProjectionMatrix(); if (aspectChanged && this.scene && this.viewName && !this.orbit.touched) this.setView(this.viewName, true); else this.orbit.version++;
  }
  setView(view, now = false, gently = false) {
    this.viewName = typeof view === 'string' ? view : null; const v = typeof view === 'string' ? this.scene.cameras[view] : view; if (!v) return;
    const g = this.orbit.resolve(v, v.block || this.scene.block); if (now) this.orbit.set(g); else this.orbit.flyTo(g, gently);
  }
  /** Size of one pixel on the cut face, in world units, at the middle of the picture. */
  pixelSize() { return (2 * this.orbit.dist * Math.tan((this.orbit.camera.fov * Math.PI) / 360)) / this.ph; }
  /** t = position on the time line 0..1; waveTime = seconds for waves and smoke. */
  render(t, waveTime) {
    const s = this.scene, f = this.frame, cam = this.orbit.camera, r = this.renderer;
    this.u.uTime.value = waveTime; const moved = t !== this.t, first = this.t === -1;
    if (this.world) {
      if (moved) { this.t = t; s.update(t, f); } cam.updateMatrixWorld(); this.world.render(t, cam, this.orbit.dist); this.post.render(r, this.rt, null);
      if (this.overlay) this.overlay.update(s, this.texts, t, cam, this.width, this.height, (x, z) => this.world.heightAt(x, z), this.orbit.version); return;
    }
    if (moved) {
      this.t = t; s.update(t, f); this.u.uRun.value = t; if (s.ridge) this.u.uRidge.value.y = s.ridge.rate * t;
      for (let i = 0; i < 6; i++) { const q = f.quakes[i], u = this.u.uQuake.value[i]; if (q && q.size > 0) u.set(q.x, q.y, q.age, q.size); else u.set(0, 0, 0, 0); }
      if (!f.same || first) { this.field.render(f); this.section.update(t, cam); this.melt.render(f, this.pixelSize()); } else this.section.cull(cam);        // frame.same: the scene says that only water moved
    } else { this.section.cull(cam); if (this.melt.tooThin(this.pixelSize())) this.melt.render(f, this.pixelSize()); }
    if (s.spec.stones) this.stones.update(f, this.field, cam, this.height, !!this.overlay && this.width < NARROW);
    this.marks.update(f, this.ph, this.pixelRatio); this.water.update(f, cam); this.plumes.update(f, this.field, cam);
    this.u.uHaze.value.x = Math.max(this.orbit.dist - 3.0, 0.5);
    cam.updateMatrixWorld();
    if (this.live) this.live.update(s, t, cam);
    this.terrain.prepare(r, cam);
    r.setRenderTarget(this.rt); r.clear(true, true, false);
    this.backdrop.render(r, this.rt, cam); r.setRenderTarget(this.rt); r.render(this.scene3, cam);
    this.post.render(r, this.rt, null);
    if (this.overlay) this.overlay.update(s, this.texts, t, cam, this.width, this.height, (x, z) => this.field.heightAt(f, x, z), this.orbit.version);
  }
}
