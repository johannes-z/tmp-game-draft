import { LOCATIONS, STAR_POSITION } from '../simulation/content';
import { MAP_SIZE } from '../simulation/terrain';
import type { PlanetId } from '../simulation/types';
import { TILE_H, TILE_W } from './pixel';

/*
 * Surface geometry. Each planet's surface is drawn as a disc: the colony grid
 * sits undistorted in the middle (the face of the planet that looks at the
 * camera), and the terrain compresses towards the limb like a sphere.
 */

/** Radius (px) of the planet disc on the surface map. */
export const DISC_RADIUS = 860;
/** Inside this radius the isometric map is undistorted; it encloses the colony grid. */
export const FLAT_RADIUS = 680;
/** Atmosphere glow drawn outside the disc. */
export const ATMOSPHERE_WIDTH = 22;
export const WORLD_SIZE = (DISC_RADIUS + ATMOSPHERE_WIDTH) * 2;
export const DISC_CENTER = { x: WORLD_SIZE / 2, y: WORLD_SIZE / 2 } as const;

/** Continuous tile coordinates (u, v) → surface world pixels. The grid centre maps to the disc centre. */
export function isoToWorld(u: number, v: number): { x: number; y: number } {
  return {
    x: DISC_CENTER.x + (u - v) * (TILE_W / 2),
    y: DISC_CENTER.y + (u + v - MAP_SIZE) * (TILE_H / 2),
  };
}

export function worldToIso(x: number, y: number): { u: number; v: number } {
  const a = (x - DISC_CENTER.x) / (TILE_W / 2);
  const b = (y - DISC_CENTER.y) / (TILE_H / 2) + MAP_SIZE;
  return { u: (a + b) / 2, v: (b - a) / 2 };
}

/** Bounding box (surface world px) of the colony grid diamond. */
export const GRID_BOUNDS = {
  x: DISC_CENTER.x - MAP_SIZE * (TILE_W / 2),
  y: DISC_CENTER.y - MAP_SIZE * (TILE_H / 2),
  width: MAP_SIZE * TILE_W,
  height: MAP_SIZE * TILE_H,
} as const;

/**
 * Limb compression: a point drawn at disc radius `r` shows the flat-map point
 * at radius `limbWarp(r)`. Identity inside FLAT_RADIUS, sphere-like beyond.
 */
export function limbWarp(r: number): number {
  if (r <= FLAT_RADIUS) return r;
  const t = Math.min(1, (r - FLAT_RADIUS) / (DISC_RADIUS - FLAT_RADIUS));
  return FLAT_RADIUS + (DISC_RADIUS - FLAT_RADIUS) * Math.asin(t);
}

export interface Light3 {
  x: number;
  y: number;
  z: number;
}

/** Direction towards the star, as seen on the planet face (screen x/y, z towards the viewer). */
export function planetLight(planet: PlanetId): Light3 {
  const position = LOCATIONS[planet].position;
  const dx = STAR_POSITION.x - position.x;
  const dy = STAR_POSITION.y - position.y;
  const length = Math.hypot(dx, dy) || 1;
  const x = (dx / length) * 0.62;
  const y = (dy / length) * 0.62;
  const z = 0.78;
  const norm = Math.hypot(x, y, z);
  return { x: x / norm, y: y / norm, z: z / norm };
}

/**
 * Lighting for a point on the disc at offset (dx, dy) from its centre.
 * Returns brightness (1 = fully lit, like the flat face) and the limb factor
 * (0 at the face, 1 at the very edge) used for atmospheric haze.
 */
export function limbLighting(dx: number, dy: number, light: Light3): { brightness: number; limb: number } {
  const r = Math.hypot(dx, dy);
  if (r <= FLAT_RADIUS) return { brightness: 1, limb: 0 };
  const t = Math.min(1, (r - FLAT_RADIUS) / (DISC_RADIUS - FLAT_RADIUS));
  const nz = Math.sqrt(Math.max(0, 1 - t * t));
  const lambert = ((dx / r) * t * light.x + (dy / r) * t * light.y + nz * light.z) / light.z;
  return { brightness: Math.max(0.1, Math.min(1, 0.12 + 0.88 * lambert)), limb: 1 - nz };
}

/** Pixel size of the planet's globe sprite in the system map. */
export function globeSize(planet: PlanetId): number {
  return 2 * Math.round((WORLD_SIZE / 2) * (LOCATIONS[planet].radius / DISC_RADIUS));
}

/**
 * System-map units per surface pixel. The globe sprite is the surface bake
 * scaled by exactly this factor, so zooming from one into the other lines up.
 */
export function surfaceScale(planet: PlanetId): number {
  return globeSize(planet) / WORLD_SIZE;
}
