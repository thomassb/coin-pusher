import { coinKindFromIndex, coinKindIndex, type CoinKind } from './bonus';
import type { Vec3 } from './layout';

export type SnapshotSize = 'normal' | 'giant';

/**
 * Compact wire format for one live coin:
 * [kindIndex, value, size(0 normal/1 giant), px,py,pz, qx,qy,qz,qw, vx,vy,vz, ax,ay,az].
 */
export type CoinTuple = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export interface SnapshotCoin {
  kind: CoinKind;
  value: number;
  size: SnapshotSize;
  local: Vec3;
  rotation: { x: number; y: number; z: number; w: number };
  linvel: Vec3;
  angvel: Vec3;
}

export interface MachineSnapshot {
  phase: number;
  simTime: number;
  coins: CoinTuple[];
}

const round = (value: number, digits: number): number => {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
};

export function encodeCoin(coin: SnapshotCoin): CoinTuple {
  return [
    coinKindIndex(coin.kind),
    round(coin.value, 2),
    coin.size === 'giant' ? 1 : 0,
    round(coin.local.x, 4),
    round(coin.local.y, 4),
    round(coin.local.z, 4),
    round(coin.rotation.x, 4),
    round(coin.rotation.y, 4),
    round(coin.rotation.z, 4),
    round(coin.rotation.w, 4),
    round(coin.linvel.x, 3),
    round(coin.linvel.y, 3),
    round(coin.linvel.z, 3),
    round(coin.angvel.x, 3),
    round(coin.angvel.y, 3),
    round(coin.angvel.z, 3),
  ];
}

/** Validates and normalizes one tuple; returns null for hostile data. */
export function decodeCoin(value: unknown): SnapshotCoin | null {
  if (!Array.isArray(value) || value.length !== 16) return null;
  const numbers = value.map((item) => (typeof item === 'number' ? item : Number.NaN));
  if (!numbers.every((item) => Number.isFinite(item))) return null;

  const kind = coinKindFromIndex(numbers[0]);
  if (!kind) return null;
  if (numbers[2] !== 0 && numbers[2] !== 1) return null;

  const rotation = {
    x: numbers[6],
    y: numbers[7],
    z: numbers[8],
    w: numbers[9],
  };
  const length = Math.hypot(rotation.x, rotation.y, rotation.z, rotation.w);
  if (length < 0.5 || length > 2) return null;

  return {
    kind,
    value: Math.max(0, Math.min(1000, numbers[1])),
    size: numbers[2] === 1 ? 'giant' : 'normal',
    local: { x: numbers[3], y: numbers[4], z: numbers[5] },
    rotation,
    linvel: { x: numbers[10], y: numbers[11], z: numbers[12] },
    angvel: { x: numbers[13], y: numbers[14], z: numbers[15] },
  };
}
