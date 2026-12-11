import { describe, expect, it } from 'vitest';
import {
  Simulation,
  checkPlacement,
  findBuildSite,
  getBuildingOutput,
  getPlanetPopulation,
  interpolateShip,
} from './Simulation';
import { SimulationClock } from './SimulationClock';
import { createScenario } from './scenario';
import {
  BUILDINGS,
  EXCHANGE_PRICES,
  LOCATIONS,
  MODULES,
  TICKS_PER_DAY,
  formatDate,
} from './content';
import type { Building, BuildingId, PlanetId } from './types';

function run(simulation: Simulation, ticks: number): void {
  for (let index = 0; index < ticks; index += 1) simulation.tick();
}

function firstOf(simulation: Simulation, planet: PlanetId, type: BuildingId): Building {
  const building = simulation.state.planets[planet].buildings.find((candidate) => candidate.type === type);
  if (!building) throw new Error(`Scenario is missing a ${type}.`);
  return building;
}

describe('scenario', () => {
  it('generates a terrain mask with water, mountains and every resource kind', () => {
    const { aster } = createScenario().planets;
    const kinds = new Set(aster.tiles.map((tile) => tile.terrain));
    expect(kinds.has('water') || kinds.has('deepWater')).toBe(true);
    expect(kinds.has('mountain')).toBe(true);
    const resources = new Set(aster.tiles.map((tile) => tile.resource));
    expect(resources).toContain('ore');
    expect(resources).toContain('water');
    expect(resources).toContain('fertile');
    expect(aster.tiles.filter((tile) => tile.buildable).length).toBeGreaterThan(400);
  });

  it('is deterministic', () => {
    const a = new Simulation(createScenario());
    const b = new Simulation(createScenario());
    run(a, 500);
    run(b, 500);
    expect(a.state).toEqual(b.state);
  });
});

describe('economy', () => {
  it('keeps production local and routes daily taxes to the shared wallet', () => {
    const simulation = new Simulation(createScenario());
    const vesperInventory = { ...simulation.state.planets.vesper.inventory };
    const startingWallet = simulation.state.wallet;
    const startingGrain = simulation.state.planets.aster.inventory.grain;

    run(simulation, TICKS_PER_DAY * 6);

    expect(simulation.state.planets.aster.inventory.grain).not.toBe(startingGrain);
    expect(simulation.state.planets.vesper.inventory).toEqual(vesperInventory);
    expect(simulation.state.lastDay.taxes).toBeGreaterThan(0);
    expect(simulation.state.wallet).toBeGreaterThan(startingWallet);
    for (const amount of Object.values(simulation.state.planets.aster.inventory)) {
      expect(amount).toBeGreaterThanOrEqual(0);
    }
  });

  it('resolves residents only on day boundaries', () => {
    const simulation = new Simulation(createScenario());
    const wallet = simulation.state.wallet;
    run(simulation, TICKS_PER_DAY - 1);
    expect(simulation.state.wallet).toBe(wallet);
    simulation.tick();
    expect(simulation.state.wallet).not.toBe(wallet);
  });

  it('respects disabled needs, removes their tax bonus, and stalls population growth', () => {
    const simulation = new Simulation(createScenario());
    const control = new Simulation(createScenario());
    const planet = simulation.state.planets.aster;
    const startingPopulation = getPlanetPopulation(planet);

    simulation.setConsumptionAllowed('aster', 'rations', false);
    run(simulation, TICKS_PER_DAY * 3);
    run(control, TICKS_PER_DAY * 3);

    expect(planet.shortages).toContain('rations');
    expect(getPlanetPopulation(planet)).toBe(startingPopulation);
    expect(getPlanetPopulation(control.state.planets.aster)).toBeGreaterThan(startingPopulation);
    expect(planet.lastDayTax).toBeLessThan(control.state.planets.aster.lastDayTax);
  });

  it('never lets inventories go negative under heavy demand', () => {
    const simulation = new Simulation(createScenario());
    const planet = simulation.state.planets.aster;
    planet.inventory.water = 0;
    planet.inventory.rations = 0;
    run(simulation, TICKS_PER_DAY * 20);
    for (const amount of Object.values(planet.inventory)) expect(amount).toBeGreaterThanOrEqual(0);
  });
});

