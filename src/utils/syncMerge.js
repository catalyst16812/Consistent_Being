import { CORE_LIFTS } from '../data/exercises.js';
import { normalizeExerciseKey } from './exerciseMatch.js';

/** True if the local device already holds user progress or workouts worth migrating. */
export function hasMeaningfulLocalData(state) {
  if (!state || typeof state !== 'object') return false;
  return Boolean(
    (state.workoutHistory && state.workoutHistory.length > 0) ||
      (state.cardioHistory && state.cardioHistory.length > 0) ||
      (state.weightHistory && state.weightHistory.length > 0) ||
      (state.attendanceHistory && state.attendanceHistory.length > 0) ||
      (state.customExercises && state.customExercises.length > 0) ||
      (state.userProfile?.currentXP || 0) > 0 ||
      Boolean(state.userProfile?.customSplit?.length)
  );
}

/** True if the cloud account already has stored workouts, logs, or profile progress. */
export function hasMeaningfulCloudData(cloudData) {
  if (!cloudData || typeof cloudData !== 'object') return false;
  return Boolean(
    (cloudData.workoutHistory && cloudData.workoutHistory.length > 0) ||
      (cloudData.cardioHistory && cloudData.cardioHistory.length > 0) ||
      (cloudData.weightHistory && cloudData.weightHistory.length > 0) ||
      (cloudData.attendanceHistory && cloudData.attendanceHistory.length > 0) ||
      (cloudData.customExercises && cloudData.customExercises.length > 0) ||
      (cloudData.userProfile?.currentXP || 0) > 0 ||
      Boolean(cloudData.userProfile?.customSplit?.length)
  );
}

/** Split an array into smaller chunks (safe for Firestore 500-op writeBatch limits). */
export function chunkArray(items = [], size = 400) {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/** Merge two arrays by key selector, preferring items with newer `updatedAt` timestamps. */
function mergeByKey(localList = [], cloudList = [], getKey, preferLocalOnTie = true) {
  const map = new Map();

  for (const item of cloudList || []) {
    const k = getKey(item);
    if (k) map.set(k, item);
  }

  for (const item of localList || []) {
    const k = getKey(item);
    if (!k) continue;
    const existing = map.get(k);
    if (!existing) {
      map.set(k, item);
      continue;
    }
    const localTs = Number(item.updatedAt) || 0;
    const cloudTs = Number(existing.updatedAt) || 0;
    if (localTs > cloudTs || (localTs === cloudTs && preferLocalOnTie)) {
      map.set(k, item);
    }
  }

  return Array.from(map.values());
}

/**
 * Non-destructively merge local device state with cloud Firestore state:
 * - Preserves `localState.activeDraft` untouched
 * - Unions workouts, cardio, weigh-ins, attendance, completed split weeks, and custom exercises
 * - Keeps the higher XP/level progress and merges favorite exercises cleanly
 */
export function mergeLocalAndCloudState(
  localState,
  cloudData,
  hydrateCustomExercisesFn = null
) {
  const local = localState || {};
  const cloud = cloudData || {};

  const workoutHistory = mergeByKey(
    local.workoutHistory,
    cloud.workoutHistory,
    (s) => s?.sessionId
  ).sort(
    (a, b) =>
      String(a.date || '').localeCompare(String(b.date || '')) ||
      String(a.sessionId || '').localeCompare(String(b.sessionId || ''))
  );

  const cardioHistory = mergeByKey(
    local.cardioHistory,
    cloud.cardioHistory,
    (c) => c?.id
  ).sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

  const weightHistory = mergeByKey(
    local.weightHistory,
    cloud.weightHistory,
    (w) => w?.date
  ).sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

  const attendanceHistory = mergeByKey(
    local.attendanceHistory,
    cloud.attendanceHistory,
    (a) => a?.date
  ).sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

  const completedSplitWeeks = Array.from(
    new Set([
      ...(Array.isArray(cloud.completedSplitWeeks) ? cloud.completedSplitWeeks : []),
      ...(Array.isArray(local.completedSplitWeeks) ? local.completedSplitWeeks : []),
    ])
  ).sort();

  const localProf = local.userProfile || {};
  const cloudProf = cloud.userProfile || {};
  const localXp = Number(localProf.currentXP) || 0;
  const cloudXp = Number(cloudProf.currentXP) || 0;
  const localProfileUpdatedAt = Number(localProf.updatedAt) || 0;
  const cloudProfileUpdatedAt = Number(cloudProf.updatedAt) || 0;

  const basePrefs =
    localProfileUpdatedAt > cloudProfileUpdatedAt
      ? { ...cloudProf, ...localProf }
      : { ...localProf, ...cloudProf };

  const xpSource = cloudXp >= localXp ? cloudProf : localProf;

  // Union favorite exercises (up to 6) without losing case-insensitive uniqueness
  const favMap = new Map();
  const favInputs = [
    ...(Array.isArray(localProf.favoriteExercises) ? localProf.favoriteExercises : []),
    ...(Array.isArray(cloudProf.favoriteExercises) ? cloudProf.favoriteExercises : []),
  ];
  for (const name of favInputs) {
    const key = normalizeExerciseKey(name);
    if (key && !favMap.has(key)) favMap.set(key, name);
  }
  const favoriteExercises =
    favMap.size > 0
      ? Array.from(favMap.values()).slice(0, 6)
      : [...CORE_LIFTS];

  const customSplit =
    basePrefs.customSplit ||
    cloudProf.customSplit ||
    localProf.customSplit ||
    null;

  const combinedCustom = [
    ...(Array.isArray(cloud.customExercises) ? cloud.customExercises : []),
    ...(Array.isArray(local.customExercises) ? local.customExercises : []),
  ];

  const customExercises = hydrateCustomExercisesFn
    ? hydrateCustomExercisesFn(combinedCustom, workoutHistory, customSplit)
    : mergeByKey(local.customExercises, cloud.customExercises, (e) =>
        normalizeExerciseKey(e?.name)
      );

  return {
    ...local,
    userProfile: {
      ...basePrefs,
      currentXP: Math.max(localXp, cloudXp),
      currentLevel: Math.max(
        Number(localProf.currentLevel) || 1,
        Number(cloudProf.currentLevel) || 1
      ),
      xpToNextLevel:
        Number(xpSource.xpToNextLevel) ||
        Number(localProf.xpToNextLevel) ||
        200,
      streakWeeks: Math.max(
        Number(localProf.streakWeeks) || 0,
        Number(cloudProf.streakWeeks) || 0
      ),
      customSplit,
      favoriteExercises,
      updatedAt: Math.max(localProfileUpdatedAt, cloudProfileUpdatedAt, Date.now()),
    },
    workoutHistory,
    cardioHistory,
    weightHistory,
    attendanceHistory,
    customExercises,
    completedSplitWeeks,
    // Always preserve active live draft on the current device
    activeDraft: local.activeDraft ?? null,
  };
}
