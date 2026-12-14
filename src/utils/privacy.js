import { PRESET_SPLITS } from '../data/exercises.js';
import {
  computeBestBig3TotalKg,
  computeDotsScore,
  computePeriodImprovementPct,
  computeUserRank,
  extractTopPRs,
  generateFriendCode,
  resolvePinnedPRs,
} from './ranks.js';

const KG_TO_LBS = 2.20462;

export const HIDDEN_LABEL = 'Hidden by user';

export const DEFAULT_PRIVACY = Object.freeze({
  hideWorkouts: false,
  hidePRs: false,
  hideCardio: false,
  hideBodyweight: false,
  hideStreak: false,
});

const CATEGORY_KEY_MAP = {
  hideworkouts: 'hideWorkouts',
  workouts: 'hideWorkouts',
  workout: 'hideWorkouts',
  hideprs: 'hidePRs',
  prs: 'hidePRs',
  pr: 'hidePRs',
  topprs: 'hidePRs',
  hidecardio: 'hideCardio',
  cardio: 'hideCardio',
  hidebodyweight: 'hideBodyweight',
  bodyweight: 'hideBodyweight',
  weight: 'hideBodyweight',
  hidestreak: 'hideStreak',
  streak: 'hideStreak',
  streaks: 'hideStreak',
};

/**
 * Normalize a privacy settings object with all 5 flags defaulting to false (open by default).
 */
export function normalizePrivacy(privacy) {
  const src =
    privacy && typeof privacy === 'object' && !Array.isArray(privacy) ? privacy : {};
  return {
    hideWorkouts: Boolean(src.hideWorkouts),
    hidePRs: Boolean(src.hidePRs),
    hideCardio: Boolean(src.hideCardio),
    hideBodyweight: Boolean(src.hideBodyweight),
    hideStreak: Boolean(src.hideStreak),
  };
}

/**
 * Check whether a privacy category (full key or short alias, case-insensitive) is hidden.
 */
export function isCategoryHidden(privacy, category) {
  if (!category || typeof category !== 'string') return false;
  const canonical = CATEGORY_KEY_MAP[category.trim().toLowerCase()];
  if (!canonical) return false;
  const norm = normalizePrivacy(privacy);
  return Boolean(norm[canonical]);
}

/**
 * Return HIDDEN_LABEL when hidden, otherwise return value unchanged (preserving 0).
 */
export function maskMetricValue(value, isHidden) {
  return isHidden ? HIDDEN_LABEL : value;
}

/**
 * Mask a workout session for friend viewing based on session.hiddenFromFriends and privacy flags.
 */
export function maskWorkoutSessionForFriend(session, privacy) {
  if (!session || typeof session !== 'object') return null;

  const norm = normalizePrivacy(privacy);
  if (session.hiddenFromFriends === true || norm.hideWorkouts) {
    return {
      sessionId: session.sessionId ?? null,
      date: session.date ?? null,
      hidden: true,
      hiddenFromFriends: true,
      label: HIDDEN_LABEL,
      splitDay: HIDDEN_LABEL,
      exercises: [],
      cardio: null,
    };
  }

  const hasCardio = Boolean(session.cardio);
  return {
    ...session,
    hidden: false,
    hiddenFromFriends: false,
    exercises: Array.isArray(session.exercises) ? session.exercises : [],
    cardio: norm.hideCardio ? null : session.cardio ?? null,
    cardioHidden: Boolean(hasCardio && norm.hideCardio),
  };
}

/**
 * Mask a public profile for friend display, unconditionally stripping private weight fields.
 */
