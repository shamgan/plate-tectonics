// Quality tiers. The pixel ratio is adjusted on top of this while the simulation runs (see Engine.adapt).
export const TIERS = {
  low: { height: 1024, mesh: 384, material: 512, relief: 512, anisotropy: 4, sunSteps: 20, aoDirs: 5, waterSteps: 9, plumeSteps: 20, melt: 512, samples: 2, dprMax: 1.5 },
  high: { height: 2048, mesh: 640, material: 1024, relief: 1024, anisotropy: 4, sunSteps: 27, aoDirs: 6, waterSteps: 14, plumeSteps: 40, melt: 1024, samples: 4, dprMax: 2 },
  film: { height: 4096, mesh: 1536, material: 1024, relief: 1024, anisotropy: 16, sunSteps: 48, aoDirs: 14, waterSteps: 24, plumeSteps: 72, melt: 1536, samples: 4, dprMax: 2 },
};
export function pickTier() {
  const asked = new URLSearchParams(location.search).get('q'); if (TIERS[asked]) return asked;
  const phone = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820;
  return phone || (navigator.deviceMemory && navigator.deviceMemory <= 4) ? 'low' : 'high';
}

/**
 * What is given up, one after another, when frames take too long; taken back in the opposite order when there is time to spare.
 * steps = share of the samples used for shadows, water and smoke; half = height map and ground grid at half size; ratio = pixels per CSS pixel.
 */
export const LADDER = [
  { steps: 1, half: false, ratio: 1 }, { steps: 0.62, half: false, ratio: 1 }, { steps: 0.62, half: false, ratio: 0.85 }, { steps: 0.62, half: true, ratio: 0.85 },
  { steps: 0.62, half: true, ratio: 0.72 }, { steps: 0.5, half: true, ratio: 0.6 }, { steps: 0.5, half: true, ratio: 0.5 },
];
