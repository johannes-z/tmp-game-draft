import type { PlanetId, ResourceKind, TerrainKind, Tile } from './types';

/*
 * Continuous, deterministic terrain fields defined over the whole planet face.
 * The colony grid (MAP_SIZE × MAP_SIZE tiles) sits in the middle of the face;
 * continents, seas and ranges continue beyond it out to the planet's limb.
 * The simulation samples these fields to derive the per-tile buildable mask;
 * the renderer samples the same fields per pixel so coastlines, rivers and
 * ridges look fluid instead of blocky.
 */

export const MAP_SIZE = 40;
export const SEA_LEVEL = 0;
export const DEEP_WATER = -0.14;
export const BEACH_LEVEL = 0.045;
export const ROCK_LEVEL = 0.5;
export const MOUNTAIN_LEVEL = 0.62;

type Point = [number, number];

interface Circle {
  u: number;
  v: number;
  r: number;
}

interface Ridge {
  from: Point;
  to: Point;
  width: number;
  height: number;
}

export interface TerrainDefinition {
  seed: number;
  size: number;
  /** Low-frequency continents and oceans across the planet face. */
  continents: { frequency: number; seaLevel: number };
  /** Land is guaranteed within roughly this radius (tiles) of the colony centre. */
  homeland: Circle;
  /** Authored seas and bays (water bodies larger than lakes). */
  seas: Circle[];
  ridges: Ridge[];
  river: Point[];
  riverWidth: number;
  lakes: Circle[];
  fertile: Circle[];
  forestThreshold: number;
  oreSites: Point[];
  aquiferSites: Point[];
  /** Preferred tile for the space harbor. */
  harborSite: Point;
  /** Preferred anchor for starting settlement buildings. */
  settlementSite: Point;
}

export const TERRAIN_DEFINITIONS: Record<PlanetId, TerrainDefinition> = {
  aster: {
    seed: 1503,
    size: MAP_SIZE,
    continents: { frequency: 0.03, seaLevel: 0.5 },
    homeland: { u: 20, v: 20, r: 24 },
    seas: [
      { u: 46, v: 29, r: 9.5 },
      { u: -3, v: 47, r: 11 },
    ],
    ridges: [
      { from: [3, 9], to: [12, 3], width: 4.2, height: 0.62 },
      { from: [12, 3], to: [24, 5], width: 3.6, height: 0.55 },
      { from: [31, 9], to: [35, 17], width: 3, height: 0.5 },
    ],
    river: [[13, 7], [14.5, 13], [12, 19], [14, 25], [11.5, 31], [8, 38], [3, 45]],
    riverWidth: 0.85,
    lakes: [{ u: 27, v: 22, r: 2.2 }],
    fertile: [{ u: 17, v: 17, r: 4.6 }, { u: 9, v: 25, r: 3.8 }, { u: 18, v: 28, r: 3.2 }],
    forestThreshold: 0.6,
    oreSites: [[20, 9], [27, 9.5], [32, 16]],
    aquiferSites: [[9, 15.5], [24.5, 24.5], [20, 33]],
    harborSite: [33, 30],
    settlementSite: [21, 22],
  },
  vesper: {
    seed: 2187,
    size: MAP_SIZE,
    continents: { frequency: 0.028, seaLevel: 0.36 },
    homeland: { u: 20, v: 20, r: 26 },
    seas: [
      { u: -7, v: 24, r: 10 },
      { u: 47, v: 43, r: 8 },
    ],
    ridges: [
      { from: [5, 7], to: [12, 15], width: 3.4, height: 0.6 },
      { from: [27, 29], to: [35, 34], width: 3.2, height: 0.58 },
      { from: [22, 4], to: [30, 3], width: 2.6, height: 0.5 },
    ],
    river: [[30, 6], [26, 13], [28, 21], [33, 28], [38, 33], [44, 40]],
    riverWidth: 0.7,
    lakes: [{ u: 12, v: 27, r: 3.4 }],
    fertile: [{ u: 17, v: 23, r: 3.4 }, { u: 23, v: 17, r: 2.6 }],
    forestThreshold: 0.68,
    oreSites: [[16, 11], [22, 30], [8, 20], [30, 15]],
    aquiferSites: [[15.5, 26], [24, 10]],
    harborSite: [24, 24],
    settlementSite: [20, 20],
  },
};

/* ------------------------------------------------------------------ */
/* Noise                                                               */
/* ------------------------------------------------------------------ */

function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 982451653);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