export function maskProfileForFriend(publicProfile) {
  if (!publicProfile || typeof publicProfile !== 'object') return null;

  const {
    currentWeight: _cw,
    goalWeight: _gw,
    weightHistory: _wh,
    ...safeRest
  } = publicProfile;

  const privacy = normalizePrivacy(publicProfile.privacy);

  return {
    ...safeRest,
    privacy,
    streakWeeks: maskMetricValue(publicProfile.streakWeeks ?? 0, privacy.hideStreak),
    workoutCount: maskMetricValue(publicProfile.workoutCount ?? 0, privacy.hideWorkouts),
    topPRs:
      privacy.hidePRs || privacy.hideWorkouts
        ? []
        : Array.isArray(publicProfile.topPRs)
          ? publicProfile.topPRs
          : [],
    pinnedPRs:
      privacy.hidePRs || privacy.hideWorkouts
        ? []
        : Array.isArray(publicProfile.pinnedPRs)
          ? publicProfile.pinnedPRs
          : [],
    activeSplit: privacy.hideWorkouts ? null : (publicProfile.activeSplit ?? null),
    dotsScore:
      privacy.hideBodyweight || privacy.hideWorkouts || privacy.hidePRs
        ? null
        : (publicProfile.dotsScore ?? null),
    improvementPct:
      privacy.hideWorkouts || privacy.hidePRs
        ? null
        : (publicProfile.improvementPct ?? null),
    rankUpdatedAt: privacy.hideWorkouts ? null : (publicProfile.rankUpdatedAt ?? null),
    lastActiveAt: privacy.hideWorkouts ? null : (publicProfile.lastActiveAt ?? null),
    topPRsLabel: privacy.hidePRs || privacy.hideWorkouts ? HIDDEN_LABEL : null,
    cardioLabel: privacy.hideCardio ? HIDDEN_LABEL : null,
    bodyweightLabel: privacy.hideBodyweight ? HIDDEN_LABEL : null,
  };
}

function resolveSplitMetaForPublicProfile(profile = {}) {
  const rawKey =
    typeof profile.activeSplitKey === 'string' && profile.activeSplitKey.trim()
      ? profile.activeSplitKey.trim()
      : 'preset-pplul';

  let days = [];
  let splitName = '';

  if (
    rawKey === 'custom' &&
    Array.isArray(profile.customSplit) &&
    profile.customSplit.length > 0
  ) {
    days = profile.customSplit;
    splitName = String(
      profile.importedSplitFrom?.splitName ||
        profile.customSplitName ||
        'Custom Split'
    )
      .trim()
      .slice(0, 80);
  } else {
    const preset = PRESET_SPLITS[rawKey] || PRESET_SPLITS['preset-pplul'];
    days = Array.isArray(preset?.days) ? preset.days : [];
    splitName = preset?.short || preset?.name || '5-Day PPLUL';
  }

  const sanitizedDays = days
    .filter((d) => d && typeof d === 'object')
    .slice(0, 7)
    .map((d, idx) => ({
      key: String(d.key || `day-${idx + 1}`),
      day: Number(d.day) || idx + 1,
      label: String(d.label || `Day ${idx + 1}`),
      short: String(d.short || d.label || `Day ${idx + 1}`),
      focus: String(d.focus || ''),
      exercises: Array.isArray(d.exercises)
        ? d.exercises
            .filter((ex) => ex && typeof ex.name === 'string' && ex.name.trim())
            .map((ex) => ({
              name: ex.name.trim(),
              targetReps: String(ex.targetReps || '8-12'),
              sets: Math.min(10, Math.max(1, Math.round(Number(ex.sets) || 3))),
            }))
        : [],
    }));

  const weeklyTargetDays = Math.min(
    7,
    Math.max(1, sanitizedDays.length || Number(profile.weeklyTargetDays) || 5)
  );

  return {
    activeSplitKey: rawKey,
    splitName: splitName || 'Training Split',
    weeklyTargetDays,
    activeSplit: sanitizedDays,
  };
}

function resolveLatestBodyweightKg(profile = {}, weightHistory = [], unit = 'kg') {
  const logs = Array.isArray(weightHistory) ? weightHistory : [];
  let best = null;
  for (const entry of logs) {
    const w = Number(entry?.weight);
    if (!Number.isFinite(w) || w <= 0) continue;
    const d = typeof entry?.date === 'string' ? entry.date : '';
    const upd = Number(entry?.updatedAt) || 0;
    if (!best || d > best.date || (d === best.date && upd >= best.updatedAt)) {
      best = { weight: w, date: d, updatedAt: upd };
    }
  }

  const rawWeight =
    best !== null
      ? best.weight
      : Number.isFinite(Number(profile.currentWeight)) &&
          Number(profile.currentWeight) > 0
        ? Number(profile.currentWeight)
        : null;

  if (rawWeight === null || rawWeight <= 0) return null;
  return unit === 'lbs' ? rawWeight / KG_TO_LBS : rawWeight;
}

