import { addDaysISO, todayISO } from './dates.js';
import { cleanExerciseName, normalizeExerciseKey } from './exerciseMatch.js';
import { calculateE1RM } from './prUtils.js';

export const HIDDEN_LABEL = 'Hidden by user';

export const DEFAULT_PRIVACY = {
  hideWorkouts: false,
  hidePRs: false,
  hideCardio: false,
  hideBodyweight: false,
  hideStreak: false,
};

const KG_TO_LBS = 2.2046226218;

const PRESET_WEEKLY_TARGETS = {
  'preset-pplul': 5,
  'preset-ul-4': 4,
  'preset-ppl-3': 3,
  'preset-ppl-6': 6,
};

/**
 * Normalize a privacy settings object to the 5 boolean flags (open by default).
 */
export function normalizePrivacy(privacy) {
  return {
    hideWorkouts: Boolean(privacy?.hideWorkouts),
    hidePRs: Boolean(privacy?.hidePRs),
    hideCardio: Boolean(privacy?.hideCardio),
    hideBodyweight: Boolean(privacy?.hideBodyweight),
    hideStreak: Boolean(privacy?.hideStreak),
  };
}

/**
 * Deterministic friendship document ID for two user UIDs.
 */
export function getPairId(uidA, uidB) {
  if (!uidA || !uidB) return '';
  const a = String(uidA);
  const b = String(uidB);
  return a < b ? `${a}_${b}` : `${b}_${a}`;
}

/**
 * Normalize a user handle by trimming, stripping leading '@', and lowercasing.
 */
export function normalizeHandle(raw = '') {
  return String(raw || '').trim().replace(/^@+/, '').toLowerCase();
}

/**
 * Parse a friend search input into a friendCode ('CB-XXXX') or normalized handle lookup.
 */
export function parseFriendSearchInput(raw = '') {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  if (/^CB-[A-Z0-9]{4,8}$/i.test(trimmed)) {
    return { type: 'friendCode', value: trimmed.toUpperCase() };
  }
  const handle = normalizeHandle(trimmed);
  if (!handle) return null;
  return { type: 'handle', value: handle };
}

/**
 * Build a HashRouter-compatible friend invite link.
 */
export function buildFriendInviteLink(codeOrHandle = '', originOverride = '') {
  const rawOrigin =
    originOverride ||
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : '');
  const origin = String(rawOrigin || '').replace(/\/+$/, '');
  const cleanToken = String(codeOrHandle || '').trim();
  return cleanToken
    ? `${origin}/#/social?add=${encodeURIComponent(cleanToken)}`
    : `${origin}/#/social`;
}

/**
 * Determine which Firestore collections may be queried for a friend based on their privacy flags.
 */
export function buildFriendFetchPlan(privacy) {
  const p = normalizePrivacy(privacy);
  return {
    fetchWorkouts: !p.hideWorkouts,
    fetchCardio: !p.hideCardio,
    fetchBodyweight: !p.hideBodyweight,
    fetchAttendance: !p.hideWorkouts,
    fetchPRs: !p.hidePRs && !p.hideWorkouts,
  };
}

function extractBucketItems(bucket, fallbackArray) {
  if (Array.isArray(bucket)) return bucket;
  if (bucket && Array.isArray(bucket.items)) return bucket.items;
  if (Array.isArray(fallbackArray)) return fallbackArray;
  return [];
}

function convertWeight(value, fromUnit, toUnit) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  if (!fromUnit || !toUnit || fromUnit === toUnit) return num;
  if (fromUnit === 'kg' && toUnit === 'lbs') {
    return Math.round(num * KG_TO_LBS * 10) / 10;
  }
  if (fromUnit === 'lbs' && toUnit === 'kg') {
    return Math.round((num / KG_TO_LBS) * 10) / 10;
  }
  return num;
}

function convertRawScale(value, fromUnit, toUnit) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  if (!fromUnit || !toUnit || fromUnit === toUnit) return num;
  if (fromUnit === 'kg' && toUnit === 'lbs') return num * KG_TO_LBS;
  if (fromUnit === 'lbs' && toUnit === 'kg') return num / KG_TO_LBS;
  return num;
}

