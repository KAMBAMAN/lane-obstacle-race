import {
  BOOST_DURATION,
  BOOST_SPEED_BONUS,
  COUNTDOWN_SECONDS,
  DEFAULT_COURSE_SEED,
  DEFAULT_SPEED_LEVEL,
  FINISH_COAST_DISTANCE,
  GO_BANNER_DURATION,
  INPUT_BUFFER_WINDOW,
  INVULN_DURATION,
  LANE_COLLISION_THRESHOLD,
  LANE_LERP_RATE,
  MAX_SPEED_LEVEL,
  MIN_SPEED_LEVEL,
  PIXELS_PER_METER,
  PLAYER_ACCEL,
  PLAYER_STUN_SPEED,
  PUSH_ACTIVE_DURATION,
  PUSH_REACH,
  PUSH_RECOVERY_DURATION,
  RUNNER_HIT_HALF_WIDTH,
  SPEED_LEVEL_VALUES,
  STUN_DURATION,
} from './config';
import { generateCourse } from './course';
import type {
  CourseDefinition,
  GamePhase,
  HudSnapshot,
  InputCommand,
  LaneIndex,
  PlayerState,
  RaceEvent,
  SpeedLevel,
} from './types';

function clampLane(value: number): LaneIndex {
  if (value <= 0) return 0;
  if (value >= 2) return 2;
  return 1;
}

function clampSpeedLevel(value: number): SpeedLevel {
  if (value <= MIN_SPEED_LEVEL) return MIN_SPEED_LEVEL;
  if (value >= MAX_SPEED_LEVEL) return MAX_SPEED_LEVEL;
  return value as SpeedLevel;
}

function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function approach(current: number, target: number, maxDelta: number): number {
  if (current < target) return Math.min(current + maxDelta, target);
  if (current > target) return Math.max(current - maxDelta, target);
  return target;
}

function lerpVisualLane(player: PlayerState, dt: number, rate: number): void {
  player.visualLane += (player.lane - player.visualLane) * Math.min(1, rate * dt);
}

/**
 * Phaser・DOM・テーマ色に依存しない純TypeScriptの1人用レースシミュレーション。
 */
export class RaceSimulation {
  phase: GamePhase = 'title';
  course: CourseDefinition;
  countdownTimer = 0;
  goBannerTimer = 0;
  elapsedSec = 0;
  player!: PlayerState;
  bestTimeSec: number | null;
  isNewRecord = false;

  /** 障害物IDごとの実行時状態（CourseDefinitionの不変性を維持） */
  private readonly triggeredObstacleIds = new Set<number>();
  private readonly clearedObstacleIds = new Set<number>();

  private lastCountdownInt = COUNTDOWN_SECONDS;
  private seed: number;
  private nextObstacleIdx = 0;
  private pendingEvents: RaceEvent[] = [];

  constructor(bestTimeSec: number | null, initialSeed = DEFAULT_COURSE_SEED) {
    this.bestTimeSec = bestTimeSec;
    this.seed = initialSeed >>> 0;
    this.course = generateCourse(this.seed);
    this.resetRaceState();
  }

  get obstacles() {
    return this.course.obstacles;
  }

  isObstacleTriggered(obstacleId: number): boolean {
    return this.triggeredObstacleIds.has(obstacleId);
  }

  isObstacleCleared(obstacleId: number): boolean {
    return this.clearedObstacleIds.has(obstacleId);
  }

  private resetRaceState(): void {
    this.player = {
      lane: 1,
      visualLane: 1,
      distance: 0,
      speedLevel: DEFAULT_SPEED_LEVEL,
      speed: SPEED_LEVEL_VALUES[DEFAULT_SPEED_LEVEL],
      action: 'run',
      actionTimer: 0,
      pushProgress: 0,
      stunTimer: 0,
      invulnTimer: 0,
      boostTimer: 0,
      bufferedPush: false,
      bufferTimer: 0,
      combo: 0,
      maxCombo: 0,
      hits: 0,
      finished: false,
      finishTime: null,
    };

    this.triggeredObstacleIds.clear();
    this.clearedObstacleIds.clear();
    this.nextObstacleIdx = 0;
    this.countdownTimer = 0;
    this.lastCountdownInt = COUNTDOWN_SECONDS;
    this.elapsedSec = 0;
    this.goBannerTimer = 0;
    this.isNewRecord = false;
    this.pendingEvents = [];
  }