function resolveLastActiveAt(visibleWorkouts = [], attendanceHistory = [], profile = {}) {
  let maxDate = '';
  for (const s of visibleWorkouts) {
    if (typeof s?.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(s.date)) {
      const d = s.date.slice(0, 10);
      if (d > maxDate) maxDate = d;
    }
  }
  for (const a of Array.isArray(attendanceHistory) ? attendanceHistory : []) {
    if (!a || a.hiddenFromFriends === true) continue;
    if (typeof a.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(a.date)) {
      const d = a.date.slice(0, 10);
      if (d > maxDate) maxDate = d;
    }
  }
  if (maxDate) {
    const parsed = Date.parse(`${maxDate}T12:00:00Z`);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  const updated = Number(profile.updatedAt);
  return Number.isFinite(updated) && updated > 0 ? updated : null;
}

/**
 * Build a privacy-scrubbed publicProfiles/{uid} Firestore payload.
 * Never includes currentWeight, goalWeight, or weightHistory.
 */
export function buildPublicProfilePayload(uid, user = {}, appState = {}) {
  const profile = appState?.userProfile || {};
  const workoutHistory = Array.isArray(appState?.workoutHistory)
    ? appState.workoutHistory
    : [];
  const attendanceHistory = Array.isArray(appState?.attendanceHistory)
    ? appState.attendanceHistory
    : [];
  const weightHistory = Array.isArray(appState?.weightHistory)
    ? appState.weightHistory
    : [];
  const privacy = normalizePrivacy(profile.privacy);
  const unit = profile.unit === 'lbs' ? 'lbs' : 'kg';
  const resolvedUid = uid || user?.uid || '';
  const rank = computeUserRank(profile, workoutHistory);
  const visibleWorkouts = workoutHistory.filter(
    (s) => s && s.hiddenFromFriends !== true
  );

  const displayName =
    profile.displayName ||
    user?.displayName ||
    user?.email?.split('@')[0] ||
    'Lifter';

  const splitMeta = resolveSplitMetaForPublicProfile(profile);
  const prsHidden = privacy.hidePRs || privacy.hideWorkouts;
  const dotsHidden = privacy.hideBodyweight || privacy.hideWorkouts || privacy.hidePRs;

  const bwKg = dotsHidden ? null : resolveLatestBodyweightKg(profile, weightHistory, unit);
  const big3TotalKg = dotsHidden ? 0 : computeBestBig3TotalKg(visibleWorkouts, unit);

  return {
    uid: resolvedUid,
    displayName,
    photoURL: user?.photoURL || profile.photoURL || null,
    handle: profile.handle || null,
    friendCode: profile.friendCode || generateFriendCode(resolvedUid),
    bio: typeof profile.bio === 'string' ? profile.bio.trim().slice(0, 160) : '',
    primaryGoal:
      typeof profile.primaryGoal === 'string'
        ? profile.primaryGoal.trim().slice(0, 60)
        : '',
    unit,
    currentLevel: Number(profile.currentLevel) || 1,
    currentXP: Number(profile.currentXP) || 0,
    rankTier: rank.tierName,
    rankTierIndex: rank.tierIndex,
    rankUpdatedAt: privacy.hideWorkouts ? null : (Number(profile.rankUpdatedAt) || null),
    streakWeeks: privacy.hideStreak ? null : Number(profile.streakWeeks) || 0,
    workoutCount: privacy.hideWorkouts ? null : visibleWorkouts.length,
    topPRs: prsHidden
      ? []
      : extractTopPRs(workoutHistory, profile.favoriteExercises, unit),
    pinnedPRs: prsHidden
      ? []
      : resolvePinnedPRs(
          workoutHistory,
          profile.pinnedPRs,
          profile.favoriteExercises,
          unit,
          3
        ),
    activeSplitKey: splitMeta.activeSplitKey,
    splitName: splitMeta.splitName,
    weeklyTargetDays: splitMeta.weeklyTargetDays,
    activeSplit: privacy.hideWorkouts ? null : splitMeta.activeSplit,
    dotsScore: dotsHidden ? null : computeDotsScore(big3TotalKg, bwKg),
    improvementPct: prsHidden
      ? null
      : computePeriodImprovementPct(visibleWorkouts, 'weekly'),
    lastActiveAt: privacy.hideWorkouts
      ? null
      : resolveLastActiveAt(visibleWorkouts, attendanceHistory, profile),
    privacy,
    badges: Array.isArray(profile.badges) ? profile.badges : [],
    updatedAt: Date.now(),
  };
}
