import { scatter } from '../simulation/terrain';
import type { BuildingId, GoodId, ModuleId, PlanetId } from '../simulation/types';
import { IsoSprite, PixelCanvas, mix, material, rampDither, shade, type Color, type Pt } from './pixel';
import { TERRAIN_PALETTES } from './palette';

const OUTLINE = 0x14110f;
const CONCRETE = 0x77746a;
const HULL = 0xd4cdb8;
const TEAL = 0x3fb5a6;
const WARM_LIGHT = 0xffd36a;
const DARK_GLASS = 0x26343c;

function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function pad(sprite: IsoSprite, color: Color, inset = 0.08): void {
  const n = sprite.size;
  sprite.diamond(inset, inset, n - inset, n - inset, (x, y) => rampDither([shade(color, -0.12), color, shade(color, 0.08)], 0.5 + (scatter(x, y, 3) - 0.5) * 0.6, x, y));
  const c = sprite.canvas;
  const edge = shade(color, -0.35);
  const [ax, ay] = sprite.p(inset, n - inset);
  const [bx, by] = sprite.p(n - inset, n - inset);
  const [cx, cy] = sprite.p(n - inset, inset);
  c.line(ax, ay, bx, by, edge);
  c.line(bx, by, cx, cy, edge);
}

function windows(sprite: IsoSprite, u0: number, u1: number, v0: number, v1: number, z: number, seed: number): void {
  const c = sprite.canvas;
  const random = rng(seed);
  sprite.leftFace(u0 + 0.12, u1 - 0.12, v1, z, 0.2, (x, y) => {
    const lit = random() > 0.35;
    c.px(x, y, lit ? WARM_LIGHT : DARK_GLASS);
    c.px(x, y - 1, lit ? shade(WARM_LIGHT, 0.3) : shade(DARK_GLASS, 0.2));
  });
  sprite.rightFace(v0 + 0.12, v1 - 0.12, u1, z, 0.2, (x, y) => {
    const lit = random() > 0.5;
    c.px(x, y, lit ? shade(WARM_LIGHT, -0.2) : shade(DARK_GLASS, -0.2));
    c.px(x, y - 1, lit ? WARM_LIGHT : DARK_GLASS);
  });
}

/* ------------------------------------------------------------------ */
/* Buildings                                                           */
/* ------------------------------------------------------------------ */

function habitat(level: number): PixelCanvas {
  const s = new IsoSprite(2, 46);
  pad(s, CONCRETE);
  const panel = material(HULL, shade(HULL, 0.35));
  s.box(0.25, 0.25, 1.75, 1.75, 0, 12, panel);
  windows(s, 0.25, 1.75, 0.25, 1.75, 5, 11);
  windows(s, 0.25, 1.75, 0.25, 1.75, 9, 12);
  s.box(0.2, 0.2, 1.8, 1.8, 12, 2, material(TEAL));
  if (level >= 2) {
    s.box(0.45, 0.45, 1.55, 1.55, 14, 10, panel);
    windows(s, 0.45, 1.55, 0.45, 1.55, 19, 13);
    s.box(0.4, 0.4, 1.6, 1.6, 24, 2, material(TEAL));
  }
  if (level >= 3) {
    s.cylinder(1.0, 1.0, 7, 26, 9, HULL, shade(TEAL, 0.2));
    const [ax, ay] = s.p(1.0, 1.0, 35);
    s.canvas.line(ax, ay, ax, ay - 7, 0x9aa0a0);
    s.canvas.px(ax, ay - 8, 0xff4a3a);
  } else {
    const top = level >= 2 ? 26 : 14;
    s.box(0.7, 0.7, 1.0, 1.0, top, 4, material(0x8a9496));
  }
  // Entrance and greenery planters.
  const [dx, dy] = s.p(1.0, 1.75, 0);
  s.canvas.rect(dx - 1, dy - 5, 3, 5, DARK_GLASS);
  s.box(1.78, 0.3, 1.95, 0.75, 0, 3, material(0x4a7d35));
  s.canvas.outline(OUTLINE, 160);
  return s.canvas;
}

function farm(): PixelCanvas {
  const s = new IsoSprite(3, 34);
  const crops = [0x6f9a3a, 0x89ae45, 0xb9b55a, 0x7a8f34];
  pad(s, 0x6b5434, 0.05);
  for (let row = 0; row < 12; row += 1) {
    const u0 = 0.15 + row * 0.23;
    s.diamond(u0, 0.15, u0 + 0.16, 1.45, crops[row % crops.length]);
  }
  for (let row = 0; row < 6; row += 1) {
    const v0 = 1.6 + row * 0.22;
    s.diamond(0.15, v0, 1.35, v0 + 0.15, crops[(row + 2) % crops.length]);
  }
  // Dome greenhouse.
  s.diamond(1.55, 1.55, 2.9, 2.9, CONCRETE);
  s.dome(2.22, 2.22, 19, 0, 15, (nx, ny, lightValue, x, y) => {
    const frame = (Math.round(nx * 6) !== Math.round((nx + 0.04) * 6)) || (y % 5 === 0);
    if (frame) return shade(0xb8d8dc, lightValue > 0.5 ? 0.1 : -0.3);
    if (ny > 0.62) return rampDither([0x2f6a2c, 0x4a8c38, 0x6fae48], lightValue, x, y);
    return rampDither([0x2c6878, 0x3f8ea0, 0x7cc6d0, 0xd8f2f2], lightValue, x, y);
  });
  s.box(1.65, 1.0, 2.05, 1.45, 0, 7, material(HULL));
  s.canvas.outline(OUTLINE, 140);
  return s.canvas;
}

