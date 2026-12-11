import Phaser from 'phaser';
import { tileDecor } from '../art/decor';
import { GRID_BOUNDS, isoToWorld, worldToIso } from '../art/iso';
import { buildingTextureKey } from '../art/library';
import { PixelCanvas } from '../art/pixel';
import { BUILDINGS, PLANET_IDS } from '../simulation/content';
import { buildingAt, checkPlacement } from '../simulation/placement';
import { scatter } from '../simulation/terrain';
import type { Building, BuildingId, Planet, PlanetId } from '../simulation/types';
import type { GameContext } from './GameContext';

interface BuildingView {
  image: Phaser.GameObjects.Image;
  modules: Phaser.GameObjects.Image[];
  warning: Phaser.GameObjects.Image;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  color: number;
}

interface Tile {
  u: number;
  v: number;
}

const LANDING_TICKS = 9;
const OVERLAY_DEPTH = 1_000_000;

/** Draw a pixel-exact line into a Graphics object (keeps the retro look). */
function pixelLine(graphics: Phaser.GameObjects.Graphics, x0: number, y0: number, x1: number, y1: number): void {
  let ax = Math.round(x0);
  let ay = Math.round(y0);
  const bx = Math.round(x1);
  const by = Math.round(y1);
  const dx = Math.abs(bx - ax);
  const dy = -Math.abs(by - ay);
  const sx = ax < bx ? 1 : -1;
  const sy = ay < by ? 1 : -1;
  let err = dx + dy;
  for (let guard = 0; guard < 4000; guard += 1) {
    graphics.fillRect(ax, ay, 1, 1);
    if (ax === bx && ay === by) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      ax += sx;
    }
    if (e2 <= dx) {
      err += dx;
      ay += sy;
    }
  }
}

function footprintOutline(graphics: Phaser.GameObjects.Graphics, x: number, y: number, size: number): void {
  const a = isoToWorld(x, y);
  const b = isoToWorld(x + size, y);
  const c = isoToWorld(x + size, y + size);
  const d = isoToWorld(x, y + size);
  pixelLine(graphics, a.x, a.y, b.x - 1, b.y);
  pixelLine(graphics, b.x - 1, b.y, c.x, c.y - 1);
  pixelLine(graphics, c.x, c.y - 1, d.x, d.y);
  pixelLine(graphics, d.x, d.y, a.x, a.y);
}

function footprintPoints(x: number, y: number, size: number): Phaser.Math.Vector2[] {
  return [isoToWorld(x, y), isoToWorld(x + size, y), isoToWorld(x + size, y + size), isoToWorld(x, y + size)]
    .map((point) => new Phaser.Math.Vector2(point.x, point.y));
}

/**
 * Everything drawn on one planet's surface, kept in its own depth-sorted
 * layer. Both planets are built up front, so diving into either is instant.
 */
class PlanetSurface {
  readonly layer: Phaser.GameObjects.Layer;
  private readonly grid: Phaser.GameObjects.Image;
  private readonly ground: Phaser.GameObjects.Graphics;
  private readonly overlay: Phaser.GameObjects.Graphics;
  private readonly effects: Phaser.GameObjects.Graphics;
  private readonly ghost: Phaser.GameObjects.Image;
  private readonly selectionOutline: Phaser.GameObjects.Image;
  private readonly hoverOutline: Phaser.GameObjects.Image;
  private readonly lander: Phaser.GameObjects.Image;
  private readonly landerShadow: Phaser.GameObjects.Graphics;
  private readonly decor = new Map<number, Phaser.GameObjects.Image[]>();
  private readonly buildings = new Map<string, BuildingView>();
  private readonly waterPoints: { x: number; y: number; phase: number }[];
  private particles: Particle[] = [];
  private occupancyKey = '';
  private gridKey = '';
  private lastRenderTick: number;

