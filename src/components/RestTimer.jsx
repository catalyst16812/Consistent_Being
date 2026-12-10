import React, { useEffect, useRef, useState } from 'react';

const DEFAULT_SECONDS = 90;
const STEP_SECONDS = 30;
const STORAGE_KEY = 'cb_rest_seconds';

function loadSavedDuration() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return DEFAULT_SECONDS;
    const num = Number(raw);
    return Number.isFinite(num) && num >= 0 ? num : DEFAULT_SECONDS;
  } catch {
    return DEFAULT_SECONDS;
  }
}

function vibrate(pattern) {
  try {
    if (navigator.vibrate) navigator.vibrate(pattern);
  } catch {
    /* no haptics available (desktop) */
  }
}

function beep(ctx) {
  if (!ctx) return;
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.25, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.55);
  } catch {
    /* audio blocked */
  }
}

/**
 * Adjustable rest countdown with -/+ 30s stepper buttons (clamped at 0)
 * and a tap-to-start timer readout with visual, haptic, and audio feedback.
 */
export default function RestTimer() {
  const [duration, setDuration] = useState(loadSavedDuration);
  const [running, setRunning] = useState(null); // { endAt, total }
  const [remaining, setRemaining] = useState(0);
  const [flash, setFlash] = useState(false);
  const audioRef = useRef(null);
  const flashTimer = useRef(null);

  useEffect(() => {
    if (!running) return undefined;
    const compute = () =>
      Math.max(0, Math.ceil((running.endAt - Date.now()) / 1000));
    setRemaining(compute());

    const finish = () => {
      setRunning(null);
      setFlash(true);
      vibrate([120, 60, 120, 60, 240]);
      beep(audioRef.current);
      clearTimeout(flashTimer.current);
      flashTimer.current = setTimeout(() => setFlash(false), 2500);
    };

    const id = setInterval(() => {
      if (compute() <= 0) finish();
      else setRemaining(compute());
    }, 250);
    return () => clearInterval(id);
  }, [running]);

  useEffect(() => () => clearTimeout(flashTimer.current), []);

  const adjustDuration = (delta) => {
    if (running) {
      const nextEndAt = running.endAt + delta * 1000;
      const nextRemaining = Math.max(0, Math.ceil((nextEndAt - Date.now()) / 1000));
      if (nextRemaining <= 0) {
        setRunning(null);
        setRemaining(0);
      } else {
        setRunning({ endAt: nextEndAt, total: Math.max(running.total, nextRemaining) });
        setRemaining(nextRemaining);
      }
      return;
    }

    setDuration((prev) => {
      const next = Math.max(0, prev + delta);
      try {
        window.localStorage.setItem(STORAGE_KEY, String(next));
      } catch {
        /* no-op */
      }
      return next;
    });
  };

  const start = () => {
    if (running || duration <= 0) return;
    try {
      if (!audioRef.current) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx) audioRef.current = new Ctx();
      }
      if (audioRef.current?.state === 'suspended') {
        audioRef.current.resume().catch(() => {});
      }
    } catch {
      /* no audio */
    }
    setFlash(false);
    setRunning({
      endAt: Date.now() + duration * 1000,
      total: duration,
    });
    setRemaining(duration);
  };

  const cancel = () => {
    setRunning(null);
    setRemaining(0);
  };

  const displayedSeconds = running ? remaining : duration;
  const mm = Math.floor(displayedSeconds / 60);
  const ss = String(displayedSeconds % 60).padStart(2, '0');

  return (
    <section
      className={`rounded-2xl border p-3 transition-colors ${
        flash
          ? 'animate-pulse border-emerald-400 bg-emerald-500/15'
          : running
            ? 'border-amber-400/50 bg-slate-900/70'
            : 'border-slate-800 bg-slate-900/70'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
          Rest Timer
        </span>
        {flash && (
          <span className="text-xs font-black text-emerald-300">
            Rest done — next set!
          </span>
        )}
        {running && !flash && (
          <button
            type="button"
            onClick={cancel}
            className="text-xs font-semibold text-slate-400 hover:text-rose-300 active:text-rose-400"
          >
            Cancel
          </button>
        )}
      </div>

      <div className="mt-2 grid grid-cols-[4.5rem_1fr_4.5rem] items-center gap-2">
        <button
          type="button"
          disabled={displayedSeconds <= 0}
          onClick={() => adjustDuration(-STEP_SECONDS)}
          aria-label="Decrease rest timer by 30 seconds"
          className="flex h-12 flex-col items-center justify-center rounded-xl border border-slate-700 bg-slate-800/80 text-slate-200 transition hover:bg-slate-700 disabled:opacity-35 active:scale-95"
        >
          <span className="text-base font-black leading-none">−</span>
          <span className="mt-0.5 text-[10px] font-bold text-slate-400">30s</span>
        </button>

        <button
          type="button"
          disabled={Boolean(running) || duration <= 0}
          onClick={start}
          aria-label={running ? 'Rest timer running' : `Start ${mm}:${ss} rest timer`}
          className={`flex h-12 flex-col items-center justify-center rounded-xl border transition ${
            running
              ? 'border-amber-400/40 bg-amber-400/10 cursor-default'
              : duration <= 0
                ? 'border-slate-800 bg-slate-900/50 opacity-50 cursor-not-allowed'
                : flash
                  ? 'border-emerald-400/50 bg-emerald-500/20 active:scale-[0.98]'
                  : 'border-slate-700 bg-slate-800/90 hover:border-emerald-500/50 hover:bg-slate-800 active:scale-[0.98]'
          }`}
        >
          <span
            className={`text-2xl font-black tabular-nums leading-none ${
              running
                ? 'text-amber-300'
                : flash
                  ? 'text-emerald-300'
                  : 'text-slate-50'
            }`}
          >
            {mm}:{ss}
          </span>
          <span className="mt-0.5 text-[10px] font-semibold text-slate-400">
            {running ? 'Running' : duration > 0 ? 'Tap timer to start' : 'Add time (+30s)'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => adjustDuration(STEP_SECONDS)}
          aria-label="Increase rest timer by 30 seconds"
          className="flex h-12 flex-col items-center justify-center rounded-xl border border-slate-700 bg-slate-800/80 text-slate-200 transition hover:bg-slate-700 active:scale-95"
        >
          <span className="text-base font-black leading-none">+</span>
          <span className="mt-0.5 text-[10px] font-bold text-slate-400">30s</span>
        </button>
      </div>
    </section>
  );
}
