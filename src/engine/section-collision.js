// Rock of the collision scene, for the cut face: two continents with different beds, thrust faults, the dark seam between the plates, the scrap of ocean
// floor and the mud of the closing sea. Compiled only for bodies with one of these materials (see section.js), so other scenes do not pay for it.
export const COLLISION_KIND = { collisionA: 10, collisionB: 11, collisionScrap: 12, collisionSeam: 13, collisionMud: 14 };

export const COLLISION_ROCK = /* glsl */`
/** Colour of the beds, k = 0 at the old land surface .. 1 at the base of the beds. Every bed keeps its colour through all sheets, so an offset can be seen. */
vec3 bedsA(float k) {                                                          // left continent: warm sandstone, limestone and shale
  vec3 c = vec3(0.470, 0.352, 0.225);
  c = mix(c, vec3(0.300, 0.160, 0.108), smoothstep(0.125, 0.140, k));          // red sandstone
  c = mix(c, vec3(0.485, 0.420, 0.318), smoothstep(0.255, 0.268, k));          // pale limestone
  c = mix(c, vec3(0.176, 0.148, 0.150), smoothstep(0.420, 0.432, k));          // dark shale
  c = mix(c, vec3(0.450, 0.330, 0.215), smoothstep(0.505, 0.520, k));          // buff sandstone
  c = mix(c, vec3(0.505, 0.455, 0.380), smoothstep(0.665, 0.680, k));          // white quartzite
  c = mix(c, vec3(0.262, 0.190, 0.150), smoothstep(0.790, 0.805, k));          // brown slate
  return c;
}
vec3 bedsB(float k) {                                                          // right continent: cool grey and green beds, thicker
  vec3 c = vec3(0.270, 0.292, 0.262);
  c = mix(c, vec3(0.385, 0.398, 0.385), smoothstep(0.180, 0.200, k));          // grey limestone
  c = mix(c, vec3(0.158, 0.186, 0.208), smoothstep(0.420, 0.435, k));          // blue-black slate
  c = mix(c, vec3(0.330, 0.352, 0.330), smoothstep(0.540, 0.560, k));
  c = mix(c, vec3(0.180, 0.212, 0.196), smoothstep(0.800, 0.820, k));          // green schist
  return c;
}

/** m = (place along the plate, depth below the old land surface); n = the same for rock without beds; e.x = layer (1 = base of the crust, 2 = base of the plate), e.y = height above the fault below. */
Rock terrane(vec2 m, vec2 n, vec2 e, float other) {
  float k = e.x, wob = fbm2(vec2(m.x * 0.55, m.y * 1.1)) - 0.5, wob2 = fbm2(m * 2.4 + 9.0) - 0.5, wob3 = fbm2(m * vec2(3.0, 9.0) + 2.0) - 0.5, big = fbm2(m * vec2(0.4, 0.7) + 3.0);
  float bed = k + wob * 0.050 + wob2 * 0.012 + wob3 * 0.006, base = mix(0.44, 0.40, other);
  Photo st = photo(M_STRATA, vec2(m.x * 1.25, m.y * 2.3 + 0.30 + wob * 0.12 + other * 0.37), 1.0), ba = photo(M_BASEMENT, n * vec2(1.25, 1.45) + other * 0.5, 0.0), pe = mantleRock(n * vec2(1.0, 1.15) + other * 0.3);
  vec3 beds = other > 0.5 ? bedsB(fract(bed / base)) : bedsA(fract(bed / base)), grain = st.c / MEAN_STRATA;
  float lum = luma(grain);
  vec3 cStrata = beds * mix(vec3(lum), grain, 0.45) * (0.82 + 0.36 * big);                                       // the photo gives grain, joints and thin layers, the bed gives the colour
  vec3 cBase = ba.c * mix(vec3(1.30, 1.14, 1.02), vec3(1.05, 1.02, 1.00), big) * (0.84 + 0.32 * wob2); if (other > 0.5) cBase = mix(vec3(0.150), mix(vec3(luma(cBase)), cBase, 0.55) * vec3(0.78, 0.92, 1.00), 0.72);
  vec3 cLower = ba.c * vec3(0.72, 0.68, 0.66) * (0.8 + 0.4 * big); if (other > 0.5) cLower = mix(vec3(luma(cLower)), cLower, 0.6) * vec3(0.84, 0.94, 1.0);
  vec3 cMantle = pe.c * mix(vec3(0.190, 0.176, 0.152), vec3(0.196, 0.192, 0.142), other) * (0.66 + 0.66 * big);
  float up = smoothstep(base - 0.012, base + 0.012, bed), low = smoothstep(0.62, 0.86, bed + wob2 * 0.12), mo = smoothstep(0.985, 1.01, k + wob * 0.05 + wob2 * 0.03);
  vec3 c = mix(cStrata, cBase, up); c = mix(c, cLower, low); c = mix(c, cMantle, mo);
  float warm = smoothstep(1.66, 1.96, k + wob * 0.22);
  c = mix(c, vec3(0.115, 0.070, 0.050) * (0.6 + 1.2 * pe.h), warm * 0.8);
  Rock r; r.n = normalize(mix(mix(st.n, ba.n, up), pe.n, mo) * vec3(1.3, 1.3, 1.0));
  r.c = c; r.a = 1.0 - smoothstep(1.86, 2.0, k + wob * 0.16 + wob2 * 0.10); r.gloss = 0.08;
  if (other < 0.5 && m.x > -1.4 && m.x <= 0.01 && e.y > 5.0) {                                                    // the front of the left plate leans back and is a rough, soft contact
    float cut = wob * 0.18 + wob2 * 0.16 + 0.02 + 0.10 * smoothstep(0.80, 1.05, k) + 0.50 * saturate(k - 1.0), keep = smoothstep(0.78, 0.86, k);
    r.a *= mix(1.0, smoothstep(cut - 0.045, cut + 0.045, -m.x), keep); r.c *= mix(1.0, 0.80 + 0.20 * smoothstep(cut, cut + 0.14, -m.x), keep);
  }
  return r;
}

/** Crushed rock along a fault: a dark, ragged line with a paler, broken zone around it. h = height above the fault. */
void faultLine(inout vec3 c, inout float ao, float h, vec2 q, float strength) {
  float g = fbm2(q * vec2(3.0, 3.0) + 1.3), g2 = fbm2(q * 11.0), wide = 0.009 + 0.012 * g;
  float line = 1.0 - smoothstep(wide * 0.55, wide * 1.5, h + (g2 - 0.5) * 0.010), zone = 1.0 - smoothstep(0.0, 0.050 + 0.03 * g, h);
  c *= mix(1.0, 0.62 + 0.55 * g2, zone * strength); c = mix(c, vec3(0.030, 0.026, 0.025) * (0.5 + g2), line * strength * 0.92);
  ao *= 1.0 - 0.25 * strength * (1.0 - smoothstep(0.0, 0.07, h));
}

/** Seam between the plates: dark green-black rock of the old ocean floor with paler lenses, drawn out along the seam. m = (x', depth below ground), e = (height in the band, thickness). */
Rock seamRock(vec2 m, vec2 e) {
  float wob = fbm2(vec2(m.x * 1.4, e.x * 2.0)) - 0.5, len = fbm2(vec2(m.x * 1.1 + e.x * 0.6, e.x * 9.0 + wob * 0.8)), fine = fbm2(vec2(m.x * 4.0, e.x * 22.0));
  Photo b = photo(M_BASALT, vec2(e.x * 2.2, m.x * 1.7), 0.0);
  Rock r; r.c = b.c / MEAN_BASALT * mix(vec3(0.030, 0.040, 0.037), vec3(0.082, 0.100, 0.078), smoothstep(0.42, 0.62, len)) * (0.6 + 0.8 * fine);
  r.c = mix(r.c, vec3(0.270, 0.235, 0.180) * (0.6 + 0.8 * fine), smoothstep(0.66, 0.72, len) * 0.8);
  r.n = normalize(b.n * vec3(1.3, 1.3, 1.0)); r.a = 1.0; r.gloss = 0.14;
  return r;
}

/** Flat young mud. m = (x', depth below the sea bed). */
Rock mudRock(vec2 m, vec2 p) {
  float wob = fbm2(vec2(m.x * 0.7, m.y * 2.0)) - 0.5, lay = texture(uNoise, vec2(p.x * 0.11, p.y * 4.6 + wob * 0.14)).r, lay2 = texture(uNoise, vec2(p.x * 0.17, p.y * 11.0 + wob * 0.2)).g;
  Photo s = photo(M_STRATA, vec2(p.x * 0.9, p.y * 3.1), 1.0);
  Rock r; r.c = mix(vec3(0.150, 0.135, 0.108), vec3(0.300, 0.262, 0.200), smoothstep(0.30, 0.70, lay * 0.6 + lay2 * 0.4)) * mix(1.0, luma(s.c / MEAN_STRATA), 0.7);
  r.n = normalize(s.n * vec3(0.9, 0.9, 1.0)); r.a = 1.0; r.gloss = 0.06; return r;
}

Rock collisionRock(int kind, vec2 m, vec2 t, vec4 M, vec2 shift, vec2 p) {
  if (kind == 10) return terrane(m, t + shift, M.zw, 0.0);
  if (kind == 11) return terrane(m, t + shift, M.zw, 1.0);
  if (kind == 13) return seamRock(m, M.zw + vec2(shift.y, 0.0));
  if (kind == 14) return mudRock(m, p);
  Rock r = oceanic(m, M.zw, p, 0.0);
  float wob = fbm2(m * 1.3 + 4.0) - 0.5, wob2 = fbm2(m * 4.3) - 0.5, v = clamp(M.w * 2.0 - 1.0, -1.0, 1.0), cap = 1.0 - sqrt(max(1.0 - v * v, 0.0)), cut = 0.05 + 0.16 * wob + 0.07 * wob2 + 0.26 * cap;                    // the torn end
  float deep = 0.02 + 0.22 * cap + 0.10 * wob; r.a *= smoothstep(deep - 0.012, deep + 0.012, -m.x);                                                              // both ends are broken off and worn round
  r.a *= smoothstep(cut - 0.012, cut + 0.012, t.x); r.c *= 0.55 + 0.45 * smoothstep(cut, cut + 0.12, t.x);
  return r;
}
void collisionShade(int kind, inout vec3 c, inout float ao, vec4 M, vec2 q) {
  if (kind == 10 || kind == 11) faultLine(c, ao, M.w, q, kind == 11 ? 0.8 : 1.0);
  else if (kind == 12) { float on = smoothstep(-0.03, 0.12, M.z); ao *= 1.0 - 0.35 * on * (1.0 - smoothstep(0.0, 0.07, M.y)); }
  else if (kind == 13) ao *= 0.86;
}
`;
