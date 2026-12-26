// Loads the photo materials and relief maps. In the single-file build the pictures are inlined: window.__ASSETS maps a path to a data URI.
import * as THREE from '../../lib/three.module.js';
import { decodeRelief } from './relief-decode.js';

export const assetURL = (path) => (typeof window !== 'undefined' && window.__ASSETS && window.__ASSETS[path]) || path;

async function bytes(path) {
  const url = assetURL(path);
  if (url.startsWith('data:')) return Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0));       // fetch() is not allowed everywhere on file:// pages
  const r = await fetch(url); if (!r.ok) throw new Error('Cannot load ' + path); return new Uint8Array(await r.arrayBuffer());
}
async function pixels(path, size) {
  const img = new Image(); img.decoding = 'async'; img.src = assetURL(path);
  try { await img.decode(); } catch (e) { throw new Error('Cannot load ' + path); }
  const w = size || img.naturalWidth, h = size || img.naturalHeight;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, w, h);
  return { data: g.getImageData(0, 0, w, h).data, w, h };
}

const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** All photo tiles in two texture arrays: colour (sRGB) and (normal x, normal y, brightness as a stand-in for height, roughness). Also the mean colour of each tile. */
export async function loadMaterials(list, size, anisotropy, onProgress) {
  const n = list.length, layer = size * size * 4, alb = new Uint8Array(layer * n), nrm = new Uint8Array(layer * n), means = [];
  for (let i = 0; i < n; i++) {
    const m = list[i], o = layer * i, a = await pixels(m.color, size), q = await pixels(m.normal, size); alb.set(a.data, o);
    let r = 0, g = 0, b = 0, c = 0;
    for (let k = 0; k < layer; k += 4 * 97) { r += toLinear(a.data[k] / 255); g += toLinear(a.data[k + 1] / 255); b += toLinear(a.data[k + 2] / 255); c++; }
    means.push(new THREE.Vector3(r / c, g / c, b / c));
    for (let k = 0; k < layer; k += 4) {
      nrm[o + k] = q.data[k]; nrm[o + k + 1] = q.data[k + 1]; nrm[o + k + 3] = q.data[k + 2];
      nrm[o + k + 2] = (a.data[k] * 54 + a.data[k + 1] * 183 + a.data[k + 2] * 19) >> 8;
    }
    onProgress && onProgress((i + 1) / n);
  }
  const make = (data, srgb) => {
    const t = new THREE.DataArrayTexture(data, size, size, n);
    t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = anisotropy; t.needsUpdate = true;
    t.onUpdate = () => { t.image.data = null; };                            // the copy on the graphics card is enough
    return t;
  };
  return { albedo: make(alb, true), normal: make(nrm, false), means };
}

/**
 * Relief map as a texture plus a function for the processor. q = heights as 16-bit integers (W x H, x across the range, y along the coast),
 * aux = RGBA picture of the same proportions: red = flow accumulation, green = cavity.
 */
export function makeRelief(q, W, H, aux, aw, ah, maxSize, periodicX = false) {
  const step = Math.max(1, Math.round(H / maxSize)), w = Math.floor(W / step), h = Math.floor(H / step);
  const half = THREE.DataUtils.toHalfFloat, data = new Uint16Array(w * h * 4), f = new Float32Array(w * h);
  const byte = Uint16Array.from({ length: 256 }, (_, i) => half(i / 255));
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const v = q[j * step * W + i * step], o = j * w + i, a = (Math.floor(((j + 0.5) / h) * ah) * aw + Math.floor(((i + 0.5) / w) * aw)) * 4;
    // Half floats have 11 bits. A coarse part plus a fine part keeps all 16 bits, also after linear filtering.
    const hi = v & ~127, lo = v & 127; f[o] = v / 65535;
    data[o * 4] = half(hi / 65535); data[o * 4 + 1] = half(lo / 65535); data[o * 4 + 2] = byte[aux[a]]; data[o * 4 + 3] = byte[aux[a + 1]];
  }
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true;
  const sample = (u, v) => {
    u = periodicX ? u - Math.floor(u) : Math.min(Math.max(u, 0), 1);
    v -= Math.floor(v);
    const x = Math.min(Math.max(u * w - 0.5, 0), w - 1.001), y = (v * h - 0.5 + h) % h, i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, i1 = Math.min(i + 1, w - 1), j1 = (j + 1) % h;
    return (f[j * w + i] * (1 - fx) + f[j * w + i1] * fx) * (1 - fy) + (f[j1 * w + i] * (1 - fx) + f[j1 * w + i1] * fx) * fy;
  };
  return { texture: t, width: w, height: h, sample };
}

