import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { CORE_LIFTS, EXERCISE_DATABASE, PRESET_SPLITS } from '../data/exercises.js';
import { todayISO, isoWeekKey, addDaysISO } from '../utils/dates.js';
import {
  cleanExerciseName,
  findExerciseInLibrary,
  normalizeExerciseKey,
  sameExerciseName,
  toCanonicalDisplayName,
} from '../utils/exerciseMatch.js';
import {
  makeExerciseUid,
  sanitizeSessionExercises,
} from '../utils/sessionUtils.js';
import { detectSessionPRs } from '../utils/prUtils.js';
import {
  levelFromXp,
  xpToReachLevel,
  levelTitle,
  parseRepsRange,
} from '../utils/xp.js';
import { loadState, saveState, clearState } from '../utils/storage.js';
import { buildDemoState } from '../utils/demo.js';

export const DEFAULT_STATE = {
  userProfile: {
    currentLevel: 1,
    currentXP: 0,
    xpToNextLevel: 200,
    streakWeeks: 0,
    unit: 'kg',
    currentWeight: 73,
    goalWeight: 75,
    goal: 'Consistent Strength Progression',
    activeSplitKey: 'preset-pplul',
    customSplit: null,
    favoriteExercises: [...CORE_LIFTS],
  },
  workoutHistory: [],
  // Standalone and session cardio records (0 XP contribution)
  cardioHistory: [],
  // Bodyweight history logs: [{ id, date: 'YYYY-MM-DD', weight: 73.5 }]
  weightHistory: [],
  // Gym attendance records (presence without full sets): [{ id, date: 'YYYY-MM-DD', timestamp }]
  attendanceHistory: [],
  // User-created custom exercises persisted across sessions
  customExercises: [],
  // ['2026-W35', ...] — weeks where the full split was completed (+100 XP)
  completedSplitWeeks: [],
  // Auto-saved in-progress session (survives accidental browser closure)
  activeDraft: null,
};

/** Build a normalized custom exercise object compatible with EXERCISE_DATABASE. */
export function buildCustomExerciseRecord({
  name,
  type = 'isolation',
  equipment = 'Dumbbell',
  primaryMuscle = 'Target Muscle',
}) {
  const cleaned = cleanExerciseName(name) || 'Custom Exercise';
  const normalizedType = type === 'compound' ? 'compound' : 'isolation';
  return {
    name: cleaned,
    family: 'custom',
    type: normalizedType,
    equipment: equipment || 'Other',
    primaryMuscles: [primaryMuscle || 'Target Muscle'],
    secondaryMuscles: [],
    isCustom: true,
    focus:
      normalizedType === 'compound'
        ? 'Focus on controlled form and progressive overload (6–10 reps)'
        : 'Focus on strict isolation, tempo, and full range of motion (10–15 reps)',
    tips: ['Custom exercise saved to your personal library.'],
    description: 'User-defined custom movement.',
  };
}

/**
 * Deduplicate customExercises and auto-backfill any non-catalog exercises
 * found in workoutHistory or customSplit (e.g., created before persistence existed).
 */
function hydrateCustomExercises(rawCustom = [], workoutHistory = [], customSplit = null) {
  const result = [];
  const seenKeys = new Set(EXERCISE_DATABASE.map((e) => normalizeExerciseKey(e.name)));

  const pushUnique = (candidate) => {
    const cleaned = cleanExerciseName(candidate?.name || candidate);
    const key = normalizeExerciseKey(cleaned);
    if (!key || seenKeys.has(key)) return;
    seenKeys.add(key);
    if (typeof candidate === 'object' && candidate !== null) {
      result.push({
        ...buildCustomExerciseRecord({
          name: cleaned,
          type: candidate.type,
          equipment: candidate.equipment,
          primaryMuscle: candidate.primaryMuscles?.[0],
        }),
        ...candidate,
        name: cleaned,
        isCustom: true,
      });
    } else {
      result.push(buildCustomExerciseRecord({ name: cleaned }));
    }
  };

  if (Array.isArray(rawCustom)) {
    rawCustom.forEach(pushUnique);
  }
  if (Array.isArray(workoutHistory)) {
    workoutHistory.forEach((sess) => {
      sess?.exercises?.forEach((ex) => pushUnique(ex?.name));
    });
  }
  if (Array.isArray(customSplit)) {
    customSplit.forEach((day) => {
      day?.exercises?.forEach((ex) => pushUnique(ex?.name));
    });
  }

  return result;
}

