import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAppState } from '../context/AppStateContext.jsx';
import {
  computeUserRank,
  extractTopPRs,
  generateFriendCode,
  getRankAvatarBorder,
  resolvePinnedPRs,
} from '../utils/ranks.js';
import {
  HIDDEN_LABEL,
  maskProfileForFriend,
  maskWorkoutSessionForFriend,
  normalizePrivacy,
} from '../utils/privacy.js';
import { resolveFriendSplitForImport } from '../utils/splitUtils.js';
import { evaluateEarnedBadges } from '../utils/challengeUtils.js';
import { normalizeExerciseKey } from '../utils/exerciseMatch.js';
import { claimUserHandle, fetchFriendData, sendFriendRequest } from '../services/socialService.js';
import BadgeTrophyCase from './BadgeTrophyCase.jsx';
import CustomSplitBuilderModal from './CustomSplitBuilderModal.jsx';

const HANDLE_REGEX = /^[a-z0-9_]{3,20}$/;

const QUICK_GOAL_PILLS = [
  'Lean Bulk',
  'Cut & Define',
  'Strength PRs',
  '4-Day Consistency',
  '100kg Bench',
];

const PRIVACY_TOGGLES = [
  {
    key: 'hideWorkouts',
    label: 'Hide Workouts',
    description: 'Friends see "Hidden by user" instead of your workout logs & count.',
  },
  {
    key: 'hidePRs',
    label: 'Hide Top PRs',
    description: 'Hides your Top PR showcase and shared lift PRs from friends.',
  },
  {
    key: 'hideCardio',
    label: 'Hide Cardio',
    description: 'Hides your cardio duration, distance, and intensity logs.',
  },
  {
    key: 'hideBodyweight',
    label: 'Hide Bodyweight',
    description: 'Hides your bodyweight in friend comparisons and profile cards.',
  },
  {
    key: 'hideStreak',
    label: 'Hide Streak',
    description: 'Friends see "Hidden by user" instead of your weekly streak.',
  },
];

function latestWeightFromLogs(items = []) {
  if (!Array.isArray(items) || items.length === 0) return null;
  let best = null;
  for (const entry of items) {
    const w = Number(entry?.weight);
    if (!Number.isFinite(w) || w <= 0) continue;
    const d = typeof entry?.date === 'string' ? entry.date : '';
    const upd = Number(entry?.updatedAt) || 0;
    if (!best || d > best.date || (d === best.date && upd >= best.updatedAt)) {
      best = { weight: w, date: d, updatedAt: upd };
    }
  }
  return best ? best.weight : null;
}

function buildCardioSummary(items = []) {
  if (!Array.isArray(items) || items.length === 0) return null;
  const totalMins = items.reduce((sum, c) => sum + (Number(c?.duration) || 0), 0);
  if (totalMins > 0) {
    return `${items.length} logs · ${Math.round(totalMins)}m`;
  }
  return `${items.length} logs`;
}

function StatCard({ label, value, muted = false }) {
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-3">
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
        {label}
      </p>
      <p
        className={`mt-1 text-sm font-black ${
          muted ? 'text-slate-400' : 'text-slate-100'
        }`}
      >
        {value}
      </p>
    </div>
  );
}

