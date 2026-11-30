import { machineConfig } from '../config/machineConfig';
import { decodeCoin, encodeCoin, type MachineSnapshot } from '../sim/snapshot';
import {
  emptyBonus,
  emptyLifetime,
  emptySession,
  type BonusProfile,
  type LifetimeStats,
  type SessionStats,
} from '../sim/stats';

export const SAVE_VERSION = 2;
export const SAVE_KEY = 'coinpusher.save';
export const LEGACY_MUTE_KEY = 'coinpusher.muted';
export const SAVE_MAX_BYTES = 64 * 1024;

export type SaveNotice = 'restored' | 'fresh' | 'corrupt' | 'newer';

export interface SaveSettings {
  muted: boolean;
  phaseBar: boolean;
  snapshot: boolean;
}

export interface ModeRecord {
  wins: number;
  bestDrops: number | null;
}

export interface SaveMode {
  selected: 'classic' | 'tower' | 'target';
  records: { tower: ModeRecord; target: ModeRecord };
}

/** One versioned document: wallet, counters, settings and bonus progress. */
export interface SaveProfile {
  version: number;
  savedAt: number;
  credits: number;
  session: SessionStats;
  lifetime: LifetimeStats;
  settings: SaveSettings;
  mode: SaveMode;
  bonus: BonusProfile;
  /** Save v2: the live bed; absent for a fresh setup. */
  machine?: MachineSnapshot;
}

const MAX_COUNTER = 1_000_000_000;

function counter(value: unknown, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(MAX_COUNTER, Math.floor(value)));
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function record(value: unknown): ModeRecord {
  const source = typeof value === 'object' && value !== null ? value : {};
  const fields = source as Record<string, unknown>;
  const best = fields.bestDrops;
  return {
    wins: counter(fields.wins),
    bestDrops:
      typeof best === 'number' && Number.isFinite(best) ? counter(best) : null,
  };
}

function session(value: unknown): SessionStats {
  const source = typeof value === 'object' && value !== null ? value : {};
  const fields = source as Record<string, unknown>;
  const empty = emptySession();
  return {
    won: counter(fields.won, empty.won),
    lost: counter(fields.lost, empty.lost),
    dropped: counter(fields.dropped, empty.dropped),
    creditsWon: counter(fields.creditsWon, empty.creditsWon),
    creditsSpent: counter(fields.creditsSpent, empty.creditsSpent),
  };
}

function lifetime(value: unknown): LifetimeStats {
  const source = typeof value === 'object' && value !== null ? value : {};
  const fields = source as Record<string, unknown>;
  return { ...session(source), bestSessionWon: counter(fields.bestSessionWon) };
}

function settings(value: unknown): SaveSettings {
  const source = typeof value === 'object' && value !== null ? value : {};
  const fields = source as Record<string, unknown>;
  return {
    muted: flag(fields.muted, false),
    phaseBar: flag(fields.phaseBar, false),
    snapshot: flag(fields.snapshot, true),
  };
}

function mode(value: unknown): SaveMode {
  const source = typeof value === 'object' && value !== null ? value : {};
  const fields = source as Record<string, unknown>;
  const records =
    typeof fields.records === 'object' && fields.records !== null ? fields.records : {};
  const recordFields = records as Record<string, unknown>;
  const selected = fields.selected;
  return {
    selected:
      selected === 'tower' || selected === 'target' ? selected : 'classic',
    records: {
      tower: record(recordFields.tower),
      target: record(recordFields.target),
    },
  };
}

function bonus(value: unknown): BonusProfile {
  const source = typeof value === 'object' && value !== null ? value : {};
  const fields = source as Record<string, unknown>;
  const empty = emptyBonus();
  return {
    pity: counter(fields.pity, empty.pity),
    tripleDrops: counter(fields.tripleDrops, empty.tripleDrops),
  };
}

export function createDefaultProfile(savedAt: number): SaveProfile {
  return {
    version: SAVE_VERSION,
    savedAt,
    credits: machineConfig.credits.start,
    session: emptySession(),
    lifetime: emptyLifetime(),
    settings: { muted: false, phaseBar: false, snapshot: true },
    mode: mode(undefined),
    bonus: emptyBonus(),
  };
}

export interface ParsedSave {
  profile: SaveProfile;
  notice: 'restored' | 'newer';
}

function machine(value: unknown): MachineSnapshot | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const source = value as Record<string, unknown>;
  const phase =
    typeof source.phase === 'number' && Number.isFinite(source.phase) ? source.phase : 0;
  const simTime =
    typeof source.simTime === 'number' && Number.isFinite(source.simTime)
      ? Math.max(0, Math.min(1_000_000_000, source.simTime))
      : 0;
  const rawCoins = Array.isArray(source.coins) ? source.coins : [];
  const limit = machineConfig.pool.live + machineConfig.pool.giant;
  const coins: MachineSnapshot['coins'] = [];
  for (const raw of rawCoins) {
    if (coins.length >= limit) break;
    const coin = decodeCoin(raw);
    if (coin) coins.push(encodeCoin(coin));
  }
  if (coins.length === 0) return undefined;
  return { phase, simTime, coins };
}

/**
 * Validates untrusted JSON. Returns null when the document is unusable, so the
 * caller can keep a `.bad` copy and boot a fresh profile.
 */
export function parseProfile(value: unknown, savedAt: number): ParsedSave | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const version = source.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return null;
  }

  const newer = version > SAVE_VERSION;
  const profile: SaveProfile = {
    version: SAVE_VERSION,
    savedAt,
    credits: counter(source.credits, machineConfig.credits.start),
    session: session(source.session),
    lifetime: lifetime(source.lifetime),
    settings: settings(source.settings),
    mode: mode(source.mode),
    bonus: bonus(source.bonus),
  };
  if (!newer && version >= 2) profile.machine = machine(source.machine);

  return { profile, notice: newer ? 'newer' : 'restored' };
}

export function serializeProfile(profile: SaveProfile): string {
  return JSON.stringify(profile);
}