function countActiveDaysInWindow(
  startISO,
  endISO,
  workouts = [],
  attendance = [],
  cardio = []
) {
  const days = new Set();
  const addIfInWindow = (entry) => {
    const d = entry?.date;
    if (typeof d === 'string' && d >= startISO && d <= endISO) {
      days.add(d);
    }
  };
  for (const w of workouts) addIfInWindow(w);
  for (const a of attendance) addIfInWindow(a);
  for (const c of cardio) addIfInWindow(c);
  return days.size;
}

function parseNonNegativeFinite(raw) {
  if (raw === undefined || raw === null || raw === '') return 0;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

function sanitizeSet(s, fallbackSetNumber = 1) {
  if (!s || typeof s !== 'object') return null;
  const weight = parseNonNegativeFinite(s.weight);
  const reps = parseNonNegativeFinite(s.reps);
  if (weight === null || reps === null) return null;
  if (weight === 0 && reps === 0) return null;
  const rawSetNum = Number(s.setNumber);
  const setNumber =
    Number.isFinite(rawSetNum) && rawSetNum > 0
      ? Math.round(rawSetNum)
      : fallbackSetNumber;
  return { setNumber, weight, reps };
}

function sumCardioMinutesInWindow(startISO, endISO, cardio = []) {
  let total = 0;
  for (const c of cardio) {
    const d = c?.date;
    if (typeof d === 'string' && d >= startISO && d <= endISO) {
      const dur = Number(c?.duration);
      if (Number.isFinite(dur) && dur > 0) total += dur;
    }
  }
  return Math.round(total * 10) / 10;
}

function getLatestWeight(logs = []) {
  if (!Array.isArray(logs) || logs.length === 0) return null;
  let best = null;
  for (const entry of logs) {
    const w = Number(entry?.weight);
    if (!Number.isFinite(w) || w <= 0) continue;
    const d = typeof entry?.date === 'string' ? entry.date : '';
    const updated = Number(entry?.updatedAt) || 0;
    if (
      !best ||
      d > best.date ||
      (d === best.date && updated >= best.updatedAt)
    ) {
      best = { weight: w, date: d, updatedAt: updated };
    }
  }
  return best ? best.weight : null;
}

function aggregateExerciseStats(workouts = []) {
  const map = new Map();
  for (const session of workouts) {
    if (!session || !Array.isArray(session.exercises)) continue;
    const seenInSession = new Set();

    for (const ex of session.exercises) {
      const key = normalizeExerciseKey(ex?.name);
      if (!key) continue;
      const sets = Array.isArray(ex?.sets) ? ex.sets : [];
      const validSets = sets
        .map((s, idx) => sanitizeSet(s, idx + 1))
        .filter(Boolean);
      if (validSets.length === 0) continue;

      let entry = map.get(key);
      if (!entry) {
        entry = {
          exerciseName: cleanExerciseName(ex.name),
          exerciseKey: key,
          peakWeight: 0,
          repsAtPeak: 0,
          bestE1RM: 0,
          sessionsCount: 0,
        };
        map.set(key, entry);
      }

      if (!seenInSession.has(key)) {
        seenInSession.add(key);
        entry.sessionsCount += 1;
      }

      for (const s of validSets) {
        const w = s.weight;
        const r = s.reps;
        if (
          w > entry.peakWeight ||
          (w === entry.peakWeight && r > entry.repsAtPeak)
        ) {
          entry.peakWeight = w;
          entry.repsAtPeak = r;
        }
        const e1rm = calculateE1RM(w, r);
        if (Number.isFinite(e1rm) && e1rm > entry.bestE1RM) {
          entry.bestE1RM = e1rm;
        }
      }
    }
  }
  return map;
}

function resolveMyWeeklyTarget(myState) {
  const profile = myState?.userProfile;
  if (
    profile?.activeSplitKey === 'custom' &&
    Array.isArray(profile?.customSplit) &&
    profile.customSplit.length > 0
  ) {
    return profile.customSplit.length;
  }
  if (profile?.activeSplitKey && PRESET_WEEKLY_TARGETS[profile.activeSplitKey]) {
    return PRESET_WEEKLY_TARGETS[profile.activeSplitKey];
  }
  return Number(profile?.weeklyTargetDays) || 5;
}

/**
 * Compute side-by-side comparison metrics between the signed-in user and a friend,
 * strictly enforcing friend privacy flags and per-session `hiddenFromFriends`.
 */
export function computeComparisonMetrics(
  myState,
  friendData,
  friendPublicProfile,
  referenceDateISO = todayISO()
) {
  const refISO =
    typeof referenceDateISO === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(referenceDateISO)
      ? referenceDateISO
      : todayISO();

  const profile = friendPublicProfile || friendData?.publicProfile || {};
  const privacy = normalizePrivacy(profile?.privacy);

  const rawFriendWorkouts = extractBucketItems(
    friendData?.workouts,
    friendData?.workoutHistory
  );
  const rawFriendCardio = extractBucketItems(
    friendData?.cardioLogs,
    friendData?.cardioHistory
  );
  const rawFriendWeights = extractBucketItems(
    friendData?.weightLogs,
    friendData?.weightHistory
  );
  const rawFriendAttendance = extractBucketItems(
    friendData?.attendanceLogs,
    friendData?.attendanceHistory
  );

  const workoutsHidden =
    privacy.hideWorkouts || Boolean(friendData?.workouts?.hidden);
  const cardioHidden =
    privacy.hideCardio || Boolean(friendData?.cardioLogs?.hidden);
  const bodyweightHidden =
    privacy.hideBodyweight || Boolean(friendData?.weightLogs?.hidden);
  const streakHidden =
    privacy.hideStreak || profile?.streakWeeks === HIDDEN_LABEL;
  const prsHidden = privacy.hidePRs || workoutsHidden;

  const myWorkouts = Array.isArray(myState?.workoutHistory)
    ? myState.workoutHistory
    : [];
  const myAttendance = Array.isArray(myState?.attendanceHistory)
    ? myState.attendanceHistory
    : [];
  const myCardio = Array.isArray(myState?.cardioHistory)
    ? myState.cardioHistory
    : [];

  const visibleFriendWorkouts = workoutsHidden
    ? []
    : rawFriendWorkouts.filter((s) => s && s.hiddenFromFriends !== true);
  const visibleFriendAttendance = workoutsHidden ? [] : rawFriendAttendance;
  const visibleFriendCardio = cardioHidden ? [] : rawFriendCardio;

  const weekStart = addDaysISO(refISO, -6);
  const monthStart = addDaysISO(refISO, -29);

  const myTargetPerWeek = Math.max(1, resolveMyWeeklyTarget(myState));
  const friendTargetPerWeek = Math.max(1, Number(profile?.weeklyTargetDays) || 5);
  const myTargetPerMonth = Math.max(1, Math.round((30 / 7) * myTargetPerWeek));
  const friendTargetPerMonth = Math.max(
    1,
    Math.round((30 / 7) * friendTargetPerWeek)
  );

  const myWeeklyDays = countActiveDaysInWindow(
    weekStart,
    refISO,
    myWorkouts,
    myAttendance,
    myCardio
  );
  const myMonthlyDays = countActiveDaysInWindow(
    monthStart,
    refISO,
    myWorkouts,
    myAttendance,
    myCardio
  );

  const myWeeklyMetric = {
    pct: Math.min(100, Math.round((myWeeklyDays / myTargetPerWeek) * 100)),
    activeDays: myWeeklyDays,
    targetDays: myTargetPerWeek,
  };
  const myMonthlyMetric = {
    pct: Math.min(100, Math.round((myMonthlyDays / myTargetPerMonth) * 100)),
    activeDays: myMonthlyDays,
    targetDays: myTargetPerMonth,
  };

  let friendWeeklyMetric = HIDDEN_LABEL;
  let friendMonthlyMetric = HIDDEN_LABEL;
  if (!workoutsHidden) {
    const friendWeeklyDays = countActiveDaysInWindow(
      weekStart,
      refISO,
      visibleFriendWorkouts,
      visibleFriendAttendance,
      visibleFriendCardio
    );
    const friendMonthlyDays = countActiveDaysInWindow(
      monthStart,
      refISO,
      visibleFriendWorkouts,
      visibleFriendAttendance,
      visibleFriendCardio
    );
    friendWeeklyMetric = {
      pct: Math.min(
        100,
        Math.round((friendWeeklyDays / friendTargetPerWeek) * 100)
      ),
      activeDays: friendWeeklyDays,
      targetDays: friendTargetPerWeek,
    };
    friendMonthlyMetric = {
      pct: Math.min(
        100,
        Math.round((friendMonthlyDays / friendTargetPerMonth) * 100)
      ),
      activeDays: friendMonthlyDays,
      targetDays: friendTargetPerMonth,
    };
  }

  const myStreak = Number(myState?.userProfile?.streakWeeks) || 0;
  const friendStreak = streakHidden
    ? HIDDEN_LABEL
    : Number(profile?.streakWeeks) || 0;

  const hasFriendWorkoutsPayload =
    friendData?.workouts !== undefined ||
    friendData?.workoutHistory !== undefined;
  let friendTotalSessions;
  if (workoutsHidden) {
    friendTotalSessions = HIDDEN_LABEL;
  } else if (hasFriendWorkoutsPayload) {
    friendTotalSessions = visibleFriendWorkouts.length;
  } else if (typeof profile?.workoutCount === 'number') {
    friendTotalSessions = profile.workoutCount;
  } else {
    friendTotalSessions = 0;
  }

  const myUnit = myState?.userProfile?.unit === 'lbs' ? 'lbs' : 'kg';
  const explicitFriendUnit =
    profile?.unit === 'lbs' || profile?.unit === 'kg'
      ? profile.unit
      : friendData?.unit === 'lbs' || friendData?.unit === 'kg'
        ? friendData.unit
        : null;
  const effectiveFriendUnit = explicitFriendUnit || myUnit;

  const myWeightFromHistory = getLatestWeight(myState?.weightHistory);
  const myProfileWeight = Number(myState?.userProfile?.currentWeight);
  const myBodyweight =
    myWeightFromHistory !== null
      ? myWeightFromHistory
      : Number.isFinite(myProfileWeight) && myProfileWeight > 0
        ? myProfileWeight
        : null;

  let friendBodyweight = HIDDEN_LABEL;
  let friendBodyweightUnit = null;
  let friendBodyweightInMyUnit = HIDDEN_LABEL;
  if (!bodyweightHidden) {
    const rawBw = getLatestWeight(rawFriendWeights);
    friendBodyweight = rawBw;
    friendBodyweightUnit = effectiveFriendUnit;
    friendBodyweightInMyUnit =
      rawBw !== null
        ? explicitFriendUnit
          ? convertWeight(rawBw, explicitFriendUnit, myUnit)
          : rawBw
        : null;
  }

  const myCardioMinutes = sumCardioMinutesInWindow(weekStart, refISO, myCardio);
  const friendCardioMinutes = cardioHidden
    ? HIDDEN_LABEL
    : sumCardioMinutesInWindow(weekStart, refISO, visibleFriendCardio);

  let sharedExercises = HIDDEN_LABEL;
  if (!prsHidden) {
    const myExMap = aggregateExerciseStats(myWorkouts);
    const friendExMap = aggregateExerciseStats(visibleFriendWorkouts);
    const rows = [];

    for (const [key, myStats] of myExMap.entries()) {
      const frStats = friendExMap.get(key);
      if (!frStats) continue;

      const myE1RM = Math.round(myStats.bestE1RM);
      const frE1RM = Math.round(frStats.bestE1RM);
      const frPeakInMyUnit = explicitFriendUnit
        ? convertWeight(frStats.peakWeight, explicitFriendUnit, myUnit)
        : frStats.peakWeight;
      const frE1RMInMyUnit = Math.round(
        explicitFriendUnit
          ? convertRawScale(frStats.bestE1RM, explicitFriendUnit, myUnit)
          : frStats.bestE1RM
      );

      let leader = 'tie';
      if (myE1RM > 0 || frE1RMInMyUnit > 0) {
        if (myE1RM > frE1RMInMyUnit) leader = 'mine';
        else if (frE1RMInMyUnit > myE1RM) leader = 'friend';
        else if (myStats.peakWeight > frPeakInMyUnit) leader = 'mine';
        else if (frPeakInMyUnit > myStats.peakWeight) leader = 'friend';
      } else if (myStats.peakWeight > 0 || frPeakInMyUnit > 0) {
        if (myStats.peakWeight > frPeakInMyUnit) leader = 'mine';
        else if (frPeakInMyUnit > myStats.peakWeight) leader = 'friend';
      } else if (myStats.repsAtPeak > frStats.repsAtPeak) {
        leader = 'mine';
      } else if (frStats.repsAtPeak > myStats.repsAtPeak) {
        leader = 'friend';
      }

      rows.push({
        exerciseName: myStats.exerciseName || frStats.exerciseName,
        exerciseKey: key,
        mine: {
          peakWeight: myStats.peakWeight,
          repsAtPeak: myStats.repsAtPeak,
          estimated1RM: myE1RM,
          unit: myUnit,
          sessionsCount: myStats.sessionsCount,
        },
        friend: {
          peakWeight: frStats.peakWeight,
          repsAtPeak: frStats.repsAtPeak,
          estimated1RM: frE1RM,
          peakWeightInMyUnit: frPeakInMyUnit,
          estimated1RMInMyUnit: frE1RMInMyUnit,
          unit: effectiveFriendUnit,
          sessionsCount: frStats.sessionsCount,
        },
        leader,
      });
    }

    rows.sort((a, b) => {
      const maxA = Math.max(a.mine.estimated1RM, a.friend.estimated1RMInMyUnit);
      const maxB = Math.max(b.mine.estimated1RM, b.friend.estimated1RMInMyUnit);
      if (maxB !== maxA) return maxB - maxA;
      const peakA = Math.max(a.mine.peakWeight, a.friend.peakWeightInMyUnit);
      const peakB = Math.max(b.mine.peakWeight, b.friend.peakWeightInMyUnit);
      if (peakB !== peakA) return peakB - peakA;
      return a.exerciseName.localeCompare(b.exerciseName);
    });

    sharedExercises = rows;
  }

  return {
    weeklyConsistency: {
      mine: myWeeklyMetric,
      friend: friendWeeklyMetric,
      hidden: workoutsHidden,
    },
    monthlyConsistency: {
      mine: myMonthlyMetric,
      friend: friendMonthlyMetric,
      hidden: workoutsHidden,
    },
    streakWeeks: {
      mine: myStreak,
      friend: friendStreak,
      hidden: streakHidden,
    },
    totalSessions: {
      mine: myWorkouts.length,
      friend: friendTotalSessions,
      hidden: workoutsHidden,
    },
    bodyweight: {
      mine: myBodyweight,
      mineUnit: myUnit,
      friend: friendBodyweight,
      friendUnit: friendBodyweightUnit,
      friendInMyUnit: friendBodyweightInMyUnit,
      hidden: bodyweightHidden,
    },
    weeklyCardioMinutes: {
      mine: myCardioMinutes,
      friend: friendCardioMinutes,
      hidden: cardioHidden,
    },
    sharedExercises,
  };
}

function stripDayPrefix(raw = '') {
  const cleaned = cleanExerciseName(raw);
  if (!cleaned) return '';
  const stripped = cleaned.replace(/^Day\s+\d+\s*[-–:]\s*/i, '').trim();
  return stripped || cleaned;
}

export function normalizeSplitDayKey(raw = '') {
  const stripped = stripDayPrefix(raw);
  return stripped ? stripped.toLowerCase() : '';
}

function sortSessionsDesc(sessions = []) {
  return [...sessions].sort((a, b) => {
    const dateCmp = String(b?.date || '').localeCompare(String(a?.date || ''));
    if (dateCmp !== 0) return dateCmp;
    const updCmp = (Number(b?.updatedAt) || 0) - (Number(a?.updatedAt) || 0);
    if (updCmp !== 0) return updCmp;
    return String(b?.sessionId || '').localeCompare(String(a?.sessionId || ''));
  });
}

function toSessionList(workouts) {
  if (Array.isArray(workouts)) return workouts;
  if (workouts && Array.isArray(workouts.items)) return workouts.items;
  return [];
}

/**
 * Group my workouts and visible friend workouts by normalized split day
 * (e.g. "Day 1 - Push" aligns with "Push").
 */
export function getAvailableSplitDayOptions(
  myWorkouts = [],
  friendWorkouts = [],
  friendPrivacy = DEFAULT_PRIVACY
) {
  const privacy = normalizePrivacy(friendPrivacy);
  const myList = toSessionList(myWorkouts).filter((s) => s && typeof s === 'object');
  const friendList = privacy.hideWorkouts
    ? []
    : toSessionList(friendWorkouts).filter(
        (s) => s && typeof s === 'object' && s.hiddenFromFriends !== true
      );

  const groups = new Map();

  const ensureGroup = (rawLabel) => {
    const fallbackLabel = cleanExerciseName(rawLabel || 'Workout') || 'Workout';
    const key = normalizeSplitDayKey(fallbackLabel) || 'workout';
    const displayLabel = stripDayPrefix(fallbackLabel) || fallbackLabel;
    let entry = groups.get(key);
    if (!entry) {
      entry = {
        key,
        label: displayLabel,
        hasExactUnprefixed: !/^Day\s+\d+\s*[-–:]\s*/i.test(fallbackLabel),
        mySessions: [],
        friendSessions: [],
      };
      groups.set(key, entry);
    } else if (
      !entry.hasExactUnprefixed &&
      !/^Day\s+\d+\s*[-–:]\s*/i.test(fallbackLabel)
    ) {
      entry.label = displayLabel;
      entry.hasExactUnprefixed = true;
    }
    return entry;
  };

  for (const s of myList) {
    const entry = ensureGroup(s.splitDay || 'Workout');
    entry.mySessions.push(s);
  }
  for (const s of friendList) {
    const entry = ensureGroup(s.splitDay || 'Workout');
    entry.friendSessions.push(s);
  }

  const options = Array.from(groups.values()).map((g) => ({
    key: g.key,
    label: g.label,
    mySessions: sortSessionsDesc(g.mySessions),
    friendSessions: sortSessionsDesc(g.friendSessions),
  }));

  options.sort((a, b) => {
    const aBoth = a.mySessions.length > 0 && a.friendSessions.length > 0 ? 1 : 0;
    const bBoth = b.mySessions.length > 0 && b.friendSessions.length > 0 ? 1 : 0;
    if (bBoth !== aBoth) return bBoth - aBoth;

    const aLatest = Math.max(
      a.mySessions[0]?.date ? Date.parse(a.mySessions[0].date) || 0 : 0,
      a.friendSessions[0]?.date ? Date.parse(a.friendSessions[0].date) || 0 : 0
    );
    const bLatest = Math.max(
      b.mySessions[0]?.date ? Date.parse(b.mySessions[0].date) || 0 : 0,
      b.friendSessions[0]?.date ? Date.parse(b.friendSessions[0].date) || 0 : 0
    );
    if (bLatest !== aLatest) return bLatest - aLatest;

    return a.label.localeCompare(b.label);
  });

  return options;
}

/**
 * Find the latest logged session matching a split day key or label.
 */
export function findLatestSessionForSplitDay(
  workouts = [],
  splitDayKeyOrLabel,
  { excludeHidden = false } = {}
) {
  const targetKey = normalizeSplitDayKey(splitDayKeyOrLabel);
  const rawLower = cleanExerciseName(splitDayKeyOrLabel || '').toLowerCase();
  if (!targetKey && !rawLower) return null;

  const list = toSessionList(workouts).filter((s) => {
    if (!s || typeof s !== 'object') return false;
    if (excludeHidden && s.hiddenFromFriends === true) return false;
    const sRaw = cleanExerciseName(s.splitDay || 'Workout').toLowerCase();
    const sKey = normalizeSplitDayKey(s.splitDay || 'Workout');
    return (targetKey && sKey === targetKey) || (rawLower && sRaw === rawLower);
  });

  if (list.length === 0) return null;
  return sortSessionsDesc(list)[0];
}

function summarizeSessionExercises(session) {
  if (!session || !Array.isArray(session.exercises)) {
    return {
      order: [],
      byKey: new Map(),
      totalSets: 0,
      totalVolume: 0,
    };
  }

  const order = [];
  const byKey = new Map();
  let totalSets = 0;
  let totalVolume = 0;

  for (const ex of session.exercises) {
    const rawName = cleanExerciseName(ex?.name || ex?.exerciseName || '');
    const key = normalizeExerciseKey(rawName);
    if (!key) continue;

    const rawSets = Array.isArray(ex?.sets) ? ex.sets : [];
    const validSets = rawSets
      .map((s, idx) => sanitizeSet(s, idx + 1))
      .filter(Boolean);

    if (validSets.length === 0) continue;

    let entry = byKey.get(key);
    if (!entry) {
      entry = {
        exerciseKey: key,
        exerciseName: rawName,
        setsCount: 0,
        sets: [],
        volume: 0,
        maxWeight: 0,
        totalReps: 0,
      };
      byKey.set(key, entry);
      order.push(key);
    }

    for (const s of validSets) {
      const nextSetNum = entry.sets.length + 1;
      entry.sets.push({
        setNumber: nextSetNum,
        weight: s.weight,
        reps: s.reps,
      });
      entry.setsCount += 1;
      const setVol = s.weight * s.reps;
      entry.volume += setVol;
      entry.totalReps += s.reps;
      if (s.weight > entry.maxWeight) {
        entry.maxWeight = s.weight;
      }
      totalSets += 1;
      totalVolume += setVol;
    }
  }

  for (const entry of byKey.values()) {
    entry.volume = Math.round(entry.volume * 10) / 10;
  }

  return {
    order,
    byKey,
    totalSets,
    totalVolume: Math.round(totalVolume * 10) / 10,
  };
}

/**
 * Compute side-by-side session-level comparison across aligned exercises,
 * respecting `hideWorkouts`, `hiddenFromFriends`, and `hidePRs` privacy rules.
 */
export function computeSessionComparison({
  mySession = null,
  friendSession = null,
  myUnit = 'kg',
  friendUnit = null,
  friendPrivacy = DEFAULT_PRIVACY,
} = {}) {
  const unit = myUnit === 'lbs' ? 'lbs' : 'kg';
  const explicitFriendUnit =
    friendUnit === 'lbs' || friendUnit === 'kg' ? friendUnit : null;
  const effectiveFriendUnit = explicitFriendUnit || unit;

  const privacy = normalizePrivacy(friendPrivacy);
  const workoutsHidden =
    privacy.hideWorkouts || friendSession?.hiddenFromFriends === true;
  const prsHidden = privacy.hidePRs || workoutsHidden;

  const mySummary = summarizeSessionExercises(mySession);
  const myMeta = mySession
    ? {
        present: true,
        sessionId: mySession.sessionId || null,
        splitDay: mySession.splitDay || 'Workout',
        date: mySession.date || null,
        exercisesCount: mySummary.order.length,
        totalSets: mySummary.totalSets,
        totalVolume: mySummary.totalVolume,
        totalVolumeInMyUnit: mySummary.totalVolume,
        unit,
      }
    : {
        present: false,
        sessionId: null,
        splitDay: null,
        date: null,
        exercisesCount: 0,
        totalSets: 0,
        totalVolume: 0,
        totalVolumeInMyUnit: 0,
        unit,
      };

  if (workoutsHidden) {
    const friendMeta = {
      hidden: true,
      prsHidden: true,
      present: false,
      label: HIDDEN_LABEL,
      splitDay: HIDDEN_LABEL,
      date: null,
      exercisesCount: HIDDEN_LABEL,
      totalSets: HIDDEN_LABEL,
      totalVolume: HIDDEN_LABEL,
      totalVolumeInMyUnit: HIDDEN_LABEL,
      unit: null,
    };

    const exercises = mySummary.order.map((key) => {
      const m = mySummary.byKey.get(key);
      return {
        exerciseKey: key,
        exerciseName: m.exerciseName,
        mine: {
          setsCount: m.setsCount,
          sets: m.sets,
          volume: m.volume,
          maxWeight: m.maxWeight,
          unit,
        },
        friend: HIDDEN_LABEL,
        leader: null,
      };
    });

    return {
      hidden: true,
      prsHidden: true,
      unit,
      friendUnit: null,
      myMeta,
      friendMeta,
      exercises,
    };
  }

  const frSummary = summarizeSessionExercises(friendSession);
  const frTotalVolumeInMyUnit = explicitFriendUnit
    ? Math.round(
        convertRawScale(frSummary.totalVolume, explicitFriendUnit, unit) * 10
      ) / 10
    : frSummary.totalVolume;

  const unionKeys = [];
  const seenKeys = new Set();
  for (const k of mySummary.order) {
    if (!seenKeys.has(k)) {
      seenKeys.add(k);
      unionKeys.push(k);
    }
  }
  for (const k of frSummary.order) {
    if (!seenKeys.has(k)) {
      seenKeys.add(k);
      unionKeys.push(k);
    }
  }

  if (prsHidden) {
    const friendMeta = friendSession
      ? {
          hidden: false,
          prsHidden: true,
          present: true,
          sessionId: friendSession.sessionId || null,
          splitDay: friendSession.splitDay || 'Workout',
          date: friendSession.date || null,
          exercisesCount: frSummary.order.length,
          totalSets: frSummary.totalSets,
          totalVolume: HIDDEN_LABEL,
          totalVolumeInMyUnit: HIDDEN_LABEL,
          unit: effectiveFriendUnit,
        }
      : {
          hidden: false,
          prsHidden: true,
          present: false,
          sessionId: null,
          splitDay: null,
          date: null,
          exercisesCount: 0,
          totalSets: 0,
          totalVolume: HIDDEN_LABEL,
          totalVolumeInMyUnit: HIDDEN_LABEL,
          unit: effectiveFriendUnit,
        };

    const exercises = unionKeys.map((key) => {
      const m = mySummary.byKey.get(key) || null;
      const f = frSummary.byKey.get(key) || null;
      return {
        exerciseKey: key,
        exerciseName: m?.exerciseName || f?.exerciseName || key,
        mine: m
          ? {
              setsCount: m.setsCount,
              sets: m.sets,
              volume: m.volume,
              maxWeight: m.maxWeight,
              unit,
            }
          : null,
        friend: f
          ? {
              setsCount: f.setsCount,
              sets: HIDDEN_LABEL,
              volume: HIDDEN_LABEL,
              volumeInMyUnit: HIDDEN_LABEL,
              maxWeight: HIDDEN_LABEL,
              maxWeightInMyUnit: HIDDEN_LABEL,
              unit: effectiveFriendUnit,
            }
          : null,
        leader: null,
      };
    });

    return {
      hidden: false,
      prsHidden: true,
      unit,
      friendUnit: effectiveFriendUnit,
      myMeta,
      friendMeta,
      exercises,
    };
  }

  const friendMeta = friendSession
    ? {
        hidden: false,
        prsHidden: false,
        present: true,
        sessionId: friendSession.sessionId || null,
        splitDay: friendSession.splitDay || 'Workout',
        date: friendSession.date || null,
        exercisesCount: frSummary.order.length,
        totalSets: frSummary.totalSets,
        totalVolume: frSummary.totalVolume,
        totalVolumeInMyUnit: frTotalVolumeInMyUnit,
        unit: effectiveFriendUnit,
      }
    : {
        hidden: false,
        prsHidden: false,
        present: false,
        sessionId: null,
        splitDay: null,
        date: null,
        exercisesCount: 0,
        totalSets: 0,
        totalVolume: 0,
        totalVolumeInMyUnit: 0,
        unit: effectiveFriendUnit,
      };

  const exercises = unionKeys.map((key) => {
    const m = mySummary.byKey.get(key) || null;
    const f = frSummary.byKey.get(key) || null;

    const mineObj = m
      ? {
          setsCount: m.setsCount,
          sets: m.sets,
          volume: m.volume,
          maxWeight: m.maxWeight,
          unit,
        }
      : null;

    let friendObj = null;
    if (f) {
      const fMaxInMyUnit = explicitFriendUnit
        ? convertWeight(f.maxWeight, explicitFriendUnit, unit)
        : f.maxWeight;
      const fVolInMyUnit = explicitFriendUnit
        ? Math.round(
            convertRawScale(f.volume, explicitFriendUnit, unit) * 10
          ) / 10
        : f.volume;
      friendObj = {
        setsCount: f.setsCount,
        sets: f.sets,
        volume: f.volume,
        volumeInMyUnit: fVolInMyUnit,
        maxWeight: f.maxWeight,
        maxWeightInMyUnit: fMaxInMyUnit,
        unit: effectiveFriendUnit,
      };
    }

    let leader = null;
    if (m && friendObj) {
      if (m.volume > 0 || friendObj.volumeInMyUnit > 0) {
        if (m.volume > friendObj.volumeInMyUnit) leader = 'mine';
        else if (friendObj.volumeInMyUnit > m.volume) leader = 'friend';
        else if (m.maxWeight > friendObj.maxWeightInMyUnit) leader = 'mine';
        else if (friendObj.maxWeightInMyUnit > m.maxWeight) leader = 'friend';
        else leader = 'tie';
      } else if (m.totalReps > f.totalReps) {
        leader = 'mine';
      } else if (f.totalReps > m.totalReps) {
        leader = 'friend';
      } else {
        leader = 'tie';
      }
    }

    return {
      exerciseKey: key,
      exerciseName: m?.exerciseName || f?.exerciseName || key,
      mine: mineObj,
      friend: friendObj,
      leader,
    };
  });

  return {
    hidden: false,
    prsHidden: false,
    unit,
    friendUnit: effectiveFriendUnit,
    myMeta,
    friendMeta,
    exercises,
  };
}
