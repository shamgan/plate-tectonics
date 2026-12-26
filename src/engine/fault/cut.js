// The cut faces of the strike-slip block: the front, the two ends and the two walls of the fault itself (seen only after the slip, where one
// side stands out). Two different piles of rock meet at the fault: pale limestone beds in the west, red sandstone beds over granite in the east,
// both covered by the young, finely banded fill of the valley. Photos are looked up by the place the rock had at the start.
import * as THREE from '../../../lib/three.module.js';
import { shaderMaterial } from '../pass.js';
import { HAZE, LIGHTING, NOISE, PHOTO } from '../glsl.js';
import { materialDefines } from '../materials.js';
import { CARRY } from './ground.js';

const VERT = /* glsl */`
precision highp float; precision highp int;
uniform mat4 viewMatrix, projectionMatrix; uniform vec4 uBlock;
uniform vec3 cameraPosition; in vec3 position; in vec3 info; out vec3 vP, vW; out float vTop; flat out float vSide, vFace;     // info: side, face, height of the ground above this point
${CARRY}
void main() { vP = position; vSide = info.x; vFace = info.y; vTop = info.z; vW = carry(info.x, position); gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
  if (info.y * (cameraPosition.x - vW.x) < 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);      // faces turned away from the viewer
}`;

const ROCK = /* glsl */`
struct Rock { vec3 c; vec3 n; float gloss; };
// Most of the rock below is worked out only where it is needed. Inside such branches the graphics card cannot compare neighbouring pixels, so the
// steps of the face coordinates q = (s, y) to the next pixel are taken once in main(), and every photo gets its own step from them.
vec2 gQx, gQy; float gFoot;                                                  // gFoot = size of a pixel on the face
Photo photoOn(float layer, vec2 uv, mat2 M, float keepRows) {                // as photo() in glsl.js; M = how uv grows with q
  vec2 dx = M * gQx, dy = M * gQy; float k = textureGrad(uNoise, uv * 0.173, dx * 0.173, dy * 0.173).r * 8.0, i = floor(k), f = fract(k), odd = mod(i, 2.0);
  vec2 o1 = vec2(hash1(vec2(i, 3.7)), hash1(vec2(i, 9.1)) * (1.0 - keepRows)), o2 = vec2(hash1(vec2(i + 1.0, 3.7)), hash1(vec2(i + 1.0, 9.1)) * (1.0 - keepRows)), m1 = vec2(1.0 - 2.0 * odd, 1.0), m2 = vec2(2.0 * odd - 1.0, 1.0);
  vec4 na = textureGrad(uNrm, vec3(uv * m1 + o1, layer), dx * m1, dy * m1), nb = textureGrad(uNrm, vec3(uv * m2 + o2, layer), dx * m2, dy * m2); float w = smoothstep(0.25, 0.75, f + 0.6 * (nb.b - na.b));
  Photo p; p.c = mix(textureGrad(uAlb, vec3(uv * m1 + o1, layer), dx * m1, dy * m1).rgb, textureGrad(uAlb, vec3(uv * m2 + o2, layer), dx * m2, dy * m2).rgb, w);
  p.n = vec3(mix((na.xy * 2.0 - 1.0) * m1, (nb.xy * 2.0 - 1.0) * m2, w), 0.0); p.n.z = sqrt(max(1.0 - dot(p.n.xy, p.n.xy), 0.05)); p.h = mix(na.b, nb.b, w); return p;
}
mat2 grow(float x, float y) { return mat2(x, 0.0, 0.0, y); }
vec4 noiseOn(vec2 uv, mat2 M) { return textureGrad(uNoise, uv, M * gQx, M * gQy); }
/** A thin line at d = 0, never thinner than a pixel (it gets fainter instead). f = change of d to the next pixel */
float line(float d, float w, float f) { return smoothstep(w + f, 0.0, abs(d)) * w / (w + 0.8 * f); }
/** One set of joints: long cracks in one direction, unevenly spaced, some missing, each only as long as it is. x = darkness of the crack, y = shade of the slab beside it */
vec2 joints(vec2 q, vec2 dir, float spacing, float seed, float bendy, float wide) {
  float a = dot(q, dir) / spacing + seed * 3.7 + bendy, n = floor(a), at = 0.5 + (hash1(vec2(n, 41.0 + seed)) - 0.5) * 0.86, away = abs(a - n - at) * spacing;
  float along = textureLod(uNoise, vec2(dot(q, vec2(-dir.y, dir.x)) * 0.31 + hash1(vec2(n, 55.0 + seed)), n * 0.137 + seed * 0.21), 0.0).r;
  return vec2(line(away, wide, gFoot) * smoothstep(0.34, 0.48, along) * (0.60 + 0.40 * hash1(vec2(n, 63.0 + seed))), hash1(vec2(a - n < at ? n : n + 1.0, 77.0 + seed)) - 0.5);
}
/** Colour of one unit of beds: a factor for the photo in the west, the colour itself in the east. */
vec3 unitColor(float id, float east) {
  float h1 = hash1(vec2(id + 60.0, 3.0 + east * 9.0)); if (east < 0.5) return mix(vec3(0.80, 0.76, 0.70), vec3(1.06, 1.05, 1.03), h1) * (1.0 - 0.34 * step(h1, 0.16));
  return h1 < 0.38 ? vec3(0.250, 0.146, 0.108) : h1 < 0.68 ? vec3(0.375, 0.262, 0.180) : h1 < 0.86 ? vec3(0.205, 0.128, 0.112) : vec3(0.430, 0.360, 0.275);
}

/** Old rock under everything. West: grey gneiss, banded and drawn out into lenses. East: pink granite, coarse-grained, without any layers, with dark inclusions. */
void basement(inout Rock r, vec2 q, float east, float big, float wob2, float fine, Photo joint, Photo joint2) {
  Photo speck = photoOn(M_SCREE, q * 7.5, grow(7.5, 7.5), 0.0); vec3 grainy = mix(vec3(1.0), joint.c / MEAN_CLIFF, 0.34) * mix(vec3(1.0), joint2.c / MEAN_CLIFF, 0.34), c; vec2 tilt = vec2(0.0); float bendy = 0.10 * (wob2 + fine);
  if (east < 0.5) {
    // bands folded in wide waves; h = height across the bands
    float w1 = noiseOn(q * vec2(0.13, 0.10) + 0.3, grow(0.13, 0.10)).r - 0.5, w2 = noiseOn(q * vec2(0.47, 0.31) + 0.7, grow(0.47, 0.31)).g - 0.5, h = q.y + 0.17 * q.x + 0.62 * w1 + 0.15 * w2, thin = max(gFoot * 9.0, 0.02);
    float b1 = textureGrad(uNoise, vec2(q.x * 0.045 + 0.2, h * 1.25), vec2(0.045 * gQx.x, 1.25 * gFoot), vec2(0.0, 1.25 * gFoot)).r, b2 = textureGrad(uNoise, vec2(q.x * 0.10 + 0.6, h * 4.1), vec2(0.10 * gQx.x, 4.1 * gFoot), vec2(0.0, 4.1 * gFoot)).g;
    float lens = textureGrad(uNoise, vec2(q.x * 0.36 + 0.1, h * 2.3 + 0.4), vec2(0.36 * gQx.x, 2.3 * gFoot), vec2(0.0, 2.3 * gFoot)).g;
    c = mix(vec3(0.118, 0.106, 0.098), vec3(0.232, 0.202, 0.172), smoothstep(0.30, 0.66, 0.6 * b1 + 0.4 * b2)); c = mix(c, vec3(0.300, 0.262, 0.220), smoothstep(0.64, 0.78, lens) * 0.75); c = mix(c, vec3(0.082, 0.076, 0.074), smoothstep(0.62, 0.74, b2) * smoothstep(0.52, 0.40, b1) * 0.6);
    c *= grainy * (0.84 + 0.34 * speck.h); tilt = vec2(0.0, (b2 - 0.5) * 0.55);
    vec2 j1 = joints(q, vec2(0.93, 0.37), 0.52, 1.0, bendy, 0.0045), j2 = joints(q, vec2(0.80, -0.60), 0.74, 2.0, bendy, 0.0035); c *= (1.0 - 0.34 * j1.x) * (1.0 - 0.24 * j2.x) * (1.0 + 0.07 * j1.y);
    float vein = noiseOn(vec2(q.x * 0.20 + q.y * 0.31, q.y * 0.10 - q.x * 0.05) + 0.2, mat2(0.20, -0.05, 0.31, 0.10)).b; c = mix(c, vec3(0.400, 0.335, 0.275) * (0.6 + 0.7 * joint2.h), smoothstep(0.952, 0.966, vein) * 0.7);            // pale veins
  } else {
    // crystals of feldspar, quartz and mica, a little larger than life; from far away they run together
    float g1 = noiseOn(q * 5.2 + 0.3, grow(5.2, 5.2)).a, g2 = noiseOn(q * 2.9 + 0.8, grow(2.9, 2.9)).a, far = smoothstep(0.0015, 0.0050, gFoot);
    c = mix(vec3(0.262, 0.164, 0.130), vec3(0.196, 0.134, 0.114), big); vec3 seen = c; seen = mix(seen, vec3(0.330, 0.285, 0.250), smoothstep(0.62, 0.80, g1) * 0.55); seen = mix(seen, vec3(0.060, 0.052, 0.050), smoothstep(0.76, 0.90, g2) * 0.75); c = mix(seen, c, far) * grainy * (0.66 + 0.68 * speck.h);
    float m1 = noiseOn(q * 0.42, grow(0.42, 0.42)).a, m2 = noiseOn(q * 1.05 + 0.4, grow(1.05, 1.05)).a; c *= 0.70 + 0.36 * m1 + 0.24 * m2; c = mix(c, vec3(0.330, 0.268, 0.228), smoothstep(0.70, 0.95, m1) * 0.32); c = mix(c, vec3(0.086, 0.070, 0.064), smoothstep(0.24, 0.05, m1) * 0.42);        // clusters of crystals that can still be seen from afar
    float patch1 = noiseOn(q * vec2(0.24, 0.30) + 0.15, grow(0.24, 0.30)).g; c *= 0.80 + 0.40 * patch1;
    vec2 cell = q * vec2(0.62, 0.85) + 4.3, id = floor(cell), at = id + 0.25 + 0.5 * vec2(hash1(id + 11.0), hash1(id + 29.0)); vec2 off = (cell - at) / vec2(0.62, 0.85); float tiltA = (hash1(id + 47.0) - 0.5) * 1.2, size = mix(0.030, 0.085, hash1(id + 83.0));
    off = mat2(cos(tiltA), -sin(tiltA), sin(tiltA), cos(tiltA)) * off / vec2(1.7, 0.8); float dark = step(hash1(id + 5.0), 0.42) * smoothstep(size + 0.012, size - 0.006, length(off) + 0.020 * fine + 0.014 * wob2); c = mix(c, vec3(0.122, 0.094, 0.086) * (0.55 + 0.9 * speck.h), dark * 0.62);        // a few small, rounded dark inclusions
    vec2 j1 = joints(q, vec2(0.985, -0.17), 0.88, 3.0, bendy * 0.6, 0.0050), j2 = joints(q, vec2(0.10, 0.995), 0.46, 4.0, bendy * 1.3, 0.0040); c *= (1.0 - 0.52 * j1.x) * (1.0 - 0.42 * j2.x) * (1.0 + 0.16 * j1.y + 0.12 * j2.y);        // upright joints and wide, nearly level sheets
    float vein = noiseOn(vec2(q.x * 0.20 + q.y * 0.31, q.y * 0.10 - q.x * 0.05) + 0.5, mat2(0.20, -0.05, 0.31, 0.10)).b; c = mix(c, vec3(0.088, 0.080, 0.080) * (0.6 + 0.7 * joint2.h), smoothstep(0.952, 0.966, vein) * 0.8);                // dark dikes
  }
  r.c = c * (0.84 + 0.32 * (wob2 + 0.5)); r.n = joint.n * 0.7 + joint2.n * 0.6 + vec3(tilt, 0.0);
}
/** Bedded rock: units of uneven thickness, some massive, some finely bedded, each with its own colour. b = height in the pile of beds */
void bedded(inout Rock r, vec2 q, float b, float east, float big, float wob2, Photo joint, Photo joint2, float fub, float ub) {
  float id = floor(ub), fu = fract(ub), h1 = hash1(vec2(id + 60.0, 3.0 + east * 9.0)), h2 = hash1(vec2(id + 60.0, 21.0 + east * 9.0)), next = fu < 0.5 ? id - 1.0 : id + 1.0, tall = mix(1.5, 3.1, h2); vec3 unit = mix(unitColor(id, east), unitColor(next, east), 0.5 * saturate(1.0 - min(fu, 1.0 - fu) / fub));
  Photo beds = photoOn(M_STRATA, vec2(q.x * 0.95 + east * 0.31, b * tall + h1), grow(0.95, tall), 1.0); float lum = luma(beds.c) / 0.42, thin = textureGrad(uNoise, vec2(0.43 + east * 0.2 + q.x * 0.004, b * 8.1), vec2(0.0, 8.1 * gQx.y), vec2(0.0, 8.1 * gQy.y)).r;
  vec3 massive = mix(vec3(1.0), joint.c / MEAN_CLIFF, 0.55) * mix(vec3(1.0), joint2.c / MEAN_CLIFF, 0.35), c;
  if (east < 0.5) { c = mix(beds.c * vec3(0.84, 0.80, 0.72), vec3(0.400, 0.352, 0.285) * (0.45 + 0.55 * lum) * massive, 0.35 + 0.50 * step(0.62, h2)) * unit; c = mix(c, vec3(0.105, 0.080, 0.062), smoothstep(0.66, 0.72, thin) * 0.42 * step(h2, 0.62)); }      // with bands of dark flint
  else { c = unit * mix(0.50 + 0.52 * lum, 0.85, 0.45 * step(0.55, h2)) * mix(vec3(1.0), massive, 0.55 + 0.35 * step(0.55, h2)); c = mix(c, vec3(0.150, 0.080, 0.066), smoothstep(0.62, 0.70, thin) * 0.45); }
  c *= 0.90 + 0.25 * wob2;
  // upright joints cut the harder units into blocks
  float gap = mix(0.075, 0.24, hash1(vec2(id + 60.0, 5.0 + east))), jx = (q.x + 0.03 * wob2) / gap + h2 * 9.0, jk = floor(jx), jd = abs(fract(jx) - 0.5 + (hash1(vec2(jk, id + 60.0)) - 0.5) * 0.9) * gap;
  float hard = mix(0.15, 0.55, step(0.55, h2)) * smoothstep(0.35, 0.95, hash1(vec2(jk + 9.0, id + 71.0))); c *= 1.0 - hard * line(jd, 0.0035, gFoot); c *= 1.0 + 0.16 * (hash1(vec2(floor(jx + 0.5), id + 80.0)) - 0.5) * hard;
  r.c = c * (1.0 - 0.38 * line(min(fu, 1.0 - fu), 0.045, fub) * (0.5 + h1 * 0.5)); r.n = beds.n * 1.1 + joint.n * 0.35;                                                    // darker seams between the units
}
/** Young fill of the valley: banded lake marl under a cover of gravel. */
void valleyFill(inout Rock r, vec2 q, float top, float shift, float wob2, float fine, float share) {
  float l = top * 0.35 + (q.y + shift * 0.7) + 0.010 * wob2, l1 = texture(uNoise, vec2(q.x * 0.010, l * 5.7)).r, l2 = textureGrad(uNoise, vec2(q.x * 0.016 + 0.3, l * 17.0), vec2(0.0, 17.0 * gQx.y), vec2(0.0, 17.0 * gQy.y)).g;
  Photo mud = photoOn(M_DRYSOIL, q * vec2(2.2, 3.4), grow(2.2, 3.4), 0.0), grit = photoOn(M_SCREE, q * 4.6, grow(4.6, 4.6), 0.0);
  vec3 c = tint(mud.c, MEAN_DRYSOIL, mix(vec3(0.575, 0.500, 0.385), vec3(0.330, 0.255, 0.172), smoothstep(0.42, 0.60, l1)), 0.05); c = mix(c, vec3(0.62, 0.575, 0.48), smoothstep(0.57, 0.66, l2) * 0.55); c *= 1.0 - 0.28 * smoothstep(0.38, 0.28, l2);
  float gravel = max(smoothstep(0.050, 0.030, top - q.y + fine * 0.02), smoothstep(0.62, 0.68, textureLod(uNoise, vec2(q.x * 0.03, l * 2.3 + 0.2), 0.0).g) * 0.85); c = mix(c, tint(grit.c, MEAN_SCREE, vec3(0.345, 0.262, 0.182), 0.2) * (0.45 + 1.1 * grit.h), gravel);
  r.c = mix(r.c, c, share); r.n = mix(r.n, mix(mud.n * 0.8, grit.n * 1.3, gravel), share);
}

/** x, y = place at the start; s = coordinate along the face (x on the front, runs on around the corner); top = ground level */
Rock rockAt(float side, float x, float y, float s, float top) {
  float ax = abs(x), east = side > 0.0 ? 1.0 : 0.0; vec2 q = vec2(s, y);
  float wob = fbm2(vec2(s * 0.30, y * 0.55 + east * 0.4)) - 0.5, wob2 = fbm2(q * 1.9 + 9.0) - 0.5, fine = fbm2(q * 8.7) - 0.5, big = fbm2(q * vec2(0.4, 0.7) + 3.0);

  // small branches of the fault that open upward; the beds between them have slipped a little
  float k1 = side * x - (0.10 + 0.30 * smoothstep(-1.15, 0.0, y) + 0.05 * wob2), k2 = side * x - (0.07 + 0.72 * pow(smoothstep(-0.95, 0.1, y), 1.5) + 0.06 * wob), k3 = side * x - (0.045 + 0.12 * smoothstep(-0.6, 0.05, y) + 0.03 * wob2);
  float up1 = smoothstep(-1.25, -0.95, y), up2 = smoothstep(-0.95, -0.70, y), up3 = smoothstep(-0.70, -0.5, y);
  float shift = 0.030 * step(0.0, -k1) * up1 - 0.042 * step(0.0, -k2) * up2 + 0.030 * step(0.0, -k3) * up3; shift *= 1.0 - 0.5 * east;
  float drag = 0.10 * exp(-ax / 0.22) * (east > 0.5 ? -1.0 : 1.0);                                          // beds dragged along the fault in its long history
  float b = y + shift + drag + wob * 0.09 + (east > 0.5 ? 0.045 * x : 0.060 * x);                            // height inside the undisturbed pile of beds
  float ub = b * 4.6 + 2.7 * texture(uNoise, vec2(0.70 + east * 0.17, b * 0.83)).r, fub = max(fwidth(ub), 1e-4), f1 = fwidth(k1), f2 = fwidth(k2), f3 = fwidth(k3);

  // borders of the three kinds of rock
  float under = b - (east > 0.5 ? -0.86 : -1.13) + 0.05 * wob + 0.03 * wob2, over = smoothstep(-0.006, 0.006, under);
  float bottom = mix(-0.205 - 0.115 * smoothstep(1.7, 0.1, ax), 0.34, smoothstep(1.35, 2.75, ax)) - (east > 0.5 ? -0.045 : 0.0) + 0.04 * wob + shift * 0.8, above = y - bottom + 0.012 * wob2, fill = smoothstep(-0.005, 0.005, above);
  Rock r = Rock(vec3(0.0), vec3(0.0, 0.0, 1.0), 0.07);
  if (fill < 1.0) {
    Photo joint = photoOn(M_CLIFF, mat2(0.94, 0.34, -0.34, 0.94) * q * vec2(0.62, 0.70), mat2(0.583, 0.238, -0.211, 0.658), 0.0), joint2 = photoOn(M_CLIFF, q * vec2(2.3, 2.6) + 0.3, grow(2.3, 2.6), 0.0); Rock old = r;
    if (over > 0.0) bedded(r, q, b, east, big, wob2, joint, joint2, fub, ub);
    if (over < 1.0) { basement(old, q, east, big, wob2, fine, joint, joint2); r.c = mix(old.c, r.c, over); r.n = mix(old.n, r.n, over); }
    r.c *= 1.0 - 0.45 * line(under - 0.004, 0.010, gFoot);
  }
  if (fill > 0.0) { valleyFill(r, q, top, shift, wob2, fine, fill); r.c *= 1.0 - 0.35 * line(above, 0.009, gFoot); }

  // the fault: cracked rock, then a band of crushed rock
  float net = smoothstep(0.86, 0.96, nz(q * vec2(1.9, 0.8) + 0.13).b), near = exp(-ax / 0.17); r.c *= 1.0 - 0.60 * net * near;
  r.c *= 1.0 - 0.55 * line(k1, 0.0065, f1) * up1 - 0.55 * line(k2, 0.006, f2) * up2 - 0.45 * line(k3, 0.005, f3) * up3;
  if (ax < 0.16) {
    float w = 0.034 + 0.026 * (textureLod(uNoise, vec2(y * 0.42 + east * 0.5, 0.17), 0.0).r - 0.35) + 0.034 * (textureLod(uNoise, vec2(y * 1.9 + east * 0.3, 0.61), 0.0).g - 0.5) + 0.016 * smoothstep(-0.45, 0.0, y), crushed = smoothstep(w + 0.005, w - 0.003, ax);
    if (crushed > 0.0) {
      Photo bits = photoOn(M_SCREE, vec2(x * 7.5, y * 3.6) + east * 0.3, grow(7.5, 3.6), 0.0), chips = photoOn(M_SCREE, vec2(x * 15.0, y * 9.0) + 0.5, grow(15.0, 9.0), 0.0); float grainy = textureLod(uNoise, vec2(x * 7.0 + 0.5, y * 0.33), 0.0).g;
      vec3 clay = mix(vec3(0.225, 0.160, 0.112), vec3(0.120, 0.094, 0.080), smoothstep(0.35, 0.65, grainy)); clay = mix(clay, r.c * 0.8, 0.25);
      vec3 c = clay * mix(vec3(1.0), bits.c / MEAN_SCREE, 0.8) * (0.35 + 1.25 * mix(bits.h, chips.h, 0.4)); c = mix(c, r.c * (0.7 + 0.8 * bits.h), smoothstep(0.60, 0.72, bits.h) * 0.7);
      r.c = mix(r.c, c, crushed); r.n = mix(r.n, bits.n * 1.5 + chips.n * 0.6, crushed); r.gloss = mix(r.gloss, 0.03, crushed);
    }
    r.c *= 1.0 - 0.45 * line(ax - w, 0.007, gFoot);
  }
  r.n = normalize(vec3(r.n.xy * 1.15, 1.0)); return r;
}
/** The wall of the fault: beds smeared by many earthquakes, polished and scratched along the direction of motion. */
Rock wallAt(float side, float z, float y, float top) {
  Rock r = rockAt(side, side * 0.16, y, z * 0.35 + side * 3.0, top);
  Photo rub = photoOn(M_CLIFF, vec2(z * 0.55, y * 5.2), grow(1.57, 5.2), 1.0), rub2 = photoOn(M_CLIFF, vec2(z * 1.3 + 0.4, y * 13.0), grow(3.71, 13.0), 1.0); float lines = texture(uNoise, vec2(z * 0.045, y * 6.3)).g;
  vec3 clay = mix(vec3(0.255, 0.180, 0.125), vec3(0.150, 0.112, 0.090), smoothstep(0.35, 0.65, lines));
  r.c = mix(clay, r.c, 0.42) * mix(vec3(1.0), rub.c / MEAN_CLIFF, 0.7) * (0.70 + 0.6 * rub2.h / 0.5 * 0.5 + 0.25 * lines); r.n = normalize(vec3(rub.n.xy * vec2(0.5, 1.3) + rub2.n.xy * vec2(0.2, 0.7), 1.0)); r.gloss = 0.22; return r;
}`;

