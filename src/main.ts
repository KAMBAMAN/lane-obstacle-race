import Phaser from 'phaser';
import './style.css';
import { SoundEngine } from './game/audio';
import {
  GAME_HEIGHT,
  GAME_WIDTH,
  MAX_SPEED_LEVEL,
  MIN_SPEED_LEVEL,
  RETRY_SHORTCUT_GUARD_SEC,
} from './game/config';
import { InputController } from './game/controls';
import { RaceScene } from './game/raceScene';
import { RaceSimulation } from './game/simulation';
import { loadBestTime, loadMuted, saveBestTime, saveMuted } from './game/storage';
import type { HudSnapshot, RaceEvent } from './game/types';

function formatTime(sec: number): string {
  return sec.toFixed(2).padStart(5, '0');
}

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Required element #${id} not found`);
  return el as T;
}

const hudEl = getEl<HTMLDivElement>('hud');
const touchControlsEl = getEl<HTMLDivElement>('touch-controls');
const overlayTitleEl = getEl<HTMLDivElement>('overlay-title');
const overlayFinishEl = getEl<HTMLDivElement>('overlay-finish');
const countdownEl = getEl<HTMLDivElement>('countdown');
const countdownTextEl = getEl<HTMLSpanElement>('countdown-text');

const hudSpeedPillEl = getEl<HTMLDivElement>('hud-speed-pill');
const hudSpeedEl = getEl<HTMLSpanElement>('hud-speed-value');
const hudSpeedBarsEl = getEl<HTMLDivElement>('hud-speed-bars');
const speedBarEls = Array.from(hudSpeedBarsEl.querySelectorAll<HTMLSpanElement>('.speed-bar'));
const hudDistEl = getEl<HTMLSpanElement>('hud-dist-value');
const hudComboEl = getEl<HTMLSpanElement>('hud-combo-value');
const hudTimeEl = getEl<HTMLSpanElement>('hud-time-value');
const progressTrackEl = getEl<HTMLDivElement>('hud-progress-track');
const progPlayerEl = getEl<HTMLDivElement>('prog-player');

const titleBestEl = getEl<HTMLElement>('title-best-value');
const resultTimeEl = getEl<HTMLSpanElement>('result-time');
const resultBestEl = getEl<HTMLSpanElement>('result-best');
const resultComboEl = getEl<HTMLSpanElement>('result-combo');
const resultHitsEl = getEl<HTMLSpanElement>('result-hits');
const resultRecordBadgeEl = getEl<HTMLParagraphElement>('result-record-badge');

const btnMute = getEl<HTMLButtonElement>('btn-mute');
const btnMuteIcon = getEl<HTMLSpanElement>('btn-mute-icon');
const btnStart = getEl<HTMLButtonElement>('btn-start');
const btnRetry = getEl<HTMLButtonElement>('btn-retry');
const btnBackTitle = getEl<HTMLButtonElement>('btn-back-title');
const btnUp = getEl<HTMLButtonElement>('btn-up');
const btnDown = getEl<HTMLButtonElement>('btn-down');
const btnSpeedUp = getEl<HTMLButtonElement>('btn-speed-up');
const btnSpeedDown = getEl<HTMLButtonElement>('btn-speed-down');
const btnPush = getEl<HTMLButtonElement>('btn-push');

const rotateHintEl = getEl<HTMLDivElement>('rotate-hint');
const btnDismissRotate = getEl<HTMLButtonElement>('btn-dismiss-rotate');

const soundEngine = new SoundEngine(loadMuted());
const sim = new RaceSimulation(loadBestTime());
const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

let lastPhase: HudSnapshot['phase'] | null = null;
let lastShowBanner = false;
let lastCountdownText = '';
let lastSpeedLevel = -1;
let lastBoosted = false;
let lastDistText = '';
let lastTimeText = '';
let lastComboText = '';
let lastCourseMeters = -1;
let lastProgressNow = -1;
let lastDotPx = '';
let finishedAtMs = 0;
let rotateDismissed = false;
let rotateVisible = false;
let cachedTrackWidth = 0;
let cleanedUp = false;

function updateTrackWidth(): void {
  const w = progressTrackEl.clientWidth;
  if (w > 0 && w !== cachedTrackWidth) {
    cachedTrackWidth = w;
    lastDotPx = '';
  }
}

function setDotRatio(ratio: number, trackWidth: number): void {
  const pxStr = (ratio * trackWidth).toFixed(1);
  if (pxStr === lastDotPx) return;
  lastDotPx = pxStr;
  progPlayerEl.style.transform = `translate3d(${pxStr}px, -50%, 0) translateX(-50%)`;
}

function focusPrimaryButtonForPhase(): void {
  if (rotateVisible) return;
  if (sim.phase === 'title') {
    btnStart.focus({ preventScroll: true });
  } else if (sim.phase === 'finish') {
    btnRetry.focus({ preventScroll: true });
  }
}

