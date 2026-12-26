// node tools/gen/decode.mjs <gen dir> <name> <out.f32> [levels]   heights as float32 (or raw uint16 levels), for the contact sheet and the checks
import { readFileSync, writeFileSync } from 'node:fs';
import { decodeLevels, decodeRelief } from '../../src/engine/relief-decode.js';
const [dir, name, out, levels] = process.argv.slice(2);
const meta = JSON.parse(readFileSync(`${dir}/${name}.json`)), bin = new Uint8Array(readFileSync(`${dir}/${name}_h.bin`));
const t = performance.now(), h = levels ? decodeLevels(bin, meta) : decodeRelief(bin, meta);
if (process.env.VERBOSE) console.log(name, 'decoded in', Math.round(performance.now() - t), 'ms');
writeFileSync(out, Buffer.from(h.buffer, h.byteOffset, h.byteLength));
