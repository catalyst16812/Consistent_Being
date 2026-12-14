// Pure domain logic for Phase 3: Private Friend Groups, Activity Feed Privacy,
// and Weekly / Monthly Group Leaderboards.
// Zero external imports — runnable in both Vite/browser and Node (`node --test`).

import {
  computeBestBig3TotalKg,
  computeDotsScore,
  computePeriodImprovementPct,
} from './ranks.js';

export const HIDDEN_LABEL = 'Hidden by user';

export const LEADERBOARD_METRICS = ['consistency', 'xp', 'streak', 'sessions'];

export const HYBRID_LEADERBOARD_METRICS = [
  'consistency',
  'xp',
  'streak',
  'sessions',
  'relative_strength',
  'improvement',
];

export const LEADERBOARD_PERIODS = ['weekly', 'monthly'];

export const GROUP_KUDO_EMOJIS = ['🔥', '💪', '👏'];

export const MAX_GROUP_MEMBERS = 25;

export const DEFAULT_NUDGE_MIN_INACTIVE_DAYS = 3;

export const DEFAULT_NUDGE_COOLDOWN_MS = 24 * 60 * 60 * 1000;

const KG_TO_LBS = 2.20462;

export const DEFAULT_PRIVACY = {
  hideWorkouts: false,
  hidePRs: false,
  hideCardio: false,
  hideBodyweight: false,
  hideStreak: false,
};

const CORE_LIFT_KEYS = new Set([
  'flat barbell bench press',
  'barbell deadlift',
  'barbell squat',
]);

// --- Pure UTC Calendar Date Helpers ('YYYY-MM-DD') ---

function parseISOParts(iso) {
  if (typeof iso !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() + 1 !== month ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function formatUTCParts(d) {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function localTodayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysISO(iso, deltaDays) {
  const parts = parseISOParts(iso);
  if (!parts) return localTodayISO();
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + deltaDays));
  return formatUTCParts(d);
}

function weekStartISO(iso) {
  const parts = parseISOParts(iso);
  if (!parts) return weekStartISO(localTodayISO());
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const diff = (d.getUTCDay() + 6) % 7; // Mon = 0 .. Sun = 6
  d.setUTCDate(d.getUTCDate() - diff);
  return formatUTCParts(d);
}

function isoWeekKey(iso) {
  const parts = parseISOParts(iso);
  if (!parts) return '';
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const diff = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - diff + 3); // Thursday of ISO week
  const year = d.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(year, 0, 4));
  const ftDiff = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - ftDiff + 3);
  const week = 1 + Math.round((d.getTime() - firstThursday.getTime()) / (7 * 86400000));
  return `${year}-W${String(week).padStart(2, '0')}`;
}

