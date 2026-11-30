import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export interface Stage {
  scene: THREE.Scene;
  dispose(): void;
}

export interface StageOptions {
  /** Shadow map resolution for the key light. */
  shadowMapSize?: number;
}

/**
 * Scene contents for M0: camera-ready lighting, environment reflections and
 * the bed placeholder. M1 grows this into the full machine.
 */
export function createStage(renderer: THREE.WebGLRenderer, options: StageOptions = {}): Stage {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a1018);
  scene.fog = new THREE.Fog(0x0a1018, 3.5, 9);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const envTarget = pmrem.fromScene(room, 0.04);
  scene.environment = envTarget.texture;
  scene.environmentIntensity = 0.35;
  room.dispose();
  pmrem.dispose();

  const hemi = new THREE.HemisphereLight(0xbfd8ff, 0x2a1c12, 0.7);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xfff0d8, 2.6);
  key.position.set(1.1, 1.9, 1.2);
  key.castShadow = true;
  const shadowMapSize = options.shadowMapSize ?? 1024;
  key.shadow.mapSize.set(shadowMapSize, shadowMapSize);
  key.shadow.camera.left = -0.9;
  key.shadow.camera.right = 0.9;
  key.shadow.camera.top = 1.0;
  key.shadow.camera.bottom = -0.9;
  key.shadow.camera.near = 0.4;
  key.shadow.camera.far = 4.5;
  key.shadow.bias = -0.0005;
  key.shadow.normalBias = 0.01;
  scene.add(key);

  const rim = new THREE.DirectionalLight(0x6ea8d8, 0.9);
  rim.position.set(-1.4, 0.9, -1.0);
  scene.add(rim);

  const grid = new THREE.GridHelper(6, 30, 0x1d3350, 0x132236);
  grid.position.y = -0.55;
  scene.add(grid);

  const gridMaterials = Array.isArray(grid.material) ? grid.material : [grid.material];

  return {
    scene,
    dispose(): void {
      grid.geometry.dispose();
      for (const material of gridMaterials) material.dispose();
      envTarget.dispose();
      scene.environment = null;
      scene.clear();
    },
  };
}
