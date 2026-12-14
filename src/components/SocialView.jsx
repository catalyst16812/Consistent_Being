import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAppState } from '../context/AppStateContext.jsx';
import { formatAuthError, signInWithGoogle } from '../services/authService.js';
import {
  acceptFriendRequest,
  buildFriendInviteLink,
  declineFriendRequest,
  findUserByHandleOrCode,
  listFriendRequests,
  listFriends,
  listPublicUsers,
  removeFriend,
  sendFriendRequest,
} from '../services/socialService.js';

function SearchIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m21 21-4.35-4.35" />
    </svg>
  );
}

function Avatar({ photoURL, name, accent = 'emerald' }) {
  const initial = (name || 'L').trim()[0]?.toUpperCase() || 'L';
  const ringClass =
    accent === 'sky'
      ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
      : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';

  if (photoURL) {
    return (
      <img
        src={photoURL}
        alt={name || 'User'}
        className="h-10 w-10 shrink-0 rounded-full border border-slate-700 object-cover"
      />
    );
  }
  return (
    <span
      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border text-sm font-black ${ringClass}`}
    >
      {initial}
    </span>
  );
}

export default function SocialView({
  groupsSlot = null,
  challengesSlot = null,
  initialTab = 'friends',
}) {
  const {
    state,
    authUser,
    authReady,
    isOnline,
    isFirebaseConfigured,
  } = useAppState();
  const [searchParams, setSearchParams] = useSearchParams();

  const addParam = searchParams.get('add') || '';
  const groupParam = searchParams.get('group') || '';

  const [activeTab, setActiveTab] = useState(() => {
    if (groupParam) return 'groups';
    if (addParam) return 'friends';
    return initialTab === 'groups' || initialTab === 'challenges'
      ? initialTab
      : 'friends';
  });

  const [searchQuery, setSearchQuery] = useState(addParam);
  const [searching, setSearching] = useState(false);
  const [searchResult, setSearchResult] = useState(null);
  const [searchFeedback, setSearchFeedback] = useState(null);

  const [friends, setFriends] = useState([]);
  const [allUsers, setAllUsers] = useState([]);
  const [userFilter, setUserFilter] = useState('');
  const [requests, setRequests] = useState({ incoming: [], outgoing: [] });
  const [loadingSocial, setLoadingSocial] = useState(false);
  const [actionBusyId, setActionBusyId] = useState(null);
  const [confirmRemoveUid, setConfirmRemoveUid] = useState(null);
  const [socialFeedback, setSocialFeedback] = useState(null);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState(null);

  const autoSearchedRef = useRef('');

  useEffect(() => {
    if (groupParam) {
      setActiveTab('groups');
    } else if (addParam) {
      setActiveTab('friends');
      setSearchQuery(addParam);
    }
  }, [addParam, groupParam]);

  const clearGroupParam = useCallback(() => {
    if (!searchParams.has('group')) return;
    const next = new URLSearchParams(searchParams);
    next.delete('group');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const loadSocialData = useCallback(async () => {
    if (!isFirebaseConfigured || !authUser?.uid || !isOnline) return;
    setLoadingSocial(true);
    try {
      const [friendsList, reqs, publicUsers] = await Promise.all([
        listFriends(authUser.uid),
        listFriendRequests(authUser.uid),
        listPublicUsers(authUser.uid),
      ]);
      setFriends(friendsList);
      setRequests(reqs);
      setAllUsers(publicUsers);
    } finally {
      setLoadingSocial(false);
    }
  }, [isFirebaseConfigured, authUser?.uid, isOnline]);

  useEffect(() => {
    loadSocialData();
  }, [loadSocialData]);

  const runSearch = useCallback(
    async (rawInput) => {
      const q = String(rawInput || '').trim();
      if (!q) {
        setSearchResult(null);
        setSearchFeedback({
          tone: 'err',
          text: 'Enter a @handle or CB-XXXX friend code.',
        });
        return;
      }
      if (!isFirebaseConfigured) {
        setSearchFeedback({
          tone: 'err',
          text: 'Firebase is not configured for cloud search.',
        });
        return;
      }
      if (!isOnline) {
        setSearchFeedback({
          tone: 'err',
          text: 'Connect to the internet to search for friends.',
        });
        return;
      }
      setSearching(true);
      setSearchFeedback(null);
      setSearchResult(null);
      try {
        const found = await findUserByHandleOrCode(q);
        if (!found) {
          setSearchFeedback({
            tone: 'err',
            text: `No lifter found matching "${q}".`,
          });
        } else {
          setSearchResult(found);
        }
      } finally {
        setSearching(false);
      }
    },
    [isFirebaseConfigured, isOnline]
  );

  // Auto-trigger search when opened via `#/social?add=...`
  useEffect(() => {
    if (
      addParam &&
      isFirebaseConfigured &&
      authReady &&
      authUser?.uid &&
      isOnline &&
      autoSearchedRef.current !== addParam
    ) {
      autoSearchedRef.current = addParam;
      runSearch(addParam);
    }
  }, [addParam, isFirebaseConfigured, authReady, authUser?.uid, isOnline, runSearch]);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    runSearch(searchQuery);
  };

  const myInviteToken =
    state.userProfile?.friendCode ||
    state.userProfile?.handle ||
    authUser?.uid ||
    '';

  const inviteLink = useMemo(
    () => buildFriendInviteLink(myInviteToken),
    [myInviteToken]
  );

  const handleCopyInvite = async () => {
    if (!inviteLink) return;
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(inviteLink);
        setCopiedInvite(true);
        setTimeout(() => setCopiedInvite(false), 2200);
      }
    } catch {
      setSocialFeedback({
        tone: 'err',
        text: 'Could not copy automatically — select and copy your invite link manually.',
      });
    }
  };

  const handleSendRequest = async (targetUid) => {
    if (!authUser?.uid) return;
    setActionBusyId(targetUid);
    setSocialFeedback(null);
    try {
      const res = await sendFriendRequest(authUser.uid, targetUid, {
        displayName: authUser.displayName || 'Consistent Lifter',
        handle: state.userProfile?.handle || '',
        photoURL: authUser.photoURL || '',
        friendCode: state.userProfile?.friendCode || '',
      });
      if (res.ok) {
        setSocialFeedback({ tone: 'ok', text: 'Friend request sent!' });
        await loadSocialData();
      } else {
        setSocialFeedback({
          tone: 'err',
          text: res.reason || 'Could not send request.',
        });
      }
    } finally {
      setActionBusyId(null);
    }
  };

  const handleAcceptRequest = async (req) => {
    if (!authUser?.uid) return;
    setActionBusyId(req.id);
    setSocialFeedback(null);
    try {
      const res = await acceptFriendRequest(req.id, authUser.uid, req.fromUid);
      if (res.ok) {
        setSocialFeedback({
          tone: 'ok',
          text: `You and ${req.fromDisplayName || 'your new friend'} are now connected!`,
        });
        await loadSocialData();
      } else {
        setSocialFeedback({
          tone: 'err',
          text: res.reason || 'Could not accept request.',
        });
      }
    } finally {
      setActionBusyId(null);
    }
  };

  const handleDeclineRequest = async (req) => {
    setActionBusyId(req.id);
    setSocialFeedback(null);
    try {
      const res = await declineFriendRequest(req.id);
      if (res.ok) {
        setSocialFeedback({ tone: 'ok', text: 'Friend request declined.' });
        await loadSocialData();
      } else {
        setSocialFeedback({
          tone: 'err',
          text: res.reason || 'Could not decline request.',
        });
      }
    } finally {
      setActionBusyId(null);
    }
  };

  const handleRemoveFriend = async (friendUid) => {
    if (!authUser?.uid) return;
    setActionBusyId(friendUid);
    setSocialFeedback(null);
    try {
      const res = await removeFriend(authUser.uid, friendUid);
      if (res.ok) {
        setConfirmRemoveUid(null);
        setSocialFeedback({ tone: 'ok', text: 'Friend removed.' });
        await loadSocialData();
      } else {
        setSocialFeedback({
          tone: 'err',
          text: res.reason || 'Could not remove friend.',
        });
      }
    } finally {
      setActionBusyId(null);
    }
  };

  const handleGoogleSignIn = async () => {
    if (!isOnline) {
      setAuthError('Connect to the internet to sign in with Google.');
      return;
    }
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(formatAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const friendUids = useMemo(
    () => new Set(friends.map((f) => f.uid)),
    [friends]
  );
  const incomingByFromUid = useMemo(() => {
    const map = new Map();
    for (const r of requests.incoming) {
      if (r.fromUid) map.set(r.fromUid, r);
    }
    return map;
  }, [requests.incoming]);
  const outgoingToUids = useMemo(
    () => new Set(requests.outgoing.map((r) => r.toUid)),
    [requests.outgoing]
  );

  const renderSlot = (slot, extraProps = {}) => {
    if (typeof slot === 'function') {
      return slot({
        authUser,
        userProfile: state.userProfile,
        appState: state,
        ...extraProps,
      });
    }
    return slot;
  };

  return (
    <div className="space-y-4 px-4 pt-5 pb-8">
      <header className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-black text-slate-50">Social</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Friends, accountability groups &amp; challenges
          </p>
        </div>
        {authUser && isOnline && isFirebaseConfigured && (
          <button
            type="button"
            onClick={loadSocialData}
            disabled={loadingSocial}
            className="rounded-xl border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-[11px] font-bold text-slate-300 hover:bg-slate-700 disabled:opacity-50"
          >
            {loadingSocial ? 'Refreshing…' : '↻ Refresh'}
          </button>
        )}
      </header>

      {/* Segmented Switcher: Friends | Groups | Challenges */}
      <div
        role="tablist"
        aria-label="Social sections"
        className="flex rounded-2xl border border-slate-800 bg-slate-900/90 p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'friends'}
          onClick={() => setActiveTab('friends')}
          className={`flex-1 rounded-xl py-2 text-xs font-black transition ${
            activeTab === 'friends'
              ? 'bg-emerald-500 text-slate-950 shadow-md'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Friends
          {requests.incoming.length > 0 && (
            <span
              className={`ml-1.5 inline-flex items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-black ${
                activeTab === 'friends'
                  ? 'bg-slate-950/20 text-slate-950'
                  : 'bg-emerald-500/20 text-emerald-300'
              }`}
            >
              {requests.incoming.length}
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'discover'}
          onClick={() => setActiveTab('discover')}
          className={`flex-1 rounded-xl py-2 text-xs font-black transition ${
            activeTab === 'discover'
              ? 'bg-emerald-500 text-slate-950 shadow-md'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Users
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'groups'}
          onClick={() => setActiveTab('groups')}
          className={`flex-1 rounded-xl py-2 text-xs font-black transition ${
            activeTab === 'groups'
              ? 'bg-emerald-500 text-slate-950 shadow-md'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Groups
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'challenges'}
          onClick={() => setActiveTab('challenges')}
          className={`flex-1 rounded-xl py-2 text-xs font-black transition ${
            activeTab === 'challenges'
              ? 'bg-emerald-500 text-slate-950 shadow-md'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Challenges
        </button>
      </div>

      {/* Offline Banner */}
      {!isOnline && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
          <p className="font-bold">● Offline mode</p>
          <p className="mt-0.5 text-[11px] text-amber-300/80">
            Social search, requests, and live friend stats require an internet
            connection. Your workouts continue saving locally.
          </p>
        </div>
      )}

      {/* Unconfigured Firebase / Auth Guards */}
      {!isFirebaseConfigured ? (
        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 text-center">
          <p className="text-sm font-bold text-slate-200">
            Social features need Cloud Sync
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Running in local-only mode because Firebase environment keys are not
            configured. Your training logs and analytics work 100% offline.
          </p>
        </section>
      ) : !authReady ? (
        <div className="space-y-3">
          <div className="h-24 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60" />
          <div className="h-32 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60" />
        </div>
      ) : !authUser ? (
        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 text-center">
          <p className="text-sm font-bold text-slate-100">
            Sign in with Google to connect with friends
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Add training partners by @handle or friend code, compare PRs &amp;
            consistency, and join groups or challenges.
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
          {authError && (
            <p className="mt-2.5 text-xs font-semibold text-rose-300">
              {authError}
            </p>
          )}
        </section>
      ) : (
        <>
          {/* ===================== TAB 1: FRIENDS ===================== */}
          {activeTab === 'friends' && (
            <div className="space-y-4">
              {socialFeedback && (
                <div
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                    socialFeedback.tone === 'ok'
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                      : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                  }`}
                >
                  {socialFeedback.text}
                </div>
              )}

              {/* Share Your Invite Link */}
              <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-slate-100">
                      Your Friend Invite
                    </h2>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {state.userProfile?.handle
                        ? `@${state.userProfile.handle}`
                        : 'Set a @handle on your Profile'}
                      {state.userProfile?.friendCode
                        ? ` · ${state.userProfile.friendCode}`
                        : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyInvite}
                    className="shrink-0 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25 active:scale-95"
                  >
                    {copiedInvite ? '✓ Copied!' : 'Copy Invite Link'}
                  </button>
                </div>
                {!state.userProfile?.handle && (
                  <p className="mt-2 text-[11px] text-slate-400">
                    Tip:{' '}
                    <Link
                      to="/profile"
                      className="font-bold text-emerald-400 hover:underline"
                    >
                      Claim your @handle
                    </Link>{' '}
                    so friends can find you easily.
                  </p>
                )}
              </section>

              {/* Find Friend by @handle or CB-XXXX */}
              <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
                <h2 className="text-sm font-bold text-slate-100">
                  Add a Friend
                </h2>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  Search by <code className="text-emerald-300">@handle</code> or
                  friend code (e.g.{' '}
                  <code className="text-emerald-300">CB-4F9A</code>)
                </p>

                <form
                  onSubmit={handleSearchSubmit}
                  className="mt-3 flex items-center gap-2"
                >
                  <div className="relative flex-1">
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="@handle or CB-XXXX"
                      aria-label="Search by handle or friend code"
                      className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={searching || !isOnline}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-black text-slate-950 active:scale-95 disabled:opacity-50"
                  >
                    <SearchIcon />
                    <span>{searching ? 'Finding…' : 'Find'}</span>
                  </button>
                </form>

                {searchFeedback && (
                  <p
                    className={`mt-2.5 text-xs font-semibold ${
                      searchFeedback.tone === 'ok'
                        ? 'text-emerald-300'
                        : 'text-rose-300'
                    }`}
                  >
                    {searchFeedback.text}
                  </p>
                )}

                {searchResult && (
                  <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Avatar
                        photoURL={searchResult.photoURL}
                        name={searchResult.displayName}
                        accent="sky"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-black text-slate-100">
                          {searchResult.displayName || 'Consistent Lifter'}
                        </p>
                        <p className="truncate text-[11px] text-slate-400">
                          {searchResult.handle
                            ? `@${searchResult.handle}`
                            : ''}
                          {searchResult.friendCode
                            ? `${searchResult.handle ? ' · ' : ''}${searchResult.friendCode}`
                            : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <Link
                        to={`/profile/${searchResult.uid}`}
                        className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-bold text-slate-200 hover:bg-slate-700"
                      >
                        Profile
                      </Link>
                      {searchResult.uid === authUser.uid ? (
                        <span className="rounded-lg border border-slate-700 bg-slate-800/60 px-2.5 py-1.5 text-[11px] font-bold text-slate-400">
                          You
                        </span>
                      ) : friendUids.has(searchResult.uid) ? (
                        <Link
                          to={`/compare/${searchResult.uid}`}
                          className="rounded-lg bg-emerald-500 px-2.5 py-1.5 text-[11px] font-black text-slate-950"
                        >
                          Compare
                        </Link>
                      ) : incomingByFromUid.has(searchResult.uid) ? (
                        <button
                          type="button"
                          disabled={
                            actionBusyId ===
                            incomingByFromUid.get(searchResult.uid).id
                          }
                          onClick={() =>
                            handleAcceptRequest(
                              incomingByFromUid.get(searchResult.uid)
                            )
                          }
                          className="rounded-lg bg-emerald-500 px-2.5 py-1.5 text-[11px] font-black text-slate-950 disabled:opacity-50"
                        >
                          Accept
                        </button>
                      ) : outgoingToUids.has(searchResult.uid) ? (
                        <span className="rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1.5 text-[11px] font-bold text-sky-300">
                          Sent
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={
                            actionBusyId === searchResult.uid || !isOnline
                          }
                          onClick={() => handleSendRequest(searchResult.uid)}
                          className="rounded-lg bg-emerald-500 px-2.5 py-1.5 text-[11px] font-black text-slate-950 active:scale-95 disabled:opacity-50"
                        >
                          {actionBusyId === searchResult.uid
                            ? 'Sending…'
                            : 'Add'}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </section>

              {/* Incoming Requests */}
              {requests.incoming.length > 0 && (
                <section className="rounded-2xl border border-emerald-500/30 bg-slate-900/70 p-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold text-slate-100">
                      Incoming Requests
                    </h2>
                    <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-black text-emerald-300">
                      {requests.incoming.length}
                    </span>
                  </div>
                  <div className="mt-3 space-y-2.5">
                    {requests.incoming.map((req) => (
                      <div
                        key={req.id}
                        className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3"
                      >
                        <Link
                          to={`/profile/${req.fromUid}`}
                          className="flex min-w-0 flex-1 items-center gap-2.5"
                        >
                          <Avatar
                            photoURL={req.fromPhotoURL}
                            name={req.fromDisplayName}
                            accent="sky"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-black text-slate-100">
                              {req.fromDisplayName || 'Consistent Lifter'}
                            </p>
                            <p className="truncate text-[11px] text-slate-400">
                              {req.fromHandle
                                ? `@${req.fromHandle}`
                                : req.fromFriendCode || 'Wants to connect'}
                            </p>
                          </div>
                        </Link>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            disabled={actionBusyId === req.id || !isOnline}
                            onClick={() => handleAcceptRequest(req)}
                            className="rounded-lg bg-emerald-500 px-2.5 py-1.5 text-[11px] font-black text-slate-950 active:scale-95 disabled:opacity-50"
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            disabled={actionBusyId === req.id || !isOnline}
                            onClick={() => handleDeclineRequest(req)}
                            className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-bold text-slate-300 hover:bg-slate-700 disabled:opacity-50"
                          >
                            Decline
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Outgoing Requests */}
              {requests.outgoing.length > 0 && (
                <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
                  <h2 className="text-sm font-bold text-slate-100">
                    Sent Requests ({requests.outgoing.length})
                  </h2>
                  <div className="mt-2.5 space-y-2">
                    {requests.outgoing.map((req) => (
                      <div
                        key={req.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Avatar
                            photoURL={req.toPhotoURL}
                            name={req.toDisplayName || req.toUid}
                            accent="sky"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-bold text-slate-200">
                              {req.toDisplayName || req.toUid}
                            </p>
                            <p className="truncate text-[11px] text-slate-500">
                              {req.toHandle
                                ? `@${req.toHandle}`
                                : req.toFriendCode || 'Awaiting response'}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 text-[10px] font-bold text-sky-300">
                          Pending
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Friends List */}
              <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-100">
                    Your Friends ({friends.length})
                  </h2>
                </div>

                {loadingSocial && friends.length === 0 ? (
                  <div className="mt-3 space-y-2">
                    <div className="h-16 animate-pulse rounded-xl border border-slate-800 bg-slate-950/50" />
                    <div className="h-16 animate-pulse rounded-xl border border-slate-800 bg-slate-950/50" />
                  </div>
                ) : friends.length === 0 ? (
                  <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/50 p-5 text-center">
                    <p className="text-xs font-bold text-slate-300">
                      No friends added yet
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Search by @handle or CB-XXXX above, or share your invite
                      link to start comparing progress.
                    </p>
                  </div>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {friends.map((friend) => (
                      <div
                        key={friend.uid}
                        className="rounded-xl border border-slate-800 bg-slate-950/60 p-3"
                      >
                        <div className="flex items-center justify-between gap-2.5">
                          <Link
                            to={`/profile/${friend.uid}`}
                            className="flex min-w-0 flex-1 items-center gap-2.5"
                          >
                            <Avatar
                              photoURL={friend.photoURL}
                              name={friend.displayName}
                              accent="sky"
                            />
                            <div className="min-w-0">
                              <p className="truncate text-xs font-black text-slate-100">
                                {friend.displayName || 'Consistent Lifter'}
                              </p>
                              <p className="truncate text-[11px] text-slate-400">
                                {friend.handle
                                  ? `@${friend.handle}`
                                  : `Lvl ${friend.currentLevel || 1}`}
                                {friend.rankTier ? ` · ${friend.rankTier}` : ''}
                              </p>
                            </div>
                          </Link>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <Link
                              to={`/profile/${friend.uid}`}
                              className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-bold text-slate-200 hover:bg-slate-700"
                            >
                              Profile
                            </Link>
                            <Link
                              to={`/compare/${friend.uid}`}
                              className="rounded-lg bg-emerald-500 px-2.5 py-1.5 text-[11px] font-black text-slate-950"
                            >
                              Compare
                            </Link>
                          </div>
                        </div>

                        <div className="mt-2.5 flex items-center justify-end border-t border-slate-800/80 pt-2">
                          {confirmRemoveUid === friend.uid ? (
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] text-slate-400">
                                Remove friend?
                              </span>
                              <button
                                type="button"
                                disabled={actionBusyId === friend.uid || !isOnline}
                                onClick={() => handleRemoveFriend(friend.uid)}
                                className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-2 py-1 text-[10px] font-bold text-rose-300 hover:bg-rose-500/25 disabled:opacity-50"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveUid(null)}
                                className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[10px] font-bold text-slate-300"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveUid(friend.uid)}
                              className="text-[11px] font-semibold text-slate-500 hover:text-rose-300"
                            >
                              Remove friend
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* ===================== TAB: DISCOVER ALL USERS ===================== */}
          {activeTab === 'discover' && (
            <section className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-300">
                    Registered Users
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    Add friends to unlock full profiles, workouts, and comparisons.
                  </p>
                </div>
                <span className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-slate-300">
                  {allUsers.length}
                </span>
              </div>

              <input
                type="text"
                value={userFilter}
                onChange={(e) => setUserFilter(e.target.value)}
                placeholder="Filter by name or @handle…"
                className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />

              {loadingSocial && allUsers.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-400">Loading users…</p>
              ) : (
                <div className="space-y-2">
                  {allUsers
                    .filter((u) => {
                      const q = userFilter.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        String(u.displayName || '').toLowerCase().includes(q) ||
                        String(u.handle || '').toLowerCase().includes(q)
                      );
                    })
                    .map((u) => {
                      const isFriendAlready = friendUids.has(u.uid);
                      const outgoing = outgoingToUids.has(u.uid);
                      const incomingReq = incomingByFromUid.get(u.uid);
                      return (
                        <div
                          key={u.uid}
                          className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5"
                        >
                          <Link
                            to={`/profile/${u.uid}`}
                            className="flex min-w-0 flex-1 items-center gap-2.5"
                          >
                            <Avatar
                              photoURL={u.photoURL}
                              name={u.displayName}
                              accent="sky"
                            />
                            <div className="min-w-0">
                              <p className="truncate text-xs font-extrabold text-slate-100">
                                {u.displayName}
                              </p>
                              <p className="truncate text-[10px] text-slate-400">
                                {u.handle ? `@${u.handle} · ` : ''}
                                {u.rankTier} · Lvl {u.currentLevel}
                              </p>
                            </div>
                          </Link>

                          {isFriendAlready ? (
                            <span className="shrink-0 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[10px] font-bold text-emerald-300">
                              Friends ✓
                            </span>
                          ) : incomingReq ? (
                            <button
                              type="button"
                              disabled={actionBusyId === incomingReq.id || !isOnline}
                              onClick={() => handleAcceptRequest(incomingReq)}
                              className="shrink-0 rounded-xl bg-emerald-500 px-3 py-1.5 text-[11px] font-black text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                            >
                              Accept
                            </button>
                          ) : outgoing ? (
                            <span className="shrink-0 rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-1 text-[10px] font-bold text-slate-400">
                              Pending
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={actionBusyId === u.uid || !isOnline}
                              onClick={() => handleSendRequest(u.uid)}
                              className="shrink-0 rounded-xl bg-emerald-500 px-3 py-1.5 text-[11px] font-black text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                            >
                              {actionBusyId === u.uid ? 'Sending…' : 'Add Friend'}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  {allUsers.length === 0 && !loadingSocial && (
                    <p className="py-4 text-center text-xs text-slate-500">
                      No other registered users found yet.
                    </p>
                  )}
                </div>
              )}
            </section>
          )}

          {/* ===================== TAB 2: GROUPS ===================== */}
          {activeTab === 'groups' && (
            <div>
              {groupsSlot ? (
                renderSlot(groupsSlot, {
                  groupInviteCode: groupParam,
                  clearGroupParam,
                })
              ) : (
                <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-center">
                  <p className="text-sm font-bold text-slate-200">
                    Groups &amp; Leaderboards
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    {groupParam
                      ? `Invite code "${groupParam}" detected. Private friend groups, activity feeds, and weekly/monthly leaderboards are ready to be connected here.`
                      : 'Create or join private friend groups with weekly and monthly consistency leaderboards.'}
                  </p>
                </section>
              )}
            </div>
          )}

          {/* ===================== TAB 3: CHALLENGES ===================== */}
          {activeTab === 'challenges' && (
            <div>
              {challengesSlot ? (
                renderSlot(challengesSlot)
              ) : (
                <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-center">
                  <p className="text-sm font-bold text-slate-200">
                    1v1 &amp; Group Challenges
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    Time-boxed consistency, workout count, XP sprint, and
                    exercise PR challenges will appear here once connected.
                  </p>
                </section>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
