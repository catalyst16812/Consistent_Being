import React, { useRef, useState } from 'react';
import { useAppState } from '../context/AppStateContext.jsx';
import { downloadJsonFile, exportBackup, parseImport } from '../utils/storage.js';
import { buildDemoState } from '../utils/demo.js';
import { todayISO } from '../utils/dates.js';
import { previewImportMerge } from '../utils/syncMerge.js';

/** JSON backup utilities: export / import / download sample data / reset. */
export default function DataExportImport() {
  const { state, importBackupData, replaceState, resetAll } = useAppState();
  const fileRef = useRef(null);
  const [message, setMessage] = useState(null); // { tone: 'ok' | 'err', text }
  const [pendingImport, setPendingImport] = useState(null); // { fileName, parsed, preview }

  const onExport = () => {
    exportBackup(state);
    setMessage({ tone: 'ok', text: 'Backup downloaded.' });
  };

  const onFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = parseImport(String(reader.result));
        const preview = previewImportMerge(state, parsed);
        setPendingImport({ fileName: file.name, parsed, preview });
        setMessage(null);
      } catch (err) {
        setPendingImport(null);
        setMessage({ tone: 'err', text: `Import failed: ${err.message}` });
      }
    };
    reader.readAsText(file);
  };

  const onConfirmImport = (mode) => {
    if (!pendingImport) return;
    const { parsed, preview } = pendingImport;
    if (importBackupData) {
      const res = importBackupData(parsed, mode);
      if (res && res.ok === false) {
        setMessage({ tone: 'err', text: res.reason || 'Import failed.' });
        return;
      }
    } else {
      replaceState(parsed);
    }
    setPendingImport(null);
    setMessage({
      tone: 'ok',
      text:
        mode === 'replace'
          ? `Replaced all data (${preview.importedSessionsCount} sessions imported).`
          : `Merged backup: kept ${preview.keptDatesCount} days, overrode ${preview.overriddenDatesCount} days, added ${preview.addedDatesCount} new days.`,
    });
  };

  const onDownloadSample = () => {
    const sampleState = buildDemoState();
    downloadJsonFile(sampleState, `consistent-being-sample-data-${todayISO()}.json`);
    setMessage({
      tone: 'ok',
      text: 'Sample data JSON downloaded. Edit and import it whenever ready.',
    });
  };

  const onReset = () => {
    if (window.confirm('Delete ALL data? This cannot be undone.')) {
      setPendingImport(null);
      resetAll();
      setMessage({ tone: 'ok', text: 'All data cleared.' });
    }
  };

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
      <h2 className="text-sm font-bold text-slate-200">Data Backup</h2>
      <p className="mt-1 text-xs text-slate-400">
        {state.workoutHistory.length} session
        {state.workoutHistory.length === 1 ? '' : 's'} stored on this device.
      </p>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onExport}
          className="rounded-xl bg-slate-800 py-2.5 text-sm font-bold text-slate-100 active:bg-slate-700"
        >
          ⬇ Export JSON
        </button>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="rounded-xl bg-slate-800 py-2.5 text-sm font-bold text-slate-100 active:bg-slate-700"
        >
          ⬆ Import JSON
        </button>
        <button
          type="button"
          onClick={onDownloadSample}
          className="rounded-xl bg-slate-800 py-2.5 text-sm font-bold text-slate-100 active:bg-slate-700"
        >
          ⬇ Download sample data
        </button>
        <button
          type="button"
          onClick={onReset}
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 py-2.5 text-sm font-bold text-rose-300 active:bg-rose-500/20"
        >
          Reset
        </button>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={onFile}
      />

      {pendingImport && (
        <div className="mt-3 rounded-2xl border border-emerald-500/30 bg-slate-950/80 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <p className="truncate text-xs font-bold text-slate-100">
              Ready to import: {pendingImport.fileName}
            </p>
            <span className="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
              Preview
            </span>
          </div>

          <p className="mt-2 text-xs font-semibold text-emerald-300">
            Keep {pendingImport.preview.keptDatesCount} existing days · Override{' '}
            {pendingImport.preview.overriddenDatesCount} overlapping dates · Add{' '}
            {pendingImport.preview.addedDatesCount} new dates
          </p>

          <p className="mt-1 text-[11px] text-slate-400">
            Sessions: {pendingImport.preview.keptSessionsCount} kept ·{' '}
            {pendingImport.preview.overriddenSessionsCount} replaced ·{' '}
            {pendingImport.preview.addedSessionsCount} added (
            {pendingImport.preview.importedSessionsCount} in backup)
          </p>

          {pendingImport.preview.overlappingDates.length > 0 && (
            <div className="mt-2">
              <p className="text-[11px] font-semibold text-amber-300">
                Overlapping dates to override:
              </p>
              <div className="mt-1 flex flex-wrap gap-1">
                {pendingImport.preview.overlappingDates.slice(0, 8).map((d) => (
                  <span
                    key={d}
                    className="rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200"
                  >
                    {d}
                  </span>
                ))}
                {pendingImport.preview.overlappingDates.length > 8 && (
                  <span className="px-1 text-[10px] text-slate-400">
                    +{pendingImport.preview.overlappingDates.length - 8} more
                  </span>
                )}
              </div>
            </div>
          )}

          <div className="mt-3 space-y-2">
            <button
              type="button"
              onClick={() => onConfirmImport('merge-override')}
              className="w-full rounded-xl bg-emerald-500 py-2.5 text-xs font-black text-slate-950 hover:bg-emerald-400 active:scale-[0.99]"
            >
              Merge &amp; Override Matching Dates (Recommended)
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onConfirmImport('replace')}
                className="rounded-xl border border-amber-500/40 bg-amber-500/10 py-2 text-xs font-bold text-amber-300 hover:bg-amber-500/20"
              >
                Replace All Data
              </button>
              <button
                type="button"
                onClick={() => setPendingImport(null)}
                className="rounded-xl border border-slate-700 bg-slate-800 py-2 text-xs font-bold text-slate-300 hover:bg-slate-700"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {message && (
        <p
          className={`mt-2 text-xs font-semibold ${
            message.tone === 'ok' ? 'text-emerald-300' : 'text-rose-300'
          }`}
        >
          {message.text}
        </p>
      )}
    </section>
  );
}
