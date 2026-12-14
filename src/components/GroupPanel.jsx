import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { isFirebaseConfigured } from '../services/firebase.js';
import {
  addGroupEventComment,
  buildGroupInviteLink,
  computeGroupLeaderboard,
  createGroup,
  DEFAULT_NUDGE_MIN_INACTIVE_DAYS,
  DEFAULT_PRIVACY,
  deleteGroupEventComment,
  fetchGroupEvents,
  fetchGroupMembers,
  getInactiveGroupMembers,
  getLeaderboardDateRange,
  GROUP_KUDO_EMOJIS,
  HIDDEN_LABEL,
  joinGroupByInviteCode,
  leaveGroup,
  listUserGroups,
  MAX_GROUP_MEMBERS,
  normalizeGroupInviteCode,
  normalizePrivacy,
  postGroupEvent,
  resolveGroupEventPrivacy,
  sendGroupNudge,
  toggleEventKudos,
} from '../services/groupService.js';

const METRIC_TABS = [
  { key: 'consistency', label: 'Consistency %' },
  { key: 'xp', label: 'XP Earned' },
  { key: 'streak', label: 'Streak' },
  { key: 'sessions', label: 'Sessions' },
  { key: 'relative_strength', label: 'Rel. Strength' },
  { key: 'improvement', label: '% Improved' },
];

