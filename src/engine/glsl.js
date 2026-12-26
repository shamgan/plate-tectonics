// Shared GLSL code. Every shader of the engine is assembled from these pieces, so all of them agree on heights, light and rock.

export const HEAD = /* glsl */`
precision highp float; precision highp int; precision highp sampler2DArray; precision highp sampler3D;
#define saturate(x) clamp(x, 0.0, 1.0)
const float PI = 3.14159265;
uniform vec4 uBlock;        // xMin, xMax, D, yBottom
uniform vec3 uSun, uSunCol, uSkyCol, uGroundCol;
uniform float uTime;        // seconds, drives waves and smoke
uniform sampler2D uNoise;   // tileable: r, g = soft fractal noise, b = ridged noise, a = fine grain
vec2 blockUV(vec2 xz) { return vec2((xz.x - uBlock.x) / (uBlock.y - uBlock.x), -xz.y / uBlock.z); }
float gMax = 1e9;            // largest texture step per pixel; the ground shader sets it, because neighbouring pixels may show different slopes
vec2 lim(vec2 d) { float l = length(d); return l > gMax ? d * (gMax / l) : d; }
float hash1(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
`;

/** Surface profile and relief layers -> height. Needs the uniforms below; used by the height pass and the terrain shader. */
export const PROFILE = /* glsl */`
uniform highp sampler2D uProfile;   // 512 x 3 RGBA32F, see frame.profile
uniform vec4 uStrike;               // amplitude and phases of the meandering coast line
uniform float uCurve;               // bends the whole boundary into an arc, see src/kin/strike.js
const int PN = 512;
struct Prof { float H, mx, uz, plate; vec4 w, s; };
vec4 P(int r, int i) { return texelFetch(uProfile, ivec2(clamp(i, 0, PN - 1), r), 0); }
float bow(float z) {
  return uCurve * 4.0 * (z / uBlock.z) * (1.0 + z / uBlock.z) + uStrike.x * ((sin(z * 1.9 + uStrike.y) - sin(uStrike.y)) + 0.45 * (sin(z * 4.3 + uStrike.z) - sin(uStrike.z)) + 0.2 * (sin(z * 9.7 + uStrike.w) - sin(uStrike.w)));
}
float profileX(vec2 xz) {
  float win = smoothstep(0.0, 1.4, xz.x - uBlock.x) * (1.0 - smoothstep(-1.4, 0.0, xz.x - uBlock.y));
  return xz.x - bow(xz.y) * win;
}
Prof profileAt(float x) {
  float f = clamp((x - uBlock.x) / (uBlock.y - uBlock.x), 0.0, 1.0) * float(PN - 1);
  int i = min(int(f), PN - 2); float k = f - float(i);
  vec4 a = P(0, i), b = P(0, i + 1);
  Prof p; p.plate = floor(a.w);
  if (floor(b.w) != p.plate) {                       // a plate boundary lies between the two columns: never mix rock of two plates
    if (k < fract(a.w)) { vec4 c = P(0, i - 1); p.H = a.x + (a.x - c.x) * k; p.mx = a.y + (a.y - c.y) * k; p.uz = a.z; p.w = P(1, i); p.s = P(2, i); }
    else { vec4 c = P(0, i + 2); float q = 1.0 - k; p.H = b.x - (c.x - b.x) * q; p.mx = b.y - (c.y - b.y) * q; p.uz = b.z; p.w = P(1, i + 1); p.s = P(2, i + 1); p.plate = floor(b.w); }
    return p;
  }
  vec3 m = mix(a.xyz, b.xyz, k);
  p.H = m.x; p.mx = m.y; p.uz = m.z; p.w = mix(P(1, i), P(1, i + 1), k); p.s = mix(P(2, i), P(2, i + 1), k);
  return p;
}
`;

/** Reading the finished height map. meshHeight() is the height of the terrain MESH, so cut edges fit without gaps. */
export const HEIGHT = /* glsl */`
uniform sampler2D uHeight, uAux, uLight;
uniform vec2 uMesh;         // number of terrain grid cells in x and z
float heightAt(vec2 xz) { return textureLod(uHeight, blockUV(xz), 0.0).x; }
float meshHeightFront(float x) {
  float f = blockUV(vec2(x, 0.0)).x * uMesh.x, i = floor(f);
  float a = textureLod(uHeight, vec2(i / uMesh.x, 0.0), 0.0).x, b = textureLod(uHeight, vec2((i + 1.0) / uMesh.x, 0.0), 0.0).x;
  return mix(a, b, f - i);
}
float meshHeightSide(float u, float z) {
  float f = -z / uBlock.z * uMesh.y, i = floor(f);
  float a = textureLod(uHeight, vec2(u, i / uMesh.y), 0.0).x, b = textureLod(uHeight, vec2(u, (i + 1.0) / uMesh.y), 0.0).x;
  return mix(a, b, f - i);
}
`;

