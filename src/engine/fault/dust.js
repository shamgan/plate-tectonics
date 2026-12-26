// Dust of the earthquake: a low curtain that jumps up along the torn fault, and clouds on slopes where stones break loose. A short ray march
// through soft 3-D noise; the density depends only on the time since the rupture, so the slider can go back and forth.
import * as THREE from '../../../lib/three.module.js';
import { shaderMaterial } from '../pass.js';
import { HAZE, LIGHTING } from '../glsl.js';
import { SLIP_GLSL } from '../../kin/strikeslip.js';

const VERT = /* glsl */`
precision highp float; uniform mat4 viewMatrix, projectionMatrix; uniform vec3 uLow, uHigh; in vec3 position; out vec3 vW;
void main() { vW = mix(uLow, uHigh, position); gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }`;
const FRAG = LIGHTING + HAZE + SLIP_GLSL + /* glsl */`
uniform vec3 cameraPosition, uLow, uHigh; uniform highp sampler3D uSmoke; uniform sampler2D uGround; uniform vec2 uGrid; uniform vec4 uPuff; uniform int uSteps; uniform mat4 viewMatrix, projectionMatrix;   // uPuff: x, height, z, size (0 = the curtain along the fault)
in vec3 vW; out vec4 outColor;
float landY(vec3 p) { float side = p.x < 0.0 ? -1.0 : 1.0; vec2 uv = vec2((p.x - uBlock.x) / (uBlock.y - uBlock.x), -(p.z - slipOf(side, vec3(p.x, 0.0, p.z))) / uBlock.z); if (uv.y < 0.0 || uv.y > 1.0 || uv.x < 0.0 || uv.x > 1.0) return -9.0; return textureLod(uGround, (uv * uGrid + 0.5) / (uGrid + 1.0), 0.0).x; }
float density(vec3 p, float up, bool fine) {
  float q, d, H, amount;
  if (uPuff.w == 0.0) {
    q = brokenFor(p.z); if (q <= 0.0) return 0.0;
    float patchy = 0.45 + 0.9 * textureLod(uNoise, vec2(p.z * 0.23, 0.7), 0.0).r; H = (0.045 + 0.200 * (1.0 - exp(-q * 0.8))) * patchy; float wide = (0.035 + 0.115 * sqrt(q)) * patchy;
    d = length(vec2((p.x - 0.045 * q * (0.3 + up * 4.0)) / wide, max(up, 0.0) / H)); amount = smoothstep(0.0, 0.25, q) * exp(-q * 0.50) * smoothstep(8.5, 5.0, q) * 1.2;
  } else {
    vec3 c = p - uPuff.xyz; q = uSlip.w - distance(uPuff.xyz, uFocus) / uSlip2.y - 0.15; if (q <= 0.0) return 0.0;
    float r = uPuff.w * (0.35 + 0.65 * (1.0 - exp(-q * 0.9))); d = length(vec3(c.x - 0.05 * q, max(up, 0.0) * 1.7, c.z) / r); amount = smoothstep(0.0, 0.4, q) * exp(-q * 0.50) * smoothstep(8.0, 4.5, q) * 0.85;
  }
  if (d > 1.7) return 0.0;
  vec3 s = vec3(p.x - 0.05 * q, p.y - 0.045 * q, p.z) + uPuff.w; float shape = 1.0 - d + (textureLod(uSmoke, s * 2.3, 0.0).r - 0.5) * 1.15 + (textureLod(uSmoke, s * 5.7 + vec3(0.0, -q * 0.04, 0.0), 0.0).r - 0.5) * 0.65;
  if (fine) shape += (textureLod(uSmoke, s * 13.0, 0.0).r - 0.5) * 0.35;
  return smoothstep(0.05, 0.85, shape) * amount;
}
void main() {
  vec3 ro = cameraPosition, rd = normalize(vW - ro), ta = (uLow - ro) / rd, tb = (uHigh - ro) / rd, lo = min(ta, tb), hi = max(ta, tb);
  float t0 = max(max(max(lo.x, lo.y), lo.z), 0.0), t1 = min(min(hi.x, hi.y), hi.z); if (t1 <= t0) discard;
  float ds = min((t1 - t0) / float(uSteps), 0.05), t = t0 + ds * hash1(gl_FragCoord.xy), T = 1.0, mean = 0.0, seen = 0.0; ds = (t1 - t0) / float(uSteps); vec3 sum = vec3(0.0);
  for (int i = 0; i < uSteps && t < t1; i++, t += ds) {
    vec3 p = ro + rd * t; float up = p.y - landY(p); if (up > 5.0) up = p.y; if (up < -0.006) break;
    float d = density(p, up, true); if (d < 0.003) continue;
    float sh = density(p + uSun * 0.05, up + uSun.y * 0.05, false), k = 1.0 - exp(-d * ds * 20.0);
    vec3 c = vec3(0.60, 0.475, 0.345) * (uSunCol * (exp(-sh * 1.7) * 0.62 + 0.10) + uSkyCol * 0.62); sum += T * k * c; mean += T * k * t; seen += T * k; T *= 1.0 - k; if (T < 0.03) break;
  }
  float a = 1.0 - T; if (a < 0.004) discard;
  vec4 clip = projectionMatrix * viewMatrix * vec4(ro + rd * (mean / max(seen, 1e-4)), 1.0); gl_FragDepth = clip.z / clip.w * 0.5 + 0.5;
  outColor = vec4(haze(sum / a, t0, 0.5) * a, a);
}`;

export class Dust {
  constructor(uniforms, smoke, tier, ground, sites, block, reach) {
    this.group = new THREE.Group(); this.steps = { value: Math.round(tier.plumeSteps * 0.9) }; this.parts = []; const g = new THREE.BoxGeometry(1, 1, 1); g.translate(0.5, 0.5, 0.5); this.geometry = g;
    const add = (puff, low, high) => {
      const u = { ...uniforms, uSmoke: { value: smoke }, uGround: ground.u.uGround, uGrid: ground.u.uGrid, uSteps: this.steps, uPuff: { value: new THREE.Vector4(...puff) }, uLow: { value: new THREE.Vector3(...low) }, uHigh: { value: new THREE.Vector3(...high) } };
      const m = new THREE.Mesh(g, shaderMaterial(VERT, FRAG, u, { side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor })); m.frustumCulled = false; m.renderOrder = 60; this.group.add(m); this.parts.push(m);
    };
    add([0, 0, 0, 0], [-0.62, -0.03, -block.D - reach], [1.0, 0.42, reach]);
    for (const s of sites) add([s.x, s.h, s.z, s.size], [s.x - s.size, s.h - s.size * 0.8, s.z - s.size], [s.x + s.size * 1.6, s.h + s.size, s.z + s.size]);
  }
  update(tau) { this.group.visible = tau > 0 && tau < 11; }
  dispose() { this.geometry.dispose(); this.parts.forEach((m) => m.material.dispose()); }
}
