import {
  LEGACY_MUTE_KEY,
  SAVE_KEY,
  SAVE_MAX_BYTES,
  createDefaultProfile,
  parseProfile,
  serializeProfile,
  type SaveNotice,
  type SaveProfile,
} from './profile';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SaveLoadResult {
  profile: SaveProfile;
  notice: SaveNotice;
  /** False when localStorage is missing or blocked; the game is session-only. */
  persistent: boolean;
}

export interface SaveStoreOptions {
  storage?: StorageLike | null;
  key?: string;
  legacyMuteKey?: string;
  debounceMs?: number;
  now?: () => number;
}

export type PendingProfile = Omit<SaveProfile, 'savedAt'>;

function browserStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Owns the localStorage document: validation, migration and a debounced write.
 * Every storage call is guarded; a blocked or full store degrades to a
 * session-only game instead of blocking boot.
 */
export class SaveStore {
  private readonly storage: StorageLike | null;
  private readonly key: string;
  private readonly legacyMuteKey: string;
  private readonly debounceMs: number;
  private readonly now: () => number;
  private pending: PendingProfile | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private storageDisabled = false;
  private legacyMute = false;

  constructor(options: SaveStoreOptions = {}) {
    this.storage = options.storage === undefined ? browserStorage() : options.storage;
    this.key = options.key ?? SAVE_KEY;
    this.legacyMuteKey = options.legacyMuteKey ?? LEGACY_MUTE_KEY;
    this.debounceMs = options.debounceMs ?? 750;
    this.now = options.now ?? Date.now;
  }

  get persistent(): boolean {
    return this.storage !== null && !this.storageDisabled;
  }

  load(): SaveLoadResult {
    const fresh = (): SaveProfile => createDefaultProfile(this.now());
    if (!this.storage) {
      return { profile: fresh(), notice: 'fresh', persistent: false };
    }

    let raw: string | null = null;
    try {
      raw = this.storage.getItem(this.key);
    } catch {
      this.storageDisabled = true;
      return { profile: fresh(), notice: 'fresh', persistent: false };
    }

    const legacyMuted = this.readLegacyMuted();
    if (legacyMuted !== null) this.legacyMute = true;
    if (raw === null) {
      const profile = fresh();
      if (legacyMuted !== null) profile.settings.muted = legacyMuted;
      return { profile, notice: 'fresh', persistent: this.persistent };
    }

    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      value = undefined;
    }

    const parsed = value === undefined ? null : parseProfile(value, this.now());
    if (!parsed) {
      this.keepBadCopy(raw);
      const profile = fresh();
      if (legacyMuted !== null) profile.settings.muted = legacyMuted;
      return { profile, notice: 'corrupt', persistent: this.persistent };
    }

    if (legacyMuted !== null && parsed.notice !== 'restored') {
      parsed.profile.settings.muted = legacyMuted;
    }
    if (legacyMuted !== null) this.legacyMute = true;
    return {
      profile: parsed.profile,
      notice: parsed.notice,
      persistent: this.persistent,
    };
  }

  schedule(profile: PendingProfile): void {
    this.pending = profile;
    if (!this.persistent || this.timer !== null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.write();
    }, this.debounceMs);
  }

  flush(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.write();
  }

  clear(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.pending = null;
    if (!this.storage) return;
    try {
      this.storage.removeItem(this.key);
      this.storage.removeItem(this.legacyMuteKey);
      this.storage.removeItem(`${this.key}.bad`);
    } catch {
      this.storageDisabled = true;
    }
  }

  dispose(): void {
    this.flush();
  }

  private write(): void {
    const pending = this.pending;
    this.pending = null;
    if (!pending || !this.persistent) return;

    const savedAt = this.now();
    let json = serializeProfile({ ...pending, savedAt });
    if (json.length > SAVE_MAX_BYTES) {
      // Bed snapshot too large: keep the profile and drop the pile.
      json = serializeProfile({ ...pending, machine: undefined, savedAt });
    }
    if (json.length > SAVE_MAX_BYTES) return;

    try {
      this.storage!.setItem(this.key, json);
      if (this.legacyMute) {
        this.storage!.removeItem(this.legacyMuteKey);
        this.legacyMute = false;
      }
    } catch {
      this.storageDisabled = true;
    }
  }

  private readLegacyMuted(): boolean | null {
    try {
      const value = this.storage!.getItem(this.legacyMuteKey);
      return value === null ? null : value === '1';
    } catch {
      return null;
    }
  }

  private keepBadCopy(raw: string): void {
    try {
      this.storage!.setItem(`${this.key}.bad`, raw);
      this.storage!.removeItem(this.key);
    } catch {
      // The bad copy is best-effort; a full store must still boot.
    }
  }
}
