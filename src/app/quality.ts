import { machineConfig } from '../config/machineConfig';

export interface QualityProfile {
  readonly name: 'desktop' | 'mobile';
  readonly maxPixelRatio: number;
  readonly antialias: boolean;
  readonly shadowMapSize: number;
}

/** Picks the render budget for the device class behind the pointer. */
export function qualityProfile(coarsePointer: boolean): QualityProfile {
  const preset = coarsePointer
    ? machineConfig.quality.mobile
    : machineConfig.quality.desktop;
  return { name: coarsePointer ? 'mobile' : 'desktop', ...preset };
}

/** Device pixel ratio clamped to the profile, then scaled by the quality level. */
export function pixelRatioFor(
  profile: QualityProfile,
  level: number,
  devicePixelRatio: number,
): number {
  const factors = machineConfig.quality.degradationFactors;
  const factor = factors[Math.min(Math.max(level, 0), factors.length - 1)];
  const dpr = Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1;
  return Math.max(0.5, Math.min(dpr, profile.maxPixelRatio) * factor);
}

/**
 * Downgrades render quality when the frame rate stays low, so a mid-range
 * phone still reaches the 30 fps target. Degradation is one-way: recovering
 * would oscillate between levels and make the picture pulse.
 */
export class QualityGovernor {
  private level = 0;
  private lowMs = 0;
  private readonly maxLevel: number;

  constructor(maxLevel: number = machineConfig.quality.degradationFactors.length - 1) {
    this.maxLevel = maxLevel;
  }

  get current(): number {
    return this.level;
  }

  /** Samples one frame; returns the quality level to render at. */
  sample(fps: number, frameMs: number): number {
    if (this.level >= this.maxLevel) return this.level;
    if (fps < machineConfig.quality.lowFps) {
      this.lowMs += frameMs;
      if (this.lowMs >= machineConfig.quality.degradeAfterSec * 1000) {
        this.lowMs = 0;
        this.level += 1;
      }
    } else {
      // A short hitch should not eat into the low-fps budget.
      this.lowMs = Math.max(0, this.lowMs - frameMs);
    }
    return this.level;
  }

  /** Drops the accumulated low-fps budget, e.g. after a hidden tab resumes. */
  resetBudget(): void {
    this.lowMs = 0;
  }
}
