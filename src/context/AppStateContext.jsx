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
import { computeUserRank } from '../utils/ranks.js';
import { evaluateEarnedBadges } from '../utils/challengeUtils.js';
import { DEFAULT_PRIVACY, normalizePrivacy } from '../utils/privacy.js';
import {
  collectSplitExerciseNames,
  normalizeImportedSplitDays,
} from '../utils/splitUtils.js';
import {
  levelFromXp,
  xpToReachLevel,
  levelTitle,
  parseRepsRange,
} from '../utils/xp.js';
import { loadState, saveState, clearState } from '../utils/storage.js';
import { buildDemoState } from '../utils/demo.js';
import { onAuthStateChanged } from 'firebase/auth';
import { firebaseAuth, isFirebaseConfigured } from '../services/firebase.js';
import {
  deleteAttendanceFromCloud,
  deleteCardioFromCloud,
  deleteWeightEntryFromCloud,
  deleteWorkoutsFromCloud,
  fetchCommunityExercises,
  fetchFriendLoggedExercises,
  publishCommunityExercise,
  pullCloudState,
  pushFullStateToCloud,
  syncAttendanceToCloud,
  syncCardioEntryToCloud,
  syncProfileToCloud,
  syncWeightEntryToCloud,
  syncWorkoutToCloud,
} from '../services/cloudSync.js';
import {
  hasMeaningfulCloudData,
  hasMeaningfulLocalData,
  mergeImportedState,
  mergeLocalAndCloudState,
  previewImportMerge,
} from '../utils/syncMerge.js';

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
    bio: '',
    primaryGoal: '',
    pinnedPRs: [],
    rankTierIndex: 0,
    rankUpdatedAt: null,
    claimedChallengeBounties: [],
    importedSplitFrom: null,
    badges: [],
    privacy: { ...DEFAULT_PRIVACY },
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

function applyRankAndBadgeProgress(nextState, nowTs = Date.now()) {
  const profile = nextState?.userProfile || {};
  const workouts = Array.isArray(nextState?.workoutHistory)
    ? nextState.workoutHistory
    : [];
  const rank = computeUserRank(profile, workouts);
  const prevTierIndex = Number(profile.rankTierIndex) || 0;
  let nextTierIndex = prevTierIndex;
  let nextRankUpdatedAt =
    Number.isFinite(Number(profile.rankUpdatedAt)) &&
    Number(profile.rankUpdatedAt) > 0
      ? Number(profile.rankUpdatedAt)
      : null;

  if (workouts.length > 0 && rank.tierIndex > prevTierIndex) {
    nextTierIndex = rank.tierIndex;
    nextRankUpdatedAt = nowTs;
  } else if (workouts.length === 0) {
    nextTierIndex = rank.tierIndex;
  }

  const nextProfile = {
    ...profile,
    rankTierIndex: nextTierIndex,
    rankUpdatedAt: nextRankUpdatedAt,
  };

  const evaluatedBadges = evaluateEarnedBadges(
    {
      ...nextState,
      userProfile: nextProfile,
    },
    [],
    nowTs
  );

  return {
    ...nextState,
    userProfile: {
      ...nextProfile,
      badges: evaluatedBadges,
    },
  };
}