export async function loadRelief(files, maxSize) {
  const [json, bin, aux] = await Promise.all([bytes(files.meta), bytes(files.height), pixels(files.aux)]), meta = JSON.parse(new TextDecoder().decode(json));
  const h = decodeRelief(bin, meta), q = new Uint16Array(h.length); for (let i = 0; i < h.length; i++) q[i] = Math.round(Math.min(Math.max(h[i], 0), 1) * 65535);
  return Object.assign(makeRelief(q, meta.width, meta.height, aux.data, aux.w, aux.h, maxSize, meta.periodicX), { meta });
}

/** Tileable soft noise: r, g fractal, b ridged, a grain. Deterministic. */
export function makeNoiseTexture(size = 256) {
  let seed = 12345; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const lattice = (n) => Float32Array.from({ length: n * n }, rnd);
  const channel = (start, octaves, ridged) => {
    const out = new Float32Array(size * size); let amp = 1, sum = 0;
    for (let o = 0, n = start; o < octaves; o++, n *= 2, amp *= 0.52) {
      const g = lattice(n); sum += amp;
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const fx = (x / size) * n, fy = (y / size) * n, i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
        const a = u * u * u * (u * (u * 6 - 15) + 10), b = v * v * v * (v * (v * 6 - 15) + 10), i1 = (i + 1) % n, j1 = (j + 1) % n;
        let q = (g[j * n + i] * (1 - a) + g[j * n + i1] * a) * (1 - b) + (g[j1 * n + i] * (1 - a) + g[j1 * n + i1] * a) * b;
        if (ridged) q = 1 - Math.abs(q * 2 - 1);
        out[y * size + x] += q * amp;
      }
    }
    let lo = 9, hi = -9; for (const q of out) { lo = Math.min(lo, q); hi = Math.max(hi, q); }
    return out.map((q) => (q - lo) / (hi - lo));
  };
  const r = channel(5, 6), g = channel(6, 6), b = channel(6, 5, true), d = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) { d[i * 4] = r[i] * 255; d[i * 4 + 1] = g[i] * 255; d[i * 4 + 2] = b[i] * 255; d[i * 4 + 3] = rnd() * 255; }
  const t = new THREE.DataTexture(d, size, size, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

/** Tileable 3-D noise for smoke: soft billows with cauliflower edges. */
export function makeSmokeTexture(size = 48) {
  let seed = 777; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const acc = new Float32Array(size ** 3); let amp = 1;
  for (const cells of [4, 8, 16]) {
    const c3 = cells ** 3, px = new Float32Array(c3), py = new Float32Array(c3), pz = new Float32Array(c3);
    for (let i = 0; i < c3; i++) { px[i] = rnd(); py[i] = rnd(); pz[i] = rnd(); }
    for (let z = 0; z < size; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells, fy = (y / size) * cells, fz = (z / size) * cells, ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz); let best = 9;
      for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        const q = (((iz + c + cells) % cells) * cells + ((iy + b + cells) % cells)) * cells + ((ix + a + cells) % cells);
        const dx = ix + a + px[q] - fx, dy = iy + b + py[q] - fy, dz = iz + c + pz[q] - fz, d = dx * dx + dy * dy + dz * dz; if (d < best) best = d;
      }
      acc[(z * size + y) * size + x] += amp * (1 - Math.min(Math.sqrt(best), 1));
    }
    amp *= 0.5;
  }
  let lo = 9, hi = -9; for (const q of acc) { lo = Math.min(lo, q); hi = Math.max(hi, q); }
  const t = new THREE.Data3DTexture(Uint8Array.from(acc, (q) => ((q - lo) / (hi - lo)) * 255), size, size, size);
  t.format = THREE.RedFormat; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}
