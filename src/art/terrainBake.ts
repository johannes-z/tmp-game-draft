import {
  BEACH_LEVEL,
  MAP_SIZE,
  MOUNTAIN_LEVEL,
  ROCK_LEVEL,
  TERRAIN_DEFINITIONS,
  classifyTerrain,
  generateTiles,
  sampleTerrain,
  scatter,
  type TerrainDefinition,
} from '../simulation/terrain';
import type { PlanetId } from '../simulation/types';
import { tileDecor, type DecorStamp } from './decor';
import {
  ATMOSPHERE_WIDTH,
  DISC_CENTER,
  DISC_RADIUS,
  FLAT_RADIUS,
  WORLD_SIZE,
  globeSize,
  isoToWorld,
  limbLighting,
  limbWarp,
  planetLight,
  worldToIso,
} from './iso';
import { PLANET_LOOKS, TERRAIN_PALETTES, type TerrainPalette } from './palette';
import { PixelCanvas, bayer, mix, rampDither, type Color } from './pixel';

const SUB = 4; // field samples per tile edge
// Tile-space extent reached by the limb warp (see limbWarp at DISC_RADIUS).
const FIELD_MIN = -74;
const FIELD_MAX = 114;

interface FieldValue {
  elevation: number;
  fertile: number;
  forest: number;
  ore: number;
  aquifer: number;
  detail: number;
  light: number;
}

/**
 * Terrain fields sampled on a regular grid, evaluated lazily: only nodes the
 * disc actually needs are computed (the disc covers about a third of the
 * bounding square in tile space).
 */
class LazyField {
  private readonly count = (FIELD_MAX - FIELD_MIN) * SUB + 1;
  private readonly state: Uint8Array;
  private readonly elevation: Float32Array;
  private readonly fertile: Float32Array;
  private readonly forest: Float32Array;
  private readonly ore: Float32Array;
  private readonly aquifer: Float32Array;
  private readonly detail: Float32Array;
  private readonly light: Float32Array;

  constructor(private readonly definition: TerrainDefinition) {
    const total = this.count * this.count;
    this.state = new Uint8Array(total);
    this.elevation = new Float32Array(total);
    this.fertile = new Float32Array(total);
    this.forest = new Float32Array(total);
    this.ore = new Float32Array(total);
    this.aquifer = new Float32Array(total);
    this.detail = new Float32Array(total);
    this.light = new Float32Array(total);
  }

  private node(i: number, j: number): number {
    const ci = Math.max(0, Math.min(this.count - 1, i));
    const cj = Math.max(0, Math.min(this.count - 1, j));
    const index = cj * this.count + ci;
    if (this.state[index] === 0) {
      const sample = sampleTerrain(this.definition, FIELD_MIN + ci / SUB, FIELD_MIN + cj / SUB);
      this.elevation[index] = sample.elevation;
      this.fertile[index] = sample.fertile;
      this.forest[index] = sample.forest;
      this.ore[index] = sample.ore;
      this.aquifer[index] = sample.aquifer;
      this.detail[index] = sample.detail;
      this.state[index] = 1;
    }
    return index;
  }

  /** Node index with hill-shading computed (light from the upper-left: −u, slightly −v). */
  private litNode(i: number, j: number): number {
    const index = this.node(i, j);
    if (this.state[index] < 2) {
      const e = this.elevation;
      const dEdU = (e[this.node(i + 1, j)] - e[this.node(i - 1, j)]) * SUB * 0.5;
      const dEdV = (e[this.node(i, j + 1)] - e[this.node(i, j - 1)]) * SUB * 0.5;
      this.light[index] = dEdU + dEdV * 0.45;
      this.state[index] = 2;
    }
    return index;
  }

  at(u: number, v: number, out: FieldValue): FieldValue {
    const fx = (u - FIELD_MIN) * SUB;
    const fy = (v - FIELD_MIN) * SUB;
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const tx = fx - i;
    const ty = fy - j;
    const a = this.litNode(i, j);
    const b = this.litNode(i + 1, j);
    const c = this.litNode(i, j + 1);
    const d = this.litNode(i + 1, j + 1);
    // Bilinear weights, computed once for all channels.
    const wa = (1 - tx) * (1 - ty);
    const wb = tx * (1 - ty);
    const wc = (1 - tx) * ty;
    const wd = tx * ty;
    const e = this.elevation;
    out.elevation = e[a] * wa + e[b] * wb + e[c] * wc + e[d] * wd;
    const f = this.fertile;
    out.fertile = f[a] * wa + f[b] * wb + f[c] * wc + f[d] * wd;
    const g = this.forest;
    out.forest = g[a] * wa + g[b] * wb + g[c] * wc + g[d] * wd;
    const o = this.ore;
    out.ore = o[a] * wa + o[b] * wb + o[c] * wc + o[d] * wd;
    const q = this.aquifer;
    out.aquifer = q[a] * wa + q[b] * wb + q[c] * wc + q[d] * wd;
    const h = this.detail;
    out.detail = h[a] * wa + h[b] * wb + h[c] * wc + h[d] * wd;
    const l = this.light;
    out.light = l[a] * wa + l[b] * wb + l[c] * wc + l[d] * wd;
    return out;
  }
}

