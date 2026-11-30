import * as THREE from 'three';
import { machineConfig } from '../config/machineConfig';

/**
 * Ghost coin at the chute mouth plus a landing ring on the bed. Both live in
 * the tilted machine group, so they follow the bed without extra math.
 */
export class AimOverlay {
  readonly group = new THREE.Group();
  private readonly ghost: THREE.Mesh;
  private readonly ring: THREE.Mesh;
  private readonly ghostMaterial: THREE.MeshBasicMaterial;
  private readonly ringMaterial: THREE.MeshBasicMaterial;
  /** Face travel during the coin's fall, so "safe" means clear at landing. */
  private readonly fallTravel: number;
  private safe = true;

  constructor() {
    const { coin, drop, pusher, gravity } = machineConfig;
    const fallTime = Math.sqrt((2 * drop.height) / Math.abs(gravity));
    const maxFaceSpeed = (pusher.stroke / 2) * ((Math.PI * 2) / pusher.cycleSec);
    this.fallTravel = maxFaceSpeed * fallTime + 0.005;

    this.ghostMaterial = new THREE.MeshBasicMaterial({
      color: 0xffd66b,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    });
    this.ghost = new THREE.Mesh(
      new THREE.CylinderGeometry(coin.radius, coin.radius, coin.thickness, 28),
      this.ghostMaterial,
    );
    this.ghost.position.set(0, drop.height, drop.z);
    this.ghost.renderOrder = 3;

    this.ringMaterial = new THREE.MeshBasicMaterial({
      color: 0x7fe8ff,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
    });
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(coin.radius * 0.9, coin.radius * 1.35, 40),
      this.ringMaterial,
    );
    this.ring.rotation.x = -Math.PI / 2;
    // Float just above the settled prefill so the ring reads over the pile.
    this.ring.position.set(0, 0.08, drop.z);
    this.ring.renderOrder = 4;

    this.group.add(this.ghost, this.ring);
  }

  update(aimX: number, faceZ: number): void {
    this.group.visible = true;
    this.ghost.position.x = aimX;
    this.ring.position.x = aimX;

    const { coin, drop } = machineConfig;
    this.safe =
      faceZ + this.fallTravel < drop.z - coin.radius;

    this.ringMaterial.color.setHex(this.safe ? 0x7fe8ff : 0xff5b5b);
    this.ghostMaterial.color.setHex(this.safe ? 0xffd66b : 0xff8f6b);
  }

  get isSafe(): boolean {
    return this.safe;
  }

  setPulse(timeSeconds: number): void {
    if (this.safe) {
      this.ringMaterial.opacity = 0.5 + 0.25 * Math.sin(timeSeconds * 4);
      this.ghostMaterial.opacity = 0.24 + 0.08 * Math.sin(timeSeconds * 3);
    } else {
      this.ringMaterial.opacity = 0.35 + 0.15 * Math.sin(timeSeconds * 6);
      this.ghostMaterial.opacity = 0.08;
    }
  }

  dispose(): void {
    this.ghost.geometry.dispose();
    this.ghostMaterial.dispose();
    this.ring.geometry.dispose();
    this.ringMaterial.dispose();
    this.group.removeFromParent();
    this.group.clear();
  }
}

