import {
  BASE_TAX_PER_RESIDENT,
  BUILDINGS,
  CARGO_SLOT_CAPACITY,
  COLONY_REQUIREMENTS,
  COLONY_SETTLERS,
  DEMOLISH_REFUND,
  EXCHANGE_PRICES,
  GOODS,
  GOOD_LIST,
  LOCATIONS,
  MODULES,
  PLANET_IDS,
  POPULATION_GROWTH_PER_DAY,
  SHIP_DOCK_TICKS,
  SHIP_SPEED,
  TICKS_PER_DAY,
  locationName,
  type GoodsAmounts,
} from './content';
import type {
  Building,
  BuildingId,
  GameEventKind,
  GameState,
  GoodId,
  LocationId,
  ModuleId,
  Planet,
  PlanetId,
  RouteStop,
  StopAction,
  StopOrder,
  Vec2,
} from './types';
import { createScenario } from './scenario';
import { buildingAt, checkPlacement, createBuilding, findBuildSite, getTile } from './placement';

export { buildingAt, checkPlacement, createBuilding, findBuildSite, getTile };

const MONEY_PRECISION = 100;
const EPSILON = 0.000001;
const MAX_EVENTS = 60;

export class SimulationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SimulationError';
  }
}

export function roundMoney(value: number): number {
  return Math.round(value * MONEY_PRECISION) / MONEY_PRECISION;
}

function roundAmount(value: number): number {
  const rounded = Math.round(value * 1000) / 1000;
  return Math.abs(rounded) < EPSILON ? 0 : rounded;
}

function makeOrders(): [StopOrder, StopOrder, StopOrder] {
  return [
    { action: 'none', amount: 10 },
    { action: 'none', amount: 10 },
    { action: 'none', amount: 10 },
  ];
}

export function makeRouteStop(location: LocationId): RouteStop {
  return { location, orders: makeOrders() };
}

function assertIndex(index: number, length: number, label: string): void {
  if (!Number.isInteger(index) || index < 0 || index >= length) {
    throw new SimulationError(`Invalid ${label}.`);
  }
}

/* ------------------------------------------------------------------ */
/* Queries                                                             */
/* ------------------------------------------------------------------ */

export function getPlanetPopulation(planet: Planet): number {
  return planet.buildings.reduce((total, building) => total + building.residents, 0);
}

export function getPlanetCapacity(planet: Planet): number {
  return planet.buildings.reduce(
    (total, building) => total + (building.constructionTicks > 0 ? 0 : BUILDINGS[building.type].housingCapacity ?? 0),
    0,
  );
}

function outputMultiplier(building: Building): number {
  return 1 + building.modules.reduce((bonus, moduleId) => bonus + MODULES[moduleId].outputBonus, 0);
}

function inputMultiplier(building: Building): number {
  return building.modules.reduce((multiplier, moduleId) => multiplier * MODULES[moduleId].inputMultiplier, 1);
}

/** Output of one production cycle. */
export function getBuildingOutput(building: Building, good: GoodId): number {
  const baseOutput = BUILDINGS[building.type].recipe?.outputs[good] ?? 0;
  return roundAmount(baseOutput * outputMultiplier(building));
}

/** Input of one production cycle. */
export function getBuildingInput(building: Building, good: GoodId): number {
  const baseInput = BUILDINGS[building.type].recipe?.inputs[good] ?? 0;
  return roundAmount(baseInput * inputMultiplier(building));
}

export function getBuildingUpkeep(building: Building): number {
  return BUILDINGS[building.type].upkeep
    + building.modules.reduce((sum, moduleId) => sum + MODULES[moduleId].upkeep, 0);
}

/**
 * Expected net flow of each good per day on a planet: production and
 * consumption of operational facilities plus allowed resident demand.
 */
export function getPlanetFlowPerDay(planet: Planet): Record<GoodId, number> {
  const flow = Object.fromEntries(GOOD_LIST.map((good) => [good.id, 0])) as Record<GoodId, number>;
  if (!planet.settled) return flow;
  for (const building of planet.buildings) {
    const recipe = BUILDINGS[building.type].recipe;
    if (!recipe || building.constructionTicks > 0 || building.stalled) continue;
    const cyclesPerDay = TICKS_PER_DAY / recipe.cycleTicks;
    for (const good of Object.keys(recipe.outputs) as GoodId[]) {
      flow[good] += getBuildingOutput(building, good) * cyclesPerDay;
    }
    for (const good of Object.keys(recipe.inputs) as GoodId[]) {
      flow[good] -= getBuildingInput(building, good) * cyclesPerDay;
    }
  }
  const population = getPlanetPopulation(planet);
  for (const good of GOOD_LIST) {
    if (good.demandPerResident !== undefined && planet.consumptionAllowed[good.id]) {
      flow[good.id] -= population * good.demandPerResident;
    }
  }
  return flow;
}

