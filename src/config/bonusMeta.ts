import type { BonusKind } from '../sim/bonus';

export interface BonusMeta {
  label: string;
  glyph: string;
  /** CSS/three-compatible hex colour. */
  color: string;
  rule: string;
}

/** Presentation metadata shared by the coin renderer and the help panel. */
export const BONUS_META: Record<BonusKind, BonusMeta> = {
  split: {
    label: 'Four-coin split',
    glyph: '4',
    color: '#35c9b8',
    rule: 'Settles for 0.25 s, then becomes four normal coins.',
  },
  multiplier: {
    label: 'Value ×5',
    glyph: '×5',
    color: '#e0364f',
    rule: 'Pays 5 credits instead of 1 when it reaches the tray.',
  },
  triple: {
    label: 'Triple drop',
    glyph: '3',
    color: '#8d5cff',
    rule: 'Banks 3 drops; each releases 3 coins for 1 credit.',
  },
  overdrive: {
    label: 'Pusher overdrive',
    glyph: '»',
    color: '#ff8a3d',
    rule: 'The pusher runs ×2.4 faster for 8 s.',
  },
  shield: {
    label: 'Gutter shield',
    glyph: 'II',
    color: '#5cb8ff',
    rule: 'Physical gates close both losing gutters for 10 s.',
  },
  quake: {
    label: 'Earthquake',
    glyph: '~',
    color: '#ff4fd8',
    rule: 'One capped radial shove through the pile, mostly horizontal.',
  },
  giant: {
    label: 'Giant coins',
    glyph: 'O',
    color: '#a4e04a',
    rule: 'Next 6 placements are 2× size, 8× mass and worth 2 credits.',
  },
};

export function bonusColorHex(kind: BonusKind): number {
  return Number.parseInt(BONUS_META[kind].color.slice(1), 16);
}
