import React, { useMemo } from 'react';
import { useAppState } from '../context/AppStateContext.jsx';

const SNOWFLAKES = Array.from({ length: 20 }, (_, i) => ({
  id: i,
  left: `${(i * 5.1 + (i % 3) * 2.3) % 98}%`,
  size: i % 4 === 0 ? 'text-xs' : i % 2 === 0 ? 'text-[10px]' : 'text-[8px]',
  duration: `${7 + (i % 6) * 1.6}s`,
  delay: `-${(i * 1.3) % 8}s`,
  opacity: i % 3 === 0 ? 0.55 : 0.35,
  char: i % 5 === 0 ? '❄' : '•',
}));

const FAIRY_LIGHTS = Array.from({ length: 14 }, (_, i) => ({
  id: i,
  color:
    i % 3 === 0
      ? 'bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.9)]'
      : i % 3 === 1
        ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]'
        : 'bg-emerald-400 shadow-[0_0_8px_rgba(34,197,94,0.9)]',
  delay: `${(i * 0.25) % 1.5}s`,
}));

export default function WinterOverlay() {
  const { state } = useAppState();

  const isChristmasActive = useMemo(() => {
    const now = new Date();
    const m = now.getMonth();
    const d = now.getDate();
    const isXmasSeason = m === 11 || (m === 0 && d <= 15);
    return isXmasSeason && !state?.userProfile?.christmasOptOut;
  }, [state?.userProfile?.christmasOptOut, state?.userProfile?.theme]);

  if (!isChristmasActive) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-50 overflow-hidden"
    >
      {/* Top Twinkling Fairy Lights */}
      <div className="mx-auto flex max-w-md justify-between px-3 pt-0.5">
        {FAIRY_LIGHTS.map((light) => (
          <span
            key={light.id}
            style={{ animationDelay: light.delay }}
            className={`cb-twinkle h-1.5 w-1.5 rounded-full ${light.color}`}
          />
        ))}
      </div>

      {/* Gentle Falling Snowflakes */}
      {SNOWFLAKES.map((flake) => (
        <span
          key={flake.id}
          style={{
            left: flake.left,
            animationDuration: flake.duration,
            animationDelay: flake.delay,
            opacity: flake.opacity,
          }}
          className={`cb-snowflake absolute -top-4 select-none text-white ${flake.size}`}
        >
          {flake.char}
        </span>
      ))}
    </div>
  );
}
