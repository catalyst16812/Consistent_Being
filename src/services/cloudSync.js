import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { firebaseDb } from './firebase.js';
import { chunkArray } from '../utils/syncMerge.js';
import { buildPublicProfilePayload as buildPrivacyPublicProfilePayload } from '../utils/privacy.js';

function cleanFirestoreObject(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function buildPublicProfilePayload(uid, user, appState) {
  return cleanFirestoreObject(buildPrivacyPublicProfilePayload(uid, user, appState));
}

function buildUserDocPayload(uid, appState) {
  return cleanFirestoreObject({
    uid,
    userProfile: appState?.userProfile || {},
    completedSplitWeeks: appState?.completedSplitWeeks || [],
    customExercises: appState?.customExercises || [],
    schemaVersion: 1,
    updatedAt: Date.now(),
  });
}

/** Pull user's private profile, settings, workouts, cardio, weight, and attendance from Firestore. */
export async function pullCloudState(uid) {
  if (!firebaseDb || !uid) return null;

  const userRef = doc(firebaseDb, 'users', uid);
  const [userSnap, workoutSnap, cardioSnap, weightSnap, attendanceSnap] =
    await Promise.all([
      getDoc(userRef),
      getDocs(query(collection(firebaseDb, 'workouts'), where('uid', '==', uid))),
      getDocs(query(collection(firebaseDb, 'cardioLogs'), where('uid', '==', uid))),
      getDocs(query(collection(firebaseDb, 'weightLogs'), where('uid', '==', uid))),
      getDocs(query(collection(firebaseDb, 'attendanceLogs'), where('uid', '==', uid))),
    ]);

  const userDoc = userSnap.exists() ? userSnap.data() : {};

  return {
    exists:
      userSnap.exists() ||
      !workoutSnap.empty ||
      !cardioSnap.empty ||
      !weightSnap.empty ||
      !attendanceSnap.empty,
    userProfile: userDoc.userProfile || null,
    completedSplitWeeks: userDoc.completedSplitWeeks || [],
    customExercises: userDoc.customExercises || [],
    workoutHistory: workoutSnap.docs.map((d) => {
      const { uid: _u, updatedAt: _t, ...rest } = d.data();
      return {
        ...rest,
        hiddenFromFriends: Boolean(rest.hiddenFromFriends),
        updatedAt: d.data().updatedAt || 0,
      };
    }),
    cardioHistory: cardioSnap.docs.map((d) => {
      const { uid: _u, updatedAt: _t, ...rest } = d.data();
      return { ...rest, updatedAt: d.data().updatedAt || 0 };
    }),
    weightHistory: weightSnap.docs.map((d) => {
      const { uid: _u, updatedAt: _t, ...rest } = d.data();
      return { ...rest, updatedAt: d.data().updatedAt || 0 };
    }),
    attendanceHistory: attendanceSnap.docs.map((d) => {
      const { uid: _u, updatedAt: _t, ...rest } = d.data();
      return { ...rest, updatedAt: d.data().updatedAt || 0 };
    }),
  };
}

/** Batch-upload full app state (used for initial local migration or full cloud sync). */
export async function pushFullStateToCloud(uid, user, appState) {
  if (!firebaseDb || !uid || !appState) return;

  const ops = [];
  const now = Date.now();

  ops.push({
    ref: doc(firebaseDb, 'users', uid),
    data: buildUserDocPayload(uid, appState),
  });
  ops.push({
    ref: doc(firebaseDb, 'publicProfiles', uid),
    data: buildPublicProfilePayload(uid, user, appState),
  });

  for (const sess of appState.workoutHistory || []) {
    if (!sess?.sessionId) continue;
    ops.push({
      ref: doc(firebaseDb, 'workouts', `${uid}_${sess.sessionId}`),
      data: cleanFirestoreObject({
        ...sess,
        hiddenFromFriends: Boolean(sess.hiddenFromFriends),
        uid,
        updatedAt: sess.updatedAt || now,
      }),
    });
  }

  for (const cardio of appState.cardioHistory || []) {
    if (!cardio?.id) continue;
    ops.push({
      ref: doc(firebaseDb, 'cardioLogs', `${uid}_${cardio.id}`),
      data: cleanFirestoreObject({ ...cardio, uid, updatedAt: cardio.updatedAt || now }),
    });
  }

  for (const bw of appState.weightHistory || []) {
    if (!bw?.date) continue;
    ops.push({
      ref: doc(firebaseDb, 'weightLogs', `${uid}_${bw.date}`),
      data: cleanFirestoreObject({ ...bw, uid, updatedAt: bw.updatedAt || now }),
    });
  }

  for (const att of appState.attendanceHistory || []) {
    if (!att?.date) continue;
    ops.push({
      ref: doc(firebaseDb, 'attendanceLogs', `${uid}_${att.date}`),
      data: cleanFirestoreObject({ ...att, uid, updatedAt: att.updatedAt || now }),
    });
  }

  for (const chunk of chunkArray(ops, 400)) {
    const batch = writeBatch(firebaseDb);
    for (const item of chunk) {
      batch.set(item.ref, item.data, { merge: true });
    }
    await batch.commit();
  }
}

/** Sync profile, custom splits, custom exercises, and public profile card. */
export async function syncProfileToCloud(uid, user, appState) {
  if (!firebaseDb || !uid || !appState) return;
  const batch = writeBatch(firebaseDb);
  batch.set(doc(firebaseDb, 'users', uid), buildUserDocPayload(uid, appState), {
    merge: true,
  });
  batch.set(
    doc(firebaseDb, 'publicProfiles', uid),
    buildPublicProfilePayload(uid, user, appState),
    { merge: true }
  );
  await batch.commit();
}

/** Sync a single workout session (and optional linked cardio) + updated profile/XP. */
export async function syncWorkoutToCloud(uid, user, appState, session, linkedCardio = null, removedCardioId = null) {
  if (!firebaseDb || !uid || !session?.sessionId) return;
  const batch = writeBatch(firebaseDb);

  batch.set(
    doc(firebaseDb, 'workouts', `${uid}_${session.sessionId}`),
    cleanFirestoreObject({
      ...session,
      hiddenFromFriends: Boolean(session.hiddenFromFriends),
      uid,
      updatedAt: Date.now(),
    }),
    { merge: true }
  );

  if (linkedCardio?.id) {
    batch.set(
      doc(firebaseDb, 'cardioLogs', `${uid}_${linkedCardio.id}`),
      cleanFirestoreObject({ ...linkedCardio, uid, updatedAt: Date.now() }),
      { merge: true }
    );
  }

  if (removedCardioId) {
    batch.delete(doc(firebaseDb, 'cardioLogs', `${uid}_${removedCardioId}`));
  }

  batch.set(doc(firebaseDb, 'users', uid), buildUserDocPayload(uid, appState), {
    merge: true,
  });
  batch.set(
    doc(firebaseDb, 'publicProfiles', uid),
    buildPublicProfilePayload(uid, user, appState),
    { merge: true }
  );

  await batch.commit();
}

export async function syncCardioEntryToCloud(uid, entry) {
  if (!firebaseDb || !uid || !entry?.id) return;
  await setDoc(
    doc(firebaseDb, 'cardioLogs', `${uid}_${entry.id}`),
    cleanFirestoreObject({ ...entry, uid, updatedAt: Date.now() }),
    { merge: true }
  );
}

export async function syncWeightEntryToCloud(uid, user, appState, entry) {
  if (!firebaseDb || !uid || !entry?.date) return;
  const batch = writeBatch(firebaseDb);
  batch.set(
    doc(firebaseDb, 'weightLogs', `${uid}_${entry.date}`),
    cleanFirestoreObject({ ...entry, uid, updatedAt: Date.now() }),
    { merge: true }
  );
  batch.set(doc(firebaseDb, 'users', uid), buildUserDocPayload(uid, appState), {
    merge: true,
  });
  batch.set(
    doc(firebaseDb, 'publicProfiles', uid),
    buildPublicProfilePayload(uid, user, appState),
    { merge: true }
  );
  await batch.commit();
}

export async function deleteWeightEntryFromCloud(uid, user, appState, entry) {
  if (!firebaseDb || !uid || !entry?.date) return;
  const batch = writeBatch(firebaseDb);
  batch.delete(doc(firebaseDb, 'weightLogs', `${uid}_${entry.date}`));
  batch.set(doc(firebaseDb, 'users', uid), buildUserDocPayload(uid, appState), {
    merge: true,
  });
  batch.set(
    doc(firebaseDb, 'publicProfiles', uid),
    buildPublicProfilePayload(uid, user, appState),
    { merge: true }
  );
  await batch.commit();
}

export async function syncAttendanceToCloud(uid, user, appState, entry) {
  if (!firebaseDb || !uid || !entry?.date) return;
  const batch = writeBatch(firebaseDb);
  batch.set(
    doc(firebaseDb, 'attendanceLogs', `${uid}_${entry.date}`),
    cleanFirestoreObject({ ...entry, uid, updatedAt: Date.now() }),
    { merge: true }
  );
  batch.set(doc(firebaseDb, 'users', uid), buildUserDocPayload(uid, appState), {
    merge: true,
  });
  batch.set(
    doc(firebaseDb, 'publicProfiles', uid),
    buildPublicProfilePayload(uid, user, appState),
    { merge: true }
  );
  await batch.commit();
}

export async function deleteAttendanceFromCloud(uid, date) {
  if (!firebaseDb || !uid || !date) return;
  await deleteDoc(doc(firebaseDb, 'attendanceLogs', `${uid}_${date}`));
}

export async function deleteWorkoutsFromCloud(uid, sessionIds = []) {
  if (!firebaseDb || !uid) return;
  const uniqueIds = Array.from(
    new Set((sessionIds || []).map((id) => String(id || '').trim()).filter(Boolean))
  );
  if (uniqueIds.length === 0) return;
  for (const chunk of chunkArray(uniqueIds, 400)) {
    const batch = writeBatch(firebaseDb);
    for (const sessionId of chunk) {
      batch.delete(doc(firebaseDb, 'workouts', `${uid}_${sessionId}`));
    }
    await batch.commit();
  }
}

export async function deleteCardioFromCloud(uid, ids = []) {
  if (!firebaseDb || !uid) return;
  const uniqueIds = Array.from(
    new Set((ids || []).map((id) => String(id || '').trim()).filter(Boolean))
  );
  if (uniqueIds.length === 0) return;
  for (const chunk of chunkArray(uniqueIds, 400)) {
    const batch = writeBatch(firebaseDb);
    for (const id of chunk) {
      batch.delete(doc(firebaseDb, 'cardioLogs', `${uid}_${id}`));
    }
    await batch.commit();
  }
}

function toCommunityExerciseKey(name = '') {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
}

/**
 * Publish a user's custom exercise to the shared `communityExercises` catalog
 * so all signed-in users can see and use it in their Exercise Library.
 */
export async function publishCommunityExercise(uid, displayName, record) {
  if (!isFirebaseConfigured || !firebaseDb || !uid || !record?.name) return;
  const key = toCommunityExerciseKey(record.name);
  if (!key) return;
  try {
    await setDoc(
      doc(firebaseDb, 'communityExercises', key),
      cleanFirestoreObject({
        name: record.name,
        type: record.type || 'compound',
        equipment: record.equipment || 'Other',
        primaryMuscles: Array.isArray(record.primaryMuscles)
          ? record.primaryMuscles
          : ['Other'],
        secondaryMuscles: Array.isArray(record.secondaryMuscles)
          ? record.secondaryMuscles
          : [],
        focus: record.focus || 'Community custom exercise',
        tips: Array.isArray(record.tips) ? record.tips : [],
        description: record.description || '',
        isCustom: true,
        community: true,
        createdByUid: uid,
        createdByName: displayName || 'Lifter',
        createdAt: Date.now(),
      }),
      { merge: true }
    );
  } catch (err) {
    console.warn('publishCommunityExercise failed:', err);
  }
}

/**
 * Fetch shared community custom exercises for the Exercise Library.
 */
export async function fetchCommunityExercises() {
  if (!isFirebaseConfigured || !firebaseDb) return [];
  try {
    const q = query(collection(firebaseDb, 'communityExercises'), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data(), isCustom: true, community: true }));
  } catch (err) {
    console.warn('fetchCommunityExercises failed:', err);
    return [];
  }
}