const FRAG = NOISE + PHOTO + LIGHTING + HAZE + materialDefines() + CARRY + ROCK + /* glsl */`
uniform vec3 cameraPosition, uKey; in vec3 vP, vW; in float vTop; flat in float vSide, vFace; out vec4 outColor;
void main() {
  if (abs(vFace) == 2.0 && uSlip.w <= 0.0) discard;
  // waves: the rock is pushed outward and back while they pass, so the beds waver and the face catches the light differently
  vec3 v = vW - uFocus; float R = length(v), band = 0.0, crest = 0.0; vec3 p = vP;
  if (uSlip.w > 0.0) {
    float qs = uSlip2.y * uSlip.w - R, qp = uSlip2.z * uSlip.w - R, fall = uWave.w / (1.0 + 0.30 * R); band = (train(qs) + 0.45 * train(qp)) * fall;
    crest = (smoothstep(0.042, 0.0, abs(qs - 0.03)) + 0.45 * smoothstep(0.034, 0.0, abs(qp - 0.025))) * fall; p.xy += v.xy / max(R, 0.02) * band * 0.030;
  }
  Rock k; float s = vFace == 0.0 ? p.x : vFace * (4.0 - p.z);
  vec2 qs2 = vec2(abs(vFace) == 2.0 ? p.z * 0.35 : s, p.y); gQx = dFdx(qs2); gQy = dFdy(qs2); gFoot = 0.5 * (length(gQx) + length(gQy));
  if (abs(vFace) == 2.0) k = wallAt(vSide, p.z, p.y, vTop); else k = rockAt(vSide, abs(vFace) == 1.0 ? uSlip2.x * vSide : p.x, p.y, s, vTop);
  // surface of the cut: large facets and the relief of the photo; the front leans with the strain of the rock
  vec2 fq = vec2(s, p.y) * 0.62; float e1 = 0.012; vec2 facet = vec2(n1(fq + vec2(e1, 0.0)) - n1(fq - vec2(e1, 0.0)), n1(fq + vec2(0.0, e1)) - n1(fq - vec2(0.0, e1))) * 1.4, t = k.n.xy * 0.95 - facet;
  vec3 n;
  if (vFace == 0.0) { float e = 0.02, u0 = slipOf(vSide, vP), ux = (slipOf(vSide, vP + vec3(e * vSide, 0.0, 0.0)) - u0) * vSide / e; n = normalize(vec3(t.x - ux, t.y, k.n.z)); }
  else { float f = sign(vFace); n = normalize(vec3(f * k.n.z, t.y, -f * t.x)); }
  if (uSlip.w > 0.0) n = normalize(n + vec3(v.xy / max(R, 0.02), 0.0) * band * 0.27);
  float ao = (0.62 + 0.38 * smoothstep(0.0, 0.07, vTop - vP.y)) * mix(0.74, 1.0, smoothstep(uBlock.w, uBlock.w + 0.8, vP.y)), sun = 1.0; vec3 key = uKey;
  if (vFace == 0.0 && vSide > 0.0) {                                         // the left side stands out after the slip and throws its shadow on the right one
    float ahead = slipOf(-1.0, vec3(0.0, vP.y, 0.0)) - vW.z, run = vW.x / max(-uKey.x, 0.05);
    float soft = 0.025 + 0.30 * run, under = smoothstep(-soft, soft, vTop + 0.02 - (vW.y + uKey.y * run)), behind = smoothstep(-soft, soft, ahead - uKey.z * run);      // the edge of the shadow gets softer with the distance
    sun *= 1.0 - 0.62 * under * behind; ao *= 1.0 - 0.22 * saturate(ahead * 3.0) * exp(-vW.x * 6.0);
  }
  if (abs(vFace) == 1.0) { key = normalize(vec3(sign(vFace) * 0.55, 0.50, 0.62)); sun = vFace < 0.0 ? 1.0 : 0.55; }
  if (abs(vFace) == 2.0) { key = normalize(vec3(sign(vFace) * 0.70, 0.55, 0.45)); sun = 0.52; ao *= 0.86 + 0.14 * smoothstep(0.0, 0.5, vW.z - slipOf(1.0, vec3(0.0, vP.y, 0.0))); }
  vec3 V = normalize(cameraPosition - vW), c = k.c * lightFrom(key, n, sun, ao);
  c += uSunCol * k.gloss * 0.25 * pow(saturate(dot(reflect(-key, n), V)), 12.0) * ao * sun;
  if (uSlip.w > 0.0) {
    c *= 1.0 + 0.30 * band; c += (k.c * 0.9 + 0.03) * vec3(0.98, 0.97, 0.92) * crest * (vSide > 0.0 ? 1.35 : 1.15);
    // the focus: a thin, cool ring that lights up when the rock breaks and stays as a mark. No glow in the rock: nothing is hot here.
    float rr = length(v), aa = fwidth(rr), on = smoothstep(0.0, 0.10, uSlip.w), fresh = exp(-uSlip.w * 1.8), ring = abs(rr - 0.075);
    if (vFace == 0.0 || abs(vFace) == 2.0) { c = mix(c, vec3(0.03), on * 0.6 * smoothstep(0.017 + aa, 0.012, ring)); c = mix(c, mix(vec3(1.70, 1.65, 1.55), vec3(1.45, 1.85, 2.10), fresh), on * smoothstep(0.009 + aa, 0.006, ring)); }
  }
  outColor = vec4(haze(c, distance(cameraPosition, vW), 1.0), 1.0);
}`;

