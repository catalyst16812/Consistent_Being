import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAppState } from '../context/AppStateContext.jsx';
import {
  acceptFriendRequest,
  declineFriendRequest,
  listFriendRequests,
} from '../services/socialService.js';
import { listUserChallenges } from '../services/challengeService.js';
import { todayISO } from '../utils/dates.js';

const XP_NOTIFS_KEY = 'cb_xp_notifications';
const DISMISSED_CHALLENGES_KEY = 'cb_dismissed_challenge_notifs';
const LAST_SEEN_KEY = 'cb_notif_last_seen';

function loadDismissedChallenges() {
  try {
    const raw = localStorage.getItem(DISMISSED_CHALLENGES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveDismissedChallenges(ids) {
  try {
    localStorage.setItem(DISMISSED_CHALLENGES_KEY, JSON.stringify(ids.slice(-50)));
  } catch {
    // ignore
  }
}

function loadXpNotifs() {
  try {
    const raw = localStorage.getItem(XP_NOTIFS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveXpNotifs(items) {
  try {
    localStorage.setItem(XP_NOTIFS_KEY, JSON.stringify(items.slice(0, 20)));
  } catch {
    // ignore storage quota errors
  }
}

function getLastSeen() {
  try {
    return Number(localStorage.getItem(LAST_SEEN_KEY)) || 0;
  } catch {
    return 0;
  }
}

function setLastSeen(ts) {
  try {
    localStorage.setItem(LAST_SEEN_KEY, String(ts));
  } catch {
    // ignore
  }
}

function formatTimeAgo(ts) {
  if (!ts) return '';
  const sec = Math.max(0, Math.floor((Date.now() - Number(ts)) / 1000));
  if (sec < 60) return 'just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

export default function NotificationPanel() {
  const { authUser, isOnline, isFirebaseConfigured, lastXpEvent } = useAppState();
  const [open, setOpen] = useState(false);
  const [xpNotifs, setXpNotifs] = useState(() => loadXpNotifs());
  const [dismissedChallengeIds, setDismissedChallengeIds] = useState(() => loadDismissedChallenges());
  const [lastSeenAt, setLastSeenAt] = useState(() => getLastSeen());
  const [incomingRequests, setIncomingRequests] = useState([]);
  const [invitedChallenges, setInvitedChallenges] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busyReqId, setBusyReqId] = useState(null);

  // Record every XP/PR/level-up popup so users can re-read it anytime
  useEffect(() => {
    if (!lastXpEvent || !lastXpEvent.id) return;
    setXpNotifs((prev) => {
      if (prev.some((item) => item.id === lastXpEvent.id)) return prev;
      const next = [
        {
          id: lastXpEvent.id,
          ts: lastXpEvent.ts || Date.now(),
          total: lastXpEvent.total,
          lines: Array.isArray(lastXpEvent.lines) ? lastXpEvent.lines : [],
        },
        ...prev,
      ].slice(0, 20);
      saveXpNotifs(next);
      return next;
    });
  }, [lastXpEvent]);

  const refreshSocial = useCallback(async () => {
    if (!authUser?.uid || !isFirebaseConfigured || !isOnline) {
      setIncomingRequests([]);
      setInvitedChallenges([]);
      return;
    }
    setLoading(true);
    try {
      const [reqs, challenges] = await Promise.all([
        listFriendRequests(authUser.uid).catch(() => ({ incoming: [] })),
        listUserChallenges(authUser.uid).catch(() => []),
      ]);
      setIncomingRequests(Array.isArray(reqs?.incoming) ? reqs.incoming : []);
      const today = todayISO();
      const added = (Array.isArray(challenges) ? challenges : []).filter(
        (c) =>
          c.creatorUid !== authUser.uid &&
          Array.isArray(c.participantUids) &&
          c.participantUids.includes(authUser.uid) &&
          (!c.endDate || c.endDate >= today)
      );
      setInvitedChallenges(added.slice(0, 5));
    } finally {
      setLoading(false);
    }
  }, [authUser?.uid, isFirebaseConfigured, isOnline]);

  useEffect(() => {
    refreshSocial();
  }, [refreshSocial]);

  const visibleChallenges = useMemo(
    () => invitedChallenges.filter((c) => !dismissedChallengeIds.includes(c.id)),
    [invitedChallenges, dismissedChallengeIds]
  );

  const unreadCount = useMemo(() => {
    const unreadXp = xpNotifs.filter((n) => (n.ts || 0) > lastSeenAt).length;
    const unreadCh = visibleChallenges.filter((c) => (c.createdAt || 0) > lastSeenAt).length;
    return unreadXp + incomingRequests.length + unreadCh;
  }, [xpNotifs, visibleChallenges, incomingRequests.length, lastSeenAt]);

  const handleToggle = () => {
    const nextOpen = !open;
    setOpen(nextOpen);
    if (nextOpen) {
      const now = Date.now();
      setLastSeenAt(now);
      setLastSeen(now);
      refreshSocial();
    }
  };

  const handleAccept = async (reqId) => {
    if (!authUser?.uid || busyReqId) return;
    setBusyReqId(reqId);
    try {
      await acceptFriendRequest(reqId, authUser.uid);
      await refreshSocial();
    } finally {
      setBusyReqId(null);
    }
  };

  const handleDecline = async (reqId) => {
    if (!authUser?.uid || busyReqId) return;
    setBusyReqId(reqId);
    try {
      await declineFriendRequest(reqId, authUser.uid);
      await refreshSocial();
    } finally {
      setBusyReqId(null);
    }
  };

  const handleClearXp = () => {
    setXpNotifs([]);
    saveXpNotifs([]);
  };

  const handleDismissXp = (id) => {
    setXpNotifs((prev) => {
      const next = prev.filter((item) => item.id !== id);
      saveXpNotifs(next);
      return next;
    });
  };

  const handleDismissChallenge = (challengeId) => {
    setDismissedChallengeIds((prev) => {
      if (prev.includes(challengeId)) return prev;
      const next = [...prev, challengeId];
      saveDismissedChallenges(next);
      return next;
    });
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={handleToggle}
        aria-label="Notifications"
        title="Notifications"
        className="relative flex h-8 w-8 items-center justify-center rounded-full border border-slate-800 bg-slate-900/80 text-sm transition hover:border-slate-700 active:bg-slate-800"
      >
        <span aria-hidden="true">🔔</span>
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-emerald-500 px-1 text-[9px] font-black text-slate-950">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/40"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />
          <div
            className="cb-view-enter fixed inset-x-0 z-50 mx-auto w-[calc(100%-1.5rem)] max-w-md rounded-2xl border border-slate-700 bg-slate-900/95 p-4 shadow-2xl backdrop-blur"
            style={{ top: 'calc(env(safe-area-inset-top, 0px) + 3.5rem)' }}
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <h2 className="text-xs font-black uppercase tracking-wider text-slate-200">
                Activity &amp; Notifications
              </h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg px-2 py-0.5 text-xs font-bold text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              >
                Close
              </button>
            </div>

            <div className="mt-3 max-h-[65vh] space-y-3 overflow-y-auto pr-1">
              {loading && (
                <p className="text-[11px] text-slate-400">Checking updates…</p>
              )}

              {/* Incoming Friend Requests */}
              {incomingRequests.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                    Friend Requests ({incomingRequests.length})
                  </p>
                  {incomingRequests.map((req) => (
                    <div
                      key={req.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-slate-100">
                          {req.fromProfile?.displayName || req.fromDisplayName || 'Lifter'}
                        </p>
                        {req.fromProfile?.handle && (
                          <p className="text-[10px] text-slate-400">@{req.fromProfile.handle}</p>
                        )}
                      </div>
                      <div className="flex shrink-0 gap-1.5">
                        <button
                          type="button"
                          disabled={busyReqId === req.id}
                          onClick={() => handleAccept(req.id)}
                          className="rounded-lg bg-emerald-500 px-2.5 py-1 text-[10px] font-black text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          disabled={busyReqId === req.id}
                          onClick={() => handleDecline(req.id)}
                          className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[10px] font-bold text-slate-300 hover:bg-slate-700 disabled:opacity-50"
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Challenges Added To */}
              {visibleChallenges.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-sky-400">
                    Active Challenges Added To
                  </p>
                  {visibleChallenges.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-start justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 hover:border-sky-500/40"
                    >
                      <Link
                        to="/social"
                        onClick={() => setOpen(false)}
                        className="min-w-0 flex-1"
                      >
                        <p className="truncate text-xs font-bold text-slate-100">
                          🏆 {c.title || 'Challenge'}
                        </p>
                        <p className="text-[10px] text-slate-400">
                          {c.scope === '1v1' ? '1v1 Duel' : 'Group Challenge'} · Ends {c.endDate}
                        </p>
                      </Link>
                      <button
                        type="button"
                        onClick={() => handleDismissChallenge(c.id)}
                        aria-label="Dismiss notification"
                        title="Dismiss"
                        className="shrink-0 rounded-md px-1.5 py-0.5 text-xs font-bold text-slate-500 hover:bg-slate-800 hover:text-slate-200"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Recent Workout / XP Popups */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Workout &amp; XP Popups
                  </p>
                  {xpNotifs.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearXp}
                      className="text-[10px] font-semibold text-slate-500 hover:text-slate-300"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {xpNotifs.length === 0 ? (
                  <p className="rounded-xl border border-slate-800/70 bg-slate-950/50 px-3 py-3 text-center text-[11px] text-slate-500">
                    No recent workout popups yet. Finish a workout to see your XP &amp; PR breakdown here!
                  </p>
                ) : (
                  xpNotifs.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border border-emerald-500/25 bg-slate-950/70 px-3 py-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-black text-emerald-300">
                          +{item.total} XP earned
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] text-slate-500">
                            {formatTimeAgo(item.ts)}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleDismissXp(item.id)}
                            aria-label="Dismiss notification"
                            title="Dismiss"
                            className="rounded-md px-1.5 py-0.5 text-xs font-bold text-slate-500 hover:bg-slate-800 hover:text-slate-200"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                      <ul className="mt-1 space-y-0.5">
                        {(item.lines || []).map((line, i) => (
                          <li
                            key={i}
                            className={
                              line.startsWith('🏆') || line.startsWith('Level up')
                                ? 'text-[11px] font-bold text-amber-300'
                                : 'text-[11px] text-slate-300'
                            }
                          >
                            {line}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
