import React, { useState } from 'react';
import { useAppState } from '../context/AppStateContext.jsx';
import { getEquipmentEmoji, getTypeEmoji } from '../data/exercises.js';

/**
 * Manager modal for user's persistent custom exercises:
 * - Add new custom movements directly to the library
 * - Rename or merge custom exercise names across all workout history
 * - Remove unused custom entries from the selectable catalog
 */
export default function CustomExercisesModal({ open, onClose }) {
  const {
    state,
    addCustomExercise,
    deleteCustomExercise,
    renameExerciseInHistory,
  } = useAppState();

  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState('isolation');
  const [newEquipment, setNewEquipment] = useState('Dumbbell');
  const [newMuscle, setNewMuscle] = useState('Forearms');
  const [editingName, setEditingName] = useState(null);
  const [renameValue, setRenameValue] = useState('');

  if (!open) return null;

  const customList = state.customExercises || [];

  const handleAdd = (e) => {
    e.preventDefault();
    if (!newName.trim()) return;
    addCustomExercise({
      name: newName,
      type: newType,
      equipment: newEquipment,
      primaryMuscle: newMuscle,
    });
    setNewName('');
  };

  const handleStartRename = (exName) => {
    setEditingName(exName);
    setRenameValue(exName);
  };

  const handleConfirmRename = (oldName) => {
    const trimmed = renameValue.trim();
    if (!trimmed) return;
    renameExerciseInHistory([oldName], trimmed);
    setEditingName(null);
    setRenameValue('');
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

        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-extrabold text-slate-50">
              Custom Exercises ({customList.length})
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Manage, rename, or merge your custom movements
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

        {/* Add Custom Exercise Inline Form */}
        <form onSubmit={handleAdd} className="mt-4 rounded-2xl border border-slate-800 bg-slate-950/60 p-3 space-y-2.5">
          <p className="text-[11px] font-bold uppercase text-slate-400">
            Add Custom Movement
          </p>
          <input
            type="text"
            placeholder="e.g. Reverse Grip Wrist Curls"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
          />
          <div className="grid grid-cols-3 gap-1.5">
            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value)}
              className="rounded-xl border border-slate-700 bg-slate-800 px-2 py-1.5 text-[11px] font-bold text-slate-200"
            >
              <option value="isolation">Isolation</option>
              <option value="compound">Compound</option>
            </select>
            <select
              value={newEquipment}
              onChange={(e) => setNewEquipment(e.target.value)}
              className="rounded-xl border border-slate-700 bg-slate-800 px-2 py-1.5 text-[11px] font-bold text-slate-200"
            >
              {['Dumbbell', 'Barbell', 'Cable', 'Machine', 'Bodyweight', 'Other'].map((eq) => (
                <option key={eq} value={eq}>{eq}</option>
              ))}
            </select>
            <select
              value={newMuscle}
              onChange={(e) => setNewMuscle(e.target.value)}
              className="rounded-xl border border-slate-700 bg-slate-800 px-2 py-1.5 text-[11px] font-bold text-slate-200"
            >
              {['Forearms', 'Chest', 'Back', 'Shoulders', 'Biceps', 'Triceps', 'Legs', 'Core', 'Target Muscle'].map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            className="w-full rounded-xl bg-emerald-500 py-2 text-xs font-black text-slate-950 hover:bg-emerald-400 active:scale-[0.99]"
          >
            + Save to Library
          </button>
        </form>

        {/* Existing Custom Exercises */}
        <div className="mt-4 space-y-2">
          {customList.length === 0 ? (
            <p className="rounded-xl border border-slate-800 bg-slate-950/40 p-4 text-center text-xs text-slate-500">
              No custom exercises yet. Any custom exercises you create during workouts will appear here automatically.
            </p>
          ) : (
            customList.map((ex) => {
              const isEditing = editingName === ex.name;
              return (
                <div
                  key={ex.name}
                  className="rounded-xl border border-slate-800 bg-slate-800/40 p-3"
                >
                  {isEditing ? (
                    <div className="space-y-2">
                      <input
                        type="text"
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        className="w-full rounded-lg border border-indigo-500/60 bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-slate-100 focus:outline-none"
                      />
                      <p className="text-[10px] text-slate-400">
                        Renaming updates all past sessions &amp; merges with matching exercises.
                      </p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => handleConfirmRename(ex.name)}
                          className="rounded-lg bg-emerald-500 px-3 py-1 text-xs font-bold text-slate-950"
                        >
                          Save Rename / Merge
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingName(null)}
                          className="rounded-lg bg-slate-700 px-3 py-1 text-xs font-semibold text-slate-300"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-black text-slate-100">
                          {ex.name}
                        </p>
                        <p className="mt-0.5 text-[10px] text-slate-400">
                          {getTypeEmoji(ex.type)} {ex.type} · {getEquipmentEmoji(ex.equipment)} {ex.equipment} · {(ex.primaryMuscles || []).join(', ')}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleStartRename(ex.name)}
                          className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[10px] font-bold text-slate-300 hover:bg-slate-700"
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`Remove "${ex.name}" from your selectable library? (Existing workout history will remain intact.)`)) {
                              deleteCustomExercise(ex.name);
                            }
                          }}
                          className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[10px] font-bold text-rose-300 hover:bg-rose-500/20"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