  constructor(private readonly scene: Phaser.Scene, private readonly context: GameContext, readonly planetId: PlanetId) {
    const add = scene.add;
    this.layer = add.layer();
    this.layer.add(add.image(0, 0, `terrain-${planetId}`).setOrigin(0, 0).setDepth(-2));
    this.grid = add.image(GRID_BOUNDS.x, GRID_BOUNDS.y, `terrain-${planetId}`).setOrigin(0, 0).setDepth(-1).setVisible(false);
    this.ground = add.graphics().setDepth(-0.5);
    this.overlay = add.graphics().setDepth(OVERLAY_DEPTH);
    this.effects = add.graphics().setDepth(OVERLAY_DEPTH - 10);
    this.ghost = add.image(0, 0, 'building-habitat-1').setOrigin(0.5, 1).setAlpha(0.72).setVisible(false).setDepth(OVERLAY_DEPTH - 1);
    this.landerShadow = add.graphics().setDepth(OVERLAY_DEPTH - 30);
    this.selectionOutline = add.image(0, 0, 'building-habitat-1-outline').setOrigin(0.5, 1).setVisible(false);
    this.hoverOutline = add.image(0, 0, 'building-habitat-1-outline').setOrigin(0.5, 1).setVisible(false);
    this.lander = add.image(0, 0, 'lander').setOrigin(0.5, 1).setVisible(false);
    this.layer.add([this.grid, this.ground, this.overlay, this.effects, this.ghost, this.landerShadow, this.selectionOutline, this.hoverOutline, this.lander]);

    // Live decor sprites on the colony grid (the rest of the planet face is baked).
    const planet = context.state.planets[planetId];
    const trees = context.art.treeCount[planetId];
    for (let y = 0; y < planet.height; y += 1) {
      for (let x = 0; x < planet.width; x += 1) {
        const index = y * planet.width + x;
        const images = tileDecor(planetId, x, y, planet.tiles[index], trees)
          .map((stamp) => add.image(stamp.x, stamp.y, stamp.key).setOrigin(0.5, 1).setDepth(stamp.y));
        if (images.length === 0) continue;
        this.layer.add(images);
        this.decor.set(index, images);
      }
    }

    this.waterPoints = context.art.terrain[planetId].waterPoints.map((point, index) => ({ ...point, phase: scatter(index, 3, 91) }));
    this.lastRenderTick = context.renderTick;
  }

  private get planet(): Planet {
    return this.context.state.planets[this.planetId];
  }

  update(t: number, hoverTile: Tile | null, view: { x: number; y: number; width: number; height: number }): void {
    const dt = Math.max(0, t - this.lastRenderTick);
    this.lastRenderTick = t;
    this.syncBuildings(t);
    this.updateGrid();
    this.updateEffects(t, dt, view);
    this.updateLander();
    this.drawOverlay(t, hoverTile);
  }

  /* ------------------------------ buildings ----------------------------- */

  private syncBuildings(t: number): void {
    const planet = this.planet;
    const add = this.scene.add;
    const seen = new Set<string>();
    for (const building of planet.buildings) {
      seen.add(building.id);
      const definition = BUILDINGS[building.type];
      const size = definition.size;
      let view = this.buildings.get(building.id);
      if (!view) {
        view = {
          image: add.image(0, 0, 'construction-2').setOrigin(0.5, 1),
          modules: [],
          warning: add.image(0, 0, 'icon-warning').setOrigin(0.5, 1).setDepth(OVERLAY_DEPTH - 5).setVisible(false),
        };
        this.layer.add([view.image, view.warning]);
        this.buildings.set(building.id, view);
      }
      const anchor = isoToWorld(building.x + size, building.y + size);
      const key = building.constructionTicks > 0
        ? `construction-${size}`
        : buildingTextureKey(building.type, building.residents / (definition.housingCapacity ?? 1));
      if (view.image.texture.key !== key) view.image.setTexture(key);
      view.image.setPosition(anchor.x, anchor.y).setDepth(anchor.y);

      while (view.modules.length < building.modules.length) {
        const image = add.image(0, 0, 'module-precision').setOrigin(0.5, 1);
        this.layer.add(image);
        view.modules.push(image);
      }
      building.modules.forEach((moduleId, index) => {
        const slot = index === 0
          ? isoToWorld(building.x + 0.3, building.y + size - 0.3)
          : isoToWorld(building.x + size - 0.3, building.y + 0.3);
        const image = view.modules[index];
        if (image.texture.key !== `module-${moduleId}`) image.setTexture(`module-${moduleId}`);
        image.setPosition(slot.x, slot.y + 2).setDepth(anchor.y + 0.5);
      });

      const stalled = building.stalled && building.constructionTicks === 0;
      view.warning.setVisible(stalled);
      if (stalled) {
        const bob = Math.round(Math.sin(t * 0.3) * 1.5);
        view.warning.setPosition(anchor.x, anchor.y - view.image.height - 2 + bob);
      }
    }
    for (const [id, view] of this.buildings) {
      if (seen.has(id)) continue;
      view.image.destroy();
      view.warning.destroy();
      view.modules.forEach((image) => image.destroy());
      this.buildings.delete(id);
    }

    const occupancy = planet.buildings.map((building) => building.id).join(',');
    if (occupancy !== this.occupancyKey) {
      this.occupancyKey = occupancy;
      for (const [index, images] of this.decor) {
        const visible = !buildingAt(planet, index % planet.width, Math.floor(index / planet.width));
        for (const image of images) image.setVisible(visible);
      }
      this.gridKey = '';
    }
  }

