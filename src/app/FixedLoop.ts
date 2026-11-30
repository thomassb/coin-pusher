export type StepCallback = (fixedDeltaSeconds: number) => void;

/**
 * Drives a fixed-step simulation from variable frame deltas.
 * Caps catch-up work so a slow frame can never spiral into a death loop.
 */
export class FixedLoop {
  readonly step: number;
  private readonly maxSubSteps: number;
  private readonly maxFrameDelta: number;
  private accumulator = 0;

  constructor(step: number, maxSubSteps = 3, maxFrameDelta = 0.1) {
    if (!Number.isFinite(step) || step <= 0) {
      throw new RangeError(`FixedLoop step must be a positive number, got ${step}`);
    }
    this.step = step;
    this.maxSubSteps = Math.max(1, Math.floor(maxSubSteps));
    this.maxFrameDelta = maxFrameDelta;
  }

  /** Advances the accumulator and invokes `onStep` once per fixed step. */
  advance(frameDeltaSeconds: number, onStep: StepCallback): number {
    const delta = Number.isFinite(frameDeltaSeconds)
      ? Math.min(Math.max(frameDeltaSeconds, 0), this.maxFrameDelta)
      : 0;

    this.accumulator += delta;

    let steps = 0;
    while (this.accumulator >= this.step && steps < this.maxSubSteps) {
      onStep(this.step);
      this.accumulator -= this.step;
      steps += 1;
    }

    if (this.accumulator >= this.step) {
      // Catch-up cap reached: drop the backlog rather than simulating it later.
      this.accumulator %= this.step;
    }

    return steps;
  }

  /** Interpolation factor in [0, 1) between the last two simulation states. */
  get alpha(): number {
    return this.accumulator / this.step;
  }

  reset(): void {
    this.accumulator = 0;
  }
}
