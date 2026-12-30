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
export const DEFAULT_COURSE_ID = 'standard_1500m';
export const DEFAULT_COURSE_SEED = 20261227;

/** 固定タイムステップ (60Hz) */
export const FIXED_DT = 1 / 60;
export const MAX_FRAME_DELTA = 0.05;

/** 速度・アクション調整パラメータ */
export const PLAYER_BASE_SPEED = 540; // px/sec (約 16.9 m/s)
export const PLAYER_BOOST_SPEED = 780;
export const PLAYER_STUN_SPEED = 240;
export const PLAYER_ACCEL = 420;

export const JUMP_DURATION = 0.56;
export const JUMP_PEAK_HEIGHT = 96;
export const SLIDE_DURATION = 0.52;
export const INPUT_BUFFER_WINDOW = 0.14;

export const STUN_DURATION = 0.55;
export const INVULN_DURATION = 0.85;
export const BOOST_DURATION = 1.15;

export const LANE_LERP_RATE = 18;
export const RIVAL_LANE_COOLDOWN = 0.36;
export const COUNTDOWN_SECONDS = 3;
export const GO_BANNER_DURATION = 0.55;
export const FINISH_COAST_DISTANCE = 900;
export const RETRY_SHORTCUT_GUARD_SEC = 0.55;

/** 当たり判定の許容幅 */
export const RUNNER_HIT_HALF_WIDTH = 20;
export const JUMP_CLEAR_HEIGHT = 30;
export const BOOST_GROUND_MAX_HEIGHT = 18;
export const LANE_COLLISION_THRESHOLD = 0.42;

/** ストレージ検証用の妥当タイム範囲 */
export const MIN_VALID_TIME_SEC = (COURSE_LENGTH / PLAYER_BOOST_SPEED) * 0.9;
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
  hurdle: 0xf97316,
  overhead: 0x06b6d4,
  wall: 0xef4444,
  boost: 0x84cc16,
} as const;

export const RIVAL_SKINS = {
  rival_red: { body: 0xf43f5e, accent: 0xffe4e6 },
  rival_purple: { body: 0xa855f7, accent: 0xf3e8ff },
} as const;
