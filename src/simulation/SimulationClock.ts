import { TICK_DURATION_MS } from './content';

export const SIMULATION_SPEEDS = [0, 0.5, 1, 2, 3] as const;
export type SimulationSpeed = (typeof SIMULATION_SPEEDS)[number];

/**
 * Fixed-step clock. Real time accumulates (scaled by speed) and is converted
 * into whole simulation ticks. The leftover fraction is exposed as `alpha`
 * so the renderer can interpolate between the previous and current tick.
 */
export class SimulationClock {
  private accumulatedMs = 0;
  speed: SimulationSpeed = 1;
  /** Speed to restore when unpausing. */
  private lastRunningSpeed: Exclude<SimulationSpeed, 0> = 1;

  constructor(
    readonly tickDurationMs = TICK_DURATION_MS,
    /** Clamp for a single frame, so a backgrounded tab does not fast-forward. */
    readonly maxFrameMs = 250,
  ) {
    if (!Number.isFinite(tickDurationMs) || tickDurationMs <= 0) {
      throw new RangeError('Tick duration must be a positive number.');
    }
  }

  /** Fraction (0..1) of the way from the last completed tick to the next. */
  get alpha(): number {
    return Math.min(1, this.accumulatedMs / this.tickDurationMs);
  }

  get paused(): boolean {
    return this.speed === 0;
  }

  setSpeed(speed: SimulationSpeed): void {
    if (!SIMULATION_SPEEDS.includes(speed)) {
      throw new RangeError('Unsupported simulation speed.');
    }
    if (speed !== 0) this.lastRunningSpeed = speed;
    this.speed = speed;
  }

  togglePause(): void {
    this.setSpeed(this.speed === 0 ? this.lastRunningSpeed : 0);
  }

  advance(elapsedMs: number, onTick: () => void): number {
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0) {
      throw new RangeError('Elapsed time must be a non-negative number.');
    }
    if (this.speed === 0) return 0;

    this.accumulatedMs += Math.min(elapsedMs, this.maxFrameMs) * this.speed;
    let ticks = 0;
    while (this.accumulatedMs >= this.tickDurationMs) {
      this.accumulatedMs -= this.tickDurationMs;
      onTick();
      ticks += 1;
    }
    return ticks;
  }
}