function weekStartOfIsoWeekKey(weekKey) {
  if (typeof weekKey !== 'string') return null;
  const match = /^(\d{4})-W(\d{2})$/.exec(weekKey.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const week = Number(match[2]);
  if (week < 1 || week > 53) return null;
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Diff = (jan4.getUTCDay() + 6) % 7;
  const week1Mon = new Date(Date.UTC(year, 0, 4 - jan4Diff));
  week1Mon.setUTCDate(week1Mon.getUTCDate() + (week - 1) * 7);
  return formatUTCParts(week1Mon);
}

function parseRepsRange(range) {
  const m = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(range || '');
  if (!m) return null;
  return { lower: Number(m[1]), upper: Number(m[2]) };
}

function isFiniteNonNullNumber(val) {
  return val !== null && val !== undefined && val !== '' && typeof val !== 'boolean' && Number.isFinite(Number(val));
}

function computeSessionXP(session) {
  if (isFiniteNonNullNumber(session?.xpEarned)) {
    return Math.max(0, Math.round(Number(session.xpEarned)));
  }
  let earned = 50;
  const exercises = Array.isArray(session?.exercises) ? session.exercises : [];
  for (const ex of exercises) {
    const key = String(ex?.name || '').trim().toLowerCase();
    if (!CORE_LIFT_KEYS.has(key)) continue;
    const range = parseRepsRange(ex?.targetReps);
    if (!range) continue;
    const sets = Array.isArray(ex?.sets) ? ex.sets : [];
    if (sets.length > 0 && sets.every((s) => Number(s?.reps) >= range.upper)) {
      earned += 20;
    }
  }
  return earned;
}

// --- Public Privacy & Range Helpers ---

/**
 * Normalize privacy settings (open by default; all flags default to false).
 */
export function normalizePrivacy(privacy) {
  const src = privacy && typeof privacy === 'object' ? privacy : {};
  return {
    hideWorkouts: Boolean(src.hideWorkouts),
    hidePRs: Boolean(src.hidePRs),
    hideCardio: Boolean(src.hideCardio),
    hideBodyweight: Boolean(src.hideBodyweight),
    hideStreak: Boolean(src.hideStreak),
  };
}

/**
 * Compute inclusive [start, end] ISO date window for 'weekly' (Mon-Sun)
 * or 'monthly' (trailing 30 days matching src/utils/dates.js getRangeCutoffISO('1M')).
 */
export function getLeaderboardDateRange(period = 'weekly', referenceDateISO) {
  const normalizedPeriod = period === 'monthly' ? 'monthly' : 'weekly';
  const ref = parseISOParts(referenceDateISO) ? referenceDateISO.trim() : localTodayISO();

  if (normalizedPeriod === 'monthly') {
    return {
      period: 'monthly',
      referenceDateISO: ref,
      start: addDaysISO(ref, -30),
      end: ref,
    };
  }

  const start = weekStartISO(ref);
  return {
    period: 'weekly',
    referenceDateISO: ref,
    start,
    end: addDaysISO(start, 6),
  };
}

/**
 * Compute privacy-aware period metrics for one group member snapshot.
 * Accepts full user/friend snapshots (with workoutHistory/attendanceHistory)
 * or lightweight publicProfiles snapshots.
 */
export function computeMemberPeriodStats(snapshot = {}, { period = 'weekly', referenceDateISO } = {}) {
  const snap = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const range = getLeaderboardDateRange(period, referenceDateISO);
  const privacy = normalizePrivacy(snap.privacy ?? snap.userProfile?.privacy);

  const rawTarget =
    snap.weeklyTarget ??
    snap.splitTargetDays ??
    snap.userProfile?.weeklyTarget ??
    (Array.isArray(snap.activeSplit) ? snap.activeSplit.length : undefined) ??
    (Array.isArray(snap.customSplit) ? snap.customSplit.length : undefined) ??
    (Array.isArray(snap.userProfile?.customSplit) ? snap.userProfile.customSplit.length : undefined) ??
    5;
  const weeklyTarget = isFiniteNonNullNumber(rawTarget)
    ? Math.min(7, Math.max(1, Math.round(Number(rawTarget))))
    : 5;

  const workoutHistory = Array.isArray(snap.workoutHistory)
    ? snap.workoutHistory
    : Array.isArray(snap.workouts)
      ? snap.workouts
      : null;

  const attendanceHistory = Array.isArray(snap.attendanceHistory)
    ? snap.attendanceHistory
    : Array.isArray(snap.attendanceLogs)
      ? snap.attendanceLogs
      : null;

  const completedSplitWeeks = Array.isArray(snap.completedSplitWeeks)
    ? snap.completedSplitWeeks
    : Array.isArray(snap.userProfile?.completedSplitWeeks)
      ? snap.userProfile.completedSplitWeeks
      : [];

  const visibleSessions = workoutHistory
    ? workoutHistory.filter(
        (s) =>
          s &&
          typeof s.date === 'string' &&
          s.date >= range.start &&
          s.date <= range.end &&
          s.hiddenFromFriends !== true
      )
    : [];

  const visibleAttendanceDates = new Set(
    (attendanceHistory || [])
      .filter(
        (a) =>
          a &&
          typeof a.date === 'string' &&
          a.date >= range.start &&
          a.date <= range.end &&
          a.hiddenFromFriends !== true
      )
      .map((a) => a.date)
  );

  // 1. Sessions
  const explicitSessions =
    range.period === 'weekly'
      ? (snap.weeklySessions ?? snap.periodSessions ?? snap.sessions)
      : (snap.monthlySessions ?? snap.periodSessions ?? snap.sessions);

  let sessions;
  if (
    privacy.hideWorkouts ||
    snap.workoutCount === null ||
    explicitSessions === HIDDEN_LABEL ||
    snap.sessions === HIDDEN_LABEL
  ) {
    sessions = HIDDEN_LABEL;
  } else if (workoutHistory !== null) {
    sessions = visibleSessions.length;
  } else if (isFiniteNonNullNumber(explicitSessions)) {
    sessions = Math.max(0, Math.round(Number(explicitSessions)));
  } else if (isFiniteNonNullNumber(snap.workoutCount)) {
    sessions = Math.max(0, Math.round(Number(snap.workoutCount)));
  } else {
    sessions = 0;
  }

  // 2. Consistency (%)
  const explicitConsistency =
    range.period === 'weekly'
      ? (snap.weeklyConsistency ?? snap.periodConsistency ?? snap.consistency)
      : (snap.monthlyConsistency ?? snap.periodConsistency ?? snap.consistency);

  let consistency;
  if (
    privacy.hideWorkouts ||
    snap.workoutCount === null ||
    explicitConsistency === HIDDEN_LABEL ||
    snap.consistency === HIDDEN_LABEL
  ) {
    consistency = HIDDEN_LABEL;
  } else if (workoutHistory !== null || attendanceHistory !== null) {
    const uniqueDays = new Set([
      ...visibleSessions.map((s) => s.date),
      ...visibleAttendanceDates,
    ]);
    const denom = range.period === 'weekly' ? weeklyTarget : weeklyTarget * 4;
    consistency = Math.min(100, Math.round((uniqueDays.size / denom) * 100));
  } else if (isFiniteNonNullNumber(explicitConsistency)) {
    consistency = Math.min(100, Math.max(0, Math.round(Number(explicitConsistency))));
  } else {
    consistency = 0;
  }

  // 3. Period XP
  const explicitPeriodXP =
    range.period === 'weekly'
      ? (snap.weeklyXP ?? snap.periodXP ?? snap.xpEarned ?? snap.xp)
      : (snap.monthlyXP ?? snap.periodXP ?? snap.xpEarned ?? snap.xp);

  let xp;
  if (
    privacy.hideWorkouts ||
    explicitPeriodXP === HIDDEN_LABEL ||
    snap.xp === HIDDEN_LABEL
  ) {
    xp = HIDDEN_LABEL;
  } else if (isFiniteNonNullNumber(explicitPeriodXP)) {
    xp = Math.max(0, Math.round(Number(explicitPeriodXP)));
  } else if (snap.workoutCount === null) {
    // Scrubbed public profile without explicit non-hidden period XP
    xp = HIDDEN_LABEL;
  } else if (workoutHistory !== null || attendanceHistory !== null) {
    let totalXP = 0;
    for (const s of visibleSessions) {
      totalXP += computeSessionXP(s);
    }
    totalXP += visibleAttendanceDates.size * 15;

    const targetWeekKey = isoWeekKey(range.referenceDateISO);
    const uniqueWeeks = new Set(completedSplitWeeks.filter((w) => typeof w === 'string'));
    for (const wk of uniqueWeeks) {
      if (range.period === 'weekly') {
        if (wk === targetWeekKey) totalXP += 100;
      } else {
        const ws = weekStartOfIsoWeekKey(wk);
        if (ws && ws >= range.start && ws <= range.end) totalXP += 100;
      }
    }
    xp = totalXP;
  } else {
    xp = Math.max(0, Math.round(Number(snap.currentXP ?? snap.userProfile?.currentXP) || 0));
  }

  // 4. Streak (weeks) — preserve explicit null from scrubbed publicProfiles
  const rawStreak =
    snap.streakWeeks !== undefined
      ? snap.streakWeeks
      : snap.streak !== undefined
        ? snap.streak
        : snap.userProfile?.streakWeeks;
  let streak;
  if (privacy.hideStreak || rawStreak === null || rawStreak === HIDDEN_LABEL) {
    streak = HIDDEN_LABEL;
  } else {
    streak = Math.max(0, Math.round(Number(rawStreak) || 0));
  }

  const publicXP =
    !privacy.hideWorkouts && snap.workoutCount !== null
      ? Math.max(0, Math.round(Number(snap.currentXP ?? snap.userProfile?.currentXP) || 0))
      : null;

  const relative_strength = computeRelativeStrengthScore(snap, {
    referenceDateISO: range.referenceDateISO,
  });

  const improvement = computeImprovementScore(snap, {
    period: range.period,
    referenceDateISO: range.referenceDateISO,
  });

  return {
    period: range.period,
    start: range.start,
    end: range.end,
    privacy,
    weeklyTarget,
    consistency,
    xp,
    streak,
    sessions,
    relative_strength,
    improvement,
    publicXP,
  };
}

function normalizeMemberUnit(rawUnit) {
  return String(rawUnit || 'kg').trim().toLowerCase().startsWith('lb') ? 'lbs' : 'kg';
}

function resolveSnapshotBodyweightKg(snap, memberUnit) {
  const weightLogs = Array.isArray(snap.weightLogs)
    ? snap.weightLogs
    : Array.isArray(snap.weightHistory)
      ? snap.weightHistory
      : null;

  if (weightLogs !== null && weightLogs.length > 0) {
    let best = null;
    for (const entry of weightLogs) {
      const w = Number(entry?.weight);
      if (!Number.isFinite(w) || w <= 0) continue;
      const d = typeof entry?.date === 'string' ? entry.date : '';
      const upd = Number(entry?.updatedAt) || 0;
      if (!best || d > best.date || (d === best.date && upd >= best.updatedAt)) {
        best = { weight: w, date: d, updatedAt: upd, unit: entry?.unit || null };
      }
    }
    if (best !== null) {
      const entryUnit = best.unit ? normalizeMemberUnit(best.unit) : memberUnit;
      return entryUnit === 'lbs' ? best.weight / KG_TO_LBS : best.weight;
    }
  }

  if (isFiniteNonNullNumber(snap.bodyweightKg) && Number(snap.bodyweightKg) > 0) {
    return Number(snap.bodyweightKg);
  }

  const fallbackWeight = snap.currentWeight ?? snap.userProfile?.currentWeight;
  if (isFiniteNonNullNumber(fallbackWeight) && Number(fallbackWeight) > 0) {
    const num = Number(fallbackWeight);
    return memberUnit === 'lbs' ? num / KG_TO_LBS : num;
  }

  return null;
}

/**
 * Compute bodyweight-normalized IPF DOTS relative strength score for a member snapshot.
 * Returns HIDDEN_LABEL when bodyweight, workouts, or PRs are hidden.
 */
export function computeRelativeStrengthScore(snapshot = {}, { referenceDateISO: _ref } = {}) {
  const snap = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const privacy = normalizePrivacy(snap.privacy ?? snap.userProfile?.privacy);

  if (
    privacy.hideBodyweight ||
    privacy.hideWorkouts ||
    privacy.hidePRs ||
    snap.workoutCount === null ||
    snap.dotsScore === HIDDEN_LABEL ||
    snap.relativeStrength === HIDDEN_LABEL
  ) {
    return HIDDEN_LABEL;
  }

  const memberUnit = normalizeMemberUnit(snap.unit || snap.userProfile?.unit || 'kg');
  const workoutHistory = Array.isArray(snap.workoutHistory)
    ? snap.workoutHistory
    : Array.isArray(snap.workouts)
      ? snap.workouts
      : null;

  const bwKg = resolveSnapshotBodyweightKg(snap, memberUnit);

  if (workoutHistory !== null && bwKg !== null && bwKg > 0) {
    const visibleWorkouts = workoutHistory.filter((s) => s && s.hiddenFromFriends !== true);
    const totalKg = computeBestBig3TotalKg(visibleWorkouts, memberUnit);
    return computeDotsScore(totalKg, bwKg, snap.sex || snap.userProfile?.sex || 'male');
  }

  if (isFiniteNonNullNumber(snap.dotsScore)) {
    return Math.max(0, Math.round(Number(snap.dotsScore) * 10) / 10);
  }

  return 0;
}

/**
 * Compute mean % e1RM improvement over the selected period for a member snapshot.
 * Returns HIDDEN_LABEL when workouts or PRs are hidden.
 */
export function computeImprovementScore(snapshot = {}, { period = 'weekly', referenceDateISO } = {}) {
  const snap = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const privacy = normalizePrivacy(snap.privacy ?? snap.userProfile?.privacy);

  if (
    privacy.hideWorkouts ||
    privacy.hidePRs ||
    snap.workoutCount === null ||
    snap.improvement === HIDDEN_LABEL ||
    snap.improvementPct === HIDDEN_LABEL
  ) {
    return HIDDEN_LABEL;
  }

  const range = getLeaderboardDateRange(period, referenceDateISO);
  const workoutHistory = Array.isArray(snap.workoutHistory)
    ? snap.workoutHistory
    : Array.isArray(snap.workouts)
      ? snap.workouts
      : null;

  if (workoutHistory !== null) {
    const visibleWorkouts = workoutHistory.filter((s) => s && s.hiddenFromFriends !== true);
    return computePeriodImprovementPct(visibleWorkouts, range.start, range.end);
  }

  const explicitImprovement =
    range.period === 'weekly'
      ? (snap.weeklyImprovementPct ?? snap.improvementPct ?? snap.improvement)
      : (snap.monthlyImprovementPct ?? snap.improvementPct ?? snap.improvement);

  if (isFiniteNonNullNumber(explicitImprovement)) {
    return Math.round(Number(explicitImprovement) * 10) / 10;
  }

  return 0;
}

/**
 * Format a leaderboard metric value or return 'Hidden by user'.
 */
export function formatLeaderboardValue(metric, value) {
  if (value === HIDDEN_LABEL || value === null || value === undefined) {
    return HIDDEN_LABEL;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) return HIDDEN_LABEL;
  switch (metric) {
    case 'consistency':
      return `${num}%`;
    case 'xp':
      return `${num} XP`;
    case 'streak':
      return `${num} ${num === 1 ? 'wk' : 'wks'}`;
    case 'sessions':
      return `${num} ${num === 1 ? 'session' : 'sessions'}`;
    case 'relative_strength':
      return `${num} DOTS`;
    case 'improvement':
      return `${num > 0 ? '+' : ''}${num}%`;
    default:
      return `${num}`;
  }
}

/**
 * Compute sorted, privacy-safe leaderboard rows for a group.
 * Hidden entries receive value: 'Hidden by user', isHidden: true, rank: null,
 * sort strictly below all visible entries, and expose zero underlying numbers.
 */
export function computeGroupLeaderboard(
  memberSnapshots = [],
  { metric = 'consistency', period = 'weekly', referenceDateISO } = {}
) {
  if (!Array.isArray(memberSnapshots) || memberSnapshots.length === 0) {
    return [];
  }

  const normalizedMetric = HYBRID_LEADERBOARD_METRICS.includes(metric) ? metric : 'consistency';
  const normalizedPeriod = period === 'monthly' ? 'monthly' : 'weekly';

  const entries = memberSnapshots
    .filter((m) => m && typeof m === 'object')
    .map((snapshot) => {
      const stats = computeMemberPeriodStats(snapshot, {
        period: normalizedPeriod,
        referenceDateISO,
      });
      const value = stats[normalizedMetric];
      const isHidden = value === HIDDEN_LABEL || typeof value !== 'number' || !Number.isFinite(value);
      const safeValue = isHidden ? HIDDEN_LABEL : value;

      const row = {
        uid: String(snapshot.uid || ''),
        displayName: String(snapshot.displayName || 'Lifter'),
        handle: snapshot.handle || null,
        photoURL: snapshot.photoURL || null,
        currentLevel: Math.max(
          1,
          Math.round(Number(snapshot.currentLevel ?? snapshot.userProfile?.currentLevel) || 1)
        ),
        rankTier: snapshot.rankTier || null,
        metric: normalizedMetric,
        period: normalizedPeriod,
        value: safeValue,
        isHidden,
        displayValue: formatLeaderboardValue(normalizedMetric, safeValue),
        rank: null,
      };

      // Temporary sorting metadata kept outside the returned row object
      const tieSessions =
        !isHidden && normalizedMetric !== 'sessions' && typeof stats.sessions === 'number'
          ? stats.sessions
          : null;
      const tieXP =
        !isHidden && normalizedMetric !== 'xp' && typeof stats.xp === 'number'
          ? stats.xp
          : !isHidden && normalizedMetric !== 'xp' && typeof stats.publicXP === 'number'
            ? stats.publicXP
            : null;

      return { row, tieSessions, tieXP };
    });

  entries.sort((a, b) => {
    if (a.row.isHidden !== b.row.isHidden) {
      return a.row.isHidden ? 1 : -1;
    }

    // Hidden rows: NEVER touch any underlying numbers; sort deterministically by name then uid
    if (a.row.isHidden && b.row.isHidden) {
      const nameCmp = a.row.displayName.localeCompare(b.row.displayName);
      if (nameCmp !== 0) return nameCmp;
      return a.row.uid.localeCompare(b.row.uid);
    }

    // Visible rows: primary metric descending
    if (b.row.value !== a.row.value) {
      return b.row.value - a.row.value;
    }

    // Secondary tie-breaker: visible sessions (only when both are visible)
    if (a.tieSessions !== null && b.tieSessions !== null && b.tieSessions !== a.tieSessions) {
      return b.tieSessions - a.tieSessions;
    }

    // Tertiary tie-breaker: visible XP (only when both are visible)
    if (a.tieXP !== null && b.tieXP !== null && b.tieXP !== a.tieXP) {
      return b.tieXP - a.tieXP;
    }

    const nameCmp = a.row.displayName.localeCompare(b.row.displayName);
    if (nameCmp !== 0) return nameCmp;
    return a.row.uid.localeCompare(b.row.uid);
  });

  let nextRank = 1;
  return entries.map(({ row }) => {
    if (!row.isHidden) {
      row.rank = nextRank;
      nextRank += 1;
    } else {
      row.rank = null;
    }
    return row;
  });
}

/**
 * Resolve privacy masking for a Group Activity Feed event (`groupEvents/{id}`).
 * Owners always see their own event; peers see 'Hidden by user' when
 * hiddenFromFriends === true or authorPrivacy hides the corresponding category.
 */
export function resolveGroupEventPrivacy(event, viewerUid = null, authorPrivacy = null) {
  if (!event || typeof event !== 'object') return null;

  const isOwner = Boolean(viewerUid && event.uid === viewerUid);
  const privacy = normalizePrivacy(authorPrivacy ?? event.authorPrivacy);
  const eventType = event.type || 'workout';

  if (isOwner) {
    return { ...event, isHidden: false };
  }

  const isWorkoutEvent =
    eventType === 'workout' || eventType === 'pr' || Boolean(event.sessionId);

  if (event.hiddenFromFriends === true || (isWorkoutEvent && privacy.hideWorkouts)) {
    return {
      ...event,
      isHidden: true,
      splitDay: HIDDEN_LABEL,
      summary: HIDDEN_LABEL,
      message: eventType === 'note' ? HIDDEN_LABEL : null,
      topPR: null,
      prLabel: null,
      exercises: [],
      xpEarned: HIDDEN_LABEL,
      duration: null,
    };
  }

  if (eventType === 'streak' && privacy.hideStreak) {
    return {
      ...event,
      isHidden: true,
      summary: HIDDEN_LABEL,
      streakWeeks: HIDDEN_LABEL,
    };
  }

  if (privacy.hidePRs && (event.topPR || event.prLabel || eventType === 'pr')) {
    return {
      ...event,
      isHidden: false,
      topPR: event.topPR ? HIDDEN_LABEL : null,
      prLabel: event.prLabel ? HIDDEN_LABEL : null,
    };
  }

  return { ...event, isHidden: false };
}

/**
 * Normalize a raw group invite code or pasted invite URL into uppercase alphanumeric/dash code.
 */
export function normalizeGroupInviteCode(raw = '') {
  const str = String(raw || '').trim();
  if (!str) return '';

  const queryMatch = /[?&#]group=([^&#\s]+)/i.exec(str);
  const extracted = queryMatch ? decodeURIComponent(queryMatch[1]) : str;

  return extracted
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '');
}

/**
 * Build a shareable HashRouter invite link (`#/social?group=...`).
 */
export function buildGroupInviteLink(inviteCode, origin = '') {
  const code = normalizeGroupInviteCode(inviteCode);
  const hash = `#/social?group=${encodeURIComponent(code)}`;
  const cleanOrigin = String(origin || '').trim().replace(/\/+$/, '');
  return cleanOrigin ? `${cleanOrigin}/${hash}` : hash;
}

/**
 * Check whether `fromUid` can send a nudge to `targetUid` given recent `groupEvents`
 * and cooldown window (default 24 hours).
 */
export function canSendNudge(
  recentEvents = [],
  fromUid,
  targetUid,
  nowTs = Date.now(),
  cooldownMs = DEFAULT_NUDGE_COOLDOWN_MS
) {
  if (!fromUid || !targetUid || fromUid === targetUid) {
    return { allowed: false, cooldownRemainingMs: 0 };
  }

  const events = Array.isArray(recentEvents) ? recentEvents : [];
  let maxRemaining = 0;

  for (const ev of events) {
    if (!ev || ev.type !== 'nudge') continue;
    if (ev.uid !== fromUid || ev.targetUid !== targetUid) continue;
    const createdAt = Number(ev.createdAt) || 0;
    if (createdAt <= 0) continue;
    const remaining = cooldownMs - (nowTs - createdAt);
    if (remaining > 0) {
      maxRemaining = Math.max(maxRemaining, Math.min(cooldownMs, remaining));
    }
  }

  return {
    allowed: maxRemaining <= 0,
    cooldownRemainingMs: maxRemaining,
  };
}

function toValidISODate(raw) {
  if (typeof raw === 'string') {
    const trimmed = raw.trim().slice(0, 10);
    if (parseISOParts(trimmed)) return trimmed;
    const parsedMs = Date.parse(raw);
    if (Number.isFinite(parsedMs) && parsedMs > 0) {
      return formatUTCParts(new Date(parsedMs));
    }
    return null;
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return formatUTCParts(new Date(raw));
  }
  return null;
}

function resolveMemberLastActivityDate(member = {}) {
  let maxDate = null;

  const workouts = Array.isArray(member.workoutHistory)
    ? member.workoutHistory
    : Array.isArray(member.workouts)
      ? member.workouts
      : [];
  for (const s of workouts) {
    if (!s || s.hiddenFromFriends === true) continue;
    const iso = toValidISODate(s.date);
    if (iso && (!maxDate || iso > maxDate)) {
      maxDate = iso;
    }
  }

  const attendance = Array.isArray(member.attendanceHistory)
    ? member.attendanceHistory
    : Array.isArray(member.attendanceLogs)
      ? member.attendanceLogs
      : [];
  for (const a of attendance) {
    if (!a || a.hiddenFromFriends === true) continue;
    const iso = toValidISODate(a.date);
    if (iso && (!maxDate || iso > maxDate)) {
      maxDate = iso;
    }
  }

  const lastActiveIso = toValidISODate(member.lastActiveAt);
  if (lastActiveIso && (!maxDate || lastActiveIso > maxDate)) {
    maxDate = lastActiveIso;
  }

  return maxDate;
}

/**
 * Identify group members inactive for >= `minInactiveDays` (default 3) who have
 * a known `lastActivityDate` and have NOT hidden their workouts.
 */
export function getInactiveGroupMembers(
  memberSnapshots = [],
  {
    viewerUid = null,
    referenceDateISO,
    minInactiveDays = DEFAULT_NUDGE_MIN_INACTIVE_DAYS,
    recentEvents = [],
    localCooldownMap = {},
    nowTs = Date.now(),
    cooldownMs = DEFAULT_NUDGE_COOLDOWN_MS,
  } = {}
) {
  if (!Array.isArray(memberSnapshots) || memberSnapshots.length === 0) {
    return [];
  }

  const refISO = parseISOParts(referenceDateISO)
    ? referenceDateISO.trim()
    : localTodayISO();
  const refParts = parseISOParts(refISO);
  const refMs = Date.UTC(refParts.year, refParts.month - 1, refParts.day);
  const thresholdDays = Math.max(1, Math.floor(Number(minInactiveDays) || DEFAULT_NUDGE_MIN_INACTIVE_DAYS));
  const cooldowns = localCooldownMap && typeof localCooldownMap === 'object' ? localCooldownMap : {};

  const inactive = [];

  for (const member of memberSnapshots) {
    if (!member || typeof member !== 'object' || !member.uid) continue;
    if (viewerUid && member.uid === viewerUid) continue;

    const privacy = normalizePrivacy(member.privacy ?? member.userProfile?.privacy);
    if (privacy.hideWorkouts === true || member.workoutCount === null) continue;

    const lastActivityDate = resolveMemberLastActivityDate(member);
    if (!lastActivityDate) continue;

    const lastParts = parseISOParts(lastActivityDate);
    if (!lastParts) continue;
    const lastMs = Date.UTC(lastParts.year, lastParts.month - 1, lastParts.day);
    const daysInactive = Math.floor((refMs - lastMs) / 86400000);

    if (daysInactive < thresholdDays) continue;

    const eventCheck = viewerUid
      ? canSendNudge(recentEvents, viewerUid, member.uid, nowTs, cooldownMs)
      : { allowed: true, cooldownRemainingMs: 0 };

    const rawLocalTs = Number(cooldowns[member.uid]) || 0;
    let localRemainingMs = 0;
    if (rawLocalTs > 0) {
      if (rawLocalTs > nowTs) {
        localRemainingMs = Math.min(cooldownMs, rawLocalTs - nowTs);
      } else {
        const rem = cooldownMs - (nowTs - rawLocalTs);
        if (rem > 0) localRemainingMs = Math.min(cooldownMs, rem);
      }
    }

    const cooldownRemainingMs = Math.max(eventCheck.cooldownRemainingMs, localRemainingMs);
    const canNudge = cooldownRemainingMs <= 0;

    inactive.push({
      uid: String(member.uid),
      displayName: String(member.displayName || 'Lifter'),
      handle: member.handle || null,
      photoURL: member.photoURL || null,
      rankTier: member.rankTier || null,
      lastActivityDate,
      daysInactive,
      canNudge,
      cooldownRemainingMs,
    });
  }

  inactive.sort((a, b) => {
    if (b.daysInactive !== a.daysInactive) return b.daysInactive - a.daysInactive;
    const nameCmp = a.displayName.localeCompare(b.displayName);
    if (nameCmp !== 0) return nameCmp;
    return a.uid.localeCompare(b.uid);
  });

  return inactive;
}