export class FaultCut {
  /** columns along x follow the ground grid (nx cells), so the upper edge of the front fits the ground exactly */
  constructor(uniforms, nx, ground, heightAt, block, key) {
    this.u = { ...uniforms, uKey: { value: new THREE.Vector3(...key).normalize() } }; this.make = (n) => {
      const pos = [], info = [], idx = [], half = n / 2, nz = n / 2, rows = 26, b = block;
      const sheet = (cols, at, side, face) => {                                    // at(i) -> [x, z]
        const first = pos.length / 3;
        for (let i = 0; i <= cols; i++) { const [x, z] = at(i / cols), top = heightAt(ground, x, z); for (let j = 0; j <= rows; j++) { pos.push(x, top + (b.yBottom - top) * (j / rows), z); info.push(side, face, top); } }
        for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) { const a = first + i * (rows + 1) + j, c = a + rows + 1; idx.push(a, a + 1, c, c, a + 1, c + 1); }
      };
      sheet(half, (k) => [b.xMin * (1 - k), 0], -1, 0); sheet(half, (k) => [b.xMax * k, 0], 1, 0);
      sheet(nz, (k) => [b.xMin, -b.D * k], -1, -1); sheet(nz, (k) => [b.xMax, -b.D * k], 1, 1); sheet(nz, (k) => [0, -b.D * k], -1, 2); sheet(nz, (k) => [0, -b.D * k], 1, -2);
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('info', new THREE.BufferAttribute(new Float32Array(info), 3)); g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1)); return g;
    };
    this.mesh = new THREE.Mesh(this.make(nx), shaderMaterial(VERT, FRAG, this.u, { side: THREE.DoubleSide })); this.mesh.frustumCulled = false; this.mesh.renderOrder = 2;
  }
  setMesh(nx) { this.mesh.geometry.dispose(); this.mesh.geometry = this.make(nx); }
  prepare(camera) { this.u.cameraPosition.value.copy(camera.position); }
  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
