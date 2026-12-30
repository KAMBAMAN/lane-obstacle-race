import type { SpeedLevel } from './types';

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

/** 5段階速度テーブル (px/sec) */
export const MIN_SPEED_LEVEL: SpeedLevel = 1;
export const MAX_SPEED_LEVEL: SpeedLevel = 5;
export const DEFAULT_SPEED_LEVEL: SpeedLevel = 3;
export const SPEED_LEVEL_VALUES: Readonly<Record<SpeedLevel, number>> = {
  1: 340,
  2: 440,
  3: 540,
  4: 650,
  5: 770,
};

export const BOOST_SPEED_BONUS = 180;
export const PLAYER_STUN_SPEED = 220;
export const PLAYER_ACCEL = 540;

/** PUSH アクションのタイミング・当たり判定 */
export const PUSH_ACTIVE_DURATION = 0.28;
export const PUSH_RECOVERY_DURATION = 0.14;
export const PUSH_REACH = 56;
export const INPUT_BUFFER_WINDOW = 0.14;

export const STUN_DURATION = 0.55;
export const INVULN_DURATION = 0.85;
export const BOOST_DURATION = 1.15;

export const LANE_LERP_RATE = 18;
export const COUNTDOWN_SECONDS = 3;
export const GO_BANNER_DURATION = 0.55;
export const FINISH_COAST_DISTANCE = 900;
export const RETRY_SHORTCUT_GUARD_SEC = 0.55;

/** 当たり判定の許容幅 */
export const RUNNER_HIT_HALF_WIDTH = 20;
export const LANE_COLLISION_THRESHOLD = 0.42;

/** ストレージ検証用の妥当タイム範囲 */
const MAX_POSSIBLE_SPEED = SPEED_LEVEL_VALUES[MAX_SPEED_LEVEL] + BOOST_SPEED_BONUS;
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
  playerBody: 0x22c55e,
  playerAccent: 0xfef08a,
  pushWave: 0x38bdf8,
  barrier: 0xf97316,
  wall: 0xef4444,
  boost: 0x84cc16,
} as const;
