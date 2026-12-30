import Phaser from 'phaser';
import type { SoundEngine } from './audio';
import {
  FIXED_DT,
  GAME_HEIGHT,
  GAME_WIDTH,
  LANE_CENTERS_Y,
  LANE_COUNT,
  LANE_HEIGHT,
  MAX_FRAME_DELTA,
  PIXELS_PER_METER,
  PLAYER_SCREEN_X,
  STOP_ZONE_LENGTH,
  THEME_COLORS,
  TRACK_BOTTOM_Y,
  TRACK_TOP_Y,
} from './config';
import type { RaceSimulation } from './simulation';
import type { HazardKind, HudSnapshot, PlayerAction, RaceEvent, VehicleId } from './types';

interface FloatingTextSlot {
  text: Phaser.GameObjects.Text;
  active: boolean;
  life: number;
  maxLife: number;
  vy: number;
  lastMessage: string;
  lastColor: string;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: number;
  life: number;
  maxLife: number;
}

const STATIC_SKY_KEY = 'static_sky_bg';
const STATIC_TRACK_KEY = 'static_track_fg';
const SHAKE_MARGIN = 20;
const MAX_PARTICLES = 96;
const FLOATING_TEXT_POOL_SIZE = 8;

/**
 * 固定X座標の自機を中心に、標識・5種類の障害物（落石・おばけ・落とし穴・一時停止・救急車）を描画するシーン。
 */
export class RaceScene extends Phaser.Scene {
  private readonly sim: RaceSimulation;
  private readonly soundEngine: SoundEngine;
  private readonly onHudUpdate: (snapshot: HudSnapshot) => void;
  private readonly onRaceEvent: (event: RaceEvent) => void;
  private readonly reducedMotion: boolean;

  private accumulator = 0;
  private hudEmitTimer = 0;
  private animTime = 0;
  private shakeTimer = 0;
  private shakeIntensity = 0;
  private idleRendered = false;

  private skyScrollGraphics!: Phaser.GameObjects.Graphics;
  private trackScrollGraphics!: Phaser.GameObjects.Graphics;
  private worldGraphics!: Phaser.GameObjects.Graphics;
  private fxGraphics!: Phaser.GameObjects.Graphics;
  private floatingPool: FloatingTextSlot[] = [];
  private readonly particlePool: Particle[];
  private activeParticleCount = 0;

  constructor(
    sim: RaceSimulation,
    soundEngine: SoundEngine,
    onHudUpdate: (snapshot: HudSnapshot) => void,
    onRaceEvent: (event: RaceEvent) => void,
    reducedMotion: boolean
  ) {
    super({ key: 'RaceScene' });
    this.sim = sim;
    this.soundEngine = soundEngine;
    this.onHudUpdate = onHudUpdate;
    this.onRaceEvent = onRaceEvent;
    this.reducedMotion = reducedMotion;
    this.particlePool = Array.from({ length: MAX_PARTICLES }, () => ({
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      size: 0,
      color: 0,
      life: 0,
      maxLife: 1,
    }));
  }

  create(): void {
    this.bakeStaticLayers();
    this.add
      .image(-SHAKE_MARGIN, -SHAKE_MARGIN, STATIC_SKY_KEY)
      .setOrigin(0, 0)
      .setDepth(0);

    this.skyScrollGraphics = this.add.graphics().setDepth(1);

    this.add
      .image(-SHAKE_MARGIN, TRACK_TOP_Y - 26, STATIC_TRACK_KEY)
      .setOrigin(0, 0)
      .setDepth(2);

    this.trackScrollGraphics = this.add.graphics().setDepth(3);
    this.worldGraphics = this.add.graphics().setDepth(4);
    this.fxGraphics = this.add.graphics().setDepth(5);

    this.initFloatingTextPool();

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.cleanupVisuals());
    this.events.once(Phaser.Scenes.Events.DESTROY, () => this.cleanupVisuals());

