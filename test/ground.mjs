// The real ground of a scene in Node: smooth profile plus relief maps, with the engine's own formula (HeightField.heightAt). Used by tests.
import { readFileSync } from 'node:fs';
import { HeightField } from '../src/engine/heightfield.js';
import { makeRelief } from '../src/engine/assets.js';
import { decodeRelief } from '../src/engine/relief-decode.js';
import { strikePhases } from '../src/kin/strike.js';

const file = (name) => readFileSync(new URL(`../assets/gen/${name}`, import.meta.url)), maps = new Map();
function reliefMap(name) {
  if (!maps.has(name)) {
    const meta = JSON.parse(file(name + '.json')), h = decodeRelief(new Uint8Array(file(name + '_h.bin')), meta);
    const q = Uint16Array.from(h, (v) => Math.round(Math.min(Math.max(v, 0), 1) * 65535));
    maps.set(name, { ...makeRelief(q, meta.width, meta.height, new Uint8Array(4), 1, 1, 512, meta.periodicX), meta });
  }
  return maps.get(name);
}
/** Returns height(frame, x, z) for a scene. */
export function groundOf(scene) {
  const self = Object.create(HeightField.prototype);                          // only the parts that heightAt reads, no graphics
  Object.assign(self, { block: scene.block, strike: strikePhases(scene.strike), reef: scene.reef || 0, layers: ['A', 'B', 'C', 'D', 'E'].map((n) => scene.relief[n] && { ...scene.relief[n], map: reliefMap(scene.relief[n].map) }) });
  return (frame, x, z) => self.heightAt(frame, x, z);
}
