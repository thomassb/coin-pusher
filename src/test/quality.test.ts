import { describe, expect, it } from 'vitest';
import { QualityGovernor, pixelRatioFor, qualityProfile } from '../app/quality';
import { machineConfig } from '../config/machineConfig';

function feed(governor: QualityGovernor, fps: number, seconds: number): void {
  const frameMs = 1000 / fps;
  const frames = Math.ceil((seconds * 1000) / frameMs);
  for (let i = 0; i < frames; i += 1) governor.sample(fps, frameMs);
}

describe('render quality', () => {
  it('caps the pixel ratio at the profile and scales it with the level', () => {
    const mobile = qualityProfile(true);
    const desktop = qualityProfile(false);

    expect(pixelRatioFor(mobile, 0, 3)).toBeCloseTo(
      machineConfig.quality.mobile.maxPixelRatio,
      10,
    );
    expect(pixelRatioFor(desktop, 0, 1)).toBe(1);
    expect(pixelRatioFor(mobile, 1, 3)).toBeLessThan(pixelRatioFor(mobile, 0, 3));
    expect(pixelRatioFor(mobile, 99, 3)).toBeGreaterThan(0);
  });

  it('degrades one level after sustained low fps and then stops', () => {
    const governor = new QualityGovernor(2);

    feed(governor, 30, machineConfig.quality.degradeAfterSec / 2);
    expect(governor.current).toBe(0);

    feed(governor, 30, machineConfig.quality.degradeAfterSec);
    expect(governor.current).toBe(1);

    feed(governor, 30, machineConfig.quality.degradeAfterSec + 1);
    expect(governor.current).toBe(2);

    // Already at the last level: further slow frames change nothing.
    feed(governor, 20, 20);
    expect(governor.current).toBe(2);
  });

  it('does not degrade on short hitches or while the frame rate is healthy', () => {
    const governor = new QualityGovernor(2);

    feed(governor, 20, 1);
    feed(governor, 60, 6);
    expect(governor.current).toBe(0);

    feed(governor, 20, machineConfig.quality.degradeAfterSec * 0.9);
    expect(governor.current).toBe(0);

    feed(governor, 60, 20);
    expect(governor.current).toBe(0);
  });
});
