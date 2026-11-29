import { sameExerciseName } from './exerciseMatch.js';

/** Epley estimated 1RM for weighted sets. */
export function calculateE1RM(weight, reps) {
  const w = Number(weight) || 0;
  const r = Number(reps) || 0;
  if (w <= 0 || r <= 0) return 0;
  return w * (1 + r / 30);
}

/**
 * Scan workoutHistory (optionally excluding one sessionId) to compute
 * prior personal bests for a given exercise name (case-insensitive).
 */
export function getHistoricalExerciseBests(
  exerciseName,
  workoutHistory = [],
  excludeSessionId = null
) {
  let hasHistory = false;
  let bestWeight = 0;
  let bestReps = 0;
  let bestE1RM = 0;

  if (!exerciseName || !Array.isArray(workoutHistory)) {
    return { hasHistory, bestWeight, bestReps, bestE1RM };
  }

  for (const session of workoutHistory) {
    if (excludeSessionId && session.sessionId === excludeSessionId) continue;
    const match = session?.exercises?.find((e) =>
      sameExerciseName(e.name, exerciseName)
    );
    if (!match?.sets?.length) continue;

    for (const s of match.sets) {
      const w = Number(s.weight) || 0;
      const r = Number(s.reps) || 0;
      if (w <= 0 && r <= 0) continue;
      hasHistory = true;
      if (w > bestWeight) bestWeight = w;
      if (r > bestReps) bestReps = r;
      const e1rm = calculateE1RM(w, r);
      if (e1rm > bestE1RM) bestE1RM = e1rm;
    }
  }

  return { hasHistory, bestWeight, bestReps, bestE1RM };
}

/**
 * Evaluate whether a set array beats any existing historical PR.
 * Only flags PRs once prior history exists so a brand-new baseline isn't noisy.
 */
export function evaluateSetPRs(sets = [], historicalBests) {
  if (!historicalBests?.hasHistory || !Array.isArray(sets)) {
    return {
      hasAnyPR: false,
      isWeightPR: false,
      isRepPR: false,
      isE1RMPR: false,
      labels: [],
      maxWeight: 0,
      maxReps: 0,
      maxE1RM: 0,
    };
  }

  let maxWeight = 0;
  let maxReps = 0;
  let maxE1RM = 0;

  for (const s of sets) {
    const w = Number(s.weight) || 0;
    const r = Number(s.reps) || 0;
    if (w <= 0 && r <= 0) continue;
    if (w > maxWeight) maxWeight = w;
    if (r > maxReps) maxReps = r;
    const e1rm = calculateE1RM(w, r);
    if (e1rm > maxE1RM) maxE1RM = e1rm;
  }

  const isWeightPR =
    historicalBests.bestWeight > 0 && maxWeight > historicalBests.bestWeight;
  const isRepPR =
    historicalBests.bestReps > 0 && maxReps > historicalBests.bestReps;
  const isE1RMPR =
    historicalBests.bestE1RM > 0 &&
    Math.round(maxE1RM) > Math.round(historicalBests.bestE1RM);

  const labels = [];
  if (isWeightPR) labels.push('Weight PR');
  if (isRepPR) labels.push('Rep PR');
  if (isE1RMPR && !isWeightPR) labels.push('1RM PR');
  else if (isE1RMPR && isWeightPR) labels.push('1RM PR');

  return {
    hasAnyPR: isWeightPR || isRepPR || isE1RMPR,
    isWeightPR,
    isRepPR,
    isE1RMPR,
    labels,
    maxWeight,
    maxReps,
    maxE1RM: Math.round(maxE1RM),
  };
}

/**
 * Detect PR achievements across all exercises in a newly committed session
 * and return formatted toast message lines.
 */
export function detectSessionPRs(
  exercises = [],
  previousWorkoutHistory = [],
  unit = 'kg'
) {
  const prLines = [];

  for (const ex of exercises || []) {
    const bests = getHistoricalExerciseBests(ex.name, previousWorkoutHistory);
    const res = evaluateSetPRs(ex.sets, bests);
    if (!res.hasAnyPR) continue;

    const parts = [];
    if (res.isWeightPR) parts.push(`Weight PR (${res.maxWeight} ${unit})`);
    if (res.isRepPR) parts.push(`Rep PR (${res.maxReps} reps)`);
    if (res.isE1RMPR) parts.push(`1RM PR (${res.maxE1RM} ${unit})`);

    prLines.push(`🏆 New PR! ${ex.name} — ${parts.join(' · ')}`);
  }

  return prLines;
}
