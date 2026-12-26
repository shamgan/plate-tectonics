// The one height map that everything agrees on.
//   height pass: scene profile + relief layers -> (height, dh/dx, dh/dz) and (flow, cavity, sediment, volcano mask)
//   light pass:  marches the height map -> sun visibility, ambient occlusion, sun visibility at sea level, local curvature
import * as THREE from '../../lib/three.module.js';
import { ScreenPass, target } from './pass.js';
import { PROFILE, HEIGHT } from './glsl.js';
import { PROFILE_N } from './frame.js';
import { bow, strikePhases } from '../kin/strike.js';

const HEIGHT_FRAG = PROFILE + /* glsl */`
uniform sampler2D uRelA, uRelB, uRelC, uRelD, uRelE;     // r + g = height, b = flow accumulation, a = cavity
uniform vec4 uRelPos[5];                          // label at the middle, width, z shift, length along z
uniform vec4 uRelAmp[5];                          // amplitude, base level, lod, 0
uniform float uLakes;                             // > 0: the flat floors of layer D are lakes, those of layer C are river beds
uniform vec2 uTexel;                              // size of one texel in world units
uniform vec4 uLift[4];                            // single volcanoes of layer B that are higher or lower: u, v, share added, radius in the map
uniform float uReef;                              // > 0: waves and corals level volcanic islands near the sea surface
in vec2 vUV;
layout(location = 0) out vec4 outHeight;
layout(location = 1) out vec4 outAux;
vec4 rel(sampler2D m, int k, float mx, float z) {
  vec4 c = uRelPos[k];
  return textureLod(m, vec2((mx - c.x) / c.y + 0.5, (c.z - z) / c.w), uRelAmp[k].z);
}
float heightOf(vec2 xz, out vec4 aux) {
  Prof p = profileAt(profileX(xz));
  float z = xz.y - p.uz, h = p.H; aux = vec4(0.0, 0.5, 0.0, 0.0);
  float best = 0.0, lake = 0.0;
  if (p.w.x > 0.001) { vec4 r = rel(uRelA, 0, p.mx, z); h += p.w.x * uRelAmp[0].x * (r.r + r.g - uRelAmp[0].y); aux.xy = mix(aux.xy, r.ba, p.w.x); }
  if (p.w.y > 0.001) {
    vec4 r = rel(uRelB, 1, p.mx, z); float e = r.r + r.g - uRelAmp[1].y;
    if (uReef > 0.0) {                                // no rivers cut the slopes under water: the small gullies fade out below the waves
      vec4 c = uRelPos[1]; vec2 uv = vec2((p.mx - c.x) / c.y + 0.5, (c.z - z) / c.w), s = vec2(3.0, 1.5) / 1024.0; float soft = 0.0;
      for (int i = 0; i < 4; i++) { vec2 g = textureLod(uRelB, uv + s * vec2(float(i & 1) * 2.0 - 1.0, float(i >> 1) * 2.0 - 1.0), 3.2).rg; soft += 0.25 * (g.r + g.g); }
      e = mix(e, soft - uRelAmp[1].y, uReef * smoothstep(0.03, -0.05, h + p.w.y * uRelAmp[1].x * e));
    }
    for (int i = 0; i < 4 && uLift[i].z != 0.0; i++) { vec4 c = uRelPos[1]; vec2 d = vec2((p.mx - c.x) / c.y + 0.5 - uLift[i].x, fract((c.z - z) / c.w - uLift[i].y + 0.5) - 0.5) / uLift[i].w; e *= 1.0 + uLift[i].z * exp(-dot(d, d)); }
    h += p.w.y * uRelAmp[1].x * e; float m = smoothstep(0.12, 0.4, e) * p.w.y; aux.xy = mix(aux.xy, r.ba, m * 0.8); aux.w = saturate(e * p.w.y);
  }
  if (p.w.z > 0.001) { vec4 r = rel(uRelC, 2, p.mx, z); h += p.w.z * uRelAmp[2].x * (r.r + r.g - uRelAmp[2].y); float m = p.w.z * (1.0 - saturate(p.w.x * 1.5)); aux.xy = mix(aux.xy, r.ba, m); lake = uLakes * smoothstep(0.35, 0.75, p.w.z) * smoothstep(0.045, 0.004, r.r + r.g); }
  if (p.w.w > 0.001) { vec4 r = rel(uRelD, 3, p.mx, z); h += p.w.w * uRelAmp[3].x * (r.r + r.g - uRelAmp[3].y); aux.xy = mix(aux.xy, r.ba, uLakes > 0.0 ? smoothstep(0.02, 0.20, p.w.w) : p.w.w);
    if (uLakes > 0.0) { vec4 c = uRelPos[3], q = textureLod(uRelD, vec2((p.mx - c.x) / c.y + 0.5, (c.z - z) / c.w), uRelAmp[3].z + 4.0); lake = max(lake, uLakes * smoothstep(0.10, 0.22, p.w.w) * smoothstep(0.014, 0.002, q.r + q.g)); } }
  float fineW = uRelAmp[4].x * p.w.x;               // layer E: small ridges and gullies on the slopes of layer A, joined into the big ones
  if (fineW > 0.0005) { vec4 r = rel(uRelE, 4, p.mx, z); h += fineW * (r.r + r.g - uRelAmp[4].y); aux.x = max(aux.x, r.b * 0.8 * p.w.x); aux.y *= mix(1.0, r.a, 0.7 * p.w.x); }
  aux.z = uLakes > 0.0 ? lake : p.s.y;
  if (uReef > 0.0) h -= uReef * 0.05 * tanh((h + 0.022) / 0.05) * smoothstep(0.02, 0.15, aux.w) * exp(-pow((h + 0.022) / 0.16, 2.0));
  return h;
}
void main() {
  vec2 xz = vec2(mix(uBlock.x, uBlock.y, vUV.x), -vUV.y * uBlock.z);
  vec4 aux, dummy;
  float h = heightOf(xz, aux);
  outHeight = vec4(h, (heightOf(xz + vec2(uTexel.x, 0.0), dummy) - h) / uTexel.x, (heightOf(xz + vec2(0.0, uTexel.y), dummy) - h) / uTexel.y, 1.0);
  outAux = aux;
}`;

