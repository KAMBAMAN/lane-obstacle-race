import {
  COURSE_LENGTH,
  COURSE_METERS,
  DEFAULT_COURSE_ID,
  DEFAULT_COURSE_SEED,
  PIXELS_PER_METER,
} from './config';
import type { CourseDefinition, LaneIndex, ObstacleDefinition, ObstacleKind, RivalDefinition } from './types';

/** Numerical Recipes LCG パラメータ（決定論的コース生成用） */
const LCG_MULTIPLIER = 1664525;
const LCG_INCREMENT = 1013904223;

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, LCG_MULTIPLIER) + LCG_INCREMENT) >>> 0;
    return state / 0x100000000;
  };
}

function getObstacleWidth(kind: ObstacleKind): number {
  switch (kind) {
    case 'hurdle':
      return 34;
    case 'overhead':
      return 64;
    case 'wall':
      return 48;
    case 'boost':
      return 120;
  }
}

export const DEFAULT_RIVALS: readonly RivalDefinition[] = [
  {
    id: 0,
    name: 'RED',
    skinId: 'rival_red',
    initialLane: 0,
    baseSpeedFactor: 0.96,
    reactionDist: 175,
  },
  {
    id: 1,
    name: 'PURPLE',
    skinId: 'rival_purple',
    initialLane: 2,
    baseSpeedFactor: 0.91,
    reactionDist: 155,
  },
];

/**
 * 決定論的でフェアな3レーンコース定義を生成する。
 * 各ウェーブで必ず1レーン以上は障害物のない通行可能レーンを保証する。
 */
export function generateCourse(
  seed = DEFAULT_COURSE_SEED,
  courseId = DEFAULT_COURSE_ID
): CourseDefinition {
  const rng = createRng(seed);
  const obstacles: ObstacleDefinition[] = [];
  let nextId = 1;

  const startOffset = 28 * PIXELS_PER_METER;
  const endPadding = 24 * PIXELS_PER_METER;
  let dist = startOffset;

  while (dist < COURSE_LENGTH - endPadding) {
    const progress = dist / COURSE_LENGTH;
    // 終盤でもブースト時のジャンプ/スライド1回分以上の間隔を確保
    const minSpacing = (18 - progress * 3.5) * PIXELS_PER_METER;
    const maxSpacing = (25 - progress * 5.0) * PIXELS_PER_METER;

    const laneOrder: LaneIndex[] = [0, 1, 2];
    for (let i = laneOrder.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = laneOrder[i];
      laneOrder[i] = laneOrder[j];
      laneOrder[j] = tmp;
    }

    const roll = rng();
    const obstacleCount = progress < 0.2 ? (roll < 0.65 ? 1 : 2) : roll < 0.35 ? 1 : 2;
    let placedWallCount = 0;

    for (let i = 0; i < obstacleCount; i += 1) {
      const lane = laneOrder[i];
      const kindRoll = rng();
      let kind: ObstacleKind;

      if (kindRoll < 0.34) {
        kind = 'hurdle';
      } else if (kindRoll < 0.66) {
        kind = 'overhead';
      } else if (kindRoll < 0.92 && placedWallCount < 2) {
        kind = 'wall';
        placedWallCount += 1;
      } else {
        kind = 'hurdle';
      }

      obstacles.push({
        id: nextId++,
        kind,
        lane,
        dist,
        width: getObstacleWidth(kind),
      });
    }

    const freeLane = laneOrder[obstacleCount];
    if (freeLane !== undefined && rng() < 0.38) {
      obstacles.push({
        id: nextId++,
        kind: 'boost',
        lane: freeLane,
        dist: dist + PIXELS_PER_METER * (rng() < 0.5 ? 0 : 4.5),
        width: getObstacleWidth('boost'),
      });
    }

    dist += minSpacing + rng() * (maxSpacing - minSpacing);
  }

  obstacles.sort((a, b) => a.dist - b.dist);

  return {
    id: courseId,
    seed,
    lengthMeters: COURSE_METERS,
    lengthPixels: COURSE_LENGTH,
    obstacles,
    rivals: DEFAULT_RIVALS,
  };
}
