import React, { useEffect, useRef, useState } from 'react';
import { useAppState } from '../context/AppStateContext.jsx';
import { PRESET_SPLITS } from '../data/exercises.js';
import { formatAuthError, signInWithGoogle } from '../services/authService.js';
import {
  isOnboardingSeen,
  markOnboardingSeen,
  shouldShowOnboarding,
} from '../utils/onboardingUtils.js';
import { parseImport } from '../utils/storage.js';
import { hasMeaningfulLocalData } from '../utils/syncMerge.js';

function GoogleIcon({ className = 'h-4 w-4' }) {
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
 * First-launch onboarding modal using a `'welcome' -> 'checking' -> 'setup' -> 'done'`
 * state machine so returning cloud users are detected before showing quick setup.
 */
export default function OnboardingModal() {
  const {
    state,
    authUser,
    authReady,
    isOnline,
    syncStatus,
    isFirebaseConfigured,
    updateProfile,
    logBodyweight,
    importBackupData,
    replaceState,
  } = useAppState();

  const [onboardingDismissed, setOnboardingDismissed] = useState(() => isOnboardingSeen());
  const [step, setStep] = useState('welcome'); // 'welcome' | 'checking' | 'setup' | 'done'
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [displayName, setDisplayName] = useState('');
  const [unit, setUnit] = useState('kg');
  const [currentWeight, setCurrentWeight] = useState('73');
  const [goalWeight, setGoalWeight] = useState('75');
  const [activeSplitKey, setActiveSplitKey] = useState('preset-pplul');
  const [weightTouched, setWeightTouched] = useState(false);
  const fileRef = useRef(null);

  const hasLocal = hasMeaningfulLocalData(state);
  const showWelcome =
    step === 'welcome' &&
    shouldShowOnboarding({
      authUser,
      authReady,
      onboardingDismissed,
      hasMeaningfulLocal: hasLocal,
    });

  useEffect(() => {
    if (step !== 'checking') return;
    if (!authUser) {
      setStep('welcome');
      return;
    }
    if (syncStatus === 'syncing') return;

    if (hasMeaningfulLocalData(state)) {
      markOnboardingSeen();
      setOnboardingDismissed(true);
      setStep('done');
      return;
    }

    const prof = state?.userProfile || {};
    setDisplayName(authUser.displayName || prof.displayName || '');
    setUnit(prof.unit === 'lbs' ? 'lbs' : 'kg');
    setCurrentWeight(String(prof.currentWeight ?? 73));
    setGoalWeight(String(prof.goalWeight ?? 75));
    setActiveSplitKey(
      prof.activeSplitKey && PRESET_SPLITS[prof.activeSplitKey]
        ? prof.activeSplitKey
        : 'preset-pplul'
    );
    setWeightTouched(false);
    setError('');
    setStep('setup');
  }, [step, authUser, syncStatus, state]);

  const handleContinueOffline = () => {
    markOnboardingSeen();
    setOnboardingDismissed(true);
    setStep('done');
  };

  const handleGoogleSignIn = async () => {
    if (!isFirebaseConfigured) {
      setError('Firebase is not configured in this build. Continue offline for now.');
      return;
    }
    if (!isOnline) {
      setError('You appear to be offline. Connect to sign in, or continue offline for now.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await signInWithGoogle();
      setStep('checking');
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSetup = (e) => {
    e.preventDefault();
    const nextUnit = unit === 'lbs' ? 'lbs' : 'kg';
    const cw = Number(currentWeight);
    const gw = Number(goalWeight);
    const nextSplit = PRESET_SPLITS[activeSplitKey] ? activeSplitKey : 'preset-pplul';

    updateProfile({
      displayName: displayName.trim() || authUser?.displayName || 'Lifter',
      unit: nextUnit,
      ...(cw > 0 ? { currentWeight: cw } : {}),
      ...(gw > 0 ? { goalWeight: gw } : {}),
      activeSplitKey: nextSplit,
    });

    if (weightTouched && cw > 0) {
      logBodyweight(cw);
    }

    markOnboardingSeen();
    setOnboardingDismissed(true);
    setStep('done');
  };

  const handleSkipSetup = () => {
    markOnboardingSeen();
    setOnboardingDismissed(true);
    setStep('done');
  };

  const handleImportFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async () => {
      try {
        setError('');
        const parsed = parseImport(String(reader.result));
        if (importBackupData) {
          const res = await importBackupData(parsed, 'merge-override');
          if (res && res.ok === false) {
            throw new Error(res.reason || 'Import failed.');
          }
        } else {
          replaceState(parsed);
        }
        markOnboardingSeen();
        setOnboardingDismissed(true);
        setStep('done');
      } catch (err) {
        setError(`Import failed: ${err.message}`);
      }
    };
    reader.readAsText(file);
  };

  const isVisible =
    showWelcome ||
    (step === 'checking' && Boolean(authUser)) ||
    (step === 'setup' && Boolean(authUser) && !onboardingDismissed);

  if (!isVisible) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/85 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="w-full max-w-md rounded-t-3xl border-t border-slate-700 bg-slate-900 p-5 pb-8 sm:rounded-3xl sm:border">
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-700 sm:hidden" />

        {showWelcome && (
          <div>
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-emerald-500/40 bg-emerald-500/15 text-xl">
                🏋️
              </span>
              <div>
                <h2 className="text-base font-black text-slate-50">
                  Consistent Being
                </h2>
                <p className="text-xs text-slate-400">
                  Offline-first strength tracker &amp; consistency companion
                </p>
              </div>
            </div>

            <div className="mt-4 space-y-2.5 rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5 text-xs text-slate-300">
              <div className="flex items-start gap-2.5">
                <span className="text-sm">☁️</span>
                <div>
                  <p className="font-bold text-slate-100">Cloud Sync Across Devices</p>
                  <p className="text-[11px] text-slate-400">
                    Log offline anywhere and auto-sync sessions, bodyweight, and PRs with Google.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <span className="text-sm">🏆</span>
                <div>
                  <p className="font-bold text-slate-100">Consistency Ranks &amp; Streaks</p>
                  <p className="text-[11px] text-slate-400">
                    Earn XP, track weekly splits, and level up from Iron Rookie to Consistent Legend.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <span className="text-sm">🤝</span>
                <div>
                  <p className="font-bold text-slate-100">Train &amp; Compete with Friends</p>
                  <p className="text-[11px] text-slate-400">
                    Compare consistency, join friend groups, and take on challenges with full privacy controls.
                  </p>
                </div>
              </div>
            </div>

            {error && (
              <p className="mt-3 text-xs font-semibold text-rose-300">{error}</p>
            )}

            <div className="mt-4 space-y-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={handleGoogleSignIn}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 py-3 text-sm font-black text-slate-950 hover:bg-emerald-400 disabled:opacity-50 active:scale-[0.99]"
              >
                <GoogleIcon className="h-4 w-4 shrink-0" />
                <span>{busy ? 'Connecting to Google…' : 'Continue with Google'}</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={handleContinueOffline}
                className="w-full rounded-2xl border border-slate-700 bg-slate-800/80 py-2.5 text-xs font-bold text-slate-200 hover:bg-slate-800 disabled:opacity-50"
              >
                Continue offline for now
              </button>
            </div>
          </div>
        )}

        {step === 'checking' && authUser && (
          <div className="py-6 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl border border-emerald-500/40 bg-emerald-500/15 text-xl">
              ☁️
            </div>
            <h2 className="mt-3 text-base font-black text-slate-50">
              Checking Cloud Account…
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Signed in as <strong className="text-slate-200">{authUser.email || authUser.displayName}</strong>
            </p>
          </div>
        )}

        {step === 'setup' && authUser && !onboardingDismissed && (
          <form onSubmit={handleSaveSetup}>
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-black text-slate-50">Quick Profile Setup</h2>
                <p className="text-xs text-slate-400">
                  Personalize your defaults or restore an existing backup
                </p>
              </div>
              <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300">
                Step 2 of 2
              </span>
            </div>

            <div className="mt-4 space-y-3 rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5">
              <div>
                <label className="block text-[11px] font-bold text-slate-300">
                  Display Name
                </label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Your name"
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300">
                  Weight Unit
                </label>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  {['kg', 'lbs'].map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => setUnit(u)}
                      className={`rounded-xl border py-2 text-xs font-bold transition ${
                        unit === u
                          ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                          : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700/80'
                      }`}
                    >
                      {u}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300">
                    Current Bodyweight ({unit})
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="1"
                    value={currentWeight}
                    onChange={(e) => {
                      setCurrentWeight(e.target.value);
                      setWeightTouched(true);
                    }}
                    className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-300">
                    Goal Bodyweight ({unit})
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="1"
                    value={goalWeight}
                    onChange={(e) => setGoalWeight(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300">
                  Starting Split
                </label>
                <select
                  value={activeSplitKey}
                  onChange={(e) => setActiveSplitKey(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                >
                  {Object.values(PRESET_SPLITS).map((split) => (
                    <option key={split.id} value={split.id}>
                      {split.short} — {split.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {error && (
              <p className="mt-2.5 text-xs font-semibold text-rose-300">{error}</p>
            )}

            <div className="mt-4 space-y-2">
              <button
                type="submit"
                className="w-full rounded-2xl bg-emerald-500 py-3 text-sm font-black text-slate-950 hover:bg-emerald-400 active:scale-[0.99]"
              >
                Save &amp; Start Training
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="rounded-2xl border border-slate-700 bg-slate-800/80 py-2.5 text-xs font-bold text-slate-200 hover:bg-slate-800"
                >
                  Import Backup JSON
                </button>
                <button
                  type="button"
                  onClick={handleSkipSetup}
                  className="rounded-2xl border border-slate-700 bg-slate-800/80 py-2.5 text-xs font-bold text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                >
                  Skip setup
                </button>
              </div>
            </div>

            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={handleImportFile}
            />
          </form>
        )}
      </div>
    </div>
  );
}
