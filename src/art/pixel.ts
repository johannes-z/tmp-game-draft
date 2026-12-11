/*
 * Minimal pixel-exact raster canvas. Everything in the game's art is drawn
 * procedurally through this class so edges stay crisp (no anti-aliasing),
 * which matches the retro isometric look.
 */

export type Color = number; // 0xRRGGBB

export const BAYER4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
].map((row) => row.map((value) => (value + 0.5) / 16));

export function bayer(x: number, y: number): number {
  return BAYER4[y & 3][x & 3];
}

export function mix(a: Color, b: Color, t: number): Color {
  const k = Math.max(0, Math.min(1, t));
  const r = ((a >> 16) & 255) + ((((b >> 16) & 255) - ((a >> 16) & 255)) * k);
  const g = ((a >> 8) & 255) + ((((b >> 8) & 255) - ((a >> 8) & 255)) * k);
  const bl = (a & 255) + (((b & 255) - (a & 255)) * k);
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
}

export function shade(color: Color, amount: number): Color {
  return amount >= 0 ? mix(color, 0xffffff, amount) : mix(color, 0x000000, -amount);
}

export function hex(color: Color): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

/** Pick from a ramp (dark → light) using ordered dithering. */
export function rampDither(ramp: Color[], value: number, x: number, y: number): Color {
  const scaled = Math.max(0, Math.min(0.9999, value)) * (ramp.length - 1);
  const index = Math.floor(scaled);
  const fraction = scaled - index;
  return ramp[Math.min(ramp.length - 1, index + (fraction > bayer(x, y) ? 1 : 0))];
}

export type Pt = [number, number];

export class PixelCanvas {
  readonly data: Uint32Array;

  constructor(readonly width: number, readonly height: number) {
    this.data = new Uint32Array(width * height);
  }

  private pack(color: Color, alpha = 255): number {
    return ((alpha & 255) << 24) | ((color & 255) << 16) | (color & 0xff00) | ((color >> 16) & 255);
  }

  inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  px(x: number, y: number, color: Color, alpha = 255): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (!this.inside(ix, iy)) return;
    if (alpha >= 255) {
      this.data[iy * this.width + ix] = this.pack(color);
      return;
    }
    const existing = this.data[iy * this.width + ix];
    const existingAlpha = existing >>> 24;
    if (existingAlpha === 0) {
      this.data[iy * this.width + ix] = this.pack(color, alpha);
      return;
    }
    const base = ((existing & 255) << 16) | (existing & 0xff00) | ((existing >> 16) & 255);
    const blended = mix(base, color, alpha / 255);
    this.data[iy * this.width + ix] = this.pack(blended, Math.max(existingAlpha, alpha));
  }

  get(x: number, y: number): { color: Color; alpha: number } | null {
    if (!this.inside(x, y)) return null;
    const value = this.data[y * this.width + x];
    const alpha = value >>> 24;
    if (alpha === 0) return null;
    return { color: ((value & 255) << 16) | (value & 0xff00) | ((value >> 16) & 255), alpha };
  }

  opaque(x: number, y: number): boolean {
    return this.inside(x, y) && (this.data[y * this.width + x] >>> 24) > 0;
  }

  clear(x: number, y: number): void {
    if (this.inside(x, y)) this.data[y * this.width + x] = 0;
  }

  rect(x: number, y: number, w: number, h: number, color: Color, alpha = 255): void {
    for (let yy = Math.floor(y); yy < Math.floor(y + h); yy += 1) {
      for (let xx = Math.floor(x); xx < Math.floor(x + w); xx += 1) this.px(xx, yy, color, alpha);
    }
  }

  hline(x0: number, x1: number, y: number, color: Color | ((x: number, y: number) => Color), alpha = 255): void {
    const a = Math.ceil(Math.min(x0, x1));
    const b = Math.floor(Math.max(x0, x1));
    for (let x = a; x <= b; x += 1) this.px(x, y, typeof color === 'function' ? color(x, y) : color, alpha);
  }

  line(x0: number, y0: number, x1: number, y1: number, color: Color, alpha = 255): void {
    let ax = Math.round(x0);
    let ay = Math.round(y0);
    const bx = Math.round(x1);
    const by = Math.round(y1);
    const dx = Math.abs(bx - ax);
    const dy = -Math.abs(by - ay);
    const sx = ax < bx ? 1 : -1;
    const sy = ay < by ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.px(ax, ay, color, alpha);
      if (ax === bx && ay === by) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        ax += sx;
      }
      if (e2 <= dx) {
        err += dx;
        ay += sy;
      }
    }
  }

  /** Scanline polygon fill sampling pixel centres. */
  poly(points: Pt[], color: Color | ((x: number, y: number) => Color), alpha = 255): void {
    const minY = Math.floor(Math.min(...points.map((p) => p[1])));
    const maxY = Math.ceil(Math.max(...points.map((p) => p[1])));
    for (let y = minY; y <= maxY; y += 1) {
      const cy = y + 0.5;
      const xs: number[] = [];
      for (let i = 0; i < points.length; i += 1) {
        const [x0, y0] = points[i];
        const [x1, y1] = points[(i + 1) % points.length];
        if ((y0 <= cy && y1 > cy) || (y1 <= cy && y0 > cy)) {
          xs.push(x0 + ((cy - y0) / (y1 - y0)) * (x1 - x0));
        }
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        for (let x = Math.round(xs[i]); x < Math.round(xs[i + 1]); x += 1) {
          this.px(x, y, typeof color === 'function' ? color(x, y) : color, alpha);
        }
      }
    }
  }

  ellipse(cx: number, cy: number, rx: number, ry: number, color: Color | ((x: number, y: number, nx: number, ny: number) => Color), alpha = 255): void {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y += 1) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x += 1) {
        const nx = (x + 0.5 - cx) / rx;
        const ny = (y + 0.5 - cy) / ry;
        if (nx * nx + ny * ny <= 1) {
          this.px(x, y, typeof color === 'function' ? color(x, y, nx, ny) : color, alpha);
        }
      }
    }
  }

  /** Add a 1px outline around opaque pixels (classic sprite readability). */
  outline(color: Color, alpha = 255): void {
    const marks: number[] = [];
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        if (this.opaque(x, y)) continue;
        if (this.opaque(x - 1, y) || this.opaque(x + 1, y) || this.opaque(x, y - 1) || this.opaque(x, y + 1)) {
          marks.push(x, y);
        }
      }
    }
    for (let i = 0; i < marks.length; i += 2) this.px(marks[i], marks[i + 1], color, alpha);
  }

  /** Copy another canvas onto this one (alpha > 0 pixels only). */
  blit(source: PixelCanvas, ox: number, oy: number): void {
    for (let y = 0; y < source.height; y += 1) {
      for (let x = 0; x < source.width; x += 1) {
        const pixel = source.get(x, y);
        if (pixel) this.px(ox + x, oy + y, pixel.color, pixel.alpha);
      }
    }
  }

  toCanvas(): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = this.width;
    canvas.height = this.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('2D canvas unavailable.');
    const image = context.createImageData(this.width, this.height);
    new Uint32Array(image.data.buffer).set(this.data);
    context.putImageData(image, 0, 0);
    return canvas;
  }
}

/* ------------------------------------------------------------------ */
/* Isometric helpers (2:1 projection, 32×16 px tiles)                  */
/* ------------------------------------------------------------------ */

export const TILE_W = 32;
export const TILE_H = 16;

export interface IsoMaterial {
  top: Color;
  left: Color;
  right: Color;
  edge?: Color;
}

export function material(base: Color, edge?: Color): IsoMaterial {
  return { top: shade(base, 0.18), left: base, right: shade(base, -0.28), edge };
}

/**
 * Sprite drawing frame for a square footprint of `size` tiles. Coordinates
 * (u, v, z) are footprint-local tile units and pixel height.
 */
export class IsoSprite {
  readonly canvas: PixelCanvas;
  readonly groundY: number;
  readonly cx: number;

  constructor(readonly size: number, readonly headroom: number) {
    this.canvas = new PixelCanvas(size * TILE_W, size * TILE_H + headroom);
    this.groundY = headroom;
    this.cx = (size * TILE_W) / 2;
  }

  p(u: number, v: number, z = 0): Pt {
    return [this.cx + (u - v) * (TILE_W / 2), this.groundY + (u + v) * (TILE_H / 2) - z];
  }

