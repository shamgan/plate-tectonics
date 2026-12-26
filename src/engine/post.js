// Finishing: glow of very bright spots, film-like tone curve, a touch of vignette, dither against banding.
import * as THREE from '../../lib/three.module.js';
import { ScreenPass, target } from './pass.js';

const BRIGHT = /* glsl */`uniform sampler2D uSrc; uniform vec2 uPx; in vec2 vUV; out vec4 outColor;
void main() { vec3 c = vec3(0.0); for (int i = 0; i < 4; i++) { vec2 o = vec2(float(i & 1) * 2.0 - 1.0, float(i >> 1) * 2.0 - 1.0); c += min(texture(uSrc, vUV + o * uPx).rgb, vec3(12.0)); } c *= 0.25; float l = max(c.r, max(c.g, c.b)); outColor = vec4(c * smoothstep(1.25, 2.6, l), 1.0); }`;
const BLUR = /* glsl */`uniform sampler2D uSrc; uniform vec2 uPx; in vec2 vUV; out vec4 outColor;
void main() { vec3 c = texture(uSrc, vUV).rgb * 0.227; float w[4] = float[](0.194, 0.121, 0.054, 0.016); for (int i = 0; i < 4; i++) { vec2 o = uPx * (float(i) * 1.5 + 1.0); c += (texture(uSrc, vUV + o).rgb + texture(uSrc, vUV - o).rgb) * w[i]; } outColor = vec4(c, 1.0); }`;
const FINAL = /* glsl */`uniform sampler2D uSrc, uGlow; uniform float uExposure; in vec2 vUV; out vec4 outColor;
vec3 aces(vec3 c) { // Stephen Hill's fit of the ACES film curve
  c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
  return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c, 0.0, 1.0);
}
void main() {
  vec3 c = texture(uSrc, vUV).rgb + texture(uGlow, vUV).rgb * 0.55;
  vec2 q = vUV - 0.5; c *= 1.0 - dot(q, q) * 0.22;
  c = max(c, 0.0) * uExposure; float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); c = max(mix(vec3(l), c, 1.07), 0.0); c *= pow(max(l, 1e-4) / 0.32, 0.10);     // a little more colour and contrast
  c = aces(c);
  c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  c += (hash1(gl_FragCoord.xy) - 0.5) / 255.0;
  outColor = vec4(c, 1.0);
}`;

export class Post {
  constructor() {
    this.bright = new ScreenPass(BRIGHT, { uSrc: { value: null }, uPx: { value: new THREE.Vector2() } });
    this.blur = new ScreenPass(BLUR, { uSrc: { value: null }, uPx: { value: new THREE.Vector2() } });
    this.final = new ScreenPass(FINAL, { uSrc: { value: null }, uGlow: { value: null }, uExposure: { value: 1.0 } });
    this.a = target(4, 4); this.b = target(4, 4);
  }
  resize(w, h) { this.a.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2)); this.b.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2)); }
  render(renderer, src, out) {
    const w = this.a.width, h = this.a.height;
    this.bright.material.uniforms.uSrc.value = src.texture; this.bright.material.uniforms.uPx.value.set(0.5 / w, 0.5 / h); this.bright.render(renderer, this.a);
    for (const k of [1, 2.6]) {
      this.blur.material.uniforms.uSrc.value = this.a.texture; this.blur.material.uniforms.uPx.value.set(k / w, 0); this.blur.render(renderer, this.b);
      this.blur.material.uniforms.uSrc.value = this.b.texture; this.blur.material.uniforms.uPx.value.set(0, k / h); this.blur.render(renderer, this.a);
    }
    this.final.material.uniforms.uSrc.value = src.texture; this.final.material.uniforms.uGlow.value = this.a.texture; this.final.render(renderer, out);
  }
}
