import RAPIER from '@dimforge/rapier3d-compat';
import type { World } from '@dimforge/rapier3d-compat';
import { machineConfig } from '../config/machineConfig';
import {
  BONUS_KINDS,
  rollBonus,
  timedEffect,
  type BonusKind,
  type EffectKind,
} from './bonus';
import { CoinPool } from './coinPool';
import { localToWorld, worldToLocal, type Vec3 } from './layout';
import { buildMachine, type MachineBodies } from './machine';
import {
  modeConfig,
  type GameMode,
  type ModePhase,
  type ModeState,
} from './modes';
import {
  faceZFromPhase,
  pusherCenterFromPhase,
} from './pusher';
import { mulberry32 } from './rng';
import {
  emptyLifetime,
  emptySession,
  type LifetimeStats,
  type SimulationProfile,
} from './stats';
import { decodeCoin, encodeCoin, type MachineSnapshot } from './snapshot';
import { isDropSafe } from './timing';

export interface ActiveEffect {
  kind: EffectKind;
  remainingSec: number;
  dropsLeft: number;
}

export type SimEvent =
  | { type: 'bonus-won'; kind: BonusKind; local: Vec3; value: number }
  | { type: 'split'; local: Vec3 }
  | { type: 'effect-ended'; kind: EffectKind }
  | { type: 'mode-won'; mode: GameMode; reward: number }
  | { type: 'mode-lost'; mode: GameMode }
  | { type: 'mode-target'; index: number; local: Vec3 };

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
  effects: ActiveEffect[];
  tripleDrops: number;
  bonusOnBed: number;
}

export interface SimulationOptions {
  prefill?: boolean;
  seed?: number;
  profile?: SimulationProfile;
  /** Override `machineConfig.bonus.enabled`, e.g. for a baseline soak. */
  bonus?: boolean;
  mode?: GameMode;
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
  readonly effects = new Map<EffectKind, number>();
  credits: number;
  won = 0;
  lost = 0;
  dropped = 0;
  creditsWon = 0;
  creditsSpent = 0;
  pity = 0;
  tripleDrops = 0;

  private readonly bonusEnabled: boolean;
  private currentMode: GameMode;
  private modePhase: ModePhase = 'playing';
  private modeDrops = 0;
  private modeReward = 0;
  private modeElapsed = 0;
  private modeGrace = 0;
  private towerCoins: number[] = [];
  private towerStartTop = 1;
  private towerStartCount = 0;
  private towerTop = 1;
  private towerReleased = false;
  private targetIndex: number | null = null;
  private targetPicked = false;
  private targetRescueUsed = false;
  private simTime = 0;
  private settleRemaining: number;
  private lastDropTime = Number.NEGATIVE_INFINITY;
  private steps = 0;
  private stepMsEwma = 0;
  private setup = false;
  private feederRng = mulberry32(1);
  private bonusRng = mulberry32(1);
  private nextSlotIndex = 0;
  private phase = 0;
  private giantDropsLeft = 0;
  private events: SimEvent[] = [];
  private pendingTriple: Array<{ x: number; stepsLeft: number }> = [];

