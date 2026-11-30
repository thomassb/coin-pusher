import { beforeAll, describe, expect, it } from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import { machineConfig } from '../config/machineConfig';
import { worldToLocal } from '../sim/layout';
import { Simulation } from '../sim/Simulation';

beforeAll(async () => {
  await RAPIER.init();
});

describe('Simulation', () => {
  it('sets the machine up before play without paying out', () => {
    const sim = new Simulation();
    expect(sim.stats.colliders).toBeGreaterThan(20);
    expect(sim.stats.bodies).toBeGreaterThan(300);
    expect(sim.stats.bedCount).toBeGreaterThan(150);
    expect(sim.stats.bedCount).toBeLessThan(machineConfig.pool.prefill);
    expect(sim.stats.steps).toBeGreaterThan(0);
    expect(sim.stats.credits).toBe(machineConfig.credits.start);
    expect(sim.won).toBe(0);
    expect(sim.lost).toBe(0);
    expect(sim.dropped).toBe(0);
    expect(sim.faceZ).toBeCloseTo(machineConfig.pusher.faceMinZ, 3);
    sim.dispose();
  });

  it('spends, rejects cooldown, inserts and resets credits', () => {
    const sim = new Simulation({ prefill: false });
    const start = machineConfig.credits.start;

    expect(sim.stats.credits).toBe(start);
    expect(sim.stats.dropped).toBe(0);
    expect(sim.drop(0)).toBe(true);
    expect(sim.stats.credits).toBe(start - machineConfig.credits.dropCost);
    expect(sim.stats.dropped).toBe(1);
    expect(sim.drop(0)).toBe(false);

    for (let i = 0; i < 30; i += 1) sim.step();

    sim.insertCoin();
    expect(sim.stats.credits).toBe(
      start - machineConfig.credits.dropCost + machineConfig.credits.refill,
    );
    expect(sim.drop(0)).toBe(true);

    sim.reset();
    expect(sim.stats.credits).toBe(start);
    expect(sim.stats.dropped).toBe(0);
    expect(sim.stats.bedCount).toBeGreaterThan(150);
    expect(sim.stats.bedCount).toBeLessThan(machineConfig.pool.prefill);
    expect(sim.won).toBe(0);
    expect(sim.lost).toBe(0);
    expect(sim.faceZ).toBeCloseTo(machineConfig.pusher.faceMinZ, 3);
    sim.dispose();
  });

  it('feeds from the previewed slot', () => {
    const sim = new Simulation({ prefill: false, seed: 7 });
    const slotX = sim.nextSlotX;
    expect(sim.drop()).toBe(true);
    const coin = sim.pool.coins.find((c) => c.state === 'live');
    expect(coin).toBeDefined();
    const local = worldToLocal(coin!.body.translation());
    expect(Math.abs(local.x - slotX)).toBeLessThanOrEqual(
      machineConfig.drop.slotJitter + 1e-4,
    );
    sim.dispose();
  });

  it('brings a dropped coin to rest on the bed', () => {
    const sim = new Simulation({ prefill: false });
    const body = sim.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0.5, 0),
    );
    sim.world.createCollider(
      RAPIER.ColliderDesc.cylinder(
        machineConfig.coin.thickness / 2,
        machineConfig.coin.radius,
      ).setRestitution(machineConfig.coin.restitution),
      body,
    );

    for (let i = 0; i < 240; i += 1) {
      sim.step();
    }

    const { y } = body.translation();
    expect(Number.isFinite(y)).toBe(true);
    expect(y).toBeGreaterThan(machineConfig.coin.thickness / 2 - 0.01);
    expect(y).toBeLessThan(0.1);
    expect(Math.abs(body.linvel().y)).toBeLessThan(0.05);
    expect(sim.stats.steps).toBe(240);

    sim.dispose();
  });
});
