// ------------------------------------------------------------------ rift: young sea floor beside a spreading axis (included by relief.c)
// x grows away from the axis. Large normal faults step DOWN toward the axis (to the left), their blocks lean back outward; between them lie
// hummocky lava mounds and a few small volcanoes. The scene lets this relief grow with distance from the axis, so blocks are born and ride away.
#define RIFT_ROWS 16
static void rift_forcing(Lem *L) { L->G = 0; L->D = 0; L->lakeFill = 0; FOR_CELLS(L) { CELL(L); L->U[i] = 0; L->K[i] = 0; L->Sc[i] = 1.f; L->base[i] = 0; } }
static void rift_fault(Lem *L, const float *wx, float x0, float z0, float len, float thr, float wf, float wh, int face, int id) {
  float curl = .20f * (hash01(id, 7, 1810) - .5f);
  for (int z = 0; z < L->nz; z++) {
    float Z = (z + .5f) * L->dx, t = 2 * pz(Z - z0) / len; if (t * t >= 1) continue;
    float v = Z / LZ, xf = x0 + curl * t * t * t + .030f * gnoise(.3f, v, 1, 6, 1820 + id) + .016f * gnoise(.7f, v, 1, 17, 1920 + id) + .013f * fbm(.3f, v, 1, 37, 3, .7f, 2100 + id);
    float T = thr * powf(1 - t * t, .55f) * (1 + .30f * gnoise(.6f, v, 1, 9, 2400 + id));
    for (int x = 0; x < L->nx; x++) {
      int i = z * L->nx + x; float d = px(wx[i] - xf) * face; if (d < -1.2f || d > 1.2f) continue;
      L->h[i] += d > 0 ? T * .56f * expf(-d / wf) : -T * .44f * expf(d / wh);
    }
  }
}
static void rift_dome(Lem *L, float X0, float Z0, float r, float hgt, float el, float top, int id) {
  int cx = (int)(X0 / L->dx), cz = (int)(Z0 / L->dx), rx = (int)(1.5f * r / L->dx) + 1, rz = (int)(1.5f * r * el / L->dx) + 1;
  for (int j = -rz; j <= rz; j++) for (int k = -rx; k <= rx; k++) {
    int x = (cx + k) & (L->nx - 1), z = (cz + j) & (L->nz - 1); float ex = k * L->dx / r, ez = j * L->dx / (r * el), th = atan2f(ez, ex) / (2 * PI) + .5f;
    float s = hypotf(ex, ez) * (1 + .22f * gnoise(th, .3f, 5, 3, 1840 + id % 97)); if (s >= 1) continue;
    float p = s < top ? 1 : (1 - s) / (1 - top); p = p * (1.7f - .7f * p); if (top > .1f && s < top * .7f) p -= .16f * (1 - sstep(.2f, .7f, s / top));
    L->h[z * L->nx + x] += hgt * p;
  }
}
// Loose rock moves to the lowest neighbour wherever the slope is steeper than Sc. Mass is kept: what leaves the scarp builds the talus below it.
static void rift_slide(Lem *L) {
  float *q = L->w; memset(q, 0, 4L * L->n);
  for (int i = 0; i < L->n; i++) {
    float most = 0; int to = -1;
    for (int a = -1; a <= 1; a++) for (int b = -1; b <= 1; b++) if (a || b) { int j = nbr(L, i, a, b); float d = L->h[i] - L->h[j] - L->Sc[i] * L->dx * (a && b ? 1.4142f : 1); if (d > most) { most = d; to = j; } }
    if (to >= 0) { q[i] -= .30f * most; q[to] += .30f * most; }
  }
  for (int i = 0; i < L->n; i++) L->h[i] += q[i];
}
static void rift_finish(Lem *L) {
  float *wx = malloc(4L * L->n);
  FOR_CELLS(L) { CELL(L); wx[i] = X + .10f * gnoise(u, v, 2, 2, 1805) + .045f * gnoise(u, v, 6, 5, 1806); }
  FOR_CELLS(L) { CELL(L); float q = wx[i] / LX; q -= floorf(q); float a = .010f * gnoise(u, v, 26, 13, 1803), b = .010f * gnoise(u, v, 23, 17, 1804), rough = sstep(-.35f, .45f, gnoise(q, v, 9, 4, 1807));
    L->h[i] = .018f * fbm(q, v, 24, 5, 3, .6f, 1802) + (.003f + .008f * rough) * fbm(q + a, v + b, 74, 41, 4, .62f, 1801); }
  // hummocks: lava mounds of every size, crowded along lines parallel to the axis
  for (int k = 0; k < 3000; k++) {
    float a = hash01(k, 1, 1830), b = hash01(k, 2, 1830), line = gnoise(a, b, 26, 3, 1831); if (line < .28f * hash01(k, 3, 1830) - .06f) continue;
    float r = .014f + .052f * powf(hash01(k, 4, 1830), 2.4f); rift_dome(L, a * LX, b * LZ, r, r * (.26f + .26f * hash01(k, 5, 1830)), 1.f + .8f * hash01(k, 6, 1830), .05f, k);
  }
  // great faults: rows about 0.35 units apart, every row made of two or three pieces that overlap at their tips
  for (int k = 0; k < RIFT_ROWS; k++) {
    float xr = LX * (k + .5f + .70f * (hash01(k, 1, 1811) - .5f)) / RIFT_ROWS, z1 = LZ * hash01(k, 2, 1811);
    for (int s = 0; s < 2; s++) {
      int id = k * 2 + s; float len = 1.55f + 1.15f * hash01(id, 3, 1811), thr = .085f + .115f * powf(hash01(id, 4, 1811), 1.4f);
      rift_fault(L, wx, xr + (s ? .075f : 0) + .05f * hash01(id, 5, 1811), z1 + s * LZ * .5f, len, thr, .30f, .20f, 1, id);
    }
  }
  for (int k = 0; k < 74; k++) {                                              // small faults between them, some of them facing the other way
    float len = .30f + 1.1f * powf(hash01(k, 2, 1812), 1.6f), thr = (.016f + .030f * hash01(k, 4, 1812)) * sqrtf(len);
    rift_fault(L, wx, LX * hash01(k, 1, 1812), LZ * hash01(k, 3, 1812), len, thr, .05f + thr, .06f + thr, hash01(k, 5, 1812) < .74f ? 1 : -1, 100 + k);
  }
  static const float SM[][5] = {{.62f, .95f, .135f, .062f, .20f}, {1.72f, 2.75f, .175f, .088f, .16f}, {2.75f, 1.35f, .110f, .046f, .28f}, {3.70f, 3.05f, .150f, .070f, .22f}, {4.55f, .75f, .185f, .092f, .14f}, {5.55f, 2.10f, .120f, .052f, .26f}, {6.45f, 3.20f, .140f, .064f, .2f}};
  for (size_t q = 0; q < sizeof SM / sizeof *SM; q++) rift_dome(L, SM[q][0], SM[q][1], SM[q][2], SM[q][3], 1.12f, SM[q][4], 3000 + (int)q);
  // scarps cannot stand upright: blocks fall and pile up at the foot
  FOR_CELLS(L) { CELL(L); float g = ridged(u + .003f * gnoise(u, v, 40, 40, 1862), v, 20, 58, 3, .62f, 1861), j = fbm(u, v, 60, 40, 3, .7f, 1860); L->Sc[i] = clampf(1.75f + 1.6f * (g - .75f) - .5f * j, 1.05f, 3.6f); }
  for (int s = 0; s < 60; s++) rift_slide(L);
  // ribs and gullies on the scarps
  for (int i = 0; i < L->n; i++) { float gx = (L->h[nbr(L, i, 1, 0)] - L->h[nbr(L, i, -1, 0)]) / (2 * L->dx), gz = (L->h[nbr(L, i, 0, 1)] - L->h[nbr(L, i, 0, -1)]) / (2 * L->dx); L->w[i] = sstep(.45f, 1.1f, hypotf(gx, gz)); }
  lem_diffuse(L, L->w, 5.f * L->dx * L->dx);
  FOR_CELLS(L) { CELL(L); L->h[i] += L->w[i] * (.0105f * ridged(u + .004f * gnoise(u, v, 30, 50, 1871), v, 9, 46, 3, .6f, 1870) - .006f); }
  lem_diffuse(L, L->h, .35f * L->dx * L->dx);
  float *b = malloc(4L * L->n); memcpy(b, L->h, 4L * L->n); lem_diffuse(L, b, .0008f);     // a little mud collects in the lows
  FOR_CELLS(L) { int i = z * L->nx + x; float low = b[i] - L->h[i], add = low > 0 ? .30f * low * low / (low + .008f) : 0; L->sed[i] = .05f * add; L->h[i] += add; }
  int il = 0; for (int i = 0; i < L->n; i++) if (L->h[i] < L->h[il]) il = i;
  L->base[il] = 1;                                                              // the driver's drainage pass needs one outlet
  free(b); free(wx);
}

