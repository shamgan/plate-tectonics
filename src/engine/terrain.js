// The ground: a grid lifted by the height map and shaded from height, slope, drainage, climate and photo materials.
// The grid is finer than the pixels, so shading it directly would run the long shader many times per pixel. Instead:
//   1. where:  draw the grid and only note which place of the block every pixel shows,
//   2. shade:  run the long shader once per pixel,
//   3. draw:   draw the grid in the real picture (with smooth edges) and pick up the finished colour.
import * as THREE from '../../lib/three.module.js';
import { ScreenPass, shaderMaterial, target } from './pass.js';
import { HEIGHT, HAZE, LIGHTING, NOISE, PHOTO, PROFILE } from './glsl.js';
import { materialDefines } from './materials.js';
import { RIDGE_GROUND } from './ridge.js';

const VERT = /* glsl */`
precision highp float; precision highp int;
uniform mat4 viewMatrix, projectionMatrix; uniform vec4 uBlock; uniform sampler2D uHeight;
in vec2 grid; out vec3 vW;
void main() {
  float h = textureLod(uHeight, grid, 0.0).x;
  vW = vec3(mix(uBlock.x, uBlock.y, grid.x), h, -grid.y * uBlock.z);
  gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
}`;

/** Ground colour as a function of place. Shared with nothing else, kept apart from the light for readability. */
const GROUND = /* glsl */`
uniform float uBuilt;       // > 0: relief layer B is made of volcanoes, see section.js
uniform float uSnow;        // height of the snow line
uniform vec2 uLand;         // lakes on high basins, broad rivers in the lowland (0 = off)
uniform float uReef;
uniform float uQuakeReach;  // how far earthquake rings travel
uniform float uLush;        // 0 = volcanoes are bare ash and lava, 1 = green tropical volcanoes, bare only near the top
/** Roof of a forest from above: crowns of different size, no two rows alike. */
float crowns(vec2 p) { return nz(mat2(0.77, 0.64, -0.64, 0.77) * p * 10.3).r * 0.46 + nz(mat2(0.34, -0.94, 0.94, 0.34) * p * 17.9 + 0.31).g * 0.34 + nz(mat2(0.95, 0.31, -0.31, 0.95) * p * 31.7 + 0.7).b * 0.20; }
struct Ground { vec3 c; vec3 n; float rough; float wet; vec3 glow; float snow; float lake; };
Ground groundAt(vec3 P0, vec3 N, vec4 aux, vec4 light, Prof p) {
  Ground g; g.glow = vec3(0.0); g.snow = 0.0; g.lake = 0.0; g.wet = 0.0; g.rough = 0.9;
  vec2 m = vec2(p.mx, P0.z - p.uz);                         // coordinates that travel with the rock
  float y = P0.y, flow = aux.x, cavity = aux.y, slope = 1.0 - N.y, ridge = light.a;
  float big = fbm2(m * 0.31), mid = fbm2(m * 1.7 + 3.1), fine = fbm2(m * 7.3 + 1.7);
  vec3 tn = vec3(0.0, 0.0, 1.0);

  // --- land ---
  float relief3 = fbm2(m * 19.0);
  vec2 cu = abs(N.x) > abs(N.z) ? vec2(m.y, y) : vec2(m.x, y);
  Photo rock = photo(M_CLIFF, cu * 4.2, 1.0), soil = photo(M_DRYSOIL, m * 4.6, 0.0), scree = photo(M_SCREE, m * 6.1, 0.0), grass = photo(M_GRASS, m * 5.2, 0.0);
  // bare rock: beds of different colour crop out along the slopes, hard ones as thin dark ledges
  float level = y + (big - 0.5) * 0.10 + (mid - 0.5) * 0.035, beds = nz(vec2(m.y * 0.05, level * 2.3)).g, beds2 = nz(vec2(m.x * 0.07, level * 7.9)).r, ledge = nz(vec2(m.x * 0.05 + m.y * 0.04, level * 23.0)).g;
  vec3 rockTint = mix(vec3(0.130, 0.104, 0.086), vec3(0.262, 0.200, 0.150), smoothstep(0.36, 0.62, beds));
  rockTint = mix(rockTint, vec3(0.205, 0.108, 0.072), smoothstep(0.58, 0.66, beds2) * 0.65);
  rockTint = mix(rockTint, vec3(0.200, 0.190, 0.182), smoothstep(0.50, 0.68, big) * 0.6);
  rockTint = mix(rockTint, mix(vec3(0.070, 0.062, 0.060), vec3(0.120, 0.082, 0.066), mid), smoothstep(0.16, 0.44, aux.w + (fine - 0.5) * 0.12) * (0.92 - 0.5 * uLush));
  vec3 cRock = tint(rock.c, MEAN_CLIFF, rockTint, 0.05) * mix(vec3(1.0), rock.c / MEAN_CLIFF, 0.45) * (0.78 + 0.45 * relief3) * (1.0 - 0.38 * smoothstep(0.62, 0.72, ledge));
  vec3 cSoil = tint(soil.c, MEAN_DRYSOIL, mix(vec3(0.255, 0.180, 0.112), vec3(0.375, 0.282, 0.185), smoothstep(0.3, 0.7, mid)), 0.08) * (0.84 + 0.34 * relief3);
  vec3 cScree = tint(scree.c, MEAN_SCREE, mix(vec3(0.205, 0.160, 0.122), vec3(0.275, 0.224, 0.176), big), 0.08) * (0.80 + 0.42 * relief3);
  // plants: open bush where it is dry; where it is wet a mosaic of forest, meadow and bare soil, with gallery forest along the streams
  float wide = textureLod(uAux, blockUV(P0.xz), 3.2).x, stream = textureLod(uAux, blockUV(P0.xz), 1.3).x;
  float vegH = 1.0 - smoothstep(0.19, 0.43, y + (mid - 0.5) * 0.24);
  float veg = saturate(p.s.x * 1.8 - 0.30 + (mid - 0.5) * 1.1 + (fine - 0.5) * 0.5 + wide * 1.6 + (1.0 - cavity) * 0.5) * vegH * (1.0 - smoothstep(0.40, 0.68, slope));
  Photo woods = photo(M_GRASS, m * 2.3 + 0.4, 0.0); vec3 gr = grass.c / MEAN_GRASS * mix(vec3(1.0), woods.c / MEAN_GRASS, 0.6);
  vec2 sunSide = normalize(uSun.xz) * 0.0042; float crown = crowns(m), shade = crown - crowns(m + sunSide);                    // crowns: a bumpy roof lit from the sun side
  // how wooded a place is: large regions, groves of every size, more in valleys and along streams. The crowns thin out toward the meadows.
  float patch_ = nz(m * 0.19 + 3.0).g * 0.40 + nz(m * 0.62 + 7.0).g * 0.30 + nz(m * 2.3 + 2.0).r * 0.20 + nz(m * 7.0).g * 0.10;
  float grove = patch_ + wide * 1.15 + slope * 0.55 + (1.0 - cavity) * 0.8 - 0.035, dense = smoothstep(0.435, 0.600, grove), tree = smoothstep(0.30, 0.70, crown), soft = clamp(fwidth(crown) * 1.5, 0.10, 0.45);
  float forest = smoothstep(1.0 - dense - soft, 1.0 - dense + soft, tree) * smoothstep(0.02, 0.10, dense), bareSoil = smoothstep(0.60, 0.72, nz(m * 0.85 + 11.0).r * 0.6 + nz(m * 3.3 + 4.0).g * 0.4) * (1.0 - forest);
  vec3 cWood = mix(vec3(0.017, 0.033, 0.015), vec3(0.052, 0.078, 0.030), smoothstep(0.25, 0.85, crown + (big - 0.5) * 0.5)) * (1.0 + 4.2 * clamp(shade, -0.14, 0.14)) * mix(vec3(1.0), gr, 0.4);
  vec3 cMeadow = mix(vec3(0.118, 0.132, 0.052), vec3(0.205, 0.190, 0.092), smoothstep(0.30, 0.72, mid * 0.6 + fine * 0.4)) * mix(vec3(1.0), gr, 0.5) * (0.88 + 0.24 * relief3);
  cMeadow = mix(cMeadow, vec3(0.082, 0.098, 0.040) * mix(vec3(1.0), gr, 0.5), smoothstep(0.0, 0.35, dense) * 0.8);                 // bushes at the edge of the wood
  vec3 cWet = mix(mix(cMeadow, cSoil * 0.86, bareSoil * 0.8), cWood, forest);
  vec3 cBush = mix(cSoil, vec3(0.110, 0.108, 0.052), 0.62 * smoothstep(0.35, 0.6, fine + wide));
  vec3 cVeg = mix(cBush, cWet, smoothstep(0.46, 0.56, veg + (relief3 - 0.5) * 0.3));
  float steep = smoothstep(0.15, 0.40, slope + (fine - 0.5) * 0.20 + (ridge - 0.5) * 0.35);
  vec3 c = mix(cSoil, cScree, smoothstep(0.04, 0.20, slope + (mid - 0.5) * 0.10 + wide * 0.4) * 0.85);
  float grown = smoothstep(0.02, 0.45, veg);
  c = mix(c, cVeg, grown);
  float volcanic = smoothstep(0.22, 0.46, aux.w + (fine - 0.5) * 0.10) * mix(1.0, smoothstep(0.80, 1.00, aux.w + (fine - 0.5) * 0.16), uLush);
  c = mix(c, vec3(0.088, 0.076, 0.070) * (0.8 + 0.45 * relief3), volcanic * 0.85);                                      // ash and old lava
  c = mix(c, cRock, steep * (1.0 - 0.7 * smoothstep(0.2, 0.8, veg)));
  c *= mix(0.42, 1.10, cavity * cavity) * mix(1.0, 0.66, smoothstep(0.12, 0.55, flow) * (1.0 - smoothstep(0.0, 0.5, veg)));      // gullies are darker, ridges brighter
  tn = mix(mix(soil.n, scree.n, 0.5), rock.n * vec3(1.7, 1.7, 1.0), steep);
  // rivers on low ground: water with a pale gravel edge, wider downstream
  float low = (1.0 - smoothstep(0.10, 0.30, slope)) * (1.0 - smoothstep(0.17, 0.30, y)) * smoothstep(0.004, 0.012, y), river = smoothstep(0.285, 0.345, stream) * low;                              // only the main streams show water, their branches show as gallery forest
  c = mix(c, vec3(0.235, 0.215, 0.170), smoothstep(0.235, 0.285, stream) * low * 0.40);
  c = mix(c, vec3(0.030, 0.056, 0.066), river); g.rough = mix(g.rough, 0.15, river);
  if (uLand.y > 0.0) {                                                         // the main rivers of the lowland: a winding bed with bars of pale gravel
    float edge = aux.z * (1.0 - smoothstep(0.04, 0.14, p.w.w)) + (mid - 0.5) * 0.22 + (fine - 0.5) * 0.30, bed = smoothstep(0.24, 0.50, edge) * low * uLand.y, water = smoothstep(0.60, 0.78, edge) * low * uLand.y;
    c = mix(c, vec3(0.300, 0.272, 0.205) * (0.85 + 0.3 * relief3), bed * 0.72); c = mix(c, vec3(0.034, 0.066, 0.076), water * 0.94); g.rough = mix(g.rough, 0.15, water);
  }
  // beach
  float shoreJit = (mid - 0.5) * 0.03;
  Photo sand = photo(M_SAND, m * 4.3, 0.0);
  vec3 cSand = tint(sand.c, MEAN_SAND, vec3(0.47, 0.385, 0.265), 0.1) * (0.9 + 0.2 * fine);
  float beach = (1.0 - smoothstep(0.003, 0.018, y + shoreJit)) * (1.0 - smoothstep(0.08, 0.26, slope));
  c = mix(c, cSand, beach);
  // snow: gathers in gullies and on shaded faces, melts on sunny ones; rock ribs and sharp crests stay bare; never on the warm flank of an active volcano
  float sunny = saturate(dot(N, uSun)) * light.r, gully = smoothstep(0.02, 0.22, wide) + (1.0 - cavity) * 0.8;
  float hold = (y - uSnow - (big - 0.5) * 0.10) * 7.0 + gully * 0.55 - (sunny - 0.45) * 0.95 - (ridge - 0.5) * 1.1 - smoothstep(0.36, 0.72, slope) * 0.9;
  if (uLand.x > 0.0) hold -= uLand.x * ((patch_ - 0.5) * 3.2 + smoothstep(0.30, 0.62, slope) * 0.9 + (fbm2(vec2(m.y * 2.3, m.x * 0.6)) - 0.5) * 2.4) * (1.0 - smoothstep(0.10, 0.26, y - uSnow));      // the foot of the snow is broken by ribs and slopes, not one line
  float snow = smoothstep(0.0, 0.16, hold + (mid - 0.5) * 0.9 + (fine - 0.5) * 0.8 + (relief3 - 0.5) * 0.45 + (rock.h - luma(MEAN_CLIFF)) * 0.8) * smoothstep(-0.10, 0.02, y - uSnow);
  snow *= 1.0 - smoothstep(0.02, 0.25, p.s.z) * smoothstep(0.14, 0.32, aux.w);
  if (uBuilt > 0.0) snow *= 1.0 - smoothstep(0.24, 0.36, aux.w + (fine - 0.5) * 0.10);                                             // active volcanoes keep none
  c = mix(c, vec3(0.74, 0.77, 0.82) * (0.86 + 0.20 * relief3), snow); g.snow = snow; tn = mix(tn, vec3(0.0, 0.0, 1.0), snow * 0.8);

  // --- sea floor ---
  float below = smoothstep(0.004, -0.012, y);
  if (below > 0.0) {
    Photo mud = photo(M_MUD, m * 3.7, 0.0);
    float deep = smoothstep(-0.03, -0.24, y);
    if (uReef > 0.0) {                                                        // coral reef: olive-brown heads and pale sand between them, only on shallow gentle ground
      float reef = uReef * smoothstep(-0.075, -0.030, y) * smoothstep(0.05, 0.2, aux.w), heads = smoothstep(0.38, 0.66, fbm2(m * 3.6) * 0.75 + fine * 0.25);
      cSand = mix(cSand, mix(vec3(0.27, 0.245, 0.175), vec3(0.120, 0.112, 0.066), heads) * (0.86 + 0.28 * relief3), reef);
      deep = max(deep, uReef * smoothstep(0.06, 0.24, slope + (mid - 0.5) * 0.10 - y * 0.9));                                            // sand stays on flat ground only
    }
    vec3 cSea = mix(cSand * 0.92, tint(mud.c, MEAN_MUD, mix(vec3(0.17, 0.155, 0.13), vec3(0.23, 0.205, 0.165), big), 0.1), deep);
    float bare = smoothstep(0.10, 0.36, slope + (fine - 0.5) * 0.15) * (1.0 - p.s.y * 0.7);
    cSea = mix(cSea, tint(rock.c, MEAN_CLIFF, vec3(0.075, 0.074, 0.075), 0.05), bare);                      // young basalt shows on scarps
    if (uReef > 0.0) { float flank = uReef * smoothstep(0.08, 0.28, aux.w) * smoothstep(0.05, 0.20, slope + (mid - 0.5) * 0.08) * smoothstep(-0.012, -0.05, y); cSea = mix(cSea, mix(vec3(0.052, 0.050, 0.050), vec3(0.098, 0.086, 0.074), relief3), flank * 0.9); }        // slopes of lava and ash fall away into the dark
    cSea *= mix(0.45, 1.10, cavity * cavity);
    c = mix(c, cSea, below); tn = mix(tn, mix(mud.n, rock.n, bare), below); g.wet = below;
  }

  // --- fresh lava: runs down the drainage lines of the volcano ---
  float hot = p.s.z;
  if (hot > 0.01) {
    float run = smoothstep(0.050, 0.120, flow + (fine - 0.5) * 0.05) * smoothstep(0.60, 0.86, aux.w + (mid - 0.5) * 0.22) * hot;
    float crack = smoothstep(0.45, 0.75, fbm2(m * 16.0) + run * 0.35);
    c = mix(c, vec3(0.035, 0.03, 0.03), smoothstep(0.1, 0.5, run));
    g.glow = vec3(5.0, 0.85, 0.08) * run * crack * smoothstep(0.15, 0.6, run);
    g.snow *= 1.0 - smoothstep(0.05, 0.3, run);
  }
  // --- salt lakes in the closed basins of a high plateau ---
  if (uLand.x > 0.0) {
    float lake = aux.z * smoothstep(0.08, 0.20, p.w.w) + (fine - 0.5) * 0.25 * smoothstep(0.0, 0.1, aux.z), filled = smoothstep(0.44, 0.48, fbm2(m * 0.36 + 1.7) + (mid - 0.5) * 0.10 + (fine - 0.5) * 0.04), water = smoothstep(0.50, 0.62, lake) * filled, shore = smoothstep(0.05, 0.45, lake) * (1.0 - water);      // the rest of the basin is a salt flat
    c = mix(c, vec3(0.420, 0.385, 0.320) * (0.85 + 0.3 * relief3), shore * 0.75); c = mix(c, mix(vec3(0.070, 0.190, 0.190), vec3(0.018, 0.072, 0.100), smoothstep(0.60, 0.90, lake)), water);
    g.lake = water; tn = mix(tn, vec3(0.0, 0.0, 1.0), water);
  }
  g.c = c;
  vec3 tx = normalize(vec3(N.y, -N.x, 0.0)), tz = cross(tx, N);
  g.n = normalize(N * tn.z + (tx * tn.x + tz * tn.y) * 0.55);
  return g;
}
#ifdef RIDGE
${RIDGE_GROUND}
#endif
`;

