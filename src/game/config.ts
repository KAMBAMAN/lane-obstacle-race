import type { SpeedLevel, VehicleId, VehicleSpec } from './types';

export const GAME_WIDTH = 1280;
export const GAME_HEIGHT = 720;

export const LANE_COUNT = 3;
export const PLAYER_SCREEN_X = 290;

/** 単一の基準から3レーン座標を導出して隙間・重なりを防ぐ */
export const TRACK_TOP_Y = 268;
export const LANE_HEIGHT = 120;
export const TRACK_BOTTOM_Y = TRACK_TOP_Y + LANE_HEIGHT * LANE_COUNT; // 628
export const LANE_CENTERS_Y: readonly [number, number, number] = [
  TRACK_TOP_Y + LANE_HEIGHT * 0.5,
  TRACK_TOP_Y + LANE_HEIGHT * 1.5,
  TRACK_TOP_Y + LANE_HEIGHT * 2.5,
];

/** ワールド距離 1m あたりのピクセル数 */
export const PIXELS_PER_METER = 32;
export const COURSE_METERS = 1500;
export const COURSE_LENGTH = COURSE_METERS * PIXELS_PER_METER;
export const DEFAULT_COURSE_ID = 'solo_1500m_v2';
export const DEFAULT_COURSE_SEED = 20261230;

/** 固定タイムステップ (60Hz) */
export const FIXED_DT = 1 / 60;
export const MAX_FRAME_DELTA = 0.05;

/** 5段階速度の共通範囲 */
export const MIN_SPEED_LEVEL: SpeedLevel = 1;
export const MAX_SPEED_LEVEL: SpeedLevel = 5;
export const DEFAULT_SPEED_LEVEL: SpeedLevel = 3;
export const DEFAULT_VEHICLE_ID: VehicleId = 'sedan';

/**
 * 選択可能な3機体のスペック定義。
 * - sedan: スタンダード（低速安定、高速は操作技術が問われる）
 * - keitruck: 安定重視（最低速と最高速の差が小さく、最高速でも安定回避できるが他機より遅い）
 * - drilltank: ピーキー（最低速はほぼ停止、最高速はほぼ捌けない規格外スピード）
 */
export const VEHICLE_ORDER: readonly VehicleId[] = ['sedan', 'keitruck', 'drilltank'];

export const VEHICLE_SPECS: Readonly<Record<VehicleId, VehicleSpec>> = {
  sedan: {
    id: 'sedan',
    name: 'レッドセダン',
    badge: 'スタンダード',
    summary: '低速は安定、高速は腕前が試されるバランス型（速度 280〜900）',
    speedLevels: {
      1: 280,
      2: 410,
      3: 540,
      4: 710,
      5: 900,
    },
    accel: 560,
    laneLerpRate: 18,
  },
  keitruck: {
    id: 'keitruck',
    name: 'ホワイト軽トラ',
    badge: '安定重視',
    summary: '速度差が小さく最高速でも安定して避けられる堅実型（速度 420〜640）',
    speedLevels: {
      1: 420,
      2: 475,
      3: 530,
      4: 585,
      5: 640,
    },
    accel: 680,
    laneLerpRate: 20,
  },
  drilltank: {
    id: 'drilltank',
    name: 'ドリル戦車',
    badge: 'ピーキー',
    summary: '最低速はほぼ停止、最高速は規格外の超ピーキー型（速度 45〜1280）',
    speedLevels: {
      1: 45,
      2: 260,
      3: 560,
      4: 920,
      5: 1280,
    },
    accel: 640,
    laneLerpRate: 16.5,
  },
};

export function isVehicleId(value: string): value is VehicleId {
  return value === 'sedan' || value === 'keitruck' || value === 'drilltank';
}

export const BOOST_SPEED_BONUS = 180;
export const PLAYER_STUN_SPEED = 220;

/** PUSH アクションのタイミング・当たり判定 */
export const PUSH_ACTIVE_DURATION = 0.28;
export const PUSH_RECOVERY_DURATION = 0.14;
export const PUSH_REACH = 56;
export const INPUT_BUFFER_WINDOW = 0.14;

export const STUN_DURATION = 0.55;
export const INVULN_DURATION = 0.85;
export const BOOST_DURATION = 1.15;

export const COUNTDOWN_SECONDS = 3;
export const GO_BANNER_DURATION = 0.55;
export const FINISH_COAST_DISTANCE = 900;
export const RETRY_SHORTCUT_GUARD_SEC = 0.55;

/** 当たり判定の許容幅 */
export const VEHICLE_HIT_HALF_WIDTH = 22;
export const LANE_COLLISION_THRESHOLD = 0.42;

/** ストレージ検証用の妥当タイム範囲（最速機体LV5+常時ブーストを基準） */
export const FASTEST_VEHICLE_TOP_SPEED = Math.max(
  ...VEHICLE_ORDER.map((id) => VEHICLE_SPECS[id].speedLevels[MAX_SPEED_LEVEL])
);
const MAX_POSSIBLE_SPEED = FASTEST_VEHICLE_TOP_SPEED + BOOST_SPEED_BONUS;
export const MIN_VALID_TIME_SEC = (COURSE_LENGTH / MAX_POSSIBLE_SPEED) * 0.88;
export const MAX_VALID_TIME_SEC = 3600;

/** 描画テーマ定数（simulation層からは参照しない） */
export const THEME_COLORS = {
  skyTop: 0x0b1933,
  skyBottom: 0x1e3a5f,
  mountainFar: 0x162b49,
  mountainNear: 0x1d3b5e,
  grass: 0x166534,
  trackBase: 0x334155,
  trackStripe: 0x2b3648,
  laneDivider: 0xf1f5f9,
  pushWave: 0x38bdf8,
  barrier: 0xf97316,
  wall: 0xef4444,
  boost: 0x84cc16,
  sedanBody: 0xdc2626,
  sedanDark: 0x991b1b,
  sedanGlass: 0x93c5fd,
  keiBody: 0xf8fafc,
  keiShade: 0xcbd5e1,
  keiGlass: 0x7dd3fc,
  keiCargo: 0xd97706,
  tankBody: 0x4d7c0f,
  tankDark: 0x365314,
  tankTrack: 0x1e293b,
  tankDrill: 0xe2e8f0,
  tankDrillStripe: 0xfacc15,
} as const;
