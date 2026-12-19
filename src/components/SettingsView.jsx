import React, { useRef, useState } from 'react';
import { useAppState } from '../context/AppStateContext.jsx';
import { PRESET_SPLITS } from '../data/exercises.js';
import { downloadJsonFile } from '../utils/storage.js';
import { parseCustomSplitImport, SAMPLE_CUSTOM_SPLIT } from '../utils/splitUtils.js';
import DataExportImport from './DataExportImport.jsx';
import CustomSplitBuilderModal from './CustomSplitBuilderModal.jsx';
import CustomExercisesModal from './CustomExercisesModal.jsx';
import AccountSyncPanel from './AccountSyncPanel.jsx';
import { usePwaInstall } from '../hooks/usePwaInstall.js';

export default function SettingsView() {
  const {
    state,
    updateProfile,
    selectPresetSplit,
    saveCustomSplit,
    activeSplit,
  } = useAppState();

  const {
    canInstall,
    isStandalone,
    isIOS,
    promptInstall,
    resetDismissal,
  } = usePwaInstall();

  const unit = state.userProfile?.unit || 'kg';
  const nowDate = new Date();
  const isChristmasSeason =
    nowDate.getMonth() === 11 || (nowDate.getMonth() === 0 && nowDate.getDate() <= 15);
  const theme =
    isChristmasSeason && !state.userProfile?.christmasOptOut
      ? 'christmas'
      : state.userProfile?.theme === 'light'
        ? 'light'
        : 'dark';
  const goal = state.userProfile?.goal || '';
  const activeSplitKey = state.userProfile?.activeSplitKey || 'preset-pplul';
  const customSplit = state.userProfile?.customSplit;

  const [builderOpen, setBuilderOpen] = useState(false);
  const [customExercisesOpen, setCustomExercisesOpen] = useState(false);
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [splitImportMsg, setSplitImportMsg] = useState(null); // { tone: 'ok' | 'err', text }
  const splitFileRef = useRef(null);

  const handleDownloadSampleSplit = () => {
    downloadJsonFile(SAMPLE_CUSTOM_SPLIT, 'consistent-being-sample-split.json');
    setSplitImportMsg({
      tone: 'ok',
      text: 'Sample split JSON downloaded. Edit it and import below.',
    });
  };

  const handleImportSplitFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const days = parseCustomSplitImport(String(reader.result));
        saveCustomSplit(days);
        setSplitImportMsg({
          tone: 'ok',
          text: `Imported ${days.length}-day custom split!`,
        });
      } catch (err) {
        setSplitImportMsg({
          tone: 'err',
          text: `Split import failed: ${err.message}`,
        });
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="space-y-4 px-4 pt-5 pb-8">
      <header>
        <h1 className="text-2xl font-black text-slate-50">Settings</h1>
        <p className="mt-0.5 text-xs text-slate-400">Account, routine &amp; data backup</p>
      </header>

      {/* Account & Offline-First Cloud Sync */}
      <AccountSyncPanel />

      {/* Appearance & Theme */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-200">Appearance</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {theme === 'christmas'
                ? 'Christmas Theme (Active until Jan 15)'
                : theme === 'dark'
                  ? 'Discord Dark (Default)'
                  : 'Warm Paper & Terracotta'}
            </p>
          </div>
          <span className="rounded-full border border-slate-700 bg-slate-800 px-2.5 py-0.5 text-[10px] font-bold text-slate-300">
            {theme === 'christmas' ? '🎄 Festive' : theme === 'dark' ? '🌙 Dark' : '☀️ Light'}
          </span>
        </div>
        <div className={`mt-3 grid gap-2 ${isChristmasSeason ? 'grid-cols-3' : 'grid-cols-2'}`}>
          {isChristmasSeason && (
            <button
              type="button"
              onClick={() => updateProfile({ theme: 'christmas', christmasOptOut: false })}
              className={`rounded-xl py-2 text-xs font-black transition ${
                theme === 'christmas'
                  ? 'border border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                  : 'border border-slate-700 bg-slate-800/60 text-slate-400 hover:text-slate-200'
              }`}
            >
              🎄 Christmas
            </button>
          )}
          <button
            type="button"
            onClick={() => updateProfile({ theme: 'light', christmasOptOut: true })}
            className={`rounded-xl py-2 text-xs font-black transition ${
              theme === 'light'
                ? 'border border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                : 'border border-slate-700 bg-slate-800/60 text-slate-400 hover:text-slate-200'
            }`}
          >
            ☀️ Warm Paper
          </button>
          <button
            type="button"
            onClick={() => updateProfile({ theme: 'dark', christmasOptOut: true })}
            className={`rounded-xl py-2 text-xs font-black transition ${
              theme === 'dark'
                ? 'border border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                : 'border border-slate-700 bg-slate-800/60 text-slate-400 hover:text-slate-200'
            }`}
          >
            🌙 Dark Mode
          </button>
        </div>
      </section>

      {/* Training Routine & Split Selection */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-200">Training Routine &amp; Split</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Active: <span className="font-bold text-emerald-300">{activeSplit.length}-Day Split</span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => setBuilderOpen(true)}
            className="rounded-xl border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-bold text-indigo-300 hover:bg-indigo-500/25 active:scale-95"
          >
            {customSplit ? '✏️ Edit Custom Split' : '✨ Build Custom Split'}
          </button>
        </div>

        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleDownloadSampleSplit}
            className="rounded-xl border border-slate-700 bg-slate-800/70 px-2.5 py-2 text-[11px] font-bold text-slate-200 hover:bg-slate-800 active:scale-95"
          >
            ⬇ Sample Split JSON
          </button>
          <button
            type="button"
            onClick={() => splitFileRef.current?.click()}
            className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-2 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/25 active:scale-95"
          >
            ⬆ Import Split JSON
          </button>
        </div>

        <input
          ref={splitFileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={handleImportSplitFile}
        />

        {splitImportMsg && (
          <p
            className={`mt-2 text-[11px] font-semibold ${
              splitImportMsg.tone === 'ok' ? 'text-emerald-300' : 'text-rose-300'
            }`}
          >
            {splitImportMsg.text}
          </p>
        )}

        {/* Popular Presets Selector */}
        <div className="mt-3 space-y-2">
          {/* Custom Split Option if exists */}
          {customSplit && (
            <div
              onClick={() => updateProfile({ activeSplitKey: 'custom' })}
              className={`cursor-pointer rounded-xl border p-3 transition ${
                activeSplitKey === 'custom'
                  ? 'border-emerald-500/60 bg-emerald-500/15'
                  : 'border-slate-700 bg-slate-800/40 hover:bg-slate-800/70'
              }`}
            >
              <div className="flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-black text-slate-100">
                      Custom Split ({customSplit.length} Days)
                    </span>
                    <span className="rounded bg-indigo-500/30 px-1.5 py-0.2 text-[9px] font-bold text-indigo-200">
                      User Defined
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    {customSplit.map((d) => d.short).join(' · ')}
                  </p>
                </div>
                <span
                  className={`flex h-5 w-5 items-center justify-center rounded-full border-2 ${
                    activeSplitKey === 'custom'
                      ? 'border-emerald-400 bg-emerald-500 text-slate-950 font-black text-xs'
                      : 'border-slate-600'
                  }`}
                >
                  {activeSplitKey === 'custom' ? '✓' : ''}
                </span>
              </div>
            </div>
          )}

          {/* Popular Built-in Presets */}
          {Object.values(PRESET_SPLITS).map((preset) => {
            const isSelected = activeSplitKey === preset.id;
            return (
              <div
                key={preset.id}
                onClick={() => selectPresetSplit(preset.id)}
                className={`cursor-pointer rounded-xl border p-3 transition ${
                  isSelected
                    ? 'border-emerald-500/60 bg-emerald-500/15'
                    : 'border-slate-700 bg-slate-800/40 hover:bg-slate-800/70'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-black text-slate-100">{preset.name}</span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-400">{preset.description}</p>
                    <p className="mt-1 text-[10px] text-slate-500">
                      {preset.days.map((d) => d.short).join(' · ')}
                    </p>
                  </div>
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
                      isSelected
                        ? 'border-emerald-400 bg-emerald-500 text-slate-950 font-black text-xs'
                        : 'border-slate-600'
                    }`}
                  >
                    {isSelected ? '✓' : ''}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* User Preferences (Units & Personal Goals) */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <h2 className="text-sm font-bold text-slate-200">Preferences &amp; Goals</h2>

        {/* Units Selector */}
        <div className="mt-3">
          <label className="block text-[11px] font-bold uppercase text-slate-400">
            Weight Unit
          </label>
          <div className="mt-1.5 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => updateProfile({ unit: 'kg' })}
              className={`rounded-xl py-2 text-xs font-black transition ${
                unit === 'kg'
                  ? 'border border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                  : 'border border-slate-700 bg-slate-800/60 text-slate-400 hover:text-slate-200'
              }`}
            >
              Metric (Kilograms / kg)
            </button>
            <button
              type="button"
              onClick={() => updateProfile({ unit: 'lbs' })}
              className={`rounded-xl py-2 text-xs font-black transition ${
                unit === 'lbs'
                  ? 'border border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                  : 'border border-slate-700 bg-slate-800/60 text-slate-400 hover:text-slate-200'
              }`}
            >
              Imperial (Pounds / lbs)
            </button>
          </div>
        </div>

        {/* Personal Goal Target */}
        <div className="mt-3.5">
          <label className="block text-[11px] font-bold uppercase text-slate-400">
            Personal Goal / Motivation Banner
          </label>
          <input
            type="text"
            value={goal === 'Consistent Strength Progression' ? '' : goal}
            placeholder="Leave blank for random daily motivation banner"
            onChange={(e) => updateProfile({ goal: e.target.value })}
            className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
          />
        </div>

        {/* Goal Bodyweight */}
        <div className="mt-3.5">
          <label className="block text-[11px] font-bold uppercase text-slate-400">
            Target Goal Bodyweight ({unit})
          </label>
          <input
            type="number"
            step="0.1"
            min="20"
            max="350"
            value={state.userProfile?.goalWeight || ''}
            placeholder="e.g. 75"
            onChange={(e) =>
              updateProfile({ goalWeight: Number(e.target.value) || '' })
            }
            className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-sm font-bold text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
          />
        </div>
      </section>

      {/* How XP Works */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <h2 className="text-sm font-bold text-slate-200">How XP &amp; Levels Work</h2>
        <ul className="mt-2 space-y-2 text-xs text-slate-400">
          <li className="flex items-start gap-2">
            <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[11px] font-black text-emerald-300">
              +50 XP
            </span>
            <span>Log a completed workout session</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[11px] font-black text-emerald-300">
              +20 XP
            </span>
            <span>
              Every set of a core compound lift (Bench / Deadlift / Squat) hitting top rep target
            </span>
          </li>
          <li className="flex items-start gap-2">
            <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[11px] font-black text-emerald-300">
              +100 XP
            </span>
            <span>Complete all days of your active split inside one calendar week</span>
          </li>
        </ul>
      </section>

      {/* App Installation (PWA) */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-200">App Installation (PWA)</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {isStandalone
                ? 'Installed & running in standalone mode'
                : 'Install as app for offline access & full-screen'}
            </p>
          </div>
          {isStandalone ? (
            <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-300">
              ✓ Installed
            </span>
          ) : canInstall ? (
            <button
              type="button"
              onClick={promptInstall}
              className="rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 active:scale-95"
            >
              Install App
            </button>
          ) : isIOS ? (
            <button
              type="button"
              onClick={() => {
                resetDismissal();
                setShowIosGuide((v) => !v);
              }}
              className="rounded-xl border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-bold text-sky-300 hover:bg-sky-500/25 active:scale-95"
            >
              {showIosGuide ? 'Hide Guide' : 'iOS Install Guide'}
            </button>
          ) : (
            <span className="text-[11px] font-medium text-slate-500">Browser Mode</span>
          )}
        </div>

        {/* iOS Step-by-step guide preview */}
        {showIosGuide && !isStandalone && (
          <div className="mt-3 space-y-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs text-slate-300">
            <p className="font-bold text-slate-200">How to add to Home Screen in Safari:</p>
            <ol className="list-decimal list-inside space-y-1 text-slate-400">
              <li>Tap the <strong>Share</strong> button in Safari's toolbar.</li>
              <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
              <li>Tap <strong>Add</strong> in the top right corner.</li>
            </ol>
          </div>
        )}
      </section>

      {/* Custom Exercises Library */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-200">Custom Exercise Library</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {(state.customExercises || []).length} custom movement
              {(state.customExercises || []).length === 1 ? '' : 's'} saved
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCustomExercisesOpen(true)}
            className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25 active:scale-95"
          >
            Manage ({(state.customExercises || []).length})
          </button>
        </div>
      </section>

      {/* Data Backup & Reset */}
      <DataExportImport />

      {/* Custom Split Builder Modal */}
      <CustomSplitBuilderModal
        open={builderOpen}
        initialSplit={customSplit}
        onClose={() => setBuilderOpen(false)}
        onSave={(customDays) => saveCustomSplit(customDays)}
      />

      {/* Custom Exercises Manager Modal */}
      <CustomExercisesModal
        open={customExercisesOpen}
        onClose={() => setCustomExercisesOpen(false)}
      />
    </div>
  );
}
