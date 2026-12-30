import {
  AMBULANCE_EXTRA_SPEED,
  AMBULANCE_HALF_WIDTH,
  AMBULANCE_MIN_SPEED,
  AMBULANCE_SPAWN_BEHIND,
  AMBULANCE_SPAWN_LEAD,
  COUNTDOWN_SECONDS,
  DEFAULT_COURSE_SEED,
  DEFAULT_SPEED_LEVEL,
  DEFAULT_VEHICLE_ID,
  FINISH_COAST_DISTANCE,
  GHOST_HALF_WIDTH,
  GHOST_PUSH_RANGE,
  GO_BANNER_DURATION,
  INPUT_BUFFER_WINDOW,
  LANE_COLLISION_THRESHOLD,
  MAX_SPEED_LEVEL,
  MIN_SPEED_LEVEL,
  PITFALL_HALF_WIDTH,
  PIXELS_PER_METER,
  PUSH_ACTIVE_DURATION,
  PUSH_RECOVERY_DURATION,
  ROCK_HALF_WIDTH,
  STOP_SPEED_EPSILON,
  STOP_ZONE_LENGTH,
  VEHICLE_HIT_HALF_WIDTH,
  VEHICLE_SPECS,
} from './config';
import { generateCourse } from './course';
import type {
  CourseDefinition,
  GamePhase,
  HazardKind,
  HazardRuntime,
  HudSnapshot,
  InputCommand,
  LaneIndex,
  PlayerState,
  RaceEvent,
  SpeedLevel,
  VehicleId,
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
 * 5種類の障害物（落石・おばけ・落とし穴・一時停止・救急車）とコース脇標識を管理する純TypeScriptシミュレーション。
 */
export class RaceSimulation {
  phase: GamePhase = 'title';
  course: CourseDefinition;
  selectedVehicleId: VehicleId;
  countdownTimer = 0;
  goBannerTimer = 0;
  elapsedSec = 0;
  player!: PlayerState;
  hazardStates: HazardRuntime[] = [];
  bestTimeSec: number | null;
  isNewRecord = false;

  private readonly announcedSignIds = new Set<number>();
  private lastCountdownInt = COUNTDOWN_SECONDS;
  private seed: number;
  private pendingEvents: RaceEvent[] = [];

  constructor(
    bestTimeSec: number | null,
    initialVehicleId: VehicleId = DEFAULT_VEHICLE_ID,
    initialSeed = DEFAULT_COURSE_SEED
  ) {
    this.bestTimeSec = bestTimeSec;
    this.selectedVehicleId = initialVehicleId;
    this.seed = initialSeed >>> 0;
    this.course = generateCourse(this.seed);
    this.resetRaceState();
  }

  selectVehicle(vehicleId: VehicleId): void {
    if (this.phase !== 'title') return;
    if (this.selectedVehicleId === vehicleId) return;
    this.selectedVehicleId = vehicleId;
    this.player.vehicleId = vehicleId;
    this.player.speed = VEHICLE_SPECS[vehicleId].speedLevels[this.player.speedLevel];
  }

  private resetRaceState(): void {
    const spec = VEHICLE_SPECS[this.selectedVehicleId];
    this.player = {
      vehicleId: this.selectedVehicleId,
      lane: 1,
      visualLane: 1,
      distance: 0,
      speedLevel: DEFAULT_SPEED_LEVEL,
      speed: spec.speedLevels[DEFAULT_SPEED_LEVEL],
      action: 'run',
      actionTimer: 0,
      pushProgress: 0,
      bufferedPush: false,
      bufferTimer: 0,
      caughtLocked: false,
      clearedCount: 0,
      finished: false,
      finishTime: null,
      gameOverReason: null,
    };

    this.hazardStates = this.course.hazards.map((def) => ({
      def,
      cleared: false,
      ghostLane: 1,
      ghostFleeing: false,
      ghostFleeTimer: 0,
      rockDropProgress: 0,
      rockLanded: false,
      stopSatisfied: false,
      patrolActive: false,
      patrolDist: 0,
      patrolLane: 1,
      ambulanceActive: false,
      ambulanceDist: 0,
      ambulanceSpeed: AMBULANCE_MIN_SPEED,
    }));

    this.announcedSignIds.clear();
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
    if (this.player.finished || this.player.caughtLocked) return;

    // 速度段階はカウントダウン中にも事前調整できる（カウントダウン中は LV 1〜5）
    if (command === 'speedUp' || command === 'speedDown') {
      if (this.phase !== 'racing' && this.phase !== 'countdown') return;
      const delta = command === 'speedUp' ? 1 : -1;
      const minAllowed: SpeedLevel = this.phase === 'countdown' ? 1 : MIN_SPEED_LEVEL;
      const nextLevel = Math.max(minAllowed, clampSpeedLevel(this.player.speedLevel + delta)) as SpeedLevel;
      if (nextLevel !== this.player.speedLevel) {
        this.player.speedLevel = nextLevel;
        if (this.phase === 'countdown') {
          this.player.speed = VEHICLE_SPECS[this.player.vehicleId].speedLevels[nextLevel];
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
    if (this.phase === 'title' || this.phase === 'gameover') {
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
    this.updateHazards(dt);

    if (this.phase === 'racing' && this.player.finished) {
      this.finalizeFinish();
    }
  }

  private stepFinishCoast(dt: number): void {
    const spec = VEHICLE_SPECS[this.player.vehicleId];
    const maxCoast = this.course.lengthPixels + FINISH_COAST_DISTANCE;
    if (this.player.distance < maxCoast) {
      this.player.speed = approach(this.player.speed, 160, 460 * dt);
      this.player.distance = Math.min(maxCoast, this.player.distance + this.player.speed * dt);
    } else {
      this.player.speed = 0;
    }
    this.updatePlayerAction(dt);
    lerpVisualLane(this.player, dt, spec.laneLerpRate);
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
    const spec = VEHICLE_SPECS[p.vehicleId];

    const prevAction = p.action;
    this.updatePlayerAction(dt);
    if (!p.caughtLocked && prevAction !== 'run' && p.action === 'run' && p.bufferedPush) {
      this.startPush();
    } else if (p.bufferTimer > 0) {
      p.bufferTimer = Math.max(0, p.bufferTimer - dt);
      if (p.bufferTimer === 0) p.bufferedPush = false;
    }

    const targetSpeed = p.caughtLocked ? 140 : spec.speedLevels[p.speedLevel];
    const rate = targetSpeed < p.speed ? spec.brakeDecel : spec.accel;
    p.speed = approach(p.speed, targetSpeed, rate * dt);
    p.distance += p.speed * dt;
    lerpVisualLane(p, dt, spec.laneLerpRate);

    if (!p.caughtLocked && !p.finished && p.distance >= this.course.lengthPixels) {
      p.finished = true;
      p.finishTime = this.elapsedSec;
    }
  }

  private triggerGameOver(kind: HazardKind, reason: string): void {
    this.player.speed = 0;
    this.player.gameOverReason = reason;
    this.phase = 'gameover';
    this.pendingEvents.push({ type: 'gameOver', kind, reason });
  }

  private markHazardCleared(h: HazardRuntime, label: string): void {
    if (h.cleared) return;
    h.cleared = true;
    this.player.clearedCount += 1;
    this.pendingEvents.push({ type: 'hazardClear', kind: h.def.kind, label });
  }

  private updateHazards(dt: number): void {
    const p = this.player;

    // パトカー追跡中（操作不能）は追跡中の一時停止イベントのみ更新し、他障害物の干渉を防ぐ
    if (p.caughtLocked) {
      for (let i = 0; i < this.hazardStates.length; i += 1) {
        const h = this.hazardStates[i];
        if (h.def.kind === 'stop' && h.patrolActive) {
          this.updateStopLine(h, dt);
          break;
        }
      }
      return;
    }

    for (let i = 0; i < this.hazardStates.length; i += 1) {
      const h = this.hazardStates[i];
      const def = h.def;

      // 標識が視界に入ったタイミングで通知
      if (!this.announcedSignIds.has(def.id) && def.signDist - p.distance <= 880) {
        this.announcedSignIds.add(def.id);
        this.pendingEvents.push({ type: 'signApproach', kind: def.kind });
      }

      if (def.kind === 'rockfall') {
        this.updateRockfall(h, dt);
      } else if (def.kind === 'ghost') {
        this.updateGhost(h, dt);
      } else if (def.kind === 'pitfall') {
        this.updatePitfall(h);
      } else if (def.kind === 'stop') {
        this.updateStopLine(h, dt);
      } else if (def.kind === 'ambulance') {
        this.updateAmbulance(h, dt);
      }

      if (this.phase === 'gameover') return;
    }
  }

  private updateRockfall(h: HazardRuntime, dt: number): void {
    const p = this.player;
    const relDist = h.def.dist - p.distance;

    // 視界に入ったら空から落石が落ちてくる
    if (!h.rockLanded && relDist <= 960) {
      h.rockDropProgress = Math.min(1, h.rockDropProgress + dt * 2.4);
      if (h.rockDropProgress >= 1) {
        h.rockLanded = true;
      }
    }

    if (h.cleared) return;

    const lanes = h.def.rockLanes;
    if (lanes && Math.abs(relDist) <= ROCK_HALF_WIDTH + VEHICLE_HIT_HALF_WIDTH) {
      for (const lane of lanes) {
        if (Math.abs(p.visualLane - lane) <= LANE_COLLISION_THRESHOLD) {
          h.rockDropProgress = 1;
          h.rockLanded = true;
          this.triggerGameOver('rockfall', '落石にぶつかった！');
          return;
        }
      }
    }

    if (p.distance > h.def.dist + ROCK_HALF_WIDTH + 80) {
      this.markHazardCleared(h, 'CLEAR!');
    }
  }

  private updateGhost(h: HazardRuntime, dt: number): void {
    const p = this.player;

    if (h.ghostFleeing) {
      h.ghostFleeTimer += dt;
      return;
    }

    // プレイヤーの走行車線に常に追従（車線変更では回避不可）
    h.ghostLane = p.visualLane;

    if (h.cleared) return;

    const relDist = h.def.dist - p.distance;

    // PUSH ボタンでおばけを撃退！
    if (p.action === 'push' && relDist >= -(GHOST_HALF_WIDTH + VEHICLE_HIT_HALF_WIDTH) && relDist <= GHOST_PUSH_RANGE) {
      h.ghostFleeing = true;
      h.ghostFleeTimer = 0;
      this.markHazardCleared(h, 'PUSH! 退散！');
      return;
    }

    if (Math.abs(relDist) <= GHOST_HALF_WIDTH + VEHICLE_HIT_HALF_WIDTH) {
      this.triggerGameOver('ghost', 'おばけに捕まった！');
    }
  }

  private updatePitfall(h: HazardRuntime): void {
    if (h.cleared) return;
    const p = this.player;
    const pitfalls = h.def.pitfalls;
    if (!pitfalls || pitfalls.length === 0) return;

    for (let i = 0; i < pitfalls.length; i += 1) {
      const pit = pitfalls[i];
      if (
        Math.abs(pit.dist - p.distance) <= PITFALL_HALF_WIDTH + VEHICLE_HIT_HALF_WIDTH - 4 &&
        Math.abs(p.visualLane - pit.lane) <= LANE_COLLISION_THRESHOLD
      ) {
        this.triggerGameOver('pitfall', '落とし穴に落ちた！');
        return;
      }
    }

    const lastPit = pitfalls[pitfalls.length - 1];
    if (p.distance > lastPit.dist + PITFALL_HALF_WIDTH + 80) {
      this.markHazardCleared(h, 'CLEAR!');
    }
  }

  private updateStopLine(h: HazardRuntime, dt: number): void {
    const p = this.player;
    const stopDist = h.def.dist;

    // 違反後のパトカー追跡演出
    if (h.patrolActive) {
      h.patrolLane += (p.visualLane - h.patrolLane) * Math.min(1, 14 * dt);
      const chaseSpeed = Math.max(p.speed + 560, 820);
      h.patrolDist += chaseSpeed * dt;
      if (h.patrolDist >= p.distance - 64) {
        h.patrolDist = p.distance - 64;
        this.triggerGameOver('stop', '一時停止違反！パトカーに捕まった！');
      }
      return;
    }

    if (h.cleared) return;

    // 停止線の手前ゾーン内で速度 0 にしたらクリア
    const stopBound = stopDist + 14;
    const inStopZone = p.distance >= stopDist - STOP_ZONE_LENGTH && p.distance <= stopBound;
    if (!h.stopSatisfied && inStopZone && p.speed <= STOP_SPEED_EPSILON) {
      h.stopSatisfied = true;
      this.markHazardCleared(h, 'STOP OK!');
      return;
    }

    // 停止せずに線を越えたらパトカーが出動（境界ギャップなし）
    if (!h.stopSatisfied && p.distance > stopBound) {
      h.patrolActive = true;
      h.patrolDist = p.distance - 420;
      h.patrolLane = p.visualLane;
      p.caughtLocked = true;
      this.pendingEvents.push({ type: 'patrolChase' });
    }
  }

  private updateAmbulance(h: HazardRuntime, dt: number): void {
    const p = this.player;
    const lane = h.def.ambulanceLane ?? 1;

    if (!h.cleared && !h.ambulanceActive && p.distance >= h.def.dist - AMBULANCE_SPAWN_LEAD) {
      h.ambulanceActive = true;
      h.ambulanceDist = p.distance - AMBULANCE_SPAWN_BEHIND;
      h.ambulanceSpeed = Math.max(p.speed + AMBULANCE_EXTRA_SPEED, AMBULANCE_MIN_SPEED);
      this.pendingEvents.push({ type: 'ambulanceIncoming', lane });
    }

    if (!h.ambulanceActive) return;

    // プレイヤーが後から加速しても確実に後方から追い抜く速度を保つ
    const minChase = Math.max(AMBULANCE_MIN_SPEED, p.speed + AMBULANCE_EXTRA_SPEED);
    if (h.ambulanceSpeed < minChase) {
      h.ambulanceSpeed = minChase;
    }
    h.ambulanceDist += h.ambulanceSpeed * dt;

    if (
      !h.cleared &&
      Math.abs(h.ambulanceDist - p.distance) <= AMBULANCE_HALF_WIDTH + VEHICLE_HIT_HALF_WIDTH &&
      Math.abs(p.visualLane - lane) <= LANE_COLLISION_THRESHOLD
    ) {
      this.triggerGameOver('ambulance', '救急車にぶつかった！');
      return;
    }

    // 自機を追い抜いたらクリア扱いとし、画面右外へ抜け切るまで走行させてから非アクティブ化
    if (!h.cleared && h.ambulanceDist > p.distance + 260) {
      this.markHazardCleared(h, 'SAFE!');
    }
    if (h.ambulanceDist > p.distance + 1200) {
      h.ambulanceActive = false;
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

  private getActiveWarningKind(): HazardKind | null {
    if (this.phase !== 'racing') return null;
    const dist = this.player.distance;
    for (let i = 0; i < this.hazardStates.length; i += 1) {
      const h = this.hazardStates[i];
      if (h.patrolActive) return 'stop';
      if (h.cleared) continue;
      if (h.def.kind === 'ambulance' && h.ambulanceActive) return 'ambulance';

      let endDist = h.def.dist + 300;
      if (h.def.kind === 'pitfall' && h.def.pitfalls && h.def.pitfalls.length > 0) {
        endDist = h.def.pitfalls[h.def.pitfalls.length - 1].dist + 160;
      } else if (h.def.kind === 'ambulance') {
        endDist = h.def.dist + 400;
      }

      if (dist >= h.def.signDist - 780 && dist <= endDist) {
        return h.def.kind;
      }
    }
    return null;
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
      vehicleId: this.player.vehicleId,
      countdownValue: Math.max(0, Math.ceil(this.countdownTimer)),
      showGoBanner: this.phase === 'racing' && this.goBannerTimer > 0,
      elapsedSec: this.player.finishTime ?? this.elapsedSec,
      speedLevel: this.player.speedLevel,
      distanceMeters,
      courseMeters: this.course.lengthMeters,
      playerRatio: clamp01(this.player.distance / courseLen),
      clearedCount: this.player.clearedCount,
      totalHazards: this.course.hazards.length,
      activeWarningKind: this.getActiveWarningKind(),
      gameOverReason: this.player.gameOverReason,
      bestTimeSec: this.bestTimeSec,
      isNewRecord: this.isNewRecord,
    };
  }
}
