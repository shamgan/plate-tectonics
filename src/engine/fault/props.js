// Things that stand on the ground and are carried by it: date palms, acacias, boulders. All copies of one kind are drawn together.
// Their place comes from the same motion as the ground (carry() of the point they stand on). They throw real shadows: every frame in which they
// move, they are drawn once more, flattened along the sun's rays, into a map that the ground shader reads.
import * as THREE from '../../../lib/three.module.js';
import { shaderMaterial, target } from '../pass.js';
import { HAZE, LIGHTING } from '../glsl.js';
import { makeRng } from '../../kin/util.js';
import { CARRY } from './ground.js';

const VERT = (shadow) => /* glsl */`
precision highp float; precision highp int;
uniform mat4 viewMatrix, projectionMatrix; uniform vec4 uBlock; uniform vec3 uSun; uniform float uTime, uSway;
in vec3 position, normal; in vec4 look; in vec2 uv; in vec4 place, form;       // look: part, flexibility, shade, tint; place: x, height, z, size; form: turn, seed, lean, 0
out vec3 vN, vW; out vec4 vLook; out vec2 vUV; out float vSeed;
${CARRY}
void main() {
  float side = place.x < 0.0 ? -1.0 : 1.0, c = cos(form.x), s = sin(form.x); vec3 p = position; p.x += form.z * p.y; mat3 turn = mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
  vec3 q = turn * p * place.w, foot = place.xyz, base = ${shadow ? 'foot' : 'carry(side, foot)'};
  // breeze, and the shaking while the waves pass
  float d = distance(foot, uFocus), k = uSlip.w - d / uSlip2.y, shake = k <= 0.0 ? 0.0 : smoothstep(0.0, 0.12, k) * exp(-k * 0.95);
  float a = look.y * place.w * (0.020 * sin(uTime * 1.7 + form.y * 40.0 + position.y * 2.0) + 0.17 * shake * sin(k * 21.0 + form.y * 9.0) + 0.06 * shake * sin(k * 47.0 + form.y * 30.0));
  float b2 = look.y * place.w * (0.014 * sin(uTime * 1.3 + form.y * 70.0) + 0.09 * shake * sin(k * 17.0 + form.y * 5.0)); q += vec3(a, -abs(a) * 0.15, b2);
  vec3 w = base + q; vN = turn * normal; vLook = look; vUV = uv; vSeed = form.y; vW = w;
  ${shadow
    ? 'vec2 g = w.xz - uSun.xz / uSun.y * (w.y - foot.y); gl_Position = vec4((g.x - uBlock.x) / (uBlock.y - uBlock.x) * 2.0 - 1.0, -g.y / uBlock.z * 2.0 - 1.0, 0.0, 1.0);'
    : 'gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);'}
}`;