function waterRig(): PixelCanvas {
  const s = new IsoSprite(2, 50);
  pad(s, CONCRETE);
  s.diamond(1.1, 1.1, 1.8, 1.8, (x, y) => rampDither([0x1d5a7c, 0x3d8ca5, 0x8fd2e2], 0.4 + scatter(x, y, 4) * 0.5, x, y));
  s.cylinder(0.65, 1.25, 9, 0, 15, 0x4c8fb0, 0x8cc6da);
  s.box(0.5, 1.05, 0.8, 1.45, 15, 1, material(0xd8e0e0));
  // Derrick tower.
  const c = s.canvas;
  const legs: Pt[] = [s.p(0.95, 0.35), s.p(1.55, 0.35), s.p(1.55, 0.95), s.p(0.95, 0.95)];
  const [tx, ty] = s.p(1.25, 0.65, 42);
  for (const [lx, ly] of legs) c.line(lx, ly, tx, ty, 0xc0bfb2);
  for (let z = 8; z < 40; z += 8) {
    const t = z / 42;
    const pts = legs.map(([lx, ly]) => [lx + (tx - lx) * t, ly + (ty - ly) * t] as Pt);
    for (let i = 0; i < 4; i += 1) c.line(pts[i][0], pts[i][1], pts[(i + 1) % 4][0], pts[(i + 1) % 4][1], 0x8f8e84);
  }
  c.px(tx, ty - 1, 0xff4a3a);
  // Pipe to tank.
  const [p0x, p0y] = s.p(1.25, 0.95, 3);
  const [p1x, p1y] = s.p(0.75, 1.15, 3);
  c.line(p0x, p0y, p1x, p1y, 0x5aa0c0);
  c.outline(OUTLINE, 140);
  return c;
}

function mine(): PixelCanvas {
  const s = new IsoSprite(2, 46);
  pad(s, 0x6a5a4a);
  // Ore piles.
  const [ox, oy] = s.p(1.45, 1.4, 0);
  s.canvas.ellipse(ox, oy - 3, 9, 5, (x, y, nx, ny) => rampDither([0x5a3424, 0x8a4f2e, 0xb8703c, 0xe09a54], 0.6 - nx * 0.3 - ny * 0.3 + scatter(x, y, 2) * 0.2, x, y));
  s.box(0.25, 0.25, 1.05, 1.05, 0, 9, material(0xc9a23b, shade(0xc9a23b, 0.3)));
  // Hazard stripe.
  s.leftFace(0.3, 1.0, 1.05, 2, 0.12, (x, y) => s.canvas.px(x, y, (x >> 1) % 2 ? 0x2a2420 : 0xe8c84a));
  // A-frame drill tower.
  const c = s.canvas;
  const [bx, by] = s.p(0.65, 0.65, 9);
  const [tx, ty] = s.p(0.65, 0.65, 40);
  c.line(bx - 7, by, tx, ty, 0xe0b440);
  c.line(bx + 7, by, tx, ty, 0xb08a2a);
  c.line(bx, by + 3, tx, ty, 0xd0a436);
  for (let z = 14; z < 38; z += 6) {
    const t = (z - 9) / 31;
    c.line(bx - 7 + 7 * t, by + (ty - by) * t, bx + 7 - 7 * t, by + (ty - by) * t, 0x8a6a20);
  }
  c.rect(tx - 1, ty - 2, 3, 3, 0x5a5a5a);
  // Conveyor towards the pile.
  const [c0x, c0y] = s.p(1.05, 0.7, 7);
  const [c1x, c1y] = s.p(1.45, 1.25, 10);
  c.line(c0x, c0y, c1x, c1y, 0x3a3836);
  c.line(c0x, c0y + 1, c1x, c1y + 1, 0x6a6660);
  c.outline(OUTLINE, 140);
  return c;
}

function smelter(): PixelCanvas {
  const s = new IsoSprite(2, 52);
  pad(s, 0x5e5a54);
  const steel = material(0x6a7076, shade(0x6a7076, 0.3));
  s.box(0.2, 0.35, 1.75, 1.8, 0, 15, steel);
  s.box(0.35, 0.5, 1.2, 1.1, 15, 6, material(0x585e64));
  // Furnace door glow.
  const [gx, gy] = s.p(1.0, 1.8, 0);
  s.canvas.rect(gx - 3, gy - 8, 6, 7, 0x2a1a12);
  s.canvas.rect(gx - 2, gy - 6, 4, 5, 0xff8a2a);
  s.canvas.rect(gx - 1, gy - 5, 2, 3, 0xffd36a);
  s.rightFace(0.55, 1.6, 1.75, 10, 0.25, (x, y) => s.canvas.px(x, y, 0xff6a1a));
  s.cylinder(0.55, 0.65, 3.5, 21, 20, 0xb8b0a0, 0x222222);
  s.cylinder(0.95, 0.6, 3, 21, 14, 0xb8b0a0, 0x222222);
  // Warning bands on chimneys.
  const [k0x, k0y] = s.p(0.55, 0.65, 36);
  s.canvas.hline(k0x - 3, k0x + 3, k0y, 0xc83a2a);
  s.canvas.hline(k0x - 3, k0x + 3, k0y + 1, 0xc83a2a);
  s.canvas.outline(OUTLINE, 150);
  return s.canvas;
}

