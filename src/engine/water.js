// Sea water as a real volume: the view ray is followed from the water surface (or the cut front of the sea) down to the sea bed in the height map.
// Drawn in two steps: first the light coming from behind is absorbed (red first), then the light scattered and reflected by the water is added.
import * as THREE from '../../lib/three.module.js';
import { retire, shaderMaterial } from './pass.js';
import { HEIGHT, HAZE, LIGHTING, NOISE, VERT_WORLD } from './glsl.js';
import { CLEAR_FRAG } from './clear-water.js';

const FRAG = HEIGHT + NOISE + LIGHTING + HAZE + /* glsl */`
uniform vec3 cameraPosition; uniform float uWater; uniform int uSteps, uFace; // uFace: 0 top, 1 front, 2 left side, 3 right side
in vec3 vW; out vec4 outColor;
uniform float uCalm;          // > 0: surf only next to the shore, not all over a shallow flat
uniform float uReef;
uniform float uMurk;          // 1 = open ocean, smaller = clearer water that shows more of the sea floor
#define ABSORB (vec3(5.6, 1.45, 0.86) * uMurk)
#define SCATTER (vec3(0.006, 0.050, 0.092) * uMurk)
vec3 waveNormal(vec2 p, float dist) {
  float t = uTime, fade = 1.0 / (1.0 + dist * 0.05); vec2 e = vec2(0.004, 0.0);
  #define WAVE(q) (texture(uNoise, (q) * 0.55 + vec2(t * 0.006, t * 0.003)).r * 1.0 + texture(uNoise, (q).yx * 1.45 - vec2(t * 0.009, -t * 0.007)).g * 0.45 + texture(uNoise, (q) * 4.1 + vec2(-t * 0.02, t * 0.016)).b * 0.10)
  float h = WAVE(p), hx = WAVE(p + e.xy), hy = WAVE(p + e.yx);
  return normalize(vec3((h - hx) * 6.0 * fade, 1.0, (h - hy) * 6.0 * fade));
}
void main() {
  vec3 V = normalize(vW - cameraPosition), N = vec3(0.0, 1.0, 0.0);
  float dist = distance(vW, cameraPosition), bed, cover = 1.0;
  vec3 P0 = vW;
  if (uFace == 0) { bed = heightAt(vW.xz); if (bed > uWater + 0.002) discard; N = normalize(mix(vec3(0.0, 1.0, 0.0), waveNormal(vW.xz, dist), smoothstep(0.02, 0.22, -V.y))); }
  else {
    bed = uFace == 1 ? meshHeightFront(vW.x) : meshHeightSide(uFace == 2 ? 0.0 : 1.0, vW.z); float px = max(fwidth(vW.y), 1e-5);
    if (vW.y < bed - px) discard; cover = saturate((vW.y - bed) / px + 0.5);
    N = uFace == 1 ? vec3(0.0, 0.0, 1.0) : vec3(uFace == 2 ? -1.0 : 1.0, 0.0, 0.0);
  }
  vec3 R = V;                                                                 // straight on: what shows through is the real sea bed behind this pixel
  // follow the ray to the sea bed or out of the block
  float S = 0.0, stepLen = clamp((vW.y - bed + 0.12) / max(-V.y, 0.12), 0.05, 1.6) * 1.05 / float(uSteps), jit = hash1(gl_FragCoord.xy); vec3 inS = vec3(0.0), T = vec3(1.0); bool past = false, hit = false;
  float lightTop = textureLod(uLight, blockUV(P0.xz), 1.0).b;
  for (int i = 0; i < uSteps; i++) {
    vec3 q = P0 + R * (S + stepLen * (0.4 + 0.6 * jit));
    past = q.x < uBlock.x || q.x > uBlock.y || q.z < -uBlock.z;
    float hq = heightAt(vec2(clamp(q.x, uBlock.x, uBlock.y), clamp(q.z, -uBlock.z, 0.0)));                   // beyond the edges the sea simply goes on
    if (q.y < hq) { float k = saturate(1.0 - (hq - q.y) / max(stepLen * 1.2, 1e-4)); S += stepLen * k * 0.8; hit = true; break; }
    float depth = uWater - q.y;
    float shaft = uFace == 0 ? 1.0 : 0.62 + 0.9 * pow(texture(uNoise, vec2((q.x - uSun.x / uSun.y * q.y) * 0.42 + uTime * 0.0012, (q.z - uSun.z / uSun.y * q.y) * 0.42)).r, 2.0);
    vec3 sunIn = uSunCol * exp(-depth * vec3(4.4, 1.35, 0.95)) * shaft;
    vec3 dT = exp(-ABSORB * stepLen);
    inS += T * (1.0 - dT) * SCATTER / ABSORB * (sunIn * 1.5 + uSkyCol * exp(-depth * vec3(3.0, 1.1, 0.7)));
    T *= dT; S += stepLen; stepLen *= 1.09;
  }
  for (int i = 0; i < 6 && !hit; i++) {                                       // the bed drops away faster than the steps go: follow it further down
    vec3 q = P0 + R * S; float rest = (q.y - heightAt(vec2(clamp(q.x, uBlock.x, uBlock.y), clamp(q.z, -uBlock.z, 0.0)))) / max(-R.y, 0.15); if (rest < 0.004) break;
    vec3 dT = exp(-ABSORB * rest);
    inS += T * (1.0 - dT) * SCATTER / ABSORB * (uSunCol * 1.5 * exp(-(uWater - q.y) * vec3(4.4, 1.35, 0.95)) + uSkyCol * exp(-(uWater - q.y) * vec3(3.0, 1.1, 0.7)));
    T *= dT; S += rest; q = P0 + R * S; past = past || q.x < uBlock.x || q.x > uBlock.y || q.z < -uBlock.z;
  }
  T = exp(-ABSORB * S);
  // a closing sea (uCalm): the narrower and shallower it gets, the less surf there is and the more mud hangs in the water
  float open_ = 1.0, silt = 0.0;
  if (uCalm > 0.0 && uFace == 0) { open_ = smoothstep(0.004, 0.050, uWater - textureLod(uHeight, blockUV(vW.xz), 6.0).x); silt = 0.8 * uCalm * (1.0 - smoothstep(0.015, 0.085, uWater - bed)) * (1.0 - open_) * smoothstep(0.0, 0.004, uWater - bed); }
  float shallow = uFace == 0 ? exp(-max(uWater - bed, 0.0) * 26.0) : 0.0;
  #ifdef ABSORB_PASS
    if (past) T = vec3(0.0);
    T = mix(vec3(1.0), T, cover) * (1.0 - silt);
    if (uFace == 0) T *= 1.0 - min(0.02 + 0.98 * pow(1.0 - saturate(dot(-V, N)), 5.0), 0.42);
    outColor = vec4(T, 1.0);
  #else
    float shade = mix(0.45, 1.0, lightTop);
    vec3 c = inS * shade;
    if (past) {                                                               // beyond the edge of the block the sea floor goes on
      vec3 q = P0 + R * S; vec4 hq = textureLod(uHeight, clamp(blockUV(q.xz), 0.0, 1.0), 5.0);
      c += T * vec3(0.205, 0.183, 0.150) * diffuseLight(normalize(vec3(-hq.y, 1.0, -hq.z)), 1.0, 0.95) * exp(-(uWater - hq.x) * vec3(3.2, 1.0, 0.7));
    }
    if (uFace == 0) {
      float f = min(0.02 + 0.98 * pow(1.0 - saturate(dot(-V, N)), 5.0), 0.42);        // a rough sea never becomes a full mirror
      vec3 r = reflect(V, N); r.y = abs(r.y) + 0.12; r = normalize(r);
      c = c * (1.0 - f) + sky(r) * f * vec3(0.72, 0.84, 0.95);
      float gl = saturate(dot(r, uSun)); c += uSunCol * (pow(gl, 220.0) * 1.6 + pow(gl, 26.0) * 0.045) * lightTop;
      // foam: thin broken lines where the sea touches the land
      float depth = uWater - bed;
      if (uReef > 0.0 || uCalm > 0.0) depth /= clamp(length(textureLod(uHeight, blockUV(vW.xz), 1.0).yz) * 4.0, 0.10, 1.0);        // no surf over the flat reef, only at the beach itself
      float nA = fbm2(vW.xz * 5.5 + vec2(uTime * 0.004, 0.0)), nB = texture(uNoise, vW.xz * 9.0 - uTime * 0.006).b;
      float swell = n1(vec2(vW.z * 0.42 + 3.0, vW.x * 0.2)), wide = 0.003 + 0.014 * smoothstep(0.25, 0.8, swell);                    // surf is broad on some beaches and missing on others
      float px = min(fwidth(depth), 0.012), thin = wide / (wide + px);                                       // softer where the line would be thinner than a pixel
      float line = thin * (1.0 - smoothstep(0.0, wide + px, depth)) * smoothstep(0.34, 0.70, nB + (swell - 0.5) * 0.5) + (1.0 - smoothstep(0.0, 0.005, abs(depth - 0.018 - 0.012 * nA + 0.004 * sin(uTime * 0.35 + vW.z * 5.0)))) * smoothstep(0.50, 0.80, nA + (swell - 0.5) * 0.6) * 0.30;
      vec3 foam = vec3(0.82, 0.87, 0.90) * (uSunCol * uSun.y * lightTop + uSkyCol);
      line *= mix(1.0, 0.12 + 0.88 * open_, uCalm); c = mix(c, vec3(0.082, 0.094, 0.056) * (uSunCol * uSun.y * lightTop + uSkyCol) * (0.85 + 0.3 * nA), silt);
      c = mix(c, foam, saturate(line) * 0.75);
    } else {
      float edge = exp(-(uWater - vW.y) / (1.3 * max(fwidth(vW.y), 0.002)));                           // bright line where the surface meets the cut
      c += vec3(0.35, 0.50, 0.55) * edge * 0.5 * uSunCol.r * 0.3; c += sky(reflect(V, N)) * 0.025;
      c *= cover;
    }
    outColor = vec4(haze(c, dist, 0.6), 0.0);
  #endif
}`;

