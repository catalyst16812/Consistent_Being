import React, { useMemo, useState } from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import { CORE_LIFTS, LIFT_SHORT } from '../data/exercises.js';
import { formatShort } from '../utils/dates.js';
import { sameExerciseName } from '../utils/exerciseMatch.js';
import { useAppState } from '../context/AppStateContext.jsx';
import FavoriteExercisesModal, { FAVORITE_LINE_COLORS } from './FavoriteExercisesModal.jsx';

/** Line chart of the max working weight per session for the user's favorite exercises. */
export default function StrengthChart({ history, unit = 'kg' }) {
  const { state } = useAppState();
  const [favoritesOpen, setFavoritesOpen] = useState(false);

  const favorites = useMemo(() => {
    const list = state.userProfile?.favoriteExercises;
    return Array.isArray(list) ? list : CORE_LIFTS;
  }, [state.userProfile?.favoriteExercises]);

  const data = useMemo(() => {
    if (favorites.length === 0) return [];
    const byDate = {};
    for (const session of history || []) {
      for (const favName of favorites) {
        const ex = session.exercises?.find((e) => sameExerciseName(e.name, favName));
        if (!ex?.sets?.length) continue;
        const max = Math.max(...ex.sets.map((s) => Number(s.weight) || 0));
        if (max <= 0) continue;
        byDate[session.date] = byDate[session.date] || {
          date: session.date,
          label: formatShort(session.date),
        };
        byDate[session.date][favName] = Math.max(byDate[session.date][favName] || 0, max);
      }
    }
    return Object.values(byDate).sort((a, b) => a.date.localeCompare(b.date));
  }, [history, favorites]);

  return (
    <>
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-200">
            Favorite Lifts{' '}
            <span className="font-normal text-slate-500">· max weight ({unit})</span>
          </h2>
          <button
            type="button"
            onClick={() => setFavoritesOpen(true)}
            className="shrink-0 rounded-xl border border-amber-400/40 bg-amber-400/10 px-2.5 py-1 text-[11px] font-bold text-amber-300 hover:bg-amber-400/20 active:scale-95"
          >
            ★ Favorites ({favorites.length})
          </button>
        </div>

        {favorites.length === 0 ? (
          <p className="mt-3 text-xs text-slate-400">
            No favorite exercises selected. Tap <strong className="text-amber-300">★ Favorites</strong> above to pin exercises to this graph.
          </p>
        ) : data.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">
            Log working weights for any starred exercise ({favorites.map((f) => LIFT_SHORT[f] || f).join(', ')}) or tap{' '}
            <button
              type="button"
              onClick={() => setFavoritesOpen(true)}
              className="font-bold text-amber-300 underline"
            >
              ★ Favorites
            </button>{' '}
            to choose exercises you track.
          </p>
        ) : (
          <div className="mt-2 h-56">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--cb-chart-grid)" />
                <XAxis
                  dataKey="label"
                  tick={{ fill: 'var(--cb-chart-tick)', fontSize: 11 }}
                  axisLine={{ stroke: 'var(--cb-chart-axis)' }}
                  tickLine={false}
                />
                <YAxis
                  domain={['auto', 'auto']}
                  tick={{ fill: 'var(--cb-chart-tick)', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={44}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--cb-tooltip-bg)',
                    border: '1px solid var(--cb-tooltip-border)',
                    borderRadius: 12,
                    fontSize: 12,
                    color: 'var(--cb-tooltip-text)',
                  }}
                  labelStyle={{ color: 'var(--cb-tooltip-text)' }}
                  formatter={(value, name) => [
                    `${value} ${unit}`,
                    LIFT_SHORT[name] || name,
                  ]}
                />
                <Legend
                  formatter={(value) => (
                    <span style={{ color: 'var(--cb-chart-tick)', fontSize: 11 }}>
                      {LIFT_SHORT[value] || value}
                    </span>
                  )}
                />
                {favorites.map((favName, idx) => {
                  const strokeColor = FAVORITE_LINE_COLORS[idx % FAVORITE_LINE_COLORS.length];
                  return (
                    <Line
                      key={favName}
                      type="monotone"
                      dataKey={favName}
                      stroke={strokeColor}
                      strokeWidth={2}
                      dot={{ r: 3, fill: strokeColor, strokeWidth: 0 }}
                      activeDot={{ r: 5 }}
                      connectNulls
                    />
                  );
                })}
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      <FavoriteExercisesModal
        open={favoritesOpen}
        onClose={() => setFavoritesOpen(false)}
      />
    </>
  );
}