function provisioner(): PixelCanvas {
  const s = new IsoSprite(2, 40);
  pad(s, CONCRETE);
  const cream = material(0xd9cfa8, shade(0xd9cfa8, 0.3));
  s.box(0.2, 0.2, 1.8, 1.2, 0, 11, cream);
  s.box(0.2, 0.2, 1.8, 1.2, 11, 2, material(0x5d8a3a));
  windows(s, 0.2, 1.8, 0.2, 1.2, 6, 21);
  s.cylinder(0.65, 1.55, 5.5, 0, 22, 0xb7b9a8, 0x7aa848);
  s.cylinder(1.3, 1.62, 5.5, 0, 18, 0xa9ab9a, 0x7aa848);
  const [dx, dy] = s.p(1.6, 1.2, 0);
  s.canvas.rect(dx - 2, dy - 6, 5, 6, 0x3a3a34);
  s.canvas.outline(OUTLINE, 140);
  return s.canvas;
}

function atelier(): PixelCanvas {
  const s = new IsoSprite(2, 42);
  pad(s, 0x5e5c66);
  const body = material(0x8a7aa8, shade(0x8a7aa8, 0.3));
  s.box(0.2, 0.2, 1.8, 1.8, 0, 13, body);
  // Sawtooth roof.
  const c = s.canvas;
  for (let i = 0; i < 3; i += 1) {
    const v0 = 0.25 + i * 0.52;
    const pts: Pt[] = [s.p(0.2, v0, 13), s.p(1.8, v0, 13), s.p(1.8, v0 + 0.25, 22), s.p(0.2, v0 + 0.25, 22)];
    c.poly(pts, 0x7cc6d6);
    const back: Pt[] = [s.p(0.2, v0 + 0.25, 22), s.p(1.8, v0 + 0.25, 22), s.p(1.8, v0 + 0.5, 13), s.p(0.2, v0 + 0.5, 13)];
    c.poly(back, 0x6a5c88);
    const [ex, ey] = s.p(1.8, v0 + 0.25, 22);
    const [fx, fy] = s.p(1.8, v0 + 0.5, 13);
    c.line(ex, ey, fx, fy, 0x4a3e62);
  }
  s.leftFace(0.3, 1.7, 1.8, 6, 0.1, (x, y) => c.px(x, y, (x % 4 === 0) ? 0xff5ad0 : 0x3a2e52));
  const [sx, sy] = s.p(0.25, 1.8, 0);
  c.rect(sx + 3, sy - 9, 4, 6, 0x2a2440);
  c.outline(OUTLINE, 150);
  return c;
}

function spaceport(): PixelCanvas {
  const s = new IsoSprite(3, 52);
  const c = s.canvas;
  s.diamond(0.05, 0.05, 2.95, 2.95, (x, y) => rampDither([0x4e4d48, 0x5e5d58, 0x6c6a64], 0.5 + (scatter(x, y, 8) - 0.5) * 0.5, x, y));
  // Hazard border.
  const border = (u0: number, v0: number, u1: number, v1: number) => {
    const pts = [s.p(u0, v0), s.p(u1, v0), s.p(u1, v1), s.p(u0, v1)];
    for (let i = 0; i < 4; i += 1) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[(i + 1) % 4];
      const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
      for (let k = 0; k <= steps; k += 1) {
        const x = x0 + ((x1 - x0) * k) / steps;
        const y = y0 + ((y1 - y0) * k) / steps;
        c.px(x, y, Math.floor(k / 3) % 2 ? 0x2a2622 : 0xe8c84a);
      }
    }
  };
  border(0.2, 0.2, 2.8, 2.8);
  // Landing circle and H marking.
  const [mx, my] = s.p(1.6, 1.6);
  c.ellipse(mx, my, 22, 11, 0x585751);
  c.ellipse(mx, my, 21, 10.5, (_x, _y, nx, ny) => (nx * nx + ny * ny > 0.8 ? 0xd8d4c4 : 0x5e5d58));
  c.rect(mx - 6, my - 3, 2, 7, 0xd8d4c4);
  c.rect(mx + 4, my - 3, 2, 7, 0xd8d4c4);
  c.rect(mx - 4, my, 8, 1, 0xd8d4c4);
  for (const [u, v] of [[0.25, 1.6], [1.6, 0.25], [2.75, 1.6], [1.6, 2.75]] as Pt[]) {
    const [lx, ly] = s.p(u, v);
    c.px(lx, ly - 1, 0x6affd8);
    c.px(lx, ly - 2, 0xc8fff0);
  }
  // Control tower.
  s.box(0.2, 0.2, 0.75, 0.75, 0, 28, material(0xe2ddd0, 0xffffff));
  s.box(0.15, 0.15, 0.8, 0.8, 28, 6, material(0x5ac6d8));
  s.box(0.2, 0.2, 0.75, 0.75, 34, 2, material(0xe2ddd0));
  const [ax, ay] = s.p(0.47, 0.47, 36);
  c.line(ax, ay, ax, ay - 9, 0xa0a4a4);
  c.px(ax, ay - 10, 0xff4a3a);
  // Cargo crates.
  const crates = [0xc0763a, 0x3f8ea0, 0xb9a24a, 0x7a8a6a];
  let index = 0;
  for (const [u, v] of [[2.35, 0.3], [2.35, 0.65], [2.0, 0.3], [2.35, 1.0]] as Pt[]) {
    s.box(u, v, u + 0.3, v + 0.3, 0, 5, material(crates[index % crates.length]));
    index += 1;
  }
  s.box(2.35, 0.3, 2.65, 0.6, 5, 5, material(crates[2]));
  c.outline(OUTLINE, 120);
  return c;
}

