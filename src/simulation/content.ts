import type { BuildingId, GoodId, LocationId, ModuleId, PlanetId, ResourceKind, Vec2 } from './types';

/* ------------------------------------------------------------------ */
/* Time                                                                */
/* ------------------------------------------------------------------ */

/** Real-time duration of one simulation tick at 1x speed. */
export const TICK_DURATION_MS = 100;
/** One in-game day is resolved every TICKS_PER_DAY ticks (1 s at 1x). */
export const TICKS_PER_DAY = 10;
export const DAYS_PER_MONTH = 30;
export const MONTHS_PER_YEAR = 12;
export const START_YEAR = 2187;
const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

export function formatDate(tick: number): string {
  const totalDays = Math.floor(tick / TICKS_PER_DAY);
  const day = (totalDays % DAYS_PER_MONTH) + 1;
  const totalMonths = Math.floor(totalDays / DAYS_PER_MONTH);
  const month = totalMonths % MONTHS_PER_YEAR;
  const year = START_YEAR + Math.floor(totalMonths / MONTHS_PER_YEAR);
  return `${String(day).padStart(2, '0')} ${MONTH_NAMES[month]} ${year}`;
}

export function daysToTicks(days: number): number {
  return Math.round(days * TICKS_PER_DAY);
}

/* ------------------------------------------------------------------ */
/* Goods                                                               */
/* ------------------------------------------------------------------ */

export interface GoodDefinition {
  id: GoodId;
  name: string;
  category: 'raw' | 'processed' | 'basic' | 'luxury' | 'strategic';
  /** Units consumed per resident per day. */
  demandPerResident?: number;
  /** Extra tax per resident per day when this need is fully satisfied. */
  taxBonusPerResident?: number;
  /** Needs that must be satisfied for the population to grow. */
  growthNeed?: boolean;
}

export type GoodsAmounts = Partial<Record<GoodId, number>>;

export const GOODS: Record<GoodId, GoodDefinition> = {
  ore: { id: 'ore', name: 'Iron ore', category: 'raw' },
  grain: { id: 'grain', name: 'Grain', category: 'raw' },
  water: {
    id: 'water',
    name: 'Fresh water',
    category: 'basic',
    demandPerResident: 0.05,
    taxBonusPerResident: 0.05,
    growthNeed: true,
  },
  alloy: { id: 'alloy', name: 'Structural alloy', category: 'processed' },
  rations: {
    id: 'rations',
    name: 'Rations',
    category: 'basic',
    demandPerResident: 0.05,
    taxBonusPerResident: 0.12,
    growthNeed: true,
  },
  comforts: {
    id: 'comforts',
    name: 'Comfort goods',
    category: 'luxury',
    demandPerResident: 0.015,
    taxBonusPerResident: 0.3,
  },
  colonyKit: { id: 'colonyKit', name: 'Colony kit', category: 'strategic' },
};

export const GOOD_LIST = Object.values(GOODS);
export const GOOD_IDS = GOOD_LIST.map((good) => good.id);

/** NPC exchange price list: `buy` is what the player pays, `sell` what the player receives. */
export const EXCHANGE_PRICES: Record<GoodId, { buy: number; sell: number }> = {
  ore: { buy: 5, sell: 3 },
  grain: { buy: 4, sell: 2 },
  water: { buy: 4, sell: 2 },
  alloy: { buy: 14, sell: 9 },
  rations: { buy: 9, sell: 6 },
  comforts: { buy: 26, sell: 16 },
  colonyKit: { buy: 260, sell: 150 },
};

/* ------------------------------------------------------------------ */
/* Buildings and modules                                               */
/* ------------------------------------------------------------------ */

export interface Recipe {
  inputs: GoodsAmounts;
  outputs: GoodsAmounts;
  /** Duration of one production cycle in ticks. */
  cycleTicks: number;
}

export type BuildingCategory = 'infrastructure' | 'habitation' | 'extraction' | 'industry';

