import React from 'react';
import { Link } from 'react-router-dom';
import { useAppState } from '../context/AppStateContext.jsx';
import NotificationPanel from './NotificationPanel.jsx';

function getSyncPill({ isOnline, isFirebaseConfigured, authUser, syncStatus }) {
  if (!isOnline || syncStatus === 'offline') {
    return {
      label: 'Offline',
      classes: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
    };
  }
  if (!isFirebaseConfigured) {
    return {
      label: 'Local',
      classes: 'border-slate-700 bg-slate-900 text-slate-300',
    };
  }
  if (authUser && syncStatus === 'syncing') {
    return {
      label: 'Syncing…',
      classes: 'border-sky-500/40 bg-sky-500/10 text-sky-300',
    };
  }
  if (authUser && syncStatus === 'error') {
    return {
      label: 'Sync err',
      classes: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
    };
  }
  if (authUser) {
    return {
      label: '☁ Synced',
      classes: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
    };
  }
  return {
    label: 'Local',
    classes: 'border-slate-700 bg-slate-900 text-slate-300',
  };
}

export default function AppHeader() {
  const { state, authUser, isOnline, syncStatus, isFirebaseConfigured } = useAppState();
  const userProfile = state?.userProfile || {};

  const avatarUrl = authUser?.photoURL || userProfile?.photoURL || '';
  const displayName = authUser
    ? authUser.displayName ||
      userProfile?.displayName ||
      authUser.email?.split('@')[0] ||
      'Lifter'
    : 'Guest';

  const cleanHandle = String(userProfile?.handle || '')
    .trim()
    .replace(/^@/, '');
  const subLabel = cleanHandle
    ? `@${cleanHandle}`
    : authUser
      ? 'Set @handle'
      : 'Local mode';

  const initial = (displayName.trim()[0] || 'G').toUpperCase();
  const syncPill = getSyncPill({
    isOnline,
    isFirebaseConfigured,
    authUser,
    syncStatus,
  });

  return (
    <header
      className="sticky top-0 z-30 border-b border-slate-800 bg-slate-950/95 px-4 pb-2.5 backdrop-blur"
      style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 0.625rem)' }}
    >
      <div className="mx-auto flex max-w-md items-center justify-between gap-2">
        <Link
          to="/profile"
          aria-label="Open Profile"
          className="flex min-w-0 items-center gap-2.5 rounded-full border border-slate-800 bg-slate-900/80 py-1 pl-1 pr-3 transition hover:border-slate-700 active:bg-slate-800"
        >
          {avatarUrl ? (
            <img
              src={avatarUrl}
              alt={displayName}
              referrerPolicy="no-referrer"
              className="h-7 w-7 shrink-0 rounded-full border border-slate-700 object-cover"
            />
          ) : (
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-emerald-500/40 bg-emerald-500/15 text-xs font-black text-emerald-300">
              {initial}
            </span>
          )}
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-xs font-extrabold text-slate-100">
              {displayName}
            </span>
            <span className="block truncate text-[10px] font-semibold text-slate-400">
              {subLabel}
            </span>
          </span>
        </Link>

        <div className="flex shrink-0 items-center gap-2">
          <Link
            to="/settings"
            className={`rounded-full border px-2.5 py-1 text-[10px] font-bold transition ${syncPill.classes}`}
          >
            {syncPill.label}
          </Link>
          <NotificationPanel />
          <Link
            to="/settings"
            aria-label="Settings"
            title="Settings"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-800 bg-slate-900/80 text-sm transition hover:border-slate-700 active:bg-slate-800"
          >
            ⚙️
          </Link>
        </div>
      </div>
    </header>
  );
}