export function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = smooth(x - xi);
  const yf = smooth(y - yi);
  const a = hash(xi, yi, seed);
  const b = hash(xi + 1, yi, seed);
  const c = hash(xi, yi + 1, seed);
  const d = hash(xi + 1, yi + 1, seed);
  return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
}

export function fbm(x: number, y: number, seed: number, octaves = 4): number {
  let amplitude = 0.5;
  let frequency = 1;
  let total = 0;
  let norm = 0;
  for (let octave = 0; octave < octaves; octave += 1) {
    total += valueNoise(x * frequency, y * frequency, seed + octave * 31) * amplitude;
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2.03;
  }
  return total / norm;
}

/** Stable per-coordinate pseudo-random value in [0, 1). */
export function scatter(x: number, y: number, seed: number): number {
  return hash(x, y, seed);
}

/* ------------------------------------------------------------------ */
/* Field sampling                                                      */
/* ------------------------------------------------------------------ */

function distanceToSegment(u: number, v: number, a: Point, b: Point): number {
  const du = b[0] - a[0];
  const dv = b[1] - a[1];
  const lengthSq = du * du + dv * dv;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((u - a[0]) * du + (v - a[1]) * dv) / lengthSq));
  const pu = a[0] + du * t;
  const pv = a[1] + dv * t;
  return Math.hypot(u - pu, v - pv);
}

