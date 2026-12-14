import { addDaysISO, todayISO } from './dates.js';
import { sameExerciseName } from './exerciseMatch.js';
import { calculateE1RM } from './prUtils.js';

export const CHALLENGE_TYPES = [
  'consistency_days',
  'total_workouts',
  'xp_sprint',
  'exercise_pr',
];

export const RECURRENCE_OPTIONS = ['none', 'weekly'];
export const XP_BOUNTY_PRESETS = [0, 25, 50, 100, 150];
export const TEAM_BATTLE_MODES = ['none', '2v2', '3v3'];

const KG_TO_LBS = 2.20462;

/**
 * Normalize a date-like input to local 'YYYY-MM-DD' when possible.
 */
function normalizeDate(value) {
  if (!value) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      return trimmed.slice(0, 10);
    }
    return null;
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return null;
}

/**
 * Convert weight values between 'kg' and 'lbs', rounded to 0.1 precision.
 */
export function convertWeightUnit(value, fromUnit = 'kg', toUnit = 'kg') {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;

  const from = String(fromUnit || 'kg').toLowerCase().trim() === 'lbs' ? 'lbs' : 'kg';
  const to = String(toUnit || 'kg').toLowerCase().trim() === 'lbs' ? 'lbs' : 'kg';

  if (from === to) return num;
  if (from === 'kg' && to === 'lbs') {
    return Math.round(num * KG_TO_LBS * 10) / 10;
  }
  return Math.round((num / KG_TO_LBS) * 10) / 10;
}

/**
 * Compute progress for a single user against a challenge.
 * Returns { currentValue, targetValue, pct, completed }.
 */