// ------------------------------------------------------------------ pillow: hummocky lava ground of the axis itself, no faults. Mounds stretched along the axis,
// built of smaller mounds, with a few collapse pits and thin open cracks.
static void pillow_finish(Lem *L) {
  FOR_CELLS(L) { CELL(L); L->h[i] = .020f * fbm(u, v, 9, 3, 3, .55f, 1902); }
  for (int k = 0; k < 9000; k++) {
    float a = hash01(k, 1, 1930), b = hash01(k, 2, 1930); if (gnoise(a, b, 14, 3, 1931) < .5f * hash01(k, 3, 1930) - .30f) continue;
    float big = powf(hash01(k, 4, 1930), 5.f), r = .022f + .125f * big; rift_dome(L, a * LX, b * LZ, r, r * (.24f + .20f * hash01(k, 5, 1930)) * (1 - .45f * big), 1.1f + 1.1f * hash01(k, 6, 1930), .04f, k);
  }
  for (int k = 0; k < 60; k++) {                                              // pits where the roof of a drained lava pool fell in
    float r = .03f + .06f * hash01(k, 1, 1940); rift_dome(L, LX * hash01(k, 2, 1940), LZ * hash01(k, 3, 1940), r, -r * .34f, 1.4f + hash01(k, 4, 1940), .55f, 200 + k);
  }
  FOR_CELLS(L) { CELL(L); float g = 1 - fabsf(gnoise(u, v, 34, 2, 1950) + .16f * gnoise(u, v, 60, 9, 1951)); L->h[i] -= .012f * sstep(.965f, .995f, g) * sstep(-.1f, .3f, gnoise(u, v, 12, 9, 1952)); L->h[i] += .0045f * fbm(u, v, 110, 60, 3, .65f, 1953); L->Sc[i] = 1.6f; }
  for (int s = 0; s < 12; s++) rift_slide(L);
  int il = 0; for (int i = 0; i < L->n; i++) { L->sed[i] = 0; if (L->h[i] < L->h[il]) il = i; }
  L->base[il] = 1;
}
