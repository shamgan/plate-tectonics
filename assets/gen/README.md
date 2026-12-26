# assets/gen: relief maps and material tiles

Everything here is generated: `tools/gen/make.sh` (all), or `make.sh relief | materials | sheet`. Do not edit by hand.
Look at `shots/materials.jpg` (contact sheet), `shots/relief_<name>.jpg` and `shots/relief_views.jpg` after a run.
World units: 1 unit = 100 km. Sources and licences: `assets/CREDITS.md`.

## Relief maps

`range`, `arc`, `hills`, `abyssal`, `desert`, `plateau`, `rift`, `pillow`. Three files each:

| file | content |
|---|---|
| `<name>_h.bin` | height, 1024 x 1024, 12 bits, lossless, own small format |
| `<name>.json` | what the decoder and the shader need (below) |
| `<name>_m.webp` | 1024 x 1024 companion map, R = flow, G = sky view, B = sediment |

**Size and direction.** Column = x (along plate motion), row = z (strike). The map covers `sizeX` 7 units by `sizeZ` 3.5 units, so a
texel is 0.0068 units in x and 0.0034 in z: **texels are not square**, use both sizes when you compute normals.
All maps repeat along z. `periodicX: true` maps (`hills`, `abyssal`, `desert`, `plateau`) also repeat along x. `range` and `arc` do not: they fall to
exactly 0 with zero slope at both x edges, so clamp them there (or stop sampling) and they can stand anywhere on a plate.

    u = 0.5 + (matX - centreX) / sizeX        v = fract((z - uz) / sizeZ)

**Decode.**

    import { decodeRelief } from 'src/engine/relief-decode.js';
    const h = decodeRelief(new Uint8Array(buffer), meta);    // Float32Array, 0..1, index = row * 1024 + column, about 0.1 s

    heightInUnits = (h - meta.baseLevel) * meta.heightUnits * k      // k = 1 gives the slopes of the simulation

It is not an image on purpose: Firefox and Safari add noise to canvas pixels in private windows, which would wreck the heights.
Upload as R32F (`OES_texture_float_linear` for filtering) or as two 8-bit channels and filter by hand. Do **not** use half floats: above
0.5 their step is 1/2048, coarser than the data, and shows as terraces. `decodeRelief` also relaxes flat ground by less than half a step, so
that 4096 levels do not show under a low sun; `decodeLevels` gives the raw integers.

| json field | meaning |
|---|---|
| `heightUnits` | height of 1.0 above 0.0 in world units, with the slopes the erosion model produced (steepest 1 %: 57 degrees in `range`, 43 in `arc`, 23 in `hills`) |
| `baseLevel` | map value of the reference surface: 0 for land maps (river or plain level), 0.46 for `abyssal` (faults go down as well as up) |
| `mean` | mean map value; subtract it if the layer must not raise the plate on average |
| `coef`, `bits` | decoder parameters |

**Companion map** (lossy WebP, use it directly as a texture, linear colour space, no sRGB decoding):

- R, flow accumulation: `area = 2e-4 * 10^(4.7 R)` square units drain through the texel. R > 0.3 is a stream, R > 0.6 a river. Good for water, gully colour, green valley floors.
- G, sky view (large-scale ambient occlusion): 1 = open plain, about 0.4 in deep canyons. Multiply the sky light with it.
- B, sediment: `thickness = 0.01 * B / (1 - B)` units. High on fans, valley floors, lakes, sea-floor ponds. Blend scree, sand or grass here, rock where it is 0.

| map | what is where |
|---|---|
| `range` | main divide wanders around u = 0.50 to 0.57, highest summits at (u, v) = (0.54, 0.66), (0.57, 0.38), (0.50, 0.58), (0.54, 0.04). Steeper on the left (trench) side. Mountains between u = 0.20 and 0.86, gravel fans and piedmont outside |
| `arc` | nine edifices of different age on an eroded basement, table below |
| `hills` | soft, soil-covered land; two valley floors run along strike near u = 0.25 and 0.75 |
| `abyssal` | tilted fault blocks along strike, seamounts with small craters at (0.41, 0.71) the largest, (0.89, 0.84), (0.14, 0.18), (0.72, 0.37), (0.36, 0.84) |
| `desert` | dissected, layered escarpment u < 0.35, gravel fans, playa (dry lake, height 0) around u = 0.65, lower range u > 0.9; two marl badland hills at (0.44, 0.30) and (0.79, 0.67). The widest smooth ground for a road is u = 0.45 to 0.60 |
| `rift` | young sea floor beside a spreading axis; x grows AWAY from the axis. Great normal faults step down toward the axis (to the left), their blocks lean back outward, small volcanoes and lava mounds between them. Periodic in x. 11 bits. Smooth places: (0.207, 0.582), (0.535, 0.578) |
| `pillow` | hummocky lava of the axis itself: mounds, collapse pits, open cracks, no faults. Periodic in x. 11 bits |
| `plateau` | ranges and closed basins with fans; lake floors are height 0. Add it on top of a high surface |

