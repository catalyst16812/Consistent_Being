import React, { useMemo, useState } from 'react';
import { CORE_LIFTS } from '../data/exercises.js';
import { useAppState } from '../context/AppStateContext.jsx';
import { normalizeExerciseKey, sameExerciseName, toCanonicalDisplayName } from '../utils/exerciseMatch.js';

export const FAVORITE_LINE_COLORS = [
  '#E05A2B', // terracotta
  '#2E7D5B', // sage green
  '#0284C7', // sky blue
  '#D97706', // warm amber
  '#7C3AED', // violet
  '#BE123C', // crimson
];

/**
 * Modal for picking up to 6 favorite exercises to plot together
 * on the Home Page multi-line progression chart.
 */
export default function FavoriteExercisesModal({ open, onClose }) {
  const {
    state,
    allExercises,
    toggleFavoriteExercise,
    setFavoriteExercises,
  } = useAppState();
  const [search, setSearch] = useState('');

  const favorites = state.userProfile?.favoriteExercises || CORE_LIFTS;

  // Track which exercises already have logged weighted sets
  const loggedKeys = useMemo(() => {
    const keys = new Set();
    (state.workoutHistory || []).forEach((s) => {
      s.exercises?.forEach((e) => {
        if (e.sets?.some((set) => Number(set.weight) > 0)) {
          keys.add(normalizeExerciseKey(e.name));
        }
      });
    });
    return keys;
  }, [state.workoutHistory]);

  // Combine allExercises + any historical name not in library, sorted with logged exercises first
  const candidates = useMemo(() => {
    const map = new Map();
    allExercises.forEach((ex) => {
      const key = normalizeExerciseKey(ex.name);
      if (!key || map.has(key)) return;
      map.set(key, {
        key,
        name: ex.name,
        isCustom: Boolean(ex.isCustom),
        hasLogs: loggedKeys.has(key),
      });
    });

    (state.workoutHistory || []).forEach((s) => {
      s.exercises?.forEach((e) => {
        const key = normalizeExerciseKey(e.name);
        if (!key || map.has(key)) return;
        map.set(key, {
          key,
          name: toCanonicalDisplayName(e.name, allExercises),
          isCustom: true,
          hasLogs: loggedKeys.has(key),
        });
      });
    });

    return Array.from(map.values()).sort((a, b) => {
      if (a.hasLogs !== b.hasLogs) return a.hasLogs ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [allExercises, loggedKeys, state.workoutHistory]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter((c) => c.name.toLowerCase().includes(q));
  }, [candidates, search]);

  if (!open) return null;

  const handleToggle = (name) => {
    const res = toggleFavoriteExercise(name);
    if (!res.ok && res.reason) {
      window.alert(res.reason);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/80 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-3xl border-t border-slate-700 bg-slate-900 p-5 pb-8 sm:rounded-3xl sm:border"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-700 sm:hidden" />

        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-slate-50">
              ★ Home Chart Favorites ({favorites.length}/6)
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Select exercises to overlay on your homepage strength graph
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-slate-800 p-1.5 text-slate-400 hover:text-slate-100"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        {/* Active Favorites Chips */}
        {favorites.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5 rounded-2xl border border-slate-800 bg-slate-950/60 p-2.5">
            {favorites.map((fav, idx) => {
              const color = FAVORITE_LINE_COLORS[idx % FAVORITE_LINE_COLORS.length];
              return (
                <button
                  key={fav}
                  type="button"
                  onClick={() => handleToggle(fav)}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/90 px-2 py-1 text-[11px] font-bold text-slate-100 hover:border-rose-500/50"
                  title="Tap to remove"
                >
                  <span
                    className="h-2 w-2 rounded-full shrink-0"
                    style={{ backgroundColor: color }}
                  />
                  <span className="max-w-[140px] truncate">{fav}</span>
                  <span className="text-slate-400">×</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Search + Reset */}
        <div className="mt-3 flex items-center gap-2">
          <input
            type="text"
            placeholder="Search exercises to star..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="flex-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setFavoriteExercises([...CORE_LIFTS])}
            className="shrink-0 rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-2 text-[11px] font-bold text-slate-300 hover:bg-slate-700"
          >
            Core 3
          </button>
        </div>

        {/* Selectable List */}
        <div className="mt-3 max-h-[42vh] space-y-1.5 overflow-y-auto pr-1">
          {filtered.map((item) => {
            const favIndex = favorites.findIndex((f) => sameExerciseName(f, item.name));
            const isStarred = favIndex >= 0;
            const color = isStarred
              ? FAVORITE_LINE_COLORS[favIndex % FAVORITE_LINE_COLORS.length]
              : null;

            return (
              <button
                key={item.key}
                type="button"
                onClick={() => handleToggle(item.name)}
                className={`flex w-full items-center justify-between rounded-xl border p-2.5 text-left transition ${
                  isStarred
                    ? 'border-amber-400/50 bg-amber-400/10'
                    : 'border-slate-800 bg-slate-800/40 hover:bg-slate-800'
                }`}
              >
                <div className="min-w-0 pr-2">
                  <div className="flex items-center gap-1.5">
                    {isStarred && (
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: color }}
                      />
                    )}
                    <p className="truncate text-xs font-bold text-slate-100">
                      {item.name}
                    </p>
                    {item.isCustom && (
                      <span className="shrink-0 rounded bg-indigo-500/25 px-1.5 py-0.2 text-[9px] font-bold uppercase text-indigo-300">
                        Custom
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[10px] text-slate-400">
                    {item.hasLogs ? 'Has logged weights' : 'No weighted logs yet'}
                  </p>
                </div>
                <span
                  className={`text-base font-black ${
                    isStarred ? 'text-amber-300' : 'text-slate-600'
                  }`}
                >
                  {isStarred ? '★' : '☆'}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
