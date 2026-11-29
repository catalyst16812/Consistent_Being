// "Ghosting": look up the most recently recorded session for an exercise
// and return its working set (weight + reps) plus progressive-overload status.
import { sameExerciseName } from './exerciseMatch.js';
import { parseRepsRange } from './xp.js';

export function getGhost(exerciseName, workoutHistory, currentTargetReps = '') {
  if (!exerciseName || !Array.isArray(workoutHistory)) return null;

  for (let i = workoutHistory.length - 1; i >= 0; i -= 1) {
    const session = workoutHistory[i];
    const exercise = session?.exercises?.find((e) =>
      sameExerciseName(e.name, exerciseName)
    );
    if (!exercise?.sets?.length) continue;

    // Find sets that have either weight > 0 or reps > 0
    const validSets = exercise.sets.filter(
      (s) => (Number(s.weight) || 0) > 0 || (Number(s.reps) || 0) > 0
    );
    if (validSets.length === 0) continue;

    // Pick top working set (highest weight; if weights equal, highest reps)
    const topSet = validSets.reduce((best, cur) => {
      const wBest = Number(best.weight) || 0;
      const wCur = Number(cur.weight) || 0;
      if (wCur > wBest) return cur;
      if (
        wCur === wBest &&
        (Number(cur.reps) || 0) > (Number(best.reps) || 0)
      ) {
        return cur;
      }
      return best;
    }, validSets[0]);

    const weight = Number(topSet.weight) || 0;
    const reps = Number(topSet.reps) || 0;

    const effectiveTarget = currentTargetReps || exercise.targetReps || '';
    const range = parseRepsRange(effectiveTarget);
    const hitUpperLimit = Boolean(
      range &&
        validSets.length > 0 &&
        validSets.every((s) => (Number(s.reps) || 0) >= range.upper)
    );

    return {
      weight,
      reps,
      isBodyweight: weight === 0 && reps > 0,
      date: session.date,
      hitUpperLimit,
      targetUpper: range?.upper || null,
    };
  }

  return null;
}

/**
 * Compute a progressive-overload suggestion when the user hit the upper
 * target rep limit across every working set in their previous session.
 */
export function getOverloadSuggestion(ghost, unit = 'kg') {
  if (!ghost || !ghost.hitUpperLimit) return null;

  if (ghost.isBodyweight) {
    const nextReps = ghost.reps + 1;
    return {
      nextWeight: 0,
      nextReps,
      message: `Target hit last time → Try ${nextReps} reps today`,
    };
  }

  const step = unit === 'lbs' ? 5 : ghost.weight < 20 ? 1.25 : 2.5;
  const nextWeight = Math.round((ghost.weight + step) * 100) / 100;
  const nextReps = ghost.reps + 1;

  return {
    nextWeight,
    nextReps,
    message: `Target hit last time → Try ${nextWeight} ${unit} or ${nextReps} reps today`,
  };
}
