import { DISC_CENTER, DISC_RADIUS, surfaceScale } from '../art/iso';
import { LOCATIONS, PLANET_IDS } from '../simulation/content';
import type { PlanetId, Vec2 } from '../simulation/types';

/*
 * One continuous camera for the whole game. `zoom` and `center` are in
 * system-map units. Each planet's surface is mapped onto its globe: a surface
 * pixel is `surfaceScale(planet)` system units, centred on the planet. The
 * system map and the surface scenes both derive their Phaser cameras from this
 * state, so zooming into a planet flows straight into its surface.
 */

/** Integer zoom steps on the system map (crisp pixels). */
export const SPACE_ZOOM_LEVELS = [1, 2, 3, 4];
/** Integer pixel scales on a planet surface. */
export const SURFACE_ZOOM_LEVELS = [1, 2, 3, 4];
export const SYSTEM_CENTER: Vec2 = { x: -20, y: 5 };
const SPACE_BOUNDS = { minX: -760, maxX: 760, minY: -480, maxY: 480 };
/** Surface pixel scale at which the view counts as "on the surface". */
const SURFACE_MODE_THRESHOLD = 0.55;
const KEY_PAN_SPEED = 620; // screen px per second

export type ViewMode = 'space' | 'surface';

interface Segment {
  zoom: number;
  center: Vec2;
  duration: number;
  /** Planet whose surface is mapped while (and after) this segment plays. */
  anchor?: PlanetId;
  /** `step`: a short zoom/pan nudge. `travel`: a scripted move between views. */
  kind: 'step' | 'travel';
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/** Index of the level closest to `value` (log scale). */
function levelIndex(levels: number[], value: number): number {
  let best = 0;
  for (let index = 1; index < levels.length; index += 1) {
    if (Math.abs(Math.log(levels[index] / value)) < Math.abs(Math.log(levels[best] / value))) best = index;
  }
  return best;
}

export class ViewController {
  zoom = 2;
  center: Vec2 = { ...SYSTEM_CENTER };
  /** Planet whose surface is mapped onto the camera. */
  anchor: PlanetId = 'aster';
  viewport = { width: 1280, height: 720 };
  /** Pan keys currently held (W/A/S/D/arrow names). */
  readonly heldKeys = new Set<string>();
  onModeChange: ((mode: ViewMode) => void) | null = null;
  private queue: Segment[] = [];
  private active: { from: { zoom: number; center: Vec2 }; segment: Segment; elapsed: number } | null = null;
  private lastMode: ViewMode = 'space';

  /* ------------------------------ derived ------------------------------ */

  scale(planet: PlanetId = this.anchor): number {
    return surfaceScale(planet);
  }

  /** Pixel scale of the anchor planet's surface at the current zoom. */
  get surfaceZoom(): number {
    return this.zoom * this.scale();
  }

  /** Opacity of the surface layer (crossfade from the globe). */
  get surfaceAlpha(): number {
    return smoothstep(0.3, 0.8, this.surfaceZoom);
  }

  /** Opacity of system-map details (labels, ships, routes) while diving in. */
  get detailAlpha(): number {
    return 1 - smoothstep(4.3, 8, this.zoom);
  }

  get mode(): ViewMode {
    return this.surfaceZoom >= SURFACE_MODE_THRESHOLD ? 'surface' : 'space';
  }

  /** A scripted move between views is playing; user zoom/pan input waits. */
  get travelling(): boolean {
    return this.active?.segment.kind === 'travel' || this.queue.some((segment) => segment.kind === 'travel');
  }

  private get target(): { zoom: number; center: Vec2 } {
    const last = this.queue.at(-1) ?? this.active?.segment;
    return last ? { zoom: last.zoom, center: last.center } : { zoom: this.zoom, center: this.center };
  }

  /* ---------------------------- conversions ---------------------------- */

  planetPosition(planet: PlanetId): Vec2 {
    return LOCATIONS[planet].position;
  }

  screenToSpace(screenX: number, screenY: number): Vec2 {
    return {
      x: this.center.x + (screenX - this.viewport.width / 2) / this.zoom,
      y: this.center.y + (screenY - this.viewport.height / 2) / this.zoom,
    };
  }

  spaceToLocal(point: Vec2, planet: PlanetId = this.anchor): Vec2 {
    const scale = this.scale(planet);
    const position = this.planetPosition(planet);
    return { x: DISC_CENTER.x + (point.x - position.x) / scale, y: DISC_CENTER.y + (point.y - position.y) / scale };
  }

  localToSpace(point: Vec2, planet: PlanetId = this.anchor): Vec2 {
    const scale = this.scale(planet);
    const position = this.planetPosition(planet);
    return { x: position.x + (point.x - DISC_CENTER.x) * scale, y: position.y + (point.y - DISC_CENTER.y) * scale };
  }

