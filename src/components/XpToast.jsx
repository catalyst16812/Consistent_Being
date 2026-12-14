import React, { useEffect, useState } from 'react';
import { useAppState } from '../context/AppStateContext.jsx';

// Floating feedback whenever XP is earned (session, target, snack, split week).
export default function XpToast() {
  const { lastXpEvent } = useAppState();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!lastXpEvent) return undefined;
    setVisible(true);
    const t = setTimeout(() => setVisible(false), 6000);
    return () => clearTimeout(t);
  }, [lastXpEvent]);

  if (!lastXpEvent || !visible) return null;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 z-[60] flex justify-center px-4"
      style={{ top: 'calc(env(safe-area-inset-top, 0px) + 0.75rem)' }}
    >
      <div className="w-full max-w-md rounded-2xl border border-emerald-500/40 bg-slate-900/95 p-4 shadow-2xl shadow-emerald-500/10 backdrop-blur">
        <p className="text-sm font-black text-emerald-300">
          +{lastXpEvent.total} XP earned
        </p>
        <ul className="mt-1.5 space-y-1">
          {lastXpEvent.lines.map((line, i) => {
            const isPR = line.startsWith('🏆');
            const isLevelUp = line.startsWith('Level up');
            return (
              <li
                key={i}
                className={
                  isPR
                    ? 'rounded-lg border border-amber-400/30 bg-amber-400/10 px-2 py-1 text-xs font-black text-amber-300'
                    : isLevelUp
                      ? 'text-xs font-black text-amber-300'
                      : 'text-xs text-slate-300'
                }
              >
                {line}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
