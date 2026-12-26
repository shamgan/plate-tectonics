// Relief recipes. Usage: relief <name> <out-prefix> [levels]
// Writes <prefix>.h.f32 .a.f32 .s.f32 (height, drainage area, sediment thickness), 2048x1024 float32, 7 x 3.5 units.
#include "lem.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define LX 7.0f
#define LZ 3.5f
#define PI 3.14159265f
static float clampf(float v, float a, float b) { return v < a ? a : v > b ? b : v; }
static float sstep(float a, float b, float v) { v = clampf((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); }
static float mixf(float a, float b, float t) { return a + (b - a) * t; }

typedef struct {
  const char *name;
  int perx;
  void (*forcing)(Lem *L);        // sets U, K, Sc, base and the physics numbers for this grid
  void (*init)(Lem *L);           // first surface, coarse grid only
  void (*hook)(Lem *L, float left);   // before every step; left = model time until today
  int steps[3]; float dt[3];
  void (*finish)(Lem *L);
  float view;                     // expected display exaggeration on top of the model height, for the sky-view map
} Recipe;

#define FOR_CELLS(L) for (int z = 0; z < L->nz; z++) for (int x = 0; x < L->nx; x++)
#define CELL(L) const int i = z * L->nx + x; const float u = (x + .5f) / L->nx, v = (z + .5f) / L->nz, X = u * LX, Z = v * LZ; (void)X; (void)Z; (void)u; (void)v; (void)i

// distance along the periodic strike direction
static float pz(float d) { d = fmodf(d + 1.5f * LZ, LZ); if (d < 0) d += LZ; return d - 0.5f * LZ; }
static float px(float d) { d = fmodf(d + 1.5f * LX, LX); if (d < 0) d += LX; return d - 0.5f * LX; }

// ------------------------------------------------------------------ range
// Asymmetric orogen: main crest near the middle, lower fold belts on both flanks, piedmont with fans to the map edge.
static float range_axis(float v) { return 3.45f + 0.55f * gnoise(0.3f, v, 1, 2, 11) + 0.40f * gnoise(0.7f, v, 1, 5, 12); }
static void range_forcing(Lem *L) {
  L->G = 0.9f; L->D = 0.00025f; L->lakeFill = 0.5f; L->m = 0.45f; L->Ac = 1.0e-4f; L->Dfan = .0003f;
  FOR_CELLS(L) {
    CELL(L);
    float wob = 0.16f * fbm(u, v, 6, 3, 3, .5f, 21);
    float d = X - range_axis(v) + wob;
    float s = d < 0 ? -d / 1.28f : d / 1.75f;               // steeper on the left (trench side)
    float core = expf(-powf(s * 1.18f, 3.2f));
    float along = 0.75f + 0.45f * gnoise(0.1f, v, 1, 3, 31) + 0.95f * fbm(u + 0.03f * gnoise(u, v, 3, 4, 33), v, 11, 4, 3, .55f, 32);
    float belt = expf(-powf((s - 0.99f + 0.10f * gnoise(u, v, 2, 4, 41)) / 0.10f, 2)) * sstep(-.25f, .35f, gnoise(d < 0 ? .2f : .8f, v, 1, 4, 42))
               + 0.7f * expf(-powf((s - 1.24f + 0.08f * gnoise(u, v, 2, 5, 43)) / 0.07f, 2)) * sstep(-.1f, .4f, gnoise(d < 0 ? .4f : .6f, v, 1, 5, 44));
    L->U[i] = core * clampf(along, .15f, 1.8f) + 0.22f * belt;
    // rock belts parallel to strike and random plutons: hard rock stands out
    float rock = 0.80f * gnoise(u + 0.025f * gnoise(u, v, 4, 5, 51), v, 22, 2, 52) + 0.55f * fbm(u, v, 8, 5, 3, .6f, 53);
    float joint = fbm(u, v, 56, 28, 3, .7f, 54);             // small-scale strength: ribs and couloirs on the faces
    L->K[i] = 20.f * expf(0.8f * rock + 0.35f * joint) * mixf(1.f, .75f, sstep(.95f, 1.2f, s));
    L->Sc[i] = clampf(1.20f - 0.35f * rock - 0.45f * joint, .55f, 2.0f) * mixf(1.f, .7f, sstep(.8f, 1.1f, s));
    L->Fan[i] = L->U[i] < .03f ? .13f : 0; if (L->Fan[i] > 0) L->K[i] *= .5f;
    L->base[i] = (x == 0 || x == L->nx - 1);
  }
}
static void range_init(Lem *L) {
  FOR_CELLS(L) { CELL(L); L->h[i] = L->base[i] ? 0 : 0.05f * sstep(0, 1.5f, X) * sstep(0, 1.5f, LX - X) * (1.8f + fbm(u, v, 10, 5, 6, .75f, 61)); }
}

// ------------------------------------------------------------------ arc
// Eight edifices along strike. Old ones are built first and are deeply dissected; young ones are built late on top
// of the eroded ground. {z, x offset, foot radius, summit height, crater radius, crater depth, kind, build time 0..1}
enum { CONE, CALDERA, BREACHED, STUMP, DOME, SHIELD };
typedef struct { float z, dx, R, H, rc, dc; int kind; float age; } Volcano;
static const Volcano VOLC[] = {      // age = model time between the last eruption and today; sorted old to young
  {0.86f, -0.24f, 0.56f, 0.27f, 0.000f, 0.000f, STUMP,    .300f},   // old, gutted
  {3.04f, -0.28f, 0.62f, 0.28f, 0.000f, 0.000f, STUMP,    .180f},
  {2.16f,  0.28f, 0.46f, 0.18f, 0.035f, 0.022f, CONE,     .080f},
  {1.67f, -0.05f, 1.04f, 0.46f, 0.245f, 0.110f, CALDERA,  .055f},   // wide caldera with a young cone inside
  {2.42f, -0.14f, 0.72f, 0.36f, 0.030f, 0.020f, CONE,     .046f},   // twin summits with the next one
  {1.08f,  0.18f, 0.66f, 0.36f, 0.095f, 0.130f, BREACHED, .034f},   // horseshoe crater open to the lower left
  {0.34f,  0.10f, 0.88f, 0.44f, 0.044f, 0.036f, CONE,     .032f},   // the large young stratovolcano
  {3.20f,  0.26f, 0.30f, 0.11f, 0.030f, 0.014f, DOME,     .016f},
  {2.68f,  0.10f, 0.56f, 0.30f, 0.046f, 0.036f, CONE,     .022f},
};
// flank vents and cinder cones: {z, x offset, radius, height}, all young
static const float VENT[][4] = {
  {0.12f, 0.34f, .075f, .050f}, {0.55f, -.22f, .060f, .042f}, {0.23f, -.30f, .085f, .055f}, {0.05f, 0.02f, .055f, .035f}, {0.62f, 0.30f, .050f, .030f},
  {1.42f, 0.50f, .080f, .055f}, {1.98f, -.42f, .070f, .046f}, {1.80f, 0.52f, .055f, .036f}, {1.35f, -.52f, .060f, .040f},
  {2.28f, -.50f, .065f, .045f}, {2.75f, 0.30f, .070f, .048f}, {2.86f, 0.12f, .055f, .036f}, {2.05f, 0.52f, .060f, .035f}, {3.35f, 0.48f, .060f, .036f},
};
#define NVOLC (int)(sizeof VOLC / sizeof *VOLC)
#define NVENT (int)(sizeof VENT / sizeof *VENT)
static float arc_axis(float z) { return 3.5f + 0.16f * sinf(2 * PI * z / LZ + .6f); }
// raise the ground to the profile of volcano q; ground = surface before the eruption
static void build_volcano(Lem *L, int q) {
  const Volcano *V = &VOLC[q]; const float cx = arc_axis(V->z) + V->dx;
  FOR_CELLS(L) {
    CELL(L);
    float ex = X - cx, ez = pz(Z - V->z); float r0 = hypotf(ex, ez); if (r0 > V->R * 1.5f) continue;
    float th = atan2f(ez, ex) / (2 * PI) + .5f;                          // irregular outline: lava fans of different length
    float r = r0 * (1 + 0.16f * gnoise(th, .37f, 5, 7, 300 + q) + 0.10f * gnoise(th, .61f, 13, 7, 320 + q) * sstep(.05f, .5f, r0 / V->R)) + 0.012f * fbm(u, v, 48, 24, 3, .6f, 340 + q);
    float s = r / V->R, p;
    // concave flank of a stratovolcano; shields and domes are convex
    if (V->kind == DOME) p = s < 1 ? powf(1 - s * s, .8f) : 0;
    else { const float k = 2.1f; p = s < 1 ? (expf(-k * s) - expf(-k)) / (1 - expf(-k)) : 0; p *= 1 - sstep(.75f, 1.f, s) * .4f; }
    float top = V->H * p, rim = 0, floorh = 1e9f;
    // lava flows: radial ribs of different length, ending in lobes
    if (s < 1) top += .060f * V->H * (gnoise(th, s * .9f, 17, 3, 350 + q) + .8f * gnoise(th, s * .9f, 37, 4, 351 + q)) * sstep(.04f, .25f, s) * (1 - sstep(.7f, 1.f, s));
    if (V->rc > 0) {
      const float rcv = V->rc * (1 + .20f * gnoise(th, .2f, 4, 5, 360 + q) + .11f * gnoise(th, .7f, 11, 5, 370 + q) + .05f * gnoise(th, .4f, 27, 5, 371 + q)), t = r0 / rcv;
      float sr = V->rc / V->R; const float k = 2.1f;
      rim = V->H * (expf(-k * sr) - expf(-k)) / (1 - expf(-k));
      rim *= 1 + .13f * gnoise(th, .45f, 6, 5, 380 + q) + .06f * gnoise(th, .15f, 19, 5, 381 + q);                 // rim height varies around the crater
      if (t < 1) { float wall = sstep(.62f, 1.f, t); floorh = rim - V->dc * (1 - wall); }
      if (V->kind == BREACHED) {                                         // sector collapse toward -x, slightly +z
        const float bx = -.94f, bz = -.34f; float along = ex * bx + ez * bz, side = -ex * bz + ez * bx;
        float hw = V->rc * (.86f + .75f * clampf(along / V->R, 0, 1.2f)) * (1 + .22f * gnoise(along * 2, side > 0 ? .3f : .7f, 9, 3, 391));
        if (along > -V->rc * .3f) {
          float cut = rim - V->dc - .50f * (rim - V->dc) * clampf(along / (V->R * .8f), 0, 1), wall = sstep(.66f, 1.10f, fabsf(side) / hw);
          cut += .035f * fbm(u, v, 28, 14, 4, .75f, 390) + .10f * wall + (wall > .98f ? 9 : 0); if (cut < floorh) floorh = cut;   // hummocky debris
        }
      }
    }
    if (floorh < top) top = floorh;
    if (V->kind == CALDERA) {                                            // young cone off centre in the caldera
      float r2 = hypotf(ex - .05f, ez + .06f) + 0.006f * fbm(u, v, 60, 30, 2, .6f, 395), c = .105f * powf(clampf(1 - r2 / .155f, 0, 1), 1.2f);
      if (r2 < .026f) c = .105f * powf(1 - .026f / .155f, 1.2f) - .016f * (1 - r2 / .026f);
      top += c;
    }
    float g = L->h[i], k = .025f, d = top - g;                           // new rock buries the old ground, soft contact
    float nh = d > k ? top : d < -k ? g : g + (d + k) * (d + k) / (4 * k);
    if (floorh < 1e8f && r0 < V->R * (V->kind == BREACHED ? .42f : 1.f) && g > floorh) nh = floorh;   // collapse also removes older rock
    L->h[i] = nh;
  }
}
static void build_vents(Lem *L) {
  for (int q = 0; q < NVENT; q++) {
    const float cx = arc_axis(VENT[q][0]) + VENT[q][1], R = VENT[q][2], H = VENT[q][3];
    FOR_CELLS(L) {
      CELL(L); float r = hypotf(X - cx, pz(Z - VENT[q][0])) * (1 + .10f * gnoise(u, v, 40, 20, 400 + q)); if (r > R) continue;
      float s = r / R, c = H * powf(1 - s, 1.1f); if (s < .24f) c = H * powf(.76f, 1.1f) - H * .30f * (1 - s / .24f);
      L->h[i] += c;
    }
  }
}
static int built[NVOLC + 1];
static void crater_sink(Lem *L, int q) {                                  // rain in a closed crater seeps into the ground
  if (VOLC[q].rc <= 0 || VOLC[q].kind == BREACHED) return;
  int cx = (int)((arc_axis(VOLC[q].z) + VOLC[q].dx - (VOLC[q].kind == CALDERA ? .15f : 0)) / LX * L->nx), cz = (int)(VOLC[q].z / LZ * L->nz);
  L->base[(cz & (L->nz - 1)) * L->nx + cx] = 2;
}
static void arc_forcing(Lem *L) {
  L->G = 0.7f; L->D = 0.00035f; L->lakeFill = 0.25f; L->m = 0.45f; L->Ac = 0.7e-4f;
  FOR_CELLS(L) {
    CELL(L);
    float d = (X - arc_axis(Z)) / 1.05f, plat = expf(-powf(fabsf(d), 3.f));
    L->U[i] = 0.17f * plat * clampf(.75f + .7f * fbm(u, v, 9, 5, 3, .55f, 201), .1f, 1.6f);
    float rock = fbm(u, v, 10, 6, 4, .65f, 211), joint = fbm(u, v, 64, 32, 3, .7f, 212);
    L->K[i] = 17.f * expf(.6f * rock + .35f * joint);
    L->Sc[i] = clampf(1.0f - .25f * rock - .35f * joint, .5f, 1.6f);
    L->base[i] = (x == 0 || x == L->nx - 1);
  }
  for (int q = 0; q < NVOLC; q++) if (built[q]) crater_sink(L, q);
}
static void arc_init(Lem *L) { FOR_CELLS(L) { CELL(L); L->h[i] = L->base[i] == 1 ? 0 : 0.03f * sstep(0, 1.8f, X) * sstep(0, 1.8f, LX - X) * (1.7f + fbm(u, v, 12, 6, 6, .72f, 221)); } }
static void arc_hook(Lem *L, float left) {
  for (int q = 0; q < NVOLC; q++) if (!built[q] && left <= VOLC[q].age) { build_volcano(L, q); built[q] = 1; crater_sink(L, q); }
  if (!built[NVOLC] && left <= .010f) { build_vents(L); built[NVOLC] = 1; }
}

// ------------------------------------------------------------------ trunk rivers (base level for the periodic lands)
static float trunk1(float v) { return 1.75f + .42f * gnoise(.2f, v, 1, 2, 501) + .22f * gnoise(.4f, v, 1, 5, 502) + .07f * gnoise(.6f, v, 1, 13, 503); }
static float trunk2(float v) { return 5.25f + .50f * gnoise(.3f, v, 1, 3, 511) + .20f * gnoise(.5f, v, 1, 6, 512) + .07f * gnoise(.7f, v, 1, 15, 513); }

// ------------------------------------------------------------------ hills: old, soft, soil-covered land between two meandering rivers
static void hills_forcing(Lem *L) {
  L->G = 0.8f; L->D = 0.0075f; L->lakeFill = .6f; L->Ac = 2.5e-4f;
  FOR_CELLS(L) {
    CELL(L);
    float rock = fbm(u, v, 7, 4, 4, .6f, 521);
    L->U[i] = 0.10f * clampf(.85f + 1.1f * fbm(u, v, 5, 3, 3, .55f, 522), .10f, 2.0f);
    L->K[i] = 34.f * expf(.9f * rock); L->Sc[i] = .8f;
    float d1 = fabsf(px(X - trunk1(v))), d2 = fabsf(px(X - trunk2(v)));
    L->base[i] = d1 < .026f + .018f * gnoise(.1f, v, 1, 9, 504) || d2 < .022f + .016f * gnoise(.1f, v, 1, 11, 514);
    if (L->base[i]) L->h[i] = 0;
  }
}
static void hills_init(Lem *L) { FOR_CELLS(L) { CELL(L); L->h[i] = L->base[i] ? 0 : .03f * (1.6f + fbm(u, v, 9, 5, 6, .7f, 531)); } }

// ------------------------------------------------------------------ desert: layered escarpments, badlands, alluvial fans, dry lake floor
// strata: hard limestone/sandstone ledges between soft marl; c = height inside the undeformed pile
static float layer_strength(float c, uint32_t seed) {
  float t = c / .030f; int k = (int)floorf(t); float f = t - k;
  float a = hash01(k + 1000, 7, seed), b = hash01(k + 1001, 7, seed);
  return mixf(a, b, sstep(.86f, 1.f, f));
}
static void desert_rock(const Lem *L, int i, float h, float *K, float *Sc) {
  if (L->U[i] <= 0) { *Sc = .45f; return; }                                // loose gravel of the basin
  float c = h - .42f * L->time * L->U[i] / .42f + .020f * ((i & (L->nx - 1)) * L->dx - 3.5f);
  float s = layer_strength(c, 77);
  *K *= expf(1.1f * (.5f - s)); *Sc *= s > .62f ? 1.8f : .88f;            // ledges stand as cliffs, marl as slopes
}
static float desert_front(float v) { return 2.45f + .40f * gnoise(.2f, v, 1, 3, 601) + .26f * gnoise(.4f, v, 1, 7, 602) + .16f * gnoise(.4f, v, 1, 17, 603); }   // fault scarp facing +x
static float desert_front2(float v) { return 6.35f + .24f * gnoise(.6f, v, 1, 3, 611) + .14f * gnoise(.8f, v, 1, 8, 612); }  // lower scarp facing -x
static void desert_forcing(Lem *L) {
  L->G = 1.3f; L->D = 0.00012f; L->lakeFill = .7f; L->Ac = 0.5e-4f; L->Dfan = .0002f; L->rock = desert_rock;
  FOR_CELLS(L) {
    CELL(L);
    float f1 = desert_front(v), f2 = desert_front2(v);
    float fr = .10f * fbm(u, v, 16, 8, 3, .6f, 615), hi1 = 1 - sstep(-.22f, .02f, X - f1 + fr), hi2 = sstep(-.02f, .25f, X - f2 + fr);
    float up = hi1 * (1.f - .45f * sstep(.3f, 1.9f, f1 - X)), up2 = hi2 * .55f;
    float top = fmaxf(up, up2); if (X < 1.0f) top = mixf(.55f, top, sstep(0, 1.f, X));     // both uplands join across the map edge
    // low hill of soft marl in the basin: badlands
    float bn = .9f * fbm(u, v, 9, 5, 4, .6f, 621), b1 = hypotf(px(X - 5.55f) / .34f, pz(Z - 2.35f) / .60f) + bn, b2 = hypotf(px(X - 3.05f) / .26f, pz(Z - 1.05f) / .50f) + bn;
    float bad = .26f * (1 - sstep(.10f, 1.15f, fminf(b1, b2)));
    L->U[i] = .42f * (top * clampf(1 + .5f * fbm(u, v, 8, 4, 3, .5f, 622), .4f, 1.6f) + bad);
    float rock = fbm(u, v, 9, 5, 5, .7f, 631);
    L->K[i] = 10.f * expf(.9f * rock) * mixf(1, 1.5f, sstep(0, .1f, bad)); L->Sc[i] = 1.05f;
    L->Fan[i] = 0; if (top + bad < .02f) { L->U[i] = 0; L->K[i] = 1.6f; L->Fan[i] = .40f; }     // floods sink into the gravel: weak rivers, steep fans
    float pl = X - (4.55f + .32f * gnoise(.5f, v, 1, 2, 641) + .18f * gnoise(.3f, v, 1, 5, 642)), w = .16f + .14f * gnoise(.9f, v, 1, 3, 643);
    L->base[i] = fabsf(pl) < w;                                            // playa
    if (L->base[i]) { L->h[i] = 0; }
  }
}
// Alluvial fans. Floods that leave a canyon switch course until they have built a cone whose apex is the canyon mouth.
// The cell-wide rivers of the model switch too rarely to do that, so the cones are laid down here, at the real outlets of the
// drainage network and scaled by catchment area (radius ~ A^0.45). The remaining model time then entrenches and trims them.
static void lay_fans(Lem *L, float Amin, float R0, float H0) {
  lem_flood(L); lem_area(L);
  typedef struct { float X, Z, A, h; } Out; static Out o[400]; int n = 0;
  for (int k = L->n - 1; k >= 0 && n < 400; k--) {
    int i = L->ord[k]; if (L->Fan[i] <= 0 || L->A[i] < Amin) continue;
    int rockAbove = 0; for (int q = -1; q <= 1; q++) for (int p = -1; p <= 1; p++) { int j = nbr(L, i, p, q); if (j >= 0 && L->U[j] > 0 && L->A[j] > .5f * Amin) rockAbove = 1; }
    float cv = ((i >> L->lgx) + .5f) / L->nz, cX = ((i & (L->nx - 1)) + .5f) * L->dx;                 // only at the two mountain fronts
    if (!rockAbove || fminf(fabsf(px(cX - desert_front(cv))), fabsf(px(cX - desert_front2(cv)))) > .32f) continue;
    Out c = {((i & (L->nx - 1)) + .5f) * L->dx, ((i >> L->lgx) + .5f) * L->dx, L->A[i], L->h[i]}; int keep = 1;
    for (int q = 0; q < n; q++) if (hypotf(px(c.X - o[q].X), pz(c.Z - o[q].Z)) < .10f) { if (c.A > o[q].A) o[q] = c; keep = 0; break; }
    if (keep) o[n++] = c;
  }
  FOR_CELLS(L) {
    CELL(L); if (L->base[i]) continue;
    float best = L->h[i];
    for (int q = 0; q < n; q++) {
      float ex = px(X - o[q].X), ez = pz(Z - o[q].Z), th = atan2f(ez, ex) / (2 * PI) + .5f, a = o[q].A / .1f;
      float R = R0 * powf(a, .45f) * (1 + .14f * gnoise(th, .3f, 9, 5, 660 + q)), H = H0 * powf(a, .30f), d = hypotf(ex, ez) / R; if (d >= 1) continue;
      float bars = gnoise(th + .02f * gnoise(u, v, 24, 12, 670), d * .5f, 53, 7, 680 + q) + gnoise(th + .015f * gnoise(u, v, 40, 20, 671), d * .5f, 127, 9, 700 + q);
      float c = H * (powf(1 - d, 1.25f) + .10f * d * (1 - d) * bars);
      if (c > best) best = c;
    }
    L->sed[i] += best - L->h[i]; L->h[i] = best;
  }
  fprintf(stderr, "  %d fans\n", n);
}
static void desert_hook(Lem *L, float left) { static int done; if (!done && left <= .16f) { lay_fans(L, .030f, .38f, .048f); done = 1; } }
static void desert_init(Lem *L) { FOR_CELLS(L) { CELL(L); float pd = fabsf(X - 4.55f); L->h[i] = L->base[i] ? 0 : .016f * sstep(0, 1.8f, pd) + .0012f * fbm(u, v, 12, 6, 5, .7f, 651) + .02f * L->U[i] * (1.5f + fbm(u, v, 9, 5, 6, .72f, 652)); } }

// ------------------------------------------------------------------ plateau: high ranges and closed, sediment-filled basins with lakes
static float basin_field(float u, float v) {       // > 0 inside basins; elongated along strike
  float q = u + .050f * fbm(u, v, 4, 3, 4, .55f, 701), t = v + .06f * fbm(u, v, 5, 4, 4, .55f, 702);
  return .62f * gnoise(q, t, 5, 2, 703) + .34f * gnoise(q, t, 9, 4, 704) + .10f * fbm(q, t, 18, 9, 3, .55f, 705) - .05f;
}
static void plateau_forcing(Lem *L) {
  L->G = 1.1f; L->D = 0.0006f; L->lakeFill = .8f; L->Ac = 1.2e-4f; L->Dfan = .0004f;
  FOR_CELLS(L) {
    CELL(L);
    float b = basin_field(u, v), rock = .6f * gnoise(u + .02f * gnoise(u, v, 4, 4, 711), v, 18, 2, 712) + .5f * fbm(u, v, 9, 5, 3, .6f, 713), joint = fbm(u, v, 56, 28, 3, .7f, 714);
    L->U[i] = .62f * sstep(.06f, -.30f, b) * clampf(.9f + .7f * fbm(u, v, 9, 4, 3, .55f, 715), .2f, 1.7f);
    L->K[i] = 17.f * expf(.7f * rock + .3f * joint); L->Sc[i] = clampf(.95f - .3f * rock - .35f * joint, .5f, 1.6f);
    L->base[i] = b > .27f;
    L->Fan[i] = L->U[i] < .03f ? .28f : 0; if (L->Fan[i] > 0) L->K[i] *= .15f;
    if (L->base[i]) L->h[i] = 0;
  }
}
static void plateau_init(Lem *L) { FOR_CELLS(L) { CELL(L); L->h[i] = L->base[i] ? 0 : .025f * (1.5f + fbm(u, v, 10, 5, 6, .72f, 721)); } }

// ------------------------------------------------------------------ abyssal hills: not fluvial. Normal faults, tilt, talus, sediment drape, seamounts
#define NFAULT 150
static void abyssal_forcing(Lem *L) { L->G = 0; L->D = 0; L->lakeFill = 0; FOR_CELLS(L) { CELL(L); L->U[i] = 0; L->K[i] = 0; L->Sc[i] = .8f; L->base[i] = 0; } }
static void abyssal_finish(Lem *L) {
  // the whole fabric wanders a little: the ridge axis was never perfectly straight
  float *wx = malloc(4L * L->n);
  FOR_CELLS(L) { CELL(L); wx[i] = X + .13f * gnoise(u, v, 2, 2, 805) + .060f * gnoise(u, v, 5, 5, 806) + .020f * gnoise(u, v, 11, 14, 807); }
  // volcanic swells and pillow mounds, stretched along the ridge axis
  FOR_CELLS(L) {
    CELL(L); float q = wx[i] / LX; q -= floorf(q);
    float mound = fbm(q, v, 64, 22, 3, .55f, 801); L->h[i] = .014f * fbm(q, v, 22, 4, 3, .6f, 802) + .009f * mound * fabsf(mound) * 2;
  }
  // each fault: throw tapers to its tips, the footwall lifts, the hanging wall is tilted back; tips curve toward the neighbour
  for (int q = 0; q < NFAULT; q++) {
    float len = .45f + 2.6f * powf(hash01(q, 2, 810), 1.8f), z0 = LZ * hash01(q, 3, 810), x0 = LX * (q + .9f * hash01(q, 1, 810)) / NFAULT;
    if (len > LZ * .94f) len = LZ * .94f;
    float thr = (.022f + .085f * powf(hash01(q, 4, 810), 2.2f)) * sqrtf(len), face = hash01(q, 5, 810) < .70f ? 1 : -1, wid = .07f + 1.3f * thr, curl = .16f * (hash01(q, 7, 810) - .5f);
    for (int z = 0; z < L->nz; z++) {
      float Z = (z + .5f) * L->dx, dz = pz(Z - z0), t = 2 * dz / len; if (t * t >= 1) continue;
      float v = Z / LZ, xf = x0 + curl * t * t * t + .022f * gnoise(.3f, v, 1, 7, 820 + q) + .007f * fbm(.3f, v, 1, 31, 2, .6f, 1100 + q);
      float T = 1.15f * thr * powf(1 - t * t, 1.4f) * (1 + .35f * gnoise(.6f, v, 1, 9, 1400 + q));
      for (int i = z * L->nx; i < (z + 1) * L->nx; i++) {
        float d = px(wx[i] - xf) * face; if (d < -.9f || d > .9f) continue;
        L->h[i] += d < 0 ? T * .60f * expf(d / wid) : -T * .40f * expf(-d / (wid * 1.5f));
      }
    }
  }
  free(wx);
  // seamounts: steep sides, flat or cratered tops, a few rift-zone arms
  static const float SM[][5] = {{.95f, .62f, .20f, .125f, .24f}, {2.85f, 2.50f, .32f, .235f, .15f}, {5.05f, 1.30f, .15f, .090f, .32f}, {6.20f, 2.95f, .25f, .165f, .22f}, {3.95f, .55f, .10f, .055f, .4f}, {2.52f, 2.95f, .13f, .080f, .3f}, {1.75f, 1.75f, .085f, .042f, .4f}, {4.55f, 2.70f, .07f, .034f, .4f}};
  for (size_t q = 0; q < sizeof SM / sizeof *SM; q++) FOR_CELLS(L) {
    CELL(L); float ex = px(X - SM[q][0]), ez = pz(Z - SM[q][1]), r = hypotf(ex, ez), th = atan2f(ez, ex) / (2 * PI) + .5f; if (r > SM[q][2] * 2) continue;
    r *= 1 - .20f * powf(fabsf(cosf(PI * (3 * th) + q)), 6) * sstep(.2f, .9f, r / SM[q][2]) + .12f * gnoise(th, .3f, 7, 5, 840 + (int)q) + .10f * fbm(u, v, 40, 20, 3, .6f, 850);
    float s = r / SM[q][2], tp = SM[q][4], p = s >= 1 ? 0 : powf((1 - fmaxf(s, tp)) / (1 - tp), 1.10f);
    if (s < tp * .7f) p -= .16f * (1 - sstep(.3f, .7f, s / tp));          // summit crater
    float k = sstep(1.f, .75f, s); L->h[i] = mixf(L->h[i], .35f * L->h[i], k) + SM[q][3] * p;   // it buries the fault scarps under it
  }
  // submarine slope failure: scarps cannot stand vertically and shed talus. There are no rivers down here, so K = 0
  float lo = 1e9f; int il = 0; for (int i = 0; i < L->n; i++) if (L->h[i] < lo) { lo = L->h[i]; il = i; }
  L->base[il] = 1;
  FOR_CELLS(L) { CELL(L); float j = fbm(u, v, 70, 35, 3, .7f, 860); L->Sc[i] = clampf(.80f - .35f * j, .45f, 1.3f); L->K[i] = 0; L->U[i] = 0; }
  L->G = 0; L->D = .0010f; L->lakeFill = 0;
  for (int s = 0; s < 6; s++) lem_step(L, .004f);
  // pelagic drape: thin on highs and slopes, ponded in the lows
  float *b = malloc(4L * L->n); memcpy(b, L->h, 4L * L->n); lem_diffuse(L, b, .0016f);
  FOR_CELLS(L) {
    int i = z * L->nx + x; float low = b[i] - L->h[i], add = low > 0 ? .60f * low * low / (low + .006f) : 0;
    L->sed[i] = .3f * L->sed[i] + add; L->h[i] += add;
  }
  free(b);
}

#include "rift.inc.c"

static const Recipe RECIPES[] = {
  {"range",   0, range_forcing,   range_init,   0,        {160, 60, 14}, {.012f, .008f, .005f}, 0, 1.0f},
  {"arc",     0, arc_forcing,     arc_init,     arc_hook, {130, 30, 16}, {.008f, .003f, .002f}, 0, 1.4f},
  {"hills",   1, hills_forcing,   hills_init,   0,        {160, 50, 10}, {.012f, .008f, .005f}, 0, 1.4f},
  {"abyssal", 1, abyssal_forcing, 0,            0,        {0, 0, 0},     {0, 0, 0},             abyssal_finish, 1.4f},
  {"rift",    1, rift_forcing,    0,            0,        {0, 0, 0},     {0, 0, 0},             rift_finish, 1.2f},
  {"pillow",  1, rift_forcing,    0,            0,        {0, 0, 0},     {0, 0, 0},             pillow_finish, 1.2f},
  {"desert",  1, desert_forcing,  desert_init,  desert_hook,        {150, 60, 16}, {.012f, .007f, .004f}, 0, 1.2f},
  {"plateau", 1, plateau_forcing, plateau_init, 0,        {160, 60, 14}, {.012f, .008f, .005f}, 0, 1.2f},
};

// ------------------------------------------------------------------ driver
static float cubic(float a, float b, float c, float d, float t) {   // Catmull-Rom
  return b + .5f * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}
static void upsample(const Lem *S, const float *src, Lem *T, float *dst) {
  FOR_CELLS(T) {
    float fx = (x + .5f) * .5f - .5f, fz = (z + .5f) * .5f - .5f;
    int x0 = (int)floorf(fx), z0 = (int)floorf(fz); float tx = fx - x0, tz = fz - z0, c[4];
    for (int q = -1; q < 3; q++) {
      const float *r = src + ((z0 + q) & (S->nz - 1)) * S->nx; float p[4];
      for (int k = -1; k < 3; k++) { int xx = x0 + k; xx = S->perx ? xx & (S->nx - 1) : xx < 0 ? 0 : xx >= S->nx ? S->nx - 1 : xx; p[k + 1] = r[xx]; }
      c[q + 1] = cubic(p[0], p[1], p[2], p[3], tx);
    }
    dst[z * T->nx + x] = cubic(c[0], c[1], c[2], c[3], tz);
  }
}
static void dump(const char *prefix, const char *ext, const float *f, int n) {
  char p[512]; snprintf(p, sizeof p, "%s.%s.f32", prefix, ext);
  FILE *o = fopen(p, "wb"); if (!o || fwrite(f, 4, n, o) != (size_t)n) { perror(p); exit(1); } fclose(o);
}

// braided rivers rework their beds: remove cell-size roughness where the ground is loose gravel
static void smooth_gravel(Lem *L) {
  float *b = malloc(4L * L->n); memcpy(b, L->h, 4L * L->n); lem_diffuse(L, b, 5.f * L->dx * L->dx);
  float *k = malloc(4L * L->n); for (int i = 0; i < L->n; i++) k[i] = sstep(.0008f, .005f, L->sed[i]);
  lem_diffuse(L, k, 12.f * L->dx * L->dx);
  for (int i = 0; i < L->n; i++) L->h[i] = mixf(L->h[i], b[i], k[i]);
  free(b); free(k);
}

// Ambient occlusion: share of the sky that the surrounding ground leaves visible (1 = open plain), 16 directions.
static float bil(const Lem *L, float fx, float fz) {
  int x = (int)floorf(fx), z = (int)floorf(fz); fx -= x; fz -= z; const int m = L->nx - 1, k = L->nz - 1;
  int x0 = L->perx ? x & m : x < 0 ? 0 : x > m ? m : x, x1 = L->perx ? (x + 1) & m : x + 1 < 0 ? 0 : x + 1 > m ? m : x + 1;
  const float *a = L->h + ((z & k) << L->lgx), *b = L->h + (((z + 1) & k) << L->lgx);
  return (a[x0] * (1 - fx) + a[x1] * fx) * (1 - fz) + (b[x0] * (1 - fx) + b[x1] * fx) * fz;
}
static void sky_view(const Lem *L, float *o, float zscale) {
  FOR_CELLS(L) {
    const int i = z * L->nx + x; float sum = 0, rot = .39f * hash01(x & 1, z & 1, 3);
    for (int q = 0; q < 16; q++) {
      float a = q * PI / 8 + rot, ca = cosf(a), sa = sinf(a), t = 0;
      for (float d = 1.5f; d < 110; d *= 1.6f) { float s = (bil(L, x + ca * d, z + sa * d) - L->h[i]) * zscale / (d * L->dx); if (s > t) t = s; }
      sum += 1 - t * t / (1 + t * t);                                     // cosine-weighted visible part = cos^2(horizon)
    }
    o[i] = sum / 16;
  }
}

int main(int argc, char **argv) {
  if (argc < 3) { fprintf(stderr, "usage: relief name prefix [levels]\n"); return 1; }
  const Recipe *R = 0; int levels = argc > 3 ? atoi(argv[3]) : 3;
  for (size_t k = 0; k < sizeof RECIPES / sizeof *RECIPES; k++) if (!strcmp(RECIPES[k].name, argv[1])) R = &RECIPES[k];
  if (!R) { fprintf(stderr, "unknown relief %s\n", argv[1]); return 1; }
  Lem *L = lem_new(512, 256, LX / 512, R->perx);
  clock_t t0 = clock();
  for (int lv = 0; lv < levels; lv++) {
    if (lv) {
      Lem *T = lem_new(L->nx * 2, L->nz * 2, L->dx / 2, R->perx);
      upsample(L, L->h, T, T->h); upsample(L, L->sed, T, T->sed); T->time = L->time;
      lem_free(L); L = T;
      FOR_CELLS(L) { CELL(L); L->h[i] += 0.12f * L->dx * (hash01(x, z, 900 + lv) - .5f); if (L->sed[i] < 0) L->sed[i] = 0; }
    }
    R->forcing(L);
    if (!lv && R->init) R->init(L);
    for (int s = 0; s < R->steps[lv]; s++) { if (R->hook) { float left = (R->steps[lv] - s) * R->dt[lv]; for (int q = lv + 1; q < 3; q++) left += R->steps[q] * R->dt[q]; R->hook(L, left); } lem_step(L, R->dt[lv]); }
    fprintf(stderr, "%s level %d done, %.1f s cpu\n", R->name, lv, (double)(clock() - t0) / CLOCKS_PER_SEC);
  }
  if (R->finish) R->finish(L);
  smooth_gravel(L);
  lem_flood(L); lem_area(L);
  dump(argv[2], "h", L->h, L->n); dump(argv[2], "a", L->A, L->n); dump(argv[2], "s", L->sed, L->n);
  sky_view(L, L->w, R->view); dump(argv[2], "o", L->w, L->n);
  float hi = 0; for (int i = 0; i < L->n; i++) if (L->h[i] > hi) hi = L->h[i];
  fprintf(stderr, "%s: %dx%d, max height %.3f units\n", R->name, L->nx, L->nz, hi);
  return 0;
}