  startNewRace(randomizeSeed = true): void {
    if (randomizeSeed) {
      const salt = Math.floor(Math.random() * 0x7fffffff);
      this.seed = (this.seed + 7919 + salt) >>> 0;
      this.course = generateCourse(this.seed);
    }
    this.resetRaceState();
    this.countdownTimer = COUNTDOWN_SECONDS;
    this.lastCountdownInt = COUNTDOWN_SECONDS;
    this.phase = 'countdown';
    this.pendingEvents.push({ type: 'countdownTick', value: COUNTDOWN_SECONDS });
  }

  loadCourse(course: CourseDefinition): void {
    this.course = course;
    this.seed = course.seed;
    this.resetRaceState();
  }

  returnToTitle(): void {
    this.resetRaceState();
    this.phase = 'title';
  }

  handleInput(command: InputCommand): void {
    if (this.player.finished) return;

    // 速度段階はカウントダウン中にも事前調整できる
    if (command === 'speedUp' || command === 'speedDown') {
      if (this.phase !== 'racing' && this.phase !== 'countdown') return;
      const delta = command === 'speedUp' ? 1 : -1;
      const nextLevel = clampSpeedLevel(this.player.speedLevel + delta);
      if (nextLevel !== this.player.speedLevel) {
        this.player.speedLevel = nextLevel;
        if (this.phase === 'countdown') {
          this.player.speed = SPEED_LEVEL_VALUES[nextLevel];
        }
        this.pendingEvents.push({
          type: 'speedChange',
          level: nextLevel,
          direction: delta > 0 ? 'up' : 'down',
        });
      }
      return;
    }

    if (this.phase !== 'racing') return;

    if (command === 'laneUp' || command === 'laneDown') {
      const nextLane = clampLane(this.player.lane + (command === 'laneUp' ? -1 : 1));
      if (nextLane !== this.player.lane) {
        this.player.lane = nextLane;
        this.pendingEvents.push({ type: 'laneChange', lane: nextLane });
      }
      return;
    }

    // PUSH アクション
    if (this.player.action === 'run') {
      this.startPush();
    } else {
      this.player.bufferedPush = true;
      this.player.bufferTimer = INPUT_BUFFER_WINDOW;
    }
  }

  private startPush(): void {
    this.player.action = 'push';
    this.player.actionTimer = PUSH_ACTIVE_DURATION;
    this.player.pushProgress = 0;
    this.player.bufferedPush = false;
    this.player.bufferTimer = 0;
    this.pendingEvents.push({ type: 'push' });
  }

  step(dt: number): void {
    if (this.phase === 'title') {
      return;
    }

    if (this.phase === 'countdown') {
      this.countdownTimer -= dt;
      const displayVal = Math.max(0, Math.ceil(this.countdownTimer));
      if (displayVal > 0 && displayVal < this.lastCountdownInt) {
        this.lastCountdownInt = displayVal;
        this.pendingEvents.push({ type: 'countdownTick', value: displayVal });
      }
      if (this.countdownTimer <= 0) {
        this.phase = 'racing';
        this.goBannerTimer = GO_BANNER_DURATION;
        this.pendingEvents.push({ type: 'raceStart' });
      }
      return;
    }

    if (this.phase === 'finish') {
      this.stepFinishCoast(dt);
      return;
    }

    if (this.goBannerTimer > 0) {
      this.goBannerTimer = Math.max(0, this.goBannerTimer - dt);
    }

    this.elapsedSec += dt;
    this.updatePlayer(dt);

    // ゴール到達フレームでは後続の衝突・ヒット判定を行わない
    if (!this.player.finished) {
      this.resolveCollisions();
    } else {
      this.finalizeFinish();
    }
  }

