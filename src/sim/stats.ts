/** Session and lifetime counters shared by the simulation and the save layer. */
export interface SessionStats {
  won: number;
  lost: number;
  dropped: number;
  creditsWon: number;
  creditsSpent: number;
}

export interface LifetimeStats extends SessionStats {
  bestSessionWon: number;
}

/** Persisted bonus progress; the bonus layer lands on top of this. */
export interface BonusProfile {
  pity: number;
  tripleDrops: number;
}

import type { MachineSnapshot } from './snapshot';

/** Everything the simulation owns that survives a reload. */
export interface SimulationProfile {
  credits: number;
  session: SessionStats;
  lifetime: LifetimeStats;
  bonus: BonusProfile;
  /** Optional bed snapshot; omitted for a fresh setup. */
  machine?: MachineSnapshot;
}

export function emptySession(): SessionStats {
  return { won: 0, lost: 0, dropped: 0, creditsWon: 0, creditsSpent: 0 };
}

export function emptyLifetime(): LifetimeStats {
  return { ...emptySession(), bestSessionWon: 0 };
}

export function emptyBonus(): BonusProfile {
  return { pity: 0, tripleDrops: 0 };
}
