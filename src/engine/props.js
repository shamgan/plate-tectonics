// A small town beside a moving sea: houses, palms, trees, boats, pier. All of them are instanced meshes that stand on the height map, are lit like the
// ground and throw real shadows (one shadow map for the town, seen from the sun). Boats float on the composed sea or lie on the bottom.
import * as THREE from '../../lib/three.module.js';
import { shaderMaterial, target } from './pass.js';
import { HAZE, LIGHTING, NOISE } from './glsl.js';

/** Sun visibility with respect to the town's shadow map; 1 outside the map. For ground, water and the town itself. */
export const SHADOW = /* glsl */`
uniform highp sampler2DShadow uTownShadow; uniform mat4 uTownSun; uniform vec2 uTownTexel;
float townShadow(vec3 p) {
  vec4 q = uTownSun * vec4(p, 1.0); vec3 s = q.xyz * 0.5 + 0.5; if (s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0) return 1.0;
  float v = 0.0; for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) v += textureLod(uTownShadow, vec3(s.xy + vec2(float(i), float(j)) * uTownTexel * 1.1, s.z - 0.0012), 0.0);
  return v / 9.0;
}
/** The same with four samples, for water. */
float townShadowSoft(vec3 p) {
  vec3 s = (uTownSun * vec4(p, 1.0)).xyz * 0.5 + 0.5; if (s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0) return 1.0; vec2 e = uTownTexel * 1.3; s.z -= 0.0012;
  return 0.25 * (textureLod(uTownShadow, vec3(s.xy + e, s.z), 0.0) + textureLod(uTownShadow, vec3(s.xy - e, s.z), 0.0) + textureLod(uTownShadow, vec3(s.xy + vec2(e.x, -e.y), s.z), 0.0) + textureLod(uTownShadow, vec3(s.xy + vec2(-e.x, e.y), s.z), 0.0));
}
`;

// ---- shapes ----------------------------------------------------------------------------------------------------------------
// pos.xyz = shape coordinates; aux = (part, u, v, extra). Houses: x and z run from -0.5 to 0.5, y counts wall heights, aux.w counts roof heights.
class Shape {
  constructor() { this.pos = []; this.aux = []; this.nor = []; this.idx = []; }
  v(p, n, a) { this.pos.push(...p); this.nor.push(...n); this.aux.push(...a); return this.pos.length / 3 - 1; }
  quad(a, b, c, d, n, aux) { const i = [a, b, c, d].map((p, k) => this.v(p, n, typeof aux[0] === 'number' ? aux : aux[k])); this.idx.push(i[0], i[1], i[2], i[0], i[2], i[3]); return this; }
  tri(a, b, c, n, aux) { const i = [a, b, c].map((p, k) => this.v(p, n, typeof aux[0] === 'number' ? aux : aux[k])); this.idx.push(...i); return this; }
  box(x0, x1, y0, y1, z0, z1, aux) {
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], aux).quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], aux);
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], aux).quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], aux);
    return this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], aux);
  }
  build() { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nor), 3)); g.setAttribute('aux', new THREE.BufferAttribute(new Float32Array(this.aux), 4)); g.setIndex(this.idx); return g; }
}
const WALL = 0, ROOF = 1, FLAT = 2, TRUNK = 3, FROND = 4, LEAF = 5, HULL = 6, DECK = 7, CABIN = 8, WOOD = 9;

