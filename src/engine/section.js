// The cut faces of the block: the front section (z = 0) and the two sides.
// Every plate is a deforming grid whose vertices carry rock coordinates (s, d). The photo of the rock is looked up by (s, d), never by screen
// position, so the picture moves and bends with the plate. Bodies are painted from back to front; the last one lies on top.
import * as THREE from '../../lib/three.module.js';
import { shaderMaterial } from './pass.js';
import { HEIGHT, HAZE, LIGHTING, NOISE, PHOTO, PROFILE } from './glsl.js';
import { materialDefines } from './materials.js';
import { RIDGE_ROCK } from './ridge.js';
import { COLLISION_KIND, COLLISION_ROCK } from './section-collision.js';

const KIND = { asthenosphere: 0, oceanic: 1, continentalA: 2, continentalB: 3, oceanicYoung: 4, oceanicUpper: 5, oceanicRidge: 6, ...COLLISION_KIND };         // oceanicUpper: an OVERRIDING oceanic plate, filled with fillUpperGrid

const VERT = /* glsl */`
precision highp float; uniform mat4 viewMatrix, projectionMatrix;
in vec3 position; in vec4 mat; in vec2 tex; out vec3 vW; out vec4 vM; out vec2 vT;
void main() { vW = position; vM = mat; vT = tex; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`;

