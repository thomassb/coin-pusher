import { describe, expect, it } from 'vitest';
import { TAP_MAX_MOVE_PX, isTap } from '../app/input';

const start = { x: 100, y: 200, atMs: 1_000 };

describe('isTap', () => {
  it('accepts a quick release close to the press point', () => {
    expect(isTap(start, 100, 200, 1_200)).toBe(true);
    expect(isTap(start, 100 + TAP_MAX_MOVE_PX - 1, 200, 1_200)).toBe(true);
  });

  it('rejects a drag so aiming never drops by accident', () => {
    expect(isTap(start, 100 + TAP_MAX_MOVE_PX + 5, 200, 1_150)).toBe(false);
    expect(isTap(start, 100, 200 + TAP_MAX_MOVE_PX + 5, 1_150)).toBe(false);
  });

  it('rejects a long press', () => {
    expect(isTap(start, 100, 200, 1_000 + 701)).toBe(false);
  });
});