function groundColor(field: FieldValue, palette: TerrainPalette, x: number, y: number): { color: Color; water: boolean } {
  const d = bayer(x, y);
  const e = field.elevation + (d - 0.5) * 0.014;
  if (e < 0) {
    const depth = Math.min(1, -e / 0.3);
    let color = depth > 0.55
      ? rampDither(palette.deep, 1 - (depth - 0.55) / 0.45, x, y)
      : rampDither(palette.water, 1 - depth / 0.55 + (field.detail - 0.5) * 0.25, x, y);
    if (e > -0.02) color = (x + y) % 3 === 0 ? palette.foam : mix(color, palette.foam, 0.45);
    return { color, water: e < -0.06 };
  }

  const shadeValue = Math.max(-0.45, Math.min(0.45, field.light * 2.4));
  const brightness = 0.5 + shadeValue + (field.detail - 0.5) * 0.3;
  if (e > MOUNTAIN_LEVEL) {
    const peak = (field.elevation - MOUNTAIN_LEVEL) / 0.35;
    return {
      color: peak > 0.55 && brightness > 0.35
        ? rampDither(palette.peak, brightness + 0.1, x, y)
        : rampDither(palette.mountain, 0.45 + shadeValue * 1.3 + (field.detail - 0.5) * 0.3, x, y),
      water: false,
    };
  }
  if (e > ROCK_LEVEL || field.ore < 1.25) {
    let color = rampDither(palette.rock, brightness, x, y);
    if (field.ore < 1.1 && scatter(x, y, 5) < 0.09) color = palette.ore;
    return { color, water: false };
  }
  if (e < BEACH_LEVEL) return { color: rampDither(palette.sand, brightness + 0.1, x, y), water: false };

  let color: Color;
  if (field.fertile + (d - 0.5) * 0.18 > 0.5) {
    color = rampDither(palette.fertile, brightness, x, y);
    const speck = scatter(x, y, 13);
    if (speck < 0.018) color = palette.blossom[Math.floor(speck * 1000) % palette.blossom.length];
  } else if (field.forest + (d - 0.5) * 0.18 > 0.5) {
    color = rampDither(palette.forestFloor, brightness, x, y);
  } else {
    color = rampDither(palette.grass, brightness, x, y);
  }
  if (field.aquifer < 1.0 && scatter(x, y, 9) < 0.12 * (1 - field.aquifer)) color = mix(color, palette.aquifer, 0.6);
  return { color, water: false };
}

/** Area-averaging downscale of a square canvas (alpha-weighted). */
function downscale(source: PixelCanvas, size: number): PixelCanvas {
  const out = new PixelCanvas(size, size);
  const factor = source.width / size;
  const data = source.data;
  for (let ty = 0; ty < size; ty += 1) {
    const y0 = Math.floor(ty * factor);
    const y1 = Math.max(y0 + 1, Math.floor((ty + 1) * factor));
    for (let tx = 0; tx < size; tx += 1) {
      const x0 = Math.floor(tx * factor);
      const x1 = Math.max(x0 + 1, Math.floor((tx + 1) * factor));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let sy = y0; sy < y1; sy += 1) {
        const row = sy * source.width;
        for (let sx = x0; sx < x1; sx += 1) {
          const value = data[row + sx];
          const alpha = value >>> 24;
          n += 1;
          if (alpha === 0) continue;
          a += alpha;
          r += (value & 255) * alpha;
          g += ((value >>> 8) & 255) * alpha;
          b += ((value >>> 16) & 255) * alpha;
        }
      }
      if (a === 0) continue;
      const color = (Math.round(r / a) << 16) | (Math.round(g / a) << 8) | Math.round(b / a);
      out.px(tx, ty, color, Math.round(a / n));
    }
  }
  return out;
}

export interface BakedTerrain {
  /** Ground plus decor outside the colony grid; transparent outside the disc. */
  canvas: HTMLCanvasElement;
  /** The whole planet face (all decor) scaled down to the system-map globe size. */
  face: HTMLCanvasElement;
  /** Round minimap image of the planet face. */
  minimap: HTMLCanvasElement;
  /** World-space points over open water, used for animated glints. */
  waterPoints: { x: number; y: number }[];
}

