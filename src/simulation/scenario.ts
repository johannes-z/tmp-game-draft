import { GOOD_IDS, LOCATIONS, SHIP_DOCK_TICKS } from './content';
import { createBuilding, findBuildSite } from './placement';
import { TERRAIN_DEFINITIONS, generateTiles, MAP_SIZE } from './terrain';
import type { BuildingId, GameState, GoodId, Planet, PlanetId, RouteStop, StopOrder } from './types';

function createInventory(values: Partial<Record<GoodId, number>> = {}): Record<GoodId, number> {
  return Object.fromEntries(GOOD_IDS.map((good) => [good, values[good] ?? 0])) as Record<GoodId, number>;
}

function createAllowedConsumption(): Record<GoodId, boolean> {
  return {
    ore: false,
    grain: false,
    water: true,
    alloy: false,
    rations: true,
    comforts: true,
    colonyKit: false,
  };
}

function makePlanet(id: PlanetId, settled: boolean): Planet {
  return {
    id,
    name: LOCATIONS[id].name,
    settled,
    width: MAP_SIZE,
    height: MAP_SIZE,
    tiles: generateTiles(id),
    inventory: createInventory(),
    consumptionAllowed: createAllowedConsumption(),
    buildings: [],
    lastDayTax: 0,
    shortages: [],
    needSatisfaction: {},
  };
}

function makeOrders(): [StopOrder, StopOrder, StopOrder] {
  return [
    { action: 'none', amount: 10 },
    { action: 'none', amount: 10 },
    { action: 'none', amount: 10 },
  ];
}

function makeStop(location: RouteStop['location']): RouteStop {
  return { location, orders: makeOrders() };
}

let buildingCounter = 1;

function place(planet: Planet, type: BuildingId, near: [number, number], residents = 0): void {
  const site = findBuildSite(planet, type, { x: near[0], y: near[1] });
  if (!site) {
    throw new Error(`Scenario: no valid site for ${type} on ${planet.name}.`);
  }
  planet.buildings.push(createBuilding(`b${buildingCounter}`, type, site.x, site.y, residents, true));
  buildingCounter += 1;
}

export function createScenario(): GameState {
  buildingCounter = 1;
  const aster = makePlanet('aster', true);
  const asterTerrain = TERRAIN_DEFINITIONS.aster;
  const [sx, sy] = asterTerrain.settlementSite;
  aster.inventory = createInventory({
    ore: 8,
    grain: 12,
    water: 30,
    alloy: 30,
    rations: 20,
    comforts: 6,
    colonyKit: 1,
  });
  place(aster, 'spaceport', asterTerrain.harborSite);
  place(aster, 'habitat', [sx, sy], 12);
  place(aster, 'habitat', [sx + 2, sy - 2], 12);
  place(aster, 'farm', [17, 16]);
  place(aster, 'waterRig', asterTerrain.aquiferSites[1]);
  place(aster, 'mine', asterTerrain.oreSites[0]);
  place(aster, 'smelter', [21, 13]);
  place(aster, 'provisioner', [sx - 3, sy + 1]);
  place(aster, 'atelier', [sx + 1, sy + 3]);

  const vesper = makePlanet('vesper', false);
  place(vesper, 'spaceport', TERRAIN_DEFINITIONS.vesper.harborSite);

  const harbor = LOCATIONS.aster.harbor;
  return {
    tick: 0,
    wallet: 1500,
    today: { taxes: 0, upkeep: 0, trade: 0 },
    lastDay: { taxes: 0, upkeep: 0, trade: 0 },
    totalTaxes: 0,
    totalUpkeep: 0,
    nextBuildingId: buildingCounter,
    nextEventId: 1,
    planets: { aster, vesper },
    ship: {
      id: 'ship-1',
      name: 'Wayfarer',
      position: { ...harbor },
      previousPosition: { ...harbor },
      heading: 0,
      previousHeading: 0,
      status: 'docked',
      location: 'aster',
      destination: null,
      routeIndex: 0,
      dockTicksRemaining: SHIP_DOCK_TICKS,
      dockTicksTotal: SHIP_DOCK_TICKS,
      ordersApplied: false,
      route: [makeStop('aster'), makeStop('exchange')],
      cargoSlots: [
        { good: null, quantity: 0 },
        { good: null, quantity: 0 },
        { good: null, quantity: 0 },
      ],
    },
    events: [],
  };
}
