import * as THREE from 'three';
import { AudioManager } from '../audio/AudioManager';
import { BONUS_META, bonusColorHex } from '../config/bonusMeta';
import { machineConfig } from '../config/machineConfig';
import { AimOverlay } from '../render/AimOverlay';
import { CoinRenderer } from '../render/CoinRenderer';
import { createMachineMeshes, type MachineMeshes } from '../render/MachineMeshes';
import { createStage } from '../render/Scene';
import { PayoutBurst } from '../render/vfx/PayoutBurst';
import { localToWorld, worldToLocal } from '../sim/layout';
import type { SimEvent, Simulation } from '../sim/Simulation';
import type { GameMode } from '../sim/modes';
import { fallTravel } from '../sim/timing';
import { SAVE_VERSION, type SaveProfile } from '../save/profile';
import type { SaveLoadResult, SaveStore } from '../save/SaveStore';
import { Hud } from '../ui/Hud';
import { FixedLoop } from './FixedLoop';
import { isTap, type TapStart } from './input';
import { QualityGovernor, pixelRatioFor, qualityProfile, type QualityProfile } from './quality';

const HUD_INTERVAL_MS = 200;
const AIM_STEP = 0.02;
const QUALITY_WARMUP_MS = 2500;

/** Renderer, camera, frame loop and input. Owns no simulation state. */
export class App {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly stage: ReturnType<typeof createStage>;
  private readonly loop: FixedLoop;
  private readonly sim: Simulation;
  private readonly hud: Hud;
  private readonly machine: MachineMeshes;
  private readonly coins: CoinRenderer;
  private readonly aimOverlay: AimOverlay;
  private readonly payoutBurst: PayoutBurst;
  private readonly audio: AudioManager;
  private readonly saves: SaveStore;
  private readonly settings: SaveProfile['settings'];
  private mode: SaveProfile['mode']['selected'];
  private readonly modeRecords: SaveProfile['mode']['records'];
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private readonly canvas: HTMLCanvasElement;
  private readonly viewTarget = new THREE.Vector3(...machineConfig.camera.target);
  private readonly baseCameraPosition = new THREE.Vector3();
  private readonly aimRaycaster = new THREE.Raycaster();
  private readonly aimPointer = new THREE.Vector2();
  private readonly aimPlane = new THREE.Plane();
  private readonly aimHit = new THREE.Vector3();
  private readonly aimNormal = new THREE.Vector3();
  private readonly basePitchDeg: number;
  private readonly baseDistance: number;
  private readonly quality: QualityProfile;
  private readonly qualityGovernor = new QualityGovernor();
  private qualityLevel = 0;
  private runningMs = 0;
  private touchStart: (TapStart & { id: number }) | null = null;
  private suppressTap = false;
  private frameId = 0;
  private lastFrameMs: number | null = null;
  private fps = 60;
  private hudElapsedMs = 0;
  private aimX = 0;
  private aimMode = false;
  private lastWon = 0;
  private lastFaceZ = 0;
  private snapshotElapsedMs = 0;
  private cascade = 0;
  private cascadeUntil = 0;
  private shakeUntil = 0;
  private shieldVisual = 0;
  private overdriveVisual = 0;
  private running = false;

