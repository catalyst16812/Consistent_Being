import React, { useState } from 'react';
import { useAppState } from '../context/AppStateContext.jsx';
import {
  formatAuthError,
  resetPassword,
  signInWithEmail,
  signInWithGoogle,
  signOutAccount,
  signUpWithEmail,
} from '../services/authService.js';

function StatusBadge({ isOnline, syncStatus }) {
  if (!isOnline || syncStatus === 'offline') {
    return (
      <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-bold text-amber-300">
        ● Offline · Saved locally
      </span>
    );
  }
  if (syncStatus === 'syncing') {
    return (
      <span className="rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-0.5 text-[10px] font-bold text-sky-300">
        ↻ Syncing…
      </span>
    );
  }
  if (syncStatus === 'error') {
    return (
      <span className="rounded-full border border-rose-500/40 bg-rose-500/15 px-2.5 py-0.5 text-[10px] font-bold text-rose-300">
        ⚠ Sync paused
      </span>
    );
  }
  return (
    <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300">
      ✓ Synced
    </span>
  );
}

/**
 * Optional Account & Cloud Sync card in Settings.
 * Never blocks offline app usage even when signed out or offline.
 */
export default function AccountSyncPanel() {
  const {
    authUser,
    authReady,
    isOnline,
    syncStatus,
    syncError,
    lastSyncedAt,
    isFirebaseConfigured,
    syncWithCloud,
  } = useAppState();

  const [mode, setMode] = useState('signin'); // 'signin' | 'signup'
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null); // { tone: 'ok' | 'err', text }

  const handleGoogle = async () => {
    if (!isOnline) {
      setFeedback({
        tone: 'err',
        text: 'Connect to the internet to sign in. Your workouts continue saving locally offline.',
      });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setFeedback({ tone: 'err', text: formatAuthError(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleEmailSubmit = async (e) => {
    e.preventDefault();
    if (!isOnline) {
      setFeedback({
        tone: 'err',
        text: 'Connect to the internet to sign in. Offline tracking works without signing in.',
      });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      if (mode === 'signup') {
        await signUpWithEmail(email, password, displayName);
      } else {
        await signInWithEmail(email, password);
      }
      setPassword('');
    } catch (err) {
      setFeedback({ tone: 'err', text: formatAuthError(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleForgotPassword = async () => {
    if (!email.trim()) {
      setFeedback({ tone: 'err', text: 'Enter your email address first to reset your password.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await resetPassword(email);
      setFeedback({ tone: 'ok', text: 'Password reset email sent. Check your inbox.' });
    } catch (err) {
      setFeedback({ tone: 'err', text: formatAuthError(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    try {
      await signOutAccount();
      setFeedback({ tone: 'ok', text: 'Signed out. Your local data remains stored on this device.' });
    } catch (err) {
      setFeedback({ tone: 'err', text: formatAuthError(err) });
    } finally {
      setBusy(false);
    }
  };

  if (!isFirebaseConfigured) {
    return (
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-200">Account &amp; Cloud Sync</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Running in offline-only mode (Firebase env keys not configured yet).
            </p>
          </div>
          <span className="rounded-full border border-slate-700 bg-slate-800 px-2.5 py-0.5 text-[10px] font-bold text-slate-300">
            Local Only
          </span>
        </div>
        <p className="mt-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 text-[11px] leading-relaxed text-slate-400">
          Add <code className="text-emerald-300">VITE_FIREBASE_API_KEY</code>,{' '}
          <code className="text-emerald-300">VITE_FIREBASE_AUTH_DOMAIN</code>,{' '}
          <code className="text-emerald-300">VITE_FIREBASE_PROJECT_ID</code>, and{' '}
          <code className="text-emerald-300">VITE_FIREBASE_APP_ID</code> in{' '}
          <code className="text-slate-300">.env.local</code> or Vercel Environment Variables to enable online backup &amp; sign-in.
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-slate-200">Account &amp; Cloud Sync</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            {authUser
              ? 'Offline-first sync enabled'
              : 'Optional — works 100% offline without an account'}
          </p>
        </div>
        {authUser ? (
          <StatusBadge isOnline={isOnline} syncStatus={syncStatus} />
        ) : (
          <span className="rounded-full border border-slate-700 bg-slate-800 px-2.5 py-0.5 text-[10px] font-bold text-slate-400">
            {isOnline ? 'Not signed in' : 'Offline'}
          </span>
        )}
      </div>

      {!authReady ? (
        <p className="mt-3 text-xs text-slate-500">Checking local session…</p>
      ) : authUser ? (
        <div className="mt-3 space-y-3">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
            <div className="flex items-center gap-2.5 min-w-0">
              {authUser.photoURL ? (
                <img
                  src={authUser.photoURL}
                  alt={authUser.displayName}
                  className="h-9 w-9 shrink-0 rounded-full border border-slate-700 object-cover"
                />
              ) : (
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-emerald-500/40 bg-emerald-500/15 text-sm font-black text-emerald-300">
                  {(authUser.displayName || 'L')[0].toUpperCase()}
                </span>
              )}
              <div className="min-w-0">
                <p className="truncate text-xs font-black text-slate-100">
                  {authUser.displayName}
                </p>
                <p className="truncate text-[11px] text-slate-400">{authUser.email}</p>
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleSignOut}
              className="shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-bold text-slate-300 hover:bg-slate-700 disabled:opacity-50"
            >
              Sign Out
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>
              {lastSyncedAt
                ? `Last synced: ${new Date(lastSyncedAt).toLocaleString()}`
                : 'Changes auto-save locally & sync when online'}
            </span>
            <button
              type="button"
              disabled={!isOnline || syncStatus === 'syncing'}
              onClick={() => syncWithCloud()}
              className="shrink-0 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40"
            >
              {syncStatus === 'syncing' ? 'Syncing…' : '↻ Sync Now'}
            </button>
          </div>

          {syncError && (
            <p className="text-[11px] text-amber-300">
              Sync note: {syncError} (data is saved safely on this device)
            </p>
          )}
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <button
            type="button"
            disabled={busy || !isOnline}
            onClick={handleGoogle}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800 py-2.5 text-xs font-bold text-slate-100 hover:bg-slate-700 disabled:opacity-40 active:scale-[0.99]"
          >
            <span>G</span>
            <span>{busy ? 'Connecting…' : 'Continue with Google'}</span>
          </button>

          <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-slate-500">
            <span className="h-px flex-1 bg-slate-800" />
            <span>or use email</span>
            <span className="h-px flex-1 bg-slate-800" />
          </div>

          <form onSubmit={handleEmailSubmit} className="space-y-2">
            {mode === 'signup' && (
              <input
                type="text"
                placeholder="Display name (e.g. Nikhil)"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                required
              />
            )}
            <input
              type="email"
              placeholder="Email address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              required
            />
            <input
              type="password"
              placeholder="Password (min 6 chars)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              required
              minLength={6}
            />

            <button
              type="submit"
              disabled={busy || !isOnline}
              className="w-full rounded-xl bg-emerald-500 py-2.5 text-xs font-black text-slate-950 hover:bg-emerald-400 disabled:opacity-40 active:scale-[0.99]"
            >
              {mode === 'signup' ? 'Create Account & Sync' : 'Sign In'}
            </button>
          </form>

          <div className="flex items-center justify-between text-[11px]">
            <button
              type="button"
              onClick={() => {
                setMode(mode === 'signin' ? 'signup' : 'signin');
                setFeedback(null);
              }}
              className="font-semibold text-emerald-300 hover:underline"
            >
              {mode === 'signin'
                ? 'Need an account? Sign up'
                : 'Already have an account? Sign in'}
            </button>
            {mode === 'signin' && (
              <button
                type="button"
                disabled={busy || !isOnline}
                onClick={handleForgotPassword}
                className="text-slate-400 hover:text-slate-200 disabled:opacity-40"
              >
                Forgot password?
              </button>
            )}
          </div>
        </div>
      )}

      {feedback && (
        <p
          className={`mt-2.5 text-xs font-semibold ${
            feedback.tone === 'ok' ? 'text-emerald-300' : 'text-rose-300'
          }`}
        >
          {feedback.text}
        </p>
      )}
    </section>
  );
}
