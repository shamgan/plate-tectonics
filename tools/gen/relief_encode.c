// Lossless coder for quantised height maps. Decoder: src/engine/relief-decode.js (bit-exact twin of this file).
// Usage: relief_encode in.u16 width height c0 .. c6 out.bin
//   prediction  p = W + (sum c_k (n_k - W) + 128 >> 8),  n = N, NW, NE, WW, NN, NNE, NEE (c fitted per map by pack_relief.py)
//   residuals   zig-zag, adaptive Golomb-Rice, 24 contexts from the size of the neighbouring residuals and gradients
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define NCTX 24
static uint8_t *out; static size_t pos; static uint32_t acc; static int nb;
static void put(uint32_t v, int n) { while (n > 0) { int t = 8 - nb < n ? 8 - nb : n; acc = acc << t | ((v >> (n - t)) & ((1u << t) - 1)); nb += t; n -= t; if (nb == 8) { out[pos++] = acc; acc = 0; nb = 0; } } }
static int ctx_of(int a) { int l = 0, b = a; while (b > 1) { b >>= 1; l++; } int c = a < 2 ? a : 2 * l + ((a >> (l - 1)) & 1); return c < NCTX ? c : NCTX - 1; }
int main(int argc, char **argv) {
  if (argc != 12) { fprintf(stderr, "usage\n"); return 1; }
  int W = atoi(argv[2]), H = atoi(argv[3]), c[7]; for (int k = 0; k < 7; k++) c[k] = atoi(argv[4 + k]);
  uint16_t *q = malloc(2L * W * H); FILE *f = fopen(argv[1], "rb"); if (!f || fread(q, 2, (size_t)W * H, f) != (size_t)W * H) { perror(argv[1]); return 1; } fclose(f);
  int S = W + 4; int32_t *P = calloc((size_t)S * (H + 2), 4), *E = calloc((size_t)S * (H + 2), 4);
  out = malloc(4L * W * H + 64);
  int A[NCTX], N[NCTX]; for (int k = 0; k < NCTX; k++) { A[k] = 4 << (k / 3); N[k] = 1; }
  for (int y = 0; y < H; y++) {
    int32_t *r = P + (y + 2) * S + 2, *u = r - S, *v = u - S, *e = E + (y + 2) * S + 2, *eu = e - S;
    r[-1] = r[-2] = u[0];
    for (int x = 0; x < W; x++) {
      int w = r[x - 1];
      int p = w + ((c[0] * (u[x] - w) + c[1] * (u[x - 1] - w) + c[2] * (u[x + 1] - w) + c[3] * (r[x - 2] - w) + c[4] * (v[x] - w) + c[5] * (v[x + 1] - w) + c[6] * (u[x + 2] - w) + 128) >> 8);
      int k = 0, ct = ctx_of(2 * (e[x - 1] + eu[x]) + eu[x - 1] + eu[x + 1] + (abs(w - u[x - 1]) + abs(u[x] - u[x - 1]) + abs(u[x + 1] - u[x]) >> 3));
      while ((N[ct] << k) < A[ct]) k++;
      int d = q[y * W + x] - p; uint32_t z = d >= 0 ? 2u * d : 2u * -d - 1, h = z >> k;
      if (h < 20) { put(1, h + 1); put(z & ((1u << k) - 1), k); } else { put(0, 20); put(z, 18); }
      A[ct] += z; if (++N[ct] == 64) { N[ct] >>= 1; A[ct] >>= 1; }
      r[x] = q[y * W + x]; e[x] = abs(d);
    }
    r[W] = r[W + 1] = r[W - 1]; e[W] = e[W + 1] = e[W - 1];
  }
  put(0, 7);
  f = fopen(argv[11], "wb"); if (!f || fwrite(out, 1, pos, f) != pos) { perror(argv[11]); return 1; } fclose(f);
  return 0;
}
