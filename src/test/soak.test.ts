import { writeFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import { machineConfig } from '../config/machineConfig';
import { worldToLocal } from '../sim/layout';
import { Simulation } from '../sim/Simulation';

const requestedDrops = Number(process.env.SOAK_DROPS ?? 600);
const DROPS =
  Number.isFinite(requestedDrops) && requestedDrops > 0
    ? Math.floor(requestedDrops)
    : 600;
const BONUS_ENABLED = process.env.SOAK_BONUS !== '0';
const WARMUP_DROPS = 50;
const DROP_INTERVAL_SEC = 0.4;
const STEPS_PER_DROP = Math.round(DROP_INTERVAL_SEC / machineConfig.step);
const CHECK_EVERY = 4;
const REPORT_PATH = 'soak-report.csv';

beforeAll(async () => {
  await RAPIER.init();
});

describe('headless soak', () => {
  it(
    'stays finite, contained and keeps the pool flowing',
    () => {
      const sim = new Simulation({ prefill: true, seed: 7, bonus: BONUS_ENABLED });
      const stepTimes: number[] = [];
      const rows = [
        'drop_index,won,lost,credits_won,credits_spent,bed_count,bonus_bed,top_carry',
      ];
      const stuckFrames = new Map<number, number>();
      const maxStuckSeconds = machineConfig.pusher.stuckRecoverySec + 0.5;

      let attempts = 0;
      let warmupCreditsWon = 0;
      let warmupCreditsSpent = 0;
      let warmedUp = false;
      let finiteViolations = 0;
      let boundsViolations = 0;
      let stuckViolations = 0;
      const boundsSamples: string[] = [];
      const bonusWins = new Map<string, number>();
      const effectStarts = new Map<string, number>();

      const halfWidth =
        machineConfig.bed.width / 2 +
        Math.max(machineConfig.wall.thickness, machineConfig.tray.wallThickness);
      const backZ = -(machineConfig.bed.depth / 2 + machineConfig.wall.thickness);
      const frontZ =
        machineConfig.bed.depth / 2 +
        machineConfig.tray.depth +
        machineConfig.wall.thickness;
      const minX = -(halfWidth + 0.05);
      const maxX = halfWidth + 0.05;
      const minZ = backZ - 0.05;
      const maxZ = frontZ + 0.05;
      const minY = machineConfig.tray.floorY - 0.1;
      const maxY = machineConfig.drop.height + 0.15;
      // The shell tolerance is 0.05 m; ignore a 1 mm float sliver at the edge.
      const boundsEpsilon = 1e-3;

      // Let the prefill settle before the first drop.
      for (let i = 0; i < 60; i += 1) sim.step();

      while (sim.dropped < DROPS && attempts < DROPS * 3) {
        attempts += 1;
        if (sim.stats.credits < machineConfig.credits.dropCost) sim.insertCoin();

        const placed = sim.drop();
        if (!placed && sim.stats.free === 0) break;

        // Advance one drop interval even if the pool/credits rejected the
        // drop, so the pile gets a chance to pay out and free a slot.
        for (let i = 0; i < STEPS_PER_DROP; i += 1) {
          const start = performance.now();
          sim.step();
          stepTimes.push(performance.now() - start);

          if (i % CHECK_EVERY !== 0) continue;

          for (const coin of sim.pool.coins) {
            if (coin.state !== 'live') continue;

            const p = coin.body.translation();
            const q = coin.body.rotation();
            if (
              !Number.isFinite(p.x) ||
              !Number.isFinite(p.y) ||
              !Number.isFinite(p.z) ||
              !Number.isFinite(q.x) ||
              !Number.isFinite(q.y) ||
              !Number.isFinite(q.z) ||
              !Number.isFinite(q.w)
            ) {
              finiteViolations += 1;
              continue;
            }

            if (
              p.x < minX - boundsEpsilon ||
              p.x > maxX + boundsEpsilon ||
              p.z < minZ - boundsEpsilon ||
              p.z > maxZ + boundsEpsilon ||
              p.y < minY - boundsEpsilon ||
              p.y > maxY + boundsEpsilon
            ) {
              boundsViolations += 1;
              if (boundsSamples.length < 12) {
                boundsSamples.push(
                  `#${coin.index} ${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)}`,
                );
              }
            }

            const local = worldToLocal(p);
            const onPusherTop =
              local.y > machineConfig.pusher.height + 0.005 &&
              local.z <= sim.faceZ + 0.02 &&
              local.z >= sim.faceZ - machineConfig.pusher.depth - 0.02 &&
              Math.abs(local.x) <= machineConfig.pusher.width / 2;
            const v = coin.body.linvel();
            const slow = v.x * v.x + v.y * v.y + v.z * v.z < 0.0004;

            if (onPusherTop && slow) {
              const frames = (stuckFrames.get(coin.index) ?? 0) + CHECK_EVERY;
              stuckFrames.set(coin.index, frames);
              if (frames * machineConfig.step > maxStuckSeconds) stuckViolations += 1;
            } else {
              stuckFrames.set(coin.index, 0);
            }
          }
        }

        if (!placed) continue;

        for (const event of sim.drainEvents()) {
          if (event.type === 'bonus-won') {
            bonusWins.set(event.kind, (bonusWins.get(event.kind) ?? 0) + 1);
            if (event.kind !== 'split' && event.kind !== 'multiplier' && event.kind !== 'triple' && event.kind !== 'quake') {
              effectStarts.set(event.kind, (effectStarts.get(event.kind) ?? 0) + 1);
            }
          }
        }

        if (!warmedUp && sim.dropped >= WARMUP_DROPS) {
          warmedUp = true;
          warmupCreditsWon = sim.creditsWon;
          warmupCreditsSpent = sim.creditsSpent;
        }

        if (sim.dropped % 25 === 0) {
          rows.push(
            `${sim.dropped},${sim.won},${sim.lost},${sim.creditsWon},${sim.creditsSpent},${sim.stats.bedCount},${sim.stats.bonusOnBed},${sim.stats.topCarry}`,
          );
        }
      }

      const measuredCredits =
        sim.creditsSpent - warmupCreditsSpent;
      const payback =
        measuredCredits > 0
          ? (sim.creditsWon - warmupCreditsWon) / measuredCredits
          : 0;
      const sorted = [...stepTimes].sort((a, b) => a - b);
      const p50 = sorted[Math.floor(sorted.length * 0.5)] ?? 0;
      const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;

      rows.push(
        `${sim.dropped},${sim.won},${sim.lost},${sim.creditsWon},${sim.creditsSpent},${sim.stats.bedCount},${sim.stats.bonusOnBed},${sim.stats.topCarry}`,
      );
      rows.push(
        `# payback=${(payback * 100).toFixed(1)}% bonus=${BONUS_ENABLED} bonusWins=${JSON.stringify(Object.fromEntries(bonusWins))} effects=${JSON.stringify(Object.fromEntries(effectStarts))}`,
      );
      const bonusPositions = sim.pool.coins
        .filter((coin) => coin.state === 'live' && coin.kind !== 'normal')
        .map((coin) => {
          const local = worldToLocal(coin.body.translation());
          return `${coin.kind}@${local.x.toFixed(2)},${local.y.toFixed(2)},${local.z.toFixed(2)}`;
        });
      rows.push(`# bonusLive=${bonusPositions.join(' | ')}`);
      writeFileSync(REPORT_PATH, `${rows.join('\n')}\n`, 'utf8');

      console.info(
        [
          'soak report',
          `drops=${sim.dropped} attempts=${attempts}`,
          `won=${sim.won} lost=${sim.lost} bed=${sim.stats.bedCount} bonus=${sim.stats.bonusOnBed} carry=${sim.stats.topCarry} free=${sim.stats.free}`,
          `creditsWon=${sim.creditsWon} creditsSpent=${sim.creditsSpent}`,
          `payback=${(payback * 100).toFixed(1)}% (target 55–75%) bonus=${BONUS_ENABLED}`,
          `p50=${p50.toFixed(2)}ms p95=${p95.toFixed(2)}ms`,
          `finite=${finiteViolations} bounds=${boundsViolations} stuck=${stuckViolations}`,
          `bonusWins=${JSON.stringify(Object.fromEntries(bonusWins))} effects=${JSON.stringify(Object.fromEntries(effectStarts))}`,
          `bounds samples: ${boundsSamples.join(' | ') || 'none'}`,
          `report=${REPORT_PATH}`,
        ].join('\n'),
      );

      expect(finiteViolations).toBe(0);
      expect(boundsViolations).toBe(0);
      expect(stuckViolations).toBe(0);
      expect(Number.isFinite(payback)).toBe(true);
      expect(sim.stats.bedCount).toBeGreaterThanOrEqual(150);
      expect(sim.stats.bedCount).toBeLessThanOrEqual(
        machineConfig.pool.live + machineConfig.pool.giant,
      );
      expect(sim.stats.free).toBeGreaterThanOrEqual(0);
      // A full pool is a valid terminal state: the machine cannot accept more
      // coins, but every hard invariant above still has to hold.
      expect(sim.dropped === DROPS || sim.stats.free === 0).toBe(true);

      sim.dispose();
    },
    180_000,
  );
});
