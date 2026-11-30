import { beforeAll, describe, expect, it } from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import { machineConfig } from '../config/machineConfig';
import { localToWorld, worldToLocal } from '../sim/layout';
import { modeConfig } from '../sim/modes';
import { Simulation } from '../sim/Simulation';

beforeAll(async () => {
  await RAPIER.init();
});

function towerCoins(sim: Simulation): number[] {
  const { base } = modeConfig.tower;
  const indices: number[] = [];
  for (const coin of sim.pool.coins) {
    if (coin.state !== 'live') continue;
    const local = worldToLocal(coin.body.translation());
    if (Math.hypot(local.x - base.x, local.z - base.z) > 0.08) continue;
    if (local.y < machineConfig.coin.thickness * 1.5) continue;
    indices.push(coin.index);
  }
  return indices;
}

describe('game modes', () => {
  it('builds a standing Tower and keeps it up while idle', () => {
    const sim = new Simulation({ mode: 'tower', seed: 7 });
    expect(sim.modeState.kind).toBe('tower');
    expect(sim.modeState.phase).toBe('playing');
    expect(sim.modeState.progress).toBeGreaterThan(0.9);
    expect(sim.modeState.towerStartCount).toBeGreaterThanOrEqual(8);
    expect(sim.modeState.towerLive).toBeGreaterThanOrEqual(8);

    for (let i = 0; i < 600; i += 1) sim.step();

    expect(sim.modeState.phase).toBe('playing');
    expect(sim.modeState.progress).toBeGreaterThan(0.5);
    sim.dispose();
  });

  it('pays the Tower jackpot once when the stack is knocked down', () => {
    const sim = new Simulation({ mode: 'tower', seed: 7 });
    const indices = towerCoins(sim);
    expect(sim.drop(0)).toBe(true);
    const trigger = sim.pool.coins.find(
      (coin) => coin.state === 'live' && !indices.includes(coin.index),
    );
    expect(trigger).toBeDefined();
    trigger?.body.setTranslation(
      localToWorld({ x: 0, y: 0.02, z: modeConfig.tower.base.z + 0.1 }),
      true,
    );
    trigger?.body.setLinvel({ x: 0, y: 0, z: -0.6 }, true);
    for (let i = 0; i < 10; i += 1) sim.step();
    const credits = sim.stats.credits;

    for (const index of indices) {
      const local = worldToLocal(sim.pool.coins[index].body.translation());
      sim.pool.coins[index].body.applyImpulse(
        { x: 2.5, y: 0, z: 1.5 },
        true,
      );
      expect(local.y).toBeGreaterThan(0);
    }
    for (let i = 0; i < 90; i += 1) sim.step();

    expect(sim.modeState.phase).toBe('won');
    expect(sim.stats.credits).toBeGreaterThanOrEqual(credits + modeConfig.tower.reward);
    expect(sim.drop(0)).toBe(false);
    sim.dispose();
  });

  it('auto-picks a Target after five seconds and pays once when it lands', () => {
    const sim = new Simulation({ mode: 'target', seed: 7 });
    expect(sim.modeState.targetPicked).toBe(false);

    for (let i = 0; i < 330; i += 1) sim.step();
    expect(sim.modeState.targetPicked).toBe(true);
    const index = sim.modeState.targetIndex;
    expect(index).not.toBeNull();

    const coin = sim.pool.coins[index as number];
    coin.body.setTranslation(localToWorld({ x: 0, y: -0.34, z: 0.55 }), true);
    coin.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    const credits = sim.stats.credits;
    for (let i = 0; i < 5; i += 1) sim.step();

    expect(sim.modeState.phase).toBe('won');
    expect(sim.stats.credits).toBeGreaterThanOrEqual(credits + modeConfig.target.reward);
    sim.dispose();
  });

  it('fails the Target when it drops into a gutter', () => {
    const sim = new Simulation({ mode: 'target', seed: 7 });
    for (let i = 0; i < 330; i += 1) sim.step();
    const index = sim.modeState.targetIndex as number;
    const coin = sim.pool.coins[index];
    const x = machineConfig.bed.width / 2 + machineConfig.wall.thickness;
    coin.body.setTranslation(localToWorld({ x, y: -0.34, z: 0.34 }), true);
    coin.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    for (let i = 0; i < 5; i += 1) sim.step();

    expect(sim.modeState.phase).toBe('lost');
    sim.dispose();
  });

  it('switches modes without touching the wallet', () => {
    const sim = new Simulation({ mode: 'tower', seed: 7 });
    const credits = sim.stats.credits;
    sim.setMode('classic');
    expect(sim.modeState.kind).toBe('classic');
    expect(sim.stats.credits).toBe(credits);
    expect(sim.stats.bedCount).toBeGreaterThan(150);
    expect(sim.modeState.phase).toBe('playing');
    sim.dispose();
  });
});
