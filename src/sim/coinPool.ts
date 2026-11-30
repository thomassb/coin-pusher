import RAPIER from '@dimforge/rapier3d-compat';
import type { Collider, RigidBody, World } from '@dimforge/rapier3d-compat';
import { machineConfig } from '../config/machineConfig';
import { groupQuaternion, localToWorld, worldToLocal, type Vec3 } from './layout';
import { mulberry32 } from './rng';

export type CoinState = 'hidden' | 'live' | 'won' | 'lost';

export interface Coin {
  readonly index: number;
  readonly body: RigidBody;
  readonly collider: Collider;
  state: CoinState;
  despawnTimer: number;
  ccdUntil: number;
  stuckTime: number;
}

export interface PoolScore {
  won: number;
  lost: number;
}

const HIDDEN_POSITION = { x: 0, y: -5, z: 0 };

/**
 * Fixed pool of coin bodies. Renderer-free: the pool owns Rapier bodies and a
 * stable instance index; `CoinRenderer` owns the matrices.
 */
export class CoinPool {
  readonly coins: Coin[] = [];
  private readonly free: number[] = [];
  private rng = mulberry32(1);

  constructor(world: World) {
    const { coin, pool } = machineConfig;

    for (let index = 0; index < pool.live; index += 1) {
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(HIDDEN_POSITION.x, HIDDEN_POSITION.y, HIDDEN_POSITION.z)
          .setLinearDamping(coin.linearDamping)
          .setAngularDamping(coin.angularDamping)
          .setGravityScale(0)
          .setCcdEnabled(false),
      );
      const edge = coin.edgeRadius;
      const collider = world.createCollider(
        RAPIER.ColliderDesc.roundCylinder(
          coin.thickness / 2 - edge,
          coin.radius - edge,
          edge,
        )
          .setDensity(coin.density)
          .setFriction(coin.friction)
          .setRestitution(coin.restitution)
          .setEnabled(false),
        body,
      );
      body.sleep();
      this.coins.push({
        index,
        body,
        collider,
        state: 'hidden',
        despawnTimer: 0,
        ccdUntil: 0,
        stuckTime: 0,
      });
      this.free.push(index);
    }
  }

  get freeCount(): number {
    return this.free.length;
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

  drop(aimX: number, simTime: number): Coin | null {
    const { drop, coin } = machineConfig;
    const index = this.free.pop();
    if (index === undefined) return null;

    const clamped = Math.max(-drop.aimRange, Math.min(drop.aimRange, aimX));
    this.place(index, { x: clamped, y: drop.height, z: drop.z }, true);

    const dropped = this.coins[index];
    dropped.ccdUntil = simTime + coin.ccdSeconds;
    dropped.body.enableCcd(true);
    return dropped;
  }

  /**
   * Advances timers and scoring. Returns the coins that entered the tray or a
   * gutter during this step; credits are applied by `Simulation`.
   */
  step(
    deltaSeconds: number,
    simTime: number,
    pusherFaceZ: number,
    scoringEnabled: boolean,
  ): PoolScore {
    const { bed, tray, pusher } = machineConfig;
    const halfDepth = bed.depth / 2;
    const pusherRear = pusherFaceZ - pusher.depth;
    let won = 0;
    let lost = 0;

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
        } else {
          coin.state = 'lost';
          coin.despawnTimer = 0.8;
          lost += 1;
        }
        continue;
      }

      const local = worldToLocal(p);
      const onPusherTop =
        local.y > pusher.height + 0.005 &&
        local.z <= pusherFaceZ + 0.02 &&
        local.z >= pusherRear - 0.02 &&
        Math.abs(local.x) <= pusher.width / 2;

      if (!onPusherTop) {
        coin.stuckTime = 0;
        continue;
      }

      const v = coin.body.linvel();
      if (v.x * v.x + v.y * v.y + v.z * v.z > 0.0004) {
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
        );
      }
    }

    return { won, lost };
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
        local.y > pusher.height - 0.02 && local.z <= halfDepth;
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
    for (const coin of this.coins) this.free.push(coin.index);
    this.prefill(seed);
  }

  private place(index: number, local: Vec3, isDrop: boolean): void {
    const coin = this.coins[index];
    const p = localToWorld(local);
    coin.body.setTranslation(p, false);
    coin.body.setRotation(groupQuaternion, false);
    coin.body.setLinvel({ x: 0, y: 0, z: 0 }, false);
    coin.body.setAngvel({ x: 0, y: 0, z: 0 }, false);
    coin.body.setGravityScale(1, false);
    coin.collider.setEnabled(true);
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
    this.free.push(index);
  }
}