const LEAF = /* glsl */`
uniform sampler2D uLeaf; in vec4 vLook; in vec2 vUV;
/** Sharp leaf edges close by; from far away, where leaves are smaller than a pixel, the share of the pixel that they cover. */
float leafAlpha() {
  if (vLook.x < 1.5) return 1.0; vec2 s = vec2(textureSize(uLeaf, 0)), dx = dFdx(vUV) * s, dy = dFdy(vUV) * s; float lod = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy)))), a = texture(uLeaf, vUV).a;
  return mix(saturate((a - 0.45) / max(fwidth(a), 0.02) + 0.5), min(a * (vLook.x < 3.5 ? 2.1 : 1.5), 1.0), smoothstep(0.3, 1.3, lod));
}
`;
// parts: 0 trunk, 1 stone, 2 palm frond, 3 dry frond, 4 acacia leaves, 5 bush
const FRAG = LIGHTING + HAZE + LEAF + /* glsl */`
uniform vec3 cameraPosition; in vec3 vN, vW; in float vSeed; out vec4 outColor;
void main() {
  float a = leafAlpha(); if (a <= 0.03) discard;
  vec4 leaf = texture(uLeaf, vUV); vec3 V = normalize(cameraPosition - vW), n = normalize(vN); if (vLook.x > 1.5 && dot(n, V) < 0.0) n = -n;
  float part = vLook.x, var = fract(vSeed * 7.31 + vLook.w * 3.7); vec3 c, light;
  if (part < 0.5) { float ring = texture(uNoise, vec2(vUV.x * 0.5 + vSeed, vUV.y * 1.9)).g, scale = abs(fract(vUV.y * 11.0 + step(0.5, fract(vUV.x * 3.0)) * 0.5) - 0.5) * 2.0; c = mix(vec3(0.115, 0.082, 0.056), vec3(0.260, 0.198, 0.142), ring * 0.7 + 0.3 * scale) * (0.65 + 0.45 * scale); light = lightFrom(uSun, n, vLook.z, vLook.z); }
  else if (part < 1.5) { float g = texture(uNoise, vW.xz * 3.0 + vW.y * 2.0 + vSeed).g, g2 = texture(uNoise, vW.xy * 11.0 + vSeed).r; c = mix(mix(vec3(0.200, 0.150, 0.108), vec3(0.345, 0.268, 0.188), var), vec3(0.150, 0.110, 0.080), smoothstep(0.4, 0.7, g)) * (0.65 + 0.7 * g2); light = lightFrom(uSun, normalize(n + (vec3(g, g2, g) - 0.5) * 0.7), 1.0, vLook.z); }
  else {
    vec3 green = part < 2.5 ? mix(vec3(0.078, 0.098, 0.040), vec3(0.128, 0.140, 0.064), var) : part < 3.5 ? vec3(0.235, 0.165, 0.090) : part > 4.5 ? mix(vec3(0.150, 0.138, 0.078), vec3(0.270, 0.225, 0.142), var) : mix(vec3(0.062, 0.078, 0.028), vec3(0.108, 0.112, 0.046), var);
    c = green * (0.45 + 1.1 * leaf.g); float nl = dot(n, uSun), wrap = saturate((nl + 0.30) / 1.30), through = saturate(-dot(V, uSun) * 0.5 + 0.35) * (part < 3.5 ? 0.55 : 0.35);
    light = uSunCol * (wrap + through * saturate(0.6 - nl * 0.5)) * vLook.z * vLook.z + (uSkyCol * (0.55 + 0.45 * n.y) + uGroundCol * 0.5) * (0.25 + 0.75 * vLook.z);
    c += vec3(0.20, 0.20, 0.17) * pow(saturate(dot(reflect(-uSun, n), V)), 9.0) * 0.18 * vLook.z;
  }
  outColor = vec4(haze(c * light, distance(cameraPosition, vW), vW.y), a);
}`;
const FRAG_SHADOW = LEAF + /* glsl */`out vec4 outColor; void main() { float a = leafAlpha(); if (a < 0.03) discard; outColor = vec4(a); }`;

/** Leaf pictures: left half = palm frond (base at the bottom), upper right = spray of small acacia leaves. */
function leafTexture(aniso) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 512; const g = c.getContext('2d'), rng = makeRng(5); g.clearRect(0, 0, 512, 512); g.lineCap = 'round';
  for (let i = 0; i < 74; i++) for (const s of [-1, 1]) {                    // leaflets stand like the barbs of a feather
    const k = i / 74, y = 505 - k * 455, len = 118 * Math.min(1, 0.35 + k * 3.2) * Math.pow(1 - k, 0.45) + 14, lift = 0.35 + 0.75 * k + (rng() - 0.5) * 0.16, v = 95 + rng() * 120;
    g.strokeStyle = `rgb(${v * 0.9 | 0},${v | 0},${v * 0.7 | 0})`; g.lineWidth = 3.3 - 1.2 * k; g.beginPath(); g.moveTo(128, y); g.quadraticCurveTo(128 + s * len * 0.55, y - len * lift * 0.45, 128 + s * Math.min(len, 122), y - len * lift * 0.75 + 5 + rng() * 6); g.stroke();
  }
  g.strokeStyle = 'rgb(190,205,150)'; g.lineWidth = 5; g.beginPath(); g.moveTo(128, 511); g.lineTo(128, 50); g.stroke();
  for (let i = 0; i < 620; i++) { const a = rng() * 6.283, r = 112 * Math.sqrt(rng()) * (0.75 + 0.25 * Math.sin(a * 5 + 1)), v = 80 + rng() * 150; g.fillStyle = `rgb(${v * 0.9 | 0},${v | 0},${v * 0.6 | 0})`; g.save(); g.translate(384 + Math.cos(a) * r, 128 + Math.sin(a) * r); g.rotate(rng() * 6.283); g.beginPath(); g.ellipse(0, 0, 9 + rng() * 5, 2.6 + rng() * 1.8, 0, 0, 6.283); g.fill(); g.restore(); }
  const t = new THREE.CanvasTexture(c); t.premultiplyAlpha = false; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = aniso; t.colorSpace = THREE.NoColorSpace; t.flipY = true; return t;
}