function distanceToPolyline(u: number, v: number, points: Point[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (let index = 0; index < points.length - 1; index += 1) {
    const distance = distanceToSegment(u, v, points[index], points[index + 1]);
    if (distance < best) best = distance;
  }
  return best;
}

function nearest(u: number, v: number, points: Point[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    const du = u - point[0];
    const dv = v - point[1];
    const distance = du * du + dv * dv;
    if (distance < best) best = distance;
  }
  return Math.sqrt(best);
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export interface TerrainSample {
  elevation: number;
  /** 0..1 fertility strength. */
  fertile: number;
  /** 0..1 forest density. */
  forest: number;
  /** Distance (tiles) to nearest ore site. */
  ore: number;
  /** Distance (tiles) to nearest aquifer site. */
  aquifer: number;
  /** Low-frequency detail noise for rendering variation. */
  detail: number;
}

export function sampleTerrain(definition: TerrainDefinition, u: number, v: number): TerrainSample {
  const { seed, continents, homeland } = definition;

  // Continents: low-frequency noise decides land and ocean across the face,
  // biased towards land around the colony so the build grid is mostly ground.
  const continent = fbm(u * continents.frequency + 31.7, v * continents.frequency - 12.3, seed + 101, 4);
  const homeDistance = Math.hypot(u - homeland.u, v - homeland.v) / homeland.r;
  const homeBias = 1 - smoothstep(0.75, 1.35, homeDistance);
  let elevation = (continent - continents.seaLevel) * 3.2 + homeBias * 0.55;

  for (const sea of definition.seas) {
    const rawDistance = Math.hypot(u - sea.u, v - sea.v) / sea.r;
    if (rawDistance > 1.45) continue; // beyond the reach of the coastline noise
    const seaDistance = rawDistance + (fbm(u * 0.18, v * 0.18, seed + 47, 3) - 0.5) * 0.5;
    const depth = smoothstep(1.15, 0.6, seaDistance);
    if (depth > 0) elevation = elevation + (-0.5 - elevation) * depth;
  }

  // Plateau the land so inland terrain stays gently rolling.
  elevation = Math.max(-0.6, Math.min(0.3, elevation * 1.25));
  elevation += (fbm(u * 0.23, v * 0.23, seed + 7, 4) - 0.5) * 0.16;

  // Wild mountain ranges beyond the colony (ridged noise).
  const ridged = 1 - Math.abs(fbm(u * 0.055 + 5, v * 0.055 - 9, seed + 57, 4) * 2 - 1);
  if (elevation > 0.04) {
    elevation += smoothstep(0.86, 0.97, ridged) * 0.6 * (1 - homeBias * 0.85);
  }

  // Mountain ridges.
  for (const ridge of definition.ridges) {
    const ridgeDistance = distanceToSegment(u, v, ridge.from, ridge.to);
    const falloff = Math.max(0, 1 - ridgeDistance / ridge.width);
    if (falloff > 0) {
      const rugged = 0.65 + fbm(u * 0.5, v * 0.5, seed + 13, 3) * 0.7;
      elevation += ridge.height * falloff * falloff * rugged;
    }
  }

  // Keep resource sites accessible.
  const ore = nearest(u, v, definition.oreSites);
  const aquifer = nearest(u, v, definition.aquiferSites);
  if (ore < 2.2) {
    const pull = smoothstep(2.2, 1, ore);
    elevation = elevation + (Math.min(elevation, 0.46) - elevation) * pull;
    elevation = Math.max(elevation, 0.12 * pull + elevation * (1 - pull));
  }
  if (aquifer < 2) {
    const pull = smoothstep(2, 0.9, aquifer);
    elevation = elevation + (Math.max(0.1, Math.min(elevation, 0.34)) - elevation) * pull;
  }

  // River channel carved through everything.
  const meander = (fbm(u * 0.35, v * 0.35, seed + 17, 2) - 0.5) * 0.9;
  const riverDistance = distanceToPolyline(u, v, definition.river) + meander;
  const riverDepth = smoothstep(definition.riverWidth * 2.3, definition.riverWidth * 0.55, riverDistance);
  if (riverDepth > 0) {
    elevation = elevation + (-0.12 - elevation) * riverDepth;
  }

  for (const lake of definition.lakes) {
    const rawDistance = Math.hypot(u - lake.u, v - lake.v) / lake.r;
    if (rawDistance > 1.65) continue;
    const lakeDistance = rawDistance + (fbm(u * 0.4, v * 0.4, seed + 23, 2) - 0.5) * 0.5;
    const depth = smoothstep(1.35, 0.75, lakeDistance);
    if (depth > 0) {
      elevation = elevation + (-0.16 - elevation) * depth;
    }
  }

  // Fertility follows authored zones and the river.
  let fertile = 0;
  let zoneNoise = Number.NaN;
  for (const zone of definition.fertile) {
    const rawDistance = Math.hypot(u - zone.u, v - zone.v) / zone.r;
    if (rawDistance > 1.4) continue;
    if (Number.isNaN(zoneNoise)) zoneNoise = (fbm(u * 0.3, v * 0.3, seed + 29, 2) - 0.5) * 0.6;
    fertile = Math.max(fertile, smoothstep(1.05, 0.55, rawDistance + zoneNoise));
  }
  fertile = Math.max(fertile, smoothstep(3.2, 1.6, riverDistance) * 0.45);

  const forestNoise = fbm(u * 0.21 + 40, v * 0.21 - 17, seed + 37, 4);
  const forest = smoothstep(definition.forestThreshold, definition.forestThreshold + 0.09, forestNoise)
    * (1 - fertile)
    * smoothstep(0.06, 0.12, elevation)
    * (1 - smoothstep(0.42, 0.52, elevation));

  return {
    elevation,
    fertile,
    forest,
    ore,
    aquifer,
    detail: fbm(u * 0.9, v * 0.9, seed + 41, 2),
  };
}

export function classifyTerrain(sample: TerrainSample): TerrainKind {
  const { elevation } = sample;
  if (elevation < DEEP_WATER) return 'deepWater';
  if (elevation < SEA_LEVEL) return 'water';
  if (elevation > MOUNTAIN_LEVEL) return 'mountain';
  if (sample.ore < 1.25 || elevation > ROCK_LEVEL) return 'rock';
  if (elevation < BEACH_LEVEL) return 'sand';
  if (sample.fertile > 0.5) return 'fertile';
  if (sample.forest > 0.5) return 'forest';
  return 'grass';
}

function resourceFor(sample: TerrainSample, terrain: TerrainKind): ResourceKind | null {
  if (sample.ore < 1.25) return 'ore';
  if (sample.aquifer < 1.05) return 'water';
  if (terrain === 'fertile') return 'fertile';
  return null;
}

export function generateTiles(planetId: PlanetId): Tile[] {
  const definition = TERRAIN_DEFINITIONS[planetId];
  const tiles: Tile[] = [];
  for (let y = 0; y < definition.size; y += 1) {
    for (let x = 0; x < definition.size; x += 1) {
      const center = sampleTerrain(definition, x + 0.5, y + 0.5);
      const terrain = classifyTerrain(center);
      const corners = [
        sampleTerrain(definition, x + 0.08, y + 0.08),
        sampleTerrain(definition, x + 0.92, y + 0.08),
        sampleTerrain(definition, x + 0.08, y + 0.92),
        sampleTerrain(definition, x + 0.92, y + 0.92),
      ];
      const buildable = [center, ...corners].every(
        (sample) => sample.elevation >= SEA_LEVEL + 0.005 && sample.elevation <= MOUNTAIN_LEVEL,
      );
      tiles.push({
        terrain,
        resource: buildable ? resourceFor(center, terrain) : null,
        buildable,
        elevation: center.elevation,
      });
    }
  }
  return tiles;
}
