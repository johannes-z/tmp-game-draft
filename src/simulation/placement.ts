import { BUILDINGS } from './content';
import type { Building, BuildingId, Planet } from './types';

export function getTile(planet: Planet, x: number, y: number) {
  if (x < 0 || y < 0 || x >= planet.width || y >= planet.height) return undefined;
  return planet.tiles[y * planet.width + x];
}

export function buildingAt(planet: Planet, x: number, y: number): Building | undefined {
  return planet.buildings.find((building) => {
    const size = BUILDINGS[building.type].size;
    return x >= building.x && y >= building.y && x < building.x + size && y < building.y + size;
  });
}

/** Returns an error message if the building cannot be placed, or null if it can. */
export function checkPlacement(planet: Planet, type: BuildingId, x: number, y: number): string | null {
  const definition = BUILDINGS[type];
  const size = definition.size;
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x + size > planet.width || y + size > planet.height) {
    return 'Choose a site inside the settlement grid.';
  }
  let resourceTiles = 0;
  for (let dy = 0; dy < size; dy += 1) {
    for (let dx = 0; dx < size; dx += 1) {
      const tile = getTile(planet, x + dx, y + dy);
      if (!tile?.buildable) return 'This terrain cannot support a building.';
      if (buildingAt(planet, x + dx, y + dy)) return 'This site is already occupied.';
      if (definition.requiredResource && tile.resource === definition.requiredResource) resourceTiles += 1;
    }
  }
  if (definition.requiredResource && resourceTiles < (definition.requiredResourceTiles ?? 1)) {
    const requirement = definition.requiredResource === 'fertile'
      ? `${definition.requiredResourceTiles ?? 1} fertile tiles`
      : definition.requiredResource === 'ore'
        ? 'a flagged ore deposit'
        : 'a flagged aquifer';
    return `${definition.name} requires ${requirement}.`;
  }
  return null;
}

/** Finds the valid placement closest to a preferred tile (deterministic). */
export function findBuildSite(
  planet: Planet,
  type: BuildingId,
  near: { x: number; y: number },
): { x: number; y: number } | null {
  const candidates: { x: number; y: number; d: number }[] = [];
  for (let y = 0; y < planet.height; y += 1) {
    for (let x = 0; x < planet.width; x += 1) {
      candidates.push({ x, y, d: Math.hypot(x - near.x, y - near.y) });
    }
  }
  candidates.sort((a, b) => a.d - b.d || a.y - b.y || a.x - b.x);
  for (const candidate of candidates) {
    if (checkPlacement(planet, type, candidate.x, candidate.y) === null) {
      return { x: candidate.x, y: candidate.y };
    }
  }
  return null;
}

export function createBuilding(id: string, type: BuildingId, x: number, y: number, residents = 0, constructed = true): Building {
  return {
    id,
    type,
    x,
    y,
    modules: [],
    residents,
    constructionTicks: constructed ? 0 : BUILDINGS[type].buildTicks,
    cycleProgress: 0,
    cycleActive: false,
    stalled: false,
  };
}

