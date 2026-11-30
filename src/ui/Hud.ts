import { BONUS_META } from '../config/bonusMeta';
import { BONUS_KINDS, type EffectKind } from '../sim/bonus';
import { MODE_LABELS, type GameMode, type ModeState } from '../sim/modes';

export interface HudFrame {
  credits: number;
  won: number;
  lost: number;
  bedCount: number;
  muted: boolean;
  cascade: number;
  aimMode: boolean;
  canDrop: boolean;
  effects: Array<{ kind: EffectKind; remainingSec: number; dropsLeft: number }>;
  tripleDrops: number;
  /** Help-panel toggles and the pusher phase bar. */
  snapshot: boolean;
  phaseBar: boolean;
  phase: number;
  safeLimit: number;
  mode: ModeState;
}

export interface HudHandlers {
  onDrop(): void;
  onInsertCoin(): void;
  onToggleMute(): void;
  onToggleAim(): void;
  onReset(): void;
  onToggleSnapshot(): void;
  onTogglePhaseBar(): void;
  onClearSave(): void;
  onSelectMode(mode: GameMode): void;
  onReplayMode(): void;
}

function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = className;
  element.textContent = label;
  element.addEventListener('click', () => {
    onClick();
    element.blur();
  });
  return element;
}

function iconButton(
  glyph: string,
  label: string,
  onClick: () => void,
): HTMLButtonElement {
  const element = button(glyph, 'hud__icon-button', onClick);
  element.setAttribute('aria-label', label);
  element.title = label;
  return element;
}