  /** Bake a buildable-grid overlay while a construction tool is active. */
  private updateGrid(): void {
    const { placing, demolishing } = this.context.ui;
    if (!placing && !demolishing) {
      this.grid.setVisible(false);
      return;
    }
    const key = `${placing ?? 'demolish'}:${this.occupancyKey}`;
    if (key !== this.gridKey) {
      this.gridKey = key;
      const planet = this.planet;
      const canvas = new PixelCanvas(GRID_BOUNDS.width + 2, GRID_BOUNDS.height + 2);
      const required = placing ? BUILDINGS[placing].requiredResource : undefined;
      const local = (u: number, v: number): [number, number] => {
        const point = isoToWorld(u, v);
        return [point.x - GRID_BOUNDS.x, point.y - GRID_BOUNDS.y];
      };
      for (let y = 0; y < planet.height; y += 1) {
        for (let x = 0; x < planet.width; x += 1) {
          const tile = planet.tiles[y * planet.width + x];
          if (!tile.buildable) continue;
          const occupied = buildingAt(planet, x, y);
          const a = local(x, y);
          const b = local(x + 1, y);
          const c = local(x + 1, y + 1);
          const d = local(x, y + 1);
          if (required && tile.resource === required && !occupied) {
            const color = required === 'ore' ? 0xffa040 : required === 'water' ? 0x6ad8f0 : 0xd8e070;
            canvas.poly([a, b, c, d], color, 80);
          } else if (occupied) {
            canvas.poly([a, b, c, d], 0x000000, 40);
          }
          canvas.line(a[0], a[1], b[0] - 1, b[1], 0xffffff, 46);
          canvas.line(a[0] - 1, a[1], d[0], d[1], 0xffffff, 46);
        }
      }
      const textureKey = `grid-overlay-${this.planetId}`;
      const textures = this.scene.textures;
      if (textures.exists(textureKey)) textures.remove(textureKey);
      textures.addCanvas(textureKey, canvas.toCanvas());
      this.grid.setTexture(textureKey);
    }
    this.grid.setVisible(true);
  }

  /* ------------------------------- effects ------------------------------ */

