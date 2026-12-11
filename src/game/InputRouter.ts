import type { GameContext } from './GameContext';

const DRAG_THRESHOLD = 5;
/** Accumulated pixel delta (trackpads) that counts as one zoom step. */
const WHEEL_STEP = 60;
const WHEEL_COOLDOWN_MS = 70;

export interface ClickTargets {
  space: (screenX: number, screenY: number) => void;
  surface: (screenX: number, screenY: number) => void;
}

/**
 * Raw canvas input for the shared camera. Phaser's own input plugin is not
 * used: with two world scenes rendering through one view, a single router
 * decides whether the system map or the planet surface receives a click.
 */
export class InputRouter {
  private press: { x: number; y: number; button: number; lastX: number; lastY: number; dragging: boolean } | null = null;
  private wheelAccumulator = 0;
  private lastWheelStep = 0;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly context: GameContext, private readonly targets: ClickTargets) {
    canvas.addEventListener('pointerdown', (event) => this.onDown(event));
    canvas.addEventListener('pointermove', (event) => this.onMove(event));
    canvas.addEventListener('pointerup', (event) => this.onUp(event));
    canvas.addEventListener('pointercancel', () => {
      this.press = null;
    });
    canvas.addEventListener('pointerleave', () => {
      context.pointer.inside = false;
    });
    canvas.addEventListener('wheel', (event) => this.onWheel(event), { passive: false });
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  }

  private position(event: MouseEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private onDown(event: PointerEvent): void {
    const { x, y } = this.position(event);
    this.press = { x, y, button: event.button, lastX: x, lastY: y, dragging: false };
    this.canvas.setPointerCapture(event.pointerId);
  }

  private onMove(event: PointerEvent): void {
    const { x, y } = this.position(event);
    const pointer = this.context.pointer;
    pointer.x = x;
    pointer.y = y;
    pointer.inside = true;
    const press = this.press;
    if (!press) return;
    if (!press.dragging && Math.hypot(x - press.x, y - press.y) > DRAG_THRESHOLD) press.dragging = true;
    if (press.dragging) {
      this.context.view.panScreen(x - press.lastX, y - press.lastY);
      this.canvas.style.cursor = 'grabbing';
    }
    press.lastX = x;
    press.lastY = y;
  }

  private onUp(event: PointerEvent): void {
    const press = this.press;
    this.press = null;
    if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
    if (!press || press.dragging || this.context.view.travelling) return;
    const { x, y } = this.position(event);
    if (press.button === 0) {
      if (this.context.view.mode === 'surface') this.targets.surface(x, y);
      else this.targets.space(x, y);
    } else if (press.button === 2) {
      // Right click backs out of the current tool, like most builders.
      const ui = this.context.ui;
      if (ui.placing || ui.demolishing) this.context.cancelTools();
      else this.context.ui.selection = null;
      this.context.changed();
    }
  }

  private onWheel(event: WheelEvent): void {
    event.preventDefault();
    const { x, y } = this.position(event);
    const now = performance.now();
    let direction = 0;
    if (event.deltaMode === WheelEvent.DOM_DELTA_LINE || Math.abs(event.deltaY) >= WHEEL_STEP) {
      direction = event.deltaY < 0 ? 1 : -1;
      this.wheelAccumulator = 0;
    } else {
      this.wheelAccumulator += event.deltaY;
      if (Math.abs(this.wheelAccumulator) >= WHEEL_STEP) {
        direction = this.wheelAccumulator < 0 ? 1 : -1;
        this.wheelAccumulator = 0;
      }
    }
    if (direction === 0 || now - this.lastWheelStep < WHEEL_COOLDOWN_MS) return;
    this.lastWheelStep = now;
    this.context.view.wheel(direction as 1 | -1, x, y);
  }
}