/** DOM overlay: credits, session score, physics counters and arcade buttons. */
export class Hud {
  /** Top and bottom HUD rows, measured by the camera fit. */
  readonly topElement: HTMLElement;
  readonly bottomElement: HTMLElement;
  private readonly credits: HTMLElement;
  private readonly scoreLine: HTMLElement;
  private readonly soundIcon: HTMLButtonElement;
  private readonly aimIcon: HTMLButtonElement;
  private readonly dropButton: HTMLButtonElement;
  private readonly toast: HTMLElement;
  private readonly effects: HTMLElement;
  private readonly bonus: HTMLElement;
  private readonly root: HTMLElement;
  private readonly panel: HTMLElement;
  private readonly helpButton: HTMLButtonElement;
  private readonly closeButton: HTMLButtonElement;
  private readonly phaseButton: HTMLButtonElement;
  private readonly snapshotButton: HTMLButtonElement;
  private readonly panelSoundButton: HTMLButtonElement;
  private readonly phaseBarEl: HTMLElement;
  private readonly phaseSafe: HTMLElement;
  private readonly phaseMarker: HTMLElement;
  private readonly modeCard: HTMLElement;
  private readonly modeName: HTMLElement;
  private readonly modeObjective: HTMLElement;
  private readonly modeStatus: HTMLElement;
  private readonly modeButtons = new Map<GameMode, HTMLButtonElement>();
  private readonly banner: HTMLElement;
  private readonly bannerTitle: HTMLElement;
  private readonly bannerText: HTMLElement;
  private panelOpen = false;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private bonusTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(root: HTMLElement, handlers: HudHandlers) {
    this.root = root;
    root.replaceChildren();

    const top = document.createElement('div');
    top.className = 'hud__top';
    this.topElement = top;

    const title = document.createElement('div');
    title.className = 'hud__title';
    title.textContent = 'Coin Pusher';

    const score = document.createElement('div');
    score.className = 'hud__score';
    const creditsRow = document.createElement('div');
    creditsRow.className = 'hud__credits-row';
    this.credits = document.createElement('span');
    this.credits.className = 'hud__credits';
    this.credits.textContent = '100';
    const label = document.createElement('span');
    label.className = 'hud__label';
    label.textContent = 'credits';
    creditsRow.append(this.credits, label);
    this.scoreLine = document.createElement('div');
    this.scoreLine.className = 'hud__score-line';
    score.append(creditsRow, this.scoreLine);

    const brand = document.createElement('div');
    brand.className = 'hud__brand';
    this.helpButton = document.createElement('button');
    this.helpButton.type = 'button';
    this.helpButton.className = 'hud__icon-button';
    this.helpButton.textContent = '?';
    this.helpButton.setAttribute('aria-label', 'Help and settings');
    this.helpButton.setAttribute('aria-expanded', 'false');
    this.helpButton.setAttribute('aria-controls', 'hud-help-panel');
    this.helpButton.addEventListener('click', () => this.setHelp(true));
    brand.append(title, this.helpButton);
    top.append(brand, score);

    const tools = document.createElement('div');
    tools.className = 'hud__tools';
    this.soundIcon = iconButton('♪', 'Sound on', handlers.onToggleMute);
    this.soundIcon.setAttribute('aria-pressed', 'true');
    const insertIcon = iconButton('+', 'Insert coin', handlers.onInsertCoin);
    this.aimIcon = iconButton('◎', 'Aim mode off', handlers.onToggleAim);
    this.aimIcon.setAttribute('aria-pressed', 'false');
    const resetIcon = iconButton('↻', 'Reset bed', handlers.onReset);
    tools.append(this.soundIcon, insertIcon, this.aimIcon, resetIcon);
    top.append(tools);

    const bottom = document.createElement('div');
    bottom.className = 'hud__bottom';
    this.bottomElement = bottom;

    const actions = document.createElement('div');
    actions.className = 'hud__actions';
    this.dropButton = button('DROP', 'hud__button hud__button--primary', handlers.onDrop);
    actions.append(this.dropButton);

    this.modeCard = document.createElement('div');
    this.modeCard.className = 'hud__mode';
    this.modeName = document.createElement('span');
    this.modeName.className = 'hud__mode-name';
    this.modeObjective = document.createElement('span');
    this.modeObjective.className = 'hud__mode-objective';
    this.modeStatus = document.createElement('span');
    this.modeStatus.className = 'hud__mode-status';
    this.modeCard.append(this.modeName, this.modeObjective, this.modeStatus);

    bottom.append(this.modeCard, actions);

    this.toast = document.createElement('div');
    this.toast.className = 'hud__toast';
    this.toast.setAttribute('role', 'status');
    this.toast.setAttribute('aria-live', 'polite');

    this.effects = document.createElement('div');
    this.effects.className = 'hud__effects hud__effects--empty';

    this.bonus = document.createElement('div');
    this.bonus.className = 'hud__bonus';
    this.bonus.setAttribute('role', 'status');
    this.bonus.setAttribute('aria-live', 'polite');

    this.phaseBarEl = document.createElement('div');
    this.phaseBarEl.className = 'hud__phase';
    this.phaseSafe = document.createElement('div');
    this.phaseSafe.className = 'hud__phase-safe';
    this.phaseMarker = document.createElement('div');
    this.phaseMarker.className = 'hud__phase-marker';
    this.phaseBarEl.append(this.phaseSafe, this.phaseMarker);

    this.panel = document.createElement('div');
    this.panel.className = 'hud__panel';
    this.panel.id = 'hud-help-panel';
    this.panel.hidden = true;
    const card = document.createElement('div');
    card.className = 'hud__panel-card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', 'hud-help-title');

    const panelHeader = document.createElement('div');
    panelHeader.className = 'hud__panel-header';
    const panelTitle = document.createElement('h2');
    panelTitle.id = 'hud-help-title';
    panelTitle.textContent = 'Help & settings';
    const close = button('CLOSE', 'hud__button hud__button--ghost', () => this.setHelp(false));
    this.closeButton = close;
    panelHeader.append(panelTitle, close);
    card.append(panelHeader);

    const legendTitle = document.createElement('h3');
    legendTitle.textContent = 'Bonus coins';
    const legend = document.createElement('ul');
    legend.className = 'hud__legend';
    for (const kind of BONUS_KINDS) {
      const meta = BONUS_META[kind];
      const item = document.createElement('li');
      const swatch = document.createElement('span');
      swatch.className = 'hud__swatch';
      swatch.style.background = meta.color;
      swatch.textContent = meta.glyph;
      const copy = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = meta.label;
      const rule = document.createElement('p');
      rule.textContent = meta.rule;
      copy.append(name, rule);
      item.append(swatch, copy);
      legend.append(item);
    }
    card.append(legendTitle, legend);

