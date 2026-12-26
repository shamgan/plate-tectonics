// The photo tiles, in the order of the layers of the texture arrays. GLSL sees them as constants M_STRATA, M_BASEMENT, ...
// Every tile is assets/gen/<file>_c.webp (colour) and <file>_n.webp (red, green = normal, blue = roughness). See assets/gen/README.md.
export const MATERIALS = [
  ['STRATA', 'granite_strata'], ['BASEMENT', 'basement'], ['BASALT', 'basalt'], ['PERIDOTITE', 'peridotite'], ['ASTHENO', 'asthenosphere'], ['CLIFF', 'cliff'],
  ['SCREE', 'scree'], ['GRASS', 'soil_grass'], ['DRYSOIL', 'dry_soil'], ['SAND', 'sand'], ['MUD', 'seabed_mud'], ['LAVA', 'lava_crust'],
].map(([key, file]) => ({ key, color: `assets/gen/${file}_c.webp`, normal: `assets/gen/${file}_n.webp` }));

/** Relief maps a scene can ask for by name (scene.relief). Only the maps that the scene uses are loaded. */
export const reliefFiles = (name) => ({ meta: `assets/gen/${name}.json`, height: `assets/gen/${name}_h.bin`, aux: `assets/gen/${name}_m.webp` });

export const materialDefines = () => MATERIALS.map((m, i) => `#define M_${m.key} ${i}.0\n#define MEAN_${m.key} uMean[${i}]`).join('\n') + `\nuniform vec3 uMean[${MATERIALS.length}];\n`;
