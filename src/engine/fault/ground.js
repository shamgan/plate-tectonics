// The ground of the strike-slip block: a grid whose points are carried by the fault's motion, shaded once per pixel in the coordinates the
// land had at the start (so road, gravel, washes and beds travel and bend with the rock). Same three steps as src/engine/terrain.js.
import * as THREE from '../../../lib/three.module.js';
import { ScreenPass, shaderMaterial, target } from '../pass.js';
import { HAZE, LIGHTING, NOISE, PHOTO } from '../glsl.js';
import { materialDefines } from '../materials.js';
import { SLIP_GLSL } from '../../kin/strikeslip.js';

/** Moves a rock point from its first place to where it is now. y0 = height above the bottom of the block, which stays on the table. */
export const CARRY = SLIP_GLSL + /* glsl */`
vec3 carry(float side, vec3 p) {
  vec3 w = vec3(p.x, p.y, p.z + slipOf(side, p)); float free = smoothstep(uBlock.w, uBlock.w + 0.9, p.y); vec3 a = w; w.y += rippleOf(a) * free; w.x += trembleOf(a) * free; return w;
}
`;

const PACK = /* glsl */`
vec4 packUV(vec2 uv) { vec2 hi = floor(uv * 512.0) / 512.0; return vec4(hi, (uv - hi) * 512.0); }
vec2 unpackUV(vec4 w) { return w.xy + w.zw / 512.0; }
`;
const VERT = /* glsl */`
precision highp float; precision highp int;
uniform mat4 viewMatrix, projectionMatrix; uniform vec4 uBlock;
in vec3 position; in float side; out vec2 vG;
${CARRY}
void main() {
  vec3 p = position; vG = vec2((p.x - uBlock.x) / (uBlock.y - uBlock.x), -p.z / uBlock.z);
  gl_Position = projectionMatrix * viewMatrix * vec4(carry(side, p), 1.0);
}`;
const WHERE = PACK + /* glsl */`in vec2 vG; out vec4 outColor; void main() { outColor = packUV(clamp(vG, 0.0, 1.0)); }`;
const DRAW = PACK + /* glsl */`
uniform sampler2D uWhere, uShaded; in vec2 vG; out vec4 outColor;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), best = p, size = textureSize(uWhere, 0); float d = 1e9; vec4 here = texelFetch(uWhere, p, 0);
  if (here.x < 0.0 || distance(unpackUV(here), vG) > 0.004) for (int i = 0; i < 5; i++) {
    ivec2 q = clamp(p + ivec2(i == 1 ? 1 : i == 2 ? -1 : 0, i == 3 ? 1 : i == 4 ? -1 : 0), ivec2(0), size - 1); vec4 w = texelFetch(uWhere, q, 0);
    float e = w.x < 0.0 ? 1e8 : length((unpackUV(w) - vG) * vec2(2.0, 1.0)); if (i == 0) e *= 0.5; if (e < d) { d = e; best = q; }
  }
  outColor = vec4(texelFetch(uShaded, best, 0).rgb, 1.0);
}`;

