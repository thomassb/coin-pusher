import RAPIER from '@dimforge/rapier3d-compat';
import type { World } from '@dimforge/rapier3d-compat';
import { machineConfig } from '../config/machineConfig';
import { CoinPool } from './coinPool';
import { localToWorld } from './layout';
import { buildMachine, type MachineBodies } from './machine';
import { pusherCenterLocal, pusherFaceZ } from './pusher';
import { mulberry32 } from './rng';

export interface SimulationStats {
  bodies: number;
  colliders: number;
  steps: number;
  /** Exponentially smoothed cost of one physics step, in milliseconds. */
  stepMs: number;
  credits: number;
  won: number;
  lost: number;
  dropped: number;
  /** Session payback = won / dropped; 0 until the first drop lands. */
  payback: number;
  bedCount: number;
  free: number;
  topCarry: number;
  faceZ: number;
}

export interface SimulationOptions {
  prefill?: boolean;
  seed?: number;
}

/**
 * Owns the Rapier world. Deliberately renderer-free so it can be driven
 * headlessly from tests and the soak harness.
 */
export class Simulation {
  readonly world: World;
  readonly fixedStep: number;
  readonly pool: CoinPool;
  readonly machine: MachineBodies;
  credits: number;
  won = 0;
  lost = 0;
  dropped = 0;

  private simTime = 0;
  private settleRemaining: number;
  private lastDropTime = Number.NEGATIVE_INFINITY;
  private steps = 0;
  private stepMsEwma = 0;
  private setup = false;
  private feederRng = mulberry32(1);
  private nextSlotIndex = 0;

  constructor(options: SimulationOptions = {}) {
    this.fixedStep = machineConfig.step;
    this.world = new RAPIER.World({ x: 0, y: machineConfig.gravity, z: 0 });
    this.world.timestep = this.fixedStep;
    this.world.integrationParameters.numSolverIterations = 8;

    this.machine = buildMachine(this.world);
    this.pool = new CoinPool(this.world);
    this.credits = machineConfig.credits.start;
    this.settleRemaining = machineConfig.machine.prefillSettleSec;
    this.resetFeeder(options.seed ?? 1);

    if (options.prefill !== false) {
      this.pool.prefill(options.seed ?? 1);
      this.runSetup();
    }
  }

  /**
   * Runs the machine before play, like an operator setting up a real pusher:
   * the first cycle compacts the loose prefill, fallen coins are cleared
   * without credit, then the cleared coins top up the empty front gap as a
   * single resting row. The player clock starts with the pusher retracted.
   */
  private runSetup(): void {
    this.setup = true;
    const setupSeconds =
      machineConfig.machine.prefillSettleSec + machineConfig.pusher.cycleSec;
    const setupSteps = Math.ceil(setupSeconds / this.fixedStep);
    for (let i = 0; i < setupSteps; i += 1) this.step(this.fixedStep);
    this.setup = false;

    const cleared = this.pool.clearOffBed();
    this.pool.topUpFront(cleared);
    this.simTime = 0;
    this.settleRemaining = 0;
    this.credits = machineConfig.credits.start;
    this.won = 0;
    this.lost = 0;
    this.dropped = 0;
    this.lastDropTime = Number.NEGATIVE_INFINITY;
  }

  step(deltaSeconds: number = this.fixedStep): void {
    const startMs = performance.now();
    this.world.timestep = deltaSeconds;
    this.simTime += deltaSeconds;

    if (this.settleRemaining > 0) {
      this.settleRemaining = Math.max(0, this.settleRemaining - deltaSeconds);
    }

    const pusherTime = Math.max(0, this.simTime - machineConfig.machine.prefillSettleSec);
    const faceZ = pusherFaceZ(pusherTime);
    const center = localToWorld(pusherCenterLocal(pusherTime));
    this.machine.pusher.setNextKinematicTranslation(center);

    this.world.step();

    const score = this.pool.step(
      deltaSeconds,
      this.simTime,
      faceZ,
      this.settleRemaining <= 0 && !this.setup,
    );
    if (this.setup) {
      this.steps += 1;
      return;
    }
    this.credits += score.won * machineConfig.credits.winReward;
    this.won += score.won;
    this.lost += score.lost;

    const elapsedMs = performance.now() - startMs;
    this.stepMsEwma =
      this.steps === 0 ? elapsedMs : this.stepMsEwma + (elapsedMs - this.stepMsEwma) * 0.05;
    this.steps += 1;
  }

  get faceZ(): number {
    const pusherTime = Math.max(0, this.simTime - machineConfig.machine.prefillSettleSec);
    return pusherFaceZ(pusherTime);
  }

  private resetFeeder(seed: number): void {
    this.feederRng = mulberry32(seed ^ 0x9e3779b9);
    this.nextSlotIndex = this.pickSlot();
  }

  private pickSlot(): number {
    return this.feederRng() < 0.5 ? 0 : 1;
  }

  /** X of the next feeder slot, for the landing preview. */
  get nextSlotX(): number {
    return machineConfig.drop.slots[this.nextSlotIndex].x;
  }

  /** Index of the next feeder slot, for the selected-slot light. */
  get nextSlot(): number {
    return this.nextSlotIndex;
  }

  drop(aimX?: number): boolean {
    if (this.credits < machineConfig.credits.dropCost) return false;
    if (this.simTime - this.lastDropTime < machineConfig.drop.cooldownSec) return false;

    let x = aimX;
    if (x === undefined) {
      const { slotJitter } = machineConfig.drop;
      x = this.nextSlotX + (this.feederRng() * 2 - 1) * slotJitter;
    }
    if (!this.pool.drop(x, this.simTime)) return false;

    if (aimX === undefined) this.nextSlotIndex = this.pickSlot();
    this.credits -= machineConfig.credits.dropCost;
    this.dropped += 1;
    this.lastDropTime = this.simTime;
    return true;
  }

  insertCoin(): void {
    this.credits += machineConfig.credits.refill;
  }

  reset(): void {
    this.pool.reset();
    this.runSetup();
    this.resetFeeder(1);
  }

  get stats(): SimulationStats {
    return {
      bodies: this.world.bodies.len(),
      colliders: this.world.colliders.len(),
      steps: this.steps,
      stepMs: this.stepMsEwma,
      credits: this.credits,
      won: this.won,
      lost: this.lost,
      dropped: this.dropped,
      payback: this.dropped > 0 ? this.won / this.dropped : 0,
      bedCount: this.pool.bedCount,
      free: this.pool.freeCount,
      topCarry: this.pool.topCarryCount,
      faceZ: this.faceZ,
    };
  }

  dispose(): void {
    this.world.free();
  }
}