class Shape {
  constructor() { this.p = []; this.n = []; this.l = []; this.t = []; this.i = []; }
  add(p, n, look, uv) { this.p.push(...p); this.n.push(...n); this.l.push(...look); this.t.push(...uv); return this.p.length / 3 - 1; }
  tube(path, radius, sides, look, wrap = 1) {                                 // path: points from the foot to the top
    const first = this.p.length / 3; let len = 0;
    path.forEach((q, k) => { if (k) len += Math.hypot(q[0] - path[k - 1][0], q[1] - path[k - 1][1], q[2] - path[k - 1][2]); for (let s = 0; s <= sides; s++) { const a = (s / sides) * 6.2831853, r = radius(k / (path.length - 1)); this.add([q[0] + Math.cos(a) * r, q[1], q[2] + Math.sin(a) * r], [Math.cos(a), 0.1, Math.sin(a)], look(k / (path.length - 1)), [(s / sides) * wrap, len]); } });
    for (let k = 0; k < path.length - 1; k++) for (let s = 0; s < sides; s++) { const a = first + k * (sides + 1) + s, b = a + sides + 1; this.i.push(a, b, a + 1, a + 1, b, b + 1); }
  }
  geometry() { const g = new THREE.InstancedBufferGeometry(), f = (a, n) => new THREE.BufferAttribute(new Float32Array(a), n); g.setAttribute('position', f(this.p, 3)); g.setAttribute('normal', f(this.n, 3)); g.setAttribute('look', f(this.l, 4)); g.setAttribute('uv', f(this.t, 2)); g.setIndex(this.i); return g; }
}

/** Date palm, trunk one unit high. crown: seed, number of fronds, length, how far they hang, dry fronds, height of the trunk (a shoot has almost none) */
const CROWNS = [{ seed: 11, fronds: 52, len: 1, hang: 1, dry: 9, trunk: 1 }, { seed: 71, fronds: 40, len: 1.14, hang: 0.72, dry: 15, trunk: 1 }, { seed: 137, fronds: 60, len: 0.86, hang: 1.28, dry: 5, trunk: 1 }], SHOOT = { seed: 29, fronds: 17, len: 1.7, hang: 0.62, dry: 0, trunk: 0.12 };
function palmShape(low, crown) {
  const g = new Shape(), rng = makeRng(crown.seed), fronds = low ? Math.round(crown.fronds * 0.58) : crown.fronds, seg = low ? 4 : 7, T = crown.trunk;
  g.tube(Array.from({ length: 7 }, (_, k) => [0.012 * Math.sin(k * (1 + crown.seed % 3)) * T, (k / 6) * T, 0.010 * Math.cos(k * 1.3 + crown.seed) * T]), (k) => 0.048 * (1 - 0.18 * k) + (k < 0.1 ? 0.018 : 0) + (k > 0.9 ? 0.020 : 0), low ? 6 : 9, (k) => [0, k * k * 0.25, 0.55 + 0.45 * (1 - k), 0], 3);
  for (let i = 0; i < fronds + crown.dry; i++) {
    const dry = i >= fronds, k = dry ? 1 : i / (fronds - 1), a = i * 2.39996 + rng() * 0.3, up = dry ? -1.05 - 0.25 * rng() : 1.32 - 1.75 * crown.hang * Math.pow(k, 0.85) + (rng() - 0.5) * 0.22, len = dry ? 0.34 : (0.48 + 0.14 * rng() - 0.10 * (1 - k)) * crown.len, bend = dry ? 0.5 : (1.05 + 0.5 * k) * (0.6 + 0.4 * crown.hang) * (0.85 + 0.3 * rng());
    let x = 0.03 * T, y = T + 0.03 * (1 - k); const ca = Math.cos(a), sa = Math.sin(a), tilt = (rng() - 0.5) * 0.5, tint = rng(); let e = up, prev = null;
    for (let s = 0; s <= seg; s++) {
      const u = s / seg, w = 0.092 * Math.min(1, 0.4 + u * 4) * (1 - 0.55 * u * u), fold = 0.65, cx = Math.cos(e), cy = Math.sin(e); if (s) { x += (cx * len) / seg; y += (cy * len) / seg; e -= bend / seg; }
      const shade = dry ? 0.55 : Math.min(1, 0.42 + 0.75 * u * (0.6 + 0.4 * (1 - k)) + 0.18 * (1 - k)), look = [dry ? 3 : 2, 0.35 + 0.9 * u, shade, tint], row = [];
      for (const q of [-1, 0, 1]) {                                          // the two halves of a frond hang from the rib like a roof
        const ox = q * w * Math.cos(tilt), oy = -Math.abs(q) * w * fold * cx + q * w * Math.sin(tilt) * 0.5, bx = x + Math.abs(q) * w * fold * cy, n = [ -cy * ca - q * 0.5 * -sa, cx, -cy * sa - q * 0.5 * ca], l = Math.hypot(...n);
        row.push(g.add([bx * ca + ox * -sa, y + oy, bx * sa + ox * ca], n.map((v) => v / l), look, [0.25 + q * 0.245, 0.01 + u * 0.93]));
      }
      if (prev) for (let q = 0; q < 2; q++) g.i.push(prev[q], row[q], prev[q + 1], prev[q + 1], row[q], row[q + 1]); prev = row;
    }
  }
  return g.geometry();
}

