export interface HudFrame {
  fps: number;
  stepMs: number;
  bodies: number;
  steps: number;
  credits: number;
  won: number;
  lost: number;
  bedCount: number;
  free: number;
  payback: number;
  muted: boolean;
  cascade: number;
  aimMode: boolean;
  topCarry: number;
  canDrop: boolean;
}

export interface HudHandlers {
  onDrop(): void;
  onInsertCoin(): void;
  onToggleMute(): void;
  onToggleAim(): void;
  onReset(): void;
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

/** DOM overlay: credits, session score, physics counters and arcade buttons. */
export class Hud {
  /** Top and bottom HUD rows, measured by the camera fit. */
  readonly topElement: HTMLElement;
  readonly bottomElement: HTMLElement;
  private readonly credits: HTMLElement;
  private readonly scoreLine: HTMLElement;
  private readonly stats: HTMLDListElement;
  private readonly soundButton: HTMLButtonElement;
  private readonly aimButton: HTMLButtonElement;
  private readonly dropButton: HTMLButtonElement;
  private readonly toast: HTMLElement;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(root: HTMLElement, handlers: HudHandlers) {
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
    top.append(title, score);

    const bottom = document.createElement('div');
    bottom.className = 'hud__bottom';
    this.bottomElement = bottom;

    this.stats = document.createElement('dl');
    this.stats.className = 'hud__stats';

    const actions = document.createElement('div');
    actions.className = 'hud__actions';
    this.soundButton = button('SOUND ON', 'hud__button', handlers.onToggleMute);
    this.aimButton = button('AIM OFF', 'hud__button', handlers.onToggleAim);
    this.dropButton = button('DROP', 'hud__button hud__button--primary', handlers.onDrop);
    actions.append(
      this.dropButton,
      button('INSERT COIN', 'hud__button', handlers.onInsertCoin),
      this.soundButton,
      this.aimButton,
      button('RESET', 'hud__button hud__button--ghost', handlers.onReset),
    );

    bottom.append(this.stats, actions);

    this.toast = document.createElement('div');
    this.toast.className = 'hud__toast';
    this.toast.setAttribute('role', 'status');
    this.toast.setAttribute('aria-live', 'polite');

    root.append(top, this.toast, bottom);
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
    this.soundButton.textContent = frame.muted ? 'SOUND OFF' : 'SOUND ON';
    this.aimButton.textContent = frame.aimMode ? 'AIM ON' : 'AIM OFF';
    this.dropButton.disabled = !frame.canDrop;
    const cascade = frame.cascade > 1 ? ` · CASCADE ×${frame.cascade}` : '';
    this.scoreLine.textContent = `${frame.won} won · ${frame.lost} lost · ${frame.bedCount} on bed${cascade}`;

    const rows: Array<[string, string, string]> = [
      ['fps', 'fps', frame.fps.toFixed(0)],
      ['step', 'step', `${frame.stepMs.toFixed(2)} ms`],
      ['bodies', 'bodies', String(frame.bodies)],
      ['steps', 'steps', String(frame.steps)],
      ['free', 'free', String(frame.free)],
      ['carry', 'carry', String(frame.topCarry)],
      ['payback', 'payback', frame.payback > 0 ? `${Math.round(frame.payback * 100)}%` : '—'],
    ];

    this.stats.replaceChildren(
      ...rows.flatMap(([id, label, value]) => {
        const row = document.createElement('div');
        row.className = `hud__stat hud__stat--${id}`;
        const term = document.createElement('dt');
        term.textContent = label;
        const detail = document.createElement('dd');
        detail.textContent = value;
        row.append(term, detail);
        return [row];
      }),
    );
  }
}

