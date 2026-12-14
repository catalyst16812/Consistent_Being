import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useAppState } from '../context/AppStateContext.jsx';
import { isFirebaseConfigured } from '../services/firebase.js';
import {
  claimChallengeBounty,
  createChallenge,
  createRematchChallenge,
  joinChallenge,
  leaveChallenge,
  listUserChallenges,
  listUserGroupOptions,
  syncChallengeProgressForUser,
} from '../services/challengeService.js';
import { fetchGroupMembers } from '../services/groupService.js';
import { listFriends } from '../services/socialService.js';
import {
  CHALLENGE_TYPES,
  TEAM_BATTLE_MODES,
  XP_BOUNTY_PRESETS,
  buildRematchDraft,
  computeChallengeProgress,
  computeTeamBattleStandings,
  determineChallengeWinner,
  shouldAwardChallengeBounty,
  validateTeamAssignment,
} from '../utils/challengeUtils.js';
import { addDaysISO, formatShort, todayISO } from '../utils/dates.js';
import { EXERCISE_DATABASE } from '../data/exercises.js';

const TYPE_META = {
  consistency_days: { label: 'Consistency Days', emoji: '📅', unitLabel: 'days', defaultTarget: 10 },
  total_workouts: { label: 'Total Workouts', emoji: '🏋️', unitLabel: 'workouts', defaultTarget: 12 },
  xp_sprint: { label: 'XP Sprint', emoji: '⚡', unitLabel: 'XP', defaultTarget: 500 },
  exercise_pr: { label: 'Exercise PR', emoji: '🎯', unitLabel: 'weight', defaultTarget: 100 },
};

