// Bright, quiet surroundings: soft sky gradient and the table the block stands on, with its soft shadow.
import * as THREE from '../../lib/three.module.js';
import { ScreenPass } from './pass.js';

const FRAG = /* glsl */`
uniform mat4 uInvView; uniform vec4 uProj; uniform vec3 cameraPosition;       // uProj: tan(fov/2)*aspect, tan(fov/2), offsets
in vec2 vUV; out vec4 outColor;
float erfA(float x) { float s = sign(x), a = abs(x); x = 1.0 + (0.278393 + (0.230389 + 0.078108 * (a * a)) * a) * a; x *= x; return s - s / (x * x); }
float slab(float p, float a, float b, float s) { return 0.5 * (erfA((b - p) / s) - erfA((a - p) / s)); }
void main() {
  vec3 d = normalize((uInvView * vec4((vUV.x * 2.0 - 1.0 + uProj.z) * uProj.x, (vUV.y * 2.0 - 1.0 + uProj.w) * uProj.y, -1.0, 0.0)).xyz);
  float g = texture(uNoise, vUV * vec2(0.35, 0.22) + 0.1).r;
  // quiet sky: white haze low down, soft blue above; the table fades into the same haze, so there is no horizon line
  vec3 c = mix(vec3(1.40, 1.44, 1.46), vec3(0.36, 0.66, 1.12), smoothstep(-0.12, 0.62, d.y * 0.45 + (vUV.y - 0.45) * 0.80)) + (g - 0.5) * 0.04;
  if (d.y < -0.002) {
    float t = (uBlock.w - cameraPosition.y) / d.y; vec3 p = cameraPosition + d * t;
    float sh = 0.0;                                                           // the shadow gets wider and fainter with the height of the block above the table
    for (int i = 0; i < 4; i++) {
      float h = 0.15 + float(i) * 0.75; vec2 o = -uSun.xz / uSun.y * h * 0.55; float s = 0.10 + h * 0.55;
      sh += slab(p.x, uBlock.x + o.x, uBlock.y + o.x, s) * slab(p.z, -uBlock.z + o.y, o.y, s) * (i == 0 ? 0.34 : 0.19);
    }
    float contact = slab(p.x, uBlock.x, uBlock.y, 0.12) * slab(p.z, -uBlock.z, 0.0, 0.12);
    vec3 ground = vec3(1.42, 1.40, 1.35) * mix(vec3(1.0), vec3(0.34, 0.37, 0.43), saturate(sh)) * (1.0 - 0.35 * contact);
    c = mix(ground, c, max(smoothstep(0.42, 0.04, -d.y), smoothstep(0.45, 1.0, vUV.y)) * (1.0 - 0.5 * saturate(sh)));
  }
  outColor = vec4(c, 1.0);
}`;

export class Backdrop {
  constructor(uniforms) {
    this.u = { ...uniforms, uInvView: { value: new THREE.Matrix4() }, uProj: { value: new THREE.Vector4() }, cameraPosition: { value: new THREE.Vector3() } };
    this.pass = new ScreenPass(FRAG, this.u);
  }
  render(renderer, target, camera) {
    this.u.uInvView.value.copy(camera.matrixWorld); const e = camera.projectionMatrix.elements;
    this.u.uProj.value.set(1 / e[0], 1 / e[5], e[8], e[9]); this.u.cameraPosition.value.copy(camera.position);
    this.pass.render(renderer, target);
  }
}
