export type GameMode = 'classic' | 'tower' | 'target';
export type ModePhase = 'playing' | 'won' | 'lost';

export interface ModeState {
  kind: GameMode;
  phase: ModePhase;
  dropsUsed: number;
  dropsLimit: number | null;
  reward: number;
  /** Tower top height relative to the settled start; 1 outside Tower. */
  progress: number;
  towerStartCount: number;
  towerLive: number;
  targetIndex: number | null;
  targetPicked: boolean;
  rescueUsed: boolean;
}

export const MODE_LABELS: Record<GameMode, { name: string; objective: string }> = {
  classic: { name: 'Classic', objective: 'Keep the tray paying' },
  tower: { name: 'Tower', objective: 'Topple the stack' },
  target: { name: 'Target Coin', objective: 'Land the marked coin' },
};

export const modeConfig = {
  tower: {
    /** Try 10, then 9, then 8 if the stack will not settle. */
    startCoins: [10, 9, 8],
    coinGap: 0,
    base: { x: 0, z: 0.22, radius: 0.2 },
    settleSec: 0.6,
    /** Extra time after the last paid drop for the final push to land. */
    finalDropGraceSec: 2.0,
    dropLimit: 30,
    reward: 100,
    /** A stack at or below this share of its start height has toppled. */
    heightFraction: 0.5,
    /** A coin tilted past this angle counts as down (cos 50°). */
    tiltCos: 0.6428,
  },
  target: {
    dropLimit: 20,
    reward: 50,
    autoPickSec: 5,
    rescueAfterDrops: 10,
    finalDropGraceSec: 2.0,
    /** Do not pick coins behind this local z (under the pusher). */
    minPickZ: 0.05,
  },
} as const;
