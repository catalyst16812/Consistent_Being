import { PRESET_SPLITS } from '../data/exercises.js';
import { cleanExerciseName, normalizeExerciseKey } from './exerciseMatch.js';
import { HIDDEN_LABEL, normalizePrivacy } from './privacy.js';

function slugify(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
}

function clampSets(rawSets) {
  if (Array.isArray(rawSets)) {
    const count = rawSets.length;
    return Math.min(10, Math.max(1, count || 3));
  }
  const num = Number(rawSets);
  if (!Number.isFinite(num) || num <= 0) return 3;
  return Math.min(10, Math.max(1, Math.round(num)));
}

function normalizeTargetReps(rawReps) {
  if (typeof rawReps === 'string') {
    const trimmed = rawReps.trim();
    if (trimmed) return trimmed;
  } else if (typeof rawReps === 'number' && Number.isFinite(rawReps) && rawReps > 0) {
    return String(Math.round(rawReps));
  }
  return '8-12';
}

/**
 * Validate and normalize up to 7 split days for custom split import.
 * Drops days with zero valid exercises; returns [] when none are valid.
 */
export function normalizeImportedSplitDays(rawDays = []) {
  if (!Array.isArray(rawDays) || rawDays.length === 0) {
    return [];
  }

  const normalized = [];
  const usedKeys = new Set();

  for (const rawDay of rawDays) {
    if (!rawDay || typeof rawDay !== 'object') continue;
    const rawExercises = Array.isArray(rawDay.exercises) ? rawDay.exercises : [];
    const exercises = [];

    for (const rawEx of rawExercises) {
      if (!rawEx) continue;
      const name = cleanExerciseName(
        typeof rawEx === 'string' ? rawEx : rawEx.name || rawEx.exerciseName || ''
      );
      if (!normalizeExerciseKey(name)) continue;

      exercises.push({
        name,
        targetReps: normalizeTargetReps(rawEx.targetReps),
        sets: clampSets(rawEx.sets),
      });
    }

    if (exercises.length === 0) continue;

    const dayNumber = normalized.length + 1;
    const rawLabel = cleanExerciseName(rawDay.label || '');
    const rawShort = cleanExerciseName(rawDay.short || '');
    const strippedFromLabel = rawLabel.replace(/^Day\s+\d+\s*[-–:]\s*/i, '').trim();
    const short = rawShort || strippedFromLabel || `Day ${dayNumber}`;
    const label = rawLabel || `Day ${dayNumber} - ${short}`;
    const rawFocus = cleanExerciseName(rawDay.focus || '');
    const focus =
      rawFocus ||
      exercises
        .slice(0, 3)
        .map((e) => e.name)
        .join(' · ') ||
      'Strength & Hypertrophy';

    const baseSlug = slugify(short || label) || 'workout';
    let key = `cloned-day-${dayNumber}-${baseSlug}`;
    let suffix = 2;
    while (usedKeys.has(key)) {
      key = `cloned-day-${dayNumber}-${baseSlug}-${suffix}`;
      suffix += 1;
    }
    usedKeys.add(key);

    normalized.push({
      key,
      day: dayNumber,
      label,
      short,
      focus,
      exercises,
    });

    if (normalized.length >= 7) break;
  }

  return normalized;
}

/**
 * Resolve a friend's training split for 1-tap import, enforcing `hideWorkouts`
 * and `hiddenFromFriends` privacy rules.
 * Priority: friendProfile.activeSplit -> PRESET_SPLITS[activeSplitKey] -> friendWorkouts.
 */