const LAND = /* glsl */`
uniform vec4 uRoad;          // z of the middle line, half width, z of the palm row, 0
uniform float uSeason;       // 1 = rainy winter, 0 = dry summer; the years go by while the strain builds up
struct Land { vec3 c; vec3 tn; float gloss; float bump; };
/** Share of a pixel of width f around v that lies between a and b. */
float cov(float v, float a, float b, float f) { return saturate((min(v + 0.5 * f, b) - max(v - 0.5 * f, a)) / f); }
/** Small dark bushes strewn over the ground: x = how much of the pixel is bush, y = its shadow. */
vec2 bushes(vec2 m, float cell, float dens, float f) {
  vec2 g = m / cell, id = floor(g), q = g - id - (0.30 + 0.40 * vec2(hash1(id), hash1(id + 17.3)));
  if (hash1(id + 31.7) > dens) return vec2(0.0);
  float r = 0.09 + 0.17 * hash1(id + 5.1), e = max(f / cell, 0.05); q *= vec2(1.0, 0.85 + 0.4 * hash1(id + 2.2));
  return vec2(smoothstep(r + e * 0.5, r - e * 0.5, length(q)), smoothstep(r * 1.15 + e * 0.5, r * 1.15 - e * 0.5, length((q - vec2(0.13, -0.12) * (r / 0.17)) * vec2(0.8, 0.9))));
}
/** Freshly broken ground along the fault: 1 in the churned strip. It opens when the slip arrives. */
float broken(vec2 m, float f) {
  float q = brokenFor(m.y); if (q <= 0.0) return 0.0;
  float ragged = nz(vec2(m.y * 0.9 + (m.x < 0.0 ? 0.31 : 0.0), 0.37)).r - 0.5 + 0.7 * (nz(vec2(m.y * 4.1 + (m.x < 0.0 ? 0.77 : 0.0), 0.11)).g - 0.5);
  float road = smoothstep(uRoad.y + 0.02, uRoad.y, abs(m.y - uRoad.x)), w = (0.024 + 0.060 * ragged + 0.016 * road) * smoothstep(0.0, 0.25, q);
  return smoothstep(w + max(f, 0.003), w - max(f, 0.003), abs(m.x)) * step(0.0005, w);
}

/** m = place at the start, y = height, slope, G = (flow, marl, wadi, soft), L = (sun, sky, ridge), f = size of the pixel on the ground in x and z */
Land landAt(vec2 m, float y, vec3 N, vec4 G, vec4 L, vec2 f) {
  Land g; g.gloss = 0.0; g.bump = 0.6; float flow = G.x, marl = G.y, wadi = G.z, soft = G.w, slope = 1.0 - N.y, ridge = L.z, east = smoothstep(-0.6, 0.6, m.x), fp = max(f.x, f.y);
  float big = fbm2(m * 0.31 + 0.2), mid = fbm2(m * 1.7 + 3.1), fine = fbm2(m * 7.3 + 1.7), grain = fbm2(m * 23.0);
  Photo soil = photo(M_DRYSOIL, m * 3.6, 0.0), stones = photo(M_SCREE, m * 5.3, 0.0), pebbles = photo(M_SCREE, m * 11.7 + 0.3, 0.0), sand = photo(M_SAND, m * 4.4, 0.0);

  // --- gravel plain: old surfaces carry a dark varnish of flint; the floods that cross it left pale, branching tracks -------------------
  // both slopes of the valley lead toward the middle and back to the stream bed: along = down the slope, across = beside it
  vec2 slopeWarp = vec2(fbm2(m * 0.42), fbm2(m * 0.42 + 0.5)) - 0.5; float across = m.y - 0.42 * sqrt(m.x * m.x + 0.25) + 0.55 * slopeWarp.y; vec2 w = vec2(m.x + 0.5 * slopeWarp.x, across);
  float braid = nz(w * vec2(0.19, 1.45)).g, braid2 = nz(w * vec2(0.34, 3.30) + 0.3).r;
  float track = max(smoothstep(0.52, 0.80, braid), smoothstep(0.52, 0.88, braid2) * 0.45); track = max(track, smoothstep(0.26, 0.56, flow + (fine - 0.5) * 0.1));
  float o1 = nz(w * vec2(0.16, 0.62) + 0.17).r, o2 = nz(w * vec2(0.55, 1.90) + 0.61).g, o3 = nz(w * vec2(1.70, 4.60) + 0.33).r, old = smoothstep(0.34, 0.74, 0.44 * o1 + 0.32 * o2 + 0.24 * o3) * (1.0 - 0.75 * track);      // from wide to small, without a sharp edge
  vec3 cPale = tint(soil.c, MEAN_DRYSOIL, mix(vec3(0.415, 0.325, 0.222), vec3(0.470, 0.385, 0.275), mid), 0.06);
  vec3 cVarnish = tint(stones.c, MEAN_SCREE, mix(vec3(0.205, 0.150, 0.106), vec3(0.262, 0.196, 0.140), fine), 0.08);
  vec3 cGravel = tint(stones.c, MEAN_SCREE, mix(vec3(0.312, 0.234, 0.158), vec3(0.355, 0.272, 0.188), mid), 0.10);
  vec3 c = mix(mix(cGravel, cPale, 0.35 + 0.3 * mid), cVarnish, old * 0.66); c = mix(c, cPale * (0.92 + 0.2 * grain), track * 0.62);
  c *= 0.84 + 0.34 * grain; g.tn = mix(stones.n, soil.n, 0.5 * track + 0.2);
  c *= mix(0.80, 1.08, ridge);

  // --- marl badlands: soft, nearly white lake beds cut into sharp little gullies ---------------------------------------------------------
  float hill = saturate(1.0 - soft);
  float lam = texture(uNoise, vec2(m.x * 0.05, y * 9.0 + mid * 0.15)).r;
  vec3 cMarl = tint(soil.c, MEAN_DRYSOIL, mix(vec3(0.545, 0.468, 0.352), vec3(0.42, 0.335, 0.235), smoothstep(0.45, 0.75, lam)), 0.05) * mix(0.62, 1.10, ridge);

  // --- rocky hills: beds of different hardness crop out as bands at the same height; pale limestone in the west, red sandstone over granite in the east -----
  vec2 cu = abs(N.x) > abs(N.z) ? vec2(m.y, y) : vec2(m.x, y);
  Photo rock = photo(M_CLIFF, cu * vec2(3.4, 3.9), 1.0), rubble = photo(M_SCREE, m * 7.1, 0.0);
  float lay = y + 0.05 * m.x * (1.0 - 2.0 * east) + (mid - 0.5) * 0.035, b1 = texture(uNoise, vec2(0.13 + big * 0.02, lay * 3.1)).g, b2 = texture(uNoise, vec2(0.57 + mid * 0.02, lay * 9.3)).r;
  vec3 west = mix(vec3(0.215, 0.158, 0.105), vec3(0.400, 0.315, 0.215), smoothstep(0.32, 0.66, b1)); west = mix(west, vec3(0.115, 0.084, 0.062), smoothstep(0.60, 0.72, b2) * 0.70);
  vec3 red = mix(vec3(0.185, 0.098, 0.068), vec3(0.330, 0.212, 0.140), smoothstep(0.34, 0.64, b1)); red = mix(red, vec3(0.110, 0.062, 0.054), smoothstep(0.58, 0.72, b2) * 0.65); red = mix(red, vec3(0.140, 0.104, 0.090), smoothstep(0.50, 0.72, big) * 0.5);
  float steep = smoothstep(0.10, 0.34, slope + (fine - 0.5) * 0.16 + (ridge - 0.5) * 0.25);
  vec3 cRock = tint(rock.c, MEAN_CLIFF, mix(west, red, east), 0.06) * (0.78 + 0.46 * grain);
  vec3 cScree = tint(rubble.c, MEAN_SCREE, mix(mix(vec3(0.330, 0.252, 0.168), west, 0.35), mix(vec3(0.290, 0.200, 0.136), red, 0.35), east), 0.08) * (0.86 + 0.3 * grain);
  vec3 cHill = mix(cScree, cRock, steep) * mix(0.66, 1.12, ridge); cHill = mix(cHill, cPale * 0.92, smoothstep(0.28, 0.50, flow) * (1.0 - smoothstep(0.10, 0.30, slope)) * 0.7);
  c = mix(c, cHill, hill); g.tn = mix(g.tn, mix(rubble.n, rock.n, steep), hill); g.bump = mix(0.55, 1.0, hill * steep);
  c = mix(c, cMarl, marl * smoothstep(0.02, 0.4, hill + slope * 6.0) * 0.92);

  // --- plants: single grey-green bushes, denser along the tracks of the floods ----------------------------------------------------------
  float grow = soft * (0.045 + 0.42 * track * (1.0 - wadi) + 0.30 * smoothstep(0.02, 0.0, abs(wadi - 0.35) - 0.25)) * smoothstep(0.30, 0.55, big + 0.15);
  grow += soft * 0.55 * smoothstep(0.045, 0.012, abs(m.x + (mid - 0.5) * 0.05));                                       // water rises along the crushed rock of the fault: a thin green line
  float free = smoothstep(uRoad.y + 0.010, uRoad.y + 0.03, abs(m.y - uRoad.x));
  vec2 b = bushes(m * mat2(0.8, 0.6, -0.6, 0.8) + 3.7, 0.013, grow * free * 0.30, fp);
  c *= 1.0 - 0.30 * b.y; c = mix(c, mix(vec3(0.170, 0.135, 0.085), vec3(0.225, 0.185, 0.115), mid) * (0.6 + 0.8 * grain), b.x * 0.75);

  // --- stream bed: sand and rolled stones sorted into bars, no water ----------------------------------------------------------------------
  float bars = nz(vec2(m.x * 0.42 + mid * 0.10, m.y * 2.3 + 0.10 * sin(m.x * 3.0))).r;
  vec3 cBed = mix(tint(sand.c, MEAN_SAND, vec3(0.520, 0.432, 0.318), 0.05), tint(pebbles.c, MEAN_SCREE, vec3(0.315, 0.270, 0.212), 0.25) * (0.55 + 0.9 * pebbles.h), 0.85 * smoothstep(0.50, 0.62, bars + (fine - 0.5) * 0.35)) * (0.86 + 0.3 * grain);
  c = mix(c, cBed, smoothstep(0.25, 0.6, wadi)); g.tn = mix(g.tn, pebbles.n, smoothstep(0.3, 0.6, wadi) * 0.8);
  c *= 1.0 - 0.30 * smoothstep(0.03, 0.12, slope) * smoothstep(0.02, 0.2, wadi) * (1.0 - smoothstep(0.7, 0.98, wadi));               // the cut banks are darker

  // --- winters: a thin green on the flood tracks, damp sand and a thread of water in the stream bed --------------------------------------------
  if (uSeason > 0.0) {
    float flush = uSeason * soft * (0.30 + 0.70 * track) * (1.0 - smoothstep(0.1, 0.4, wadi)) * smoothstep(0.35, 0.65, mid + 0.4 * (fine - 0.5)); c = mix(c, vec3(0.150, 0.158, 0.062) * (0.6 + 0.8 * grain), flush * 0.55);
    float wet = smoothstep(0.55, 0.95, wadi) * uSeason; c *= 1.0 - 0.24 * wet;
    float thread = nz(vec2(m.x * 0.27 + 0.4, m.y * 1.15 + 0.03 * sin(m.x * 9.0))).b, water = wet * smoothstep(0.86, 0.93, thread + 0.04 * (fine - 0.5)); c = mix(c, vec3(0.165, 0.200, 0.215), water * 0.85); g.gloss = 0.5 * water; g.bump *= 1.0 - 0.9 * water;
  }

  // --- watered strip under the palms ------------------------------------------------------------------------------------------------------
  float strip = (1.0 - smoothstep(0.030, 0.052, abs(m.y - uRoad.z) + (fine - 0.5) * 0.018)) * smoothstep(-2.18, -2.05, m.x) * (1.0 - smoothstep(2.28, 2.42, m.x));
  c = mix(c, c * vec3(0.62, 0.58, 0.52), strip * 0.75);

  // --- road: grey asphalt with worn wheel tracks, white lines, pale gravel shoulders and blown sand -------------------------------------------
  float dz = m.y - uRoad.x, hw = uRoad.y, fz = max(f.y, 1e-4), fx = max(f.x, 1e-4), scar = broken(m, fp);
  float shoulder = cov(dz, -hw - 0.018 - 0.012 * mid, hw + 0.018 + 0.012 * fine, fz + 0.006); c = mix(c, cPale * vec3(1.02, 1.0, 0.98) * (0.86 + 0.3 * grain), shoulder * 0.85);
  float edge = (fine - 0.5) * 0.005, on = cov(dz, -hw + edge, hw + edge, fz);
  if (on > 0.0) {
    float tracks = exp(-pow((abs(abs(dz) - hw * 0.50) - 0.007) / 0.0055, 2.0)), patchy = smoothstep(0.62, 0.70, nz(vec2(m.x * 0.21, 0.4)).g);
    vec3 tar = vec3(0.092, 0.088, 0.084) * (0.82 + 0.22 * mid + 0.22 * (pebbles.h - 0.5)) * (1.0 + 0.14 * tracks - 0.22 * patchy);
    tar = mix(tar, cPale, smoothstep(0.60, 0.82, fine * 0.7 + mid * 0.3 + 0.55 * smoothstep(hw * 0.70, hw, abs(dz))) * 0.55);          // sand on the edges
    float lines = max(cov(abs(dz), hw - 0.0085, hw - 0.0045, fz), cov(dz, -0.0022, 0.0022, fz) * mix(0.48, smoothstep(0.5 * fx / 0.105 + 0.02, 0.0, abs(fract(m.x / 0.105) - 0.5) - 0.24), smoothstep(0.45, 1.0, 0.0044 / (1.5 * fz))));      // thinner than 1.5 pixels the dashes run together, instead of breaking up into steps
    tar = mix(tar, vec3(0.66, 0.65, 0.60) * (0.8 + 0.3 * grain), lines * 0.86);
    // cracks that fan out from the break, only after the slip
    float q = brokenFor(m.y), ax = abs(m.x);
    if (q > 0.0 && ax < 0.24) { float n = nz(vec2(m.x * 1.9 + m.y * 1.1, m.y * 2.3 - m.x * 0.6)).b, crack = smoothstep(0.90, 0.965, n) * smoothstep(0.24, 0.03, ax); tar *= 1.0 - 0.75 * crack * smoothstep(0.0, 0.3, q); }
    c = mix(c, tar, on); g.tn = mix(g.tn, vec3(0.0, 0.0, 1.0), on * 0.85); g.gloss = 0.05 * on;
  }
  // --- the fault itself: before the earthquake a faint line, afterwards torn ground with clods and pieces of asphalt -----------------------------
  float line = smoothstep(0.017 + fp, 0.0, abs(m.x + (nz(vec2(m.y * 0.7, 0.2)).r - 0.5) * 0.022 + (nz(vec2(m.y * 3.1, 0.6)).g - 0.5) * 0.020)) * (1.0 - on) * (1.0 - 0.85 * smoothstep(0.2, 0.6, wadi)) * smoothstep(0.22, 0.52, nz(vec2(m.y * 0.9, 0.45)).g); c *= 1.0 - 0.48 * line * soft;
  float q = brokenFor(m.y), ax = abs(m.x);
  if (q > 0.0 && ax < 0.16) {                                                // cracks beside the break, slanting toward it
    float ladder = abs(fract((m.y + m.x * 1.5) * 8.5 + 1.3 * nz(m * 0.8).r) - 0.5) * 2.0, reach = 0.055 + 0.09 * nz(vec2(m.y * 1.7, 0.83)).g; c *= 1.0 - 0.55 * smoothstep(0.10 + fp * 9.0, 0.0, ladder) * smoothstep(reach, reach * 0.3, ax) * (0.10 / (0.10 + fp * 9.0)) * smoothstep(0.0, 0.3, q);
  }
  if (scar > 0.0) {
    float clod = nz(m * vec2(5.0, 4.1)).b * 0.55 + 0.45 * pebbles.h, rim = 1.0 - scar; vec3 torn = mix(vec3(0.120, 0.084, 0.056), vec3(0.430, 0.335, 0.232), smoothstep(0.28, 0.72, clod)) * (0.70 + 0.6 * stones.h);
    float slab = smoothstep(0.47, 0.53, nz(m * 3.1 + 0.4).r + 0.10 * (nz(m * 9.0).g - 0.5)); torn = mix(torn, vec3(0.088, 0.085, 0.082) * (0.8 + 0.6 * pebbles.h), on * slab);     // pieces of the road surface among the clods
    c = mix(c, torn, scar); c *= 1.0 - 0.35 * smoothstep(0.0, 0.5, scar) * smoothstep(1.0, 0.5, scar); g.tn = mix(g.tn, normalize(pebbles.n * vec3(2.2, 2.2, 1.0)), scar); g.bump = mix(g.bump, 1.3, scar);
  }
  g.c = c; return g;
}`;

