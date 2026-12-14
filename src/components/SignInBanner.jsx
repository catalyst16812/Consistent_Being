import React, { useState } from 'react';
import { useAppState } from '../context/AppStateContext.jsx';
import { formatAuthError, signInWithGoogle } from '../services/authService.js';
import { shouldShowSignInBanner } from '../utils/onboardingUtils.js';

function GoogleBadgeIcon({ className = 'h-3.5 w-3.5' }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

/**
 * Persistent, non-dismissible top banner shown whenever Firebase is configured,
 * auth has settled, and the user is currently signed out.
 */
export default function SignInBanner() {
  const { isFirebaseConfigured, authReady, authUser, isOnline } = useAppState();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');

  if (!shouldShowSignInBanner({ isFirebaseConfigured, authReady, authUser })) {
    return null;
  }

  const handleSignIn = async () => {
    if (!isOnline) {
      setFeedback(
        'Offline — connect to the internet to sign in. Your workouts keep saving locally.'
      );
      return;
    }
    setBusy(true);
    setFeedback('');
    try {
      await signInWithGoogle();
    } catch (err) {
      setFeedback(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="region"
      aria-label="Google Sign-In Prompt"
      className="sticky top-0 z-30 border-b border-emerald-500/25 bg-slate-900/95 px-3 py-2 backdrop-blur"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-slate-700 bg-slate-800">
            <GoogleBadgeIcon className="h-3.5 w-3.5" />
          </span>
          <p className="truncate text-[11px] font-semibold text-slate-200">
            Sign in with Google to sync workouts &amp; unlock friends
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={handleSignIn}
          className="shrink-0 rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-black text-slate-950 hover:bg-emerald-400 disabled:opacity-50 active:scale-[0.98]"
        >
          {busy ? 'Signing in…' : 'Sign In'}
        </button>
      </div>
      {feedback && (
        <p className="mt-1 text-[11px] font-semibold text-amber-300">{feedback}</p>
      )}
    </div>
  );
}