export function getDailyUpkeep(state: GameState): number {
  let upkeep = 0;
  for (const planetId of PLANET_IDS) {
    const planet = state.planets[planetId];
    if (!planet.settled) continue;
    for (const building of planet.buildings) upkeep += getBuildingUpkeep(building);
  }
  return upkeep;
}

function hasMaterials(planet: Planet, materials: GoodsAmounts): boolean {
  return (Object.entries(materials) as [GoodId, number][])
    .every(([good, amount]) => planet.inventory[good] + EPSILON >= amount);
}

function lerpAngle(from: number, to: number, t: number): number {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return from + delta * t;
}

export function interpolateShip(state: GameState, alpha: number): { position: Vec2; heading: number } {
  const ship = state.ship;
  return {
    position: {
      x: ship.previousPosition.x + (ship.position.x - ship.previousPosition.x) * alpha,
      y: ship.previousPosition.y + (ship.position.y - ship.previousPosition.y) * alpha,
    },
    heading: lerpAngle(ship.previousHeading, ship.heading, alpha),
  };
}

/* ------------------------------------------------------------------ */
/* Simulation                                                          */
/* ------------------------------------------------------------------ */

export class Simulation {
  constructor(readonly state: GameState = createScenario()) {}

  /** Advance the world by exactly one fixed tick. */
  tick(): void {
    this.advanceShip();

    for (const planetId of PLANET_IDS) {
      const planet = this.state.planets[planetId];
      if (!planet.settled) continue;
      this.advanceBuildings(planet);
    }

    if ((this.state.tick + 1) % TICKS_PER_DAY === 0) {
      this.resolveDay();
    }
    this.state.tick += 1;
  }

  /* ---------------------------- construction --------------------------- */

  construct(planetId: PlanetId, type: BuildingId, x: number, y: number): Building {
    const planet = this.state.planets[planetId];
    const definition = BUILDINGS[type];
    if (!planet.settled) {
      throw new SimulationError('A settlement is required before construction.');
    }
    if (!definition.playerBuildable) {
      throw new SimulationError(`${definition.name} cannot be constructed.`);
    }
    const placementError = checkPlacement(planet, type, x, y);
    if (placementError) throw new SimulationError(placementError);
    if (this.state.wallet < definition.cost) {
      throw new SimulationError(`Not enough credits. ${definition.name} costs ${definition.cost} cr.`);
    }
    if (!hasMaterials(planet, definition.materials)) {
      const list = (Object.entries(definition.materials) as [GoodId, number][])
        .map(([good, amount]) => `${amount} ${GOODS[good].name.toLowerCase()}`)
        .join(', ');
      throw new SimulationError(`${definition.name} needs ${list} in ${planet.name}'s inventory.`);
    }

    const building = createBuilding(`b${this.state.nextBuildingId}`, type, x, y, 0, definition.buildTicks <= 0);
    this.state.nextBuildingId += 1;
    this.state.wallet = roundMoney(this.state.wallet - definition.cost);
    for (const [good, amount] of Object.entries(definition.materials) as [GoodId, number][]) {
      planet.inventory[good] = roundAmount(planet.inventory[good] - amount);
    }
    planet.buildings.push(building);
    return building;
  }

  demolish(planetId: PlanetId, buildingId: string): void {
    const planet = this.state.planets[planetId];
    const index = planet.buildings.findIndex((building) => building.id === buildingId);
    if (index < 0) throw new SimulationError('Select a building to demolish.');
    const building = planet.buildings[index];
    const definition = BUILDINGS[building.type];
    if (!definition.playerBuildable) throw new SimulationError(`${definition.name} cannot be demolished.`);
    const moduleValue = building.modules.reduce((sum, moduleId) => sum + MODULES[moduleId].cost, 0);
    const refund = roundMoney((definition.cost + moduleValue) * DEMOLISH_REFUND);
    planet.buildings.splice(index, 1);
    this.state.wallet = roundMoney(this.state.wallet + refund);
    this.recordEvent(`${definition.name} demolished on ${planet.name} (+${refund} cr).`, 'construction', planetId);
  }

