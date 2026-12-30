import type { GamePhase, InputCommand } from './types';

interface ControlElements {
  up: HTMLButtonElement;
  down: HTMLButtonElement;
  jump: HTMLButtonElement;
  slide: HTMLButtonElement;
}

interface InputControllerOptions {
  elements: ControlElements;
  getPhase: () => GamePhase;
  canRetryShortcut: () => boolean;
  onCommand: (command: InputCommand) => void;
  onStartShortcut: () => void;
  onRetryShortcut: () => void;
  onFirstGesture: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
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
    const entries: Array<[HTMLButtonElement, InputCommand]> = [
      [this.opts.elements.up, 'laneUp'],
      [this.opts.elements.down, 'laneDown'],
      [this.opts.elements.jump, 'jump'],
      [this.opts.elements.slide, 'slide'],
    ];

    for (const [btn, cmd] of entries) {
      const pointerSet = new Set<number>();
      this.activePointers.set(btn, pointerSet);

      const onDown = (ev: PointerEvent) => {
        if (ev.pointerType === 'mouse' && ev.button !== 0) return;
        if (this.opts.getPhase() !== 'racing' && this.opts.getPhase() !== 'countdown') return;
        ev.preventDefault();
        this.opts.onFirstGesture();

        pointerSet.add(ev.pointerId);
        btn.classList.add('active');
        try {
          btn.setPointerCapture(ev.pointerId);
        } catch {
          // 未サポートブラウザでは無視
        }
        this.opts.onCommand(cmd);
      };

      const onRelease = (ev: PointerEvent) => {
        pointerSet.delete(ev.pointerId);
        if (pointerSet.size === 0) {
          btn.classList.remove('active');
        }
      };

      btn.addEventListener('pointerdown', onDown, { passive: false });
      btn.addEventListener('pointerup', onRelease);
      btn.addEventListener('pointercancel', onRelease);
      btn.addEventListener('lostpointercapture', onRelease);

      this.cleanups.push(() => {
        btn.removeEventListener('pointerdown', onDown);
        btn.removeEventListener('pointerup', onRelease);
        btn.removeEventListener('pointercancel', onRelease);
        btn.removeEventListener('lostpointercapture', onRelease);
      });
    }
  }

  private bindKeyboard(): void {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.repeat || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (isEditableTarget(ev.target)) return;

      const phase = this.opts.getPhase();

      if (phase === 'title') {
        const focusedButton = ev.target instanceof HTMLButtonElement;
        if (!focusedButton && (ev.code === 'Enter' || ev.code === 'Space')) {
          ev.preventDefault();
          this.opts.onFirstGesture();
          this.opts.onStartShortcut();
        }
        return;
      }

      if (phase === 'finish') {
        if (!this.opts.canRetryShortcut()) {
          // ゴール直後のジャンプ残入力でボタンが誤クリックされるのを防ぐ
          if (ev.code === 'Enter' || ev.code === 'Space' || ev.code === 'KeyR') {
            ev.preventDefault();
          }
          return;
        }
        const focusedButton = ev.target instanceof HTMLButtonElement;
        if (ev.code === 'KeyR' || (!focusedButton && (ev.code === 'Enter' || ev.code === 'Space'))) {
          ev.preventDefault();
          this.opts.onFirstGesture();
          this.opts.onRetryShortcut();
        }
        return;
      }

      if (phase !== 'racing') return;

      this.opts.onFirstGesture();

      switch (ev.code) {
        case 'ArrowUp':
        case 'KeyW':
          ev.preventDefault();
          this.opts.onCommand('laneUp');
          break;
        case 'ArrowDown':
        case 'KeyS':
          ev.preventDefault();
          this.opts.onCommand('laneDown');
          break;
        case 'Space':
        case 'ArrowRight':
        case 'KeyJ':
          ev.preventDefault();
          this.opts.onCommand('jump');
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
        case 'KeyZ':
        case 'KeyK':
        case 'KeyX':
          ev.preventDefault();
          this.opts.onCommand('slide');
          break;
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