export class Water {
  constructor(uniforms, tier) {
    this.group = new THREE.Group(); this.u = { ...uniforms, uSteps: { value: tier.waterSteps }, uCalm: { value: 0 } }; this.parts = [];
  }
  setScene(scene) {
    for (const m of [...this.group.children]) { m.geometry.dispose(); retire(m.material); this.group.remove(m); }
    this.parts = []; this.u.uCalm.value = scene.calm ?? 0; if (!scene.water) return;
    const b = scene.block; this.block = b;
    const rect = (p) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3)); g.setIndex([0, 1, 2, 0, 2, 3]); return g; };
    const y0 = -1.2, faces = [
      [b.xMin, 0, 0, b.xMax, 0, 0, b.xMax, 0, -b.D, b.xMin, 0, -b.D], [b.xMin, y0, 0, b.xMax, y0, 0, b.xMax, 0, 0, b.xMin, 0, 0],
      [b.xMin, y0, -b.D, b.xMin, y0, 0, b.xMin, 0, 0, b.xMin, 0, -b.D], [b.xMax, y0, 0, b.xMax, y0, -b.D, b.xMax, 0, -b.D, b.xMax, 0, 0],
    ];
    faces.forEach((f, face) => {
      const g = rect(f);
      for (const pass of [0, 1]) {
        const add = pass === 1, m = shaderMaterial(VERT_WORLD, (add ? '' : '#define ABSORB_PASS\n') + (scene.sea ? CLEAR_FRAG : FRAG), { ...this.u, uFace: { value: face } }, {
          side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
          blendSrc: add ? THREE.OneFactor : THREE.ZeroFactor, blendDst: add ? THREE.OneFactor : THREE.SrcColorFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
          polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -90,
        });
        const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.renderOrder = 50 + face * 2 + pass; o.userData.face = face; this.group.add(o); this.parts.push(o);
      }
    });
  }
  update(frame, camera) {
    if (!this.parts.length) return;
    this.group.position.y = 0;
    for (const o of this.parts) {
      const f = o.userData.face;
      o.visible = f === 0 ? camera.position.y > 0 : f === 1 ? camera.position.z > 0 : f === 2 ? camera.position.x < this.block.xMin : camera.position.x > this.block.xMax;
    }
  }
}
