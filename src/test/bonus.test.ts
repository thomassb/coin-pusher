import { beforeAll, describe, expect, it } from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import { machineConfig } from '../config/machineConfig';
import { rollBonus, type BonusKind } from '../sim/bonus';
import { localToWorld } from '../sim/layout';
import { Simulation } from '../sim/Simulation';
import { isDropSafe } from '../sim/timing';

beforeAll(async () => {
  await RAPIER.init();
});

function sequence(...values: number[]): () => number {
  let index = 0;
  return () => values[index++] ?? 0.5;
}

function stepFor(sim: Simulation, seconds: number): void {
  const steps = Math.round(seconds / sim.fixedStep);
  for (let i = 0; i < steps; i += 1) sim.step();
}

/** Bypasses the drop roll, then pushes a chosen bonus coin through the tray. */
function winBonus(sim: Simulation, kind: BonusKind, value = 1): void {
  stepFor(sim, machineConfig.machine.prefillSettleSec + 0.05);
  const coin = sim.pool.drop(0, 0, { kind, value });
  if (!coin) throw new Error('pool has no free slot');
  coin.body.setTranslation(localToWorld({ x: 0, y: -0.12, z: 0.7 }), true);
  coin.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
  sim.step();
}

describe('bonus roll', () => {
  it('increments pity on a dry roll', () => {
    const roll = rollBonus(sequence(0.5), 3, 0);
    expect(roll.kind).toBeNull();
    expect(roll.pity).toBe(4);
  });

  it('forces a bonus at the pity threshold', () => {
    const roll = rollBonus(sequence(0), machineConfig.bonus.pityDrops, 0);
    expect(roll.kind).toBe('split');
    expect(roll.pity).toBe(0);
  });

  it('resolves to normal at the bed cap without resetting pity', () => {
    const roll = rollBonus(sequence(0), 4, machineConfig.bonus.bedCap);
    expect(roll.kind).toBeNull();
    expect(roll.pity).toBe(5);
  });

  it('walks the weighted table in kind order', () => {
    expect(rollBonus(sequence(0, 0), 0, 0).kind).toBe('split');
    expect(rollBonus(sequence(0, 0.999), 0, 0).kind).toBe('giant');
  });

  it('rolls a bonus at release once pity is full', () => {
    const sim = new Simulation({ prefill: false });
    sim.pity = machineConfig.bonus.pityDrops;
    expect(sim.drop()).toBe(true);
    const coin = sim.pool.coins.find((c) => c.state === 'live');
    expect(coin?.kind).not.toBe('normal');
    expect(sim.pity).toBe(0);
    sim.dispose();
  });
});

