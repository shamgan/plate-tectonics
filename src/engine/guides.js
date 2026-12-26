// Thin dashed lines of the same width everywhere: marks that a scene lays into the picture (calm sea level, first water line).
// scene.live.guides = [{ on: t from which it is drawn, pts: [[x, y, z], ...], drape: true = lies on the ground, or on the water where water stands }].
import * as THREE from '../../lib/three.module.js';
import { shaderMaterial } from './pass.js';

const VERT = /* glsl */`
precision highp float; precision highp int; uniform mat4 viewMatrix, projectionMatrix; uniform vec4 uBlock; uniform sampler2D uHeight, uTide; uniform vec3 uPen; uniform bool uDrape;     // uPen = half width in pixels, picture size
in vec2 position; in vec4 a, b; out vec2 vLine; out float vSide;               // a, b = ends of one piece: x, y, z, way along the line
vec4 onScreen(vec3 p) {
  if (uDrape) { vec2 uv = clamp(vec2((p.x - uBlock.x) / (uBlock.y - uBlock.x), -p.z / uBlock.z), 0.0, 1.0); p.y = max(textureLod(uHeight, uv, 0.0).x, textureLod(uTide, uv, 0.0).x) + 0.004; }
  return projectionMatrix * viewMatrix * vec4(p, 1.0);
}
void main() {
  vec4 p = onScreen(a.xyz), q = onScreen(b.xyz); vec2 d = (q.xy / q.w - p.xy / p.w) * uPen.yz; d = length(d) > 1e-6 ? normalize(d) : vec2(1.0, 0.0);
  vec4 c = mix(p, q, position.x); c.xy += vec2(-d.y, d.x) * position.y * uPen.x * 2.0 / uPen.yz * c.w; c.z -= 0.0012 * c.w;
  vLine = vec2(mix(a.w, b.w, position.x), 0.0); vSide = position.y; gl_Position = c;
}`;
const FRAG = /* glsl */`
in vec2 vLine; in float vSide; uniform float uShow; out vec4 outColor;
void main() {
  float w = fwidth(vLine.x), f = abs(fract(vLine.x) - 0.5) * 2.0, dash = 1.0 - smoothstep(0.60 - w * 2.0, 0.60 + w * 2.0, f), core = 1.0 - smoothstep(0.42, 0.62, abs(vSide));
  float k = dash * uShow * mix(0.42, 1.0, core) * (1.0 - smoothstep(0.86, 1.0, abs(vSide))); if (k < 0.01) discard;
  outColor = vec4(mix(vec3(0.02, 0.05, 0.08), vec3(1.7), core) * k, k);          // white with a dark rim: readable on sand, on water and in front of the sky
}`;

export class Guides {
  constructor(uniforms) { this.group = new THREE.Group(); this.base = uniforms; this.pen = { value: new THREE.Vector3(2, 1, 1) }; }
  setScene(live) {
    for (const o of [...this.group.children]) { o.geometry.dispose(); o.material.dispose(); this.group.remove(o); } this.list = [];
    for (const g of live.guides || []) {
      const n = g.pts.length - 1, a = new Float32Array(n * 4), b = new Float32Array(n * 4); let way = 0;
      for (let i = 0; i < n; i++) { const p = g.pts[i], q = g.pts[i + 1], l = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) / (g.dash || 0.075); a.set([...p, way], i * 4); way += l; b.set([...q, way], i * 4); }
      const geo = new THREE.InstancedBufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 1, -1, 1, 1, 0, 1]), 2)); geo.setIndex([0, 1, 2, 0, 2, 3]); geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e3); geo.setAttribute('a', new THREE.InstancedBufferAttribute(a, 4)); geo.setAttribute('b', new THREE.InstancedBufferAttribute(b, 4));
      const show = { value: 0 }, m = new THREE.Mesh(geo, shaderMaterial(VERT, FRAG, { uBlock: this.base.uBlock, uHeight: this.base.uHeight, uTide: this.base.uTide, uPen: this.pen, uDrape: { value: !!g.drape }, uShow: show }, { side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
      m.frustumCulled = false; m.renderOrder = 70; this.group.add(m); this.list.push({ m, show, on: g.on });
    }
  }
  /** w, h = picture in pixels. */
  update(t, w, h) { this.pen.value.set(Math.max(h / 330, 1.7), w, h); for (const g of this.list) { g.show.value = g.on <= 0 ? 0.9 : Math.min(Math.max((t - g.on) / 0.012, 0), 1) * 0.9; g.m.visible = g.show.value > 0; } }
}