function AvatarCircle({ photoURL, displayName, rankOrTier = 0 }) {
  const initial = (String(displayName || 'G').trim()[0] || 'G').toUpperCase();
  const border = getRankAvatarBorder(rankOrTier);
  const ringStyle = {
    boxShadow: `0 0 14px ${border.glowColor}33`,
  };

  if (photoURL) {
    return (
      <img
        src={photoURL}
        alt={displayName || 'Profile avatar'}
        referrerPolicy="no-referrer"
        title={border.label}
        style={ringStyle}
        className={`h-14 w-14 shrink-0 rounded-full border-2 object-cover ring-2 ${border.borderClass} ${border.ringClass}`}
      />
    );
  }
  return (
    <div
      title={border.label}
      style={ringStyle}
      className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-full border-2 bg-slate-900 text-xl font-black text-emerald-300 ring-2 ${border.borderClass} ${border.ringClass}`}
    >
      {initial}
    </div>
  );
}

export default function ProfileView({
  friendProfile = null,
  friendData = null,
  isFriendView = false,
  loadingFriend = false,
  friendError = null,
  onClaimHandle = null,
  badgesSlot = null,
  compareTo = null,
}) {
  const { uid: routeUid } = useParams();
  const navigate = useNavigate();
  const [expandedSessionKey, setExpandedSessionKey] = useState(null);
  const [friendReqStatus, setFriendReqStatus] = useState('idle');
  const {
    state,
    authUser,
    isOnline,
    isFirebaseConfigured,
    updateProfile,
    importFriendSplit,
    saveCustomSplit,
  } = useAppState();

  const userProfile = state?.userProfile || {};
  const workoutHistory = Array.isArray(state?.workoutHistory)
    ? state.workoutHistory
    : [];
  const attendanceHistory = Array.isArray(state?.attendanceHistory)
    ? state.attendanceHistory
    : [];
  const unit = userProfile?.unit === 'lbs' ? 'lbs' : 'kg';

  const viewingFriend = Boolean(
    isFriendView ||
      friendProfile ||
      (routeUid && routeUid !== authUser?.uid)
  );

  const shouldSelfFetchFriend = Boolean(
    routeUid && routeUid !== authUser?.uid && !friendProfile && !isFriendView
  );

  const [selfFriendState, setSelfFriendState] = useState({
    loading: false,
    error: null,
    profile: null,
    data: null,
  });

  useEffect(() => {
    if (!shouldSelfFetchFriend || !routeUid) {
      setSelfFriendState({ loading: false, error: null, profile: null, data: null });
      return undefined;
    }

    if (!isFirebaseConfigured) {
      setSelfFriendState({
        loading: false,
        error: 'Cloud sync is not configured for viewing friend profiles.',
        profile: null,
        data: null,
      });
      return undefined;
    }

    if (!isOnline) {
      setSelfFriendState({
        loading: false,
        error: 'You appear offline. Reconnect to view this profile.',
        profile: null,
        data: null,
      });
      return undefined;
    }

    let cancelled = false;
    setSelfFriendState((prev) => ({ ...prev, loading: true, error: null }));

    fetchFriendData(routeUid, authUser?.uid || null)
      .then((res) => {
        if (cancelled) return;
        if (!res?.ok || !res?.publicProfile) {
          setSelfFriendState({
            loading: false,
            error: res?.reason || 'Profile not found.',
            profile: null,
            data: null,
          });
          return;
        }
        const bwItems = res.weightLogs?.hidden ? [] : res.weightLogs?.items || [];
        const cardioItems = res.cardioLogs?.hidden ? [] : res.cardioLogs?.items || [];
        setSelfFriendState({
          loading: false,
          error: null,
          profile: res.publicProfile,
          data: {
            isFriend: Boolean(res.isFriend),
            workoutHistory: res.workouts?.items || [],
            workouts: res.workouts,
            cardioLogs: res.cardioLogs,
            weightLogs: res.weightLogs,
            attendanceLogs: res.attendanceLogs,
            bodyweight: latestWeightFromLogs(bwItems),
            cardioSummary: buildCardioSummary(cardioItems),
          },
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setSelfFriendState({
          loading: false,
          error: err?.message || 'Unable to load friend profile.',
          profile: null,
          data: null,
        });
      });

    return () => {
      cancelled = true;
    };
  }, [shouldSelfFetchFriend, routeUid, authUser?.uid, isFirebaseConfigured, isOnline]);

  const effectiveFriendProfile = friendProfile || selfFriendState.profile;
  const effectiveFriendData = friendData || selfFriendState.data;
  const effectiveLoadingFriend =
    loadingFriend || (shouldSelfFetchFriend && selfFriendState.loading);
  const effectiveFriendError = friendError || selfFriendState.error;

  const [handleInput, setHandleInput] = useState(() =>
    String(userProfile?.handle || '').replace(/^@/, '')
  );
  const [claimingHandle, setClaimingHandle] = useState(false);
  const [handleFeedback, setHandleFeedback] = useState(null);
  const [copiedState, setCopiedState] = useState('');

  const [bioInput, setBioInput] = useState(() => String(userProfile?.bio || ''));
  const [goalInput, setGoalInput] = useState(() =>
    String(userProfile?.primaryGoal || '')
  );
  const [profileSavedMsg, setProfileSavedMsg] = useState('');
  const [pinSelectorOpen, setPinSelectorOpen] = useState(false);

  const [splitImportFeedback, setSplitImportFeedback] = useState(null);
  const [customizeModalOpen, setCustomizeModalOpen] = useState(false);
  const [importedDaysForModal, setImportedDaysForModal] = useState(null);

  useEffect(() => {
    setHandleInput(String(userProfile?.handle || '').replace(/^@/, ''));
  }, [userProfile?.handle]);

  useEffect(() => {
    setBioInput(String(userProfile?.bio || ''));
  }, [userProfile?.bio]);

  useEffect(() => {
    setGoalInput(String(userProfile?.primaryGoal || ''));
  }, [userProfile?.primaryGoal]);

  useEffect(() => {
    setSplitImportFeedback(null);
    setImportedDaysForModal(null);
    setCustomizeModalOpen(false);
  }, [routeUid]);

  const ownRank = useMemo(
    () => computeUserRank(userProfile, workoutHistory),
    [userProfile, workoutHistory]
  );

  const ownAllVisiblePRs = useMemo(
    () =>
      extractTopPRs(
        workoutHistory,
        userProfile?.favoriteExercises || [],
        unit,
        50
      ),
    [workoutHistory, userProfile?.favoriteExercises, unit]
  );

  const ownPinnedPRs = useMemo(
    () =>
      resolvePinnedPRs(
        workoutHistory,
        userProfile?.pinnedPRs || [],
        userProfile?.favoriteExercises || [],
        unit,
        3
      ),
    [workoutHistory, userProfile?.pinnedPRs, userProfile?.favoriteExercises, unit]
  );

  const ownBadges = useMemo(
    () =>
      evaluateEarnedBadges({
        ...state,
        uid: authUser?.uid || null,
      }),
    [state, authUser?.uid]
  );

  const privacy = useMemo(
    () => normalizePrivacy(userProfile?.privacy),
    [userProfile?.privacy]
  );

  const ownDisplayName = authUser
    ? authUser.displayName ||
      userProfile?.displayName ||
      authUser.email?.split('@')[0] ||
      'Lifter'
    : userProfile?.displayName || 'Guest';

  const ownCleanHandle = String(userProfile?.handle || '')
    .trim()
    .replace(/^@/, '')
    .toLowerCase();

  const ownFriendCode =
    userProfile?.friendCode || generateFriendCode(authUser?.uid || 'local');

  const copyText = async (text, tag) => {
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      }
      setCopiedState(tag);
      setTimeout(() => {
        setCopiedState((prev) => (prev === tag ? '' : prev));
      }, 2000);
    } catch {
      setCopiedState('');
    }
  };

  const handleSaveHandle = async (e) => {
    e.preventDefault();
    const normalized = handleInput.trim().replace(/^@/, '').toLowerCase();
    if (!HANDLE_REGEX.test(normalized)) {
      setHandleFeedback({
        ok: false,
        message: 'Use 3–20 lowercase letters, numbers, or underscores.',
      });
      return;
    }

    setClaimingHandle(true);
    setHandleFeedback(null);
    try {
      const claimer =
        typeof onClaimHandle === 'function' ? onClaimHandle : claimUserHandle;

      if (authUser?.uid && (typeof onClaimHandle === 'function' || isFirebaseConfigured)) {
        if (!isOnline && isFirebaseConfigured) {
          setHandleFeedback({
            ok: false,
            message: 'You appear offline. Reconnect to claim a global @handle.',
          });
          setClaimingHandle(false);
          return;
        }
        const res = await claimer(authUser.uid, normalized);
        if (res?.ok === false) {
          throw new Error(res.reason || 'Could not claim @handle.');
        }
        const savedHandle = res?.handle || normalized;
        updateProfile({ handle: savedHandle });
        setHandleFeedback({
          ok: true,
          message: `Claimed @${savedHandle}`,
        });
      } else {
        updateProfile({ handle: normalized });
        setHandleFeedback({
          ok: true,
          message: authUser?.uid
            ? `Saved @${normalized}`
            : `Saved @${normalized} locally`,
        });
      }
    } catch (err) {
      setHandleFeedback({
        ok: false,
        message: err?.message || 'Could not claim @handle.',
      });
    } finally {
      setClaimingHandle(false);
    }
  };

  const handleSaveBioAndGoal = (e) => {
    e.preventDefault();
    updateProfile({
      bio: bioInput.trim().slice(0, 160),
      primaryGoal: goalInput.trim().slice(0, 60),
    });
    setProfileSavedMsg('Saved ✓');
    setTimeout(() => {
      setProfileSavedMsg((prev) => (prev === 'Saved ✓' ? '' : prev));
    }, 2000);
  };

  const handleTogglePinPR = (exerciseName) => {
    const key = normalizeExerciseKey(exerciseName);
    if (!key) return;
    const current = Array.isArray(userProfile?.pinnedPRs)
      ? userProfile.pinnedPRs
      : [];
    const exists = current.some((p) => normalizeExerciseKey(p) === key);
    if (exists) {
      updateProfile({
        pinnedPRs: current.filter((p) => normalizeExerciseKey(p) !== key),
      });
    } else {
      if (current.length >= 3) return;
      updateProfile({
        pinnedPRs: [...current, exerciseName],
      });
    }
  };

  const handleTogglePrivacy = (key) => {
    const nextPrivacy = {
      ...privacy,
      [key]: !privacy[key],
    };
    updateProfile({ privacy: nextPrivacy });
  };

  // Friend Profile Mode
  if (viewingFriend) {
    if (effectiveLoadingFriend) {
      return (
        <div className="space-y-4 px-4 pt-4">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-center">
            <p className="text-sm font-bold text-slate-200">
              Loading friend profile…
            </p>
          </div>
        </div>
      );
    }

    if (effectiveFriendError || !effectiveFriendProfile) {
      return (
        <div className="space-y-4 px-4 pt-4">
          <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-5">
            <h1 className="text-base font-black text-rose-200">
              Friend Profile Unavailable
            </h1>
            <p className="mt-1 text-xs text-rose-300/90">
              {effectiveFriendError ||
                'Connect with this user as a friend to inspect their profile.'}
            </p>
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="mt-3 rounded-xl bg-slate-800 px-3.5 py-2 text-xs font-bold text-slate-200"
            >
              ← Go Back
            </button>
          </div>
        </div>
      );
    }

    const masked = maskProfileForFriend(effectiveFriendProfile);
    const friendPrivacy = normalizePrivacy(effectiveFriendProfile?.privacy);
    const targetUid = effectiveFriendProfile.uid || routeUid || '';
    const friendUnit = effectiveFriendProfile.unit === 'lbs' ? 'lbs' : 'kg';
    const rawFriendWorkouts = Array.isArray(effectiveFriendData?.workoutHistory)
      ? effectiveFriendData.workoutHistory
      : Array.isArray(effectiveFriendData?.workouts?.items)
        ? effectiveFriendData.workouts.items
        : [];
    const friendWorkouts = rawFriendWorkouts.map((s) =>
      maskWorkoutSessionForFriend(s, friendPrivacy)
    );

    const friendPinnedPRs =
      Array.isArray(masked.pinnedPRs) && masked.pinnedPRs.length > 0
        ? masked.pinnedPRs.slice(0, 3)
        : (masked.topPRs || []).slice(0, 3);

    const splitResolution = resolveFriendSplitForImport(
      effectiveFriendProfile,
      rawFriendWorkouts
    );

    const handleCopyFriendSplit = () => {
      if (!splitResolution.available) return;
      const res = importFriendSplit(splitResolution.days, {
        uid: targetUid,
        displayName: masked.displayName || 'Friend',
        handle: masked.handle || null,
        splitName: splitResolution.splitName,
      });
      if (res?.ok) {
        setImportedDaysForModal(res.days);
        setSplitImportFeedback({
          ok: true,
          message: `Imported ${res.daysCount}-day split (${splitResolution.splitName || 'Routine'})!`,
        });
      } else {
        setSplitImportFeedback({
          ok: false,
          message: res?.reason || 'Could not import split.',
        });
      }
    };

    const isNotFriendYet = effectiveFriendData && effectiveFriendData.isFriend === false;

    if (isNotFriendYet) {
      return (
        <div className="space-y-4 px-4 pt-4 pb-8">
          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center gap-3">
              <AvatarCircle
                photoURL={masked.photoURL}
                displayName={masked.displayName || 'Lifter'}
                rankOrTier={masked.rankTierIndex ?? masked.rankTier}
              />
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-lg font-black text-slate-50">
                  {masked.displayName || 'Lifter'}
                </h1>
                <p className="text-xs font-semibold text-slate-400">
                  {masked.handle
                    ? `@${String(masked.handle).replace(/^@/, '')}`
                    : 'Registered Lifter'}
                </p>
                <span className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-950/70 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
                  <span>{masked.rankTier || 'Iron Rookie'}</span>
                  <span className="text-slate-500">·</span>
                  <span>Lvl {masked.currentLevel || 1}</span>
                </span>
              </div>
            </div>

            <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">
              🔒 Only friends can view this user&apos;s workouts, PRs, stats, and bio.
            </div>

            <div className="mt-3 flex gap-2">
              {authUser?.uid && targetUid && (
                <button
                  type="button"
                  disabled={!isOnline || friendReqStatus === 'sent' || friendReqStatus === 'sending'}
                  onClick={async () => {
                    setFriendReqStatus('sending');
                    const res = await sendFriendRequest(authUser.uid, targetUid, {
                      displayName: authUser.displayName || userProfile?.displayName || 'Lifter',
                      handle: userProfile?.handle || '',
                      photoURL: authUser.photoURL || null,
                    });
                    setFriendReqStatus(res?.ok ? 'sent' : 'error');
                  }}
                  className="flex-1 rounded-xl bg-emerald-500 py-2 text-xs font-black text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                >
                  {friendReqStatus === 'sent'
                    ? 'Friend Request Sent ✓'
                    : friendReqStatus === 'sending'
                      ? 'Sending…'
                      : 'Add Friend'}
                </button>
              )}
              <Link
                to="/social"
                className="rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-bold text-slate-200 hover:bg-slate-700"
              >
                Back to Social
              </Link>
            </div>
          </section>
        </div>
      );
    }

    const bodyweightDisplay = masked.bodyweightLabel
      ? `🔒 ${HIDDEN_LABEL}`
      : effectiveFriendData?.bodyweight != null
        ? `${effectiveFriendData.bodyweight} ${friendUnit}`
        : '—';

    return (
      <div className="space-y-4 px-4 pt-4 pb-8">
        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <AvatarCircle
                photoURL={masked.photoURL}
                displayName={masked.displayName || 'Friend'}
                rankOrTier={masked.rankTierIndex ?? masked.rankTier}
              />
              <div className="min-w-0">
                <h1 className="truncate text-lg font-black text-slate-50">
                  {masked.displayName || 'Lifter'}
                </h1>
                <p className="text-xs font-semibold text-slate-400">
                  {masked.handle
                    ? `@${String(masked.handle).replace(/^@/, '')}`
                    : 'Friend'}
                  {masked.friendCode ? ` · ${masked.friendCode}` : ''}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-950/70 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
                    <span>{masked.rankTier || 'Iron Rookie'}</span>
                    <span className="text-slate-500">·</span>
                    <span>Lvl {masked.currentLevel || 1}</span>
                  </span>
                  {masked.primaryGoal ? (
                    <span className="inline-flex items-center rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 text-[11px] font-bold text-sky-300">
                      🎯 {masked.primaryGoal}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>

            {targetUid ? (
              <Link
                to={compareTo || `/compare/${targetUid}`}
                className="shrink-0 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-extrabold text-emerald-300 transition hover:bg-emerald-500/25"
              >
                Compare
              </Link>
            ) : null}
          </div>

          {masked.bio ? (
            <p className="mt-3 text-xs leading-relaxed text-slate-300">
              {masked.bio}
            </p>
          ) : null}

          {/* 1-Tap Copy Split Action */}
          <div className="mt-3.5 border-t border-slate-800/80 pt-3">
            {splitResolution.hidden ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2">
                <span className="text-xs font-semibold text-slate-400">
                  Training Split: 🔒 {HIDDEN_LABEL}
                </span>
                <button
                  type="button"
                  disabled
                  className="cursor-not-allowed rounded-lg border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-[11px] font-bold text-slate-500"
                >
                  📋 Copy Split
                </button>
              </div>
            ) : splitResolution.available ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Active Split
                    </p>
                    <p className="truncate text-xs font-bold text-slate-200">
                      {splitResolution.splitName || `${splitResolution.days.length}-Day Routine`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyFriendSplit}
                    className="shrink-0 rounded-xl border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-extrabold text-sky-300 transition hover:bg-sky-500/25 active:scale-95"
                  >
                    📋 Copy Split
                  </button>
                </div>
                {splitImportFeedback ? (
                  <div
                    className={`rounded-xl border p-2.5 text-xs ${
                      splitImportFeedback.ok
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                        : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                    }`}
                  >
                    <p className="font-bold">{splitImportFeedback.message}</p>
                    {splitImportFeedback.ok && (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Link
                          to="/workouts"
                          className="rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-black text-slate-950 hover:bg-emerald-400"
                        >
                          Go to Workouts →
                        </Link>
                        <button
                          type="button"
                          onClick={() => setCustomizeModalOpen(true)}
                          className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:bg-slate-700"
                        >
                          Customize
                        </button>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </section>

        <div className="grid grid-cols-2 gap-2">
          <StatCard
            label="Workouts"
            value={
              masked.workoutCount === HIDDEN_LABEL
                ? `🔒 ${HIDDEN_LABEL}`
                : masked.workoutCount
            }
            muted={masked.workoutCount === HIDDEN_LABEL}
          />
          <StatCard
            label="Weekly Streak"
            value={
              masked.streakWeeks === HIDDEN_LABEL
                ? `🔒 ${HIDDEN_LABEL}`
                : `${masked.streakWeeks} wks`
            }
            muted={masked.streakWeeks === HIDDEN_LABEL}
          />
          <StatCard
            label="Bodyweight"
            value={bodyweightDisplay}
            muted={Boolean(masked.bodyweightLabel)}
          />
          <StatCard
            label="Cardio"
            value={
              masked.cardioLabel
                ? `🔒 ${HIDDEN_LABEL}`
                : effectiveFriendData?.cardioSummary || 'Visible'
            }
            muted={Boolean(masked.cardioLabel)}
          />
        </div>

        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
              Pinned Top PRs
            </h2>
            <span className="text-[10px] font-semibold text-slate-500">
              Top 3 lifts
            </span>
          </div>
          {masked.topPRsLabel || friendPrivacy.hidePRs || friendPrivacy.hideWorkouts ? (
            <p className="mt-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5 text-xs font-semibold text-slate-400">
              🔒 {HIDDEN_LABEL}
            </p>
          ) : friendPinnedPRs.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">No PRs shared yet.</p>
          ) : (
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
              {friendPinnedPRs.map((pr) => (
                <div
                  key={pr.exerciseName}
                  className="rounded-xl border border-slate-800 bg-slate-950/60 p-3"
                >
                  <p className="truncate text-xs font-bold text-slate-100">
                    {pr.exerciseName}
                  </p>
                  <p className="mt-1 text-sm font-black text-emerald-300">
                    {pr.peakWeight} {pr.unit || friendUnit} × {pr.repsAtPeak}
                  </p>
                  <p className="text-[10px] text-slate-400">
                    Est. 1RM: {pr.estimated1RM} {pr.unit || friendUnit}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>

        {(friendPrivacy.hideWorkouts || friendWorkouts.length > 0) && (
          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
                Recent Workouts
              </h2>
              {!friendPrivacy.hideWorkouts && friendWorkouts.length > 0 && (
                <span className="text-[10px] font-semibold text-slate-500">
                  Last {Math.min(5, friendWorkouts.length)} · Tap to view exercises
                </span>
              )}
            </div>
            {friendPrivacy.hideWorkouts ? (
              <p className="mt-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5 text-xs font-semibold text-slate-400">
                🔒 {HIDDEN_LABEL}
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                {friendWorkouts.slice(0, 5).map((sess, idx) => {
                  const sessKey = sess?.sessionId || `${sess?.date || 'sess'}-${idx}`;
                  const isExpanded = expandedSessionKey === sessKey;
                  const exercises = Array.isArray(sess?.exercises) ? sess.exercises : [];

                  return (
                    <div
                      key={sessKey}
                      className="rounded-xl border border-slate-800 bg-slate-950/60 p-3"
                    >
                      {sess?.hidden ? (
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-400">
                            🔒 {HIDDEN_LABEL}
                          </span>
                          {sess.date ? (
                            <span className="text-[11px] text-slate-500">
                              {sess.date}
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        <div>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedSessionKey((prev) => (prev === sessKey ? null : sessKey))
                            }
                            aria-expanded={isExpanded}
                            className="w-full text-left"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs font-extrabold text-slate-100">
                                {sess?.splitDay || 'Workout'}
                              </p>
                              <div className="flex items-center gap-2">
                                <span className="text-[11px] text-slate-400">
                                  {sess?.date || ''}
                                </span>
                                <span className="text-[10px] font-bold text-slate-500">
                                  {isExpanded ? '▾' : '▸'}
                                </span>
                              </div>
                            </div>
                            <p className="mt-1 text-[11px] text-slate-400">
                              {exercises.length} exercises
                              {sess?.cardioHidden
                                ? ` · Cardio: 🔒 ${HIDDEN_LABEL}`
                                : sess?.cardio
                                  ? ` · Cardio: ${sess.cardio.type || 'Logged'}`
                                  : ''}
                            </p>
                          </button>

                          {isExpanded && (
                            <div className="mt-2.5 space-y-2 border-t border-slate-800/80 pt-2.5">
                              {exercises.length === 0 ? (
                                <p className="text-[11px] text-slate-500">
                                  No exercises recorded.
                                </p>
                              ) : (
                                exercises.map((ex, exIdx) => {
                                  const sets = Array.isArray(ex?.sets) ? ex.sets : [];
                                  return (
                                    <div
                                      key={`${sessKey}-ex-${exIdx}`}
                                      className="rounded-lg border border-slate-800/70 bg-slate-900/60 px-2.5 py-2"
                                    >
                                      <p className="text-[11px] font-bold text-slate-200">
                                        {ex?.name || 'Exercise'}
                                      </p>
                                      {friendPrivacy.hidePRs ? (
                                        <p className="mt-0.5 text-[10px] text-slate-400">
                                          {sets.length} {sets.length === 1 ? 'set' : 'sets'} · 🔒 Weights hidden
                                        </p>
                                      ) : sets.length === 0 ? (
                                        <p className="mt-0.5 text-[10px] text-slate-500">
                                          0 sets logged
                                        </p>
                                      ) : (
                                        <div className="mt-1 flex flex-wrap gap-1.5">
                                          {sets.map((s, sIdx) => {
                                            const w = Number(s?.weight) || 0;
                                            const r = Number(s?.reps) || 0;
                                            return (
                                              <span
                                                key={`${sessKey}-ex-${exIdx}-s-${sIdx}`}
                                                className="rounded-md border border-slate-700/80 bg-slate-950/80 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300"
                                              >
                                                {w > 0 ? `${w} ${friendUnit} × ${r}` : `${r} reps`}
                                              </span>
                                            );
                                          })}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })
                              )}

                              {!sess?.cardioHidden && sess?.cardio && (
                                <div className="rounded-lg border border-slate-800/70 bg-slate-900/60 px-2.5 py-1.5 text-[10px] text-slate-300">
                                  Cardio: <span className="font-bold">{sess.cardio.type || 'Session'}</span>
                                  {sess.cardio.duration ? ` · ${sess.cardio.duration} min` : ''}
                                  {sess.cardio.distance ? ` · ${sess.cardio.distance} km` : ''}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {badgesSlot || (
          <BadgeTrophyCase
            badges={effectiveFriendProfile.badges || []}
            title="Trophy Case"
          />
        )}

        <CustomSplitBuilderModal
          open={customizeModalOpen}
          initialSplit={importedDaysForModal || userProfile?.customSplit}
          onClose={() => setCustomizeModalOpen(false)}
          onSave={(customDays) => saveCustomSplit(customDays)}
        />
      </div>
    );
  }

  // Own Profile Mode
  const inviteIdentifier = ownCleanHandle || ownFriendCode;
  const inviteOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://consistent-being.app';
  const inviteLink = `${inviteOrigin}/#/social?add=${encodeURIComponent(
    inviteIdentifier
  )}`;
  const pinnedKeys = new Set(
    (Array.isArray(userProfile?.pinnedPRs) ? userProfile.pinnedPRs : []).map((p) =>
      normalizeExerciseKey(p)
    )
  );

  return (
    <div className="space-y-4 px-4 pt-4 pb-8">
      {/* Header & Handle Claim */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center gap-3.5">
          <AvatarCircle
            photoURL={authUser?.photoURL || userProfile?.photoURL}
            displayName={ownDisplayName}
            rankOrTier={ownRank}
          />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-black text-slate-50">
              {ownDisplayName}
            </h1>
            <p className="text-xs font-semibold text-slate-400">
              {ownCleanHandle ? `@${ownCleanHandle}` : 'No @handle claimed yet'}
            </p>
            {userProfile?.primaryGoal ? (
              <span className="mt-1 inline-flex items-center rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-bold text-sky-300">
                🎯 {userProfile.primaryGoal}
              </span>
            ) : null}
          </div>
        </div>

        <form onSubmit={handleSaveHandle} className="mt-4 flex gap-2">
          <div className="relative flex-1">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-500">
              @
            </span>
            <input
              type="text"
              value={handleInput}
              onChange={(e) => setHandleInput(e.target.value)}
              placeholder="your_handle"
              aria-label="Profile handle"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 py-2 pl-7 pr-3 text-xs font-bold text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={claimingHandle}
            className="shrink-0 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-black text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            {claimingHandle ? 'Saving…' : ownCleanHandle ? 'Update' : 'Claim'}
          </button>
        </form>
        {handleFeedback ? (
          <p
            className={`mt-2 text-[11px] font-semibold ${
              handleFeedback.ok ? 'text-emerald-300' : 'text-rose-300'
            }`}
          >
            {handleFeedback.message}
          </p>
        ) : null}
      </section>

      {/* Bio & Primary Goal */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
            Profile Card Details
          </h2>
          {profileSavedMsg ? (
            <span className="text-[11px] font-bold text-emerald-300">
              {profileSavedMsg}
            </span>
          ) : null}
        </div>
        <form onSubmit={handleSaveBioAndGoal} className="mt-3 space-y-3">
          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="profile-primary-goal"
                className="text-[11px] font-bold text-slate-300"
              >
                Primary Goal
              </label>
              <span className="text-[10px] text-slate-500">
                {goalInput.length}/60
              </span>
            </div>
            <input
              id="profile-primary-goal"
              type="text"
              maxLength={60}
              value={goalInput}
              onChange={(e) => setGoalInput(e.target.value)}
              placeholder="e.g. Lean Bulk · 100kg Bench"
              className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-semibold text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
            />
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {QUICK_GOAL_PILLS.map((pill) => {
                const active = goalInput.trim() === pill;
                return (
                  <button
                    key={pill}
                    type="button"
                    onClick={() => setGoalInput(pill)}
                    className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold transition ${
                      active
                        ? 'border-sky-400/60 bg-sky-500/20 text-sky-200'
                        : 'border-slate-700 bg-slate-800/70 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {pill}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="profile-bio"
                className="text-[11px] font-bold text-slate-300"
              >
                Short Bio
              </label>
              <span className="text-[10px] text-slate-500">
                {bioInput.length}/160
              </span>
            </div>
            <textarea
              id="profile-bio"
              rows={2}
              maxLength={160}
              value={bioInput}
              onChange={(e) => setBioInput(e.target.value)}
              placeholder="Share your training style or lifting focus…"
              className="mt-1 w-full resize-none rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            className="w-full rounded-xl border border-emerald-500/40 bg-emerald-500/15 py-2 text-xs font-extrabold text-emerald-300 transition hover:bg-emerald-500/25 active:scale-[0.99]"
          >
            Save Bio &amp; Goal
          </button>
        </form>
      </section>

      {/* Consistency Rank Badge & Progress */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="text-2xl">{ownRank.icon}</span>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Consistency Rank
              </p>
              <p
                className="text-sm font-black"
                style={{ color: ownRank.color }}
              >
                {ownRank.tierName}
              </p>
            </div>
          </div>
          <div className="text-right">
            <p className="text-xs font-extrabold text-slate-200">
              Level {userProfile?.currentLevel || 1}
            </p>
            <p className="text-[11px] text-slate-400">
              {ownRank.score} pts
            </p>
          </div>
        </div>
        <div className="mt-3">
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full transition-all"
              style={{
                width: `${ownRank.progressPct}%`,
                backgroundColor: ownRank.color,
              }}
            />
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-400">
            <span>
              {ownRank.nextTierName
                ? `Next: ${ownRank.nextTierName}`
                : 'Max Rank Achieved'}
            </span>
            <span className="font-bold text-slate-300">
              {ownRank.progressPct}%
            </span>
          </div>
        </div>
      </section>

      {/* Shareable Friend Code */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Friend Code
            </p>
            <p className="mt-0.5 font-mono text-base font-black tracking-wider text-emerald-300">
              {ownFriendCode}
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => copyText(ownFriendCode, 'code')}
              className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-[11px] font-bold text-slate-200 active:bg-slate-700"
            >
              {copiedState === 'code' ? 'Copied!' : 'Copy Code'}
            </button>
            <button
              type="button"
              onClick={() => copyText(inviteLink, 'link')}
              className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-[11px] font-bold text-emerald-300 active:bg-emerald-500/25"
            >
              {copiedState === 'link' ? 'Copied!' : 'Invite Link'}
            </button>
          </div>
        </div>
      </section>

      {/* Stats Grid */}
      <div className="grid grid-cols-2 gap-2">
        <StatCard label="Workouts" value={workoutHistory.length} />
        <StatCard
          label="Weekly Streak"
          value={`${Number(userProfile?.streakWeeks) || 0} wks`}
        />
        <StatCard label="Gym Check-Ins" value={attendanceHistory.length} />
        <StatCard
          label="Bodyweight"
          value={
            userProfile?.currentWeight != null
              ? `${userProfile.currentWeight} ${unit}`
              : '—'
          }
        />
      </div>

      {/* Pinned Top 3 PRs + Selector */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
              Pinned Top 3 PRs
            </h2>
            <p className="text-[10px] font-semibold text-slate-500">
              Excludes hidden sessions
            </p>
          </div>
          {ownAllVisiblePRs.length > 0 && (
            <button
              type="button"
              onClick={() => setPinSelectorOpen((prev) => !prev)}
              className="rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:bg-slate-700"
            >
              {pinSelectorOpen ? 'Done' : 'Select Pins'}
            </button>
          )}
        </div>

        {ownPinnedPRs.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">
            Log a visible workout to populate your Pinned PRs.
          </p>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {ownPinnedPRs.map((pr) => (
              <div
                key={pr.exerciseName}
                className="rounded-xl border border-slate-800 bg-slate-950/60 p-3"
              >
                <p className="truncate text-xs font-bold text-slate-100">
                  {pr.exerciseName}
                </p>
                <p className="mt-1 text-sm font-black text-emerald-300">
                  {pr.peakWeight} {pr.unit} × {pr.repsAtPeak}
                </p>
                <p className="text-[10px] text-slate-400">
                  Est. 1RM: {pr.estimated1RM} {pr.unit}
                </p>
              </div>
            ))}
          </div>
        )}

        {pinSelectorOpen && ownAllVisiblePRs.length > 0 && (
          <div className="mt-3 border-t border-slate-800 pt-3">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-bold text-slate-300">
                Choose up to 3 lifts to feature on your profile
              </p>
              <span className="text-[10px] font-bold text-emerald-300">
                {pinnedKeys.size}/3 pinned
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {ownAllVisiblePRs.map((pr) => {
                const isPinned = pinnedKeys.has(normalizeExerciseKey(pr.exerciseName));
                const disableAdd = !isPinned && pinnedKeys.size >= 3;
                return (
                  <button
                    key={pr.exerciseName}
                    type="button"
                    disabled={disableAdd}
                    onClick={() => handleTogglePinPR(pr.exerciseName)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${
                      isPinned
                        ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200'
                        : 'border-slate-700 bg-slate-800/70 text-slate-300 hover:border-slate-600 disabled:opacity-40'
                    }`}
                  >
                    {isPinned ? '📌 ' : '+ '}
                    {pr.exerciseName} ({pr.peakWeight} {pr.unit})
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Badges Slot / Trophy Case */}
      {badgesSlot || <BadgeTrophyCase badges={ownBadges} />}

      {/* Open-by-Default Privacy Toggles */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="mb-3">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
            Friend Visibility Controls
          </h2>
          <p className="mt-0.5 text-[11px] text-slate-400">
            Open by default. Turn any toggle on to show &ldquo;{HIDDEN_LABEL}&rdquo; to friends.
          </p>
        </div>

        <div className="space-y-2.5">
          {PRIVACY_TOGGLES.map((item) => {
            const isHidden = Boolean(privacy[item.key]);
            return (
              <div
                key={item.key}
                className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-100">
                    {isHidden ? '🔒 ' : '👁 '}
                    {item.label}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    {item.description}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isHidden}
                  aria-label={item.label}
                  onClick={() => handleTogglePrivacy(item.key)}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition ${
                    isHidden
                      ? 'border-amber-500/60 bg-amber-500/30'
                      : 'border-slate-700 bg-slate-800'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full transition ${
                      isHidden
                        ? 'translate-x-5 bg-amber-300'
                        : 'translate-x-1 bg-slate-400'
                    }`}
                  />
                </button>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
