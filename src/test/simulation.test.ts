import { beforeAll, describe, expect, it } from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import { machineConfig } from '../config/machineConfig';
import { worldToLocal } from '../sim/layout';
import { faceZFromPhase, pusherCenterLocal } from '../sim/pusher';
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
    expect(sim.stats.bonusOnBed).toBe(machineConfig.bonus.startupCoins);
    expect(sim.faceZ).toBeCloseTo(machineConfig.pusher.faceMinZ, 3);
    sim.dispose();
  });

  it('leaves the bed bonus-free when the bonus layer is disabled', () => {
    const sim = new Simulation({ bonus: false });
    expect(sim.stats.bonusOnBed).toBe(0);
    expect(sim.drop(0)).toBe(true);
    expect(sim.stats.bonusOnBed).toBe(0);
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
    // RESET rebuilds the bed and session counters but keeps the wallet.
    expect(sim.stats.credits).toBe(
      start - machineConfig.credits.dropCost + machineConfig.credits.refill - machineConfig.credits.dropCost,
    );
    expect(sim.stats.dropped).toBe(0);
    expect(sim.lifetime.dropped).toBeGreaterThanOrEqual(2);
    expect(sim.stats.bedCount).toBeGreaterThan(150);
    expect(sim.stats.bedCount).toBeLessThan(machineConfig.pool.prefill);
    expect(sim.won).toBe(0);
    expect(sim.lost).toBe(0);
    expect(sim.faceZ).toBeCloseTo(machineConfig.pusher.faceMinZ, 3);
    sim.dispose();
  });

  it('restores a profile and clears it only on an explicit profile reset', () => {
    const start = machineConfig.credits.start;
    const sim = new Simulation({
      prefill: false,
      profile: {
        credits: 37,
        session: { won: 4, lost: 2, dropped: 9, creditsWon: 7, creditsSpent: 9 },
        lifetime: {
          won: 40,
          lost: 8,
          dropped: 90,
          creditsWon: 70,
          creditsSpent: 90,
          bestSessionWon: 12,
        },
        bonus: { pity: 5, tripleDrops: 0 },
      },
    });

    expect(sim.stats.credits).toBe(37);
    expect(sim.stats.won).toBe(4);
    expect(sim.stats.dropped).toBe(9);
    expect(sim.stats.payback).toBeCloseTo(7 / 9, 10);
    expect(sim.lifetime.won).toBe(40);
    expect(sim.pity).toBe(5);
    expect(sim.tripleDrops).toBe(0);

    expect(sim.drop(0)).toBe(true);
    expect(sim.lifetime.dropped).toBe(91);
    expect(sim.lifetime.creditsSpent).toBe(91);

    sim.reset();
    expect(sim.stats.credits).toBe(36);
    expect(sim.stats.dropped).toBe(0);
    expect(sim.lifetime.dropped).toBe(91);
    expect(sim.pity).toBe(6);

    sim.resetProfile();
    expect(sim.stats.credits).toBe(start);
    expect(sim.stats.won).toBe(0);
    expect(sim.lifetime.dropped).toBe(0);
    expect(sim.pity).toBe(0);
    expect(sim.tripleDrops).toBe(0);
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

  it('resets cleanly while the pusher is fully extended', () => {
    const sim = new Simulation();
    const extendedSteps = Math.round(
      machineConfig.pusher.cycleSec / 2 / machineConfig.step,
    );
    for (let i = 0; i < extendedSteps; i += 1) sim.step();
    expect(sim.faceZ).toBeCloseTo(
      machineConfig.pusher.faceMinZ + machineConfig.pusher.stroke,
      2,
    );

    // Record the plate pose at the start of the first setup step: it must
    // already be retracted, before the world steps with the prefill in place.
    const firstStepLocalZ: number[] = [];
    const step = sim.step.bind(sim);
    sim.step = (deltaSeconds?: number) => {
      if (firstStepLocalZ.length === 0) {
        firstStepLocalZ.push(worldToLocal(sim.machine.pusher.translation()).z);
      }
      step(deltaSeconds);
    };
    sim.reset();
    sim.step = step;

    expect(firstStepLocalZ.length).toBeGreaterThan(0);
    expect(firstStepLocalZ[0]).toBeCloseTo(pusherCenterLocal(0).z, 3);
    expect(sim.faceZ).toBeCloseTo(machineConfig.pusher.faceMinZ, 3);
    expect(sim.stats.bedCount).toBeGreaterThan(145);
    expect(sim.stats.bedCount).toBeLessThan(machineConfig.pool.prefill);
    for (const coin of sim.pool.coins) {
      if (coin.state !== 'live') continue;
      const local = worldToLocal(coin.body.translation());
      // Nothing launched past the front edge or stuck below the bed surface.
      expect(local.z).toBeLessThan(machineConfig.bed.depth / 2 + 0.02);
      expect(local.y).toBeGreaterThan(-0.02);
    }
    sim.dispose();
  });

  it('stocks the starting bed with operator bonus coins and restocks on reset', () => {
    const sim = new Simulation();
    expect(sim.stats.bonusOnBed).toBe(machineConfig.bonus.startupCoins);

    const bonusCoins = sim.pool.coins.filter(
      (coin) => coin.state === 'live' && coin.kind !== 'normal',
    );
    const kinds = new Set(bonusCoins.map((coin) => coin.kind));
    expect(kinds.size).toBe(bonusCoins.length);
    expect(kinds.has('split')).toBe(false);
    for (const coin of bonusCoins) {
      const local = worldToLocal(coin.body.translation());
      expect(local.z).toBeGreaterThan(0);
      expect(local.y).toBeGreaterThan(0);
    }

    sim.reset();
    expect(sim.stats.bonusOnBed).toBe(machineConfig.bonus.startupCoins);
    sim.dispose();
  });

  it('restores a saved bed with its bonus coins and phase', () => {
    const source = new Simulation({ seed: 5 });
    for (let i = 0; i < 180; i += 1) source.step();
    const snapshot = source.exportSnapshot();
    const expectedBed = source.stats.bedCount;
    const expectedBonus = source.stats.bonusOnBed;
    expect(snapshot.coins.length).toBe(expectedBed);
    expect(expectedBonus).toBeGreaterThan(0);
    source.dispose();

    const target = new Simulation({
      profile: {
        credits: 77,
        session: { won: 3, lost: 1, dropped: 8, creditsWon: 3, creditsSpent: 8 },
        lifetime: {
          won: 30,
          lost: 5,
          dropped: 60,
          creditsWon: 30,
          creditsSpent: 60,
          bestSessionWon: 9,
        },
        bonus: { pity: 4, tripleDrops: 1 },
        machine: snapshot,
      },
    });

    expect(target.stats.credits).toBe(77);
    expect(target.stats.won).toBe(3);
    expect(target.stats.steps).toBe(0);
    expect(target.stats.bedCount).toBe(expectedBed);
    expect(target.stats.bonusOnBed).toBe(expectedBonus);
    expect(target.pity).toBe(4);
    expect(target.tripleDrops).toBe(1);
    expect(target.faceZ).toBeCloseTo(faceZFromPhase(snapshot.phase), 6);
    target.dispose();
  });

  it('restores giant coins with their collider size and value', () => {
    const source = new Simulation({ prefill: false });
    const giant = source.pool.drop(0, 0, {
      giant: true,
      value: machineConfig.bonus.giant.value,
    });
    expect(giant).not.toBeNull();
    const snapshot = source.exportSnapshot();
    source.dispose();

    const target = new Simulation({
      profile: {
        credits: 10,
        session: { won: 0, lost: 0, dropped: 0, creditsWon: 0, creditsSpent: 0 },
        lifetime: {
          won: 0,
          lost: 0,
          dropped: 0,
          creditsWon: 0,
          creditsSpent: 0,
          bestSessionWon: 0,
        },
        bonus: { pity: 0, tripleDrops: 0 },
        machine: snapshot,
      },
    });

    const restored = target.pool.coins.find(
      (coin) => coin.state === 'live' && coin.size === 'giant',
    );
    expect(restored).toBeDefined();
    expect(restored!.value).toBe(machineConfig.bonus.giant.value);
    expect(target.stats.bedCount).toBe(1);
    target.dispose();
  });

  it('falls back to a fresh setup when the saved bed is empty', () => {
    const target = new Simulation({
      profile: {
        credits: 50,
        session: { won: 0, lost: 0, dropped: 0, creditsWon: 0, creditsSpent: 0 },
        lifetime: {
          won: 0,
          lost: 0,
          dropped: 0,
          creditsWon: 0,
          creditsSpent: 0,
          bestSessionWon: 0,
        },
        bonus: { pity: 0, tripleDrops: 0 },
        machine: { phase: 0, simTime: 0, coins: [] },
      },
    });

    expect(target.stats.credits).toBe(50);
    expect(target.stats.steps).toBeGreaterThan(0);
    expect(target.stats.bedCount).toBeGreaterThan(145);
    expect(target.stats.bonusOnBed).toBe(machineConfig.bonus.startupCoins);
    target.dispose();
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
