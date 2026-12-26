// Ground of a scene with a moving sea: wet sand, puddles, mud left by the flood, and what people have built on it (roads, yards, fields).
// terrain.js puts this code into its shader only when a scene has `live` (define SHORE).
import * as THREE from '../../lib/three.module.js';
import { SEA } from './livesea.js';
import { SHADOW } from './props.js';

export const SHORE = SEA + SHADOW + /* glsl */`
uniform sampler2D uPaint, uPlan; uniform vec4 uPaintBox;                       // uPlan = colour of roads, yards, fields; uPaint = (how much of it, shade beside walls and trees, furrows); box = x0, x1, D, 0
/** Shadow of high water (the front of the flood) on the ground beside it: a few steps toward the sun over the map of the water. */
float waveShade(vec3 P) {
  vec2 d = normalize(uSun.xz); float k = uSun.y / length(uSun.xz), s = 0.0, y = max(P.y, seaAt(P.xz).x); for (int i = 1; i <= 5; i++) { float r = 0.022 * float(i); s = max(s, seaAt(P.xz + d * r).x - (y + 0.003 + k * r)); } return 1.0 - 0.72 * smoothstep(0.0, 0.018, s);
}
/** Returns how much of the sky the wet ground mirrors. */
float shoreGround(inout Ground g, vec3 P, vec3 N, vec4 H, Prof p, vec4 sea, vec4 look) {
  float y = P.y, slope = 1.0 - N.y, wet = sea.w, mud = look.g, dry = smoothstep(0.0012, -0.0005, sea.x - y);          // dry = no water stands here now
  vec2 m = P.xz; float big = fbm2(m * 0.9 + 2.0), mid = fbm2(m * 3.3 + 1.0), fine = fbm2(m * 17.0), grain = texture(uNoise, m * 41.0).g, mirror = 0.0;
  float flat_ = 1.0 - smoothstep(0.06, 0.20, slope);
  // --- dry grass on the slopes: greener in the hollows, always with soft borders; bushes and trees stand on it one by one (props.js) ---
  if (y > 0.02) { float green = smoothstep(0.36, 0.66, big * 0.55 + fbm2(m * 1.9 + 8.0) * 0.45) * (1.0 - smoothstep(0.25, 0.45, slope)) * smoothstep(0.02, 0.06, y); g.c = mix(g.c, g.c * vec3(0.66, 0.80, 0.46) * (0.80 + 0.35 * grain), green * 0.75); }
  // --- the beach and the bottom of the bay: sand with a few dark patches of weed and stones ---
  float low = (1.0 - smoothstep(0.013, 0.021, y + (mid - 0.5) * 0.010)) * smoothstep(-0.20, -0.09, y) * flat_;
  if (low > 0.0) { Photo sand = photo(M_SAND, m * 4.3, 0.0); g.c = mix(g.c, tint(sand.c, MEAN_SAND, mix(vec3(0.46, 0.375, 0.26), vec3(0.40, 0.33, 0.235), big), 0.1) * (0.90 + 0.2 * fine), low); }
  if (y < -0.012 && y > -0.20) { float weed = smoothstep(0.42, 0.72, fbm2(m * 1.1 + 4.0)) * (0.30 + 0.70 * smoothstep(0.42, 0.66, fbm2(m * 23.0) * 0.6 + grain * 0.4)) * smoothstep(-0.014, -0.030, y) * smoothstep(-0.20, -0.10, y); g.c = mix(g.c, vec3(0.120, 0.115, 0.075) * (0.6 + 0.9 * grain), weed * 0.55); }
  // --- town and fields ---
  vec2 q = vec2((P.x - uPaintBox.x) / (uPaintBox.y - uPaintBox.x), -P.z / uPaintBox.z); bool plan = q.x > 0.0 && q.x < 1.0; vec3 pt = plan ? texture(uPaint, q).rgb : vec3(0.0), colour = plan ? texture(uPlan, q).rgb : vec3(0.0);
  if (pt.r > 0.004) {
  Photo soil = photo(M_DRYSOIL, m * 5.6, 0.0); vec3 rough_ = mix(vec3(1.0), soil.c / MEAN_DRYSOIL, 0.7) * (0.80 + 0.28 * fine + 0.14 * grain);
  float turn = floor(pt.b * 6.0) * 1.1, far = smoothstep(0.004, 0.011, max(length(dFdx(m)), length(dFdy(m)))), rows = 0.5 + 0.5 * sin((m.x * cos(turn) + m.y * sin(turn)) * 6.2832 / 0.016 + mid * 2.0);
  colour *= rough_ * mix(1.0, mix(mix(0.74, 1.14, rows), 0.95, far), smoothstep(0.3, 0.45, pt.b)); colour = mix(colour, colour * vec3(0.80, 0.92, 0.66), smoothstep(0.45, 0.7, mid) * 0.7);
  g.c = mix(g.c, colour, pt.r * smoothstep(0.0, 0.5, pt.r + (fine - 0.5) * 0.5)); g.n = normalize(mix(g.n, N, pt.r * 0.6));
  }
  g.c *= 1.0 - 0.52 * pt.g;
  // --- what the water leaves behind ---
  float line = smoothstep(0.004, 0.012, y), seen = wet * dry;
  float film = seen * line * smoothstep(0.10, 0.45, mud);                      // mud over streets and gardens
  g.c = mix(g.c, vec3(0.190, 0.142, 0.092) * (0.72 + 0.38 * fine + 0.22 * grain), film * (0.62 + 0.25 * mid));
  g.c *= mix(1.0, mix(0.50, 0.84, smoothstep(0.004, 0.060, sea.x - y)), wet * (1.0 - film * 0.35));     // wet sand and soil are darker, also under a thin sheet of water
  if (seen > 0.01) {
    // ripples of the sea bed: low ridges side by side, broken up, sharper where the bed is flat
    float bare = seen * smoothstep(0.002, -0.006, y) * smoothstep(-0.22, -0.12, y), keep = (1.0 - smoothstep(0.0022, 0.0060, max(length(dFdx(m)), length(dFdy(m))))) * bare, patchy = smoothstep(0.25, 0.6, fbm2(m * 4.7 + 5.0));
    float ph = (m.x * 0.94 + m.y * 0.20) * 6.2832 / 0.0125 + (fbm2(m * 2.1) * 6.0 + mid * 2.0) * 2.6, crest = sin(ph) * patchy;
    g.n = normalize(g.n + vec3(-0.94, 0.0, -0.20) * cos(ph) * 0.20 * keep * patchy); g.c *= 1.0 + 0.16 * crest * keep;
    // puddles in the hollows, and a thin film of water that mirrors the sky
    float hollow = fbm2(m * 3.9 + 11.0) * 0.62 + fbm2(m * 9.5) * 0.38 - crest * 0.03 * keep, pool = smoothstep(0.575, 0.625, hollow) * seen * smoothstep(0.03, 0.0, slope) * (y < 0.0 ? smoothstep(0.0, -0.008, y) : 0.55 * film);
    g.n = normalize(mix(g.n, vec3(0.0, 1.0, 0.0), pool * 0.96)); g.c *= mix(1.0, 0.62, pool); mirror = max(pool * 0.9, seen * (y < 0.004 ? 0.30 + 0.25 * smoothstep(0.45, 0.58, hollow) : 0.10));
  }
  g.wet = max(g.wet, seen); return mirror;
}`;

/** Paints roads, yards and fields once into two pictures. live.paint(colour, mask, toX, toY, scale) comes from the scene. */
export function makePaint(live, D) {
  const [x0, x1] = live.paintBox, W = 1024, H = Math.round((W * D) / (x1 - x0)), k = W / (x1 - x0);
  const sheet = (fill) => { const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); g.fillStyle = fill; g.fillRect(0, 0, W, H); return g; }, colour = sheet('rgb(160,146,114)'), mask = sheet('#000');
  live.paint(colour, mask, (x) => (x - x0) * k, (z) => (-z / D) * H, k);
  const texture = (g, space) => { const t = new THREE.CanvasTexture(g.canvas); t.flipY = false; t.colorSpace = space; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; return t; };
  return { uPlan: { value: texture(colour, THREE.SRGBColorSpace) }, uPaint: { value: texture(mask, THREE.NoColorSpace) }, uPaintBox: { value: new THREE.Vector4(x0, x1, D, 0) } };
}