/** Umbrella acacia, one unit high. */
function acaciaShape(low) {
  const g = new Shape(), rng = makeRng(31), cards = low ? 34 : 74;
  for (let b = 0; b < 4; b++) { const a = b * 1.57 + rng(), r = 0.28 + 0.2 * rng(); g.tube([[0, 0, 0], [Math.cos(a) * 0.05, 0.28, Math.sin(a) * 0.05], [Math.cos(a) * r * 0.6, 0.56, Math.sin(a) * r * 0.6], [Math.cos(a) * r, 0.80, Math.sin(a) * r]], (k) => 0.036 * (1 - 0.7 * k), 5, () => [0, 0.1, 0.5, 0], 2); }
  for (let i = 0; i < cards; i++) {
    const a = rng() * 6.283, r = Math.sqrt(rng()) * 0.66, h = 0.80 + 0.17 * (1 - (r / 0.66) ** 2) - 0.14 * rng(), s = 0.15 + 0.10 * rng(), c = [Math.cos(a) * r, h, Math.sin(a) * r], ty = rng() * 6.283, tip = (rng() - 0.5) * 1.5, u = [Math.cos(ty), 0, Math.sin(ty)], v = [-Math.sin(ty) * Math.cos(tip), Math.sin(tip), Math.cos(ty) * Math.cos(tip)];
    const n = [Math.cos(a) * r * 1.1, 0.75, Math.sin(a) * r * 1.1], l = Math.hypot(...n), look = [4, 0.5, 0.45 + 0.55 * Math.min(1, (h - 0.66) / 0.26), rng()], id = [];
    for (const [p, q] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) id.push(g.add([0, 1, 2].map((k) => c[k] + (u[k] * p + v[k] * q) * s), n.map((z) => z / l), look, [0.75 + p * 0.235, 0.75 + q * 0.235])); g.i.push(id[0], id[1], id[2], id[0], id[2], id[3]);
  }
  return g.geometry();
}

/** Low desert bush, one unit in radius: a loose ball of twigs and small leaves. */
function shrubShape(low) {
  const g = new Shape(), rng = makeRng(43), cards = low ? 5 : 9;
  for (let i = 0; i < cards; i++) {
    const a = i * 2.4 + rng(), r = 0.42 * Math.sqrt(rng()), h = 0.40 + 0.25 * rng() - r * 0.3, ty = rng() * 6.283, tip = 0.5 + (rng() - 0.5) * 1.7, u = [Math.cos(ty), 0, Math.sin(ty)], v = [-Math.sin(ty) * Math.cos(tip), Math.sin(tip), Math.cos(ty) * Math.cos(tip)], c = [Math.cos(a) * r, h, Math.sin(a) * r], id = [], tint = rng(), size = 0.46 + 0.16 * rng();
    for (const [p, q] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const w = [0, 1, 2].map((k) => c[k] + (u[k] * p + v[k] * q) * size), n = [w[0], 0.6 + Math.max(w[1], 0), w[2]], l = Math.hypot(...n); id.push(g.add(w, n.map((z) => z / l), [5, 0.3, Math.min(1, 0.55 + 0.6 * Math.max(w[1], 0)), tint], [0.75 + p * 0.235, 0.75 + q * 0.235])); }
    g.i.push(id[0], id[1], id[2], id[0], id[2], id[3]);
  }
  return g.geometry();
}

