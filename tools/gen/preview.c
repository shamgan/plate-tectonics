// Oblique view of a relief map (CPU height-field ray march) to judge a map the way the engine will show it.
// Usage: preview in.h.f32 nx nz heightScale periodicX style out.ppm [W H camX camY camZ tgtX tgtY tgtZ fov sunAz sunEl]
// heights are multiplied by heightScale (world units); map is 7 x 3.5 units; style: 0 alpine, 1 desert, 2 sea floor, 3 hills
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static int nx, nz, per; static float *h; static float hs, hmax;
static float at(int x, int z) { z = ((z % nz) + nz) % nz; if (per) x = ((x % nx) + nx) % nx; else x = x < 0 ? 0 : x >= nx ? nx - 1 : x; return h[z * nx + x]; }
static float H(float X, float Z) {
  float fx = X / 7 * nx - .5f, fz = Z / 3.5f * nz - .5f; int x = floorf(fx), z = floorf(fz); fx -= x; fz -= z;
  return hs * ((at(x, z) * (1 - fx) + at(x + 1, z) * fx) * (1 - fz) + (at(x, z + 1) * (1 - fx) + at(x + 1, z + 1) * fx) * fz);
}
static float ss(float a, float b, float v) { v = (v - a) / (b - a); v = v < 0 ? 0 : v > 1 ? 1 : v; return v * v * (3 - 2 * v); }
int main(int c, char **a) {
  if (c < 8) return 1;
  nx = atoi(a[2]); nz = atoi(a[3]); hs = atof(a[4]); per = atoi(a[5]); int style = atoi(a[6]);
  float p[13] = {1400, 700, 3.5f, 2.6f, 5.6f, 3.5f, 0.0f, 1.7f, 40, 300, 32}; for (int k = 8; k < c && k < 21; k++) p[k - 8] = atof(a[k]);
  h = malloc(4L * nx * nz); FILE *f = fopen(a[1], "rb"); if (!f || fread(h, 4, (size_t)nx * nz, f) != (size_t)nx * nz) { perror(a[1]); return 1; } fclose(f);
  for (int i = 0; i < nx * nz; i++) if (h[i] * hs > hmax) hmax = h[i] * hs;
  int W = p[0], Hh = p[1]; unsigned char *o = malloc(3L * W * Hh);
  float fw[3] = {p[5] - p[2], p[6] - p[3], p[7] - p[4]}, l = sqrtf(fw[0] * fw[0] + fw[1] * fw[1] + fw[2] * fw[2]); for (int k = 0; k < 3; k++) fw[k] /= l;
  float rt[3] = {-fw[2], 0, fw[0]}; l = hypotf(rt[0], rt[2]); rt[0] /= l; rt[2] /= l;
  float up[3] = {-rt[2] * fw[1], rt[2] * fw[0] - rt[0] * fw[2], rt[0] * fw[1]};
  float az = p[9] * .0174533f, el = p[10] * .0174533f, sun[3] = {sinf(az) * cosf(el), sinf(el), -cosf(az) * cosf(el)}, tf = tanf(p[8] * .00872665f), e = 3.5f / nz;
  for (int j = 0; j < Hh; j++) for (int i = 0; i < W; i++) {
    float col[3] = {0, 0, 0};
    for (int s = 0; s < 2; s++) {
      float sx = (2 * (i + .25f + .5f * s) / W - 1) * tf * W / Hh, sy = (1 - 2 * (j + .25f + .5f * s) / Hh) * tf, d[3];
      for (int k = 0; k < 3; k++) d[k] = fw[k] + rt[k] * sx + up[k] * sy;
      l = 1 / sqrtf(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]); for (int k = 0; k < 3; k++) d[k] *= l;
      float sky[3] = {.62f, .72f, .84f}, r[3] = {sky[0], sky[1], sky[2]};
      float t = d[1] < 0 ? (hmax * 1.01f - p[3]) / d[1] : -1; if (t < 0 && p[3] < hmax) t = 0;
      if (t >= 0) {
        float tp = t, st; int hit = 0;
        for (int n = 0; n < 900 && t < 14; n++) {
          float y = p[3] + d[1] * t, g = y - H(p[2] + d[0] * t, p[4] + d[2] * t);
          if (g < 0) { hit = 1; break; }
          tp = t; st = g * .35f; if (st < e * .7f) st = e * .7f; t += st;
        }
        if (hit) {
          for (int n = 0; n < 6; n++) { float m = .5f * (t + tp); if (p[3] + d[1] * m < H(p[2] + d[0] * m, p[4] + d[2] * m)) t = m; else tp = m; }
          float X = p[2] + d[0] * t, Z = p[4] + d[2] * t, y = H(X, Z), q = e > t * .0008f ? e : t * .0008f;
          float gx = (H(X + q, Z) - H(X - q, Z)) / (2 * q), gz = (H(X, Z + q) - H(X, Z - q)) / (2 * q), in = 1 / sqrtf(1 + gx * gx + gz * gz);
          float N[3] = {-gx * in, in, -gz * in}, dl = N[0] * sun[0] + N[1] * sun[1] + N[2] * sun[2]; if (dl < 0) dl = 0;
          float sh = 1; for (float k = e * 1.5f; k < 2.5f && sh > 0; k *= 1.13f) { float g = y + sun[1] * k - H(X + sun[0] * k, Z + sun[2] * k); float v = .5f + g / (k * .02f + e); if (v < sh) sh = v < 0 ? 0 : v; }
          float ao = 0; for (int m = 0; m < 8; m++) { float mh = 0; for (float k = e * 2; k < .4f; k *= 1.8f) { float s2 = (H(X + cosf(m * .785f) * k, Z + sinf(m * .785f) * k) - y) / k; if (s2 > mh) mh = s2; } ao += 1 - mh / sqrtf(1 + mh * mh); } ao /= 8;
          float steep = 1 - in, rel = y / hmax, C[3];
          float rock[3] = {.33f, .30f, .27f}, low[3] = {.17f, .20f, .10f}, snow[3] = {.90f, .92f, .95f}, soil[3] = {.34f, .29f, .21f};
          if (style == 1) { float a1[3] = {.52f, .36f, .24f}, b1[3] = {.62f, .50f, .36f}; memcpy(rock, a1, 12); memcpy(low, b1, 12); memcpy(soil, b1, 12); }
          if (style == 2) { float a1[3] = {.16f, .15f, .15f}, b1[3] = {.36f, .33f, .29f}; memcpy(rock, a1, 12); memcpy(low, b1, 12); memcpy(soil, b1, 12); }
          float veg = (1 - ss(.30f, .55f, rel)) , rk = ss(.12f, .30f, steep), sn = (style == 0) * ss(.52f, .66f, rel + .25f * (.35f - steep)) * (1 - ss(.36f, .5f, steep));
          for (int k = 0; k < 3; k++) { C[k] = soil[k] + (low[k] - soil[k]) * veg; C[k] += (rock[k] - C[k]) * rk; C[k] += (snow[k] - C[k]) * sn; }
          float hz = 1 - expf(-t * .012f);
          for (int k = 0; k < 3; k++) { float sunc[3] = {2.0f, 1.8f, 1.55f}, amb[3] = {.26f, .32f, .44f}; r[k] = C[k] * (sunc[k] * dl * sh + amb[k] * ao * (.6f + .4f * N[1])); r[k] += (sky[k] - r[k]) * hz; }
        }
      }
      for (int k = 0; k < 3; k++) col[k] += .5f * r[k];
    }
    for (int k = 0; k < 3; k++) { float v = col[k]; v = v * (2.51f * v + .03f) / (v * (2.43f * v + .59f) + .14f); v = v < 0 ? 0 : v > 1 ? 1 : v; o[3 * (j * W + i) + k] = 255 * powf(v, 1 / 2.2f); }
  }
  f = fopen(a[7], "wb"); fprintf(f, "P6\n%d %d\n255\n", W, Hh); fwrite(o, 3, (size_t)W * Hh, f); fclose(f); return 0;
}
