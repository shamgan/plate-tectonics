// Landscape-evolution model on a square grid.
//
//   dh/dt = U  -  K (A-Ac)^m |grad h|  +  G Qs / A  +  D lap(h),     |grad h| <= Sc
//
//  - Depressions are filled with a priority-flood (Barnes et al. 2014) on a monotone bucket queue, O(n).
//    The order in which cells leave the queue is a topological order of the drainage graph.
//  - Water is split between all lower neighbours in proportion to slope^p (multiple flow direction), so
//    channels are not locked to the eight grid directions as they are with D8.
//  - The incision term is solved implicitly in that order (Braun & Willett 2013, extended to several
//    receivers), so it is stable for any time step.
//  - The critical slope is applied in the same sweep with the isotropic two-neighbour Eikonal update:
//    slopes above Sc fail, which gives planar mountain faces and sharp crests.
//  - Eroded rock is routed downstream and partly dropped where the flow spreads or stands still. Where Fan > 0 a river
//    drops gravel until its bed is steep enough to carry the rest; it then spills sideways, which builds alluvial fans.
#include "lem.h"
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>

#define NB (1 << 18)
#define LAKE 2e-5f        // standing water deeper than this
static const int DX[8] = {1, 1, 0, -1, -1, -1, 0, 1};
static const int DZ[8] = {0, 1, 1, 1, 0, -1, -1, -1};
static const float IDIST[8] = {1, .70710678f, 1, .70710678f, 1, .70710678f, 1, .70710678f};

Lem *lem_new(int nx, int nz, float dx, int perx) {
  Lem *L = calloc(1, sizeof *L);
  L->nx = nx; L->nz = nz; L->n = nx * nz; L->dx = dx; L->perx = perx;
  while ((1 << L->lgx) < nx) L->lgx++;
  L->m = 0.45f; L->sharp = 2; L->lakeFill = 0.5f;
  float **f[] = {&L->h, &L->U, &L->K, &L->Sc, &L->A, &L->Qs, &L->sed, &L->w, &L->Fan};
  for (int k = 0; k < 9; k++) *f[k] = calloc(L->n, sizeof(float));
  int **g[] = {&L->ord, &L->rank, &L->par, &L->next};
  for (int k = 0; k < 4; k++) *g[k] = calloc(L->n, sizeof(int));
  L->base = calloc(L->n, 1);
  L->head = malloc(NB * sizeof(int)); L->tail = malloc(NB * sizeof(int));
  return L;
}
void lem_free(Lem *L) {
  float *f[] = {L->h, L->U, L->K, L->Sc, L->A, L->Qs, L->sed, L->w, L->Fan};
  for (int k = 0; k < 9; k++) free(f[k]);
  free(L->ord); free(L->rank); free(L->par); free(L->next);
  free(L->base); free(L->head); free(L->tail); free(L);
}