const PACK = /* glsl */`
// two numbers 0..1 in four half floats without loss
vec4 packUV(vec2 uv) { vec2 hi = floor(uv * 512.0) / 512.0; return vec4(hi, (uv - hi) * 512.0); }
vec2 unpackUV(vec4 w) { return w.xy + w.zw / 512.0; }
`;
const VERT_GRID = VERT.replace('out vec3 vW;', 'out vec2 vG;').replace('vW = vec3(', 'vec3 vW = vec3(').replace('gl_Position', 'vG = grid; gl_Position');
const WHERE = PACK + /* glsl */`in vec2 vG; out vec4 outColor; void main() { outColor = packUV(clamp(vG, 0.0, 1.0)); }`;
const DRAW = PACK + /* glsl */`
uniform sampler2D uWhere, uShaded; in vec2 vG; out vec4 outColor;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), best = p, size = textureSize(uWhere, 0); float d = 1e9; vec4 here = texelFetch(uWhere, p, 0);
  if (here.x < 0.0 || distance(unpackUV(here), vG) > 0.004) for (int i = 0; i < 5; i++) {                                            // along edges take the neighbour that shows the same piece of ground
    ivec2 q = clamp(p + ivec2(i == 1 ? 1 : i == 2 ? -1 : 0, i == 3 ? 1 : i == 4 ? -1 : 0), ivec2(0), size - 1); vec4 w = texelFetch(uWhere, q, 0);
    float e = w.x < 0.0 ? 1e8 : length((unpackUV(w) - vG) * vec2(2.0, 1.0)); if (i == 0) e *= 0.5; if (e < d) { d = e; best = q; }
  }
  outColor = vec4(texelFetch(uShaded, best, 0).rgb, 1.0);
}`;

