import type { BonusKind } from '../sim/bonus';

export interface AudioOptions {
  muted?: boolean;
  /** Called whenever mute changes, so the profile save stays in sync. */
  onMutedChange?: (muted: boolean) => void;
}

/**
 * Small Web Audio synth: no assets. The context is created on the first user
 * gesture, so mobile autoplay policy is satisfied. Mute lives in the profile
 * save now, so this manager never touches localStorage itself.
 */
export class AudioManager {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private motorGain: GainNode | null = null;
  private muted: boolean;
  private readonly onMutedChange: ((muted: boolean) => void) | undefined;

  constructor(options: AudioOptions = {}) {
    this.muted = options.muted ?? false;
    this.onMutedChange = options.onMutedChange;
  }

  get isMuted(): boolean {
    return this.muted;
  }

  unlock(): void {
    if (!this.context) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;

      this.context = new Ctor();
      this.master = this.context.createGain();
      this.master.gain.value = this.muted ? 0 : 0.7;
      this.master.connect(this.context.destination);
      this.startMotor(this.context, this.master);
    }

    if (this.context.state === 'suspended') {
      void this.context.resume();
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.onMutedChange?.(muted);
    if (this.context && this.master) {
      this.master.gain.setTargetAtTime(
        muted ? 0 : 0.7,
        this.context.currentTime,
        0.02,
      );
    }
  }

  setMotorSpeed(normalized: number): void {
    if (!this.context || !this.motorGain) return;
    const speed = Math.max(0, Math.min(1, normalized));
    this.motorGain.gain.setTargetAtTime(
      0.006 + speed * 0.018,
      this.context.currentTime,
      0.06,
    );
  }

  coinDrop(): void {
    if (!this.context || !this.master) return;
    const now = this.context.currentTime;
    this.clink(now, 1500, 0.08, 0.08);
    this.clink(now + 0.26, 950, 0.12, 0.12);
  }

  payout(cascade: number): void {
    if (!this.context || !this.master) return;
    const now = this.context.currentTime;
    const notes = [880, 1108.73, 1318.51, 1760];
    const count = Math.min(notes.length, Math.max(1, Math.round(cascade)));
    for (let i = 0; i < count; i += 1) {
      this.tone(now + i * 0.07, notes[i], 0.13, 0.14);
    }
  }

  click(): void {
    if (!this.context) return;
    this.tone(this.context.currentTime, 520, 0.04, 0.05);
  }

  /** A short, distinct stinger per bonus kind. */
  bonus(kind: BonusKind): void {
    if (!this.context || !this.master) return;
    const now = this.context.currentTime;
    const notes: Record<BonusKind, number[]> = {
      split: [660, 880, 990, 1320],
      multiplier: [740, 1108.73, 1480],
      triple: [587.33, 783.99, 987.77],
      overdrive: [493.88, 622.25, 739.99, 987.77, 1244.51],
      shield: [392, 523.25, 659.25],
      quake: [98, 82.41, 110],
      giant: [196, 246.94, 293.66],
    };
    notes[kind].forEach((frequency, index) => {
      this.tone(now + index * 0.055, frequency, 0.11, 0.16);
    });
  }

  dispose(): void {
    const context = this.context;
    this.context = null;
    this.master = null;
    this.motorGain = null;
    if (context) void context.close();
  }

  private startMotor(context: AudioContext, destination: AudioNode): void {
    const oscillator = context.createOscillator();
    oscillator.type = 'sawtooth';
    oscillator.frequency.value = 43;

    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 160;

    const gain = context.createGain();
    gain.gain.value = 0.006;

    oscillator.connect(filter);
    filter.connect(gain);
    gain.connect(destination);
    oscillator.start();
    this.motorGain = gain;
  }

  private clink(start: number, frequency: number, level: number, duration: number): void {
    const context = this.context!;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'triangle';
    oscillator.frequency.setValueAtTime(frequency, start);
    oscillator.frequency.exponentialRampToValueAtTime(
      frequency * 0.6,
      start + duration,
    );
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(level, start + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain);
    gain.connect(this.master!);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.02);
  }

  private tone(start: number, frequency: number, level: number, duration: number): void {
    const context = this.context!;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(level, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain);
    gain.connect(this.master!);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.02);
  }
}