  /** Screen point → anchor planet surface pixel. */
  screenToLocal(screenX: number, screenY: number): Vec2 {
    return this.spaceToLocal(this.screenToSpace(screenX, screenY));
  }

  /** Visible rectangle in system-map units. */
  spaceView(): { x: number; y: number; width: number; height: number } {
    const width = this.viewport.width / this.zoom;
    const height = this.viewport.height / this.zoom;
    return { x: this.center.x - width / 2, y: this.center.y - height / 2, width, height };
  }

  /** Visible rectangle in anchor-surface pixels. */
  surfaceView(): { x: number; y: number; width: number; height: number } {
    const center = this.spaceToLocal(this.center);
    const width = this.viewport.width / this.surfaceZoom;
    const height = this.viewport.height / this.surfaceZoom;
    return { x: center.x - width / 2, y: center.y - height / 2, width, height };
  }

  planetAt(screenX: number, screenY: number, slack = 1.25): PlanetId | null {
    const point = this.screenToSpace(screenX, screenY);
    for (const planet of PLANET_IDS) {
      const location = LOCATIONS[planet];
      if (Math.hypot(point.x - location.position.x, point.y - location.position.y) <= location.radius * slack) return planet;
    }
    return null;
  }

  private planetNearCenter(): PlanetId | null {
    let best: PlanetId | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const planet of PLANET_IDS) {
      const location = LOCATIONS[planet];
      const distance = Math.hypot(this.center.x - location.position.x, this.center.y - location.position.y);
      if (distance <= location.radius * 3 && distance < bestDistance) {
        best = planet;
        bestDistance = distance;
      }
    }
    return best;
  }

  /* ------------------------------- input ------------------------------- */

  /** Mouse wheel: step through zoom levels; past the last system level, dive into the planet. */
  wheel(direction: 1 | -1, screenX: number, screenY: number): void {
    if (this.travelling) return;
    const target = this.target;
    if (this.modeAt(target.zoom) === 'space') {
      const index = levelIndex(SPACE_ZOOM_LEVELS, target.zoom);
      if (direction > 0) {
        if (index < SPACE_ZOOM_LEVELS.length - 1) {
          this.stepZoom(SPACE_ZOOM_LEVELS[index + 1], screenX, screenY);
        } else {
          const planet = this.planetAt(screenX, screenY) ?? this.planetNearCenter();
          if (planet) this.diveInto(planet, 1);
        }
      } else if (index > 0) {
        this.stepZoom(SPACE_ZOOM_LEVELS[index - 1], screenX, screenY);
      }
      return;
    }
    const scale = this.scale();
    const index = levelIndex(SURFACE_ZOOM_LEVELS, target.zoom * scale);
    if (direction > 0) {
      if (index < SURFACE_ZOOM_LEVELS.length - 1) this.stepZoom(SURFACE_ZOOM_LEVELS[index + 1] / scale, screenX, screenY);
    } else if (index > 0) {
      this.stepZoom(SURFACE_ZOOM_LEVELS[index - 1] / scale, screenX, screenY);
    } else {
      this.riseToSpace(SPACE_ZOOM_LEVELS[SPACE_ZOOM_LEVELS.length - 1], this.planetPosition(this.anchor));
    }
  }

  /** Drag: move the view by a screen-space delta. */
  panScreen(dx: number, dy: number): void {
    if (this.travelling) return;
    if (this.active) this.finishActive();
    this.center = this.clamp({ x: this.center.x - dx / this.zoom, y: this.center.y - dy / this.zoom }, this.zoom);
  }

  /** Smoothly recentre at the current zoom (minimap clicks). */
  panTo(center: Vec2): void {
    if (this.travelling) return;
    this.start([{ zoom: this.target.zoom, center: this.clamp(center, this.target.zoom), duration: 260, kind: 'step' }]);
  }

  /** Scripted zoom into a planet's surface, optionally centred on a surface point. */
  diveInto(planet: PlanetId, level = 2, focus?: Vec2): void {
    const segments: Segment[] = [];
    if (this.mode === 'surface' && this.anchor !== planet) {
      segments.push({ zoom: SPACE_ZOOM_LEVELS[SPACE_ZOOM_LEVELS.length - 1], center: this.planetPosition(this.anchor), duration: 600, kind: 'travel' });
    }
    const scale = this.scale(planet);
    const center = focus ? this.localToSpace(focus, planet) : this.planetPosition(planet);
    const zoom = SURFACE_ZOOM_LEVELS[Math.max(0, Math.min(SURFACE_ZOOM_LEVELS.length - 1, level - 1))] / scale;
    segments.push({ zoom, center, duration: 1100, anchor: planet, kind: 'travel' });
    this.start(segments);
  }

