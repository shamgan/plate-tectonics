// Eruption columns: a small ray-marched volume per volcano. Ash and steam rise, spread, and drift with the wind; the sun shades one side.
import * as THREE from '../../lib/three.module.js';
import { retire, shaderMaterial } from './pass.js';
import { HEIGHT, HAZE, LIGHTING } from './glsl.js';

const VERT = /* glsl */`
precision highp float; uniform mat4 viewMatrix, projectionMatrix; uniform vec3 uFoot, uSize; in vec3 position; out vec3 vW;
void main() { vW = uFoot + position * uSize; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }`;
const FRAG = HEIGHT + LIGHTING + HAZE + /* glsl */`
uniform vec3 cameraPosition, uFoot, uSize; uniform highp sampler3D uSmoke; uniform float uStrength, uSeed; uniform int uSteps; uniform mat4 viewMatrix, projectionMatrix;
in vec3 vW; out vec4 outColor;
uniform vec2 uWind;
float gap;                                                                   // distance to the edge of the smoke, lets the ray jump over empty air
float density(vec3 p, bool detail) {
  gap = 0.0;
  vec3 q = p - uFoot; float H = 1.05 * uStrength + 0.05, h = q.y / H; if (h < -0.03 || h > 1.2) { gap = 0.03; return 0.0; }
  float hh = max(h, 0.0);
  vec2 bend = uWind * (0.10 * hh + 0.95 * hh * hh) * H;                        // the wind takes over with height
  float r = (0.024 + 0.150 * pow(hh, 0.7) + 0.26 * smoothstep(0.40, 1.1, h)) * (0.5 + 0.5 * uStrength);
  vec3 c = vec3(q.x - bend.x, q.y, q.z - bend.y);
  float len = length(c.xz), d = len / r; if (d > 1.75) { gap = (len - 1.7 * r) * 0.6; return 0.0; }
  float t = uTime * 0.05;
  vec3 s = vec3(c.x, c.y - t * 1.1, c.z) + uSeed * 0.37;
  float a = texture(uSmoke, s * 1.25).r, b = texture(uSmoke, s * 3.1 + vec3(0.0, -t * 0.9, 0.3)).r;
  float shape = 1.02 - d + (a - 0.50) * (0.7 + 1.1 * hh) + (b - 0.5) * 0.55;
  if (detail) shape += (texture(uSmoke, s * 7.3 + vec3(0.2, -t * 1.7, 0.0)).r - 0.5) * 0.34;
  shape -= smoothstep(0.62, 1.16, h) * (0.8 + a);                             // thins out and tears apart downwind
  return smoothstep(0.02, 0.38, shape) * mix(1.4, 0.42, smoothstep(0.10, 0.95, h));
}
void main() {
  vec3 ro = cameraPosition, rd = normalize(vW - ro);
  float lee = uWind.x < 0.0 ? -0.65 : -0.35;                                  // more room on the side the smoke drifts to
  vec3 b0 = uFoot + vec3(lee, -0.03, -0.5) * vec3(uSize.x, 1.0, uSize.z), b1 = uFoot + vec3(lee + 1.0, 1.0, 0.5) * uSize;
  vec3 ta = (b0 - ro) / rd, tb = (b1 - ro) / rd, lo = min(ta, tb), hi = max(ta, tb);
  float t0 = max(max(lo.x, lo.y), lo.z), t1 = min(min(hi.x, hi.y), hi.z); if (t1 <= t0) discard;
  float ds = 0.62 / float(uSteps) * (0.4 + 0.8 * uStrength), t = t0 + ds * hash1(gl_FragCoord.xy + uSeed), T = 1.0; vec3 L = vec3(0.0); float first = -1.0;
  for (int i = 0; i < uSteps * 2 && t < t1; i++) {
    vec3 p = ro + rd * t; if (p.y < 1.2 && p.z < 0.0 && p.x > uBlock.x && p.x < uBlock.y && p.y < heightAt(p.xz)) break;
    float d = density(p, true); t += max(ds, gap); if (d < 0.004) continue;
    if (first < 0.0 && d > 0.1) first = t;
    float sh = density(p + uSun * 0.025, true) * 0.03 + density(p + uSun * 0.07, false) * 0.05 + density(p + uSun * 0.16, false) * 0.11;
    float k = 1.0 - exp(-d * ds * 30.0), up = saturate((p.y - uFoot.y) * 1.6);
    vec3 alb = mix(vec3(0.150, 0.132, 0.122), vec3(0.62, 0.61, 0.61), smoothstep(0.0, 0.85, up));     // dark ash below, steam above
    vec3 c = alb * (uSunCol * (exp(-sh * 34.0) * 0.72 + 0.05) + uSkyCol * (0.42 + 0.38 * up) * exp(-sh * 7.0));
    c += vec3(2.0, 0.42, 0.06) * exp(-max(p.y - uFoot.y - 0.012, 0.0) * 62.0) * d;                                   // lit from the vent
    L += T * k * c; T *= 1.0 - k; if (T < 0.02) break;
  }
  float a = 1.0 - T; if (a < 0.004) discard;
  vec4 clip = projectionMatrix * viewMatrix * vec4(ro + rd * (first < 0.0 ? t1 : first), 1.0); gl_FragDepth = clip.z / clip.w * 0.5 + 0.5;
  outColor = vec4(haze(L / max(a, 0.001), t0, 0.8) * a, a);
}`;

export class Plumes {
  constructor(uniforms, smoke, tier) { this.group = new THREE.Group(); this.u = { ...uniforms, uSmoke: { value: smoke }, uSteps: { value: tier.plumeSteps } }; this.parts = []; }
  setScene(scene) {
    for (const m of [...this.group.children]) { retire(m.material); this.group.remove(m); } this.parts = [];
    const g = new THREE.BoxGeometry(1, 1, 1); const wind = scene.wind || [-0.62, -0.10]; g.translate(wind[0] < 0 ? -0.15 : 0.15, 0.5, 0);
    for (let i = 0; i < scene.spec.plumes; i++) {
      const u = { ...this.u, uFoot: { value: new THREE.Vector3() }, uSize: { value: new THREE.Vector3(1.6, 1.25, 1.1) }, uWind: { value: new THREE.Vector2(...wind) }, uStrength: { value: 0 }, uSeed: { value: 0 } };
      const m = shaderMaterial(VERT, FRAG, u, { side: THREE.BackSide, transparent: true, depthWrite: false, depthTest: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
      const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.renderOrder = 80 + i; this.group.add(o); this.parts.push(o);
    }
  }
  update(frame, field, camera) {
    this.parts.forEach((o, i) => {
      const p = frame.plumes[i], u = o.material.uniforms; o.visible = p.strength > 0.02; if (!o.visible) return;
      u.uFoot.value.set(p.x, field.heightAt(frame, p.x, p.z) - 0.015, p.z); u.uStrength.value = p.strength; u.uSeed.value = p.seed;
      u.uSize.value.set(1.0 + 0.8 * p.strength, 0.3 + 0.95 * p.strength, 0.6 + 0.6 * p.strength);
      o.renderOrder = 80 - camera.position.distanceTo(u.uFoot.value) * 0.1;
    });
  }
}
