import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load, moreNames, simulationPages } from '../tools/build.mjs';

const names = (code) => moreNames(code, code.indexOf(' ', code.indexOf('const')) + 1);
async function joined(files) {                                               // reads main.js and the small modules around it, in a folder of its own
  const dir = await mkdtemp(join(tmpdir(), 'build-')); for (const [n, c] of Object.entries(files)) await writeFile(join(dir, n), c);
  try { const order = []; await load(join(dir, 'main.js'), undefined, order, new Map()); return order; } finally { await rm(dir, { recursive: true }); }
}

test('finds every further name of a declaration and nothing else', () => {
  assert.deepEqual(names('export const A = 6, B = 1024;'), ['B']); assert.deepEqual(names('export const A = f(1, 2), B = [3, 4], C = { x: 1, y };\nconst d = 1, e = 2;'), ['B', 'C']);
  assert.deepEqual(names("export const s = 'a, b = 1; c', t = `x, ${g(1, { a: 2 })}, y`;"), ['t']); assert.deepEqual(names('export const r = /[,;"/]+, x = /g, q = 2;'), ['q']);
  assert.deepEqual(names('export const f = (a, b) => (a < b ? a : b);\nexport const g = 1;'), []); assert.deepEqual(names('export const o = {\n  a: 1, // one, two\n  b: 2, /* c, d */\n};'), []);
  assert.deepEqual(names('export const a = 1\nfoo(b, c)'), []); assert.deepEqual(names('export const a = 1,\n  // note\n  b = 2;'), ['b']); assert.deepEqual(names('export const k = x / 2, m = y / 3;'), ['m']);
});
test('the mistake that hid the magma stops the build: several names in one exported declaration', () => assert.rejects(joined({ 'main.js': "import { MAX_Q } from './f.js';\nMAX_Q;", 'f.js': 'export const MAX_Q = 6, MAX_M = 1024;' }), /several names \(also MAX_M\)/));
test('a name that the other module does not export stops the build', async () => {
  await assert.rejects(joined({ 'main.js': "import { gone as here } from './f.js';\nhere;", 'f.js': 'export const other = 1;' }), /f\.js does not export "gone"/);
  await assert.rejects(joined({ 'main.js': "import * as F from './f.js';\nconsole.log(F.other, F.gone);", 'f.js': 'export const other = 1;' }), /does not export "gone"/);
  await assert.rejects(joined({ 'main.js': "export { gone } from './f.js';", 'f.js': 'export const other = 1;' }), /does not export "gone"/);
});
test('names passed on through other modules are found', async () => {
  const order = await joined({ 'main.js': "import * as F from './f.js';\nimport { deep } from './f.js';\n// F.nothing\nF.other + deep;", 'f.js': "export * from './g.js';\nexport { other } from './g.js';", 'g.js': 'export const other = 1;\nexport function deep() {}' }); assert.equal(order.length, 3);
});
test('all simulation pages pass the guard', async () => {
  for (const p of await simulationPages()) { const file = fileURLToPath(new URL('../' + p, import.meta.url)), code = (await readFile(file, 'utf8')).match(/<script type="module">([\s\S]*?)<\/script>/)[1], order = []; await load(file + '.js', code, order, new Map()); assert.ok(order.length > 20, p); }
});