const SHADE = PACK + NOISE + PHOTO + LIGHTING + HAZE + materialDefines() + CARRY + LAND + /* glsl */`
uniform vec3 cameraPosition; uniform vec2 uGrid; uniform sampler2D uWhere, uGround, uMask, uLightMap, uShadow; uniform float uGhost; out vec4 outColor;
vec2 nearStep(ivec2 e, vec2 uv) {
  ivec2 p = ivec2(gl_FragCoord.xy), size = textureSize(uWhere, 0); vec4 a = texelFetch(uWhere, min(p + e, size - 1), 0), b = texelFetch(uWhere, max(p - e, ivec2(0)), 0);
  vec2 da = a.x < 0.0 ? vec2(1.0) : unpackUV(a) - uv, db = b.x < 0.0 ? vec2(1.0) : uv - unpackUV(b), d = dot(da, da) < dot(db, db) ? da : db;
  return min(abs(d), vec2(0.05)) * sign(d);
}
void main() {
  vec4 w = texelFetch(uWhere, ivec2(gl_FragCoord.xy), 0); if (w.x < 0.0) { outColor = vec4(0.0); return; }
  vec2 uv = unpackUV(w), world = vec2(uBlock.y - uBlock.x, uBlock.z), m = vec2(uBlock.x + uv.x * world.x, -uv.y * world.y);
  vec2 gx = nearStep(ivec2(1, 0), uv), gy = nearStep(ivec2(0, 1), uv); gMax = max(length(gx * world), length(gy * world)) * 12.0;
  vec2 f = vec2(abs(gx.x) + abs(gy.x), abs(gx.y) + abs(gy.y)) * world, tuv = (uv * uGrid + 0.5) / (uGrid + 1.0);
  vec4 A = textureGrad(uGround, tuv, gx, gy), G = textureGrad(uMask, tuv, gx, gy), L = textureGrad(uLightMap, tuv, gx, gy);
  float side = m.x < 0.0 ? -1.0 : 1.0, e = 0.012; vec3 p = vec3(m.x, A.x, m.y);
  // the strained ground: how the motion turns the surface
  float u0 = slipOf(side, p), ux = (slipOf(side, p + vec3(e * side, 0.0, 0.0)) - u0) * side / e, uz = (slipOf(side, p + vec3(0.0, 0.0, e)) - u0) / e;
  vec3 P = vec3(m.x, A.x, m.y + u0); vec2 rip = vec2(0.0); if (uSlip.w > 0.0) { float r0 = rippleOf(P); rip = vec2(rippleOf(P + vec3(e, 0.0, 0.0)) - r0, rippleOf(P + vec3(0.0, 0.0, e)) - r0) / e; P.y += r0; }
  Land g = landAt(m, A.x, normalize(vec3(-A.y, 1.0, -A.z)), vec4(A.w, G.xyz), L, f);
  vec3 N = vec3(A.z * ux - (1.0 + uz) * A.y, 1.0 + uz, -A.z); N = normalize(N / N.y + vec3(-rip.x, 0.0, -rip.y));
  vec3 tx = normalize(vec3(N.y, -N.x, 0.0)), tz = cross(tx, N), n = normalize(N * g.tn.z + (tx * g.tn.x + tz * g.tn.y) * g.bump);
  float shade = textureGrad(uShadow, uv, gx, gy).r, sun = L.x * (1.0 - 0.88 * shade), ao = L.y * L.y * (1.0 - 0.45 * shade);
  vec3 V = normalize(cameraPosition - P), c = g.c * diffuseLight(n, sun, ao);
  c += uSunCol * g.gloss * pow(saturate(dot(reflect(-uSun, n), V)), 18.0) * sun;
  if (uGhost > 0.0) {                                                        // where the road and the row of trees were at the start: thin broken lines that stay in the world while the ground has moved
    float px = max(length(vec2(gx.y, gy.y)) * world.y, 1e-5), thick = max(0.75 * px, 0.0026), dash = smoothstep(0.30, 0.24, abs(fract(P.x / 0.15) - 0.5)), dots = smoothstep(0.30, 0.20, abs(fract(P.x / 0.065) - 0.5));
    float e1 = abs(abs(P.z - uRoad.x) - uRoad.y), e2 = abs(P.z - uRoad.z); vec2 lit = vec2(smoothstep(thick + 0.6 * px, thick - 0.4 * px, e1), smoothstep(thick + 0.6 * px, thick - 0.4 * px, e2)), rim = vec2(smoothstep(thick + 2.2 * px, thick, e1), smoothstep(thick + 2.2 * px, thick, e2));
    float open = smoothstep(0.45, 0.90, G.z), show = uGhost * open; dots *= step(-2.1, P.x) * step(P.x, 2.3);      // only on the plain: hills have come between
    c *= 1.0 - 0.30 * show * max(rim.x * dash, rim.y * dots); c = mix(c, vec3(1.50, 1.47, 1.40), show * 0.68 * max(lit.x * dash, lit.y * dots));
  }
  outColor = vec4(haze(c, distance(cameraPosition, P), P.y), 1.0);
}`;

