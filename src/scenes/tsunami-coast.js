// The coast of the tsunami scene: shape of the ground, streets, houses, trees, boats, pier. Pure data and functions (no drawing), so that the
// water solver, the pictures and the tests all use the same place.
import { clamp, lerp, makeRng, smooth } from '../kin/util.js';

// ---- soft noise for the ground (about -1 .. 1) --------------------------------------------------------------------------
const hash = (i, j) => { let h = Math.imul(i, 374761393) + Math.imul(j, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
export function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  return 2 * ((hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v) - 1;
}
export const fbm = (x, y, n = 4) => { let a = 0, k = 0.5; for (let o = 0; o < n; o++, k *= 0.5) { a += k * noise(x, y); const q = x * 1.6 + y * 1.2; y = y * 1.6 - x * 1.2 + 7.3; x = q + 3.1; } return a; };
const bell = (x, a, w) => Math.exp(-(((x - a) / w) ** 2));

// ---- shape of the ground ------------------------------------------------------------------------------------------------
export const SHORE = 2.02;                                                    // x of the coast line at the front of the block
/** Coast line: a bay with a beach, a rocky headland behind it, a second small cove. */
export const shoreX = (z) => SHORE + 0.2 * bell(z, -1.2, 0.72) - 0.50 * bell(z, -2.86, 0.27) + 0.05 * bell(z, -3.5, 0.3) + 0.022 * fbm(z * 2.3, 4.5) + 0.006 * noise(z * 13, 1.5);
export const RIVER_Z = (x) => -2.24 + 0.07 * Math.sin(x * 3.1 + 0.6) + 0.03 * Math.sin(x * 7.7);
export const REFUGE = { x: 3.62, z: -1.16 };                                  // the safe high place behind the town

/** Numbers of the cross-section, chosen by trying them out with the solver: how far the sea draws back and how deep the town is flooded depend on them. */
export const SHAPE = { face: 0.014, bay: 0.044, shelf: 0.012, edge: 1.6, berm: 0.028, plain: 0.036 };

/** Mean ground along x (z = 0, no details): deep-sea side of the overriding plate, slope, shelf, beach, plain, hills. */
export function meanSurface(x) {
  const p = SHORE - x;
  if (p <= 0) return land(-p);
  return -sea(p);
}
function sea(p) {                                                             // depth of the bottom at distance p from the coast
  const near = SHAPE.face * (1 - Math.exp(-p / 0.05)) + SHAPE.bay * p + SHAPE.shelf * p * p;   // beach face, flat sandy bottom of the bay, shelf
  const s = clamp((p - SHAPE.edge) / 2.65, 0, 1.2), slope = 0.15 * s * s * (1.9 - 0.9 * s);   // continental slope down to the trench
  return near + slope;
}
const land = (q) => SHAPE.berm * (1 - Math.exp(-q / 0.055)) + SHAPE.plain * q + 0.10 * smooth(1.25, 2.4, q);

/** Height of the ground at column X (position at slip state 0), z = 0 .. -D. */
export function coastHeight(X, z) {
  const xs = shoreX(z), q = X - xs;
  let y;
  if (q < 0) {
    y = -sea(-q);
    const deep = smooth(0.12, 1.2, -q), slope = smooth(-0.05, -0.9, X) * (1 - smooth(-1.7, -2.05, X));
    y += 0.0035 * fbm(X * 9, z * 9) * smooth(0.02, 0.15, -q) + 0.012 * fbm(X * 2.3 + 5, z * 2.3) * deep;
    if (slope > 0) { const c = 1 - Math.abs(noise(z * 1.9 + 0.35 * noise(X * 1.7, z), X * 0.35 + 3)); y += slope * (0.055 * fbm(X * 1.4, z * 2.6) - 0.075 * c * c * c); }   // gullies and canyons
  } else {
    y = land(q);
    const back = smooth(0.95, 1.9, q + 0.22 * fbm(z * 1.1, 2.2)), n = fbm(X * 1.5 + 9, z * 1.5);
    y += back * (0.16 + 0.16 * n) + 0.004 * fbm(X * 6, z * 6) * smooth(0.05, 0.3, q);
  }
  // headland: rock that stands steeply above the sea
  const cape = bell(z, -2.86, 0.24) * smooth(0.0, 0.10, q + 0.03 * fbm(X * 12, z * 12)) * (1 - 0.5 * smooth(0.6, 1.5, q));
  y += cape * (0.13 + 0.05 * fbm(X * 5, z * 5));
  // hill behind the town with a flat top
  const r = Math.hypot((X - REFUGE.x) * 1.0, (z - REFUGE.z) * 0.85), hill = 1 - smooth(0.10, 0.44, r + 0.03 * noise(X * 5, z * 5));
  if (hill > 0) y = lerp(y, Math.max(y, 0.205 + 0.01 * noise(X * 3, z * 3)), hill);
  // river
  const rz = Math.abs(z - RIVER_Z(X)), w = 0.030 + 0.030 * bell(q, 0, 0.18), bed = -0.012 + 0.030 * Math.max(q - 0.2, 0) * (1 - 0.3 * smooth(1, 2, q));
  if (q > -0.12) { const k = (1 - smooth(w * 0.7, w * 2.1, rz)) * smooth(-0.12, 0.02, q) * (1 - smooth(1.7, 2.3, q)); if (k > 0 && bed < y) y = lerp(y, bed, k); }
  return y;
}

// ---- the town ------------------------------------------------------------------------------------------------------------
/** Streets as polylines [x, z] with a width. Offsets from the coast line keep them parallel to the beach. */
export function makeStreets() {
  const along = (off, a, b, w, kind) => { const pts = []; for (let z = a; z > b - 1e-9; z -= 0.05) pts.push([shoreSmooth(z) + off, z]); return { pts, w, kind }; };
  const streets = [along(0.17, 0.02, -1.98, 0.026, 'main'), along(0.45, -0.28, -1.95, 0.018, 'street'), along(0.72, -0.5, -1.8, 0.017, 'street')];
  for (const [z, b] of [[-0.42, 0.62], [-0.78, 1.0], [-1.18, 1.02], [-1.56, 0.86], [-1.88, 0.5]]) { const x = shoreSmooth(z) + 0.17; streets.push({ pts: Array.from({ length: 12 }, (_, i) => [x + ((b - 0.17) * i) / 11, z + 0.012 * Math.sin(i * 1.3 + z * 9)]), w: 0.016, kind: 'street' }); }
  // the road up to the safe place
  const x1 = shoreSmooth(-1.18) + 1.02; streets.push({ pts: [[x1, -1.18], [x1 + 0.1, -1.24], [x1 + 0.17, -1.38], [x1 + 0.28, -1.46], [x1 + 0.38, -1.36], [REFUGE.x + 0.02, REFUGE.z - 0.03]].flatMap((p, i, a) => i + 1 < a.length ? [0, 0.25, 0.5, 0.75].map((k) => [lerp(p[0], a[i + 1][0], k), lerp(p[1], a[i + 1][1], k)]) : [p]), w: 0.019, kind: 'main' });
  return streets;
}
const shoreSmooth = (z) => SHORE + 0.2 * bell(z, -1.2, 0.72) + 0.012;
const segDist = (p, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], k = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz), 0, 1); return Math.hypot(p[0] - a[0] - dx * k, p[1] - a[1] - dz * k); };
export function streetDistance(streets, x, z) { let d = 9; for (const s of streets) for (let i = 0; i + 1 < s.pts.length; i++) d = Math.min(d, segDist([x, z], s.pts[i], s.pts[i + 1]) - s.w / 2); return d; }

