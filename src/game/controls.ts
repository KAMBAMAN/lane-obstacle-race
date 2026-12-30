import type { GamePhase, InputCommand } from './types';

interface ControlElements {
  container: HTMLElement;
  up: HTMLButtonElement;
  down: HTMLButtonElement;
  speedUp: HTMLButtonElement;
  speedDown: HTMLButtonElement;
  push: HTMLButtonElement;
}

interface InputControllerOptions {
  elements: ControlElements;
  getPhase: () => GamePhase;
  isModalBlocking: () => boolean;
  canRetryShortcut: () => boolean;
  onCommand: (command: InputCommand) => void;
  onTitleVehicleStep: (delta: -1 | 1, followFocus: boolean) => void;
  onStartShortcut: () => void;
  onRetryShortcut: () => void;
  onFirstGesture: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function mapRacingKey(code: string): InputCommand | null {
  switch (code) {
    case 'ArrowUp':
    case 'KeyW':
      return 'laneUp';
    case 'ArrowDown':
    case 'KeyS':
      return 'laneDown';
    case 'ArrowRight':
    case 'KeyD':
      return 'speedUp';
    case 'ArrowLeft':
    case 'KeyA':
      return 'speedDown';
    case 'Space':
    case 'KeyJ':
    case 'KeyZ':
      return 'push';
    default:
      return null;
  }
}

/**
 * PCキーボードとスマホ横持ちマルチタッチボタンを一元管理する入力コントローラ。
 * Pointer Capture と pointerId 追跡で、親指のズレや複数タッチ・画面非表示時の張り付きを防ぐ。
 */
export class InputController {
  private readonly opts: InputControllerOptions;
  private readonly activePointers = new Map<HTMLButtonElement, Set<number>>();
  private readonly cleanups: Array<() => void> = [];

  constructor(opts: InputControllerOptions) {
    this.opts = opts;
    this.bindButtons();
    this.bindKeyboard();
    this.bindLifecycleResets();
  }

  resetState(): void {
    for (const [btn, ids] of this.activePointers.entries()) {
      ids.clear();
      btn.classList.remove('active');
    }
  }

  private bindButtons(): void {
    const onContextMenu = (ev: MouseEvent) => ev.preventDefault();
    this.opts.elements.container.addEventListener('contextmenu', onContextMenu);
    this.cleanups.push(() =>
      this.opts.elements.container.removeEventListener('contextmenu', onContextMenu)
    );

    const entries: Array<[HTMLButtonElement, InputCommand]> = [
      [this.opts.elements.up, 'laneUp'],
      [this.opts.elements.down, 'laneDown'],
      [this.opts.elements.speedUp, 'speedUp'],
      [this.opts.elements.speedDown, 'speedDown'],
      [this.opts.elements.push, 'push'],
    ];

    for (const [btn, cmd] of entries) {
      const pointerSet = new Set<number>();
      this.activePointers.set(btn, pointerSet);

      const onDown = (ev: PointerEvent) => {
        if (ev.pointerType === 'mouse' && ev.button !== 0) return;
        const phase = this.opts.getPhase();
        const isSpeedCmd = cmd === 'speedUp' || cmd === 'speedDown';
        if (phase === 'countdown' && !isSpeedCmd) return;
        if (phase !== 'racing' && phase !== 'countdown') return;

        ev.preventDefault();
        this.opts.onFirstGesture();

        if (btn.classList.contains('at-limit')) return;

        pointerSet.add(ev.pointerId);
        btn.classList.add('active');
        try {
          btn.setPointerCapture(ev.pointerId);
        } catch {
          // キャプチャ未対応環境は pointerleave でフォールバック解除
        }
        this.opts.onCommand(cmd);
      };

      const onRelease = (ev: PointerEvent) => {
        pointerSet.delete(ev.pointerId);
        if (pointerSet.size === 0) {
          btn.classList.remove('active');
        }
      };

      const onLeave = (ev: PointerEvent) => {
        let captured = false;
        try {
          captured = btn.hasPointerCapture(ev.pointerId);
        } catch {
          captured = false;
        }
        if (!captured) {
          onRelease(ev);
        }
      };

      btn.addEventListener('pointerdown', onDown, { passive: false });
      btn.addEventListener('pointerup', onRelease);
      btn.addEventListener('pointercancel', onRelease);
      btn.addEventListener('lostpointercapture', onRelease);
      btn.addEventListener('pointerleave', onLeave);

      this.cleanups.push(() => {
        btn.removeEventListener('pointerdown', onDown);
        btn.removeEventListener('pointerup', onRelease);
        btn.removeEventListener('pointercancel', onRelease);
        btn.removeEventListener('lostpointercapture', onRelease);
        btn.removeEventListener('pointerleave', onLeave);
      });
    }
  }