function getDaysRemainingLabel(endDate, today) {
  if (!endDate) return 'Open';
  if (endDate < today) return 'Ended';
  if (endDate === today) return 'Ends today';
  const start = new Date(`${today}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  const diffDays = Math.max(0, Math.round((end - start) / 86400000));
  return `${diffDays}d left`;
}

export default function ChallengePanel({
  authUser,
  userProfile,
  appState,
  awardBonusXP: propAwardBonusXP,
}) {
  const { awardBonusXP: ctxAwardBonusXP } = useAppState();
  const awardBonusXP = propAwardBonusXP || ctxAwardBonusXP;

  const effectiveProfile = userProfile || appState?.userProfile || {};
  const effectiveState = useMemo(
    () =>
      appState || {
        userProfile: effectiveProfile,
        workoutHistory: [],
        attendanceHistory: [],
      },
    [appState, effectiveProfile]
  );
  const unit = effectiveProfile?.unit || 'kg';

  const [isOnline, setIsOnline] = useState(
    typeof navigator === 'undefined' ? true : navigator.onLine !== false
  );
  const [challenges, setChallenges] = useState([]);
  const [groupOptions, setGroupOptions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [claimingId, setClaimingId] = useState(null);
  const [filterTab, setFilterTab] = useState('active'); // 'active' | 'completed' | 'all'
  const [showCreate, setShowCreate] = useState(false);
  const [inviteInput, setInviteInput] = useState('');
  const [copiedCodeId, setCopiedCodeId] = useState(null);
  const [feedback, setFeedback] = useState(null); // { tone: 'ok' | 'err', text: string }

  // Create form state
  const [scope, setScope] = useState('group');
  const [groupId, setGroupId] = useState('');
  const [type, setType] = useState('consistency_days');
  const [title, setTitle] = useState('');
  const [exerciseName, setExerciseName] = useState('Flat Barbell Bench Press');
  const [prMetric, setPrMetric] = useState('weight'); // 'weight' | 'reps' | 'both'
  const [targetReps, setTargetReps] = useState(10);
  const [targetValue, setTargetValue] = useState(10);
  const [startDate, setStartDate] = useState(() => todayISO());
  const [endDate, setEndDate] = useState(() => addDaysISO(todayISO(), 14));
  const [xpBounty, setXpBounty] = useState(0);
  const [recurrence, setRecurrence] = useState('none');
  const [rematchMeta, setRematchMeta] = useState(null);

  // Squad Battle state (group owners only)
  const [teamMode, setTeamMode] = useState('none');
  const [alphaName, setAlphaName] = useState('Team Alpha');
  const [bravoName, setBravoName] = useState('Team Bravo');
  const [alphaMemberUids, setAlphaMemberUids] = useState([]);
  const [bravoMemberUids, setBravoMemberUids] = useState([]);
  const [groupMembers, setGroupMembers] = useState([]);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [friends, setFriends] = useState([]);
  const [selectedFriendUids, setSelectedFriendUids] = useState([]);
  const [confirmLeaveId, setConfirmLeaveId] = useState(null);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const exerciseOptions = useMemo(() => {
    const custom = Array.isArray(effectiveState?.customExercises)
      ? effectiveState.customExercises
      : [];
    const seen = new Set();
    const names = [];
    for (const item of [...EXERCISE_DATABASE, ...custom]) {
      const name = item?.name;
      if (name && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        names.push(name);
      }
    }
    return names;
  }, [effectiveState?.customExercises]);

  const loadChallenges = useCallback(async () => {
    if (!isFirebaseConfigured || !authUser?.uid) {
      setChallenges([]);
      setGroupOptions([]);
      return;
    }
    setLoading(true);
    try {
      const [groups, list, friendList] = await Promise.all([
        listUserGroupOptions(authUser.uid),
        listUserChallenges(authUser.uid),
        listFriends(authUser.uid).catch(() => []),
      ]);
      setGroupOptions(groups);
      setChallenges(list);
      setFriends(Array.isArray(friendList) ? friendList : []);
    } finally {
      setLoading(false);
    }
  }, [authUser?.uid]);

  useEffect(() => {
    loadChallenges();
  }, [loadChallenges]);

  const selectedGroup = useMemo(
    () => groupOptions.find((g) => g.id === groupId) || null,
    [groupOptions, groupId]
  );
  const isSelectedGroupOwner = Boolean(
    scope === 'group' &&
      selectedGroup &&
      authUser?.uid &&
      selectedGroup.ownerUid === authUser.uid
  );

  useEffect(() => {
    if (!isSelectedGroupOwner && teamMode !== 'none') {
      setTeamMode('none');
    }
  }, [isSelectedGroupOwner, teamMode]);

  useEffect(() => {
    let cancelled = false;
    if (!showCreate || !isSelectedGroupOwner || !selectedGroup || !isOnline) {
      if (!isSelectedGroupOwner) {
        setGroupMembers([]);
      }
      return undefined;
    }

    setLoadingMembers(true);
    fetchGroupMembers(selectedGroup, authUser?.uid)
      .then((members) => {
        if (!cancelled) {
          setGroupMembers(Array.isArray(members) ? members : []);
        }
      })
      .catch(() => {
        if (!cancelled) setGroupMembers([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingMembers(false);
      });

    return () => {
      cancelled = true;
    };
  }, [showCreate, isSelectedGroupOwner, selectedGroup, authUser?.uid, isOnline]);

  const resetCreateForm = useCallback(() => {
    const today = todayISO();
    setScope('group');
    setGroupId('');
    setType('consistency_days');
    setTitle('');
    setExerciseName('Flat Barbell Bench Press');
    setPrMetric('weight');
    setTargetReps(10);
    setTargetValue(TYPE_META.consistency_days.defaultTarget);
    setStartDate(today);
    setEndDate(addDaysISO(today, 14));
    setXpBounty(0);
    setRecurrence('none');
    setRematchMeta(null);
    setTeamMode('none');
    setAlphaName('Team Alpha');
    setBravoName('Team Bravo');
    setAlphaMemberUids([]);
    setBravoMemberUids([]);
    setSelectedFriendUids([]);
  }, []);

  const handleTypeChange = (nextType) => {
    setType(nextType);
    const meta = TYPE_META[nextType];
    if (meta) {
      setTargetValue(meta.defaultTarget);
    }
  };

  const handleRecurrenceChange = (nextRecurrence) => {
    setRecurrence(nextRecurrence);
    if (!rematchMeta) {
      if (nextRecurrence === 'weekly') {
        setEndDate(addDaysISO(startDate || todayISO(), 6));
      } else {
        setEndDate(addDaysISO(startDate || todayISO(), 14));
      }
    }
  };

  const handleAutoSplit = useCallback(
    (modeOverride = null) => {
      const activeMode = modeOverride || teamMode;
      if (activeMode !== '2v2' && activeMode !== '3v3') return;
      const cap = activeMode === '2v2' ? 2 : 3;
      const candidateUids =
        groupMembers.length > 0
          ? groupMembers.map((m) => m.uid)
          : Array.isArray(selectedGroup?.memberUids)
            ? selectedGroup.memberUids
            : [];
      const uniqueUids = Array.from(new Set(candidateUids.filter(Boolean)));
      // Put current user first so teams feel intuitive
      uniqueUids.sort((a, b) => (a === authUser?.uid ? -1 : b === authUser?.uid ? 1 : 0));

      const nextAlpha = [];
      const nextBravo = [];
      uniqueUids.forEach((id, idx) => {
        if (idx % 2 === 0 && nextAlpha.length < cap) {
          nextAlpha.push(id);
        } else if (nextBravo.length < cap) {
          nextBravo.push(id);
        } else if (nextAlpha.length < cap) {
          nextAlpha.push(id);
        }
      });
      setAlphaMemberUids(nextAlpha);
      setBravoMemberUids(nextBravo);
    },
    [teamMode, groupMembers, selectedGroup?.memberUids, authUser?.uid]
  );

  const handleTeamModeChange = (nextMode) => {
    setTeamMode(nextMode);
    if (nextMode === 'none') {
      setAlphaMemberUids([]);
      setBravoMemberUids([]);
      return;
    }
    const cap = nextMode === '2v2' ? 2 : 3;
    if (alphaMemberUids.length === 0 && bravoMemberUids.length === 0) {
      handleAutoSplit(nextMode);
    } else {
      setAlphaMemberUids((prev) => prev.slice(0, cap));
      setBravoMemberUids((prev) => prev.slice(0, cap));
    }
  };

  const handleAssignMember = (memberUid, targetTeam) => {
    const cap = teamMode === '2v2' ? 2 : 3;
    if (targetTeam === 'none') {
      setAlphaMemberUids((prev) => prev.filter((id) => id !== memberUid));
      setBravoMemberUids((prev) => prev.filter((id) => id !== memberUid));
      return;
    }
    if (targetTeam === 'alpha') {
      setBravoMemberUids((prev) => prev.filter((id) => id !== memberUid));
      setAlphaMemberUids((prev) => {
        if (prev.includes(memberUid)) return prev;
        if (prev.length >= cap) return prev;
        return [...prev, memberUid];
      });
      return;
    }
    if (targetTeam === 'bravo') {
      setAlphaMemberUids((prev) => prev.filter((id) => id !== memberUid));
      setBravoMemberUids((prev) => {
        if (prev.includes(memberUid)) return prev;
        if (prev.length >= cap) return prev;
        return [...prev, memberUid];
      });
    }
  };

  const handleSync = async () => {
    if (!authUser?.uid || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await syncChallengeProgressForUser(authUser.uid, effectiveState);
      await loadChallenges();
      if (res.ok) {
        setFeedback({
          tone: 'ok',
          text:
            res.updatedCount > 0
              ? `Synced ${res.updatedCount} challenge${res.updatedCount === 1 ? '' : 's'}.`
              : 'All challenges are up to date.',
        });
      } else if (res.offline) {
        setFeedback({ tone: 'err', text: 'Offline — progress will sync when reconnected.' });
      } else {
        setFeedback({ tone: 'err', text: res.error || 'Could not sync challenges.' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!authUser?.uid || busy) return;

    const effectiveTeamMode = isSelectedGroupOwner ? teamMode : 'none';
    const teamsPayload =
      effectiveTeamMode !== 'none'
        ? {
            alpha: {
              name: alphaName.trim() || 'Team Alpha',
              memberUids: alphaMemberUids,
            },
            bravo: {
              name: bravoName.trim() || 'Team Bravo',
              memberUids: bravoMemberUids,
            },
          }
        : null;

    if (effectiveTeamMode !== 'none') {
      const check = validateTeamAssignment(
        effectiveTeamMode,
        teamsPayload,
        selectedGroup?.memberUids || []
      );
      if (!check.valid) {
        setFeedback({ tone: 'err', text: check.reason });
        return;
      }
    }

    setBusy(true);
    setFeedback(null);
    try {
      const res = await createChallenge(
        authUser.uid,
        {
          title,
          type,
          scope,
          groupId: scope === 'group' && groupId ? groupId : null,
          exerciseName: type === 'exercise_pr' ? exerciseName : null,
          metric: type === 'exercise_pr' ? prMetric : null,
          targetReps: type === 'exercise_pr' && prMetric === 'both' ? Math.max(1, Number(targetReps) || 1) : null,
          unit,
          targetValue: Number(targetValue) || 1,
          startDate,
          endDate,
          xpBounty: Number(xpBounty) || 0,
          recurrence,
          recurrenceStreak: rematchMeta?.recurrenceStreak || 0,
          rematchFromChallengeId: rematchMeta?.rematchFromChallengeId || null,
          parentChallengeId: rematchMeta?.parentChallengeId || null,
          roundNumber: rematchMeta?.roundNumber || 1,
          participantUids:
            rematchMeta?.participantUids ||
            (selectedFriendUids.length > 0 ? selectedFriendUids : null),
          participantMeta:
            rematchMeta?.participantMeta ||
            (selectedFriendUids.length > 0
              ? Object.fromEntries(
                  friends
                    .filter((f) => selectedFriendUids.includes(f.uid))
                    .map((f) => [f.uid, f])
                )
              : null),
          teamMode: effectiveTeamMode,
          teams: teamsPayload,
          teamMemberProfiles: effectiveTeamMode !== 'none' ? groupMembers : null,
        },
        {
          authUser,
          userProfile: effectiveProfile,
          appState: effectiveState,
        }
      );

      if (res.ok) {
        setFeedback({
          tone: 'ok',
          text: `Challenge created! Invite code: ${res.challenge.inviteCode}`,
        });
        resetCreateForm();
        setShowCreate(false);
        await loadChallenges();
      } else {
        setFeedback({ tone: 'err', text: res.reason || 'Failed to create challenge.' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePrefillRematch = (challenge, { useNextWeeklyWindow = false } = {}) => {
    const draft = buildRematchDraft(challenge, {
      requesterUid: authUser.uid,
      useNextWeeklyWindow,
    });
    setScope(draft.scope);
    setGroupId(draft.groupId || '');
    setType(draft.type);
    setTitle(draft.title);
    if (draft.exerciseName) setExerciseName(draft.exerciseName);
    setPrMetric(draft.metric || 'weight');
    setTargetReps(draft.targetReps || 10);
    setTargetValue(draft.targetValue);
    setStartDate(draft.startDate);
    setEndDate(draft.endDate);
    setXpBounty(draft.xpBounty || 0);
    setRecurrence(draft.recurrence || 'none');
    setTeamMode(draft.teamMode || 'none');
    if (draft.teams) {
      setAlphaName(draft.teams.alpha?.name || 'Team Alpha');
      setBravoName(draft.teams.bravo?.name || 'Team Bravo');
      setAlphaMemberUids(draft.teams.alpha?.memberUids || []);
      setBravoMemberUids(draft.teams.bravo?.memberUids || []);
    } else {
      setAlphaName('Team Alpha');
      setBravoName('Team Bravo');
      setAlphaMemberUids([]);
      setBravoMemberUids([]);
    }
    setRematchMeta({
      rematchFromChallengeId: draft.rematchFromChallengeId,
      parentChallengeId: draft.parentChallengeId,
      roundNumber: draft.roundNumber,
      recurrenceStreak: draft.recurrenceStreak,
      participantUids: draft.participantUids,
      participantMeta: draft.participantMeta,
    });
    setShowCreate(true);
    setFeedback({
      tone: 'ok',
      text: `Rematch pre-filled (Round ${draft.roundNumber}). Review and launch!`,
    });
  };

  const handleDirectNextWeek = async (challenge) => {
    if (!authUser?.uid || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await createRematchChallenge(authUser.uid, challenge, {
        useNextWeeklyWindow: true,
        authUser,
        userProfile: effectiveProfile,
        appState: effectiveState,
      });
      if (res.ok) {
        setFeedback({
          tone: 'ok',
          text: `Next week started! Round ${res.challenge.roundNumber} (${res.challenge.startDate} – ${res.challenge.endDate})`,
        });
        setFilterTab('active');
        await loadChallenges();
      } else {
        setFeedback({ tone: 'err', text: res.reason || 'Could not launch next week.' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleLeave = async (challengeId) => {
    if (!authUser?.uid || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await leaveChallenge(challengeId, authUser.uid);
      if (res.ok) {
        setConfirmLeaveId(null);
        setFeedback({
          tone: 'ok',
          text: res.deleted ? 'Challenge deleted (no participants left).' : 'You left the challenge.',
        });
        await loadChallenges();
      } else {
        setFeedback({ tone: 'err', text: res.reason || 'Could not leave challenge.' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleClaimBounty = async (challenge) => {
    if (!authUser?.uid || busy || claimingId) return;
    setClaimingId(challenge.id);
    setFeedback(null);
    try {
      const res = await claimChallengeBounty(challenge.id, authUser.uid);
      if (res.ok) {
        if (typeof awardBonusXP === 'function') {
          awardBonusXP(res.xpBounty, challenge.title || 'Challenge Bounty', challenge.id);
        }
        setFeedback({
          tone: 'ok',
          text: `Claimed +${res.xpBounty} XP Bounty from "${challenge.title}"!`,
        });
        await loadChallenges();
      } else {
        setFeedback({ tone: 'err', text: res.reason || 'Could not claim XP bounty.' });
      }
    } finally {
      setClaimingId(null);
    }
  };

  const handleJoin = async (codeOrId) => {
    if (!authUser?.uid || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await joinChallenge(authUser.uid, codeOrId, {
        authUser,
        userProfile: effectiveProfile,
        appState: effectiveState,
      });
      if (res.ok) {
        setFeedback({
          tone: 'ok',
          text: res.alreadyJoined
            ? 'You are already in this challenge.'
            : `Joined "${res.challenge.title}"!`,
        });
        setInviteInput('');
        await loadChallenges();
      } else {
        setFeedback({ tone: 'err', text: res.reason || 'Could not join challenge.' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCopyCode = async (challenge) => {
    if (!challenge?.inviteCode) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(challenge.inviteCode);
      }
      setCopiedCodeId(challenge.id);
      setTimeout(() => setCopiedCodeId(null), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  if (!isFirebaseConfigured) {
    return (
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-black text-slate-100">🏆 Challenges</h2>
          <span className="rounded-full border border-slate-700 bg-slate-800 px-2.5 py-0.5 text-[10px] font-bold text-slate-300">
            Local Only
          </span>
        </div>
        <p className="text-xs text-slate-400">
          Challenges require Firebase cloud sync configuration. Your offline workouts, XP, and badges continue tracking locally.
        </p>
      </section>
    );
  }

  if (!authUser?.uid) {
    return (
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-black text-slate-100">🏆 Challenges</h2>
          <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-bold text-amber-300">
            Sign In Required
          </span>
        </div>
        <p className="text-xs text-slate-400">
          Sign in with Google to create or join 1v1 duels and group fitness challenges with live progress tracking.
        </p>
      </section>
    );
  }

  const today = todayISO();
  const enrichedChallenges = challenges.map((c) => {
    const isParticipant = Array.isArray(c.participantUids) && c.participantUids.includes(authUser.uid);
    const liveProgress = isParticipant
      ? computeChallengeProgress({ ...c, _forUid: authUser.uid }, { ...effectiveState, uid: authUser.uid })
      : null;

    const mergedMemberProgress = { ...(c.memberProgress || {}) };
    if (isParticipant && liveProgress) {
      mergedMemberProgress[authUser.uid] = {
        ...(mergedMemberProgress[authUser.uid] || {}),
        ...liveProgress,
      };
    }

    const winnerUid = c.winnerUid || determineChallengeWinner({ ...c, memberProgress: mergedMemberProgress }, today);
    const teamStandings =
      c.teamMode && c.teamMode !== 'none'
        ? computeTeamBattleStandings({ ...c, memberProgress: mergedMemberProgress }, today)
        : null;
    const winningTeam = c.winningTeam || teamStandings?.winningTeam || null;
    const isEnded = Boolean(c.endDate && c.endDate < today);
    const isCompleted =
      Boolean(liveProgress?.completed) ||
      Boolean(winnerUid) ||
      Boolean(winningTeam) ||
      isEnded;

    const canClaimBounty =
      isCompleted &&
      shouldAwardChallengeBounty(
        { ...c, winnerUid, winningTeam },
        authUser.uid,
        effectiveProfile
      );
    const alreadyClaimedBounty =
      Number(c.xpBounty) > 0 &&
      ((Array.isArray(c.bountyAwardedUids) && c.bountyAwardedUids.includes(authUser.uid)) ||
        c.bountyAwardedTo === authUser.uid ||
        (Array.isArray(effectiveProfile?.claimedChallengeBounties) &&
          effectiveProfile.claimedChallengeBounties.includes(c.id)));

    return {
      ...c,
      isParticipant,
      liveProgress,
      mergedMemberProgress,
      winnerUid,
      teamStandings,
      winningTeam,
      isEnded,
      isCompleted,
      canClaimBounty,
      alreadyClaimedBounty,
    };
  });

  const activeCount = enrichedChallenges.filter((c) => !c.isCompleted).length;
  const completedCount = enrichedChallenges.filter((c) => c.isCompleted).length;

  const filteredChallenges = enrichedChallenges.filter((c) => {
    if (filterTab === 'active') return !c.isCompleted;
    if (filterTab === 'completed') return c.isCompleted;
    return true;
  });

  return (
    <div className="space-y-3">
      {/* Header & Controls */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-black text-slate-100">🏆 Challenges</h2>
            <p className="text-[11px] text-slate-400">
              {activeCount} active · {completedCount} completed
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {!isOnline && (
              <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-bold text-amber-300">
                Offline
              </span>
            )}
            <button
              type="button"
              onClick={handleSync}
              disabled={busy || !isOnline}
              className="rounded-xl border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
            >
              ↻ Sync
            </button>
            <button
              type="button"
              onClick={() => setShowCreate((prev) => !prev)}
              className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25"
            >
              {showCreate ? 'Close' : '+ New'}
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
              feedback.tone === 'ok'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* Join by invite code */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleJoin(inviteInput);
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={inviteInput}
            onChange={(e) => setInviteInput(e.target.value)}
            placeholder="Challenge code (e.g. CH-A1B2C3)"
            className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !isOnline || !inviteInput.trim()}
            className="shrink-0 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-black text-slate-950 hover:bg-emerald-400 disabled:opacity-50 active:scale-[0.98]"
          >
            Join
          </button>
        </form>

        {/* Collapsible Create Challenge Form */}
        {showCreate && (
          <form
            onSubmit={handleCreate}
            className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3"
          >
            {rematchMeta && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-[11px] font-bold text-sky-200">
                <span>
                  🔄 Rematch · Round {rematchMeta.roundNumber}
                  {rematchMeta.participantUids?.length
                    ? ` · ${rematchMeta.participantUids.length} participants`
                    : ''}
                </span>
                <button
                  type="button"
                  onClick={resetCreateForm}
                  className="rounded-lg border border-sky-400/40 px-2 py-0.5 text-[10px] font-bold text-sky-200 hover:bg-sky-500/20"
                >
                  Clear
                </button>
              </div>
            )}

            <div className="flex rounded-2xl border border-slate-800 bg-slate-900/90 p-1">
              <button
                type="button"
                onClick={() => setScope('group')}
                className={`flex-1 rounded-xl py-1.5 text-xs font-bold transition ${
                  scope === 'group'
                    ? 'bg-emerald-500 text-slate-950 shadow-md'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Group Challenge
              </button>
              <button
                type="button"
                onClick={() => setScope('1v1')}
                className={`flex-1 rounded-xl py-1.5 text-xs font-bold transition ${
                  scope === '1v1'
                    ? 'bg-emerald-500 text-slate-950 shadow-md'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                1v1 Duel
              </button>
            </div>

            {scope === 'group' && groupOptions.length > 0 && (
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-400">Group (Optional)</span>
                <select
                  value={groupId}
                  onChange={(e) => {
                    setGroupId(e.target.value);
                    setAlphaMemberUids([]);
                    setBravoMemberUids([]);
                  }}
                  className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                >
                  <option value="">Open Invite Only</option>
                  {groupOptions.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {isSelectedGroupOwner && (
              <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-900/70 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-300">
                    ⚔️ Squad Battle Mode
                  </span>
                  {teamMode !== 'none' && (
                    <button
                      type="button"
                      onClick={() => handleAutoSplit()}
                      className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/25"
                    >
                      Auto-Split
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: 'none', label: 'Individual' },
                    { id: '2v2', label: '2v2 Squad Battle' },
                    { id: '3v3', label: '3v3 Squad Battle' },
                  ].map((modeOpt) => (
                    <button
                      key={modeOpt.id}
                      type="button"
                      onClick={() => handleTeamModeChange(modeOpt.id)}
                      className={`rounded-xl border px-2 py-1.5 text-[11px] font-bold transition ${
                        teamMode === modeOpt.id
                          ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
                          : 'border-slate-700 bg-slate-800/70 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {modeOpt.label}
                    </button>
                  ))}
                </div>

                {TEAM_BATTLE_MODES.includes(teamMode) && teamMode !== 'none' && (
                  <div className="space-y-2.5 pt-1">
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block space-y-1">
                        <span className="text-[10px] font-bold text-emerald-300">
                          Team Alpha Name
                        </span>
                        <input
                          type="text"
                          value={alphaName}
                          onChange={(e) => setAlphaName(e.target.value)}
                          maxLength={24}
                          className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[10px] font-bold text-sky-300">
                          Team Bravo Name
                        </span>
                        <input
                          type="text"
                          value={bravoName}
                          onChange={(e) => setBravoName(e.target.value)}
                          maxLength={24}
                          className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                        />
                      </label>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10px] font-bold text-slate-400">
                        <span>
                          Assign Members (max {teamMode === '2v2' ? 2 : 3} per squad)
                        </span>
                        <span>
                          Alpha {alphaMemberUids.length} · Bravo {bravoMemberUids.length}
                        </span>
                      </div>

                      {loadingMembers ? (
                        <p className="text-[11px] text-slate-400">Loading group buddies...</p>
                      ) : (
                        <div className="max-h-44 space-y-1 overflow-y-auto pr-0.5">
                          {(groupMembers.length > 0
                            ? groupMembers
                            : (selectedGroup?.memberUids || []).map((uid) => ({
                                uid,
                                displayName: uid === authUser.uid ? 'You' : uid,
                              }))
                          ).map((member) => {
                            const onAlpha = alphaMemberUids.includes(member.uid);
                            const onBravo = bravoMemberUids.includes(member.uid);
                            const cap = teamMode === '2v2' ? 2 : 3;
                            const label =
                              member.displayName ||
                              (member.handle ? `@${member.handle}` : 'Lifter');
                            return (
                              <div
                                key={member.uid}
                                className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5"
                              >
                                <span className="truncate text-[11px] font-semibold text-slate-200">
                                  {label}
                                  {member.uid === authUser.uid ? ' (You)' : ''}
                                </span>
                                <div className="flex shrink-0 items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={!onAlpha && alphaMemberUids.length >= cap}
                                    onClick={() =>
                                      handleAssignMember(
                                        member.uid,
                                        onAlpha ? 'none' : 'alpha'
                                      )
                                    }
                                    className={`rounded-md px-2 py-0.5 text-[10px] font-bold disabled:opacity-40 ${
                                      onAlpha
                                        ? 'bg-emerald-500 text-slate-950'
                                        : 'border border-slate-700 bg-slate-800 text-slate-300'
                                    }`}
                                  >
                                    Alpha
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!onBravo && bravoMemberUids.length >= cap}
                                    onClick={() =>
                                      handleAssignMember(
                                        member.uid,
                                        onBravo ? 'none' : 'bravo'
                                      )
                                    }
                                    className={`rounded-md px-2 py-0.5 text-[10px] font-bold disabled:opacity-40 ${
                                      onBravo
                                        ? 'bg-sky-500 text-slate-950'
                                        : 'border border-slate-700 bg-slate-800 text-slate-300'
                                    }`}
                                  >
                                    Bravo
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-slate-400">Challenge Type</span>
              <select
                value={type}
                onChange={(e) => handleTypeChange(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
              >
                {CHALLENGE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {TYPE_META[t].emoji} {TYPE_META[t].label}
                  </option>
                ))}
              </select>
            </label>

            {type === 'exercise_pr' && (
              <div className="space-y-2.5">
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold text-slate-400">Target Exercise</span>
                  <select
                    value={exerciseName}
                    onChange={(e) => setExerciseName(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                  >
                    {exerciseOptions.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="space-y-1">
                  <span className="text-[11px] font-bold text-slate-400">Track PR By</span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[
                      { id: 'weight', label: 'Weight' },
                      { id: 'reps', label: 'Reps' },
                      { id: 'both', label: 'Weight + Reps' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setPrMetric(opt.id);
                          if (opt.id === 'reps' && Number(targetValue) >= 50) {
                            setTargetValue(20);
                          }
                        }}
                        className={`rounded-xl border px-2 py-1.5 text-[11px] font-bold transition ${
                          prMetric === opt.id
                            ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
                            : 'border-slate-700 bg-slate-800/80 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-slate-400">Title</span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={TYPE_META[type]?.label || 'Challenge Title'}
                className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-slate-400">
                {type === 'exercise_pr' && prMetric === 'reps'
                  ? 'Target (reps)'
                  : type === 'exercise_pr' && prMetric === 'both'
                    ? `Target Weight (${unit})`
                    : `Target (${type === 'exercise_pr' ? unit : TYPE_META[type]?.unitLabel || 'goal'})`}
                {isSelectedGroupOwner && teamMode !== 'none' ? ' per member' : ''}
              </span>
              <input
                type="number"
                min="1"
                step="any"
                value={targetValue}
                onChange={(e) => setTargetValue(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
              />
            </label>

            {type === 'exercise_pr' && prMetric === 'both' && (
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-400">
                  Minimum Reps per Set
                </span>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={targetReps}
                  onChange={(e) => setTargetReps(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                />
              </label>
            )}

            {teamMode === 'none' && friends.length > 0 && !rematchMeta && (
              <div className="space-y-1.5">
                <span className="text-[11px] font-bold text-slate-400">
                  👥 Invite Friends ({scope === '1v1' ? 'Pick 1 opponent' : 'Optional'})
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {friends.map((f) => {
                    const selected = selectedFriendUids.includes(f.uid);
                    return (
                      <button
                        key={f.uid}
                        type="button"
                        onClick={() => {
                          setSelectedFriendUids((prev) => {
                            if (prev.includes(f.uid)) return prev.filter((id) => id !== f.uid);
                            return scope === '1v1' ? [f.uid] : [...prev, f.uid];
                          });
                        }}
                        className={`rounded-xl border px-2.5 py-1 text-[11px] font-bold transition ${
                          selected
                            ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
                            : 'border-slate-700 bg-slate-800/80 text-slate-300 hover:border-slate-600'
                        }`}
                      >
                        {selected ? '✓ ' : '+ '}
                        {f.displayName || (f.handle ? `@${f.handle}` : 'Friend')}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* XP Bounty Selector */}
            <div className="space-y-1">
              <span className="text-[11px] font-bold text-slate-400">
                ⚡ Winner XP Bounty (Optional)
              </span>
              <div className="flex flex-wrap gap-1.5">
                {XP_BOUNTY_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setXpBounty(preset)}
                    className={`rounded-xl border px-2.5 py-1 text-[11px] font-bold transition ${
                      Number(xpBounty) === preset
                        ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                        : 'border-slate-700 bg-slate-800/80 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {preset === 0 ? 'None' : `${preset} XP`}
                  </button>
                ))}
              </div>
            </div>

            {/* Recurrence Toggle */}
            <div className="space-y-1">
              <span className="text-[11px] font-bold text-slate-400">🔁 Recurrence</span>
              <div className="flex rounded-2xl border border-slate-800 bg-slate-900/90 p-1">
                <button
                  type="button"
                  onClick={() => handleRecurrenceChange('none')}
                  className={`flex-1 rounded-xl py-1.5 text-xs font-bold transition ${
                    recurrence === 'none'
                      ? 'bg-emerald-500 text-slate-950 shadow-md'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  One-time
                </button>
                <button
                  type="button"
                  onClick={() => handleRecurrenceChange('weekly')}
                  className={`flex-1 rounded-xl py-1.5 text-xs font-bold transition ${
                    recurrence === 'weekly'
                      ? 'bg-emerald-500 text-slate-950 shadow-md'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Weekly Recurring
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-400">Start Date</span>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-400">End Date</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                />
              </label>
            </div>

            <button
              type="submit"
              disabled={busy || !isOnline}
              className="w-full rounded-xl bg-emerald-500 py-2.5 text-xs font-black text-slate-950 hover:bg-emerald-400 disabled:opacity-50 active:scale-[0.98]"
            >
              {busy
                ? 'Creating...'
                : rematchMeta
                  ? `Launch Rematch (Round ${rematchMeta.roundNumber})`
                  : 'Create Challenge'}
            </button>
          </form>
        )}

        {/* Filter Tabs */}
        <div className="flex rounded-2xl border border-slate-800 bg-slate-900/90 p-1">
          {[
            { id: 'active', label: `Active (${activeCount})` },
            { id: 'completed', label: `Completed (${completedCount})` },
            { id: 'all', label: `All (${enrichedChallenges.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterTab(tab.id)}
              className={`flex-1 rounded-xl py-1.5 text-xs font-bold transition ${
                filterTab === tab.id
                  ? 'bg-emerald-500 text-slate-950 shadow-md'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </section>

      {/* Challenge Cards */}
      {loading && challenges.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 text-center text-xs text-slate-400">
          Loading challenges...
        </div>
      ) : filteredChallenges.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 text-center space-y-1">
          <p className="text-lg">🎯</p>
          <p className="text-xs font-bold text-slate-200">No challenges in this view</p>
          <p className="text-[11px] text-slate-400">
            Create a 1v1 duel or group challenge, or paste an invite code above.
          </p>
        </div>
      ) : (
        filteredChallenges.map((c) => {
          const meta = TYPE_META[c.type] || TYPE_META.total_workouts;
          const unitDisplay =
            c.type === 'exercise_pr'
              ? c.metric === 'reps'
                ? 'reps'
                : c.metric === 'both'
                  ? `${c.unit || unit} (×${c.targetReps || 1}+ reps)`
                  : c.unit || unit
              : meta.unitLabel;
          const participants = (Array.isArray(c.participantUids) ? c.participantUids : [])
            .map((uid) => {
              const p = c.mergedMemberProgress[uid] || {
                currentValue: 0,
                targetValue: c.targetValue,
                pct: 0,
                completed: false,
              };
              const profileMeta = c.participantMeta?.[uid] || {};
              return {
                uid,
                name: profileMeta.displayName || profileMeta.handle || (uid === authUser.uid ? 'You' : 'Lifter'),
                ...p,
              };
            })
            .sort((a, b) => (Number(b.currentValue) || 0) - (Number(a.currentValue) || 0));

          return (
            <article
              key={c.id}
              className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-full border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-300">
                      {meta.emoji} {meta.label}
                    </span>
                    <span className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-slate-300">
                      {c.scope === '1v1' ? '1v1' : 'Group'}
                    </span>
                    {c.teamMode && c.teamMode !== 'none' && (
                      <span className="rounded-full border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-bold text-indigo-300">
                        ⚔️ {c.teamMode.toUpperCase()} Squad
                      </span>
                    )}
                    {Number(c.xpBounty) > 0 && (
                      <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                        ⚡ +{c.xpBounty} XP Bounty
                      </span>
                    )}
                    {c.recurrence === 'weekly' && (
                      <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                        🔁 Weekly{Number(c.recurrenceStreak) > 0 ? ` (Streak ×${c.recurrenceStreak})` : ''}
                      </span>
                    )}
                    {(c.rematchFromChallengeId || (Number(c.roundNumber) || 1) > 1) && (
                      <span className="rounded-full border border-purple-500/40 bg-purple-500/15 px-2 py-0.5 text-[10px] font-bold text-purple-300">
                        🔄 Rematch{Number(c.roundNumber) > 1 ? ` · Rd ${c.roundNumber}` : ''}
                      </span>
                    )}
                    <span className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-slate-300">
                      {getDaysRemainingLabel(c.endDate, today)}
                    </span>
                  </div>
                  <h3 className="text-sm font-black text-slate-100">{c.title}</h3>
                  {c.type === 'exercise_pr' && c.exerciseName && (
                    <p className="text-[11px] font-semibold text-emerald-300">{c.exerciseName}</p>
                  )}
                  <p className="text-[11px] text-slate-400">
                    {c.startDate ? formatShort(c.startDate) : '—'} – {c.endDate ? formatShort(c.endDate) : '—'}
                  </p>
                </div>

                {c.inviteCode && (
                  <button
                    type="button"
                    onClick={() => handleCopyCode(c)}
                    className="shrink-0 rounded-full border border-slate-700 bg-slate-800 px-2.5 py-1 text-[10px] font-bold text-slate-300 hover:bg-slate-700"
                    title="Copy challenge code"
                  >
                    {copiedCodeId === c.id ? `✓ ${c.inviteCode}` : `📋 ${c.inviteCode}`}
                  </button>
                )}
              </div>

              {!c.isParticipant ? (
                <button
                  type="button"
                  onClick={() => handleJoin(c.id)}
                  disabled={busy || !isOnline}
                  className="w-full rounded-xl bg-emerald-500 py-2 text-xs font-black text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                >
                  Join Challenge
                </button>
              ) : (
                c.liveProgress && (
                  <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-200">
                        Your Progress: {c.liveProgress.currentValue} / {c.liveProgress.targetValue} {unitDisplay}
                      </span>
                      <span
                        className={`font-black ${
                          c.liveProgress.completed ? 'text-emerald-300' : 'text-slate-300'
                        }`}
                      >
                        {c.liveProgress.completed ? '✓ Completed' : `${c.liveProgress.pct}%`}
                      </span>
                    </div>
                    <div className="h-2.5 overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-lime-400 transition-all duration-500"
                        style={{ width: `${c.liveProgress.pct}%` }}
                      />
                    </div>
                  </div>
                )
              )}

              {/* Squad Battle Standings vs Individual Standings */}
              {c.teamStandings ? (
                <div className="space-y-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Squad Battle ({c.teamMode?.toUpperCase()})
                  </p>
                  <div className="space-y-2">
                    {[
                      { key: 'alpha', team: c.teamStandings.alpha, accent: 'emerald' },
                      { key: 'bravo', team: c.teamStandings.bravo, accent: 'sky' },
                    ].map(({ key, team, accent }) => {
                      const otherKey = key === 'alpha' ? 'bravo' : 'alpha';
                      const otherTeam = c.teamStandings[otherKey];
                      const isWinningTeam = c.winningTeam === key;
                      const isLeading =
                        !c.winningTeam &&
                        team.totalValue > 0 &&
                        team.totalValue > (otherTeam?.totalValue || 0);
                      const barClass =
                        accent === 'emerald'
                          ? 'from-emerald-500 to-lime-400'
                          : 'from-sky-500 to-cyan-400';

                      return (
                        <div
                          key={key}
                          className={`space-y-2 rounded-xl border p-3 ${
                            isWinningTeam
                              ? 'border-amber-500/50 bg-amber-500/5'
                              : 'border-slate-800 bg-slate-950/60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="flex items-center gap-1.5 font-black text-slate-100">
                              {(isWinningTeam || isLeading) && (
                                <span
                                  className="text-amber-300"
                                  title={isWinningTeam ? 'Winning Squad' : 'Leading Squad'}
                                >
                                  👑
                                </span>
                              )}
                              <span>{team.name}</span>
                            </span>
                            <span className="font-bold text-slate-300">
                              {team.totalValue} / {team.targetValue} {unitDisplay} ({team.pct}%)
                            </span>
                          </div>
                          <div className="h-2.5 overflow-hidden rounded-full bg-slate-800">
                            <div
                              className={`h-full rounded-full bg-gradient-to-r ${barClass} transition-all duration-500`}
                              style={{ width: `${team.pct}%` }}
                            />
                          </div>
                          <div className="space-y-1 pt-0.5">
                            {team.members.map((m) => {
                              const isMe = m.uid === authUser.uid;
                              return (
                                <div
                                  key={m.uid}
                                  className="flex items-center justify-between text-[11px]"
                                >
                                  <span
                                    className={`truncate font-semibold ${
                                      isMe ? 'text-emerald-300' : 'text-slate-300'
                                    }`}
                                  >
                                    {m.displayName}
                                    {isMe ? ' (You)' : ''}
                                  </span>
                                  <span className="shrink-0 font-bold text-slate-400">
                                    {m.currentValue} / {c.targetValue} {unitDisplay}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Standings ({participants.length})
                  </p>
                  <div className="space-y-1">
                    {participants.map((p, idx) => {
                      const isWinner = c.winnerUid && c.winnerUid === p.uid;
                      const isMe = p.uid === authUser.uid;
                      return (
                        <div
                          key={p.uid}
                          className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-[11px] font-black text-slate-500">#{idx + 1}</span>
                            {isWinner && (
                              <span className="text-amber-300" title="Challenge Winner">
                                👑
                              </span>
                            )}
                            <span className={`truncate font-bold ${isMe ? 'text-emerald-300' : 'text-slate-200'}`}>
                              {p.name}{isMe ? ' (You)' : ''}
                            </span>
                          </div>
                          <span className="shrink-0 font-bold text-slate-300">
                            {p.currentValue} / {c.targetValue} {unitDisplay} ({p.pct}%)
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Exit Challenge Action */}
              {c.isParticipant && (
                <div className="flex items-center justify-end gap-2 pt-1">
                  {confirmLeaveId === c.id ? (
                    <>
                      <span className="text-[11px] font-semibold text-rose-300">Leave challenge?</span>
                      <button
                        type="button"
                        onClick={() => handleLeave(c.id)}
                        disabled={busy || !isOnline}
                        className="rounded-xl border border-rose-500/50 bg-rose-500/20 px-2.5 py-1 text-[11px] font-bold text-rose-200 hover:bg-rose-500/30 disabled:opacity-50"
                      >
                        Confirm Exit
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmLeaveId(null)}
                        className="rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-300 hover:bg-slate-700"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmLeaveId(c.id)}
                      disabled={busy || !isOnline}
                      className="rounded-xl border border-slate-700 bg-slate-800/70 px-2.5 py-1 text-[11px] font-bold text-slate-400 hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-50"
                    >
                      Exit Challenge
                    </button>
                  )}
                </div>
              )}

              {/* Completed Actions: Claim Bounty, Rematch, Next Week */}
              {c.isCompleted && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {c.canClaimBounty && (
                    <button
                      type="button"
                      onClick={() => handleClaimBounty(c)}
                      disabled={busy || claimingId === c.id || !isOnline}
                      className="rounded-xl bg-amber-400 px-3 py-1.5 text-xs font-black text-slate-950 hover:bg-amber-300 disabled:opacity-50 active:scale-[0.98]"
                    >
                      {claimingId === c.id
                        ? 'Claiming...'
                        : `⚡ Claim +${c.xpBounty} XP Bounty`}
                    </button>
                  )}
                  {!c.canClaimBounty && c.alreadyClaimedBounty && (
                    <span className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-bold text-amber-300">
                      ✓ +{c.xpBounty} XP Claimed
                    </span>
                  )}
                  {c.recurrence === 'weekly' && (
                    <button
                      type="button"
                      onClick={() => handleDirectNextWeek(c)}
                      disabled={busy || !isOnline}
                      className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
                    >
                      🔁 Next Week
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      handlePrefillRematch(c, {
                        useNextWeeklyWindow: c.recurrence === 'weekly',
                      })
                    }
                    disabled={busy}
                    className="rounded-xl border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-bold text-sky-300 hover:bg-sky-500/25 disabled:opacity-50"
                  >
                    🔄 Rematch
                  </button>
                </div>
              )}
            </article>
          );
        })
      )}
    </div>
  );
}
