/** Pure zero-dependency helpers for onboarding & persistent sign-in banner gating. */

export const ONBOARDING_SEEN_KEY = 'cb_onboarding_seen';

/**
 * Determine whether the first-launch onboarding modal should be shown.
 * Shown only after auth state settles, while signed out, not yet dismissed,
 * and on devices without meaningful existing local data.
 */
export function shouldShowOnboarding({
  authUser = null,
  authReady = false,
  onboardingDismissed = false,
  hasMeaningfulLocal = false,
} = {}) {
  return Boolean(authReady && !authUser && !onboardingDismissed && !hasMeaningfulLocal);
}

/**
 * Determine whether the persistent top sign-in banner should be visible.
 * Shown whenever Firebase is configured, auth is ready, and the user is signed out.
 */
export function shouldShowSignInBanner({
  isFirebaseConfigured = false,
  authReady = false,
  authUser = null,
} = {}) {
  return Boolean(isFirebaseConfigured && authReady && !authUser);
}

function resolveStorage(storage) {
  if (storage && typeof storage.getItem === 'function') return storage;
  if (typeof window !== 'undefined' && window?.localStorage) {
    return window.localStorage;
  }
  return null;
}

/** Read whether the user has already dismissed or completed onboarding. */
export function isOnboardingSeen(storage = null) {
  try {
    const target = resolveStorage(storage);
    if (!target) return false;
    const val = target.getItem(ONBOARDING_SEEN_KEY);
    return val === '1' || val === 'true';
  } catch {
    return false;
  }
}

/** Persist onboarding completion/dismissal flag safely. */
export function markOnboardingSeen(storage = null) {
  try {
    const target = resolveStorage(storage);
    if (!target || typeof target.setItem !== 'function') return false;
    target.setItem(ONBOARDING_SEEN_KEY, '1');
    return true;
  } catch {
    return false;
  }
}
