import * as THREE from 'three';
import { machineConfig } from '../config/machineConfig';
import type { CoinPool } from '../sim/coinPool';

/** One instanced mesh for the whole pool; hidden coins get a zero-scale matrix. */
export class CoinRenderer {
  readonly mesh: THREE.InstancedMesh;
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly quaternion = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3();

  constructor(scene: THREE.Scene, pool: CoinPool) {
    const { coin } = machineConfig;
    const geometry = new THREE.CylinderGeometry(coin.radius, coin.radius, coin.thickness, 32, 1);
    const material = new THREE.MeshStandardMaterial({
      color: 0xd7a94a,
      roughness: 0.28,
      metalness: 0.9,
    });

    this.mesh = new THREE.InstancedMesh(geometry, material, pool.coins.length);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    this.sync(pool);
  }

  sync(pool: CoinPool): void {
    for (const coin of pool.coins) {
      if (coin.state === 'hidden') {
        this.matrix.makeScale(0, 0, 0);
      } else {
        const translation = coin.body.translation();
        const rotation = coin.body.rotation();
        this.position.set(translation.x, translation.y, translation.z);
        this.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
        this.matrix.compose(this.position, this.quaternion, this.scale.set(1, 1, 1));
      }
      this.mesh.setMatrixAt(coin.index, this.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    const material = this.mesh.material;
    if (Array.isArray(material)) {
      for (const item of material) item.dispose();
    } else {
      material.dispose();
    }
    this.mesh.removeFromParent();
    this.mesh.dispose();
  }
}