export const PIER = { z: -1.0, from: 0.05, to: -0.50, w: 0.030, y: 0.027 };   // from, to = distance from the coast line

function roofFor(floors, w, rng) {                                                // 0 = gable, 1 = hipped, 2 = flat; rise = height of the roof
  const roof = floors === 3 ? 2 : rng() < 0.55 ? 0 : rng() < 0.6 ? 1 : 2; return { roof, rise: roof === 2 ? 0.012 : w * (roof ? 0.26 : 0.32) * (0.9 + 0.25 * rng()), annex: roof !== 2 && rng() < 0.4 };
}

/** Everything that stands in the picture. Every house: x, z, yaw (radians), w (along x'), l (along z'), wall height, roof type, seed. */
export function makeTown(seed = 11) {
  const rng = makeRng(seed), streets = makeStreets(), houses = [], trees = [], palms = [], boats = [];
  const free = (x, z, r, gap) => houses.every((h) => Math.hypot(h.x - x, h.z - z) > r + h.r + gap);
  const riverGap = (x, z) => Math.abs(z - RIVER_Z(x));
  for (const s of streets) {
    let len = 0, next = 0.03 + 0.05 * rng();
    for (let i = 0; i + 1 < s.pts.length; i++) {
      const a = s.pts[i], b = s.pts[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz), ux = dx / l, uz = dz / l;
      while (next < len + l) {
        const k = next - len; next += 0.080 + 0.05 * rng() * rng();
        for (const side of [-1, 1]) {
          if (rng() < (s === streets[0] && side > 0 ? 0.66 : s.kind === 'main' ? 0.14 : 0.24)) continue;                       // few houses between the beach road and the sand
          const big = rng(), w = 0.044 + 0.022 * rng(), d = 0.050 + 0.028 * rng(), off = s.w / 2 + 0.010 + w / 2 + 0.012 * rng();
          const x = a[0] + ux * k - uz * side * off, z = a[1] + uz * k + ux * side * off, r = Math.hypot(w, d) / 2, q = x - shoreX(z);
          if (z > -0.10 || q < 0.10 || riverGap(x, z) < 0.13 || streetDistance(streets, x, z) < w * 0.5 + 0.004 || !free(x, z, r, -0.012)) continue;
          const y = coastHeight(x, z); if (Math.abs(coastHeight(x + 0.03, z) - y) + Math.abs(coastHeight(x, z + 0.03) - y) > 0.014) continue;
          const floors = big > 0.90 ? 3 : big > 0.62 ? 2 : 1;
          houses.push({ x, z, yaw: Math.atan2(ux, uz) + (rng() - 0.5) * 0.10, w, l: d, wall: 0.030 * floors + 0.005 * rng(), floors, ...roofFor(floors, w, rng), r, seed: rng() });
        }
      }
      len += l;
    }
  }
  for (const [dx, dz, yaw, w, l] of [[-0.03, 0.10, 0.2, 0.055, 0.075], [0.09, 0.06, 1.2, 0.050, 0.062], [0.10, -0.08, 0.5, 0.052, 0.070]])                                            // houses on the high place
    houses.push({ x: REFUGE.x + dx, z: REFUGE.z + dz, yaw, w, l, wall: 0.030, floors: 1, ...roofFor(1, w, rng), roof: 0, r: Math.hypot(w, l) / 2, seed: rng() });
  const clear = (x, z, r) => houses.every((h) => Math.hypot(h.x - x, h.z - z) > h.r * 0.8 + r) && streetDistance(streets, x, z) > 0.008 && riverGap(x, z) > 0.055;
  for (let n = 0; n < 900 && palms.length < 86; n++) {                         // palms along the beach and between the houses
    const z = -0.06 - 2.05 * rng(), q = rng() < 0.6 ? 0.065 + 0.075 * rng() : 0.15 + 0.8 * rng(), x = shoreX(z) + q;
    if (!clear(x, z, 0.012) || palms.some((p) => Math.hypot(p.x - x, p.z - z) < 0.030)) continue;
    palms.push({ x, z, h: 0.060 + 0.034 * rng(), lean: 0.05 + 0.25 * rng(), yaw: rng() * 6.28, seed: rng() });
  }
  for (let n = 0; n < 14000 && trees.length < 560; n++) {                       // round trees: gardens, river banks, hills
    const z = -0.04 - 3.7 * rng(), x = 2.1 + 2.45 * Math.sqrt(rng()), q = x - shoreX(z); if (q < 0.2) continue;
    const y = coastHeight(x, z), inTown = q < 1.05 && z > -2.1, wood = smooth(-0.22, 0.32, fbm(x * 1.7 + 3, z * 1.7)) * smooth(0.045, 0.10, y), bank = bell(riverGap(x, z), 0.075, 0.03) * 0.7;
    if (rng() > (inTown ? 0.10 : Math.max(wood, bank, 0.05)) || !clear(x, z, inTown ? 0.02 : 0.012)) continue;
    trees.push({ x, z, r: (0.017 + 0.018 * rng()) * (inTown ? 0.9 : 1), seed: rng() });
  }
  // scrub: small bushes around the trees and in patches on the dry slopes
  const shrubs = []; for (const t of trees) for (let n = 0; n < 2; n++) { const a = rng() * 6.28, d = t.r * (1.3 + 1.6 * rng()), x = t.x + Math.cos(a) * d, z = t.z + Math.sin(a) * d; if (rng() < 0.62 && z < -0.03 && x < 4.57 && clear(x, z, 0.01)) shrubs.push({ x, z, r: 0.006 + 0.009 * rng(), seed: rng() }); }
  for (let n = 0; n < 12000 && shrubs.length < 2000; n++) {
    const z = -0.04 - 3.72 * rng(), x = 1.6 + 2.96 * rng(), q = x - shoreX(z); if (q < 0.13) continue; const y = coastHeight(x, z), patch = smooth(-0.05, 0.40, fbm(x * 2.6 + 13, z * 2.6 + 4));
    if (rng() > (q < 1.05 && z > -2.1 ? 0.07 : 0.10 + 0.75 * patch * smooth(0.03, 0.07, y)) || !clear(x, z, 0.012)) continue; shrubs.push({ x, z, r: 0.005 + 0.011 * rng() * rng() + 0.003 * patch, seed: rng() });
  }
  // boats: at anchor in the bay, beside the pier, and two pulled up on the sand
  const b = (x, z, yaw, len, kind) => boats.push({ x, z, yaw, len, kind, seed: rng() });
  for (const [dq, z, yaw, len, kind] of [[-0.20, -0.72, 0.5, 0.085, 1], [-0.33, -0.60, 0.7, 0.070, 0], [-0.25, -1.30, 0.3, 0.078, 0], [-0.38, -1.42, 0.55, 0.100, 1], [-0.17, -1.52, 0.2, 0.060, 0], [-0.46, -0.84, 0.6, 0.092, 1], [-0.30, -1.75, 0.45, 0.066, 0], [-0.54, -1.24, 0.5, 0.075, 0], [-0.12, -0.44, 0.9, 0.058, 0], [-0.42, -0.36, 0.65, 0.082, 1], [-0.24, -0.965, 0.06, 0.066, 0], [-0.36, -1.036, 0.02, 0.080, 1], [0.055, -0.80, 1.35, 0.056, 0], [0.050, -1.38, 1.7, 0.054, 0], [0.058, -0.55, 1.2, 0.052, 0]]) b(shoreX(z) + dq, z, yaw, len, kind);
  const x0 = shoreX(PIER.z) + PIER.to, x1 = shoreX(PIER.z) + PIER.from;
  // What the flood takes: every third low house near the beach, a piece of the pier, some palms. Nobody is in the picture.
  const near = houses.filter((h) => h.floors === 1 && h.x - shoreX(h.z) < 0.52 && h.x < REFUGE.x - 0.4).sort((a, b) => a.x - shoreX(a.z) - 0.35 * a.seed - (b.x - shoreX(b.z) - 0.35 * b.seed)); near.forEach((h, i) => { h.low = true; h.weak = i % 3 === 1 || i === 0; });
  for (const p of palms) p.weak = p.x - shoreX(p.z) < 0.2 && p.seed < 0.3;
  // drifting pieces: planks from those houses and from the pier, branches from the trees. from = house that must break first (-1: free as soon as the water is deep enough)
  const debris = [], piece = (x, z, from, kind, len) => debris.push({ x, z, from, kind, len, yaw: rng() * 6.28, seed: rng() });
  houses.forEach((h, i) => { if (h.weak) for (let n = 0; n < 3; n++) piece(h.x + (rng() - 0.5) * h.w * 0.7, h.z + (rng() - 0.5) * h.l * 0.7, i, 0, 0.024 + 0.026 * rng()); });
  for (let n = 0; n < 9; n++) piece(lerp(x0, x1, 0.35 + 0.3 * rng()), PIER.z + (rng() - 0.5) * 0.03, -2, 0, 0.026 + 0.020 * rng());
  for (let n = 0; n < 60 && debris.length < 64; n++) { const z = -0.15 - 1.9 * rng(), x = shoreX(z) + 0.10 + 0.6 * rng(); if (clear(x, z, 0.006)) piece(x, z, -1, 1, 0.030 + 0.028 * rng()); }
  return { streets, houses, trees, shrubs, palms, boats, debris, pier: { x0, x1, z: PIER.z, w: PIER.w, y: PIER.y, gap: [0.34, 0.63] }, shadowBox: { x: 3.0, y: 0.1, z: -1.35, r: 1.95 } };
}
