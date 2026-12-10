import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAppState } from '../context/AppStateContext.jsx';
import { formatLong, formatShort } from '../utils/dates.js';
import {
  confirmWeightTypoWarnings,
  findPreviousSplitSession,
  findWeightTypoWarnings,
  mergePreviousWorkoutIntoDraft,
} from '../utils/sessionUtils.js';
import RestTimer from './RestTimer.jsx';
import SessionExerciseEditor from './SessionExerciseEditor.jsx';

export default function ActiveWorkoutView() {
  const { state, activeSplit, startDraft, updateDraft, clearDraft, commitSession } =
    useAppState();
  const { splitKey } = useParams();
  const navigate = useNavigate();
  const draft = state.activeDraft;
  const unit = state.userProfile?.unit || 'kg';

  // Target split day definition for current route
  const currentSplitDay = activeSplit?.find((s) => s.key === splitKey) || activeSplit?.[0];

  const [savedFlash, setSavedFlash] = useState(false);
  const [copiedFeedback, setCopiedFeedback] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const firstRender = useRef(true);

  const previousSplitSession = useMemo(
    () =>
      findPreviousSplitSession(
        state.workoutHistory,
        draft?.splitDay || currentSplitDay?.label || '',
        draft?.splitKey || currentSplitDay?.key || ''
      ),
    [state.workoutHistory, draft?.splitDay, draft?.splitKey, currentSplitDay]
  );

  // If no in-progress session exists, start one from the template
  useEffect(() => {
    if (!currentSplitDay) return;
    if (!state.activeDraft) {
      if (splitKey !== currentSplitDay.key) {
        navigate(`/workout/${currentSplitDay.key}`, { replace: true });
      } else {
        startDraft(currentSplitDay.key);
      }
    }
  }, [state.activeDraft, currentSplitDay, splitKey, navigate, startDraft]);

  // Flash a subtle "Saved" indicator whenever inputs auto-save.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return undefined;
    }
    if (!draft) return undefined;
    setSavedFlash(true);
    const t = setTimeout(() => setSavedFlash(false), 1500);
    return () => clearTimeout(t);
  }, [draft]);

  // A different split day is already in progress → don't lose it silently.
  if (draft && draft.splitKey !== splitKey) {
    return (
      <div className="px-4 pt-5">
        <h1 className="text-2xl font-black text-slate-50">
          {draft.splitDay}
        </h1>
        <div className="mt-4 rounded-2xl border border-amber-400/40 bg-amber-400/10 p-4">
          <p className="text-sm font-bold text-amber-200">
            You have an in-progress session
          </p>
          <p className="mt-1 text-xs text-amber-200/80">
            {draft.splitDay} · {formatLong(draft.date)} — auto-saved as you type.
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => navigate(`/workout/${draft.splitKey}`)}
              className="flex-1 rounded-xl bg-amber-400 py-2.5 text-sm font-bold text-slate-950 active:scale-[0.99]"
            >
              Resume
            </button>
            <button
              type="button"
              onClick={() => {
                if (window.confirm('Discard the in-progress session?')) {
                  const targetKey = currentSplitDay?.key || splitKey;
                  startDraft(targetKey, true);
                }
              }}
              className="flex-1 rounded-xl border border-slate-600 py-2.5 text-sm font-bold text-slate-300 active:bg-slate-800"
            >
              Discard
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!draft) {
    return <div className="px-4 pt-5 text-sm text-slate-500">Starting session…</div>;
  }

  const onFinish = () => {
    if (isSubmitting) return;

    const hasSets = draft.exercises.some((ex) =>
      ex.sets.some(
        (s) => (Number(s.weight) || 0) > 0 || (Number(s.reps) || 0) > 0
      )
    );
    if (!hasSets && !draft.cardio) {
      window.alert('Log at least one set or cardio to finish the session.');
      return;
    }

    const warnings = findWeightTypoWarnings(draft.exercises, state.workoutHistory);
    if (!confirmWeightTypoWarnings(warnings, unit)) return;

    setIsSubmitting(true);
    const res = commitSession();
    if (res.ok) {
      navigate('/workouts');
    } else {
      setIsSubmitting(false);
      alert(res.reason || 'Failed to complete session.');
    }
  };

  const onDiscard = () => {
    if (window.confirm('Discard this session? Logged sets will be lost.')) {
      clearDraft();
      navigate('/workouts');
    }
  };

  const handleCopyPreviousWorkout = () => {
    if (!previousSplitSession) return;
    updateDraft((d) => ({
      ...d,
      exercises: mergePreviousWorkoutIntoDraft(d.exercises, previousSplitSession),
    }));
    setCopiedFeedback(true);
    setTimeout(() => setCopiedFeedback(false), 2500);
  };

  return (
    <div className="space-y-4 px-4 pt-3">
      <header className="sticky top-0 z-30 -mx-4 border-b border-slate-800 bg-slate-950/95 px-4 py-3 backdrop-blur">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => navigate('/workouts')}
            aria-label="Back to workouts"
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
            <h1 className="text-base font-extrabold text-slate-50">
              {draft.splitDay}
            </h1>
            <p className="text-[11px] text-slate-400">{formatLong(draft.date)}</p>
          </div>
          <span
            className={`w-16 text-right text-[11px] font-semibold transition-opacity ${
              savedFlash ? 'text-emerald-400 opacity-100' : 'opacity-0'
            }`}
          >
            Saved ✓
          </span>
        </div>
      </header>

      <RestTimer />

      {previousSplitSession && (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-900/70 px-3.5 py-2.5">
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-200">
              {copiedFeedback ? 'Copied previous lineup ✓' : 'Copy Previous Split Workout'}
            </p>
            <p className="truncate text-[10px] text-slate-400">
              Last {previousSplitSession.splitDay} ({formatShort(previousSplitSession.date)}) · keeps filled sets intact
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopyPreviousWorkout}
            className="shrink-0 rounded-xl border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-bold text-indigo-300 hover:bg-indigo-500/25 active:scale-95"
          >
            ↺ Copy Previous
          </button>
        </div>
      )}

      <SessionExerciseEditor
        exercises={draft.exercises}
        cardio={draft.cardio}
        workoutHistory={state.workoutHistory}
        unit={unit}
        onChangeExercises={(updater) =>
          updateDraft((d) => ({
            ...d,
            exercises:
              typeof updater === 'function' ? updater(d.exercises) : updater,
          }))
        }
        onChangeCardio={(cardioData) =>
          updateDraft((d) => ({ ...d, cardio: cardioData }))
        }
      />

      <div className="space-y-2 pt-1 pb-4">
        <button
          type="button"
          disabled={isSubmitting}
          onClick={onFinish}
          className="w-full rounded-2xl bg-emerald-500 py-4 text-base font-black text-slate-950 shadow-lg shadow-emerald-500/20 disabled:opacity-50 active:scale-[0.99]"
        >
          {isSubmitting ? 'Finishing…' : 'Finish Session'}
        </button>
        <button
          type="button"
          onClick={onDiscard}
          className="w-full rounded-2xl border border-slate-800 py-3 text-sm font-semibold text-slate-400 active:bg-slate-900"
        >
          Discard session
        </button>
      </div>
    </div>
  );
}
