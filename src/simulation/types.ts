export type GoodId =
  | 'ore'
  | 'grain'
  | 'water'
  | 'alloy'
  | 'rations'
  | 'comforts'
  | 'colonyKit';

export type PlanetId = 'aster' | 'vesper';
export type LocationId = PlanetId | 'exchange';
export type BuildingId =
  | 'spaceport'
  | 'habitat'
  | 'farm'
  | 'waterRig'
  | 'mine'
  | 'smelter'
  | 'provisioner'
  | 'atelier';
export type ModuleId = 'precision' | 'recycler';
export type TerrainKind =
  | 'deepWater'
  | 'water'
  | 'sand'
  | 'grass'
  | 'fertile'
  | 'forest'
  | 'rock'
  | 'mountain';
export type ResourceKind = 'ore' | 'water' | 'fertile';
export type StopAction = 'none' | 'load' | 'unload';
export type GameEventKind = 'economy' | 'construction' | 'shipping' | 'colonization' | 'warning';

export interface Vec2 {
  x: number;
  y: number;
}

export interface Tile {
  terrain: TerrainKind;
  resource: ResourceKind | null;
  buildable: boolean;
  elevation: number;
}

export interface Building {
  id: string;
  type: BuildingId;
  /** Top (north) corner of the square footprint, in tile coordinates. */
  x: number;
  y: number;
  modules: ModuleId[];
  residents: number;
  /** Remaining construction ticks; 0 means the building is operational. */
  constructionTicks: number;
  /** Ticks completed in the current production cycle. */
  cycleProgress: number;
  /** Inputs for the current cycle have been reserved and the cycle is running. */
  cycleActive: boolean;
  /** The building wanted to start a cycle but inputs were missing. */
  stalled: boolean;
}

export interface Planet {
  id: PlanetId;
  name: string;
  settled: boolean;
  width: number;
  height: number;
  tiles: Tile[];
  inventory: Record<GoodId, number>;
  consumptionAllowed: Record<GoodId, boolean>;
  buildings: Building[];
  /** Taxes collected from this planet during the last completed day. */
  lastDayTax: number;
  shortages: GoodId[];
  /** 0..1 satisfaction of each resident need during the last completed day. */
  needSatisfaction: Partial<Record<GoodId, number>>;
}

export interface StopOrder {
  action: StopAction;
  amount: number;
}

export interface RouteStop {
  location: LocationId;
  orders: [StopOrder, StopOrder, StopOrder];
}

export interface CargoSlot {
  good: GoodId | null;
  quantity: number;
}

export type ShipStatus = 'docked' | 'traveling';

export interface Ship {
  id: string;
  name: string;
  /** Space coordinates at the end of the current tick. */
  position: Vec2;
  /** Space coordinates at the end of the previous tick (for render interpolation). */
  previousPosition: Vec2;
  heading: number;
  previousHeading: number;
  status: ShipStatus;
  /** Docked location, or null while traveling. */
  location: LocationId | null;
  /** Travel target, or null while docked. */
  destination: LocationId | null;
  /** Docked: index of the current stop. Traveling: index of the destination stop. */
  routeIndex: number;
  dockTicksRemaining: number;
  /** Total ticks of the current docking (for landing/takeoff animation). */
  dockTicksTotal: number;
  ordersApplied: boolean;
  route: RouteStop[];
  cargoSlots: [CargoSlot, CargoSlot, CargoSlot];
}

export interface GameEvent {
  id: number;
  tick: number;
  kind: GameEventKind;
  message: string;
  location?: LocationId;
}

export interface DayLedger {
  taxes: number;
  upkeep: number;
  trade: number;
}

export interface GameState {
  tick: number;
  wallet: number;
  today: DayLedger;
  lastDay: DayLedger;
  totalTaxes: number;
  totalUpkeep: number;
  nextBuildingId: number;
  nextEventId: number;
  planets: Record<PlanetId, Planet>;
  ship: Ship;
  events: GameEvent[];
}