  private updateEffects(t: number, dt: number, view: { x: number; y: number; width: number; height: number }): void {
    const planet = this.planet;
    for (const building of planet.buildings) {
      if (!building.cycleActive || building.constructionTicks > 0) continue;
      const emitters: { u: number; v: number; z: number; color: number; rate: number }[] = [];
      if (building.type === 'smelter') {
        emitters.push({ u: 0.55, v: 0.65, z: 42, color: 0x8a8580, rate: 0.9 }, { u: 0.95, v: 0.6, z: 35, color: 0x9a9590, rate: 0.6 });
      } else if (building.type === 'mine') {
        emitters.push({ u: 1.45, v: 1.4, z: 6, color: 0xa07050, rate: 0.35 });
      } else if (building.type === 'provisioner') {
        emitters.push({ u: 0.65, v: 1.55, z: 24, color: 0xe8e8e0, rate: 0.25 });
      } else if (building.type === 'atelier') {
        emitters.push({ u: 1.0, v: 1.0, z: 22, color: 0xff7ae0, rate: 0.2 });
      } else if (building.type === 'waterRig') {
        emitters.push({ u: 1.45, v: 1.45, z: 2, color: 0xbfefff, rate: 0.3 });
      }
      for (const emitter of emitters) {
        const expected = emitter.rate * dt;
        const count = Math.floor(expected) + (scatter(Math.floor(t * 10), building.x * 31 + building.y, 5) < expected % 1 ? 1 : 0);
        for (let n = 0; n < count; n += 1) {
          const origin = isoToWorld(building.x + emitter.u, building.y + emitter.v);
          const seed = scatter(this.particles.length + n, Math.floor(t * 7), 9);
          this.particles.push({
            x: origin.x + (seed - 0.5) * 2,
            y: origin.y - emitter.z,
            vx: 0.08 + (seed - 0.5) * 0.12,
            vy: -0.22 - seed * 0.1,
            age: 0,
            life: 22 + seed * 14,
            color: emitter.color,
          });
        }
      }
    }
    if (this.particles.length > 600) this.particles.splice(0, this.particles.length - 600);

    const graphics = this.effects;
    graphics.clear();
    this.particles = this.particles.filter((particle) => {
      particle.age += dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      if (particle.age >= particle.life) return false;
      const k = particle.age / particle.life;
      graphics.fillStyle(particle.color, (1 - k) * 0.75);
      const size = k > 0.5 ? 2 : 1;
      graphics.fillRect(Math.round(particle.x), Math.round(particle.y), size, size);
      return true;
    });

    // Water glints (only those on screen).
    const right = view.x + view.width;
    const bottom = view.y + view.height;
    for (const point of this.waterPoints) {
      if (point.x < view.x || point.y < view.y || point.x > right || point.y > bottom) continue;
      const phase = (t * 0.02 + point.phase) % 1;
      if (phase > 0.12) continue;
      graphics.fillStyle(0xe8f8ff, phase < 0.06 ? 0.9 : 0.5);
      graphics.fillRect(point.x, point.y, 1, 1);
      if (phase < 0.06) graphics.fillRect(point.x - 1, point.y, 3, 1);
    }
  }

  private updateLander(): void {
    const ship = this.context.state.ship;
    const shadow = this.landerShadow;
    shadow.clear();
    const port = this.planet.buildings.find((building) => building.type === 'spaceport');
    if (!port || ship.status !== 'docked' || ship.location !== this.planetId) {
      this.lander.setVisible(false);
      return;
    }
    const alpha = this.context.alpha;
    const elapsed = ship.dockTicksTotal - ship.dockTicksRemaining + alpha;
    const remaining = Math.max(0, ship.dockTicksRemaining - alpha);
    const landing = Math.max(0, 1 - elapsed / LANDING_TICKS);
    const takeoff = Math.max(0, 1 - remaining / LANDING_TICKS);
    const lift = Math.max(landing, takeoff);
    const altitude = Math.round(lift * lift * 140);
    const pad = isoToWorld(port.x + 1.6, port.y + 1.6);
    this.lander.setVisible(true)
      .setPosition(pad.x, pad.y + 16 - altitude)
      .setDepth(lift > 0.05 ? OVERLAY_DEPTH - 20 : pad.y + 16);
    shadow.fillStyle(0x000000, 0.35 * (1 - lift * 0.7));
    const width = Math.round(28 * (1 - lift * 0.5));
    shadow.fillEllipse(pad.x, pad.y + 2, width, Math.round(width / 2));
    if (lift > 0.02) {
      shadow.fillStyle(0xffc060, 0.85);
      shadow.fillRect(pad.x - 2, pad.y + 16 - altitude, 4, 2);
      shadow.fillStyle(0x6ad8f0, 0.6);
      shadow.fillRect(pad.x - 1, pad.y + 18 - altitude, 2, 3);
    }
  }

  /* ---------------------------- interaction ----------------------------- */

