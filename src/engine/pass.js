// Small helpers around three.js: full-screen passes and render targets.
import * as THREE from '../../lib/three.module.js';
import { HEAD, VERT_SCREEN } from './glsl.js';

const quad = new THREE.BufferGeometry();
quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

/** One full-screen shader pass. */
export class ScreenPass {
  constructor(fragmentShader, uniforms, extra = {}) {
    this.material = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT_SCREEN, fragmentShader: HEAD + fragmentShader, uniforms, depthTest: false, depthWrite: false, ...extra });
    this.mesh = new THREE.Mesh(quad, this.material); this.mesh.frustumCulled = false;
    this.scene = new THREE.Scene(); this.scene.add(this.mesh);
  }
  render(renderer, target) { renderer.setRenderTarget(target); renderer.render(this.scene, cam); }
}

export function target(w, h, opts = {}) {
  return new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false, ...opts });
}

export function shaderMaterial(vertexShader, fragmentShader, uniforms, extra = {}) {
  return new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader, fragmentShader: HEAD + fragmentShader, uniforms, ...extra });
}

const kept = new Set();
/**
 * Throws a material away, but keeps the first one of every shader. three.js forgets a compiled shader when its last material is gone, and
 * compiling the long ones again at every change of the case would make the learner wait.
 */
export function retire(material) {
  const key = material.vertexShader + material.fragmentShader + JSON.stringify(material.defines || 0);
  if (kept.has(key)) material.dispose(); else kept.add(key);
}
