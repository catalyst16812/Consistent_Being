import React, { useMemo, useState } from 'react';
import { BADGE_DEFINITIONS } from '../utils/challengeUtils.js';
import { formatDateWithYear, toISODate } from '../utils/dates.js';

function formatUnlockedDate(unlockedAt) {
  if (!unlockedAt) return '';
  if (typeof unlockedAt === 'string' && /^\d{4}-\d{2}-\d{2}/.test(unlockedAt)) {
    return formatDateWithYear(unlockedAt.slice(0, 10));
  }
  const ts = Number(unlockedAt);
  if (Number.isFinite(ts) && ts > 0) {
    return formatDateWithYear(toISODate(new Date(ts)));
  }
  return '';
}

export default function BadgeTrophyCase({ badges = [], title = 'Trophy Case' }) {
  const [showLocked, setShowLocked] = useState(false);

  const { unlocked, locked } = useMemo(() => {
    const rawList = Array.isArray(badges) ? badges : [];
    const byId = new Map();

    for (const item of rawList) {
      if (!item?.id || byId.has(item.id)) continue;
      byId.set(item.id, item);
    }

    const defMap = new Map(BADGE_DEFINITIONS.map((def) => [def.id, def]));
    const unlockedItems = [];
    const lockedItems = [];

    for (const def of BADGE_DEFINITIONS) {
      const entry = byId.get(def.id);
      if (entry) {
        unlockedItems.push({
          id: def.id,
          name: entry.name || def.name,
          icon: entry.icon || def.icon,
          description: entry.description || def.description,
          unlockedAt: entry.unlockedAt || null,
        });
      } else {
        lockedItems.push(def);
      }
    }

    // Preserve any extra custom badges not in BADGE_DEFINITIONS
    for (const [id, entry] of byId.entries()) {
      if (!defMap.has(id)) {
        unlockedItems.push({
          id,
          name: entry.name || id,
          icon: entry.icon || '🏅',
          description: entry.description || '',
          unlockedAt: entry.unlockedAt || null,
        });
      }
    }

    return { unlocked: unlockedItems, locked: lockedItems };
  }, [badges]);

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-black text-slate-100">🏆 {title}</h3>
          <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-0.5 text-[10px] font-bold text-amber-300">
            {unlocked.length}/{BADGE_DEFINITIONS.length} unlocked
          </span>
        </div>

        {locked.length > 0 && (
          <button
            type="button"
            onClick={() => setShowLocked((prev) => !prev)}
            className="rounded-xl border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-bold text-slate-300 hover:bg-slate-700"
          >
            {showLocked ? 'Hide Locked' : 'Show Locked'}
          </button>
        )}
      </div>

      {unlocked.length === 0 ? (
        <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-center space-y-1">
          <p className="text-xl">🏅</p>
          <p className="text-xs font-bold text-slate-200">No badges unlocked yet</p>
          <p className="text-[11px] text-slate-400">
            Log workouts, build consistency streaks, and finish challenges to earn trophies.
          </p>
        </div>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-2.5">
          {unlocked.map((badge) => {
            const dateStr = formatUnlockedDate(badge.unlockedAt);
            return (
              <div
                key={badge.id}
                className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 space-y-1"
              >
                <div className="flex items-center gap-1.5">
                  <span className="text-lg">{badge.icon}</span>
                  <span className="text-xs font-black text-slate-100 leading-tight">
                    {badge.name}
                  </span>
                </div>
                <p className="text-[11px] text-slate-300 leading-snug">{badge.description}</p>
                {dateStr && (
                  <p className="text-[10px] font-semibold text-amber-300/90">
                    Unlocked {dateStr}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {showLocked && locked.length > 0 && (
        <div className="mt-3 grid grid-cols-2 gap-2.5">
          {locked.map((badge) => (
            <div
              key={badge.id}
              className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-1 opacity-60"
            >
              <div className="flex items-center gap-1.5">
                <span className="text-base">🔒</span>
                <span className="text-xs font-bold text-slate-300 leading-tight">
                  {badge.name}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 leading-snug">{badge.description}</p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