export const NOISE = /* glsl */`
vec4 nz(vec2 p) { return textureGrad(uNoise, p, lim(dFdx(p)), lim(dFdy(p))); }
float n1(vec2 p) { return nz(p).r; }
/** Two rotated scales: no visible repetition. */
float fbm2(vec2 p) { return nz(p).r * 0.62 + nz(mat2(0.8, 0.6, -0.6, 0.8) * p * 2.63 + 0.37).g * 0.38; }
`;

/** Photographic rock and ground: texture arrays with sampling that hides the repetition. */
export const PHOTO = /* glsl */`
uniform sampler2DArray uAlb, uNrm;  // albedo; normal xy + height in b + roughness in a
struct Photo { vec3 c; vec3 n; float h; };
/** Blends two shifted copies of the photo, the choice drifts with soft noise. keepRows = 1 keeps horizontal bedding continuous. */
Photo photo(float layer, vec2 uv, float keepRows) {
  vec2 dx = lim(dFdx(uv)), dy = lim(dFdy(uv));
  float k = textureGrad(uNoise, uv * 0.173, dx * 0.173, dy * 0.173).r * 8.0;
  float i = floor(k), f = fract(k), odd = mod(i, 2.0);
  vec2 o1 = vec2(hash1(vec2(i, 3.7)), hash1(vec2(i, 9.1)) * (1.0 - keepRows)), o2 = vec2(hash1(vec2(i + 1.0, 3.7)), hash1(vec2(i + 1.0, 9.1)) * (1.0 - keepRows));
  vec2 m1 = vec2(1.0 - 2.0 * odd, 1.0), m2 = vec2(2.0 * odd - 1.0, 1.0);      // every second copy is mirrored
  vec4 a = textureGrad(uAlb, vec3(uv * m1 + o1, layer), dx * m1, dy * m1), b = textureGrad(uAlb, vec3(uv * m2 + o2, layer), dx * m2, dy * m2);
  vec4 na = textureGrad(uNrm, vec3(uv * m1 + o1, layer), dx * m1, dy * m1), nb = textureGrad(uNrm, vec3(uv * m2 + o2, layer), dx * m2, dy * m2);
  float w = smoothstep(0.25, 0.75, f + 0.6 * (nb.b - na.b));
  Photo p; p.c = mix(a.rgb, b.rgb, w);
  p.n = vec3(mix((na.xy * 2.0 - 1.0) * m1, (nb.xy * 2.0 - 1.0) * m2, w), 0.0); p.n.z = sqrt(max(1.0 - dot(p.n.xy, p.n.xy), 0.05)); p.h = mix(na.b, nb.b, w);
  return p;
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
/** Keeps the photo's detail and moves its mean colour to a chosen rock colour. */
vec3 tint(vec3 photoCol, vec3 mean, vec3 target, float keep) { return mix(target * (photoCol / mean), photoCol, keep); }
`;

export const LIGHTING = /* glsl */`
vec3 sky(vec3 d) {
  float h = saturate(d.y);
  vec3 c = mix(vec3(0.83, 0.88, 0.93), vec3(0.20, 0.42, 0.78), pow(h, 0.52));
  return c * 1.05 + uSunCol * 0.10 * pow(saturate(dot(d, uSun)), 12.0);
}
vec3 lightFrom(vec3 dir, vec3 n, float sunVis, float ao) {
  float nl = saturate(dot(n, dir));
  float up = 0.5 + 0.5 * n.y;
  return uSunCol * nl * sunVis + (uSkyCol * up + uGroundCol * (1.0 - up)) * ao;
}
vec3 diffuseLight(vec3 n, float sunVis, float ao) { return lightFrom(uSun, n, sunVis, ao); }
`;

export const HAZE = /* glsl */`
uniform vec4 uHaze;         // near distance, density, strength, valley mist
vec3 haze(vec3 c, float dist, float y) {
  float a = 1.0 - exp(-max(dist - uHaze.x, 0.0) * uHaze.y);
  a += uHaze.w * exp(-max(y, 0.0) * 9.0) * smoothstep(0.0, 6.0, dist - uHaze.x);
  return mix(c, vec3(0.60, 0.71, 0.84), saturate(a) * uHaze.z);
}
`;

export const VERT_WORLD = /* glsl */`
precision highp float;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
in vec3 position; out vec3 vW;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }
`;

export const VERT_SCREEN = /* glsl */`
precision highp float;
in vec3 position; out vec2 vUV;
void main() { vUV = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
