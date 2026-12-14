import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAppState } from '../context/AppStateContext.jsx';
import { formatAuthError, signInWithGoogle } from '../services/authService.js';
import { fetchFriendData } from '../services/socialService.js';
import {
  HIDDEN_LABEL,
  computeComparisonMetrics,
  computeSessionComparison,
  findLatestSessionForSplitDay,
  getAvailableSplitDayOptions,
  normalizePrivacy,
} from '../utils/compareUtils.js';
import { resolveFriendSplitForImport } from '../utils/splitUtils.js';
import CustomSplitBuilderModal from './CustomSplitBuilderModal.jsx';

function BackArrowIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-6 w-6"
    >
      <path d="M15.75 19.5 8.25 12l7.5-7.5" />
    </svg>
  );
}

function HiddenBadge({ compact = false }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-800/90 font-semibold text-slate-400 ${
        compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
      }`}
    >
      <span aria-hidden="true">🔒</span>
      <span>{HIDDEN_LABEL}</span>
    </span>
  );
}

function StickyHeader({ title, friendUid, onBack }) {
  return (
    <header className="sticky top-0 z-30 -mx-4 border-b border-slate-800 bg-slate-950/95 px-4 py-3 backdrop-blur">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          aria-label="Go back"
          className="rounded-lg p-1 text-slate-400 hover:text-slate-100 active:scale-95"
        >
          <BackArrowIcon />
        </button>
        <div className="min-w-0 text-center">
          <p className="text-[10px] font-black uppercase tracking-wider text-emerald-400">
            Friend Comparison
          </p>
          <h1 className="truncate text-sm font-extrabold text-slate-50">
            {title}
          </h1>
        </div>
        {friendUid ? (
          <Link
            to={`/profile/${friendUid}`}
            className="shrink-0 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:bg-slate-700"
          >
            Profile
          </Link>
        ) : (
          <div className="w-12" />
        )}
      </div>
    </header>
  );
}

function ComparisonStatCard({
  label,
  sublabel,
  myValue,
  friendName,
  friendValue,
  friendHidden,
  highlightWinner,
}) {
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
          {label}
        </span>
        {sublabel && (
          <span className="text-[10px] text-slate-500">{sublabel}</span>
        )}
      </div>
      <div className="mt-2.5 grid grid-cols-2 gap-2.5">
        <div
          className={`rounded-xl border p-2.5 ${
            highlightWinner === 'mine'
              ? 'border-emerald-500/40 bg-emerald-500/10'
              : 'border-slate-800 bg-slate-950/60'
          }`}
        >
          <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
            You
          </p>
          <div className="mt-1 text-base font-black text-slate-50">
            {myValue}
          </div>
        </div>
        <div
          className={`rounded-xl border p-2.5 ${
            highlightWinner === 'friend'
              ? 'border-sky-500/40 bg-sky-500/10'
              : 'border-slate-800 bg-slate-950/60'
          }`}
        >
          <p className="truncate text-[10px] font-bold uppercase tracking-wider text-sky-400">
            {friendName}
          </p>
          <div className="mt-1 text-base font-black text-slate-50">
            {friendHidden ? <HiddenBadge compact /> : friendValue}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function CompareFriendView() {
  const { uid: routeUid, friendUid: legacyFriendUid } = useParams();
  const friendUid = routeUid || legacyFriendUid;
  const navigate = useNavigate();
  const {
    state,
    authUser,
    authReady,
    isOnline,
    isFirebaseConfigured,
    importFriendSplit,
    saveCustomSplit,
  } = useAppState();

  const [loading, setLoading] = useState(false);
  const [friendResult, setFriendResult] = useState(null);
  const [fetchNonce, setFetchNonce] = useState(0);
  const [authBusy, setAuthBusy] = useState(false);
  const [authFeedback, setAuthFeedback] = useState(null);

  const [selectedSplitKey, setSelectedSplitKey] = useState('');
  const [selectedMySessionId, setSelectedMySessionId] = useState('');
  const [selectedFriendSessionId, setSelectedFriendSessionId] = useState('');
  const [splitImportFeedback, setSplitImportFeedback] = useState(null);
  const [customizeModalOpen, setCustomizeModalOpen] = useState(false);
  const [importedDaysForModal, setImportedDaysForModal] = useState(null);

  useEffect(() => {
    setSelectedSplitKey('');
    setSelectedMySessionId('');
    setSelectedFriendSessionId('');
    setSplitImportFeedback(null);
    setCustomizeModalOpen(false);
    setImportedDaysForModal(null);
  }, [friendUid]);

  const isSelf = Boolean(authUser?.uid && friendUid && authUser.uid === friendUid);

  const loadComparison = useCallback(async () => {
    if (
      !isFirebaseConfigured ||
      !authReady ||
      !authUser?.uid ||
      !friendUid ||
      authUser.uid === friendUid ||
      !isOnline
    ) {
      return;
    }
    setLoading(true);
    try {
      const res = await fetchFriendData(friendUid, authUser.uid);
      setFriendResult(res);
    } finally {
      setLoading(false);
    }
  }, [
    isFirebaseConfigured,
    authReady,
    authUser?.uid,
    friendUid,
    isOnline,
    fetchNonce,
  ]);

  useEffect(() => {
    loadComparison();
  }, [loadComparison]);

  const handleBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/social');
    }
  };

  const handleGoogleSignIn = async () => {
    if (!isOnline) {
      setAuthFeedback('Connect to the internet to sign in with Google.');
      return;
    }
    setAuthBusy(true);
    setAuthFeedback(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthFeedback(formatAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const metrics = useMemo(() => {
    if (!friendResult?.ok || !friendResult?.isFriend) return null;
    return computeComparisonMetrics(
      state,
      friendResult,
      friendResult.publicProfile
    );
  }, [state, friendResult]);

  const myWorkouts = useMemo(
    () => (Array.isArray(state?.workoutHistory) ? state.workoutHistory : []),
    [state?.workoutHistory]
  );

  const friendWorkouts = useMemo(() => {
    if (Array.isArray(friendResult?.workouts?.items)) {
      return friendResult.workouts.items;
    }
    if (Array.isArray(friendResult?.workoutHistory)) {
      return friendResult.workoutHistory;
    }
    return [];
  }, [friendResult]);

  const activeFriendProfile = useMemo(
    () => friendResult?.publicProfile || {},
    [friendResult]
  );

  const friendPrivacy = useMemo(
    () => normalizePrivacy(activeFriendProfile?.privacy),
    [activeFriendProfile?.privacy]
  );

  const myUnit = state?.userProfile?.unit === 'lbs' ? 'lbs' : 'kg';

  const splitDayOptions = useMemo(() => {
    if (!friendResult?.ok || !friendResult?.isFriend) return [];
    return getAvailableSplitDayOptions(myWorkouts, friendWorkouts, friendPrivacy);
  }, [
    friendResult?.ok,
    friendResult?.isFriend,
    myWorkouts,
    friendWorkouts,
    friendPrivacy,
  ]);

  const activeSplitOption = useMemo(() => {
    if (splitDayOptions.length === 0) return null;
    if (selectedSplitKey) {
      const exact = splitDayOptions.find((o) => o.key === selectedSplitKey);
      if (exact) return exact;
    }
    return (
      splitDayOptions.find(
        (o) => o.mySessions.length > 0 && o.friendSessions.length > 0
      ) || splitDayOptions[0]
    );
  }, [splitDayOptions, selectedSplitKey]);

  const mySelectedSession = useMemo(() => {
    if (!activeSplitOption) return null;
    if (selectedMySessionId) {
      const match = activeSplitOption.mySessions.find(
        (s) => s?.sessionId === selectedMySessionId
      );
      if (match) return match;
    }
    return findLatestSessionForSplitDay(myWorkouts, activeSplitOption.key);
  }, [activeSplitOption, selectedMySessionId, myWorkouts]);

  const friendSelectedSession = useMemo(() => {
    if (!activeSplitOption || friendPrivacy.hideWorkouts) return null;
    if (selectedFriendSessionId) {
      const match = activeSplitOption.friendSessions.find(
        (s) => s?.sessionId === selectedFriendSessionId
      );
      if (match) return match;
    }
    return findLatestSessionForSplitDay(
      friendWorkouts,
      activeSplitOption.key,
      { excludeHidden: true }
    );
  }, [
    activeSplitOption,
    friendPrivacy.hideWorkouts,
    selectedFriendSessionId,
    friendWorkouts,
  ]);

  const sessionComparison = useMemo(
    () =>
      computeSessionComparison({
        mySession: mySelectedSession,
        friendSession: friendSelectedSession,
        myUnit,
        friendUnit: activeFriendProfile?.unit || null,
        friendPrivacy,
      }),
    [
      mySelectedSession,
      friendSelectedSession,
      myUnit,
      activeFriendProfile?.unit,
      friendPrivacy,
    ]
  );

  const splitResolution = useMemo(() => {
    if (!friendResult?.ok || !friendResult?.isFriend) return null;
    return resolveFriendSplitForImport(activeFriendProfile, friendWorkouts);
  }, [
    friendResult?.ok,
    friendResult?.isFriend,
    activeFriendProfile,
    friendWorkouts,
  ]);

  if (!isFirebaseConfigured) {
    return (
      <div className="space-y-4 px-4 pt-3 pb-8">
        <StickyHeader title="Side-by-Side Comparison" onBack={handleBack} />
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 text-center">
          <p className="text-sm font-bold text-slate-200">
            Cloud &amp; Social Unavailable
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Firebase is not configured for this build. Your offline workouts and
            logs continue working normally.
          </p>
          <Link
            to="/social"
            className="mt-4 inline-block rounded-xl bg-slate-800 px-4 py-2 text-xs font-bold text-slate-200 hover:bg-slate-700"
          >
            Back to Social
          </Link>
        </div>
      </div>
    );
  }

  if (!authReady) {
    return (
      <div className="space-y-4 px-4 pt-3 pb-8">
        <StickyHeader title="Side-by-Side Comparison" onBack={handleBack} />
        <div className="space-y-3">
          <div className="h-20 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60" />
          <div className="h-28 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60" />
          <div className="h-28 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60" />
        </div>
      </div>
    );
  }

  if (!authUser) {
    return (
      <div className="space-y-4 px-4 pt-3 pb-8">
        <StickyHeader title="Side-by-Side Comparison" onBack={handleBack} />
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 text-center">
          <p className="text-sm font-bold text-slate-100">
            Sign in to compare with friends
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Connect with Google to view friend profiles, consistency stats, and
            shared lifts.
          </p>
          <button
            type="button"
            disabled={authBusy || !isOnline}
            onClick={handleGoogleSignIn}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 py-2.5 text-xs font-black text-slate-950 active:scale-[0.99] disabled:opacity-50"
          >
            <span>G</span>
            <span>{authBusy ? 'Connecting…' : 'Continue with Google'}</span>
          </button>
          {authFeedback && (
            <p className="mt-2.5 text-xs font-semibold text-rose-300">
              {authFeedback}
            </p>
          )}
          <Link
            to="/social"
            className="mt-3 inline-block text-xs font-bold text-slate-400 hover:text-slate-200"
          >
            ← Back to Social
          </Link>
        </div>
      </div>
    );
  }

  if (!friendUid || isSelf) {
    return (
      <div className="space-y-4 px-4 pt-3 pb-8">
        <StickyHeader title="Side-by-Side Comparison" onBack={handleBack} />
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 text-center">
          <p className="text-sm font-bold text-slate-100">
            Pick a friend to compare
          </p>
          <p className="mt-1 text-xs text-slate-400">
            You cannot compare against your own account. Open your profile or
            pick a friend from the Social hub.
          </p>
          <div className="mt-4 flex justify-center gap-2">
            <Link
              to="/profile"
              className="rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-bold text-slate-200 hover:bg-slate-700"
            >
              My Profile
            </Link>
            <Link
              to="/social"
              className="rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-black text-slate-950"
            >
              Friends Hub
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!isOnline) {
    return (
      <div className="space-y-4 px-4 pt-3 pb-8">
        <StickyHeader
          title="Side-by-Side Comparison"
          friendUid={friendUid}
          onBack={handleBack}
        />
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-5 text-center">
          <p className="text-sm font-bold text-amber-200">
            You are currently offline
          </p>
          <p className="mt-1 text-xs text-amber-300/80">
            Live friend comparison requires an internet connection. Your local
            workout logs remain safely stored on this device.
          </p>
          <div className="mt-4 flex justify-center gap-2">
            <button
              type="button"
              onClick={() => setFetchNonce((n) => n + 1)}
              className="rounded-xl border border-amber-400/40 bg-amber-500/20 px-3.5 py-2 text-xs font-bold text-amber-200"
            >
              Retry
            </button>
            <Link
              to="/social"
              className="rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-bold text-slate-200"
            >
              Back to Social
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (loading || !friendResult) {
    return (
      <div className="space-y-4 px-4 pt-3 pb-8">
        <StickyHeader
          title="Side-by-Side Comparison"
          friendUid={friendUid}
          onBack={handleBack}
        />
        <div className="space-y-3">
          <div className="h-20 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60" />
          <div className="h-28 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60" />
          <div className="h-28 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60" />
          <div className="h-36 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60" />
        </div>
      </div>
    );
  }

  if (!friendResult.ok) {
    return (
      <div className="space-y-4 px-4 pt-3 pb-8">
        <StickyHeader title="Side-by-Side Comparison" onBack={handleBack} />
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 text-center">
          <p className="text-sm font-bold text-slate-100">
            {friendResult.notFound ? 'Friend Not Found' : 'Unable to Compare'}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            {friendResult.reason ||
              'Could not retrieve this lifter’s comparison data right now.'}
          </p>
          <div className="mt-4 flex justify-center gap-2">
            <button
              type="button"
              onClick={() => setFetchNonce((n) => n + 1)}
              className="rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-bold text-slate-200"
            >
              Retry
            </button>
            <Link
              to="/social"
              className="rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-black text-slate-950"
            >
              Back to Social
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!friendResult.isFriend) {
    const profile = friendResult.publicProfile;
    return (
      <div className="space-y-4 px-4 pt-3 pb-8">
        <StickyHeader
          title="Side-by-Side Comparison"
          friendUid={friendUid}
          onBack={handleBack}
        />
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 text-center">
          <p className="text-sm font-bold text-slate-100">
            Friends-Only Comparison
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Add{' '}
            <span className="font-bold text-slate-200">
              {profile?.displayName || 'this user'}
            </span>
            {profile?.handle ? ` (@${profile.handle})` : ''} as a friend first
            to unlock side-by-side workout &amp; lift comparisons.
          </p>
          <div className="mt-4 flex justify-center gap-2">
            <Link
              to={`/profile/${friendUid}`}
              className="rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-bold text-slate-200 hover:bg-slate-700"
            >
              View Profile
            </Link>
            <Link
              to="/social"
              className="rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-black text-slate-950"
            >
              Back to Social
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const friendProfile = friendResult.publicProfile || {};
  const friendName = friendProfile.displayName || 'Friend';
  const myDisplayName = authUser.displayName || 'You';

  const weeklyWinner =
    !metrics.weeklyConsistency.hidden &&
    metrics.weeklyConsistency.friend !== HIDDEN_LABEL
      ? metrics.weeklyConsistency.mine.pct >
        metrics.weeklyConsistency.friend.pct
        ? 'mine'
        : metrics.weeklyConsistency.friend.pct >
            metrics.weeklyConsistency.mine.pct
          ? 'friend'
          : null
      : null;

  const monthlyWinner =
    !metrics.monthlyConsistency.hidden &&
    metrics.monthlyConsistency.friend !== HIDDEN_LABEL
      ? metrics.monthlyConsistency.mine.pct >
        metrics.monthlyConsistency.friend.pct
        ? 'mine'
        : metrics.monthlyConsistency.friend.pct >
            metrics.monthlyConsistency.mine.pct
          ? 'friend'
          : null
      : null;

  const streakWinner =
    !metrics.streakWeeks.hidden && metrics.streakWeeks.friend !== HIDDEN_LABEL
      ? metrics.streakWeeks.mine > metrics.streakWeeks.friend
        ? 'mine'
        : metrics.streakWeeks.friend > metrics.streakWeeks.mine
          ? 'friend'
          : null
      : null;

  const sessionsWinner =
    !metrics.totalSessions.hidden &&
    metrics.totalSessions.friend !== HIDDEN_LABEL
      ? metrics.totalSessions.mine > metrics.totalSessions.friend
        ? 'mine'
        : metrics.totalSessions.friend > metrics.totalSessions.mine
          ? 'friend'
          : null
      : null;

  const handleCopyFriendSplit = () => {
    if (!splitResolution?.available) return;
    const res = importFriendSplit(splitResolution.days, {
      uid: friendUid,
      displayName: friendName,
      handle: friendProfile.handle || null,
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

  const sessionSetsWinner =
    !sessionComparison.hidden &&
    sessionComparison.myMeta.present &&
    sessionComparison.friendMeta.present
      ? sessionComparison.myMeta.totalSets > sessionComparison.friendMeta.totalSets
        ? 'mine'
        : sessionComparison.friendMeta.totalSets > sessionComparison.myMeta.totalSets
          ? 'friend'
          : null
      : null;

  const sessionVolumeWinner =
    !sessionComparison.hidden &&
    !sessionComparison.prsHidden &&
    sessionComparison.myMeta.present &&
    sessionComparison.friendMeta.present
      ? sessionComparison.myMeta.totalVolume >
        sessionComparison.friendMeta.totalVolumeInMyUnit
        ? 'mine'
        : sessionComparison.friendMeta.totalVolumeInMyUnit >
            sessionComparison.myMeta.totalVolume
          ? 'friend'
          : null
      : null;

  return (
    <div className="space-y-4 px-4 pt-3 pb-8">
      <StickyHeader
        title={`You vs ${friendName}`}
        friendUid={friendUid}
        onBack={handleBack}
      />

      {/* Matchup Banner */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            {authUser.photoURL ? (
              <img
                src={authUser.photoURL}
                alt={myDisplayName}
                className="h-10 w-10 shrink-0 rounded-full border border-emerald-500/40 object-cover"
              />
            ) : (
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-emerald-500/40 bg-emerald-500/15 text-sm font-black text-emerald-300">
                {myDisplayName[0]?.toUpperCase() || 'Y'}
              </span>
            )}
            <div className="min-w-0">
              <p className="truncate text-xs font-black text-slate-100">
                You
              </p>
              <p className="truncate text-[11px] text-slate-400">
                Lvl {state.userProfile?.currentLevel || 1}
              </p>
            </div>
          </div>

          <span className="shrink-0 rounded-full border border-slate-700 bg-slate-800 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-slate-300">
            VS
          </span>

          <div className="flex min-w-0 flex-1 flex-row-reverse items-center gap-2.5 text-right">
            {friendProfile.photoURL ? (
              <img
                src={friendProfile.photoURL}
                alt={friendName}
                className="h-10 w-10 shrink-0 rounded-full border border-sky-500/40 object-cover"
              />
            ) : (
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-sky-500/40 bg-sky-500/15 text-sm font-black text-sky-300">
                {friendName[0]?.toUpperCase() || 'F'}
              </span>
            )}
            <div className="min-w-0">
              <p className="truncate text-xs font-black text-slate-100">
                {friendName}
              </p>
              <p className="truncate text-[11px] text-slate-400">
                {friendProfile.handle
                  ? `@${friendProfile.handle}`
                  : `Lvl ${friendProfile.currentLevel || 1}`}
                {friendProfile.rankTier ? ` · ${friendProfile.rankTier}` : ''}
              </p>
            </div>
          </div>
        </div>

        {/* 1-Tap Copy Split Action */}
        {splitResolution ? (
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
                      {friendName}&rsquo;s Split
                    </p>
                    <p className="truncate text-xs font-bold text-slate-200">
                      {splitResolution.splitName ||
                        `${splitResolution.days.length}-Day Routine`}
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
        ) : null}
      </section>

      {/* Core Metrics Comparison */}
      <div className="space-y-3">
        <ComparisonStatCard
          label="Weekly Consistency"
          sublabel="Rolling 7 days"
          friendName={friendName}
          highlightWinner={weeklyWinner}
          myValue={
            <div>
              <span>{metrics.weeklyConsistency.mine.pct}%</span>
              <span className="ml-1.5 text-[11px] font-semibold text-slate-400">
                ({metrics.weeklyConsistency.mine.activeDays}/
                {metrics.weeklyConsistency.mine.targetDays}d)
              </span>
            </div>
          }
          friendHidden={
            metrics.weeklyConsistency.hidden ||
            metrics.weeklyConsistency.friend === HIDDEN_LABEL
          }
          friendValue={
            metrics.weeklyConsistency.friend !== HIDDEN_LABEL && (
              <div>
                <span>{metrics.weeklyConsistency.friend.pct}%</span>
                <span className="ml-1.5 text-[11px] font-semibold text-slate-400">
                  ({metrics.weeklyConsistency.friend.activeDays}/
                  {metrics.weeklyConsistency.friend.targetDays}d)
                </span>
              </div>
            )
          }
        />

        <ComparisonStatCard
          label="Monthly Consistency"
          sublabel="Rolling 30 days"
          friendName={friendName}
          highlightWinner={monthlyWinner}
          myValue={
            <div>
              <span>{metrics.monthlyConsistency.mine.pct}%</span>
              <span className="ml-1.5 text-[11px] font-semibold text-slate-400">
                ({metrics.monthlyConsistency.mine.activeDays}/
                {metrics.monthlyConsistency.mine.targetDays}d)
              </span>
            </div>
          }
          friendHidden={
            metrics.monthlyConsistency.hidden ||
            metrics.monthlyConsistency.friend === HIDDEN_LABEL
          }
          friendValue={
            metrics.monthlyConsistency.friend !== HIDDEN_LABEL && (
              <div>
                <span>{metrics.monthlyConsistency.friend.pct}%</span>
                <span className="ml-1.5 text-[11px] font-semibold text-slate-400">
                  ({metrics.monthlyConsistency.friend.activeDays}/
                  {metrics.monthlyConsistency.friend.targetDays}d)
                </span>
              </div>
            )
          }
        />

        <ComparisonStatCard
          label="Streak"
          sublabel="Consecutive weeks"
          friendName={friendName}
          highlightWinner={streakWinner}
          myValue={<span>🔥 {metrics.streakWeeks.mine}w</span>}
          friendHidden={
            metrics.streakWeeks.hidden ||
            metrics.streakWeeks.friend === HIDDEN_LABEL
          }
          friendValue={
            metrics.streakWeeks.friend !== HIDDEN_LABEL && (
              <span>🔥 {metrics.streakWeeks.friend}w</span>
            )
          }
        />

        <ComparisonStatCard
          label="Total Sessions"
          sublabel="Logged workouts"
          friendName={friendName}
          highlightWinner={sessionsWinner}
          myValue={<span>{metrics.totalSessions.mine}</span>}
          friendHidden={
            metrics.totalSessions.hidden ||
            metrics.totalSessions.friend === HIDDEN_LABEL
          }
          friendValue={
            metrics.totalSessions.friend !== HIDDEN_LABEL && (
              <span>{metrics.totalSessions.friend}</span>
            )
          }
        />

        <ComparisonStatCard
          label="Bodyweight"
          sublabel="Latest log"
          friendName={friendName}
          highlightWinner={null}
          myValue={
            <span>
              {metrics.bodyweight.mine !== null
                ? `${metrics.bodyweight.mine} ${metrics.bodyweight.mineUnit}`
                : '—'}
            </span>
          }
          friendHidden={
            metrics.bodyweight.hidden ||
            metrics.bodyweight.friend === HIDDEN_LABEL
          }
          friendValue={
            metrics.bodyweight.friend !== HIDDEN_LABEL && (
              <div>
                <span>
                  {metrics.bodyweight.friend !== null
                    ? `${metrics.bodyweight.friend} ${metrics.bodyweight.friendUnit || metrics.bodyweight.mineUnit}`
                    : '—'}
                </span>
                {metrics.bodyweight.friend !== null &&
                  metrics.bodyweight.friendUnit &&
                  metrics.bodyweight.friendUnit !==
                    metrics.bodyweight.mineUnit &&
                  metrics.bodyweight.friendInMyUnit !== null && (
                    <span className="block text-[10px] font-semibold text-slate-400">
                      ({metrics.bodyweight.friendInMyUnit}{' '}
                      {metrics.bodyweight.mineUnit})
                    </span>
                  )}
              </div>
            )
          }
        />

        <ComparisonStatCard
          label="Weekly Cardio"
          sublabel="Last 7 days"
          friendName={friendName}
          highlightWinner={null}
          myValue={<span>{metrics.weeklyCardioMinutes.mine} min</span>}
          friendHidden={
            metrics.weeklyCardioMinutes.hidden ||
            metrics.weeklyCardioMinutes.friend === HIDDEN_LABEL
          }
          friendValue={
            metrics.weeklyCardioMinutes.friend !== HIDDEN_LABEL && (
              <span>{metrics.weeklyCardioMinutes.friend} min</span>
            )
          }
        />
      </div>

      {/* Session Comparison */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-black uppercase tracking-wider text-slate-400">
            Session Comparison
          </h2>
          {activeSplitOption && !friendPrivacy.hideWorkouts ? (
            <span className="text-[11px] font-semibold text-slate-400">
              {activeSplitOption.label}
            </span>
          ) : null}
        </div>

        {friendPrivacy.hideWorkouts || friendResult?.workouts?.hidden ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 text-center">
            <HiddenBadge />
            <p className="mt-2 text-xs text-slate-400">
              {friendName} has chosen to keep workout sessions private.
            </p>
          </div>
        ) : splitDayOptions.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 text-center">
            <p className="text-sm font-bold text-slate-300">
              No workout sessions to compare yet
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Log a workout or wait for {friendName} to log a session to compare
              exercises, sets, and volume side by side.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Split-day selector pills */}
            <div className="flex flex-wrap gap-1.5">
              {splitDayOptions.map((opt) => {
                const isSelected = activeSplitOption?.key === opt.key;
                const bothHave =
                  opt.mySessions.length > 0 && opt.friendSessions.length > 0;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => {
                      setSelectedSplitKey(opt.key);
                      setSelectedMySessionId('');
                      setSelectedFriendSessionId('');
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition ${
                      isSelected
                        ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200'
                        : 'border-slate-800 bg-slate-900/80 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {bothHave ? (
                      <span
                        title="Both have logged this split day"
                        className="h-1.5 w-1.5 rounded-full bg-emerald-400"
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>

            {/* Session date selectors */}
            {activeSplitOption ? (
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                    Your Session
                  </p>
                  {activeSplitOption.mySessions.length > 1 ? (
                    <select
                      aria-label="Select your session date"
                      value={mySelectedSession?.sessionId || ''}
                      onChange={(e) => setSelectedMySessionId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs font-bold text-slate-100 outline-none focus:border-emerald-500"
                    >
                      {activeSplitOption.mySessions.map((s, idx) => (
                        <option
                          key={s.sessionId || `${s.date}-${idx}`}
                          value={s.sessionId || ''}
                        >
                          {s.date || 'Undated'} ({s.splitDay || 'Workout'})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p className="mt-1 truncate text-xs font-bold text-slate-200">
                      {mySelectedSession?.date || 'No session logged'}
                    </p>
                  )}
                </div>

                <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-2.5">
                  <p className="truncate text-[10px] font-bold uppercase tracking-wider text-sky-400">
                    {friendName}&rsquo;s Session
                  </p>
                  {activeSplitOption.friendSessions.length > 1 ? (
                    <select
                      aria-label={`Select ${friendName}'s session date`}
                      value={friendSelectedSession?.sessionId || ''}
                      onChange={(e) =>
                        setSelectedFriendSessionId(e.target.value)
                      }
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs font-bold text-slate-100 outline-none focus:border-sky-500"
                    >
                      {activeSplitOption.friendSessions.map((s, idx) => (
                        <option
                          key={s.sessionId || `${s.date}-${idx}`}
                          value={s.sessionId || ''}
                        >
                          {s.date || 'Undated'} ({s.splitDay || 'Workout'})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p className="mt-1 truncate text-xs font-bold text-slate-200">
                      {friendSelectedSession?.date || 'No session logged'}
                    </p>
                  )}
                </div>
              </div>
            ) : null}

            {/* Summary cards: Total Sets & Session Volume */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <ComparisonStatCard
                label="Total Sets"
                sublabel={activeSplitOption?.label}
                friendName={friendName}
                highlightWinner={sessionSetsWinner}
                myValue={
                  <span>
                    {sessionComparison.myMeta.present
                      ? `${sessionComparison.myMeta.totalSets} sets`
                      : '—'}
                  </span>
                }
                friendHidden={sessionComparison.friendMeta.hidden}
                friendValue={
                  <span>
                    {sessionComparison.friendMeta.present
                      ? `${sessionComparison.friendMeta.totalSets} sets`
                      : '—'}
                  </span>
                }
              />

              <ComparisonStatCard
                label="Session Volume"
                sublabel="Weight × Reps"
                friendName={friendName}
                highlightWinner={sessionVolumeWinner}
                myValue={
                  <span>
                    {sessionComparison.myMeta.present
                      ? `${sessionComparison.myMeta.totalVolume} ${sessionComparison.myMeta.unit}`
                      : '—'}
                  </span>
                }
                friendHidden={
                  sessionComparison.friendMeta.hidden ||
                  sessionComparison.prsHidden
                }
                friendValue={
                  sessionComparison.friendMeta.present ? (
                    <div>
                      <span>
                        {sessionComparison.friendMeta.totalVolume}{' '}
                        {sessionComparison.friendMeta.unit}
                      </span>
                      {sessionComparison.friendMeta.unit &&
                        sessionComparison.friendMeta.unit !==
                          sessionComparison.unit &&
                        typeof sessionComparison.friendMeta
                          .totalVolumeInMyUnit === 'number' && (
                          <span className="block text-[10px] font-semibold text-slate-400">
                            (≈ {sessionComparison.friendMeta.totalVolumeInMyUnit}{' '}
                            {sessionComparison.unit})
                          </span>
                        )}
                    </div>
                  ) : (
                    <span>—</span>
                  )
                }
              />
            </div>

            {/* Exercise-by-exercise breakdown */}
            {sessionComparison.exercises.length === 0 ? (
              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-center text-xs text-slate-400">
                No exercises recorded for this split day yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {sessionComparison.exercises.map((row) => (
                  <div
                    key={row.exerciseKey}
                    className="rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="truncate text-sm font-extrabold text-slate-100">
                        {row.exerciseName}
                      </h3>
                      {row.leader ? (
                        <span
                          className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                            row.leader === 'mine'
                              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                              : row.leader === 'friend'
                                ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                                : 'border-slate-700 bg-slate-800 text-slate-300'
                          }`}
                        >
                          {row.leader === 'mine'
                            ? '🏆 You lead'
                            : row.leader === 'friend'
                              ? `🏆 ${friendName} leads`
                              : '🤝 Tie'}
                        </span>
                      ) : null}
                    </div>

                    <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                      {/* Mine */}
                      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">
                        <div className="flex items-center justify-between gap-1">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                            You
                          </p>
                          {row.mine ? (
                            <span className="text-[10px] font-semibold text-slate-400">
                              {row.mine.setsCount} sets
                            </span>
                          ) : null}
                        </div>
                        {row.mine ? (
                          <div className="mt-1.5 space-y-1">
                            <div className="flex flex-wrap gap-1">
                              {row.mine.sets.map((s) => (
                                <span
                                  key={s.setNumber}
                                  className="rounded-md border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-[10px] font-bold text-slate-200"
                                >
                                  {s.weight > 0
                                    ? `${s.weight}×${s.reps}`
                                    : `${s.reps}r`}
                                </span>
                              ))}
                            </div>
                            <p className="text-[11px] text-slate-400">
                              Vol:{' '}
                              <span className="font-bold text-slate-200">
                                {row.mine.volume} {row.mine.unit}
                              </span>
                            </p>
                          </div>
                        ) : (
                          <p className="mt-1.5 text-[11px] text-slate-500">
                            Not logged
                          </p>
                        )}
                      </div>

                      {/* Friend */}
                      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">
                        <div className="flex items-center justify-between gap-1">
                          <p className="truncate text-[10px] font-bold uppercase tracking-wider text-sky-400">
                            {friendName}
                          </p>
                          {row.friend &&
                          row.friend !== HIDDEN_LABEL &&
                          typeof row.friend.setsCount === 'number' ? (
                            <span className="shrink-0 text-[10px] font-semibold text-slate-400">
                              {row.friend.setsCount} sets
                            </span>
                          ) : null}
                        </div>
                        {row.friend === HIDDEN_LABEL ? (
                          <div className="mt-1.5">
                            <HiddenBadge compact />
                          </div>
                        ) : !row.friend ? (
                          <p className="mt-1.5 text-[11px] text-slate-500">
                            Not logged
                          </p>
                        ) : sessionComparison.prsHidden ? (
                          <div className="mt-1.5">
                            <HiddenBadge compact />
                          </div>
                        ) : (
                          <div className="mt-1.5 space-y-1">
                            <div className="flex flex-wrap gap-1">
                              {row.friend.sets.map((s) => (
                                <span
                                  key={s.setNumber}
                                  className="rounded-md border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-[10px] font-bold text-slate-200"
                                >
                                  {s.weight > 0
                                    ? `${s.weight}×${s.reps}`
                                    : `${s.reps}r`}
                                </span>
                              ))}
                            </div>
                            <p className="text-[11px] text-slate-400">
                              Vol:{' '}
                              <span className="font-bold text-slate-200">
                                {row.friend.volume} {row.friend.unit}
                              </span>
                            </p>
                            {row.friend.unit !== sessionComparison.unit &&
                              typeof row.friend.volumeInMyUnit === 'number' && (
                                <p className="text-[10px] text-slate-500">
                                  ≈ {row.friend.volumeInMyUnit}{' '}
                                  {sessionComparison.unit}
                                </p>
                              )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Shared Exercises */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-black uppercase tracking-wider text-slate-400">
            Shared Exercises
          </h2>
          {Array.isArray(metrics.sharedExercises) && (
            <span className="text-[11px] font-semibold text-slate-500">
              {metrics.sharedExercises.length} matched
            </span>
          )}
        </div>

        {metrics.sharedExercises === HIDDEN_LABEL ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 text-center">
            <HiddenBadge />
            <p className="mt-2 text-xs text-slate-400">
              {friendName} has chosen to keep exercise PRs or workouts private.
            </p>
          </div>
        ) : metrics.sharedExercises.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 text-center">
            <p className="text-sm font-bold text-slate-300">
              No shared exercises yet
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Log matching exercises to compare Peak Weight and Est. 1RM side by
              side.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {metrics.sharedExercises.map((row) => (
              <div
                key={row.exerciseKey}
                className="rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="truncate text-sm font-extrabold text-slate-100">
                    {row.exerciseName}
                  </h3>
                  <span
                    className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                      row.leader === 'mine'
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : row.leader === 'friend'
                          ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                          : 'border-slate-700 bg-slate-800 text-slate-300'
                    }`}
                  >
                    {row.leader === 'mine'
                      ? '🏆 You lead'
                      : row.leader === 'friend'
                        ? `🏆 ${friendName} leads`
                        : '🤝 Tie'}
                  </span>
                </div>

                <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                      You
                    </p>
                    <p className="mt-1 text-xs font-bold text-slate-200">
                      Peak:{' '}
                      <span className="font-black text-slate-50">
                        {row.mine.peakWeight > 0
                          ? `${row.mine.peakWeight} ${row.mine.unit} × ${row.mine.repsAtPeak}`
                          : `${row.mine.repsAtPeak} reps`}
                      </span>
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      Est. 1RM:{' '}
                      <span className="font-bold text-slate-200">
                        {row.mine.estimated1RM > 0
                          ? `${row.mine.estimated1RM} ${row.mine.unit}`
                          : '—'}
                      </span>
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">
                    <p className="truncate text-[10px] font-bold uppercase tracking-wider text-sky-400">
                      {friendName}
                    </p>
                    <p className="mt-1 text-xs font-bold text-slate-200">
                      Peak:{' '}
                      <span className="font-black text-slate-50">
                        {row.friend.peakWeight > 0
                          ? `${row.friend.peakWeight} ${row.friend.unit} × ${row.friend.repsAtPeak}`
                          : `${row.friend.repsAtPeak} reps`}
                      </span>
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      Est. 1RM:{' '}
                      <span className="font-bold text-slate-200">
                        {row.friend.estimated1RM > 0
                          ? `${row.friend.estimated1RM} ${row.friend.unit}`
                          : '—'}
                      </span>
                    </p>
                    {row.friend.unit !== row.mine.unit &&
                      row.friend.estimated1RMInMyUnit > 0 && (
                        <p className="mt-0.5 text-[10px] text-slate-500">
                          ≈ {row.friend.estimated1RMInMyUnit} {row.mine.unit}{' '}
                          1RM
                        </p>
                      )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Footer Quick Links */}
      <div className="flex items-center justify-between gap-2 pt-2">
        <Link
          to="/social"
          className="flex-1 rounded-xl border border-slate-700 bg-slate-800/80 py-2.5 text-center text-xs font-bold text-slate-200 hover:bg-slate-700"
        >
          ← Back to Social
        </Link>
        <Link
          to={`/profile/${friendUid}`}
          className="flex-1 rounded-xl border border-emerald-500/40 bg-emerald-500/15 py-2.5 text-center text-xs font-bold text-emerald-300 hover:bg-emerald-500/25"
        >
          View {friendName}’s Profile
        </Link>
      </div>

      <CustomSplitBuilderModal
        open={customizeModalOpen}
        initialSplit={importedDaysForModal || state?.userProfile?.customSplit}
        onClose={() => setCustomizeModalOpen(false)}
        onSave={(customDays) => saveCustomSplit(customDays)}
      />
    </div>
  );
}