export function getActiveSplit(userProfile) {
  if (
    userProfile?.activeSplitKey === 'custom' &&
    Array.isArray(userProfile.customSplit) &&
    userProfile.customSplit.length > 0
  ) {
    return userProfile.customSplit;
  }
  const presetKey = userProfile?.activeSplitKey || 'preset-pplul';
  return PRESET_SPLITS[presetKey]?.days || PRESET_SPLITS['preset-pplul'].days;
}

function withDefaults(raw) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_STATE };
  const workoutHistory = Array.isArray(raw.workoutHistory) ? raw.workoutHistory : [];
  const customSplit = Array.isArray(raw.userProfile?.customSplit)
    ? raw.userProfile.customSplit
    : null;
  return {
    ...DEFAULT_STATE,
    ...raw,
    userProfile: {
      ...DEFAULT_STATE.userProfile,
      ...(raw.userProfile || {}),
      unit: raw.userProfile?.unit || 'kg',
      goal: raw.userProfile?.goal || 'Consistent Strength Progression',
      currentWeight:
        raw.userProfile?.currentWeight !== undefined
          ? Number(raw.userProfile.currentWeight)
          : 73,
      goalWeight:
        raw.userProfile?.goalWeight !== undefined
          ? Number(raw.userProfile.goalWeight)
          : 75,
      streakWeeks: Number(raw.userProfile?.streakWeeks) || 0,
      activeSplitKey: raw.userProfile?.activeSplitKey || 'preset-pplul',
      customSplit,
      favoriteExercises: Array.isArray(raw.userProfile?.favoriteExercises)
        ? raw.userProfile.favoriteExercises
        : [...CORE_LIFTS],
    },
    workoutHistory,
    cardioHistory: Array.isArray(raw.cardioHistory) ? raw.cardioHistory : [],
    weightHistory: Array.isArray(raw.weightHistory) ? raw.weightHistory : [],
    attendanceHistory: Array.isArray(raw.attendanceHistory) ? raw.attendanceHistory : [],
    customExercises: hydrateCustomExercises(raw.customExercises, workoutHistory, customSplit),
    completedSplitWeeks: Array.isArray(raw.completedSplitWeeks)
      ? raw.completedSplitWeeks
      : [],
  };
}

function buildDraft(split, date) {
  return {
    startedAt: Date.now(),
    date,
    splitKey: split.key,
    splitDay: split.label,
    cardio: null, // Optional in-workout cardio finisher
    exercises: split.exercises.map((ex) => ({
      _uid: makeExerciseUid(),
      name: ex.name,
      originalName: ex.name,
      targetReps: ex.targetReps,
      sets: Array.from({ length: ex.sets }, (_, i) => ({
        setNumber: i + 1,
        weight: '',
        reps: '',
      })),
    })),
  };
}

function hasFullSplit(history, weekKey, activeSplitDays) {
  const logged = new Set(
    history.filter((s) => isoWeekKey(s.date) === weekKey).map((s) => s.splitDay)
  );
  return (activeSplitDays || []).every((s) => logged.has(s.label));
}

function bumpProfile(profile, amount, lines) {
  const nextXP = profile.currentXP + amount;
  const nextLevel = levelFromXp(nextXP);
  if (nextLevel > profile.currentLevel) {
    lines.push(`Level up! Now level ${nextLevel} — ${levelTitle(nextLevel)}`);
  }
  return {
    ...profile,
    currentXP: nextXP,
    currentLevel: nextLevel,
    // Threshold (cumulative XP) for the NEXT level
    xpToNextLevel: xpToReachLevel(nextLevel + 1),
  };
}