const ROCK = /* glsl */`
struct Rock { vec3 c; vec3 n; float a; float gloss; };
float band(float x, float a, float b, float e) { return smoothstep(a - e, a + e, x) * (1.0 - smoothstep(b - e, b + e, x)); }

/** Rock of the mantle part of the plates: massive, jointed rock with the swirls of old flow showing through. Colour relative to 1. */
Photo mantleRock(vec2 m) {
  Photo j = photo(M_CLIFF, mat2(0.94, 0.34, -0.34, 0.94) * m * 0.92, 0.0), f = photo(M_PERIDOTITE, m * 0.55, 0.0);
  j.c = (j.c / MEAN_CLIFF) * mix(vec3(1.0), f.c / MEAN_PERIDOTITE, 0.55); j.n = normalize(vec3(j.n.xy + 0.45 * f.n.xy, j.n.z)); j.h = mix(j.h, f.h, 0.5);
  return j;
}

/**
 * Hot solid rock below the plates. uFlow tells for every place where the rock now there lay at the start (see FlowMap), so the pattern is carried
 * and bent by the slow flow and never dissolves. Look: coarse banded gneiss, soft light and dark layers, grains of different minerals.
 */
Rock asthenosphere(vec2 p) {
  vec2 q = p - texture(uFlow, (p - uFlowBox.xy) / uFlowBox.zw).rg;
  vec2 bend = vec2(textureLod(uNoise, q * vec2(0.21, 0.33) + 1.3, 3.0).r, textureLod(uNoise, q * vec2(0.27, 0.41) + 6.1, 3.0).g) - 0.5, w = q + vec2(0.34, 0.36) * bend;
  float layer = textureLod(uNoise, vec2(w.x * 0.060, w.y * 0.58), 2.0).r * 0.66 + textureLod(uNoise, vec2(w.x * 0.15 + 0.4, w.y * 1.6), 1.5).g * 0.34;        // broad soft bands, thinner ones between them
  float patchy = fbm2(q * vec2(0.30, 0.45) + 3.7);
  Photo grain = photo(M_SCREE, q * vec2(1.25, 1.75), 0.0), rock = photo(M_CLIFF, q * vec2(0.60, -0.80) + 0.3, 0.0);
  float g = luma(grain.c) / luma(MEAN_SCREE) - 1.0, k = luma(rock.c) / luma(MEAN_CLIFF) - 1.0;
  float deep = saturate((-p.y - 0.7) / 2.4), bright = smoothstep(0.30, 0.70, layer + 0.12 * g);
  vec3 dark = mix(vec3(0.058, 0.040, 0.033), vec3(0.082, 0.048, 0.035), deep), pale = mix(vec3(0.114, 0.075, 0.056), vec3(0.164, 0.090, 0.060), deep);
  Rock r; r.c = mix(dark, pale, bright) * (0.78 + 0.44 * patchy) * (1.0 + 0.55 * g) * (1.0 + 0.42 * k);
  r.c = mix(r.c, r.c * vec3(0.86, 1.02, 0.84), smoothstep(0.30, 0.55, g) * 0.6);                                              // greenish olivine grains
  r.n = normalize(vec3(grain.n.xy * 0.40 + rock.n.xy * 0.50 + vec2(0.0, (bright - 0.5) * 0.10), 1.0)); r.a = 1.0; r.gloss = 0.05;
  return r;
}

/** s = along the plate, d = depth in the plate, e.x = distance from the plate boundary along the plate, e.y = d / thickness */
Rock oceanic(vec2 m, vec2 e, vec2 p, float young) {
  float wob = (fbm2(m * vec2(1.1, 2.3)) - 0.5), wob2 = fbm2(m * 3.1 + 5.0) - 0.5, big = fbm2(m * vec2(0.33, 0.62));
  float d = m.y;
  Photo ba = photo(M_BASALT, m * 2.35, 0.0), pe = mantleRock(m * vec2(1.02, 1.18) + 0.2);
  float dikes = texture(uNoise, vec2(m.x * 2.7, d * 0.22)).r;                                                  // sheeted dikes: upright stripes
  vec3 cBasalt = ba.c * (0.85 + 0.75 * dikes);
  vec3 cGabbro = ba.c * vec3(2.35, 2.15, 1.95) * (0.95 + 0.6 * wob);
  vec3 cMantle = pe.c * mix(vec3(0.072, 0.081, 0.079), vec3(0.112, 0.115, 0.102), young) * (0.60 + 0.80 * big);
  float moho = 0.108 + wob * 0.022;
  vec3 c = mix(cBasalt, cGabbro, smoothstep(0.050, 0.064, d + wob2 * 0.02));
  c = mix(c, cMantle, smoothstep(moho - 0.005, moho + 0.005, d));
  float sed = 1.0 - smoothstep(0.012, 0.017, d + wob2 * 0.012 + young * 0.012);                                // thin pale mud on top of the plate
  c = mix(c, vec3(0.36, 0.315, 0.245) * (0.8 + 0.4 * dikes), sed * (1.0 - 0.75 * smoothstep(0.0, 1.2, e.x)));
  float heat = smoothstep(0.60, 1.02, e.y + wob * 0.22);                                                      // the base of the plate is warm and passes into the rock below
  c = mix(c, vec3(0.105, 0.060, 0.042) * (0.6 + 1.6 * pe.h), heat * 0.8);
  Rock r; r.c = c; r.n = normalize(mix(ba.n, pe.n, smoothstep(moho - 0.01, moho + 0.01, d)) * vec3(1.3, 1.3, 1.0));
  r.a = 1.0 - smoothstep(0.93, 1.10, e.y + wob * 0.26 + wob2 * 0.12); r.gloss = 0.10;
  if (m.x > -0.4 && m.x <= 0.0) {                                                                             // the leading edge is a ragged break, not a saw cut
    float cut = 0.03 + (e.y < 0.5 ? 0.17 : 0.30) * pow(abs(e.y - 0.5) * 2.0, 2.4) + wob * 0.16 + wob2 * 0.07;
    r.a *= smoothstep(cut - 0.012, cut + 0.012, -m.x);
    r.c = mix(r.c, vec3(0.098, 0.062, 0.046), 0.7 * (1.0 - smoothstep(cut, cut + 0.14, -m.x)));
  }
  return r;
}

/** m = (fixed column label, depth), follows the beds; n = the same rock point without the slope of the surface, for rock that has no beds; e.x = layer (1 = base of the crust, 2 = base of the plate), e.y = height above the sinking plate */
Rock continental(vec2 m, vec2 n, vec2 e, vec2 p, float other) {
  float wob = fbm2(vec2(m.x * 0.55, m.y * 1.1)) - 0.5, wob2 = fbm2(m * 2.4 + 9.0) - 0.5, k = e.x, big = fbm2(m * vec2(0.4, 0.7) + 3.0);
  float bed = k + wob * 0.12 + wob2 * 0.02;
  Photo st = photo(M_STRATA, vec2(m.x * 1.15, m.y * 2.05 + wob * 0.10 + other * 0.37), 1.0), ba = photo(M_BASEMENT, n * vec2(1.25, 1.45) + other * 0.5, 0.0), pe = mantleRock(n * vec2(1.0, 1.15));
  vec3 cStrata = st.c * (0.80 + 0.28 * big);
  if (other > 0.5) cStrata = mix(cStrata, cStrata.brg * vec3(0.8, 0.95, 0.95), 0.55);
  vec3 cBase = ba.c * mix(vec3(1.36, 1.22, 1.10), vec3(1.10, 1.08, 1.06), big) * (0.84 + 0.32 * wob2);
  if (other > 0.5) cBase *= vec3(0.86, 0.98, 1.06);
  vec3 cLower = ba.c * vec3(0.72, 0.68, 0.66) * (0.8 + 0.4 * big);
  vec3 cMantle = pe.c * vec3(0.200, 0.184, 0.146) * (0.66 + 0.66 * big);
  float up = smoothstep(0.385, 0.415, bed), low = smoothstep(0.62, 0.86, bed + wob2 * 0.12), mo = smoothstep(0.985, 1.01, k + wob * 0.05 + wob2 * 0.03);
  vec3 c = mix(cStrata, cBase, up); c = mix(c, cLower, low); c = mix(c, cMantle, mo);
  float free = smoothstep(0.0, 0.05, e.y), warm = smoothstep(1.66, 1.96, k + wob * 0.22) * free;                // the base of the plate passes into the warm rock below
  c = mix(c, vec3(0.115, 0.070, 0.050) * (0.6 + 1.2 * pe.h), warm * 0.8);
  Rock r; r.n = normalize(mix(mix(st.n, ba.n, up), pe.n, mo) * vec3(1.3, 1.3, 1.0));
  r.c = c; r.a = 1.0 - smoothstep(1.86, 2.0, k + wob * 0.16 + wob2 * 0.10) * free; r.gloss = 0.08;
  return r;
}`;

