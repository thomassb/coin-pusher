import RAPIER from '@dimforge/rapier3d-compat';
import type { World } from '@dimforge/rapier3d-compat';
import { machineConfig } from '../config/machineConfig';
import { CoinPool } from './coinPool';
import { localToWorld } from './layout';
import { buildMachine, type MachineBodies } from './machine';
import { pusherCenterLocal, pusherFaceZ } from './pusher';
import { mulberry32 } from './rng';
import {
  emptyLifetime,
  emptySession,
  type LifetimeStats,
  type SimulationProfile,
} from './stats';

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
  creditsWon: number;
  creditsSpent: number;
  /** Session payback = creditsWon / creditsSpent; 0 until the first drop. */
  payback: number;
  bedCount: number;
  free: number;
  topCarry: number;
  faceZ: number;
}

export interface SimulationOptions {
  prefill?: boolean;
  seed?: number;
  profile?: SimulationProfile;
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
  readonly lifetime: LifetimeStats;
  credits: number;
  won = 0;
  lost = 0;
  dropped = 0;
  creditsWon = 0;
  creditsSpent = 0;
  pity = 0;
  tripleDrops = 0;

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
    const profile = options.profile;
    this.credits = profile ? profile.credits : machineConfig.credits.start;
    this.lifetime = profile ? { ...profile.lifetime } : emptyLifetime();
    this.pity = profile?.bonus.pity ?? 0;
    this.tripleDrops = profile?.bonus.tripleDrops ?? 0;
    if (profile) this.applySession(profile);
    this.settleRemaining = machineConfig.machine.prefillSettleSec;
    this.resetFeeder(options.seed ?? 1);

    if (options.prefill !== false) {
      this.pool.prefill(options.seed ?? 1);
      this.runSetup({ resetSession: profile === undefined, resetWallet: profile === undefined });
    }
  }

  private applySession(profile: SimulationProfile): void {
    this.won = profile.session.won;
    this.lost = profile.session.lost;
    this.dropped = profile.session.dropped;
    this.creditsWon = profile.session.creditsWon;
    this.creditsSpent = profile.session.creditsSpent;
  }

  /** Teleports the kinematic plate to the retracted pose before any step. */
  private resetPusherBody(): void {
    const center = localToWorld(pusherCenterLocal(0));
    this.machine.pusher.setTranslation(center, false);
    this.machine.pusher.setNextKinematicTranslation(center);
  }

  /**
   * Runs the machine before play, like an operator setting up a real pusher:
   * the first cycle compacts the loose prefill, fallen coins are cleared
   * without credit, then the cleared coins top up the empty front gap as a
   * single resting row. The player clock starts with the pusher retracted.
   */
  private runSetup(options: { resetSession: boolean; resetWallet: boolean }): void {
    // Always start from the retracted phase. Resetting while the pusher is
    // extended used to place the prefill inside the plate; the next step then
    // launched coins and the front top-up made the bed look overstocked.
    this.simTime = 0;
    this.settleRemaining = machineConfig.machine.prefillSettleSec;
    this.resetPusherBody();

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
    this.lastDropTime = Number.NEGATIVE_INFINITY;
    if (options.resetWallet) this.credits = machineConfig.credits.start;
    if (options.resetSession) {
      const session = emptySession();
      this.won = session.won;
      this.lost = session.lost;
      this.dropped = session.dropped;
      this.creditsWon = session.creditsWon;
      this.creditsSpent = session.creditsSpent;
    }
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
    if (score.won > 0) {
      const credits = score.won * machineConfig.credits.winReward;
      this.credits += credits;
      this.won += score.won;
      this.creditsWon += credits;
      this.lifetime.won += score.won;
      this.lifetime.creditsWon += credits;
      this.lifetime.bestSessionWon = Math.max(this.lifetime.bestSessionWon, this.won);
    }
    if (score.lost > 0) {
      this.lost += score.lost;
      this.lifetime.lost += score.lost;
    }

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
    this.creditsSpent += machineConfig.credits.dropCost;
    this.lifetime.dropped += 1;
    this.lifetime.creditsSpent += machineConfig.credits.dropCost;
    this.lastDropTime = this.simTime;
    return true;
  }

  insertCoin(): void {
    this.credits += machineConfig.credits.refill;
  }

  reset(): void {
    this.pool.reset();
    this.runSetup({ resetSession: true, resetWallet: false });
    this.resetFeeder(1);
  }

  /** CLEAR SAVE: wallet, stats, pity and banked charges return to defaults. */
  resetProfile(): void {
    this.credits = machineConfig.credits.start;
    this.pity = 0;
    this.tripleDrops = 0;
    const lifetime = emptyLifetime();
    Object.assign(this.lifetime, lifetime);
    this.pool.reset();
    this.runSetup({ resetSession: true, resetWallet: true });
    this.resetFeeder(1);
  }

  /** Plain data for the save layer; never touches storage itself. */
  exportProfile(): SimulationProfile {
    return {
      credits: this.credits,
      session: {
        won: this.won,
        lost: this.lost,
        dropped: this.dropped,
        creditsWon: this.creditsWon,
        creditsSpent: this.creditsSpent,
      },
      lifetime: { ...this.lifetime },
      bonus: { pity: this.pity, tripleDrops: this.tripleDrops },
    };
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
      creditsWon: this.creditsWon,
      creditsSpent: this.creditsSpent,
      payback: this.creditsSpent > 0 ? this.creditsWon / this.creditsSpent : 0,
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

