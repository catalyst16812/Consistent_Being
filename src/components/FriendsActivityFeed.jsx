import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAppState } from '../context/AppStateContext.jsx';
import { isFirebaseConfigured } from '../services/firebase.js';
import {
  fetchFriendActivityFeed,
  toggleMilestoneKudos,
} from '../services/feedService.js';
import {
  buildFriendActivityMilestones,
  FEED_KUDO_EMOJIS,
  loadCachedFeed,
  MAX_DASHBOARD_FEED_ITEMS,
  saveCachedFeed,
  toggleLocalKudos,
} from '../utils/feedUtils.js';
import { HIDDEN_LABEL } from '../utils/privacy.js';
import { getRankAvatarBorder } from '../utils/ranks.js';

const MILESTONE_BADGES = {
  workout: {
    label: 'Workout',
    pillClass: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  },
  pr: {
    label: 'New PR',
    pillClass: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  },
  rank_up: {
    label: 'Rank Up',
    pillClass: 'border-violet-500/40 bg-violet-500/15 text-violet-300',
  },
  note: {
    label: 'Check-In',
    pillClass: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
  },
  nudge: {
    label: 'Nudge',
    pillClass: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  },
  streak: {
    label: 'Streak',
    pillClass: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  },
};

function formatRelativeTime(ts) {
  const numeric = Number(ts);
  if (!Number.isFinite(numeric) || numeric <= 0) return 'recently';
  const diffSec = Math.max(0, Math.floor((Date.now() - numeric) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(numeric).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
  });
}