  installModule(planetId: PlanetId, buildingId: string, moduleId: ModuleId): void {
    const planet = this.state.planets[planetId];
    const building = planet.buildings.find((candidate) => candidate.id === buildingId);
    if (!building) throw new SimulationError('Select a facility before installing a module.');

    const definition = BUILDINGS[building.type];
    const module = MODULES[moduleId];
    if (!definition.recipe || definition.moduleSlots === 0) {
      throw new SimulationError('This building has no facility module slots.');
    }
    if (building.constructionTicks > 0) {
      throw new SimulationError('Finish construction before installing modules.');
    }
    if (building.modules.length >= definition.moduleSlots) {
      throw new SimulationError('All module slots in this facility are occupied.');
    }
    if (this.state.wallet < module.cost) {
      throw new SimulationError(`Not enough credits. ${module.name} costs ${module.cost} cr.`);
    }

    building.modules.push(moduleId);
    this.state.wallet = roundMoney(this.state.wallet - module.cost);
    this.recordEvent(`${module.name} installed at ${definition.name}, ${planet.name}.`, 'construction', planetId);
  }

  setConsumptionAllowed(planetId: PlanetId, good: GoodId, allowed: boolean): void {
    const definition = GOODS[good];
    if (definition.demandPerResident === undefined) {
      throw new SimulationError(`${definition.name} is not a resident need.`);
    }
    this.state.planets[planetId].consumptionAllowed[good] = allowed;
  }

  /* ------------------------------ logistics ---------------------------- */

  setShipSlotGood(slotIndex: number, good: GoodId | null): void {
    const ship = this.state.ship;
    assertIndex(slotIndex, ship.cargoSlots.length, 'cargo slot');
    const slot = ship.cargoSlots[slotIndex];
    if (slot.quantity > 0 && slot.good !== good) {
      throw new SimulationError('Unload the cargo before changing this slot.');
    }
    slot.good = good;
    this.reapplyCurrentStop();
  }

  setStopOrder(stopIndex: number, slotIndex: number, action: StopAction, amount: number): void {
    const ship = this.state.ship;
    assertIndex(stopIndex, ship.route.length, 'route stop');
    assertIndex(slotIndex, ship.cargoSlots.length, 'cargo slot');
    if (!Number.isInteger(amount) || amount < 1 || amount > CARGO_SLOT_CAPACITY) {
      throw new SimulationError(`Stop quantities must be whole units from 1 to ${CARGO_SLOT_CAPACITY}.`);
    }
    ship.route[stopIndex].orders[slotIndex] = { action, amount };
    if (ship.status === 'docked' && ship.route[stopIndex].location === ship.location) {
      ship.routeIndex = stopIndex;
      this.reapplyCurrentStop();
    }
  }

  setRouteStopLocation(stopIndex: number, location: LocationId): void {
    assertIndex(stopIndex, this.state.ship.route.length, 'route stop');
    this.state.ship.route[stopIndex].location = location;
    this.resetRouteProgress();
  }

  addRouteStop(location: LocationId): void {
    this.state.ship.route.push(makeRouteStop(location));
    this.resetRouteProgress();
  }

  removeRouteStop(stopIndex: number): void {
    const ship = this.state.ship;
    assertIndex(stopIndex, ship.route.length, 'route stop');
    if (ship.route.length <= 1) throw new SimulationError('A route must keep at least one stop.');
    ship.route.splice(stopIndex, 1);
    this.resetRouteProgress();
  }

  moveRouteStop(stopIndex: number, direction: -1 | 1): void {
    const ship = this.state.ship;
    assertIndex(stopIndex, ship.route.length, 'route stop');
    const destination = stopIndex + direction;
    if (destination < 0 || destination >= ship.route.length) return;
    [ship.route[stopIndex], ship.route[destination]] = [ship.route[destination], ship.route[stopIndex]];
    this.resetRouteProgress();
  }

