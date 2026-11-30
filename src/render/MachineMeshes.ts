import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { machineConfig } from '../config/machineConfig';
import { modeConfig } from '../sim/modes';
import { slopeRad } from '../sim/layout';
import { pusherHullPoints } from '../sim/pusher';

export interface MachineMeshes {
  readonly group: THREE.Group;
  updatePusher(faceZ: number): void;
  updateFeederSlot(index: number): void;
  /** 0 = gutter gates hidden, 1 = fully raised shield. */
  updateShield(amount: number): void;
  /** 0 = chrome pusher, 1 = overdrive glow. */
  updateOverdrive(amount: number): void;
  /** Tower mode base ring. */
  setTowerBase(visible: boolean): void;
  dispose(): void;
}

function box(
  parent: THREE.Object3D,
  material: THREE.Material,
  width: number,
  height: number,
  depth: number,
  x: number,
  y: number,
  z: number,
  options: { castShadow?: boolean; receiveShadow?: boolean } = {},
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = options.castShadow ?? true;
  mesh.receiveShadow = options.receiveShadow ?? true;
  parent.add(mesh);
  return mesh;
}

export function createMachineMeshes(): MachineMeshes {
  const { bed, wall, lip, tray, divider, gutter, pusher, machine, drop, coin, bonus } =
    machineConfig;
  const group = new THREE.Group();
  group.rotation.x = slopeRad;

  const bedMat = new THREE.MeshStandardMaterial({
    color: 0x0d3b2e,
    roughness: 0.9,
    metalness: 0.04,
  });
  const tealMat = new THREE.MeshStandardMaterial({
    color: 0x15545e,
    roughness: 0.42,
    metalness: 0.28,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x07171c,
    roughness: 0.78,
    metalness: 0.08,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xb98a3a,
    roughness: 0.26,
    metalness: 0.9,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xcbd6df,
    roughness: 0.18,
    metalness: 0.95,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x9fe8f0,
    roughness: 0.06,
    metalness: 0,
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const halfWidth = bed.width / 2;
  const halfDepth = bed.depth / 2;
  const wallX = halfWidth + wall.thickness / 2;
  const backZ = -halfDepth - wall.thickness / 2;
  const trayBackZ = halfDepth - tray.mouthDepth;
  const trayFloorDepth = tray.depth + tray.mouthDepth;
  const trayCenterZ = trayBackZ + trayFloorDepth / 2;
  const trayFrontZ = halfDepth + tray.depth + wall.thickness / 2;
  const trayHeight = -tray.floorY;
  const trayWall = tray.wallThickness;
  const trayWallX = halfWidth + trayWall / 2;

  // Bed and side/back walls.
  box(group, bedMat, bed.width, bed.thickness, bed.depth, 0, -bed.thickness / 2, 0);
  box(group, glassMat, wall.thickness, wall.height, bed.depth, wallX, wall.height / 2, 0, {
    castShadow: false,
  });
  box(group, glassMat, wall.thickness, wall.height, bed.depth, -wallX, wall.height / 2, 0, {
    castShadow: false,
  });
  box(group, tealMat, bed.width + wall.thickness * 2, wall.height, wall.thickness, 0, wall.height / 2, backZ);

  // Brass frame rails and corner posts.
  box(group, brassMat, wall.thickness + 0.01, 0.02, bed.depth, wallX, wall.height + 0.01, 0);
  box(group, brassMat, wall.thickness + 0.01, 0.02, bed.depth, -wallX, wall.height + 0.01, 0);
  box(group, brassMat, bed.width + wall.thickness * 2 + 0.02, 0.02, wall.thickness + 0.01, 0, wall.height + 0.01, backZ);
  for (const x of [-wallX, wallX]) {
    for (const z of [backZ, halfDepth]) {
      box(group, brassMat, wall.thickness + 0.01, wall.height + 0.02, wall.thickness + 0.01, x, (wall.height + 0.02) / 2, z);
    }
  }

  // Front lip: paying tray only; the gutters stay open.
  if (lip.height > 0) {
    box(group, brassMat, tray.halfWidth * 2, lip.height, lip.depth, 0, lip.height / 2, halfDepth - lip.depth / 2);
  }

  // Tray/gutter floor, front glass and outer side walls.
  box(group, darkMat, bed.width, wall.thickness, trayFloorDepth, 0, tray.floorY - wall.thickness / 2, trayCenterZ);
  box(group, glassMat, bed.width, trayHeight, wall.thickness, 0, tray.floorY / 2, trayFrontZ, {
    castShadow: false,
  });
  box(group, tealMat, trayWall, trayHeight, trayFloorDepth, trayWallX, tray.floorY / 2, trayCenterZ);
  box(group, tealMat, trayWall, trayHeight, trayFloorDepth, -trayWallX, tray.floorY / 2, trayCenterZ);
  box(group, brassMat, bed.width + 0.02, 0.02, wall.thickness + 0.01, 0, 0.01, trayFrontZ);

  // Dividers between tray and gutters.
  for (const x of [tray.halfWidth + divider.thickness / 2, -(tray.halfWidth + divider.thickness / 2)]) {
    box(group, brassMat, divider.thickness, trayHeight, trayFloorDepth, x, tray.floorY / 2, trayCenterZ);
  }

  // Gutter shields: an always-visible emitter strip with a translucent panel
  // that rises when the shield bonus is active. Matches the disabled colliders
  // in machine.ts, so the visual and physics gates occupy the same space.
  const shieldMat = new THREE.MeshStandardMaterial({
    color: 0x5cb8ff,
    emissive: 0x5cb8ff,
    emissiveIntensity: 0.7,
    roughness: 0.18,
    metalness: 0.1,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const shieldEmitterMat = new THREE.MeshStandardMaterial({
    color: 0x0a2a3a,
    emissive: 0x5cb8ff,
    emissiveIntensity: 0,
    roughness: 0.4,
    metalness: 0.6,
  });
  const shieldPanels: THREE.Mesh[] = [];
  const gateHeight = bonus.shield.gateHeight;
  const gateX = tray.halfWidth + divider.thickness + gutter.width / 2;
  const gateZ = halfDepth + 0.005;
  for (const x of [gateX, -gateX]) {
    box(
      group,
      shieldEmitterMat,
      gutter.width + 0.016,
      0.008,
      0.03,
      x,
      0.004,
      gateZ,
      { castShadow: false, receiveShadow: false },
    );

    const panel = new THREE.Mesh(
      new THREE.BoxGeometry(gutter.width, gateHeight, 0.006),
      shieldMat,
    );
    panel.position.set(x, gateHeight / 2, gateZ);
    panel.castShadow = false;
    panel.receiveShadow = false;
    panel.visible = false;
    panel.name = 'shield-gate';
    group.add(panel);
    shieldPanels.push(panel);
  }

  // Tower mode: a brass ring marks the cleared base.
  const towerMat = new THREE.MeshStandardMaterial({
    color: 0xf2c14e,
    emissive: 0xf2c14e,
    emissiveIntensity: 0.6,
    roughness: 0.3,
    metalness: 0.7,
  });
  const towerBase = new THREE.Mesh(
    new THREE.TorusGeometry(modeConfig.tower.base.radius, 0.004, 8, 48),
    towerMat,
  );
  towerBase.rotation.x = -Math.PI / 2;
  towerBase.position.set(
    modeConfig.tower.base.x,
    0.003,
    modeConfig.tower.base.z,
  );
  towerBase.visible = false;
  towerBase.castShadow = false;
  towerBase.receiveShadow = false;
  group.add(towerBase);

  // Plinth under the bed and a cabinet under the tray.
  box(group, darkMat, bed.width + wall.thickness * 2 + 0.04, machine.baseHeight, bed.depth + wall.thickness * 2 + 0.04, 0, -bed.thickness - machine.baseHeight / 2, 0);
  box(group, darkMat, bed.width + wall.thickness * 2 + 0.02, machine.baseHeight, trayFloorDepth + 0.06, 0, tray.floorY - machine.baseHeight / 2, trayCenterZ);

  // Fixed top over the rear travel. The open front edge is the drop zone; a
  // mistimed coin is scraped off the pusher top as it retracts under this.
  const roofFrontZ = pusher.faceMinZ;
  const roofRearZ = pusher.faceMinZ - pusher.depth;
  const roofCenterZ = (roofFrontZ + roofRearZ) / 2;
  const roofDepth = roofFrontZ - roofRearZ;
  const roofBottomY = pusher.height + pusher.roofGap;
  box(
    group,
    glassMat,
    pusher.width,
    pusher.roofThickness,
    roofDepth,
    0,
    roofBottomY + pusher.roofThickness / 2,
    roofCenterZ,
    { castShadow: false },
  );
  box(group, brassMat, pusher.width + 0.02, 0.012, 0.02, 0, roofBottomY + pusher.roofThickness, roofFrontZ);
  box(group, brassMat, pusher.width + 0.02, 0.012, 0.02, 0, roofBottomY + pusher.roofThickness, roofRearZ);

  // Visual feeder: a brass upper slide with two open chutes. The selected
  // slot ring lights up. This is visual-only; it has no colliders.
  const feederY = drop.height + 0.06;
  const feederRailY = feederY + 0.015;
  const feederBackZ = drop.z - 0.14;
  const feederFrontZ = drop.z + 0.06;
  const feederHalfWidth = 0.22;
  const slotMaterials: THREE.MeshStandardMaterial[] = [];
  for (const slot of drop.slots) {
    const slotMaterial = new THREE.MeshStandardMaterial({
      color: 0xb98a3a,
      roughness: 0.25,
      metalness: 0.9,
      emissive: 0x000000,
      emissiveIntensity: 0,
    });
    slotMaterials.push(slotMaterial);

    const bezel = new THREE.Mesh(
      new THREE.TorusGeometry(coin.radius * 1.08, 0.006, 8, 28),
      slotMaterial,
    );
    bezel.rotation.x = -Math.PI / 2;
    bezel.position.set(slot.x, feederY, drop.z);
    bezel.castShadow = false;
    group.add(bezel);

    const chute = new THREE.Mesh(
      new THREE.CylinderGeometry(
        coin.radius * 1.22,
        coin.radius * 1.05,
        0.058,
        24,
        1,
        true,
      ),
      tealMat,
    );
    chute.position.set(slot.x, drop.height + 0.029, drop.z);
    chute.castShadow = false;
    chute.receiveShadow = false;
    group.add(chute);
  }
  box(group, brassMat, feederHalfWidth * 2 + 0.02, 0.018, 0.018, 0, feederRailY, feederBackZ);
  box(group, brassMat, feederHalfWidth * 2 + 0.02, 0.014, 0.014, 0, feederRailY, feederFrontZ);
  for (const x of [-feederHalfWidth, feederHalfWidth]) {
    box(
      group,
      brassMat,
      0.016,
      0.016,
      feederFrontZ - feederBackZ,
      x,
      feederRailY,
      (feederFrontZ + feederBackZ) / 2,
    );
  }
  box(
    group,
    darkMat,
    feederHalfWidth * 2 - 0.02,
    0.006,
    0.06,
    0,
    feederY - 0.004,
    feederBackZ + 0.04,
  );

  // Pusher: the same convex hull as the collider, so the visual and physics
  // cannot disagree and clip.
  const pusherGroup = new THREE.Group();
  pusherGroup.position.set(0, pusher.height / 2, pusher.faceMinZ - pusher.depth / 2);
  group.add(pusherGroup);

  const hullPoints = pusherHullPoints();
  const hullVectors: THREE.Vector3[] = [];
  for (let i = 0; i < hullPoints.length; i += 3) {
    hullVectors.push(
      new THREE.Vector3(hullPoints[i], hullPoints[i + 1], hullPoints[i + 2]),
    );
  }
  const pusherHull = new THREE.Mesh(new ConvexGeometry(hullVectors), chromeMat);
  pusherHull.castShadow = true;
  pusherHull.receiveShadow = true;
  pusherGroup.add(pusherHull);

  const updatePusher = (faceZ: number): void => {
    pusherGroup.position.z = faceZ - pusher.depth / 2;
  };

  const updateFeederSlot = (index: number): void => {
    slotMaterials.forEach((material, i) => {
      const selected = i === index;
      material.color.setHex(selected ? 0x7fe8ff : 0xb98a3a);
      material.emissive.setHex(selected ? 0x2bd6e8 : 0x000000);
      material.emissiveIntensity = selected ? 1.5 : 0;
    });
  };

  const updateShield = (amount: number): void => {
    const t = Math.max(0, Math.min(1, amount));
    for (const panel of shieldPanels) {
      panel.visible = t > 0.01;
      panel.scale.y = Math.max(0.001, t);
      panel.position.y = (gateHeight * t) / 2;
    }
    shieldMat.opacity = 0.2 + t * 0.4;
    shieldEmitterMat.emissiveIntensity = t * 1.8;
  };

  const updateOverdrive = (amount: number): void => {
    chromeMat.emissive.setHex(0xff8a3d);
    chromeMat.emissiveIntensity = Math.max(0, Math.min(1, amount)) * 0.6;
  };

  const setTowerBase = (visible: boolean): void => {
    towerBase.visible = visible;
  };

  return {
    group,
    updatePusher,
    updateFeederSlot,
    updateShield,
    updateOverdrive,
    setTowerBase,
    dispose(): void {
      const materials = new Set<THREE.Material>();
      group.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        object.geometry.dispose();
        const material = object.material;
        if (Array.isArray(material)) {
          for (const item of material) materials.add(item);
        } else {
          materials.add(material);
        }
      });
      for (const material of materials) material.dispose();
      group.clear();
      group.removeFromParent();
    },
  };
}