export function computeChallengeProgress(challenge, userState) {
  const rawTarget = Number(challenge?.targetValue);
  const targetValue = Number.isFinite(rawTarget) && rawTarget > 0 ? rawTarget : 0;

  const profile = userState?.userProfile || userState || {};
  const workouts = Array.isArray(userState?.workoutHistory) ? userState.workoutHistory : [];
  const attendance = Array.isArray(userState?.attendanceHistory) ? userState.attendanceHistory : [];
  const uid = userState?.uid || profile?.uid || challenge?._forUid || null;
  const userUnit = profile?.unit || userState?.unit || 'kg';
  const currentXP = Number(userState?.currentXP ?? profile?.currentXP) || 0;

  const startDate = normalizeDate(challenge?.startDate);
  const endDate = normalizeDate(challenge?.endDate);

  const inRange = (dateStr) => {
    const d = normalizeDate(dateStr);
    if (!d) return false;
    if (startDate && d < startDate) return false;
    if (endDate && d > endDate) return false;
    return true;
  };

  let currentValue = 0;

  switch (challenge?.type) {
    case 'consistency_days': {
      const uniqueDates = new Set();
      for (const session of workouts) {
        if (inRange(session?.date)) {
          uniqueDates.add(normalizeDate(session.date));
        }
      }
      for (const att of attendance) {
        if (inRange(att?.date)) {
          uniqueDates.add(normalizeDate(att.date));
        }
      }
      currentValue = uniqueDates.size;
      break;
    }

    case 'total_workouts': {
      currentValue = workouts.filter((session) => inRange(session?.date)).length;
      break;
    }

    case 'xp_sprint': {
      const uidBaseline =
        uid && challenge?.xpBaselines && challenge.xpBaselines[uid] != null
          ? challenge.xpBaselines[uid]
          : undefined;
      const memberBaseline =
        uid && challenge?.memberProgress?.[uid]?.baselineXP != null
          ? challenge.memberProgress[uid].baselineXP
          : undefined;

      const baseline =
        uidBaseline ?? memberBaseline ?? challenge?.xpBaseline ?? userState?.xpBaseline;

      if (baseline != null && Number.isFinite(Number(baseline))) {
        currentValue = Math.max(0, currentXP - Number(baseline));
      } else if (
        userState?.xpEarnedInPeriod != null &&
        Number.isFinite(Number(userState.xpEarnedInPeriod))
      ) {
        currentValue = Math.max(0, Number(userState.xpEarnedInPeriod));
      } else {
        const workoutsInRange = workouts.filter((s) => inRange(s?.date));
        const attendanceInRange = attendance.filter((a) => inRange(a?.date));
        const hasExplicitXP =
          workoutsInRange.some((s) => typeof s?.xpEarned === 'number' && Number.isFinite(s.xpEarned)) ||
          attendanceInRange.some((a) => typeof a?.xpEarned === 'number' && Number.isFinite(a.xpEarned));

        if (hasExplicitXP) {
          const wXP = workoutsInRange.reduce((sum, s) => sum + (Number(s?.xpEarned) || 0), 0);
          const aXP = attendanceInRange.reduce((sum, a) => sum + (Number(a?.xpEarned) || 0), 0);
          currentValue = Math.max(0, wXP + aXP);
        } else {
          // Matches AppStateContext rules: +50 per session, +15 per attendance mark
          currentValue = workoutsInRange.length * 50 + attendanceInRange.length * 15;
        }
      }
      break;
    }

    case 'exercise_pr': {
      const targetExercise = challenge?.exerciseName || '';
      const challengeUnit = challenge?.unit || 'kg';
      const rawMetric = challenge?.metric;
      const metric =
        rawMetric === 'e1rm' || rawMetric === 'reps' || rawMetric === 'both'
          ? rawMetric
          : 'weight';

      let maxRaw = 0;
      if (metric === 'reps') {
        for (const session of workouts) {
          if (!inRange(session?.date)) continue;
          const exercises = Array.isArray(session?.exercises) ? session.exercises : [];
          for (const ex of exercises) {
            if (!sameExerciseName(ex?.name, targetExercise)) continue;
            const sets = Array.isArray(ex?.sets) ? ex.sets : [];
            for (const set of sets) {
              const r = Number(set?.reps) || 0;
              if (r <= 0) continue;
              if (r > maxRaw) maxRaw = r;
            }
          }
        }
        currentValue = Math.round(maxRaw);
        break;
      }

      const minReps = metric === 'both' ? Math.max(1, Number(challenge?.targetReps) || 1) : 0;
      for (const session of workouts) {
        if (!inRange(session?.date)) continue;
        const exercises = Array.isArray(session?.exercises) ? session.exercises : [];
        for (const ex of exercises) {
          if (!sameExerciseName(ex?.name, targetExercise)) continue;
          const sets = Array.isArray(ex?.sets) ? ex.sets : [];
          for (const set of sets) {
            const w = Number(set?.weight) || 0;
            const r = Number(set?.reps) || 0;
            if (w <= 0) continue;
            if (metric === 'both' && r < minReps) continue;
            const val = metric === 'e1rm' ? calculateE1RM(w, r) : w;
            if (val > maxRaw) maxRaw = val;
          }
        }
      }

      const converted = maxRaw > 0 ? convertWeightUnit(maxRaw, userUnit, challengeUnit) : 0;
      currentValue = metric === 'e1rm' ? Math.round(converted) : converted;
      break;
    }

    default:
      currentValue = 0;
      break;
  }

  const pct =
    targetValue > 0
      ? Math.min(100, Math.max(0, Math.round((currentValue * 100) / targetValue)))
      : 0;
  const completed = targetValue > 0 && currentValue >= targetValue;

  return { currentValue, targetValue, pct, completed };
}

/**
 * Determine the winner UID of a challenge, or null if undecided/strictly tied.
 */
