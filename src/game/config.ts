import type { HazardKind, SpeedLevel, VehicleId, VehicleSpec } from './types';

export const GAME_WIDTH = 1280;
export const GAME_HEIGHT = 720;

export const LANE_COUNT = 3;
export const PLAYER_SCREEN_X = 310;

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
export const COURSE_METERS = 1200;
export const COURSE_LENGTH = COURSE_METERS * PIXELS_PER_METER;
export const HAZARD_COUNT = 5;
export const SIGN_LEAD_DIST = 68 * PIXELS_PER_METER; // 約 2176px 手前に標識
export const DEFAULT_COURSE_ID = 'solo_hazard5_v3';
export const DEFAULT_COURSE_SEED = 20261230;

/** 固定タイムステップ (60Hz) */
export const FIXED_DT = 1 / 60;
export const MAX_FRAME_DELTA = 0.05;

/** 0(停止) + 1〜5段階の速度設定 */
export const MIN_SPEED_LEVEL: SpeedLevel = 0;
export const MAX_SPEED_LEVEL: SpeedLevel = 5;
export const DEFAULT_SPEED_LEVEL: SpeedLevel = 3;
export const DEFAULT_VEHICLE_ID: VehicleId = 'sedan';

export const VEHICLE_ORDER: readonly VehicleId[] = ['sedan', 'keitruck', 'drilltank'];

export const VEHICLE_SPECS: Readonly<Record<VehicleId, VehicleSpec>> = {
  sedan: {
    id: 'sedan',
    name: 'レッドセダン',
    badge: 'スタンダード',
    summary: '低速は安定、高速は腕前が試されるバランス型（速度 280〜900）',
    speedLevels: {
      0: 0,
      1: 280,
      2: 410,
      3: 540,
      4: 710,
      5: 900,
    },
    accel: 560,
    brakeDecel: 1120,
    laneLerpRate: 18,
  },
  keitruck: {
    id: 'keitruck',
    name: 'ホワイト軽トラ',
    badge: '安定重視',
    summary: '速度差が小さく最高速でも安定して避けられる堅実型（速度 420〜640）',
    speedLevels: {
      0: 0,
      1: 420,
      2: 475,
      3: 530,
      4: 585,
      5: 640,
    },
    accel: 680,
    brakeDecel: 1200,
    laneLerpRate: 20,
  },
  drilltank: {
    id: 'drilltank',
    name: 'ドリル戦車',
    badge: 'ピーキー',
    summary: '最低速はほぼ停止、最高速は規格外の超ピーキー型（速度 45〜1280）',
    speedLevels: {
      0: 0,
      1: 45,
      2: 260,
      3: 560,
      4: 920,
      5: 1280,
    },
    accel: 640,
    brakeDecel: 1180,
    laneLerpRate: 16.5,
  },
};

export function isVehicleId(value: string): value is VehicleId {
  return value === 'sedan' || value === 'keitruck' || value === 'drilltank';
}

export const HAZARD_HINTS: Readonly<Record<HazardKind, string>> = {
  rockfall: '落石注意！空いた車線へ回避',
  ghost: 'おばけ出現！PUSHで追い払え',
  pitfall: '連続落とし穴！車線を切り替えろ',
  stop: '一時停止！線の手前で速度0にしろ',
  ambulance: '後方から救急車！車線を空けろ',
};

/** PUSH アクション */
export const PUSH_ACTIVE_DURATION = 0.28;
export const PUSH_RECOVERY_DURATION = 0.14;
export const INPUT_BUFFER_WINDOW = 0.14;

/** 各種障害物の当たり判定・演出パラメータ */
export const VEHICLE_HIT_HALF_WIDTH = 24;
export const LANE_COLLISION_THRESHOLD = 0.42;

export const ROCK_HALF_WIDTH = 26;
export const GHOST_HALF_WIDTH = 22;
export const GHOST_PUSH_RANGE = 420;
export const PITFALL_COUNT = 5;
export const PITFALL_SPACING = 300;
export const PITFALL_HALF_WIDTH = 24;

export const STOP_ZONE_LENGTH = 360;
export const STOP_SPEED_EPSILON = 4;

export const AMBULANCE_HALF_WIDTH = 44;
export const AMBULANCE_SPAWN_LEAD = 220;
export const AMBULANCE_SPAWN_BEHIND = 540;
export const AMBULANCE_MIN_SPEED = 1080;
export const AMBULANCE_EXTRA_SPEED = 600;

export const COUNTDOWN_SECONDS = 3;
export const GO_BANNER_DURATION = 0.55;
export const FINISH_COAST_DISTANCE = 900;
export const RETRY_SHORTCUT_GUARD_SEC = 0.55;

/** ストレージ検証用の妥当タイム範囲 */
export const FASTEST_VEHICLE_TOP_SPEED = Math.max(
  ...VEHICLE_ORDER.map((id) => VEHICLE_SPECS[id].speedLevels[MAX_SPEED_LEVEL])
);
export const MIN_VALID_TIME_SEC = (COURSE_LENGTH / FASTEST_VEHICLE_TOP_SPEED) * 0.85;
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
  signYellow: 0xfacc15,
  signRed: 0xef4444,
  signPurple: 0xa855f7,
  rockFill: 0x78716c,
  rockDark: 0x44403c,
  ghostFill: 0xf8fafc,
  ghostGlow: 0xc084fc,
  pitfallDark: 0x020617,
  pitfallRim: 0x64748b,
  ambulanceWhite: 0xf8fafc,
  ambulanceRed: 0xef4444,
  patrolBlack: 0x0f172a,
  patrolWhite: 0xf8fafc,
} as const;