describe('construction and modules', () => {
  it('builds over time and only on matching flagged terrain', () => {
    const simulation = new Simulation(createScenario());
    const planet = simulation.state.planets.aster;
    const startingWallet = simulation.state.wallet;

    const waterTile = planet.tiles.findIndex((tile) => !tile.buildable);
    expect(() => simulation.construct('aster', 'smelter', waterTile % planet.width, Math.floor(waterTile / planet.width)))
      .toThrow();
    const nonOre = findBuildSite(planet, 'smelter', { x: 20, y: 20 });
    expect(nonOre).not.toBeNull();
    expect(checkPlacement(planet, 'mine', nonOre!.x, nonOre!.y)).toMatch(/ore deposit/);
    expect(simulation.state.wallet).toBe(startingWallet);

    const site = findBuildSite(planet, 'farm', { x: 10, y: 25 });
    expect(site).not.toBeNull();
    const farm = simulation.construct('aster', 'farm', site!.x, site!.y);
    expect(simulation.state.wallet).toBe(startingWallet - BUILDINGS.farm.cost);
    expect(farm.constructionTicks).toBe(BUILDINGS.farm.buildTicks);

    run(simulation, BUILDINGS.farm.buildTicks);
    expect(farm.constructionTicks).toBe(0);
    run(simulation, BUILDINGS.farm.recipe!.cycleTicks);
    expect(farm.cycleActive || farm.cycleProgress === 0).toBe(true);
  });

  it('lets modules improve facility efficiency while duplicate facilities add capacity', () => {
    const simulation = new Simulation(createScenario());
    const control = new Simulation(createScenario());
    const farm = firstOf(simulation, 'aster', 'farm');

    const baseOutput = getBuildingOutput(farm, 'grain');
    simulation.installModule('aster', farm.id, 'precision');
    const upgradedOutput = getBuildingOutput(farm, 'grain');
    expect(upgradedOutput).toBeGreaterThan(baseOutput);
    expect((upgradedOutput - baseOutput) / MODULES.precision.cost)
      .toBeGreaterThan(baseOutput / BUILDINGS.farm.cost);

    const site = findBuildSite(simulation.state.planets.aster, 'farm', { x: 10, y: 25 });
    const duplicate = simulation.construct('aster', 'farm', site!.x, site!.y);
    expect(getBuildingOutput(duplicate, 'grain')).toBe(baseOutput);

    // Disable resident consumption effects on grain by comparing raw output over many cycles.
    const ticks = BUILDINGS.farm.buildTicks + BUILDINGS.farm.recipe!.cycleTicks * 4;
    run(simulation, ticks);
    run(control, ticks);
    expect(simulation.state.planets.aster.inventory.grain)
      .toBeGreaterThan(control.state.planets.aster.inventory.grain);
  });
});

describe('logistics', () => {
  it('moves ships through space each tick and interpolates between ticks', () => {
    const simulation = new Simulation(createScenario());
    run(simulation, simulation.state.ship.dockTicksRemaining + 2);
    const ship = simulation.state.ship;
    expect(ship.status).toBe('traveling');
    const mid = interpolateShip(simulation.state, 0.5).position;
    expect(mid.x).toBeCloseTo((ship.previousPosition.x + ship.position.x) / 2);
    expect(mid.y).toBeCloseTo((ship.previousPosition.y + ship.position.y) / 2);
  });

  it('transfers configured cargo and sells it at the NPC exchange', () => {
    const simulation = new Simulation(createScenario());
    simulation.setShipSlotGood(0, 'grain');
    simulation.setStopOrder(0, 0, 'load', 5);
    simulation.setStopOrder(1, 0, 'unload', 5);
    const wallet = simulation.state.wallet;

    let sold = false;
    for (let tick = 0; tick < 400 && !sold; tick += 1) {
      simulation.tick();
      sold = simulation.state.events.some((event) => event.message.includes('sold 5 Grain'));
    }

    expect(sold).toBe(true);
    expect(simulation.state.ship.cargoSlots[0].quantity).toBe(0);
    expect(simulation.state.today.trade + simulation.state.lastDay.trade)
      .toBeGreaterThanOrEqual(5 * EXCHANGE_PRICES.grain.sell);
    expect(simulation.state.wallet).not.toBe(wallet);
  });

  it('caps each cargo slot at 50 units and repeats the route', () => {
    const simulation = new Simulation(createScenario());
    simulation.state.planets.aster.inventory.water = 500;
    simulation.setShipSlotGood(1, 'water');
    simulation.setStopOrder(0, 1, 'load', 50);
    run(simulation, 2);
    expect(simulation.state.ship.cargoSlots[1].quantity).toBe(50);

    const arrivals = () => simulation.state.events.filter((event) => event.message.includes('arrived at Aster')).length;
    run(simulation, 600);
    expect(arrivals()).toBeGreaterThanOrEqual(2);
    expect(simulation.state.ship.cargoSlots[1].quantity).toBeLessThanOrEqual(50);
  });

  it('prepares and completes a colonization supply run', () => {
    const simulation = new Simulation(createScenario());
    simulation.prepareColonizationRoute('vesper');
    const distance = Math.hypot(
      LOCATIONS.vesper.harbor.x - LOCATIONS.aster.harbor.x,
      LOCATIONS.vesper.harbor.y - LOCATIONS.aster.harbor.y,
    );
    run(simulation, Math.ceil(distance / 2.2) + 80);

    const vesper = simulation.state.planets.vesper;
    expect(vesper.settled).toBe(true);
    expect(getPlanetPopulation(vesper)).toBeGreaterThan(0);
    expect(simulation.state.events.some((event) => event.kind === 'colonization')).toBe(true);
  });
});

describe('simulation clock', () => {
  it('supports fractional, accelerated, and paused tick cadence with interpolation alpha', () => {
    const clock = new SimulationClock(100, 10_000);
    let ticks = 0;
    const onTick = () => {
      ticks += 1;
    };

    clock.setSpeed(0.5);
    expect(clock.advance(199, onTick)).toBe(0);
    expect(clock.alpha).toBeCloseTo(0.995);
    expect(clock.advance(1, onTick)).toBe(1);
    clock.setSpeed(2);
    expect(clock.advance(125, onTick)).toBe(2);
    expect(clock.alpha).toBeCloseTo(0.5);
    clock.setSpeed(0);
    expect(clock.advance(3000, onTick)).toBe(0);
    expect(clock.alpha).toBeCloseTo(0.5);
    expect(ticks).toBe(3);
  });

  it('formats a calendar date from ticks', () => {
    expect(formatDate(0)).toBe('01 JAN 2187');
    expect(formatDate(TICKS_PER_DAY * 31)).toBe('02 FEB 2187');
  });
});