    const modeTitle = document.createElement('h3');
    modeTitle.textContent = 'Game mode';
    const modePicker = document.createElement('div');
    modePicker.className = 'hud__panel-actions';
    for (const mode of ['classic', 'tower', 'target'] as const) {
      const modeButton = button(
        MODE_LABELS[mode].name.toUpperCase(),
        'hud__button hud__button--ghost',
        () => handlers.onSelectMode(mode),
      );
      this.modeButtons.set(mode, modeButton);
      modePicker.append(modeButton);
    }
    card.append(modeTitle, modePicker);

    const settingsTitle = document.createElement('h3');
    settingsTitle.textContent = 'Settings';
    const panelActions = document.createElement('div');
    panelActions.className = 'hud__panel-actions';
    this.phaseButton = button(
      'PHASE BAR OFF',
      'hud__button hud__button--ghost',
      handlers.onTogglePhaseBar,
    );
    this.snapshotButton = button(
      'RESUME BED ON',
      'hud__button hud__button--ghost',
      handlers.onToggleSnapshot,
    );
    this.panelSoundButton = button(
      'SOUND ON',
      'hud__button hud__button--ghost',
      handlers.onToggleMute,
    );
    const clear = button('CLEAR SAVE', 'hud__button hud__button--ghost', () => {
      if (window.confirm('Clear saved progress? Credits, stats, settings and the bed reset.')) {
        this.setHelp(false);
        handlers.onClearSave();
      }
    });
    clear.classList.add('hud__button--danger');
    panelActions.append(
      this.phaseButton,
      this.snapshotButton,
      this.panelSoundButton,
      clear,
    );
    card.append(settingsTitle, panelActions);
    this.panel.append(card);
    this.panel.addEventListener('click', (event) => {
      if (event.target === this.panel) this.setHelp(false);
    });

    this.banner = document.createElement('div');
    this.banner.className = 'hud__banner';
    this.banner.hidden = true;
    const bannerCard = document.createElement('div');
    bannerCard.className = 'hud__banner-card';
    this.bannerTitle = document.createElement('h2');
    this.bannerText = document.createElement('p');
    const bannerActions = document.createElement('div');
    bannerActions.className = 'hud__panel-actions';
    bannerActions.append(
      button('PLAY AGAIN', 'hud__button hud__button--primary', handlers.onReplayMode),
      button(
        'CLASSIC',
        'hud__button hud__button--ghost',
        () => handlers.onSelectMode('classic'),
      ),
    );
    bannerCard.append(this.bannerTitle, this.bannerText, bannerActions);
    this.banner.append(bannerCard);

