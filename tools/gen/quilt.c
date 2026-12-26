// Image quilting (Efros & Freeman 2001) on a torus: rebuilds a seamless N x N tile from patches of a photograph, cut along
// minimum-error seams, so the photo's own repetition disappears but every pixel is still a photographed pixel.
// Usage: quilt src.raw H W C srcPeriodic N patch overlap candidates seed rowLock out.idx
//   src.raw  uint8, C channels; the last channel is a validity mask (0 = never use this pixel)
//   rowLock  >= 0: a patch may only come from source rows within +-rowLock of its own (scaled) row, keeps beds level; -1 = free
//   out.idx  int32 N x N: source pixel index (row * W + column) of every output pixel
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static uint32_t s_; static uint32_t rnd(void) { s_ ^= s_ << 13; s_ ^= s_ >> 17; s_ ^= s_ << 5; return s_; }
static int H, W, C, N, P, O; static uint8_t *src; static int32_t *idx;
static inline float diff(int a, int b) { const uint8_t *p = src + (long)a * C, *q = src + (long)b * C; float s = 0; for (int c = 0; c < C - 1; c++) { float d = p[c] - q[c]; s += d * d; } return s; }
// minimum-cost path through e[len][O]; cut[i] = column
static void seam(float *e, int len, int *cut) {
  for (int i = 1; i < len; i++) for (int j = 0; j < O; j++) {
    float m = e[(i - 1) * O + j]; if (j && e[(i - 1) * O + j - 1] < m) m = e[(i - 1) * O + j - 1]; if (j < O - 1 && e[(i - 1) * O + j + 1] < m) m = e[(i - 1) * O + j + 1];
    e[i * O + j] += m;
  }
  int b = 0; for (int j = 1; j < O; j++) if (e[(len - 1) * O + j] < e[(len - 1) * O + b]) b = j;
  cut[len - 1] = b;
  for (int i = len - 2; i >= 0; i--) { int j = cut[i + 1], k = j; if (j && e[i * O + j - 1] < e[i * O + k]) k = j - 1; if (j < O - 1 && e[i * O + j + 1] < e[i * O + k]) k = j + 1; cut[i] = k; }
}
int main(int argc, char **a) {
  if (argc != 13) { fprintf(stderr, "usage\n"); return 1; }
  H = atoi(a[2]); W = atoi(a[3]); C = atoi(a[4]); int tor = atoi(a[5]); N = atoi(a[6]); P = atoi(a[7]); O = atoi(a[8]); int K = atoi(a[9]); s_ = 2654435761u * (atoi(a[10]) + 1); int lock = atoi(a[11]);
  src = malloc((long)H * W * C); FILE *f = fopen(a[1], "rb"); if (!f || fread(src, 1, (long)H * W * C, f) != (size_t)H * W * C) { perror(a[1]); return 1; } fclose(f);
  idx = malloc(4L * N * N); memset(idx, 0xff, 4L * N * N);
  int S = P - O, G = N / S; if (G * S != N) { fprintf(stderr, "N must be a multiple of patch - overlap\n"); return 1; }
  float *e = malloc(sizeof(float) * P * O); int *cl = malloc(4 * P), *cr = malloc(4 * P), *ct = malloc(4 * P), *cb = malloc(4 * P);
#define SRC(sy, sx, y, x) (((sy) + (y)) % H * W + ((sx) + (x)) % W)
#define DST(y, x) (((gy * S + (y)) & (N - 1)) * N + ((gx * S + (x)) & (N - 1)))
  for (int gy = 0; gy < G; gy++) for (int gx = 0; gx < G; gx++) {
    float best = 1e30f; int by = 0, bx = 0;
    for (int k = 0; k < K; k++) {
      int sy, sx = tor ? rnd() % W : rnd() % (W - P);
      if (lock >= 0) { sy = (int)((long)gy * S * H / N) + (int)(rnd() % (2 * lock + 1)) - lock; sy = tor ? ((sy % H) + H) % H : sy < 0 ? 0 : sy > H - P ? H - P : sy; } else sy = tor ? rnd() % H : rnd() % (H - P);
      float c = 0; int bad = 0;
      for (int y = 0; y < P && c < best && !bad; y += 3) for (int x = (y / 3) % 3; x < P; x += 3) {
        int q = SRC(sy, sx, y, x); if (!src[(long)q * C + C - 1]) { bad = 1; break; }
        int d = idx[DST(y, x)]; if (d >= 0) c += diff(d, q);
      }
      if (!bad && c < best) { best = c; by = sy; bx = sx; }
    }
    int L = gx > 0, R = gx == G - 1, T = gy > 0, B = gy == G - 1;
#define EDGE(cond, ys, xs, out) if (cond) { for (int i = 0; i < P; i++) for (int j = 0; j < O; j++) { int y = ys, x = xs, d = idx[DST(y, x)]; e[i * O + j] = d >= 0 ? diff(d, SRC(by, bx, y, x)) : 0; } seam(e, P, out); }
    EDGE(L, i, j, cl) EDGE(R, i, P - O + j, cr) EDGE(T, j, i, ct) EDGE(B, P - O + j, i, cb)
    for (int y = 0; y < P; y++) for (int x = 0; x < P; x++) {
      int32_t *d = &idx[DST(y, x)]; int in = 1;
      if (L && x < cl[y]) in = 0; if (R && x > P - O + cr[y]) in = 0; if (T && y < ct[x]) in = 0; if (B && y > P - O + cb[x]) in = 0;
      if (in || *d < 0) *d = SRC(by, bx, y, x);
    }
  }
  f = fopen(a[12], "wb"); fwrite(idx, 4, (long)N * N, f); fclose(f); return 0;
}