function refreshMuteButton(): void {
  const muted = soundEngine.isMuted();
  btnMuteIcon.textContent = muted ? '🔇' : '🔊';
  btnMute.setAttribute('aria-pressed', muted ? 'true' : 'false');
}

function updateRotateHint(): void {
  const isPortraitNarrow = window.innerHeight > window.innerWidth && window.innerWidth < 768;
  const nextVisible = isPortraitNarrow && !rotateDismissed;
  if (nextVisible === rotateVisible) return;
  rotateVisible = nextVisible;
  rotateHintEl.classList.toggle('hidden', !nextVisible);
  if (nextVisible) {
    btnDismissRotate.focus({ preventScroll: true });
  } else {
    focusPrimaryButtonForPhase();
  }
}

function handleRaceEvent(event: RaceEvent): void {
  if (event.type === 'finish' && event.isNewRecord) {
    saveBestTime(event.bestTimeSec, sim.course.id);
  }
}

function renderHud(snap: HudSnapshot): void {
  if (snap.phase !== lastPhase) {
    const prevPhase = lastPhase;
    lastPhase = snap.phase;

    if (prevPhase === 'racing' && snap.phase !== 'racing') {
      inputController.resetState();
    }

    overlayTitleEl.classList.toggle('hidden', snap.phase !== 'title');
    overlayFinishEl.classList.toggle('hidden', snap.phase !== 'finish');
    hudEl.classList.toggle('hidden', snap.phase === 'title');
    touchControlsEl.classList.toggle('hidden', snap.phase !== 'racing' && snap.phase !== 'countdown');

    const countdownLocked = snap.phase === 'countdown';
    btnUp.classList.toggle('countdown-locked', countdownLocked);
    btnDown.classList.toggle('countdown-locked', countdownLocked);
    btnPush.classList.toggle('countdown-locked', countdownLocked);

    if (snap.phase === 'title') {
      titleBestEl.textContent = snap.bestTimeSec !== null ? `${formatTime(snap.bestTimeSec)}s` : '--.--s';
      focusPrimaryButtonForPhase();
    }

    if (snap.phase === 'finish') {
      finishedAtMs = performance.now();
      resultTimeEl.textContent = `${formatTime(snap.elapsedSec)}s`;
      resultBestEl.textContent = snap.bestTimeSec !== null ? `${formatTime(snap.bestTimeSec)}s` : '--.--s';
      resultComboEl.textContent = String(snap.maxCombo);
      resultHitsEl.textContent = String(snap.hits);
      resultRecordBadgeEl.classList.toggle('hidden', !snap.isNewRecord);
      focusPrimaryButtonForPhase();
    }

    if (snap.phase !== 'title') {
      updateTrackWidth();
    }
  }

  // カウントダウン＋GO!バナー（差分更新）
  const showBanner = snap.phase === 'countdown' || snap.showGoBanner;
  if (showBanner !== lastShowBanner) {
    lastShowBanner = showBanner;
    countdownEl.classList.toggle('hidden', !showBanner);
  }
  if (showBanner) {
    const nextText = snap.phase === 'countdown' ? String(Math.max(1, snap.countdownValue)) : 'GO!';
    if (nextText !== lastCountdownText) {
      lastCountdownText = nextText;
      countdownTextEl.textContent = nextText;
    }
  } else {
    lastCountdownText = '';
  }

  if (snap.phase === 'title') return;

  if (snap.speedLevel !== lastSpeedLevel) {
    lastSpeedLevel = snap.speedLevel;
    hudSpeedEl.textContent = `LV ${snap.speedLevel}/${MAX_SPEED_LEVEL}`;
    hudSpeedPillEl.setAttribute('aria-label', `速度レベル ${snap.speedLevel} / ${MAX_SPEED_LEVEL}`);
    for (let i = 0; i < speedBarEls.length; i += 1) {
      speedBarEls[i].classList.toggle('active', i < snap.speedLevel);
    }
    const atMax = snap.speedLevel >= MAX_SPEED_LEVEL;
    const atMin = snap.speedLevel <= MIN_SPEED_LEVEL;
    btnSpeedUp.classList.toggle('at-limit', atMax);
    btnSpeedUp.setAttribute('aria-disabled', atMax ? 'true' : 'false');
    btnSpeedDown.classList.toggle('at-limit', atMin);
    btnSpeedDown.setAttribute('aria-disabled', atMin ? 'true' : 'false');
  }

  if (snap.boosted !== lastBoosted) {
    lastBoosted = snap.boosted;
    hudSpeedPillEl.classList.toggle('boosted', snap.boosted);
  }

  const distText = `${snap.distanceMeters} / ${snap.courseMeters}m`;
  if (distText !== lastDistText) {
    lastDistText = distText;
    hudDistEl.textContent = distText;
  }

  const timeText = formatTime(snap.elapsedSec);
  if (timeText !== lastTimeText) {
    lastTimeText = timeText;
    hudTimeEl.textContent = timeText;
  }

  const comboText = snap.combo >= 2 ? `${snap.combo} COMBO` : '';
  if (comboText !== lastComboText) {
    lastComboText = comboText;
    if (comboText) {
      hudComboEl.textContent = comboText;
      hudComboEl.classList.remove('hidden');
    } else {
      hudComboEl.classList.add('hidden');
    }
  }

  if (snap.courseMeters !== lastCourseMeters) {
    lastCourseMeters = snap.courseMeters;
    progressTrackEl.setAttribute('aria-valuemax', String(snap.courseMeters));
  }
  if (snap.distanceMeters !== lastProgressNow) {
    lastProgressNow = snap.distanceMeters;
    progressTrackEl.setAttribute('aria-valuenow', String(snap.distanceMeters));
  }

  if (cachedTrackWidth > 0) {
    setDotRatio(snap.playerRatio, cachedTrackWidth);
  }
}