  placementAnchor(type: BuildingId, hoverTile: Tile | null): { x: number; y: number } | null {
    if (!hoverTile) return null;
    const size = BUILDINGS[type].size;
    return { x: Math.floor(hoverTile.u - size / 2 + 0.5), y: Math.floor(hoverTile.v - size / 2 + 0.5) };
  }

  buildingUnder(hoverTile: Tile | null): Building | undefined {
    if (!hoverTile) return undefined;
    return buildingAt(this.planet, Math.floor(hoverTile.u), Math.floor(hoverTile.v));
  }

  private drawOverlay(t: number, hoverTile: Tile | null): void {
    const graphics = this.ground;
    graphics.clear();
    this.overlay.clear();
    const ui = this.context.ui;
    const planet = this.planet;
    this.ghost.setVisible(false);
    this.selectionOutline.setVisible(false);
    this.hoverOutline.setVisible(false);

    // Construction progress (interpolated between ticks).
    for (const building of planet.buildings) {
      if (building.constructionTicks <= 0) continue;
      const definition = BUILDINGS[building.type];
      const anchor = isoToWorld(building.x + definition.size, building.y + definition.size);
      const progress = Math.min(1, (definition.buildTicks - building.constructionTicks + this.context.alpha) / definition.buildTicks);
      this.bar(anchor.x, anchor.y - definition.size * 16 - 8, 22, progress, 0xe8c84a);
    }

    const selection = ui.selection;
    if (selection?.kind === 'building' && selection.planet === planet.id) {
      const building = planet.buildings.find((candidate) => candidate.id === selection.id);
      if (building) {
        const definition = BUILDINGS[building.type];
        const pulse = 0.75 + Math.sin(t * 0.25) * 0.25;
        graphics.fillStyle(0xffd38a, 0.22);
        graphics.fillPoints(footprintPoints(building.x, building.y, definition.size), true);
        graphics.fillStyle(0xffe6a8, pulse);
        footprintOutline(graphics, building.x, building.y, definition.size);
        this.placeOutline(this.selectionOutline, building, 0xffd36a, pulse);
        const recipe = definition.recipe;
        if (recipe && building.constructionTicks === 0) {
          const anchor = isoToWorld(building.x + definition.size, building.y + definition.size);
          const progress = building.cycleActive ? (building.cycleProgress + this.context.alpha) / recipe.cycleTicks : 0;
          this.bar(anchor.x, anchor.y + 4, 26, Math.min(1, progress), building.stalled ? 0xe84a3a : 0x6ad86a);
        }
      }
    }

    if (ui.placing) {
      const anchor = this.placementAnchor(ui.placing, hoverTile);
      if (!anchor) return;
      const definition = BUILDINGS[ui.placing];
      const error = checkPlacement(planet, ui.placing, anchor.x, anchor.y);
      const valid = error === null && planet.settled && this.context.state.wallet >= definition.cost;
      for (let dy = 0; dy < definition.size; dy += 1) {
        for (let dx = 0; dx < definition.size; dx += 1) {
          graphics.fillStyle(valid ? 0x6ad86a : 0xe84a3a, 0.28);
          graphics.fillPoints(footprintPoints(anchor.x + dx, anchor.y + dy, 1), true);
        }
      }
      graphics.fillStyle(valid ? 0xb8ffb0 : 0xff8a7a, 0.95);
      footprintOutline(graphics, anchor.x, anchor.y, definition.size);
      const base = isoToWorld(anchor.x + definition.size, anchor.y + definition.size);
      this.ghost.setTexture(buildingTextureKey(ui.placing, 0.5)).setPosition(base.x, base.y).setVisible(true);
      if (valid) this.ghost.clearTint();
      else this.ghost.setTint(0xff8a7a);
      return;
    }

    const hovered = this.buildingUnder(hoverTile);
    if (hovered && !(selection?.kind === 'building' && selection.id === hovered.id)) {
      const size = BUILDINGS[hovered.type].size;
      if (ui.demolishing) {
        graphics.fillStyle(0xff5a4a, 0.3);
        graphics.fillPoints(footprintPoints(hovered.x, hovered.y, size), true);
      }
      graphics.fillStyle(ui.demolishing ? 0xff5a4a : 0xffffff, ui.demolishing ? 0.95 : 0.6);
      footprintOutline(graphics, hovered.x, hovered.y, size);
      this.placeOutline(this.hoverOutline, hovered, ui.demolishing ? 0xff5a4a : 0xffffff, ui.demolishing ? 1 : 0.7);
    }
  }