  prepareColonizationRoute(target: PlanetId = 'vesper'): void {
    const ship = this.state.ship;
    if (this.state.planets[target].settled) throw new SimulationError(`${locationName(target)} is already settled.`);
    if (ship.cargoSlots.some((slot) => slot.quantity > 0)) {
      throw new SimulationError('Unload the current cargo before preparing a colonization run.');
    }
    ship.cargoSlots = [
      { good: 'colonyKit', quantity: 0 },
      { good: 'water', quantity: 0 },
      { good: 'rations', quantity: 0 },
    ];
    const origin: PlanetId = target === 'aster' ? 'vesper' : 'aster';
    ship.route = [makeRouteStop(origin), makeRouteStop(target)];
    ship.route[0].orders = [
      { action: 'load', amount: COLONY_REQUIREMENTS.colonyKit },
      { action: 'load', amount: COLONY_REQUIREMENTS.water },
      { action: 'load', amount: COLONY_REQUIREMENTS.rations },
    ];
    ship.route[1].orders = [
      { action: 'unload', amount: COLONY_REQUIREMENTS.colonyKit },
      { action: 'unload', amount: COLONY_REQUIREMENTS.water },
      { action: 'unload', amount: COLONY_REQUIREMENTS.rations },
    ];
    this.resetRouteProgress();
  }

  /* ------------------------------ internals ---------------------------- */

  private advanceShip(): void {
    const ship = this.state.ship;
    ship.previousPosition = { ...ship.position };
    ship.previousHeading = ship.heading;

    if (ship.status === 'docked') {
      const location = ship.location;
      if (location && !ship.ordersApplied) {
        const stop = ship.route[ship.routeIndex];
        if (stop && stop.location === location) this.applyStopOrders(ship.routeIndex);
        ship.ordersApplied = true;
      }
      if (ship.dockTicksRemaining > 0) {
        ship.dockTicksRemaining -= 1;
        return;
      }
      this.departToNextStop();
      return;
    }

    const destination = ship.destination ?? ship.route[ship.routeIndex]?.location ?? ship.route[0]?.location;
    if (!destination) return;
    const target = LOCATIONS[destination].harbor;
    const dx = target.x - ship.position.x;
    const dy = target.y - ship.position.y;
    const distance = Math.hypot(dx, dy);
    if (distance > EPSILON) ship.heading = Math.atan2(dy, dx);
    if (distance <= SHIP_SPEED) {
      ship.position = { x: target.x, y: target.y };
      ship.status = 'docked';
      ship.location = destination;
      ship.destination = null;
      ship.dockTicksRemaining = SHIP_DOCK_TICKS;
      ship.dockTicksTotal = SHIP_DOCK_TICKS;
      ship.ordersApplied = false;
      if (ship.route[ship.routeIndex]?.location !== destination) {
        const index = ship.route.findIndex((stop) => stop.location === destination);
        ship.routeIndex = Math.max(0, index);
      }
      this.recordEvent(`${ship.name} arrived at ${locationName(destination)}.`, 'shipping', destination);
      return;
    }
    ship.position = {
      x: ship.position.x + (dx / distance) * SHIP_SPEED,
      y: ship.position.y + (dy / distance) * SHIP_SPEED,
    };
  }

  private departToNextStop(): void {
    const ship = this.state.ship;
    if (ship.route.length === 0) return;
    const atCurrentStop = ship.route[ship.routeIndex]?.location === ship.location;
    const nextIndex = atCurrentStop
      ? (ship.routeIndex + 1) % ship.route.length
      : Math.min(Math.max(ship.routeIndex, 0), ship.route.length - 1);
    if (ship.route[nextIndex].location === ship.location) {
      // Single-stop route (or consecutive duplicate stop): stay docked and service it again.
      ship.routeIndex = nextIndex;
      ship.ordersApplied = atCurrentStop;
      ship.dockTicksRemaining = SHIP_DOCK_TICKS;
      return;
    }
    ship.routeIndex = nextIndex;
    ship.status = 'traveling';
    ship.destination = ship.route[nextIndex].location;
    ship.location = null;
    ship.dockTicksRemaining = 0;
  }