export function resolveFriendSplitForImport(friendProfile = null, friendWorkouts = []) {
  const privacy = normalizePrivacy(friendProfile?.privacy);
  if (privacy.hideWorkouts) {
    return {
      available: false,
      hidden: true,
      reason: HIDDEN_LABEL,
      splitName: null,
      days: [],
    };
  }

  let days = [];
  let splitName =
    cleanExerciseName(friendProfile?.splitName || '') || null;

  if (Array.isArray(friendProfile?.activeSplit) && friendProfile.activeSplit.length > 0) {
    days = normalizeImportedSplitDays(friendProfile.activeSplit);
  }

  if (days.length === 0 && friendProfile?.activeSplitKey) {
    const preset = PRESET_SPLITS[friendProfile.activeSplitKey];
    if (preset?.days?.length) {
      days = normalizeImportedSplitDays(preset.days);
      if (!splitName) {
        splitName = preset.short || preset.name || null;
      }
    }
  }

  if (days.length === 0) {
    const rawList = Array.isArray(friendWorkouts)
      ? friendWorkouts
      : Array.isArray(friendWorkouts?.items)
        ? friendWorkouts.items
        : [];

    const visibleSessions = rawList
      .filter((s) => s && s.hiddenFromFriends !== true && Array.isArray(s.exercises))
      .sort((a, b) => {
        const dateCmp = String(b.date || '').localeCompare(String(a.date || ''));
        if (dateCmp !== 0) return dateCmp;
        const updCmp = (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
        if (updCmp !== 0) return updCmp;
        return String(b.sessionId || '').localeCompare(String(a.sessionId || ''));
      });

    const seenDays = new Set();
    const derived = [];
    for (const sess of visibleSessions) {
      const rawDayName = cleanExerciseName(sess.splitDay || 'Workout');
      const dayKey = rawDayName.toLowerCase();
      if (!dayKey || seenDays.has(dayKey)) continue;

      const validExercises = (sess.exercises || []).filter((ex) =>
        Boolean(normalizeExerciseKey(ex?.name || ex?.exerciseName || ''))
      );
      if (validExercises.length === 0) continue;

      seenDays.add(dayKey);
      derived.push({
        label: rawDayName,
        short: rawDayName.replace(/^Day\s+\d+\s*[-–:]\s*/i, '').trim() || rawDayName,
        exercises: validExercises.map((ex) => ({
          name: cleanExerciseName(ex.name || ex.exerciseName),
          targetReps: ex.targetReps || '8-12',
          sets: Array.isArray(ex.sets) && ex.sets.length > 0 ? ex.sets.length : clampSets(ex.sets),
        })),
      });
      if (derived.length >= 7) break;
    }

    days = normalizeImportedSplitDays(derived);
  }

  if (!splitName && days.length > 0) {
    splitName = `${days.length}-Day Routine`;
  }

  return {
    available: days.length > 0,
    hidden: false,
    splitName,
    days,
  };
}

/**
 * Collect deduplicated exercise display names across split days.
 */
export function collectSplitExerciseNames(splitDays = []) {
  if (!Array.isArray(splitDays)) return [];
  const seen = new Set();
  const names = [];

  for (const day of splitDays) {
    const exercises = Array.isArray(day?.exercises) ? day.exercises : [];
    for (const ex of exercises) {
      const cleaned = cleanExerciseName(ex?.name || ex?.exerciseName || '');
      const key = normalizeExerciseKey(cleaned);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      names.push(cleaned);
    }
  }

  return names;
}

export const SAMPLE_CUSTOM_SPLIT = [
  {
    key: 'custom-day-1',
    day: 1,
    label: 'Day 1 - Upper Strength',
    short: 'Upper A',
    focus: 'Chest, Back & Shoulders',
    exercises: [
      { name: 'Flat Barbell Bench Press', sets: 4, targetReps: '5-8' },
      { name: 'Barbell Bent-Over Row', sets: 4, targetReps: '6-10' },
      { name: 'Overhead Barbell Press', sets: 3, targetReps: '6-10' },
      { name: 'Lat Pulldown', sets: 3, targetReps: '8-12' },
    ],
  },
  {
    key: 'custom-day-2',
    day: 2,
    label: 'Day 2 - Lower Strength',
    short: 'Lower A',
    focus: 'Quads, Hamstrings & Calves',
    exercises: [
      { name: 'Barbell Back Squat', sets: 4, targetReps: '5-8' },
      { name: 'Romanian Deadlift (RDL)', sets: 3, targetReps: '8-10' },
      { name: 'Leg Press', sets: 3, targetReps: '10-12' },
      { name: 'Standing Calf Raise', sets: 3, targetReps: '12-15' },
    ],
  },
  {
    key: 'custom-day-3',
    day: 3,
    label: 'Day 3 - Upper Hypertrophy',
    short: 'Upper B',
    focus: 'Incline Press, Arms & Delts',
    exercises: [
      { name: 'Incline Dumbbell Press', sets: 3, targetReps: '8-12' },
      { name: 'Seated Cable Row', sets: 3, targetReps: '10-12' },
      { name: 'Lateral Raise (Dumbbell)', sets: 4, targetReps: '12-15' },
      { name: 'Cable Triceps Pushdown', sets: 3, targetReps: '10-15' },
    ],
  },
  {
    key: 'custom-day-4',
    day: 4,
    label: 'Day 4 - Lower Hypertrophy',
    short: 'Lower B',
    focus: 'Posterior Chain & Unilateral',
    exercises: [
      { name: 'Conventional Deadlift', sets: 3, targetReps: '4-6' },
      { name: 'Bulgarian Split Squat', sets: 3, targetReps: '8-12' },
      { name: 'Seated Leg Curl', sets: 3, targetReps: '10-15' },
      { name: 'Hanging Leg Raise', sets: 3, targetReps: '10-15' },
    ],
  },
];

/**
 * Parse and validate an imported custom split JSON string.
 * Supports a top-level array of days, `{ days: [...] }`, `{ customSplit: [...] }`,
 * or `{ userProfile: { customSplit: [...] } }`.
 */
export function parseCustomSplitImport(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('File is not valid JSON.');
  }

  const rawDays = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.days)
      ? parsed.days
      : Array.isArray(parsed?.customSplit)
        ? parsed.customSplit
        : Array.isArray(parsed?.userProfile?.customSplit)
          ? parsed.userProfile.customSplit
          : null;

  if (!rawDays) {
    throw new Error('Expected a JSON array of split days (or { days: [...] }).');
  }

  const normalized = normalizeImportedSplitDays(rawDays);
  if (normalized.length === 0) {
    throw new Error('No valid split days with exercises were found.');
  }
  return normalized;
}
