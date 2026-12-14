import React, { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAppState } from '../context/AppStateContext.jsx';
import { formatLong } from '../utils/dates.js';
import {
  confirmWeightTypoWarnings,
  findWeightTypoWarnings,
  makeExerciseUid,
} from '../utils/sessionUtils.js';
import SessionExerciseEditor from './SessionExerciseEditor.jsx';

/**
 * Dedicated editor view for modifying an already-committed workout session
 * (fixing accidental weight/rep typos, adjusting sets, swapping exercises, date, cardio, or friend visibility).
 */
export default function EditSessionView() {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const { state, updateSession } = useAppState();
  const unit = state.userProfile?.unit || 'kg';

  const originalSession = useMemo(
    () => (state.workoutHistory || []).find((s) => s.sessionId === sessionId) || null,
    [state.workoutHistory, sessionId]
  );

  const [date, setDate] = useState(() => originalSession?.date || '');
  const [splitDay, setSplitDay] = useState(() => originalSession?.splitDay || '');
  const [exercises, setExercises] = useState(() =>
    originalSession
      ? originalSession.exercises.map((ex) => ({
          _uid: makeExerciseUid(),
          name: ex.name,
          originalName: ex.name,
          targetReps: ex.targetReps || '8-12',
          sets: (ex.sets || []).map((s, idx) => ({
            setNumber: s.setNumber || idx + 1,
            weight: s.weight > 0 ? String(s.weight) : '',
            reps: s.reps > 0 ? String(s.reps) : '',
          })),
        }))
      : []
  );
  const [cardio, setCardio] = useState(() => originalSession?.cardio || null);
  const [hiddenFromFriends, setHiddenFromFriends] = useState(() =>
    Boolean(originalSession?.hiddenFromFriends)
  );
  const [isSaving, setIsSaving] = useState(false);

  // Exclude the session being edited when computing ghost targets & typo checks
  const historyExcludingCurrent = useMemo(
    () => (state.workoutHistory || []).filter((s) => s.sessionId !== sessionId),
    [state.workoutHistory, sessionId]
  );

  if (!originalSession) {
    return (
      <div className="space-y-4 px-4 pt-6">
        <h1 className="text-xl font-black text-slate-50">Session Not Found</h1>
        <p className="text-xs text-slate-400">
          This workout session could not be located in your stored history.
        </p>
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="rounded-xl bg-slate-800 px-4 py-2.5 text-xs font-bold text-slate-200"
        >
          ← Go Back
        </button>
      </div>
    );
  }

  const onSave = () => {
    if (isSaving) return;

    const hasSets = exercises.some((ex) =>
      ex.sets.some(
        (s) => (Number(s.weight) || 0) > 0 || (Number(s.reps) || 0) > 0
      )
    );
    if (!hasSets && !cardio) {
      window.alert('Log at least one set or cardio entry before saving.');
      return;
    }

    const warnings = findWeightTypoWarnings(
      exercises,
      state.workoutHistory,
      sessionId
    );
    if (!confirmWeightTypoWarnings(warnings, unit)) return;

    setIsSaving(true);
    const res = updateSession(sessionId, {
      date,
      splitDay,
      exercises,
      cardio,
      hiddenFromFriends: Boolean(hiddenFromFriends),
    });
    if (res.ok) {
      navigate(-1);
    } else {
      setIsSaving(false);
      window.alert(res.reason || 'Failed to save changes.');
    }
  };

  return (
    <div className="space-y-4 px-4 pt-3 pb-8">
      <header className="-mx-4 border-b border-slate-800 bg-slate-950/95 px-4 py-3">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => navigate(-1)}
            aria-label="Cancel editing"
            className="rounded-lg p-1 text-slate-400 active:text-slate-100"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-6 w-6"
            >
              <path d="M15.75 19.5 8.25 12l7.5-7.5" />
            </svg>
          </button>
          <div className="text-center">
            <span className="inline-block rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-amber-300">
              Editing Logged Session
            </span>
            <h1 className="mt-0.5 text-sm font-extrabold text-slate-50">
              {splitDay || originalSession.splitDay}
            </h1>
            <p className="text-[11px] text-slate-400">
              {date ? formatLong(date) : ''}
            </p>
          </div>
          <div className="w-8" />
        </div>
      </header>

      {/* Session Date & Label */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5">
        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-400">
              Session Label
            </label>
            <input
              type="text"
              value={splitDay}
              onChange={(e) => setSplitDay(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-2 text-xs font-bold text-slate-100 focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-400">
              Workout Date
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-2 text-xs font-bold text-slate-100 focus:border-emerald-500 focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* Friend Visibility Toggle (open by default: hiddenFromFriends === false) */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-extrabold text-slate-100">
              {hiddenFromFriends ? '🔒 Hidden from friends' : '👁 Visible to friends'}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-400">
              {hiddenFromFriends
                ? "Hidden from friends — shows as 'Hidden by user'"
                : 'Open by default — friends can view this workout on your profile & feed.'}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={hiddenFromFriends}
            aria-label="Hide workout from friends"
            onClick={() => setHiddenFromFriends((prev) => !prev)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition ${
              hiddenFromFriends
                ? 'border-amber-500/60 bg-amber-500/30'
                : 'border-slate-700 bg-slate-800'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full transition ${
                hiddenFromFriends
                  ? 'translate-x-5 bg-amber-300'
                  : 'translate-x-1 bg-slate-400'
              }`}
            />
          </button>
        </div>
      </section>

      <SessionExerciseEditor
        exercises={exercises}
        cardio={cardio}
        workoutHistory={historyExcludingCurrent}
        unit={unit}
        onChangeExercises={setExercises}
        onChangeCardio={setCardio}
      />

      {cardio && (
        <button
          type="button"
          onClick={() => setCardio(null)}
          className="w-full rounded-xl border border-rose-500/30 bg-rose-500/10 py-2 text-xs font-bold text-rose-300"
        >
          Remove Cardio from This Session
        </button>
      )}

      <div className="space-y-2 pt-1">
        <button
          type="button"
          disabled={isSaving}
          onClick={onSave}
          className="w-full rounded-2xl bg-emerald-500 py-4 text-base font-black text-slate-950 shadow-lg shadow-emerald-500/20 disabled:opacity-50 active:scale-[0.99]"
        >
          {isSaving ? 'Saving Changes…' : 'Save Changes'}
        </button>
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="w-full rounded-2xl border border-slate-800 py-3 text-sm font-semibold text-slate-400 active:bg-slate-900"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
