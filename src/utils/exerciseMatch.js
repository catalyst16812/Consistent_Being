/**
 * Case-insensitive, whitespace-normalized helpers for matching and canonicalizing
 * exercise names across built-in exercises, custom exercises, ghosting, and history.
 */

/** Collapse repeated spaces and trim leading/trailing whitespace. */
export function cleanExerciseName(name) {
  return String(name || '').trim().replace(/\s+/g, ' ');
}

/** Normalized lookup key for case-insensitive comparison. */
export function normalizeExerciseKey(name) {
  return cleanExerciseName(name).toLowerCase();
}

/** True when two exercise names refer to the same movement ignoring case/spacing. */
export function sameExerciseName(a, b) {
  const keyA = normalizeExerciseKey(a);
  const keyB = normalizeExerciseKey(b);
  return Boolean(keyA && keyB && keyA === keyB);
}

/** Find a matching exercise object in any library list using normalized name matching. */
export function findExerciseInLibrary(name, library = []) {
  const targetKey = normalizeExerciseKey(name);
  if (!targetKey || !Array.isArray(library)) return null;
  return library.find((item) => normalizeExerciseKey(item?.name) === targetKey) || null;
}

/**
 * Return the canonical display name from a library if a case-insensitive match exists,
 * otherwise return the cleaned user-provided string.
 */
export function toCanonicalDisplayName(name, library = []) {
  const match = findExerciseInLibrary(name, library);
  if (match?.name) return match.name;
  return cleanExerciseName(name);
}
