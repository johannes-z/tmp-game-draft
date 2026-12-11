import { describe, expect, it } from 'vitest';
import { DISC_CENTER, DISC_RADIUS, globeSize, surfaceScale } from '../art/iso';
import { LOCATIONS } from '../simulation/content';
import { SPACE_ZOOM_LEVELS, ViewController } from './ViewController';

function settle(view: ViewController, ms = 3000): void {
  for (let elapsed = 0; elapsed < ms; elapsed += 16) view.update(16);
}

/** Screen position of a system-map point. */
function toScreen(view: ViewController, point: { x: number; y: number }) {
  return {
    x: (point.x - view.center.x) * view.zoom + view.viewport.width / 2,
    y: (point.y - view.center.y) * view.zoom + view.viewport.height / 2,
  };
}

describe('view controller', () => {
  it('maps the globe sprite and the surface disc onto each other', () => {
    for (const planet of ['aster', 'vesper'] as const) {
      expect(globeSize(planet) % 2).toBe(0);
      // The disc radius on the globe stays within half a sprite pixel of the planet radius.
      expect(Math.abs(DISC_RADIUS * surfaceScale(planet) - LOCATIONS[planet].radius)).toBeLessThan(0.75);
    }
    const view = new ViewController();
    view.anchor = 'aster';
    const local = view.spaceToLocal(LOCATIONS.aster.position);
    expect(local.x).toBeCloseTo(DISC_CENTER.x);
    expect(local.y).toBeCloseTo(DISC_CENTER.y);
    const back = view.localToSpace({ x: 900, y: 700 });
    const again = view.spaceToLocal(back);
    expect(again.x).toBeCloseTo(900);
    expect(again.y).toBeCloseTo(700);
  });

  it('wheels through system zoom levels about the cursor', () => {
    const view = new ViewController();
    view.zoom = 1;
    const cursor = { x: 300, y: 200 };
    const before = view.screenToSpace(cursor.x, cursor.y);
    view.wheel(1, cursor.x, cursor.y);
    settle(view, 400);
    expect(view.zoom).toBe(2);
    const after = view.screenToSpace(cursor.x, cursor.y);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
    expect(view.mode).toBe('space');
  });

  it('dives from the last system level into the planet surface and back out', () => {
    const view = new ViewController();
    view.zoom = SPACE_ZOOM_LEVELS[SPACE_ZOOM_LEVELS.length - 1];
    view.center = { ...LOCATIONS.vesper.position };
    const modes: string[] = [];
    view.onModeChange = (mode) => modes.push(mode);

    const cursor = toScreen(view, LOCATIONS.vesper.position);
    view.wheel(1, cursor.x, cursor.y);
    expect(view.travelling).toBe(true);
    settle(view);
    expect(view.anchor).toBe('vesper');
    expect(view.mode).toBe('surface');
    expect(view.surfaceZoom).toBeCloseTo(1);
    expect(view.surfaceAlpha).toBe(1);
    expect(view.detailAlpha).toBe(0);
    expect(modes).toEqual(['surface']);

    // Surface levels step with the wheel...
    view.wheel(1, view.viewport.width / 2, view.viewport.height / 2);
    settle(view, 400);
    expect(view.surfaceZoom).toBeCloseTo(2);
    view.wheel(-1, view.viewport.width / 2, view.viewport.height / 2);
    settle(view, 400);
    expect(view.surfaceZoom).toBeCloseTo(1);

    // ...and zooming out past the first one rises back into the system map.
    view.wheel(-1, view.viewport.width / 2, view.viewport.height / 2);
    settle(view);
    expect(view.mode).toBe('space');
    expect(view.zoom).toBe(SPACE_ZOOM_LEVELS[SPACE_ZOOM_LEVELS.length - 1]);
    expect(view.surfaceAlpha).toBe(0);
    expect(modes).toEqual(['surface', 'space']);
  });

  it('only dives when a planet is under the cursor or near the centre', () => {
    const view = new ViewController();
    view.zoom = 4;
    view.center = { x: 600, y: 400 };
    view.wheel(1, view.viewport.width / 2, view.viewport.height / 2);
    settle(view);
    expect(view.mode).toBe('space');
    expect(view.zoom).toBe(4);
  });

  it('keeps the surface camera on the planet disc while panning', () => {
    const view = new ViewController();
    view.diveInto('aster', 2);
    settle(view);
    for (let i = 0; i < 50; i += 1) view.panScreen(400, 0);
    const local = view.spaceToLocal(view.center);
    expect(Math.hypot(local.x - DISC_CENTER.x, local.y - DISC_CENTER.y)).toBeLessThanOrEqual(DISC_RADIUS * 0.9 + 1e-6);
  });

  it('travels between planet surfaces through the system map', () => {
    const view = new ViewController();
    view.diveInto('aster', 2);
    settle(view);
    expect(view.anchor).toBe('aster');
    const modes: string[] = [];
    view.onModeChange = (mode) => modes.push(mode);
    view.diveInto('vesper', 2);
    settle(view, 4000);
    expect(view.anchor).toBe('vesper');
    expect(view.surfaceZoom).toBeCloseTo(2);
    expect(modes).toEqual(['space', 'surface']);
  });
});