  constructor(options: SimulationOptions = {}) {
    this.fixedStep = machineConfig.step;
    this.bonusEnabled = options.bonus ?? machineConfig.bonus.enabled;
    this.currentMode = options.mode ?? 'classic';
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
      if (
        this.currentMode === 'classic' &&
        profile?.machine &&
        this.restoreSnapshot(profile.machine)
      ) {
        // A valid saved pile replaces the fresh setup and its operator coins.
      } else {
        this.pool.prefill(options.seed ?? 1);
        this.runSetup({
          resetSession: profile === undefined,
          resetWallet: profile === undefined,
        });
      }
    }
  }

  private applySession(profile: SimulationProfile): void {
    this.won = profile.session.won;
    this.lost = profile.session.lost;
    this.dropped = profile.session.dropped;
    this.creditsWon = profile.session.creditsWon;
    this.creditsSpent = profile.session.creditsSpent;
  }

  /** Teleports the kinematic plate to the requested phase before any step. */
  private resetPusherBody(phase = 0): void {
    const center = localToWorld(pusherCenterFromPhase(phase));
    this.machine.pusher.setTranslation(center, false);
    this.machine.pusher.setNextKinematicTranslation(center);
  }

  /**
   * Restores a saved bed in the machine-local frame. Coins outside the shell
   * and malformed tuples are dropped; an empty result falls back to setup.
   */
  private restoreSnapshot(snapshot: MachineSnapshot): boolean {
    const { bed, wall, tray, pool } = machineConfig;
    const maxX = bed.width / 2 + wall.thickness + 0.05;
    const minZ = -bed.depth / 2 - wall.thickness - 0.05;
    const maxZ = bed.depth / 2 + tray.depth + tray.wallThickness + 0.05;
    const minY = tray.floorY - 0.1;
    const maxY = machineConfig.drop.height + 0.25;
    const limit = pool.live + pool.giant;

    const coins = [];
    for (const tuple of snapshot.coins) {
      if (coins.length >= limit) break;
      const coin = decodeCoin(tuple);
      if (!coin) continue;
      const { x, y, z } = coin.local;
      if (Math.abs(x) > maxX || z < minZ || z > maxZ || y < minY || y > maxY) {
        continue;
      }
      coins.push(coin);
    }
    if (coins.length === 0 || this.pool.restoreCoins(coins) === 0) return false;

    const tau = Math.PI * 2;
    this.phase = Number.isFinite(snapshot.phase)
      ? ((snapshot.phase % tau) + tau) % tau
      : 0;
    this.simTime = Number.isFinite(snapshot.simTime)
      ? Math.max(0, Math.min(1_000_000_000, snapshot.simTime))
      : 0;
    this.settleRemaining = 0.5;
    this.lastDropTime = Number.NEGATIVE_INFINITY;
    this.resetPusherBody(this.phase);
    return true;
  }

  /** Plain data for save v2: every live coin, including one still falling. */
  exportSnapshot(): MachineSnapshot {
    const coins: MachineSnapshot['coins'] = [];
    for (const coin of this.pool.coins) {
      if (coin.state !== 'live') continue;
      const translation = coin.body.translation();
      const rotation = coin.body.rotation();
      const linear = coin.body.linvel();
      const angular = coin.body.angvel();
      coins.push(
        encodeCoin({
          kind: coin.kind,
          value: coin.value,
          size: coin.size,
          local: worldToLocal(translation),
          rotation: { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w },
          linvel: { x: linear.x, y: linear.y, z: linear.z },
          angvel: { x: angular.x, y: angular.y, z: angular.z },
        }),
      );
    }
    return { phase: this.phase, simTime: this.simTime, coins };
  }

  /** Operator fill: a few effect coins resting on the bed before play starts. */
  private seedStartupBonus(): void {
    if (!this.bonusEnabled) return;
    const count = Math.min(machineConfig.bonus.startupCoins, this.pool.freeCount);
    if (count <= 0) return;

    const rng = mulberry32(0x5eed);
    const kinds = BONUS_KINDS.filter((kind) => kind !== 'split');
    for (let i = kinds.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
    }

    for (let i = 0; i < count; i += 1) {
      const kind = kinds[i % kinds.length];
      const value =
        kind === 'multiplier' ? machineConfig.bonus.multiplier.value : 1;
      const x = -0.3 + (0.6 * (i + 0.5)) / count + (rng() - 0.5) * 0.02;
      const z = 0.1 + rng() * 0.25;
      const y = 0.09 + rng() * 0.03;
      this.pool.placeBonus(kind, value, { x, y, z });
    }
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
    this.phase = 0;
    this.pendingTriple.length = 0;
    this.events.length = 0;
    this.clearEffects();
    this.resetPusherBody();

    this.setup = true;
    const setupSeconds =
      machineConfig.machine.prefillSettleSec + machineConfig.pusher.cycleSec;
    const setupSteps = Math.ceil(setupSeconds / this.fixedStep);
    for (let i = 0; i < setupSteps; i += 1) this.step(this.fixedStep);
    this.setup = false;

    const cleared = this.pool.clearOffBed();
    this.pool.topUpFront(cleared);
    this.seedStartupBonus();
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

    this.resetModeState();
    this.setupMode();
  }

  get mode(): GameMode {
    return this.currentMode;
  }

  get modeState(): ModeState {
    const limit =
      this.currentMode === 'classic' ? null : modeConfig[this.currentMode].dropLimit;
    return {
      kind: this.currentMode,
      phase: this.modePhase,
      dropsUsed: this.modeDrops,
      dropsLimit: limit,
      reward: this.modeReward,
      progress:
        this.currentMode === 'tower'
          ? Math.max(0, Math.min(1, this.towerTop / this.towerStartTop))
          : 1,
      towerStartCount: this.towerStartCount,
      towerLive: this.towerCoins.filter(
        (index) => this.pool.coins[index].state === 'live',
      ).length,
      targetIndex: this.targetIndex,
      targetPicked: this.targetPicked,
      rescueUsed: this.targetRescueUsed,
    };
  }

  /** Mode switch: rebuild the bed and start a fresh round, keeping the wallet. */
  setMode(mode: GameMode): void {
    if (mode === this.currentMode && this.modePhase === 'playing') return;
    this.currentMode = mode;
    this.pool.reset();
    this.runSetup({ resetSession: true, resetWallet: false });
    this.resetFeeder(1);
  }

  /** PLAY AGAIN: same mode, fresh bed, wallet untouched. */
  replay(): void {
    this.pool.reset();
    this.runSetup({ resetSession: true, resetWallet: false });
    this.resetFeeder(1);
  }

  private resetModeState(): void {
    this.modePhase = 'playing';
    this.modeDrops = 0;
    this.modeReward = 0;
    this.modeElapsed = 0;
    this.modeGrace = 0;
    this.towerCoins = [];
    this.towerStartTop = 1;
    this.towerStartCount = 0;
    this.towerTop = 1;
    this.towerReleased = false;
    this.targetIndex = null;
    this.targetPicked = false;
    this.targetRescueUsed = false;
  }

  private setupMode(): void {
    if (this.currentMode === 'tower') this.setupTower();
  }

  private settleMode(seconds: number): void {
    this.settleRemaining = seconds;
    this.setup = true;
    const steps = Math.ceil(seconds / this.fixedStep);
    for (let i = 0; i < steps; i += 1) this.step(this.fixedStep);
    this.setup = false;
    this.settleRemaining = 0;
    this.simTime = 0;
    this.lastDropTime = Number.NEGATIVE_INFINITY;
    this.phase = 0;
    this.resetPusherBody();
  }

  private setupTower(): void {
    const cfg = modeConfig.tower;
    for (const count of cfg.startCoins) {
      this.pool.clearArea(cfg.base.x, cfg.base.z, cfg.base.radius);
      const placed = this.pool.placeStack(
        count,
        cfg.base.x,
        cfg.base.z,
        cfg.coinGap,
      );
      this.pool.freezeStack(placed);
      this.settleMode(cfg.settleSec);
      this.pool.clearOffBed();
      const live = placed.filter((index) => this.pool.coins[index].state === 'live');
      const top = this.towerTopFor(live);
      const tilted = this.towerTilted(live);
      const expected = count * machineConfig.coin.thickness;
      const stable =
        live.length >= 8 && top >= expected * 0.6 && tilted < live.length / 2;
      if (stable) {
        this.towerCoins = live;
        break;
      }
      this.towerCoins = live;
    }

    this.towerStartCount = this.towerCoins.length;
    this.towerTop = this.towerHeight();
    this.towerStartTop = Math.max(this.towerTop, 0.001);
    this.modeElapsed = 0;
  }

  private towerHeight(): number {
    return this.towerTopFor(this.towerCoins);
  }

  private towerTopFor(indices: readonly number[]): number {
    let top = -Infinity;
    for (const index of indices) {
      const coin = this.pool.coins[index];
      if (coin.state !== 'live') continue;
      top = Math.max(top, worldToLocal(coin.body.translation()).y);
    }
    return Number.isFinite(top) ? top : 0;
  }

  private towerTilted(indices: readonly number[]): number {
    let tilted = 0;
    for (const index of indices) {
      const coin = this.pool.coins[index];
      if (coin.state !== 'live') continue;
      const q = coin.body.rotation();
      const upY = 1 - 2 * (q.x * q.x + q.z * q.z);
      if (Math.abs(upY) < modeConfig.tower.tiltCos) tilted += 1;
    }
    return tilted;
  }

  private evaluateTower(deltaSeconds: number): void {
    if (
      this.currentMode !== 'tower' ||
      this.modePhase !== 'playing' ||
      this.modeDrops === 0
    ) {
      return;
    }

    if (!this.towerReleased) {
      const { base } = modeConfig.tower;
      for (const coin of this.pool.coins) {
        if (coin.state !== 'live' || this.towerCoins.includes(coin.index)) continue;
        const local = worldToLocal(coin.body.translation());
        const distance = Math.hypot(local.x - base.x, local.z - base.z);
        if (distance > base.radius + 0.08) continue;
        const v = coin.body.linvel();
        if (v.x * v.x + v.y * v.y + v.z * v.z < 0.0004) continue;
        this.pool.thawStack(this.towerCoins);
        this.towerReleased = true;
        break;
      }
      if (!this.towerReleased) {
        this.updateBudget(deltaSeconds);
        return;
      }
    }

    let live = 0;
    for (const index of this.towerCoins) {
      if (this.pool.coins[index].state === 'live') live += 1;
    }
    const tilted = this.towerTilted(this.towerCoins);

    this.towerTop = this.towerHeight();
    const halfCount = Math.ceil(this.towerStartCount / 2);
    const toppled =
      live === 0 ||
      live < halfCount ||
      tilted >= halfCount ||
      this.towerTop < this.towerStartTop * modeConfig.tower.heightFraction;
    if (toppled) {
      this.finishMode('won');
      return;
    }

    this.updateBudget(deltaSeconds);
  }

  private evaluateTarget(
    wonCoins: ReadonlyArray<{ index: number }>,
    deltaSeconds: number,
  ): void {
    if (this.currentMode !== 'target' || this.modePhase !== 'playing') return;

    if (!this.targetPicked) {
      this.modeElapsed += deltaSeconds;
      if (this.modeElapsed >= modeConfig.target.autoPickSec) this.pickTarget();
    } else if (
      this.targetIndex !== null &&
      !this.targetRescueUsed &&
      this.modeDrops >= modeConfig.target.rescueAfterDrops
    ) {
      const coin = this.pool.coins[this.targetIndex];
      if (coin.state === 'live') {
        this.targetRescueUsed = true;
        this.pickTarget(this.targetIndex);
      }
    }

    if (this.targetIndex === null) return;
    if (wonCoins.some((coin) => coin.index === this.targetIndex)) {
      this.finishMode('won');
      return;
    }
    const target = this.pool.coins[this.targetIndex];
    if (target.state === 'lost' || target.state === 'hidden') {
      this.finishMode('lost');
      return;
    }

    this.updateBudget(deltaSeconds);
  }

  private updateBudget(deltaSeconds: number): void {
    const limit =
      this.currentMode === 'classic' ? null : modeConfig[this.currentMode].dropLimit;
    if (limit === null || this.modeDrops < limit) return;
    if (this.modeGrace <= 0) {
      this.modeGrace = modeConfig[this.currentMode === 'tower' ? 'tower' : 'target']
        .finalDropGraceSec;
      return;
    }
    this.modeGrace = Math.max(0, this.modeGrace - deltaSeconds);
    if (this.modeGrace <= 0) this.finishMode('lost');
  }

  private finishMode(phase: 'won' | 'lost'): void {
    if (this.modePhase !== 'playing' || this.currentMode === 'classic') return;
    this.modePhase = phase;
    if (phase === 'won') {
      const reward =
        this.currentMode === 'tower'
          ? modeConfig.tower.reward
          : modeConfig.target.reward;
      this.modeReward = reward;
      this.credits += reward;
      this.events.push({ type: 'mode-won', mode: this.currentMode, reward });
      return;
    }
    this.events.push({ type: 'mode-lost', mode: this.currentMode });
  }

  private pickTarget(exclude?: number): boolean {
    if (this.currentMode !== 'target' || this.modePhase !== 'playing') return false;
    let best = -1;
    let bestScore = -Infinity;
    for (const coin of this.pool.coins) {
      if (coin.state !== 'live' || coin.kind !== 'normal' || coin.size !== 'normal') {
        continue;
      }
      if (coin.index === exclude) continue;
      const local = worldToLocal(coin.body.translation());
      if (local.z < modeConfig.target.minPickZ) continue;
      const score = local.z * 2 + local.y;
      if (score > bestScore) {
        bestScore = score;
        best = coin.index;
      }
    }
    if (best < 0) return false;
    this.targetIndex = best;
    this.targetPicked = true;
    this.events.push({
      type: 'mode-target',
      index: best,
      local: worldToLocal(this.pool.coins[best].body.translation()),
    });
    return true;
  }

  /** Desktop/touch pick: only a live normal coin can become the target. */
  chooseTarget(index: number): boolean {
    if (this.currentMode !== 'target' || this.modePhase !== 'playing') return false;
    const coin = this.pool.coins[index];
    if (!coin || coin.state !== 'live' || coin.kind !== 'normal' || coin.size !== 'normal') {
      return false;
    }
    this.targetIndex = index;
    this.targetPicked = true;
    this.events.push({
      type: 'mode-target',
      index,
      local: worldToLocal(coin.body.translation()),
    });
    return true;
  }

  step(deltaSeconds: number = this.fixedStep): void {
    const startMs = performance.now();
    this.world.timestep = deltaSeconds;
    this.simTime += deltaSeconds;
    this.stepEffects(deltaSeconds);
    this.stepPendingTriple();

    if (this.settleRemaining > 0) {
      this.settleRemaining = Math.max(0, this.settleRemaining - deltaSeconds);
    } else {
      const rate = this.effects.has('overdrive')
        ? machineConfig.bonus.overdrive.rate
        : 1;
      this.phase +=
        ((Math.PI * 2) / machineConfig.pusher.cycleSec) * rate * deltaSeconds;
    }

    const faceZ = this.faceZ;
    const center = localToWorld(pusherCenterFromPhase(this.phase));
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
      this.credits += score.credits;
      this.won += score.won;
      this.creditsWon += score.credits;
      this.lifetime.won += score.won;
      this.lifetime.creditsWon += score.credits;
      this.lifetime.bestSessionWon = Math.max(this.lifetime.bestSessionWon, this.won);
    }
    if (score.lost > 0) {
      this.lost += score.lost;
      this.lifetime.lost += score.lost;
    }
    for (const wonCoin of score.wonCoins) {
      if (wonCoin.kind !== 'normal') this.onBonusWon(wonCoin.kind, wonCoin.local, wonCoin.value);
    }
    for (const local of score.splitEvents) {
      this.events.push({ type: 'split', local });
    }

    if (this.currentMode === 'tower') this.evaluateTower(deltaSeconds);
    else if (this.currentMode === 'target') {
      this.evaluateTarget(score.wonCoins, deltaSeconds);
    }

    const elapsedMs = performance.now() - startMs;
    this.stepMsEwma =
      this.steps === 0 ? elapsedMs : this.stepMsEwma + (elapsedMs - this.stepMsEwma) * 0.05;
    this.steps += 1;
  }

  get faceZ(): number {
    return faceZFromPhase(this.phase);
  }

  /** Events for the HUD, audio and VFX layer; drained once per frame. */
  drainEvents(): SimEvent[] {
    if (this.events.length === 0) return [];
    const events = this.events;
    this.events = [];
    return events;
  }

  private onBonusWon(kind: BonusKind, local: Vec3, value: number): void {
    this.events.push({ type: 'bonus-won', kind, local, value });
    switch (kind) {
      case 'triple':
        this.tripleDrops += machineConfig.bonus.triple.drops;
        break;
      case 'overdrive':
      case 'shield':
      case 'giant': {
        const effect = timedEffect(kind);
        if (effect) this.startEffect(effect);
        break;
      }
      case 'quake':
        this.applyQuake();
        break;
      default:
        break;
    }
  }

  private startEffect(kind: EffectKind): void {
    switch (kind) {
      case 'overdrive':
        this.effects.set('overdrive', machineConfig.bonus.overdrive.durationSec);
        break;
      case 'shield':
        this.effects.set('shield', machineConfig.bonus.shield.durationSec);
        for (const gate of this.machine.shieldGates) gate.setEnabled(true);
        break;
      case 'giant':
        this.effects.set('giant', machineConfig.bonus.giant.durationSec);
        this.giantDropsLeft = machineConfig.bonus.giant.drops;
        break;
    }
  }

  private endEffect(kind: EffectKind): void {
    if (!this.effects.delete(kind)) return;
    if (kind === 'shield') {
      for (const gate of this.machine.shieldGates) gate.setEnabled(false);
    }
    if (kind === 'giant') this.giantDropsLeft = 0;
    this.events.push({ type: 'effect-ended', kind });
  }

  private clearEffects(): void {
    this.effects.clear();
    this.giantDropsLeft = 0;
    for (const gate of this.machine.shieldGates) gate.setEnabled(false);
  }

  private stepEffects(deltaSeconds: number): void {
    if (this.effects.size === 0) return;
    for (const [kind, remaining] of [...this.effects]) {
      const next = remaining - deltaSeconds;
      if (next <= 0) this.endEffect(kind);
      else this.effects.set(kind, next);
    }
    if (this.effects.has('giant') && this.giantDropsLeft <= 0) this.endEffect('giant');
  }

  private stepPendingTriple(): void {
    if (this.pendingTriple.length === 0) return;
    const due: number[] = [];
    for (const item of this.pendingTriple) {
      item.stepsLeft -= 1;
      if (item.stepsLeft <= 0) due.push(item.x);
    }
    if (due.length === 0) return;
    this.pendingTriple = this.pendingTriple.filter((item) => item.stepsLeft > 0);
    for (const x of due) this.pool.drop(x, this.simTime);
  }

  /** One capped radial impulse per live coin; mostly horizontal, tiny lift. */
  private applyQuake(): void {
    const { quake } = machineConfig.bonus;
    for (const coin of this.pool.coins) {
      if (coin.state !== 'live') continue;
      const local = worldToLocal(coin.body.translation());
      const dx = local.x;
      const dz = local.z - 0.1;
      const distance = Math.hypot(dx, dz);
      if (distance > quake.radius) continue;
      const falloff = 1 - distance / quake.radius;
      const speed = quake.maxSpeed * falloff;
      const mass = coin.body.mass();
      const dirX = distance > 1e-4 ? dx / distance : 0;
      const dirZ = distance > 1e-4 ? dz / distance : 1;
      coin.body.applyImpulse(
        {
          x: dirX * mass * speed,
          y: mass * speed * quake.liftRatio,
          z: dirZ * mass * speed,
        },
        true,
      );
    }
  }

  private resetFeeder(seed: number): void {
    this.feederRng = mulberry32(seed ^ 0x9e3779b9);
    this.bonusRng = mulberry32(seed ^ 0x51ed270b);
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
    if (this.modePhase !== 'playing') return false;
    if (this.credits < machineConfig.credits.dropCost) return false;
    if (this.simTime - this.lastDropTime < machineConfig.drop.cooldownSec) return false;

    const { slotJitter } = machineConfig.drop;
    const x = aimX ?? this.nextSlotX + (this.feederRng() * 2 - 1) * slotJitter;
    const advanceSlot = aimX === undefined;

    if (this.tripleDrops > 0) return this.dropTriple(x, advanceSlot);
    if (this.effects.has('giant')) return this.dropGiant(x, advanceSlot);

    if (this.pool.freeCount <= 0) return false;
    const roll = rollBonus(
      this.bonusRng,
      this.pity,
      this.pool.bonusCount,
      this.bonusEnabled,
    );
    this.pity = roll.pity;
    const value =
      roll.kind === 'multiplier' ? machineConfig.bonus.multiplier.value : 1;
    if (!this.pool.drop(x, this.simTime, { kind: roll.kind ?? undefined, value })) {
      return false;
    }
    this.commitPaidDrop(advanceSlot, 1);
    return true;
  }

  /** Three normal coins fanned across the slot, staggered three steps apart. */
  private dropTriple(x: number, advanceSlot: boolean): boolean {
    const { triple } = machineConfig.bonus;
    if (this.pool.freeCount < triple.drops) return false;

    const limit = machineConfig.bed.width / 2 - machineConfig.coin.radius - 0.005;
    const xs = [x - triple.spacing, x, x + triple.spacing].map((value) =>
      Math.max(-limit, Math.min(limit, value)),
    );
    if (!this.pool.drop(xs[0], this.simTime)) return false;

    this.pendingTriple.push({ x: xs[1], stepsLeft: triple.staggerSteps });
    this.pendingTriple.push({ x: xs[2], stepsLeft: triple.staggerSteps * 2 });
    this.tripleDrops -= 1;
    this.commitPaidDrop(advanceSlot, triple.drops);
    return true;
  }

  /** Giant placements: 2× bodies for 6 drops or 8 s, worth 2 credits. */
  private dropGiant(x: number, advanceSlot: boolean): boolean {
    const { giant } = machineConfig.bonus;
    if (this.pool.giantFreeCount <= 0) return false;
    if (!isDropSafe(this.faceZ, machineConfig.coin.giantRadius)) return false;

    const coin = this.pool.drop(x, this.simTime, { giant: true, value: giant.value });
    if (!coin) return false;

    this.giantDropsLeft -= 1;
    this.commitPaidDrop(advanceSlot, 1);
    if (this.giantDropsLeft <= 0) this.endEffect('giant');
    return true;
  }

  private commitPaidDrop(advanceSlot: boolean, physicalCoins: number): void {
    if (advanceSlot) this.nextSlotIndex = this.pickSlot();
    this.credits -= machineConfig.credits.dropCost;
    this.dropped += physicalCoins;
    this.creditsSpent += machineConfig.credits.dropCost;
    this.lifetime.dropped += physicalCoins;
    this.lifetime.creditsSpent += machineConfig.credits.dropCost;
    this.lastDropTime = this.simTime;
    if (this.modePhase === 'playing' && this.currentMode !== 'classic') {
      this.modeDrops += 1;
    }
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
    this.currentMode = 'classic';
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
  exportProfile(includeSnapshot = false): SimulationProfile {
    const profile: SimulationProfile = {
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
    if (includeSnapshot) profile.machine = this.exportSnapshot();
    return profile;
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
      effects: [...this.effects].map(([kind, remainingSec]) => ({
        kind,
        remainingSec,
        dropsLeft: kind === 'giant' ? this.giantDropsLeft : 0,
      })),
      tripleDrops: this.tripleDrops,
      bonusOnBed: this.pool.bonusCount,
    };
  }

  dispose(): void {
    this.world.free();
  }
}