  constructor(
    canvas: HTMLCanvasElement,
    sim: Simulation,
    hudRoot: HTMLElement,
    saves: SaveStore,
    loaded: SaveLoadResult,
  ) {
    this.canvas = canvas;
    this.sim = sim;
    this.saves = saves;
    this.settings = { ...loaded.profile.settings };
    this.mode = loaded.profile.mode.selected;
    this.modeRecords = {
      tower: { ...loaded.profile.mode.records.tower },
      target: { ...loaded.profile.mode.records.target },
    };
    this.audio = new AudioManager({
      muted: this.settings.muted,
      onMutedChange: (muted) => {
        this.settings.muted = muted;
        this.scheduleSave();
      },
    });
    this.loop = new FixedLoop(
      machineConfig.step,
      machineConfig.maxSubSteps,
      machineConfig.maxFrameDelta,
    );

    const coarsePointer = window.matchMedia('(pointer: coarse)').matches;
    this.quality = qualityProfile(coarsePointer);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: this.quality.antialias,
      powerPreference: 'high-performance',
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.stage = createStage(this.renderer, { shadowMapSize: this.quality.shadowMapSize });
    this.machine = createMachineMeshes();
    this.stage.scene.add(this.machine.group);
    this.coins = new CoinRenderer(this.stage.scene, sim.pool);
    this.machine.updatePusher(sim.faceZ);
    this.machine.updateFeederSlot(sim.nextSlot);

    this.aimOverlay = new AimOverlay();
    this.machine.group.add(this.aimOverlay.group);
    this.aimOverlay.update(this.slotPreviewX(), sim.faceZ);
    this.payoutBurst = new PayoutBurst(this.stage.scene);
    this.lastFaceZ = sim.faceZ;

    this.hud = new Hud(hudRoot, {
      onDrop: () => this.tryDrop(),
      onInsertCoin: () => {
        this.audio.unlock();
        this.audio.click();
        this.sim.insertCoin();
        this.scheduleSave();
        this.refreshHud();
      },
      onToggleMute: () => {
        this.audio.unlock();
        this.audio.toggleMute();
        this.audio.click();
        this.refreshHud();
      },
      onToggleAim: () => {
        this.audio.unlock();
        this.audio.click();
        this.toggleAim();
      },
      onReset: () => {
        this.audio.unlock();
        this.audio.click();
        this.sim.reset();
        this.lastWon = 0;
        this.cascade = 0;
        this.cascadeUntil = 0;
        this.snapshotElapsedMs = 0;
        this.aimOverlay.update(this.slotPreviewX(), this.sim.faceZ);
        this.machine.updatePusher(this.sim.faceZ);
        this.machine.updateFeederSlot(this.sim.nextSlot);
        this.scheduleSave();
        this.refreshHud();
      },
      onToggleSnapshot: () => this.toggleSnapshot(),
      onTogglePhaseBar: () => this.togglePhaseBar(),
      onClearSave: () => this.clearSave(),
      onSelectMode: (mode) => this.selectMode(mode),
      onReplayMode: () => this.replayMode(),
    });

    this.coins.setTarget(this.sim.modeState.targetIndex);
    this.machine.setTowerBase(this.sim.mode === 'tower');
    this.lastWon = this.sim.won;
    this.showSaveNotice(loaded);

    const { fov, position } = machineConfig.camera;
    const offset = new THREE.Vector3(...position).sub(this.viewTarget);
    this.basePitchDeg = THREE.MathUtils.radToDeg(Math.atan2(offset.y, offset.z));
    this.baseDistance = offset.length();
    this.camera = new THREE.PerspectiveCamera(fov, 1, 0.02, 20);

    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerCancel);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('resize', this.onResize);
    window.addEventListener('pagehide', this.onPageHide);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.resize();
    this.refreshHud();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastFrameMs = null;
    this.frameId = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.frameId);
  }

  dispose(): void {
    this.stop();
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('pagehide', this.onPageHide);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.saves.flush();
    this.aimOverlay.dispose();
    this.payoutBurst.dispose();
    this.audio.dispose();
    this.coins.dispose();
    this.machine.dispose();
    this.stage.dispose();
    this.renderer.dispose();
  }

  private readonly tick = (nowMs: number): void => {
    if (!this.running) return;
    this.frameId = requestAnimationFrame(this.tick);
    // rAF is throttled in a hidden tab; don't simulate a backlog on resume.
    if (document.hidden) return;

    const previousMs = this.lastFrameMs;
    this.lastFrameMs = nowMs;
    const frameDelta =
      previousMs === null ? 0 : Math.min((nowMs - previousMs) / 1000, machineConfig.maxFrameDelta);

    if (frameDelta > 0) {
      this.fps += (1 / frameDelta - this.fps) * 0.08;
      this.runningMs += frameDelta * 1000;
      if (this.runningMs >= QUALITY_WARMUP_MS) {
        const level = this.qualityGovernor.sample(this.fps, frameDelta * 1000);
        if (level !== this.qualityLevel) {
          this.qualityLevel = level;
          this.resize();
        }
      }
    }

    this.loop.advance(frameDelta, (dt) => this.sim.step(dt));
    for (const event of this.sim.drainEvents()) this.handleSimEvent(event, nowMs);

    const faceZ = this.sim.faceZ;
    const pusherSpeed = Math.min(
      1,
      Math.abs(faceZ - this.lastFaceZ) / Math.max(frameDelta, 1 / 120) / 0.2,
    );
    this.lastFaceZ = faceZ;
    this.audio.setMotorSpeed(pusherSpeed);

    if (this.sim.won > this.lastWon) {
      const won = this.sim.won - this.lastWon;
      this.lastWon = this.sim.won;
      this.handlePayout(won, nowMs);
    }

    this.machine.updatePusher(faceZ);
    this.machine.updateFeederSlot(this.sim.nextSlot);
    const effectEase = this.reducedMotion ? 1 : Math.min(1, frameDelta * 12);
    const shieldTarget = this.sim.effects.has('shield') ? 1 : 0;
    const overdriveTarget = this.sim.effects.has('overdrive') ? 1 : 0;
    this.shieldVisual += (shieldTarget - this.shieldVisual) * effectEase;
    this.overdriveVisual += (overdriveTarget - this.overdriveVisual) * effectEase;
    if (Math.abs(this.shieldVisual - shieldTarget) < 0.002) {
      this.shieldVisual = shieldTarget;
    }
    if (Math.abs(this.overdriveVisual - overdriveTarget) < 0.002) {
      this.overdriveVisual = overdriveTarget;
    }
    this.machine.updateShield(this.shieldVisual);
    this.machine.updateOverdrive(this.overdriveVisual);
    this.aimOverlay.update(this.slotPreviewX(), faceZ);
    this.coins.sync(this.sim.pool);
    this.aimOverlay.setPulse(nowMs / 1000);
    this.payoutBurst.update(frameDelta);
    this.applyShake(nowMs);
    this.renderer.render(this.stage.scene, this.camera);

    this.hudElapsedMs += frameDelta * 1000;
    if (this.hudElapsedMs >= HUD_INTERVAL_MS) {
      this.hudElapsedMs = 0;
      this.refreshHud();
    }

    if (this.settings.snapshot) {
      this.snapshotElapsedMs += frameDelta * 1000;
      if (this.snapshotElapsedMs >= 5000) {
        this.snapshotElapsedMs = 0;
        this.scheduleSave();
      }
    }
  };

  private tryDrop(): boolean {
    this.audio.unlock();
    if (!this.sim.drop(this.aimMode ? this.aimX : undefined)) return false;
    this.audio.coinDrop();
    this.scheduleSave();
    this.refreshHud();
    return true;
  }

  private slotPreviewX(): number {
    return this.aimMode ? this.aimX : this.sim.nextSlotX;
  }

  private toggleAim(): void {
    this.aimMode = !this.aimMode;
    this.aimOverlay.update(this.slotPreviewX(), this.sim.faceZ);
    this.refreshHud();
  }

  private toggleSnapshot(): void {
    this.settings.snapshot = !this.settings.snapshot;
    this.scheduleSave();
    this.saves.flush();
    this.refreshHud();
  }

  private togglePhaseBar(): void {
    this.settings.phaseBar = !this.settings.phaseBar;
    this.scheduleSave();
    this.refreshHud();
  }

  private selectMode(mode: GameMode): void {
    this.audio.unlock();
    this.audio.click();
    this.mode = mode;
    this.sim.setMode(mode);
    this.afterRoundReset();
    this.scheduleSave();
    this.refreshHud();
  }

  private replayMode(): void {
    this.audio.unlock();
    this.audio.click();
    this.sim.replay();
    this.afterRoundReset();
    this.scheduleSave();
    this.refreshHud();
  }

  private afterRoundReset(): void {
    this.lastWon = this.sim.won;
    this.cascade = 0;
    this.cascadeUntil = 0;
    this.snapshotElapsedMs = 0;
    this.coins.setTarget(this.sim.modeState.targetIndex);
    this.machine.setTowerBase(this.mode === 'tower');
    this.aimOverlay.update(this.slotPreviewX(), this.sim.faceZ);
    this.machine.updatePusher(this.sim.faceZ);
    this.machine.updateFeederSlot(this.sim.nextSlot);
  }

  private refreshHud(): void {
    const stats = this.sim.stats;
    const { faceMinZ, stroke } = machineConfig.pusher;
    const phase = (this.sim.faceZ - faceMinZ) / stroke;
    const safeLimit =
      (machineConfig.drop.z - machineConfig.coin.radius - fallTravel() - faceMinZ) /
      stroke;
    this.hud.update({
      credits: stats.credits,
      won: stats.won,
      lost: stats.lost,
      bedCount: stats.bedCount,
      muted: this.audio.isMuted,
      cascade: performance.now() / 1000 < this.cascadeUntil ? this.cascade : 0,
      aimMode: this.aimMode,
      canDrop: stats.credits >= machineConfig.credits.dropCost,
      effects: stats.effects,
      tripleDrops: stats.tripleDrops,
      snapshot: this.settings.snapshot,
      phaseBar: this.settings.phaseBar,
      phase,
      safeLimit,
      mode: this.sim.modeState,
    });
  }

  private handleSimEvent(event: SimEvent, nowMs: number): void {
    switch (event.type) {
      case 'bonus-won': {
        this.audio.bonus(event.kind);
        this.hud.showBonus(BONUS_META[event.kind].label);
        const point = localToWorld({ x: event.local.x, y: 0.02, z: event.local.z });
        this.payoutBurst.play(new THREE.Vector3(point.x, point.y, point.z), {
          color: bonusColorHex(event.kind),
          count: 22,
        });
        if (event.kind === 'quake' && !this.reducedMotion) {
          this.shakeUntil = nowMs + machineConfig.bonus.quake.shakeSec * 1000;
        }
        break;
      }
      case 'split': {
        this.audio.click();
        const point = localToWorld({ x: event.local.x, y: 0.02, z: event.local.z });
        this.payoutBurst.play(new THREE.Vector3(point.x, point.y, point.z), {
          color: bonusColorHex('split'),
          count: 16,
          life: 0.55,
          size: 0.014,
          speed: 0.7,
        });
        break;
      }
      case 'mode-target': {
        this.coins.setTarget(event.index);
        this.audio.click();
        this.hud.showToast('Target locked — land that coin in the tray.');
        break;
      }
      case 'mode-won': {
        if (event.mode !== 'classic') {
          const record = this.modeRecords[event.mode];
          record.wins += 1;
          const drops = this.sim.modeState.dropsUsed;
          record.bestDrops =
            record.bestDrops === null ? drops : Math.min(record.bestDrops, drops);
        }
        this.audio.payout(4);
        this.scheduleSave();
        this.refreshHud();
        break;
      }
      case 'mode-lost': {
        this.audio.click();
        this.scheduleSave();
        this.refreshHud();
        break;
      }
      default:
        break;
    }
  }

  private handlePayout(won: number, nowMs: number): void {
    const now = nowMs / 1000;
    this.cascade = now < this.cascadeUntil ? this.cascade + won : won;
    this.cascadeUntil = now + 1.2;
    this.audio.payout(this.cascade);

    const origin = localToWorld({ x: this.slotPreviewX(), y: 0.02, z: 0.62 });
    this.payoutBurst.play(new THREE.Vector3(origin.x, origin.y, origin.z));
    if (!this.reducedMotion) this.shakeUntil = nowMs + 180;
    this.scheduleSave();
    this.refreshHud();
  }

  private scheduleSave(): void {
    this.saves.schedule({
      version: SAVE_VERSION,
      ...this.sim.exportProfile(this.settings.snapshot),
      settings: { ...this.settings },
      mode: { selected: this.mode, records: this.modeRecords },
    });
  }

  private showSaveNotice(loaded: SaveLoadResult): void {
    if (!loaded.persistent) {
      this.hud.showToast('Storage is unavailable — this session will not be saved.');
      return;
    }
    switch (loaded.notice) {
      case 'corrupt':
        this.hud.showToast(
          'The save was unreadable — started a fresh machine. The old copy is kept as coinpusher.save.bad.',
        );
        break;
      case 'newer':
        this.hud.showToast(
          'The save is from a newer version — wallet and stats kept, the bed was reset.',
        );
        break;
      default:
        break;
    }
  }

  /** CLEAR SAVE: wipes profile, wallet, stats and persistence. */
  private clearSave(): void {
    this.sim.resetProfile();
    this.saves.clear();
    this.mode = 'classic';
    this.modeRecords.tower = { wins: 0, bestDrops: null };
    this.modeRecords.target = { wins: 0, bestDrops: null };
    this.settings.muted = false;
    this.settings.phaseBar = false;
    this.settings.snapshot = true;
    this.audio.setMuted(false);
    this.lastWon = 0;
    this.cascade = 0;
    this.cascadeUntil = 0;
    this.snapshotElapsedMs = 0;
    this.coins.setTarget(null);
    this.machine.setTowerBase(false);
    this.aimOverlay.update(this.slotPreviewX(), this.sim.faceZ);
    this.machine.updatePusher(this.sim.faceZ);
    this.machine.updateFeederSlot(this.sim.nextSlot);
    this.scheduleSave();
    this.refreshHud();
  }

  private applyShake(nowMs: number): void {
    if (!this.reducedMotion && nowMs < this.shakeUntil) {
      const amount = 0.0035;
      this.camera.position.copy(this.baseCameraPosition).add(
        new THREE.Vector3(
          (Math.random() - 0.5) * amount,
          (Math.random() - 0.5) * amount,
          0,
        ),
      );
      return;
    }
    this.camera.position.copy(this.baseCameraPosition);
  }

  private updateAim(event: PointerEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    this.aimPointer.set(
      ((event.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1,
      -(((event.clientY - rect.top) / Math.max(rect.height, 1)) * 2 - 1),
    );

    // Intersect the pointer ray with the bed's top plane so the dropper sits
    // under the cursor over the machine, instead of using the whole viewport.
    this.aimNormal.set(0, 1, 0).applyQuaternion(this.machine.group.quaternion);
    this.aimPlane.setFromNormalAndCoplanarPoint(
      this.aimNormal,
      this.machine.group.position,
    );
    this.aimRaycaster.setFromCamera(this.aimPointer, this.camera);
    if (!this.aimRaycaster.ray.intersectPlane(this.aimPlane, this.aimHit)) return;

    const local = worldToLocal(this.aimHit);
    const range = machineConfig.drop.aimRange;
    this.aimX = Math.max(-range, Math.min(range, local.x));
    this.aimOverlay.update(this.aimX, this.sim.faceZ);
  }

  private tryPickTarget(event: PointerEvent): boolean {
    const mode = this.sim.modeState;
    if (
      mode.kind !== 'target' ||
      mode.phase !== 'playing' ||
      mode.targetPicked
    ) {
      return false;
    }
    const rect = this.canvas.getBoundingClientRect();
    this.aimPointer.set(
      ((event.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1,
      -(((event.clientY - rect.top) / Math.max(rect.height, 1)) * 2 - 1),
    );
    this.aimRaycaster.setFromCamera(this.aimPointer, this.camera);
    const hits = this.aimRaycaster.intersectObject(this.coins.mesh, false);
    for (const hit of hits) {
      if (hit.instanceId === undefined) continue;
      if (this.sim.chooseTarget(hit.instanceId)) {
        this.audio.click();
        return true;
      }
    }
    return false;
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.aimMode) return;
    this.updateAim(event);
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    this.audio.unlock();
    if (this.tryPickTarget(event)) {
      this.suppressTap = true;
      return;
    }
    this.suppressTap = false;
    if (this.aimMode) this.updateAim(event);
    if (event.pointerType === 'mouse') {
      this.tryDrop();
      return;
    }
    // Touch/pen: wait for release so a drag (aim mode) is not a drop.
    this.touchStart = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      atMs: performance.now(),
    };
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    const start = this.touchStart;
    this.touchStart = null;
    const suppress = this.suppressTap;
    this.suppressTap = false;
    if (suppress) return;
    if (!start || start.id !== event.pointerId) return;
    if (!isTap(start, event.clientX, event.clientY, performance.now())) return;
    if (this.tryDrop() && 'vibrate' in navigator) navigator.vibrate(8);
  };

  private readonly onPointerCancel = (): void => {
    this.touchStart = null;
    this.suppressTap = false;
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (this.hud.helpOpen) {
      if (event.code === 'Escape' || event.code === 'KeyH') {
        this.hud.setHelp(false);
        event.preventDefault();
      }
      return;
    }

    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'BUTTON' ||
        target.isContentEditable)
    ) {
      return;
    }

    const range = machineConfig.drop.aimRange;
    this.audio.unlock();
    switch (event.code) {
      case 'KeyH':
        this.hud.setHelp(true);
        event.preventDefault();
        break;
      case 'KeyA':
        if (!this.aimMode) break;
        this.aimX = Math.max(-range, this.aimX - AIM_STEP);
        this.aimOverlay.update(this.aimX, this.sim.faceZ);
        event.preventDefault();
        break;
      case 'KeyD':
        if (!this.aimMode) break;
        this.aimX = Math.min(range, this.aimX + AIM_STEP);
        this.aimOverlay.update(this.aimX, this.sim.faceZ);
        event.preventDefault();
        break;
      case 'KeyG':
        this.toggleAim();
        event.preventDefault();
        break;
      case 'Space':
        event.preventDefault();
        this.tryDrop();
        break;
      case 'KeyI':
        this.audio.click();
        this.sim.insertCoin();
        this.refreshHud();
        break;
      case 'KeyM':
        this.audio.toggleMute();
        this.audio.click();
        this.refreshHud();
        break;
      case 'KeyR':
        if (event.shiftKey) {
          event.preventDefault();
          if (window.confirm('Clear saved progress? Credits, stats and settings reset.')) {
            this.audio.click();
            this.clearSave();
          }
          break;
        }
        this.audio.click();
        this.sim.reset();
        this.lastWon = 0;
        this.cascade = 0;
        this.cascadeUntil = 0;
        this.snapshotElapsedMs = 0;
        this.aimOverlay.update(this.slotPreviewX(), this.sim.faceZ);
        this.machine.updatePusher(this.sim.faceZ);
        this.machine.updateFeederSlot(this.sim.nextSlot);
        this.scheduleSave();
        this.refreshHud();
        break;
      default:
        break;
    }
  };

  private readonly onResize = (): void => {
    this.resize();
  };

  private readonly onVisibility = (): void => {
    // rAF is throttled while hidden; don't let the backlog fire on return.
    this.loop.reset();
    this.qualityGovernor.resetBudget();
    this.lastFrameMs = null;
    this.scheduleSave();
    this.saves.flush();
  };

  private readonly onPageHide = (): void => {
    this.scheduleSave();
    this.saves.flush();
  };

  private resize(): void {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.renderer.setPixelRatio(
      pixelRatioFor(this.quality, this.qualityLevel, window.devicePixelRatio),
    );
    // Shadow maps are the first cost to go when the frame rate stays low.
    this.renderer.shadowMap.enabled = this.qualityLevel === 0;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
    this.frameCamera(this.hudInsets());
  }

  /**
   * Vertical space covered by the stacked phone HUD. Wide layouts keep the
   * stats bottom-left and a side action bar, so the machine centre is free.
   */
  private hudInsets(): { top: number; bottom: number } {
    const stacked = window.innerHeight > window.innerWidth && window.innerHeight >= 480;
    if (!stacked) return { top: 0, bottom: 0 };

    const top = this.hud.topElement.getBoundingClientRect().bottom + 8;
    const bottom = window.innerHeight - this.hud.bottomElement.getBoundingClientRect().top + 8;
    return { top: Math.max(0, top), bottom: Math.max(0, bottom) };
  }

  /**
   * Frames the whole machine for the current aspect. Narrow screens get a
   * steeper, more top-down view so the machine fills a tall frame.
   */
  private frameCamera(insets: { top: number; bottom: number }): void {
    const { bed, wall, tray } = machineConfig;
    const halfWidth = bed.width / 2 + wall.thickness;
    const backZ = -bed.depth / 2 - wall.thickness;
    const frontZ = bed.depth / 2 + tray.depth + wall.thickness;
    const corners = [
      new THREE.Vector3(-halfWidth, 0, backZ),
      new THREE.Vector3(halfWidth, 0, backZ),
      new THREE.Vector3(-halfWidth, 0, frontZ),
      new THREE.Vector3(halfWidth, 0, frontZ),
      new THREE.Vector3(0, wall.height, backZ),
      new THREE.Vector3(0, tray.floorY, frontZ),
      new THREE.Vector3(0, 0, 0),
    ];

    // Tall frames use the configured phone pitch, which is flatter than a pure
    // overhead fit; wide frames keep the desktop three-quarter angle. A steep
    // pitch needs more camera distance to see the tray, so only lean on it when
    // the frame is actually tall.
    const portraitBlend = THREE.MathUtils.clamp((this.camera.aspect - 0.5) / 0.5, 0, 1);
    const pitch = THREE.MathUtils.degToRad(
      THREE.MathUtils.lerp(machineConfig.camera.portraitPitchDeg, this.basePitchDeg, portraitBlend),
    );
    const direction = new THREE.Vector3(0, Math.sin(pitch), Math.cos(pitch));

    // Fit inside the band the HUD leaves free, expressed in NDC.
    const screenHeight = Math.max(window.innerHeight, 1);
    const topInset = THREE.MathUtils.clamp(insets.top / screenHeight, 0, 0.32);
    const bottomInset = THREE.MathUtils.clamp(insets.bottom / screenHeight, 0, 0.42);
    const bandCenter = bottomInset - topInset;
    const bandHalf = Math.max(0.25, 1 - topInset - bottomInset);

    const projected = new THREE.Vector3();
    const fill = 0.86;
    const minDistance = Math.max(
      this.baseDistance * 0.5,
      (frontZ + 0.18 - this.viewTarget.z) / Math.max(direction.z, 0.2),
    );
    let distance = Math.max(this.baseDistance, minDistance);

    for (let pass = 0; pass < 6; pass += 1) {
      this.camera.position.copy(this.viewTarget).addScaledVector(direction, distance);
      this.camera.lookAt(this.viewTarget);
      this.camera.updateMatrixWorld();

      let maxExtent = 0;
      for (const corner of corners) {
        projected.copy(corner).project(this.camera);
        maxExtent = Math.max(
          maxExtent,
          Math.abs(projected.x),
          Math.abs((projected.y - bandCenter) / bandHalf),
        );
      }

      const correction = maxExtent / fill;
      if (Math.abs(correction - 1) < 0.01) break;
      distance = Math.max(minDistance, distance * correction);
    }

    this.baseCameraPosition.copy(this.camera.position);
  }
}

