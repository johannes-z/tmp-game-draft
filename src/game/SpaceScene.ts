import Phaser from 'phaser';
import { isoToWorld } from '../art/iso';
import { STATION_FRAMES } from '../art/library';
import { PlanetGlobe, type GlobeMarker } from '../art/planetSphere';
import { BUILDINGS, LOCATIONS, LOCATION_IDS, PLANET_IDS, STAR_POSITION } from '../simulation/content';
import { getPlanetPopulation, interpolateShip } from '../simulation/Simulation';
import type { LocationId, PlanetId } from '../simulation/types';
import type { GameContext } from './GameContext';

const LABEL_STYLE: Phaser.Types.GameObjects.Text.TextStyle = {
  fontFamily: 'Silkscreen',
  fontSize: '8px',
  color: '#f0e4c4',
  stroke: '#0a0c12',
  strokeThickness: 2,
  resolution: 1,
};

const TRAIL_LENGTH = 26;
const MARKER_COLORS: Partial<Record<string, number>> = {
  habitat: 0xffe6a0,
  spaceport: 0x6affd8,
  farm: 0xb8e070,
  waterRig: 0x8ad8f0,
  mine: 0xf0a050,
  smelter: 0xff8a50,
  provisioner: 0xf0e8c0,
  atelier: 0xe08ae0,
};

interface PlanetView {
  globe: PlanetGlobe;
  base: Phaser.Textures.CanvasTexture;
  clouds: Phaser.Textures.CanvasTexture;
  image: Phaser.GameObjects.Image;
  cloudImage: Phaser.GameObjects.Image;
  label: Phaser.GameObjects.Text;
  status: Phaser.GameObjects.Text;
  dock: Phaser.GameObjects.Image;
}

/** The system map: star, planets (as globes), the exchange, the freighter and its route. */
export class SpaceScene extends Phaser.Scene {
  private readonly planets = new Map<PlanetId, PlanetView>();
  /** System-map details that fade out while diving into a planet. */
  private readonly details: { setAlpha(value: number): unknown; setVisible(value: boolean): unknown }[] = [];
  private station!: Phaser.GameObjects.Image;
  private ship!: Phaser.GameObjects.Image;
  private shipGlow!: Phaser.GameObjects.Graphics;
  private shipLabel!: Phaser.GameObjects.Text;
  private sun!: Phaser.GameObjects.Image;
  private overlay!: Phaser.GameObjects.Graphics;
  private routeGraphics!: Phaser.GameObjects.Graphics;
  private readonly trail: { x: number; y: number }[] = [];
  private hovered: LocationId | 'ship' | null = null;
  private lastClick = { target: '', time: 0 };
  private frame = 0;
  /** Labels keep a constant on-screen size (2× pixel font) at every zoom level. */
  private readonly labels: { text: Phaser.GameObjects.Text; x: number; y: number; offset: number }[] = [];

  constructor(private readonly context: GameContext) {
    super({ key: 'space', active: true });
  }

  create(): void {
    this.context.art.register(this.textures);

    const orbits = this.add.graphics().setDepth(-50);
    for (const location of LOCATION_IDS) {
      const position = LOCATIONS[location].position;
      const radius = Math.hypot(position.x - STAR_POSITION.x, position.y - STAR_POSITION.y);
      const steps = Math.floor(radius * 1.2);
      for (let step = 0; step < steps; step += 2) {
        const angle = (step / steps) * Math.PI * 2;
        orbits.fillStyle(0x6a7aa8, 0.22);
        orbits.fillRect(Math.round(STAR_POSITION.x + Math.cos(angle) * radius), Math.round(STAR_POSITION.y + Math.sin(angle) * radius), 1, 1);
      }
    }
    this.details.push(orbits);
    this.sun = this.add.image(STAR_POSITION.x, STAR_POSITION.y, 'sun').setDepth(-40);
    this.details.push(this.sun);
    this.details.push(this.label(STAR_POSITION.x, STAR_POSITION.y + 30, 16, 'HELIOS', '#ffd38a'));

    this.routeGraphics = this.add.graphics().setDepth(-10);
    this.overlay = this.add.graphics().setDepth(20);
    this.details.push(this.routeGraphics, this.overlay);

    for (const planetId of PLANET_IDS) {
      const location = LOCATIONS[planetId];
      const globe = new PlanetGlobe(planetId, this.context.art.faces[planetId]);
      const base = this.textures.addCanvas(`globe-${planetId}`, globe.base);
      const clouds = this.textures.addCanvas(`clouds-${planetId}`, globe.clouds);
      if (!base || !clouds) throw new Error('Could not create planet textures.');
      const image = this.add.image(location.position.x, location.position.y, `globe-${planetId}`).setDepth(0);
      const cloudImage = this.add.image(location.position.x, location.position.y, `clouds-${planetId}`).setDepth(1);
      const dock = this.add.image(location.harbor.x, location.harbor.y, 'dock').setDepth(2);
      const label = this.label(location.position.x, location.position.y + location.radius, 22, location.name.toUpperCase());
      const status = this.label(location.position.x, location.position.y + location.radius, 40, '', '#9fb4c4');
      this.details.push(dock, label, status);
      this.planets.set(planetId, { globe, base, clouds, image, cloudImage, label, status, dock });
    }

    const exchange = LOCATIONS.exchange;
    this.station = this.add.image(exchange.position.x, exchange.position.y, 'station-0').setDepth(1);
    this.details.push(this.station);
    this.details.push(this.label(exchange.position.x, exchange.position.y + 20, 16, exchange.name.toUpperCase(), '#ffd38a'));

    this.shipGlow = this.add.graphics().setDepth(4);
    this.ship = this.add.image(0, 0, 'ship').setDepth(5);
    this.shipLabel = this.label(0, 0, -24, this.context.state.ship.name.toUpperCase(), '#ffe08a');
    this.details.push(this.shipGlow, this.ship, this.shipLabel);
  }

