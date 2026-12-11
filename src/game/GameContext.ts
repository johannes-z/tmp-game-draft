import { isoToWorld } from '../art/iso';
import type { ArtLibrary } from '../art/library';
import { BUILDINGS, LOCATIONS } from '../simulation/content';
import { Simulation, SimulationError } from '../simulation/Simulation';
import { SimulationClock, type SimulationSpeed } from '../simulation/SimulationClock';
import type { BuildingId, LocationId, PlanetId, Vec2 } from '../simulation/types';
import { SYSTEM_CENTER, ViewController, type ViewMode } from './ViewController';

export type { ViewMode } from './ViewController';
export type DrawerId = 'fleet' | 'economy' | 'needs' | 'log' | null;

export type Selection =
  | { kind: 'location'; id: LocationId }
  | { kind: 'building'; planet: PlanetId; id: string }
  | { kind: 'ship' }
  | null;

export interface UiState {
  /** Mirrors the view controller's mode: system map or a planet surface. */
  view: ViewMode;
  /** Planet last selected in the system map (resource bar and needs drawer). */
  focusPlanet: PlanetId;
  selection: Selection;
  placing: BuildingId | null;
  demolishing: boolean;
  drawer: DrawerId;
  menuOpen: boolean;
  seenEventId: number;
}

export type ToastKind = 'info' | 'error' | 'success';

type Listener = () => void;

/**
 * Glue between simulation, scenes and HUD. Holds UI state and exposes
 * user commands; scenes and HUD read state and call commands from here.
 */
export class GameContext {
  readonly ui: UiState = {
    view: 'space',
    focusPlanet: 'aster',
    selection: null,
    placing: null,
    demolishing: false,
    drawer: null,
    menuOpen: false,
    seenEventId: 0,
  };

  /** The one continuous camera shared by the system map and the planet surfaces. */
  readonly view = new ViewController();
  /** Last pointer position over the game canvas (screen px). */
  readonly pointer = { x: 0, y: 0, inside: false };

  private readonly listeners = new Set<Listener>();
  private readonly toastListeners = new Set<(message: string, kind: ToastKind) => void>();

  constructor(
    readonly simulation: Simulation,
    readonly clock: SimulationClock,
    readonly art: ArtLibrary,
  ) {
    this.view.onModeChange = (mode) => this.handleModeChange(mode);
  }

  /** Planet the player is currently working on: the surface in view, else the selected planet. */
  get activePlanet(): PlanetId {
    return this.ui.view === 'surface' ? this.view.anchor : this.ui.focusPlanet;
  }

  get state() {
    return this.simulation.state;
  }

  /** Continuous render time in ticks: last tick plus interpolation fraction. */
  get renderTick(): number {
    return this.state.tick + this.clock.alpha;
  }

  get alpha(): number {
    return this.clock.alpha;
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onToast(listener: (message: string, kind: ToastKind) => void): void {
    this.toastListeners.add(listener);
  }

  changed(): void {
    for (const listener of this.listeners) listener();
  }

  toast(message: string, kind: ToastKind = 'info'): void {
    for (const listener of this.toastListeners) listener(message, kind);
  }

  /** Run a simulation command, reporting rule violations as toasts. */
  command(action: () => void): boolean {
    try {
      action();
      return true;
    } catch (error) {
      if (error instanceof SimulationError) {
        this.toast(error.message, 'error');
        return false;
      }
      throw error;
    } finally {
      this.changed();
    }
  }

  /* ------------------------------ time ------------------------------ */

  setSpeed(speed: SimulationSpeed): void {
    this.clock.setSpeed(speed);
    this.changed();
  }

  togglePause(): void {
    this.clock.togglePause();
    this.changed();
  }

  /* ---------------------------- navigation --------------------------- */

  select(selection: Selection): void {
    this.ui.selection = selection;
    if (selection?.kind === 'location' && selection.id !== 'exchange') this.ui.focusPlanet = selection.id;
    if (selection?.kind === 'building') this.ui.focusPlanet = selection.planet;
    this.changed();
  }

  /** Fly the system-map camera to a location and select it. */
  focusLocation(location: LocationId): void {
    this.cancelTools();
    this.select({ kind: 'location', id: location });
    this.view.flyTo(LOCATIONS[location].position, 3);
  }

  /** Zoom into a planet until its surface fills the view, framing the colony. */
  enterSurface(planet: PlanetId): void {
    this.ui.focusPlanet = planet;
    this.ui.selection = null;
    this.cancelTools();
    this.view.diveInto(planet, 2, this.colonyFocus(planet));
    this.changed();
  }

  /** Zoom back out to the system overview. */
  showSpace(): void {
    this.cancelTools();
    this.view.riseToSpace(2, SYSTEM_CENTER);
    this.changed();
  }

  /** Centre of a planet's buildings in surface pixels (or the grid centre). */
  colonyFocus(planet: PlanetId): Vec2 {
    const buildings = this.state.planets[planet].buildings;
    if (buildings.length === 0) return isoToWorld(20, 20);
    let x = 0;
    let y = 0;
    for (const building of buildings) {
      const size = BUILDINGS[building.type].size;
      const center = isoToWorld(building.x + size / 2, building.y + size / 2);
      x += center.x;
      y += center.y;
    }
    return { x: x / buildings.length, y: y / buildings.length + 24 };
  }

  private handleModeChange(mode: ViewMode): void {
    this.ui.view = mode;
    if (mode === 'surface') {
      this.ui.focusPlanet = this.view.anchor;
    } else {
      this.cancelTools();
      if (this.ui.selection?.kind === 'building') this.ui.selection = { kind: 'location', id: this.view.anchor };
    }
    this.changed();
  }

  toggleDrawer(drawer: Exclude<DrawerId, null>): void {
    this.ui.drawer = this.ui.drawer === drawer ? null : drawer;
    if (this.ui.drawer === 'log') this.ui.seenEventId = this.state.nextEventId - 1;
    this.changed();
  }

  /* --------------------------- construction -------------------------- */

  cancelTools(): void {
    this.ui.placing = null;
    this.ui.demolishing = false;
  }

  startPlacing(type: BuildingId): void {
    if (this.ui.view !== 'surface') return;
    this.ui.demolishing = false;
    this.ui.placing = this.ui.placing === type ? null : type;
    this.ui.selection = null;
    this.changed();
  }

  toggleDemolish(): void {
    this.ui.placing = null;
    this.ui.demolishing = !this.ui.demolishing;
    this.changed();
  }

  placeAt(x: number, y: number): void {
    const type = this.ui.placing;
    if (!type) return;
    const planet = this.view.anchor;
    const ok = this.command(() => {
      this.simulation.construct(planet, type, x, y);
    });
    if (ok) this.toast(`${BUILDINGS[type].name} under construction.`, 'success');
  }

  demolish(buildingId: string): void {
    const planet = this.view.anchor;
    this.command(() => this.simulation.demolish(planet, buildingId));
    if (this.ui.selection?.kind === 'building' && this.ui.selection.id === buildingId) {
      this.ui.selection = null;
      this.changed();
    }
  }
}
