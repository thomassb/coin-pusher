import { machineConfig } from '../config/machineConfig';

export type BonusKind =
  | 'split'
  | 'multiplier'
  | 'triple'
  | 'overdrive'
  | 'shield'
  | 'quake'
  | 'giant';

export type CoinKind = 'normal' | BonusKind;
export type EffectKind = 'overdrive' | 'shield' | 'giant';

export const BONUS_KINDS: readonly BonusKind[] = [
  'split',
  'multiplier',
  'triple',
  'overdrive',
  'shield',
  'quake',
  'giant',
];

/** Serialization order for coin kinds in the bed snapshot. */
export const COIN_KINDS: readonly CoinKind[] = ['normal', ...BONUS_KINDS];

export function coinKindIndex(kind: CoinKind): number {
  const index = COIN_KINDS.indexOf(kind);
  return index < 0 ? 0 : index;
}

export function coinKindFromIndex(index: number): CoinKind | null {
  if (!Number.isInteger(index) || index < 0 || index >= COIN_KINDS.length) return null;
  return COIN_KINDS[index];
}

export interface BonusRoll {
  kind: BonusKind | null;
  pity: number;
}

const WEIGHT_TOTAL = BONUS_KINDS.reduce(
  (sum, kind) => sum + machineConfig.bonus.weights[kind],
  0,
);

function pickKind(rng: () => number): BonusKind {
  let ticket = rng() * WEIGHT_TOTAL;
  for (const kind of BONUS_KINDS) {
    ticket -= machineConfig.bonus.weights[kind];
    if (ticket < 0) return kind;
  }
  return BONUS_KINDS[BONUS_KINDS.length - 1];
}

/**
 * One roll per paid release. Pity forces a bonus after the configured dry
 * streak, and the bed cap resolves to a normal coin (without resetting pity).
 */
export function rollBonus(
  rng: () => number,
  pity: number,
  bonusOnBed: number,
  enabled: boolean = machineConfig.bonus.enabled,
): BonusRoll {
  const { dropChance, pityDrops, bedCap } = machineConfig.bonus;
  if (!enabled) return { kind: null, pity };

  if (bonusOnBed >= bedCap) {
    return { kind: null, pity: Math.min(pityDrops, pity + 1) };
  }

  const forced = pity >= pityDrops;
  if (!forced && rng() >= dropChance) {
    return { kind: null, pity: pity + 1 };
  }
  return { kind: pickKind(rng), pity: 0 };
}

/** Timed effect started by a modifier bonus, if that kind has one. */
export function timedEffect(kind: BonusKind): EffectKind | null {
  switch (kind) {
    case 'overdrive':
    case 'shield':
    case 'giant':
      return kind;
    default:
      return null;
  }
}
