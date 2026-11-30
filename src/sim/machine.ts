import RAPIER from '@dimforge/rapier3d-compat';
import type { Collider, RigidBody, World } from '@dimforge/rapier3d-compat';
import { machineConfig } from '../config/machineConfig';
import { groupQuaternion, localToWorld } from './layout';
import { pusherCenterLocal, pusherHullPoints } from './pusher';

export interface MachineBodies {
  pusher: RigidBody;
  /** Disabled gutter gates, raised by the shield bonus. */
  shieldGates: [Collider, Collider];
}

/** Builds the static machine and the kinematic pusher in the tilted world frame. */
export function buildMachine(world: World): MachineBodies {
  const { bed, wall, lip, tray, divider, gutter, pusher } = machineConfig;
  const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());

  const addBox = (
    hx: number,
    hy: number,
    hz: number,
    localX: number,
    localY: number,
    localZ: number,
    friction: number = bed.friction,
  ): void => {
    const p = localToWorld({ x: localX, y: localY, z: localZ });
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(hx, hy, hz)
        .setTranslation(p.x, p.y, p.z)
        .setRotation(groupQuaternion)
        .setFriction(friction),
      fixed,
    );
  };

  const halfWidth = bed.width / 2;
  const halfDepth = bed.depth / 2;
  const trayBackZ = halfDepth - tray.mouthDepth;
  const trayFloorDepth = tray.depth + tray.mouthDepth;
  const trayCenterZ = trayBackZ + trayFloorDepth / 2;
  const trayHalfDepth = trayFloorDepth / 2;
  const trayHalfHeight = -tray.floorY / 2;
  // The outer tray walls take side pressure from a full gutter; 30 mm can be
  // pushed through by a stacked coin, so use the configured outer wall.
  const trayWall = tray.wallThickness;

  // Bed and side/back walls.
  addBox(halfWidth, bed.thickness / 2, halfDepth, 0, -bed.thickness / 2, 0);
  addBox(
    wall.thickness / 2,
    wall.height / 2,
    halfDepth,
    halfWidth + wall.thickness / 2,
    wall.height / 2,
    0,
  );
  addBox(
    wall.thickness / 2,
    wall.height / 2,
    halfDepth,
    -(halfWidth + wall.thickness / 2),
    wall.height / 2,
    0,
  );
  addBox(
    halfWidth + wall.thickness,
    wall.height / 2,
    wall.thickness / 2,
    0,
    wall.height / 2,
    -halfDepth - wall.thickness / 2,
  );

  // Front lip only spans the paying tray; the gutters are open.
  if (lip.height > 0) {
    addBox(
      tray.halfWidth,
      lip.height / 2,
      lip.depth / 2,
      0,
      lip.height / 2,
      halfDepth - lip.depth / 2,
      0.4,
    );
  }

  // Tray/gutter floor, front wall and outer side walls.
  addBox(halfWidth, wall.thickness / 2, trayHalfDepth, 0, tray.floorY - wall.thickness / 2, trayCenterZ);
  addBox(halfWidth, trayHalfHeight, wall.thickness / 2, 0, tray.floorY / 2, halfDepth + tray.depth + wall.thickness / 2);
  addBox(
    trayWall / 2,
    trayHalfHeight,
    trayHalfDepth,
    halfWidth + trayWall / 2,
    tray.floorY / 2,
    trayCenterZ,
  );
  addBox(
    trayWall / 2,
    trayHalfHeight,
    trayHalfDepth,
    -(halfWidth + trayWall / 2),
    tray.floorY / 2,
    trayCenterZ,
  );

  // Dividers between the tray and the two losing gutters.
  addBox(
    divider.thickness / 2,
    trayHalfHeight,
    trayHalfDepth,
    tray.halfWidth + divider.thickness / 2,
    tray.floorY / 2,
    trayCenterZ,
  );
  addBox(
    divider.thickness / 2,
    trayHalfHeight,
    trayHalfDepth,
    -(tray.halfWidth + divider.thickness / 2),
    tray.floorY / 2,
    trayCenterZ,
  );

  // Fixed top over the pusher's rear travel. Its front edge sits at the
  // retracted face, leaving the drop zone open. A top just above the pusher
  // scrapes a mistimed coin forward off the front as the pusher retracts.
  const roofFrontZ = pusher.faceMinZ;
  const roofRearZ = pusher.faceMinZ - pusher.depth;
  const roofBottomY = pusher.height + pusher.roofGap;
  addBox(
    pusher.width / 2,
    pusher.roofThickness / 2,
    (roofFrontZ - roofRearZ) / 2,
    0,
    roofBottomY + pusher.roofThickness / 2,
    (roofFrontZ + roofRearZ) / 2,
    0.3,
  );

  const start = localToWorld(pusherCenterLocal(0));
  const pusherBody = world.createRigidBody(
    RAPIER.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(start.x, start.y, start.z)
      .setRotation(groupQuaternion),
  );
  const hull = RAPIER.ColliderDesc.convexHull(pusherHullPoints());
  const pusherCollider = hull ?? RAPIER.ColliderDesc.cuboid(
    pusher.width / 2,
    pusher.height / 2,
    pusher.depth / 2,
  );
  world.createCollider(pusherCollider.setFriction(0.55).setRestitution(0.05), pusherBody);

  // Gutter gates stay disabled until the shield bonus raises them. They sit
  // across the gutter mouths so a coin at the front edge bounces back onto
  // the bed instead of dropping into a losing corner.
  const { shield } = machineConfig.bonus;
  const gateX = tray.halfWidth + divider.thickness + gutter.width / 2;
  const gateHalfWidth = gutter.width / 2;
  const gateY = shield.gateHeight / 2;
  const gateZ = halfDepth + 0.005;
  const gateHalfDepth = 0.015;
  const makeGate = (x: number): Collider => {
    const p = localToWorld({ x, y: gateY, z: gateZ });
    return world.createCollider(
      RAPIER.ColliderDesc.cuboid(gateHalfWidth, gateY, gateHalfDepth)
        .setTranslation(p.x, p.y, p.z)
        .setRotation(groupQuaternion)
        .setFriction(0.2)
        .setRestitution(0.1)
        .setEnabled(false),
      fixed,
    );
  };

  return {
    pusher: pusherBody,
    shieldGates: [makeGate(gateX), makeGate(-gateX)],
  };
}
