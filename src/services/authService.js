import { signInWithPopup, signOut } from 'firebase/auth';
import { firebaseAuth, googleProvider, isFirebaseConfigured } from './firebase.js';

/** Convert raw Firebase Auth error codes into friendly user messages. */
export function formatAuthError(err) {
  const code = err?.code || '';
  switch (code) {
    case 'auth/network-request-failed':
      return 'You appear to be offline. Connect to the internet to sign in — your local workouts stay safe offline.';
    case 'auth/popup-closed-by-user':
      return 'Sign-in window was closed before completing.';
    case 'auth/cancelled-popup-request':
      return 'Sign-in request was cancelled. Please try again.';
    case 'auth/popup-blocked':
      return 'Pop-up was blocked by the browser. Please allow pop-ups for this site and try again.';
    case 'auth/unauthorized-domain':
      return 'This domain is not yet added under Firebase Console → Authentication → Authorized domains.';
    default:
      return err?.message || 'Authentication failed. Please try again.';
  }
}

export async function signInWithGoogle() {
  if (!isFirebaseConfigured || !firebaseAuth || !googleProvider) {
    throw new Error('Firebase is not configured yet.');
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const offlineErr = new Error('You appear to be offline.');
    offlineErr.code = 'auth/network-request-failed';
    throw offlineErr;
  }
  const cred = await signInWithPopup(firebaseAuth, googleProvider);
  return cred.user;
}

export async function signOutAccount() {
  if (!firebaseAuth) return;
  await signOut(firebaseAuth);
}