const FRAG = HEIGHT + NOISE + PHOTO + LIGHTING + HAZE + materialDefines() + /* glsl */`
uniform vec3 cameraPosition; uniform sampler2D uFlow, uMelt; uniform vec4 uFlowBox, uMeltBox, uQuake[6]; uniform float uRun, uWater;
uniform float uBuilt;            // height of the volcano layer at full weight, 0 = the scene has no volcanoes
uniform vec3 uKey;               // light on the cut faces: comes in at a low angle, so the grain of the rock shows
uniform int uKind; uniform float uFace;             // 0 = front, -1 = left side, 1 = right side
in vec3 vW; in vec4 vM; in vec2 vT; out vec4 outColor;
` + ROCK + '\n#ifdef COLLISION\n' + COLLISION_ROCK + '\n#endif\n' + /* glsl */`
#ifdef RIDGE
${PROFILE}
${RIDGE_ROCK}
#define QUAKE_SIZE 0.42                // small earthquakes
#define QUAKE_REACH 1.45
#define QUAKE_GAP 0.15
#define QUAKE_ROCK 1.0
#define EDGE 1.0
#else
#define QUAKE_SIZE 1.0
uniform float uQuakeReach;             // how far the rings travel, in units
#define QUAKE_REACH uQuakeReach
#define QUAKE_GAP (0.13 * min(uQuakeReach, 1.0))
#define QUAKE_ROCK (0.45 + 1.1 * smoothstep(0.34, 0.66, fbm2(p * 5.0 + e.xy)))                     // stronger in one rock, weaker in the next: no perfect circles
#define EDGE 0.5                     // how far the smooth edge of a cut face reaches, in pixels
#endif
void main() {
  bool front = uFace == 0.0;
  vec2 p = front ? vW.xy : vec2(vW.z, vW.y);                                 // position on the face
  float top = front ? meshHeightFront(vW.x) : meshHeightSide(uFace < 0.0 ? 0.0 : 1.0, vW.z);
  float px = max(fwidth(vW.y), 1e-5), cover = saturate((top - vW.y) / px + EDGE) * saturate((vW.y - uBlock.w) / px + 0.5);
  if (front) { float pxx = max(fwidth(vW.x), 1e-5); cover *= saturate((vW.x - uBlock.x) / pxx + EDGE) * saturate((uBlock.y - vW.x) / pxx + EDGE); }
  if (cover <= 0.0) discard;
  vec2 m = vM.xy, rockShift = vec2(0.0);
  // earthquake waves: rings that shake the rock while they pass
  float ringLight = 0.0, flash = 0.0;
  if (front) for (int i = 0; i < 6; i++) {
    vec4 e = uQuake[i]; if (e.w <= 0.0) continue;
    vec2 v = p - e.xy; float r = length(v) / QUAKE_SIZE, wave = 0.0;
    for (int k = 0; k < 3; k++) { float R = e.z * QUAKE_REACH - float(k) * QUAKE_GAP; if (R > 0.0) wave += exp(-pow((r - R) / (0.011 + 0.010 * R), 2.0)) * (1.0 - 0.27 * float(k)); }
    wave *= QUAKE_ROCK * pow(1.0 - e.z, 0.9) * smoothstep(0.0, 0.10, e.z) * e.w;
    rockShift += v / max(r, 0.01) * wave * 0.022; ringLight += wave;
    float f = smoothstep(0.0, 0.03, e.z) * (1.0 - smoothstep(0.10, 0.42, e.z)) * e.w; vec2 u = v / max(r, 1e-4); float spokes = 0.35 + 0.65 * pow(n1(u * 0.31 + e.xy * 0.1), 2.0) * 2.0;
    flash += f * (exp(-r * r * 900.0) * 5.0 + exp(-r * 15.0) * 1.25 * spokes);
  }
  m += rockShift; vec2 q = p + rockShift;
  Rock k;
  #ifdef COLLISION
  k = collisionRock(uKind, m, vT, vM, rockShift, q);
  #else
  if (uKind == 0) k = asthenosphere(front ? q : vec2(q.x + 7.0, q.y));
  #ifdef RIDGE
  else if (uKind == 6) k = ridgePlate(m, vM.zw, q, front, top);
  #endif
  else if (uKind == 1) k = oceanic(m, vM.zw, q, 0.0);
  else if (uKind == 4) k = oceanic(m, vM.zw, q, 1.0);
  else if (uKind == 5) { float base = vM.z <= 1.0 ? 0.1 : 0.15 + 0.93 * (vM.z - 1.0); k = oceanic(m + vec2(50.0, 0.0), vec2(-5.0, base), q, 1.0); k.c *= mix(vec3(1.0), vec3(1.20, 1.30, 1.02), smoothstep(0.985, 1.01, vM.z)); k.a = mix(1.0, k.a, smoothstep(0.0, 0.05, vM.w)); }
  else k = continental(m, vT + rockShift, vM.zw, q, uKind == 3 ? 1.0 : 0.0);
  #endif

  if (front && uBuilt > 0.0 && (uKind == 2 || uKind == 3 || uKind == 5)) {    // a volcano is built of its own lava and ash and ends on the old ground under it
    float high = texture(uAux, blockUV(vec2(vW.x, -0.001))).w * uBuilt, depth = top - vW.y, jag = (fbm2(q * 2.9) - 0.5) * 0.045;
    float over = smoothstep(-px, px, high - 0.030 + jag - depth) * smoothstep(0.030, 0.045, high);
    if (over > 0.0) {
      Photo la = photo(M_LAVA, q * vec2(3.1, -3.6), 0.0), ro = photo(M_CLIFF, vec2(q.x * 2.4, -depth * 4.0), 1.0);
      float bed = depth + (fbm2(q * vec2(1.1, 1.6)) - 0.5) * 0.030 + (nz(vec2(0.37, depth * 1.7)).r - 0.5) * 0.110, row = floor(bed / 0.046), f = fract(bed / 0.046), kind = hash1(vec2(row, 5.0)), thin = 0.35 + 0.5 * hash1(vec2(row, 9.0));
      vec3 lava = mix(vec3(0.052, 0.046, 0.045), vec3(0.085, 0.070, 0.064), hash1(vec2(row, 2.0))), ash = mix(vec3(0.165, 0.138, 0.118), vec3(0.140, 0.080, 0.058), step(0.62, kind)), dust = vec3(0.225, 0.196, 0.163);
      vec3 cc = mix(lava, kind > 0.86 ? dust : ash, smoothstep(thin - 0.12, thin + 0.12, f) * (1.0 - smoothstep(0.82, 1.0, f)) * smoothstep(0.40, 0.56, nz(vec2(q.x * 0.55 + row * 0.31, row * 0.137)).r));      // a bed is a tongue: it begins and ends
      float stone = fbm2(q * 17.0), rubble = smoothstep(0.60, 0.68, stone) * step(0.35, kind); cc = mix(cc, vec3(0.135, 0.112, 0.098) * (0.6 + 0.8 * fbm2(q * 40.0)), rubble * 0.75);     // blocks between the flows
      cc *= mix(la.c / MEAN_LAVA, ro.c / MEAN_CLIFF, 0.6) * (0.75 + 0.5 * fbm2(q * 7.0));
      cc *= 1.0 - 0.45 * smoothstep(0.018, 0.0, high - 0.030 + jag - depth);                                                         // shade along the old ground
      k.c = mix(k.c, cc, over); k.n = normalize(mix(k.n, vec3(ro.n.xy * 1.2 + la.n.xy * 0.5, 1.0), over));
    }
  }

  #ifdef RIDGE
  if (uKind == 0 && front) k.c = risingHeat(k.c, q, top);
  #endif
  // direction of the rock axes on the face, from the derivatives of position and rock coordinates
  vec2 dpx = dFdx(p), dpy = dFdy(p), dmx = dFdx(vM.xy), dmy = dFdy(vM.xy);
  float det = dmx.x * dmy.y - dmx.y * dmy.x;
  vec2 es = uKind == 0 ? vec2(1.0, 0.0) : normalize((dpx * dmy.y - dpy * dmx.y) * sign(det) + vec2(1e-9, 0.0));
  // the broken face of the cut: large facets plus the photo's own relief
  float e1 = 0.012; vec2 fq = m * 0.62;
  vec2 facet = vec2(n1(fq + vec2(e1, 0.0)) - n1(fq - vec2(e1, 0.0)), n1(fq + vec2(0.0, e1)) - n1(fq - vec2(0.0, e1))) * 1.4;
  vec2 t2 = k.n.xy * 0.95 - facet;
  vec2 t = es * t2.x + vec2(-es.y, es.x) * t2.y;
  vec3 n = normalize(front ? vec3(t.x, t.y, k.n.z) : vec3(uFace * k.n.z, t.y, t.x));

  float ao = 1.0;
  ao *= 0.62 + 0.38 * smoothstep(0.0, 0.10, top - vW.y);                      // just under the ground edge
  ao *= mix(0.72, 1.0, smoothstep(uBlock.w, uBlock.w + 0.9, vW.y));           // toward the floor
  #ifdef COLLISION
  if (front) collisionShade(uKind, k.c, ao, vec4(m, vM.zw), q);
  #else
  if (front) {
    if (uKind == 1 || uKind == 4) {                                           // sheared rock along the plate boundary
      float on = smoothstep(-0.03, 0.12, vM.z), sh = fbm2(vec2(m.x * 1.2, m.y * 14.0));
      float zone = 1.0 - smoothstep(0.004, 0.034 + 0.02 * sh, m.y);
      k.c = mix(k.c, k.c * (0.35 + 0.6 * sh), zone * on); ao *= 1.0 - 0.35 * on * (1.0 - smoothstep(0.0, 0.07, m.y));
    } else if (uKind != 0 && uKind != 6) {
      float sh = fbm2(vec2(q.x * 2.0 + q.y, vM.w * 13.0)), zone = 1.0 - smoothstep(0.0, 0.045 + 0.03 * sh, vM.w);
      k.c = mix(k.c, k.c * (0.40 + 0.7 * sh), zone); ao *= 1.0 - 0.42 * (1.0 - smoothstep(0.0, 0.11, vM.w));
    }
  }
  #endif
  vec3 V = normalize(cameraPosition - vW);
  vec3 key = front ? uKey : normalize(vec3(uFace * 0.55, 0.50, 0.62)); float sunVis = front || uFace < 0.0 ? 1.0 : 0.62;
  float depthUnder = max(uWater - top, 0.0);                                  // the cut below the sea is lit from the open side, a little bluer
  vec3 c = k.c * lightFrom(key, n, sunVis, ao);
  c += uSunCol * k.gloss * 0.25 * pow(saturate(dot(reflect(-key, n), V)), 14.0) * ao;
  c = mix(c, c * vec3(0.78, 0.94, 1.04), smoothstep(0.0, 0.2, depthUnder) * exp(-(top - vW.y) * 9.0) * 0.6);

  if (front) {                                                                // melt: broken up by the grain of the rock, lights the rock around it
    vec2 mu = (vW.xy - uMeltBox.xy) / uMeltBox.zw;
    if (mu.x > 0.0 && mu.x < 1.0 && mu.y > 0.0 && mu.y < 1.0) {
    #ifdef RIDGE
      c = seepingMelt(c, k.c, q, mu);
    #else
      float g0 = fbm2(q * 4.6), g1 = fbm2(q * 14.0 + 4.0), g2 = fbm2(q * 31.0 + 2.0);
      vec4 f = texture(uMelt, mu + (vec2(g1, g0) - 0.5) * 0.008);
      float mid = 1.0 - exp(-max(f.r - 0.25, 0.0) * 0.55);                    // 0 at the rim of a body of melt, 1 where many drops lie on each other
      f.rgb = 1.0 - exp(-f.rgb * vec3(1.1, 1.0, 1.6));                        // many drops together do not get brighter without end
      float body = f.r * 0.86 + ((g0 - 0.5) * 0.7 + (g1 - 0.5) * 0.65 + (g2 - 0.5) * 0.22) * smoothstep(0.02, 0.12, f.r);
      float vein = f.b * 0.95 + ((g1 - 0.5) * 0.30 + (g2 - 0.5) * 0.24) * smoothstep(0.02, 0.2, f.b), core = max(body, vein);          // cracks stay open along their whole length
      float molten = smoothstep(0.36, 0.50, core), heat = saturate((core - 0.36) * 1.15);
      vec3 hot = mix(vec3(0.42, 0.028, 0.004), vec3(1.9, 0.36, 0.030), smoothstep(0.02, 0.30, heat)); hot = mix(hot, vec3(3.4, 1.10, 0.13), smoothstep(0.30, 0.62, heat * mix(0.62, 1.0, max(mid, smoothstep(0.3, 0.6, f.b))) + (g1 - 0.5) * 0.34));
      hot *= (0.45 + 0.95 * g2) * mix(0.55, 1.05, max(mid, f.b)); hot *= 1.0 - 0.80 * smoothstep(0.56, 0.68, g1 + (1.0 - max(mid, f.b)) * 0.13) * (1.0 - 0.7 * mid);   // dark crystals float in the melt, most of them near the rim
      vec3 warm = vec3(1.0, 0.25, 0.05) * f.g;
      c += k.c * warm * 4.0 + warm * 0.03;
      c = mix(c, vec3(0.050, 0.030, 0.026) * (0.5 + g2) + warm * 0.10, 0.80 * smoothstep(0.17, 0.33, core) * (1.0 - molten));               // rim of baked and frozen rock
      c = mix(c, hot, molten);
    #endif
    }
  }
  c = mix(c, vec3(1.02, 1.18, 1.32), min(ringLight, 1.0) * 0.72) + vec3(0.86, 0.97, 1.10) * flash;             // cool white, so it is never taken for melt
  float a = cover * k.a;
  outColor = vec4(haze(c, distance(cameraPosition, vW), 1.0) * a, a);
}`;