    root.append(
      top,
      this.toast,
      this.effects,
      this.bonus,
      this.phaseBarEl,
      this.banner,
      this.panel,
      bottom,
    );
  }

  get helpOpen(): boolean {
    return this.panelOpen;
  }

  setHelp(open: boolean): void {
    if (this.panelOpen === open) return;
    this.panelOpen = open;
    this.panel.hidden = !open;
    this.helpButton.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) this.closeButton.focus();
    else {
      // Buttons swallow keyboard shortcuts; hand focus back to the game.
      this.closeButton.blur();
      this.helpButton.blur();
    }
  }

  showBonus(label: string): void {
    this.bonus.textContent = label;
    this.bonus.classList.add('hud__bonus--visible');
    if (this.bonusTimer !== null) clearTimeout(this.bonusTimer);
    this.bonusTimer = setTimeout(() => {
      this.bonusTimer = null;
      this.bonus.classList.remove('hud__bonus--visible');
    }, 2200);
  }

  showToast(text: string, durationMs = 4600): void {
    this.toast.textContent = text;
    this.toast.classList.add('hud__toast--visible');
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastTimer = null;
      this.toast.classList.remove('hud__toast--visible');
    }, durationMs);
  }

  update(frame: HudFrame): void {
    this.credits.textContent = String(frame.credits);
    this.soundIcon.classList.toggle('hud__icon-button--off', frame.muted);
    this.soundIcon.setAttribute('aria-pressed', String(!frame.muted));
    this.soundIcon.setAttribute('aria-label', frame.muted ? 'Sound off' : 'Sound on');
    this.soundIcon.title = frame.muted ? 'Sound off (M)' : 'Sound on (M)';
    this.aimIcon.classList.toggle('hud__icon-button--active', frame.aimMode);
    this.aimIcon.setAttribute('aria-pressed', String(frame.aimMode));
    this.aimIcon.setAttribute('aria-label', frame.aimMode ? 'Aim mode on' : 'Aim mode off');
    this.aimIcon.title = frame.aimMode ? 'Aim on (G)' : 'Aim off (G)';
    this.panelSoundButton.textContent = frame.muted ? 'SOUND OFF' : 'SOUND ON';
    this.phaseButton.textContent = `PHASE BAR ${frame.phaseBar ? 'ON' : 'OFF'}`;
    this.snapshotButton.textContent = `RESUME BED ${frame.snapshot ? 'ON' : 'OFF'}`;
    this.root.classList.toggle('hud--phase', frame.phaseBar);
    this.phaseBarEl.classList.toggle('hud__phase--visible', frame.phaseBar);
    this.phaseSafe.style.width = `${Math.max(0, Math.min(1, frame.safeLimit)) * 100}%`;
    this.phaseMarker.style.left = `${Math.max(0, Math.min(1, frame.phase)) * 100}%`;
    this.dropButton.disabled = !frame.canDrop || frame.mode.phase !== 'playing';

    const modeMeta = MODE_LABELS[frame.mode.kind];
    this.modeName.textContent = modeMeta.name.toUpperCase();
    this.modeObjective.textContent = modeMeta.objective;
    this.modeCard.dataset.kind = frame.mode.kind;
    this.modeCard.dataset.phase = frame.mode.phase;
    if (frame.mode.phase === 'won') {
      this.modeStatus.textContent = `WON +${frame.mode.reward} · ${frame.mode.dropsUsed} DROPS`;
    } else if (frame.mode.phase === 'lost') {
      this.modeStatus.textContent = `OUT OF DROPS · ${frame.mode.dropsUsed} USED`;
    } else if (frame.mode.kind === 'classic' || frame.mode.dropsLimit === null) {
      this.modeStatus.textContent = 'OPEN-ENDED';
    } else {
      const budget = `${frame.mode.dropsUsed} / ${frame.mode.dropsLimit} DROPS`;
      if (frame.mode.kind === 'tower') {
        this.modeStatus.textContent = `${budget} · ${Math.round(frame.mode.progress * 100)}%`;
      } else {
        this.modeStatus.textContent = `${budget} · ${
          frame.mode.targetPicked ? 'TARGET LOCKED' : 'PICK A COIN'
        }`;
      }
    }
    for (const [mode, modeButton] of this.modeButtons) {
      modeButton.classList.toggle('hud__button--active', mode === frame.mode.kind);
    }

    const showBanner =
      frame.mode.kind !== 'classic' && frame.mode.phase !== 'playing';
    this.banner.hidden = !showBanner;
    if (showBanner) {
      const won = frame.mode.phase === 'won';
      this.bannerTitle.textContent = won
        ? frame.mode.kind === 'tower'
          ? 'Tower toppled'
          : 'Target landed'
        : frame.mode.kind === 'tower'
          ? 'Tower stood'
          : 'Target lost';
      this.bannerText.textContent = won
        ? `+${frame.mode.reward} credits · ${frame.mode.dropsUsed} drops used`
        : `${frame.mode.dropsUsed} drops used · no reward`;
    }
    const cascade = frame.cascade > 1 ? ` · CASCADE ×${frame.cascade}` : '';
    this.scoreLine.textContent = `${frame.won} won · ${frame.lost} lost · ${frame.bedCount} on bed${cascade}`;

    const labels: Record<string, string> = {
      overdrive: 'OVERDRIVE',
      shield: 'SHIELD',
      giant: 'GIANT',
    };
    const pills = frame.effects.map((effect) => {
      const seconds = `${Math.max(0, Math.ceil(effect.remainingSec))}s`;
      return effect.kind === 'giant'
        ? `GIANT ×${effect.dropsLeft} · ${seconds}`
        : `${labels[effect.kind]} ${seconds}`;
    });
    if (frame.tripleDrops > 0) pills.push(`TRIPLE ×${frame.tripleDrops}`);
    this.effects.replaceChildren(
      ...pills.map((text) => {
        const pill = document.createElement('span');
        pill.className = 'hud__effect';
        pill.textContent = text;
        return pill;
      }),
    );
    this.effects.classList.toggle('hud__effects--empty', pills.length === 0);
  }
}

