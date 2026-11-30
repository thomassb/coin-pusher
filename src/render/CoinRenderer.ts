import * as THREE from 'three';
import { machineConfig } from '../config/machineConfig';
import type { BonusKind, CoinKind } from '../sim/bonus';
import type { CoinPool } from '../sim/coinPool';

const BONUS_COLORS: Record<CoinKind | 'giant' | 'hidden', number> = {
  normal: 0xd7a94a,
  hidden: 0xd7a94a,
  giant: 0xa4e04a,
  split: 0x35c9b8,
  multiplier: 0xe0364f,
  triple: 0x8d5cff,
  overdrive: 0xff8a3d,
  shield: 0x5cb8ff,
  quake: 0xff4fd8,
};

const BONUS_GLYPHS: Record<BonusKind, string> = {
  split: '4',
  multiplier: 'x5',
  triple: '3',
  overdrive: '>>',
  shield: '[]',
  quake: '~',
  giant: 'O',
};

function glyphTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext('2d');
  if (context) {
    context.font = 'bold 40px "Segoe UI", system-ui, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.lineWidth = 7;
    context.strokeStyle = 'rgba(6, 10, 16, 0.92)';
    context.strokeText(text, 32, 34);
    context.fillStyle = '#ffffff';
    context.fillText(text, 32, 34);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * One instanced mesh for the whole pool; hidden coins get a zero-scale matrix.
 * Bonus coins are tinted per kind and get a floating glyph sprite, so a bonus
 * is never communicated by colour alone.
 */
export class CoinRenderer {
  readonly mesh: THREE.InstancedMesh;
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly quaternion = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3();
  private readonly color = new THREE.Color();
  private readonly looks = new Map<number, string>();
  private readonly glyphs: THREE.Sprite[] = [];
  private readonly glyphMaterials = new Map<BonusKind, THREE.SpriteMaterial>();
  private readonly glyphTextures: THREE.Texture[] = [];

  constructor(scene: THREE.Scene, pool: CoinPool) {
    const { coin } = machineConfig;
    const geometry = new THREE.CylinderGeometry(coin.radius, coin.radius, coin.thickness, 32, 1);
    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.28,
      metalness: 0.9,
    });

    this.mesh = new THREE.InstancedMesh(geometry, material, pool.coins.length);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);

    for (let i = 0; i < 10; i += 1) {
      const sprite = new THREE.Sprite();
      sprite.visible = false;
      sprite.renderOrder = 5;
      this.glyphs.push(sprite);
      scene.add(sprite);
    }

    this.sync(pool);
  }

  sync(pool: CoinPool): void {
    let colorsChanged = false;
    let glyphIndex = 0;

    for (const coin of pool.coins) {
      if (coin.state === 'hidden') {
        this.matrix.makeScale(0, 0, 0);
      } else {
        const translation = coin.body.translation();
        const rotation = coin.body.rotation();
        const size = coin.size === 'giant' ? machineConfig.bonus.giant.scale : 1;
        this.position.set(translation.x, translation.y, translation.z);
        this.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
        this.matrix.compose(this.position, this.quaternion, this.scale.set(size, size, size));
      }
      this.mesh.setMatrixAt(coin.index, this.matrix);

      const look =
        coin.state === 'hidden'
          ? 'hidden'
          : coin.size === 'giant'
            ? 'giant'
            : coin.kind;
      if (this.looks.get(coin.index) !== look) {
        this.looks.set(coin.index, look);
        this.color.setHex(BONUS_COLORS[look]);
        this.mesh.setColorAt(coin.index, this.color);
        colorsChanged = true;
      }

      if (coin.state !== 'hidden' && coin.kind !== 'normal') {
        const sprite = this.glyphs[glyphIndex];
        if (sprite) {
          const t = coin.body.translation();
          sprite.material = this.glyphMaterial(coin.kind);
          sprite.position.set(t.x, t.y + 0.075, t.z);
          sprite.scale.setScalar(0.07);
          sprite.visible = true;
          glyphIndex += 1;
        }
      }
    }

    for (let i = glyphIndex; i < this.glyphs.length; i += 1) {
      this.glyphs[i].visible = false;
    }

    this.mesh.instanceMatrix.needsUpdate = true;
    if (colorsChanged && this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  private glyphMaterial(kind: BonusKind): THREE.SpriteMaterial {
    let material = this.glyphMaterials.get(kind);
    if (!material) {
      const texture = glyphTexture(BONUS_GLYPHS[kind]);
      this.glyphTextures.push(texture);
      material = new THREE.SpriteMaterial({
        map: texture,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      });
      this.glyphMaterials.set(kind, material);
    }
    return material;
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

    for (const texture of this.glyphTextures) texture.dispose();
    for (const material of this.glyphMaterials.values()) material.dispose();
    for (const sprite of this.glyphs) sprite.removeFromParent();
    this.glyphs.length = 0;
  }
}
