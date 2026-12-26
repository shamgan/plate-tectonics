// Small clouds of dust that rise where the ground shakes: soft discs that always face the viewer. live.puffs = [{ x, z, size, delay }], live.shaking(t) = seconds.
import * as THREE from '../../lib/three.module.js';
import { shaderMaterial } from './pass.js';
import { HAZE, LIGHTING } from './glsl.js';

const LIFE = 4.6;
const VERT = /* glsl */`
precision highp float; uniform mat4 viewMatrix, projectionMatrix; uniform vec4 uBlock; uniform sampler2D uHeight; uniform float uSince; in vec2 position; in vec4 puff; out vec3 vP; out float vAge; out float vFar;
void main() {
  float age = (uSince - puff.w) / ${LIFE.toFixed(1)}, grow = 1.0 - exp(-max(age, 0.0) * 4.2), size = puff.z * (0.35 + 0.95 * grow); vAge = age; vP = vec3(position, puff.x * 7.3 + puff.y * 3.1);
  vec2 uv = vec2((puff.x - uBlock.x) / (uBlock.y - uBlock.x), -puff.y / uBlock.z); vec3 c = vec3(puff.x + 0.03 * age, textureLod(uHeight, uv, 0.0).x + size * (0.42 + 0.35 * grow), puff.y);
  vec4 v = viewMatrix * vec4(c, 1.0); v.xy += position * vec2(1.25, 0.8) * size; vFar = length(v.xyz); gl_Position = age <= 0.0 || age >= 1.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * v;
}`;
const FRAG = LIGHTING + HAZE + /* glsl */`
in vec3 vP; in float vAge, vFar; out vec4 outColor;
void main() {
  float r = length(vP.xy), n = texture(uNoise, vP.xy * 0.13 + vP.z + vAge * 0.05).r * 0.6 + texture(uNoise, vP.xy * 0.37 + vP.z * 1.7 - vAge * 0.09).g * 0.4;
  float a = smoothstep(1.0, 0.25, r + (0.5 - n) * 1.1) * smoothstep(0.0, 0.10, vAge) * pow(1.0 - vAge, 1.3) * 0.62; if (a < 0.004) discard;
  vec3 c = vec3(0.60, 0.50, 0.385) * (uSunCol * (0.30 + 0.26 * smoothstep(-0.7, 0.8, vP.y - vP.x * 0.6 + n)) + uSkyCol * 0.62); outColor = vec4(haze(c, vFar, 0.1) * a, a);
}`;

export class Puffs {
  constructor(uniforms) { this.group = new THREE.Group(); this.base = uniforms; this.since = { value: -1 }; }
  setScene(live) {
    for (const o of [...this.group.children]) { o.geometry.dispose(); o.material.dispose(); this.group.remove(o); } const list = live.puffs || []; this.end = Math.max(0, ...list.map((p) => p.delay)) + LIFE; if (!list.length) return;
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2)); g.setIndex([0, 1, 2, 0, 2, 3]); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e3);
    g.setAttribute('puff', new THREE.InstancedBufferAttribute(Float32Array.from(list.flatMap((p) => [p.x, p.z, p.size, p.delay])), 4));
    const m = new THREE.Mesh(g, shaderMaterial(VERT, FRAG, { ...this.base, uSince: this.since }, { side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor })); m.frustumCulled = false; m.renderOrder = 66; this.group.add(m);
  }
  update(seconds) { this.since.value = seconds; this.group.visible = seconds > 0 && seconds < this.end; }
}
