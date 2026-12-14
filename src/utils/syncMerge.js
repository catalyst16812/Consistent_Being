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

function normalizeDateStr(val) {
  return typeof val === 'string' && val.trim() ? val.trim() : '';
}

function safeArray(val) {
  return Array.isArray(val) ? val.filter((x) => x && typeof x === 'object') : [];
}

function ensureWorkoutSession(sess, idx, now) {
  const date = normalizeDateStr(sess.date);
  const rawId = String(sess.sessionId || '').trim();
  return {
    ...sess,
    sessionId: rawId || `imp-${date || 'nodate'}-${idx}-${now}`,
    date,
    updatedAt: now,
  };
}

function ensureCardioEntry(entry, idx, now) {
  const date = normalizeDateStr(entry.date);
  const rawId = String(entry.id || '').trim();
  return {
    ...entry,
    id: rawId || `imp-cardio-${date || 'nodate'}-${idx}-${now}`,
    date,
    updatedAt: now,
  };
}

/**
 * Preview how a JSON backup import will merge against currentState by calendar date (`YYYY-MM-DD`).
 * Returns exact date and session counts plus sorted overlapping workout dates.
 */
export function previewImportMerge(currentState, importedRaw) {
  const existingSessions = safeArray(currentState?.workoutHistory);
  const importedSessions = safeArray(importedRaw?.workoutHistory);

  const existingDates = new Set(
    existingSessions.map((s) => normalizeDateStr(s.date)).filter(Boolean)
  );
  const importedDates = new Set(
    importedSessions.map((s) => normalizeDateStr(s.date)).filter(Boolean)
  );

  const overlappingDates = Array.from(existingDates)
    .filter((d) => importedDates.has(d))
    .sort();
  const overlappingSet = new Set(overlappingDates);

  const keptDatesCount = Array.from(existingDates).filter((d) => !importedDates.has(d)).length;
  const overriddenDatesCount = overlappingDates.length;
  const addedDatesCount = Array.from(importedDates).filter((d) => !existingDates.has(d)).length;

  const keptSessionsCount = existingSessions.filter((s) => {
    const d = normalizeDateStr(s.date);
    return !d || !importedDates.has(d);
  }).length;
  const overriddenSessionsCount = existingSessions.filter((s) =>
    overlappingSet.has(normalizeDateStr(s.date))
  ).length;
  const addedSessionsCount = importedSessions.filter((s) => {
    const d = normalizeDateStr(s.date);
    return !d || !existingDates.has(d);
  }).length;

  return {
    keptDatesCount,
    overriddenDatesCount,
    addedDatesCount,
    keptSessionsCount,
    overriddenSessionsCount,
    addedSessionsCount,
    importedSessionsCount: importedSessions.length,
    overlappingDates,
  };
}

/**
 * Merge an imported JSON backup into currentState using calendar-date override semantics:
 * - Overlapping calendar dates in workoutHistory, weightHistory, attendanceHistory, and dated cardioHistory
 *   are replaced by the imported entries.
 * - Non-overlapping existing dates are preserved; new imported dates are added.
 * - Undated cardioHistory entries are unioned by `id`.
 * - Returns replacedSessionIds and replacedCardioIds (excluding any IDs surviving in nextState)
 *   so cloud cleanup can delete stale overridden documents.
 */
