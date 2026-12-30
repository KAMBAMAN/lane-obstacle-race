import {
  BOOST_DURATION,
  BOOST_GROUND_MAX_HEIGHT,
  COUNTDOWN_SECONDS,
  DEFAULT_COURSE_SEED,
  FINISH_COAST_DISTANCE,
  GO_BANNER_DURATION,
  INPUT_BUFFER_WINDOW,
  INVULN_DURATION,
  JUMP_CLEAR_HEIGHT,
  JUMP_DURATION,
  JUMP_PEAK_HEIGHT,
  LANE_COLLISION_THRESHOLD,
  LANE_LERP_RATE,
  PIXELS_PER_METER,
  PLAYER_ACCEL,
  PLAYER_BASE_SPEED,
  PLAYER_BOOST_SPEED,
  PLAYER_STUN_SPEED,
  RIVAL_LANE_COOLDOWN,
  RUNNER_HIT_HALF_WIDTH,
  SLIDE_DURATION,
  STUN_DURATION,
} from './config';
import { generateCourse } from './course';
import type {
  CourseDefinition,
  GamePhase,
  HudSnapshot,
  InputCommand,
  LaneIndex,
  ObstacleKind,
  PlayerState,
  RaceEvent,
  RivalState,
  RunnerState,
} from './types';