export interface BuildingDefinition {
  id: BuildingId;
  name: string;
  description: string;
  category: BuildingCategory;
  /** Square footprint edge length in tiles. */
  size: number;
  cost: number;
  materials: GoodsAmounts;
  /** Credits per day. */
  upkeep: number;
  buildTicks: number;
  moduleSlots: number;
  playerBuildable: boolean;
  requiredResource?: ResourceKind;
  /** Minimum footprint tiles carrying the required resource. */
  requiredResourceTiles?: number;
  housingCapacity?: number;
  recipe?: Recipe;
}

export const BUILDINGS: Record<BuildingId, BuildingDefinition> = {
  spaceport: {
    id: 'spaceport',
    name: 'Space harbor',
    description: 'Landing pad and cargo depot. Freighters load and unload the planet inventory here.',
    category: 'infrastructure',
    size: 3,
    cost: 0,
    materials: {},
    upkeep: 0,
    buildTicks: 0,
    moduleSlots: 0,
    playerBuildable: false,
  },
  habitat: {
    id: 'habitat',
    name: 'Habitat stack',
    description: 'Pressurized housing for frontier families. Residents pay taxes and consume local goods.',
    category: 'habitation',
    size: 2,
    cost: 150,
    materials: { alloy: 2 },
    upkeep: 0.5,
    buildTicks: daysToTicks(4),
    moduleSlots: 0,
    playerBuildable: true,
    housingCapacity: 20,
  },
  farm: {
    id: 'farm',
    name: 'Agri-dome',
    description: 'Pressurized greenhouse with outdoor plots. Grows grain on fertile ground.',
    category: 'extraction',
    size: 3,
    cost: 100,
    materials: {},
    upkeep: 1,
    buildTicks: daysToTicks(3),
    moduleSlots: 2,
    playerBuildable: true,
    requiredResource: 'fertile',
    requiredResourceTiles: 4,
    recipe: { inputs: {}, outputs: { grain: 4 }, cycleTicks: daysToTicks(3) },
  },
  waterRig: {
    id: 'waterRig',
    name: 'Aquifer rig',
    description: 'Pumps and filters fresh water from a flagged aquifer.',
    category: 'extraction',
    size: 2,
    cost: 90,
    materials: {},
    upkeep: 0.8,
    buildTicks: daysToTicks(3),
    moduleSlots: 2,
    playerBuildable: true,
    requiredResource: 'water',
    requiredResourceTiles: 1,
    recipe: { inputs: {}, outputs: { water: 4 }, cycleTicks: daysToTicks(2) },
  },
  mine: {
    id: 'mine',
    name: 'Ore extractor',
    description: 'Drill rig that extracts iron ore from a flagged deposit.',
    category: 'extraction',
    size: 2,
    cost: 110,
    materials: {},
    upkeep: 1,
    buildTicks: daysToTicks(3),
    moduleSlots: 2,
    playerBuildable: true,
    requiredResource: 'ore',
    requiredResourceTiles: 1,
    recipe: { inputs: {}, outputs: { ore: 3 }, cycleTicks: daysToTicks(3) },
  },
  smelter: {
    id: 'smelter',
    name: 'Arc smelter',
    description: 'Refines iron ore into structural alloy for construction and fabrication.',
    category: 'industry',
    size: 2,
    cost: 130,
    materials: {},
    upkeep: 1.2,
    buildTicks: daysToTicks(4),
    moduleSlots: 2,
    playerBuildable: true,
    recipe: { inputs: { ore: 2 }, outputs: { alloy: 2 }, cycleTicks: daysToTicks(3) },
  },
  provisioner: {
    id: 'provisioner',
    name: 'Provisioner',
    description: 'Processes grain and water into sealed resident rations.',
    category: 'industry',
    size: 2,
    cost: 130,
    materials: { alloy: 2 },
    upkeep: 1,
    buildTicks: daysToTicks(4),
    moduleSlots: 2,
    playerBuildable: true,
    recipe: { inputs: { grain: 2, water: 1 }, outputs: { rations: 4 }, cycleTicks: daysToTicks(2) },
  },
  atelier: {
    id: 'atelier',
    name: 'Fabrication atelier',
    description: 'Turns alloy and rations into comfort goods that raise resident taxes.',
    category: 'industry',
    size: 2,
    cost: 180,
    materials: { alloy: 6 },
    upkeep: 1.5,
    buildTicks: daysToTicks(5),
    moduleSlots: 2,
    playerBuildable: true,
    recipe: { inputs: { alloy: 2, rations: 1 }, outputs: { comforts: 1 }, cycleTicks: daysToTicks(4) },
  },
};

