import type { RaceEvent } from './types';

interface ToneSpec {
  startFreq: number;
  endFreq: number;
  durationSec: number;
  type: OscillatorType;
  volume: number;
}

const SFX_PRESETS = {
  countdownTick: { startFreq: 440, endFreq: 440, durationSec: 0.12, type: 'triangle', volume: 0.16 },
  raceStart: { startFreq: 660, endFreq: 880, durationSec: 0.24, type: 'square', volume: 0.13 },
  laneChange: { startFreq: 280, endFreq: 420, durationSec: 0.06, type: 'sine', volume: 0.1 },
  jump: { startFreq: 260, endFreq: 580, durationSec: 0.14, type: 'triangle', volume: 0.14 },
  slide: { startFreq: 360, endFreq: 140, durationSec: 0.14, type: 'sawtooth', volume: 0.08 },
  boost: { startFreq: 480, endFreq: 1080, durationSec: 0.22, type: 'sawtooth', volume: 0.1 },
  obstacleHit: { startFreq: 170, endFreq: 62, durationSec: 0.2, type: 'sawtooth', volume: 0.18 },
} as const satisfies Record<string, ToneSpec>;

const MASTER_VOLUME = 0.8;

/**
 * 外部アセット不要の軽量 Web Audio 効果音シンセ。
 * iOS Safari の suspended / interrupted 両状態から復帰できるように管理する。
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private muted: boolean;

  constructor(initialMuted = false) {
    this.muted = initialMuted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(this.muted ? 0 : MASTER_VOLUME, this.ctx.currentTime);
    }
    return this.muted;
  }

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : MASTER_VOLUME;
      master.connect(ctx.destination);
      this.ctx = ctx;
      this.masterGain = master;
    }
    if (this.ctx.state !== 'running') {
      void this.ctx.resume().catch(() => {});
    }
  }

  handleVisibilityChange(hidden: boolean): void {
    if (!this.ctx) return;
    if (hidden && this.ctx.state === 'running') {
      void this.ctx.suspend().catch(() => {});
    } else if (!hidden && this.ctx.state !== 'running') {
      void this.ctx.resume().catch(() => {});
    }
  }

  handleEvent(event: RaceEvent): void {
    if (this.muted) return;
    switch (event.type) {
      case 'countdownTick':
      case 'raceStart':
      case 'laneChange':
      case 'jump':
      case 'slide':
      case 'boost':
      case 'obstacleHit':
        this.playTone(SFX_PRESETS[event.type]);
        break;
      case 'obstacleClear': {
        const boost = Math.min(event.combo, 8) * 35;
        this.playTone({
          startFreq: 520 + boost,
          endFreq: 760 + boost,
          durationSec: 0.11,
          type: 'sine',
          volume: 0.11,
        });
        break;
      }
      case 'finish':
        this.playFinishFanfare(event.rank === 1);
        break;
    }
  }

  private playTone(spec: ToneSpec): void {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = spec.type;
    osc.frequency.setValueAtTime(spec.startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, spec.endFreq), now + spec.durationSec);
    gain.gain.setValueAtTime(spec.volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + spec.durationSec);
    osc.connect(gain);
    gain.connect(master);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
    osc.start(now);
    osc.stop(now + spec.durationSec + 0.02);
  }

  private playFinishFanfare(won: boolean): void {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master || ctx.state !== 'running') return;

    const notes = won ? [523.25, 659.25, 783.99, 1046.5] : [440, 523.25, 659.25];
    notes.forEach((freq, idx) => {
      const start = ctx.currentTime + idx * 0.09;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.14, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.28);
      osc.connect(gain);
      gain.connect(master);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
      };
      osc.start(start);
      osc.stop(start + 0.3);
    });
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
    }
  }
}
