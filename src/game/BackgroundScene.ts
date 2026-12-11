import Phaser from 'phaser';
import type { GameContext } from './GameContext';

/**
 * Screen-space starfield and nebula behind everything. It parallaxes slowly
 * with the shared camera, so it reads as distant space both on the system map
 * and around a planet's limb when zoomed into its surface.
 */
export class BackgroundScene extends Phaser.Scene {
  private nebula!: Phaser.GameObjects.Image;

  constructor(private readonly context: GameContext) {
    super({ key: 'background', active: true });
  }

  create(): void {
    this.context.art.register(this.textures);
    this.nebula = this.add.image(0, 0, 'nebula');
  }

  update(): void {
    const { width, height } = this.scale;
    const view = this.context.view;
    // Integer upscale keeps the pixel stars crisp on large screens.
    const scale = Math.max(1, Math.ceil(Math.max(width / 1400, height / 850)));
    const parallax = 0.12 * scale;
    this.nebula
      .setScale(scale)
      .setPosition(Math.round(width / 2 - view.center.x * parallax), Math.round(height / 2 - view.center.y * parallax));
  }
}
