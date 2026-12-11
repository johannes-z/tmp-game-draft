import { fbm } from '../simulation/terrain';
import type { PlanetId } from '../simulation/types';
import { DISC_CENTER, DISC_RADIUS, limbLighting, limbWarp, planetLight, type Light3 } from './iso';
import { PLANET_LOOKS } from './palette';
import { bayer, mix, type Color } from './pixel';

interface CloudPixel {
  index: number;
  /** Surface-map coordinates (px) under this globe pixel, after limb warp. */
  sx: number;
  sy: number;
  brightness: number;
  limb: number;
  x: number;
  y: number;
}

export interface GlobeMarker {
  /** Surface world px. */
  x: number;
  y: number;
  color: Color;
}

/**
 * The planet as seen from the system map. Its face is the surface bake scaled
 * down, so zooming in lines up with the surface view. A cloud layer drifts
 * over it with interpolated simulation time, and colony buildings show up as
 * bright markers on the face.
 */
export class PlanetGlobe {
  readonly base: HTMLCanvasElement;
  readonly clouds: HTMLCanvasElement;
  readonly size: number;
  private readonly baseContext: CanvasRenderingContext2D;
  private readonly cloudContext: CanvasRenderingContext2D;
  private readonly cloudImage: ImageData;
  private readonly cloudPixels: Uint32Array;
  private readonly pixels: CloudPixel[] = [];
  private readonly scale: number;
  private readonly seed: number;
  private markerKey = '';

  constructor(readonly planetId: PlanetId, private readonly face: HTMLCanvasElement) {
    this.size = face.width;
    this.scale = this.size / (DISC_CENTER.x * 2);
    this.seed = planetId === 'aster' ? 11 : 29;
    this.base = document.createElement('canvas');
    this.clouds = document.createElement('canvas');
    for (const canvas of [this.base, this.clouds]) {
      canvas.width = this.size;
      canvas.height = this.size;
    }
    const baseContext = this.base.getContext('2d');
    const cloudContext = this.clouds.getContext('2d');
    if (!baseContext || !cloudContext) throw new Error('2D canvas unavailable.');
    this.baseContext = baseContext;
    this.cloudContext = cloudContext;
    this.cloudImage = cloudContext.createImageData(this.size, this.size);
    this.cloudPixels = new Uint32Array(this.cloudImage.data.buffer);
    this.baseContext.drawImage(face, 0, 0);

    const light: Light3 = planetLight(planetId);
    const center = this.size / 2;
    for (let y = 0; y < this.size; y += 1) {
      for (let x = 0; x < this.size; x += 1) {
        const dx = (x + 0.5 - center) / this.scale;
        const dy = (y + 0.5 - center) / this.scale;
        const r = Math.hypot(dx, dy);
        if (r > DISC_RADIUS) continue;
        const warp = r > 0 ? limbWarp(r) / r : 1;
        const { brightness, limb } = limbLighting(dx, dy, light);
        this.pixels.push({
          index: y * this.size + x,
          sx: DISC_CENTER.x + dx * warp,
          sy: DISC_CENTER.y + dy * warp,
          brightness,
          limb,
          x,
          y,
        });
      }
    }
  }

  /** Redraw the face with colony markers (only when the set of markers changes). */
  setMarkers(markers: GlobeMarker[]): boolean {
    const key = markers.map((marker) => `${marker.x},${marker.y},${marker.color}`).join('|');
    if (key === this.markerKey) return false;
    this.markerKey = key;
    const context = this.baseContext;
    context.clearRect(0, 0, this.size, this.size);
    context.drawImage(this.face, 0, 0);
    for (const marker of markers) {
      context.fillStyle = `#${marker.color.toString(16).padStart(6, '0')}`;
      context.fillRect(Math.round(marker.x * this.scale) - 1, Math.round(marker.y * this.scale) - 1, 2, 2);
    }
    return true;
  }

  /** Render the drifting cloud layer for a given (interpolated) simulation time in ticks. */
  renderClouds(time: number): void {
    const look = PLANET_LOOKS[this.planetId];
    this.cloudPixels.fill(0);
    const driftX = time * 0.35;
    const driftY = time * 0.06;
    for (const pixel of this.pixels) {
      const nx = (pixel.sx + driftX) * 0.003;
      const ny = (pixel.sy * 2 + driftY) * 0.003;
      const density = fbm(nx, ny, this.seed + 7, 3);
      const cover = look.cloudCover - (bayer(pixel.x, pixel.y) - 0.5) * 0.06;
      if (density < cover) continue;
      const thickness = Math.min(1, (density - cover) * 9 + 0.35);
      const lit = pixel.brightness;
      let color = mix(0x1a2030, look.cloud, Math.min(1, lit * 1.05));
      color = mix(color, look.atmosphere, pixel.limb * 0.4);
      const alpha = Math.round(thickness * (0.55 + 0.4 * lit) * 255);
      this.cloudPixels[pixel.index] = ((alpha & 255) << 24) | ((color & 255) << 16) | (color & 0xff00) | ((color >> 16) & 255);
    }
    this.cloudContext.putImageData(this.cloudImage, 0, 0);
  }
}