  /** Scripted zoom out of the current surface back into the system map. */
  riseToSpace(zoom = 2, center?: Vec2): void {
    this.start([{ zoom, center: this.clamp(center ?? this.planetPosition(this.anchor), zoom, 'space'), duration: 800, kind: 'travel' }]);
  }

  /** Fly to a point of the system map (leaving any surface first). */
  flyTo(center: Vec2, zoom: number): void {
    const segments: Segment[] = [];
    if (this.mode === 'surface') {
      segments.push({ zoom: SPACE_ZOOM_LEVELS[SPACE_ZOOM_LEVELS.length - 1], center: this.planetPosition(this.anchor), duration: 650, kind: 'travel' });
    }
    segments.push({ zoom, center: this.clamp(center, zoom, 'space'), duration: 700, kind: 'travel' });
    this.start(segments);
  }

  /* ------------------------------ update ------------------------------- */

  update(deltaMs: number): void {
    const dt = Math.min(deltaMs, 100);
    if (!this.travelling && this.heldKeys.size > 0) {
      const keys = this.heldKeys;
      const x = (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0);
      const y = (keys.has('s') || keys.has('arrowdown') ? 1 : 0) - (keys.has('w') || keys.has('arrowup') ? 1 : 0);
      if (x !== 0 || y !== 0) this.panScreen((-x * KEY_PAN_SPEED * dt) / 1000, (-y * KEY_PAN_SPEED * dt) / 1000);
    }

    if (!this.active && this.queue.length > 0) this.begin(this.queue.shift() as Segment);
    if (this.active) {
      const { from, segment } = this.active;
      this.active.elapsed += dt;
      const t = Math.min(1, this.active.elapsed / segment.duration);
      const zoomT = segment.kind === 'step' ? easeOutCubic(t) : easeInOutCubic(t);
      // Travel moves the centre early so the destination is framed before the zoom accelerates.
      const centerT = segment.kind === 'step' ? zoomT : easeOutCubic(Math.min(1, t * 1.35));
      this.zoom = from.zoom * Math.pow(segment.zoom / from.zoom, zoomT);
      this.center = {
        x: from.center.x + (segment.center.x - from.center.x) * centerT,
        y: from.center.y + (segment.center.y - from.center.y) * centerT,
      };
      if (t >= 1) this.finishActive();
    }

    const mode = this.mode;
    if (mode !== this.lastMode) {
      this.lastMode = mode;
      this.onModeChange?.(mode);
    }
  }

  /* ------------------------------ helpers ------------------------------ */

  private modeAt(zoom: number): ViewMode {
    return zoom * this.scale() >= SURFACE_MODE_THRESHOLD ? 'surface' : 'space';
  }

  private start(segments: Segment[]): void {
    this.queue = [];
    if (this.active) {
      if (this.active.segment.kind === 'step') this.finishActive();
      else this.active = null;
    }
    this.queue = segments;
    if (this.queue.length > 0) this.begin(this.queue.shift() as Segment);
  }

  private begin(segment: Segment): void {
    if (segment.anchor) this.anchor = segment.anchor;
    this.active = { from: { zoom: this.zoom, center: { ...this.center } }, segment, elapsed: 0 };
  }

  private finishActive(): void {
    if (!this.active) return;
    this.zoom = this.active.segment.zoom;
    this.center = { ...this.active.segment.center };
    this.active = null;
    if (this.queue.length > 0) this.begin(this.queue.shift() as Segment);
  }

  private stepZoom(zoom: number, screenX: number, screenY: number): void {
    // Keep the point under the cursor fixed relative to where the view is heading.
    const target = this.target;
    const offsetX = screenX - this.viewport.width / 2;
    const offsetY = screenY - this.viewport.height / 2;
    const anchorX = target.center.x + offsetX / target.zoom;
    const anchorY = target.center.y + offsetY / target.zoom;
    const center = this.clamp({ x: anchorX - offsetX / zoom, y: anchorY - offsetY / zoom }, zoom);
    this.start([{ zoom, center, duration: 150, kind: 'step' }]);
  }

  private clamp(center: Vec2, zoom: number, mode: ViewMode = this.modeAt(zoom)): Vec2 {
    if (mode === 'surface') {
      const position = this.planetPosition(this.anchor);
      const limit = DISC_RADIUS * this.scale() * 0.9;
      const dx = center.x - position.x;
      const dy = center.y - position.y;
      const distance = Math.hypot(dx, dy);
      if (distance <= limit) return center;
      return { x: position.x + (dx / distance) * limit, y: position.y + (dy / distance) * limit };
    }
    return {
      x: Math.max(SPACE_BOUNDS.minX, Math.min(SPACE_BOUNDS.maxX, center.x)),
      y: Math.max(SPACE_BOUNDS.minY, Math.min(SPACE_BOUNDS.maxY, center.y)),
    };
  }
}