  private applyStopOrders(stopIndex: number): void {
    const ship = this.state.ship;
    const stop = ship.route[stopIndex];
    const transfers: string[] = [];

    for (let slotIndex = 0; slotIndex < ship.cargoSlots.length; slotIndex += 1) {
      const slot = ship.cargoSlots[slotIndex];
      const order = stop.orders[slotIndex];
      if (!slot.good || order.action === 'none') continue;
      const good = slot.good;
      const name = GOODS[good].name;

      if (order.action === 'load') {
        const capacity = Math.max(0, CARGO_SLOT_CAPACITY - slot.quantity);
        let quantity = Math.min(order.amount, capacity);
        if (quantity <= 0) continue;
        if (stop.location === 'exchange') {
          const price = EXCHANGE_PRICES[good].buy;
          quantity = Math.min(quantity, Math.max(0, Math.floor(this.state.wallet / price)));
          if (quantity <= 0) continue;
          const cost = roundMoney(quantity * price);
          this.state.wallet = roundMoney(this.state.wallet - cost);
          this.state.today.trade = roundMoney(this.state.today.trade - cost);
          transfers.push(`bought ${quantity} ${name}`);
        } else {
          const planet = this.state.planets[stop.location];
          quantity = Math.min(quantity, Math.floor(planet.inventory[good] + EPSILON));
          if (quantity <= 0) continue;
          planet.inventory[good] = roundAmount(planet.inventory[good] - quantity);
          transfers.push(`loaded ${quantity} ${name}`);
        }
        slot.quantity += quantity;
      } else {
        const quantity = Math.min(order.amount, slot.quantity);
        if (quantity <= 0) continue;
        slot.quantity -= quantity;
        if (stop.location === 'exchange') {
          const revenue = roundMoney(quantity * EXCHANGE_PRICES[good].sell);
          this.state.wallet = roundMoney(this.state.wallet + revenue);
          this.state.today.trade = roundMoney(this.state.today.trade + revenue);
          transfers.push(`sold ${quantity} ${name}`);
        } else {
          const planet = this.state.planets[stop.location];
          planet.inventory[good] = roundAmount(planet.inventory[good] + quantity);
          transfers.push(`unloaded ${quantity} ${name}`);
        }
      }
    }

    if (transfers.length > 0) {
      this.recordEvent(`${ship.name} at ${locationName(stop.location)}: ${transfers.join(', ')}.`, 'shipping', stop.location);
    }
    if (stop.location !== 'exchange') {
      this.tryColonize(this.state.planets[stop.location]);
    }
  }

  private tryColonize(planet: Planet): void {
    if (planet.settled) return;
    const hasSupplies = (Object.entries(COLONY_REQUIREMENTS) as [GoodId, number][])
      .every(([good, amount]) => planet.inventory[good] + EPSILON >= amount);
    if (!hasSupplies) return;

    const port = planet.buildings.find((building) => building.type === 'spaceport');
    // Beside the landing pad (screen-left), clear of the harbor's control tower.
    const near = port ? { x: port.x - 1, y: port.y + 4 } : { x: planet.width / 2, y: planet.height / 2 };
    const site = findBuildSite(planet, 'habitat', near);
    if (!site) return;

    planet.inventory.colonyKit = roundAmount(planet.inventory.colonyKit - COLONY_REQUIREMENTS.colonyKit);
    planet.inventory.water = roundAmount(planet.inventory.water - COLONY_REQUIREMENTS.water / 2);
    planet.inventory.rations = roundAmount(planet.inventory.rations - COLONY_REQUIREMENTS.rations / 2);
    planet.settled = true;
    planet.buildings.push(
      createBuilding(`b${this.state.nextBuildingId}`, 'habitat', site.x, site.y, COLONY_SETTLERS, true),
    );
    this.state.nextBuildingId += 1;
    this.recordEvent(`${planet.name} has been colonized! A local economy is now online.`, 'colonization', planet.id);
  }

  private advanceBuildings(planet: Planet): void {
    for (const building of planet.buildings) {
      if (building.constructionTicks > 0) {
        building.constructionTicks -= 1;
        if (building.constructionTicks === 0) {
          this.recordEvent(`${BUILDINGS[building.type].name} completed on ${planet.name}.`, 'construction', planet.id);
        }
        continue;
      }
      const recipe = BUILDINGS[building.type].recipe;
      if (!recipe) continue;

      if (!building.cycleActive) {
        const inputs = Object.keys(recipe.inputs) as GoodId[];
        const canStart = inputs.every(
          (good) => planet.inventory[good] + EPSILON >= getBuildingInput(building, good),
        );
        if (!canStart) {
          building.stalled = true;
          continue;
        }
        for (const good of inputs) {
          planet.inventory[good] = roundAmount(planet.inventory[good] - getBuildingInput(building, good));
        }
        building.cycleActive = true;
        building.stalled = false;
        building.cycleProgress = 0;
      }

      building.cycleProgress += 1;
      if (building.cycleProgress >= recipe.cycleTicks) {
        for (const good of Object.keys(recipe.outputs) as GoodId[]) {
          planet.inventory[good] = roundAmount(planet.inventory[good] + getBuildingOutput(building, good));
        }
        building.cycleActive = false;
        building.cycleProgress = 0;
      }
    }
  }