/** Boulder of about one unit radius, half sunk into the ground. */
function rockShape() {
  const g = new Shape(), rng = makeRng(17), s = new THREE.IcosahedronGeometry(1, 1).getAttribute('position'), cache = new Map(), pts = [];
  for (let i = 0; i < s.count; i++) { const p = [s.getX(i), s.getY(i), s.getZ(i)], k = p.map((v) => v.toFixed(3)).join(); if (!cache.has(k)) { const r = 0.72 + 0.5 * rng(); cache.set(k, [p[0] * r * 1.15, p[1] * r * 0.78 + 0.35, p[2] * r]); } pts.push(cache.get(k)); }
  for (let i = 0; i < pts.length; i += 3) { const [a, b, c] = pts.slice(i, i + 3), u = b.map((v, k) => v - a[k]), v = c.map((q, k) => q - a[k]), n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n); for (const p of [a, b, c]) g.i.push(g.add(p, n.map((q) => q / l), [1, 0, Math.min(1, 0.45 + p[1] * 0.6), 0], [0, 0])); }
  return g.geometry();
}

export class Props {
  /** plants = {palms, acacias, rocks}, each a list of {x, z, h, size, turn, seed, lean?}; rolling = number of boulders that a scene moves itself */
  constructor(uniforms, tier, plants, rolling, block) {
    this.u = { ...uniforms, uLeaf: { value: leafTexture(tier.anisotropy) } }; const low = tier.material <= 512, size = low ? 1024 : 2048; this.group = new THREE.Group(); this.flat = new THREE.Scene();
    this.shadow = target(size, Math.round((size * block.D) / (block.xMax - block.xMin) / 4) * 4, { type: THREE.UnsignedByteType, samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }); this.shadow.texture.anisotropy = tier.anisotropy; this.shadow.texture.generateMipmaps = true;
    const solid = shaderMaterial(VERT(false), FRAG, this.u, { side: THREE.DoubleSide, alphaToCoverage: true }), dark = shaderMaterial(VERT(true), FRAG_SHADOW, this.u, { side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }); this.materials = [solid, dark];
    const kind = (geo, list, extra = 0) => {
      const n = list.length + extra, place = new Float32Array(n * 4), form = new Float32Array(n * 4); list.forEach((q, i) => { place.set([q.x, q.h, q.z, q.size], i * 4); form.set([q.turn, q.seed, q.lean || 0, 0], i * 4); });
      const a = new THREE.InstancedBufferAttribute(place, 4), b = new THREE.InstancedBufferAttribute(form, 4); geo.setAttribute('place', a); geo.setAttribute('form', b); geo.instanceCount = n;
      const m = new THREE.Mesh(geo, solid), f = new THREE.Mesh(geo, dark); m.frustumCulled = f.frustumCulled = false; m.renderOrder = 5; this.group.add(m); this.flat.add(f); return { place: a, form: b, first: list.length };
    };
    CROWNS.forEach((c, i) => kind(palmShape(low, c), plants.palms.filter((p) => p.kind === i))); kind(palmShape(low, SHOOT), plants.shoots); kind(acaciaShape(low), plants.acacias); kind(shrubShape(low), plants.shrubs); this.rocks = kind(rockShape(), plants.rocks, rolling); this.black = new THREE.Color(0, 0, 0); this.drawn = new Float32Array(this.rocks.place.array.length);
  }
  /** Moves loose boulder i: x, height, z, size, turn. */
  setRock(i, x, h, z, size, turn, seed) { const k = (this.rocks.first + i) * 4; this.rocks.place.array.set([x, h, z, size], k); this.rocks.form.array.set([turn, seed, 0, 0], k); this.rocks.place.needsUpdate = this.rocks.form.needsUpdate = true; }
  /** Have loose boulders moved since their shadows were drawn? Also true after a jump on the time line. */
  get stale() { const a = this.rocks.place.array, b = this.drawn; for (let i = this.rocks.first * 4; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 2e-4) return true; return false; }
  drawShadows(renderer, camera) { this.drawn.set(this.rocks.place.array); const a = renderer.getClearAlpha(); renderer.setRenderTarget(this.shadow); renderer.setClearColor(this.black, 1); renderer.clear(true, false, false); renderer.render(this.flat, camera); renderer.setClearColor(0x000000, a); }
  prepare(camera) { this.u.cameraPosition.value.copy(camera.position); }
  dispose() { this.group.children.forEach((m) => m.geometry.dispose()); this.materials.forEach((m) => m.dispose()); this.shadow.dispose(); this.u.uLeaf.value.dispose(); }
}
