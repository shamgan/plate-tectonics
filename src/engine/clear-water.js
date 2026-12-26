// Clear sea for scenes whose lesson lies on the sea floor (scene.sea). A block of water as in a museum model: nearly invisible at the open front,
// bluer toward the back and the sides, with a fine line where the surface meets the cut. The passes and the faces are those of water.js.
//   scene.sea = { front, back, from, to }: strength of the colour at the front (z >= from) and at the back (z <= to), 1 = open ocean
import { HEIGHT, HAZE, LIGHTING, NOISE } from './glsl.js';

export const CLEAR_FRAG = HEIGHT + NOISE + LIGHTING + HAZE + /* glsl */`
uniform vec3 cameraPosition; uniform vec4 uSea; uniform sampler2D uWhere; uniform float uWater; uniform int uSteps, uFace; // uFace: 0 top, 1 front, 2 left side, 3 right side
in vec3 vW; out vec4 outColor;
const vec3 ABSORB = vec3(2.9, 1.40, 0.95), SCATTER = vec3(0.006, 0.050, 0.092);        // less red is lost than in the open sea, so that yellow and red rocks keep their colour
bool noGround(ivec2 o) { vec4 w = texelFetch(uWhere, ivec2(gl_FragCoord.xy) + o, 0); return w.x < 0.0 || dot(w, w) == 0.0; }
float wave(vec2 q) { float t = uTime; return texture(uNoise, q * 0.55 + vec2(t * 0.006, t * 0.003)).r + texture(uNoise, q.yx * 1.45 - vec2(t * 0.009, -t * 0.007)).g * 0.45 + texture(uNoise, q * 4.1 + vec2(-t * 0.02, t * 0.016)).b * 0.10; }
void main() {
  vec3 V = normalize(vW - cameraPosition), N = vec3(0.0, 1.0, 0.0); float dist = distance(vW, cameraPosition), cover = 1.0, open = 1.0 - smoothstep(uSea.z, uSea.w, vW.z);
  if (uFace == 0) {
    if (heightAt(vW.xz) > uWater + 0.002) discard;
    vec2 e = vec2(0.004, 0.0); float h = wave(vW.xz), k = 6.0 / (1.0 + dist * 0.05);
    N = normalize(mix(N, normalize(vec3((h - wave(vW.xz + e.xy)) * k, 1.0, (h - wave(vW.xz + e.yx)) * k)), smoothstep(0.02, 0.22, -V.y)));
  } else {
    float bed = uFace == 1 ? meshHeightFront(vW.x) : meshHeightSide(uFace == 2 ? 0.0 : 1.0, vW.z), px = max(fwidth(vW.y), 1e-5);
    if (vW.y < bed - px) discard; cover = saturate((vW.y - bed) / px + 0.5);
    N = uFace == 1 ? vec3(0.0, 0.0, 1.0) : vec3(uFace == 2 ? -1.0 : 1.0, 0.0, 0.0);
  }
  // the ray ends exactly at the ground this pixel shows (the terrain has noted it in uWhere), or at the far wall of the water. Half covered pixels count as wall
  bool wall = noGround(ivec2(0)) || noGround(ivec2(0, 1)) || (uFace == 0 && (noGround(ivec2(1, 0)) || noGround(ivec2(-1, 0)) || noGround(ivec2(0, -1))));
  vec3 far = max((vec3(uBlock.x, 0.0, -uBlock.z) - vW) / (V + 1e-6), (vec3(uBlock.y, 0.0, 0.0) - vW) / (V + 1e-6)); float reach = min(far.x, far.z);
  if (!wall) { vec4 w = texelFetch(uWhere, ivec2(gl_FragCoord.xy), 0); vec2 g = w.xy + w.zw / 512.0, xz = vec2(mix(uBlock.x, uBlock.y, g.x), -g.y * uBlock.z); reach = min(reach, distance(vec3(xz.x, heightAt(xz), xz.y), vW)); }
  float stepLen = reach / float(uSteps), jit = hash1(gl_FragCoord.xy); vec3 light = vec3(0.0), T = vec3(1.0);
  for (int i = 0; i < uSteps; i++) {
    vec3 q = vW + V * stepLen * (float(i) + 0.4 + 0.6 * jit); float depth = uWater - q.y;
    vec3 dT = exp(-ABSORB * stepLen * mix(uSea.x, uSea.y, smoothstep(uSea.z, uSea.w, q.z)));
    float shaft = uFace == 0 ? 1.0 : 0.62 + 0.9 * pow(texture(uNoise, vec2((q.x - uSun.x / uSun.y * q.y) * 0.42 + uTime * 0.0012, (q.z - uSun.z / uSun.y * q.y) * 0.42)).r, 2.0);
    light += T * (1.0 - dT) * SCATTER / ABSORB * (uSunCol * 1.5 * shaft * exp(-depth * vec3(4.4, 1.35, 0.95)) + uSkyCol * exp(-depth * vec3(3.0, 1.1, 0.7)));
    T *= dT;
  }
  float inside = smoothstep(-0.25, -2.6, vW.z + V.z * reach);                 // the walls of the water are there at the back and dissolve toward the front
  float mirror = uFace == 0 ? min(0.02 + 0.98 * pow(1.0 - saturate(dot(-V, N)), 5.0), 0.42) * (1.0 - 0.88 * open) : 0.0;
  #ifdef ABSORB_PASS
    if (wall) T *= mix(vec3(1.0), vec3(0.15, 0.24, 0.27), inside);
    outColor = vec4(mix(vec3(1.0), T, cover) * (1.0 - mirror), 1.0);
  #else
    float sun = textureLod(uLight, blockUV(vW.xz), 1.0).b; vec3 c = light * mix(0.45, 1.0, sun);
    if (wall) c += T * inside * vec3(0.070, 0.165, 0.205) * (0.55 + 0.45 * sun) * exp(-max(uWater - vW.y - V.y * reach, 0.0) * vec3(2.6, 1.1, 0.8));
    if (uFace == 0) {
      vec3 r = reflect(V, N); r.y = abs(r.y) + 0.12; r = normalize(r); float gl = saturate(dot(r, uSun));
      c = c * (1.0 - mirror) + sky(r) * mirror * vec3(0.72, 0.84, 0.95) + uSunCol * (pow(gl, 220.0) * 1.6 + pow(gl, 26.0) * 0.045) * sun * (1.0 - 0.8 * open);
      float caps = smoothstep(0.80, 0.93, texture(uNoise, vW.xz * 6.0 + uTime * 0.01).b) * smoothstep(0.62, 0.8, n1(vW.xz * 0.7)) * 0.22 * (1.0 - open);
      // glitter: single small flashes, gathered in loose patches where the wind ruffles the water; the patches drift
      vec2 cell = vW.xz * vec2(15.0, 21.0) + 0.6 * vec2(n1(vW.xz * 1.9), n1(vW.zx * 2.3)), id = floor(cell), at = vec2(hash1(id), hash1(id + 5.3)); float when = hash1(id + 9.1);
      float patchy = smoothstep(0.52, 0.72, n1(vW.xz * 0.31 + uTime * 0.004)) * smoothstep(0.35, 0.65, n1(vW.xz * 1.7 - uTime * 0.007));
      float flash = pow(max(sin(6.283 * (when + uTime * (0.05 + 0.10 * at.x))), 0.0), 10.0) * smoothstep(0.30, 0.05, length((fract(cell) - 0.25 - 0.5 * at) * vec2(0.55, 2.6)));
      c += vec3(0.85, 0.95, 1.0) * flash * patchy * step(0.60, at.y) * mix(0.15, 0.55, 1.0 - open);
      c = mix(c, vec3(0.82, 0.87, 0.90) * (uSunCol * uSun.y * sun + uSkyCol), caps);
    } else {
      float along = vW.x + vW.z, swell = texture(uNoise, vec2(along * 0.55 + uTime * 0.008, 0.37)).r;
      float edge = exp(-abs(uWater - 0.010 * swell - vW.y) / (1.1 * max(fwidth(vW.y), 0.0015))) * (0.15 + 0.85 * smoothstep(0.30, 0.75, texture(uNoise, vec2(along * 0.23 - uTime * 0.003, 0.71)).g)) * (0.6 + 0.8 * texture(uNoise, vec2(along * 1.9 - uTime * 0.011, 0.13)).r);       // the surface where it meets the cut: a faint line that swells and fades with the waves
      c = (c + vec3(0.35, 0.50, 0.55) * edge * 0.06 * uSunCol.r + sky(reflect(V, N)) * 0.025) * cover;
    }
    outColor = vec4(mix(haze(c, dist, 0.6), c, open * cover), 0.0);
  #endif
}`;
