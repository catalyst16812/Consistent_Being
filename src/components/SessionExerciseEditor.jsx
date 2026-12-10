import React, { useEffect, useRef, useState } from 'react';
import { getGhost } from '../utils/ghost.js';
import { makeExerciseUid, reorderArray } from '../utils/sessionUtils.js';
import ExerciseRow from './ExerciseRow.jsx';
import ExerciseSwapModal from './ExerciseSwapModal.jsx';
import AddExerciseModal from './AddExerciseModal.jsx';
import CardioLogger from './CardioLogger.jsx';

/**
 * Shared editable exercise list + add/swap modals + cardio finisher used by both
 * ActiveWorkoutView (live sessions) and EditSessionView (editing past sessions).
 * Supports touch & mouse Pointer Events drag reordering via each card's grip handle.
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
  const [dragState, setDragState] = useState(null); // { dragIndex, hoverIndex, offsetY }

  const rowRefs = useRef([]);
  const dragSessionRef = useRef(null);
  const dragCleanupRef = useRef(null);

  useEffect(() => () => {
    if (dragCleanupRef.current) dragCleanupRef.current();
  }, []);

  const handleGripPointerDown = (index, e) => {
    if (exercises.length < 2) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();

    if (dragCleanupRef.current) dragCleanupRef.current();

    const rects = rowRefs.current
      .slice(0, exercises.length)
      .map((el) => (el ? el.getBoundingClientRect() : null));

    const startY = e.clientY;
    dragSessionRef.current = {
      dragIndex: index,
      hoverIndex: index,
      startY,
      rects,
    };
    setDragState({ dragIndex: index, hoverIndex: index, offsetY: 0 });

    const onPointerMove = (moveEvt) => {
      const ds = dragSessionRef.current;
      if (!ds) return;
      const offsetY = moveEvt.clientY - ds.startY;
      const currentY = moveEvt.clientY;

      let nextHover = ds.dragIndex;
      for (let idx = 0; idx < ds.rects.length; idx += 1) {
        const rect = ds.rects[idx];
        if (!rect) continue;
        const mid = rect.top + rect.height / 2;
        if (idx < ds.dragIndex && currentY < mid) {
          nextHover = Math.min(nextHover, idx);
        } else if (idx > ds.dragIndex && currentY > mid) {
          nextHover = Math.max(nextHover, idx);
        }
      }

      ds.hoverIndex = nextHover;
      setDragState({
        dragIndex: ds.dragIndex,
        hoverIndex: nextHover,
        offsetY,
      });
    };

    const detach = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      dragCleanupRef.current = null;
    };

    const onPointerUp = () => {
      detach();
      const ds = dragSessionRef.current;
      dragSessionRef.current = null;
      setDragState(null);
      if (ds && ds.hoverIndex !== ds.dragIndex) {
        onChangeExercises((prev) => reorderArray(prev, ds.dragIndex, ds.hoverIndex));
      }
    };

    const onPointerCancel = () => {
      detach();
      dragSessionRef.current = null;
      setDragState(null);
    };

    dragCleanupRef.current = onPointerCancel;
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
  };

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
        _uid: makeExerciseUid(),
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
        {exercises.map((ex, i) => {
          const isDragging = dragState?.dragIndex === i;
          const isDropTarget =
            dragState !== null &&
            dragState.dragIndex !== i &&
            dragState.hoverIndex === i;

          return (
            <ExerciseRow
              key={ex._uid || `${ex.name}-${i}`}
              cardRef={(el) => {
                rowRefs.current[i] = el;
              }}
              dragHandleProps={
                exercises.length > 1
                  ? { onPointerDown: (e) => handleGripPointerDown(i, e) }
                  : null
              }
              isDragging={isDragging}
              isDropTarget={isDropTarget}
              dragOffsetY={isDragging ? dragState.offsetY : 0}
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
          );
        })}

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