  private resolveDay(): void {
    let taxes = 0;
    for (const planetId of PLANET_IDS) {
      const planet = this.state.planets[planetId];
      if (!planet.settled) {
        planet.lastDayTax = 0;
        planet.shortages = [];
        continue;
      }
      this.processResidents(planet);
      taxes += planet.lastDayTax;
    }
    const upkeep = getDailyUpkeep(this.state);
    this.state.today.taxes = roundMoney(this.state.today.taxes + taxes);
    this.state.today.upkeep = roundMoney(this.state.today.upkeep + upkeep);
    this.state.totalTaxes = roundMoney(this.state.totalTaxes + taxes);
    this.state.totalUpkeep = roundMoney(this.state.totalUpkeep + upkeep);
    this.state.wallet = roundMoney(this.state.wallet + taxes - upkeep);
    this.state.lastDay = { ...this.state.today };
    this.state.today = { taxes: 0, upkeep: 0, trade: 0 };
  }

  private processResidents(planet: Planet): void {
    const population = getPlanetPopulation(planet);
    let tax = population * BASE_TAX_PER_RESIDENT;
    let growthNeedsMet = true;
    const shortages: GoodId[] = [];
    const satisfaction: Partial<Record<GoodId, number>> = {};

    for (const good of GOOD_LIST) {
      if (good.demandPerResident === undefined) continue;
      const demand = population * good.demandPerResident;
      const consumed = planet.consumptionAllowed[good.id] ? Math.min(planet.inventory[good.id], demand) : 0;
      planet.inventory[good.id] = Math.max(0, roundAmount(planet.inventory[good.id] - consumed));
      const ratio = demand > 0 ? consumed / demand : 1;
      satisfaction[good.id] = ratio;
      if (demand > 0 && ratio < 1 - EPSILON) shortages.push(good.id);
      if (good.growthNeed && ratio < 1 - EPSILON) growthNeedsMet = false;
      tax += population * (good.taxBonusPerResident ?? 0) * ratio;
    }

    planet.shortages = shortages;
    planet.needSatisfaction = satisfaction;
    planet.lastDayTax = roundMoney(tax);
    if (!growthNeedsMet || population === 0) return;

    let growthRemaining = Math.min(POPULATION_GROWTH_PER_DAY, Math.max(0, getPlanetCapacity(planet) - population));
    for (const building of planet.buildings) {
      if (growthRemaining <= EPSILON) break;
      if (building.constructionTicks > 0) continue;
      const capacity = BUILDINGS[building.type].housingCapacity ?? 0;
      const growth = Math.min(Math.max(0, capacity - building.residents), growthRemaining);
      building.residents = roundAmount(building.residents + growth);
      growthRemaining -= growth;
    }
  }

  private reapplyCurrentStop(): void {
    const ship = this.state.ship;
    if (ship.status === 'docked' && ship.route[ship.routeIndex]?.location === ship.location) {
      ship.ordersApplied = false;
      ship.dockTicksRemaining = Math.max(ship.dockTicksRemaining, 4);
    }
  }

  /** Keep the ship's physical position; re-target the route without teleporting. */
  private resetRouteProgress(): void {
    const ship = this.state.ship;
    if (ship.status === 'traveling') {
      const index = ship.route.findIndex((stop) => stop.location === ship.destination);
      ship.routeIndex = index >= 0 ? index : 0;
      ship.destination = ship.route[ship.routeIndex].location;
      return;
    }
    const index = ship.route.findIndex((stop) => stop.location === ship.location);
    if (index >= 0) {
      ship.routeIndex = index;
      ship.ordersApplied = false;
      ship.dockTicksRemaining = Math.max(ship.dockTicksRemaining, 4);
    } else {
      ship.routeIndex = 0;
    }
  }

  recordEvent(message: string, kind: GameEventKind, location?: LocationId): void {
    this.state.events.push({ id: this.state.nextEventId, tick: this.state.tick, kind, message, location });
    this.state.nextEventId += 1;
    if (this.state.events.length > MAX_EVENTS) {
      this.state.events.splice(0, this.state.events.length - MAX_EVENTS);
    }
  }
}
