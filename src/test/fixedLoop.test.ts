import { describe, expect, it } from 'vitest';
import { FixedLoop } from '../app/FixedLoop';

const STEP = 1 / 60;

describe('FixedLoop', () => {
  it('runs one fixed step per step of elapsed time', () => {
    const loop = new FixedLoop(STEP, 3, 0.1);
    let calls = 0;

    const steps = loop.advance(STEP, () => {
      calls += 1;
    });

    expect(steps).toBe(1);
    expect(calls).toBe(1);
    expect(loop.alpha).toBeCloseTo(0, 10);
  });

  it('carries leftover time into the next frame', () => {
    const loop = new FixedLoop(STEP, 3, 0.1);
    let calls = 0;
    const onStep = (): void => {
      calls += 1;
    };

    expect(loop.advance(STEP * 0.5, onStep)).toBe(0);
    expect(loop.alpha).toBeCloseTo(0.5, 10);
    expect(loop.advance(STEP * 0.5, onStep)).toBe(1);
    expect(calls).toBe(1);
  });

  it('caps catch-up steps and drops the backlog instead of spiralling', () => {
    const loop = new FixedLoop(STEP, 3, 0.1);
    let calls = 0;

    const steps = loop.advance(10, () => {
      calls += 1;
    });

    expect(steps).toBe(3);
    expect(calls).toBe(3);
    expect(loop.alpha).toBeGreaterThanOrEqual(0);
    expect(loop.alpha).toBeLessThan(1);
  });

  it('drops the backlog on sustained slow frames', () => {
    const loop = new FixedLoop(STEP, 3, 0.1);
    let calls = 0;

    for (let frame = 0; frame < 120; frame += 1) {
      expect(
        loop.advance(0.08, () => {
          calls += 1;
        }),
      ).toBe(3);
      expect(loop.alpha).toBeGreaterThanOrEqual(0);
      expect(loop.alpha).toBeLessThan(1);
    }

    expect(calls).toBe(360);
  });

  it('ignores negative and non-finite deltas', () => {
    const loop = new FixedLoop(STEP, 3, 0.1);
    let calls = 0;
    const onStep = (): void => {
      calls += 1;
    };

    expect(loop.advance(-1, onStep)).toBe(0);
    expect(loop.advance(Number.NaN, onStep)).toBe(0);
    expect(loop.advance(Number.POSITIVE_INFINITY, onStep)).toBe(0);
    expect(calls).toBe(0);
    expect(loop.alpha).toBe(0);
  });

  it('rejects a non-positive step', () => {
    expect(() => new FixedLoop(0)).toThrow(RangeError);
    expect(() => new FixedLoop(-1)).toThrow(RangeError);
  });

  it('reset clears accumulated time', () => {
    const loop = new FixedLoop(STEP, 3, 0.1);
    loop.advance(STEP * 0.75, () => {});
    loop.reset();
    expect(loop.alpha).toBe(0);
  });
});