export function constructionSprite(size: number): PixelCanvas {
  const s = new IsoSprite(size, 34);
  const c = s.canvas;
  s.diamond(0.1, 0.1, size - 0.1, size - 0.1, (x, y) => rampDither([0x5a4a38, 0x6e5c46, 0x84705a], scatter(x, y, 6), x, y));
  const n = size;
  const pillars: Pt[] = [[0.3, 0.3], [n - 0.3, 0.3], [n - 0.3, n - 0.3], [0.3, n - 0.3]];
  const height = 12 + size * 4;
  for (const [u, v] of pillars) {
    const [x0, y0] = s.p(u, v, 0);
    c.line(x0, y0, x0, y0 - height, 0xc8a050);
  }
  for (let z = 6; z <= height; z += 6) {
    for (let i = 0; i < 4; i += 1) {
      const [x0, y0] = s.p(pillars[i][0], pillars[i][1], z);
      const [x1, y1] = s.p(pillars[(i + 1) % 4][0], pillars[(i + 1) % 4][1], z);
      if (i === 0) continue;
      c.line(x0, y0, x1, y1, 0x9a7a3a);
    }
  }
  s.box(0.6, n - 0.9, 1.0, n - 0.5, 0, 5, material(0xb9a24a));
  s.box(n - 0.8, 0.8, n - 0.45, 1.15, 0, 4, material(0x8a8478));
  // Crane.
  const [bx, by] = s.p(n - 0.4, 0.4, 0);
  c.line(bx, by, bx, by - height - 12, 0xe8c84a);
  const [jx, jy] = s.p(0.6, 0.6, height + 12);
  c.line(bx, by - height - 12, jx, jy, 0xe8c84a);
  c.line(jx + 4, jy, jx + 4, jy + 10, 0x5a5a5a);
  c.outline(OUTLINE, 110);
  return c;
}

export function buildingSprite(type: BuildingId, level = 1): PixelCanvas {
  switch (type) {
    case 'habitat':
      return habitat(level);
    case 'farm':
      return farm();
    case 'waterRig':
      return waterRig();
    case 'mine':
      return mine();
    case 'smelter':
      return smelter();
    case 'provisioner':
      return provisioner();
    case 'atelier':
      return atelier();
    case 'spaceport':
      return spaceport();
    default:
      return constructionSprite(2);
  }
}

export function moduleSprite(module: ModuleId): PixelCanvas {
  const c = new PixelCanvas(12, 18);
  if (module === 'precision') {
    c.rect(5, 6, 2, 11, 0x8a9098);
    c.ellipse(6, 5, 5, 3, (_x, _y, nx) => (nx < 0 ? 0xe8e4d8 : 0xb8b4a8));
    c.px(6, 1, 0xffd36a);
    c.px(6, 2, 0xffd36a);
    c.rect(3, 15, 6, 2, 0x5a5e64);
  } else {
    for (let y = 5; y < 17; y += 1) {
      for (let x = 2; x < 10; x += 1) {
        const nx = (x - 5.5) / 4;
        c.px(x, y, rampDither([0x2a6a3a, 0x3f9a50, 0x6ac878], 0.6 - nx * 0.5, x, y));
      }
    }
    c.ellipse(6, 5, 4, 2, 0x8ae0a0);
    c.hline(2, 9, 9, 0xe8e4d8);
    c.hline(2, 9, 13, 0xe8e4d8);
  }
  c.outline(OUTLINE, 170);
  return c;
}

/* ------------------------------------------------------------------ */
/* Natural decor                                                       */
/* ------------------------------------------------------------------ */

export function treeSprites(planet: PlanetId): PixelCanvas[] {
  const sprites: PixelCanvas[] = [];
  if (planet === 'aster') {
    for (let variant = 0; variant < 3; variant += 1) {
      const c = new PixelCanvas(12, 22);
      const greens = [0x173a1c, 0x214f26, 0x2f6a31, 0x4a8a3e];
      c.rect(5, 17, 2, 4, 0x4a3020);
      const tiers = 3 + (variant % 2);
      for (let t = 0; t < tiers; t += 1) {
        const top = 2 + t * 4 - variant;
        const half = 2 + t * 1.3;
        c.poly([[6, top], [6 + half + 0.5, top + 7], [6 - half - 0.5, top + 7]], (x, y) => rampDither(greens, 0.75 - (x - 6) / 8 - (y - top) / 20, x, y));
      }
      c.outline(0x0c1a0e, 200);
      sprites.push(c);
    }
    for (let variant = 0; variant < 2; variant += 1) {
      const c = new PixelCanvas(14, 18);
      c.rect(6, 12, 2, 5, 0x4a3020);
      c.ellipse(7, 8 - variant, 6, 5.5, (x, y, nx, ny) => rampDither([0x1e4a22, 0x2f6430, 0x4a8040, 0x6fa04c], 0.6 - nx * 0.35 - ny * 0.35 + scatter(x, y, variant) * 0.25, x, y));
      c.outline(0x0c1a0e, 200);
      sprites.push(c);
    }
  } else {
    for (let variant = 0; variant < 3; variant += 1) {
      const c = new PixelCanvas(10, 20);
      const h = 12 + variant * 3;
      for (let y = 19 - h; y < 19; y += 1) {
        for (let x = 3; x < 7; x += 1) c.px(x, y, rampDither([0x2a5a58, 0x3a8078, 0x6ac0b0], 0.7 - (x - 3) / 4, x, y));
      }
      c.rect(1, 19 - h + 4, 2, 4, 0x3a8078);
      c.rect(7, 19 - h + 7, 2, 3, 0x2a5a58);
      c.px(4, 19 - h - 1, 0xff9a7a);
      c.outline(0x1a0e0c, 200);
      sprites.push(c);
    }
    for (let variant = 0; variant < 2; variant += 1) {
      const c = new PixelCanvas(12, 10);
      c.ellipse(6, 6, 5, 3.5, (x, y, nx, ny) => rampDither([0x5a2a20, 0x8a4430, 0xb86a44], 0.6 - nx * 0.4 - ny * 0.4 + scatter(x, y, variant + 4) * 0.3, x, y));
      c.outline(0x1a0e0c, 200);
      sprites.push(c);
    }
  }
  return sprites;
}