export function determineChallengeWinner(challenge, referenceDateISO = todayISO()) {
  const memberProgress = challenge?.memberProgress;
  if (!memberProgress || typeof memberProgress !== 'object') {
    return challenge?.winnerUid || null;
  }

  const entries =
    Array.isArray(challenge?.participantUids) && challenge.participantUids.length > 0
      ? challenge.participantUids
          .map((uid) => [uid, memberProgress[uid]])
          .filter(([, p]) => p && typeof p === 'object')
      : Object.entries(memberProgress).filter(([, p]) => p && typeof p === 'object');

  const validEntries = entries.filter(([, p]) => (Number(p?.currentValue) || 0) > 0);
  if (validEntries.length === 0) return null;

  const endDate = normalizeDate(challenge?.endDate);
  const refDate = normalizeDate(referenceDateISO) || todayISO();
  const hasEnded = Boolean(endDate && refDate > endDate);

  const completedEntries = validEntries.filter(
    ([, p]) => Boolean(p.completed) || (Number(p.pct) || 0) >= 100
  );

  const hasFiniteTime = (p) => typeof p?.updatedAt === 'number' && Number.isFinite(p.updatedAt);

  if (completedEntries.length > 0) {
    const sorted = [...completedEntries].sort(([, a], [, b]) => {
      const valDiff = (Number(b.currentValue) || 0) - (Number(a.currentValue) || 0);
      if (valDiff !== 0) return valDiff;
      if (hasFiniteTime(a) && hasFiniteTime(b)) {
        return a.updatedAt - b.updatedAt;
      }
      if (hasFiniteTime(a)) return -1;
      if (hasFiniteTime(b)) return 1;
      return 0;
    });

    if (sorted.length >= 2) {
      const [, first] = sorted[0];
      const [, second] = sorted[1];
      const sameVal = (Number(first.currentValue) || 0) === (Number(second.currentValue) || 0);
      if (sameVal) {
        const bothTimed = hasFiniteTime(first) && hasFiniteTime(second);
        if (!bothTimed || first.updatedAt === second.updatedAt) {
          return null;
        }
      }
    }
    return sorted[0][0];
  }

  if (hasEnded) {
    const sorted = [...validEntries].sort(([, a], [, b]) => {
      const valDiff = (Number(b.currentValue) || 0) - (Number(a.currentValue) || 0);
      if (valDiff !== 0) return valDiff;
      const pctDiff = (Number(b.pct) || 0) - (Number(a.pct) || 0);
      if (pctDiff !== 0) return pctDiff;
      if (hasFiniteTime(a) && hasFiniteTime(b)) {
        return a.updatedAt - b.updatedAt;
      }
      if (hasFiniteTime(a)) return -1;
      if (hasFiniteTime(b)) return 1;
      return 0;
    });

    if (sorted.length >= 2) {
      const [, first] = sorted[0];
      const [, second] = sorted[1];
      const sameVal = (Number(first.currentValue) || 0) === (Number(second.currentValue) || 0);
      const samePct = (Number(first.pct) || 0) === (Number(second.pct) || 0);
      if (sameVal && samePct) {
        const bothTimed = hasFiniteTime(first) && hasFiniteTime(second);
        if (!bothTimed || first.updatedAt === second.updatedAt) {
          return null;
        }
      }
    }
    return sorted[0][0];
  }

  return null;
}

export const BADGE_DEFINITIONS = [
  {
    id: 'first_workout',
    name: 'First Rep',
    icon: '🏋️',
    description: 'Logged your first workout session',
  },
  {
    id: 'showed_up',
    name: 'Never Miss Twice',
    icon: '📍',
    description: 'Showed up on 7 or more unique training days',
  },
  {
    id: 'consistency_10',
    name: '10 Sessions Club',
    icon: '🔥',
    description: 'Completed 10 logged workouts',
  },
  {
    id: 'consistency_25',
    name: 'Quarter Century',
    icon: '💎',
    description: 'Completed 25 logged workouts',
  },
  {
    id: 'consistency_50',
    name: 'Half Century',
    icon: '⚡',
    description: 'Completed 50 logged workouts',
  },
  {
    id: 'full_split_week',
    name: 'Split Finisher',
    icon: '✅',
    description: 'Completed a full training split in one week',
  },
  {
    id: 'streak_2',
    name: 'Momentum Maker',
    icon: '📆',
    description: 'Built a 2-week consistency streak',
  },
  {
    id: 'streak_4',
    name: 'Unbreakable Month',
    icon: '🛡️',
    description: 'Built a 4-week consistency streak',
  },
  {
    id: 'level_5',
    name: 'Consistency Builder',
    icon: '⭐',
    description: 'Reached Level 5 (800+ XP)',
  },
  {
    id: 'level_10',
    name: 'Consistent Being',
    icon: '👑',
    description: 'Reached Level 10 (1,800+ XP)',
  },
  {
    id: 'challenge_finisher',
    name: 'Challenge Finisher',
    icon: '🎯',
    description: 'Completed a community or 1v1 challenge',
  },
  {
    id: 'challenge_champion',
    name: 'Challenge Champion',
    icon: '🏆',
    description: 'Won a completed challenge',
  },
];

