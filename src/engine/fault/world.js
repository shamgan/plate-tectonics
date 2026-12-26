// Draws a scene of the kind "one block cut by a strike-slip fault". It takes the place of the height map, ground, section and water of the
// general engine (see Engine.setScene: scene.world), and shares its photos, noise, camera, labels and finishing.
//   scene.slip      the kinematic model (src/kin/strikeslip.js)
//   scene.land      what stands where: bake(relief, nx, nz), light(ground, sun), heightAt(ground, x, z), plants(ground, quality), loose(ground), road
import * as THREE from '../../../lib/three.module.js';
import { ScreenPass } from '../pass.js';
import { slipUniforms, SLIP_GLSL } from '../../kin/strikeslip.js';
import { FaultGround } from './ground.js';
import { FaultCut } from './cut.js';
import { Props } from './props.js';
import { Dust } from './dust.js';

// quiet studio as in src/engine/backdrop.js; the shadow on the table follows the two halves of the block
const BACK = SLIP_GLSL + /* glsl */`
uniform mat4 uInvView; uniform vec4 uProj; uniform vec3 cameraPosition; in vec2 vUV; out vec4 outColor;
float erfA(float x) { float s = sign(x), a = abs(x); x = 1.0 + (0.278393 + (0.230389 + 0.078108 * (a * a)) * a) * a; x *= x; return s - s / (x * x); }
float slab(float p, float a, float b, float s) { return 0.5 * (erfA((b - p) / s) - erfA((a - p) / s)); }
void main() {
  vec3 d = normalize((uInvView * vec4((vUV.x * 2.0 - 1.0 + uProj.z) * uProj.x, (vUV.y * 2.0 - 1.0 + uProj.w) * uProj.y, -1.0, 0.0)).xyz); float g = texture(uNoise, vUV * vec2(0.35, 0.22) + 0.1).r;
  vec3 c = mix(vec3(1.44, 1.41, 1.36), vec3(0.42, 0.68, 1.06), smoothstep(-0.12, 0.62, d.y * 0.45 + (vUV.y - 0.45) * 0.80)) + (g - 0.5) * 0.04;
  if (d.y < -0.002) {
    vec3 p = cameraPosition + d * ((uBlock.w - cameraPosition.y) / d.y); float sh = 0.0, contact = 0.0;
    for (int k = 0; k < 2; k++) {
      float side = k == 0 ? -1.0 : 1.0, a = k == 0 ? uBlock.x : 0.0, b = k == 0 ? 0.0 : uBlock.y, z = slipOf(side, vec3(side * 2.0, uBlock.w, -uBlock.z * 0.5));
      for (int i = 0; i < 4; i++) { float h = 0.12 + float(i) * 0.56; vec2 o = -uSun.xz / uSun.y * h * 0.55; float s = 0.10 + h * 0.55; sh += slab(p.x, a + o.x, b + o.x, s) * slab(p.z, z - uBlock.z + o.y, z + o.y, s) * (i == 0 ? 0.34 : 0.19); }
      contact += slab(p.x, a, b, 0.12) * slab(p.z, z - uBlock.z, z, 0.12);
    }
    vec3 ground = vec3(1.42, 1.38, 1.31) * mix(vec3(1.0), vec3(0.34, 0.37, 0.43), saturate(sh)) * (1.0 - 0.35 * contact);
    c = mix(ground, c, max(smoothstep(0.42, 0.04, -d.y), smoothstep(0.45, 1.0, vUV.y)) * (1.0 - 0.5 * saturate(sh)));
  }
  outColor = vec4(c, 1.0);
}`;

const v3 = (a) => ({ value: new THREE.Vector3(...a) }), v4 = () => ({ value: new THREE.Vector4() });

