import { scatter } from '../simulation/terrain';
import type { PlanetId, ResourceKind, TerrainKind } from '../simulation/types';
import { isoToWorld } from './iso';

/** A decor sprite anchored at its bottom-centre (surface world px). */
export interface DecorStamp {
  key: string;
  x: number;
  y: number;
}

export interface DecorTile {
  terrain: TerrainKind;
  resource: ResourceKind | null;
  elevation: number;
}

/**
 * Deterministic natural decor for one tile: peaks, trees, rocks and resource
 * markers. Used for live sprites on the colony grid and for decor baked into
 * the rest of the planet face, so both look identical.
 */
export function tileDecor(planet: PlanetId, x: number, y: number, tile: DecorTile, treeVariants: number): DecorStamp[] {
  const stamps: DecorStamp[] = [];
  const center = isoToWorld(x + 0.5, y + 0.5);
  const add = (key: string, px: number, py: number) => stamps.push({ key, x: Math.round(px), y: Math.round(py) });

  if (tile.terrain === 'mountain') {
    const variant = Math.floor(scatter(x, y, 61) * 4);
    add(`peak-${planet}-${Math.min(3, variant + (tile.elevation > 0.85 ? 1 : 0))}`, center.x, center.y + 8);
    return stamps;
  }
  if (tile.resource === 'ore') {
    if (scatter(x, y, 71) < 0.7) add(`ore-${planet}`, center.x + (scatter(x, y, 72) - 0.5) * 8, center.y + 3);
    return stamps;
  }
  if (tile.resource === 'water') {
    add(`aquifer-${planet}`, center.x, center.y + 4);
    return stamps;
  }
  if (tile.terrain === 'forest') {
    const count = 2 + Math.floor(scatter(x, y, 81) * 3);
    for (let n = 0; n < count; n += 1) {
      const du = scatter(x * 7 + n, y, 82) * 0.9 + 0.05;
      const dv = scatter(x, y * 7 + n, 83) * 0.9 + 0.05;
      const position = isoToWorld(x + du, y + dv);
      add(`tree-${planet}-${Math.floor(scatter(x + n, y, 84) * treeVariants)}`, position.x, position.y + 1);
    }
  } else if (tile.terrain === 'grass' && scatter(x, y, 85) < 0.08) {
    add(`tree-${planet}-${Math.floor(scatter(x, y, 86) * treeVariants)}`, center.x, center.y + 1);
  } else if (tile.terrain === 'rock' && scatter(x, y, 87) < 0.35) {
    add(`rock-${planet}-${Math.floor(scatter(x, y, 88) * 3)}`, center.x + (scatter(x, y, 89) - 0.5) * 10, center.y + 3);
  }
  return stamps;
}