/**
 * Fallback: discover custom exercise names from accepted friends' logged workouts
 * so exercises logged before the communityExercises update appear immediately.
 */
export async function fetchFriendLoggedExercises(uid) {
  if (!isFirebaseConfigured || !firebaseDb || !uid) return [];
  try {
    const fsSnap = await getDocs(
      query(collection(firebaseDb, 'friendships'), where('uids', 'array-contains', uid), limit(15))
    );
    const friendUids = [];
    for (const d of fsSnap.docs) {
      const uids = d.data()?.uids;
      if (Array.isArray(uids)) {
        const other = uids.find((id) => id && id !== uid);
        if (other) friendUids.push(other);
      }
    }
    if (friendUids.length === 0) return [];

    const snaps = await Promise.all(
      friendUids.slice(0, 10).map((fUid) =>
        getDocs(query(collection(firebaseDb, 'workouts'), where('uid', '==', fUid), limit(15))).catch(
          () => null
        )
      )
    );

    const discovered = [];
    for (const snap of snaps) {
      if (!snap) continue;
      for (const docSnap of snap.docs) {
        const sess = docSnap.data();
        if (sess?.hiddenFromFriends) continue;
        for (const ex of sess?.exercises || []) {
          if (!ex?.name) continue;
          discovered.push({
            name: String(ex.name).trim(),
            type: ex.type || 'compound',
            equipment: ex.equipment || 'Other',
            primaryMuscles: Array.isArray(ex.primaryMuscles) && ex.primaryMuscles.length
              ? ex.primaryMuscles
              : ['Other'],
            isCustom: true,
            community: true,
          });
        }
      }
    }
    return discovered;
  } catch (err) {
    console.warn('fetchFriendLoggedExercises failed:', err);
    return [];
  }
}