/**
 * Evaluate all earned achievement badges for a user.
 * Preserves existing unlockedAt timestamps and never revokes unlocked badges.
 */
export function evaluateEarnedBadges(userState, completedChallenges = [], nowTs = Date.now()) {
  const profile = userState?.userProfile || userState || {};
  const workouts = Array.isArray(userState?.workoutHistory) ? userState.workoutHistory : [];
  const attendance = Array.isArray(userState?.attendanceHistory) ? userState.attendanceHistory : [];
  const completedSplitWeeks = Array.isArray(userState?.completedSplitWeeks)
    ? userState.completedSplitWeeks
    : [];

  const streakWeeks = Number(userState?.streakWeeks ?? profile?.streakWeeks) || 0;
  const currentLevel = Number(userState?.currentLevel ?? profile?.currentLevel) || 1;
  const currentXP = Number(userState?.currentXP ?? profile?.currentXP) || 0;
  const uid = userState?.uid || profile?.uid || null;

  const existingList = Array.isArray(profile?.badges)
    ? profile.badges
    : Array.isArray(userState?.badges)
      ? userState.badges
      : [];
  const existingMap = new Map();
  for (const b of existingList) {
    if (b?.id && !existingMap.has(b.id)) {
      existingMap.set(b.id, b);
    }
  }

  const uniqueActiveDays = new Set(
    [
      ...workouts.map((s) => normalizeDate(s?.date)),
      ...attendance.map((a) => normalizeDate(a?.date)),
    ].filter(Boolean)
  ).size;

  const challenges = Array.isArray(completedChallenges) ? completedChallenges : [];
  const hasFinishedChallenge = challenges.length >= 1;
  const hasWonChallenge = challenges.some(
    (c) =>
      c?.won === true ||
      (uid && c?.winnerUid === uid) ||
      (uid &&
        c?.winningTeam &&
        Array.isArray(c?.teams?.[c.winningTeam]?.memberUids) &&
        c.teams[c.winningTeam].memberUids.includes(uid)) ||
      (!uid && Boolean(c?.winnerUid) && c?.isWinnerForUser === true)
  );

  const conditions = {
    first_workout: workouts.length >= 1,
    showed_up: uniqueActiveDays >= 7,
    consistency_10: workouts.length >= 10,
    consistency_25: workouts.length >= 25,
    consistency_50: workouts.length >= 50,
    full_split_week: completedSplitWeeks.length >= 1,
    streak_2: streakWeeks >= 2,
    streak_4: streakWeeks >= 4,
    level_5: currentLevel >= 5 || currentXP >= 800,
    level_10: currentLevel >= 10 || currentXP >= 1800,
    challenge_finisher: hasFinishedChallenge,
    challenge_champion: hasWonChallenge,
  };

  const earned = [];
  for (const def of BADGE_DEFINITIONS) {
    const existing = existingMap.get(def.id);
    if (existing || conditions[def.id]) {
      earned.push({
        id: def.id,
        name: def.name,
        icon: def.icon,
        description: def.description,
        unlockedAt: existing?.unlockedAt || nowTs,
      });
    }
  }

  return earned;
}

