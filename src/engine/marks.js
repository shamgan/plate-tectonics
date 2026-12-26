// Permanent dots at past earthquake foci. They sit on the cut face, belong to a rock point and travel with it (frame.marks = [{x, y, size}]).
import * as THREE from '../../lib/three.module.js';
import { retire, shaderMaterial } from './pass.js';

const VERT = /* glsl */`
precision highp float; uniform mat4 viewMatrix, projectionMatrix; uniform vec2 uView; in vec2 position; in vec3 mark; out vec2 vP; out vec3 vW;
void main() {
  vec4 c = projectionMatrix * viewMatrix * vec4(mark.xy, 0.0, 1.0);
  float px = 0.030 * projectionMatrix[1][1] / c.w * uView.y * 0.5, grow = max(1.0, uView.x / px);     // never smaller than uView.x pixels, also on a phone
  vW = vec3(mark.xy + position * 0.045 * grow * mark.z, 0.0); vP = position * 1.5; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
}`;
const FRAG = /* glsl */`
in vec2 vP; in vec3 vW; out vec4 outColor;
void main() {
  if (vW.x < uBlock.x || vW.x > uBlock.y || vW.y < uBlock.w) discard;
  float r = length(vP), e = fwidth(r), dot_ = 1.0 - smoothstep(0.62 - e, 0.62 + e, r), rim = 1.0 - smoothstep(1.0 - e, 1.0 + e, r);
  float a = max(dot_, rim * 0.72); outColor = vec4(mix(vec3(0.015, 0.022, 0.030), vec3(1.15, 1.28, 1.40), dot_) * a, a);
}`;

export class Marks {
  constructor(uniforms) { this.group = new THREE.Group(); this.view = { value: new THREE.Vector2(3.2, 700) }; this.uniforms = uniforms; }
  setScene(scene) {
    for (const o of [...this.group.children]) { o.geometry.dispose(); retire(o.material); this.group.remove(o); } this.mesh = null;
    const n = scene.spec.marks || 0; if (!n) return;
    this.data = new Float32Array(n * 3); this.attr = new THREE.InstancedBufferAttribute(this.data, 3); this.attr.setUsage(THREE.DynamicDrawUsage);
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2)); g.setIndex([0, 1, 2, 0, 2, 3]); g.setAttribute('mark', this.attr);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e3);
    this.mesh = new THREE.Mesh(g, shaderMaterial(VERT, FRAG, { uBlock: this.uniforms.uBlock, uView: this.view }, { transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 46; this.group.add(this.mesh);
  }
  update(frame, height, pixelRatio) {
    this.view.value.set(3.2 * pixelRatio, height); if (!this.mesh) return; let n = 0;
    for (const m of frame.marks) if (m.size > 0) { this.data[n * 3] = m.x; this.data[n * 3 + 1] = m.y; this.data[n * 3 + 2] = m.size; n++; }
    this.mesh.geometry.instanceCount = n; this.mesh.visible = n > 0; this.attr.needsUpdate = true;
  }
}