function loadLocalNudgeCooldowns(groupId) {
  if (!groupId || typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(`cb_nudge_cooldowns_${groupId}`);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveLocalNudgeCooldown(groupId, targetUid, ts = Date.now()) {
  if (!groupId || !targetUid || typeof window === 'undefined' || !window.localStorage) {
    return {};
  }
  const current = loadLocalNudgeCooldowns(groupId);
  const next = { ...current, [targetUid]: ts };
  try {
    window.localStorage.setItem(`cb_nudge_cooldowns_${groupId}`, JSON.stringify(next));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
  return next;
}

const PERIOD_TABS = [
  { key: 'weekly', label: 'Weekly' },
  { key: 'monthly', label: 'Monthly' },
];

function formatRelativeTime(ts) {
  if (!ts) return 'just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - Number(ts)) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

function getLatestSession(workoutHistory = []) {
  if (!Array.isArray(workoutHistory) || workoutHistory.length === 0) return null;
  return [...workoutHistory].sort((a, b) => {
    const dateCmp = String(b?.date || '').localeCompare(String(a?.date || ''));
    if (dateCmp !== 0) return dateCmp;
    return (Number(b?.updatedAt) || 0) - (Number(a?.updatedAt) || 0);
  })[0];
}

function buildWorkoutSummary(session, unit = 'kg') {
  if (!session) return { summary: '', topPR: null };
  const exercises = Array.isArray(session.exercises) ? session.exercises : [];
  const totalSets = exercises.reduce(
    (sum, ex) => sum + (Array.isArray(ex?.sets) ? ex.sets.length : 0),
    0
  );
  let bestWeight = 0;
  let bestEx = '';
  for (const ex of exercises) {
    for (const s of ex?.sets || []) {
      const w = Number(s?.weight) || 0;
      if (w > bestWeight) {
        bestWeight = w;
        bestEx = ex.name || '';
      }
    }
  }
  const summaryParts = [
    session.splitDay || 'Workout Session',
    `${exercises.length} exercise${exercises.length === 1 ? '' : 's'}`,
    `${totalSets} set${totalSets === 1 ? '' : 's'}`,
  ];
  const topPR =
    bestWeight > 0 && bestEx ? `${bestEx} · ${bestWeight} ${unit}` : null;
  return { summary: summaryParts.join(' · '), topPR };
}

function GroupIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
      aria-hidden="true"
    >
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function CopyIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-3.5 w-3.5"
      aria-hidden="true"
    >
      <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </svg>
  );
}

function AvatarBadge({ displayName = 'L', photoURL = null }) {
  if (photoURL) {
    return (
      <img
        src={photoURL}
        alt={displayName}
        className="h-8 w-8 shrink-0 rounded-full border border-slate-700 object-cover"
      />
    );
  }
  return (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-emerald-500/40 bg-emerald-500/15 text-xs font-black text-emerald-300">
      {(displayName || 'L')[0].toUpperCase()}
    </span>
  );
}

function RankBadge({ rank, isHidden }) {
  if (isHidden || rank === null) {
    return (
      <span
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-slate-800 bg-slate-900 text-[11px] text-slate-500"
        title={HIDDEN_LABEL}
      >
        🔒
      </span>
    );
  }
  if (rank === 1) {
    return <span className="flex h-6 w-6 shrink-0 items-center justify-center text-base">🥇</span>;
  }
  if (rank === 2) {
    return <span className="flex h-6 w-6 shrink-0 items-center justify-center text-base">🥈</span>;
  }
  if (rank === 3) {
    return <span className="flex h-6 w-6 shrink-0 items-center justify-center text-base">🥉</span>;
  }
  return (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-slate-800 bg-slate-900 text-[11px] font-bold text-slate-400">
      {rank}
    </span>
  );
}

export default function GroupPanel({
  authUser = null,
  userProfile = null,
  appState = null,
  initialInviteCode = '',
}) {
  const normalizedInitialCode = useMemo(
    () => normalizeGroupInviteCode(initialInviteCode),
    [initialInviteCode]
  );

  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );
  const [groups, setGroups] = useState([]);
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [members, setMembers] = useState([]);
  const [events, setEvents] = useState([]);

  const [loadingGroups, setLoadingGroups] = useState(false);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [feedback, setFeedback] = useState(null); // { tone: 'ok' | 'err', text }

  const [mode, setMode] = useState(normalizedInitialCode ? 'join' : null); // null | 'create' | 'join'
  const [groupName, setGroupName] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [inviteInput, setInviteInput] = useState(normalizedInitialCode);
  const [copiedCode, setCopiedCode] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);

  const [period, setPeriod] = useState('weekly');
  const [metric, setMetric] = useState('consistency');
  const [noteText, setNoteText] = useState('');
  const [localCooldownMap, setLocalCooldownMap] = useState({});
  const [nudgingUid, setNudgingUid] = useState(null);
  const [openCommentsMap, setOpenCommentsMap] = useState({});
  const [commentDrafts, setCommentDrafts] = useState({});
  const [commentBusyEventId, setCommentBusyEventId] = useState(null);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (normalizedInitialCode) {
      setInviteInput(normalizedInitialCode);
      setMode('join');
    }
  }, [normalizedInitialCode]);

  const loadGroups = useCallback(async () => {
    if (!isFirebaseConfigured || !authUser?.uid) {
      setGroups([]);
      setSelectedGroupId('');
      return;
    }
    setLoadingGroups(true);
    try {
      const list = await listUserGroups(authUser.uid);
      setGroups(list);
      setSelectedGroupId((prev) => {
        if (prev && list.some((g) => g.id === prev)) return prev;
        return list[0]?.id || '';
      });
    } catch (err) {
      setFeedback({ tone: 'err', text: err?.message || 'Unable to load your groups.' });
    } finally {
      setLoadingGroups(false);
    }
  }, [authUser?.uid]);

  useEffect(() => {
    loadGroups();
  }, [loadGroups]);

  const activeGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) || null,
    [groups, selectedGroupId]
  );

  const loadGroupDetails = useCallback(async () => {
    if (!activeGroup || !authUser?.uid || !isFirebaseConfigured) {
      setMembers([]);
      setEvents([]);
      return;
    }
    setLoadingDetails(true);
    try {
      const fetchedMembers = await fetchGroupMembers(activeGroup, authUser.uid);
      const privacyMap = {};
      for (const m of fetchedMembers) {
        if (m?.uid) privacyMap[m.uid] = m.privacy;
      }
      const fetchedEvents = await fetchGroupEvents(activeGroup.id, {
        viewerUid: authUser.uid,
        memberPrivacyMap: privacyMap,
      });
      setMembers(fetchedMembers);
      setEvents(fetchedEvents);
    } catch (err) {
      setFeedback({ tone: 'err', text: err?.message || 'Failed to refresh group data.' });
    } finally {
      setLoadingDetails(false);
    }
  }, [activeGroup, authUser?.uid]);

  useEffect(() => {
    setConfirmLeave(false);
    setLocalCooldownMap(loadLocalNudgeCooldowns(activeGroup?.id));
    loadGroupDetails();
  }, [loadGroupDetails, activeGroup?.id]);

  // Merge current user's live local appState into their member snapshot for instant accuracy
  const hydratedMembers = useMemo(() => {
    if (!authUser?.uid) return members;
    const effectiveProfile = userProfile || appState?.userProfile || {};
    const myPrivacy = normalizePrivacy(effectiveProfile.privacy);
    const hasMySnapshot = members.some((m) => m.uid === authUser.uid);

    const applyMyLocalState = (base = {}) => ({
      ...base,
      uid: authUser.uid,
      displayName:
        base.displayName ||
        authUser.displayName ||
        authUser.email?.split('@')[0] ||
        'You',
      handle: effectiveProfile.handle ?? base.handle ?? null,
      photoURL: authUser.photoURL ?? base.photoURL ?? null,
      currentLevel: Number(effectiveProfile.currentLevel ?? base.currentLevel) || 1,
      currentXP: Number(effectiveProfile.currentXP ?? base.currentXP) || 0,
      streakWeeks: myPrivacy.hideStreak
        ? null
        : Number(effectiveProfile.streakWeeks ?? base.streakWeeks) || 0,
      privacy: myPrivacy,
      workoutCount: myPrivacy.hideWorkouts
        ? null
        : Array.isArray(appState?.workoutHistory)
          ? appState.workoutHistory.length
          : base.workoutCount,
      unit: effectiveProfile.unit || base.unit || 'kg',
      workoutHistory: Array.isArray(appState?.workoutHistory)
        ? appState.workoutHistory
        : base.workoutHistory,
      weightHistory: Array.isArray(appState?.weightHistory)
        ? appState.weightHistory
        : base.weightHistory,
      attendanceHistory: Array.isArray(appState?.attendanceHistory)
        ? appState.attendanceHistory
        : base.attendanceHistory,
      completedSplitWeeks: Array.isArray(appState?.completedSplitWeeks)
        ? appState.completedSplitWeeks
        : base.completedSplitWeeks,
      userProfile: effectiveProfile,
    });

    if (!hasMySnapshot && activeGroup?.memberUids?.includes(authUser.uid)) {
      return [...members, applyMyLocalState({})];
    }

    return members.map((m) => (m.uid === authUser.uid ? applyMyLocalState(m) : m));
  }, [members, authUser, userProfile, appState, activeGroup]);

  const leaderboardRows = useMemo(
    () => computeGroupLeaderboard(hydratedMembers, { metric, period }),
    [hydratedMembers, metric, period]
  );

  const dateRange = useMemo(() => getLeaderboardDateRange(period), [period]);

  const inactiveMembers = useMemo(
    () =>
      getInactiveGroupMembers(hydratedMembers, {
        viewerUid: authUser?.uid || null,
        minInactiveDays: DEFAULT_NUDGE_MIN_INACTIVE_DAYS,
        recentEvents: events,
        localCooldownMap,
      }),
    [hydratedMembers, authUser?.uid, events, localCooldownMap]
  );

  const resolvedEvents = useMemo(() => {
    const privacyMap = {};
    for (const m of hydratedMembers) {
      if (m?.uid) privacyMap[m.uid] = m.privacy;
    }
    return events
      .map((ev) =>
        resolveGroupEventPrivacy(
          ev,
          authUser?.uid || null,
          privacyMap[ev.uid] || ev.authorPrivacy || null
        )
      )
      .filter(Boolean);
  }, [events, hydratedMembers, authUser?.uid]);

  const handleCreateGroup = async (e) => {
    e.preventDefault();
    if (!isOnline) {
      setFeedback({ tone: 'err', text: 'Connect to the internet to create a group.' });
      return;
    }
    setActionBusy(true);
    setFeedback(null);
    try {
      const created = await createGroup(authUser.uid, {
        name: groupName,
        description: groupDesc,
      });
      setGroups((prev) => [created, ...prev]);
      setSelectedGroupId(created.id);
      setGroupName('');
      setGroupDesc('');
      setMode(null);
      setFeedback({
        tone: 'ok',
        text: `Group "${created.name}" created! Share invite code ${created.inviteCode}.`,
      });
    } catch (err) {
      setFeedback({ tone: 'err', text: err?.message || 'Could not create group.' });
    } finally {
      setActionBusy(false);
    }
  };

  const handleJoinGroup = async (e) => {
    e.preventDefault();
    if (!isOnline) {
      setFeedback({ tone: 'err', text: 'Connect to the internet to join a group.' });
      return;
    }
    setActionBusy(true);
    setFeedback(null);
    try {
      const { group, alreadyMember } = await joinGroupByInviteCode(
        authUser.uid,
        inviteInput
      );
      setGroups((prev) => {
        const filtered = prev.filter((g) => g.id !== group.id);
        return [group, ...filtered];
      });
      setSelectedGroupId(group.id);
      setInviteInput('');
      setMode(null);
      setFeedback({
        tone: 'ok',
        text: alreadyMember
          ? `You are already in "${group.name}".`
          : `Joined "${group.name}"!`,
      });
    } catch (err) {
      setFeedback({ tone: 'err', text: err?.message || 'Could not join group.' });
    } finally {
      setActionBusy(false);
    }
  };

  const handleLeaveGroup = async () => {
    if (!activeGroup) return;
    if (!isOnline) {
      setFeedback({ tone: 'err', text: 'Connect to the internet to leave a group.' });
      return;
    }
    setActionBusy(true);
    setFeedback(null);
    try {
      await leaveGroup(authUser.uid, activeGroup.id);
      const remaining = groups.filter((g) => g.id !== activeGroup.id);
      setGroups(remaining);
      setSelectedGroupId(remaining[0]?.id || '');
      setConfirmLeave(false);
      setFeedback({ tone: 'ok', text: `Left "${activeGroup.name}".` });
    } catch (err) {
      setFeedback({ tone: 'err', text: err?.message || 'Could not leave group.' });
    } finally {
      setActionBusy(false);
    }
  };

  const handleCopyInviteLink = async () => {
    if (!activeGroup?.inviteCode) return;
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const link = buildGroupInviteLink(activeGroup.inviteCode, origin);
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(link);
      } else if (typeof document !== 'undefined') {
        const el = document.createElement('textarea');
        el.value = link;
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
      }
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      setFeedback({ tone: 'err', text: `Copy failed — invite code: ${activeGroup.inviteCode}` });
    }
  };

  const handleShareLatestWorkout = async () => {
    if (!activeGroup || !authUser?.uid) return;
    if (!isOnline) {
      setFeedback({ tone: 'err', text: 'Connect to the internet to post to the group feed.' });
      return;
    }
    const latest = getLatestSession(appState?.workoutHistory || []);
    if (!latest) {
      setFeedback({ tone: 'err', text: 'Log a workout first to share it with your group.' });
      return;
    }
    setActionBusy(true);
    setFeedback(null);
    try {
      const effectiveProfile = userProfile || appState?.userProfile || {};
      const privacy = normalizePrivacy(effectiveProfile.privacy);
      const { summary, topPR } = buildWorkoutSummary(
        latest,
        effectiveProfile.unit || 'kg'
      );
      const created = await postGroupEvent(activeGroup.id, authUser.uid, {
        displayName: authUser.displayName || 'Lifter',
        handle: effectiveProfile.handle || null,
        photoURL: authUser.photoURL || null,
        type: 'workout',
        sessionId: latest.sessionId,
        date: latest.date,
        splitDay: latest.splitDay,
        summary,
        topPR,
        xpEarned: 50,
        hiddenFromFriends: Boolean(latest.hiddenFromFriends),
        authorPrivacy: privacy,
      });
      setEvents((prev) => [
        resolveGroupEventPrivacy(created, authUser.uid, privacy),
        ...prev,
      ]);
      setFeedback({
        tone: 'ok',
        text:
          latest.hiddenFromFriends || privacy.hideWorkouts
            ? 'Posted activity placeholder (hidden details protected).'
            : 'Shared latest workout to the group feed!',
      });
    } catch (err) {
      setFeedback({ tone: 'err', text: err?.message || 'Could not post workout.' });
    } finally {
      setActionBusy(false);
    }
  };

  const handlePostNote = async (e) => {
    e.preventDefault();
    const trimmed = noteText.trim();
    if (!trimmed || !activeGroup || !authUser?.uid) return;
    if (!isOnline) {
      setFeedback({ tone: 'err', text: 'Connect to the internet to post a note.' });
      return;
    }
    setActionBusy(true);
    setFeedback(null);
    try {
      const effectiveProfile = userProfile || appState?.userProfile || {};
      const privacy = normalizePrivacy(effectiveProfile.privacy);
      const created = await postGroupEvent(activeGroup.id, authUser.uid, {
        displayName: authUser.displayName || 'Lifter',
        handle: effectiveProfile.handle || null,
        photoURL: authUser.photoURL || null,
        type: 'note',
        summary: trimmed,
        message: trimmed,
        authorPrivacy: privacy,
      });
      setEvents((prev) => [
        resolveGroupEventPrivacy(created, authUser.uid, privacy),
        ...prev,
      ]);
      setNoteText('');
    } catch (err) {
      setFeedback({ tone: 'err', text: err?.message || 'Could not post note.' });
    } finally {
      setActionBusy(false);
    }
  };

  const handleToggleKudo = async (eventId, emoji) => {
    if (!authUser?.uid) return;
    if (!isOnline) {
      setFeedback({ tone: 'err', text: 'Connect to the internet to send kudos.' });
      return;
    }
    const previousEvents = events;
    // Optimistic UI update
    setEvents((prev) =>
      prev.map((ev) => {
        if (ev.id !== eventId) return ev;
        const kudos = { ...(ev.kudos || {}) };
        const list = Array.isArray(kudos[emoji]) ? [...kudos[emoji]] : [];
        const idx = list.indexOf(authUser.uid);
        if (idx >= 0) list.splice(idx, 1);
        else list.push(authUser.uid);
        kudos[emoji] = list;
        return { ...ev, kudos };
      })
    );

    try {
      const res = await toggleEventKudos(eventId, authUser.uid, emoji);
      setEvents((prev) =>
        prev.map((ev) => (ev.id === eventId ? { ...ev, kudos: res.kudos } : ev))
      );
    } catch (err) {
      setEvents(previousEvents);
      setFeedback({ tone: 'err', text: err?.message || 'Could not update reaction.' });
    }
  };

  const handleSendNudge = async (member) => {
    if (!activeGroup || !authUser?.uid || !member?.uid) return;
    if (!isOnline) {
      setFeedback({ tone: 'err', text: 'Connect to the internet to send a nudge.' });
      return;
    }
    setNudgingUid(member.uid);
    setFeedback(null);
    try {
      const effectiveProfile = userProfile || appState?.userProfile || {};
      const created = await sendGroupNudge(activeGroup.id, authUser.uid, member, {
        fromDisplayName: authUser.displayName || effectiveProfile.displayName || 'Lifter',
        fromHandle: effectiveProfile.handle || null,
        fromPhotoURL: authUser.photoURL || null,
      });
      const nextCooldowns = saveLocalNudgeCooldown(activeGroup.id, member.uid, Date.now());
      setLocalCooldownMap(nextCooldowns);
      setEvents((prev) => [
        resolveGroupEventPrivacy(created, authUser.uid, DEFAULT_PRIVACY),
        ...prev,
      ]);
      setFeedback({
        tone: 'ok',
        text: `Sent a friendly nudge to ${member.displayName}!`,
      });
    } catch (err) {
      setFeedback({ tone: 'err', text: err?.message || 'Could not send nudge.' });
    } finally {
      setNudgingUid(null);
    }
  };

  const toggleCommentsOpen = (eventId) => {
    setOpenCommentsMap((prev) => ({
      ...prev,
      [eventId]: !prev[eventId],
    }));
  };

  const handleAddComment = async (eventId, e) => {
    e.preventDefault();
    if (!authUser?.uid || !eventId) return;
    const rawDraft = commentDrafts[eventId] || '';
    const trimmed = rawDraft.trim();
    if (!trimmed) return;
    if (!isOnline) {
      setFeedback({ tone: 'err', text: 'Connect to the internet to post a comment.' });
      return;
    }

    const effectiveProfile = userProfile || appState?.userProfile || {};
    const tempId = `opt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const optimisticComment = {
      id: tempId,
      uid: authUser.uid,
      displayName: authUser.displayName || effectiveProfile.displayName || 'Lifter',
      handle: effectiveProfile.handle || null,
      photoURL: authUser.photoURL || null,
      text: trimmed.slice(0, 200),
      createdAt: Date.now(),
    };

    const previousEvents = events;
    setCommentBusyEventId(eventId);
    setCommentDrafts((prev) => ({ ...prev, [eventId]: '' }));
    setOpenCommentsMap((prev) => ({ ...prev, [eventId]: true }));
    setEvents((prev) =>
      prev.map((ev) => {
        if (ev.id !== eventId) return ev;
        const existing = Array.isArray(ev.comments) ? ev.comments : [];
        return {
          ...ev,
          comments: [...existing, optimisticComment].slice(-50),
        };
      })
    );

    try {
      const res = await addGroupEventComment(eventId, authUser.uid, {
        displayName: optimisticComment.displayName,
        handle: optimisticComment.handle,
        photoURL: optimisticComment.photoURL,
        text: optimisticComment.text,
      });
      setEvents((prev) =>
        prev.map((ev) => (ev.id === eventId ? { ...ev, comments: res.comments } : ev))
      );
    } catch (err) {
      setEvents(previousEvents);
      setCommentDrafts((prev) => ({ ...prev, [eventId]: rawDraft }));
      setFeedback({ tone: 'err', text: err?.message || 'Could not post comment.' });
    } finally {
      setCommentBusyEventId(null);
    }
  };

  const handleDeleteComment = async (eventId, commentId) => {
    if (!authUser?.uid || !eventId || !commentId) return;
    if (!isOnline) {
      setFeedback({ tone: 'err', text: 'Connect to the internet to delete a comment.' });
      return;
    }

    const previousEvents = events;
    setEvents((prev) =>
      prev.map((ev) => {
        if (ev.id !== eventId) return ev;
        const existing = Array.isArray(ev.comments) ? ev.comments : [];
        return {
          ...ev,
          comments: existing.filter((c) => c && c.id !== commentId),
        };
      })
    );

    try {
      const res = await deleteGroupEventComment(eventId, commentId, authUser.uid);
      setEvents((prev) =>
        prev.map((ev) => (ev.id === eventId ? { ...ev, comments: res.comments } : ev))
      );
    } catch (err) {
      setEvents(previousEvents);
      setFeedback({ tone: 'err', text: err?.message || 'Could not delete comment.' });
    }
  };

  // --- Firebase / Auth Guards ---
  if (!isFirebaseConfigured) {
    return (
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center gap-2 text-slate-100">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-700 bg-slate-800 text-emerald-300">
            <GroupIcon />
          </span>
          <div>
            <h2 className="text-sm font-black">Friend Groups &amp; Leaderboards</h2>
            <p className="text-[11px] text-slate-400">
              Offline-only mode active (Firebase keys not configured).
            </p>
          </div>
        </div>
        <p className="mt-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs leading-relaxed text-slate-400">
          Groups, invite links, activity feeds, and weekly/monthly leaderboards unlock once
          Firebase cloud sync is configured. Your workouts and progress continue saving locally.
        </p>
      </section>
    );
  }

  if (!authUser) {
    return (
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center gap-2 text-slate-100">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-300">
            <GroupIcon />
          </span>
          <div>
            <h2 className="text-sm font-black">Friend Groups &amp; Leaderboards</h2>
            <p className="text-[11px] text-slate-400">
              Sign in with Google to join private lifting groups.
            </p>
          </div>
        </div>
        {normalizedInitialCode ? (
          <div className="mt-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
            Group invite code detected:{' '}
            <span className="font-mono font-bold">{normalizedInitialCode}</span>. Sign in with
            Google above to join this group.
          </div>
        ) : (
          <p className="mt-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">
            Compete fairly on Consistency %, XP Earned, Streaks, and Sessions with up to{' '}
            {MAX_GROUP_MEMBERS} friends while keeping hidden sessions private.
          </p>
        )}
      </section>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header & Group Switcher */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-300">
              <GroupIcon />
            </span>
            <div>
              <h2 className="text-sm font-black text-slate-100">Private Groups</h2>
              <p className="text-[11px] text-slate-400">
                {groups.length} group{groups.length === 1 ? '' : 's'} joined
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {!isOnline && (
              <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                Offline
              </span>
            )}
            <button
              type="button"
              onClick={() => setMode((m) => (m === 'create' ? null : 'create'))}
              className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition ${
                mode === 'create'
                  ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200'
                  : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              + Create
            </button>
            <button
              type="button"
              onClick={() => setMode((m) => (m === 'join' ? null : 'join'))}
              className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition ${
                mode === 'join'
                  ? 'border-sky-500 bg-sky-500/20 text-sky-200'
                  : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              Join Code
            </button>
          </div>
        </div>

        {/* Create Group Form */}
        {mode === 'create' && (
          <form
            onSubmit={handleCreateGroup}
            className="mt-3 space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3"
          >
            <p className="text-xs font-bold text-slate-200">Create a Private Group</p>
            <input
              type="text"
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="Group name (e.g., 6AM Iron Crew)"
              maxLength={60}
              required
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
            />
            <input
              type="text"
              value={groupDesc}
              onChange={(e) => setGroupDesc(e.target.value)}
              placeholder="Optional description or weekly goal"
              maxLength={200}
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setMode(null)}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-[11px] font-bold text-slate-300 hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={actionBusy || !groupName.trim()}
                className="rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-black text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
              >
                {actionBusy ? 'Creating…' : 'Create Group'}
              </button>
            </div>
          </form>
        )}

        {/* Join Group Form */}
        {mode === 'join' && (
          <form
            onSubmit={handleJoinGroup}
            className="mt-3 space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3"
          >
            <p className="text-xs font-bold text-slate-200">Join with Invite Code or Link</p>
            <input
              type="text"
              value={inviteInput}
              onChange={(e) => setInviteInput(e.target.value)}
              placeholder="Paste code (e.g., GRP-K7M4P2) or invite link"
              required
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setMode(null)}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-[11px] font-bold text-slate-300 hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={actionBusy || !normalizeGroupInviteCode(inviteInput)}
                className="rounded-lg bg-sky-500 px-3 py-1.5 text-[11px] font-black text-slate-950 hover:bg-sky-400 disabled:opacity-40"
              >
                {actionBusy ? 'Joining…' : 'Join Group'}
              </button>
            </div>
          </form>
        )}

        {/* Group Switcher Pills */}
        {loadingGroups ? (
          <p className="mt-3 text-xs text-slate-400">Loading groups…</p>
        ) : groups.length > 0 ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {groups.map((g) => {
              const active = g.id === activeGroup?.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setSelectedGroupId(g.id)}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                    active
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                      : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  {g.name}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">
            You haven&apos;t joined a group yet. Create a new group or join with a friend&apos;s
            invite code above.
          </div>
        )}

        {feedback && (
          <p
            className={`mt-3 rounded-xl border px-3 py-2 text-xs font-semibold ${
              feedback.tone === 'ok'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
            }`}
          >
            {feedback.text}
          </p>
        )}
      </section>

      {/* Active Group Details, Leaderboards & Feed */}
      {activeGroup && (
        <>
          {/* Group Meta & Invite Bar */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="truncate text-base font-black text-slate-100">
                  {activeGroup.name}
                </h3>
                {activeGroup.description && (
                  <p className="mt-0.5 text-xs text-slate-400">{activeGroup.description}</p>
                )}
                <p className="mt-1 text-[11px] text-slate-400">
                  {(activeGroup.memberUids || []).length} / {activeGroup.maxMembers || MAX_GROUP_MEMBERS}{' '}
                  members · Invite code{' '}
                  <span className="font-mono font-bold text-emerald-300">
                    {activeGroup.inviteCode}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={loadGroupDetails}
                disabled={loadingDetails}
                className="shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-300 hover:bg-slate-700 disabled:opacity-50"
              >
                {loadingDetails ? 'Refreshing…' : '↻ Refresh'}
              </button>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">
              <button
                type="button"
                onClick={handleCopyInviteLink}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/25"
              >
                <CopyIcon />
                <span>{copiedCode ? '✓ Invite Link Copied!' : 'Copy Invite Link'}</span>
              </button>

              {!confirmLeave ? (
                <button
                  type="button"
                  onClick={() => setConfirmLeave(true)}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-bold text-slate-400 hover:text-rose-300"
                >
                  Leave Group
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={handleLeaveGroup}
                    className="rounded-lg border border-rose-500/40 bg-rose-500/20 px-2.5 py-1.5 text-[11px] font-bold text-rose-300 hover:bg-rose-500/30"
                  >
                    Confirm Leave
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmLeave(false)}
                    className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-bold text-slate-300"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* Weekly / Monthly Leaderboards */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black text-slate-100">🏆 Group Leaderboard</h3>
                <p className="text-[11px] text-slate-400">
                  Window: {dateRange.start} to {dateRange.end}
                </p>
              </div>
              <div className="flex rounded-xl border border-slate-800 bg-slate-950/80 p-0.5">
                {PERIOD_TABS.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => setPeriod(p.key)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                      period === p.key
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Metric Selector */}
            <div className="mt-3 grid grid-cols-3 gap-1.5 sm:grid-cols-6">
              {METRIC_TABS.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setMetric(tab.key)}
                  className={`rounded-xl border px-2 py-1.5 text-[11px] font-bold transition ${
                    metric === tab.key
                      ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                      : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {(metric === 'relative_strength' || metric === 'improvement') && (
              <p className="mt-2 rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 text-[10px] leading-relaxed text-slate-400">
                {metric === 'relative_strength'
                  ? `DOTS normalizes Big 3 estimated 1RMs against bodyweight for fair pound-for-pound scoring. Members hiding bodyweight or PRs display "${HIDDEN_LABEL}".`
                  : `% Improved compares this period's best estimated 1RMs against prior baseline lifts. Members hiding workouts or PRs display "${HIDDEN_LABEL}".`}
              </p>
            )}

            {/* Leaderboard Rows */}
            <div className="mt-3 space-y-2">
              {loadingDetails && leaderboardRows.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-500">
                  Calculating leaderboard…
                </p>
              ) : leaderboardRows.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-500">
                  No member stats available yet.
                </p>
              ) : (
                leaderboardRows.map((row) => {
                  const isMe = row.uid === authUser.uid;
                  return (
                    <div
                      key={row.uid}
                      className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 ${
                        isMe
                          ? 'border-emerald-500/40 bg-emerald-500/10'
                          : 'border-slate-800 bg-slate-950/60'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <RankBadge rank={row.rank} isHidden={row.isHidden} />
                        <AvatarBadge displayName={row.displayName} photoURL={row.photoURL} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate text-xs font-black text-slate-100">
                              {row.displayName}
                            </p>
                            {isMe && (
                              <span className="shrink-0 rounded-full border border-emerald-500/40 bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-bold text-emerald-300">
                                You
                              </span>
                            )}
                          </div>
                          <p className="truncate text-[10px] text-slate-400">
                            {row.handle ? `@${row.handle.replace(/^@/, '')} · ` : ''}
                            {row.rankTier ? `${row.rankTier} · ` : ''}
                            Lv {row.currentLevel}
                          </p>
                        </div>
                      </div>

                      <div className="shrink-0 text-right">
                        {row.isHidden ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-slate-400">
                            🔒 {HIDDEN_LABEL}
                          </span>
                        ) : (
                          <span className="text-xs font-black text-emerald-300">
                            {row.displayValue}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* Accountability Check-In (3+ Day Inactive Buddies & Friendly Nudges) */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black text-slate-100">🤝 Accountability Check-In</h3>
                <p className="text-[11px] text-slate-400">
                  Send a friendly nudge to buddies inactive {DEFAULT_NUDGE_MIN_INACTIVE_DAYS}+ days (24h cooldown)
                </p>
              </div>
              {inactiveMembers.length > 0 && (
                <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                  {inactiveMembers.length} due
                </span>
              )}
            </div>

            {inactiveMembers.length === 0 ? (
              <p className="mt-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">
                All visible group members have logged activity recently. Keep the momentum going!
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                {inactiveMembers.map((member) => {
                  const isBusy = nudgingUid === member.uid;
                  return (
                    <div
                      key={member.uid}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <AvatarBadge
                          displayName={member.displayName}
                          photoURL={member.photoURL}
                        />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-black text-slate-100">
                            {member.displayName}
                            {member.handle ? (
                              <span className="ml-1 font-normal text-slate-400">
                                @{member.handle.replace(/^@/, '')}
                              </span>
                            ) : null}
                          </p>
                          <p className="text-[10px] text-slate-400">
                            Inactive {member.daysInactive}d · Last logged {member.lastActivityDate}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={!member.canNudge || isBusy}
                        onClick={() => handleSendNudge(member)}
                        className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition ${
                          member.canNudge
                            ? 'border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 disabled:opacity-40'
                            : 'border-slate-700 bg-slate-900 text-slate-400 opacity-75'
                        }`}
                      >
                        {isBusy ? 'Sending…' : member.canNudge ? '👋 Nudge' : 'Nudged ✓'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Group Activity Feed & Emoji Kudos */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black text-slate-100">⚡ Group Activity Feed</h3>
                <p className="text-[11px] text-slate-400">
                  Share sessions, celebrate PRs &amp; send kudos
                </p>
              </div>
              <button
                type="button"
                disabled={actionBusy}
                onClick={handleShareLatestWorkout}
                className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40"
              >
                Share Latest Workout
              </button>
            </div>

            {/* Quick Note Composer */}
            <form onSubmit={handlePostNote} className="mt-3 flex gap-2">
              <input
                type="text"
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                placeholder="Post a check-in or shoutout to the group…"
                maxLength={280}
                className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={actionBusy || !noteText.trim()}
                className="shrink-0 rounded-xl bg-emerald-500 px-3 py-2 text-xs font-black text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
              >
                Post
              </button>
            </form>

            {/* Feed Items */}
            <div className="mt-3 space-y-2.5">
              {loadingDetails && resolvedEvents.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-500">
                  Loading group feed…
                </p>
              ) : resolvedEvents.length === 0 ? (
                <p className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-center text-xs text-slate-400">
                  No activity posted yet. Share your latest workout or drop a note!
                </p>
              ) : (
                resolvedEvents.map((ev) => {
                  const kudos = ev.kudos || {};
                  const comments = Array.isArray(ev.comments) ? ev.comments : [];
                  const commentsOpen = Boolean(openCommentsMap[ev.id]);
                  const draftValue = commentDrafts[ev.id] || '';
                  return (
                    <article
                      key={ev.id}
                      className="rounded-xl border border-slate-800 bg-slate-950/60 p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <AvatarBadge
                            displayName={ev.displayName}
                            photoURL={ev.photoURL}
                          />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-black text-slate-100">
                              {ev.displayName}
                              {ev.handle ? (
                                <span className="ml-1 font-normal text-slate-400">
                                  @{ev.handle.replace(/^@/, '')}
                                </span>
                              ) : null}
                            </p>
                            <p className="text-[10px] text-slate-500">
                              {formatRelativeTime(ev.createdAt)}
                              {ev.date ? ` · ${ev.date}` : ''}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {ev.type === 'nudge' && (
                            <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                              👋 Nudge
                            </span>
                          )}
                          {!ev.isHidden && typeof ev.xpEarned === 'number' && (
                            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                              +{ev.xpEarned} XP
                            </span>
                          )}
                        </div>
                      </div>

                      {ev.isHidden ? (
                        <div className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-2 text-xs text-slate-400">
                          <span>🔒</span>
                          <span>{HIDDEN_LABEL}</span>
                        </div>
                      ) : (
                        <div className="mt-2.5 space-y-1.5">
                          <p className="text-xs leading-relaxed text-slate-200">
                            {ev.message || ev.summary || ev.splitDay || 'Completed a session'}
                          </p>
                          {ev.topPR === HIDDEN_LABEL ? (
                            <span className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-0.5 text-[10px] text-slate-400">
                              🔒 PR {HIDDEN_LABEL}
                            </span>
                          ) : ev.topPR ? (
                            <span className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                              🏆 Top Lift: {ev.topPR}
                            </span>
                          ) : null}
                        </div>
                      )}

                      {/* Emoji Kudos & Comment Toggle Bar */}
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          {GROUP_KUDO_EMOJIS.map((emoji) => {
                            const list = Array.isArray(kudos[emoji]) ? kudos[emoji] : [];
                            const reacted = Boolean(authUser?.uid && list.includes(authUser.uid));
                            return (
                              <button
                                key={emoji}
                                type="button"
                                onClick={() => handleToggleKudo(ev.id, emoji)}
                                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold transition active:scale-95 ${
                                  reacted
                                    ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200'
                                    : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700'
                                }`}
                              >
                                <span>{emoji}</span>
                                {list.length > 0 && (
                                  <span className="text-[10px]">{list.length}</span>
                                )}
                              </button>
                            );
                          })}
                        </div>

                        <button
                          type="button"
                          onClick={() => toggleCommentsOpen(ev.id)}
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${
                            commentsOpen
                              ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                              : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700'
                          }`}
                        >
                          <span>💬</span>
                          <span>{comments.length > 0 ? comments.length : 'Comment'}</span>
                        </button>
                      </div>

                      {/* Comments List & Inline Composer */}
                      {commentsOpen && (
                        <div className="mt-2.5 space-y-2 border-t border-slate-800/80 pt-2.5">
                          {comments.length > 0 && (
                            <div className="space-y-1.5">
                              {comments.map((cmt) => {
                                const canDelete =
                                  authUser?.uid &&
                                  (cmt.uid === authUser.uid || ev.uid === authUser.uid);
                                return (
                                  <div
                                    key={cmt.id}
                                    className="flex items-start justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-900/70 px-2.5 py-1.5"
                                  >
                                    <div className="min-w-0">
                                      <p className="text-[10px] font-bold text-slate-300">
                                        {cmt.displayName}
                                        {cmt.handle ? (
                                          <span className="ml-1 font-normal text-slate-500">
                                            @{cmt.handle.replace(/^@/, '')}
                                          </span>
                                        ) : null}
                                        <span className="ml-1.5 font-normal text-slate-500">
                                          · {formatRelativeTime(cmt.createdAt)}
                                        </span>
                                      </p>
                                      <p className="mt-0.5 break-words text-[11px] text-slate-200">
                                        {cmt.text}
                                      </p>
                                    </div>
                                    {canDelete && (
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteComment(ev.id, cmt.id)}
                                        title="Delete comment"
                                        aria-label="Delete comment"
                                        className="shrink-0 px-1 text-xs font-bold text-slate-500 hover:text-rose-400"
                                      >
                                        ×
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          <form
                            onSubmit={(e) => handleAddComment(ev.id, e)}
                            className="flex gap-1.5"
                          >
                            <input
                              type="text"
                              value={draftValue}
                              onChange={(e) =>
                                setCommentDrafts((prev) => ({
                                  ...prev,
                                  [ev.id]: e.target.value,
                                }))
                              }
                              placeholder="Write encouragement (max 200 chars)…"
                              maxLength={200}
                              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
                            />
                            <button
                              type="submit"
                              disabled={
                                commentBusyEventId === ev.id || !draftValue.trim()
                              }
                              className="shrink-0 rounded-lg bg-sky-500 px-2.5 py-1.5 text-[11px] font-black text-slate-950 hover:bg-sky-400 disabled:opacity-40"
                            >
                              {commentBusyEventId === ev.id ? '…' : 'Send'}
                            </button>
                          </form>
                        </div>
                      )}
                    </article>
                  );
                })
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
