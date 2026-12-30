export type GamePhase = 'title' | 'countdown' | 'racing' | 'finish';

export type LaneIndex = 0 | 1 | 2;

export type ObstacleKind = 'hurdle' | 'overhead' | 'wall' | 'boost';

export type PlayerAction = 'run' | 'jump' | 'slide';

export type InputCommand = 'laneUp' | 'laneDown' | 'jump' | 'slide';

export type RivalSkinId = 'rival_red' | 'rival_purple';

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
  readonly rivals: readonly RivalDefinition[];
}

export interface RivalDefinition {
  readonly id: number;
  readonly name: string;
  readonly skinId: RivalSkinId;
  readonly initialLane: LaneIndex;
  readonly baseSpeedFactor: number;
  readonly reactionDist: number;
}

export interface RunnerState {
  lane: LaneIndex;
  /** 表示用の補間レーン位置 (0.0 〜 2.0) */
  visualLane: number;
  distance: number;
  speed: number;
  action: PlayerAction;
  actionTimer: number;
  jumpHeight: number;
  stunTimer: number;
  boostTimer: number;
  finished: boolean;
  finishTime: number | null;
}

export interface PlayerState extends RunnerState {
  invulnTimer: number;
  bufferedAction: 'jump' | 'slide' | null;
  bufferTimer: number;
  combo: number;
  maxCombo: number;
  hits: number;
}

export interface RivalState extends RunnerState {
  readonly id: number;
  readonly name: string;
  readonly skinId: RivalSkinId;
  readonly baseSpeedFactor: number;
  readonly reactionDist: number;
  laneCooldown: number;
}

export type RaceEvent =
  | { type: 'countdownTick'; value: number }
  | { type: 'raceStart' }
  | { type: 'laneChange'; lane: LaneIndex }
  | { type: 'jump' }
  | { type: 'slide' }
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
  | { type: 'finish'; rank: number; timeSec: number; isNewRecord: boolean; bestTimeSec: number };

export interface HudSnapshot {
  phase: GamePhase;
  countdownValue: number;
  showGoBanner: boolean;
  elapsedSec: number;
  rank: number;
  distanceMeters: number;
  courseMeters: number;
  playerRatio: number;
  rivalRatios: readonly number[];
  rivalSkins: readonly RivalSkinId[];
  combo: number;
  maxCombo: number;
  hits: number;
  speed: number;
  boosted: boolean;
  bestTimeSec: number | null;
  isNewRecord: boolean;
}
