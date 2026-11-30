import { describe, expect, it } from 'vitest';
import { machineConfig } from '../config/machineConfig';
import { pusherFaceZ } from '../sim/pusher';

describe('pusherFaceZ', () => {
  const { faceMinZ, stroke, cycleSec } = machineConfig.pusher;

  it('spans the full stroke', () => {
    expect(pusherFaceZ(0)).toBeCloseTo(faceMinZ, 10);
    expect(pusherFaceZ(cycleSec / 2)).toBeCloseTo(faceMinZ + stroke, 10);
    expect(pusherFaceZ(cycleSec)).toBeCloseTo(faceMinZ, 10);
  });

  it('moves forward monotonically on the forward half-cycle', () => {
    let previous = pusherFaceZ(0);
    for (let i = 1; i <= 20; i += 1) {
      const value = pusherFaceZ((cycleSec / 2) * (i / 20));
      expect(value).toBeGreaterThanOrEqual(previous - 1e-12);
      previous = value;
    }
  });

  it('never leaves the configured range', () => {
    for (let i = 0; i <= 200; i += 1) {
      const value = pusherFaceZ(cycleSec * 2 * (i / 200));
      expect(value).toBeGreaterThanOrEqual(faceMinZ - 1e-9);
      expect(value).toBeLessThanOrEqual(faceMinZ + stroke + 1e-9);
    }
  });
});
