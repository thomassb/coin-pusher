import RAPIER from '@dimforge/rapier3d-compat';
import type { Collider, RigidBody, World } from '@dimforge/rapier3d-compat';
import { machineConfig } from '../config/machineConfig';
import type { BonusKind, CoinKind } from './bonus';
import { groupQuaternion, localToWorld, worldToLocal, type Vec3 } from './layout';
import { mulberry32 } from './rng';
import type { SnapshotCoin } from './snapshot';

export type CoinState = 'hidden' | 'live' | 'won' | 'lost';
export type CoinSize = 'normal' | 'giant';

export interface Coin {
  readonly index: number;
  readonly body: RigidBody;
  readonly collider: Collider;
  state: CoinState;
  size: CoinSize;
  kind: CoinKind;
  /** Credits paid when this coin reaches the tray. */
  value: number;
  effectFired: boolean;
  /** Settle timer for the split bonus. */
  restTime: number;
  despawnTimer: number;
  ccdUntil: number;
  stuckTime: number;
}

export interface WonCoin {
  index: number;
  kind: CoinKind;
  value: number;
  size: CoinSize;
  local: Vec3;
}

export interface PoolScore {
  won: number;
  lost: number;
  credits: number;
  wonCoins: WonCoin[];
  splitEvents: Vec3[];
}

export interface DropOptions {
  kind?: BonusKind;
  value?: number;
  giant?: boolean;
}

export interface PlaceOptions {
  kind?: CoinKind;
  value?: number;
  size?: CoinSize;
}

const HIDDEN_POSITION = { x: 0, y: -5, z: 0 };

/**
 * Fixed pool of coin bodies. Renderer-free: the pool owns Rapier bodies and a
 * stable instance index; `CoinRenderer` owns the matrices.
 */
export class CoinPool {
  readonly coins: Coin[] = [];
  private readonly free: number[] = [];
  private readonly freeGiant: number[] = [];
  private rng = mulberry32(1);

  constructor(world: World) {
    const { coin, pool } = machineConfig;
    const edge = coin.edgeRadius;
    const addBody = (radius: number, thickness: number): [RigidBody, Collider] => {
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(HIDDEN_POSITION.x, HIDDEN_POSITION.y, HIDDEN_POSITION.z)
          .setLinearDamping(coin.linearDamping)
          .setAngularDamping(coin.angularDamping)
          .setGravityScale(0)
          .setCcdEnabled(false),
      );
      const collider = world.createCollider(
        RAPIER.ColliderDesc.roundCylinder(thickness / 2 - edge, radius - edge, edge)
          .setDensity(coin.density)
          .setFriction(coin.friction)
          .setRestitution(coin.restitution)
          .setEnabled(false),
        body,
      );
      body.sleep();
      return [body, collider];
    };

    for (let index = 0; index < pool.live; index += 1) {
      const [body, collider] = addBody(coin.radius, coin.thickness);
      this.coins.push({
        index,
        body,
        collider,
        state: 'hidden',
        size: 'normal',
        kind: 'normal',
        value: 1,
        effectFired: false,
        restTime: 0,
        despawnTimer: 0,
        ccdUntil: 0,
        stuckTime: 0,
      });
      this.free.push(index);
    }