/**
 * Compute the next consecutive 7-day weekly window starting the day after sourceChallenge.endDate.
 */
export function computeNextWeeklyWindow(sourceChallenge) {
  const sourceEnd = normalizeDate(sourceChallenge?.endDate);
  const startDate = sourceEnd ? addDaysISO(sourceEnd, 1) : todayISO();
  const endDate = addDaysISO(startDate, 6);
  return { startDate, endDate };
}

/**
 * Build a rematch challenge draft from a completed/source challenge.
 */
export function buildRematchDraft(
  sourceChallenge,
  {
    startDate = todayISO(),
    endDate = null,
    requesterUid = null,
    useNextWeeklyWindow = false,
  } = {}
) {
  const src = sourceChallenge || {};
  const type = CHALLENGE_TYPES.includes(src.type) ? src.type : 'total_workouts';
  const scope = src.scope === '1v1' ? '1v1' : 'group';
  const groupId = scope === 'group' && src.groupId ? String(src.groupId) : null;
  const recurrence = RECURRENCE_OPTIONS.includes(src.recurrence) ? src.recurrence : 'none';
  const roundNumber = (Number(src.roundNumber) || 1) + 1;
  const xpBounty = Math.min(500, Math.max(0, Math.round(Number(src.xpBounty) || 0)));

  const rawTitle = String(src.title || '').trim() || 'Challenge';
  const baseTitle = rawTitle.replace(/\s*\((?:Round\s*\d+|Rematch)\)\s*$/i, '').trim() || rawTitle;
  const title = `${baseTitle} (Round ${roundNumber})`;

  let finalStartDate = normalizeDate(startDate) || todayISO();
  let finalEndDate = normalizeDate(endDate);

  if (recurrence === 'weekly' && useNextWeeklyWindow) {
    const nextWin = computeNextWeeklyWindow(src);
    finalStartDate = nextWin.startDate;
    finalEndDate = nextWin.endDate;
  } else if (!finalEndDate) {
    const srcStart = normalizeDate(src.startDate);
    const srcEnd = normalizeDate(src.endDate);
    let durationDays = recurrence === 'weekly' ? 7 : 14;
    if (srcStart && srcEnd && srcEnd >= srcStart) {
      const diff = Math.round(
        (new Date(`${srcEnd}T00:00:00`) - new Date(`${srcStart}T00:00:00`)) / 86400000
      );
      if (Number.isFinite(diff) && diff >= 0) {
        durationDays = diff;
      }
    }
    finalEndDate = addDaysISO(finalStartDate, durationDays);
  }

  const recurrenceStreak =
    recurrence === 'weekly' ? (Number(src.recurrenceStreak) || 0) + 1 : 0;

  const teamMode = TEAM_BATTLE_MODES.includes(src.teamMode) ? src.teamMode : 'none';
  let teams = null;
  if (teamMode !== 'none' && src.teams && typeof src.teams === 'object') {
    teams = {
      alpha: {
        name: String(src.teams.alpha?.name || '').trim() || 'Team Alpha',
        memberUids: Array.isArray(src.teams.alpha?.memberUids)
          ? [...src.teams.alpha.memberUids.filter(Boolean)]
          : [],
      },
      bravo: {
        name: String(src.teams.bravo?.name || '').trim() || 'Team Bravo',
        memberUids: Array.isArray(src.teams.bravo?.memberUids)
          ? [...src.teams.bravo.memberUids.filter(Boolean)]
          : [],
      },
    };
  }

  const participantSet = new Set(
    (Array.isArray(src.participantUids) ? src.participantUids : []).filter(
      (id) => typeof id === 'string' && id.trim()
    )
  );
  if (teams) {
    for (const id of teams.alpha.memberUids) participantSet.add(id);
    for (const id of teams.bravo.memberUids) participantSet.add(id);
  }
  if (requesterUid && typeof requesterUid === 'string') {
    participantSet.add(requesterUid);
  }

  const participantMeta = {};
  if (src.participantMeta && typeof src.participantMeta === 'object') {
    for (const [k, v] of Object.entries(src.participantMeta)) {
      if (v && typeof v === 'object') {
        participantMeta[k] = { ...v };
      }
    }
  }

  const draft = {
    title,
    type,
    scope,
    groupId,
    exerciseName: type === 'exercise_pr' ? src.exerciseName || null : null,
    metric: type === 'exercise_pr' ? src.metric || 'weight' : null,
    targetReps: type === 'exercise_pr' && src.metric === 'both' ? Math.max(1, Number(src.targetReps) || 1) : null,
    unit: src.unit || 'kg',
    targetValue: Math.max(1, Number(src.targetValue) || 1),
    startDate: finalStartDate,
    endDate: finalEndDate,
    xpBounty,
    recurrence,
    recurrenceStreak,
    rematchFromChallengeId: src.id || null,
    parentChallengeId: src.parentChallengeId || src.id || null,
    roundNumber,
    teamMode,
    teams,
    participantUids: Array.from(participantSet),
    participantMeta,
  };

  if (src.metric) {
    draft.metric = src.metric;
  }

  return draft;
}

