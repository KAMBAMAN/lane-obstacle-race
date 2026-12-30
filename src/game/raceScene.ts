import Phaser from 'phaser';
import type { SoundEngine } from './audio';
import {
  FIXED_DT,
  GAME_HEIGHT,
  GAME_WIDTH,
  LANE_CENTERS_Y,
  LANE_HEIGHT,
  MAX_FRAME_DELTA,
  PIXELS_PER_METER,
  PLAYER_SCREEN_X,
  RIVAL_SKINS,
  THEME_COLORS,
  TRACK_BOTTOM_Y,
  TRACK_TOP_Y,
} from './config';
import type { RaceSimulation } from './simulation';
import type { HudSnapshot, ObstacleDefinition, PlayerAction, RaceEvent } from './types';

interface FloatingTextSlot {
  text: Phaser.GameObjects.Text;
  active: boolean;
  life: number;
  maxLife: number;
  vy: number;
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
 * 固定X座標の自機を中心に背景・障害物・CPUをスクロール描画するPhaser 3シーン。
 * 静的レイヤー（空・トラック）は初回のみテクスチャ化し、フローティングテキストはプール再利用してモバイル負荷を抑える。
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
  private titleRendered = false;

  private skyScrollGraphics!: Phaser.GameObjects.Graphics;
  private trackScrollGraphics!: Phaser.GameObjects.Graphics;
  private worldGraphics!: Phaser.GameObjects.Graphics;
  private fxGraphics!: Phaser.GameObjects.Graphics;
  private floatingPool: FloatingTextSlot[] = [];
  private particles: Particle[] = [];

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
  }

  create(): void {
    this.bakeStaticLayers();
    this.add
      .image(-SHAKE_MARGIN, -SHAKE_MARGIN, STATIC_SKY_KEY)
      .setOrigin(0, 0)
      .setDepth(0);

    // 遠景・近景の山/丘はトラックより奥（depth 1）に描く
    this.skyScrollGraphics = this.add.graphics().setDepth(1);

    // 芝生帯・3レーン路面・エッジライン（depth 2）で丘の下端を自然に覆う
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
    this.titleRendered = true;
    this.onHudUpdate(this.sim.getHudSnapshot());
  }

  override update(_time: number, deltaMs: number): void {
    const rawDt = Math.min(MAX_FRAME_DELTA, Math.max(0, deltaMs / 1000));

    // タイトル画面では静止フレームを再利用してバッテリー消費を抑える
    if (this.sim.phase === 'title') {
      if (!this.titleRendered) {
        this.renderFrame();
        this.titleRendered = true;
      }
      return;
    }

    this.titleRendered = false;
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

  resetVisualState(): void {
    this.accumulator = 0;
    this.hudEmitTimer = 0;
    this.shakeTimer = 0;
    this.shakeIntensity = 0;
    this.particles.length = 0;
    this.titleRendered = false;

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
    this.particles.length = 0;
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

      // 太陽の光輪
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

      // 上側芝生帯
      g.fillStyle(THEME_COLORS.grass, 1);
      g.fillRect(0, 0, totalW, 26);

      // トラック路面（3レーン、隙間・重なりゼロ）
      for (let i = 0; i < 3; i += 1) {
        const y = 26 + i * LANE_HEIGHT;
        g.fillStyle(i % 2 === 0 ? THEME_COLORS.trackBase : THEME_COLORS.trackStripe, 1);
        g.fillRect(0, y, totalW, LANE_HEIGHT);
      }

      // 下側芝生帯（シェイク余白込み）
      const bottomGrassY = TRACK_BOTTOM_Y - trackStartY;
      g.fillStyle(THEME_COLORS.grass, 1);
      g.fillRect(0, bottomGrassY, totalW, trackH - bottomGrassY);

      // 路面エッジライン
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
        .setDepth(4)
        .setVisible(false);

      this.floatingPool.push({
        text,
        active: false,
        life: 0,
        maxLife: 0.65,
        vy: -75,
      });
    }
  }

  private processEvents(): void {
    const events = this.sim.drainEvents();
    for (const ev of events) {
      this.soundEngine.handleEvent(ev);
      this.onRaceEvent(ev);

      if (ev.type === 'obstacleHit') {
        if (!this.reducedMotion) {
          this.shakeTimer = 0.2;
          this.shakeIntensity = 9;
        }
        const y = LANE_CENTERS_Y[ev.lane];
        this.spawnBurst(PLAYER_SCREEN_X + 18, y - 10, 0xf87171, 14);
        this.spawnFloatingText(PLAYER_SCREEN_X, y - 72, 'HIT!', '#fca5a5');
      } else if (ev.type === 'obstacleClear') {
        const y = LANE_CENTERS_Y[ev.lane];
        this.spawnBurst(PLAYER_SCREEN_X, y - 10, 0xfacc15, 8);
        const label = ev.combo >= 3 ? `NICE! x${ev.combo}` : 'NICE!';
        this.spawnFloatingText(PLAYER_SCREEN_X, y - 78, label, '#fde047');
      } else if (ev.type === 'boost') {
        const y = LANE_CENTERS_Y[ev.lane];
        this.spawnBurst(PLAYER_SCREEN_X - 10, y, 0xa3e635, 16);
        this.spawnFloatingText(PLAYER_SCREEN_X, y - 78, 'BOOST!', '#bef264');
      } else if (ev.type === 'jump') {
        const y = LANE_CENTERS_Y[this.sim.player.lane];
        this.spawnBurst(PLAYER_SCREEN_X - 8, y + 18, 0xe2e8f0, 6);
      } else if (ev.type === 'finish') {
        if (!this.reducedMotion) {
          this.shakeTimer = 0.14;
          this.shakeIntensity = 5;
        }
        this.onHudUpdate(this.sim.getHudSnapshot());
      }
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
    if (this.particles.length >= MAX_PARTICLES) {
      // 古い粒子を上書きして配列上限を守る
      this.particles.shift();
    }
    this.particles.push({ x, y, vx, vy, size, color, life, maxLife: life });
  }

  private spawnBurst(x: number, y: number, color: number, count: number): void {
    for (let i = 0; i < count; i += 1) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const speed = 110 + Math.random() * 210;
      const life = 0.36 + Math.random() * 0.18;
      this.pushParticle(
        x,
        y,
        Math.cos(angle) * speed - 90,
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
    slot.text.setText(message);
    slot.text.setColor(color);
    slot.text.setPosition(x, y);
    slot.text.setAlpha(1);
    slot.text.setVisible(true);
  }

  private updateEffects(dt: number): void {
    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
    }

    if (this.sim.phase === 'racing' && this.sim.player.boostTimer > 0) {
      const py = this.laneToY(this.sim.player.visualLane) - this.sim.player.jumpHeight;
      this.pushParticle(
        PLAYER_SCREEN_X - 24,
        py + (Math.random() - 0.5) * 28,
        -280 - Math.random() * 140,
        (Math.random() - 0.5) * 40,
        6,
        0xa3e635,
        0.24
      );
    }

    // swap-pop 削除で O(1)
    let i = this.particles.length;
    while (i > 0) {
      i -= 1;
      const pt = this.particles[i];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vy += 420 * dt;
      pt.life -= dt;
      if (pt.life <= 0) {
        const last = this.particles.length - 1;
        if (i !== last) {
          this.particles[i] = this.particles[last];
        }
        this.particles.pop();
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

    // 遠景の山並み（パララックス 0.12、トラックより奥）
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

    // 近景の丘（パララックス 0.28、下端は depth 2 の芝生/トラックに覆われる）
    const nearOffset = -(camX * 0.28) % 260;
    skyG.fillStyle(THEME_COLORS.mountainNear, 1);
    for (let x = nearOffset - 260; x < GAME_WIDTH + 340; x += 260) {
      skyG.fillEllipse(x + 130, TRACK_TOP_Y - 26, 340, 120);
    }

    const g = this.trackScrollGraphics;
    g.clear();

    // スクロールするレーン破線
    const dashStep = 140;
    const dashOffset = -(camX % dashStep);
    g.fillStyle(THEME_COLORS.laneDivider, 0.72);
    for (let x = dashOffset - dashStep; x < GAME_WIDTH + dashStep; x += dashStep) {
      g.fillRect(x, TRACK_TOP_Y + LANE_HEIGHT - 3, 76, 6);
      g.fillRect(x, TRACK_TOP_Y + LANE_HEIGHT * 2 - 3, 76, 6);
    }

    // 距離フラッグ（100mごと）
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

    // ゴールライン（チェッカーフラッグ帯）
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

    // ブースト時のスピードライン
    if (!this.reducedMotion && this.sim.player.boostTimer > 0 && this.sim.phase === 'racing') {
      g.fillStyle(0xe0f2fe, 0.35);
      for (let i = 0; i < 8; i += 1) {
        const y = 70 + ((i * 89 + this.animTime * 40) % (GAME_HEIGHT - 140));
        const x = GAME_WIDTH - ((this.animTime * 1900 + i * 270) % (GAME_WIDTH + 220));
        g.fillRect(x, y, 120, 3);
      }
    }
  }

  /**
   * レーン 0→1→2 の固定順で描画して配列・クロージャ生成をゼロにする。
   */
  private drawWorld(camX: number): void {
    const g = this.worldGraphics;
    g.clear();

    const obstacles = this.sim.obstacles;
    const p = this.sim.player;
    const pLaneBucket = Math.round(p.visualLane);
    const blinkHide =
      !this.reducedMotion && p.invulnTimer > 0 && Math.floor(p.invulnTimer * 18) % 2 === 0;

    for (let lane = 0; lane < 3; lane += 1) {
      const laneY = LANE_CENTERS_Y[lane];

      for (let i = 0; i < obstacles.length; i += 1) {
        const obs = obstacles[i];
        if (obs.lane !== lane) continue;
        const sx = PLAYER_SCREEN_X + (obs.dist - camX);
        if (sx < -160) continue;
        if (sx > GAME_WIDTH + 160) break;
        this.drawObstacle(g, obs, sx, laneY);
      }

      for (let ri = 0; ri < this.sim.rivals.length; ri += 1) {
        const rival = this.sim.rivals[ri];
        if (Math.round(rival.visualLane) !== lane) continue;
        const sx = PLAYER_SCREEN_X + (rival.distance - camX);
        if (sx < -100 || sx > GAME_WIDTH + 100) continue;
        const skin = RIVAL_SKINS[rival.skinId];
        this.drawRunner(
          g,
          sx,
          this.laneToY(rival.visualLane),
          rival.jumpHeight,
          rival.action,
          skin.body,
          skin.accent,
          rival.stunTimer > 0,
          false
        );
      }

      if (pLaneBucket === lane) {
        this.drawRunner(
          g,
          PLAYER_SCREEN_X,
          this.laneToY(p.visualLane),
          p.jumpHeight,
          p.action,
          THEME_COLORS.playerBody,
          THEME_COLORS.playerAccent,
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
    const triggered = this.sim.isObstacleTriggeredByPlayer(obs.id);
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

    if (obs.kind === 'hurdle') {
      g.fillStyle(0x000000, 0.32);
      g.fillEllipse(sx, laneY + 26, 46, 12);
      g.fillStyle(0xe2e8f0, alpha);
      g.fillRect(sx - 18, laneY - 18, 6, 44);
      g.fillRect(sx + 12, laneY - 18, 6, 44);
      g.fillStyle(THEME_COLORS.hurdle, alpha);
      g.fillRoundedRect(sx - 24, laneY - 26, 48, 22, 6);
      g.lineStyle(3, 0xffffff, alpha);
      g.beginPath();
      g.moveTo(sx - 10, laneY - 11);
      g.lineTo(sx, laneY - 21);
      g.lineTo(sx + 10, laneY - 11);
      g.strokePath();
      return;
    }

    if (obs.kind === 'overhead') {
      g.fillStyle(0x000000, 0.25);
      g.fillEllipse(sx, laneY + 26, 68, 12);
      g.fillStyle(0x64748b, alpha);
      g.fillRect(sx - 30, laneY - 76, 6, 102);
      g.fillRect(sx + 24, laneY - 76, 6, 102);
      g.fillStyle(THEME_COLORS.overhead, alpha);
      g.fillRoundedRect(sx - 36, laneY - 78, 72, 46, 8);
      g.lineStyle(3, 0xffffff, alpha);
      g.beginPath();
      g.moveTo(sx - 12, laneY - 62);
      g.lineTo(sx, laneY - 46);
      g.lineTo(sx + 12, laneY - 62);
      g.strokePath();
      return;
    }

    // wall（レーン変更で回避するバリケード）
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

  private drawRunner(
    g: Phaser.GameObjects.Graphics,
    x: number,
    laneY: number,
    jumpHeight: number,
    action: PlayerAction,
    bodyColor: number,
    accentColor: number,
    stunned: boolean,
    faded: boolean
  ): void {
    const alpha = faded ? 0.38 : 1;
    const shadowScale = Math.max(0.45, 1 - jumpHeight / 140);
    g.fillStyle(0x000000, 0.35 * shadowScale);
    g.fillEllipse(x, laneY + 26, 48 * shadowScale, 14 * shadowScale);

    const drawY = laneY - jumpHeight;
    const stride = this.sim.phase === 'racing' ? Math.sin(this.animTime * 18) : 0;

    if (action === 'slide') {
      g.fillStyle(bodyColor, alpha);
      g.fillRoundedRect(x - 32, drawY - 4, 62, 28, 12);
      g.fillStyle(accentColor, alpha);
      g.fillCircle(x + 22, drawY - 2, 14);
      g.fillStyle(0x0f172a, alpha);
      g.fillRect(x + 26, drawY - 6, 8, 5);
      return;
    }

    g.lineStyle(9, 0x0f172a, alpha);
    g.beginPath();
    g.moveTo(x - 4, drawY + 6);
    g.lineTo(x - 14 + stride * 12, drawY + 24);
    g.moveTo(x + 4, drawY + 6);
    g.lineTo(x + 14 - stride * 12, drawY + 24);
    g.strokePath();

    g.fillStyle(stunned ? 0xfca5a5 : bodyColor, alpha);
    g.fillRoundedRect(x - 20, drawY - 38, 40, 46, 12);

    g.fillStyle(accentColor, alpha);
    g.fillRect(x - 12, drawY - 22, 24, 10);

    g.fillStyle(0xf8fafc, alpha);
    g.fillCircle(x + 4, drawY - 50, 16);
    g.fillStyle(bodyColor, alpha);
    g.fillRoundedRect(x + 4, drawY - 56, 16, 8, 4);
  }

  private drawEffects(): void {
    const g = this.fxGraphics;
    g.clear();
    for (let i = 0; i < this.particles.length; i += 1) {
      const pt = this.particles[i];
      const alpha = Math.max(0, pt.life / pt.maxLife);
      g.fillStyle(pt.color, alpha);
      g.fillCircle(pt.x, pt.y, pt.size * (0.5 + 0.5 * alpha));
    }
  }
}