export function peakSprites(planet: PlanetId): PixelCanvas[] {
  const palette = TERRAIN_PALETTES[planet];
  const sprites: PixelCanvas[] = [];
  for (let variant = 0; variant < 4; variant += 1) {
    const height = 18 + variant * 6;
    const c = new PixelCanvas(36, 18 + height);
    const baseY = c.height - 9;
    const random = rng(variant * 97 + (planet === 'aster' ? 1 : 2));
    if (planet === 'aster') {
      const peakX = 18 + Math.round((random() - 0.5) * 8);
      const peakY = baseY - height;
      const left: Pt = [1, baseY];
      const front: Pt = [18, baseY + 8];
      const right: Pt = [35, baseY];
      c.poly([left, [peakX, peakY], front], (x, y) => rampDither(palette.mountain, 0.62 + scatter(x, y, variant) * 0.25 - (y - peakY) / (height * 4), x, y));
      c.poly([front, [peakX, peakY], right], (x, y) => rampDither(palette.mountain, 0.22 + scatter(x, y, variant + 9) * 0.2, x, y));
      const snow = Math.round(height * 0.32);
      c.poly([[peakX, peakY], [peakX - snow * 0.7, peakY + snow], [peakX + 1, peakY + snow * 0.75], [peakX + snow * 0.65, peakY + snow * 0.95]], (x, y) => rampDither(palette.peak, x < peakX ? 0.9 : 0.35, x, y));
    } else {
      // Layered mesa.
      const top = baseY - height;
      const pts: Pt[] = [[3, baseY], [6, top + 4], [18, top - 2], [30, top + 4], [33, baseY], [18, baseY + 8]];
      c.poly(pts, (x, y) => {
        const band = Math.floor((y - top) / 4) % 2;
        const lit = x < 18 ? 0.62 : 0.3;
        return rampDither(palette.mountain, lit + band * 0.12 + scatter(x, y, variant) * 0.15, x, y);
      });
      c.poly([[6, top + 4], [18, top - 2], [30, top + 4], [18, top + 9]], (x, y) => rampDither(palette.peak, 0.4 + scatter(x, y, 3) * 0.3, x, y));
    }
    c.outline(0x120c0a, 150);
    sprites.push(c);
  }
  return sprites;
}

export function rockSprite(planet: PlanetId, variant: number): PixelCanvas {
  const palette = TERRAIN_PALETTES[planet];
  const c = new PixelCanvas(12, 9);
  c.ellipse(6, 5, 5 - (variant % 2), 3.5, (x, y, nx, ny) => rampDither(palette.rock, 0.65 - nx * 0.4 - ny * 0.3, x, y));
  c.outline(0x120c0a, 180);
  return c;
}

export function oreMarker(planet: PlanetId): PixelCanvas {
  const palette = TERRAIN_PALETTES[planet];
  const c = new PixelCanvas(16, 14);
  const crystals: [number, number, number][] = [[5, 12, 7], [9, 13, 10], [12, 12, 6], [7, 13, 5]];
  for (const [x, base, h] of crystals) {
    c.poly([[x - 2, base], [x, base - h], [x + 2, base]], (px) => (px < x ? shade(palette.ore, 0.3) : shade(palette.ore, -0.25)));
  }
  c.outline(0x1a0e08, 200);
  return c;
}

export function aquiferMarker(planet: PlanetId): PixelCanvas {
  const palette = TERRAIN_PALETTES[planet];
  const c = new PixelCanvas(18, 10);
  // Damp ring of soil, then the spring pool with a bright welling centre.
  c.ellipse(9, 5, 8, 4, (_x, _y, nx, ny) => mix(palette.rock[1], palette.rock[2], 0.5 - ny * 0.4 - nx * 0.2));
  c.ellipse(9, 5, 6, 3, (_x, _y, nx, ny) => mix(0x1d5a7c, palette.aquifer, 0.25 + (1 - Math.hypot(nx, ny)) * 0.7));
  c.px(9, 5, 0xffffff);
  c.px(7, 4, 0xe8ffff);
  c.px(11, 6, 0xbfefff);
  return c;
}

/* ------------------------------------------------------------------ */
/* Ships, stations and space objects                                   */
/* ------------------------------------------------------------------ */

