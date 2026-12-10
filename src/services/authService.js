import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile as updateFirebaseProfile,
} from 'firebase/auth';
import { firebaseAuth, googleProvider, isFirebaseConfigured } from './firebase.js';

/** Convert raw Firebase Auth error codes into friendly user messages. */
export function formatAuthError(err) {
  const code = err?.code || '';
  switch (code) {
    case 'auth/network-request-failed':
      return 'You appear to be offline. Connect to the internet to sign in — your local workouts stay safe offline.';
    case 'auth/popup-closed-by-user':
      return 'Sign-in window was closed before completing.';
    case 'auth/popup-blocked':
      return 'Pop-up was blocked by the browser. Allow pop-ups or use Email & Password sign-in below.';
    case 'auth/unauthorized-domain':
      return 'This domain is not yet added under Firebase Console → Authentication → Authorized domains.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    default:
      return err?.message || 'Authentication failed. Please try again.';
  }
}

export async function signInWithGoogle() {
  if (!isFirebaseConfigured || !firebaseAuth || !googleProvider) {
    throw new Error('Firebase is not configured yet.');
  }
  const cred = await signInWithPopup(firebaseAuth, googleProvider);
  return cred.user;
}

export async function signInWithEmail(email, password) {
  if (!isFirebaseConfigured || !firebaseAuth) {
    throw new Error('Firebase is not configured yet.');
  }
  const cred = await signInWithEmailAndPassword(firebaseAuth, email.trim(), password);
  return cred.user;
}

export async function signUpWithEmail(email, password, displayName) {
  if (!isFirebaseConfigured || !firebaseAuth) {
    throw new Error('Firebase is not configured yet.');
  }
  const cred = await createUserWithEmailAndPassword(firebaseAuth, email.trim(), password);
  if (displayName?.trim()) {
    await updateFirebaseProfile(cred.user, { displayName: displayName.trim() });
  }
  return cred.user;
}

export async function resetPassword(email) {
  if (!isFirebaseConfigured || !firebaseAuth) {
    throw new Error('Firebase is not configured yet.');
  }
  await sendPasswordResetEmail(firebaseAuth, email.trim());
}

export async function signOutAccount() {
  if (!firebaseAuth) return;
  await signOut(firebaseAuth);
}
