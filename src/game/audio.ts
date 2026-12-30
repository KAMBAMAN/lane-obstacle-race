import type { RaceEvent } from './types';

interface ToneSpec {
  startFreq: number;
  endFreq: number;
  durationSec: number;
  type: OscillatorType;
  volume: number;
}

const MASTER_VOLUME = 0.8;

const SFX_PRESETS = {
  countdownTick: { startFreq: 440, endFreq: 440, durationSec: 0.12, type: 'triangle', volume: 0.16 },
  raceStart: { startFreq: 660, endFreq: 880, durationSec: 0.24, type: 'square', volume: 0.13 },
  laneChange: { startFreq: 280, endFreq: 420, durationSec: 0.06, type: 'sine', volume: 0.1 },
  push: { startFreq: 320, endFreq: 620, durationSec: 0.11, type: 'triangle', volume: 0.13 },
  boost: { startFreq: 480, endFreq: 1080, durationSec: 0.22, type: 'sawtooth', volume: 0.1 },
  obstacleHit: { startFreq: 170, endFreq: 62, durationSec: 0.2, type: 'sawtooth', volume: 0.18 },
} as const satisfies Record<string, ToneSpec>;

/**
 * 外部アセット不要の軽量 Web Audio 効果音シンセ。
 * iOS Safari の suspended / interrupted / closed 状態から安全に復帰できるように管理する。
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
    if (this.masterGain && this.ctx && this.ctx.state !== 'closed') {
      this.masterGain.gain.setValueAtTime(this.muted ? 0 : MASTER_VOLUME, this.ctx.currentTime);
    }
    return this.muted;
  }

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx || this.ctx.state === 'closed') {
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
    if (!this.ctx || this.ctx.state === 'closed') return;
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
      case 'push':
      case 'boost':
      case 'obstacleHit':
        this.playTone(SFX_PRESETS[event.type]);
        break;
      case 'speedChange': {
        const base = 240 + event.level * 70;
        this.playTone({
          startFreq: event.direction === 'up' ? base - 50 : base + 50,
          endFreq: base,
          durationSec: 0.08,
          type: 'sine',
          volume: 0.1,
        });
        break;
      }
      case 'obstacleClear': {
        const boost = Math.min(event.combo, 8) * 35;
        this.playTone({
          startFreq: 520 + boost,
          endFreq: 780 + boost,
          durationSec: 0.11,
          type: 'sine',
          volume: 0.12,
        });
        break;
      }
      case 'finish':
        this.playFinishFanfare(event.isNewRecord);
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

  private playFinishFanfare(isNewRecord: boolean): void {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master || ctx.state !== 'running') return;

    const notes = isNewRecord ? [523.25, 659.25, 783.99, 1046.5] : [440, 523.25, 659.25];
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
