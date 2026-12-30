import Phaser from 'phaser';
import './style.css';
import { SoundEngine } from './game/audio';
import { GAME_HEIGHT, GAME_WIDTH, RETRY_SHORTCUT_GUARD_SEC } from './game/config';
import { InputController } from './game/controls';
import { RaceScene } from './game/raceScene';
import { RaceSimulation } from './game/simulation';
import { loadBestTime, loadMuted, saveBestTime, saveMuted } from './game/storage';
import type { HudSnapshot, RaceEvent } from './game/types';

function formatRank(rank: number): string {
  if (rank === 1) return '1st';
  if (rank === 2) return '2nd';
  if (rank === 3) return '3rd';
  return `${rank}th`;
}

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

const hudRankEl = getEl<HTMLSpanElement>('hud-rank-value');
const hudDistEl = getEl<HTMLSpanElement>('hud-dist-value');
const hudComboEl = getEl<HTMLSpanElement>('hud-combo-value');
const hudTimeEl = getEl<HTMLSpanElement>('hud-time-value');
const progressTrackEl = getEl<HTMLDivElement>('hud-progress-track');
const progPlayerEl = getEl<HTMLDivElement>('prog-player');

const titleBestEl = getEl<HTMLElement>('title-best-value');
const resultRankEl = getEl<HTMLHeadingElement>('result-rank');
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

const rotateHintEl = getEl<HTMLDivElement>('rotate-hint');
const btnDismissRotate = getEl<HTMLButtonElement>('btn-dismiss-rotate');

const soundEngine = new SoundEngine(loadMuted());
const sim = new RaceSimulation(loadBestTime());
const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

let lastPhase: HudSnapshot['phase'] | null = null;
let lastCountdownText = '';
let lastRankText = '';
let lastDistText = '';
let lastTimeText = '';
let lastComboText = '';
let lastCourseMeters = -1;
let lastProgressNow = -1;
let finishedAtMs = 0;
let rotateDismissed = false;
let cachedTrackWidth = 0;
let cleanedUp = false;
let rivalDotEls: HTMLDivElement[] = [];

function updateTrackWidth(): void {
  cachedTrackWidth = progressTrackEl.clientWidth;
}

function ensureRivalDots(skins: HudSnapshot['rivalSkins']): void {
  if (rivalDotEls.length === skins.length) return;
  for (const el of rivalDotEls) el.remove();
  rivalDotEls = skins.map((skinId, idx) => {
    const dot = document.createElement('div');
    dot.className = `prog-dot ${skinId}`;
    dot.title = `CPU ${idx + 1}`;
    progressTrackEl.insertBefore(dot, progPlayerEl);
    return dot;
  });
}

function setDotRatio(el: HTMLDivElement, ratio: number, trackWidth: number): void {
  const px = ratio * trackWidth;
  el.style.transform = `translate3d(${px.toFixed(1)}px, -50%, 0) translateX(-50%)`;
}

function refreshMuteButton(): void {
  const muted = soundEngine.isMuted();
  btnMuteIcon.textContent = muted ? '🔇' : '🔊';
  btnMute.setAttribute('aria-pressed', muted ? 'true' : 'false');
}

function updateRotateHint(): void {
  const isPortraitNarrow = window.innerHeight > window.innerWidth && window.innerWidth < 768;
  rotateHintEl.classList.toggle('hidden', !(isPortraitNarrow && !rotateDismissed));
}

function handleRaceEvent(event: RaceEvent): void {
  if (event.type === 'finish' && event.isNewRecord) {
    saveBestTime(event.bestTimeSec, sim.course.id);
  }
}

function renderHud(snap: HudSnapshot): void {
  ensureRivalDots(snap.rivalSkins);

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

    if (snap.phase === 'title') {
      titleBestEl.textContent = snap.bestTimeSec !== null ? `${formatTime(snap.bestTimeSec)}s` : '--.--';
      if (rotateHintEl.classList.contains('hidden')) {
        btnStart.focus({ preventScroll: true });
      }
    }

    if (snap.phase === 'finish') {
      finishedAtMs = performance.now();
      resultRankEl.textContent = `${formatRank(snap.rank)} PLACE`;
      resultTimeEl.textContent = `${formatTime(snap.elapsedSec)}s`;
      resultBestEl.textContent = snap.bestTimeSec !== null ? `${formatTime(snap.bestTimeSec)}s` : '--.--s';
      resultComboEl.textContent = String(snap.maxCombo);
      resultHitsEl.textContent = String(snap.hits);
      resultRecordBadgeEl.classList.toggle('hidden', !snap.isNewRecord);
      btnRetry.focus({ preventScroll: true });
    }

    if (snap.phase !== 'title') {
      updateTrackWidth();
    }
  }

  // カウントダウン＋GO!バナー
  const showBanner = snap.phase === 'countdown' || snap.showGoBanner;
  countdownEl.classList.toggle('hidden', !showBanner);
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

  const rankText = formatRank(snap.rank);
  if (rankText !== lastRankText) {
    lastRankText = rankText;
    hudRankEl.textContent = rankText;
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
    setDotRatio(progPlayerEl, snap.playerRatio, cachedTrackWidth);
    for (let i = 0; i < rivalDotEls.length; i += 1) {
      const ratio = snap.rivalRatios[i];
      if (ratio !== undefined) {
        setDotRatio(rivalDotEls[i], ratio, cachedTrackWidth);
      }
    }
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
    up: getEl<HTMLButtonElement>('btn-up'),
    down: getEl<HTMLButtonElement>('btn-down'),
    jump: getEl<HTMLButtonElement>('btn-jump'),
    slide: getEl<HTMLButtonElement>('btn-slide'),
  },
  getPhase: () => sim.phase,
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

btnMute.addEventListener('click', () => {
  soundEngine.unlock();
  const muted = soundEngine.toggleMute();
  saveMuted(muted);
  refreshMuteButton();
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

const cleanup = () => {
  if (cleanedUp) return;
  cleanedUp = true;
  inputController.destroy();
  soundEngine.dispose();
  document.removeEventListener('visibilitychange', onVisibilityChange);
  window.removeEventListener('resize', onResize);
  window.removeEventListener('orientationchange', onOrientationChange);
  portraitQuery?.removeEventListener('change', onPortraitChange);
  window.removeEventListener('pagehide', cleanup);
  window.removeEventListener('beforeunload', cleanup);
  game.destroy(true);
};

document.addEventListener('visibilitychange', onVisibilityChange);
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', onOrientationChange);
portraitQuery?.addEventListener('change', onPortraitChange);
window.addEventListener('pagehide', cleanup);
window.addEventListener('beforeunload', cleanup);

refreshMuteButton();
updateRotateHint();
renderHud(sim.getHudSnapshot());