  /** A label anchored at a world point, offset by `offset` screen px. */
  private label(x: number, y: number, offset: number, text: string, color?: string): Phaser.GameObjects.Text {
    const object = this.add.text(x, y, text, color ? { ...LABEL_STYLE, color } : LABEL_STYLE).setOrigin(0.5).setDepth(10);
    this.labels.push({ text: object, x, y, offset });
    return object;
  }

  private pick(screenX: number, screenY: number): LocationId | 'ship' | null {
    const point = this.context.view.screenToSpace(screenX, screenY);
    const ship = interpolateShip(this.context.state, this.context.alpha).position;
    if (Math.hypot(point.x - ship.x, point.y - ship.y) < 12) return 'ship';
    for (const location of LOCATION_IDS) {
      const definition = LOCATIONS[location];
      if (Math.hypot(point.x - definition.position.x, point.y - definition.position.y) <= definition.radius + 6) return location;
      if (Math.hypot(point.x - definition.harbor.x, point.y - definition.harbor.y) <= 9) return location;
    }
    return null;
  }

  /** Left click routed from the input layer while the system map is in view. */
  handleClick(screenX: number, screenY: number): void {
    const target = this.pick(screenX, screenY);
    const now = this.time.now;
    const doubleClick = target !== null && this.lastClick.target === target && now - this.lastClick.time < 380;
    this.lastClick = { target: target ?? '', time: now };
    if (target === 'ship') {
      this.context.select({ kind: 'ship' });
    } else if (target) {
      if (doubleClick && target !== 'exchange') this.context.enterSurface(target);
      else this.context.select({ kind: 'location', id: target });
    } else {
      this.context.select(null);
    }
  }

