import type Phaser from 'phaser';
import { BUILDING_LIST, GOOD_IDS, MODULE_LIST, PLANET_IDS } from '../simulation/content';
import { fbm, scatter } from '../simulation/terrain';
import type { PlanetId } from '../simulation/types';
import { PixelCanvas, rampDither } from './pixel';
import {
  aquiferMarker,
  buildingSprite,
  constructionSprite,
  emblemSprite,
  goodIcon,
  harborDockSprite,
  landerSprite,
  moduleSprite,
  oreMarker,
  peakSprites,
  rockSprite,
  shipSprite,
  stationFrames,
  sunSprite,
  treeSprites,
  uiIcon,
  type UiIcon,
} from './sprites';
import { bakeTerrain, type BakedTerrain } from './terrainBake';

export const STATION_FRAMES = 12;
export const MINIMAP_SIZE = 132;
export const NEBULA_WIDTH = 1600;
export const NEBULA_HEIGHT = 1000;
const UI_ICONS: UiIcon[] = ['credits', 'population', 'balance', 'ship', 'planet', 'log', 'needs', 'economy', 'demolish', 'warning', 'harbor', 'surface', 'station', 'trade'];

/** 1px silhouette ring around a sprite (padded by 1px on every side). */
function outlineOf(source: PixelCanvas): PixelCanvas {
  const c = new PixelCanvas(source.width + 2, source.height + 2);
  for (let y = 0; y < c.height; y += 1) {
    for (let x = 0; x < c.width; x += 1) {
      const sx = x - 1;
      const sy = y - 1;
      if (source.opaque(sx, sy)) continue;
      if (source.opaque(sx - 1, sy) || source.opaque(sx + 1, sy) || source.opaque(sx, sy - 1) || source.opaque(sx, sy + 1)) {
        c.px(x, y, 0xffffff);
      }
    }
  }
  return c;
}

function nebula(): PixelCanvas {
  const c = new PixelCanvas(NEBULA_WIDTH, NEBULA_HEIGHT);
  const ramp = [0x05070d, 0x080c18, 0x0d1424, 0x161a34, 0x231c3e, 0x2c2448];
  const teal = [0x05070d, 0x071219, 0x0a1c24, 0x0f2a32];
  for (let y = 0; y < NEBULA_HEIGHT; y += 2) {
    for (let x = 0; x < NEBULA_WIDTH; x += 2) {
      const a = fbm(x * 0.0028, y * 0.0028, 404, 5);
      const b = fbm(x * 0.004 + 30, y * 0.004 - 12, 505, 4);
      const purple = Math.max(0, a - 0.42) * 2.6;
      const cyan = Math.max(0, b - 0.5) * 2.4;
      const color = purple > cyan
        ? rampDither(ramp, purple, x >> 1, y >> 1)
        : rampDither(teal, cyan, x >> 1, y >> 1);
      c.rect(x, y, 2, 2, color);
    }
  }
  for (let i = 0; i < 1500; i += 1) {
    const x = Math.floor(scatter(i, 1, 9) * NEBULA_WIDTH);
    const y = Math.floor(scatter(i, 2, 9) * NEBULA_HEIGHT);
    const brightness = scatter(i, 3, 9);
    const color = brightness > 0.93 ? 0xffffff : brightness > 0.75 ? 0xbcd0e8 : brightness > 0.5 ? 0x7a8aa8 : 0x4a5470;
    c.px(x, y, color);
    if (brightness > 0.985) {
      c.px(x - 1, y, 0x7a8aa8);
      c.px(x + 1, y, 0x7a8aa8);
      c.px(x, y - 1, 0x7a8aa8);
      c.px(x, y + 1, 0x7a8aa8);
    }
  }
  return c;
}

