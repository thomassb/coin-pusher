import { describe, expect, it } from 'vitest';
import { machineConfig } from '../config/machineConfig';

describe('machineConfig', () => {
  it('splits the front edge into a clear tray, gutters and dividers', () => {
    const { bed, tray, gutter, divider, lip } = machineConfig;
    const frontWidth = tray.halfWidth * 2 + gutter.width * 2 + divider.thickness * 2;
    expect(frontWidth).toBeCloseTo(bed.width, 10);
    expect(lip.halfWidth).toBe(tray.halfWidth);
    expect(gutter.width).toBeGreaterThan(0);
    expect(divider.thickness).toBeGreaterThan(0);
  });

  it('keeps the tray sensor inside the dividers', () => {
    expect(machineConfig.tray.halfWidth + machineConfig.divider.thickness).toBeLessThan(
      machineConfig.bed.width / 2,
    );
    expect(machineConfig.coin.radius).toBeLessThan(machineConfig.gutter.width);
  });

  it('allows a flush lip but no negative dimensions', () => {
    expect(machineConfig.lip.height).toBeGreaterThanOrEqual(0);
    expect(machineConfig.bed.width).toBeGreaterThan(0);
    expect(machineConfig.bed.depth).toBeGreaterThan(0);
    expect(machineConfig.wall.height).toBeGreaterThan(0);
    expect(machineConfig.wall.thickness).toBeGreaterThan(0);
    expect(machineConfig.divider.thickness).toBeGreaterThan(0);
    expect(machineConfig.gutter.width).toBeGreaterThan(0);
  });

  it('keeps the pusher top recoverable', () => {
    expect(machineConfig.pusher.topRampDeg).toBeGreaterThan(0);
    expect(machineConfig.pusher.stuckRecoverySec).toBeGreaterThan(0);
  });

  it('starts with enough credits for a playtest', () => {
    expect(machineConfig.credits.start).toBeGreaterThan(0);
    expect(machineConfig.credits.dropCost).toBeGreaterThan(0);
    expect(machineConfig.credits.winReward).toBeGreaterThan(0);
    expect(machineConfig.credits.refill).toBeGreaterThan(0);
  });

  it('drops coins into the pusher sweep so the player must time the release', () => {
    const retractedFaceZ = machineConfig.pusher.faceMinZ;
    const extendedFaceZ = retractedFaceZ + machineConfig.pusher.stroke;
    // Clear of the retracted face: a well-timed coin lands in front of it.
    expect(machineConfig.drop.z - machineConfig.coin.radius).toBeGreaterThan(
      retractedFaceZ,
    );
    // Behind the full-extension face: a mistimed coin can land on the pusher.
    expect(machineConfig.drop.z).toBeLessThan(extendedFaceZ);
  });

  it('keeps the drop zone open in front of the fixed top', () => {
    expect(machineConfig.pusher.roofGap).toBeLessThan(machineConfig.coin.thickness);
    expect(machineConfig.drop.z).toBeGreaterThan(machineConfig.pusher.faceMinZ);
  });

  it('feeds from two slots inside the tray', () => {
    expect(machineConfig.drop.slots).toHaveLength(2);
    for (const slot of machineConfig.drop.slots) {
      expect(Math.abs(slot.x) + machineConfig.coin.radius).toBeLessThan(
        machineConfig.tray.halfWidth,
      );
    }
    expect(machineConfig.drop.slotJitter).toBeLessThan(machineConfig.coin.radius);
  });

  it('keeps the pusher narrower than the bed for side clearance', () => {
    expect(machineConfig.pusher.width).toBeLessThan(machineConfig.bed.width);
  });

  it('keeps the whole aim range inside the paying tray', () => {
    expect(
      machineConfig.drop.aimRange + machineConfig.coin.radius,
    ).toBeLessThan(machineConfig.tray.halfWidth);
  });

  it('drops coins from well above their own thickness', () => {
    expect(machineConfig.drop.height).toBeGreaterThan(machineConfig.coin.thickness * 10);
  });

  it('uses a sane fixed step', () => {
    expect(machineConfig.step).toBeCloseTo(1 / 60, 10);
    expect(machineConfig.maxSubSteps).toBeGreaterThanOrEqual(1);
    expect(machineConfig.maxFrameDelta).toBeGreaterThan(machineConfig.step);
  });

  it('gives the tray room to catch coins behind the lip', () => {
    expect(machineConfig.tray.depth).toBeGreaterThan(machineConfig.coin.radius * 4);
  });
});