/** Top-down freighter facing +x. */
export function shipSprite(): PixelCanvas {
  const c = new PixelCanvas(26, 16);
  c.poly([[2, 5], [17, 5], [24, 8], [17, 11], [2, 11]], (x, y) => rampDither([0x6a6e72, 0xa8aca8, 0xd8d4c8, 0xf0ece0], 0.8 - (y - 5) / 8, x, y));
  for (const [x, color] of [[5, 0xc0763a], [9, 0x3f8ea0], [13, 0xb9a24a]] as [number, number][]) {
    c.rect(x, 3, 3, 2, color);
    c.rect(x, 11, 3, 2, shade(color, -0.25));
  }
  c.rect(18, 7, 3, 2, 0x6ad8f0);
  c.rect(0, 6, 2, 4, 0x3a3e44);
  c.outline(0x101418, 220);
  return c;
}

/** Isometric freighter used when landed on the surface. */
export function landerSprite(): PixelCanvas {
  const s = new IsoSprite(2, 24);
  s.box(0.35, 0.55, 1.75, 1.35, 4, 7, material(0xd8d4c8, 0xf4f0e4));
  s.box(1.75, 0.7, 1.95, 1.2, 5, 5, material(0x6ad8f0));
  s.box(0.5, 0.25, 1.4, 0.55, 5, 3, material(0x8a8e92));
  s.box(0.5, 1.35, 1.4, 1.65, 5, 3, material(0x8a8e92));
  for (const [u, color] of [[0.55, 0xc0763a], [0.95, 0x3f8ea0], [1.35, 0xb9a24a]] as [number, number][]) {
    s.box(u, 0.65, u + 0.3, 1.25, 11, 3, material(color));
  }
  s.box(0.15, 0.75, 0.35, 1.15, 5, 5, material(0x3a3e44));
  for (const [u, v] of [[0.6, 0.6], [1.5, 0.6], [0.6, 1.3], [1.5, 1.3]] as Pt[]) {
    const [x, y] = s.p(u, v, 0);
    s.canvas.line(x, y, x, y - 4, 0x5a5e64);
  }
  s.canvas.outline(0x101418, 200);
  return s.canvas;
}

export function stationFrames(count: number): PixelCanvas[] {
  const frames: PixelCanvas[] = [];
  for (let frame = 0; frame < count; frame += 1) {
    const c = new PixelCanvas(44, 44);
    const angle = (frame / count) * Math.PI * 2;
    const cx = 22;
    const cy = 22;
    for (let y = 0; y < 44; y += 1) {
      for (let x = 0; x < 44; x += 1) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        const r = Math.hypot(dx, dy);
        if (r >= 15 && r <= 19.5) {
          const lightValue = 0.55 - (dx + dy) / 60 + (r < 17 ? -0.15 : 0.1);
          let color = rampDither([0x4a4e54, 0x7a7e84, 0xb0b0a8, 0xdcd8cc], lightValue, x, y);
          const segment = Math.floor(((Math.atan2(dy, dx) - angle + Math.PI * 4) % (Math.PI * 2)) / (Math.PI / 6));
          if (r > 16.5 && r < 18 && segment % 3 === 0) color = 0xffd36a;
          c.px(x, y, color);
        }
      }
    }
    for (let spoke = 0; spoke < 3; spoke += 1) {
      const a = angle + (spoke * Math.PI * 2) / 3;
      c.line(cx + Math.cos(a) * 5, cy + Math.sin(a) * 5, cx + Math.cos(a) * 15, cy + Math.sin(a) * 15, 0x9a9ea2);
    }
    c.ellipse(cx, cy, 6, 6, (x, y, nx, ny) => rampDither([0x5a5e64, 0x9a9ea2, 0xd8d4c8], 0.6 - nx * 0.4 - ny * 0.4, x, y));
    c.rect(cx - 1, cy - 1, 2, 2, frame % 4 < 2 ? 0x6affd8 : 0x2a8a78);
    c.outline(0x0a0c10, 200);
    frames.push(c);
  }
  return frames;
}

/** Orbital cargo dock that marks a planet's space harbor. */
export function harborDockSprite(): PixelCanvas {
  const c = new PixelCanvas(24, 16);
  // Solar wings.
  for (const x0 of [1, 16]) {
    c.rect(x0, 5, 7, 6, 0x24486a);
    for (let x = x0; x < x0 + 7; x += 2) c.rect(x, 5, 1, 6, 0x3a6a9a);
    c.hline(x0, x0 + 6, 5, 0x6a9ac8);
  }
  c.rect(8, 7, 8, 2, 0x8a8e92);
  // Hub with docking clamps.
  c.ellipse(12, 8, 4.5, 4.5, (_x, _y, nx, ny) => rampDither([0x5a5e64, 0x9a9ea2, 0xd8d4c8], 0.6 - nx * 0.4 - ny * 0.4, _x, _y));
  c.rect(11, 1, 2, 3, 0xb0b0a8);
  c.rect(11, 12, 2, 3, 0xb0b0a8);
  c.px(12, 0, 0x6affd8);
  c.px(12, 15, 0xff6a4a);
  c.rect(11, 7, 2, 2, 0xffd36a);
  c.outline(0x0a0c10, 200);
  return c;
}