export function mergeImportedState(currentState, importedRaw, hydrateCustomExercisesFn = null) {
  const now = Date.now();
  const curr = currentState || {};
  const imp = importedRaw || {};
  const summary = previewImportMerge(curr, imp);

  // 1. Workouts (calendar date override)
  const importedWorkoutsRaw = safeArray(imp.workoutHistory);
  const importedWorkoutDates = new Set(
    importedWorkoutsRaw.map((s) => normalizeDateStr(s.date)).filter(Boolean)
  );

  const keptWorkouts = [];
  const overriddenWorkouts = [];
  for (const sess of safeArray(curr.workoutHistory)) {
    const d = normalizeDateStr(sess.date);
    if (d && importedWorkoutDates.has(d)) {
      overriddenWorkouts.push(sess);
    } else {
      keptWorkouts.push(sess);
    }
  }

  const importedWorkouts = importedWorkoutsRaw.map((s, idx) =>
    ensureWorkoutSession(s, idx, now)
  );

  const workoutHistory = [...keptWorkouts, ...importedWorkouts].sort(
    (a, b) =>
      String(a.date || '').localeCompare(String(b.date || '')) ||
      String(a.sessionId || '').localeCompare(String(b.sessionId || ''))
  );

  const nextSessionIds = new Set(workoutHistory.map((s) => s.sessionId).filter(Boolean));
  const replacedSessionIds = Array.from(
    new Set(
      overriddenWorkouts
        .map((s) => s.sessionId)
        .filter((id) => id && !nextSessionIds.has(id))
    )
  );

  // 2. Cardio (date-scoped override + ID union for undated entries)
  const importedCardioRaw = safeArray(imp.cardioHistory);
  const importedCardioDates = new Set(
    importedCardioRaw.map((c) => normalizeDateStr(c.date)).filter(Boolean)
  );

  const keptDatedCardio = [];
  const overriddenCardio = [];
  const undatedCurrCardio = [];
  for (const entry of safeArray(curr.cardioHistory)) {
    const d = normalizeDateStr(entry.date);
    if (d) {
      if (importedCardioDates.has(d)) {
        overriddenCardio.push(entry);
      } else {
        keptDatedCardio.push(entry);
      }
    } else {
      undatedCurrCardio.push(entry);
    }
  }

  const importedCardio = importedCardioRaw.map((c, idx) => ensureCardioEntry(c, idx, now));
  const importedDatedCardio = importedCardio.filter((c) => Boolean(c.date));
  const importedUndatedCardio = importedCardio.filter((c) => !c.date);

  const mergedUndatedCardio = mergeByKey(
    undatedCurrCardio,
    importedUndatedCardio,
    (c) => c?.id,
    false
  );

  const cardioHistory = [
    ...keptDatedCardio,
    ...importedDatedCardio,
    ...mergedUndatedCardio,
  ].sort(
    (a, b) =>
      String(a.date || '').localeCompare(String(b.date || '')) ||
      String(a.id || '').localeCompare(String(b.id || ''))
  );

  const nextCardioIds = new Set(cardioHistory.map((c) => c.id).filter(Boolean));
  const replacedCardioIds = Array.from(
    new Set(
      overriddenCardio
        .map((c) => c.id)
        .filter((id) => id && !nextCardioIds.has(id))
    )
  );

  // 3. Weight history (calendar date override)
  const importedWeightRaw = safeArray(imp.weightHistory).filter((w) =>
    Boolean(normalizeDateStr(w.date))
  );
  const importedWeightDates = new Set(
    importedWeightRaw.map((w) => normalizeDateStr(w.date))
  );
  const keptWeights = safeArray(curr.weightHistory).filter(
    (w) => !importedWeightDates.has(normalizeDateStr(w.date))
  );
  const importedWeightByDate = new Map();
  importedWeightRaw.forEach((w, idx) => {
    const date = normalizeDateStr(w.date);
    const rawId = String(w.id || '').trim();
    importedWeightByDate.set(date, {
      ...w,
      date,
      id: rawId || `bw-${date}-${idx}-${now}`,
      updatedAt: now,
    });
  });
  const weightHistory = [
    ...keptWeights,
    ...Array.from(importedWeightByDate.values()),
  ].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

  // 4. Attendance history (calendar date override)
  const importedAttendanceRaw = safeArray(imp.attendanceHistory).filter((a) =>
    Boolean(normalizeDateStr(a.date))
  );
  const importedAttendanceDates = new Set(
    importedAttendanceRaw.map((a) => normalizeDateStr(a.date))
  );
  const keptAttendance = safeArray(curr.attendanceHistory).filter(
    (a) => !importedAttendanceDates.has(normalizeDateStr(a.date))
  );
  const importedAttendanceByDate = new Map();
  importedAttendanceRaw.forEach((a, idx) => {
    const date = normalizeDateStr(a.date);
    const rawId = String(a.id || '').trim();
    importedAttendanceByDate.set(date, {
      ...a,
      date,
      id: rawId || `att-${date}-${idx}-${now}`,
      updatedAt: now,
    });
  });
  const attendanceHistory = [
    ...keptAttendance,
    ...Array.from(importedAttendanceByDate.values()),
  ].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

  // 5. Completed split weeks union
  const completedSplitWeeks = Array.from(
    new Set([
      ...(Array.isArray(curr.completedSplitWeeks) ? curr.completedSplitWeeks : []),
      ...(Array.isArray(imp.completedSplitWeeks) ? imp.completedSplitWeeks : []),
    ].filter((w) => typeof w === 'string' && w.trim()))
  ).sort();

  // 6. User profile merge
  const currProf = curr.userProfile || {};
  const impProf = imp.userProfile || {};
  const currXp = Number(currProf.currentXP) || 0;
  const impXp = Number(impProf.currentXP) || 0;
  const currProfileUpdatedAt = Number(currProf.updatedAt) || 0;
  const impProfileUpdatedAt = Number(impProf.updatedAt) || 0;

  const basePrefs =
    currProfileUpdatedAt > impProfileUpdatedAt
      ? { ...impProf, ...currProf }
      : { ...currProf, ...impProf };

  const xpSource = impXp >= currXp ? impProf : currProf;

  const favMap = new Map();
  const favInputs = [
    ...(Array.isArray(currProf.favoriteExercises) ? currProf.favoriteExercises : []),
    ...(Array.isArray(impProf.favoriteExercises) ? impProf.favoriteExercises : []),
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
    impProf.customSplit ||
    currProf.customSplit ||
    null;

  const latestWeightEntry =
    weightHistory.length > 0 ? weightHistory[weightHistory.length - 1] : null;
  const latestWeightVal = latestWeightEntry ? Number(latestWeightEntry.weight) : 0;

  // 7. Custom exercises union
  const combinedCustom = [
    ...(Array.isArray(imp.customExercises) ? imp.customExercises : []),
    ...(Array.isArray(curr.customExercises) ? curr.customExercises : []),
  ];
  const customExercises = hydrateCustomExercisesFn
    ? hydrateCustomExercisesFn(combinedCustom, workoutHistory, customSplit)
    : mergeByKey(
        curr.customExercises,
        imp.customExercises,
        (e) => normalizeExerciseKey(e?.name),
        false
      );

  const nextState = {
    ...curr,
    userProfile: {
      ...basePrefs,
      currentXP: Math.max(currXp, impXp),
      currentLevel: Math.max(
        Number(currProf.currentLevel) || 1,
        Number(impProf.currentLevel) || 1
      ),
      xpToNextLevel:
        Number(xpSource.xpToNextLevel) ||
        Number(currProf.xpToNextLevel) ||
        200,
      streakWeeks: Math.max(
        Number(currProf.streakWeeks) || 0,
        Number(impProf.streakWeeks) || 0
      ),
      ...(latestWeightVal > 0 ? { currentWeight: latestWeightVal } : {}),
      customSplit,
      favoriteExercises,
      updatedAt: Math.max(currProfileUpdatedAt, impProfileUpdatedAt, now),
    },
    workoutHistory,
    cardioHistory,
    weightHistory,
    attendanceHistory,
    customExercises,
    completedSplitWeeks,
    activeDraft: curr.activeDraft ?? null,
  };

  return {
    nextState,
    replacedSessionIds,
    replacedCardioIds,
    summary,
  };
}