const LIGHT_FRAG = HEIGHT + /* glsl */`
uniform float uWater;
uniform int uSunSteps, uAoDirs;
in vec2 vUV; out vec4 outLight;
float hAt(vec2 xz, float lod) { vec2 uv = blockUV(xz); return textureLod(uHeight, clamp(uv, 0.0, 1.0), lod).x; }
bool inside(vec2 xz) { return xz.x > uBlock.x && xz.x < uBlock.y && xz.y < 0.0 && xz.y > -uBlock.z; }
void main() {
  vec2 xz = vec2(mix(uBlock.x, uBlock.y, vUV.x), -vUV.y * uBlock.z);
  float h = hAt(xz, 0.0), jit = hash1(gl_FragCoord.xy);
  vec2 dir = normalize(uSun.xz); float slope = uSun.y / length(uSun.xz);
  float vis = 1.0, visSea = 1.0, y0 = h + 0.002, ySea = max(h, uWater) + 0.001;
  float d = 0.006 + 0.004 * jit;
  for (int i = 0; i < uSunSteps; i++) {
    vec2 q = xz + dir * d;
    if (!inside(q)) break;
    float hh = hAt(q, clamp(log2(d * 6.0), 0.0, 3.0)), w = 0.012 + d * 0.13;            // the penumbra widens with distance
    vis = min(vis, saturate((y0 + d * slope - hh) / w + 0.5));
    visSea = min(visSea, saturate((ySea + d * slope - hh) / w + 0.5));
    d *= 1.0 + 3.4 / float(uSunSteps); d += 0.004;
  }
  // ambient occlusion on four scales, from narrow gullies to whole valleys
  float ao = 0.0, mean = 0.0; float a0 = jit * 6.283 / float(uAoDirs);
  for (int k = 0; k < uAoDirs; k++) {
    float a = a0 + 6.283185 * float(k) / float(uAoDirs); vec2 e = vec2(cos(a), sin(a)); float t = 0.0, r = 0.014;
    for (int j = 0; j < 5; j++) {
      vec2 q = xz + e * r;
      if (inside(q)) { float hh = hAt(q, float(j) * 0.6); t = max(t, (hh - h) / r); if (j == 2) mean += hh; } else if (j == 2) mean += h;
      r *= 2.3;
    }
    ao += 1.0 / (1.0 + t * t);
  }
  ao /= float(uAoDirs); mean /= float(uAoDirs);
  outLight = vec4(smoothstep(0.0, 1.0, vis), ao, smoothstep(0.0, 1.0, visSea), saturate(0.5 + (h - mean) * 9.0));
}`;