  private bindKeyboard(): void {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (isEditableTarget(ev.target)) return;
      if (this.opts.isModalBlocking()) return;

      const phase = this.opts.getPhase();

      if (phase === 'title') {
        const isRadioTarget =
          ev.target instanceof HTMLElement && ev.target.getAttribute('role') === 'radio';

        if (
          ev.code === 'ArrowRight' ||
          ev.code === 'ArrowLeft' ||
          ev.code === 'ArrowDown' ||
          ev.code === 'ArrowUp' ||
          ev.code === 'KeyD' ||
          ev.code === 'KeyA'
        ) {
          ev.preventDefault();
          if (ev.repeat) return;
          const delta: -1 | 1 =
            ev.code === 'ArrowRight' || ev.code === 'ArrowDown' || ev.code === 'KeyD' ? 1 : -1;
          this.opts.onFirstGesture();
          this.opts.onTitleVehicleStep(delta, isRadioTarget);
          return;
        }

        const focusedButton = ev.target instanceof HTMLButtonElement;
        if ((!focusedButton || isRadioTarget) && (ev.code === 'Enter' || ev.code === 'Space')) {
          ev.preventDefault();
          if (ev.repeat) return;
          this.opts.onFirstGesture();
          this.opts.onStartShortcut();
        }
        return;
      }

      if (phase === 'finish' || phase === 'gameover') {
        if (!this.opts.canRetryShortcut()) {
          // ゴール/ゲームオーバー直後の長押しリピート・残入力による誤クリックを確実に抑止
          if (ev.code === 'Enter' || ev.code === 'Space' || ev.code === 'KeyR') {
            ev.preventDefault();
          }
          return;
        }
        const focusedButton = ev.target instanceof HTMLButtonElement;
        if (ev.code === 'KeyR' || (!focusedButton && (ev.code === 'Enter' || ev.code === 'Space'))) {
          ev.preventDefault();
          if (ev.repeat) return;
          this.opts.onFirstGesture();
          this.opts.onRetryShortcut();
        }
        return;
      }

      if (phase === 'countdown') {
        const cmd = mapRacingKey(ev.code);
        if (cmd || ev.code === 'Enter') {
          // カウントダウン中のフライング操作でミュートボタン等が誤発火しないよう抑止
          ev.preventDefault();
          if (ev.repeat) return;
          if (cmd === 'speedUp' || cmd === 'speedDown') {
            this.opts.onFirstGesture();
            this.opts.onCommand(cmd);
          }
        }
        return;
      }

      if (phase !== 'racing') return;

      const cmd = mapRacingKey(ev.code);
      if (cmd) {
        ev.preventDefault();
        if (ev.repeat) return;
        this.opts.onFirstGesture();
        this.opts.onCommand(cmd);
      }
    };

    window.addEventListener('keydown', onKeyDown, { passive: false });
    this.cleanups.push(() => window.removeEventListener('keydown', onKeyDown));
  }

  private bindLifecycleResets(): void {
    const onBlur = () => this.resetState();
    const onVisibility = () => {
      if (document.hidden) this.resetState();
    };
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    this.cleanups.push(() => {
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
    });
  }

  destroy(): void {
    this.resetState();
    for (const fn of this.cleanups) fn();
    this.cleanups.length = 0;
  }
}