  private stepFinishCoast(dt: number): void {
    const maxCoast = this.course.lengthPixels + FINISH_COAST_DISTANCE;
    if (this.player.distance < maxCoast) {
      this.player.speed = approach(this.player.speed, 160, 260 * dt);
      this.player.distance = Math.min(maxCoast, this.player.distance + this.player.speed * dt);
    } else {
      this.player.speed = 0;
    }
    this.updatePlayerAction(dt);
    lerpVisualLane(this.player, dt, LANE_LERP_RATE);
  }

  private updatePlayerAction(dt: number): void {
    const p = this.player;
    if (p.action === 'push') {
      p.actionTimer -= dt;
      p.pushProgress = clamp01(1 - p.actionTimer / PUSH_ACTIVE_DURATION);
      if (p.actionTimer <= 0) {
        p.action = 'recover';
        p.actionTimer = PUSH_RECOVERY_DURATION;
        p.pushProgress = 1;
      }
    } else if (p.action === 'recover') {
      p.actionTimer -= dt;
      p.pushProgress = 0;
      if (p.actionTimer <= 0) {
        p.action = 'run';
        p.actionTimer = 0;
      }
    } else {
      p.pushProgress = 0;
    }
  }

  private updatePlayer(dt: number): void {
    const p = this.player;

    if (p.stunTimer > 0) p.stunTimer = Math.max(0, p.stunTimer - dt);
    if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - dt);
    if (p.boostTimer > 0) p.boostTimer = Math.max(0, p.boostTimer - dt);

    // アクション遷移と先行入力の消費を先に行い、フレーム境界でのロストを防ぐ
    const prevAction = p.action;
    this.updatePlayerAction(dt);
    if (prevAction !== 'run' && p.action === 'run' && p.bufferedPush) {
      this.startPush();
    } else if (p.bufferTimer > 0) {
      p.bufferTimer = Math.max(0, p.bufferTimer - dt);
      if (p.bufferTimer === 0) p.bufferedPush = false;
    }

    const gearSpeed = SPEED_LEVEL_VALUES[p.speedLevel];
    let targetSpeed = gearSpeed;
    if (p.stunTimer > 0) {
      targetSpeed = Math.min(PLAYER_STUN_SPEED, gearSpeed);
    } else if (p.boostTimer > 0) {
      targetSpeed = gearSpeed + BOOST_SPEED_BONUS;
    }

    const accelRate = p.boostTimer > 0 ? PLAYER_ACCEL * 2.0 : PLAYER_ACCEL;
    p.speed = approach(p.speed, targetSpeed, accelRate * dt);
    p.distance += p.speed * dt;
    lerpVisualLane(p, dt, LANE_LERP_RATE);