  private placeOutline(outline: Phaser.GameObjects.Image, building: Building, color: number, alpha: number): void {
    const view = this.buildings.get(building.id);
    if (!view) {
      outline.setVisible(false);
      return;
    }
    const key = `${view.image.texture.key}-outline`;
    if (outline.texture.key !== key) outline.setTexture(key);
    outline.setPosition(view.image.x, view.image.y + 1)
      .setDepth(view.image.depth + 0.2)
      .setTint(color)
      .setAlpha(alpha)
      .setVisible(true);
  }

  private bar(cx: number, y: number, width: number, progress: number, color: number): void {
    const graphics = this.overlay;
    const x = Math.round(cx - width / 2);
    graphics.fillStyle(0x0a0c10, 0.85);
    graphics.fillRect(x - 1, Math.round(y) - 1, width + 2, 4);
    graphics.fillStyle(0x3a3e44, 1);
    graphics.fillRect(x, Math.round(y), width, 2);
    graphics.fillStyle(color, 1);
    graphics.fillRect(x, Math.round(y), Math.round(width * Math.max(0, progress)), 2);
  }
}

/**
 * Planet surfaces. The camera follows the shared view controller: the
 * surface is mapped onto its globe in the system map, so this scene simply
 * fades in on top of it as the camera dives into the planet.
 */
export class SurfaceScene extends Phaser.Scene {
  private readonly surfaces = new Map<PlanetId, PlanetSurface>();
  private hoverTile: Tile | null = null;

  constructor(private readonly context: GameContext) {
    super({ key: 'surface', active: true });
  }

  create(): void {
    this.context.art.register(this.textures);
    for (const planetId of PLANET_IDS) {
      this.surfaces.set(planetId, new PlanetSurface(this, this.context, planetId));
    }
  }

  private get surface(): PlanetSurface {
    return this.surfaces.get(this.context.view.anchor) as PlanetSurface;
  }

  /** Left click routed from the input layer while a surface is in view. */
  handleClick(screenX: number, screenY: number): void {
    const local = this.context.view.screenToLocal(screenX, screenY);
    const tile = worldToIso(local.x, local.y);
    const ui = this.context.ui;
    const surface = this.surface;
    if (ui.placing) {
      const anchor = surface.placementAnchor(ui.placing, tile);
      if (anchor) this.context.placeAt(anchor.x, anchor.y);
      return;
    }
    const building = surface.buildingUnder(tile);
    if (ui.demolishing) {
      if (building) this.context.demolish(building.id);
      return;
    }
    this.context.select(building ? { kind: 'building', planet: surface.planetId, id: building.id } : null);
  }

  update(): void {
    const context = this.context;
    const view = context.view;
    const camera = this.cameras.main;
    const alpha = view.surfaceAlpha;
    camera.setVisible(alpha > 0.001);
    if (alpha <= 0.001) return;

    const local = view.spaceToLocal(view.center);
    camera.setZoom(view.surfaceZoom);
    camera.centerOn(local.x, local.y);
    camera.setAlpha(alpha);
    for (const [planetId, surface] of this.surfaces) surface.layer.setVisible(planetId === view.anchor);

    const interactive = view.mode === 'surface' && !view.travelling && context.pointer.inside;
    if (interactive) {
      const pointer = view.screenToLocal(context.pointer.x, context.pointer.y);
      this.hoverTile = worldToIso(pointer.x, pointer.y);
    } else {
      this.hoverTile = null;
    }
    this.surface.update(context.renderTick, this.hoverTile, view.surfaceView());

    if (interactive) {
      const hovered = this.surface.buildingUnder(this.hoverTile);
      this.game.canvas.style.cursor = context.ui.demolishing ? 'crosshair' : context.ui.placing ? 'copy' : hovered ? 'pointer' : 'default';
    }
  }
}