function makeGrid(ground, nx, heightAt, block) {
  const half = nx / 2, nz = nx / 2, side = half + 1, rows = nz + 1, count = side * rows * 2, pos = new Float32Array(count * 3), sd = new Float32Array(count), idx = new Uint32Array(half * nz * 12);
  let v = 0, k = 0;
  for (const s of [-1, 1]) {
    const first = v, x0 = s < 0 ? block.xMin : 0, w = s < 0 ? -block.xMin : block.xMax;
    for (let j = 0; j < rows; j++) for (let i = 0; i < side; i++, v++) { const x = x0 + (i / half) * w, z = (-j / nz) * block.D; pos[v * 3] = x; pos[v * 3 + 1] = heightAt(ground, x, z); pos[v * 3 + 2] = z; sd[v] = s; }
    for (let j = 0; j < nz; j++) for (let i = 0; i < half; i++) { const a = first + j * side + i, b = a + 1, c = a + side, d = c + 1; idx[k++] = a; idx[k++] = b; idx[k++] = (i + j) & 1 ? c : d; idx[k++] = (i + j) & 1 ? b : a; idx[k++] = d; idx[k++] = c; }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('side', new THREE.BufferAttribute(sd, 1)); g.setIndex(new THREE.BufferAttribute(idx, 1)); return g;
}

const texture = (data, w, h, type, aniso) => {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, type); t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = aniso; t.needsUpdate = true; return t;
};