/** Small isometric settlement tile: "go to the planet surface". */
function surfaceIcon(): PixelCanvas {
  const c = new PixelCanvas(16, 16);
  c.poly([[8, 6], [16, 10], [8, 14], [0, 10]], (x, y) => rampDither([0x2b5427, 0x4a7d35, 0x7daa50], 0.6 - (y - 6) / 12 + (scatter(x, y, 2) - 0.5) * 0.4, x, y));
  c.poly([[5, 9], [8, 10.5], [8, 6], [5, 4.5]], 0xd4cdb8);
  c.poly([[8, 10.5], [11, 9], [11, 4.5], [8, 6]], 0x9a9484);
  c.poly([[5, 4.5], [8, 3], [11, 4.5], [8, 6]], TEAL);
  c.px(6, 7, WARM_LIGHT);
  c.px(9, 7, WARM_LIGHT);
  c.rect(12, 2, 1, 8, 0xc0bfb2);
  c.px(12, 1, 0xff4a3a);
  c.outline(0x101010, 200);
  return c;
}

export function sunSprite(): PixelCanvas {
  const size = 120;
  const c = new PixelCanvas(size, size);
  const ramp = [0x6a2a10, 0xb8501a, 0xe88a2a, 0xffc35a, 0xffeaa0, 0xffffff];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const r = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2);
      if (r > 1) continue;
      if (r < 0.34) {
        c.px(x, y, rampDither(ramp, 1.05 - r * 1.1, x, y));
      } else {
        const glow = Math.pow(1 - (r - 0.34) / 0.66, 2.2);
        if (glow > 0.02) c.px(x, y, rampDither(ramp, 0.25 + glow * 0.5, x, y), Math.round(glow * 255));
      }
    }
  }
  return c;
}

/* ------------------------------------------------------------------ */
/* Icons (16 × 16)                                                     */
/* ------------------------------------------------------------------ */

export function goodIcon(good: GoodId): PixelCanvas {
  const c = new PixelCanvas(16, 16);
  switch (good) {
    case 'ore':
      c.ellipse(6, 10, 5, 4, (x, y, nx, ny) => rampDither([0x4a3a34, 0x6e5a50, 0x9a8476], 0.6 - nx * 0.4 - ny * 0.3, x, y));
      c.ellipse(11, 9, 4, 4, (x, y, nx, ny) => rampDither([0x5a3424, 0x8a4f2e, 0xc0703a], 0.6 - nx * 0.4 - ny * 0.3, x, y));
      c.px(5, 9, 0xff9a4a);
      c.px(11, 7, 0xffc080);
      c.px(7, 11, 0xd9823b);
      break;
    case 'grain':
      for (const x of [5, 8, 11]) {
        c.line(x, 14, x + (x - 8) * 0.3, 6, 0x8a7a2a);
        for (let y = 3; y < 9; y += 2) {
          c.px(x - 1 + (x - 8) * 0.3, y, 0xf0d060);
          c.px(x + 1 + (x - 8) * 0.3, y + 1, 0xd8b040);
        }
      }
      c.rect(5, 11, 7, 1, 0xa05a2a);
      break;
    case 'water':
      c.poly([[8, 1], [13, 9], [3, 9]], 0x3d9ad0);
      c.ellipse(8, 10, 5, 4.5, (x, y, nx, ny) => rampDither([0x1d5a8c, 0x3d8ad0, 0x7cc8f0], 0.6 - nx * 0.4 - ny * 0.3, x, y));
      c.rect(6, 6, 1, 3, 0xd8f4ff);
      break;
    case 'alloy':
      for (const [x, y, w] of [[2, 10, 12], [4, 6, 9]] as [number, number, number][]) {
        c.poly([[x, y + 4], [x + 2, y], [x + w, y], [x + w - 2, y + 4]], (px, py) => rampDither([0x4a5a6a, 0x7a8ea0, 0xb8c8d8, 0xe8f0f8], 0.9 - (py - y) / 5, px, py));
      }
      break;
    case 'rations':
      c.rect(4, 3, 8, 11, 0x6a7a3a);
      c.rect(4, 3, 3, 11, 0x8a9a4a);
      c.rect(4, 6, 8, 4, 0xe8dcb0);
      c.rect(6, 7, 4, 2, 0xc0502a);
      c.rect(4, 2, 8, 1, 0xb0b0a8);
      c.rect(4, 14, 8, 1, 0x8a8a84);
      break;
    case 'comforts':
      c.poly([[8, 1], [14, 6], [8, 15], [2, 6]], (x, y) => rampDither([0x6a1a6a, 0xb03ab0, 0xe87ae0, 0xffd0ff], 0.85 - (x - 2) / 14 - (y - 1) / 30, x, y));
      c.line(2, 6, 14, 6, 0xffe08a);
      c.px(6, 4, 0xffffff);
      break;
    case 'colonyKit':
      c.rect(2, 5, 12, 9, 0x8a6a3a);
      c.rect(2, 5, 12, 2, 0xb08a4a);
      c.rect(2, 9, 12, 2, TEAL);
      c.rect(7, 5, 2, 9, 0x5a4424);
      c.rect(6, 3, 4, 2, 0xd8d4c8);
      break;
    default:
      break;
  }
  c.outline(0x101010, 220);
  return c;
}

export type UiIcon =
  | 'credits'
  | 'population'
  | 'balance'
  | 'ship'
  | 'planet'
  | 'log'
  | 'needs'
  | 'economy'
  | 'demolish'
  | 'warning'
  | 'harbor'
  | 'surface'
  | 'station'
  | 'trade';