function FriendFeedAvatar({ displayName = 'L', photoURL = null, rankOrTier = 0 }) {
  const initial = (String(displayName || 'L').trim()[0] || 'L').toUpperCase();
  const border = getRankAvatarBorder(rankOrTier);
  const ringStyle = {
    boxShadow: `0 0 10px ${border.glowColor}33`,
  };

  if (photoURL) {
    return (
      <img
        src={photoURL}
        alt={displayName}
        referrerPolicy="no-referrer"
        title={border.label}
        style={ringStyle}
        className={`h-8 w-8 shrink-0 rounded-full border-2 object-cover ring-1 ${border.borderClass} ${border.ringClass}`}
      />
    );
  }

  return (
    <span
      title={border.label}
      style={ringStyle}
      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 bg-slate-950 text-xs font-black text-slate-100 ring-1 ${border.borderClass} ${border.ringClass}`}
    >
      {initial}
    </span>
  );
}

export default function FriendsActivityFeed({ fullView = false }) {
  const { state, authUser, isOnline } = useAppState();
  const uid = authUser?.uid || null;

  const pageSize = fullView ? 15 : MAX_DASHBOARD_FEED_ITEMS;
  const [fetchLimit, setFetchLimit] = useState(pageSize);
  const [typeFilter, setTypeFilter] = useState('all');
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [isCachedFallback, setIsCachedFallback] = useState(false);
  const [reactError, setReactError] = useState('');
  const [pendingKey, setPendingKey] = useState('');

  useEffect(() => {
    setFetchLimit(fullView ? 15 : MAX_DASHBOARD_FEED_ITEMS);
  }, [fullView]);

  useEffect(() => {
    let cancelled = false;

    if (!isFirebaseConfigured || !uid) {
      setItems([]);
      setLoading(false);
      setIsCachedFallback(false);
      return undefined;
    }

    const cached = loadCachedFeed(uid).slice(0, fetchLimit);
    if (cached.length > 0) {
      setItems(cached);
    }

    if (!isOnline) {
      setLoading(false);
      setIsCachedFallback(cached.length > 0);
      return undefined;
    }

    setLoading(true);
    setIsCachedFallback(false);

    fetchFriendActivityFeed(uid, { limitCount: fetchLimit }).then(
      (res) => {
        if (cancelled) return;
        setLoading(false);
        if (res?.ok) {
          const nextItems = (res.items || []).slice(0, fetchLimit);
          setItems(nextItems);
          setIsCachedFallback(false);
          saveCachedFeed(uid, nextItems);
        } else if (cached.length > 0) {
          setItems(cached);
          setIsCachedFallback(true);
        }
      }
    );

    return () => {
      cancelled = true;
    };
  }, [uid, isOnline, fetchLimit]);

  const handleToggleKudo = async (item, emoji) => {
    if (!uid || !isOnline || !isFirebaseConfigured || !item?.id) return;

    const key = `${item.id}_${emoji}`;
    if (pendingKey === key) return;

    const previousItems = items;
    const optimisticKudos = toggleLocalKudos(item.kudos, uid, emoji);
    const optimisticItems = items.map((entry) =>
      entry.id === item.id ? { ...entry, kudos: optimisticKudos } : entry
    );

    setReactError('');
    setPendingKey(key);
    setItems(optimisticItems);
    saveCachedFeed(uid, optimisticItems);

    try {
      const result = await toggleMilestoneKudos(item, uid, emoji);
      const serverKudos = result?.kudos || optimisticKudos;
      setItems((curr) => {
        const next = curr.map((entry) =>
          entry.id === item.id ? { ...entry, kudos: serverKudos } : entry
        );
        saveCachedFeed(uid, next);
        return next;
      });
    } catch (err) {
      setItems(previousItems);
      saveCachedFeed(uid, previousItems);
      setReactError(err?.message || 'Unable to update reaction right now.');
    } finally {
      setPendingKey('');
    }
  };

  if (!isFirebaseConfigured || !uid) {
    return (
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-200">Friends Activity</h2>
          <Link
            to="/social"
            className="text-xs font-bold text-emerald-300 hover:text-emerald-200"
          >
            See all →
          </Link>
        </div>
        <div className="mt-2.5 flex items-center justify-between gap-3 rounded-xl border border-slate-800/80 bg-slate-950/60 px-3 py-2.5">
          <p className="text-xs text-slate-400">
            Connect with friends to see recent workouts, PRs, and rank-ups here.
          </p>
          <Link
            to="/social"
            className="shrink-0 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/25"
          >
            Connect
          </Link>
        </div>
      </section>
    );
  }

  const showOfflineBanner = !isOnline || isCachedFallback;

  const combinedItems = React.useMemo(() => {
    const ownProfile = state?.userProfile || {};
    const ownWorkouts = Array.isArray(state?.workoutHistory) ? state.workoutHistory : [];
    const ownUid = uid || 'local-user';
    const ownFriendObj = {
      uid: ownUid,
      displayName:
        authUser?.displayName || ownProfile.displayName || 'You',
      handle: ownProfile.handle || '',
      photoURL: authUser?.photoURL || ownProfile.photoURL || null,
      unit: ownProfile.unit || 'kg',
      rankTier: ownProfile.rankTier || null,
      rankTierIndex: ownProfile.rankTierIndex ?? 0,
      rankUpdatedAt: ownProfile.rankUpdatedAt || null,
      privacy: { hideWorkouts: false, hidePRs: false },
    };

    const ownMilestones =
      ownWorkouts.length > 0
        ? buildFriendActivityMilestones({
            friends: [ownFriendObj],
            workoutsByUid: { [ownUid]: ownWorkouts },
            viewerUid: ownUid,
            limitCount: fetchLimit,
          })
        : [];

    const byId = new Map();
    for (const item of [...items, ...ownMilestones]) {
      if (item?.id && !byId.has(item.id)) {
        byId.set(item.id, item);
      }
    }
    return Array.from(byId.values())
      .sort((a, b) => (Number(b?.createdAt) || 0) - (Number(a?.createdAt) || 0))
      .slice(0, fetchLimit);
  }, [items, state?.userProfile, state?.workoutHistory, uid, authUser?.displayName, authUser?.photoURL, fetchLimit]);

  const visibleItems = combinedItems.filter(
    (item) => !fullView || typeFilter === 'all' || item?.milestoneType === typeFilter
  );
  const canLoadMore = fullView && isOnline && items.length >= fetchLimit && fetchLimit < 60;

  return (
    <section
      className={
        fullView
          ? 'space-y-4 px-4 pt-4 pb-8'
          : 'rounded-2xl border border-slate-800 bg-slate-900/70 p-4'
      }
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {fullView && (
            <Link
              to="/"
              className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs font-bold text-slate-300 hover:bg-slate-800"
            >
              ← Back
            </Link>
          )}
          <h2 className={fullView ? 'text-base font-black text-slate-50' : 'text-sm font-bold text-slate-200'}>
            Friends Activity
          </h2>
          {showOfflineBanner && (
            <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-300">
              Offline · Cached
            </span>
          )}
        </div>
        {!fullView ? (
          <Link
            to="/activity"
            className="text-xs font-bold text-emerald-300 hover:text-emerald-200"
          >
            See all →
          </Link>
        ) : (
          <Link
            to="/social"
            className="text-xs font-bold text-emerald-300 hover:text-emerald-200"
          >
            Social Hub →
          </Link>
        )}
      </div>

      {fullView && (
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'all', label: 'All' },
            { id: 'workout', label: 'Workouts' },
            { id: 'pr', label: 'New PRs' },
            { id: 'rank_up', label: 'Rank Ups' },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setTypeFilter(f.id)}
              className={`rounded-xl border px-3 py-1 text-xs font-bold transition ${
                typeFilter === f.id
                  ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
                  : 'border-slate-800 bg-slate-900/80 text-slate-400 hover:text-slate-200'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}

      {reactError && (
        <p className="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] text-rose-300">
          {reactError}
        </p>
      )}

      {!isOnline && visibleItems.length === 0 ? (
        <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">
          <p>Offline — cached friend activity will appear here once synced</p>
          <Link
            to="/social"
            className="mt-1.5 inline-block text-[11px] font-bold text-emerald-300 hover:text-emerald-200"
          >
            Open Social Hub →
          </Link>
        </div>
      ) : loading && visibleItems.length === 0 ? (
        <p className="mt-3 py-3 text-center text-xs text-slate-400">
          Loading friend milestones…
        </p>
      ) : visibleItems.length === 0 ? (
        <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">
          <p>No recent friend milestones yet. Add buddies or join a group!</p>
          <Link
            to="/social"
            className="mt-1.5 inline-block text-[11px] font-bold text-emerald-300 hover:text-emerald-200"
          >
            Find friends →
          </Link>
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          {visibleItems.map((item) => {
            const badge = MILESTONE_BADGES[item.milestoneType] || MILESTONE_BADGES.workout;
            const kudos = item.kudos || {};
            const cleanHandle = item.handle
              ? `@${String(item.handle).replace(/^@/, '')}`
              : null;

            return (
              <article
                key={item.id}
                className="rounded-xl border border-slate-800/90 bg-slate-950/60 px-3 py-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    {item.uid ? (
                      <Link to={`/profile/${item.uid}`} className="shrink-0">
                        <FriendFeedAvatar
                          displayName={item.displayName}
                          photoURL={item.photoURL}
                          rankOrTier={item.rankTierIndex ?? item.rankTier ?? 0}
                        />
                      </Link>
                    ) : (
                      <FriendFeedAvatar
                        displayName={item.displayName}
                        photoURL={item.photoURL}
                        rankOrTier={item.rankTierIndex ?? item.rankTier ?? 0}
                      />
                    )}

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {item.uid ? (
                          <Link
                            to={`/profile/${item.uid}`}
                            className="truncate text-xs font-black text-slate-100 hover:text-emerald-300"
                          >
                            {item.displayName}
                          </Link>
                        ) : (
                          <span className="truncate text-xs font-black text-slate-100">
                            {item.displayName}
                          </span>
                        )}
                        {cleanHandle && (
                          <span className="truncate text-[10px] text-slate-400">
                            {cleanHandle}
                          </span>
                        )}
                      </div>
                      <p className="text-[10px] text-slate-500">
                        {formatRelativeTime(item.createdAt)}
                        {item.date ? ` · ${item.date}` : ''}
                      </p>
                    </div>
                  </div>

                  <span
                    className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold ${badge.pillClass}`}
                  >
                    {badge.label}
                  </span>
                </div>

                <p className="mt-1.5 text-xs text-slate-300">
                  {item.isHidden ? `🔒 ${HIDDEN_LABEL}` : item.summary}
                </p>

                {!item.isHidden && item.prLabel && item.milestoneType !== 'pr' && (
                  <p className="mt-1 inline-block rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                    🏆 {item.prLabel}
                  </p>
                )}

                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {FEED_KUDO_EMOJIS.map((emoji) => {
                    const list = Array.isArray(kudos[emoji]) ? kudos[emoji] : [];
                    const active = Boolean(uid && list.includes(uid));
                    return (
                      <button
                        key={emoji}
                        type="button"
                        disabled={!isOnline}
                        onClick={() => handleToggleKudo(item, emoji)}
                        aria-label={`React with ${emoji}`}
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                          active
                            ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                            : 'border-slate-800 bg-slate-900/80 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <span>{emoji}</span>
                        {list.length > 0 && <span>{list.length}</span>}
                      </button>
                    );
                  })}

                  {!isOnline && (
                    <span className="ml-1 text-[10px] text-slate-500">
                      Reconnect to react
                    </span>
                  )}
                </div>
              </article>
            );
          })}
          {canLoadMore && (
            <button
              type="button"
              disabled={loading}
              onClick={() => setFetchLimit((prev) => prev + 15)}
              className="w-full rounded-xl border border-slate-700 bg-slate-900 py-2.5 text-xs font-bold text-slate-200 hover:bg-slate-800 disabled:opacity-50"
            >
              {loading ? 'Loading more…' : 'Load more activity'}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