export class FaultGround {
  /** ground, light: from the scene's bake functions; heightAt(ground, x, z) */
  constructor(uniforms, tier, ground, light, heightAt, block, road) {
    const n = ground.W * ground.H, half = THREE.DataUtils.toHalfFloat, { W, H, h, dx, dz } = ground, a = new Uint16Array(n * 4), m = new Uint8Array(n * 4), l = new Uint8Array(n * 4), b8 = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
    for (let j = 0, o = 0; j < H; j++) for (let i = 0; i < W; i++, o++) {
      const i0 = Math.max(i - 1, 0), i1 = Math.min(i + 1, W - 1), j0 = Math.max(j - 1, 0), j1 = Math.min(j + 1, H - 1), r = j * W;
      a[o * 4] = half(h[o]); a[o * 4 + 1] = half((h[r + i1] - h[r + i0]) / ((i1 - i0) * dx)); a[o * 4 + 2] = half(-(h[j1 * W + i] - h[j0 * W + i]) / ((j1 - j0) * dz)); a[o * 4 + 3] = half(ground.flow[o]);
      m[o * 4] = b8(ground.marl[o]); m[o * 4 + 1] = b8(ground.wadi[o]); m[o * 4 + 2] = b8(ground.soft[o]); m[o * 4 + 3] = 255;
      l[o * 4] = b8(light.vis[o]); l[o * 4 + 1] = b8(light.ao[o]); l[o * 4 + 2] = b8(light.ridge[o]); l[o * 4 + 3] = 255;
    }
    this.textures = [texture(a, W, H, THREE.HalfFloatType, tier.anisotropy), texture(m, W, H, THREE.UnsignedByteType, tier.anisotropy), texture(l, W, H, THREE.UnsignedByteType, tier.anisotropy)];
    this.where = target(4, 4, { depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }); this.shaded = target(4, 4, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.u = { ...uniforms, uGrid: { value: new THREE.Vector2(W - 1, H - 1) }, uGround: { value: this.textures[0] }, uMask: { value: this.textures[1] }, uLightMap: { value: this.textures[2] }, uRoad: { value: new THREE.Vector4(...road) }, uWhere: { value: this.where.texture }, uShaded: { value: this.shaded.texture } };
    this.shade = new ScreenPass(SHADE, this.u); this.make = (nx) => makeGrid(ground, nx, heightAt, block);
    const g = this.make(tier.mesh), one = (frag) => { const o = new THREE.Mesh(g, shaderMaterial(VERT, frag, this.u, { side: THREE.DoubleSide })); o.frustumCulled = false; return o; };
    this.mesh = one(DRAW); this.mesh.renderOrder = 1; this.twin = one(WHERE); this.first = new THREE.Scene(); this.first.add(this.twin); this.none = new THREE.Color().setRGB(-1, -1, -1);
  }
  setMesh(nx) { this.mesh.geometry.dispose(); this.mesh.geometry = this.twin.geometry = this.make(nx); }
  resize(w, h) { this.where.setSize(w, h); this.shaded.setSize(w, h); }
  prepare(renderer, camera) {
    const a = renderer.getClearAlpha(); renderer.setRenderTarget(this.where); renderer.setClearColor(this.none, 0); renderer.clear(true, true, false); renderer.render(this.first, camera);
    renderer.setClearColor(0x000000, a); this.shade.render(renderer, this.shaded);
  }
  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.twin.material.dispose(); this.shade.material.dispose(); this.where.dispose(); this.shaded.dispose(); this.textures.forEach((t) => t.dispose()); }
}