const fragment = (shore) => (shore ? '#define SHORE\n' : '') + PACK + HEIGHT + PROFILE + NOISE + PHOTO + LIGHTING + HAZE + materialDefines() + GROUND + shore + /* glsl */`
uniform vec3 cameraPosition; uniform vec4 uQuake[6]; uniform float uWater, uCaustics; uniform vec4 uSea;
uniform sampler2D uWhere; out vec4 outColor;
/** Step of the block coordinates to the next pixel, on the side where the same slope goes on. */
vec2 nearStep(ivec2 e, vec2 uv) {
  ivec2 p = ivec2(gl_FragCoord.xy), size = textureSize(uWhere, 0); vec4 a = texelFetch(uWhere, min(p + e, size - 1), 0), b = texelFetch(uWhere, max(p - e, ivec2(0)), 0);
  vec2 da = a.x < 0.0 ? vec2(1.0) : unpackUV(a) - uv, db = b.x < 0.0 ? vec2(1.0) : uv - unpackUV(b), d = dot(da, da) < dot(db, db) ? da : db;
  return min(abs(d), vec2(0.05)) * sign(d);
}
void main() {
  vec4 w = texelFetch(uWhere, ivec2(gl_FragCoord.xy), 0); vec2 uv = unpackUV(w);
  vec2 xz = vec2(mix(uBlock.x, uBlock.y, uv.x), -uv.y * uBlock.z); vec3 vW = vec3(xz.x, 0.0, xz.y);
  if (w.x < 0.0) { outColor = vec4(0.0); return; }
  vW.y = textureLod(uHeight, uv, 0.0).x;
  vec2 gx = nearStep(ivec2(1, 0), uv), gy = nearStep(ivec2(0, 1), uv), world = vec2(uBlock.y - uBlock.x, uBlock.z);
  gMax = max(length(gx * world), length(gy * world)) * 12.0;
  #ifdef SHORE                                                              // ground that no light reaches through the water needs no work
    { float d = textureLod(uTide, uv, 0.0).x - vW.y; if (d > 0.0) { vec3 A, SC, E = normalize(cameraPosition - vW); float S = wayOut(vW, E, d); waterBody(d, min(seaLook(vW.xz).g, seaLook(vW.xz + E.xz * S).g), A, SC); if (A.g * S > 5.5) { outColor = vec4(0.0, 0.0, 0.0, 1.0); return; } } }
  #endif
  vec4 H = textureGrad(uHeight, uv, gx, gy), X = textureGrad(uAux, uv, gx, gy), L = textureGrad(uLight, uv, gx, gy);
  vec3 N = normalize(vec3(-H.y, 1.0, -H.z));
  Prof p = profileAt(profileX(vW.xz));
  #ifdef RIDGE
    Ground g = ridgeGround(vec3(vW.x, H.x, vW.z), N, X, L, p, vec3(gMax / 12.0, min(length(gx * world), length(gy * world)), (abs(gx.x) + abs(gy.x)) * world.x), normalize(cameraPosition - vec3(vW.x, H.x, vW.z)));
    float seaTint = 0.5 * mix(uSea.x, uSea.y, smoothstep(uSea.z, uSea.w, vW.z)); const float QUAKE_REACH = 0.61, QUAKE_LIGHT = 0.12;      // clear water, small earthquakes
  #else
    Ground g = groundAt(vec3(vW.x, H.x, vW.z), N, X, L, p);
    const float seaTint = 1.0, QUAKE_LIGHT = 0.45; float QUAKE_REACH = uQuakeReach;
  #endif
  vec3 V = normalize(cameraPosition - vW);
  float level = uWater, mirror = 0.0;
  #ifdef SHORE
    vec4 sea = seaAt(vW.xz); level = sea.x; mirror = shoreGround(g, vec3(vW.x, H.x, vW.z), N, H, p, sea, seaLook(vW.xz)); L.r *= townShadow(vW + N * 0.002); if (H.x > -0.09 && H.x < 0.06) L.r *= waveShade(vec3(vW.x, H.x, vW.z));
  #endif
  float under = smoothstep(0.0, -0.01, H.x - level);
  vec3 light = diffuseLight(g.n, L.r, L.g * L.g);
  #ifdef RIDGE
    light = mix(light, (uSunCol * uSun.y + uSkyCol) * 0.82 * (0.72 + 0.28 * L.g), gScale);         // on the age strip the colour comes from the scale, light and shadow only model it
  #endif
  if (uReef > 0.0) light += uReef * vec3(0.33, 0.41, 0.41) * (1.0 - L.r * saturate(dot(g.n, uSun))) * L.g;                         // small islands get light from the bright sea all around
  if (under > 0.0) {                                                        // sunlight under water: filtered, rippled near the coast
    float depth = max(level - H.x, 0.0);
    vec2 q = vW.xz * 5.0; float t = uTime * 0.05;
    float ca = texture(uNoise, q * 0.55 + t).b * texture(uNoise, q * 0.47 - t * 1.3).b;
    vec3 filt = exp(-depth * seaTint * vec3(3.2, 1.0, 0.7));
    if (uReef > 0.0) filt *= mix(vec3(1.0), vec3(0.30, 0.86, 0.88), uReef * smoothstep(0.004, 0.034, depth));       // heights are exaggerated, so shallow water here is really tens of metres deep
    light = mix(light, light * filt * (0.75 + uCaustics * 2.2 * ca * exp(-depth * 9.0)), under);
  }
  vec3 c = g.c * light;
  if (g.rough < 0.8) c += (sky(reflect(-V, vec3(0.0, 1.0, 0.0))) * 0.10 + uSunCol * 0.015) * (0.9 - g.rough) * L.g;       // rivers mirror the sky
  c += g.snow * uSunCol * 0.05 * pow(saturate(dot(reflect(-uSun, g.n), V)), 6.0) * L.r;
  c += vec3(0.02, 0.03, 0.045) * g.snow * L.g;                              // blue light inside the snow
  if (g.lake > 0.0) { vec3 r = reflect(-V, vec3(0.0, 1.0, 0.0)); c = mix(c, sky(r), g.lake * min(0.02 + 0.98 * pow(1.0 - saturate(V.y), 5.0), 0.4)); }
  c += g.glow;
  #ifdef SHORE
    if (under > 0.0) { vec3 A, SC; waterBody(level - H.x, seaLook(vW.xz).g, A, SC); c *= mix(vec3(1.0), waterTint(A, wayOut(vec3(vW.x, H.x, vW.z), V, level - H.x)), under); }                // red is swallowed first; the water itself dims all colours alike
  #endif
  if (mirror > 0.0) { vec3 r = reflect(-V, normalize(mix(g.n, N, 0.35))); r.y = abs(r.y) + 0.05; r = normalize(r); float f = mirror * (0.05 + 0.75 * pow(1.0 - saturate(dot(V, g.n)), 4.0)); c = c * (1.0 - f) + sky(r) * f; c += uSunCol * pow(saturate(dot(r, uSun)), 90.0) * mirror * 0.8 * L.r; }
  for (int i = 0; i < 6; i++) {                                             // earthquake waves reach the surface above the focus
    vec4 e = uQuake[i]; if (e.w <= 0.0) continue;
    float r = length(vW.xz - vec2(e.x, 0.0)), R = e.z * QUAKE_REACH, d = sqrt(r * r + e.y * e.y * 0.35);
    float ring = exp(-pow((d - R) / 0.030, 2.0)) * (1.0 - e.z) * smoothstep(0.0, 0.2, e.z) * e.w;
    c = mix(c, vec3(1.02, 1.18, 1.32), ring * QUAKE_LIGHT);
  }
  outColor = vec4(haze(c, distance(cameraPosition, vW), H.x), 1.0);
}`;

