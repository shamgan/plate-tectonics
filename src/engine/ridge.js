// Everything the engine needs for young sea floor beside a spreading axis: lava ground, age bands, the cut through the oceanic plate, marked rocks.
// Used only by scenes that have `scene.ridge`; the shaders of the other scenes do not contain a line of it (#ifdef RIDGE).
import * as THREE from '../../lib/three.module.js';
import { shaderMaterial } from './pass.js';
import { HAZE, LIGHTING, NOISE, PHOTO } from './glsl.js';
import { materialDefines } from './materials.js';

const BAND_N = 512, STONES = 4;

/** Young -> old. Falls steadily in brightness, so it can be read without colour vision too. The page draws the legend from the same list. */
export const AGE_RAMP = ['#ffd24a', '#fbb04b', '#ee7a55', '#cc4f74', '#8f3f93', '#4d3a8e', '#23295e'];
const linear = (hex) => { const c = new THREE.Color(); c.setStyle(hex, THREE.SRGBColorSpace); return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`; };

const LUMA = [0.2126, 0.7152, 0.0722], FLOOR = { base: 0.030, gain: 0.39, young: 0.96, old: 0.54, y0: 0.05, y1: 0.60 };
const glsl = (v) => v.toFixed(4);
/** The rule of ageTint below on the age strip, for grey rock of ordinary brightness, on the processor: k = age 0..1 -> linear colour. Used by the tests. */
export function ageOnFloor(k) {
  const f = Math.min(Math.max(k, 0), 1) * (AGE_RAMP.length - 1), i = Math.min(Math.floor(f), AGE_RAMP.length - 2), at = (n) => new THREE.Color().setStyle(AGE_RAMP[n], THREE.SRGBColorSpace);
  const c = at(i).lerp(at(i + 1), f - i).toArray(), y = c.reduce((s, v, j) => s + v * LUMA[j], 0), level = FLOOR.base + FLOOR.gain * y, q = Math.min(Math.max((y - FLOOR.y0) / (FLOOR.y1 - FLOOR.y0), 0), 1), share = FLOOR.old + (FLOOR.young - FLOOR.old) * q * q * (3 - 2 * q);
  return c.map((v) => level * (1 + (v / y - 1) * share));
}

export function ridgeUniforms() {
  const map = new THREE.DataTexture(new Float32Array(BAND_N * 4), BAND_N, 1, THREE.RGBAFormat, THREE.FloatType); map.needsUpdate = true;
  return { uRidge: { value: new THREE.Vector4(1, 0, 0, 0) }, uAgeMap: { value: map }, uAgeBox: { value: new THREE.Vector2(0, 1) }, uStones: { value: Array.from({ length: STONES }, () => new THREE.Vector4()) }, uMeltFlow: { value: new THREE.Vector4() } };
}

/** scene.ridge = { half, rate, bands, apex }: apex = place toward which the melt seeps; the bounds of the age bands go into a small table: for every place the bounds of its band and of the next one. */
export function setRidge(u, scene) {
  const { half, bands } = scene.ridge, d = u.uAgeMap.value.image.data, q0 = bands[0], len = bands[bands.length - 1] - q0;
  for (let i = 0, b = 0; i < BAND_N; i++) {
    const q = q0 + ((i + 0.5) / BAND_N) * len; while (b < bands.length - 2 && (bands[b + 1] + bands[b + 2]) / 2 < q) b++;
    // edge = the bound closest to this place; the band inside it (younger) and the band outside it (older)
    d[i * 4] = bands[b + 1] ?? 99; d[i * 4 + 1] = bands[b]; d[i * 4 + 2] = bands[b + 2] ?? 99; d[i * 4 + 3] = 0;
  }
  u.uAgeMap.value.needsUpdate = true; u.uAgeBox.value.set(q0, len); u.uRidge.value.set(half, 0, u.uRidge.value.z, 0); u.uMeltFlow.value.set(...scene.ridge.apex, 2.3, 0);
}

export const AGE = /* glsl */`
uniform vec4 uRidge;            // half width of the block, distance travelled since the start, age colours on 0..1, number of marked rocks
uniform sampler2D uAgeMap; uniform vec2 uAgeBox;
vec3 ageRamp(float k) {
  const vec3 R[${AGE_RAMP.length}] = vec3[](${AGE_RAMP.map(linear).join(', ')});
  float f = saturate(k) * ${(AGE_RAMP.length - 1).toFixed(1)}; int i = min(int(f), ${AGE_RAMP.length - 2}); return mix(R[i], R[i + 1], f - float(i));
}
/** Colour of the band that this piece of floor belongs to (rgb) and the thin line between two bands (a, 0..1). dist = distance from the axis, px = size of a pixel. */
vec4 ageBand(float dist, vec2 m, float px) {
  float wob = (nz(vec2(dist * 0.6 + m.y * 0.9, m.y * 1.3)).r - 0.5) * 0.075 + (nz(m * vec2(2.1, 3.7)).g - 0.5) * 0.035;      // a natural edge, not a ruler line
  float q = max(dist + wob * smoothstep(0.02, 0.22, dist), 0.0) - uRidge.y;
  vec4 b = texelFetch(uAgeMap, ivec2(clamp(int((q - uAgeBox.x) / uAgeBox.y * ${BAND_N}.0), 0, ${BAND_N - 1}), 0), 0);
  float inner = max((max(b.y, -uRidge.y) + b.x) * 0.5 + uRidge.y, 0.0), outer = max((max(b.x, -uRidge.y) + b.z) * 0.5 + uRidge.y, 0.0);        // mean age of the two bands now
  float w = smoothstep(-px, px, q - b.x), wide = max(0.0055, px * 0.8);
  float line = (1.0 - smoothstep(wide * 0.6, wide * 1.6, abs(q - b.x))) * smoothstep(0.015, 0.05, b.x + uRidge.y);
  return vec4(ageRamp(mix(inner, outer, w) / uRidge.x), line);
}
/**
 * Age colour on the strip of floor along the front. The photo keeps its detail and a little of its own colour, its mean brightness is led along the
 * scale (mean = the brightness this kind of ground has on average): every older band is darker than the one before, also without colour vision.
 * FLOOR.young, FLOOR.old = share of the pure colour on young and on old floor (blue looks stronger than yellow, so it needs less).
 */
vec3 ageTint(vec3 c, float mean, vec4 band) {
  const vec3 W = vec3(${LUMA.map(glsl).join(', ')}); float y = dot(band.rgb, W), level = ${glsl(FLOOR.base)} + ${glsl(FLOOR.gain)} * y, l = max(dot(c, W), 1e-4), grain = min(pow(l / mean, 0.95), 2.4);
  vec3 rock = c / l * level * grain, hue = band.rgb / y * level * grain * mix(vec3(1.0), vec3(1.05, 0.955, 0.86), smoothstep(0.30, 0.65, y));             // the film curve of the last pass turns yellow toward green: lean against it
  return mix(rock, hue, mix(${glsl(FLOOR.old)}, ${glsl(FLOOR.young)}, smoothstep(${glsl(FLOOR.y0)}, ${glsl(FLOOR.y1)}, y)));
}
/** Age colour of the cut crust, a glaze: the layers and the grain of the rock stay visible through it. */
vec3 ageGlaze(vec3 c, vec4 band, float strength) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return mix(c, band.rgb * (0.05 + 2.3 * pow(l, 0.62)), strength * uRidge.z) * (1.0 - 0.55 * band.a * uRidge.z);
}
`;

/** Ground of the young sea floor. Bare dark lava at the axis; the older the floor, the more pale mud lies in the hollows and on the flats. */
export const RIDGE_GROUND = AGE + /* glsl */`
uniform vec4 uStones[${STONES}];
float gScale = 0.0;               // 1 = this place shows the age scale
const mat2 RUBBLE = mat2(0.31, 0.95, -0.95, 0.31) * 1.15;
/** pix = size of a pixel on the ground: long side, short side, share across the ridge; V = direction to the eye. */
Ground ridgeGround(vec3 P0, vec3 N, vec4 aux, vec4 light, Prof p, vec3 pix, vec3 V) {
  float px = pix.x, stepX = pix.z;
  Ground g; g.glow = vec3(0.0); g.snow = 0.0; g.wet = 1.0; g.rough = 0.85;
  vec2 m = vec2(p.mx, P0.z);                                                 // travels with the rock
  float a = p.s.w * uRidge.x, y = P0.y, cavity = aux.y, slope = 1.0 - N.y, ridge = light.a;
  float big = fbm2(m * 0.43), mid = fbm2(m * 1.9 + 3.1), fine = fbm2(m * 7.3 + 1.7), grain = fbm2(m * 21.0);
  float up = y - p.H, sx = p.plate < 0.5 ? -1.0 : 1.0;                       // height above the smooth floor stays with the rock; the labels of the left plate grow to the left
  // photos: from above on gentle ground, from both sides on slopes, so nothing is smeared down a scarp. The scales fit the close view, one texel is about one pixel there
  vec3 w3 = pow(abs(N), vec3(3.0)); w3 /= w3.x + w3.y + w3.z;
  // close view: the stones have height. The line of sight is followed through them, so near stones hide what lies behind and nothing is squeezed into strokes on a slope
  float near = smoothstep(0.0055, 0.0020, pix.y), relief = 1.0; vec2 mm = m; float wide = gMax; gMax = max(pix.y * 3.2, px * 0.45);
  if (near > 0.0) {
    vec2 to = vec2(V.x * sx, V.z) / max(V.y + dot(N.xz, V.xz) / N.y, 0.22) * 0.040 * near, dx = lim(dFdx(m)), dy = lim(dFdy(m)); float layer = 1.0, h = 0.0, was = 1.0, hWas = 0.0;
    for (int i = 0; i < 14; i++) {
      layer = 1.0 - float(i) / 13.0; h = smoothstep(0.16, 0.62, textureGrad(uNrm, vec3(RUBBLE * (m + to * layer) + 0.3, M_SCREE), RUBBLE * dx, RUBBLE * dy).b); if (h >= layer) break; was = layer; hWas = h;
    }
    float k = saturate((was - hWas) / max((was - hWas) + (h - layer), 1e-3)); layer = mix(was, layer, k); mm = m + to * layer; relief = mix(1.0, 0.42 + 0.80 * layer, near);
  }
  Photo lava = photo(M_LAVA, mat2(0.80, 0.60, -0.60, 0.80) * mm * 1.7, 0.0), mud = photo(M_MUD, m * 1.9, 0.0), close;
  { vec2 q = RUBBLE * mm + 0.3, dx = RUBBLE * lim(dFdx(m)), dy = RUBBLE * lim(dFdy(m)); vec4 t = textureGrad(uNrm, vec3(q, M_SCREE), dx, dy); close.c = textureGrad(uAlb, vec3(q, M_SCREE), dx, dy).rgb; close.n = vec3(t.xy * 2.0 - 1.0, 1.0); close.n.xy = close.n.xy * mat2(0.31, 0.95, -0.95, 0.31); close.h = t.b; }
  Photo r0 = photo(M_CLIFF, mat2(0.92, -0.39, 0.39, 0.92) * mm * 1.45, 0.0), r1 = photo(M_CLIFF, vec2(m.y, up) * vec2(1.45, 1.75), 0.0), r2 = photo(M_CLIFF, vec2(m.x, up) * vec2(1.45, 1.75) + 0.4, 0.0), scree = photo(M_SCREE, mat2(0.71, 0.71, -0.71, 0.71) * mm * 2.3, 0.0);
  gMax = wide;
  vec3 rock = (r0.c * w3.y + r1.c * w3.x + r2.c * w3.z) / MEAN_CLIFF;
  float grit = nz(m * 2.3 + 0.2).a, crumbs = nz(m * mat2(0.6, 0.8, -0.8, 0.6) * 5.1).b;          // fine grain for the close view, two turned scales
  // lava: glassy black when new, browner with time
  vec3 cLava = mix(vec3(1.0), lava.c / MEAN_LAVA, 0.6) * mix(vec3(0.034, 0.036, 0.041), mix(vec3(0.062, 0.057, 0.053), vec3(0.098, 0.080, 0.064), mid), smoothstep(0.05, 1.1, a)) * (0.62 + 0.72 * grain) * mix(vec3(1.0), pow(close.c / MEAN_SCREE, vec3(1.35)), 0.85);
  // scarps: broken rock with pale talus below
  vec3 cRock = rock * mix(vec3(0.060, 0.057, 0.056), vec3(0.128, 0.110, 0.094), smoothstep(0.35, 0.65, big)) * (0.66 + 0.62 * fine);
  vec3 cScree = scree.c / MEAN_SCREE * vec3(0.120, 0.108, 0.096) * (0.75 + 0.5 * fine);
  float steep = smoothstep(0.10, 0.30, slope + (fine - 0.5) * 0.12);
  vec3 c = mix(cLava, cScree, smoothstep(0.045, 0.14, slope + (mid - 0.5) * 0.06) * 0.75 * smoothstep(0.15, 0.6, a));
  c = mix(c, cRock * mix(vec3(1.0), close.c / MEAN_SCREE, 0.5 * near), steep);
  vec3 dn = mix(vec3((lava.n.x * 0.8 + close.n.x * 1.7) * sx, 0.0, lava.n.y * 0.8 + close.n.y * 1.7), (vec3(r0.n.x * sx, 0.0, r0.n.y) * w3.y + vec3(0.0, r1.n.y, r1.n.x) * w3.x + vec3(r2.n.x * sx, r2.n.y, 0.0) * w3.z) * 1.5, steep);        // the relief of the photos, as a tilt in space
  // mud
  float low = saturate((0.93 - cavity) * 2.6) * 0.55 + saturate(0.56 - ridge) * 1.6;
  float cover = p.s.y * 1.02 + low * smoothstep(0.25, 1.6, a) * 0.8 + (mid - 0.5) * 0.75 + (fine - 0.5) * 0.35 - slope * 3.4 - 0.16;
  float sed = smoothstep(0.10, 0.62, cover);
  vec3 cMud = mud.c / MEAN_MUD * mix(vec3(0.235, 0.212, 0.178), vec3(0.330, 0.302, 0.250), big) * (0.82 + 0.34 * fine);
  c = mix(c, cMud, sed * 0.92); dn = mix(dn, vec3(mud.n.x * sx, 0.0, mud.n.y) * 0.8, sed);
  c *= mix(1.0, (0.86 + 0.28 * grit) * (0.74 + 0.52 * crumbs), near * (1.0 - 0.45 * sed)) * mix(relief, 1.0, sed * 0.75);
  c *= mix(0.40, 1.12, cavity * cavity);
  // age
  float mean = mix(mix(mix(0.019, 0.050, smoothstep(0.05, 1.1, a)), 0.070, steep), 0.225, sed * 0.92);
  vec4 band = ageBand(a, m, stepX);
  gScale = uRidge.z * (1.0 - smoothstep(1.06, 1.28, -P0.z + (nz(vec2(m.x * 0.37, 0.61)).r - 0.5) * 0.40 + (mid - 0.5) * 0.30 + (fine - 0.5) * 0.42));      // a strip along the front, where the marked rocks travel; natural rock behind it
  c = mix(c, ageTint(c, mean, band) * (1.0 + 0.42 * (1.0 - smoothstep(0.08, 0.50, a))), gScale);          // the valley floor lies deep and gets less light: lift it, the youngest rock must look youngest
  c *= 1.0 - band.a * uRidge.z * mix(0.42, 0.62, gScale);                     // the borders run on over the whole floor, quietly
  gScale *= mix(0.88, 0.70, smoothstep(0.25, 1.0, a));
  // cracks at the axis where new lava shows its heat
  float hot = p.s.z;
  if (hot > 0.004) {
    float along = fbm2(vec2(m.y * 0.33 + uRidge.y * 0.11, uRidge.y * 0.29)), dx = a + (fbm2(vec2(P0.z * 2.7, 0.3)) - 0.5) * 0.030;
    float vein = exp(-pow(dx / 0.0075, 2.0)) * smoothstep(0.47, 0.60, along + (fine - 0.5) * 0.22);
    float web = smoothstep(0.62, 0.80, nz(vec2(P0.x, P0.z) * 6.3 + 0.13 * vec2(mid, fine)).b) * exp(-pow(a / 0.040, 2.0)) * smoothstep(0.52, 0.66, along);
    float melt = saturate(vein + web * 0.75) * smoothstep(0.30, 0.62, grain + 0.15);
    c = mix(c, vec3(0.022, 0.021, 0.022) * lava.c / MEAN_LAVA, smoothstep(0.0, 0.5, exp(-pow(a / 0.05, 2.0)) * smoothstep(0.35, 0.6, along)) * 0.85);
    g.glow = mix(vec3(0.9, 0.05, 0.004), vec3(3.9, 0.78, 0.07), melt) * melt;
  }
  // marked rocks press on the floor: a soft dark ring around the foot and the shadow away from the sun
  for (int i = 0; i < ${STONES}; i++) {
    if (float(i) >= uRidge.w) break; vec4 s = uStones[i]; if (s.w <= 0.001) continue; vec2 d = P0.xz - s.xz; float r = length(d) / s.w; if (r > 5.0) continue;
    vec2 sd = normalize(-uSun.xz); float al = dot(d, sd) / s.w, ac = dot(d, vec2(-sd.y, sd.x)) / s.w, len = 1.35 * length(uSun.xz) / uSun.y;
    float k = saturate(al / len), sh = (1.0 - smoothstep(0.78 - 0.30 * k, 1.02 - 0.12 * k, abs(ac))) * smoothstep(-0.7, 0.1, al) * (1.0 - smoothstep(len * 0.82, len * 1.12, al));
    c *= (1.0 - 0.72 * sh) * (1.0 - 0.80 * (1.0 - smoothstep(0.70, 1.30, r)));
  }
  g.c = c;
  g.n = normalize(N + dn * 0.62);
  return g;
}`;

/**
 * The cut through a young oceanic plate. m = (rock label, depth under the smooth floor), e = (distance from the axis, depth / thickness).
 * The upper crust is broken along faults that dip toward the axis: a point at depth belongs to the block whose surface lies a little further out,
 * so the layers step down along sloping fault planes exactly under the scarps of the floor.
 */
export const RIDGE_ROCK = AGE + /* glsl */`
Rock ridgePlate(vec2 m, vec2 e, vec2 p, bool front, float top) {
  float wob = fbm2(m * vec2(1.1, 2.3)) - 0.5, wob2 = fbm2(m * 3.1 + 5.0) - 0.5, wob3 = fbm2(m * 9.0 + 1.0) - 0.5, big = fbm2(m * vec2(0.33, 0.62));
  float side = p.x < 0.0 ? -1.0 : 1.0, d = top - p.y, broken = 0.0;
  if (front) {
    float s0 = max(m.y, 0.0), xs = p.x + side * (s0 * 0.60 + wob3 * 0.012), smoothTop = profileAt(clamp(xs, uBlock.x, uBlock.y)).H;
    vec4 hs = textureLod(uHeight, blockUV(vec2(clamp(xs, uBlock.x, uBlock.y), 0.0)), 1.0);
    float keep = 1.0 - smoothstep(0.05, 0.22, s0);                                                             // deeper down the rock is warm and bends instead of breaking
    d = mix(top - p.y, m.y + (hs.x - smoothTop) * keep, smoothstep(0.0, 0.05, s0));
    float l1 = textureLod(uHeight, blockUV(vec2(xs - 0.035, 0.0)), 1.5).y * side, l2 = textureLod(uHeight, blockUV(vec2(xs + 0.035, 0.0)), 1.5).y * side, l0 = textureLod(uHeight, blockUV(vec2(xs, 0.0)), 1.5).y * side;
    broken = smoothstep(0.35, 0.8, l0) * smoothstep(0.02, 0.35, l0 - 0.5 * (l1 + l2)) * keep * smoothstep(0.0, 0.03, s0);
  }
  Photo ba = photo(M_BASALT, m * 2.35, 0.0), lv = photo(M_LAVA, vec2(m.x, d) * vec2(3.4, 4.6), 0.0), pe = mantleRock(m * vec2(1.02, 1.18) + 0.2);
  float dikes = texture(uNoise, vec2(m.x * 2.7, d * 0.22)).r, fineDikes = texture(uNoise, vec2(m.x * 7.9, d * 0.30)).g;
  vec2 pc = vec2(m.x, d) * vec2(26.0, 38.0); pc.x += 0.5 * mod(floor(pc.y), 2.0); vec2 pf = fract(pc) - 0.5 + 0.22 * (vec2(hash1(floor(pc)), hash1(floor(pc) + 7.0)) - 0.5);        // pillows: heaped rounded lumps with dark glassy rims
  float lump = smoothstep(0.52, 0.18, length(pf * vec2(0.9, 1.0)));
  vec3 cPillow = lv.c / MEAN_LAVA * mix(vec3(0.038, 0.039, 0.042), vec3(0.085, 0.084, 0.085), lump) * (0.85 + 0.6 * wob2);
  vec3 cDike = ba.c / MEAN_BASALT * mix(vec3(0.020, 0.022, 0.026), vec3(0.105, 0.101, 0.099), smoothstep(0.34, 0.62, dikes * 0.55 + fineDikes * 0.45));
  vec3 cGabbro = ba.c / MEAN_BASALT * vec3(0.150, 0.142, 0.132) * (0.85 + 0.7 * wob);
  vec3 cMantle = pe.c * mix(vec3(0.072, 0.081, 0.079), vec3(0.108, 0.112, 0.100), 0.35) * (0.60 + 0.80 * big);
  float moho = 0.125 + wob * 0.018;
  vec3 c = mix(cPillow, cDike, smoothstep(0.030, 0.040, d + wob2 * 0.02));
  c = mix(c, cGabbro, smoothstep(0.066, 0.084, d + wob2 * 0.03));
  c = mix(c, c * (0.35 + 0.8 * fbm2(vec2(m.x * 2.0, d * 30.0))), broken * 0.75);
  if (uRidge.z > 0.001) {                                                    // the borders between the bands follow the sloping faults and interlock from flow to flow
    float jag = (n1(vec2(m.x * 0.21, d * 6.5)) - 0.5) * 0.10 + (hash1(vec2(floor(d / 0.011), 3.0)) - 0.5) * 0.020 * (1.0 - smoothstep(0.03, 0.05, d));
    c = ageGlaze(c, ageBand(max(e.x + min(max(m.y, 0.0), 0.14) * 0.60 * smoothstep(0.05, 0.30, e.x) + jag * smoothstep(0.05, 0.3, e.x), 0.0), vec2(m.x, 0.0), max(fwidth(p.x), 0.0015)), 0.68 * (1.0 - smoothstep(moho - 0.012, moho, d)));
  }
  c = mix(c, cMantle, smoothstep(moho - 0.005, moho + 0.005, d));
  float grown = max(sqrt(saturate(e.x / uRidge.x)) - 0.33, 0.0) * 1.4, sed = 1.0 - smoothstep(0.0, 0.004, d - 0.020 * grown * (0.55 + 0.9 * dikes) + 0.004);  // mud: nothing at the axis, thicker with age
  c = mix(c, vec3(0.34, 0.30, 0.235) * (0.8 + 0.4 * fineDikes), sed * smoothstep(0.02, 0.12, grown));
  float heat = smoothstep(0.60, 1.02, e.y + wob * 0.22);                                                                             // the base is warm and passes into the rock below
  c = mix(c, vec3(0.105, 0.060, 0.042) * (0.6 + 1.6 * pe.h), heat * 0.8 * smoothstep(0.10, 0.17, d));
  Rock r; r.c = c; float man = smoothstep(moho - 0.01, moho + 0.01, d);
  r.n = normalize(mix(mix(lv.n, ba.n, smoothstep(0.030, 0.040, d)), pe.n, man) * vec3(1.3, 1.3, 1.0));
  r.a = 1.0 - smoothstep(0.93, 1.10, e.y + (wob * 0.26 + wob2 * 0.12) * smoothstep(0.1, 0.6, e.x)); r.gloss = 0.10;
  return r;
}
/** Melt that seeps between the grains: thin bright threads that fade into the warm rock, no crust around them. mu = place in the melt map. */
vec3 seepingMelt(vec3 c, vec3 rock, vec2 q, vec2 mu) {
  float g1 = fbm2(q * 14.0 + 4.0), g2 = fbm2(q * 31.0 + 2.0); vec4 f = texture(uMelt, mu + (vec2(g1, g2) - 0.5) * 0.005);
  f.rgb = 1.0 - exp(-f.rgb * vec3(1.3, 1.0, 1.6)); float core = max(f.r * 0.92 + (g1 - 0.5) * 0.22 * f.r, f.b * 0.95 + (g1 - 0.5) * 0.18 * f.b), heat = saturate((core - 0.16) * 1.35);
  vec3 hot = mix(vec3(0.30, 0.030, 0.008), vec3(1.7, 0.30, 0.030), smoothstep(0.05, 0.40, heat)); hot = mix(hot, vec3(3.1, 1.05, 0.15), smoothstep(0.36, 0.80, heat)) * (0.80 + 0.40 * g2);
  vec3 warm = vec3(1.0, 0.27, 0.06) * f.g; c += rock * warm * 3.2 + warm * 0.02;
  return mix(c, hot, smoothstep(0.14, 0.40, core));
}
/** The mantle that rises under the axis is a little hotter than the rock around it. */
vec3 risingHeat(vec3 c, vec2 p, float top) {
  float d = max(top - p.y, 0.0), w = 0.16 + 0.55 * d, k = exp(-p.x * p.x / (w * w)) * smoothstep(0.05, 0.5, d);
  return c * mix(vec3(1.0), vec3(1.75, 1.22, 0.98), k * 0.75) + vec3(0.030, 0.006, 0.001) * k;
}`;

// ---- marked rocks: real boulders with a painted number ------------------------------------------------------------------------------------------------------
const VERT = /* glsl */`
precision highp float; uniform mat4 viewMatrix, projectionMatrix; uniform vec3 uAt; uniform float uSize; uniform mat3 uTurn;
in vec3 position, normal; out vec3 vL, vN, vW;
void main() { vL = position; vN = uTurn * normal; vW = uAt + uTurn * position * uSize; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }`;
const FRAG = NOISE + PHOTO + LIGHTING + HAZE + materialDefines() + /* glsl */`
uniform vec3 cameraPosition, uAt; uniform float uSize, uSeed, uHeat, uNumber; uniform sampler2D uPaint; uniform mat3 uTurn;
in vec3 vL, vN, vW; out vec4 outColor;
void main() {
  vec3 N = normalize(vN), w = pow(abs(normalize(transpose(uTurn) * N)), vec3(4.0)); w /= w.x + w.y + w.z; vec3 q = vL * 0.36 + uSeed;
  Photo a = photo(M_CLIFF, q.zy, 0.0), b = photo(M_CLIFF, q.xz, 0.0), c3 = photo(M_CLIFF, q.xy, 0.0);
  vec3 alb = (a.c * w.x + b.c * w.y + c3.c * w.z) / MEAN_CLIFF; float h = a.h * w.x + b.h * w.y + c3.h * w.z;
  N = normalize(N + 0.95 * (vec3(0.0, a.n.y, a.n.x) * w.x + vec3(b.n.x, 0.0, b.n.y) * w.y + vec3(c3.n.xy, 0.0) * w.z));
  float patchy = fbm2(vL.xy * 0.4 + uSeed), pits = smoothstep(0.62, 0.80, nz(vL.xy * 0.9 + vL.z * 0.4 + uSeed).b);
  vec3 c = alb * mix(vec3(0.088, 0.086, 0.088), vec3(0.170, 0.158, 0.144), patchy) * (1.0 - 0.45 * pits);                           // basalt
  c = mix(c, vec3(0.30, 0.275, 0.235) * (0.7 + 0.3 * alb), smoothstep(0.80, 0.98, normalize(vN).y) * smoothstep(0.35, 0.65, patchy) * 0.55 * (1.0 - uHeat));                  // a little mud on top
  // number and ring are painted straight on the stone, on the side that faces up and to the front; the paint is worn where the stone is rough
  vec3 f = normalize(vec3(0.0, 0.62, 0.78)), r = vec3(1.0, 0.0, 0.0), u = cross(f, r); vec2 uv = vec2(dot(vL, r), dot(vL, u)) / 1.36 + 0.5;
  if (dot(vL, f) > 0.0 && uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) { vec4 t = texture(uPaint, uv); c = mix(c, vec3(0.86, 0.87, 0.85) * (0.80 + 0.20 * alb), t.a * smoothstep(0.08, 0.22, h) * uNumber * (1.0 - smoothstep(0.05, 0.4, uHeat))); }
  float low = saturate((vW.y - uAt.y) / uSize + 0.62), ao = mix(0.16, 1.0, smoothstep(0.0, 1.0, low));
  vec3 col = c * diffuseLight(N, smoothstep(-0.05, 0.25, dot(normalize(vN), uSun)), ao);
  if (uHeat > 0.0) {                                                         // still lava: glows through the cracks of its dark skin, last of all in the deepest ones
    float crack = 1.0 - smoothstep(0.10 + 0.55 * uHeat, 0.30 + 0.75 * uHeat, h * 0.6 + 0.5 * patchy); col = mix(col, vec3(3.6, 0.72, 0.07) * (0.35 + 0.65 * crack), crack * smoothstep(0.0, 0.35, uHeat));
  }
  outColor = vec4(haze(col, distance(cameraPosition, vW), vW.y), 1.0);
}`;

/** A boulder: a ball cut by random planes, with rounded edges and small dents. */
function boulder(seed) {
  let s = seed * 7919 + 13; const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const planes = Array.from({ length: 17 }, () => { const z = rnd() * 2 - 1, a = rnd() * 6.283, r = Math.sqrt(1 - z * z); return [r * Math.cos(a), z, r * Math.sin(a), 0.60 + 0.30 * rnd()]; });
  const g = new THREE.IcosahedronGeometry(1, 24), p = g.attributes.position, wave = [rnd() * 9, rnd() * 9, rnd() * 9];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i); let r = 1.04;
    for (const [a, b, c, h] of planes) { const d = a * x + b * y + c * z; if (d > 0.05) { const q = h / d, k = Math.max(0.035 - Math.abs(r - q), 0) / 0.035; r = Math.min(r, q) - k * k * 0.0088; } }      // soft minimum: worn edges
    r *= 1 + 0.030 * Math.sin(x * 7 + wave[0]) * Math.sin(y * 6 + wave[1]) * Math.sin(z * 5 + 1) + 0.014 * Math.sin(z * 19 + wave[2]) * Math.sin(x * 17 + y * 13) + 0.007 * Math.sin(x * 41 + z * 23) * Math.sin(y * 37 + wave[0]);
    p.setXYZ(i, x * r * 1.08, y * r * 0.88, z * r);
  }
  g.computeVertexNormals();
  // the ball is built of loose triangles: average the normals of equal corners so that the stone is smooth where it should be
  const n = g.attributes.normal, sum = new Map(), key = (i) => `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
  for (let i = 0; i < p.count; i++) { const k = key(i), v = sum.get(k) || [0, 0, 0]; v[0] += n.getX(i); v[1] += n.getY(i); v[2] += n.getZ(i); sum.set(k, v); }
  for (let i = 0; i < p.count; i++) { const v = sum.get(key(i)), l = Math.hypot(...v) || 1; n.setXYZ(i, v[0] / l, v[1] / l, v[2] / l); }
  return g;
}
function paint(num) {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  g.strokeStyle = g.fillStyle = '#fff'; g.lineWidth = 15; g.beginPath(); g.arc(128, 128, 108, 0.25, 6.4); g.stroke();
  g.font = '800 178px Assistant, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.fillText(String(num), 128, 190);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4; return t;
}

