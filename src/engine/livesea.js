// A moving sea. The scene brings key frames of a shallow-water solver (src/sim/flood.js); this file turns them into pictures:
//   1. compose: two neighbouring key frames -> one map of the block: level, flow, wet ground | foam, mud. All other shaders read that map.
//   2. the water itself: a grid lifted to the level, plus the cut front and left side, shaded like the still sea in water.js, with foam and mud.
// Used only by scenes with `live`; other scenes keep the flat sea of water.js.
import * as THREE from '../../lib/three.module.js';
import { ScreenPass, shaderMaterial, target } from './pass.js';
import { HEIGHT, HAZE, LIGHTING, NOISE } from './glsl.js';
import { SHADOW } from './props.js';

/** Reading the composed map. */
export const SEA = /* glsl */`
uniform sampler2D uTide, uTideLook;           // (level, speed along x, speed along z, wet ground 0..1) and (foam, mud, depth of the water, 0)
uniform float uFlowRate;                    // solver time per second on the screen
vec4 seaAt(vec2 xz) { return textureLod(uTide, clamp(blockUV(xz), 0.0, 1.0), 0.0); }
const vec3 CLEAR_A = vec3(5.6, 1.45, 0.86), CLEAR_S = vec3(0.006, 0.050, 0.092), MUD_A = vec3(46.0, 60.0, 86.0), MUD_S = vec3(3.1, 2.75, 2.45);
/** How strongly the water swallows (A) and scatters (SC) light. The shallows are drawn only a few hundredths deep: they get the strength of real shallow water. */
void waterBody(float depth, float mud, out vec3 A, out vec3 SC) {
  float k = 1.0 + 5.0 * exp(-max(depth, 0.0) * 13.0) * smoothstep(0.003, 0.016, depth); A = CLEAR_A * vec3(k * 0.8 + 0.2, k, k) + MUD_A * mud; SC = CLEAR_S * vec3(1.0, k, k) + MUD_S * mud;
}
/** Way of the light from a point under water (depth d) to the eye in direction V, up to the surface or to the cut front and side. */
float wayOut(vec3 P, vec3 V, float d) { float s = d / max(V.y, 0.02); if (V.z > 0.001) s = min(s, -P.z / V.z); if (V.x < -0.001) s = min(s, (uBlock.x - P.x) / V.x); return max(s, 0.0); }
/** Share of light left after a way S: green sets the common dimming, red and blue follow it (the ground shader applies the same tint). */
vec3 waterTint(vec3 A, float S) { return exp((A.g - A) * min(S, 1.2)); }
vec4 seaLook(vec2 xz) { return textureLod(uTideLook, clamp(blockUV(xz), 0.0, 1.0), 0.0); }
`;

const COMPOSE = /* glsl */`
uniform highp sampler2D uA, uB, uLookA, uLookB, uHeight; uniform float uMixAB, uGrid[6]; uniform vec2 uCells;
in vec2 vUV; layout(location = 0) out vec4 outSea; layout(location = 1) out vec4 outLook;
float soft(float a) { return a > 30.0 ? a : log(1.0 + exp(a)); }
float gridU(float x) { return (x + uGrid[3] * uGrid[2] * (soft((x - uGrid[0]) / uGrid[2]) - soft((x - uGrid[1]) / uGrid[2])) - uGrid[4]) / (uGrid[5] - uGrid[4]); }
/** Smooth reading (cubic B-spline from four linear samples): no trace of the solver's cells. */
void smoothRead(vec2 uv, out vec4 s, out vec4 l) {
  vec2 p = uv * uCells - 0.5, i = floor(p), f = p - i, f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0, w3 = f3 / 6.0, w2 = 1.0 - w0 - w1 - w3, g0 = w0 + w1, g1 = w2 + w3;
  vec2 a = (i - 0.5 + w1 / g0) / uCells + 0.0, b = (i + 1.5 + w3 / g1) / uCells;
  s = vec4(0.0); l = vec4(0.0);
  for (int k = 0; k < 4; k++) {
    vec2 q = vec2((k & 1) == 0 ? a.x : b.x, (k & 2) == 0 ? a.y : b.y); float w = ((k & 1) == 0 ? g0.x : g1.x) * ((k & 2) == 0 ? g0.y : g1.y);
    s += w * mix(textureLod(uA, q, 0.0), textureLod(uB, q, 0.0), uMixAB); l += w * mix(textureLod(uLookA, q, 0.0), textureLod(uLookB, q, 0.0), uMixAB);
  }
}
void main() {
  float x = mix(uBlock.x, uBlock.y, vUV.x); vec4 s, l; smoothRead(vec2(gridU(x), vUV.y), s, l);
  float bed = textureLod(uHeight, vUV, 0.0).x;
  outSea = vec4(s.x, s.y, -s.z, l.b); outLook = vec4(l.r, l.g, clamp(s.x - bed, 0.0, 1.0), 0.0);
}`;