const AppStateContext = createContext(null);

export function AppStateProvider({ children }) {
  const [state, setState] = useState(() => withDefaults(loadState()));
  const [lastXpEvent, setLastXpEvent] = useState(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  // Persist the full payload to localStorage on every change (auto-save).
  useEffect(() => {
    saveState(state);
  }, [state]);

  const fireXp = useCallback((total, lines) => {
    if (total > 0) {
      setLastXpEvent({ id: Date.now(), ts: Date.now(), total, lines });
    }
  }, []);

  /** Update user profile settings (e.g. unit 'kg'/'lbs', personal goal, goalWeight) */
  const updateProfile = useCallback((updates) => {
    setState((s) => ({
      ...s,
      userProfile: { ...s.userProfile, ...updates },
    }));
  }, []);

  /** Log or update bodyweight for a given date */
  const logBodyweight = useCallback((weightVal, date = todayISO()) => {
    const weightNum = Number(weightVal);
    if (!weightNum || weightNum <= 0) return;
    setState((s) => {
      const existingIndex = s.weightHistory.findIndex((w) => w.date === date);
      let updatedWeightHistory;
      if (existingIndex >= 0) {
        updatedWeightHistory = s.weightHistory.map((item, idx) =>
          idx === existingIndex ? { ...item, weight: weightNum } : item
        );
      } else {
        updatedWeightHistory = [
          ...s.weightHistory,
          { id: `bw-${date}-${Date.now()}`, date, weight: weightNum },
        ];
      }
      updatedWeightHistory.sort((a, b) => a.date.localeCompare(b.date));
      return {
        ...s,
        userProfile: {
          ...s.userProfile,
          currentWeight: weightNum,
        },
        weightHistory: updatedWeightHistory,
      };
    });
  }, []);

  /** Delete a mistaken bodyweight entry from history */
  const deleteBodyweightEntry = useCallback((id) => {
    setState((s) => {
      const nextHistory = s.weightHistory.filter((w) => w.id !== id);
      const lastEntry = nextHistory[nextHistory.length - 1];
      return {
        ...s,
        userProfile: {
          ...s.userProfile,
          currentWeight: lastEntry ? lastEntry.weight : s.userProfile.currentWeight,
        },
        weightHistory: nextHistory,
      };
    });
  }, []);

  /** Create a new in-progress session from the split template. */
  const startDraft = useCallback((splitKey, force = false) => {
    setState((s) => {
      if (s.activeDraft && !force) return s;
      const splitDays = getActiveSplit(s.userProfile);
      let split = splitDays.find((d) => d.key === splitKey);
      if (!split) {
        // Fallback: search across all preset splits in case splitKey was from another routine
        for (const p of Object.values(PRESET_SPLITS)) {
          const match = p.days?.find((d) => d.key === splitKey);
          if (match) {
            split = match;
            break;
          }
        }
      }
      if (!split) split = splitDays[0];
      if (!split) return s;
      return {
        ...s,
        activeDraft: buildDraft(split, todayISO()),
      };
    });
  }, []);

  /** Patch the in-progress session (pure functional update → safe to batch). */
  const updateDraft = useCallback((updater) => {
    setState((s) => {
      if (!s.activeDraft) return s;
      const nextDraft =
        typeof updater === 'function'
          ? updater(s.activeDraft)
          : { ...s.activeDraft, ...updater };
      return { ...s, activeDraft: nextDraft };
    });
  }, []);

  const clearDraft = useCallback(() => {
    setState((s) => ({ ...s, activeDraft: null }));
  }, []);

  /** Record gym attendance for a date (awards +15 XP if not already recorded) */
  const markAttendance = useCallback((date = todayISO()) => {
    setState((s) => {
      const existing = (s.attendanceHistory || []).some((a) => a.date === date);
      if (existing) return s;

      const newEntry = {
        id: `att-${date}-${Date.now()}`,
        date,
        timestamp: Date.now(),
      };

      const nextAttendance = [...(s.attendanceHistory || []), newEntry].sort((a, b) =>
        a.date.localeCompare(b.date)
      );

      // Award +15 XP for showing up
      const gained = 15;
      const lines = [`+15 XP · Gym attendance recorded for ${date}!`];
      const profile = bumpProfile(s.userProfile, gained, lines);
      fireXp(gained, lines);

      return {
        ...s,
        userProfile: profile,
        attendanceHistory: nextAttendance,
      };
    });
  }, [fireXp]);

  /** Remove gym attendance for a date (e.g. accidental tap) */
  const unmarkAttendance = useCallback((date = todayISO()) => {
    setState((s) => ({
      ...s,
      attendanceHistory: (s.attendanceHistory || []).filter((a) => a.date !== date),
    }));
  }, []);

  /** Log standalone cardio (does NOT add XP) */
  const addCardioSession = useCallback((cardioEntry) => {
    setState((s) => ({
      ...s,
      cardioHistory: [
        ...s.cardioHistory,
        {
          id: `cardio-${Date.now()}`,
          date: todayISO(),
          ...cardioEntry,
        },
      ],
    }));
  }, []);

  /**
   * Commit the in-progress session to history and award XP:
   *   +50 session · +20 per core lift at the upper rep limit (all sets)
   *   +100 full 5-day split week
   * Note: Cardio provides 0 XP contribution.
   */
  const commitSession = useCallback(() => {
    const s = stateRef.current;
    const draft = s.activeDraft;
    if (!draft) return { ok: false, reason: 'No active session' };

    const exercises = sanitizeSessionExercises(draft.exercises);

    if (exercises.length === 0 && !draft.cardio) {
      return { ok: false, reason: 'Log at least one set or cardio.' };
    }

    const date = draft.date;
    const lines = [`+50 XP · Session logged — ${draft.splitDay}`];
    let gained = 50;

    for (const lift of CORE_LIFTS) {
      const ex = exercises.find((e) => sameExerciseName(e.name, lift));
      if (!ex) continue;
      const range = parseRepsRange(ex.targetReps);
      if (range && ex.sets.every((set) => set.reps >= range.upper)) {
        gained += 20;
        lines.push(`+20 XP · ${lift} — every set at ${range.upper}+ reps`);
      }
    }

    const prLines = detectSessionPRs(
      exercises,
      s.workoutHistory,
      s.userProfile?.unit || 'kg'
    );
    lines.push(...prLines);

    const session = {
      sessionId: String(Date.now()),
      date,
      splitKey: draft.splitKey,
      splitDay: draft.splitDay,
      exercises,
      cardio: draft.cardio || null,
    };
    const history = [...s.workoutHistory, session];

    const weekKey = isoWeekKey(date);
    const completedSplitWeeks = [...s.completedSplitWeeks];
    let streakWeeks = Number(s.userProfile.streakWeeks) || 0;

    const activeSplitDays = getActiveSplit(s.userProfile);
    if (!completedSplitWeeks.includes(weekKey) && hasFullSplit(history, weekKey, activeSplitDays)) {
      completedSplitWeeks.push(weekKey);
      gained += 100;
      const prevWeekKey = isoWeekKey(addDaysISO(date, -7));
      streakWeeks = completedSplitWeeks.includes(prevWeekKey)
        ? streakWeeks + 1
        : 1;
      lines.push(`+100 XP · Full ${activeSplitDays.length}-day split complete!`);
    }

    // Bug Fix: Preserve streakWeeks in updated userProfile
    const profile = bumpProfile(
      { ...s.userProfile, streakWeeks },
      gained,
      lines
    );

    // If session had cardio, also append to cardio history for standalone tracking
    let nextCardioHistory = s.cardioHistory;
    if (draft.cardio) {
      nextCardioHistory = [
        ...s.cardioHistory,
        {
          id: `cardio-${Date.now()}`,
          date,
          sessionId: session.sessionId,
          ...draft.cardio,
        },
      ];
    }

    setState({
      ...s,
      userProfile: profile,
      workoutHistory: history,
      cardioHistory: nextCardioHistory,
      completedSplitWeeks,
      activeDraft: null,
    });
    fireXp(gained, lines);
    return { ok: true, total: gained, lines, session };
  }, [fireXp]);

  /**
   * Edit an existing committed workout session (sets, weights, reps, exercises, date, cardio).
   * Preserves previously earned XP so fixing typos never penalizes leveling.
   */
  const updateSession = useCallback((sessionId, updatedData) => {
    const s = stateRef.current;
    const existing = s.workoutHistory.find((sess) => sess.sessionId === sessionId);
    if (!existing) return { ok: false, reason: 'Session not found.' };

    const exercises = sanitizeSessionExercises(updatedData?.exercises || []);
    const nextCardio = updatedData?.cardio || null;
    if (exercises.length === 0 && !nextCardio) {
      return { ok: false, reason: 'Log at least one set or cardio entry.' };
    }

    const nextDate = updatedData?.date || existing.date;
    const nextSplitDay = cleanExerciseName(updatedData?.splitDay) || existing.splitDay;

    const updatedSession = {
      ...existing,
      date: nextDate,
      splitDay: nextSplitDay,
      exercises,
      cardio: nextCardio,
    };

    const nextHistory = s.workoutHistory.map((sess) =>
      sess.sessionId === sessionId ? updatedSession : sess
    );

    const existingCardioEntry = (s.cardioHistory || []).find(
      (c) => c.sessionId === sessionId
    );
    const filteredCardio = (s.cardioHistory || []).filter(
      (c) => c.sessionId !== sessionId
    );
    const nextCardioHistory = nextCardio
      ? [
          ...filteredCardio,
          {
            id: existingCardioEntry?.id || `cardio-${Date.now()}`,
            date: nextDate,
            sessionId,
            ...nextCardio,
          },
        ]
      : filteredCardio;

    setState((curr) => ({
      ...curr,
      workoutHistory: nextHistory,
      cardioHistory: nextCardioHistory,
      customExercises: hydrateCustomExercises(
        curr.customExercises,
        nextHistory,
        curr.userProfile?.customSplit
      ),
    }));

    return { ok: true, session: updatedSession };
  }, []);

  /**
   * Add a custom exercise to the user's persistent library (case-insensitive dedupe).
   * Returns { name, created } with the canonical stored name.
   */
  const addCustomExercise = useCallback(({ name, type, equipment, primaryMuscle }) => {
    const cleaned = cleanExerciseName(name);
    if (!cleaned) return { name: '', created: false };

    const s = stateRef.current;
    const fullLib = [...EXERCISE_DATABASE, ...(s.customExercises || [])];
    const existing = findExerciseInLibrary(cleaned, fullLib);
    if (existing) {
      return { name: existing.name, created: false };
    }

    const record = buildCustomExerciseRecord({
      name: cleaned,
      type,
      equipment,
      primaryMuscle,
    });

    setState((curr) => {
      const currFull = [...EXERCISE_DATABASE, ...(curr.customExercises || [])];
      if (findExerciseInLibrary(cleaned, currFull)) return curr;
      return {
        ...curr,
        customExercises: [...(curr.customExercises || []), record],
      };
    });

    return { name: record.name, created: true };
  }, []);

  /** Update a custom exercise's metadata or display name (also renames matching logs). */
  const updateCustomExercise = useCallback((oldName, updates) => {
    const nextCleaned = updates?.name ? cleanExerciseName(updates.name) : cleanExerciseName(oldName);
    if (!nextCleaned) return;

    setState((curr) => {
      const shouldRename = !sameExerciseName(oldName, nextCleaned) || oldName !== nextCleaned;
      const nextHistory = shouldRename
        ? curr.workoutHistory.map((sess) => ({
            ...sess,
            exercises: (sess.exercises || []).map((ex) =>
              sameExerciseName(ex.name, oldName) ? { ...ex, name: nextCleaned } : ex
            ),
          }))
        : curr.workoutHistory;

      const nextDraft =
        shouldRename && curr.activeDraft
          ? {
              ...curr.activeDraft,
              exercises: curr.activeDraft.exercises.map((ex) =>
                sameExerciseName(ex.name, oldName) ? { ...ex, name: nextCleaned } : ex
              ),
            }
          : curr.activeDraft;

      const updatedCustom = (curr.customExercises || []).map((ex) => {
        if (!sameExerciseName(ex.name, oldName)) return ex;
        return {
          ...ex,
          name: nextCleaned,
          type: updates?.type || ex.type,
          equipment: updates?.equipment || ex.equipment,
          primaryMuscles: updates?.primaryMuscle ? [updates.primaryMuscle] : ex.primaryMuscles,
        };
      });

      return {
        ...curr,
        workoutHistory: nextHistory,
        activeDraft: nextDraft,
        customExercises: hydrateCustomExercises(
          updatedCustom,
          nextHistory,
          curr.userProfile?.customSplit
        ),
      };
    });
  }, []);

  /** Remove a custom exercise from the selectable library (historical logs are preserved). */
  const deleteCustomExercise = useCallback((name) => {
    setState((curr) => ({
      ...curr,
      customExercises: (curr.customExercises || []).filter(
        (ex) => !sameExerciseName(ex.name, name)
      ),
    }));
  }, []);

  /**
   * Consolidate or rename one or more exercise name variants across all workout history,
   * active draft, custom split templates, and custom exercise library.
   */
  const renameExerciseInHistory = useCallback((sourceNames, targetName) => {
    const cleanedTarget = cleanExerciseName(targetName);
    if (!cleanedTarget) return;
    const sources = Array.isArray(sourceNames) ? sourceNames : [sourceNames];
    const sourceKeys = new Set(sources.map((n) => normalizeExerciseKey(n)).filter(Boolean));
    if (sourceKeys.size === 0) return;

    setState((curr) => {
      const fullLib = [...EXERCISE_DATABASE, ...(curr.customExercises || [])];
      const canonical = toCanonicalDisplayName(cleanedTarget, fullLib);
      const matchesSource = (n) => sourceKeys.has(normalizeExerciseKey(n));

      const nextHistory = curr.workoutHistory.map((sess) => ({
        ...sess,
        exercises: (sess.exercises || []).map((ex) =>
          matchesSource(ex.name) ? { ...ex, name: canonical } : ex
        ),
      }));

      const nextDraft = curr.activeDraft
        ? {
            ...curr.activeDraft,
            exercises: curr.activeDraft.exercises.map((ex) =>
              matchesSource(ex.name) ? { ...ex, name: canonical } : ex
            ),
          }
        : null;

      const nextCustomSplit = Array.isArray(curr.userProfile?.customSplit)
        ? curr.userProfile.customSplit.map((day) => ({
            ...day,
            exercises: (day.exercises || []).map((ex) =>
              matchesSource(ex.name) ? { ...ex, name: canonical } : ex
            ),
          }))
        : curr.userProfile?.customSplit || null;

      const remainingCustom = (curr.customExercises || []).filter(
        (ex) => !matchesSource(ex.name) || sameExerciseName(ex.name, canonical)
      );

      const nextFavorites = Array.isArray(curr.userProfile?.favoriteExercises)
        ? Array.from(
            new Map(
              curr.userProfile.favoriteExercises
                .map((fav) => (matchesSource(fav) ? canonical : fav))
                .map((fav) => [normalizeExerciseKey(fav), fav])
            ).values()
          )
        : [...CORE_LIFTS];

      return {
        ...curr,
        userProfile: {
          ...curr.userProfile,
          customSplit: nextCustomSplit,
          favoriteExercises: nextFavorites,
        },
        workoutHistory: nextHistory,
        activeDraft: nextDraft,
        customExercises: hydrateCustomExercises(
          remainingCustom,
          nextHistory,
          nextCustomSplit
        ),
      };
    });
  }, []);

  /** Toggle an exercise in the user's Home Page favorites chart list (max 6). */
  const toggleFavoriteExercise = useCallback((exerciseName) => {
    const cleaned = cleanExerciseName(exerciseName);
    if (!cleaned) return { ok: false };

    const s = stateRef.current;
    const current = Array.isArray(s.userProfile?.favoriteExercises)
      ? s.userProfile.favoriteExercises
      : [...CORE_LIFTS];
    const fullLib = [...EXERCISE_DATABASE, ...(s.customExercises || [])];
    const canonical = toCanonicalDisplayName(cleaned, fullLib);
    const exists = current.some((name) => sameExerciseName(name, canonical));

    if (!exists && current.length >= 6) {
      return { ok: false, reason: 'You can pin up to 6 favorite exercises on the Home chart.' };
    }

    const next = exists
      ? current.filter((name) => !sameExerciseName(name, canonical))
      : [...current, canonical];

    setState((curr) => ({
      ...curr,
      userProfile: {
        ...curr.userProfile,
        favoriteExercises: next,
      },
    }));

    return { ok: true, isFavorite: !exists };
  }, []);

  /** Replace the full favorite exercises list directly (e.g. Reset to Core 3). */
  const setFavoriteExercises = useCallback((names) => {
    if (!Array.isArray(names)) return;
    setState((curr) => ({
      ...curr,
      userProfile: {
        ...curr.userProfile,
        favoriteExercises: names.slice(0, 6),
      },
    }));
  }, []);

  /** Select a popular preset split */
  const selectPresetSplit = useCallback((presetKey) => {
    if (!PRESET_SPLITS[presetKey]) return;
    setState((s) => ({
      ...s,
      userProfile: {
        ...s.userProfile,
        activeSplitKey: presetKey,
      },
    }));
  }, []);

  /** Save a customized split routine */
  const saveCustomSplit = useCallback((customDays) => {
    if (!Array.isArray(customDays) || customDays.length === 0) return;
    setState((s) => ({
      ...s,
      userProfile: {
        ...s.userProfile,
        activeSplitKey: 'custom',
        customSplit: customDays,
      },
    }));
  }, []);


  /** Replace the whole state (import / demo). */
  const replaceState = useCallback((next) => {
    setState(withDefaults(next));
    setLastXpEvent(null);
  }, []);

  const resetAll = useCallback(() => {
    clearState();
    setState({ ...DEFAULT_STATE });
    setLastXpEvent(null);
  }, []);

  const loadDemo = useCallback(() => {
    replaceState(buildDemoState());
  }, [replaceState]);

  const activeSplit = getActiveSplit(state.userProfile);
  const allExercises = useMemo(
    () => [...EXERCISE_DATABASE, ...(state.customExercises || [])],
    [state.customExercises]
  );

  const value = {
    state,
    activeSplit,
    allExercises,
    lastXpEvent,
    updateProfile,
    selectPresetSplit,
    saveCustomSplit,
    logBodyweight,
    deleteBodyweightEntry,
    startDraft,
    updateDraft,
    clearDraft,
    addCardioSession,
    markAttendance,
    unmarkAttendance,
    commitSession,
    updateSession,
    addCustomExercise,
    updateCustomExercise,
    deleteCustomExercise,
    renameExerciseInHistory,
    toggleFavoriteExercise,
    setFavoriteExercises,
    replaceState,
    resetAll,
    loadDemo,
  };

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export function useAppState() {
  const ctx = useContext(AppStateContext);
  if (!ctx) throw new Error('useAppState must be used inside <AppStateProvider>');
  return ctx;
}