export class FaultWorld {
  constructor(engine, scene) {
    this.scene = scene; this.engine = engine; const { land, block, light } = scene, tier = engine.tier, low = tier.material <= 512, sun = new THREE.Vector3(...light.sun).normalize(), map = engine.relief[scene.relief.A.map];
    // drainage from the companion picture of the relief map: it is stored in the third channel of the texture
    const px = map.texture.image.data, back = THREE.DataUtils.fromHalfFloat, flow = (u, v) => back(px[((Math.floor((v - Math.floor(v)) * map.height) % map.height) * map.width + (Math.floor((u - Math.floor(u)) * map.width) % map.width)) * 4 + 2]);
    const nx = low ? 512 : 1024; this.ground = land.bake({ sample: map.sample, flow }, nx, nx / 2); const baked = land.light(this.ground, sun.toArray());
    this.shared = {
      uBlock: { value: new THREE.Vector4(block.xMin, block.xMax, block.D, block.yBottom) }, uSun: { value: sun }, uSunCol: v3(light.sunCol), uSkyCol: v3(light.skyCol), uGroundCol: v3(light.groundCol), uHaze: { value: new THREE.Vector4(10, 0.028, 1, 0) },
      uTime: engine.u.uTime, uNoise: engine.u.uNoise, uAlb: engine.u.uAlb, uNrm: engine.u.uNrm, uMean: engine.u.uMean, uSlip: v4(), uSlip2: v4(), uWave: v4(), uFocus4: v4(), uSeason: { value: 0 }, uAgain: { value: 0 }, uGhost: { value: 0 }, cameraPosition: v3([0, 0, 0]),
    };
    const plants = land.plants(this.ground, low ? 'low' : 'high'); this.loose = land.loose(this.ground);
    this.props = new Props(this.shared, tier, plants, this.loose.length, block);
    this.top = new FaultGround({ ...this.shared, uShadow: { value: this.props.shadow.texture } }, tier, this.ground, baked, land.heightAt, block, land.road);
    this.cut = new FaultCut(this.shared, tier.mesh, this.ground, land.heightAt, block, light.key); this.dust = new Dust(this.shared, engine.plumes.u.uSmoke.value, tier, this.top, this.loose.filter((q) => q.dust).map((q) => ({ x: q.path[8], z: q.path[9], h: land.heightAt(this.ground, q.path[8], q.path[9]), size: q.dust })), block, scene.slip.p.U);
    this.back = new ScreenPass(BACK, { ...this.shared, uInvView: { value: new THREE.Matrix4() }, uProj: v4() });
    this.scene3 = new THREE.Scene(); this.scene3.matrixWorldAutoUpdate = false; this.scene3.add(this.top.mesh, this.cut.mesh, this.props.group, this.dust.group);
    this.values = { slip: [0, 0, 0, 0], slip2: [0, 0, 0, 0], wave: [0, 0, 0, 0], focus: [0, 0, 0, 0], again: 0 }; this.t = -1;
  }
  setLadder(L) {
    const T = this.engine.tier; this.dust.steps.value = Math.max(10, Math.round(T.plumeSteps * 0.9 * L.steps)); const nx = L.half ? T.mesh / 2 : T.mesh;
    if (nx !== (this.nx || T.mesh)) { this.nx = nx; this.top.setMesh(nx); this.cut.setMesh(nx); }
  }
  resize(w, h) { this.top.resize(w, h); }
  /** Height of the ground at a place in the world (labels). */
  heightAt(x, z) { const { slip, land } = this.scene; let zz = z; for (let i = 0; i < 3; i++) zz = z - slip.slip(x < 0 ? -1 : 1, x, 0, zz, this.t); return land.heightAt(this.ground, x, zz); }
  /** Boulders that break loose: each follows its path down the slope once the waves arrive. */
  moveRocks(t) {
    const { slip, land } = this.scene, s = slip.tau(t);
    this.loose.forEach((r, i) => {
      const go = Math.max(0, s - slip.dist(r.path[0], 0, r.path[1]) / slip.p.vS - r.wait), n = r.path.length / 2 - 1, way = n * 0.02, ease = r.speed * go * Math.min(1, go * 1.2), d = way * (1 - Math.exp((-ease * 1.5) / way)), f = Math.min((d / way) * n, n - 1e-3), a = Math.floor(f), k = f - a;
      const x = r.path[a * 2] * (1 - k) + r.path[a * 2 + 2] * k, z = r.path[a * 2 + 1] * (1 - k) + r.path[a * 2 + 3] * k, hop = go > 0 ? Math.abs(Math.sin(d * 34)) * 0.016 * Math.exp(-go * 0.9) : 0; this.props.setRock(i, x, land.heightAt(this.ground, x, z) + hop, z, r.size, d / r.size + r.seed * 6, r.seed);
    });
  }
  render(t, camera, dist) {
    const e = this.engine, r = e.renderer, S = this.shared, q = this.values;
    if (t !== this.t) { this.t = t; slipUniforms(this.scene.slip, t, q); S.uSlip.value.set(...q.slip); S.uSlip2.value.set(...q.slip2); S.uWave.value.set(...q.wave); S.uFocus4.value.set(...q.focus); S.uAgain.value = q.again; S.uGhost.value = this.scene.ghost ? this.scene.ghost(t) : 0; S.uSeason.value = this.scene.season ? this.scene.season(t) : 0; this.moveRocks(t); }
    S.cameraPosition.value.copy(camera.position); S.uHaze.value.x = Math.max(dist - 3.0, 0.5); this.dust.update(q.slip[3]);
    const shaking = q.slip[3] > 0 && q.slip[3] < 9; if (shaking || this.shook !== shaking || this.props.stale) this.props.drawShadows(r, camera); this.shook = shaking;      // at other times nothing moves against the ground, except boulders after a jump on the time line
    this.top.prepare(r, camera);
    r.setRenderTarget(e.rt); r.clear(true, true, false);
    const u = this.back.material.uniforms, m = camera.projectionMatrix.elements; u.uInvView.value.copy(camera.matrixWorld); u.uProj.value.set(1 / m[0], 1 / m[5], m[8], m[9]); this.back.render(r, e.rt);
    r.setRenderTarget(e.rt); r.render(this.scene3, camera);
  }
  dispose() { this.top.dispose(); this.cut.dispose(); this.props.dispose(); this.dust.dispose(); this.back.material.dispose(); }
}