const VERT = /* glsl */`
precision highp float; precision highp int; uniform mat4 viewMatrix, projectionMatrix; uniform vec4 uBlock; uniform sampler2D uTide, uTideLook, uNoise; uniform float uTime; uniform int uFace;
in vec3 position; out vec3 vW;
void main() {
  vec3 p = position;
  if (uFace == 0) {
    vec2 uv = vec2((p.x - uBlock.x) / (uBlock.y - uBlock.x), -p.z / uBlock.z); vec4 s = textureLod(uTide, uv, 0.0), l = textureLod(uTideLook, uv, 0.0);
    float rough = l.r * smoothstep(0.004, 0.03, l.z);                          // the breaking front is a heap of tumbling water, not a smooth step
    vec2 q = p.xz - s.yz * 0.10 * sin(uTime * 0.7);
    p.y = s.x + rough * (textureLod(uNoise, q * 4.1 + uTime * vec2(0.05, 0.03), 0.0).r + textureLod(uNoise, vec2(q.x + 0.6 * q.y, q.y - 0.6 * q.x) * 11.0 - uTime * 0.06, 0.0).g - 0.9) * 0.012;
  }
  vW = p; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const COMMON = HEIGHT + NOISE + LIGHTING + HAZE + SEA + SHADOW + /* glsl */`