export class HeightField {
  constructor(renderer, uniforms, tier) {
    this.renderer = renderer; this.u = uniforms;
    const size = tier.height;
    this.rt = target(size, size / 2, { count: 2, type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    for (const tex of this.rt.textures) { tex.anisotropy = tier.anisotropy; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; }
    this.light = target(size / 2, size / 4, { type: THREE.UnsignedByteType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.light.texture.anisotropy = tier.anisotropy;
    this.profileData = new Float32Array(PROFILE_N * 4 * 3);
    this.profile = new THREE.DataTexture(this.profileData, PROFILE_N, 3, THREE.RGBAFormat, THREE.FloatType);
    this.profile.minFilter = this.profile.magFilter = THREE.NearestFilter;
    uniforms.uProfile.value = this.profile;
    uniforms.uHeight.value = this.rt.textures[0]; uniforms.uAux.value = this.rt.textures[1]; uniforms.uLight.value = this.light.texture;
    const blank = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    this.relPos = [0, 1, 2, 3, 4].map(() => new THREE.Vector4(0, 1, 0, 1)); this.relAmp = [0, 1, 2, 3, 4].map(() => new THREE.Vector4());
    this.hu = { ...uniforms, uRelA: { value: blank }, uRelB: { value: blank }, uRelC: { value: blank }, uRelD: { value: blank }, uRelE: { value: blank }, uLift: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) }, uRelPos: { value: this.relPos }, uRelAmp: { value: this.relAmp }, uTexel: { value: new THREE.Vector2() }, uLakes: { value: 0 } };
    delete this.hu.uHeight; delete this.hu.uAux; delete this.hu.uLight;       // never read the target that is being written
    this.steps = { uSunSteps: { value: tier.sunSteps }, uAoDirs: { value: tier.aoDirs } };
    const lu = { ...uniforms, ...this.steps }; delete lu.uLight;
    this.heightPass = new ScreenPass(HEIGHT_FRAG, this.hu); this.lightPass = new ScreenPass(LIGHT_FRAG, lu);
  }
  setScene(scene, relief) {
    this.hu.uLakes.value = scene.land?.lakes ?? 0;
    const b = scene.block, W = b.xMax - b.xMin;
    this.block = b; this.layers = [];
    ['A', 'B', 'C', 'D', 'E'].forEach((n, i) => {
      const r = scene.relief[n]; if (!r) { this.relAmp[i].set(0, 0, 0, 0); return; }
      const map = relief[r.map];
      this.hu['uRel' + n].value = map.texture;
      map.texture.wrapS = map.meta.periodicX ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping; map.texture.wrapT = THREE.RepeatWrapping; map.texture.needsUpdate = true;
      this.relPos[i].set(r.x0, r.w, r.z0, r.zLen); this.relAmp[i].set(r.amp, r.base, 0, 0);
      this.layers[i] = { ...r, map };
    });
    this.setTexels();
    const lift = (scene.relief.B && scene.relief.B.lift) || [];
    this.hu.uLift.value.forEach((q, i) => { const l = lift[i]; if (l) q.set(l.u, l.v, l.more, l.r); else q.set(0, 0, 0, 1); });
    this.strike = strikePhases(scene.strike); this.u.uStrike.value.set(...this.strike.slice(0, 4)); this.u.uCurve.value = this.strike[4]; this.reef = this.u.uReef.value = scene.reef || 0;
  }
  /** Size of a height texel, and the mip level of every relief map that fits it. */
  setTexels() {
    const b = this.block, dx = (b.xMax - b.xMin) / this.rt.width; this.hu.uTexel.value.set(dx, b.D / this.rt.height);
    this.layers.forEach((l, i) => { this.relAmp[i].z = Math.max(0, Math.log2(dx / (l.w / l.map.width)) - 0.3); });
  }
  setSize(size) { this.rt.setSize(size, size / 2); this.light.setSize(size / 2, size / 4); this.setTexels(); }
  render(frame) {
    this.profileData.set(frame.profile); this.profile.needsUpdate = true;
    this.heightPass.render(this.renderer, this.rt);
    this.lightPass.render(this.renderer, this.light);
  }
  /** Factor by which single volcanoes of layer B are higher or lower than in their map. */
  liftAt(L, u, v) { let f = 1; for (const q of L.lift || []) { const a = (u - q.u) / q.r, b = v - q.v + 0.5, c = (b - Math.floor(b) - 0.5) / q.r; f *= 1 + q.more * Math.exp(-(a * a + c * c)); } return f; }
  /** Height on the processor, for labels and smoke columns. Same formula as the shader. */
  heightAt(frame, x, z) {
    const b = this.block, sm = (a, c, v) => { const k = Math.min(Math.max((v - a) / (c - a), 0), 1); return k * k * (3 - 2 * k); };
    x -= bow(z, this.strike) * sm(0, 1.4, x - b.xMin) * (1 - sm(-1.4, 0, x - b.xMax));
    const f = Math.min(Math.max((x - b.xMin) / (b.xMax - b.xMin), 0), 1) * (PROFILE_N - 1), i = Math.min(Math.floor(f), PROFILE_N - 2), k = f - i, p = frame.profile;
    const at = (row, c) => { const o = (row * PROFILE_N + i) * 4 + c; return p[o] + (p[o + 4] - p[o]) * k; };
    let h = at(0, 0); const mx = Math.floor(p[i * 4 + 3]) === Math.floor(p[i * 4 + 7]) ? at(0, 1) : p[i * 4 + 1], zz = z - at(0, 2);
    for (let l = 0; l < 5; l++) {
      const L = this.layers[l]; if (!L) continue; const w = at(1, l === 4 ? 0 : l); if (w < 0.001) continue;
      h += w * L.amp * (L.map.sample((mx - L.x0) / L.w + 0.5, (L.z0 - zz) / L.zLen) - L.base) * (l === 1 ? this.liftAt(L, (mx - L.x0) / L.w + 0.5, (L.z0 - zz) / L.zLen) : 1);
    }
    if (this.reef && this.layers[1]) {
      const L = this.layers[1], e = Math.max(at(1, 1) * (L.map.sample((mx - L.x0) / L.w + 0.5, (L.z0 - zz) / L.zLen) - L.base), 0), q = h + 0.022;
      h -= this.reef * 0.05 * Math.tanh(q / 0.05) * sm(0.02, 0.15, e) * Math.exp(-((q / 0.16) ** 2));
    }
    return h;
  }
}