/**
 * Check whether uid is eligible to claim an un-awarded challenge XP bounty.
 */
export function shouldAwardChallengeBounty(challenge, uid, userProfile = {}) {
  if (!challenge || !uid) return false;
  const xpBounty = Number(challenge.xpBounty) || 0;
  if (xpBounty <= 0) return false;

  const awardedUids = Array.isArray(challenge.bountyAwardedUids)
    ? challenge.bountyAwardedUids
    : [];
  if (awardedUids.includes(uid)) return false;
  if (challenge.bountyAwardedTo && challenge.bountyAwardedTo === uid) return false;

  const claimedLocal = Array.isArray(userProfile?.claimedChallengeBounties)
    ? userProfile.claimedChallengeBounties
    : [];
  if (challenge.id && claimedLocal.includes(challenge.id)) return false;

  const isTeamBattle = Boolean(challenge.teamMode && challenge.teamMode !== 'none');
  if (isTeamBattle) {
    const winningTeam = challenge.winningTeam;
    if (winningTeam !== 'alpha' && winningTeam !== 'bravo') return false;
    const teamMembers = challenge.teams?.[winningTeam]?.memberUids;
    return Array.isArray(teamMembers) && teamMembers.includes(uid);
  }

  return challenge.winnerUid === uid;
}

/**
 * Validate 2v2 / 3v3 squad battle team assignments.
 */
export function validateTeamAssignment(teamMode, teams, allowedMemberUids = []) {
  if (teamMode !== '2v2' && teamMode !== '3v3') {
    return {
      valid: false,
      reason: 'Squad battle mode must be 2v2 or 3v3.',
      teamSize: 0,
    };
  }

  const teamSize = teamMode === '2v2' ? 2 : 3;
  const alphaUids = Array.isArray(teams?.alpha?.memberUids)
    ? teams.alpha.memberUids.filter((id) => typeof id === 'string' && id.trim())
    : [];
  const bravoUids = Array.isArray(teams?.bravo?.memberUids)
    ? teams.bravo.memberUids.filter((id) => typeof id === 'string' && id.trim())
    : [];

  if (
    new Set(alphaUids).size !== alphaUids.length ||
    new Set(bravoUids).size !== bravoUids.length
  ) {
    return {
      valid: false,
      reason: 'Duplicate members are not allowed within a team.',
      teamSize,
    };
  }

  if (alphaUids.length < 1 || bravoUids.length < 1) {
    return {
      valid: false,
      reason: 'Both Team Alpha and Team Bravo need at least 1 member.',
      teamSize,
    };
  }

  if (alphaUids.length > teamSize || bravoUids.length > teamSize) {
    return {
      valid: false,
      reason: `Each team can have at most ${teamSize} members in ${teamMode} mode.`,
      teamSize,
    };
  }

  const alphaSet = new Set(alphaUids);
  if (bravoUids.some((id) => alphaSet.has(id))) {
    return {
      valid: false,
      reason: 'A member cannot be assigned to both Team Alpha and Team Bravo.',
      teamSize,
    };
  }

  if (Array.isArray(allowedMemberUids) && allowedMemberUids.length > 0) {
    const allowedSet = new Set(allowedMemberUids);
    if ([...alphaUids, ...bravoUids].some((id) => !allowedSet.has(id))) {
      return {
        valid: false,
        reason: 'All assigned team members must belong to the selected group.',
        teamSize,
      };
    }
  }

  return { valid: true, teamSize };
}