uniform vec3 cameraPosition; in vec3 vW; out vec4 outColor;                      // colour, and in alpha the share of light that comes through from behind
/** Light scattered into a ray of length S that starts at depth d and goes down by mu per unit: closed form for even water under a light that fades with depth. */
vec3 glowOf(vec3 A, vec3 SC, float mud, float S, float d, float mu, vec3 sun) {
  vec3 ks = vec3(4.4, 1.35, 0.95) + MUD_A * mud * 0.35, ka = vec3(3.0, 1.1, 0.7) + MUD_A * mud * 0.25, a = A + ks * mu, b = A + ka * mu;
  return SC * (sun * 1.5 * exp(-ks * d) * (1.0 - exp(-a * S)) / a + uSkyCol * exp(-ka * d) * (1.0 - exp(-b * S)) / b);
}
/** Outside the block the sea goes on, over ground like that at the edge (colour matched to what the ground shader gives under water, haze included). */
vec3 beyond(vec3 q, float level) {
  vec4 h = textureLod(uHeight, clamp(blockUV(q.xz), 0.0, 1.0), 5.0); return mix(vec3(0.300, 0.245, 0.185), vec3(0.430, 0.190, 0.154), smoothstep(0.04, 0.30, level - h.x)) * diffuseLight(normalize(vec3(-h.y, 1.0, -h.z)), 1.0, 0.95) * exp(-max(level - h.x, 0.0) * vec3(3.2, 1.0, 0.7));
}
float floorAt(vec3 q) { return heightAt(vec2(clamp(q.x, uBlock.x, uBlock.y), clamp(q.z, -uBlock.z, 0.0))); }
/** 1 = the ray from P leaves the block above the ground, so no ground is drawn behind it. Rays that meet the ground close to that edge pass over softly (q = where). */
float leaves(vec3 P, vec3 V, vec3 q) {
  float sx = abs(V.x) < 1e-4 ? 1e4 : ((V.x < 0.0 ? uBlock.x : uBlock.y) - P.x) / V.x, sz = V.z < -1e-4 ? (-uBlock.z - P.z) / V.z : 1e4; vec3 e = P + V * min(sx, sz); if (e.y > floorAt(e) - 0.004) return 1.0;
  float gap = min(V.x < -0.02 ? q.x - uBlock.x : V.x > 0.02 ? uBlock.y - q.x : 9.0, V.z < -0.02 ? q.z + uBlock.z : 9.0); return 1.0 - smoothstep(0.02, 0.30, gap);
}
`;

const FRAG_TOP = COMMON + /* glsl */`
vec3 waveNormal(vec2 p, float dist) {
  float t = uTime, fade = 1.0 / (1.0 + dist * 0.05); vec2 e = vec2(0.004, 0.0);
  #define WAVE(q) (texture(uNoise, (q) * 0.55 + vec2(t * 0.006, t * 0.003)).r * 1.0 + texture(uNoise, (q).yx * 1.45 - vec2(t * 0.009, -t * 0.007)).g * 0.45 + texture(uNoise, (q) * 4.1 + vec2(-t * 0.02, t * 0.016)).b * 0.10)
  float h = WAVE(p), hx = WAVE(p + e.xy), hy = WAVE(p + e.yx);
  return vec3((h - hx) * 6.0 * fade, 1.0, (h - hy) * 6.0 * fade);
}
/** A pattern that is carried by the water: two copies drift along and take turns, so it never stretches. */
vec4 carried(vec2 xz, vec2 vel, float scale) {
  float ph = uTime * 1.3, a = fract(ph), b = fract(ph + 0.5); vec2 d = vel * uFlowRate / 1.3;
  vec2 qa = (xz - d * (a - 0.5)) * scale + floor(ph) * vec2(0.37, 0.73), qb = (xz - d * (b - 0.5)) * scale + floor(ph + 0.5) * vec2(0.61, 0.29) + 0.5;
  return mix(texture(uNoise, qa), texture(uNoise, qb), abs(a * 2.0 - 1.0));
}
void main() {
  vec4 sea = seaAt(vW.xz); float bed = heightAt(vW.xz), level = sea.x, depth0 = level - bed; if (depth0 < 0.0006) discard;
  vec4 look = seaLook(vW.xz), slopeBed = textureLod(uHeight, blockUV(vW.xz), 1.0); vec3 V = vW - cameraPosition; float dist = length(V), mud = look.g, speed = length(sea.yz); V /= dist;
  vec2 e = vec2((uBlock.y - uBlock.x) / float(textureSize(uTide, 0).x), uBlock.z / float(textureSize(uTide, 0).y)) * 1.5;
  vec2 slope = vec2(seaAt(vW.xz + vec2(e.x, 0.0)).x - seaAt(vW.xz - vec2(e.x, 0.0)).x, seaAt(vW.xz + vec2(0.0, e.y)).x - seaAt(vW.xz - vec2(0.0, e.y)).x) / (2.0 * e);
  vec3 micro = waveNormal(vW.xz, dist); vec2 rip = vec2(0.0); float chop = smoothstep(0.10, 0.6, speed) * smoothstep(0.002, 0.02, depth0);
  if (chop > 0.01) { vec4 r = carried(vW.xz, sea.yz, 6.0), r2 = carried(vW.zx, sea.zy, 17.0); rip = ((r.rg - 0.5) * 0.7 + (r2.rg - 0.5) * 0.9) * chop * 0.55; }                      // restless surface of running water
  float calm = smoothstep(0.02, 0.22, -V.y) * smoothstep(0.0, 0.05, depth0) * 0.85 + 0.15;
  float tilt = mix(1.5, 0.35, smoothstep(0.12, 0.30, depth0));                 // in the deep sea the long wave must not shine as a pale stripe
  vec3 N = normalize(vec3(-slope.x * tilt + micro.x * calm + rip.x, 1.0, -slope.y * tilt + micro.z * calm + rip.y));
  // foam: made by the solver's breaking front, torn into tufts and carried by the flow; thin broken lines along a quiet beach
  float f0 = look.r, foamCover = 0.0, tuft = 0.5; vec2 bump = vec2(0.0);
  vec2 g = slopeBed.yz; float away = depth0 / max(length(g), 0.02), quiet = 1.0 - smoothstep(0.10, 0.30, speed);
  float steepness = length(slope), face = 0.0, foot = 0.0;
  if (f0 > 0.02 || steepness > 0.12) {
    // where on the front are we? 0 = foot, 1 = crest: compare with the water a little further down and up the slope
    vec2 down = steepness > 1e-4 ? -slope / steepness : vec2(1.0, 0.0); float wander = fbm2(vW.xz * 3.1 + uTime * 0.02), reach = 0.050 + 0.030 * wander;
    float lo = min(seaAt(vW.xz + down * reach).x, seaAt(vW.xz + down * reach * 0.55).x), hi = max(seaAt(vW.xz - down * reach).x, seaAt(vW.xz - down * reach * 0.55).x), rise = hi - lo, place = saturate((level - lo) / max(rise, 1e-4));
    float front = smoothstep(0.010, 0.028, rise) * smoothstep(0.14, 0.40, steepness) * smoothstep(0.10, 0.34, f0);            // only where the solver says that the water breaks
    face = front * smoothstep(0.10, 0.34, place) * (1.0 - smoothstep(0.62, 0.90, place)); foot = front * (1.0 - smoothstep(0.06, 0.30, place));
    vec2 av = 0.25 * (seaAt(vW.xz + vec2(0.05, 0.0)).yz + seaAt(vW.xz - vec2(0.05, 0.0)).yz + seaAt(vW.xz + vec2(0.0, 0.05)).yz + seaAt(vW.xz - vec2(0.0, 0.05)).yz);        // the pattern moves as a whole
    mat2 r1 = mat2(0.82, 0.57, -0.57, 0.82), r2 = mat2(0.31, -0.95, 0.95, 0.31); vec4 fa = carried(vW.xz, av, 5.3), fb = carried(r1 * vW.xz, r1 * av, 19.0), fc = carried(r2 * vW.xz + 0.3, r2 * av, 51.0);
    float gaps = smoothstep(0.30, 0.62, fbm2(vW.xz * 2.3 + 5.0 - uTime * 0.015)), crestLine = front * smoothstep(0.50, 0.76, place) * mix(0.55, 1.0, gaps);
    float f = max(f0 * mix(0.55, 1.0, smoothstep(0.34, 0.60, fa.g)) * mix(0.70, 1.0, gaps), max(crestLine * 1.08, foot)) * (1.0 - 0.80 * face * (1.0 - 0.5 * smoothstep(0.50, 0.70, fb.r)));
    float cells = fa.r * 0.24 + fb.g * 0.34 + fc.r * 0.42; foamCover = smoothstep(0.73 - 0.64 * f, 0.93 - 0.60 * f, cells) * smoothstep(0.02, 0.16, f);
    tuft = saturate(0.58 + (fc.g - 0.5) * 1.5 + (fb.r - 0.5) * 0.7); bump = vec2(fc.r - 0.5, fc.b - 0.5) * 1.3 + (fb.rg - 0.5) * 0.8;
    mud = max(mud, 0.72 * front * saturate(look.g * 1.6)); N = normalize(mix(N, normalize(vec3(-slope.x * 1.2 + (fb.r - 0.5) * 0.7 + N.x * 0.4, 1.0, -slope.y * 1.2 + (fb.g - 0.5) * 0.7 + N.z * 0.4)), max(front, saturate(f0))));
  }
  if (away < 0.13) {
    float nA = fbm2(vW.xz * 7.5 + vec2(uTime * 0.004, 0.0)), nB = texture(uNoise, vW.xz * 12.0 - uTime * 0.006).b, wash = 0.006 * sin(uTime * 0.7 + vW.z * 7.0 + nA * 5.0);
    float line = (1.0 - smoothstep(0.004, 0.020, away + wash)) * smoothstep(0.22, 0.58, nB) + (1.0 - smoothstep(0.0, 0.012, abs(away - 0.050 - 0.05 * nA + wash * 2.0))) * smoothstep(0.44, 0.74, nA) * 0.55;
    foamCover = max(foamCover, saturate(line) * 0.8 * mix(0.35, 1.0, quiet));
  }
  if (depth0 > 0.05) foamCover = max(foamCover, smoothstep(0.80, 0.93, texture(uNoise, vW.xz * 6.0 + uTime * 0.01).b) * smoothstep(0.62, 0.8, n1(vW.xz * 0.7)) * 0.20 * smoothstep(0.05, 0.2, depth0));      // a few white caps far out
  float lightTop = textureLod(uLight, blockUV(vW.xz), 1.0).b; if (depth0 < 0.2) lightTop *= townShadowSoft(vec3(vW.x, level, vW.z));
  vec3 c = vec3(0.0); float through = 0.0, mu = max(-V.y, 0.02);
  if (foamCover < 0.97) {
    // length of the view ray down to the bottom: follow the ground under it
    vec3 A, SC; waterBody(depth0, mud, A, SC); float S = depth0 / max(-V.y, 0.12); vec3 q = vW + V * S;
    bool deepMud = A.g * S > 6.0 && mud > 0.3;                                                                                  // nothing shines through: no need to look for the ground
    for (int i = 0; i < 4 && !deepMud; i++) { float rest = q.y - floorAt(q); if (abs(rest) < 0.003) break; S = max(S + rest * 0.8 / max(-V.y, 0.15), 0.0); q = vW + V * S; }
    c = glowOf(A, SC, mud, S, 0.0, mu, uSunCol) * mix(0.45, 1.0, lightTop); float T = exp(-A.g * S);
    float out_ = deepMud ? 0.0 : leaves(vW, V, q); if (out_ > 0.0) c += out_ * T * waterTint(A, S) * beyond(q, level); through = T * (1.0 - out_);                                         // terrain.js has given the ground its tint
    c = mix(c, mix(vec3(0.030, 0.085, 0.088), vec3(0.118, 0.101, 0.072), saturate(look.g * 1.6)) * (uSunCol * (0.10 + 0.34 * saturate(dot(N, uSun))) * lightTop + uSkyCol * 0.55) * (0.85 + 0.3 * tuft), face * 0.85);       // the steep side of the front: thick brown water, turned away from the sky
    float fres = min(0.02 + 0.98 * pow(1.0 - saturate(dot(-V, N)), 5.0), 0.42) * (1.0 - 0.45 * mud) * (1.0 - 0.7 * face); through *= 1.0 - fres;
    vec3 r = reflect(V, N); r.y = abs(r.y) + 0.12; r = normalize(r); c = c * (1.0 - fres) + sky(r) * fres * vec3(0.72, 0.84, 0.95);
    float gl = saturate(dot(r, uSun)); c += uSunCol * (pow(gl, 220.0) * 1.6 + pow(gl, 26.0) * 0.045) * lightTop * (1.0 - 0.75 * mud);
  }
  if (foamCover > 0.0) {
    vec3 fn = normalize(vec3(-slope.x * 0.55 + bump.x, 1.0, -slope.y * 0.55 + bump.y));
    vec3 white = mix(vec3(0.72, 0.77, 0.80), vec3(0.50, 0.42, 0.32), saturate(mud * 1.3)) * mix(0.50, 1.05, tuft) * (uSunCol * (0.12 + 0.88 * saturate(dot(fn, uSun))) * lightTop + uSkyCol * vec3(0.95, 0.88, 0.80));
    c = mix(c, white, foamCover); through *= 1.0 - foamCover;
  }
  outColor = vec4(haze(c, dist, 0.6), through);
}`;

const FRAG_SIDE = COMMON + /* glsl */`
uniform int uFace, uSteps;                                                     // 1 = cut front of the sea, 2 = its left side
void main() {
  vec4 sea = seaAt(vW.xz); float level = sea.x, bed = uFace == 1 ? meshHeightFront(vW.x) : meshHeightSide(0.0, vW.z), px = max(fwidth(vW.y), 1e-5);
  if (vW.y < bed - px || vW.y > level + px || level - bed < 0.0006) discard;
  float cover = saturate((vW.y - bed) / px + 0.5) * saturate((level - vW.y) / px + 0.5), mud = seaLook(vW.xz).g;
  vec3 V = vW - cameraPosition, N = uFace == 1 ? vec3(0.0, 0.0, 1.0) : vec3(-1.0, 0.0, 0.0); float dist = length(V); V /= dist;
  vec3 A, SC; waterBody(level - bed, mud, A, SC); vec3 c = vec3(0.0), T = vec3(1.0);
  float S = 0.0, len = clamp((vW.y - bed + 0.12) / max(-V.y, 0.12), 0.05, 1.6) * 1.05 / float(uSteps), jit = hash1(gl_FragCoord.xy);
  for (int i = 0; i < uSteps; i++) {
    vec3 q = vW + V * (S + len * (0.4 + 0.6 * jit)); float hq = floorAt(q);
    if (q.y < hq) { S += len * saturate(1.0 - (hq - q.y) / max(len * 1.2, 1e-4)) * 0.8; break; }
    float shaft = 0.62 + 0.9 * pow(texture(uNoise, vec2((q.x - uSun.x / uSun.y * q.y) * 0.42 + uTime * 0.0012, (q.z - uSun.z / uSun.y * q.y) * 0.42)).r, 2.0);              // beams of light under the waves
    c += T * glowOf(A, SC, mud, len, max(level - q.y, 0.0), max(-V.y, 0.0), uSunCol * shaft); T *= exp(-A * len); S += len; len *= 1.09;
  }
  T = exp(-A * S); c *= mix(0.45, 1.0, textureLod(uLight, blockUV(vW.xz), 1.0).b); float past = leaves(vW, V, vW + V * S), through = T.g * (1.0 - past); if (past > 0.0) c += past * T.g * waterTint(A, S) * beyond(vW + V * S, level);
  c += vec3(0.35, 0.50, 0.55) * exp(-(level - vW.y) / (1.3 * max(fwidth(vW.y), 0.002))) * 0.5 * uSunCol.r * 0.3 + sky(reflect(V, N)) * 0.025;                            // bright line where the surface meets the cut
  outColor = vec4(haze(c, dist, 0.6) * cover, mix(1.0, through, cover));
}`;

const keyTexture = (data, w, h, type) => { const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, type); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };

export class LiveSea {
  constructor(renderer, uniforms, tier) {
    this.renderer = renderer; this.base = uniforms; const W = tier.height >= 2048 ? 1024 : 768, H = Math.round(W * 0.43);
    this.rt = target(W, H, { count: 2, type: THREE.HalfFloatType });
    Object.assign(uniforms, { uTide: { value: this.rt.textures[0] }, uTideLook: { value: this.rt.textures[1] }, uFlowRate: { value: 0.45 } });
    this.group = new THREE.Group(); this.steps = { value: tier.waterSteps }; this.tier = tier;
  }
  setScene(scene) {
    const live = scene.live, { flood } = live, n = flood.nx * flood.nz, b = scene.block; this.live = live; this.flood = flood; this.duration = scene.duration;
    const half = THREE.DataUtils.toHalfFloat, slot = () => { const a = new Uint16Array(n * 4), l = new Uint8Array(n * 4); return { frame: -1, sea: keyTexture(a, flood.nx, flood.nz, THREE.HalfFloatType), look: keyTexture(l, flood.nx, flood.nz, THREE.UnsignedByteType) }; };
    this.slots = [slot(), slot()]; this.half = half;
    this.levels = new Uint16Array(65536); for (let i = 0; i < 65536; i++) this.levels[i] = half((i - 32768) / 16000);              // packed level -> half float
    this.speeds = new Uint16Array(256); for (let i = 0; i < 256; i++) this.speeds[i] = half((i - 128) / 90);
    this.cu = { ...this.base, uA: { value: null }, uB: { value: null }, uLookA: { value: null }, uLookB: { value: null }, uMixAB: { value: 0 }, uGrid: { value: flood.grid.shader }, uCells: { value: new THREE.Vector2(flood.nx, flood.nz) } };
    delete this.cu.uTide; delete this.cu.uTideLook; this.compose = new ScreenPass(COMPOSE, this.cu);
    // the surface: columns as dense as in the solver, so the front of the flood gets enough points
    for (const m of [...this.group.children]) { m.geometry.dispose(); m.material.dispose(); this.group.remove(m); }
    const NX = this.tier.mesh >= 640 ? 460 : 260, NZ = Math.round(NX * 0.46), pos = new Float32Array((NX + 1) * (NZ + 1) * 3), idx = new Uint32Array(NX * NZ * 6), xs = new Float32Array(NX + 1);
    const u0 = flood.grid.at(b.xMin); for (let i = 0; i <= NX; i++) { const t = u0 + ((1 - u0) * i) / NX; let a = b.xMin, e = b.xMax; for (let k = 0; k < 40; k++) { const c = (a + e) / 2; if (flood.grid.at(c) < t) a = c; else e = c; } xs[i] = i === 0 ? b.xMin : i === NX ? b.xMax : a; }
    for (let j = 0, k = 0; j <= NZ; j++) for (let i = 0; i <= NX; i++) { pos[k++] = xs[i]; pos[k++] = 0; pos[k++] = (-j / NZ) * b.D; }
    for (let j = 0, k = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const a = j * (NX + 1) + i, d = a + NX + 1; idx[k++] = a; idx[k++] = a + 1; idx[k++] = d; idx[k++] = a + 1; idx[k++] = d + 1; idx[k++] = d; }
    const top = new THREE.BufferGeometry(); top.setAttribute('position', new THREE.BufferAttribute(pos, 3)); top.setIndex(new THREE.BufferAttribute(idx, 1));
    const rect = (p) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3)); g.setIndex([0, 1, 2, 0, 2, 3]); return g; };
    const y0 = -1.2, y1 = 0.35, faces = [top, rect([b.xMin, y0, 0, b.xMax, y0, 0, b.xMax, y1, 0, b.xMin, y1, 0]), rect([b.xMin, y0, -b.D, b.xMin, y0, 0, b.xMin, y1, 0, b.xMin, y1, -b.D])]; this.parts = []; this.block = b;
    faces.forEach((g, face) => {
      const m = shaderMaterial(VERT, face ? FRAG_SIDE : FRAG_TOP, { ...this.base, uSteps: this.steps, uFace: { value: face } }, {
        side: THREE.DoubleSide, transparent: true, depthWrite: face === 0, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
        polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: face ? -90 : -12,
      });
      const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.renderOrder = 50 + face; o.userData.face = face; this.group.add(o); this.parts.push(o);
    });
  }
  /** Puts key frame k into one of the two texture pairs. */
  upload(slot, k) {
    if (slot.frame === k) return; slot.frame = k; const { eta, flow, look, nx, nz } = this.flood, n = nx * nz, o = k * n, a = slot.sea.image.data, l = slot.look.image.data, L = this.levels, S = this.speeds;
    for (let i = 0; i < n; i++) {
      const q = i * 4; a[q] = L[eta[o + i] + 32768]; a[q + 1] = S[flow[(o + i) * 2] + 128]; a[q + 2] = S[flow[(o + i) * 2 + 1] + 128]; a[q + 3] = 0;
      l[q] = look[(o + i) * 3]; l[q + 1] = look[(o + i) * 3 + 1]; l[q + 2] = look[(o + i) * 3 + 2]; l[q + 3] = 255;
    }
    slot.sea.needsUpdate = true; slot.look.needsUpdate = true;
  }
  /** After the height map is ready: compose the state of the sea at key-frame position `at`. */
  update(at, rate) {
    const k = Math.min(Math.floor(at), this.flood.frames - 2), f = at - k; let [a, b] = this.slots;
    if (b.frame === k || a.frame === k + 1) { this.slots.reverse(); [a, b] = this.slots; }                  // keep what is already on the graphics card
    this.upload(a, k); this.upload(b, k + 1);
    this.cu.uA.value = a.sea; this.cu.uB.value = b.sea; this.cu.uLookA.value = a.look; this.cu.uLookB.value = b.look; this.cu.uMixAB.value = f; this.base.uFlowRate.value = rate;
    this.compose.render(this.renderer, this.rt);
  }
  cull(camera) { for (const o of this.parts) { const f = o.userData.face; o.visible = f === 0 ? true : f === 1 ? camera.position.z > 0 : camera.position.x < this.block.xMin; } }
}
