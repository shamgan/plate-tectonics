// Melt is drawn into a small map of the section first (r = body of drops and chambers, g = glow around them, b = cracks). The section shader then breaks the shapes up
// with the grain of the rock, so melt sits IN the rock and lights it.
import * as THREE from '../../lib/three.module.js';
import { MAX_MELT } from './frame.js';
import { shaderMaterial, target } from './pass.js';

const VERT = /* glsl */`
precision highp float; uniform vec4 uMeltBox, uMeltFlow; uniform float uThin; in vec2 position; in vec4 drop; out vec2 vP; out vec4 vD;
void main() {
  vec4 d = drop; if (d.w < 0.0) d.z = max(d.z, uThin * mix(0.8, 1.25, fract(d.y * 37.0)));      // a crack is never thinner than about 1.5 pixels, or it would fall apart into dots
  float ext = d.z * 2.0 + 0.10; vP = position * ext; vD = d;
  vec2 o = vP;
  if (uMeltFlow.z > 0.0) {                                                    // melt that seeps toward one point: the drops are drawn out along their way
    vec2 way = normalize(uMeltFlow.xy - drop.xy + vec2(0.0, 0.10)); float k = 1.0 + uMeltFlow.z * smoothstep(0.0, 0.15, uMeltFlow.y - drop.y);
    o = way * vP.y * k + vec2(way.y, -way.x) * vP.x;
  }
  vec2 p = (drop.xy + o - uMeltBox.xy) / uMeltBox.zw; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
const FRAG = /* glsl */`
in vec2 vP; in vec4 vD; out vec4 outColor;
void main() {
  float r = length(vP * vec2(1.12, 0.86)), k = r / (vD.z * 1.9);              // taller than wide: it is rising
  float body = k < 1.0 ? (1.0 - k * k) * (1.0 - k * k) : 0.0;
  float g = exp(-r * r / (0.0012 + vD.z * 0.028)) * vD.z * 7.0 * (1.0 - smoothstep(0.7, 1.0, r / (vD.z * 2.0 + 0.10)));
  outColor = vec4(vD.w > 0.0 ? body * vD.w : 0.0, g * abs(vD.w), vD.w < 0.0 ? -body * vD.w : 0.0, 1.0);        // negative strength marks cracks
}`;

export class MeltMap {
  constructor(renderer, uniforms, size) {
    this.renderer = renderer; this.box = uniforms.uMeltBox.value; this.rt = target(size, size); uniforms.uMelt.value = this.rt.texture;
    this.thin = { value: 0 }; this.max = MAX_MELT; this.data = new Float32Array(this.max * 4);
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2)); g.setIndex([0, 1, 2, 0, 2, 3]);
    this.attr = new THREE.InstancedBufferAttribute(this.data, 4); this.attr.setUsage(THREE.DynamicDrawUsage); g.setAttribute('drop', this.attr); this.geo = g;
    const m = shaderMaterial(VERT, FRAG, { uMeltBox: uniforms.uMeltBox, uThin: this.thin, uMeltFlow: uniforms.uMeltFlow }, { transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e3); const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; this.scene = new THREE.Scene(); this.scene.add(mesh); this.cam = new THREE.OrthographicCamera();
    this.clear = new THREE.Color(0);
  }
  /** True when the picture was zoomed so far that the width of the cracks has to be adapted. */
  tooThin(px) { return this.box.x < 90 && Math.abs(px * 0.72 / (this.thin.value || 1e-9) - 1) > 0.12; }
  render(frame, px = 0) {
    this.thin.value = px * 0.72;
    let n = 0, x0 = 99, x1 = -99, y0 = 99, y1 = -99; const d = this.data;
    for (const m of frame.melt) for (let i = 0; i < m.count && n < this.max; i++, n++) {
      const x = m.pts[i * 3], y = m.pts[i * 3 + 1], r = m.pts[i * 3 + 2];
      d[n * 4] = x; d[n * 4 + 1] = y; d[n * 4 + 2] = Math.max(r, 1e-4); d[n * 4 + 3] = m.kind === 'dike' ? -m.intensity : m.intensity;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (!n) { this.box.set(0, 0, 1e-3, 1e-3); this.box.x = 99; return; }
    this.box.set(x0 - 0.2, y0 - 0.2, x1 - x0 + 0.4, y1 - y0 + 0.4);
    this.geo.instanceCount = n; this.attr.needsUpdate = true;
    const r = this.renderer, a = r.getClearAlpha(); r.setRenderTarget(this.rt); r.setClearColor(this.clear, 0); r.clear(true, false, false); r.render(this.scene, this.cam); r.setClearAlpha(a);
  }
}