export function bakeTerrain(
  planetId: PlanetId,
  sprites: Map<string, PixelCanvas>,
  treeVariants: number,
  minimapSize: number,
): BakedTerrain {
  const definition = TERRAIN_DEFINITIONS[planetId];
  const palette = TERRAIN_PALETTES[planetId];
  const look = PLANET_LOOKS[planetId];
  const light = planetLight(planetId);
  const lightPlanar = Math.hypot(light.x, light.y) || 1;
  const field = new LazyField(definition);
  const value: FieldValue = { elevation: 0, fertile: 0, forest: 0, ore: 0, aquifer: 0, detail: 0, light: 0 };
  const canvas = new PixelCanvas(WORLD_SIZE, WORLD_SIZE);
  const waterPoints: { x: number; y: number }[] = [];
  const outer = DISC_RADIUS + ATMOSPHERE_WIDTH;

  for (let y = 0; y < WORLD_SIZE; y += 1) {
    const dy = y + 0.5 - DISC_CENTER.y;
    for (let x = 0; x < WORLD_SIZE; x += 1) {
      const dx = x + 0.5 - DISC_CENTER.x;
      const r = Math.sqrt(dx * dx + dy * dy);
      if (r > outer) continue;

      if (r > DISC_RADIUS) {
        // Atmosphere halo, brighter towards the star.
        const k = 1 - (r - DISC_RADIUS) / ATMOSPHERE_WIDTH;
        const facing = ((dx / r) * light.x + (dy / r) * light.y) / lightPlanar;
        const strength = k * k * (0.25 + 0.75 * Math.max(0, (facing + 0.35) / 1.35));
        if (strength * 1.2 > bayer(x, y)) {
          canvas.px(x, y, mix(look.atmosphere, 0xffffff, k * 0.35), Math.round(Math.min(1, strength * 1.5) * 255));
        }
        continue;
      }

      // The compressed limb band is computed in 2×2 blocks: cheaper, and the
      // horizon reads as softer detail than the flat face.
      if (r > FLAT_RADIUS + 2 && ((x | y) & 1) === 1) {
        const source = canvas.data[(y & ~1) * WORLD_SIZE + (x & ~1)];
        if (source >>> 24 === 255) {
          canvas.data[y * WORLD_SIZE + x] = source;
          continue;
        }
      }
      const warp = r > 0 ? limbWarp(r) / r : 1;
      const { u, v } = worldToIso(DISC_CENTER.x + dx * warp, DISC_CENTER.y + dy * warp);
      field.at(u, v, value);
      const ground = groundColor(value, palette, x, y);
      let color = ground.color;
      if (r > FLAT_RADIUS) {
        const { brightness, limb } = limbLighting(dx, dy, light);
        const quantised = Math.min(1, Math.floor(brightness * 7 + bayer(x, y)) / 7);
        color = mix(0x04060b, color, quantised);
        color = mix(color, look.atmosphere, Math.pow(limb, 1.6) * 0.55 * (0.3 + 0.7 * quantised));
      } else if (ground.water && r < FLAT_RADIUS - 8 && scatter(x, y, 77) < 0.0016) {
        waterPoints.push({ x, y });
      }
      canvas.px(x, y, color);
    }
  }

  // Natural decor on the flat face of the planet. Outside the colony grid it is
  // baked into the terrain; inside, live sprites are used (buildings replace them).
  const tiles = generateTiles(planetId);
  const outside: DecorStamp[] = [];
  const inside: DecorStamp[] = [];
  const reach = Math.ceil(FLAT_RADIUS / 8);
  for (let ty = MAP_SIZE / 2 - reach; ty < MAP_SIZE / 2 + reach; ty += 1) {
    for (let tx = MAP_SIZE / 2 - reach; tx < MAP_SIZE / 2 + reach; tx += 1) {
      const center = isoToWorld(tx + 0.5, ty + 0.5);
      if (Math.hypot(center.x - DISC_CENTER.x, center.y - DISC_CENTER.y) > FLAT_RADIUS - 36) continue;
      const inGrid = tx >= 0 && ty >= 0 && tx < MAP_SIZE && ty < MAP_SIZE;
      if (inGrid) {
        inside.push(...tileDecor(planetId, tx, ty, tiles[ty * MAP_SIZE + tx], treeVariants));
      } else {
        const sample = sampleTerrain(definition, tx + 0.5, ty + 0.5);
        const terrain = classifyTerrain(sample);
        outside.push(...tileDecor(planetId, tx, ty, { terrain, resource: null, elevation: sample.elevation }, treeVariants));
      }
    }
  }
  const stamp = (list: DecorStamp[]) => {
    list.sort((a, b) => a.y - b.y || a.x - b.x);
    for (const item of list) {
      const sprite = sprites.get(item.key);
      if (sprite) canvas.blit(sprite, item.x - Math.floor(sprite.width / 2), item.y - sprite.height);
    }
  };
  stamp(outside);
  const terrainCanvas = canvas.toCanvas();
  stamp(inside);

  return {
    canvas: terrainCanvas,
    face: downscale(canvas, globeSize(planetId)).toCanvas(),
    minimap: downscale(canvas, minimapSize).toCanvas(),
    waterPoints,
  };
}