`arc` volcanoes (centre u, v; map height at the top):

| u | v | height | |
|---|---|---|---|
| 0.536 | 0.093 | 1.00 | large young stratovolcano, small crater |
| 0.458 | 0.689 | 0.79 | stratovolcano, deep radial gullies |
| 0.497 | 0.766 | 0.69 | young cone with crater, twin of the one above |
| 0.483 | 0.477 | 0.66 | caldera, 0.5 units wide, younger cone inside; the height is the rim |
| 0.539 | 0.309 | 0.56 | breached crater, open toward -x |
| 0.485 | 0.246 | 0.47 | old, gutted |
| 0.455 | 0.869 | 0.47 | old, gutted |
| 0.518 | 0.617 | 0.32 | small eroded cone |
| 0.539 | 0.914 | 0.21 | small dome with crater |

How they are made (`tools/gen/lem.c`, `relief.c`): a landscape-evolution model on 2048 x 1024 square cells: priority-flood drainage, multiple-flow routing,
implicit stream-power incision, critical slopes, sediment routing with fan building, hillslope diffusion, rock belts of different strength.
`abyssal` is a sum of 150 normal faults, seamounts, talus and a sediment drape, without rivers. Volcano edifices, fault throws, trunk rivers
and the cones of the large desert fans are placed by rule; their dissection is simulated.

## Material tiles

1024 x 1024, seamless in both directions, evenly lit, made from photographs. Two files each:

- `<name>_c.webp`: colour, sRGB.
- `<name>_n.webp`: R = normal x, G = normal y (+y = up in the picture, OpenGL style), B = roughness. `n = (2R - 1, 2G - 1, sqrt(1 - x^2 - y^2))`. Linear, no sRGB decoding.

`L*` is the mean lightness. The five rocks of the cut face form a ladder with steps of at least 9, so they stay apart without colour vision:
basalt 19, asthenosphere 30, peridotite 42, basement 55, granite_strata 73. Keep that order when you light and tint them.

| tile | L* | use | orientation | suggested tile size (units) |
|---|---|---|---|---|
| `granite_strata` | 73 | continental crust, 13 beds per tile | beds along s, up = up | 0.8 to 1.0 |
| `basement` | 55 | lower continental crust, folded gneiss | bands along s | 1.0 |
| `basalt` | 19 | oceanic crust, upright dike fabric | up = up (d axis) | 0.6 to 0.8 |
| `peridotite` | 42 | lithospheric mantle | free | 1.4 |
| `asthenosphere` | 30 | warm rock with a flow fabric, no glow | flow along x | 2.0 |
| `cliff` | 50 | exposed mountain rock | up = up on steep faces | 0.5 |
| `scree` | 53 | talus, gravel fans | free | 0.35 |
| `soil_grass` | 39 | vegetated ground from high above | free | 0.8 |
| `dry_soil` | 66 | dry ground, marl | free | 0.5 |
| `sand` | 73 | beach, dunes | free | 0.4 |
| `seabed_mud` | 46 | sea floor, shelf | free | 0.6 |
| `lava_crust` | 15 | cooled lava | free | 0.3 |

- `lava_crust_e.webp`, 512 x 512 grey: where cracks still glow. Multiply by an orange emission and by the scene's heat.
- `snow_n.webp`: normal and roughness only (drifts and sastrugi along x), the colour is up to the shader. Suggested size 0.5.
- `water_normals.webp`, 512 x 512: one frame of a wind sea travelling along +x. R, G = normal x, y, B = wave height (0.5 = mean level). Scroll two copies at different scale and speed.
- `smoke.webp`, 512 x 512: R = large billows, G = cauliflower detail, B = torn wisps. For example `density = R - 0.45 (1 - G) - 0.15 B`.

A single tile repeats visibly when more than about three copies are in view (all photographs do): vary it in the shader, for example with a second
copy at another scale and offset, blended by low-frequency noise. Use mipmaps and anisotropic filtering.
