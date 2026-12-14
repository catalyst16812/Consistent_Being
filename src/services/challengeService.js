import {
  addDoc,
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  updateDoc,
  where,
} from 'firebase/firestore';
import { firebaseDb, isFirebaseConfigured } from './firebase.js';
import {
  CHALLENGE_TYPES,
  RECURRENCE_OPTIONS,
  TEAM_BATTLE_MODES,
  buildRematchDraft,
  computeChallengeProgress,
  computeTeamBattleStandings,
  determineChallengeWinner,
  evaluateEarnedBadges,
  shouldAwardChallengeBounty,
  validateTeamAssignment,
} from '../utils/challengeUtils.js';
import { addDaysISO, todayISO } from '../utils/dates.js';

function cleanFirestoreObject(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function isBrowserOnline() {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

function generateInviteCode() {
  return 'CH-' + Math.random().toString(36).slice(2, 8).toUpperCase();
}

function buildParticipantMeta(uid, userProfile, authUser) {
  return {
    uid,
    displayName:
      userProfile?.displayName ||
      authUser?.displayName ||
      userProfile?.handle ||
      'Lifter',
    handle: userProfile?.handle || '',
    photoURL: authUser?.photoURL || userProfile?.photoURL || null,
  };
}

function chunkArray(arr, size = 10) {
  const chunks = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

function defaultTitleForType(type) {
  switch (type) {
    case 'consistency_days':
      return 'Consistency Days Challenge';
    case 'xp_sprint':
      return 'XP Sprint Challenge';
    case 'exercise_pr':
      return 'Exercise PR Challenge';
    case 'total_workouts':
    default:
      return 'Total Workouts Challenge';
  }
}

/**
 * Create a new 1v1 or group challenge in Firestore.
 * Offline-safe & non-throwing.
 */
export async function createChallenge(creatorUidOrParams, payload = {}, context = {}) {
  let creatorUid = creatorUidOrParams;
  let effectivePayload = payload;
  let effectiveContext = context;

  if (creatorUidOrParams && typeof creatorUidOrParams === 'object') {
    creatorUid = creatorUidOrParams.creatorUid || creatorUidOrParams.uid;
    effectivePayload = creatorUidOrParams;
    effectiveContext = creatorUidOrParams.context || {
      authUser: creatorUidOrParams.authUser,
      userProfile: creatorUidOrParams.userProfile,
      appState: creatorUidOrParams.appState,
    };
  }

  if (!isFirebaseConfigured || !firebaseDb) {
    return { ok: false, offline: true, reason: 'Cloud sync is not configured.' };
  }
  if (!creatorUid) {
    return { ok: false, offline: true, reason: 'Sign in required to create a challenge.' };
  }
  if (!isBrowserOnline()) {
    return { ok: false, offline: true, reason: 'You appear to be offline. Connect to create a challenge.' };
  }

  try {
    const type = CHALLENGE_TYPES.includes(effectivePayload.type)
      ? effectivePayload.type
      : 'total_workouts';
    const title = String(effectivePayload.title || '').trim() || defaultTitleForType(type);
    const startDate = effectivePayload.startDate || todayISO();
    const endDate = effectivePayload.endDate || addDaysISO(startDate, 14);

    if (endDate < startDate) {
      return { ok: false, reason: 'End date must be on or after start date.' };
    }

    const targetValue = Math.max(1, Number(effectivePayload.targetValue) || 1);
    const exerciseName =
      type === 'exercise_pr' ? String(effectivePayload.exerciseName || '').trim() : null;
    const validMetrics = ['weight', 'reps', 'both', 'e1rm'];
    const metric =
      type === 'exercise_pr' && validMetrics.includes(effectivePayload.metric)
        ? effectivePayload.metric
        : type === 'exercise_pr'
          ? 'weight'
          : null;
    const targetReps =
      type === 'exercise_pr' && metric === 'both'
        ? Math.max(1, Math.round(Number(effectivePayload.targetReps) || 1))
        : null;

    if (type === 'exercise_pr' && !exerciseName) {
      return { ok: false, reason: 'Select an exercise for an Exercise PR challenge.' };
    }

    const scope = effectivePayload.scope === '1v1' ? '1v1' : 'group';
    const groupId =
      scope === 'group' && effectivePayload.groupId ? String(effectivePayload.groupId) : null;

    const authUser = effectiveContext?.authUser || null;
    const userProfile =
      effectiveContext?.userProfile || effectiveContext?.appState?.userProfile || {};
    const appState = effectiveContext?.appState || {
      userProfile,
      workoutHistory: [],
      attendanceHistory: [],
    };
    const unit =
      effectivePayload.unit || userProfile?.unit || 'kg';

    const xpBounty = Math.min(
      500,
      Math.max(0, Math.round(Number(effectivePayload.xpBounty) || 0))
    );
    const recurrence = RECURRENCE_OPTIONS.includes(effectivePayload.recurrence)
      ? effectivePayload.recurrence
      : 'none';
    const recurrenceStreak =
      recurrence === 'weekly'
        ? Math.max(0, Math.round(Number(effectivePayload.recurrenceStreak) || 0))
        : 0;
    const rematchFromChallengeId = effectivePayload.rematchFromChallengeId
      ? String(effectivePayload.rematchFromChallengeId)
      : null;
    const parentChallengeId = effectivePayload.parentChallengeId
      ? String(effectivePayload.parentChallengeId)
      : null;
    const roundNumber = Math.max(1, Math.round(Number(effectivePayload.roundNumber) || 1));

    const teamMode = TEAM_BATTLE_MODES.includes(effectivePayload.teamMode)
      ? effectivePayload.teamMode
      : 'none';

    const rawTeamProfiles =
      effectivePayload.teamMemberProfiles || effectiveContext?.teamMemberProfiles || [];
    const teamProfileMap = new Map();
    if (Array.isArray(rawTeamProfiles)) {
      for (const p of rawTeamProfiles) {
        if (p?.uid) teamProfileMap.set(p.uid, p);
      }
    } else if (rawTeamProfiles && typeof rawTeamProfiles === 'object') {
      for (const [k, v] of Object.entries(rawTeamProfiles)) {
        if (v && typeof v === 'object') teamProfileMap.set(v.uid || k, v);
      }
    }

    let normalizedTeams = null;
    let participantUids = [creatorUid];

    if (teamMode !== 'none') {
      if (scope !== 'group' || !groupId) {
        return {
          ok: false,
          reason: 'Squad Battles must be linked to a group.',
        };
      }

      const groupSnap = await getDoc(doc(firebaseDb, 'groups', groupId));
      if (!groupSnap.exists()) {
        return { ok: false, reason: 'Selected group was not found.' };
      }
      const groupData = groupSnap.data() || {};
      if (groupData.ownerUid !== creatorUid) {
        return {
          ok: false,
          reason: 'Only the group owner can create a Squad Battle.',
        };
      }

      const allowedMemberUids = Array.isArray(groupData.memberUids)
        ? groupData.memberUids
        : [];
      const validation = validateTeamAssignment(
        teamMode,
        effectivePayload.teams,
        allowedMemberUids
      );
      if (!validation.valid) {
        return { ok: false, reason: validation.reason };
      }

      const alphaUids = effectivePayload.teams.alpha.memberUids.filter(Boolean);
      const bravoUids = effectivePayload.teams.bravo.memberUids.filter(Boolean);
      normalizedTeams = {
        alpha: {
          name: String(effectivePayload.teams?.alpha?.name || '').trim() || 'Team Alpha',
          memberUids: [...alphaUids],
        },
        bravo: {
          name: String(effectivePayload.teams?.bravo?.name || '').trim() || 'Team Bravo',
          memberUids: [...bravoUids],
        },
      };

      participantUids = Array.from(new Set([creatorUid, ...alphaUids, ...bravoUids]));
    } else if (
      Array.isArray(effectivePayload.participantUids) &&
      effectivePayload.participantUids.length > 0
    ) {
      const cleaned = effectivePayload.participantUids.filter(
        (id) => typeof id === 'string' && id.trim()
      );
      const deduped = Array.from(new Set([creatorUid, ...cleaned]));
      participantUids = scope === '1v1' ? deduped.slice(0, 2) : deduped;
    }

    const now = Date.now();
    const baselineXP = Number(userProfile?.currentXP ?? appState?.userProfile?.currentXP) || 0;

    const providedMeta =
      effectivePayload.participantMeta && typeof effectivePayload.participantMeta === 'object'
        ? effectivePayload.participantMeta
        : {};
    const participantMeta = {};
    const xpBaselines = {
      [creatorUid]: baselineXP,
    };

    for (const mUid of participantUids) {
      if (mUid === creatorUid) {
        participantMeta[mUid] = buildParticipantMeta(creatorUid, userProfile, authUser);
        continue;
      }

      let profileInfo = teamProfileMap.get(mUid) || null;
      if (!profileInfo && (teamMode !== 'none' || !providedMeta[mUid])) {
        try {
          const profSnap = await getDoc(doc(firebaseDb, 'publicProfiles', mUid));
          if (profSnap.exists()) {
            profileInfo = { uid: mUid, ...profSnap.data() };
          }
        } catch {
          // Optional fallback when offline or restricted
        }
      }

      if (profileInfo) {
        participantMeta[mUid] = buildParticipantMeta(mUid, profileInfo, null);
        if (
          teamMode !== 'none' &&
          profileInfo.currentXP != null &&
          Number.isFinite(Number(profileInfo.currentXP))
        ) {
          xpBaselines[mUid] = Number(profileInfo.currentXP);
        }
      } else if (providedMeta[mUid] && typeof providedMeta[mUid] === 'object') {
        participantMeta[mUid] = {
          uid: mUid,
          displayName: providedMeta[mUid].displayName || providedMeta[mUid].handle || 'Lifter',
          handle: providedMeta[mUid].handle || '',
          photoURL: providedMeta[mUid].photoURL || null,
        };
      } else {
        participantMeta[mUid] = {
          uid: mUid,
          displayName: 'Lifter',
          handle: '',
          photoURL: null,
        };
      }
    }

    if (
      effectivePayload.xpBaselines &&
      typeof effectivePayload.xpBaselines === 'object'
    ) {
      for (const mUid of participantUids) {
        if (
          mUid !== creatorUid &&
          effectivePayload.xpBaselines[mUid] != null &&
          Number.isFinite(Number(effectivePayload.xpBaselines[mUid]))
        ) {
          xpBaselines[mUid] = Number(effectivePayload.xpBaselines[mUid]);
        }
      }
    }

    const draftChallenge = {
      title,
      type,
      scope,
      groupId,
      exerciseName,
      metric,
      targetReps,
      unit,
      startDate,
      endDate,
      targetValue,
      inviteCode: generateInviteCode(),
      createdBy: creatorUid,
      rematchFromChallengeId,
      parentChallengeId,
      roundNumber,
      xpBounty,
      bountyAwardedUids: [],
      recurrence,
      recurrenceStreak,
      teamMode,
      teams: normalizedTeams,
      winningTeam: null,
      participantUids,
      participantMeta,
      xpBaselines,
      memberProgress: {},
      winnerUid: null,
      createdAt: now,
      updatedAt: now,
    };

    if (effectivePayload.metric) {
      draftChallenge.metric = effectivePayload.metric;
    }

    const initialProgress = computeChallengeProgress(
      { ...draftChallenge, _forUid: creatorUid },
      { ...appState, uid: creatorUid }
    );

    draftChallenge.memberProgress[creatorUid] = {
      ...initialProgress,
      baselineXP,
      updatedAt: now,
    };
    draftChallenge.winnerUid = determineChallengeWinner(draftChallenge);
    draftChallenge.winningTeam =
      teamMode !== 'none'
        ? computeTeamBattleStandings(draftChallenge)?.winningTeam || null
        : null;

    const docRef = await addDoc(
      collection(firebaseDb, 'challenges'),
      cleanFirestoreObject(draftChallenge)
    );

    return {
      ok: true,
      challenge: { id: docRef.id, ...draftChallenge },
    };
  } catch (err) {
    return {
      ok: false,
      reason: err?.message || 'Failed to create challenge.',
    };
  }
}

/**
 * Join an existing challenge by invite code or challenge ID using a Firestore transaction.
 * Offline-safe & non-throwing.
 */
export async function joinChallenge(uid, challengeIdOrCode, context = {}) {
  if (!isFirebaseConfigured || !firebaseDb) {
    return { ok: false, offline: true, reason: 'Cloud sync is not configured.' };
  }
  if (!uid) {
    return { ok: false, offline: true, reason: 'Sign in required to join a challenge.' };
  }
  if (!isBrowserOnline()) {
    return { ok: false, offline: true, reason: 'You appear to be offline. Connect to join a challenge.' };
  }

  const raw = String(challengeIdOrCode || '').trim();
  if (!raw) {
    return { ok: false, reason: 'Enter a challenge invite code.' };
  }

  try {
    let targetRef = null;

    const codeQuery = query(
      collection(firebaseDb, 'challenges'),
      where('inviteCode', '==', raw.toUpperCase()),
      limit(1)
    );
    const codeSnap = await getDocs(codeQuery);

    if (!codeSnap.empty) {
      targetRef = codeSnap.docs[0].ref;
    } else {
      const directRef = doc(firebaseDb, 'challenges', raw);
      const directSnap = await getDoc(directRef);
      if (directSnap.exists()) {
        targetRef = directRef;
      }
    }

    if (!targetRef) {
      return { ok: false, reason: 'No challenge found with that code or ID.' };
    }

    const authUser = context?.authUser || null;
    const userProfile = context?.userProfile || context?.appState?.userProfile || {};
    const appState = context?.appState || {
      userProfile,
      workoutHistory: [],
      attendanceHistory: [],
    };

    const result = await runTransaction(firebaseDb, async (tx) => {
      const snap = await tx.get(targetRef);
      if (!snap.exists()) {
        return { ok: false, reason: 'Challenge not found.' };
      }

      const data = snap.data();
      const participantUids = Array.isArray(data.participantUids) ? [...data.participantUids] : [];

      if (participantUids.includes(uid)) {
        return {
          ok: true,
          alreadyJoined: true,
          challenge: { id: snap.id, ...data },
        };
      }

      if (data.scope === '1v1' && participantUids.length >= 2) {
        return { ok: false, reason: 'This 1v1 challenge already has 2 participants.' };
      }

      const now = Date.now();
      const existingBaseline =
        data.xpBaselines?.[uid] ?? data.memberProgress?.[uid]?.baselineXP;
      const baselineXP =
        existingBaseline != null
          ? Number(existingBaseline)
          : Number(context?.baselineXP ?? userProfile?.currentXP ?? appState?.userProfile?.currentXP) || 0;

      const nextXpBaselines = {
        ...(data.xpBaselines || {}),
        [uid]: baselineXP,
      };
      const nextParticipantUids = [...participantUids, uid];
      const nextParticipantMeta = {
        ...(data.participantMeta || {}),
        [uid]: buildParticipantMeta(uid, userProfile, authUser),
      };

      const progress = computeChallengeProgress(
        { ...data, xpBaselines: nextXpBaselines, _forUid: uid },
        { ...appState, uid }
      );

      const nextMemberProgress = {
        ...(data.memberProgress || {}),
        [uid]: {
          ...progress,
          baselineXP,
          updatedAt: now,
        },
      };

      const nextChallenge = {
        ...data,
        participantUids: nextParticipantUids,
        participantMeta: nextParticipantMeta,
        xpBaselines: nextXpBaselines,
        memberProgress: nextMemberProgress,
        updatedAt: now,
      };
      nextChallenge.winnerUid = determineChallengeWinner(nextChallenge);

      tx.update(
        targetRef,
        cleanFirestoreObject({
          participantUids: nextParticipantUids,
          participantMeta: nextParticipantMeta,
          xpBaselines: nextXpBaselines,
          memberProgress: nextMemberProgress,
          winnerUid: nextChallenge.winnerUid,
          updatedAt: now,
        })
      );

      return {
        ok: true,
        challenge: { id: snap.id, ...nextChallenge },
      };
    });

    return result;
  } catch (err) {
    return {
      ok: false,
      reason: err?.message || 'Could not join challenge.',
    };
  }
}

/**
 * Safe helper to list group options the user belongs to.
 */
export async function listUserGroupOptions(uid) {
  if (!isFirebaseConfigured || !firebaseDb || !uid) return [];
  try {
    const q = query(
      collection(firebaseDb, 'groups'),
      where('memberUids', 'array-contains', uid)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() || {};
      return {
        id: d.id,
        name: data.name || 'Unnamed Group',
        ownerUid: data.ownerUid || '',
        memberUids: Array.isArray(data.memberUids) ? data.memberUids : [],
      };
    });
  } catch {
    return [];
  }
}

/**
 * Create a rematch (or weekly rollover) challenge from an existing source challenge.
 * Offline-safe & non-throwing.
 */
export async function createRematchChallenge(uid, sourceChallenge, context = {}) {
  if (!sourceChallenge) {
    return { ok: false, reason: 'Source challenge is required for a rematch.' };
  }
  const draft = buildRematchDraft(sourceChallenge, {
    startDate: context.startDate || todayISO(),
    endDate: context.endDate || null,
    requesterUid: uid,
    useNextWeeklyWindow: Boolean(context.useNextWeeklyWindow),
  });
  return createChallenge(uid, draft, context);
}

/**
 * Transactionally claim a challenge's XP bounty for an eligible winner (individual or winning team member).
 * Offline-safe & non-throwing.
 */
export async function claimChallengeBounty(challengeId, uid) {
  if (!isFirebaseConfigured || !firebaseDb) {
    return { ok: false, offline: true, reason: 'Cloud sync is not configured.' };
  }
  if (!uid) {
    return { ok: false, offline: true, reason: 'Sign in required to claim XP bounty.' };
  }
  if (!isBrowserOnline()) {
    return {
      ok: false,
      offline: true,
      reason: 'You appear to be offline. Connect to claim your XP bounty.',
    };
  }
  if (!challengeId) {
    return { ok: false, reason: 'Invalid challenge ID.' };
  }

  try {
    const targetRef = doc(firebaseDb, 'challenges', String(challengeId));
    return await runTransaction(firebaseDb, async (tx) => {
      const snap = await tx.get(targetRef);
      if (!snap.exists()) {
        return { ok: false, reason: 'Challenge not found.' };
      }

      const data = snap.data() || {};
      const challenge = { id: snap.id, ...data };
      const xpBounty = Math.min(500, Math.max(0, Number(data.xpBounty) || 0));
      if (xpBounty <= 0) {
        return { ok: false, reason: 'This challenge does not have an XP bounty.' };
      }

      const awardedUids = Array.isArray(data.bountyAwardedUids) ? data.bountyAwardedUids : [];
      if (awardedUids.includes(uid) || data.bountyAwardedTo === uid) {
        return {
          ok: false,
          alreadyClaimed: true,
          xpBounty,
          reason: 'Bounty already claimed.',
        };
      }

      const effectiveWinnerUid = data.winnerUid || determineChallengeWinner(challenge);
      const isTeamBattle = Boolean(data.teamMode && data.teamMode !== 'none');
      const effectiveWinningTeam =
        data.winningTeam ||
        (isTeamBattle ? computeTeamBattleStandings(challenge)?.winningTeam || null : null);

      const eligible = shouldAwardChallengeBounty(
        {
          ...challenge,
          xpBounty,
          winnerUid: effectiveWinnerUid,
          winningTeam: effectiveWinningTeam,
        },
        uid,
        null
      );

      if (!eligible) {
        return {
          ok: false,
          reason: 'Only the winning participant or winning squad can claim this bounty.',
        };
      }

      const updates = {
        bountyAwardedUids: arrayUnion(uid),
        updatedAt: Date.now(),
      };
      if (effectiveWinnerUid && effectiveWinnerUid !== data.winnerUid) {
        updates.winnerUid = effectiveWinnerUid;
      }
      if (isTeamBattle && effectiveWinningTeam && effectiveWinningTeam !== data.winningTeam) {
        updates.winningTeam = effectiveWinningTeam;
      }

      tx.update(targetRef, updates);
      return { ok: true, xpBounty };
    });
  } catch (err) {
    return {
      ok: false,
      reason: err?.message || 'Failed to claim challenge bounty.',
    };
  }
}

/**
 * List challenges the user participates in, plus open challenges in their groups.
 * Accepts options object ({ groupIds }) OR groupIds array directly.
 * Never throws.
 */
export async function listUserChallenges(uid, optionsOrGroupIds = {}) {
  if (!isFirebaseConfigured || !firebaseDb || !uid) return [];

  try {
    const byId = new Map();

    const participantQuery = query(
      collection(firebaseDb, 'challenges'),
      where('participantUids', 'array-contains', uid)
    );
    const participantSnap = await getDocs(participantQuery);
    for (const d of participantSnap.docs) {
      byId.set(d.id, { id: d.id, ...d.data() });
    }

    let groupIds = null;
    if (Array.isArray(optionsOrGroupIds)) {
      groupIds = optionsOrGroupIds;
    } else if (Array.isArray(optionsOrGroupIds?.groupIds)) {
      groupIds = optionsOrGroupIds.groupIds;
    }

    if (groupIds === null) {
      const groups = await listUserGroupOptions(uid);
      groupIds = groups.map((g) => g.id);
    }

    const cleanGroupIds = [...new Set((groupIds || []).filter(Boolean))];
    if (cleanGroupIds.length > 0) {
      for (const chunk of chunkArray(cleanGroupIds, 10)) {
        try {
          const groupChallengeQuery = query(
            collection(firebaseDb, 'challenges'),
            where('groupId', 'in', chunk)
          );
          const groupSnap = await getDocs(groupChallengeQuery);
          for (const d of groupSnap.docs) {
            if (!byId.has(d.id)) {
              byId.set(d.id, { id: d.id, ...d.data() });
            }
          }
        } catch {
          // Ignore optional group query failures (e.g., rules/index mismatch)
        }
      }
    }

    const today = todayISO();
    const list = Array.from(byId.values());
    list.sort((a, b) => {
      const aActive = !a.endDate || a.endDate >= today ? 1 : 0;
      const bActive = !b.endDate || b.endDate >= today ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
      return (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0);
    });

    return list;
  } catch (err) {
    console.warn('listUserChallenges failed:', err);
    return [];
  }
}

/**
 * Recompute and sync challenge progress for a user after workout/attendance updates.
 * Strictly non-throwing and offline-safe.
 */
export async function syncChallengeProgressForUser(uid, userState) {
  const fallbackBadges = evaluateEarnedBadges(userState || {}, []);

  if (!isFirebaseConfigured || !firebaseDb || !uid || !userState) {
    return {
      ok: false,
      skipped: true,
      updatedCount: 0,
      challenges: [],
      completedChallenges: [],
      badges: fallbackBadges,
    };
  }

  if (!isBrowserOnline()) {
    return {
      ok: false,
      offline: true,
      updatedCount: 0,
      challenges: [],
      completedChallenges: [],
      badges: fallbackBadges,
    };
  }

  try {
    const q = query(
      collection(firebaseDb, 'challenges'),
      where('participantUids', 'array-contains', uid)
    );
    const snap = await getDocs(q);

    const today = todayISO();
    const now = Date.now();
    let updatedCount = 0;
    const updatedChallenges = [];
    const completedChallenges = [];

    for (const d of snap.docs) {
      const challenge = { id: d.id, ...d.data() };
      const existingEntry = challenge.memberProgress?.[uid] || {};
      const existingBaseline =
        challenge.xpBaselines?.[uid] ?? existingEntry.baselineXP;

      const challengeForCalc =
        existingBaseline != null
          ? {
              ...challenge,
              _forUid: uid,
              xpBaselines: { ...(challenge.xpBaselines || {}), [uid]: existingBaseline },
            }
          : { ...challenge, _forUid: uid };

      const progress = computeChallengeProgress(challengeForCalc, { ...userState, uid });
      let initializedBaseline = null;
      if (existingBaseline == null) {
        const profileXP = Number(userState?.userProfile?.currentXP ?? userState?.currentXP);
        if (Number.isFinite(profileXP)) {
          initializedBaseline =
            challenge.type === 'xp_sprint'
              ? Math.max(0, profileXP - (Number(progress.currentValue) || 0))
              : profileXP;
        }
      }

      const effectiveBaseline =
        existingBaseline != null ? Number(existingBaseline) : initializedBaseline;

      const nextEntry = {
        ...progress,
        ...(effectiveBaseline != null ? { baselineXP: effectiveBaseline } : {}),
        updatedAt: now,
      };

      const nextMemberProgress = {
        ...(challenge.memberProgress || {}),
        [uid]: nextEntry,
      };

      const draftUpdated = {
        ...challenge,
        ...(initializedBaseline != null
          ? { xpBaselines: { ...(challenge.xpBaselines || {}), [uid]: initializedBaseline } }
          : {}),
        memberProgress: nextMemberProgress,
      };
      const nextWinner = determineChallengeWinner(draftUpdated);
      draftUpdated.winnerUid = nextWinner;

      const isTeamBattle = Boolean(challenge.teamMode && challenge.teamMode !== 'none');
      const nextWinningTeam = isTeamBattle
        ? computeTeamBattleStandings(draftUpdated, today)?.winningTeam || null
        : challenge.winningTeam || null;
      draftUpdated.winningTeam = nextWinningTeam;

      const changed =
        existingEntry.currentValue !== nextEntry.currentValue ||
        Boolean(existingEntry.completed) !== Boolean(nextEntry.completed) ||
        (challenge.winnerUid || null) !== (nextWinner || null) ||
        (isTeamBattle && (challenge.winningTeam || null) !== (nextWinningTeam || null)) ||
        initializedBaseline !== null;

      if (changed) {
        const updatePayload = {
          [`memberProgress.${uid}`]: nextEntry,
          winnerUid: nextWinner,
          updatedAt: now,
        };
        if (isTeamBattle) {
          updatePayload.winningTeam = nextWinningTeam;
        }
        if (initializedBaseline !== null) {
          updatePayload[`xpBaselines.${uid}`] = initializedBaseline;
        }
        await updateDoc(
          doc(firebaseDb, 'challenges', challenge.id),
          cleanFirestoreObject(updatePayload)
        );
        updatedCount += 1;
      }

      updatedChallenges.push(draftUpdated);

      const isTeamWinner =
        isTeamBattle &&
        Boolean(nextWinningTeam) &&
        Boolean(challenge.teams?.[nextWinningTeam]?.memberUids?.includes(uid));

      const isCompletedForUser =
        Boolean(nextEntry.completed) ||
        nextWinner === uid ||
        isTeamWinner ||
        (Boolean(challenge.endDate) && challenge.endDate < today && nextEntry.currentValue > 0);

      if (isCompletedForUser) {
        completedChallenges.push(draftUpdated);
      }
    }

    const badges = evaluateEarnedBadges({ ...userState, uid }, completedChallenges, now);

    return {
      ok: true,
      updatedCount,
      challenges: updatedChallenges,
      completedChallenges,
      badges,
    };
  } catch (err) {
    console.warn('syncChallengeProgressForUser failed:', err);
    return {
      ok: false,
      error: err?.message || 'Challenge sync failed.',
      updatedCount: 0,
      challenges: [],
      completedChallenges: [],
      badges: fallbackBadges,
    };
  }
}

/**
 * Exit/leave a challenge. Removes the user from participants, metadata, and any team rosters.
 * If no participants remain, deletes the challenge document.
 * Offline-safe & non-throwing.
 */
export async function leaveChallenge(challengeId, uid) {
  if (!isFirebaseConfigured || !firebaseDb) {
    return { ok: false, offline: true, reason: 'Cloud sync is not configured.' };
  }
  if (!uid) {
    return { ok: false, offline: true, reason: 'Sign in required to leave a challenge.' };
  }
  if (!isBrowserOnline()) {
    return { ok: false, offline: true, reason: 'You appear to be offline. Connect to leave a challenge.' };
  }
  if (!challengeId) {
    return { ok: false, reason: 'Invalid challenge ID.' };
  }

  try {
    const ref = doc(firebaseDb, 'challenges', challengeId);
    const result = await runTransaction(firebaseDb, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) {
        return { ok: false, reason: 'Challenge not found.' };
      }

      const data = snap.data() || {};
      const existingUids = Array.isArray(data.participantUids) ? data.participantUids : [];
      if (!existingUids.includes(uid)) {
        return { ok: false, reason: 'You are not a participant in this challenge.' };
      }

      const nextUids = existingUids.filter((id) => id !== uid);
      if (nextUids.length === 0) {
        tx.delete(ref);
        return { ok: true, deleted: true };
      }

      const nextMeta = { ...(data.participantMeta || {}) };
      delete nextMeta[uid];
      const nextProgress = { ...(data.memberProgress || {}) };
      delete nextProgress[uid];

      const updates = {
        participantUids: nextUids,
        participantMeta: nextMeta,
        memberProgress: nextProgress,
        updatedAt: Date.now(),
      };

      if (data.teams && typeof data.teams === 'object') {
        updates.teams = {
          alpha: {
            ...(data.teams.alpha || {}),
            memberUids: (data.teams.alpha?.memberUids || []).filter((id) => id !== uid),
          },
          bravo: {
            ...(data.teams.bravo || {}),
            memberUids: (data.teams.bravo?.memberUids || []).filter((id) => id !== uid),
          },
        };
      }

      tx.update(ref, cleanFirestoreObject(updates));
      return { ok: true, deleted: false };
    });

    return result;
  } catch (err) {
    console.warn('leaveChallenge failed:', err);
    return { ok: false, reason: err?.message || 'Could not leave challenge.' };
  }
}