    if (!p.finished && p.distance >= this.course.lengthPixels) {
      p.finished = true;
      p.finishTime = this.elapsedSec;
    }
  }

  private finalizeFinish(): void {
    if (this.bestTimeSec === null || this.elapsedSec < this.bestTimeSec) {
      this.bestTimeSec = this.elapsedSec;
      this.isNewRecord = true;
    }
    this.phase = 'finish';
    this.pendingEvents.push({
      type: 'finish',
      timeSec: this.elapsedSec,
      isNewRecord: this.isNewRecord,
      bestTimeSec: this.bestTimeSec,
    });
  }

  private resolveCollisions(): void {
    const p = this.player;
    const obstacles = this.course.obstacles;

    const pruneDist = p.distance - 180;
    while (this.nextObstacleIdx < obstacles.length && obstacles[this.nextObstacleIdx].dist < pruneDist) {
      this.nextObstacleIdx += 1;
    }

    const stopDist = p.distance + 260;

    for (let i = this.nextObstacleIdx; i < obstacles.length; i += 1) {
      const obs = obstacles[i];
      if (obs.dist > stopDist) break;

      const inLane = Math.abs(p.visualLane - obs.lane) <= LANE_COLLISION_THRESHOLD;
      if (!inLane) continue;

      const halfObs = obs.width * 0.5;
      const relDist = obs.dist - p.distance;

      // PUSH 発動中は前方の barrier を少し手前から弾き飛ばせる
      if (
        obs.kind === 'barrier' &&
        p.action === 'push' &&
        !this.clearedObstacleIds.has(obs.id) &&
        !this.triggeredObstacleIds.has(obs.id)
      ) {
        const pushMin = -(halfObs + RUNNER_HIT_HALF_WIDTH);
        const pushMax = halfObs + RUNNER_HIT_HALF_WIDTH + PUSH_REACH;
        if (relDist >= pushMin && relDist <= pushMax) {
          this.clearedObstacleIds.add(obs.id);
          p.combo += 1;
          p.maxCombo = Math.max(p.maxCombo, p.combo);
          this.pendingEvents.push({
            type: 'obstacleClear',
            obstacleId: obs.id,
            kind: obs.kind,
            lane: obs.lane,
            dist: obs.dist,
            combo: p.combo,
          });
          continue;
        }
      }

      if (Math.abs(relDist) > halfObs + RUNNER_HIT_HALF_WIDTH) continue;

      if (obs.kind === 'boost') {
        if (!this.triggeredObstacleIds.has(obs.id)) {
          this.triggeredObstacleIds.add(obs.id);
          p.boostTimer = BOOST_DURATION;
          p.combo += 1;
          p.maxCombo = Math.max(p.maxCombo, p.combo);
          this.pendingEvents.push({
            type: 'boost',
            obstacleId: obs.id,
            lane: obs.lane,
            dist: obs.dist,
          });
        }
      } else if (
        !this.clearedObstacleIds.has(obs.id) &&
        !this.triggeredObstacleIds.has(obs.id) &&
        p.invulnTimer <= 0
      ) {
        this.triggeredObstacleIds.add(obs.id);
        p.hits += 1;
        p.combo = 0;
        p.stunTimer = STUN_DURATION;
        p.invulnTimer = INVULN_DURATION;
        p.boostTimer = 0;
        // 高速度帯・ブースト中でも確実に衝突ショックが効くよう即時減速
        p.speed = Math.min(p.speed, PLAYER_STUN_SPEED);
        this.pendingEvents.push({
          type: 'obstacleHit',
          obstacleId: obs.id,
          kind: obs.kind,
          lane: obs.lane,
          dist: obs.dist,
        });
      }
    }
  }

  drainEvents(): RaceEvent[] {
    if (this.pendingEvents.length === 0) return [];
    const out = this.pendingEvents;
    this.pendingEvents = [];
    return out;
  }

  getHudSnapshot(): HudSnapshot {
    const courseLen = this.course.lengthPixels;
    const distanceMeters = Math.min(
      this.course.lengthMeters,
      Math.floor(this.player.distance / PIXELS_PER_METER)
    );
    return {
      phase: this.phase,
      countdownValue: Math.max(0, Math.ceil(this.countdownTimer)),
      showGoBanner: this.phase === 'racing' && this.goBannerTimer > 0,
      elapsedSec: this.player.finishTime ?? this.elapsedSec,
      speedLevel: this.player.speedLevel,
      distanceMeters,
      courseMeters: this.course.lengthMeters,
      playerRatio: clamp01(this.player.distance / courseLen),
      combo: this.player.combo,
      maxCombo: this.player.maxCombo,
      hits: this.player.hits,
      boosted: this.player.boostTimer > 0,
      bestTimeSec: this.bestTimeSec,
      isNewRecord: this.isNewRecord,
    };
  }
}
