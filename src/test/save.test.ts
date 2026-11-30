import { afterEach, describe, expect, it, vi } from 'vitest';
import { machineConfig } from '../config/machineConfig';
import {
  LEGACY_MUTE_KEY,
  SAVE_KEY,
  SAVE_VERSION,
  createDefaultProfile,
  parseProfile,
  serializeProfile,
  type SaveProfile,
} from '../save/profile';
import { SaveStore, type PendingProfile, type StorageLike } from '../save/SaveStore';
import type { CoinTuple } from '../sim/snapshot';

class MemoryStorage implements StorageLike {
  readonly map = new Map<string, string>();

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }
}

function pending(overrides: Partial<SaveProfile> = {}): PendingProfile {
  const { savedAt: _savedAt, ...rest } = { ...createDefaultProfile(0), ...overrides };
  return rest;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('SaveStore', () => {
  it('boots a fresh profile when storage is empty', () => {
    const store = new SaveStore({ storage: new MemoryStorage(), now: () => 1_000 });
    const loaded = store.load();

    expect(loaded.notice).toBe('fresh');
    expect(loaded.persistent).toBe(true);
    expect(loaded.profile.version).toBe(SAVE_VERSION);
    expect(loaded.profile.credits).toBe(machineConfig.credits.start);
    expect(loaded.profile.settings.snapshot).toBe(true);
  });

  it('migrates a v1 profile without inventing a bed snapshot', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      SAVE_KEY,
      JSON.stringify({
        version: 1,
        credits: 42,
        bonus: { pity: 3, tripleDrops: 1 },
        settings: { muted: true },
      }),
    );

    const loaded = new SaveStore({ storage }).load();

    expect(loaded.notice).toBe('restored');
    expect(loaded.profile.version).toBe(SAVE_VERSION);
    expect(loaded.profile.credits).toBe(42);
    expect(loaded.profile.bonus.pity).toBe(3);
    expect(loaded.profile.settings.muted).toBe(true);
    expect(loaded.profile.machine).toBeUndefined();
  });

  it('restores a v2 bed snapshot and drops malformed coins', () => {
    const storage = new MemoryStorage();
    const valid = [1, 1, 0, 0.1, 0.02, 0.3, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0];
    const badKind = [99, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0];
    const badQuaternion = [1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    storage.setItem(
      SAVE_KEY,
      JSON.stringify({
        version: 2,
        credits: 9,
        machine: { phase: 1.25, simTime: 6, coins: [valid, badKind, badQuaternion] },
      }),
    );

    const loaded = new SaveStore({ storage }).load();

    expect(loaded.notice).toBe('restored');
    expect(loaded.profile.machine?.phase).toBe(1.25);
    expect(loaded.profile.machine?.simTime).toBe(6);
    expect(loaded.profile.machine?.coins).toHaveLength(1);
    expect(loaded.profile.machine?.coins[0][0]).toBe(1);
  });

  it('discards the bed from a newer save but keeps the wallet', () => {
    const storage = new MemoryStorage();
    const valid = [1, 1, 0, 0.1, 0.02, 0.3, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0];
    storage.setItem(
      SAVE_KEY,
      JSON.stringify({
        version: SAVE_VERSION + 1,
        credits: 123,
        machine: { phase: 0, simTime: 0, coins: [valid] },
      }),
    );

    const loaded = new SaveStore({ storage }).load();

    expect(loaded.notice).toBe('newer');
    expect(loaded.profile.credits).toBe(123);
    expect(loaded.profile.machine).toBeUndefined();
  });

  it('falls back to a profile-only save when the snapshot is oversized', () => {
    const storage = new MemoryStorage();
    const store = new SaveStore({ storage, debounceMs: 1 });
    const coins = Array.from(
      { length: 3000 },
      () =>
        [1, 1, 0, 0.123456789, 0.123456789, 0.123456789, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0] as unknown as CoinTuple,
    );
    store.schedule(
      pending({
        credits: 64,
        machine: { phase: 0, simTime: 0, coins },
      }),
    );
    store.flush();

    const saved = JSON.parse(storage.getItem(SAVE_KEY)!) as SaveProfile;
    expect(saved.credits).toBe(64);
    expect(saved.machine).toBeUndefined();
    expect((storage.getItem(SAVE_KEY) ?? '').length).toBeLessThanOrEqual(64 * 1024);
  });

  it('restores a validated profile', () => {
    const storage = new MemoryStorage();
    const profile = createDefaultProfile(123);
    profile.credits = 42;
    profile.session.won = 3;
    profile.session.creditsWon = 3;
    profile.lifetime.dropped = 17;
    profile.bonus.pity = 9;
    storage.setItem(SAVE_KEY, serializeProfile(profile));

    const loaded = new SaveStore({ storage }).load();

    expect(loaded.notice).toBe('restored');
    expect(loaded.profile.credits).toBe(42);
    expect(loaded.profile.session.won).toBe(3);
    expect(loaded.profile.lifetime.dropped).toBe(17);
    expect(loaded.profile.bonus.pity).toBe(9);
  });

  it('migrates the legacy mute key and removes it after the first save', () => {
    const storage = new MemoryStorage();
    storage.setItem(LEGACY_MUTE_KEY, '1');
    const store = new SaveStore({ storage, debounceMs: 10 });

    expect(store.load().profile.settings.muted).toBe(true);

    store.schedule(pending());
    store.flush();

    expect(storage.getItem(LEGACY_MUTE_KEY)).toBeNull();
    expect(storage.getItem(SAVE_KEY)).not.toBeNull();
  });

  it('keeps a .bad copy and boots fresh on corrupt JSON', () => {
    const storage = new MemoryStorage();
    storage.setItem(SAVE_KEY, '{"version":1,');
    const loaded = new SaveStore({ storage }).load();

    expect(loaded.notice).toBe('corrupt');
    expect(loaded.profile.credits).toBe(machineConfig.credits.start);
    expect(storage.getItem(`${SAVE_KEY}.bad`)).toBe('{"version":1,');
    expect(storage.getItem(SAVE_KEY)).toBeNull();
  });

  it('keeps the wallet from a newer save but discards unknown state', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      SAVE_KEY,
      JSON.stringify({
        version: 99,
        credits: 321,
        session: { won: 5, lost: 2, dropped: 9, creditsWon: 5, creditsSpent: 9 },
        settings: { muted: true },
        machine: { coins: 'future-format' },
      }),
    );

    const loaded = new SaveStore({ storage }).load();

    expect(loaded.notice).toBe('newer');
    expect(loaded.profile.credits).toBe(321);
    expect(loaded.profile.session.won).toBe(5);
    expect(loaded.profile.settings.muted).toBe(true);
    expect(loaded.profile.version).toBe(SAVE_VERSION);
  });

  it('clamps counters and ignores unknown keys', () => {
    const parsed = parseProfile(
      {
        version: 1,
        credits: -50,
        session: { won: -3, lost: 'x', dropped: Number.NaN, creditsWon: 1.9 },
        lifetime: { bestSessionWon: -1 },
        settings: { muted: 'yes', snapshot: false },
        mode: { selected: 'casino' },
        bonus: { pity: -1, tripleDrops: 2.7 },
        unexpected: { nested: true },
      },
      1,
    );

    expect(parsed).not.toBeNull();
    expect(parsed!.profile.credits).toBe(0);
    expect(parsed!.profile.session.won).toBe(0);
    expect(parsed!.profile.session.lost).toBe(0);
    expect(parsed!.profile.session.dropped).toBe(0);
    expect(parsed!.profile.session.creditsWon).toBe(1);
    expect(parsed!.profile.lifetime.bestSessionWon).toBe(0);
    expect(parsed!.profile.settings.muted).toBe(false);
    expect(parsed!.profile.settings.snapshot).toBe(false);
    expect(parsed!.profile.mode.selected).toBe('classic');
    expect(parsed!.profile.mode.records.tower.wins).toBe(0);
    expect(parsed!.profile.mode.records.target.bestDrops).toBeNull();
    expect(parsed!.profile.bonus.pity).toBe(0);
    expect(parsed!.profile.bonus.tripleDrops).toBe(2);
  });

  it('rejects documents without a usable version', () => {
    expect(parseProfile({}, 1)).toBeNull();
    expect(parseProfile({ version: 0 }, 1)).toBeNull();
    expect(parseProfile({ version: 1.5 }, 1)).toBeNull();
    expect(parseProfile([], 1)).toBeNull();
    expect(parseProfile('nope', 1)).toBeNull();
  });

  it('debounces writes and flushes on demand', () => {
    vi.useFakeTimers();
    const storage = new MemoryStorage();
    const store = new SaveStore({ storage, debounceMs: 750, now: () => 5_000 });

    store.schedule(pending({ credits: 55 }));
    vi.advanceTimersByTime(749);
    expect(storage.getItem(SAVE_KEY)).toBeNull();

    vi.advanceTimersByTime(1);
    const saved = JSON.parse(storage.getItem(SAVE_KEY)!) as SaveProfile;
    expect(saved.credits).toBe(55);
    expect(saved.savedAt).toBe(5_000);

    store.schedule(pending({ credits: 56 }));
    store.flush();
    expect((JSON.parse(storage.getItem(SAVE_KEY)!) as SaveProfile).credits).toBe(56);
  });

  it('rejects oversized payloads and survives a throwing store', () => {
    const storage = new MemoryStorage();
    const store = new SaveStore({ storage, debounceMs: 1 });
    const huge = pending();
    huge.mode = {
      selected: 'classic',
      records: { tower: { wins: 0, bestDrops: null }, target: { wins: 0, bestDrops: null } },
      pad: 'x'.repeat(70_000),
    } as PendingProfile['mode'];
    store.schedule(huge);
    store.flush();
    expect(storage.getItem(SAVE_KEY)).toBeNull();

    const broken: StorageLike = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    const blocked = new SaveStore({ storage: broken });
    const loaded = blocked.load();
    expect(loaded.notice).toBe('fresh');
    expect(loaded.persistent).toBe(false);
    expect(() => {
      blocked.schedule(pending());
      blocked.flush();
    }).not.toThrow();
    expect(blocked.load().persistent).toBe(false);
  });

  it('restores the selected mode and its records', () => {
    const parsed = parseProfile(
      {
        version: SAVE_VERSION,
        mode: {
          selected: 'target',
          records: {
            tower: { wins: 2, bestDrops: 14 },
            target: { wins: 3, bestDrops: 9 },
          },
        },
      },
      1,
    );

    expect(parsed).not.toBeNull();
    expect(parsed!.profile.mode.selected).toBe('target');
    expect(parsed!.profile.mode.records.tower).toEqual({ wins: 2, bestDrops: 14 });
    expect(parsed!.profile.mode.records.target).toEqual({ wins: 3, bestDrops: 9 });
  });

  it('clears the document and the legacy key', () => {
    const storage = new MemoryStorage();
    storage.setItem(SAVE_KEY, '{}');
    storage.setItem(`${SAVE_KEY}.bad`, 'bad');
    storage.setItem(LEGACY_MUTE_KEY, '0');
    const store = new SaveStore({ storage });

    store.clear();

    expect(storage.map.size).toBe(0);
  });
});