void lem_flood(Lem *L) {
  const int n = L->n;
  float lo = 1e30f, hi = -1e30f;
  for (int i = 0; i < n; i++) { float v = L->h[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
  const float eps = 2e-3f * L->dx, sc = (NB - 2) / ((hi - lo) * 1.02f + 1e-9f);
  memset(L->head, 0xff, NB * sizeof(int));
  for (int i = 0; i < n; i++) L->rank[i] = -1;          // -1 untouched, -2 queued
#define PUSH(i, key) do { int _k = (key); L->next[i] = -1; \
    if (L->head[_k] < 0) L->head[_k] = i; else L->next[L->tail[_k]] = i; L->tail[_k] = i; } while (0)
  for (int i = 0; i < n; i++) if (L->base[i]) {
    L->w[i] = L->h[i]; L->par[i] = -1; L->rank[i] = -2; PUSH(i, (int)((L->h[i] - lo) * sc));
  }
  int cnt = 0;
  for (int k = 0; k < NB; k++) {
    int i;
    while ((i = L->head[k]) >= 0) {
      L->head[k] = L->next[i];
      L->rank[i] = cnt; L->ord[cnt++] = i;
      const float wi = L->w[i];
      for (int q = 0; q < 8; q++) {
        int j = nbr(L, i, DX[q], DZ[q]);
        if (j < 0 || L->rank[j] != -1) continue;
        L->rank[j] = -2; L->par[j] = i;
        float wj = wi + eps * hash01(j, 0, 5);              // a trace of random slope lets rivers wander over flats
        if (L->h[j] > wj) wj = L->h[j];
        L->w[j] = wj;
        int kj = (int)((wj - lo) * sc); if (kj < k) kj = k; if (kj > NB - 1) kj = NB - 1;
        PUSH(j, kj);
      }
    }
  }
  if (cnt != n) { fprintf(stderr, "lem_flood: %d of %d cells reached; is there a base level?\n", cnt, n); exit(1); }
}

// Receivers of cell i and their share of the flow. Returns their number.
static inline int receivers(const Lem *L, int i, int *r, float *share, float *idist) {
  const int ri = L->rank[i]; const float wi = L->w[i];
  int c = 0; float sum = 0;
  for (int q = 0; q < 8; q++) {
    int j = nbr(L, i, DX[q], DZ[q]);
    if (j < 0 || L->rank[j] >= ri) continue;
    float s = (wi - L->w[j]) * IDIST[q];
    if (s <= 0) continue;
    s /= L->dx;
    for (int e = 0; e < L->sharp; e++) s *= s;
    r[c] = j; share[c] = s; idist[c++] = IDIST[q] / L->dx; sum += s;
  }
  if (sum <= 1e-20f) { r[0] = L->par[i]; share[0] = 1; idist[0] = 1 / L->dx; return r[0] < 0 ? 0 : 1; }
  for (int k = 0; k < c; k++) share[k] /= sum;
  return c;
}

void lem_area(Lem *L) {
  const float cell = L->dx * L->dx;
  for (int i = 0; i < L->n; i++) L->A[i] = cell;
  int r[8]; float s[8], d[8];
  for (int k = L->n - 1; k >= 0; k--) {
    int i = L->ord[k];
    if (L->base[i]) continue;
    int c = receivers(L, i, r, s, d);
    for (int q = 0; q < c; q++) L->A[r[q]] += s[q] * L->A[i];
  }
}

static inline float slope_limit(const Lem *L, int i, float h, float Sc) {
  const int ri = L->rank[i]; const float st = Sc * L->dx;
  float a = 1e30f, b = 1e30f; int j;
  if ((j = nbr(L, i, 1, 0)) >= 0 && L->rank[j] < ri) a = L->h[j];
  if ((j = nbr(L, i, -1, 0)) >= 0 && L->rank[j] < ri && L->h[j] < a) a = L->h[j];
  if ((j = nbr(L, i, 0, 1)) >= 0 && L->rank[j] < ri) b = L->h[j];
  if ((j = nbr(L, i, 0, -1)) >= 0 && L->rank[j] < ri && L->h[j] < b) b = L->h[j];
  float lim, df = a - b;
  if (a > 1e29f && b > 1e29f) return h;
  if (fabsf(df) < st) lim = 0.5f * (a + b + sqrtf(2 * st * st - df * df));
  else lim = (a < b ? a : b) + st;
  return h < lim ? h : lim;
}

// Mud spreads out evenly on the bed of standing water (conservative smoothing between lake cells).
static void lake_settle(Lem *L) {
  int m = 0; int *q = L->next;
  for (int i = 0; i < L->n; i++) if (!L->base[i] && L->w[i] - L->h[i] > LAKE) q[m++] = i;
  for (int it = 0; it < 12; it++) {
    for (int a = 0; a < m; a++) {
      int i = q[a]; float s = 0;
      for (int k = 0; k < 8; k += 2) { int j = nbr(L, i, DX[k], DZ[k]); if (j >= 0 && !L->base[j] && L->w[j] - L->h[j] > LAKE) s += L->h[j] - L->h[i]; }
      L->A[i] = L->h[i] + .2f * s;
    }
    for (int a = 0; a < m; a++) { int i = q[a]; if (L->A[i] < L->w[i] - LAKE * 1.5f) L->h[i] = L->A[i]; }
  }
}

// Shifting braided channels smooth loose gravel; exchange only between gravel cells, so nothing is lost.
static void gravel_creep(Lem *L, float amount) {
  float a = amount / (L->dx * L->dx); int it = (int)ceilf(a / .2f), m = 0, *q = L->next; a /= it;
  for (int i = 0; i < L->n; i++) if (L->Fan[i] > 0 && !L->base[i]) q[m++] = i;
  for (int t = 0; t < it; t++) {
    for (int c = 0; c < m; c++) {
      int i = q[c]; float s = 0;
      for (int k = 0; k < 8; k += 2) { int j = nbr(L, i, DX[k], DZ[k]); if (j >= 0 && L->Fan[j] > 0 && !L->base[j]) s += L->h[j] - L->h[i]; }
      L->A[i] = L->h[i] + a * s;
    }
    for (int c = 0; c < m; c++) L->h[q[c]] = L->A[q[c]];
  }
}

void lem_step(Lem *L, float dt) {
  const int n = L->n; const float cell = L->dx * L->dx;
  lem_flood(L);
  lem_area(L);
  float *e = L->Qs;                                      // eroded thickness first, then flux
  int r[8]; float s[8], d[8];
  for (int k = 0; k < n; k++) {                          // from the outlets upward
    int i = L->ord[k];
    if (L->base[i]) { e[i] = 0; continue; }
    float h0 = L->h[i] + L->U[i] * dt, h = h0;
    float K = L->K[i], Sc = L->Sc[i];
    if (L->rock) L->rock(L, i, h0, &K, &Sc);
    if (L->w[i] - L->h[i] < LAKE) {                     // no incision under standing water
      int c = receivers(L, i, r, s, d);
      float Ae = L->A[i] - L->Ac, F = Ae > 0 ? K * powf(Ae, L->m) * dt : 0, num = h0, den = 1;
      for (int q = 0; q < c; q++) if (L->h[r[q]] < h0) { float g = F * s[q] * d[q]; num += g * L->h[r[q]]; den += g; }
      h = num / den;
    }
    h = slope_limit(L, i, h, Sc);
    e[i] = h0 - h; L->h[i] = h;
    L->sed[i] -= e[i]; if (L->sed[i] < 0) L->sed[i] = 0;
  }
  if (L->G > 0 || L->lakeFill > 0) for (int k = n - 1; k >= 0; k--) {   // from the divides downward
    int i = L->ord[k];
    if (L->base[i]) continue;
    float q0 = L->Qs[i]; if (q0 <= 0) { L->Qs[i] = 0; continue; }
    float dep, depth = L->w[i] - L->h[i];
    if (depth > LAKE) { dep = q0 * L->lakeFill; if (dep > depth * 0.9f) dep = depth * 0.9f; }
    else {
      int c = receivers(L, i, r, s, d); float S = 0;
      for (int q = 0; q < c; q++) { float t = (L->h[i] - L->h[r[q]]) * d[q]; if (t > S) S = t; }
      float f = L->G * cell / L->A[i], loose = 1 - S / (0.5f * L->Sc[i]);   // nothing comes to rest on a steep face
      dep = q0 * (f < 0.6f ? f : 0.6f) * (loose > 0 ? loose : 0);
      if (L->Fan[i] > 0) {                               // drop gravel until the bed is steep enough to carry it on
        float st = L->Fan[i] * powf(L->A[i] * 100.f, -0.3f), up = 1e9f;
        for (int q = 0; q < c; q++) { float t = L->h[r[q]] + st / d[q]; if (t < up) up = t; }
        up -= L->h[i]; if (up > 0.5f * q0) up = 0.5f * q0; if (up > dep) dep = up;
      }
    }
    L->h[i] += dep; L->sed[i] += dep; q0 -= dep; L->Qs[i] = q0;
    int c = receivers(L, i, r, s, d);
    for (int q = 0; q < c; q++) if (!L->base[r[q]]) L->Qs[r[q]] += s[q] * q0;
  }
  if (L->lakeFill > 0) lake_settle(L);
  if (L->D > 0) lem_diffuse(L, L->h, L->D * dt);
  if (L->Dfan > 0) gravel_creep(L, L->Dfan * dt);
  L->time += dt;
}

void lem_diffuse(Lem *L, float *f, float amount) {
  float a = amount / (L->dx * L->dx); int it = (int)ceilf(a / 0.2f); if (it < 1) it = 1; a /= it;
  float *t = L->A;                                        // scratch; recomputed by the next step
  for (int k = 0; k < it; k++) {
    for (int z = 0; z < L->nz; z++) {
      const float *c = f + (z << L->lgx), *u = f + (((z + 1) & (L->nz - 1)) << L->lgx), *v = f + (((z - 1) & (L->nz - 1)) << L->lgx);
      float *o = t + (z << L->lgx);
      for (int x = 1; x < L->nx - 1; x++) o[x] = c[x] + a * (c[x - 1] + c[x + 1] + u[x] + v[x] - 4 * c[x]);
      int e = L->nx - 1;
      float l0 = L->perx ? c[e] : c[0], r0 = L->perx ? c[0] : c[e];
      o[0] = c[0] + a * (l0 + c[1] + u[0] + v[0] - 4 * c[0]);
      o[e] = c[e] + a * (c[e - 1] + r0 + u[e] + v[e] - 4 * c[e]);
    }
    for (int i = 0; i < L->n; i++) if (!L->base[i]) f[i] = t[i];
  }
}

void lem_talus(Lem *L, float Sc) {
  lem_flood(L);
  for (int k = 0; k < L->n; k++) { int i = L->ord[k]; if (!L->base[i]) L->h[i] = slope_limit(L, i, L->h[i], Sc); }
}

// ---------------------------------------------------------------- noise
static inline uint32_t mix(uint32_t h) { h ^= h >> 16; h *= 0x7feb352dU; h ^= h >> 15; h *= 0x846ca68bU; return h ^ (h >> 16); }
float hash01(uint32_t a, uint32_t b, uint32_t seed) { return mix(a * 0x9E3779B1U ^ mix(b * 0x85EBCA77U ^ mix(seed + 0x3C6EF372U))) * (1.f / 4294967296.f); }
float gnoise(float u, float v, int fx, int fz, uint32_t seed) {
  float x = u * fx, z = v * fz; int xi = (int)floorf(x), zi = (int)floorf(z); x -= xi; z -= zi;
  float g[4];
  for (int k = 0; k < 4; k++) {
    int cx = xi + (k & 1), cz = zi + (k >> 1);
    cx = ((cx % fx) + fx) % fx; cz = ((cz % fz) + fz) % fz;
    float a = 6.2831853f * hash01(cx, cz, seed);
    g[k] = cosf(a) * (x - (k & 1)) + sinf(a) * (z - (k >> 1));
  }
  float sx = x * x * x * (x * (x * 6 - 15) + 10), sz = z * z * z * (z * (z * 6 - 15) + 10);
  return 1.41f * ((g[0] + sx * (g[1] - g[0])) * (1 - sz) + (g[2] + sx * (g[3] - g[2])) * sz);
}
float fbm(float u, float v, int fx, int fz, int oct, float gain, uint32_t seed) {
  float s = 0, a = 1;
  for (int o = 0; o < oct; o++) { s += a * gnoise(u, v, fx << o, fz << o, seed + 101 * o); a *= gain; }
  return s;
}
float ridged(float u, float v, int fx, int fz, int oct, float gain, uint32_t seed) {
  float s = 0, a = 1;
  for (int o = 0; o < oct; o++) { float g = 1 - 2 * fabsf(gnoise(u, v, fx << o, fz << o, seed + 131 * o)); s += a * g; a *= gain; }
  return s;
}
