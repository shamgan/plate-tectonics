// Checks the generated materials and relief maps in assets/gen (Task 1). Pixels are measured by tools/gen/check.py.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), gen = join(root, 'assets/gen');
const TILES = ['granite_strata', 'basement', 'basalt', 'peridotite', 'asthenosphere', 'cliff', 'scree', 'soil_grass', 'dry_soil', 'sand', 'seabed_mud', 'lava_crust'];
const RELIEF = ['range', 'arc', 'hills', 'abyssal', 'desert', 'plateau', 'rift', 'pillow'];

const files = [...TILES.flatMap((n) => [`${n}_c.webp`, `${n}_n.webp`]), 'snow_n.webp', 'lava_crust_e.webp', 'water_normals.webp', 'smoke.webp',
  ...RELIEF.flatMap((n) => [`${n}.json`, `${n}_h.bin`, `${n}_m.webp`]), 'README.md'];
test('gen: every file exists', () => { for (const f of files) assert.ok(existsSync(join(gen, f)), f); });

// Without python the pixel checks are skipped; with python a failing measurement is a failing test.
let skip = false, R = null;
try { execFileSync('python3', ['-c', 'import cv2, numpy'], { stdio: 'ignore' }); } catch { skip = 'needs python3 with numpy and OpenCV'; }
if (!skip) {
  const tmp = mkdtempSync(join(tmpdir(), 'geosim-'));
  try { R = JSON.parse(execFileSync('python3', ['-B', join(root, 'tools/gen/check.py'), gen, tmp], { encoding: 'utf8', maxBuffer: 1e8 })); } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// tiles and the six shared maps: 6 MB; the two maps of the mid-ocean ridge (only opening.html loads them): 1.3 MB. A page is limited to 12 MB by tools/build.mjs
test('gen: total under 7.3 MB', { skip }, () => assert.ok(R.bytes < 7.3e6, `${R.bytes} bytes`));

test('gen: tile sizes', { skip }, () => {
  for (const n of TILES) for (const k of ['_c', '_n']) assert.deepEqual(R.tiles[n + k].shape, [1024, 1024, 3], n + k);
  assert.deepEqual(R.tiles.snow_n.shape, [1024, 1024, 3]);
  for (const n of ['water_normals', 'smoke']) assert.deepEqual(R.tiles[n].shape, [512, 512, 3], n);
});

test('gen: no seam: the jump across a tile border is not larger than an ordinary jump inside', { skip }, () => {
  for (const [n, t] of Object.entries(R.tiles)) for (const a of ['x', 'y']) {
    const [edge, mean, , two] = t.seam[a];       // `two`: between pixels two apart, the resolution at which WebP stores colour; 4 of 255 is its own pixel error
    assert.ok(edge <= Math.max(two, 4), `${n} ${a}: border ${edge.toFixed(2)}, inside ${mean.toFixed(2)}, two apart ${two.toFixed(2)}`);
    if (n.endsWith('_c')) assert.ok(edge <= Math.max(mean * 1.05, 3),     // stricter for colour: at the inside level, or under 3 of 255 (about one L*, not visible)
      `${n} ${a}: border ${edge.toFixed(2)}, inside ${mean.toFixed(2)}`);
  }
});

test('gen: tiles are evenly lit and normals are level', { skip }, () => {
  for (const [n, t] of Object.entries(R.tiles)) {
    if (t.uneven !== undefined && n !== 'granite_strata_c') assert.ok(t.uneven < 3.2, `${n}: areas differ by ${t.uneven.toFixed(1)} L*`);   // bedded crust is striped on purpose
    if (t.meanNormal) for (const v of t.meanNormal) assert.ok(Math.abs(v) < 0.03, `${n}: mean normal ${t.meanNormal}`);
    if (t.overlong) assert.ok(t.overlong < 0.001, n);
  }
});

test('gen: the five rocks of the section differ in lightness, also for colour-blind viewers', { skip }, () => {
  for (const [kind, L] of Object.entries(R.ladder)) for (let i = 1; i < L.length; i++) assert.ok(L[i] - L[i - 1] > 8, `${kind}: ${R.rocks[i - 1]} ${L[i - 1].toFixed(0)}, ${R.rocks[i]} ${L[i].toFixed(0)}`);
});

test('gen: relief maps span 0..1 and repeat along strike', { skip }, () => {
  for (const n of RELIEF) {
    const r = R.relief[n], [edge, mean, p99] = r.seamZ;
    assert.ok(r.min < 0.001 && r.max > 0.999, `${n}: ${r.min} .. ${r.max}`);
    assert.ok(r.levels > 0.73 * 2 ** r.meta.bits, `${n}: ${r.levels} levels`);
    assert.ok(edge <= Math.max(p99, mean * 1.05), `${n} z: border ${edge.toFixed(1)}, inside mean ${mean.toFixed(1)}`);
    assert.ok(r.smoothing < 0.5, `${n}: smoothing moved a height by ${r.smoothing} levels`);
    if (r.meta.periodicX) { const [e, m, p] = r.seamX; assert.ok(e <= Math.max(p, m * 1.05), `${n} x: border ${e.toFixed(1)}, inside ${m.toFixed(1)}`); }
    else assert.ok(r.edgeX < 0.002, `${n}: height ${r.edgeX} at the x edge`);
    assert.deepEqual(r.aux, [1024, 1024, 3]);
  }
});

test('gen: rivers drain and branch', { skip }, () => {
  for (const n of ['range', 'arc', 'hills', 'desert', 'plateau']) {
    const r = R.relief[n];
    assert.ok(r.pits < 0.01, `${n}: ${(100 * r.pits).toFixed(2)} % of the cells are closed pits`);
    assert.ok(r.river > 0.01 && r.river < 0.25, `${n}: ${(100 * r.river).toFixed(1)} % river cells`);
  }
});

if (R && process.env.VERBOSE) console.log(JSON.stringify(R, null, 1));
