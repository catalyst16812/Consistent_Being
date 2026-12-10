import { normalizeExerciseKey, sameExerciseName } from './exerciseMatch.js';

/**
 * Normalize and strip empty sets from a workout's exercise array while preserving
 * non-empty sets and re-indexing set numbers sequentially.
 */
export function sanitizeSessionExercises(exercises = []) {
  return (exercises || [])
    .map((ex) => ({
      name: String(ex.name || '').trim(),
      targetReps: ex.targetReps || '8-12',
      sets: (ex.sets || [])
        .filter(
          (set) =>
            (Number(set.weight) || 0) > 0 || (Number(set.reps) || 0) > 0
        )
        .map((set, i) => ({
          setNumber: i + 1,
          weight: Number(set.weight) || 0,
          reps: Number(set.reps) || 0,
        })),
    }))
    .filter((ex) => ex.name && ex.sets.length > 0);
}

/**
 * Find the all-time maximum recorded weight for a movement (case-insensitive),
 * optionally excluding a specific sessionId (useful when editing an existing session).
 */
export function getHistoricalMaxWeight(exerciseName, workoutHistory = [], excludeSessionId = null) {
  let maxWeight = 0;
  for (const session of workoutHistory || []) {
    if (excludeSessionId && session.sessionId === excludeSessionId) continue;
    const match = session?.exercises?.find((e) => sameExerciseName(e.name, exerciseName));
    if (!match?.sets?.length) continue;
    for (const s of match.sets) {
      const w = Number(s.weight) || 0;
      if (w > maxWeight) maxWeight = w;
    }
  }
  return maxWeight;
}

/**
 * Detect potential accidental weight typos (e.g., logging 100 kg instead of 10 kg)
 * by comparing each exercise's entered weights against its historical peak.
 * Flags entries where weight > 20 and weight >= 2.5x the previous historical max.
 */
export function findWeightTypoWarnings(exercises = [], workoutHistory = [], excludeSessionId = null) {
  const warnings = [];
  const seenKeys = new Set();

  for (const ex of exercises || []) {
    const key = normalizeExerciseKey(ex.name);
    if (!key || seenKeys.has(key)) continue;

    const prevMax = getHistoricalMaxWeight(ex.name, workoutHistory, excludeSessionId);
    if (prevMax <= 0) continue;

    const enteredMax = Math.max(
      0,
      ...(ex.sets || []).map((s) => Number(s.weight) || 0)
    );

    if (enteredMax > 20 && enteredMax >= prevMax * 2.5) {
      seenKeys.add(key);
      warnings.push({
        name: ex.name,
        enteredMax,
        prevMax,
      });
    }
  }

  return warnings;
}

/** Build a stable client-side key for drag-reordering without losing input focus. */
let uidCounter = 0;
export function makeExerciseUid() {
  uidCounter += 1;
  return `ex-${Date.now()}-${uidCounter}-${Math.random().toString(36).slice(2, 6)}`;
}

/** Immutably move an array item from `fromIndex` to `toIndex`. */
export function reorderArray(list = [], fromIndex, toIndex) {
  if (
    !Array.isArray(list) ||
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= list.length ||
    toIndex >= list.length
  ) {
    return list;
  }
  const next = [...list];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

/** Return true if the user has entered any non-empty weight or reps value on an exercise. */
export function hasFilledExerciseData(exercise) {
  return Boolean(
    exercise?.sets?.some(
      (s) =>
        String(s?.weight ?? '').trim() !== '' ||
        String(s?.reps ?? '').trim() !== '' ||
        (Number(s?.weight) || 0) > 0 ||
        (Number(s?.reps) || 0) > 0
    )
  );
}

/**
 * Find the most recent completed session matching the given split (preferring exact
 * splitKey match if recorded, or case-insensitive splitDay label match).
 */
export function findPreviousSplitSession(workoutHistory = [], splitDay = '', splitKey = '') {
  if (!Array.isArray(workoutHistory) || workoutHistory.length === 0) return null;

  const sorted = [...workoutHistory].sort(
    (a, b) =>
      String(b.date || '').localeCompare(String(a.date || '')) ||
      String(b.sessionId || '').localeCompare(String(a.sessionId || ''))
  );

  return (
    sorted.find(
      (sess) =>
        Array.isArray(sess.exercises) &&
        sess.exercises.length > 0 &&
        ((splitKey && sess.splitKey && sess.splitKey === splitKey) ||
          sameExerciseName(sess.splitDay, splitDay))
    ) || null
  );
}

/**
 * Copy the exercise roster, order, and set counts from a previous split workout
 * with blank numbers (`''`), while strictly preserving any exercises and set numbers
 * the user has already filled in the current draft.
 */
export function mergePreviousWorkoutIntoDraft(currentExercises = [], previousSession) {
  if (!previousSession?.exercises?.length) return currentExercises;

  const filledQueueByKey = new Map();
  const consumedSet = new Set();

  (currentExercises || []).forEach((ex, idx) => {
    if (!hasFilledExerciseData(ex)) return;
    const key = normalizeExerciseKey(ex.name);
    if (!key) return;
    const queue = filledQueueByKey.get(key) || [];
    queue.push({ ex, idx });
    filledQueueByKey.set(key, queue);
  });

  const merged = previousSession.exercises.map((prevEx) => {
    const key = normalizeExerciseKey(prevEx.name);
    const queue = filledQueueByKey.get(key);
    if (queue && queue.length > 0) {
      const { ex, idx } = queue.shift();
      consumedSet.add(idx);
      return {
        ...ex,
        _uid: ex._uid || makeExerciseUid(),
      };
    }

    const setCount = Math.max(1, prevEx.sets?.length || 3);
    return {
      _uid: makeExerciseUid(),
      name: prevEx.name,
      originalName: prevEx.name,
      targetReps: prevEx.targetReps || '8-12',
      sets: Array.from({ length: setCount }, (_, i) => ({
        setNumber: i + 1,
        weight: '',
        reps: '',
      })),
    };
  });

  // Preserve any extra/custom exercises where the user already entered numbers
  (currentExercises || []).forEach((ex, idx) => {
    if (consumedSet.has(idx) || !hasFilledExerciseData(ex)) return;
    merged.push({
      ...ex,
      _uid: ex._uid || makeExerciseUid(),
    });
  });

  return merged;
}

/** Build a confirmation prompt for detected high-weight typo anomalies. */
export function confirmWeightTypoWarnings(warnings = [], unit = 'kg') {
  if (!warnings.length) return true;
  const lines = warnings.map(
    (w) => `• ${w.name}: ${w.enteredMax} ${unit} (previous max: ${w.prevMax} ${unit})`
  );
  return window.confirm(
    `Unusually high weight detected (possible typo?):\n\n${lines.join('\n')}\n\nSave anyway?`
  );
}