export const BUILDING_LIST = Object.values(BUILDINGS);

export interface ModuleDefinition {
  id: ModuleId;
  name: string;
  description: string;
  cost: number;
  /** Credits per day. */
  upkeep: number;
  outputBonus: number;
  inputMultiplier: number;
}

export const MODULES: Record<ModuleId, ModuleDefinition> = {
  precision: {
    id: 'precision',
    name: 'Precision tooling',
    description: '+50% output per cycle without extra inputs.',
    cost: 40,
    upkeep: 0.25,
    outputBonus: 0.5,
    inputMultiplier: 1,
  },
  recycler: {
    id: 'recycler',
    name: 'Closed-loop recycler',
    description: 'Recipe inputs reduced by 25%.',
    cost: 40,
    upkeep: 0.25,
    outputBonus: 0,
    inputMultiplier: 0.75,
  },
};

export const MODULE_LIST = Object.values(MODULES);

/* ------------------------------------------------------------------ */
/* Residents, economy and logistics                                    */
/* ------------------------------------------------------------------ */

/** Credits per resident per day. */
export const BASE_TAX_PER_RESIDENT = 0.25;
/** Residents gained per planet per day while growth needs are met. */
export const POPULATION_GROWTH_PER_DAY = 1;
export const DEMOLISH_REFUND = 0.5;

/** Space units travelled per tick. */
export const SHIP_SPEED = 2.2;
export const SHIP_DOCK_TICKS = 24;
export const CARGO_SLOT_CAPACITY = 50;

export const COLONY_REQUIREMENTS = {
  colonyKit: 1,
  water: 10,
  rations: 10,
} as const satisfies GoodsAmounts;
export const COLONY_SETTLERS = 8;

/* ------------------------------------------------------------------ */
/* Star system layout (space coordinates)                              */
/* ------------------------------------------------------------------ */

export interface LocationDefinition {
  id: LocationId;
  name: string;
  subtitle: string;
  kind: 'planet' | 'station';
  position: Vec2;
  /** Visual radius in space units. */
  radius: number;
  /** Docking point used by ships. */
  harbor: Vec2;
}

export const STAR_POSITION: Vec2 = { x: -330, y: -70 };

export const LOCATIONS: Record<LocationId, LocationDefinition> = {
  aster: {
    id: 'aster',
    name: 'Aster',
    subtitle: 'Temperate homeworld',
    kind: 'planet',
    position: { x: -110, y: 20 },
    radius: 36,
    harbor: { x: -62, y: 48 },
  },
  vesper: {
    id: 'vesper',
    name: 'Vesper',
    subtitle: 'Arid frontier world',
    kind: 'planet',
    position: { x: 250, y: -45 },
    radius: 30,
    harbor: { x: 292, y: -22 },
  },
  exchange: {
    id: 'exchange',
    name: 'Orbital Exchange',
    subtitle: 'Independent trading post',
    kind: 'station',
    position: { x: 80, y: 105 },
    radius: 16,
    harbor: { x: 80, y: 105 },
  },
};

export const LOCATION_IDS: LocationId[] = ['aster', 'vesper', 'exchange'];
export const PLANET_IDS: PlanetId[] = ['aster', 'vesper'];

export function locationName(location: LocationId): string {
  return LOCATIONS[location].name;
}