function clampLane(value: number): LaneIndex {
  if (value <= 0) return 0;
  if (value >= 2) return 2;
  return 1;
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

function lerpVisualLane(runner: RunnerState, dt: number, rate: number): void {
  runner.visualLane += (runner.lane - runner.visualLane) * Math.min(1, rate * dt);
}

function isActionClearing(kind: ObstacleKind, action: RunnerState['action'], jumpHeight: number): boolean {
  if (kind === 'hurdle') {
    return action === 'jump' && jumpHeight >= JUMP_CLEAR_HEIGHT;
  }
  if (kind === 'overhead') {
    return action === 'slide';
  }
  return false;
}

/**
 * Phaser・DOM・テーマ色に依存しない純TypeScriptのレースシミュレーション。
 */
export class RaceSimulation {
  phase: GamePhase = 'title';
  course: CourseDefinition;
  countdownTimer = 0;
  goBannerTimer = 0;
  elapsedSec = 0;
  player!: PlayerState;
  rivals: RivalState[] = [];
  bestTimeSec: number | null;
  isNewRecord = false;

  /** 障害物IDごとの実行時状態（CourseDefinitionの不変性を維持） */
  private readonly playerTriggeredIds = new Set<number>();
  private readonly playerClearedIds = new Set<number>();
  private rivalTriggeredSets: Set<number>[] = [];

  private lastCountdownInt = COUNTDOWN_SECONDS;
  private finishedRank = 1;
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

  isObstacleTriggeredByPlayer(obstacleId: number): boolean {
    return this.playerTriggeredIds.has(obstacleId);
  }

  private resetRaceState(): void {
    this.player = {
      lane: 1,
      visualLane: 1,
      distance: 0,
      speed: PLAYER_BASE_SPEED,
      action: 'run',
      actionTimer: 0,
      jumpHeight: 0,
      stunTimer: 0,
      invulnTimer: 0,
      boostTimer: 0,
      bufferedAction: null,
      bufferTimer: 0,
      combo: 0,
      maxCombo: 0,
      hits: 0,
      finished: false,
      finishTime: null,
    };

    this.rivals = this.course.rivals.map((def) => ({
      id: def.id,
      name: def.name,
      skinId: def.skinId,
      baseSpeedFactor: def.baseSpeedFactor,
      reactionDist: def.reactionDist,
      lane: def.initialLane,
      visualLane: def.initialLane,
      distance: 0,
      speed: PLAYER_BASE_SPEED * def.baseSpeedFactor,
      action: 'run',
      actionTimer: 0,
      jumpHeight: 0,
      stunTimer: 0,
      boostTimer: 0,
      laneCooldown: 0,
      finished: false,
      finishTime: null,
    }));

    this.playerTriggeredIds.clear();
    this.playerClearedIds.clear();
    this.rivalTriggeredSets = this.rivals.map(() => new Set<number>());
    this.nextObstacleIdx = 0;
    this.elapsedSec = 0;
    this.goBannerTimer = 0;
    this.finishedRank = 1;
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
    if (this.phase !== 'racing' || this.player.finished) return;

    if (command === 'laneUp' || command === 'laneDown') {
      const nextLane = clampLane(this.player.lane + (command === 'laneUp' ? -1 : 1));
      if (nextLane !== this.player.lane) {
        this.player.lane = nextLane;
        this.pendingEvents.push({ type: 'laneChange', lane: nextLane });
      }
      return;
    }

    if (this.player.action === 'run') {
      this.startAction(command);
    } else {
      this.player.bufferedAction = command;
      this.player.bufferTimer = INPUT_BUFFER_WINDOW;
    }
  }

  private startAction(action: 'jump' | 'slide'): void {
    this.player.action = action;
    this.player.actionTimer = action === 'jump' ? JUMP_DURATION : SLIDE_DURATION;
    this.player.bufferedAction = null;
    this.player.bufferTimer = 0;
    this.pendingEvents.push({ type: action });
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
    this.updateRivals(dt);

    // ゴール到達フレームでは後続の衝突・ヒット判定を行わない
    if (!this.player.finished) {
      this.resolveCollisions();
    } else {
      this.finalizePlayerFinish();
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
    this.updateRunnerAction(this.player, dt);
    lerpVisualLane(this.player, dt, LANE_LERP_RATE);

    for (const rival of this.rivals) {
      if (rival.distance < maxCoast) {
        rival.speed = approach(rival.speed, 140, 220 * dt);
        rival.distance = Math.min(maxCoast, rival.distance + rival.speed * dt);
      } else {
        rival.speed = 0;
      }
      if (!rival.finished && rival.distance >= this.course.lengthPixels) {
        rival.finished = true;
        rival.finishTime = this.elapsedSec;
      }
      this.updateRunnerAction(rival, dt);
      lerpVisualLane(rival, dt, LANE_LERP_RATE);
    }
  }

  private updateRunnerAction(runner: RunnerState, dt: number): void {
    if (runner.action === 'jump') {
      runner.actionTimer -= dt;
      const progress = clamp01(1 - runner.actionTimer / JUMP_DURATION);
      runner.jumpHeight = Math.sin(progress * Math.PI) * JUMP_PEAK_HEIGHT;
      if (runner.actionTimer <= 0) {
        runner.action = 'run';
        runner.actionTimer = 0;
        runner.jumpHeight = 0;
      }
    } else if (runner.action === 'slide') {
      runner.actionTimer -= dt;
      runner.jumpHeight = 0;
      if (runner.actionTimer <= 0) {
        runner.action = 'run';
        runner.actionTimer = 0;
      }
    } else {
      runner.jumpHeight = 0;
    }
  }

  private updatePlayer(dt: number): void {
    const p = this.player;

    if (p.stunTimer > 0) p.stunTimer = Math.max(0, p.stunTimer - dt);
    if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - dt);
    if (p.boostTimer > 0) p.boostTimer = Math.max(0, p.boostTimer - dt);

    if (p.bufferTimer > 0) {
      p.bufferTimer = Math.max(0, p.bufferTimer - dt);
      if (p.bufferTimer === 0) p.bufferedAction = null;
    }

    const prevAction = p.action;
    this.updateRunnerAction(p, dt);
    if (prevAction !== 'run' && p.action === 'run' && p.bufferedAction) {
      this.startAction(p.bufferedAction);
    }

    let targetSpeed = PLAYER_BASE_SPEED;
    if (p.stunTimer > 0) {
      targetSpeed = PLAYER_STUN_SPEED;
    } else if (p.boostTimer > 0) {
      targetSpeed = PLAYER_BOOST_SPEED;
    }

    p.speed = approach(p.speed, targetSpeed, (p.boostTimer > 0 ? PLAYER_ACCEL * 2.2 : PLAYER_ACCEL) * dt);
    p.distance += p.speed * dt;
    lerpVisualLane(p, dt, LANE_LERP_RATE);

    if (!p.finished && p.distance >= this.course.lengthPixels) {
      p.finished = true;
      p.finishTime = this.elapsedSec;
    }
  }

  private finalizePlayerFinish(): void {
    const rank = this.computeLiveRank();
    this.finishedRank = rank;
    if (this.bestTimeSec === null || this.elapsedSec < this.bestTimeSec) {
      this.bestTimeSec = this.elapsedSec;
      this.isNewRecord = true;
    }
    this.phase = 'finish';
    this.pendingEvents.push({
      type: 'finish',
      rank,
      timeSec: this.elapsedSec,
      isNewRecord: this.isNewRecord,
      bestTimeSec: this.bestTimeSec,
    });
  }

  private updateRivals(dt: number): void {
    for (const r of this.rivals) {
      if (r.stunTimer > 0) r.stunTimer = Math.max(0, r.stunTimer - dt);
      if (r.boostTimer > 0) r.boostTimer = Math.max(0, r.boostTimer - dt);
      if (r.laneCooldown > 0) r.laneCooldown = Math.max(0, r.laneCooldown - dt);

      this.updateRunnerAction(r, dt);
      this.thinkRival(r);

      let targetSpeed = PLAYER_BASE_SPEED * r.baseSpeedFactor;
      const gap = this.player.distance - r.distance;
      if (gap > 260) targetSpeed += 38;
      if (gap < -280) targetSpeed -= 42;

      if (r.stunTimer > 0) {
        targetSpeed = PLAYER_STUN_SPEED * 1.05;
      } else if (r.boostTimer > 0) {
        targetSpeed = PLAYER_BOOST_SPEED * 0.94;
      }

      r.speed = approach(r.speed, targetSpeed, PLAYER_ACCEL * dt);
      r.distance += r.speed * dt;
      lerpVisualLane(r, dt, LANE_LERP_RATE * 0.85);

      if (!r.finished && r.distance >= this.course.lengthPixels) {
        r.finished = true;
        r.finishTime = this.elapsedSec;
      }
    }
  }

  /**
   * レーンの危険度を評価する（0: 安全, 1: アクションで回避可, 2: 壁で通行不可）。
   */
  private evaluateLaneHazard(lane: LaneIndex, runnerDist: number, lookAhead: number): number {
    let worst = 0;
    const obstacles = this.course.obstacles;
    for (let i = this.nextObstacleIdx; i < obstacles.length; i += 1) {
      const obs = obstacles[i];
      const ahead = obs.dist - runnerDist;
      if (ahead > lookAhead) break;
      if (ahead < -30 || obs.lane !== lane || obs.kind === 'boost') continue;
      if (obs.kind === 'wall') return 2;
      worst = Math.max(worst, 1);
    }
    return worst;
  }

  private thinkRival(r: RivalState): void {
    if (r.finished || r.stunTimer > 0) return;

    const obstacles = this.course.obstacles;
    for (let i = this.nextObstacleIdx; i < obstacles.length; i += 1) {
      const obs = obstacles[i];
      const ahead = obs.dist - r.distance;
      if (ahead > r.reactionDist) break;
      if (ahead < 20 || obs.kind === 'boost' || obs.lane !== r.lane) continue;

      if (obs.kind === 'hurdle' && r.action === 'run') {
        r.action = 'jump';
        r.actionTimer = JUMP_DURATION;
        return;
      }
      if (obs.kind === 'overhead' && r.action === 'run') {
        r.action = 'slide';
        r.actionTimer = SLIDE_DURATION;
        return;
      }
      if (obs.kind === 'wall' && r.laneCooldown <= 0) {
        const candidates: LaneIndex[] = r.lane === 0 ? [1] : r.lane === 2 ? [1] : [0, 2];
        let bestLane: LaneIndex | null = null;
        let bestHazard = 3;
        for (const cand of candidates) {
          const hazard = this.evaluateLaneHazard(cand, r.distance, r.reactionDist + 90);
          if (hazard < bestHazard) {
            bestHazard = hazard;
            bestLane = cand;
          }
        }
        // 壁しかないレーンへ無理に戻らない（より安全なレーンへ移動）
        if (bestLane !== null && bestHazard < 2) {
          r.lane = bestLane;
          r.laneCooldown = RIVAL_LANE_COOLDOWN;
        }
        return;
      }
    }
  }

  private resolveCollisions(): void {
    const p = this.player;
    const obstacles = this.course.obstacles;

    let minDist = p.distance;
    let maxDist = p.distance;
    for (const r of this.rivals) {
      if (r.distance < minDist) minDist = r.distance;
      if (r.distance > maxDist) maxDist = r.distance;
    }

    const pruneDist = minDist - 180;
    while (this.nextObstacleIdx < obstacles.length && obstacles[this.nextObstacleIdx].dist < pruneDist) {
      this.nextObstacleIdx += 1;
    }

    const stopDist = maxDist + 260;

    for (let i = this.nextObstacleIdx; i < obstacles.length; i += 1) {
      const obs = obstacles[i];
      if (obs.dist > stopDist) break;

      const halfObs = obs.width * 0.5;

      // プレイヤー判定
      const dxP = Math.abs(obs.dist - p.distance);
      if (dxP <= halfObs + RUNNER_HIT_HALF_WIDTH) {
        const inLane = Math.abs(p.visualLane - obs.lane) <= LANE_COLLISION_THRESHOLD;
        if (inLane) {
          if (obs.kind === 'boost') {
            if (!this.playerTriggeredIds.has(obs.id) && p.jumpHeight <= BOOST_GROUND_MAX_HEIGHT) {
              this.playerTriggeredIds.add(obs.id);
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
          } else if (isActionClearing(obs.kind, p.action, p.jumpHeight)) {
            if (!this.playerClearedIds.has(obs.id) && !this.playerTriggeredIds.has(obs.id)) {
              this.playerClearedIds.add(obs.id);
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
            }
          } else if (!this.playerTriggeredIds.has(obs.id) && p.invulnTimer <= 0) {
            this.playerTriggeredIds.add(obs.id);
            p.hits += 1;
            p.combo = 0;
            p.stunTimer = STUN_DURATION;
            p.invulnTimer = INVULN_DURATION;
            p.boostTimer = 0;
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

      // CPU判定
      for (let ri = 0; ri < this.rivals.length; ri += 1) {
        const triggered = this.rivalTriggeredSets[ri];
        if (triggered.has(obs.id)) continue;
        const r = this.rivals[ri];
        const dxR = Math.abs(obs.dist - r.distance);
        if (dxR > halfObs + RUNNER_HIT_HALF_WIDTH) continue;
        if (Math.abs(r.visualLane - obs.lane) > LANE_COLLISION_THRESHOLD) continue;

        if (obs.kind === 'boost') {
          if (r.jumpHeight <= BOOST_GROUND_MAX_HEIGHT) {
            triggered.add(obs.id);
            r.boostTimer = BOOST_DURATION * 0.9;
          }
        } else if (!isActionClearing(obs.kind, r.action, r.jumpHeight)) {
          triggered.add(obs.id);
          r.stunTimer = STUN_DURATION * 0.85;
          r.boostTimer = 0;
        }
      }
    }
  }

  private computeLiveRank(): number {
    let rank = 1;
    const p = this.player;
    for (const r of this.rivals) {
      if (p.finished && r.finished) {
        if ((r.finishTime ?? Infinity) < (p.finishTime ?? Infinity)) rank += 1;
      } else if (r.finished && !p.finished) {
        rank += 1;
      } else if (!p.finished && !r.finished && r.distance > p.distance) {
        rank += 1;
      }
    }
    return rank;
  }

  getRank(): number {
    if (this.phase === 'finish') {
      return this.finishedRank;
    }
    return this.computeLiveRank();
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
      rank: this.getRank(),
      distanceMeters,
      courseMeters: this.course.lengthMeters,
      playerRatio: clamp01(this.player.distance / courseLen),
      rivalRatios: this.rivals.map((r) => clamp01(r.distance / courseLen)),
      rivalSkins: this.rivals.map((r) => r.skinId),
      combo: this.player.combo,
      maxCombo: this.player.maxCombo,
      hits: this.player.hits,
      speed: this.player.speed,
      boosted: this.player.boostTimer > 0,
      bestTimeSec: this.bestTimeSec,
      isNewRecord: this.isNewRecord,
    };
  }
}
