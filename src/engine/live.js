// Everything that only scenes with `live` need: moving sea, town, shore. The engine creates one Live when such a scene is set.
import { makeRelief } from './assets.js';
import { LiveSea } from './livesea.js';
import { Props } from './props.js';
import { SHORE, makePaint } from './shore.js';
import { Guides } from './guides.js';
import { Puffs } from './puffs.js';

export class Live {
  constructor(engine) {
    this.engine = engine; const { renderer, u, tier, scene3 } = engine;
    this.sea = new LiveSea(renderer, u, tier); this.props = new Props(renderer, u, tier); this.guides = new Guides(u); this.puffs = new Puffs(u); scene3.add(this.props.group, this.sea.group, this.guides.group, this.puffs.group);
  }
  setScene(scene) {
    this.sea.setScene(scene); this.props.setScene(scene); this.guides.setScene(scene.live); this.puffs.setScene(scene.live);
    this.engine.terrain.setShore(SHORE, { uTide: this.engine.u.uTide, uTideLook: this.engine.u.uTideLook, uFlowRate: this.engine.u.uFlowRate, uTownShadow: this.engine.u.uTownShadow, uTownSun: this.engine.u.uTownSun, uTownTexel: this.engine.u.uTownTexel, ...makePaint(scene.live, scene.block.D) });
  }
  update(scene, t, camera) {
    const at = scene.live.frameAt(t), e = 0.004; this.sea.update(at, (scene.seaTime(Math.min(t + e, 1)) - scene.seaTime(Math.max(t - e, 0))) / (2 * e * scene.duration));
    this.sea.cull(camera); const since = scene.live.shaking ? scene.live.shaking(t) : -1; this.props.update(at, camera, since); this.puffs.update(since); this.guides.update(t, this.engine.pw, this.engine.ph);
  }
  /** A relief map that the scene computes itself: own = {W, H, height(i, j) 0..1, flow(i, j), cavity(i, j)}. */
  static async relief(own, tier) {
    const { W, H } = own, q = new Uint16Array(W * H), aux = new Uint8Array(W * H * 4); let last = performance.now();
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) { const k = j * W + i; q[k] = Math.round(Math.min(Math.max(own.height(i, j), 0), 1) * 65535); aux[k * 4] = own.flow(i, j) * 255; aux[k * 4 + 1] = own.cavity(i, j) * 255; aux[k * 4 + 3] = 255; }
      if (performance.now() - last > 14) { await new Promise((r) => setTimeout(r, 0)); last = performance.now(); }                        // the page stays responsive
    }
    return Object.assign(makeRelief(q, W, H, aux, W, H, Math.max(tier.relief, H)), { meta: { periodicX: false } });
  }
}