export class ArtLibrary {
  readonly canvases = new Map<string, HTMLCanvasElement>();
  readonly terrain = {} as Record<PlanetId, BakedTerrain>;
  /** Round minimap images of each planet face. */
  readonly minimaps = {} as Record<PlanetId, HTMLCanvasElement>;
  /** System-map globe faces (the surface bake, scaled down). */
  readonly faces = {} as Record<PlanetId, HTMLCanvasElement>;
  readonly treeCount = {} as Record<PlanetId, number>;
  private readonly urls = new Map<string, string>();

  constructor() {
    const add = (key: string, canvas: PixelCanvas | HTMLCanvasElement) => {
      this.canvases.set(key, canvas instanceof PixelCanvas ? canvas.toCanvas() : canvas);
      if (canvas instanceof PixelCanvas && (key.startsWith('building-') || key.startsWith('construction-'))) {
        this.canvases.set(`${key}-outline`, outlineOf(canvas).toCanvas());
      }
    };

    for (const building of BUILDING_LIST) {
      if (building.id === 'habitat') {
        for (let level = 1; level <= 3; level += 1) add(`building-habitat-${level}`, buildingSprite('habitat', level));
      } else {
        add(`building-${building.id}`, buildingSprite(building.id));
      }
    }
    add('construction-2', constructionSprite(2));
    add('construction-3', constructionSprite(3));
    for (const module of MODULE_LIST) add(`module-${module.id}`, moduleSprite(module.id));
    for (const good of GOOD_IDS) add(`good-${good}`, goodIcon(good));
    for (const icon of UI_ICONS) add(`icon-${icon}`, uiIcon(icon));
    add('emblem', emblemSprite());
    add('ship', shipSprite());
    add('lander', landerSprite());
    add('dock', harborDockSprite());
    add('sun', sunSprite());
    add('nebula', nebula());
    stationFrames(STATION_FRAMES).forEach((frame, index) => add(`station-${index}`, frame));

    for (const planet of PLANET_IDS) {
      // Decor sprites are kept as pixel canvases too: the terrain bake stamps them.
      const decor = new Map<string, PixelCanvas>();
      const addDecor = (key: string, sprite: PixelCanvas) => {
        decor.set(key, sprite);
        add(key, sprite);
      };
      const trees = treeSprites(planet);
      this.treeCount[planet] = trees.length;
      trees.forEach((tree, index) => addDecor(`tree-${planet}-${index}`, tree));
      peakSprites(planet).forEach((peak, index) => addDecor(`peak-${planet}-${index}`, peak));
      for (let index = 0; index < 3; index += 1) addDecor(`rock-${planet}-${index}`, rockSprite(planet, index));
      addDecor(`ore-${planet}`, oreMarker(planet));
      addDecor(`aquifer-${planet}`, aquiferMarker(planet));
      const baked = bakeTerrain(planet, decor, trees.length, MINIMAP_SIZE);
      this.terrain[planet] = baked;
      add(`terrain-${planet}`, baked.canvas);
      this.minimaps[planet] = baked.minimap;
      this.faces[planet] = baked.face;
    }
  }

  register(textures: Phaser.Textures.TextureManager): void {
    for (const [key, canvas] of this.canvases) {
      if (!textures.exists(key)) textures.addCanvas(key, canvas);
    }
  }

  /** PNG data URL for use in the DOM HUD. */
  url(key: string): string {
    let url = this.urls.get(key);
    if (!url) {
      const canvas = this.canvases.get(key);
      url = canvas ? canvas.toDataURL() : '';
      this.urls.set(key, url);
    }
    return url;
  }

  size(key: string): { width: number; height: number } {
    const canvas = this.canvases.get(key);
    return { width: canvas?.width ?? 0, height: canvas?.height ?? 0 };
  }
}

export function buildingTextureKey(type: string, residentsRatio = 0): string {
  if (type === 'habitat') {
    const level = residentsRatio > 0.75 ? 3 : residentsRatio > 0.4 ? 2 : 1;
    return `building-habitat-${level}`;
  }
  return `building-${type}`;
}