export class Stones {
  constructor(uniforms) { this.group = new THREE.Group(); this.u = uniforms; this.cam = { value: new THREE.Vector3() }; this.parts = []; this.up = new THREE.Vector3(0, 1, 0); this.q = new THREE.Quaternion(); this.n = new THREE.Vector3(); this.m4 = new THREE.Matrix4(); }
  setScene(scene) {
    for (const m of [...this.group.children]) { m.geometry.dispose(); m.material.uniforms.uPaint.value.dispose(); m.material.dispose(); this.group.remove(m); } this.parts = [];
    for (let i = 0; i < (scene.spec.stones || 0); i++) {
      const u = { ...this.u, cameraPosition: this.cam, uAt: { value: new THREE.Vector3() }, uSize: { value: 0.1 }, uSeed: { value: i * 3.7 }, uHeat: { value: 0 }, uNumber: { value: 1 }, uTurn: { value: new THREE.Matrix3() }, uPaint: { value: paint(i + 1) } };
      const o = new THREE.Mesh(boulder(i + 3), shaderMaterial(VERT, FRAG, u)); o.frustumCulled = false; o.renderOrder = 2; this.group.add(o); this.parts.push(o);
    }
  }
  /** Rests every rock on the height map: the mean height around its foot, tilted a little with the ground. */
  /** pixels = height of the picture, plain = the numbers are written over the picture as text, so none are painted. */
  update(frame, field, camera, pixels, plain = false) {
    this.cam.value.copy(camera.position); this.u.uRidge.value.w = this.parts.length;
    this.parts.forEach((o, i) => {
      if (frame.stones[i].r <= 0) { o.visible = false; frame.stones[i].size = 0; this.u.uStones.value[i].set(0, 0, 9, 0); return; } o.visible = true;                      // not made yet
      // on a small screen the rocks are drawn a little larger, so that the learner can still find them
      const s = frame.stones[i], seen = (frame.stones[i].r * 2 * pixels * camera.projectionMatrix.elements[5]) / (2 * Math.hypot(camera.position.x - s.x, camera.position.y, camera.position.z - s.z));
      const size = Math.min(s.r * Math.min(Math.max(27 / seen, 1), 2.6), Math.max(s.room, s.r * 0.2)), e = size * 0.7, h = (dx, dz) => field.heightAt(frame, s.x + dx, Math.min(s.z + dz, 0)), x0 = h(-e, 0), x1 = h(e, 0), z0 = h(0, -e), z1 = h(0, e), mean = (x0 + x1 + z0 + z1 + 2 * h(0, 0)) / 6;
      this.n.set((x0 - x1) / (2 * e), 1.6, (z0 - z1) / (2 * e)).normalize(); this.q.setFromUnitVectors(this.up, this.n); this.m4.makeRotationFromQuaternion(this.q);
      const u = o.material.uniforms; u.uAt.value.set(s.x, mean + size * 0.60, s.z); u.uSize.value = size; u.uHeat.value = s.heat; u.uNumber.value = plain ? 0 : 1; s.size = size; u.uTurn.value.setFromMatrix4(this.m4); s.y = mean;
      this.u.uStones.value[i].set(s.x, mean, s.z, size);
    });
  }
}