/**
 * Compute aggregated Team Alpha vs Team Bravo standings and winningTeam for a Squad Battle.
 */
export function computeTeamBattleStandings(challenge, referenceDateISO = todayISO()) {
  if (!challenge || !challenge.teamMode || challenge.teamMode === 'none' || !challenge.teams) {
    return null;
  }

  const perMemberTarget = Math.max(0, Number(challenge.targetValue) || 0);
  const memberProgress = challenge.memberProgress || {};
  const participantMeta = challenge.participantMeta || {};

  const buildTeamStats = (teamKey, defaultName) => {
    const raw = challenge.teams?.[teamKey] || {};
    const name = String(raw.name || '').trim() || defaultName;
    const memberUids = Array.isArray(raw.memberUids)
      ? raw.memberUids.filter((id) => typeof id === 'string' && id.trim())
      : [];
    const members = memberUids.map((uid) => {
      const p = memberProgress[uid] || {};
      const meta = participantMeta[uid] || {};
      return {
        uid,
        displayName: meta.displayName || meta.handle || 'Lifter',
        currentValue: Number(p.currentValue) || 0,
        targetValue: Number(p.targetValue) || perMemberTarget,
        pct: Number(p.pct) || 0,
        completed: Boolean(p.completed),
        updatedAt: p.updatedAt ?? null,
      };
    });

    const totalValue =
      Math.round(members.reduce((sum, m) => sum + m.currentValue, 0) * 10) / 10;
    const targetValue = perMemberTarget * Math.max(1, memberUids.length);
    const pct =
      targetValue > 0
        ? Math.min(100, Math.max(0, Math.round((totalValue * 100) / targetValue)))
        : 0;
    const completed = targetValue > 0 && (pct >= 100 || totalValue >= targetValue);

    return {
      name,
      memberUids,
      totalValue,
      targetValue,
      pct,
      completed,
      members,
    };
  };

  const alpha = buildTeamStats('alpha', 'Team Alpha');
  const bravo = buildTeamStats('bravo', 'Team Bravo');

  const endDate = normalizeDate(challenge.endDate);
  const refDate = normalizeDate(referenceDateISO) || todayISO();
  const hasEnded = Boolean(endDate && refDate > endDate);

  let winningTeam = null;
  if (alpha.completed || bravo.completed) {
    if (alpha.completed && !bravo.completed) {
      winningTeam = 'alpha';
    } else if (bravo.completed && !alpha.completed) {
      winningTeam = 'bravo';
    } else if (alpha.totalValue > bravo.totalValue) {
      winningTeam = 'alpha';
    } else if (bravo.totalValue > alpha.totalValue) {
      winningTeam = 'bravo';
    } else {
      winningTeam = null;
    }
  } else if (hasEnded) {
    if (alpha.totalValue > 0 || bravo.totalValue > 0) {
      if (alpha.totalValue > bravo.totalValue) {
        winningTeam = 'alpha';
      } else if (bravo.totalValue > alpha.totalValue) {
        winningTeam = 'bravo';
      }
    }
  }

  return {
    alpha,
    bravo,
    winningTeam,
  };
}
