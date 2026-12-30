import {
  COURSE_LENGTH,
  COURSE_METERS,
  DEFAULT_COURSE_ID,
  DEFAULT_COURSE_SEED,
  HAZARD_COUNT,
  PITFALL_COUNT,
  PITFALL_SPACING,
  PIXELS_PER_METER,
  SIGN_LEAD_DIST,
} from './config';
import type { CourseDefinition, HazardDefinition, HazardKind, LaneIndex, PitfallSpot } from './types';

/** Numerical Recipes LCG パラメータ（決定論的コース生成用） */
const LCG_MULTIPLIER = 1664525;
const LCG_INCREMENT = 1013904223;

const HAZARD_KINDS: readonly HazardKind[] = ['rockfall', 'ghost', 'pitfall', 'stop', 'ambulance'];

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, LCG_MULTIPLIER) + LCG_INCREMENT) >>> 0;
    return state / 0x100000000;
  };
}

function randomLane(rng: () => number): LaneIndex {
  const n = Math.floor(rng() * 3);
  if (n <= 0) return 0;
  if (n >= 2) return 2;
  return 1;
}

/**
 * ゴールまでの間にランダムで5個の障害物イベントを生成する。
 * 各障害物の手前（SIGN_LEAD_DIST）にコース脇の標識を設置する。
 */
export function generateCourse(
  seed = DEFAULT_COURSE_SEED,
  courseId = DEFAULT_COURSE_ID
): CourseDefinition {
  const rng = createRng(seed);
  const hazards: HazardDefinition[] = [];

  const firstDist = 200 * PIXELS_PER_METER;
  const lastDist = 1000 * PIXELS_PER_METER;
  const slotSpan = (lastDist - firstDist) / (HAZARD_COUNT - 1);

  for (let i = 0; i < HAZARD_COUNT; i += 1) {
    const jitter = (rng() - 0.5) * 28 * PIXELS_PER_METER;
    const dist = Math.round(firstDist + i * slotSpan + jitter);
    const signDist = Math.max(40 * PIXELS_PER_METER, dist - SIGN_LEAD_DIST);
    const kind = HAZARD_KINDS[Math.floor(rng() * HAZARD_KINDS.length)];

    if (kind === 'rockfall') {
      const safeLane = randomLane(rng);
      const blocked = ([0, 1, 2] as LaneIndex[]).filter((l) => l !== safeLane) as [
        LaneIndex,
        LaneIndex,
      ];
      hazards.push({ id: i + 1, kind, signDist, dist, rockLanes: blocked });
    } else if (kind === 'pitfall') {
      const pitfalls: PitfallSpot[] = [];
      for (let p = 0; p < PITFALL_COUNT; p += 1) {
        pitfalls.push({
          dist: dist + p * PITFALL_SPACING,
          lane: randomLane(rng),
        });
      }
      hazards.push({ id: i + 1, kind, signDist, dist, pitfalls });
    } else if (kind === 'ambulance') {
      hazards.push({ id: i + 1, kind, signDist, dist, ambulanceLane: randomLane(rng) });
    } else {
      hazards.push({ id: i + 1, kind, signDist, dist });
    }
  }

  return {
    id: courseId,
    seed,
    lengthMeters: COURSE_METERS,
    lengthPixels: COURSE_LENGTH,
    hazards,
  };
}
