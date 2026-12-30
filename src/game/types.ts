export type GamePhase = 'title' | 'countdown' | 'racing' | 'finish';

export type LaneIndex = 0 | 1 | 2;

export type SpeedLevel = 1 | 2 | 3 | 4 | 5;

export type VehicleId = 'sedan' | 'keitruck' | 'drilltank';

export type ObstacleKind = 'barrier' | 'wall' | 'boost';

export type PlayerAction = 'run' | 'push' | 'recover';

export type InputCommand = 'laneUp' | 'laneDown' | 'speedUp' | 'speedDown' | 'push';

export interface VehicleSpec {
  readonly id: VehicleId;
  readonly name: string;
  readonly badge: string;
  readonly summary: string;
  readonly speedLevels: Readonly<Record<SpeedLevel, number>>;
  readonly accel: number;
  readonly laneLerpRate: number;
}

/**
 * 不変の障害物定義データ（JSONシリアライズ可能）。
 */
export interface ObstacleDefinition {
  readonly id: number;
  readonly kind: ObstacleKind;
  readonly lane: LaneIndex;
  /** コース開始地点からの距離 (px相当のワールド単位) */
  readonly dist: number;
  /** 衝突幅 (距離単位) */
  readonly width: number;
}

/**
 * コース全体の定義データ（外部JSON化・リプレイ紐付けに対応）。
 */
export interface CourseDefinition {
  readonly id: string;
  readonly seed: number;
  readonly lengthMeters: number;
  readonly lengthPixels: number;
  readonly obstacles: readonly ObstacleDefinition[];
}

export interface PlayerState {
  vehicleId: VehicleId;
  lane: LaneIndex;
  /** 表示用の補間レーン位置 (0.0 〜 2.0) */
  visualLane: number;
  distance: number;
  speedLevel: SpeedLevel;
  speed: number;
  action: PlayerAction;
  actionTimer: number;
  /** 0〜1 の PUSH 演出進行度 */
  pushProgress: number;
  stunTimer: number;
  invulnTimer: number;
  boostTimer: number;
  bufferedPush: boolean;
  bufferTimer: number;
  combo: number;
  maxCombo: number;
  hits: number;
  finished: boolean;
  finishTime: number | null;
}

export type RaceEvent =
  | { type: 'countdownTick'; value: number }
  | { type: 'raceStart' }
  | { type: 'laneChange'; lane: LaneIndex }
  | { type: 'speedChange'; level: SpeedLevel; direction: 'up' | 'down' }
  | { type: 'push' }
  | { type: 'obstacleHit'; obstacleId: number; kind: ObstacleKind; lane: LaneIndex; dist: number }
  | {
      type: 'obstacleClear';
      obstacleId: number;
      kind: ObstacleKind;
      lane: LaneIndex;
      dist: number;
      combo: number;
    }
  | { type: 'boost'; obstacleId: number; lane: LaneIndex; dist: number }
  | { type: 'finish'; timeSec: number; isNewRecord: boolean; bestTimeSec: number };

export interface HudSnapshot {
  phase: GamePhase;
  vehicleId: VehicleId;
  countdownValue: number;
  showGoBanner: boolean;
  elapsedSec: number;
  speedLevel: SpeedLevel;
  distanceMeters: number;
  courseMeters: number;
  playerRatio: number;
  combo: number;
  maxCombo: number;
  hits: number;
  boosted: boolean;
  bestTimeSec: number | null;
  isNewRecord: boolean;
}