    this.renderFrame();
    this.idleRendered = true;
    this.onHudUpdate(this.sim.getHudSnapshot());
  }

  private hasActiveFloatingText(): boolean {
    for (let i = 0; i < this.floatingPool.length; i += 1) {
      if (this.floatingPool[i].active) return true;
    }
    return false;
  }

  private isSceneSettled(): boolean {
    if (this.sim.phase === 'title') return true;
    if (this.sim.phase === 'gameover') {
      return this.activeParticleCount === 0 && this.shakeTimer === 0 && !this.hasActiveFloatingText();
    }
    if (this.sim.phase === 'finish') {
      return (
        this.sim.player.speed === 0 &&
        this.sim.player.action === 'run' &&
        Math.abs(this.sim.player.lane - this.sim.player.visualLane) < 0.005 &&
        this.activeParticleCount === 0 &&
        this.shakeTimer === 0 &&
        !this.hasActiveFloatingText()
      );
    }
    return false;
  }

  override update(_time: number, deltaMs: number): void {
    if (this.isSceneSettled()) {
      if (!this.idleRendered) {
        this.renderFrame();
        this.idleRendered = true;
        this.onHudUpdate(this.sim.getHudSnapshot());
      }
      return;
    }

    const rawDt = Math.min(MAX_FRAME_DELTA, Math.max(0, deltaMs / 1000));
    this.idleRendered = false;
    this.accumulator += rawDt;
    this.animTime += rawDt;

    while (this.accumulator >= FIXED_DT) {
      this.sim.step(FIXED_DT);
      this.processEvents();
      this.accumulator -= FIXED_DT;
    }

    this.updateEffects(rawDt);
    this.renderFrame();

    this.hudEmitTimer += rawDt;
    if (this.hudEmitTimer >= 0.05) {
      this.hudEmitTimer = 0;
      this.onHudUpdate(this.sim.getHudSnapshot());
    }
  }

  refreshPreview(): void {
    this.idleRendered = false;
    if (this.skyScrollGraphics && this.trackScrollGraphics && this.worldGraphics) {
      this.renderFrame();
      this.idleRendered = true;
    }
    this.onHudUpdate(this.sim.getHudSnapshot());
  }

  resetVisualState(): void {
    this.accumulator = 0;
    this.hudEmitTimer = 0;
    this.shakeTimer = 0;
    this.shakeIntensity = 0;
    this.activeParticleCount = 0;
    this.idleRendered = false;

    for (const slot of this.floatingPool) {
      slot.active = false;
      slot.life = 0;
      slot.text.setVisible(false);
    }

    if (this.cameras?.main) {
      this.cameras.main.setScroll(0, 0);
    }
    this.fxGraphics?.clear();
    if (this.skyScrollGraphics && this.trackScrollGraphics && this.worldGraphics) {
      this.renderFrame();
    }
    this.onHudUpdate(this.sim.getHudSnapshot());
  }

  private cleanupVisuals(): void {
    this.activeParticleCount = 0;
    for (const slot of this.floatingPool) {
      slot.text.destroy();
    }
    this.floatingPool.length = 0;
  }

  private bakeStaticLayers(): void {
    const totalW = GAME_WIDTH + SHAKE_MARGIN * 2;

    if (!this.textures.exists(STATIC_SKY_KEY)) {
      const skyH = TRACK_TOP_Y - 26 + SHAKE_MARGIN;
      const g = this.make.graphics({ x: 0, y: 0 });
      g.fillGradientStyle(
        THEME_COLORS.skyTop,
        THEME_COLORS.skyTop,
        THEME_COLORS.skyBottom,
        THEME_COLORS.skyBottom,
        1
      );
      g.fillRect(0, 0, totalW, skyH);

      g.fillStyle(0xfef08a, 0.14);
      g.fillCircle(980 + SHAKE_MARGIN, 118 + SHAKE_MARGIN, 92);
      g.fillStyle(0xfef08a, 0.85);
      g.fillCircle(980 + SHAKE_MARGIN, 118 + SHAKE_MARGIN, 42);

      g.generateTexture(STATIC_SKY_KEY, totalW, skyH);
      g.destroy();
    }

    if (!this.textures.exists(STATIC_TRACK_KEY)) {
      const trackStartY = TRACK_TOP_Y - 26;
      const trackH = GAME_HEIGHT - trackStartY + SHAKE_MARGIN;
      const g = this.make.graphics({ x: 0, y: 0 });

      g.fillStyle(THEME_COLORS.grass, 1);
      g.fillRect(0, 0, totalW, 26);

      for (let i = 0; i < LANE_COUNT; i += 1) {
        const y = 26 + i * LANE_HEIGHT;
        g.fillStyle(i % 2 === 0 ? THEME_COLORS.trackBase : THEME_COLORS.trackStripe, 1);
        g.fillRect(0, y, totalW, LANE_HEIGHT);
      }

      const bottomGrassY = TRACK_BOTTOM_Y - trackStartY;
      g.fillStyle(THEME_COLORS.grass, 1);
      g.fillRect(0, bottomGrassY, totalW, trackH - bottomGrassY);

      g.fillStyle(0xf8fafc, 0.92);
      g.fillRect(0, 24, totalW, 5);
      g.fillRect(0, bottomGrassY - 3, totalW, 5);

      g.generateTexture(STATIC_TRACK_KEY, totalW, trackH);
      g.destroy();
    }
  }

  private initFloatingTextPool(): void {
    this.floatingPool = [];
    for (let i = 0; i < FLOATING_TEXT_POOL_SIZE; i += 1) {
      const text = this.add
        .text(0, 0, '', {
          fontFamily: 'system-ui, sans-serif',
          fontSize: '26px',
          fontStyle: 'bold',
          color: '#ffffff',
          stroke: '#0f172a',
          strokeThickness: 5,
        })
        .setOrigin(0.5)
        .setDepth(6)
        .setVisible(false);

      this.floatingPool.push({
        text,
        active: false,
        life: 0,
        maxLife: 0.7,
        vy: -72,
        lastMessage: '',
        lastColor: '#ffffff',
      });
    }
  }

  private processEvents(): void {
    const events = this.sim.drainEvents();
    let syncHudNow = false;

    for (const ev of events) {
      this.soundEngine.handleEvent(ev);
      this.onRaceEvent(ev);

      if (ev.type === 'push') {
        const y = this.laneToY(this.sim.player.visualLane);
        const sparkColor =
          this.sim.player.vehicleId === 'drilltank'
            ? THEME_COLORS.tankDrillStripe
            : THEME_COLORS.pushWave;
        this.spawnBurst(PLAYER_SCREEN_X + 46, y - 10, sparkColor, 7, 160);
      } else if (ev.type === 'hazardClear') {
        const y = this.laneToY(this.sim.player.visualLane);
        this.spawnBurst(PLAYER_SCREEN_X + 20, y - 16, 0x4ade80, 12, 120);
        this.spawnFloatingText(PLAYER_SCREEN_X + 16, y - 76, ev.label, '#86efac');
        syncHudNow = true;
      } else if (ev.type === 'patrolChase') {
        const y = this.laneToY(this.sim.player.visualLane);
        this.spawnFloatingText(PLAYER_SCREEN_X, y - 78, '一時停止違反！', '#fca5a5');
        syncHudNow = true;
      } else if (ev.type === 'ambulanceIncoming') {
        const y = LANE_CENTERS_Y[ev.lane];
        this.spawnFloatingText(110, y - 40, '救急車接近！', '#fca5a5');
        syncHudNow = true;
      } else if (ev.type === 'gameOver') {
        if (!this.reducedMotion) {
          this.shakeTimer = 0.28;
          this.shakeIntensity = 12;
        }
        const y = this.laneToY(this.sim.player.visualLane);
        this.spawnBurst(PLAYER_SCREEN_X + 10, y - 10, 0xf87171, 20, 0);
        syncHudNow = true;
      } else if (
        ev.type === 'countdownTick' ||
        ev.type === 'raceStart' ||
        ev.type === 'speedChange' ||
        ev.type === 'signApproach'
      ) {
        syncHudNow = true;
      } else if (ev.type === 'finish') {
        if (!this.reducedMotion) {
          this.shakeTimer = 0.14;
          this.shakeIntensity = 5;
        }
        syncHudNow = true;
      }
    }

    if (syncHudNow) {
      this.hudEmitTimer = 0;
      this.onHudUpdate(this.sim.getHudSnapshot());
    }
  }

  private pushParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    size: number,
    color: number,
    life: number
  ): void {
    let target: Particle;
    if (this.activeParticleCount < MAX_PARTICLES) {
      target = this.particlePool[this.activeParticleCount];
      this.activeParticleCount += 1;
    } else {
      let minIdx = 0;
      let minLife = this.particlePool[0].life;
      for (let i = 1; i < MAX_PARTICLES; i += 1) {
        if (this.particlePool[i].life < minLife) {
          minLife = this.particlePool[i].life;
          minIdx = i;
        }
      }
      target = this.particlePool[minIdx];
    }

    target.x = x;
    target.y = y;
    target.vx = vx;
    target.vy = vy;
    target.size = size;
    target.color = color;
    target.life = life;
    target.maxLife = life;
  }

  private spawnBurst(x: number, y: number, color: number, count: number, biasVx: number): void {
    for (let i = 0; i < count; i += 1) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const speed = 110 + Math.random() * 200;
      const life = 0.34 + Math.random() * 0.18;
      this.pushParticle(
        x,
        y,
        Math.cos(angle) * speed + biasVx,
        Math.sin(angle) * speed - 60,
        4 + Math.random() * 5,
        color,
        life
      );
    }
  }

  private spawnFloatingText(x: number, y: number, message: string, color: string): void {
    let slot = this.floatingPool.find((s) => !s.active);
    if (!slot) {
      slot = this.floatingPool.reduce((oldest, current) =>
        current.life < oldest.life ? current : oldest
      );
    }
    slot.active = true;
    slot.life = 0.72;
    slot.maxLife = 0.72;
    slot.vy = -72;

    if (slot.lastColor !== color) {
      slot.lastColor = color;
      slot.text.setColor(color);
    }
    if (slot.lastMessage !== message) {
      slot.lastMessage = message;
      slot.text.setText(message);
    }
    slot.text.setPosition(x, y);
    slot.text.setAlpha(1);
    slot.text.setVisible(true);
  }

  private updateEffects(dt: number): void {
    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
    }

    let i = this.activeParticleCount;
    while (i > 0) {
      i -= 1;
      const pt = this.particlePool[i];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vy += 420 * dt;
      pt.life -= dt;
      if (pt.life <= 0) {
        const lastIdx = this.activeParticleCount - 1;
        if (i !== lastIdx) {
          const last = this.particlePool[lastIdx];
          this.particlePool[lastIdx] = pt;
          this.particlePool[i] = last;
        }
        this.activeParticleCount = lastIdx;
      }
    }

    for (const slot of this.floatingPool) {
      if (!slot.active) continue;
      slot.life -= dt;
      slot.text.y += slot.vy * dt;
      slot.text.alpha = Math.max(0, slot.life / slot.maxLife);
      if (slot.life <= 0) {
        slot.active = false;
        slot.text.setVisible(false);
      }
    }
  }

  private laneToY(visualLane: number): number {
    return LANE_CENTERS_Y[0] + visualLane * LANE_HEIGHT;
  }

  private renderFrame(): void {
    const camX = this.sim.player.distance;
    const shakeX =
      !this.reducedMotion && this.shakeTimer > 0
        ? (Math.random() - 0.5) * this.shakeIntensity * 2
        : 0;
    const shakeY =
      !this.reducedMotion && this.shakeTimer > 0
        ? (Math.random() - 0.5) * this.shakeIntensity * 2
        : 0;
    this.cameras.main.setScroll(-shakeX, -shakeY);

    this.drawScrollingLayers(camX);
    this.drawWorld(camX);
    this.drawEffects();
  }

  private drawScrollingLayers(camX: number): void {
    const skyG = this.skyScrollGraphics;
    skyG.clear();

    const farOffset = -(camX * 0.12) % 320;
    skyG.fillStyle(THEME_COLORS.mountainFar, 1);
    skyG.beginPath();
    skyG.moveTo(-340, TRACK_TOP_Y - 26);
    for (let x = farOffset - 340; x < GAME_WIDTH + 500; x += 320) {
      skyG.lineTo(x + 120, 150);
      skyG.lineTo(x + 220, 198);
      skyG.lineTo(x + 320, 130);
    }
    skyG.lineTo(GAME_WIDTH + 500, TRACK_TOP_Y - 26);
    skyG.closePath();
    skyG.fillPath();

    const nearOffset = -(camX * 0.28) % 260;
    skyG.fillStyle(THEME_COLORS.mountainNear, 1);
    for (let x = nearOffset - 260; x < GAME_WIDTH + 340; x += 260) {
      skyG.fillEllipse(x + 130, TRACK_TOP_Y - 26, 340, 120);
    }

    const g = this.trackScrollGraphics;
    g.clear();

    const dashStep = 140;
    const dashOffset = -(camX % dashStep);
    g.fillStyle(THEME_COLORS.laneDivider, 0.72);
    for (let x = dashOffset - dashStep; x < GAME_WIDTH + dashStep; x += dashStep) {
      g.fillRect(x, TRACK_TOP_Y + LANE_HEIGHT - 3, 76, 6);
      g.fillRect(x, TRACK_TOP_Y + LANE_HEIGHT * 2 - 3, 76, 6);
    }

    // 距離マーカー（100mごと）
    const courseLen = this.sim.course.lengthPixels;
    const markerStep = 100 * PIXELS_PER_METER;
    const firstMarker = Math.max(0, Math.floor((camX - 400) / markerStep) * markerStep);
    for (let d = firstMarker; d <= courseLen; d += markerStep) {
      const sx = PLAYER_SCREEN_X + (d - camX);
      if (sx < -60 || sx > GAME_WIDTH + 60) continue;
      g.fillStyle(0x94a3b8, 0.75);
      g.fillRect(sx - 2, TRACK_TOP_Y - 34, 4, 32);
      g.fillStyle(0x38bdf8, 0.85);
      g.fillRect(sx - 2, TRACK_TOP_Y - 34, 16, 12);
    }

    // コース脇の標識（5障害物それぞれの手前）＆路面上の停止線・落とし穴
    for (let i = 0; i < this.sim.hazardStates.length; i += 1) {
      const h = this.sim.hazardStates[i];
      const signX = PLAYER_SCREEN_X + (h.def.signDist - camX);
      if (signX >= -100 && signX <= GAME_WIDTH + 100) {
        this.drawRoadSign(g, signX, h.def.kind);
      }

      if (h.def.kind === 'stop') {
        const stopX = PLAYER_SCREEN_X + (h.def.dist - camX);
        if (stopX >= -160 && stopX <= GAME_WIDTH + STOP_ZONE_LENGTH + 160) {
          this.drawStopLineOnTrack(g, stopX, h.stopSatisfied);
        }
      } else if (h.def.kind === 'pitfall' && h.def.pitfalls) {
        for (let p = 0; p < h.def.pitfalls.length; p += 1) {
          const pit = h.def.pitfalls[p];
          const pitX = PLAYER_SCREEN_X + (pit.dist - camX);
          if (pitX < -100 || pitX > GAME_WIDTH + 100) continue;
          this.drawPitfall(g, pitX, LANE_CENTERS_Y[pit.lane]);
        }
      }
    }

    // ゴールライン
    const finishX = PLAYER_SCREEN_X + (courseLen - camX);
    if (finishX > -120 && finishX < GAME_WIDTH + 120) {
      const cell = 24;
      const rows = Math.ceil((TRACK_BOTTOM_Y - TRACK_TOP_Y) / cell);
      for (let row = 0; row < rows; row += 1) {
        for (let col = 0; col < 2; col += 1) {
          g.fillStyle((row + col) % 2 === 0 ? 0xffffff : 0x0f172a, 1);
          g.fillRect(finishX + col * cell - cell, TRACK_TOP_Y + row * cell, cell, cell);
        }
      }
      g.fillStyle(0xfacc15, 1);
      g.fillRect(finishX - 6, TRACK_TOP_Y - 120, 12, 120);
      g.fillStyle(0x22c55e, 1);
      g.fillRoundedRect(finishX - 58, TRACK_TOP_Y - 134, 116, 36, 8);
    }

    // 高速域のスピードライン
    const speed = this.sim.player.speed;
    if (!this.reducedMotion && this.sim.phase === 'racing' && speed >= 700) {
      const extreme = speed >= 980;
      const lineCount = extreme ? 9 : 4;
      g.fillStyle(0xe0f2fe, extreme ? 0.36 : 0.18);
      for (let i = 0; i < lineCount; i += 1) {
        const y = 70 + ((i * 89 + this.animTime * 40) % (GAME_HEIGHT - 140));
        const x =
          GAME_WIDTH - ((this.animTime * (extreme ? 2200 : 1450) + i * 270) % (GAME_WIDTH + 220));
        g.fillRect(x, y, extreme ? 136 : 90, 3);
      }
    }
  }

  /** コース脇の道路標識を描画 */
  private drawRoadSign(g: Phaser.GameObjects.Graphics, sx: number, kind: HazardKind): void {
    const baseY = TRACK_TOP_Y - 12;
    const centerY = baseY - 82;

    // 支柱
    g.fillStyle(0xe2e8f0, 1);
    g.fillRect(sx - 4, centerY + 20, 8, baseY - (centerY + 20));
    g.fillStyle(0x475569, 1);
    g.fillRect(sx - 10, baseY - 6, 20, 8);

    if (kind === 'stop') {
      // 日本の「止まれ」赤い逆三角形標識
      g.fillStyle(THEME_COLORS.signRed, 1);
      g.fillTriangle(sx - 36, centerY - 26, sx + 36, centerY - 26, sx, centerY + 34);
      g.lineStyle(4, 0xffffff, 1);
      g.strokeTriangle(sx - 30, centerY - 22, sx + 30, centerY - 22, sx, centerY + 26);
      // 中央の横棒アクセント
      g.fillStyle(0xffffff, 1);
      g.fillRect(sx - 14, centerY - 12, 28, 6);
      return;
    }

    if (kind === 'ambulance') {
      // 白丸赤枠＋赤十字標識
      g.fillStyle(0xffffff, 1);
      g.fillCircle(sx, centerY, 32);
      g.lineStyle(5, THEME_COLORS.signRed, 1);
      g.strokeCircle(sx, centerY, 32);
      g.fillStyle(THEME_COLORS.signRed, 1);
      g.fillRect(sx - 6, centerY - 18, 12, 36);
      g.fillRect(sx - 18, centerY - 6, 36, 12);
      return;
    }

    // ひし形警戒標識（落石・おばけ・落とし穴）
    const fill = kind === 'ghost' ? THEME_COLORS.signPurple : THEME_COLORS.signYellow;
    const stroke = kind === 'ghost' ? 0xf8fafc : 0x0f172a;
    g.fillStyle(fill, 1);
    g.beginPath();
    g.moveTo(sx, centerY - 36);
    g.lineTo(sx + 36, centerY);
    g.lineTo(sx, centerY + 36);
    g.lineTo(sx - 36, centerY);
    g.closePath();
    g.fillPath();
    g.lineStyle(4, stroke, 1);
    g.strokePath();

    if (kind === 'rockfall') {
      // 崖＋落ちる岩アイコン
      g.fillStyle(0x0f172a, 1);
      g.fillTriangle(sx - 16, centerY + 14, sx - 16, centerY - 14, sx - 2, centerY + 14);
      g.fillCircle(sx + 6, centerY - 8, 6);
      g.fillCircle(sx + 13, centerY + 4, 5);
      g.fillCircle(sx + 4, centerY + 11, 4);
    } else if (kind === 'ghost') {
      // おばけシルエット
      g.fillStyle(0xffffff, 1);
      g.fillCircle(sx, centerY - 6, 12);
      g.fillRect(sx - 12, centerY - 6, 24, 18);
      g.fillStyle(0x0f172a, 1);
      g.fillCircle(sx - 4, centerY - 7, 2.5);
      g.fillCircle(sx + 4, centerY - 7, 2.5);
    } else {
      // 落とし穴アイコン
      g.fillStyle(0x0f172a, 1);
      g.fillEllipse(sx, centerY + 8, 32, 12);
      g.lineStyle(3, 0x0f172a, 1);
      g.beginPath();
      g.moveTo(sx, centerY - 14);
      g.lineTo(sx, centerY + 2);
      g.moveTo(sx - 6, centerY - 4);
      g.lineTo(sx, centerY + 2);
      g.lineTo(sx + 6, centerY - 4);
      g.strokePath();
    }
  }

  private drawStopLineOnTrack(g: Phaser.GameObjects.Graphics, stopX: number, satisfied: boolean): void {
    const zoneLeft = stopX - STOP_ZONE_LENGTH;
    const zoneColor = satisfied ? 0x22c55e : 0xfacc15;

    // 停止ゾーン（線の手前の目安エリア）
    g.fillStyle(zoneColor, satisfied ? 0.16 : 0.14);
    g.fillRect(zoneLeft, TRACK_TOP_Y + 4, STOP_ZONE_LENGTH, TRACK_BOTTOM_Y - TRACK_TOP_Y - 8);
    g.lineStyle(2, zoneColor, 0.55);
    g.strokeRect(zoneLeft, TRACK_TOP_Y + 4, STOP_ZONE_LENGTH, TRACK_BOTTOM_Y - TRACK_TOP_Y - 8);

    // 全3車線を横切る太い停止線
    g.fillStyle(satisfied ? 0x4ade80 : 0xffffff, 0.96);
    g.fillRect(stopX - 8, TRACK_TOP_Y, 16, TRACK_BOTTOM_Y - TRACK_TOP_Y);

    // 道路上の赤い逆三角ペイント（各レーン）
    const triColor = satisfied ? 0x4ade80 : THEME_COLORS.signRed;
    for (let lane = 0; lane < LANE_COUNT; lane += 1) {
      const cy = LANE_CENTERS_Y[lane];
      g.fillStyle(triColor, 0.85);
      g.fillTriangle(stopX - 58, cy - 16, stopX - 58, cy + 16, stopX - 24, cy);
    }
  }

  private drawPitfall(g: Phaser.GameObjects.Graphics, sx: number, laneY: number): void {
    // 縁のひび・段差
    g.fillStyle(THEME_COLORS.pitfallRim, 0.9);
    g.fillEllipse(sx, laneY + 4, 68, 42);
    // 深い穴
    g.fillStyle(THEME_COLORS.pitfallDark, 1);
    g.fillEllipse(sx, laneY + 6, 56, 32);
    g.fillStyle(0x1e293b, 0.65);
    g.fillEllipse(sx, laneY - 2, 46, 12);
  }

  private drawWorld(camX: number): void {
    const g = this.worldGraphics;
    g.clear();

    const p = this.sim.player;
    const pLaneBucket = Math.round(p.visualLane);

    for (let lane = 0; lane < LANE_COUNT; lane += 1) {
      const laneY = LANE_CENTERS_Y[lane];

      // 各障害物の立体オブジェクト（落石・おばけ・救急車・パトカー）
      for (let i = 0; i < this.sim.hazardStates.length; i += 1) {
        const h = this.sim.hazardStates[i];
        const def = h.def;

        if (def.kind === 'rockfall' && def.rockLanes) {
          const sx = PLAYER_SCREEN_X + (def.dist - camX);
          if (sx >= -120 && sx <= GAME_WIDTH + 120) {
            for (const rLane of def.rockLanes) {
              if (rLane === lane) {
                this.drawRock(g, sx, laneY, h.rockDropProgress);
              }
            }
          }
        } else if (def.kind === 'ghost') {
          if (Math.round(h.ghostLane) === lane) {
            const sx = PLAYER_SCREEN_X + (def.dist - camX);
            if (sx >= -140 && sx <= GAME_WIDTH + 220) {
              this.drawGhost(g, sx, this.laneToY(h.ghostLane), h.ghostFleeing, h.ghostFleeTimer);
            }
          }
        } else if (def.kind === 'ambulance' && h.ambulanceActive && def.ambulanceLane === lane) {
          const sx = PLAYER_SCREEN_X + (h.ambulanceDist - camX);
          if (!h.cleared && sx < -60) {
            // 左端から高速接近中の警告アイコン（クリア後は表示しない）
            this.drawAmbulanceWarning(g, laneY);
          } else if (sx >= -120 && sx <= GAME_WIDTH + 160) {
            this.drawAmbulance(g, sx, laneY, h.ambulanceDist * 0.08);
          }
        } else if (def.kind === 'stop' && h.patrolActive && Math.round(h.patrolLane) === lane) {
          const sx = PLAYER_SCREEN_X + (h.patrolDist - camX);
          if (sx >= -160 && sx <= GAME_WIDTH + 160) {
            this.drawPatrolCar(g, sx, this.laneToY(h.patrolLane), h.patrolDist * 0.08);
          }
        }
      }

      if (pLaneBucket === lane) {
        this.drawVehicle(
          g,
          p.vehicleId,
          PLAYER_SCREEN_X,
          this.laneToY(p.visualLane),
          p.action,
          p.pushProgress
        );
      }
    }
  }

  private drawRock(g: Phaser.GameObjects.Graphics, sx: number, laneY: number, dropProgress: number): void {
    const clamped = Math.min(1, Math.max(0, dropProgress));
    const dropOffset = (1 - clamped) * 260;
    const shadowScale = 0.4 + 0.6 * clamped;

    // 落下地点の影
    g.fillStyle(0x000000, 0.38 * shadowScale);
    g.fillEllipse(sx, laneY + 24, 68 * shadowScale, 18 * shadowScale);

    // 岩本体（多角形）
    const cy = laneY - 8 - dropOffset;
    g.fillStyle(THEME_COLORS.rockFill, 1);
    g.beginPath();
    g.moveTo(sx - 30, cy + 20);
    g.lineTo(sx - 24, cy - 18);
    g.lineTo(sx - 4, cy - 30);
    g.lineTo(sx + 22, cy - 20);
    g.lineTo(sx + 30, cy + 12);
    g.lineTo(sx + 10, cy + 26);
    g.closePath();
    g.fillPath();
    g.lineStyle(3, 0x292524, 1);
    g.strokePath();

    g.fillStyle(THEME_COLORS.rockDark, 0.7);
    g.fillTriangle(sx - 6, cy - 10, sx + 20, cy - 16, sx + 24, cy + 12);
  }

  private drawGhost(
    g: Phaser.GameObjects.Graphics,
    sx: number,
    laneY: number,
    fleeing: boolean,
    fleeTimer: number
  ): void {
    if (fleeing && fleeTimer > 0.65) return;

    const bob = this.reducedMotion ? 0 : Math.sin(this.animTime * 8) * 7;
    const fleeX = fleeing ? fleeTimer * 420 : 0;
    const fleeY = fleeing ? -fleeTimer * 380 : 0;
    const alpha = fleeing ? Math.max(0, 1 - fleeTimer / 0.65) : 0.94;
    const gx = sx + fleeX;
    const gy = laneY - 16 + bob + fleeY;

    // 紫のオーラ
    g.fillStyle(THEME_COLORS.ghostGlow, 0.25 * alpha);
    g.fillCircle(gx, gy, 42);

    // おばけ本体
    g.fillStyle(THEME_COLORS.ghostFill, alpha);
    g.fillCircle(gx, gy - 8, 26);
    g.fillRect(gx - 26, gy - 8, 52, 30);
    // 裾のひらひら
    for (let i = -1; i <= 1; i += 1) {
      g.fillCircle(gx + i * 16, gy + 22, 10);
    }

    // 目・口（逃げるときは驚き顔）
    g.fillStyle(0x0f172a, alpha);
    g.fillCircle(gx - 9, gy - 10, fleeing ? 5 : 4);
    g.fillCircle(gx + 9, gy - 10, fleeing ? 5 : 4);
    if (fleeing) {
      g.fillCircle(gx, gy + 4, 7);
    } else {
      g.fillEllipse(gx, gy + 4, 14, 8);
    }
  }

  private drawAmbulanceWarning(g: Phaser.GameObjects.Graphics, laneY: number): void {
    const pulse = this.reducedMotion ? 0.9 : 0.45 + Math.abs(Math.sin(this.animTime * 16)) * 0.55;
    g.fillStyle(THEME_COLORS.ambulanceRed, 0.85 * pulse);
    g.fillRoundedRect(16, laneY - 26, 66, 52, 12);
    g.fillStyle(0xffffff, pulse);
    g.fillRect(45, laneY - 14, 8, 28);
    g.fillRect(35, laneY - 4, 28, 8);
  }

  private drawAmbulance(
    g: Phaser.GameObjects.Graphics,
    sx: number,
    laneY: number,
    spin: number
  ): void {
    const flash = this.reducedMotion ? true : Math.floor(this.animTime * 14) % 2 === 0;

    g.fillStyle(0x000000, 0.36);
    g.fillEllipse(sx, laneY + 26, 114, 16);

    // 救急車バン本体（右向きに高速走行）
    g.fillStyle(THEME_COLORS.ambulanceWhite, 1);
    g.fillRoundedRect(sx - 52, laneY - 36, 104, 50, 8);
    // 赤帯
    g.fillStyle(THEME_COLORS.ambulanceRed, 1);
    g.fillRect(sx - 52, laneY - 4, 104, 8);
    // 赤十字
    g.fillRect(sx - 24, laneY - 28, 8, 20);
    g.fillRect(sx - 30, laneY - 22, 20, 8);
    // フロントガラス
    g.fillStyle(0x7dd3fc, 1);
    g.fillRoundedRect(sx + 22, laneY - 31, 24, 18, 4);
    // サイレン灯（赤点滅）
    g.fillStyle(flash ? 0xef4444 : 0xfca5a5, 1);
    g.fillRoundedRect(sx + 10, laneY - 44, 18, 9, 4);
    if (flash && !this.reducedMotion) {
      g.fillStyle(0xef4444, 0.3);
      g.fillCircle(sx + 19, laneY - 40, 22);
    }

    this.drawWheel(g, sx - 28, laneY + 14, 12, spin, 1);
    this.drawWheel(g, sx + 28, laneY + 14, 12, spin, 1);
  }

  private drawPatrolCar(
    g: Phaser.GameObjects.Graphics,
    sx: number,
    laneY: number,
    spin: number
  ): void {
    const flash = this.reducedMotion ? true : Math.floor(this.animTime * 16) % 2 === 0;

    g.fillStyle(0x000000, 0.36);
    g.fillEllipse(sx, laneY + 26, 102, 16);

    // パトカーの白黒ツートン
    g.fillStyle(THEME_COLORS.patrolWhite, 1);
    g.fillRoundedRect(sx - 46, laneY - 18, 92, 30, 8);
    g.fillStyle(THEME_COLORS.patrolBlack, 1);
    g.fillRect(sx - 46, laneY - 2, 92, 14);
    // キャビン
    g.fillStyle(THEME_COLORS.patrolWhite, 1);
    g.fillRoundedRect(sx - 24, laneY - 38, 48, 22, 8);
    g.fillStyle(0x93c5fd, 1);
    g.fillRoundedRect(sx - 18, laneY - 34, 16, 14, 3);
    g.fillRoundedRect(sx + 2, laneY - 34, 17, 14, 3);
    // 赤色灯（パトランプ）
    g.fillStyle(flash ? 0xef4444 : 0x3b82f6, 1);
    g.fillRoundedRect(sx - 8, laneY - 46, 16, 9, 4);
    if (!this.reducedMotion) {
      g.fillStyle(flash ? 0xef4444 : 0x3b82f6, 0.32);
      g.fillCircle(sx, laneY - 42, 24);
    }

    this.drawWheel(g, sx - 25, laneY + 14, 12, spin, 1);
    this.drawWheel(g, sx + 25, laneY + 14, 12, spin, 1);
  }

  private drawWheel(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    radius: number,
    spinAngle: number,
    alpha: number
  ): void {
    g.fillStyle(0x0f172a, alpha);
    g.fillCircle(cx, cy, radius);
    g.fillStyle(0x94a3b8, alpha);
    g.fillCircle(cx, cy, radius * 0.48);
    const sx = Math.cos(spinAngle) * (radius * 0.55);
    const sy = Math.sin(spinAngle) * (radius * 0.55);
    g.lineStyle(2, 0x0f172a, alpha);
    g.beginPath();
    g.moveTo(cx - sx, cy - sy);
    g.lineTo(cx + sx, cy + sy);
    g.strokePath();
  }

  private drawVehicle(
    g: Phaser.GameObjects.Graphics,
    vehicleId: VehicleId,
    x: number,
    laneY: number,
    action: PlayerAction,
    pushProgress: number
  ): void {
    const isMoving =
      (this.sim.phase === 'racing' || this.sim.phase === 'finish') && this.sim.player.speed > 5;
    const spin = isMoving ? this.sim.player.distance * 0.08 : 0;
    const bounce = isMoving && !this.reducedMotion ? Math.sin(this.animTime * 22) * 1.2 : 0;
    const lungeX = action === 'push' ? Math.sin(pushProgress * Math.PI) * 14 : 0;
    const rx = x + lungeX;
    const ry = laneY + bounce;

    g.fillStyle(0x000000, 0.36);
    g.fillEllipse(rx, laneY + 26, 98, 16);

    if (vehicleId === 'sedan') {
      this.drawRedSedan(g, rx, ry, spin);
    } else if (vehicleId === 'keitruck') {
      this.drawWhiteKeiTruck(g, rx, ry, spin);
    } else {
      this.drawDrillTank(g, rx, ry, spin, action === 'push');
    }

    if (action === 'push') {
      const waveAlpha = Math.max(0.15, 1 - pushProgress * 0.85);
      const reach = 28 + pushProgress * 36;
      const noseX = vehicleId === 'drilltank' ? rx + 50 : rx + 42;
      const waveColor =
        vehicleId === 'drilltank' ? THEME_COLORS.tankDrillStripe : THEME_COLORS.pushWave;
      g.fillStyle(waveColor, waveAlpha * 0.42);
      g.fillRoundedRect(noseX - 4, ry - 30, reach - 8, 42, 14);
      g.lineStyle(5, 0xe0f2fe, waveAlpha);
      g.beginPath();
      g.arc(noseX, ry - 9, reach, -0.7, 0.7, false);
      g.strokePath();
    }
  }

  private drawRedSedan(g: Phaser.GameObjects.Graphics, rx: number, ry: number, spin: number): void {
    g.fillStyle(THEME_COLORS.sedanBody, 1);
    g.fillRoundedRect(rx - 44, ry - 18, 88, 30, 8);
    g.fillStyle(THEME_COLORS.sedanDark, 1);
    g.fillRect(rx - 44, ry + 4, 88, 6);
    g.fillStyle(THEME_COLORS.sedanBody, 1);
    g.fillRoundedRect(rx - 24, ry - 38, 48, 24, 9);
    g.fillStyle(THEME_COLORS.sedanGlass, 1);
    g.fillRoundedRect(rx - 18, ry - 34, 16, 15, 4);
    g.fillRoundedRect(rx + 2, ry - 34, 17, 15, 4);
    g.fillStyle(0xfef08a, 1);
    g.fillRect(rx + 38, ry - 13, 6, 8);
    g.fillStyle(0xfb7185, 1);
    g.fillRect(rx - 44, ry - 13, 5, 8);

    this.drawWheel(g, rx - 24, ry + 14, 12, spin, 1);
    this.drawWheel(g, rx + 24, ry + 14, 12, spin, 1);
  }

  private drawWhiteKeiTruck(g: Phaser.GameObjects.Graphics, rx: number, ry: number, spin: number): void {
    g.fillStyle(THEME_COLORS.keiCargo, 1);
    g.fillRoundedRect(rx - 38, ry - 26, 30, 18, 4);
    g.lineStyle(2, 0x92400e, 1);
    g.strokeRoundedRect(rx - 38, ry - 26, 30, 18, 4);

    g.fillStyle(THEME_COLORS.keiBody, 1);
    g.fillRoundedRect(rx - 44, ry - 14, 52, 26, 4);
    g.fillStyle(THEME_COLORS.keiShade, 1);
    g.fillRect(rx - 44, ry - 4, 52, 4);
    g.fillRect(rx + 4, ry - 38, 4, 26);

    g.fillStyle(THEME_COLORS.keiBody, 1);
    g.fillRoundedRect(rx + 8, ry - 40, 34, 52, 6);
    g.fillStyle(THEME_COLORS.keiGlass, 1);
    g.fillRoundedRect(rx + 18, ry - 35, 20, 18, 4);
    g.fillStyle(0x334155, 1);
    g.fillRect(rx + 36, ry + 4, 8, 7);
    g.fillStyle(0xfef08a, 1);
    g.fillRect(rx + 36, ry - 10, 6, 8);
    g.fillStyle(0xf87171, 1);
    g.fillRect(rx - 44, ry - 4, 4, 7);

    this.drawWheel(g, rx - 24, ry + 14, 11, spin, 1);
    this.drawWheel(g, rx + 24, ry + 14, 11, spin, 1);
  }

  private drawDrillTank(
    g: Phaser.GameObjects.Graphics,
    rx: number,
    ry: number,
    spin: number,
    pushing: boolean
  ): void {
    g.fillStyle(THEME_COLORS.tankTrack, 1);
    g.fillRoundedRect(rx - 46, ry + 2, 76, 24, 12);
    for (let i = 0; i < 4; i += 1) {
      this.drawWheel(g, rx - 34 + i * 18, ry + 14, 8, spin, 1);
    }

    g.fillStyle(THEME_COLORS.tankBody, 1);
    g.fillRoundedRect(rx - 42, ry - 20, 72, 24, 6);
    g.fillStyle(THEME_COLORS.tankDark, 1);
    g.fillRect(rx - 40, ry - 4, 68, 5);

    g.fillStyle(THEME_COLORS.tankBody, 1);
    g.fillRoundedRect(rx - 28, ry - 40, 40, 22, 7);
    g.fillStyle(THEME_COLORS.tankDark, 1);
    g.fillRoundedRect(rx - 18, ry - 45, 18, 6, 3);
    g.fillStyle(0xfef08a, 1);
    g.fillRect(rx + 2, ry - 34, 8, 5);

    const drillBaseX = rx + 28;
    const drillTipX = rx + 62 + (pushing ? 6 : 0);
    const drillCenterY = ry - 8;
    g.fillStyle(THEME_COLORS.tankDrill, 1);
    g.fillTriangle(
      drillBaseX,
      drillCenterY - 15,
      drillBaseX,
      drillCenterY + 15,
      drillTipX,
      drillCenterY
    );
    g.lineStyle(2, 0x64748b, 1);
    g.strokeTriangle(
      drillBaseX,
      drillCenterY - 15,
      drillBaseX,
      drillCenterY + 15,
      drillTipX,
      drillCenterY
    );

    const drillPhase = this.reducedMotion ? 0 : (this.animTime * (pushing ? 26 : 10)) % 1;
    const drillLen = drillTipX - drillBaseX;
    g.lineStyle(3, THEME_COLORS.tankDrillStripe, 1);
    for (let i = 0; i < 3; i += 1) {
      const t1 = (i + drillPhase) / 3;
      const sx1 = drillBaseX + drillLen * t1;
      const sx2 = Math.min(drillTipX - 2, sx1 + 4);
      const t2 = (sx2 - drillBaseX) / drillLen;
      const halfH1 = 14 * (1 - t1);
      const halfH2 = 14 * (1 - t2);
      if (halfH1 < 2 || halfH2 < 1.5) continue;
      g.beginPath();
      g.moveTo(sx1, drillCenterY - halfH1);
      g.lineTo(sx2, drillCenterY + halfH2);
      g.strokePath();
    }
  }

  private drawEffects(): void {
    const g = this.fxGraphics;
    g.clear();
    for (let i = 0; i < this.activeParticleCount; i += 1) {
      const pt = this.particlePool[i];
      const alpha = Math.max(0, pt.life / pt.maxLife);
      g.fillStyle(pt.color, alpha);
      g.fillCircle(pt.x, pt.y, pt.size * (0.5 + 0.5 * alpha));
    }
  }
}