const FLOW_W = 48, FLOW_H = 24, FLOW_STEPS = 40;
/** Share of the plate speed at which the rock of the mantle is shown to move. Slow enough that the bands bend instead of being smeared out. */
const FLOW_SHARE = 0.28;

/** Follows the flow of the scene from t = 0 on and stores for FLOW_STEPS moments how far the rock at every grid point has come. */
class FlowMap {
  constructor(flow, box) {
    this.box = box; const W = FLOW_W, H = FLOW_H, n = W * H * 2, o = [0, 0], dt = 1 / FLOW_STEPS; this.slices = [new Float32Array(n)];
    for (let s = 1; s <= FLOW_STEPS; s++) {
      const was = this.slices[s - 1], now = new Float32Array(n); this.slices.push(now); if (!flow) continue;
      for (let j = 0, k = 0; j < H; j++) for (let i = 0; i < W; i++, k += 2) {
        const x = box[0] + ((i + 0.5) / W) * box[2], y = box[1] + ((j + 0.5) / H) * box[3]; flow(x, y, (s - 0.5) * dt, o);
        const vx = o[0] * FLOW_SHARE * dt, vy = o[1] * FLOW_SHARE * dt; this.sample(was, x - vx, y - vy, o); now[k] = vx + o[0]; now[k + 1] = vy + o[1];
      }
    }
  }
  sample(a, x, y, out) {
    const [x0, y0, w, h] = this.box, fx = Math.min(Math.max(((x - x0) / w) * FLOW_W - 0.5, 0), FLOW_W - 1.001), fy = Math.min(Math.max(((y - y0) / h) * FLOW_H - 0.5, 0), FLOW_H - 1.001);
    const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, k = (j * FLOW_W + i) * 2, d = FLOW_W * 2;
    for (let c = 0; c < 2; c++) out[c] = (a[k + c] * (1 - u) + a[k + 2 + c] * u) * (1 - v) + (a[k + d + c] * (1 - u) + a[k + d + 2 + c] * u) * v;
  }
  write(t, data) {
    const f = Math.min(Math.max(t, 0), 1) * FLOW_STEPS, s = Math.min(Math.floor(f), FLOW_STEPS - 1), u = f - s, a = this.slices[s], b = this.slices[s + 1], half = THREE.DataUtils.toHalfFloat;
    for (let i = 0, k = 0; i < a.length; i += 2, k += 4) { data[k] = half(a[i] + (b[i] - a[i]) * u); data[k + 1] = half(a[i + 1] + (b[i + 1] - a[i + 1]) * u); }
  }
}

