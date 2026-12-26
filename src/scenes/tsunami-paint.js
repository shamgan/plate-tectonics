// Draws the ground plan of the town in two pictures: `colour` (what the ground looks like: roads, yards, fields) and `mask` (red = how far that colour
// replaces the natural ground, green = shade close to walls and trees, blue = furrows of a field). Read by src/engine/shore.js.
import { makeRng } from '../kin/util.js';

export const PAINT_BOX = [1.6, 4.6];
const ROAD = [118, 112, 104], LANE = [142, 130, 112], YARDS = [[176, 160, 130], [160, 146, 114], [112, 122, 74], [124, 130, 84], [168, 150, 118]], FIELDS = [[104, 122, 62], [128, 138, 74], [150, 142, 88], [168, 148, 100], [134, 112, 80], [92, 112, 58], [146, 128, 92]];
export function paintTown(town) {
  return (colour, mask, X, Y, k) => {
    const rng = makeRng(3), rgb = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`, both = [colour, mask];
    for (const g of both) g.lineJoin = g.lineCap = 'round';
    // fields between the town and the hills, and behind the river
    for (const [x0, x1, z0, z1, nx, nz] of [[2.98, 3.30, -0.10, -0.86, 2, 5], [3.05, 3.34, -1.50, -2.05, 2, 4], [2.42, 3.25, -2.42, -2.62, 5, 1], [2.45, 3.1, -3.25, -3.72, 4, 3]]) for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const a = x0 + ((x1 - x0) * i) / nx, b = x0 + ((x1 - x0) * (i + 1)) / nx, c = z0 + ((z1 - z0) * j) / nz, d = z0 + ((z1 - z0) * (j + 1)) / nz, s = 0.05 * Math.sin(a * 9 + c * 5), w = () => (rng() - 0.5) * 0.014, m = 0.006, field = FIELDS[Math.floor(rng() * FIELDS.length)]; if (rng() < 0.14) continue;
      const P = [[a + m + s + w(), c - m + w()], [b - m + s + w(), c - m + w()], [b - m + s + w(), d + m + w()], [a + m + s + w(), d + m + w()]], path = (g) => { g.beginPath(); P.forEach((p, n) => (n ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])))); g.closePath(); g.fill(); };
      colour.fillStyle = rgb(field); path(colour); mask.fillStyle = `rgb(${200 + Math.round(40 * rng())},0,${120 + Math.round(120 * rng())})`; path(mask);
    }
    const plate = (g, h, grow, style, blur = 0) => { g.save(); g.translate(X(h.x), Y(h.z)); g.rotate(h.yaw); g.fillStyle = style; if (blur) { g.shadowColor = style; g.shadowBlur = blur * k; } const w = (h.w + grow * 2) * k, l = (h.l + grow * 2) * k; g.fillRect(-w / 2, -l / 2, w, l); g.restore(); };
    const lines = (g, s, width, style) => { g.strokeStyle = style; g.lineWidth = width * k; g.beginPath(); s.pts.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])))); g.stroke(); };
    // yards, verges, roads
    for (const h of town.houses) { const grow = 0.016 + 0.016 * h.seed; plate(colour, h, grow + 0.02, rgb(YARDS[Math.floor(h.seed * 4.99)])); plate(mask, h, grow, 'rgb(205,0,0)', 0.010); }
    for (const s of town.streets) { lines(colour, s, s.w + 0.05, rgb(LANE)); lines(mask, s, s.w + 0.016, 'rgb(190,0,0)'); }
    for (const s of town.streets) { lines(colour, s, s.w, rgb(s.kind === 'main' ? ROAD : LANE)); lines(colour, s, s.w * 0.86, rgb(s.kind === 'main' ? ROAD : LANE)); lines(mask, s, s.w, 'rgb(255,0,0)'); }
    // shade where walls and trunks meet the ground
    mask.globalCompositeOperation = 'lighter';
    for (const h of town.houses) { plate(mask, h, 0.001, 'rgb(0,115,0)', 0.010); plate(mask, h, -0.002, 'rgb(0,76,0)', 0.004); }
    for (const [x, z, r0] of [...town.trees.map((q) => [q.x, q.z, q.r]), ...town.shrubs.map((q) => [q.x, q.z, q.r * 1.1]), ...town.palms.map((q) => [q.x, q.z, 0.012])]) { const r = r0 * k * 1.15, q = mask.createRadialGradient(X(x), Y(z), 0, X(x), Y(z), r); q.addColorStop(0, 'rgb(0,107,0)'); q.addColorStop(1, 'rgb(0,0,0)'); mask.fillStyle = q; mask.fillRect(X(x) - r, Y(z) - r, 2 * r, 2 * r); }
  };
}
