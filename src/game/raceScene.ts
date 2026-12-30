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
  THEME_COLORS,
  TRACK_BOTTOM_Y,
  TRACK_TOP_Y,
} from './config';
import type { RaceSimulation } from './simulation';
import type { HudSnapshot, ObstacleDefinition, PlayerAction, RaceEvent, VehicleId } from './types';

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
 * 固定X座標の自機（選択した3機体）を中心に背景・障害物をスクロール描画するPhaser 3シーン。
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
  private renderStartIdx = 0;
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

  /** タイトル画面での機体選択変更時に背景プレビューを即時更新する */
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
    this.renderStartIdx = 0;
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
        maxLife: 0.65,
        vy: -75,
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

      if (ev.type === 'obstacleHit') {
        if (!this.reducedMotion) {
          this.shakeTimer = 0.2;
          this.shakeIntensity = 9;
        }
        const y = LANE_CENTERS_Y[ev.lane];
        this.spawnBurst(PLAYER_SCREEN_X + 24, y - 10, 0xf87171, 14, -90);
        this.spawnFloatingText(PLAYER_SCREEN_X, y - 72, 'HIT!', '#fca5a5');
      } else if (ev.type === 'obstacleClear') {
        const y = LANE_CENTERS_Y[ev.lane];
        this.spawnBurst(PLAYER_SCREEN_X + 44, y - 14, THEME_COLORS.barrier, 12, 220);
        const label = ev.combo >= 3 ? `PUSH! x${ev.combo}` : 'PUSH!';
        this.spawnFloatingText(PLAYER_SCREEN_X + 14, y - 78, label, '#fde047');
      } else if (ev.type === 'boost') {
        const y = LANE_CENTERS_Y[ev.lane];
        this.spawnBurst(PLAYER_SCREEN_X - 24, y, 0xa3e635, 16, -120);
        this.spawnFloatingText(PLAYER_SCREEN_X, y - 78, 'BOOST!', '#bef264');
        syncHudNow = true;
      } else if (ev.type === 'push') {
        const y = this.laneToY(this.sim.player.visualLane);
        const sparkColor =
          this.sim.player.vehicleId === 'drilltank'
            ? THEME_COLORS.tankDrillStripe
            : THEME_COLORS.pushWave;
        this.spawnBurst(PLAYER_SCREEN_X + 44, y - 10, sparkColor, 6, 160);
      } else if (
        ev.type === 'countdownTick' ||
        ev.type === 'raceStart' ||
        ev.type === 'speedChange'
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
    slot.life = 0.65;
    slot.maxLife = 0.65;
    slot.vy = -75;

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

    if (this.sim.phase === 'racing' && this.sim.player.boostTimer > 0) {
      const py = this.laneToY(this.sim.player.visualLane);
      this.pushParticle(
        PLAYER_SCREEN_X - 42,
        py + (Math.random() - 0.5) * 24,
        -280 - Math.random() * 140,
        (Math.random() - 0.5) * 40,
        6,
        0xa3e635,
        0.24
      );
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

    const courseLen = this.sim.course.lengthPixels;
    const markerStep = 100 * PIXELS_PER_METER;
    const firstMarker = Math.max(0, Math.floor((camX - 400) / markerStep) * markerStep);
    for (let d = firstMarker; d <= courseLen; d += markerStep) {
      const sx = PLAYER_SCREEN_X + (d - camX);
      if (sx < -60 || sx > GAME_WIDTH + 60) continue;
      g.fillStyle(0x94a3b8, 0.85);
      g.fillRect(sx - 3, TRACK_TOP_Y - 46, 6, 44);
      g.fillStyle(0x38bdf8, 0.95);
      g.fillRect(sx - 3, TRACK_TOP_Y - 46, 22, 16);
    }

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

    // 実速度に応じたスピードライン（高速域・ドリル戦車LV5の疾走感を強調）
    const speed = this.sim.player.speed;
    if (!this.reducedMotion && this.sim.phase === 'racing' && (speed >= 700 || this.sim.player.boostTimer > 0)) {
      const extreme = speed >= 980 || this.sim.player.boostTimer > 0;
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

  private drawWorld(camX: number): void {
    const g = this.worldGraphics;
    g.clear();

    const obstacles = this.sim.obstacles;
    const minVisibleDist = camX - PLAYER_SCREEN_X - 160;
    while (
      this.renderStartIdx < obstacles.length &&
      obstacles[this.renderStartIdx].dist < minVisibleDist
    ) {
      this.renderStartIdx += 1;
    }

    const p = this.sim.player;
    const pLaneBucket = Math.round(p.visualLane);
    const blinkHide =
      !this.reducedMotion && p.invulnTimer > 0 && Math.floor(p.invulnTimer * 18) % 2 === 0;

    for (let lane = 0; lane < LANE_COUNT; lane += 1) {
      const laneY = LANE_CENTERS_Y[lane];

      for (let i = this.renderStartIdx; i < obstacles.length; i += 1) {
        const obs = obstacles[i];
        const sx = PLAYER_SCREEN_X + (obs.dist - camX);
        if (sx > GAME_WIDTH + 160) break;
        if (obs.lane !== lane) continue;
        this.drawObstacle(g, obs, sx, laneY);
      }

      if (pLaneBucket === lane) {
        this.drawVehicle(
          g,
          p.vehicleId,
          PLAYER_SCREEN_X,
          this.laneToY(p.visualLane),
          p.action,
          p.pushProgress,
          p.stunTimer > 0,
          blinkHide
        );
      }
    }
  }

  private drawObstacle(
    g: Phaser.GameObjects.Graphics,
    obs: ObstacleDefinition,
    sx: number,
    laneY: number
  ): void {
    if (obs.kind === 'barrier' && this.sim.isObstacleCleared(obs.id)) {
      return;
    }

    const triggered = this.sim.isObstacleTriggered(obs.id);
    const alpha = triggered ? 0.45 : 1;

    if (obs.kind === 'boost') {
      const pulse = triggered ? 0.45 : 0.72 + Math.sin(this.animTime * 10) * 0.22;
      g.fillStyle(THEME_COLORS.boost, 0.35 * pulse);
      g.fillRoundedRect(sx - 56, laneY - 26, 112, 52, 10);
      g.lineStyle(4, 0xd9f99d, 0.9 * pulse);
      for (let i = -1; i <= 1; i += 1) {
        const cx = sx + i * 24;
        g.beginPath();
        g.moveTo(cx - 10, laneY - 14);
        g.lineTo(cx + 8, laneY);
        g.lineTo(cx - 10, laneY + 14);
        g.strokePath();
      }
      return;
    }

    if (obs.kind === 'barrier') {
      g.fillStyle(0x000000, 0.34);
      g.fillEllipse(sx, laneY + 26, 56, 14);
      g.fillStyle(THEME_COLORS.barrier, alpha);
      g.fillRoundedRect(sx - 24, laneY - 46, 48, 70, 10);
      g.lineStyle(3, 0xfff7ed, alpha);
      g.strokeRoundedRect(sx - 24, laneY - 46, 48, 70, 10);
      g.lineStyle(4, 0xffffff, alpha);
      for (let i = -1; i <= 0; i += 1) {
        const cx = sx + i * 12 + 4;
        g.beginPath();
        g.moveTo(cx - 6, laneY - 22);
        g.lineTo(cx + 5, laneY - 11);
        g.lineTo(cx - 6, laneY);
        g.strokePath();
      }
      return;
    }

    g.fillStyle(0x000000, 0.38);
    g.fillEllipse(sx, laneY + 28, 64, 16);
    g.fillStyle(THEME_COLORS.wall, alpha);
    g.fillRoundedRect(sx - 26, laneY - 68, 52, 92, 10);
    g.fillStyle(0xfef2f2, alpha * 0.92);
    g.fillRect(sx - 26, laneY - 42, 52, 12);
    g.fillRect(sx - 26, laneY - 10, 52, 12);
    g.lineStyle(4, 0x7f1d1d, alpha);
    g.strokeRoundedRect(sx - 26, laneY - 68, 52, 92, 10);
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
    pushProgress: number,
    stunned: boolean,
    faded: boolean
  ): void {
    const alpha = faded ? 0.38 : 1;
    const isMoving =
      (this.sim.phase === 'racing' || this.sim.phase === 'finish') && this.sim.player.speed > 5;
    const spin = isMoving ? this.sim.player.distance * 0.08 : 0;
    const bounce = isMoving && !this.reducedMotion ? Math.sin(this.animTime * 22) * 1.2 : 0;
    const lungeX = action === 'push' ? Math.sin(pushProgress * Math.PI) * 14 : 0;
    const rx = x + lungeX;
    const ry = laneY + bounce;

    // 地面の影
    g.fillStyle(0x000000, 0.36);
    g.fillEllipse(rx, laneY + 26, 98, 16);

    if (vehicleId === 'sedan') {
      this.drawRedSedan(g, rx, ry, spin, stunned, alpha);
    } else if (vehicleId === 'keitruck') {
      this.drawWhiteKeiTruck(g, rx, ry, spin, stunned, alpha);
    } else {
      this.drawDrillTank(g, rx, ry, spin, action === 'push', stunned, alpha);
    }

    // PUSH アクション時の前方ショックウェーブ演出
    if (action === 'push') {
      const waveAlpha = Math.max(0.15, 1 - pushProgress * 0.85) * alpha;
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

  /** 1機目：赤い普通自動車 */
  private drawRedSedan(
    g: Phaser.GameObjects.Graphics,
    rx: number,
    ry: number,
    spin: number,
    stunned: boolean,
    alpha: number
  ): void {
    const body = stunned ? 0xfca5a5 : THEME_COLORS.sedanBody;
    const dark = stunned ? 0xf87171 : THEME_COLORS.sedanDark;

    // 下部ボディ
    g.fillStyle(body, alpha);
    g.fillRoundedRect(rx - 44, ry - 18, 88, 30, 8);
    // バンパー・サイドライン
    g.fillStyle(dark, alpha);
    g.fillRect(rx - 44, ry + 4, 88, 6);
    // キャビン（屋根）
    g.fillStyle(body, alpha);
    g.fillRoundedRect(rx - 24, ry - 38, 48, 24, 9);
    // ウィンドウ（フロント・リア）
    g.fillStyle(THEME_COLORS.sedanGlass, alpha);
    g.fillRoundedRect(rx - 18, ry - 34, 16, 15, 4);
    g.fillRoundedRect(rx + 2, ry - 34, 17, 15, 4);
    // ヘッドライト＆テールランプ
    g.fillStyle(0xfef08a, alpha);
    g.fillRect(rx + 38, ry - 13, 6, 8);
    g.fillStyle(0xfb7185, alpha);
    g.fillRect(rx - 44, ry - 13, 5, 8);

    this.drawWheel(g, rx - 24, ry + 14, 12, spin, alpha);
    this.drawWheel(g, rx + 24, ry + 14, 12, spin, alpha);
  }

  /** 2機目：白い軽トラ */
  private drawWhiteKeiTruck(
    g: Phaser.GameObjects.Graphics,
    rx: number,
    ry: number,
    spin: number,
    stunned: boolean,
    alpha: number
  ): void {
    const body = stunned ? 0xfecaca : THEME_COLORS.keiBody;
    const shade = stunned ? 0xfca5a5 : THEME_COLORS.keiShade;

    // 荷台の積荷（木箱アクセント）
    g.fillStyle(THEME_COLORS.keiCargo, alpha);
    g.fillRoundedRect(rx - 38, ry - 26, 30, 18, 4);
    g.lineStyle(2, 0x92400e, alpha);
    g.strokeRoundedRect(rx - 38, ry - 26, 30, 18, 4);

    // 荷台（フラットベッド＋あおり）
    g.fillStyle(body, alpha);
    g.fillRoundedRect(rx - 44, ry - 14, 52, 26, 4);
    g.fillStyle(shade, alpha);
    g.fillRect(rx - 44, ry - 4, 52, 4);
    // 鳥居（キャビン後ろの枠）
    g.fillStyle(shade, alpha);
    g.fillRect(rx + 4, ry - 38, 4, 26);

    // キャブオーバー前面（角張った軽トラの顔）
    g.fillStyle(body, alpha);
    g.fillRoundedRect(rx + 8, ry - 40, 34, 52, 6);
    // フロントガラス
    g.fillStyle(THEME_COLORS.keiGlass, alpha);
    g.fillRoundedRect(rx + 18, ry - 35, 20, 18, 4);
    // バンパー・ヘッドライト
    g.fillStyle(0x334155, alpha);
    g.fillRect(rx + 36, ry + 4, 8, 7);
    g.fillStyle(0xfef08a, alpha);
    g.fillRect(rx + 36, ry - 10, 6, 8);
    g.fillStyle(0xf87171, alpha);
    g.fillRect(rx - 44, ry - 4, 4, 7);

    this.drawWheel(g, rx - 24, ry + 14, 11, spin, alpha);
    this.drawWheel(g, rx + 24, ry + 14, 11, spin, alpha);
  }

  /** 3機目：先端にドリルが付いた戦車 */
  private drawDrillTank(
    g: Phaser.GameObjects.Graphics,
    rx: number,
    ry: number,
    spin: number,
    pushing: boolean,
    stunned: boolean,
    alpha: number
  ): void {
    const body = stunned ? 0xfca5a5 : THEME_COLORS.tankBody;
    const dark = stunned ? 0xf87171 : THEME_COLORS.tankDark;

    // キャタピラ本体
    g.fillStyle(THEME_COLORS.tankTrack, alpha);
    g.fillRoundedRect(rx - 46, ry + 2, 76, 24, 12);
    // 転輪（4連）
    for (let i = 0; i < 4; i += 1) {
      this.drawWheel(g, rx - 34 + i * 18, ry + 14, 8, spin, alpha);
    }

    // 車体装甲
    g.fillStyle(body, alpha);
    g.fillRoundedRect(rx - 42, ry - 20, 72, 24, 6);
    g.fillStyle(dark, alpha);
    g.fillRect(rx - 40, ry - 4, 68, 5);

    // 砲塔＋ハッチ
    g.fillStyle(body, alpha);
    g.fillRoundedRect(rx - 28, ry - 40, 40, 22, 7);
    g.fillStyle(dark, alpha);
    g.fillRoundedRect(rx - 18, ry - 45, 18, 6, 3);
    // バイザー/スリット
    g.fillStyle(0xfef08a, alpha);
    g.fillRect(rx + 2, ry - 34, 8, 5);

    // 先端の回転ドリル（コーン＋螺旋ストライプ）
    const drillBaseX = rx + 28;
    const drillTipX = rx + 62 + (pushing ? 6 : 0);
    const drillCenterY = ry - 8;
    g.fillStyle(THEME_COLORS.tankDrill, alpha);
    g.fillTriangle(
      drillBaseX,
      drillCenterY - 15,
      drillBaseX,
      drillCenterY + 15,
      drillTipX,
      drillCenterY
    );
    g.lineStyle(2, 0x64748b, alpha);
    g.strokeTriangle(
      drillBaseX,
      drillCenterY - 15,
      drillBaseX,
      drillCenterY + 15,
      drillTipX,
      drillCenterY
    );

    // 回転を表現する螺旋ライン（終端側も円錐幅に合わせて収める）
    const drillPhase = this.reducedMotion ? 0 : (this.animTime * (pushing ? 26 : 10)) % 1;
    const drillLen = drillTipX - drillBaseX;
    g.lineStyle(3, THEME_COLORS.tankDrillStripe, alpha);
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
