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
