import React, { useState } from 'react';
import { useAppState } from '../context/AppStateContext.jsx';

/**
 * Shown once on first sign-in on a device when local workouts already exist,
 * letting the user merge/upload their local history without accidental loss.
 */
export default function MigrationModal() {
  const { pendingMigration, authUser, resolveMigration, syncStatus } = useAppState();
  const [error, setError] = useState('');

  if (!pendingMigration || !authUser) return null;

  const isBusy = syncStatus === 'syncing';
  const hasCloudData = pendingMigration.mode === 'merge-both';

  const handleAction = async (choice) => {
    setError('');
    const res = await resolveMigration(choice);
    if (!res.ok) {
      setError(res.reason || 'Migration failed. Your local data is untouched.');
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/85 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="w-full max-w-md rounded-t-3xl border-t border-slate-700 bg-slate-900 p-5 pb-8 sm:rounded-3xl sm:border">
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-700 sm:hidden" />

        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-500/40 bg-emerald-500/15 text-lg">
            ☁️
          </span>
          <div>
            <h2 className="text-base font-black text-slate-50">
              Migrate Local Workouts to Cloud
            </h2>
            <p className="text-xs text-slate-400">
              Signed in as <strong className="text-slate-200">{authUser.email || authUser.displayName}</strong>
            </p>
          </div>
        </div>

        <div className="mt-4 rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5 text-xs text-slate-300 space-y-1">
          <p>
            On this device:{' '}
            <strong className="text-emerald-300">
              {pendingMigration.localCount} workout{pendingMigration.localCount === 1 ? '' : 's'}
            </strong>
            {pendingMigration.localWeightCount > 0 &&
              ` · ${pendingMigration.localWeightCount} weigh-in(s)`}
          </p>
          {hasCloudData ? (
            <p>
              In your cloud account:{' '}
              <strong className="text-sky-300">
                {pendingMigration.cloudCount} workout{pendingMigration.cloudCount === 1 ? '' : 's'}
              </strong>
            </p>
          ) : (
            <p className="text-slate-400">
              Your cloud account is currently empty. Upload your local history so nothing is lost.
            </p>
          )}
        </div>

        {error && (
          <p className="mt-2.5 text-xs font-semibold text-rose-300">{error}</p>
        )}

        <div className="mt-4 space-y-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => handleAction('merge')}
            className="w-full rounded-2xl bg-emerald-500 py-3 text-sm font-black text-slate-950 hover:bg-emerald-400 disabled:opacity-50 active:scale-[0.99]"
          >
            {isBusy
              ? 'Syncing…'
              : hasCloudData
                ? 'Merge Local + Cloud (Recommended)'
                : 'Upload Local Data to Account (Recommended)'}
          </button>

          {hasCloudData && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleAction('use-cloud')}
              className="w-full rounded-2xl border border-slate-700 bg-slate-800/80 py-2.5 text-xs font-bold text-slate-200 hover:bg-slate-800 disabled:opacity-50"
            >
              Replace Device with Cloud Data Only
            </button>
          )}

          {hasCloudData && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                if (
                  window.confirm(
                    'Overwrite cloud workouts with this device’s local data?'
                  )
                ) {
                  handleAction('overwrite-cloud');
                }
              }}
              className="w-full rounded-2xl border border-amber-500/30 bg-amber-500/10 py-2.5 text-xs font-bold text-amber-300 hover:bg-amber-500/20 disabled:opacity-50"
            >
              Overwrite Cloud with This Device
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