  update(): void {
    const context = this.context;
    const view = context.view;
    const camera = this.cameras.main;
    const visible = view.surfaceAlpha < 1;
    camera.setVisible(visible);
    if (!visible) return;
    camera.setZoom(view.zoom);
    camera.centerOn(view.center.x, view.center.y);
    this.frame += 1;

    const detailAlpha = view.detailAlpha;
    for (const object of this.details) {
      object.setVisible(detailAlpha > 0.01);
      object.setAlpha(detailAlpha);
    }
    for (const label of this.labels) {
      label.text.setScale(2 / view.zoom).setPosition(label.x, label.y + label.offset / view.zoom);
    }

    const t = context.renderTick;
    const state = context.state;

    // Globes: static faces (the colony faces the camera), drifting clouds, colony markers.
    for (const [planetId, planetView] of this.planets) {
      const planet = state.planets[planetId];
      const markers: GlobeMarker[] = planet.buildings
        .filter((building) => building.constructionTicks === 0 || building.type === 'spaceport')
        .map((building) => {
          const size = BUILDINGS[building.type].size;
          const center = isoToWorld(building.x + size / 2, building.y + size / 2);
          return { x: Math.round(center.x), y: Math.round(center.y), color: MARKER_COLORS[building.type] ?? 0xffffff };
        });
      if (planetView.globe.setMarkers(markers)) planetView.base.refresh();
      // Clouds are cheap but not free: refresh them every other frame.
      if (this.frame % 2 === planetId.length % 2) {
        planetView.globe.renderClouds(t);
        planetView.clouds.refresh();
      }
      planetView.cloudImage.setAlpha(1 - Math.min(1, Math.max(0, (view.zoom - 6) / 8)));
      planetView.status.setText(planet.settled ? `${Math.floor(getPlanetPopulation(planet))} RESIDENTS` : 'UNSETTLED');
    }
    this.station.setTexture(`station-${Math.floor(t / 3) % STATION_FRAMES}`);
    this.sun.setScale(1 + Math.sin(t * 0.05) * 0.015);

    // Hover feedback (only while the system map has the input).
    if (view.mode === 'space' && context.pointer.inside && !view.travelling) {
      this.hovered = this.pick(context.pointer.x, context.pointer.y);
      this.game.canvas.style.cursor = this.hovered ? 'pointer' : 'default';
    } else {
      this.hovered = null;
    }

    if (detailAlpha <= 0.01) return;

    // Ship (interpolated between simulation ticks).
    const { position, heading } = interpolateShip(state, context.alpha);
    const docked = state.ship.status === 'docked';
    this.ship.setPosition(position.x, position.y).setRotation(heading);
    const shipLabel = this.labels.find((label) => label.text === this.shipLabel);
    if (shipLabel) {
      shipLabel.x = position.x;
      shipLabel.y = position.y;
    }
    this.shipLabel.setPosition(position.x, position.y - 24 / view.zoom).setVisible(!docked || this.hovered === 'ship');
    this.trail.push({ x: position.x, y: position.y });
    if (this.trail.length > TRAIL_LENGTH || docked) this.trail.shift();
    this.shipGlow.clear();
    this.trail.forEach((point, index) => {
      const alpha = (index / this.trail.length) * 0.5;
      this.shipGlow.fillStyle(index % 2 ? 0xffb050 : 0x6ad8f0, alpha);
      this.shipGlow.fillRect(Math.round(point.x), Math.round(point.y), 1, 1);
    });
    if (!docked && Math.floor(t) % 2 === 0) {
      this.shipGlow.fillStyle(0xffc060, 0.9);
      this.shipGlow.fillRect(Math.round(position.x - Math.cos(heading) * 12), Math.round(position.y - Math.sin(heading) * 12), 2, 2);
    }

    this.drawRoute(t);
    this.drawSelection(t);
  }

  private drawRoute(t: number): void {
    const graphics = this.routeGraphics;
    graphics.clear();
    const route = this.context.state.ship.route;
    if (route.length < 2) return;
    const selected = this.context.ui.selection?.kind === 'ship' || this.context.ui.drawer === 'fleet';
    const phase = Math.floor(t * 0.5) % 8;
    for (let index = 0; index < route.length; index += 1) {
      const from = LOCATIONS[route[index].location].harbor;
      const to = LOCATIONS[route[(index + 1) % route.length].location].harbor;
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      const steps = Math.floor(length / 2);
      for (let step = 0; step < steps; step += 1) {
        if ((step + 8 - phase) % 8 >= 4) continue;
        const k = step / steps;
        graphics.fillStyle(selected ? 0xffd38a : 0xb8a070, selected ? 0.75 : 0.35);
        graphics.fillRect(Math.round(from.x + (to.x - from.x) * k), Math.round(from.y + (to.y - from.y) * k), 1, 1);
      }
    }
  }

  private drawSelection(t: number): void {
    const overlay = this.overlay;
    overlay.clear();
    const selection = this.context.ui.selection;
    const ring = (x: number, y: number, radius: number, color: number, alpha: number) => {
      const steps = Math.floor(radius * 7);
      for (let step = 0; step < steps; step += 1) {
        if (step % 6 >= 4) continue;
        const angle = (step / steps) * Math.PI * 2 + t * 0.01;
        overlay.fillStyle(color, alpha);
        overlay.fillRect(Math.round(x + Math.cos(angle) * radius), Math.round(y + Math.sin(angle) * radius), 1, 1);
      }
    };
    if (selection?.kind === 'location') {
      const location = LOCATIONS[selection.id];
      ring(location.position.x, location.position.y, location.radius + 7, 0xffd38a, 0.95);
    } else if (selection?.kind === 'ship') {
      const { position } = interpolateShip(this.context.state, this.context.alpha);
      ring(position.x, position.y, 13, 0xffd38a, 0.95);
    }
    if (this.hovered && this.hovered !== 'ship' && !(selection?.kind === 'location' && selection.id === this.hovered)) {
      const location = LOCATIONS[this.hovered];
      ring(location.position.x, location.position.y, location.radius + 7, 0xffffff, 0.4);
    }
    for (const planetId of PLANET_IDS) {
      if (this.context.state.planets[planetId].settled) continue;
      const location = LOCATIONS[planetId];
      ring(location.position.x, location.position.y, location.radius + 11, 0xe8906a, 0.35);
    }
  }
}
