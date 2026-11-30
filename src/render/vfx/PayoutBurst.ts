import * as THREE from 'three';

interface Burst {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  readonly positions: THREE.BufferAttribute;
  readonly velocities: Float32Array;
  age: number;
  readonly life: number;
}

export interface BurstOptions {
  color?: number;
  count?: number;
  life?: number;
  size?: number;
  /** Multiplier for the initial spread; 1 matches the payout burst. */
  speed?: number;
}

/** Short additive spark burst when coins enter the tray or a bonus fires. */
export class PayoutBurst {
  private readonly bursts: Burst[] = [];
  private readonly scene: THREE.Scene;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  play(origin: THREE.Vector3, options: BurstOptions = {}): void {
    const count = options.count ?? 28;
    const speed = options.speed ?? 1;
    const life = options.life ?? 0.85;
    const positions = new Float32Array(count * 3);
    const velocities = new Float32Array(count * 3);

    for (let i = 0; i < count; i += 1) {
      positions[i * 3] = origin.x + (Math.random() - 0.5) * 0.22;
      positions[i * 3 + 1] = origin.y + (Math.random() - 0.5) * 0.06;
      positions[i * 3 + 2] = origin.z + (Math.random() - 0.5) * 0.1;

      velocities[i * 3] = (Math.random() - 0.5) * 0.65 * speed;
      velocities[i * 3 + 1] = (0.5 + Math.random() * 0.85) * speed;
      velocities[i * 3 + 2] = (Math.random() - 0.5) * 0.35 * speed;
    }

    const geometry = new THREE.BufferGeometry();
    const attribute = new THREE.BufferAttribute(positions, 3);
    geometry.setAttribute('position', attribute);

    const material = new THREE.PointsMaterial({
      color: options.color ?? 0xffd66b,
      size: options.size ?? 0.018,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    this.scene.add(points);
    this.bursts.push({
      points,
      positions: attribute,
      velocities,
      age: 0,
      life,
    });
  }

  update(deltaSeconds: number): void {
    for (let i = this.bursts.length - 1; i >= 0; i -= 1) {
      const burst = this.bursts[i];
      burst.age += deltaSeconds;

      const array = burst.positions.array as Float32Array;
      for (let j = 0; j < burst.positions.count; j += 1) {
        burst.velocities[j * 3 + 1] -= 1.8 * deltaSeconds;
        array[j * 3] += burst.velocities[j * 3] * deltaSeconds;
        array[j * 3 + 1] += burst.velocities[j * 3 + 1] * deltaSeconds;
        array[j * 3 + 2] += burst.velocities[j * 3 + 2] * deltaSeconds;
      }
      burst.positions.needsUpdate = true;
      burst.points.material.opacity = Math.max(0, 1 - burst.age / burst.life);

      if (burst.age >= burst.life) {
        this.scene.remove(burst.points);
        burst.points.geometry.dispose();
        burst.points.material.dispose();
        this.bursts.splice(i, 1);
      }
    }
  }

  dispose(): void {
    for (const burst of this.bursts) {
      this.scene.remove(burst.points);
      burst.points.geometry.dispose();
      burst.points.material.dispose();
    }
    this.bursts.length = 0;
  }
}