/** type 0 = gable roof, 1 = hipped roof, 2 = flat roof with a parapet. annex adds a lower room at the side. */
function houseShape(type, annex) {
  const s = new Shape(), w = (r = 0) => [WALL, 0, 0, r], o = 0.07;
  s.quad([-0.5, -0.4, 0.5], [0.5, -0.4, 0.5], [0.5, 1, 0.5], [-0.5, 1, 0.5], [0, 0, 1], w()).quad([0.5, -0.4, -0.5], [-0.5, -0.4, -0.5], [-0.5, 1, -0.5], [0.5, 1, -0.5], [0, 0, -1], w());
  s.quad([0.5, -0.4, 0.5], [0.5, -0.4, -0.5], [0.5, 1, -0.5], [0.5, 1, 0.5], [1, 0, 0], w()).quad([-0.5, -0.4, -0.5], [-0.5, -0.4, 0.5], [-0.5, 1, 0.5], [-0.5, 1, -0.5], [-1, 0, 0], w());
  s.quad([-0.49, 0.05, 0.49], [0.49, 0.05, 0.49], [0.49, 0.05, -0.49], [-0.49, 0.05, -0.49], [0, 1, 0], [FLAT, 0, 0, 0]);          // the floor: seen only when the house is gone
  const e = 0.5 + o, k = -o * 1.0, R = (u, v, r) => [ROOF, u, v, r];
  if (type === 0) {
    s.tri([-0.5, 1, 0.5], [0.5, 1, 0.5], [0, 1, 0.5], [0, 0, 1], [w(), w(), w(1)]).tri([0.5, 1, -0.5], [-0.5, 1, -0.5], [0, 1, -0.5], [0, 0, -1], [w(), w(), w(1)]);
    for (const q of [-1, 1]) {
      s.quad([q * e, 1, e], [q * e, 1, -e], [0, 1, -e], [0, 1, e], [q, 1, 0], [R(0, 0, k * 2), R(1, 0, k * 2), R(1, 1, 1), R(0, 1, 1)]);
      s.quad([q * e, 1, e], [q * e, 1, -e], [0, 1, -e], [0, 1, e], [-q, -1, 0], [R(0, 0, k * 2 - 0.10), R(1, 0, k * 2 - 0.10), R(1, 1, 0.90), R(0, 1, 0.90)]);
      s.quad([q * e, 1, e], [q * e, 1, -e], [q * e, 1, -e], [q * e, 1, e], [q, 0, 0], [R(0, 0.02, k * 2 - 0.10), R(1, 0.02, k * 2 - 0.10), R(1, 0.02, k * 2), R(0, 0.02, k * 2)]);
      for (const z of [-e, e]) s.quad([q * e, 1, z], [0, 1, z], [0, 1, z], [q * e, 1, z], [0, 0, Math.sign(z)], [R(0, 0.02, k * 2 - 0.10), R(0, 0.02, 0.90), R(0, 0.02, 1), R(0, 0.02, k * 2)]);
    }
  } else if (type === 1) {
    const h = 0.22;
    for (const q of [-1, 1]) {
      s.quad([q * e, 1, e], [q * e, 1, -e], [0, 1, -h], [0, 1, h], [q, 1, 0], [R(0, 0, k), R(1, 0, k), R(0.78, 1, 1), R(0.22, 1, 1)]);
      s.tri([-e, 1, q * e], [e, 1, q * e], [0, 1, q * h], [0, 1, q], [R(0, 0, k), R(1, 0, k), R(0.5, 1, 1)]);
      s.quad([q * e, 1, e], [q * e, 1, -e], [q * e, 1, -e], [q * e, 1, e], [q, 0, 0], [R(0, 0.02, k - 0.12), R(1, 0.02, k - 0.12), R(1, 0.02, k), R(0, 0.02, k)]);
      s.quad([-e, 1, q * e], [e, 1, q * e], [e, 1, q * e], [-e, 1, q * e], [0, 0, q], [R(0, 0.02, k - 0.12), R(1, 0.02, k - 0.12), R(1, 0.02, k), R(0, 0.02, k)]);
    }
  } else {
    const F = (r) => [FLAT, 0, 0, r], a = 0.5, i = 0.43, p = 0.22;
    s.quad([-i, 1, i], [i, 1, i], [i, 1, -i], [-i, 1, -i], [0, 1, 0], F(0.02));
    for (const [n, c, d] of [[[0, 0, 1], [-a, a], [a, a]], [[0, 0, -1], [a, -a], [-a, -a]], [[1, 0, 0], [a, a], [a, -a]], [[-1, 0, 0], [-a, -a], [-a, a]]]) {
      const m = i / a, A = [c[0], 1, c[1]], B = [d[0], 1, d[1]], A2 = [c[0] * m, 1, c[1] * m], B2 = [d[0] * m, 1, d[1] * m];
      s.quad(A, B, B, A, n, [w(0), w(0), w(p), w(p)]).quad(A, B, B2, A2, [0, 1, 0], F(p)).quad(B2, A2, A2, B2, [-n[0], 0, -n[2]], [w(0), w(0), w(p), w(p)]);
    }
    const x = 0.12, X = 0.40, z = -0.38, Z = -0.10, H = 0.75, bx = (P, Q, n) => s.quad([P[0], 1, P[1]], [Q[0], 1, Q[1]], [Q[0], 1, Q[1]], [P[0], 1, P[1]], n, [w(0), w(0), w(H), w(H)]);             // stair house on the roof
    bx([x, Z], [X, Z], [0, 0, 1]); bx([X, z], [x, z], [0, 0, -1]); bx([X, Z], [X, z], [1, 0, 0]); bx([x, z], [x, Z], [-1, 0, 0]); s.quad([x, 1, Z], [X, 1, Z], [X, 1, z], [x, 1, z], [0, 1, 0], F(H));
  }
  if (annex) {
    const a = 0.5, b = 0.86, z0 = -0.42, z1 = 0.12, h0 = 0.62, h1 = 0.84;
    s.quad([a, -0.4, z1], [b, -0.4, z1], [b, h0, z1], [a, h1, z1], [0, 0, 1], w()).quad([b, -0.4, z0], [a, -0.4, z0], [a, h1, z0], [b, h0, z0], [0, 0, -1], w()).quad([b, -0.4, z1], [b, -0.4, z0], [b, h0, z0], [b, h0, z1], [1, 0, 0], w());
    s.quad([b + 0.05, h0 - 0.03, z1 + 0.04], [b + 0.05, h0 - 0.03, z0 - 0.04], [a, h1 + 0.03, z0 - 0.04], [a, h1 + 0.03, z1 + 0.04], [0.4, 1, 0], [R(0, 0, 0), R(0.6, 0, 0), R(0.6, 0.6, 0), R(0, 0.6, 0)]);
  }
  return s.build();
}
/** Height 1. A bent trunk and drooping feather leaves. */
function palmShape(rng) {
  const s = new Shape(), n = 6, sides = 5, r0 = 0.040, line = (k) => [0.20 * k * k, k * 0.9, 0];
  for (let i = 0; i < n; i++) for (let j = 0; j < sides; j++) {
    const P = (a, b) => { const k = (i + a) / n, c = line(k), q = ((j + b) / sides) * 6.2832, r = r0 * (1 - 0.55 * k) * (i + a === 0 ? 1.5 : 1); return [[c[0] + Math.cos(q) * r, c[1], c[2] + Math.sin(q) * r], [Math.cos(q), 0, Math.sin(q)], [TRUNK, (j + b) / sides, k, 0]]; };
    const a = P(0, 0), b = P(0, 1), c = P(1, 1), d = P(1, 0); s.idx.push(s.v(...a), s.v(...d), s.v(...c)); s.idx.push(s.v(...a), s.v(...c), s.v(...b));
  }
  const top = line(1), leaves = 13;
  for (let l = 0; l < leaves; l++) {
    const a = (l / leaves) * 6.2832 * 2.0 + rng() * 0.5, up = l < 7 ? 0.45 + 0.35 * rng() : -0.05 + 0.3 * rng(), len = 0.44 + 0.12 * rng(), wid = 0.085, m = 5, ca = Math.cos(a), sa = Math.sin(a);
    const at = (k) => { const x = len * k * (1 - 0.18 * k), y = up * 0.42 * k - 0.52 * k * k * (0.62 + 0.4 * rng() * 0); return [top[0] + ca * x, top[1] + y, top[2] + sa * x]; };
    for (let i = 0; i < m; i++) for (const q of [-1, 1]) {
      const p0 = at(i / m), p1 = at((i + 1) / m), w0 = wid * Math.sin(Math.PI * (0.10 + 0.86 * (i / m))), w1 = wid * Math.sin(Math.PI * (0.10 + 0.86 * ((i + 1) / m)));
      const e0 = [p0[0] - sa * q * w0, p0[1] - w0 * 0.55, p0[2] + ca * q * w0], e1 = [p1[0] - sa * q * w1, p1[1] - w1 * 0.55, p1[2] + ca * q * w1], nn = [-sa * q * 0.45 - ca * 0.1, 0.9, ca * q * 0.45 - sa * 0.1];
      s.quad(p0, p1, e1, e0, nn, [[FROND, 0, i / m, l], [FROND, 0, (i + 1) / m, l], [FROND, 1, (i + 1) / m, l], [FROND, 1, i / m, l]]);
    }
  }
  return s.build();
}
const ICO = (() => { const t = (1 + Math.sqrt(5)) / 2; return [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map((p) => { const l = Math.hypot(...p); return p.map((q) => q / l); }); })();
const FACES = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
/** Leaves: lumps = [[centre, radius, fine]], standing on y = 0. Trees are several lumps of different size around a short trunk, shrubs one or two flat ones. */
function treeShape(rng, lumps, trunk) {
  const s = new Shape(), mid = (a, b) => { const p = [a[0] + b[0], a[1] + b[1], a[2] + b[2]], l = Math.hypot(...p); return p.map((q) => q / l); };
  lumps.forEach(([c, r, fine], n) => {
    const bump = new Map(), put = (p) => { const key = p.map((q) => q.toFixed(3)).join(); if (!bump.has(key)) bump.set(key, 0.74 + 0.46 * rng()); const q = r * bump.get(key); return s.v([c[0] + p[0] * q, Math.max(c[1] + p[1] * q * 0.86, 0.02), c[2] + p[2] * q], p, [LEAF, n * 0.37 % 1, r, c[1] + p[1] * q]); };
    for (const [i, j, k] of FACES) { const a = ICO[i], b = ICO[j], d = ICO[k]; if (!fine) { s.idx.push(...[a, b, d].map(put)); continue; } const ab = mid(a, b), bd = mid(b, d), da = mid(d, a); for (const f of [[a, ab, da], [ab, b, bd], [da, bd, d], [ab, bd, da]]) s.idx.push(...f.map(put)); }
  });
  if (trunk) s.box(-0.055, 0.055, -0.2, 0.75, -0.055, 0.055, [TRUNK, 0, 0.3, 0]);
  return s.build();
}
const lumpsOf = (rng, n, spread, low) => Array.from({ length: n }, (_, i) => { const a = i * 2.4 + rng(), d = i ? spread * (0.6 + 0.5 * rng()) : 0, r = i ? 0.34 + 0.24 * rng() : 0.66; return [[Math.cos(a) * d, low + (i ? 0.35 * rng() : 0.22) + (i % 3) * 0.10, Math.sin(a) * d], r, i < 2]; });
/** Length 1 along x, keel at y = 0. */
function boatShape(cabin) {
  const s = new Shape(), n = 9, prof = (k) => ({ w: 0.17 * Math.pow(Math.sin(Math.PI * Math.min(0.13 + 0.87 * (1 - k), 1) * 0.5 + 0.0), 0.75) * (k < 0.12 ? 0.86 + k * 1.1 : 1), top: 0.15 + 0.10 * k * k * k + 0.02 * (1 - k) ** 3, keel: 0.10 * k ** 5 });
  const ring = (k) => { const p = prof(k), x = k - 0.5; return [[x, p.keel, 0], [x, p.keel + 0.045, p.w * 0.62], [x, p.top, p.w], [x, p.top - 0.012, p.w * 0.86], [x, 0.075, p.w * 0.7]]; };
  for (let i = 0; i < n; i++) for (const q of [-1, 1]) {
    const a = ring(i / n).map(([x, y, z]) => [x, y, z * q]), b = ring((i + 1) / n).map(([x, y, z]) => [x, y, z * q]), u0 = i / n, u1 = (i + 1) / n;
    for (let j = 0; j < 4; j++) { const inn = j >= 2, nn = j === 2 ? [0, 1, 0] : inn ? [0, 0.3, -q] : [0, j ? 0.35 : -0.7, q]; s.quad(a[j], b[j], b[j + 1], a[j + 1], nn, [[inn && j === 3 ? DECK : HULL, u0, a[j][1], j], [inn && j === 3 ? DECK : HULL, u1, b[j][1], j], [inn && j === 3 ? DECK : HULL, u1, b[j + 1][1], j], [inn && j === 3 ? DECK : HULL, u0, a[j + 1][1], j]]); }
    s.quad([a[4][0], 0.075, 0], [b[4][0], 0.075, 0], b[4], a[4], [0, 1, 0], [DECK, 0, 0, 0]);
  }
  { const a = ring(0); s.quad([a[2][0], a[2][1], -a[2][2]], a[2], a[1], [a[1][0], a[1][1], -a[1][2]], [-1, 0, 0], [HULL, 0, 0.1, 1]).tri([a[1][0], a[1][1], -a[1][2]], a[1], a[0], [-1, 0, 0], [HULL, 0, 0.03, 0]); }
  if (cabin) { s.box(-0.22, 0.10, 0.07, 0.30, -0.095, 0.095, [CABIN, 0, 0, 0]); s.box(-0.27, 0.15, 0.30, 0.325, -0.115, 0.115, [CABIN, 1, 0, 0]); s.box(-0.245, -0.232, 0.3, 0.52, -0.006, 0.006, [WOOD, 0, 0, 0]); }
  else for (const x of [-0.27, -0.02, 0.2]) s.box(x, x + 0.045, 0.105, 0.12, -0.13, 0.13, [WOOD, 0, 0, 0]);
  return s.build();
}
/** World coordinates. aux.y = way along the pier 0..1: the flood takes everything between p.gap[0] and p.gap[1], with a ragged edge. */
function pierShape(p) {
  const s = new Shape(), L = p.x1 - p.x0, z0 = p.z - p.w / 2, z1 = p.z + p.w / 2, n = Math.round(L / 0.0085), K = 11, jag = (i) => (((i * 0.6180339) % 1) - 0.5) * 0.07, mid = (p.gap[0] + p.gap[1]) / 2;
  for (let i = 0; i < n; i++) { const a = p.x0 + (L * i) / n; s.box(a, a + 0.0074, p.y - 0.0022, p.y + 0.0004 * ((i * 7) % 3), z0, z1, [WOOD, i / n + jag(i), 0, (i * 0.37) % 1]); }
  for (let i = 0; i < K; i++) for (const [z, w, y0, y1] of [[z0 + 0.003, 0.004, -0.006, -0.0022], [z1 - 0.007, 0.004, -0.006, -0.0022], [z0 + 0.0026, 0.0018, 0.0105, 0.0122], [z1 - 0.0044, 0.0018, 0.0105, 0.0122]]) s.box(p.x0 + (L * i) / K, p.x0 + (L * (i + 1)) / K, p.y + y0, p.y + y1, z, z + w, [WOOD, (i + 0.5) / K + jag(i + 3), 0, 0.2]);
  for (let i = 0; i <= K; i++) [z0 + 0.002, z1 - 0.005].forEach((z, q) => { const x = p.x0 + 0.006 + ((L - 0.014) * i) / K, u = i / K, stays = Math.abs(u - mid) < 0.2 && (i + q) % 3 === 0; s.box(x, x + 0.0036, -0.09, p.y + (stays ? -0.002 - 0.004 * q : 0.012), z, z + 0.0036, [WOOD, stays ? 9 : u, 0, 0.6]); });
  return s.build();
}
/** Drifting pieces, length 1 along x. 0 = two planks nailed together, 1 = a branch with twigs and some leaves. */
function debrisShape(kind) {
  const s = new Shape(), W = (g) => [WOOD, 0, 0, g];
  if (kind === 0) { s.box(-0.5, 0.42, 0, 0.055, -0.10, 0.02, W(0.7)); s.box(-0.36, 0.5, 0.01, 0.065, 0.04, 0.15, W(0.25)); s.box(-0.14, -0.06, 0.06, 0.10, -0.12, 0.17, W(0.5)); return s.build(); }
  const twig = (x, z, dx, dz, dy, w) => { const l = Math.hypot(dx, dz), nx = (-dz / l) * w, nz = (dx / l) * w; s.quad([x - nx, 0.05, z - nz], [x + nx, 0.05, z + nz], [x + dx + nx * 0.4, 0.05 + dy, z + dz + nz * 0.4], [x + dx - nx * 0.4, 0.05 + dy, z + dz - nz * 0.4], [0, 1, 0], W(0.05)); };
  twig(-0.5, 0, 0.55, 0.05, 0.03, 0.040); twig(0.03, 0.05, 0.47, -0.10, 0.05, 0.030); twig(-0.18, 0.03, 0.30, 0.26, 0.08, 0.022); twig(0.06, 0.04, 0.26, 0.24, 0.10, 0.020); twig(-0.06, 0.03, 0.28, -0.24, 0.06, 0.022);
  for (const [x, z] of [[0.13, 0.30], [0.34, 0.30], [0.24, -0.22], [0.46, -0.04], [0.40, 0.14]]) for (const [dx, dz] of [[0.09, 0.05], [0.02, -0.09], [-0.07, 0.07]]) s.quad([x, 0.10, z], [x + dx * 0.6 - dz * 0.3, 0.13, z + dz * 0.6 + dx * 0.3], [x + dx, 0.09, z + dz], [x + dx * 0.6 + dz * 0.3, 0.11, z + dz * 0.6 - dx * 0.3], [0, 1, 0], [LEAF, 0.4, 0.3, 1]);
  return s.build();
}

// ---- drawing ---------------------------------------------------------------------------------------------------------------
const VERT = /* glsl */`
precision highp float; precision highp int; uniform mat4 viewMatrix, projectionMatrix; uniform vec4 uBlock; uniform sampler2D uHeight, uTide; uniform float uTime; uniform int uType; uniform vec2 uTremble, uGap;       // 0 house, 1 palm, 2 tree, 3 boat, 4 pier, 5 drifting piece; uTremble = strength of the earthquake, its clock
in vec3 position, normal; in vec4 aux, iPlace, iSize, iWater;                 // iPlace = x, z, yaw, seed; iWater = highest water so far (world height), gone 0..1
out vec3 vW, vN, vL; out vec4 vA; flat out float vSeed; flat out vec3 vDim, vAxis; out vec2 vWater;             // flat: random colours come from vSeed, the smallest rounding error would make speckles
vec2 at(vec2 xz) { return clamp(vec2((xz.x - uBlock.x) / (uBlock.y - uBlock.x), -xz.y / uBlock.z), 0.0, 1.0); }
void main() {
  float c = cos(iPlace.z), s = sin(iPlace.z); mat3 turn = mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
  vec2 xz = iPlace.xy; float ground = uType == 4 ? 0.0 : textureLod(uHeight, at(xz), 0.0).x; vec3 p = position, n = normal; vL = position; vDim = iSize.xyz; vAxis = normal; vWater = iWater.xy;
  float gone = iWater.y, sway3 = uTremble.x * sin(uTremble.y * 47.0 + iPlace.w * 21.0), sway4 = uTremble.x * cos(uTremble.y * 39.0 + iPlace.w * 33.0);          // the earthquake: everything trembles, tall things more
  if (uType == 0) {                                                           // iSize = width, length, wall height, roof height
    p = vec3(position.x * iSize.x, position.y * iSize.z + aux.w * iSize.w, position.z * iSize.y); vL = p;
    if (aux.x > 0.5 && normal.y > 0.1 && normal.y < 0.95 || aux.x > 0.5 && normal.y != 1.0) n = normalize(vec3(normal.x * iSize.w / iSize.x * 2.0, normal.y, normal.z * iSize.w / iSize.y * 2.0));
    if (gone > 0.0) {                                                         // the roof comes down into the water; what stays is a low, broken row of stones around the floor
      float stub = 0.0028 + 0.0042 * fract(sin(dot(floor(position.xz * 5.0 + 0.5), vec2(12.9, 78.2)) + iPlace.w * 90.0) * 437.5), top = mix(iSize.z + iSize.w, stub, gone); p.y = min(p.y, top);
      if (aux.x > 0.5 && aux.x < 1.5 || aux.w > 0.01) { p.xz *= 1.0 - smoothstep(0.55, 1.0, gone); p.y = min(p.y, mix(p.y, 0.0, smoothstep(0.55, 1.0, gone))); }
    }
    p = turn * p; n = turn * n; p.xz += vec2(sway3, sway4) * (0.35 + 0.65 * clamp(p.y / 0.05, 0.0, 1.5));
  } else if (uType == 1) {                                                    // iSize = height, lean, 0, 0
    p.x *= 0.4 + iSize.y * 3.0; float sway = position.y * position.y * 0.02 * sin(uTime * 1.3 + iPlace.w * 40.0 + position.x * 2.0); p.x += sway; p = turn * p * iSize.x; n = turn * n; p.xz += vec2(sway3, sway4) * 3.2 * position.y * position.y;
    if (gone > 0.0) { float a = gone * (0.75 + 0.5 * iPlace.w), ca = cos(a), sa = sin(a); mat3 fall = mat3(ca, -sa, 0.0, sa, ca, 0.0, 0.0, 0.0, 1.0); p = fall * p; n = fall * n; }          // pushed over toward the land
  } else if (uType == 2) { p *= iSize.x; p.y *= 0.95 + 0.35 * iPlace.w; p = turn * p; n = turn * n; p.xz += vec2(sway3, sway4) * position.y; }
  else if (uType == 3 || uType == 5) {                                        // iSize = length, tilt, afloat, 0
    float L = iSize.x * (uType == 5 ? gone : 1.0); vec2 ahead = vec2(c, -s) * L * 0.4; vec4 w = textureLod(uTide, at(xz), 0.0);
    float level = w.x - L * (uType == 5 ? 0.035 : 0.075), g1 = textureLod(uHeight, at(xz + ahead), 0.0).x, g0 = textureLod(uHeight, at(xz - ahead), 0.0).x, w1 = textureLod(uTide, at(xz + ahead), 0.0).x, w0 = textureLod(uTide, at(xz - ahead), 0.0).x;
    float on = max(ground, (g0 + g1) * 0.5) + 0.0012, pitch = mix((g1 - g0), clamp(w1 - w0, -0.3 * L, 0.3 * L), iSize.z) / (0.8 * max(L, 1e-4)) + 0.03 * iSize.z * sin(uTime * 1.1 + iPlace.w * 20.0);
    float roll = iSize.y * (uType == 5 ? 0.3 : 1.0) + 0.06 * iSize.z * sin(uTime * 1.6 + iPlace.w * 31.0), cr = cos(roll), sr = sin(roll), cp = cos(pitch), sp = sin(pitch);
    mat3 R = mat3(cp, sp, 0.0, -sp, cp, 0.0, 0.0, 0.0, 1.0) * mat3(1.0, 0.0, 0.0, 0.0, cr, sr, 0.0, -sr, cr);
    p = R * position; p.y += abs(sr) * 0.12; p = turn * p * L; n = turn * (R * normal); ground = max(on, level);
  }
  vW = uType == 4 ? position : p + vec3(xz.x, ground, xz.y);
  // the pier: the piece the flood has taken lies out of sight on the bottom
  if (uType == 4) { vW.xz += vec2(sway3, sway4) * 0.5; if (aux.y > uGap.x && aux.y < uGap.y) vW.y -= gone * 0.16; }
  vN = n; vA = aux; vSeed = iPlace.w; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
}`;
const FRAG_DEPTH = /* glsl */`in vec4 vA; out vec4 outColor;
void main() { if (vA.x > 3.5 && vA.x < 4.5 && (fract(vA.z * 17.0 + vA.y * 0.6) > 0.80 - vA.y * 0.30)) discard; outColor = vec4(1.0); }`;
const FRAG = NOISE + LIGHTING + HAZE + SHADOW + /* glsl */`
uniform vec3 cameraPosition; uniform sampler2D uLight, uHeight, uTide, uTideLook; uniform int uType;
in vec3 vW, vN, vL; in vec4 vA; flat in float vSeed; flat in vec3 vDim, vAxis; in vec2 vWater; out vec4 outColor;
/** The noise read from three sides, so it never smears on steep places. */
vec4 around(vec3 p, vec3 n, float s) { vec3 w = pow(abs(n), vec3(3.0)); w /= w.x + w.y + w.z; return texture(uNoise, p.zy * s) * w.x + texture(uNoise, p.xz * s + 0.37) * w.y + texture(uNoise, p.xy * s + 0.71) * w.z; }
float edge(float a, float x) { float w = max(fwidth(x), 1e-6); return smoothstep(a - w * 0.7, a + w * 0.7, x); }
float rectAt(vec2 p, vec2 c, vec2 h) { vec2 d = abs(p - c) - h, w = max(fwidth(p), vec2(1e-6)); vec2 q = 1.0 - smoothstep(-w * 0.6, w * 0.6, d); return q.x * q.y; }
float rnd(float k) { return fract(sin(vSeed * 91.7 + k * 17.3) * 4375.85); }
void main() {
  int part = int(vA.x + 0.5); vec3 n = normalize(vN), V = normalize(vW - cameraPosition); vec3 c = vec3(0.4); float gloss = 0.0, ao = 1.0, through = 0.0;
  vec2 uv = clamp(blockUV(vW.xz), 0.0, 1.0); float ground = textureLod(uHeight, uv, 0.0).x, up = vW.y - ground; vec4 sea = textureLod(uTide, uv, 0.0), look = textureLod(uTideLook, uv, 0.0);
  float grain = texture(uNoise, vW.xz * 9.0 + vW.y * 13.0).g;
  if (part == 0) {                                                            // plaster walls with windows, doors, shutters
    float pick = rnd(1.0); vec3 wall = pick < 0.40 ? vec3(0.66, 0.62, 0.54) : pick < 0.58 ? vec3(0.60, 0.48, 0.31) : pick < 0.70 ? vec3(0.55, 0.36, 0.26) : pick < 0.82 ? vec3(0.40, 0.50, 0.55) : pick < 0.92 ? vec3(0.62, 0.55, 0.42) : vec3(0.45, 0.52, 0.42);
    c = wall * (0.86 + 0.24 * grain) * (0.94 + 0.12 * rnd(2.0));
    float along = abs(vAxis.x) > 0.5 ? vL.z : vL.x, len = abs(vAxis.x) > 0.5 ? vDim.y : vDim.x, storey = 0.0305, y = vL.y;
    if (abs(vAxis.y) < 0.5 && y < vDim.z * 0.97) {
      float count = max(floor(len / 0.0165), 1.0), cell = (along / len + 0.5) * count, id = floor(cell), f = floor(max(y, 0.0) / storey); vec2 q = vec2((fract(cell) - 0.5) * len / count, y - f * storey);
      float has = step(0.16, fract(sin(vSeed * 47.0 + id * 12.9 + f * 78.2 + vAxis.x * 3.0 + vAxis.z * 5.0) * 437.5)), door = f < 0.5 && id == floor(count * 0.5) && abs(vAxis.x) > 0.5 ? 1.0 : 0.0;
      float frame = rectAt(q, vec2(0.0, 0.0165), vec2(0.0041, 0.0060)) * has * (1.0 - door), pane = rectAt(q, vec2(0.0, 0.0165), vec2(0.0032, 0.0051)) * has * (1.0 - door), bar = 1.0 - rectAt(q, vec2(0.0, 0.0165), vec2(0.0004, 0.0051));
      float shut = (rectAt(q, vec2(-0.0058, 0.0165), vec2(0.0016, 0.0052)) + rectAt(q, vec2(0.0058, 0.0165), vec2(0.0016, 0.0052))) * has * (1.0 - door) * step(0.45, rnd(5.0));
      vec3 wood = rnd(6.0) < 0.35 ? vec3(0.08, 0.17, 0.24) : rnd(6.0) < 0.7 ? vec3(0.10, 0.20, 0.13) : vec3(0.22, 0.11, 0.06);
      c = mix(c, vec3(0.62, 0.60, 0.55), frame); c = mix(c, vec3(0.030, 0.038, 0.045), pane * mix(1.0, bar, 0.7)); gloss = pane * 0.5; c = mix(c, wood, shut);
      c = mix(c, wood * 0.9, rectAt(q, vec2(0.0, 0.0085), vec2(0.0042, 0.0100)) * door);
      c *= mix(0.72, 1.0, smoothstep(0.0, 0.004, y)); ao *= mix(0.55, 1.0, smoothstep(0.0, 0.016, y)) * mix(0.62, 1.0, smoothstep(0.0, 0.006, vDim.z - y));
    }
  } else if (part == 1) {                                                     // tiles
    float pick = rnd(3.0); vec3 tile = pick < 0.55 ? vec3(0.40, 0.150, 0.075) : pick < 0.78 ? vec3(0.30, 0.125, 0.075) : pick < 0.90 ? vec3(0.23, 0.20, 0.18) : vec3(0.17, 0.24, 0.27);
    float across = abs(vAxis.x) > abs(vAxis.z) ? vL.z : vL.x, run = vA.z, fw = fwidth(across) / 0.0034, rows = run * 9.0;
    float wave = 0.5 + 0.5 * sin(across * 6.2832 / 0.0034), show = 1.0 - smoothstep(0.35, 1.1, fw);
    c = tile * (0.72 + 0.50 * texture(uNoise, vec2(across * 21.0, run * 0.9 + vSeed)).r) * mix(0.86, mix(0.62, 1.12, wave), show) * mix(1.0, 0.82 + 0.25 * fract(rows), 1.0 - smoothstep(0.3, 1.0, fwidth(rows)));
    c = mix(c, c * vec3(0.55, 0.60, 0.50), smoothstep(0.55, 0.8, texture(uNoise, vW.xz * 5.0 + vSeed).r) * 0.6); n = normalize(n + 0.30 * show * cos(across * 6.2832 / 0.0034) * (abs(vAxis.x) > abs(vAxis.z) ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)));
    if (vAxis.y < 0.0) { c *= 0.5; ao *= 0.5; }
  } else if (part == 2) { c = vec3(0.42, 0.40, 0.36) * (0.70 + 0.5 * grain); ao *= 0.9; }
  else if (part == 3) { c = vec3(0.155, 0.120, 0.085) * (0.75 + 0.4 * step(0.5, fract(vA.z * 22.0))); ao *= mix(0.5, 1.0, smoothstep(0.0, 0.2, vA.z)); }
  else if (part == 4) {                                                       // palm leaves: narrow leaflets on both sides of a rib
    if (fract(vA.z * 17.0 + vA.y * 0.6) > 0.80 - vA.y * 0.30) discard;
    c = mix(vec3(0.060, 0.100, 0.026), vec3(0.135, 0.150, 0.045), vA.z * 0.6 + 0.3 * fract(vA.w * 0.37 + vSeed)); if (vA.w > 9.5) c = mix(c, vec3(0.20, 0.145, 0.07), 0.55);
    through = 0.6; if (dot(n, V) > 0.0) n = -n; ao *= 0.75 + 0.25 * vA.z; gloss = 0.08;
  } else if (part == 5) {                                                     // crowns: the outline is broken up by leaves, light and dark tufts inside
    vec4 t0 = around(vW + vSeed, n, 7.0), t1 = around(vW, n, 19.0), t2 = around(vW + 0.5, n, 47.0); float leaf = t1.g * 0.5 + t2.r * 0.5, tuft = t0.r * 0.6 + t1.r * 0.4, big = texture(uNoise, vW.xz * 1.3 + vSeed).r, rim = -dot(n, V);
    if (rim < 0.75 * (leaf - 0.28) + 0.35 * (tuft - 0.5) + 0.16) discard;                                                     // ragged outline
    vec3 dry = mix(vec3(0.075, 0.088, 0.034), vec3(0.150, 0.146, 0.062), saturate(big * 0.9 + vSeed * 0.7 - 0.35)); c = mix(dry, vec3(0.046, 0.066, 0.026), saturate(vSeed * 1.6 - 0.5)) * (0.40 + 0.75 * leaf + 0.75 * smoothstep(0.35, 0.68, tuft)) * (0.85 + 0.3 * vA.y);
    n = normalize(n + (vec3(t1.r, t1.g, t0.g) - 0.5) * 2.2 + (vec3(t2.g, t2.r, t2.b) - 0.5) * 0.9);
    ao *= mix(0.40, 1.0, smoothstep(0.0, 1.1, vA.w)) * mix(0.55, 1.0, smoothstep(0.36, 0.56, tuft)); through = 0.25;
  } else if (part == 6) {                                                     // boats: painted hull with a stripe and dark paint below the water line
    float pick = rnd(4.0); vec3 paint = pick < 0.36 ? vec3(0.70, 0.70, 0.67) : pick < 0.60 ? vec3(0.055, 0.20, 0.36) : pick < 0.78 ? vec3(0.42, 0.07, 0.05) : vec3(0.07, 0.33, 0.33), band = rnd(5.0) < 0.5 ? vec3(0.66, 0.65, 0.60) : vec3(0.10, 0.12, 0.16);
    c = mix(paint, band, smoothstep(0.118, 0.122, vA.z)); c = mix(vec3(0.16, 0.055, 0.045), c, smoothstep(0.066, 0.070, vA.z)); if (vA.w > 1.5) c = band; c *= 0.86 + 0.2 * grain; gloss = 0.25; ao *= mix(0.6, 1.0, smoothstep(0.0, 0.1, vA.z));
  } else if (part == 7) { c = vec3(0.30, 0.23, 0.155) * (0.7 + 0.5 * grain); ao *= 0.62; }
  else if (part == 8) { c = vec3(0.64, 0.63, 0.60); if (vA.y < 0.5 && vL.y > 0.17 && vL.y < 0.26 && abs(vAxis.y) < 0.5) { c = vec3(0.03, 0.04, 0.05); gloss = 0.6; } }
  else c = vec3(0.24, 0.185, 0.130) * (0.60 + 0.35 * vA.w + 0.40 * grain);
  // the mud mark: everything up to the highest water that ever stood here is brown, with a line of scum at the top
  if (uType == 0 || uType == 4) {
    float high = vWater.x + (texture(uNoise, vW.xz * 6.0 + vSeed).r - 0.5) * 0.0045, e = max(fwidth(vW.y), 0.0006), stained = (1.0 - smoothstep(high - e, high + e, vW.y)) * step(-1.0, vWater.x);
    vec3 mudC = mix(vec3(0.205, 0.152, 0.098), vec3(0.128, 0.094, 0.062), smoothstep(0.3, 0.7, grain) * 0.8) * (0.85 + 0.3 * texture(uNoise, vec2(vW.x + vW.z, vW.y * 0.3) * 15.0).r);
    c = mix(c, mudC, stained * (part == 1 ? 0.72 : 0.84)); c *= 1.0 - 0.35 * stained * smoothstep(high - 0.0030, high - 0.0008, vW.y); gloss *= 1.0 - 0.7 * stained;
  } else if (part == 3) { float stained = look.g * smoothstep(0.3, 0.8, sea.w) * smoothstep(0.03, 0.015, up); c = mix(c, vec3(0.150, 0.110, 0.072), stained * 0.7); }
  if (part != 1) ao *= mix(0.70, 1.0, smoothstep(0.0, 0.02, up));
  float sun = townShadow(vW + n * 0.0016) * textureLod(uLight, uv, 0.0).b; vec3 light = lightFrom(uSun, n, sun, ao);
  light += uSunCol * vec3(0.75, 1.0, 0.35) * through * saturate(-dot(n, uSun)) * sun * 0.7;
  vec3 col = c * light, r = reflect(V, n); if (gloss > 0.0) { float f = gloss * (0.05 + 0.95 * pow(1.0 - saturate(dot(-V, n)), 5.0)); col = mix(col, sky(r), f); col += uSunCol * pow(saturate(dot(r, uSun)), 60.0) * gloss * sun * 0.5; }
  outColor = vec4(haze(col, distance(cameraPosition, vW), max(vW.y, 0.0)), 1.0);
}`;

export class Props {
  constructor(renderer, uniforms, tier) {
    this.renderer = renderer; this.base = uniforms; this.group = new THREE.Group(); this.twins = new THREE.Scene(); this.size = tier.height >= 2048 ? 2048 : 1024; this.tier = tier;
    this.map = target(this.size, this.size, { depthBuffer: true, type: THREE.UnsignedByteType }); const d = new THREE.DepthTexture(this.size, this.size, THREE.UnsignedIntType); d.compareFunction = THREE.LessEqualCompare; d.minFilter = d.magFilter = THREE.LinearFilter; this.map.depthTexture = d;
    Object.assign(uniforms, { uTownShadow: { value: d }, uTownSun: { value: new THREE.Matrix4() }, uTownTexel: { value: new THREE.Vector2(1 / this.size, 1 / this.size) } });
    this.sun = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 12);
  }
  /** water(o) = (highest water, gone) at the start; both change with time. */
  add(geo, type, list, place, size, water = () => [-9, 0, 0, 0]) {
    if (!list.length) return null; const g = geo.clone(), n = list.length, a = new Float32Array(n * 4), b = new Float32Array(n * 4), c = new Float32Array(n * 4); list.forEach((o, i) => { a.set(place(o), i * 4); b.set(size(o), i * 4); c.set(water(o), i * 4); });
    const ia = new THREE.InstancedBufferAttribute(a, 4), ib = new THREE.InstancedBufferAttribute(b, 4), iw = new THREE.InstancedBufferAttribute(c, 4); g.setAttribute('iPlace', ia); g.setAttribute('iSize', ib); g.setAttribute('iWater', iw); g.instanceCount = n;
    const own = { uTremble: this.tremble, uGap: this.gap }, u = { ...this.base, ...own, uType: { value: type }, cameraPosition: this.eye }, su = { ...own, uBlock: this.base.uBlock, uHeight: this.base.uHeight, uTide: this.base.uTide, uTime: this.base.uTime, uType: u.uType, uSun: this.base.uSun, uNoise: this.base.uNoise };
    const m = new THREE.Mesh(g, shaderMaterial(VERT, FRAG, u, { side: THREE.DoubleSide })), t = new THREE.Mesh(g, shaderMaterial(VERT, FRAG_DEPTH, su, { side: THREE.DoubleSide }));
    m.frustumCulled = t.frustumCulled = false; m.renderOrder = 2; this.group.add(m); this.twins.add(t); return { list, ia, ib, iw };
  }
  setScene(scene) {
    const { town, flood } = scene.live; this.live = scene.live; this.flood = flood; this.eye = { value: new THREE.Vector3() }; this.tremble = { value: new THREE.Vector2() }; this.gap = { value: new THREE.Vector2(...town.pier.gap) };
    for (const m of [...this.group.children]) { m.geometry.dispose(); m.material.dispose(); this.group.remove(m); } for (const m of [...this.twins.children]) { m.material.dispose(); this.twins.remove(m); }
    let s = 5; const rng = () => { s = (s * 16807) % 2147483647; return s / 2147483647; }, some = (l) => (this.tier.mesh >= 640 ? l : l.filter((_, i) => i % 5 < 3));
    this.houses = [0, 1, 2].flatMap((type) => [false, true].map((annex) => this.add(houseShape(type, annex), 0, town.houses.filter((h) => h.roof === type && (h.annex === true) === annex), (h) => [h.x, h.z, h.yaw, h.seed], (h) => [h.w, h.l, h.wall, h.rise]))).filter(Boolean);
    for (const g of this.houses) g.ids = g.list.map((h) => town.houses.indexOf(h));
    this.palms = [0, 1].map((k) => this.add(palmShape(rng), 1, town.palms.filter((_, i) => i % 2 === k), (p) => [p.x, p.z, p.yaw, p.seed], (p) => [p.h, p.lean, 0, 0])).filter(Boolean); for (const g of this.palms) g.ids = g.list.map((p) => town.palms.indexOf(p));
    const leafy = (shape, list) => this.add(shape, 2, some(list), (p) => [p.x, p.z, p.seed * 6.28, p.seed], (p) => [p.r, 0, 0, 0]);
    [0, 1, 2].forEach((k) => leafy(treeShape(rng, lumpsOf(rng, 6, 0.52, 0.62), true), town.trees.filter((_, i) => i % 3 === k))); [0, 1].forEach((k) => leafy(treeShape(rng, lumpsOf(rng, 3, 0.62, 0.12).map(([c, r]) => [c, r, false]), false), town.shrubs.filter((_, i) => i % 2 === k)));
    const floating = (list, type, shape) => [0, 1].map((kind) => { const own = list.filter((b) => b.kind === kind); return { ids: own.map((b) => list.indexOf(b)), ...this.add(shape(kind), type, own, (b) => [b.x, b.z, b.yaw || 0, b.seed], (b) => [b.len, 0, 1, 0]) }; }).filter((g) => g.ia);
    this.boats = floating(town.boats, 3, (k) => boatShape(k === 1)); this.debris = floating(town.debris, 5, debrisShape);
    this.pier = this.add(pierShape(town.pier), 4, [0], () => [0, 0, 0, 0.3], () => [1, 1, 1, 1]); this.at = -1;
    // the sun's view of the town
    const c = town.shadowBox, S = this.base.uSun.value; this.sun.left = -c.r; this.sun.right = c.r; this.sun.top = c.r; this.sun.bottom = -c.r; this.sun.position.set(c.x + S.x * 6, c.y + S.y * 6, c.z + S.z * 6); this.sun.lookAt(c.x, c.y, c.z); this.sun.updateMatrixWorld(); this.sun.updateProjectionMatrix();
    this.base.uTownSun.value.multiplyMatrices(this.sun.projectionMatrix, this.sun.matrixWorldInverse);
  }
  /** at = position in the key frames, since = seconds since the earthquake reached the town. */
  update(at, camera, since = -1) {
    this.eye.value.copy(camera.position); this.tremble.value.set(since > 0 && since < 3.2 ? 0.0042 * Math.min(since / 0.15, 1) * Math.exp(-since * 1.1) * Math.min((3.2 - since) / 0.5, 1) : 0, Math.max(since, 0));
    if (at !== this.at) { this.at = at; this.follow(at); }
    const r = this.renderer; r.setRenderTarget(this.map); r.clear(true, true, false); r.render(this.twins, this.sun);
  }
  /** Places of the floating things, mud marks and losses at key-frame position `at`. */
  follow(at) {
    const f = this.flood, k = Math.min(Math.floor(at), f.frames - 2), w = at - k, ease = (from, len) => { const q = Math.min(Math.max((at - from) / len, 0), 1); return q * q * (3 - 2 * q); };
    const drift = (groups, d, from) => { const B = d.length / 5 / f.frames; for (const g of groups) { g.ids.forEach((id, i) => {
      const a = (k * B + id) * 5, b = a + B * 5, m = (c) => d[a + c] + (d[b + c] - d[a + c]) * w; g.ia.array[i * 4] = m(0); g.ia.array[i * 4 + 1] = m(1); g.ia.array[i * 4 + 2] = m(2); g.ib.array[i * 4 + 1] = m(3); g.ib.array[i * 4 + 2] = m(4); if (from) g.iw.array[i * 4 + 1] = ease(from[id], 3);
    }); g.ia.needsUpdate = g.ib.needsUpdate = true; if (from) g.iw.needsUpdate = true; } };
    drift(this.boats, f.boats); drift(this.debris, f.debris, f.debrisFrom);
    const H = f.peak.length / f.frames; for (const g of this.houses) { g.ids.forEach((id, i) => { g.iw.array[i * 4] = f.peak[k * H + id] + (f.peak[(k + 1) * H + id] - f.peak[k * H + id]) * (f.peak[k * H + id] < -1 ? 0 : w); g.iw.array[i * 4 + 1] = ease(f.houseGone[id], 7); }); g.iw.needsUpdate = true; }
    for (const g of this.palms) { g.ids.forEach((id, i) => { g.iw.array[i * 4 + 1] = ease(f.palmGone[id], 5); }); g.iw.needsUpdate = true; }
    this.pier.iw.array[1] = ease(f.pierGone, 4); this.pier.iw.needsUpdate = true;
  }
}
