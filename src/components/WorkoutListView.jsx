import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppState } from '../context/AppStateContext.jsx';
import { todayISO, formatLong } from '../utils/dates.js';
import { getGhost } from '../utils/ghost.js';
import DayCard from './DayCard.jsx';

export default function WorkoutListView() {
  const { state, activeSplit, clearDraft, markAttendance, unmarkAttendance } = useAppState();
  const navigate = useNavigate();
  const today = todayISO();
  const unit = state.userProfile?.unit || 'kg';
  const [expandedSession, setExpandedSession] = useState(null);
  const [historySearch, setHistorySearch] = useState('');
  const [showAllHistory, setShowAllHistory] = useState(false);

  const isAttendedToday = (state.attendanceHistory || []).some((a) => a.date === today);
  const importedFrom =
    state.userProfile?.activeSplitKey === 'custom'
      ? state.userProfile?.importedSplitFrom
      : null;
  const importedSourceLabel = importedFrom
    ? importedFrom.handle
      ? `@${String(importedFrom.handle).replace(/^@/, '')}`
      : importedFrom.displayName || 'a friend'
    : null;

  const sortedHistory = [...state.workoutHistory].sort((a, b) =>
    b.date.localeCompare(a.date) || b.sessionId.localeCompare(a.sessionId)
  );

  const filteredHistory = historySearch.trim()
    ? sortedHistory.filter((s) => {
        const q = historySearch.toLowerCase();
        return (
          s.splitDay?.toLowerCase().includes(q) ||
          s.date?.includes(q) ||
          s.exercises?.some((e) => e.name.toLowerCase().includes(q))
        );
      })
    : sortedHistory;

  const visibleHistory = showAllHistory ? filteredHistory : filteredHistory.slice(0, 15);

  return (
    <div className="space-y-5 px-4 pt-5 pb-8">
      <header>
        <h1 className="text-2xl font-black text-slate-50">{activeSplit.length}-Day Split</h1>
        <p className="mt-0.5 text-xs text-slate-400">
          {formatLong(today)} — select a workout day
        </p>
        {importedSourceLabel && (
          <span className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-sky-300">
            Imported from {importedSourceLabel}
          </span>
        )}
      </header>

      {/* In-Progress Session Notification Banner */}
      {state.activeDraft && (
        <div className="rounded-2xl border border-amber-400/40 bg-amber-400/10 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[10px] font-black uppercase tracking-wider text-amber-300">
                In-Progress Session
              </p>
              <p className="text-sm font-bold text-slate-100">
                {state.activeDraft.splitDay}
              </p>
              <p className="text-[11px] text-amber-200/70">
                {formatLong(state.activeDraft.date)}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => navigate(`/workout/${state.activeDraft.splitKey}`)}
                className="rounded-xl bg-amber-400 px-3 py-1.5 text-xs font-bold text-slate-950 active:scale-95"
              >
                Resume
              </button>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('Discard the in-progress session?')) {
                    clearDraft();
                  }
                }}
                className="rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-slate-700 active:scale-95"
              >
                Discard
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="space-y-3">
        {activeSplit.map((split) => {
          const firstExercise = (split.exercises || [])[0];
          const ghost = firstExercise ? getGhost(firstExercise.name, state.workoutHistory) : null;
          const loggedToday = state.workoutHistory.some(
            (s) => s.date === today && s.splitDay === split.label
          );
          const inProgress = state.activeDraft?.splitKey === split.key;
          return (
            <DayCard
              key={split.key}
              split={split}
              ghost={ghost}
              firstExerciseName={firstExercise?.name || ''}
              loggedToday={loggedToday}
              inProgress={inProgress}
              onOpen={() => navigate(`/workout/${split.key}`)}
            />
          );
        })}
      </div>

      {/* Quick Gym Attendance Action */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-3.5 transition">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-violet-500/30 bg-violet-500/15 text-base">
              📍
            </span>
            <div>
              <p className="text-xs font-black text-slate-100">
                {isAttendedToday ? 'Gym Attendance Logged' : 'Quick Attendance'}
              </p>
              <p className="text-[11px] text-slate-400">
                {isAttendedToday
                  ? 'Presence recorded for today ✓ (+15 XP awarded)'
                  : 'At the gym but not logging sets today? Record attendance.'}
              </p>
            </div>
          </div>
          {isAttendedToday ? (
            <button
              type="button"
              onClick={() => unmarkAttendance(today)}
              className="shrink-0 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-400 hover:text-slate-200 active:scale-95"
            >
              Undo
            </button>
          ) : (
            <button
              type="button"
              onClick={() => markAttendance(today)}
              className="shrink-0 rounded-xl border border-violet-500/40 bg-violet-500/20 px-3.5 py-1.5 text-xs font-bold text-violet-300 hover:bg-violet-500/30 active:scale-95"
            >
              Mark Attended
            </button>
          )}
        </div>
      </div>

      {/* Past Workout History & Log Management */}
      <section className="mt-8 pt-4 border-t border-slate-800">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-extrabold text-slate-200">Session History</h2>
          <span className="text-xs font-semibold text-slate-400">
            {state.workoutHistory.length} logged
          </span>
        </div>

        {sortedHistory.length === 0 ? (
          <p className="mt-3 rounded-2xl border border-slate-800 bg-slate-900/50 p-4 text-center text-xs text-slate-500">
            No completed workouts yet. Choose a split above to log your first session!
          </p>
        ) : (
          <div className="mt-3 space-y-2.5">
            {sortedHistory.length > 5 && (
              <input
                type="text"
                placeholder="Search history by split, date, or exercise..."
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            )}
            {visibleHistory.length === 0 ? (
              <p className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-center text-xs text-slate-500">
                No sessions match &quot;{historySearch}&quot;.
              </p>
            ) : (
              visibleHistory.map((session) => {
              const isExpanded = expandedSession === session.sessionId;
              const totalVolume = session.exercises.reduce(
                (sum, ex) =>
                  sum +
                  ex.sets.reduce((x, s) => x + (Number(s.weight) || 0) * (Number(s.reps) || 0), 0),
                0
              );

              return (
                <div
                  key={session.sessionId}
                  className="rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5 transition"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div
                      className="flex-1 cursor-pointer"
                      onClick={() =>
                        setExpandedSession(isExpanded ? null : session.sessionId)
                      }
                    >
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-black text-slate-100">
                          {session.splitDay}
                        </h3>
                        <span className="text-[11px] text-slate-400">
                          {formatLong(session.date)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-400">
                        {session.exercises.length} exercises · {Math.round(totalVolume)} {unit} volume
                        {session.cardio && ` · ${session.cardio.duration}m cardio`}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => navigate(`/session/edit/${session.sessionId}`)}
                        className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-bold text-amber-300 hover:bg-amber-500/20"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedSession(isExpanded ? null : session.sessionId)
                        }
                        className="rounded-lg bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-300 hover:bg-slate-700"
                      >
                        {isExpanded ? 'Hide' : 'Details'}
                      </button>
                    </div>
                  </div>

                  {/* Expanded Session Breakdown */}
                  {isExpanded && (
                    <div className="mt-3 border-t border-slate-800/80 pt-3 space-y-2">
                      {session.exercises.map((ex, idx) => (
                        <div key={idx} className="rounded-xl bg-slate-800/40 p-2.5">
                          <p className="text-xs font-bold text-slate-200">{ex.name}</p>
                          <div className="mt-1 flex flex-wrap gap-1.5">
                            {ex.sets.map((s) => (
                              <span
                                key={s.setNumber}
                                className="rounded-md border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-300"
                              >
                                S{s.setNumber}: {s.weight > 0 ? `${s.weight} ${unit} × ` : ''}{s.reps} reps
                              </span>
                            ))}
                          </div>
                        </div>
                      ))}

                      {session.cardio && (
                        <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-2.5">
                          <p className="text-xs font-bold text-sky-200">
                            Cardio: {session.cardio.type}
                          </p>
                          <p className="text-[11px] text-sky-300/80">
                            {session.cardio.duration} mins
                            {session.cardio.distance ? ` · ${session.cardio.distance} ${unit === 'lbs' ? 'mi' : 'km'}` : ''}
                            {session.cardio.intensity ? ` · ${session.cardio.intensity} Intensity` : ''}
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
            )}
            {filteredHistory.length > 15 && (
              <button
                type="button"
                onClick={() => setShowAllHistory((v) => !v)}
                className="w-full rounded-xl border border-slate-800 bg-slate-900/60 py-2.5 text-xs font-bold text-slate-300 hover:bg-slate-800"
              >
                {showAllHistory
                  ? 'Show recent 15'
                  : `Show all (${filteredHistory.length} sessions)`}
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