function withDefaults(raw) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_STATE };
  const workoutHistory = Array.isArray(raw.workoutHistory)
    ? raw.workoutHistory
        .filter((s) => s && typeof s === 'object')
        .map((s) => ({
          ...s,
          hiddenFromFriends: Boolean(s.hiddenFromFriends),
        }))
    : [];
  const cardioHistory = Array.isArray(raw.cardioHistory) ? raw.cardioHistory : [];
  const weightHistory = Array.isArray(raw.weightHistory) ? raw.weightHistory : [];
  const attendanceHistory = Array.isArray(raw.attendanceHistory) ? raw.attendanceHistory : [];
  const completedSplitWeeks = Array.isArray(raw.completedSplitWeeks)
    ? raw.completedSplitWeeks
    : [];
  const customSplit = Array.isArray(raw.userProfile?.customSplit)
    ? raw.userProfile.customSplit
    : null;
  const rawProfile = raw.userProfile || {};

  const normalizedProfile = {
    ...DEFAULT_STATE.userProfile,
    ...rawProfile,
    unit: rawProfile.unit || 'kg',
    goal: rawProfile.goal || 'Consistent Strength Progression',
    bio: typeof rawProfile.bio === 'string' ? rawProfile.bio.slice(0, 160) : '',
    primaryGoal:
      typeof rawProfile.primaryGoal === 'string'
        ? rawProfile.primaryGoal.slice(0, 60)
        : '',
    pinnedPRs: Array.isArray(rawProfile.pinnedPRs)
      ? rawProfile.pinnedPRs
          .filter((x) => typeof x === 'string' && x.trim())
          .map((x) => x.trim())
          .slice(0, 3)
      : [],
    rankTierIndex:
      rawProfile.rankTierIndex !== undefined &&
      Number.isFinite(Number(rawProfile.rankTierIndex))
        ? Math.max(0, Number(rawProfile.rankTierIndex))
        : 0,
    rankUpdatedAt:
      Number.isFinite(Number(rawProfile.rankUpdatedAt)) &&
      Number(rawProfile.rankUpdatedAt) > 0
        ? Number(rawProfile.rankUpdatedAt)
        : null,
    claimedChallengeBounties: Array.isArray(rawProfile.claimedChallengeBounties)
      ? rawProfile.claimedChallengeBounties.filter(Boolean)
      : [],
    importedSplitFrom:
      rawProfile.importedSplitFrom &&
      typeof rawProfile.importedSplitFrom === 'object' &&
      !Array.isArray(rawProfile.importedSplitFrom)
        ? rawProfile.importedSplitFrom
        : null,
    badges: Array.isArray(rawProfile.badges) ? rawProfile.badges : [],
    privacy: normalizePrivacy(rawProfile.privacy),
    currentWeight:
      rawProfile.currentWeight !== undefined
        ? Number(rawProfile.currentWeight)
        : 73,
    goalWeight:
      rawProfile.goalWeight !== undefined
        ? Number(rawProfile.goalWeight)
        : 75,
    streakWeeks: Number(rawProfile.streakWeeks) || 0,
    activeSplitKey: rawProfile.activeSplitKey || 'preset-pplul',
    customSplit,
    favoriteExercises: Array.isArray(rawProfile.favoriteExercises)
      ? rawProfile.favoriteExercises
      : [...CORE_LIFTS],
  };

  const baseState = {
    ...DEFAULT_STATE,
    ...raw,
    userProfile: normalizedProfile,
    workoutHistory,
    cardioHistory,
    weightHistory,
    attendanceHistory,
    customExercises: hydrateCustomExercises(raw.customExercises, workoutHistory, customSplit),
    completedSplitWeeks,
  };

  return {
    ...baseState,
    userProfile: {
      ...baseState.userProfile,
      badges: evaluateEarnedBadges(baseState),
    },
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
  const [communityExercises, setCommunityExercises] = useState(() => {
    try {
      const raw = localStorage.getItem('cb_community_exercises');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [lastXpEvent, setLastXpEvent] = useState(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  // Offline-first Firebase Auth & Cloud Sync state
  const [authUser, setAuthUser] = useState(null);
  const [authReady, setAuthReady] = useState(!isFirebaseConfigured);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [syncStatus, setSyncStatus] = useState(() =>
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'idle'
  );
  const [syncError, setSyncError] = useState(null);
  const [lastSyncedAt, setLastSyncedAt] = useState(() => {
    try {
      return Number(window.localStorage.getItem('cb_last_synced_at')) || null;
    } catch {
      return null;
    }
  });
  const [pendingMigration, setPendingMigration] = useState(null);

  const authUserRef = useRef(authUser);
  authUserRef.current = authUser;
  const pendingMigrationRef = useRef(pendingMigration);
  pendingMigrationRef.current = pendingMigration;

  // Persist the full payload to localStorage on every change (auto-save).
  useEffect(() => {
    saveState(state);
  }, [state]);

  const markDirty = useCallback((dirty) => {
    try {
      if (dirty) window.localStorage.setItem('cb_sync_dirty', '1');
      else window.localStorage.removeItem('cb_sync_dirty');
    } catch {
      /* no-op */
    }
  }, []);

  const markSyncedNow = useCallback(() => {
    const now = Date.now();
    markDirty(false);
    setLastSyncedAt(now);
    setSyncStatus('synced');
    setSyncError(null);
    try {
      window.localStorage.setItem('cb_last_synced_at', String(now));
    } catch {
      /* no-op */
    }
  }, [markDirty]);

  const runCloudTask = useCallback(
    async (fn) => {
      const user = authUserRef.current;
      if (!isFirebaseConfigured || !user || pendingMigrationRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        markDirty(true);
        setSyncStatus('offline');
        return;
      }
      setSyncStatus('syncing');
      try {
        await fn(user);
        markSyncedNow();
      } catch (err) {
        console.warn('Cloud sync deferred locally:', err);
        markDirty(true);
        setSyncStatus(
          typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'error'
        );
        setSyncError(err?.message || 'Sync deferred');
      }
    },
    [markDirty, markSyncedNow]
  );

  const syncWithCloud = useCallback(
    async (explicitUser = null) => {
      const user = explicitUser || authUserRef.current;
      if (!isFirebaseConfigured || !user || pendingMigrationRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setSyncStatus('offline');
        return;
      }

      setSyncStatus('syncing');
      setSyncError(null);
      try {
        const isDirty = window.localStorage.getItem('cb_sync_dirty') === '1';
        if (isDirty) {
          await pushFullStateToCloud(user.uid, user, stateRef.current);
        }

        const cloudData = await pullCloudState(user.uid);
        if (cloudData?.exists) {
          const merged = mergeLocalAndCloudState(
            stateRef.current,
            cloudData,
            hydrateCustomExercises
          );
          const nextState = withDefaults(merged);
          stateRef.current = nextState;
          setState(nextState);
          if (isDirty) {
            await pushFullStateToCloud(user.uid, user, nextState);
          }
        } else if (hasMeaningfulLocalData(stateRef.current)) {
          await pushFullStateToCloud(user.uid, user, stateRef.current);
        }

        window.localStorage.setItem('cb_migrated_uid', user.uid);
        markSyncedNow();
      } catch (err) {
        console.warn('Background cloud sync failed (local data intact):', err);
        setSyncStatus(
          typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'error'
        );
        setSyncError(err?.message || 'Unable to sync right now');
      }
    },
    [markSyncedNow]
  );

  const handleSignedInUser = useCallback(
    async (user) => {
      if (!user) {
        setPendingMigration(null);
        setSyncStatus(
          typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'idle'
        );
        return;
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setSyncStatus('offline');
        return;
      }

      let migratedUid = null;
      try {
        migratedUid = window.localStorage.getItem('cb_migrated_uid');
      } catch {
        migratedUid = null;
      }

      if (migratedUid === user.uid) {
        await syncWithCloud(user);
        return;
      }

      // First sign-in on this device for this user: check if local data needs migration
      setSyncStatus('syncing');
      try {
        const cloudData = await pullCloudState(user.uid);
        const localHas = hasMeaningfulLocalData(stateRef.current);
        const cloudHas = hasMeaningfulCloudData(cloudData);

        if (!localHas && cloudHas) {
          const merged = mergeLocalAndCloudState(
            stateRef.current,
            cloudData,
            hydrateCustomExercises
          );
          const nextState = withDefaults(merged);
          stateRef.current = nextState;
          setState(nextState);
          window.localStorage.setItem('cb_migrated_uid', user.uid);
          markSyncedNow();
          return;
        }

        if (!localHas && !cloudHas) {
          await pushFullStateToCloud(user.uid, user, stateRef.current);
          window.localStorage.setItem('cb_migrated_uid', user.uid);
          markSyncedNow();
          return;
        }

        // Local device has workouts/progress -> show explicit migration prompt
        setPendingMigration({
          uid: user.uid,
          mode: cloudHas ? 'merge-both' : 'local-to-empty-cloud',
          cloudData,
          localCount: (stateRef.current.workoutHistory || []).length,
          cloudCount: (cloudData?.workoutHistory || []).length,
          localWeightCount: (stateRef.current.weightHistory || []).length,
        });
        setSyncStatus('idle');
      } catch (err) {
        console.warn('Initial account check deferred (offline?):', err);
        setSyncStatus(
          typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'error'
        );
        setSyncError(err?.message || 'Could not reach cloud');
      }
    },
    [markSyncedNow, syncWithCloud]
  );

  const resolveMigration = useCallback(
    async (choice = 'merge') => {
      const user = authUserRef.current;
      const migration = pendingMigrationRef.current;
      if (!user || !migration) return { ok: false };

      setSyncStatus('syncing');
      setSyncError(null);
      try {
        let nextState = stateRef.current;

        if (choice === 'merge') {
          const merged = mergeLocalAndCloudState(
            stateRef.current,
            migration.cloudData || {},
            hydrateCustomExercises
          );
          nextState = withDefaults(merged);
          stateRef.current = nextState;
          setState(nextState);
          await pushFullStateToCloud(user.uid, user, nextState);
        } else if (choice === 'overwrite-cloud') {
          await pushFullStateToCloud(user.uid, user, stateRef.current);
        } else if (choice === 'use-cloud') {
          const cloud = migration.cloudData || {};
          nextState = withDefaults({
            ...DEFAULT_STATE,
            userProfile: cloud.userProfile || { ...DEFAULT_STATE.userProfile },
            workoutHistory: cloud.workoutHistory || [],
            cardioHistory: cloud.cardioHistory || [],
            weightHistory: cloud.weightHistory || [],
            attendanceHistory: cloud.attendanceHistory || [],
            customExercises: cloud.customExercises || [],
            completedSplitWeeks: cloud.completedSplitWeeks || [],
            activeDraft: stateRef.current.activeDraft ?? null,
          });
          stateRef.current = nextState;
          setState(nextState);
        }

        window.localStorage.setItem('cb_migrated_uid', user.uid);
        setPendingMigration(null);
        markSyncedNow();
        return { ok: true };
      } catch (err) {
        setSyncStatus('error');
        setSyncError(err?.message || 'Migration failed');
        return { ok: false, reason: err?.message };
      }
    },
    [markSyncedNow]
  );

  // Listen for Firebase Auth state (non-blocking; resolves from local cache offline)
  useEffect(() => {
    if (!isFirebaseConfigured || !firebaseAuth) {
      setAuthReady(true);
      return undefined;
    }

    const unsub = onAuthStateChanged(firebaseAuth, (user) => {
      const normalized = user
        ? {
            uid: user.uid,
            email: user.email || '',
            displayName: user.displayName || user.email?.split('@')[0] || 'Lifter',
            photoURL: user.photoURL || null,
          }
        : null;
      authUserRef.current = normalized;
      setAuthUser(normalized);
      setAuthReady(true);
      handleSignedInUser(normalized);
    });

    return () => unsub();
  }, [handleSignedInUser]);

  // Listen for online/offline browser transitions and auto-flush pending offline writes
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      if (authUserRef.current) {
        if (pendingMigrationRef.current) {
          handleSignedInUser(authUserRef.current);
        } else {
          syncWithCloud(authUserRef.current);
        }
      }
    };
    const onOffline = () => {
      setIsOnline(false);
      setSyncStatus('offline');
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [handleSignedInUser, syncWithCloud]);

  const fireXp = useCallback((total, lines) => {
    if (total > 0) {
      setLastXpEvent({ id: Date.now(), ts: Date.now(), total, lines });
    }
  }, []);

  /** Update user profile settings (e.g. unit 'kg'/'lbs', personal goal, goalWeight, bio, primaryGoal, pinnedPRs) */
  const updateProfile = useCallback(
    (updates) => {
      if (!updates || typeof updates !== 'object') return;
      const sanitized = { ...updates };
      if (typeof sanitized.bio === 'string') {
        sanitized.bio = sanitized.bio.slice(0, 160);
      }
      if (typeof sanitized.primaryGoal === 'string') {
        sanitized.primaryGoal = sanitized.primaryGoal.slice(0, 60);
      }
      if (Array.isArray(sanitized.pinnedPRs)) {
        sanitized.pinnedPRs = sanitized.pinnedPRs
          .map((x) => cleanExerciseName(x))
          .filter(Boolean)
          .slice(0, 3);
      }
      setState((s) => {
        const nextState = {
          ...s,
          userProfile: { ...s.userProfile, ...sanitized, updatedAt: Date.now() },
        };
        runCloudTask((user) => syncProfileToCloud(user.uid, user, nextState));
        runCloudTask((user) =>
          publishCommunityExercise(
            user.uid,
            nextState.userProfile?.displayName || user.displayName || '',
            record
          )
        );
        return nextState;
      });
      setCommunityExercises((prev) => {
        const key = normalizeExerciseKey(record.name);
        if (prev.some((e) => normalizeExerciseKey(e?.name) === key)) return prev;
        return [...prev, { ...record, community: true }];
      });
    },
    [runCloudTask]
  );

  /** Log or update bodyweight for a given date */
  const logBodyweight = useCallback(
    (weightVal, date = todayISO()) => {
      const weightNum = Number(weightVal);
      if (!weightNum || weightNum <= 0) return;
      setState((s) => {
        const existingIndex = s.weightHistory.findIndex((w) => w.date === date);
        let savedEntry;
        let updatedWeightHistory;
        if (existingIndex >= 0) {
          savedEntry = { ...s.weightHistory[existingIndex], weight: weightNum, updatedAt: Date.now() };
          updatedWeightHistory = s.weightHistory.map((item, idx) =>
            idx === existingIndex ? savedEntry : item
          );
        } else {
          savedEntry = { id: `bw-${date}-${Date.now()}`, date, weight: weightNum, updatedAt: Date.now() };
          updatedWeightHistory = [...s.weightHistory, savedEntry];
        }
        updatedWeightHistory.sort((a, b) => a.date.localeCompare(b.date));
        const nextState = {
          ...s,
          userProfile: {
            ...s.userProfile,
            currentWeight: weightNum,
            updatedAt: Date.now(),
          },
          weightHistory: updatedWeightHistory,
        };
        runCloudTask((user) => syncWeightEntryToCloud(user.uid, user, nextState, savedEntry));
        return nextState;
      });
    },
    [runCloudTask]
  );

  /** Delete a mistaken bodyweight entry from history */
  const deleteBodyweightEntry = useCallback(
    (id) => {
      setState((s) => {
        const removed = s.weightHistory.find((w) => w.id === id);
        const nextHistory = s.weightHistory.filter((w) => w.id !== id);
        const lastEntry = nextHistory[nextHistory.length - 1];
        const nextState = {
          ...s,
          userProfile: {
            ...s.userProfile,
            currentWeight: lastEntry ? lastEntry.weight : s.userProfile.currentWeight,
            updatedAt: Date.now(),
          },
          weightHistory: nextHistory,
        };
        if (removed) {
          runCloudTask((user) => deleteWeightEntryFromCloud(user.uid, user, nextState, removed));
        }
        return nextState;
      });
    },
    [runCloudTask]
  );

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
  const markAttendance = useCallback(
    (date = todayISO()) => {
      setState((s) => {
        const existing = (s.attendanceHistory || []).some((a) => a.date === date);
        if (existing) return s;

        const newEntry = {
          id: `att-${date}-${Date.now()}`,
          date,
          timestamp: Date.now(),
          updatedAt: Date.now(),
        };

        const nextAttendance = [...(s.attendanceHistory || []), newEntry].sort((a, b) =>
          a.date.localeCompare(b.date)
        );

        // Award +15 XP for showing up
        const gained = 15;
        const lines = [`+15 XP · Gym attendance recorded for ${date}!`];
        const profile = { ...bumpProfile(s.userProfile, gained, lines), updatedAt: Date.now() };
        fireXp(gained, lines);

        const nextState = applyRankAndBadgeProgress({
          ...s,
          userProfile: profile,
          attendanceHistory: nextAttendance,
        });
        runCloudTask((user) => syncAttendanceToCloud(user.uid, user, nextState, newEntry));
        return nextState;
      });
    },
    [fireXp, runCloudTask]
  );

  /** Remove gym attendance for a date (e.g. accidental tap) */
  const unmarkAttendance = useCallback(
    (date = todayISO()) => {
      setState((s) => {
        const nextState = {
          ...s,
          attendanceHistory: (s.attendanceHistory || []).filter((a) => a.date !== date),
        };
        runCloudTask((user) => deleteAttendanceFromCloud(user.uid, date));
        return nextState;
      });
    },
    [runCloudTask]
  );

  /** Log standalone cardio (does NOT add XP) */
  const addCardioSession = useCallback(
    (cardioEntry) => {
      setState((s) => {
        const entry = {
          id: `cardio-${Date.now()}`,
          date: todayISO(),
          ...cardioEntry,
          updatedAt: Date.now(),
        };
        const nextState = {
          ...s,
          cardioHistory: [...s.cardioHistory, entry],
        };
        runCloudTask((user) => syncCardioEntryToCloud(user.uid, entry));
        return nextState;
      });
    },
    [runCloudTask]
  );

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
      hiddenFromFriends: Boolean(draft.hiddenFromFriends),
      updatedAt: Date.now(),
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
    const profile = {
      ...bumpProfile({ ...s.userProfile, streakWeeks }, gained, lines),
      updatedAt: Date.now(),
    };

    // If session had cardio, also append to cardio history for standalone tracking
    let nextCardioHistory = s.cardioHistory;
    let linkedCardio = null;
    if (draft.cardio) {
      linkedCardio = {
        id: `cardio-${Date.now()}`,
        date,
        sessionId: session.sessionId,
        ...draft.cardio,
        updatedAt: Date.now(),
      };
      nextCardioHistory = [...s.cardioHistory, linkedCardio];
    }

    const nextState = applyRankAndBadgeProgress({
      ...s,
      userProfile: profile,
      workoutHistory: history,
      cardioHistory: nextCardioHistory,
      completedSplitWeeks,
      activeDraft: null,
    });
    stateRef.current = nextState;
    setState(nextState);
    runCloudTask((user) =>
      syncWorkoutToCloud(user.uid, user, nextState, session, linkedCardio)
    );
    fireXp(gained, lines);
    return { ok: true, total: gained, lines, session };
  }, [fireXp, runCloudTask]);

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
      hiddenFromFriends:
        updatedData?.hiddenFromFriends !== undefined
          ? Boolean(updatedData.hiddenFromFriends)
          : Boolean(existing.hiddenFromFriends),
      updatedAt: Date.now(),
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
    let linkedCardio = null;
    let removedCardioId = null;
    if (nextCardio) {
      linkedCardio = {
        id: existingCardioEntry?.id || `cardio-${Date.now()}`,
        date: nextDate,
        sessionId,
        ...nextCardio,
        updatedAt: Date.now(),
      };
    } else if (existingCardioEntry?.id) {
      removedCardioId = existingCardioEntry.id;
    }
    const nextCardioHistory = linkedCardio
      ? [...filteredCardio, linkedCardio]
      : filteredCardio;

    setState((curr) => {
      const nextState = {
        ...curr,
        workoutHistory: nextHistory,
        cardioHistory: nextCardioHistory,
        customExercises: hydrateCustomExercises(
          curr.customExercises,
          nextHistory,
          curr.userProfile?.customSplit
        ),
      };
      runCloudTask((user) =>
        syncWorkoutToCloud(
          user.uid,
          user,
          nextState,
          updatedSession,
          linkedCardio,
          removedCardioId
        )
      );
      return nextState;
    });

    return { ok: true, session: updatedSession };
  }, [runCloudTask]);

  /**
   * Add a custom exercise to the user's persistent library (case-insensitive dedupe).
   * Returns { name, created } with the canonical stored name.
   */
  const addCustomExercise = useCallback(
    ({ name, type, equipment, primaryMuscle }) => {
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
        const nextState = {
          ...curr,
          customExercises: [...(curr.customExercises || []), record],
        };
        runCloudTask((user) => syncProfileToCloud(user.uid, user, nextState));
        runCloudTask((user) =>
          publishCommunityExercise(
            user.uid,
            nextState.userProfile?.displayName || user.displayName || '',
            record
          )
        );
        return nextState;
      });
      setCommunityExercises((prev) => {
        const key = normalizeExerciseKey(record.name);
        if (prev.some((e) => normalizeExerciseKey(e?.name) === key)) return prev;
        return [...prev, { ...record, community: true }];
      });

      return { name: record.name, created: true };
    },
    [runCloudTask]
  );

  /** Update a custom exercise's metadata or display name (also renames matching logs). */
  const updateCustomExercise = useCallback(
    (oldName, updates) => {
      const nextCleaned = updates?.name
        ? cleanExerciseName(updates.name)
        : cleanExerciseName(oldName);
      if (!nextCleaned) return;

      setState((curr) => {
        const shouldRename =
          !sameExerciseName(oldName, nextCleaned) || oldName !== nextCleaned;
        const nextHistory = shouldRename
          ? curr.workoutHistory.map((sess) => ({
              ...sess,
              updatedAt: Date.now(),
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
            primaryMuscles: updates?.primaryMuscle
              ? [updates.primaryMuscle]
              : ex.primaryMuscles,
          };
        });

        const nextState = {
          ...curr,
          workoutHistory: nextHistory,
          activeDraft: nextDraft,
          customExercises: hydrateCustomExercises(
            updatedCustom,
            nextHistory,
            curr.userProfile?.customSplit
          ),
        };
        runCloudTask((user) =>
          shouldRename
            ? pushFullStateToCloud(user.uid, user, nextState)
            : syncProfileToCloud(user.uid, user, nextState)
        );
        return nextState;
      });
    },
    [runCloudTask]
  );

  /** Remove a custom exercise from the selectable library (historical logs are preserved). */
  const deleteCustomExercise = useCallback(
    (name) => {
      setState((curr) => {
        const nextState = {
          ...curr,
          customExercises: (curr.customExercises || []).filter(
            (ex) => !sameExerciseName(ex.name, name)
          ),
        };
        runCloudTask((user) => syncProfileToCloud(user.uid, user, nextState));
        runCloudTask((user) =>
          publishCommunityExercise(
            user.uid,
            nextState.userProfile?.displayName || user.displayName || '',
            record
          )
        );
        return nextState;
      });
      setCommunityExercises((prev) => {
        const key = normalizeExerciseKey(record.name);
        if (prev.some((e) => normalizeExerciseKey(e?.name) === key)) return prev;
        return [...prev, { ...record, community: true }];
      });
    },
    [runCloudTask]
  );

  /**
   * Consolidate or rename one or more exercise name variants across all workout history,
   * active draft, custom split templates, and custom exercise library.
   */
  const renameExerciseInHistory = useCallback(
    (sourceNames, targetName) => {
      const cleanedTarget = cleanExerciseName(targetName);
      if (!cleanedTarget) return;
      const sources = Array.isArray(sourceNames) ? sourceNames : [sourceNames];
      const sourceKeys = new Set(
        sources.map((n) => normalizeExerciseKey(n)).filter(Boolean)
      );
      if (sourceKeys.size === 0) return;

      setState((curr) => {
        const fullLib = [...EXERCISE_DATABASE, ...(curr.customExercises || [])];
        const canonical = toCanonicalDisplayName(cleanedTarget, fullLib);
        const matchesSource = (n) => sourceKeys.has(normalizeExerciseKey(n));

        const nextHistory = curr.workoutHistory.map((sess) => ({
          ...sess,
          updatedAt: Date.now(),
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

        const nextState = {
          ...curr,
          userProfile: {
            ...curr.userProfile,
            customSplit: nextCustomSplit,
            favoriteExercises: nextFavorites,
            updatedAt: Date.now(),
          },
          workoutHistory: nextHistory,
          activeDraft: nextDraft,
          customExercises: hydrateCustomExercises(
            remainingCustom,
            nextHistory,
            nextCustomSplit
          ),
        };
        runCloudTask((user) => pushFullStateToCloud(user.uid, user, nextState));
        return nextState;
      });
    },
    [runCloudTask]
  );

  /** Toggle an exercise in the user's Home Page favorites chart list (max 6). */
  const toggleFavoriteExercise = useCallback(
    (exerciseName) => {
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
        return {
          ok: false,
          reason: 'You can pin up to 6 favorite exercises on the Home chart.',
        };
      }

      const next = exists
        ? current.filter((name) => !sameExerciseName(name, canonical))
        : [...current, canonical];

      setState((curr) => {
        const nextState = {
          ...curr,
          userProfile: {
            ...curr.userProfile,
            favoriteExercises: next,
            updatedAt: Date.now(),
          },
        };
        runCloudTask((user) => syncProfileToCloud(user.uid, user, nextState));
        runCloudTask((user) =>
          publishCommunityExercise(
            user.uid,
            nextState.userProfile?.displayName || user.displayName || '',
            record
          )
        );
        return nextState;
      });
      setCommunityExercises((prev) => {
        const key = normalizeExerciseKey(record.name);
        if (prev.some((e) => normalizeExerciseKey(e?.name) === key)) return prev;
        return [...prev, { ...record, community: true }];
      });

      return { ok: true, isFavorite: !exists };
    },
    [runCloudTask]
  );

  /** Replace the full favorite exercises list directly (e.g. Reset to Core 3). */
  const setFavoriteExercises = useCallback(
    (names) => {
      if (!Array.isArray(names)) return;
      setState((curr) => {
        const nextState = {
          ...curr,
          userProfile: {
            ...curr.userProfile,
            favoriteExercises: names.slice(0, 6),
            updatedAt: Date.now(),
          },
        };
        runCloudTask((user) => syncProfileToCloud(user.uid, user, nextState));
        runCloudTask((user) =>
          publishCommunityExercise(
            user.uid,
            nextState.userProfile?.displayName || user.displayName || '',
            record
          )
        );
        return nextState;
      });
      setCommunityExercises((prev) => {
        const key = normalizeExerciseKey(record.name);
        if (prev.some((e) => normalizeExerciseKey(e?.name) === key)) return prev;
        return [...prev, { ...record, community: true }];
      });
    },
    [runCloudTask]
  );

  /** Select a popular preset split */
  const selectPresetSplit = useCallback(
    (presetKey) => {
      if (!PRESET_SPLITS[presetKey]) return;
      setState((s) => {
        const nextState = {
          ...s,
          userProfile: {
            ...s.userProfile,
            activeSplitKey: presetKey,
            updatedAt: Date.now(),
          },
        };
        runCloudTask((user) => syncProfileToCloud(user.uid, user, nextState));
        runCloudTask((user) =>
          publishCommunityExercise(
            user.uid,
            nextState.userProfile?.displayName || user.displayName || '',
            record
          )
        );
        return nextState;
      });
      setCommunityExercises((prev) => {
        const key = normalizeExerciseKey(record.name);
        if (prev.some((e) => normalizeExerciseKey(e?.name) === key)) return prev;
        return [...prev, { ...record, community: true }];
      });
    },
    [runCloudTask]
  );

  /** Save a customized split routine */
  const saveCustomSplit = useCallback(
    (customDays) => {
      if (!Array.isArray(customDays) || customDays.length === 0) return;
      setState((s) => {
        const nextState = {
          ...s,
          userProfile: {
            ...s.userProfile,
            activeSplitKey: 'custom',
            customSplit: customDays,
            updatedAt: Date.now(),
          },
          customExercises: hydrateCustomExercises(
            s.customExercises,
            s.workoutHistory,
            customDays
          ),
        };
        runCloudTask((user) => syncProfileToCloud(user.uid, user, nextState));
        runCloudTask((user) =>
          publishCommunityExercise(
            user.uid,
            nextState.userProfile?.displayName || user.displayName || '',
            record
          )
        );
        return nextState;
      });
      setCommunityExercises((prev) => {
        const key = normalizeExerciseKey(record.name);
        if (prev.some((e) => normalizeExerciseKey(e?.name) === key)) return prev;
        return [...prev, { ...record, community: true }];
      });
    },
    [runCloudTask]
  );

  /** Import / clone a friend's training split as the active custom split. */
  const importFriendSplit = useCallback(
    (splitDays, sourceMeta = {}) => {
      const normalizedDays = normalizeImportedSplitDays(splitDays);
      if (normalizedDays.length === 0) {
        return { ok: false, reason: 'No valid exercises found in this split.' };
      }

      const now = Date.now();
      const splitExerciseNames = collectSplitExerciseNames(normalizedDays);
      const importedSplitFrom = {
        uid: sourceMeta?.uid || null,
        displayName: sourceMeta?.displayName || 'Friend',
        handle: sourceMeta?.handle
          ? String(sourceMeta.handle).replace(/^@/, '').toLowerCase()
          : null,
        splitName:
          sourceMeta?.splitName || `${normalizedDays.length}-Day Routine`,
        importedAt: now,
      };

      const curr = stateRef.current;
      const nextState = {
        ...curr,
        userProfile: {
          ...curr.userProfile,
          activeSplitKey: 'custom',
          customSplit: normalizedDays,
          importedSplitFrom,
          updatedAt: now,
        },
        customExercises: hydrateCustomExercises(
          [...(curr.customExercises || []), ...splitExerciseNames],
          curr.workoutHistory,
          normalizedDays
        ),
      };

      stateRef.current = nextState;
      setState(nextState);
      saveState(nextState);
      runCloudTask((user) => syncProfileToCloud(user.uid, user, nextState));

      return {
        ok: true,
        daysCount: normalizedDays.length,
        days: normalizedDays,
      };
    },
    [runCloudTask]
  );

  /** Award bonus XP (e.g. challenge bounty) idempotently when claimKey is provided. */
  const awardBonusXP = useCallback(
    (amount, label = 'Challenge Bounty', claimKey = null) => {
      const xpAmount = Math.max(0, Math.round(Number(amount) || 0));
      if (xpAmount <= 0) {
        return { ok: false, reason: 'Invalid XP amount.' };
      }

      const curr = stateRef.current;
      const existingClaims = Array.isArray(
        curr.userProfile?.claimedChallengeBounties
      )
        ? curr.userProfile.claimedChallengeBounties
        : [];

      if (claimKey && existingClaims.includes(claimKey)) {
        return { ok: false, alreadyClaimed: true, reason: 'Bounty already claimed.' };
      }

      const now = Date.now();
      const lines = [`+${xpAmount} XP · ${label}`];
      const nextClaims = claimKey
        ? Array.from(new Set([...existingClaims, String(claimKey)]))
        : existingClaims;

      const bumped = {
        ...bumpProfile(curr.userProfile, xpAmount, lines),
        claimedChallengeBounties: nextClaims,
        updatedAt: now,
      };

      const nextState = applyRankAndBadgeProgress(
        {
          ...curr,
          userProfile: bumped,
        },
        now
      );

      stateRef.current = nextState;
      setState(nextState);
      saveState(nextState);
      fireXp(xpAmount, lines);
      runCloudTask((user) => syncProfileToCloud(user.uid, user, nextState));

      return { ok: true, amount: xpAmount };
    },
    [fireXp, runCloudTask]
  );

  /** Replace the whole state (import / demo). */
  const replaceState = useCallback(
    (next) => {
      const hydrated = withDefaults(next);
      setState(hydrated);
      setLastXpEvent(null);
      runCloudTask((user) => pushFullStateToCloud(user.uid, user, hydrated));
    },
    [runCloudTask]
  );

  /** Import a JSON backup with either date-override merge or full replacement. */
  const importBackupData = useCallback(
    (parsed, mode = 'merge-override') => {
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, reason: 'Invalid backup payload.' };
      }

      const current = stateRef.current;

      if (mode === 'replace') {
        const hydrated = withDefaults(parsed);
        const nextSessionIds = new Set(
          (hydrated.workoutHistory || []).map((s) => s?.sessionId).filter(Boolean)
        );
        const nextCardioIds = new Set(
          (hydrated.cardioHistory || []).map((c) => c?.id).filter(Boolean)
        );
        const obsoleteSessionIds = Array.from(
          new Set(
            (current?.workoutHistory || [])
              .map((s) => s?.sessionId)
              .filter((id) => id && !nextSessionIds.has(id))
          )
        );
        const obsoleteCardioIds = Array.from(
          new Set(
            (current?.cardioHistory || [])
              .map((c) => c?.id)
              .filter((id) => id && !nextCardioIds.has(id))
          )
        );

        stateRef.current = hydrated;
        setState(hydrated);
        setLastXpEvent(null);
        saveState(hydrated);

        runCloudTask(async (user) => {
          if (obsoleteSessionIds.length > 0) {
            await deleteWorkoutsFromCloud(user.uid, obsoleteSessionIds);
          }
          if (obsoleteCardioIds.length > 0) {
            await deleteCardioFromCloud(user.uid, obsoleteCardioIds);
          }
          await pushFullStateToCloud(user.uid, user, hydrated);
        });

        return {
          ok: true,
          mode: 'replace',
          summary: previewImportMerge(current, parsed),
        };
      }

      const { nextState, replacedSessionIds, replacedCardioIds, summary } =
        mergeImportedState(current, parsed, hydrateCustomExercises);
      const hydrated = withDefaults(nextState);

      stateRef.current = hydrated;
      setState(hydrated);
      setLastXpEvent(null);
      saveState(hydrated);

      runCloudTask(async (user) => {
        if (replacedSessionIds.length > 0) {
          await deleteWorkoutsFromCloud(user.uid, replacedSessionIds);
        }
        if (replacedCardioIds.length > 0) {
          await deleteCardioFromCloud(user.uid, replacedCardioIds);
        }
        await pushFullStateToCloud(user.uid, user, hydrated);
      });

      return {
        ok: true,
        mode: 'merge-override',
        summary,
      };
    },
    [runCloudTask]
  );

  const resetAll = useCallback(() => {
    clearState();
    try {
      window.localStorage.removeItem('cb_sync_dirty');
      window.localStorage.removeItem('cb_migrated_uid');
      window.localStorage.removeItem('cb_last_synced_at');
    } catch {
      /* no-op */
    }
    setPendingMigration(null);
    setState({ ...DEFAULT_STATE });
    setLastXpEvent(null);
  }, []);

  const loadDemo = useCallback(() => {
    replaceState(buildDemoState());
  }, [replaceState]);

  const activeSplit = getActiveSplit(state.userProfile);
  useEffect(() => {
    if (!authUser?.uid || !isOnline || !isFirebaseConfigured) return;
    let cancelled = false;
    Promise.all([
      fetchCommunityExercises(),
      fetchFriendLoggedExercises(authUser.uid),
    ]).then(async ([list, friendLogged]) => {
      if (cancelled) return;
      const remoteList = Array.isArray(list) ? list : [];
      const remoteKeys = new Set(remoteList.map((e) => normalizeExerciseKey(e?.name)));
      const localCustom = Array.isArray(stateRef.current?.customExercises)
        ? stateRef.current.customExercises
        : [];
      const displayName =
        stateRef.current?.userProfile?.displayName || authUser.displayName || '';

      const missing = localCustom.filter((ex) => {
        const key = normalizeExerciseKey(ex?.name);
        return key && !remoteKeys.has(key);
      });

      const merged = [...remoteList];
      if (missing.length > 0) {
        await Promise.all(
          missing.map((ex) => publishCommunityExercise(authUser.uid, displayName, ex))
        );
        for (const ex of missing) {
          merged.push({ ...ex, community: true });
        }
      }
      for (const fEx of Array.isArray(friendLogged) ? friendLogged : []) {
        const key = normalizeExerciseKey(fEx?.name);
        if (key && !merged.some((m) => normalizeExerciseKey(m?.name) === key)) {
          merged.push(fEx);
        }
      }

      if (cancelled || merged.length === 0) return;
      setCommunityExercises(merged);
      try {
        localStorage.setItem('cb_community_exercises', JSON.stringify(merged));
      } catch {
        // ignore storage quota errors
      }
    });
    return () => {
      cancelled = true;
    };
  }, [authUser?.uid, isOnline, state.customExercises?.length]);

  const allExercises = useMemo(() => {
    const base = [...EXERCISE_DATABASE, ...(state.customExercises || [])];
    const seen = new Set(base.map((e) => normalizeExerciseKey(e.name)));
    const extras = [];
    for (const ex of communityExercises) {
      const key = normalizeExerciseKey(ex?.name);
      if (key && !seen.has(key)) {
        seen.add(key);
        extras.push(ex);
      }
    }
    return [...base, ...extras];
  }, [state.customExercises, communityExercises]);

  const value = {
    state,
    activeSplit,
    allExercises,
    lastXpEvent,
    authUser,
    authReady,
    isOnline,
    syncStatus,
    syncError,
    lastSyncedAt,
    pendingMigration,
    isFirebaseConfigured,
    resolveMigration,
    syncWithCloud,
    updateProfile,
    selectPresetSplit,
    saveCustomSplit,
    importFriendSplit,
    awardBonusXP,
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
    importBackupData,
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