const scene = new RaceScene(sim, soundEngine, renderHud, handleRaceEvent, reducedMotion);

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game-root',
  width: GAME_WIDTH,
  height: GAME_HEIGHT,
  backgroundColor: '#0f172a',
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  render: {
    antialias: false,
    powerPreference: 'default',
  },
  scene: [scene],
});

function startRace(): void {
  soundEngine.unlock();
  inputController.resetState();
  sim.startNewRace(true);
  scene.resetVisualState();
}

const inputController = new InputController({
  elements: {
    container: touchControlsEl,
    up: btnUp,
    down: btnDown,
    speedUp: btnSpeedUp,
    speedDown: btnSpeedDown,
    push: btnPush,
  },
  getPhase: () => sim.phase,
  isModalBlocking: () => rotateVisible,
  canRetryShortcut: () => performance.now() - finishedAtMs >= RETRY_SHORTCUT_GUARD_SEC * 1000,
  onCommand: (cmd) => sim.handleInput(cmd),
  onStartShortcut: startRace,
  onRetryShortcut: startRace,
  onFirstGesture: () => soundEngine.unlock(),
});

btnStart.addEventListener('click', startRace);
btnRetry.addEventListener('click', startRace);
btnBackTitle.addEventListener('click', () => {
  soundEngine.unlock();
  inputController.resetState();
  sim.returnToTitle();
  scene.resetVisualState();
});

btnMute.addEventListener('click', (ev) => {
  soundEngine.unlock();
  const muted = soundEngine.toggleMute();
  saveMuted(muted);
  refreshMuteButton();
  // マウス/タッチ操作時はフォーカス残留による Space/Enter 誤トグルを防ぐ
  if (ev.detail > 0) {
    btnMute.blur();
  }
});

btnDismissRotate.addEventListener('click', () => {
  rotateDismissed = true;
  updateRotateHint();
});

const onResize = () => {
  updateRotateHint();
  updateTrackWidth();
};
const onVisibilityChange = () => soundEngine.handleVisibilityChange(document.hidden);
const onOrientationChange = () => {
  window.requestAnimationFrame(onResize);
};
const portraitQuery = window.matchMedia?.('(orientation: portrait)');
const onPortraitChange = () => onResize();

const trackResizeObserver =
  typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(() => updateTrackWidth())
    : null;
trackResizeObserver?.observe(progressTrackEl);

const cleanup = () => {
  if (cleanedUp) return;
  cleanedUp = true;
  trackResizeObserver?.disconnect();
  inputController.destroy();
  soundEngine.dispose();
  document.removeEventListener('visibilitychange', onVisibilityChange);
  window.removeEventListener('resize', onResize);
  window.removeEventListener('orientationchange', onOrientationChange);
  portraitQuery?.removeEventListener('change', onPortraitChange);
  window.removeEventListener('pagehide', onPageHide);
  window.removeEventListener('pageshow', onPageShow);
  game.destroy(true);
};

// iOS Safari 等の BFCache 復元を壊さないよう persisted=true では破棄しない
const onPageHide = (ev: PageTransitionEvent) => {
  if (ev.persisted) {
    inputController.resetState();
    soundEngine.handleVisibilityChange(true);
  } else {
    cleanup();
  }
};

const onPageShow = (ev: PageTransitionEvent) => {
  if (ev.persisted) {
    updateRotateHint();
    updateTrackWidth();
  }
};

document.addEventListener('visibilitychange', onVisibilityChange);
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', onOrientationChange);
portraitQuery?.addEventListener('change', onPortraitChange);
window.addEventListener('pagehide', onPageHide);
window.addEventListener('pageshow', onPageShow);

refreshMuteButton();
updateRotateHint();
renderHud(sim.getHudSnapshot());