export class Section {
  constructor(uniforms) {
    this.group = new THREE.Group();
    this.flowData = new Uint16Array(FLOW_W * FLOW_H * 4);
    this.flowTex = new THREE.DataTexture(this.flowData, FLOW_W, FLOW_H, THREE.RGBAFormat, THREE.HalfFloatType); this.flowTex.minFilter = this.flowTex.magFilter = THREE.LinearFilter;
    this.u = { ...uniforms, uFlow: { value: this.flowTex }, uFlowBox: { value: new THREE.Vector4() } };
    this.parts = []; this.materials = new Map();
  }
  material(kind, face, order) {
    // kept for the next scene: throwing them away would compile the long shader again at every change of the case
    const key = [kind, face, order, !!this.scene?.ridge].join(), kept = this.materials.get(key); if (kept) return kept;
    const m = shaderMaterial(VERT, (kind >= 10 ? '#define COLLISION\n' : '') + FRAG, { ...this.u, uKind: { value: kind }, uFace: { value: face } }, {
      defines: this.scene?.ridge ? { RIDGE: 1 } : {}, side: THREE.DoubleSide, transparent: true, depthWrite: true, depthFunc: THREE.LessEqualDepth,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation,
      polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -8 * (order + 1),
    });
    this.materials.set(key, m); return m;
  }
  mesh(geo, kind, face, order) {
    const o = new THREE.Mesh(geo, this.material(kind, face, order)); o.frustumCulled = false; o.renderOrder = 10 + order + (face ? 20 : 0);
    this.group.add(o); return o;
  }
  setScene(scene, frame) {
    for (const o of [...this.group.children]) { o.geometry.dispose(); this.group.remove(o); }
    const b = scene.block; this.block = b; this.parts = []; this.scene = scene;
    const box = [b.xMin, b.yBottom, b.xMax - b.xMin, 0.6 - b.yBottom]; this.u.uFlowBox.value.set(...box); this.flow = new FlowMap(scene.flow, box);
    const rect = (pts) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3)); g.setAttribute('mat', new THREE.BufferAttribute(new Float32Array(16), 4)); g.setAttribute('tex', new THREE.BufferAttribute(new Float32Array(8), 2)); g.setIndex([0, 1, 2, 0, 2, 3]); return g; };
    const y0 = b.yBottom, y1 = 1.4;
    this.mesh(rect([b.xMin, y0, 0, b.xMax, y0, 0, b.xMax, y1, 0, b.xMin, y1, 0]), 0, 0, 0);
    this.left = [this.mesh(rect([b.xMin, y0, -b.D, b.xMin, y0, 0, b.xMin, y1, 0, b.xMin, y1, -b.D]), 0, -1, 0)];
    this.right = [this.mesh(rect([b.xMax, y0, 0, b.xMax, y0, -b.D, b.xMax, y1, -b.D, b.xMax, y1, 0]), 0, 1, 0)];
    frame.bodies.forEach((body, n) => {
      const { nx, ny } = body, count = nx * ny, pos = new Float32Array(count * 3), idx = new Uint32Array((nx - 1) * (ny - 1) * 6);
      for (let i = 0, k = 0; i < nx - 1; i++) for (let j = 0; j < ny - 1; j++) { const a = i * ny + j, c = a + ny; idx[k++] = a; idx[k++] = a + 1; idx[k++] = c; idx[k++] = c; idx[k++] = a + 1; idx[k++] = c + 1; }
      const g = new THREE.BufferGeometry(), pa = new THREE.BufferAttribute(pos, 3), ma = new THREE.BufferAttribute(body.mat, 4);
      pa.setUsage(THREE.DynamicDrawUsage); ma.setUsage(THREE.DynamicDrawUsage);
      const ta = new THREE.BufferAttribute(body.tex || new Float32Array(count * 2), 2); ta.setUsage(THREE.DynamicDrawUsage); g.setAttribute('tex', ta);
      g.setAttribute('position', pa); g.setAttribute('mat', ma); g.setIndex(new THREE.BufferAttribute(idx, 1));
      const kind = KIND[body.material]; this.mesh(g, kind, 0, n + 1);
      const side = (face) => {
        const sp = new Float32Array(ny * 2 * 3), sm = new Float32Array(ny * 2 * 4), st = new Float32Array(ny * 2 * 2), si = [];
        for (let j = 0; j < ny - 1; j++) { const a = j * 2; si.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
        const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3)); sg.setAttribute('mat', new THREE.BufferAttribute(sm, 4)); sg.setAttribute('tex', new THREE.BufferAttribute(st, 2)); sg.setIndex(si);
        const mesh = this.mesh(sg, kind, face, n + 1); (face < 0 ? this.left : this.right).push(mesh); return { mesh, sp, sm, st, face };
      };
      this.parts.push({ body, pos, pa, ma, ta, sides: [side(-1), side(1)] });
    });
  }
  /** Rock column of a body where its grid crosses x = X; the side face shows the same rock continued into the depth of the block. */
  fillSide(part, s) {
    const { nx, ny, pos, mat } = part.body, X = s.face < 0 ? this.block.xMin : this.block.xMax; let ok = true;
    for (let j = 0; j < ny && ok; j++) {
      let i = 0; const at = (q) => pos[(q * ny + j) * 2];
      let lo = 0, hi = nx - 1; if ((at(0) - X) * (at(hi) - X) > 0) { ok = false; break; }
      while (hi - lo > 1) { const c = (lo + hi) >> 1; if (at(c) <= X) lo = c; else hi = c; } i = lo;
      const f = (X - at(i)) / (at(i + 1) - at(i) || 1), a = (i * ny + j), b = a + ny, y = pos[a * 2 + 1] + (pos[b * 2 + 1] - pos[a * 2 + 1]) * f;
      for (let e = 0; e < 2; e++) {
        const v = j * 2 + e, z = e ? -this.block.D : 0;
        s.sp[v * 3] = X; s.sp[v * 3 + 1] = y; s.sp[v * 3 + 2] = z;
        for (let c = 0; c < 4; c++) s.sm[v * 4 + c] = mat[a * 4 + c] + (mat[b * 4 + c] - mat[a * 4 + c]) * f;
        s.sm[v * 4] = z * s.face + X * 0.7 - 50;                              // the photo runs on around the corner
        if (part.body.material.startsWith('oceanic') && part.body.material !== 'oceanicRidge') s.sm[v * 4 + 2] = -5;   // no plate boundary on the sides
        s.st[v * 2] = s.sm[v * 4]; s.st[v * 2 + 1] = part.body.tex ? part.body.tex[a * 2 + 1] + (part.body.tex[b * 2 + 1] - part.body.tex[a * 2 + 1]) * f : s.sm[v * 4 + 1];
      }
    }
    s.mesh.visible = ok; s.ok = ok;
    if (ok) { s.mesh.geometry.attributes.position.needsUpdate = true; s.mesh.geometry.attributes.mat.needsUpdate = true; s.mesh.geometry.attributes.tex.needsUpdate = true; }
  }
  update(t, camera) {
    for (const p of this.parts) {
      const src = p.body.pos, dst = p.pos; for (let i = 0, k = 0, n = src.length; i < n; i += 2, k += 3) { dst[k] = src[i]; dst[k + 1] = src[i + 1]; }
      p.pa.needsUpdate = true; p.ma.needsUpdate = true; if (p.body.tex) p.ta.needsUpdate = true;
      for (const s of p.sides) this.fillSide(p, s);
    }
    this.flow.write(t, this.flowData);
    this.flowTex.needsUpdate = true;
    this.cull(camera);
  }
  cull(camera) {
    const l = camera.position.x < this.block.xMin, r = camera.position.x > this.block.xMax;
    for (const m of this.left) m.visible = l; for (const m of this.right) m.visible = r;
    for (const p of this.parts) for (const s of p.sides) if (!s.ok) s.mesh.visible = false;
  }
}
