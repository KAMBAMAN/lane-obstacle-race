import { DEFAULT_COURSE_ID, MAX_VALID_TIME_SEC, MIN_VALID_TIME_SEC } from './config';

const STORAGE_KEY_BEST_PREFIX = 'lane_rush_best_time_v1_';
const STORAGE_KEY_MUTE = 'lane_rush_muted_v1';

function getBestKey(courseId: string): string {
  return `${STORAGE_KEY_BEST_PREFIX}${courseId}`;
}

export function loadBestTime(courseId = DEFAULT_COURSE_ID): number | null {
  try {
    const raw = localStorage.getItem(getBestKey(courseId));
    if (!raw) return null;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < MIN_VALID_TIME_SEC || parsed > MAX_VALID_TIME_SEC) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveBestTime(timeSec: number, courseId = DEFAULT_COURSE_ID): void {
  if (!Number.isFinite(timeSec) || timeSec < MIN_VALID_TIME_SEC || timeSec > MAX_VALID_TIME_SEC) {
    return;
  }
  try {
    localStorage.setItem(getBestKey(courseId), timeSec.toFixed(3));
  } catch {
    // ストレージ不可環境では無視
  }
}

export function loadMuted(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY_MUTE) === '1';
  } catch {
    return false;
  }
}

export function saveMuted(muted: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY_MUTE, muted ? '1' : '0');
  } catch {
    // ストレージ不可環境では無視
  }
}
