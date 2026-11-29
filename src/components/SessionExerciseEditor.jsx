import React, { useState } from 'react';
import { getGhost } from '../utils/ghost.js';
import ExerciseRow from './ExerciseRow.jsx';
import ExerciseSwapModal from './ExerciseSwapModal.jsx';
import AddExerciseModal from './AddExerciseModal.jsx';
import CardioLogger from './CardioLogger.jsx';

/**
 * Shared editable exercise list + add/swap modals + cardio finisher used by both
 * ActiveWorkoutView (live sessions) and EditSessionView (editing past sessions).
 */
export default function SessionExerciseEditor({
  exercises = [],
  cardio = null,
  workoutHistory = [],
  unit = 'kg',
  onChangeExercises,
  onChangeCardio,
}) {
  const [swapIndex, setSwapIndex] = useState(null);
  const [addExerciseOpen, setAddExerciseOpen] = useState(false);

  const handleSetChange = (exIdx, setNumber, field, value) => {
    onChangeExercises((prev) =>
      prev.map((e, j) =>
        j === exIdx
          ? {
              ...e,
              sets: e.sets.map((s) =>
                s.setNumber === setNumber ? { ...s, [field]: value } : s
              ),
            }
          : e
      )
    );
  };

  const handleAddSet = (exIdx) => {
    onChangeExercises((prev) =>
      prev.map((e, j) =>
        j === exIdx && e.sets.length < 6
          ? {
              ...e,
              sets: [
                ...e.sets,
                {
                  setNumber: e.sets.length + 1,
                  weight: '',
                  reps: '',
                },
              ],
            }
          : e
      )
    );
  };

  const handleRemoveSet = (exIdx, setNumber) => {
    onChangeExercises((prev) =>
      prev.map((e, j) =>
        j === exIdx
          ? {
              ...e,
              sets: e.sets
                .filter((s) => s.setNumber !== setNumber)
                .map((s, k) => ({ ...s, setNumber: k + 1 })),
            }
          : e
      )
    );
  };

  const handleRemoveExercise = (exIdx, name) => {
    if (window.confirm(`Remove "${name}" from this workout?`)) {
      onChangeExercises((prev) => prev.filter((_, j) => j !== exIdx));
    }
  };

  const handleFillGhost = (exIdx, ghost) => {
    if (!ghost) return;
    onChangeExercises((prev) =>
      prev.map((e, j) => {
        if (j !== exIdx) return e;
        const hasAnyBlank = e.sets.some(
          (s) =>
            String(s.weight ?? '').trim() === '' ||
            String(s.reps ?? '').trim() === ''
        );
        return {
          ...e,
          sets: e.sets.map((s) => {
            const blankW = String(s.weight ?? '').trim() === '';
            const blankR = String(s.reps ?? '').trim() === '';
            const nextW =
              blankW || !hasAnyBlank
                ? ghost.weight > 0
                  ? String(ghost.weight)
                  : ''
                : s.weight;
            const nextR =
              blankR || !hasAnyBlank
                ? ghost.reps > 0
                  ? String(ghost.reps)
                  : ''
                : s.reps;
            return { ...s, weight: nextW, reps: nextR };
          }),
        };
      })
    );
  };

  const handleAddNewExercise = ({ name, targetReps, sets }) => {
    onChangeExercises((prev) => [
      ...prev,
      {
        name,
        originalName: name,
        targetReps,
        sets: Array.from({ length: sets }, (_, idx) => ({
          setNumber: idx + 1,
          weight: '',
          reps: '',
        })),
      },
    ]);
  };

  return (
    <>
      <div className="space-y-3">
        {exercises.map((ex, i) => (
          <ExerciseRow
            key={`${ex.name}-${i}`}
            exercise={ex}
            unit={unit}
            workoutHistory={workoutHistory}
            ghost={getGhost(ex.name, workoutHistory, ex.targetReps)}
            onSetChange={(setNumber, field, value) =>
              handleSetChange(i, setNumber, field, value)
            }
            onAddSet={() => handleAddSet(i)}
            onRemoveSet={(setNumber) => handleRemoveSet(i, setNumber)}
            onRemoveExercise={() => handleRemoveExercise(i, ex.name)}
            onSwap={() => setSwapIndex(i)}
            onFillGhost={(ghost) => handleFillGhost(i, ghost)}
          />
        ))}

        {/* Add new exercise button */}
        <button
          type="button"
          onClick={() => setAddExerciseOpen(true)}
          className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate-800 bg-slate-900/40 py-3 text-xs font-bold text-slate-300 transition hover:border-emerald-500/50 hover:bg-slate-900/80 hover:text-emerald-300 active:scale-[0.99]"
        >
          <span className="text-base leading-none">+</span> Add Exercise to this Session
        </button>
      </div>

      {/* Cardio Finisher Section (0 XP) */}
      <CardioLogger
        key={cardio ? 'has-cardio' : 'no-cardio'}
        unit={unit === 'lbs' ? 'miles' : 'km'}
        initialData={cardio}
        onSave={onChangeCardio}
      />

      {/* Exercise Swap Modal */}
      <ExerciseSwapModal
        open={swapIndex !== null}
        currentName={swapIndex !== null && exercises[swapIndex] ? exercises[swapIndex].name : ''}
        originalName={
          swapIndex !== null && exercises[swapIndex]
            ? exercises[swapIndex].originalName || exercises[swapIndex].name
            : ''
        }
        onClose={() => setSwapIndex(null)}
        onSelect={(name) => {
          const i = swapIndex;
          onChangeExercises((prev) =>
            prev.map((e, j) => (j === i ? { ...e, name } : e))
          );
          setSwapIndex(null);
        }}
      />

      {/* Add New Exercise Modal */}
      <AddExerciseModal
        open={addExerciseOpen}
        onClose={() => setAddExerciseOpen(false)}
        onAdd={handleAddNewExercise}
      />
    </>
  );
}