describe('bonus effects', () => {
  it('pays the multiplier value and counts one won coin', () => {
    const sim = new Simulation({ prefill: false });
    const credits = sim.credits;
    winBonus(sim, 'multiplier', machineConfig.bonus.multiplier.value);

    expect(sim.won).toBe(1);
    expect(sim.credits).toBe(credits + machineConfig.bonus.multiplier.value);
    expect(sim.creditsWon).toBe(machineConfig.bonus.multiplier.value);
    sim.dispose();
  });

  it('raises the physical gutter gates for the shield and lowers them on expiry', () => {
    const sim = new Simulation({ prefill: false });
    winBonus(sim, 'shield');

    expect(sim.machine.shieldGates[0].isEnabled()).toBe(true);
    expect(sim.machine.shieldGates[1].isEnabled()).toBe(true);
    expect(sim.stats.effects[0]?.kind).toBe('shield');

    stepFor(sim, machineConfig.bonus.shield.durationSec + 0.1);
    expect(sim.machine.shieldGates[0].isEnabled()).toBe(false);
    expect(sim.stats.effects).toHaveLength(0);
    sim.dispose();
  });

  it('keeps the overdrive pusher inside its stroke and ends on time', () => {
    const sim = new Simulation({ prefill: false });
    winBonus(sim, 'overdrive');
    expect(sim.stats.effects[0]?.kind).toBe('overdrive');

    const min = machineConfig.pusher.faceMinZ;
    const max = min + machineConfig.pusher.stroke;
    for (let i = 0; i < 60; i += 1) {
      sim.step();
      expect(sim.faceZ).toBeGreaterThanOrEqual(min - 1e-6);
      expect(sim.faceZ).toBeLessThanOrEqual(max + 1e-6);
    }
    stepFor(sim, machineConfig.bonus.overdrive.durationSec + 0.1);
    expect(sim.stats.effects).toHaveLength(0);
    sim.dispose();
  });

  it('banks three drop charges and fans three coins with one credit', () => {
    const sim = new Simulation({ prefill: false });
    winBonus(sim, 'triple');
    expect(sim.tripleDrops).toBe(machineConfig.bonus.triple.drops);

    stepFor(sim, machineConfig.drop.cooldownSec + 0.05);
    const dropped = sim.dropped;
    const spent = sim.creditsSpent;
    expect(sim.drop()).toBe(true);

    expect(sim.tripleDrops).toBe(machineConfig.bonus.triple.drops - 1);
    expect(sim.dropped).toBe(dropped + machineConfig.bonus.triple.drops);
    expect(sim.creditsSpent).toBe(spent + machineConfig.credits.dropCost);

    stepFor(sim, machineConfig.bonus.triple.staggerSteps * 2 * sim.fixedStep + 0.05);
    const live = sim.pool.coins.filter((c) => c.state === 'live');
    expect(live).toHaveLength(machineConfig.bonus.triple.drops);
    sim.dispose();
  });

  it('turns a settled split coin into four normals', () => {
    const sim = new Simulation({ prefill: false });
    stepFor(sim, machineConfig.machine.prefillSettleSec + 0.05);
    const coin = sim.pool.drop(0, 0, { kind: 'split' });
    expect(coin).not.toBeNull();
    coin!.body.setTranslation(localToWorld({ x: 0.25, y: 0.04, z: 0.3 }), true);
    coin!.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    coin!.body.setAngvel({ x: 0, y: 0, z: 0 }, true);

    stepFor(sim, machineConfig.bonus.split.settleSec + 0.2);

    const live = sim.pool.coins.filter((c) => c.state === 'live');
    expect(live).toHaveLength(4);
    expect(live.every((c) => c.kind === 'normal')).toBe(true);
    expect(sim.pool.bonusCount).toBe(0);
    sim.dispose();
  });

  it('places giants only when safe and values them at two credits', () => {
    const sim = new Simulation({ prefill: false });
    winBonus(sim, 'giant');
    expect(sim.stats.effects[0]?.kind).toBe('giant');

    stepFor(sim, machineConfig.drop.cooldownSec + 0.05);
    let guard = 0;
    while (!isDropSafe(sim.faceZ, machineConfig.coin.giantRadius) && guard < 600) {
      sim.step();
      guard += 1;
    }
    expect(isDropSafe(sim.faceZ, machineConfig.coin.giantRadius)).toBe(true);

    const freeGiant = sim.pool.giantFreeCount;
    expect(sim.drop()).toBe(true);
    const giant = sim.pool.coins.find((c) => c.state === 'live' && c.size === 'giant');
    expect(giant).toBeDefined();
    expect(giant!.value).toBe(machineConfig.bonus.giant.value);
    expect(sim.pool.giantFreeCount).toBe(freeGiant - 1);
    sim.dispose();
  });

  it('clears timed effects on reset but keeps pity and banked drops', () => {
    const sim = new Simulation({ prefill: false });
    winBonus(sim, 'shield');
    sim.pity = 7;
    sim.tripleDrops = 2;

    sim.reset();

    expect(sim.stats.effects).toHaveLength(0);
    expect(sim.machine.shieldGates[0].isEnabled()).toBe(false);
    expect(sim.pity).toBe(7);
    expect(sim.tripleDrops).toBe(2);
    sim.dispose();
  });
});