    for (let g = 0; g < pool.giant; g += 1) {
      const index = pool.live + g;
      const [body, collider] = addBody(coin.giantRadius, coin.giantThickness);
      this.coins.push({
        index,
        body,
        collider,
        state: 'hidden',
        size: 'giant',
        kind: 'normal',
        value: machineConfig.bonus.giant.value,
        effectFired: false,
        restTime: 0,
        despawnTimer: 0,
        ccdUntil: 0,
        stuckTime: 0,
      });
      this.freeGiant.push(index);
    }
  }

  get freeCount(): number {
    return this.free.length;
  }

  get giantFreeCount(): number {
    return this.freeGiant.length;
  }

  /** Live bonus coins (giant placements are normal-value variants). */
  get bonusCount(): number {
    let count = 0;
    for (const coin of this.coins) {
      if (coin.state === 'live' && coin.kind !== 'normal') count += 1;
    }
    return count;
  }

  get bedCount(): number {
    let count = 0;
    for (const coin of this.coins) {
      if (coin.state === 'live') count += 1;
    }
    return count;
  }

  /** Live coins currently riding the pusher top. */
  get topCarryCount(): number {
    const { pusher } = machineConfig;
    let count = 0;
    for (const coin of this.coins) {
      if (coin.state !== 'live') continue;
      const local = worldToLocal(coin.body.translation());
      if (
        local.y > pusher.height + 0.005 &&
        local.z <= pusher.faceMinZ + pusher.stroke + 0.02 &&
        local.z >= pusher.faceMinZ - pusher.depth - 0.02
      ) {
        count += 1;
      }
    }
    return count;
  }

  /** Jittered grid, three layers at most, in front of the retracted pusher. */
  prefill(seed = 1): void {
    const { bed, pusher, coin, pool } = machineConfig;
    this.rng = mulberry32(seed);

    const xMin = -(bed.width / 2 - coin.radius - 0.005);
    const xMax = bed.width / 2 - coin.radius - 0.005;
    const zMin = pusher.faceMinZ + coin.radius + 0.005;
    const zMax = bed.depth / 2 - 0.09;
    const dx = 0.098;
    const dz = 0.0866;
    const cols = Math.floor((xMax - xMin) / dx) + 1;
    const rows = Math.floor((zMax - zMin) / dz) + 1;

    let placed = 0;
    for (let layer = 0; layer < 3 && placed < pool.prefill; layer += 1) {
      const y = coin.thickness / 2 + layer * (coin.thickness + 0.001);
      for (let row = 0; row < rows && placed < pool.prefill; row += 1) {
        const z = zMin + row * dz + (this.rng() - 0.5) * 0.002;
        const rowOffset = row % 2 === 0 ? 0 : dx * 0.5;
        for (let col = 0; col < cols && placed < pool.prefill; col += 1) {
          const x = xMin + rowOffset + col * dx + (this.rng() - 0.5) * 0.002;
          if (x > xMax) continue;
          const index = this.free.pop();
          if (index === undefined) return;
          this.place(index, { x, y, z }, false);
          placed += 1;
        }
      }
    }
  }

  /** Removes live coins inside a circular machine-local footprint. */
  clearArea(x: number, z: number, radius: number): number {
    let cleared = 0;
    for (const coin of this.coins) {
      if (coin.state !== 'live') continue;
      const local = worldToLocal(coin.body.translation());
      if (Math.hypot(local.x - x, local.z - z) > radius) continue;
      this.despawn(coin.index);
      cleared += 1;
    }
    return cleared;
  }

  /** Stacks normal coins on the bed; returns the placed instance indices. */
  placeStack(count: number, x: number, z: number, gap: number): number[] {
    const { coin } = machineConfig;
    const indices: number[] = [];
    for (let level = 0; level < count; level += 1) {
      const index = this.free.pop();
      if (index === undefined) break;
      this.place(
        index,
        {
          x,
          y: coin.thickness / 2 + level * (coin.thickness + gap),
          z,
        },
        false,
      );
      indices.push(index);
    }
    // High friction/damping and a short sleep keep the stack together until
    // Simulation freezes it and later releases it into the pile.
    for (const index of indices) {
      const coin = this.coins[index];
      coin.collider.setFriction(1.0);
      coin.body.setAngularDamping(3);
      coin.body.setLinearDamping(0.4);
      coin.body.sleep();
    }
    return indices;
  }

  /** Holds a placed stack still until the pile reaches it. */
  freezeStack(indices: readonly number[]): void {
    for (const index of indices) {
      const coin = this.coins[index];
      if (coin.state !== 'live') continue;
      coin.body.setBodyType(RAPIER.RigidBodyType.Fixed, true);
    }
  }

  /** Releases a frozen stack into the physics simulation. */
  thawStack(indices: readonly number[]): void {
    for (const index of indices) {
      const coin = this.coins[index];
      if (coin.state !== 'live') continue;
      coin.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
      coin.body.setGravityScale(1, true);
      coin.body.wakeUp();
    }
  }

  drop(aimX: number, simTime: number, options: DropOptions = {}): Coin | null {
    const { drop, coin } = machineConfig;
    const list = options.giant ? this.freeGiant : this.free;
    const index = list.pop();
    if (index === undefined) return null;

    const clamped = Math.max(-drop.aimRange, Math.min(drop.aimRange, aimX));
    this.place(
      index,
      {
        x: clamped,
        y: drop.height + (options.giant ? 0.02 : 0),
        z: drop.z,
      },
      true,
      {
        kind: options.kind,
        value: options.value,
        size: options.giant ? 'giant' : 'normal',
      },
    );

    const dropped = this.coins[index];
    dropped.ccdUntil = simTime + coin.ccdSeconds;
    dropped.body.enableCcd(true);
    return dropped;
  }

  /** Places a bonus coin directly on the bed, e.g. the operator's setup fill. */
  placeBonus(kind: BonusKind, value: number, local: Vec3): Coin | null {
    const index = this.free.pop();
    if (index === undefined) return null;
    this.place(index, local, false, { kind, value });
    return this.coins[index];
  }

  /** Rebuilds a saved bed; invalid or excess coins are simply skipped. */
  restoreCoins(coins: SnapshotCoin[]): number {
    let restored = 0;
    for (const snapshot of coins) {
      const list = snapshot.size === 'giant' ? this.freeGiant : this.free;
      const index = list.pop();
      if (index === undefined) continue;
      this.place(index, snapshot.local, false, {
        kind: snapshot.kind,
        value: snapshot.value,
        size: snapshot.size,
      });
      const coin = this.coins[index];
      coin.body.setRotation(snapshot.rotation, false);
      coin.body.setLinvel(snapshot.linvel, true);
      coin.body.setAngvel(snapshot.angvel, true);
      restored += 1;
    }
    return restored;
  }

  /**
   * Advances timers and scoring. Credits and won-coin details are applied by
   * `Simulation`; the pool stays renderer-free and event-free.
   */
  step(
    deltaSeconds: number,
    simTime: number,
    pusherFaceZ: number,
    scoringEnabled: boolean,
  ): PoolScore {
    const { bed, tray, pusher, bonus } = machineConfig;
    const halfDepth = bed.depth / 2;
    const pusherRear = pusherFaceZ - pusher.depth;
    let won = 0;
    let lost = 0;
    let credits = 0;
    const wonCoins: WonCoin[] = [];
    const splitEvents: Vec3[] = [];

    // A kinematic pusher does not reliably wake a large sleeping pile. Wake
    // the coins in the swept path so the contact chain moves with the face.
    const wakeFront = pusherFaceZ + 0.15;
    const wakeRear = pusherRear - 0.05;
    for (const coin of this.coins) {
      if (coin.state !== 'live') continue;
      const local = worldToLocal(coin.body.translation());
      if (local.z >= wakeRear && local.z <= wakeFront) {
        coin.body.wakeUp();
      }
    }

    for (const coin of this.coins) {
      if (coin.state === 'hidden') continue;

      if (coin.ccdUntil > 0 && simTime >= coin.ccdUntil) {
        coin.body.enableCcd(false);
        coin.ccdUntil = 0;
      }

      if (coin.state === 'won' || coin.state === 'lost') {
        coin.despawnTimer -= deltaSeconds;
        if (coin.despawnTimer <= 0) this.despawn(coin.index);
        continue;
      }

      const p = coin.body.translation();
      if (p.y < -1) {
        this.despawn(coin.index);
        continue;
      }

      if (scoringEnabled && p.y < -0.04) {
        const inTray =
          p.z >= halfDepth - tray.mouthDepth &&
          p.z <= halfDepth + tray.depth &&
          Math.abs(p.x) <= tray.halfWidth;
        if (inTray) {
          coin.state = 'won';
          coin.despawnTimer = 1.5;
          won += 1;
          const splitFallback =
            coin.kind === 'split' && !coin.effectFired
              ? bonus.split.fallbackCredits
              : coin.value;
          credits += splitFallback;
          wonCoins.push({
            index: coin.index,
            kind: coin.kind,
            value: splitFallback,
            size: coin.size,
            local: worldToLocal(p),
          });
        } else {
          coin.state = 'lost';
          coin.despawnTimer = 0.8;
          lost += 1;
        }
        continue;
      }

      const local = worldToLocal(p);
      const moved = coin.body.linvel();
      const speed2 = moved.x * moved.x + moved.y * moved.y + moved.z * moved.z;
      const onPusherTop =
        local.y > pusher.height + 0.005 &&
        local.z <= pusherFaceZ + 0.02 &&
        local.z >= pusherRear - 0.02 &&
        Math.abs(local.x) <= pusher.width / 2;

      // A giant token never rides the top: the fixed roof gap is sized for a
      // normal 18 mm coin, so relocate it before it can be crushed.
      if (coin.size === 'giant' && onPusherTop) {
        this.relocateGiant(coin);
        continue;
      }

      if (scoringEnabled && coin.kind === 'split' && !coin.effectFired) {
        const onBed =
          local.y > 0 &&
          local.y < 0.06 &&
          local.z < halfDepth - machineConfig.coin.radius &&
          local.z > -halfDepth;
        if (onBed && speed2 < 0.0004) {
          coin.restTime += deltaSeconds;
          if (coin.restTime >= bonus.split.settleSec) {
            if (!this.split(coin)) credits += bonus.split.fallbackCredits;
            continue;
          }
        } else {
          coin.restTime = 0;
        }
      }

      if (!onPusherTop) {
        coin.stuckTime = 0;
        continue;
      }

      if (speed2 > 0.0004) {
        coin.stuckTime = 0;
        continue;
      }

      coin.stuckTime += deltaSeconds;
      if (coin.stuckTime > pusher.stuckRecoverySec) {
        this.place(
          coin.index,
          {
            x: (this.rng() - 0.5) * 0.3,
            y: machineConfig.drop.height,
            z: machineConfig.drop.z,
          },
          false,
          { size: coin.size, kind: coin.kind, value: coin.value },
        );
      }
    }

    return { won, lost, credits, wonCoins, splitEvents };
  }

  /**
   * Removes coins that left the bed during setup (tray, gutters, pusher top)
   * without crediting them. Returns the number cleared.
   */
  clearOffBed(): number {
    const { bed, pusher } = machineConfig;
    const halfDepth = bed.depth / 2;
    let cleared = 0;
    for (const coin of this.coins) {
      if (coin.state !== 'live') continue;
      const local = worldToLocal(coin.body.translation());
      const pastFront = local.z > halfDepth;
      const belowBed = local.y < -0.005;
      const onPusherTop =
        local.y > pusher.height - 0.02 &&
        local.z <= pusher.faceMinZ + pusher.stroke + 0.02;
      if (pastFront || belowBed || onPusherTop) {
        this.despawn(coin.index);
        cleared += 1;
      }
    }
    return cleared;
  }

  /**
   * Places up to `count` coins in the empty front gap as a single resting
   * layer. Used after the setup cycle: the bed looks stocked, but the coins are
   * only the front row, not a loose prefill that would pay out on the first
   * stroke.
   */
  topUpFront(count: number): number {
    if (count <= 0) return 0;
    const { bed, coin } = machineConfig;
    const halfWidth = bed.width / 2;
    const halfDepth = bed.depth / 2;

    let frontZ = Number.NEGATIVE_INFINITY;
    for (const c of this.coins) {
      if (c.state !== 'live') continue;
      const local = worldToLocal(c.body.translation());
      if (local.z > frontZ) frontZ = local.z;
    }
    if (!Number.isFinite(frontZ)) frontZ = -halfDepth;

    const xMin = -(halfWidth - coin.radius - 0.01);
    const xMax = halfWidth - coin.radius - 0.01;
    // Clear the frontmost resting coin by a full diameter before starting.
    const zMin = frontZ + coin.radius * 2 + 0.004;
    const zMax = halfDepth - coin.radius - 0.01;
    if (zMax < zMin) return 0;

    const dx = coin.radius * 2 + 0.008;
    const dz = coin.radius * 1.732 + 0.008;
    const cols = Math.floor((xMax - xMin) / dx) + 1;
    const rows = Math.floor((zMax - zMin) / dz) + 1;

    let placed = 0;
    const layers = 3;
    for (let layer = 0; layer < layers && placed < count; layer += 1) {
      const y = coin.thickness / 2 + layer * (coin.thickness + 0.001);
      for (let row = 0; row < rows && placed < count; row += 1) {
        const z = zMin + row * dz;
        const offset = row % 2 === 0 ? 0 : dx / 2;
        for (let col = 0; col < cols && placed < count; col += 1) {
          const x = xMin + offset + col * dx;
          if (x > xMax) continue;
          const index = this.free.pop();
          if (index === undefined) return placed;
          this.place(
            index,
            {
              x: x + (this.rng() - 0.5) * 0.002,
              y,
              z: z + (this.rng() - 0.5) * 0.002,
            },
            false,
          );
          placed += 1;
        }
      }
    }
    return placed;
  }

  reset(seed = 1): void {
    for (const coin of this.coins) {
      if (coin.state !== 'hidden') this.despawn(coin.index);
    }
    this.free.length = 0;
    this.freeGiant.length = 0;
    for (const coin of this.coins) {
      if (coin.index < machineConfig.pool.live) this.free.push(coin.index);
      else this.freeGiant.push(coin.index);
    }
    this.prefill(seed);
  }

  /** Consumes a settled split coin and places four normals in a 2×2 cluster. */
  private split(coin: Coin): boolean {
    const { bed, coin: coinConfig, bonus } = machineConfig;
    if (this.free.length < 3) {
      // No room for the cluster: consume the bonus and pay the fallback.
      this.despawn(coin.index);
      return false;
    }

    const local = worldToLocal(coin.body.translation());
    const { spacing, lift } = bonus.split;
    const xLimit = bed.width / 2 - coinConfig.radius - 0.005;
    const zLimit = bed.depth / 2 - coinConfig.radius - 0.005;
    this.despawn(coin.index);

    for (const [dx, dz] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ]) {
      const index = this.free.pop();
      if (index === undefined) break;
      this.place(
        index,
        {
          x: Math.max(-xLimit, Math.min(xLimit, local.x + dx * spacing)),
          y: local.y + lift,
          z: Math.max(-zLimit, Math.min(zLimit, local.z + dz * spacing)),
        },
        false,
      );
    }
    return true;
  }

  /** Giant tokens are never left on the pusher top or under the fixed roof. */
  private relocateGiant(coin: Coin): void {
    const local = worldToLocal(coin.body.translation());
    this.place(
      coin.index,
      {
        x: Math.max(-0.3, Math.min(0.3, local.x)),
        y: machineConfig.drop.height,
        z: 0.2,
      },
      false,
      { size: 'giant', value: machineConfig.bonus.giant.value },
    );
  }

  private place(
    index: number,
    local: Vec3,
    isDrop: boolean,
    options: PlaceOptions = {},
  ): void {
    const coin = this.coins[index];
    const p = localToWorld(local);
    coin.size = options.size ?? (index >= machineConfig.pool.live ? 'giant' : 'normal');
    coin.kind = options.kind ?? 'normal';
    coin.value = options.value ?? 1;
    coin.effectFired = false;
    coin.restTime = 0;
    coin.body.setBodyType(RAPIER.RigidBodyType.Dynamic, false);
    coin.body.setTranslation(p, false);
    coin.body.setRotation(groupQuaternion, false);
    coin.body.setLinvel({ x: 0, y: 0, z: 0 }, false);
    coin.body.setAngvel({ x: 0, y: 0, z: 0 }, false);
    coin.body.setGravityScale(1, false);
    coin.collider.setEnabled(true);
    coin.collider.setFriction(machineConfig.coin.friction);
    coin.body.setAngularDamping(machineConfig.coin.angularDamping);
    coin.body.setLinearDamping(machineConfig.coin.linearDamping);
    coin.state = 'live';
    coin.despawnTimer = 0;
    coin.ccdUntil = 0;
    coin.stuckTime = 0;
    if (!isDrop) coin.body.enableCcd(false);
    coin.body.wakeUp();
  }

  private despawn(index: number): void {
    const coin = this.coins[index];
    coin.state = 'hidden';
    coin.collider.setEnabled(false);
    coin.body.setGravityScale(0, false);
    coin.body.setLinvel({ x: 0, y: 0, z: 0 }, false);
    coin.body.setAngvel({ x: 0, y: 0, z: 0 }, false);
    coin.body.setTranslation(HIDDEN_POSITION, false);
    coin.body.enableCcd(false);
    coin.body.sleep();
    coin.despawnTimer = 0;
    coin.ccdUntil = 0;
    coin.stuckTime = 0;
    coin.restTime = 0;
    coin.effectFired = false;
    if (index < machineConfig.pool.live) this.free.push(index);
    else this.freeGiant.push(index);
  }
}