function makeGrid(nx) {
  const nz = nx / 2, grid = new Float32Array((nx + 1) * (nz + 1) * 2), idx = new Uint32Array(nx * nz * 6);
  for (let j = 0, k = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) { grid[k++] = i / nx; grid[k++] = j / nz; }
  for (let j = 0, k = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
    if ((i + j) & 1) { idx[k++] = a; idx[k++] = b; idx[k++] = c; idx[k++] = b; idx[k++] = d; idx[k++] = c; } else { idx[k++] = a; idx[k++] = b; idx[k++] = d; idx[k++] = a; idx[k++] = d; idx[k++] = c; }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('grid', new THREE.BufferAttribute(grid, 2)); g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e3); return g;
}

export class Terrain {
  constructor(uniforms, tier) {
    const g = makeGrid(tier.mesh); uniforms.uMesh.value.set(tier.mesh, tier.mesh / 2); this.uniforms = uniforms;
    this.where = target(4, 4, { depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }); this.shaded = target(4, 4, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.u = { ...uniforms, uCaustics: { value: 1 }, uSnow: { value: 0.5 }, uLush: { value: 0 }, uLand: { value: new THREE.Vector2() }, cameraPosition: { value: new THREE.Vector3() }, uWhere: { value: this.where.texture }, uShaded: { value: this.shaded.texture } };
    this.shade = new ScreenPass(fragment(''), this.u);
    this.mesh = new THREE.Mesh(g, shaderMaterial(VERT_GRID, DRAW, this.u, { side: THREE.DoubleSide })); this.mesh.frustumCulled = false; this.mesh.renderOrder = 1;
    const m = new THREE.Mesh(g, shaderMaterial(VERT_GRID, WHERE, this.u, { side: THREE.DoubleSide })); m.frustumCulled = false;
    this.twin = m; this.first = new THREE.Scene(); this.first.add(m); this.none = new THREE.Color(-1, -1, -1); this.none.setRGB(-1, -1, -1);
  }
  /** For scenes with a moving sea: the same shader plus the code of shore.js. */
  setShore(code, uniforms) { Object.assign(this.u, uniforms); this.shade.material.dispose(); this.shade = new ScreenPass(fragment(code), this.u); }
  /** Scenes with young sea floor get their own ground shader. */
  setScene(scene) {
    const m = this.shade.material, on = !!scene.ridge; if (on === !!m.defines?.RIDGE) return;
    m.defines = on ? { RIDGE: 1 } : {}; m.needsUpdate = true;
  }
  setMesh(nx) { this.mesh.geometry.dispose(); this.mesh.geometry = this.twin.geometry = makeGrid(nx); this.uniforms.uMesh.value.set(nx, nx / 2); }
  resize(w, h) { this.where.setSize(w, h); this.shaded.setSize(w, h); }
  prepare(renderer, camera) {
    this.u.cameraPosition.value.copy(camera.position);
    const a = renderer.getClearAlpha(); renderer.setRenderTarget(this.where); renderer.setClearColor(this.none, 1);         // alpha 1: three.js multiplies the colour by it
    renderer.clear(true, true, false); renderer.render(this.first, camera);
    renderer.setClearColor(0x000000, a); this.shade.render(renderer, this.shaded);
  }
}
