// Landscape-evolution model used by relief.c. See lem.c for the physics.
#ifndef LEM_H
#define LEM_H
#include <stdint.h>

typedef struct Lem Lem;
// Optional rock model: sets erodibility and critical slope of cell i from its current height.
typedef void (*RockFn)(const Lem *L, int i, float h, float *K, float *Sc);

struct Lem {
  int nx, nz, lgx;      // both powers of two; index i = z*nx + x
  int perx;             // periodic in x as well (always periodic in z)
  int n;
  float dx;             // cell size in world units (1 unit = 100 km), square cells
  float m;              // area exponent of the stream-power law (slope exponent is 1)
  float G;              // deposition number (Davy & Lague): 0 = detachment limited, 1 = strongly depositional
  float Dfan;           // extra diffusivity of loose gravel (cells with Fan > 0)
  float Ac;             // drainage area below which no channel can start, units^2
  float D;              // hillslope diffusivity, units^2 / time
  float lakeFill;       // share of the arriving sediment that settles in standing water
  int   sharp;          // flow is split between lower neighbours by slope^(2^sharp)
  float time;           // elapsed model time
  float *h;             // surface height (bedrock + sediment), in displayed units
  float *U, *K, *Sc;    // uplift rate, erodibility, critical slope
  float *Fan;           // gravel transport slope at a drainage area of 0.01 units^2; 0 = no fan building here
  float *A, *Qs, *sed;  // drainage area, sediment flux, sediment thickness
  float *w;             // height after filling depressions
  uint8_t *base;        // 1 = fixed base level (sea, trunk river, playa), 2 = sink (crater floor)
  int *ord, *rank, *par;
  int *head, *tail, *next;
  RockFn rock;
};

Lem *lem_new(int nx, int nz, float dx, int perx);
void lem_free(Lem *L);
void lem_flood(Lem *L);                 // priority-flood: w, ord, rank, par
void lem_area(Lem *L);                  // multiple-flow drainage area
void lem_step(Lem *L, float dt);        // one implicit erosion/deposition/hillslope step
void lem_diffuse(Lem *L, float *f, float amount);    // amount = D*dt in units^2
void lem_talus(Lem *L, float Sc);       // only the slope limiter

// periodic noise. fx, fz = lattice cells per period (integers); u, v in 0..1
float gnoise(float u, float v, int fx, int fz, uint32_t seed);
float fbm(float u, float v, int fx, int fz, int oct, float gain, uint32_t seed);
float ridged(float u, float v, int fx, int fz, int oct, float gain, uint32_t seed);
float hash01(uint32_t a, uint32_t b, uint32_t seed);

static inline int nbr(const Lem *L, int i, int ddx, int ddz) {
  int x = (i & (L->nx - 1)) + ddx, z = (i >> L->lgx) + ddz;
  if (x < 0 || x >= L->nx) { if (!L->perx) return -1; x &= L->nx - 1; }
  return ((z & (L->nz - 1)) << L->lgx) | x;
}
#endif