export function uiIcon(icon: UiIcon): PixelCanvas {
  const c = new PixelCanvas(16, 16);
  switch (icon) {
    case 'credits':
      c.ellipse(8, 8, 6.5, 6.5, (x, y, nx, ny) => rampDither([0x8a5a1a, 0xc8902a, 0xf0c050, 0xfff0a0], 0.65 - nx * 0.3 - ny * 0.3, x, y));
      c.rect(6, 5, 4, 1, 0x7a4a10);
      c.rect(5, 6, 1, 4, 0x7a4a10);
      c.rect(6, 10, 4, 1, 0x7a4a10);
      break;
    case 'population':
      c.ellipse(8, 5, 3, 3, 0xe8c8a0);
      c.poly([[3, 15], [4, 10], [8, 8], [12, 10], [13, 15]], (x) => (x < 8 ? 0x5ab0c8 : 0x3a8aa0));
      break;
    case 'balance':
      c.poly([[8, 1], [14, 7], [10, 7], [10, 10], [6, 10], [6, 7], [2, 7]], 0x6ad86a);
      c.poly([[8, 15], [2, 10.5], [5, 10.5], [5, 10], [11, 10], [11, 10.5], [14, 10.5]], 0xe86a4a);
      break;
    case 'ship':
      c.blit(shipSprite(), -5, 0);
      break;
    case 'planet':
      c.ellipse(8, 8, 6, 6, (x, y, nx, ny) => rampDither([0x123a5c, 0x2a6a90, 0x5a8640, 0x8aa45a], 0.6 - nx * 0.4 - ny * 0.3 + (scatter(x, y, 1) > 0.6 ? 0.3 : 0), x, y));
      c.line(0, 11, 16, 5, 0xd8c890);
      break;
    case 'log':
      c.rect(3, 2, 10, 12, 0xe8dcb0);
      c.rect(3, 2, 10, 2, 0xc0a870);
      for (const y of [6, 8, 10]) c.rect(5, y, 6, 1, 0x6a5a3a);
      break;
    case 'needs':
      c.ellipse(5.5, 6, 3.5, 3.5, 0xe0484a);
      c.ellipse(10.5, 6, 3.5, 3.5, 0xe0484a);
      c.poly([[2, 7], [14, 7], [8, 14]], 0xe0484a);
      c.px(4, 5, 0xffb0a0);
      break;
    case 'economy':
      for (const [x, h, color] of [[2, 5, 0x5ab0c8], [6, 9, 0x6ad86a], [10, 12, 0xf0c050]] as [number, number, number][]) {
        c.rect(x, 15 - h, 3, h, color);
      }
      break;
    case 'demolish':
      c.line(3, 13, 11, 5, 0x8a6a3a);
      c.line(4, 13, 12, 5, 0x6a4a2a);
      c.rect(9, 2, 6, 4, 0xa0a4a8);
      c.line(2, 2, 14, 14, 0xe84a3a);
      break;
    case 'warning':
      c.poly([[8, 1], [15, 14], [1, 14]], 0xf0c040);
      c.rect(7, 5, 2, 5, 0x2a1a0a);
      c.rect(7, 11, 2, 2, 0x2a1a0a);
      break;
    case 'harbor':
      c.blit(harborDockSprite(), -4, 0);
      break;
    case 'surface':
      c.blit(surfaceIcon(), 0, 0);
      break;
    case 'station':
      c.ellipse(8, 8, 7, 7, 0x9a9ea2);
      c.ellipse(8, 8, 4.5, 4.5, 0x000000);
      c.clear(8, 8);
      for (let y = 0; y < 16; y += 1) {
        for (let x = 0; x < 16; x += 1) {
          const p = c.get(x, y);
          if (p && p.color === 0) c.clear(x, y);
        }
      }
      c.rect(7, 7, 2, 2, 0xffd36a);
      break;
    case 'trade':
      c.poly([[2, 5], [10, 5], [10, 2], [14, 6], [10, 10], [10, 7], [2, 7]], 0xf0c050);
      c.poly([[14, 11], [6, 11], [6, 14], [2, 10], [6, 6], [6, 9], [14, 9]], 0x5ab0c8);
      break;
    default:
      break;
  }
  c.outline(0x101010, 200);
  return c;
}

/** Simple player emblem for the HUD portrait slot. */
export function emblemSprite(): PixelCanvas {
  const c = new PixelCanvas(32, 32);
  c.ellipse(16, 16, 15, 15, (x, y, nx, ny) => rampDither([0x0e1a28, 0x18304a, 0x24486a], 0.5 - nx * 0.3 - ny * 0.3, x, y));
  c.ellipse(16, 16, 9, 9, (x, y, nx, ny) => rampDither([0x2c4f26, 0x3e6a31, 0x5a8640, 0x1a5078, 0x2a6a90], 0.5 - nx * 0.3 - ny * 0.3 + (scatter(x >> 1, y >> 1, 3) > 0.55 ? 0.35 : -0.1), x, y));
  for (let i = 0; i < 40; i += 1) {
    const a = (i / 40) * Math.PI * 2;
    c.px(16 + Math.cos(a) * 12.5, 16 + Math.sin(a) * 6, 0xe8c070);
  }
  c.poly([[16, 2], [18, 6], [14, 6]], 0xe8c070);
  c.outline(0x0a0806, 255);
  return c;
}
