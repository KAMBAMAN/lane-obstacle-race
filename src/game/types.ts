export type GamePhase = 'title' | 'countdown' | 'racing' | 'gameover' | 'finish';

export type LaneIndex = 0 | 1 | 2;

/** 0 = 一時停止用の完全停止(0)、1〜5 = 5段階の走行速度 */
export type SpeedLevel = 0 | 1 | 2 | 3 | 4 | 5;

export type VehicleId = 'sedan' | 'keitruck' | 'drilltank';

export type HazardKind = 'rockfall' | 'ghost' | 'pitfall' | 'stop' | 'ambulance';

export type PlayerAction = 'run' | 'push' | 'recover';

export type InputCommand = 'laneUp' | 'laneDown' | 'speedUp' | 'speedDown' | 'push';

export interface VehicleSpec {
  readonly id: VehicleId;
  readonly name: string;
  readonly badge: string;
  readonly summary: string;
  readonly speedLevels: Readonly<Record<SpeedLevel, number>>;
  readonly accel: number;
  readonly brakeDecel: number;
  readonly laneLerpRate: number;
}

export interface PitfallSpot {
  readonly dist: number;
  readonly lane: LaneIndex;
}

/**
 * 不変の障害物イベント定義（ゴールまでに5個生成）。
 */
export interface HazardDefinition {
  readonly id: number;
  readonly kind: HazardKind;
  /** コース脇の標識の設置距離 */
  readonly signDist: number;
  /** 障害物の発生基準距離 */
  readonly dist: number;
  /** 落石: 塞がる2レーン */
  readonly rockLanes?: readonly [LaneIndex, LaneIndex];
  /** 落とし穴: 連続5箇所の座標・レーン */
  readonly pitfalls?: readonly PitfallSpot[];
  /** 救急車: 後方から進入するレーン */
  readonly ambulanceLane?: LaneIndex;
}

export interface CourseDefinition {
  readonly id: string;
  readonly seed: number;
  readonly lengthMeters: number;
  readonly lengthPixels: number;
  readonly hazards: readonly HazardDefinition[];
}

export interface HazardRuntime {
  readonly def: HazardDefinition;
  cleared: boolean;
  /** おばけ: 現在位置・追従レーン・撃退演出 */
  ghostLane: number;
  ghostFleeing: boolean;
  ghostFleeTimer: number;
  /** 落石: 落下進捗 0(上空)〜1(着地) */
  rockDropProgress: number;
  rockLanded: boolean;
  /** 一時停止: 停止完了フラグ & 違反時のパトカー追跡 */
  stopSatisfied: boolean;
  patrolActive: boolean;
  patrolDist: number;
  patrolLane: number;
  /** 救急車: 出現フラグ・現在位置・速度 */
  ambulanceActive: boolean;
  ambulanceDist: number;
  ambulanceSpeed: number;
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
  bufferedPush: boolean;
  bufferTimer: number;
  /** パトカーに追われている間は操作不可 */
  caughtLocked: boolean;
  clearedCount: number;
  finished: boolean;
  finishTime: number | null;
  gameOverReason: string | null;
}

export type RaceEvent =
  | { type: 'countdownTick'; value: number }
  | { type: 'raceStart' }
  | { type: 'laneChange'; lane: LaneIndex }
  | { type: 'speedChange'; level: SpeedLevel; direction: 'up' | 'down' }
  | { type: 'push' }
  | { type: 'signApproach'; kind: HazardKind }
  | { type: 'hazardClear'; kind: HazardKind; label: string }
  | { type: 'patrolChase' }
  | { type: 'ambulanceIncoming'; lane: LaneIndex }
  | { type: 'gameOver'; kind: HazardKind; reason: string }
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
  clearedCount: number;
  totalHazards: number;
  activeWarningKind: HazardKind | null;
  gameOverReason: string | null;
  bestTimeSec: number | null;
  isNewRecord: boolean;
}
