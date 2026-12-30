import {
  COURSE_LENGTH,
  COURSE_METERS,
  DEFAULT_COURSE_ID,
  DEFAULT_COURSE_SEED,
  PIXELS_PER_METER,
} from './config';
import type { CourseDefinition, LaneIndex, ObstacleDefinition, ObstacleKind } from './types';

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
    case 'barrier':
      return 44;
    case 'wall':
      return 48;
    case 'boost':
      return 120;
  }
}

/**
 * 決定論的でフェアな3レーンコース定義を生成する。
 * 各ウェーブで必ず1レーン以上は障害物のない通行可能レーンを保証し、壁は1ウェーブ最大1枚に抑える。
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
    // 進行に応じて少しずつ間隔を詰める（最高速でも対応できる下限を維持）
    const minSpacing = (18.5 - progress * 4.0) * PIXELS_PER_METER;
    const maxSpacing = (25.5 - progress * 5.0) * PIXELS_PER_METER;

    const laneOrder: LaneIndex[] = [0, 1, 2];
    for (let i = laneOrder.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = laneOrder[i];
      laneOrder[i] = laneOrder[j];
      laneOrder[j] = tmp;
    }

    const roll = rng();
    const obstacleCount = progress < 0.2 ? (roll < 0.6 ? 1 : 2) : roll < 0.32 ? 1 : 2;
    let placedWallCount = 0;

    for (let i = 0; i < obstacleCount; i += 1) {
      const lane = laneOrder[i];
      const kindRoll = rng();
      let kind: ObstacleKind;

      if (kindRoll < 0.64 || placedWallCount >= 1) {
        kind = 'barrier';
      } else {
        kind = 'wall';
        placedWallCount += 1;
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
    if (freeLane !== undefined && rng() < 0.36) {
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
  };
}
