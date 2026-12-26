// Allocates the arrays that a scene fills every frame. See the scene contract in docs/plan.md.
export const PROFILE_N = 512;
export const MAX_QUAKES = 6;
export const MAX_MELT = 1024;
export function makeFrame(scene) {
  const { bodies = [], melt = [], quakes = 0, plumes = 0, marks = 0, stones = 0 } = scene.spec;
  if (quakes > MAX_QUAKES) throw new Error(`${scene.id}: at most ${MAX_QUAKES} earthquakes at one time`);
  if (melt.reduce((n, m) => n + m.max, 0) > MAX_MELT) throw new Error(`${scene.id}: at most ${MAX_MELT} melt points`);
  return {
    profile: new Float32Array(PROFILE_N * 4 * 3),
    bodies: bodies.map((b) => ({ id: b.id, material: b.material, nx: b.nx, ny: b.ny, pos: new Float32Array(b.nx * b.ny * 2), mat: new Float32Array(b.nx * b.ny * 4), tex: b.tex ? new Float32Array(b.nx * b.ny * 2) : null })),
    melt: melt.map((m) => ({ kind: m.kind, pts: new Float32Array(m.max * 3), count: 0, intensity: 0 })),
    quakes: Array.from({ length: quakes }, () => ({ x: 0, y: 0, z: 0, age: 0, size: 0 })),
    plumes: Array.from({ length: plumes }, () => ({ x: 0, z: 0, strength: 0, seed: 0 })),
    marks: Array.from({ length: marks }, () => ({ x: 0, y: 0, size: 0 })),       // permanent dots at past earthquake foci
    stones: Array.from({ length: stones }, () => ({ x: 0, y: 0, z: 0, r: 0.1, num: 0, heat: 0, room: 9, size: 0 })),       // marked rocks (heat 1 = still lava, room = largest size allowed); the engine sets y (ground) and size (as drawn)
    water: { level: 0 },
  };
}