  /** Flat diamond on the ground (or at height z). */
  diamond(u0: number, v0: number, u1: number, v1: number, color: Color | ((x: number, y: number) => Color), z = 0): void {
    this.canvas.poly([this.p(u0, v0, z), this.p(u1, v0, z), this.p(u1, v1, z), this.p(u0, v1, z)], color);
  }

  box(u0: number, v0: number, u1: number, v1: number, z0: number, height: number, mat: IsoMaterial): void {
    const z1 = z0 + height;
    const c = this.canvas;
    c.poly([this.p(u0, v1, z0), this.p(u1, v1, z0), this.p(u1, v1, z1), this.p(u0, v1, z1)], mat.left);
    c.poly([this.p(u1, v1, z0), this.p(u1, v0, z0), this.p(u1, v0, z1), this.p(u1, v1, z1)], mat.right);
    c.poly([this.p(u0, v0, z1), this.p(u1, v0, z1), this.p(u1, v1, z1), this.p(u0, v1, z1)], mat.top);
    if (mat.edge !== undefined) {
      const edge = mat.edge;
      const [ax, ay] = this.p(u0, v1, z1);
      const [bx, by] = this.p(u1, v1, z1);
      const [dx, dy] = this.p(u1, v0, z1);
      c.line(ax, ay, bx, by, edge);
      c.line(bx, by, dx, dy, edge);
      const [b0x, b0y] = this.p(u1, v1, z0);
      c.line(bx, by, b0x, b0y, edge);
    }
  }

  /** Points along the front-left face (v = v1) at height z, for windows/details. */
  leftFace(u0: number, u1: number, v1: number, z: number, step: number, draw: (x: number, y: number) => void): void {
    for (let u = u0; u <= u1 + 1e-6; u += step) {
      const [x, y] = this.p(u, v1, z);
      draw(Math.round(x), Math.round(y));
    }
  }

  rightFace(v0: number, v1: number, u1: number, z: number, step: number, draw: (x: number, y: number) => void): void {
    for (let v = v0; v <= v1 + 1e-6; v += step) {
      const [x, y] = this.p(u1, v, z);
      draw(Math.round(x), Math.round(y));
    }
  }

  /** Vertical cylinder standing at footprint point (u, v). */
  cylinder(u: number, v: number, radius: number, z0: number, height: number, base: Color, capColor?: Color): void {
    const [cx, cy] = this.p(u, v, z0);
    const rx = radius;
    const ry = radius / 2;
    const c = this.canvas;
    for (let y = Math.floor(cy - height); y <= Math.ceil(cy); y += 1) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x += 1) {
        const nx = (x + 0.5 - cx) / rx;
        if (Math.abs(nx) > 1) continue;
        const bottomY = cy + Math.sqrt(1 - nx * nx) * ry;
        if (y + 0.5 > bottomY) continue;
        const light = 0.25 - nx * 0.45;
        c.px(x, y, rampDither([shade(base, -0.4), shade(base, -0.15), base, shade(base, 0.25)], 0.5 + light, x, y));
      }
    }
    c.ellipse(cx, cy - height, rx, ry, capColor ?? shade(base, 0.3));
  }

  /** Hemisphere / dome centred at (u, v). */
  dome(u: number, v: number, radius: number, z0: number, height: number, colorFn: (nx: number, ny: number, light: number, x: number, y: number) => Color): void {
    const [cx, cy] = this.p(u, v, z0);
    const c = this.canvas;
    const ry = radius / 2;
    for (let y = Math.floor(cy - height - ry); y <= Math.ceil(cy + ry); y += 1) {
      for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x += 1) {
        const nx = (x + 0.5 - cx) / radius;
        if (Math.abs(nx) > 1) continue;
        const footY = Math.sqrt(1 - nx * nx) * ry;
        const top = cy - Math.sqrt(1 - nx * nx) * (height + ry * 0.2);
        if (y + 0.5 > cy + footY || y + 0.5 < top) continue;
        const ny = (y + 0.5 - top) / Math.max(1, cy + footY - top);
        const light = 0.7 - nx * 0.45 - ny * 0.35;
        c.px(x, y, colorFn(nx, ny, light, x, y));
      }
    }
  }
}
