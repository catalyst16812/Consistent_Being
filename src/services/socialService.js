import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  firebaseAuth,
  firebaseDb,
  isFirebaseConfigured,
} from './firebase.js';
import {
  HIDDEN_LABEL,
  buildFriendFetchPlan,
  buildFriendInviteLink,
  getPairId,
  normalizeHandle,
  normalizePrivacy,
  parseFriendSearchInput,
} from '../utils/compareUtils.js';

export {
  getPairId,
  normalizeHandle,
  parseFriendSearchInput,
  buildFriendInviteLink,
  buildFriendFetchPlan,
};

function isDeviceOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function emptyBucket(hidden = false) {
  return {
    hidden,
    label: hidden ? HIDDEN_LABEL : null,
    items: [],
  };
}

const HANDLE_REGEX = /^[a-z0-9_]{3,20}$/;

/**
 * Claim or update a unique global `@handle` in `handles/{handle}` via Firestore transaction.
 * Releases the user's previous handle if they owned one.
 */
export async function claimUserHandle(uid, rawHandle) {
  if (!isFirebaseConfigured || !firebaseDb) {
    throw new Error('Cloud sync is not configured.');
  }
  if (isDeviceOffline()) {
    throw new Error('You appear offline. Reconnect to claim a global @handle.');
  }
  if (!uid) {
    throw new Error('Sign in to claim a global @handle.');
  }

  const clean = normalizeHandle(rawHandle);
  if (!HANDLE_REGEX.test(clean)) {
    throw new Error('Use 3–20 lowercase letters, numbers, or underscores.');
  }

  const handleRef = doc(firebaseDb, 'handles', clean);
  const pubRef = doc(firebaseDb, 'publicProfiles', uid);
  const now = Date.now();

  await runTransaction(firebaseDb, async (tx) => {
    const [handleSnap, pubSnap] = await Promise.all([
      tx.get(handleRef),
      tx.get(pubRef),
    ]);

    if (handleSnap.exists()) {
      const ownerUid = handleSnap.data()?.uid;
      if (ownerUid && ownerUid !== uid) {
        throw new Error(`@${clean} is already taken.`);
      }
    }

    const oldHandle = pubSnap.exists()
      ? normalizeHandle(pubSnap.data()?.handle || '')
      : '';
    let oldHandleSnap = null;
    let oldHandleRef = null;
    if (oldHandle && oldHandle !== clean) {
      oldHandleRef = doc(firebaseDb, 'handles', oldHandle);
      oldHandleSnap = await tx.get(oldHandleRef);
    }

    if (oldHandleRef && oldHandleSnap?.exists() && oldHandleSnap.data()?.uid === uid) {
      tx.delete(oldHandleRef);
    }

    tx.set(
      handleRef,
      {
        uid,
        handle: clean,
        updatedAt: now,
      },
      { merge: true }
    );
    tx.set(
      pubRef,
      {
        uid,
        handle: clean,
        updatedAt: now,
      },
      { merge: true }
    );
  });

  return { ok: true, handle: clean };
}

/**
 * List all registered public users (minimal identity fields only) so users can
 * discover and add friends. Excludes `viewerUid`.
 */
export async function listPublicUsers(viewerUid, maxUsers = 50) {
  if (!isFirebaseConfigured || !firebaseDb || !viewerUid) return [];
  if (isDeviceOffline()) return [];
  try {
    const snap = await getDocs(
      query(collection(firebaseDb, 'publicProfiles'), limit(maxUsers))
    );
    const list = [];
    for (const d of snap.docs) {
      if (d.id === viewerUid) continue;
      const data = d.data() || {};
      list.push({
        uid: d.id,
        displayName: data.displayName || (data.handle ? `@${data.handle}` : 'Lifter'),
        handle: data.handle || '',
        photoURL: data.photoURL || null,
        rankTier: data.rankTier || 'Iron Rookie',
        currentLevel: Number(data.currentLevel) || 1,
      });
    }
    list.sort((a, b) =>
      String(a.displayName || '').localeCompare(String(b.displayName || ''))
    );
    return list;
  } catch (err) {
    console.warn('listPublicUsers failed:', err);
    return [];
  }
}

/**
 * Find a user's public profile by `@handle` or `CB-XXXX` friend code.
 */
export async function findUserByHandleOrCode(searchInput) {
  const parsed = parseFriendSearchInput(searchInput);
  if (!parsed || !isFirebaseConfigured || !firebaseDb) {
    return null;
  }

  try {
    if (parsed.type === 'friendCode') {
      const q = query(
        collection(firebaseDb, 'publicProfiles'),
        where('friendCode', '==', parsed.value),
        limit(1)
      );
      const snap = await getDocs(q);
      if (snap.empty) return null;
      const d = snap.docs[0];
      return { uid: d.id, ...d.data() };
    }

    // Handle lookup: try handles/{handle} first, then fallback query on publicProfiles
    const handleSnap = await getDoc(doc(firebaseDb, 'handles', parsed.value));
    if (handleSnap.exists()) {
      const targetUid = handleSnap.data()?.uid;
      if (targetUid) {
        const profileSnap = await getDoc(
          doc(firebaseDb, 'publicProfiles', targetUid)
        );
        if (profileSnap.exists()) {
          return { uid: profileSnap.id, ...profileSnap.data() };
        }
      }
    }

    const fallbackQ = query(
      collection(firebaseDb, 'publicProfiles'),
      where('handle', '==', parsed.value),
      limit(1)
    );
    const fallbackSnap = await getDocs(fallbackQ);
    if (fallbackSnap.empty) return null;
    const d = fallbackSnap.docs[0];
    return { uid: d.id, ...d.data() };
  } catch (err) {
    console.warn('findUserByHandleOrCode failed:', err);
    return null;
  }
}

/**
 * Send a friend request from `fromUid` to `toUid`.
 */
export async function sendFriendRequest(
  fromUid,
  toUid,
  fromProfileSummary = {}
) {
  if (!isFirebaseConfigured || !firebaseDb) {
    return { ok: false, reason: 'Offline or Firebase not configured.' };
  }
  if (isDeviceOffline()) {
    return {
      ok: false,
      reason: 'You appear to be offline. Connect to send friend requests.',
    };
  }
  if (!fromUid || !toUid) {
    return { ok: false, reason: 'Missing user ID.' };
  }
  if (fromUid === toUid) {
    return { ok: false, reason: 'You cannot add yourself.' };
  }

  try {
    const pairId = getPairId(fromUid, toUid);
    const existingFriend = await getDoc(
      doc(firebaseDb, 'friendships', pairId)
    );
    if (existingFriend.exists()) {
      return { ok: false, reason: 'Already friends.' };
    }

    const reverseId = `${toUid}_${fromUid}`;
    const reverseSnap = await getDoc(
      doc(firebaseDb, 'friendRequests', reverseId)
    );
    if (reverseSnap.exists() && reverseSnap.data()?.status === 'pending') {
      return {
        ok: false,
        reason:
          'This user already sent you a friend request. Check Incoming Requests!',
      };
    }

    const reqId = `${fromUid}_${toUid}`;
    const existingReqSnap = await getDoc(
      doc(firebaseDb, 'friendRequests', reqId)
    );
    if (
      existingReqSnap.exists() &&
      existingReqSnap.data()?.status === 'pending'
    ) {
      return { ok: false, reason: 'Friend request already sent.' };
    }

    const now = Date.now();
    await setDoc(doc(firebaseDb, 'friendRequests', reqId), {
      id: reqId,
      fromUid,
      toUid,
      fromDisplayName: fromProfileSummary?.displayName || 'Consistent Lifter',
      fromHandle: normalizeHandle(fromProfileSummary?.handle || ''),
      fromPhotoURL: fromProfileSummary?.photoURL || '',
      fromFriendCode: fromProfileSummary?.friendCode || '',
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    });

    return { ok: true, id: reqId };
  } catch (err) {
    return {
      ok: false,
      reason: err?.message || 'Failed to send friend request.',
    };
  }
}

/**
 * Accept an incoming friend request atomically via WriteBatch.
 */
export async function acceptFriendRequest(reqId, currentUid, otherUid) {
  if (!isFirebaseConfigured || !firebaseDb) {
    return { ok: false, reason: 'Offline or Firebase not configured.' };
  }
  if (isDeviceOffline()) {
    return { ok: false, reason: 'You appear to be offline.' };
  }
  if (!reqId || !currentUid || !otherUid) {
    return { ok: false, reason: 'Missing request details.' };
  }

  try {
    const now = Date.now();
    const pairId = getPairId(currentUid, otherUid);
    const sorted =
      currentUid < otherUid ? [currentUid, otherUid] : [otherUid, currentUid];

    const batch = writeBatch(firebaseDb);
    batch.update(doc(firebaseDb, 'friendRequests', reqId), {
      status: 'accepted',
      updatedAt: now,
    });
    batch.set(doc(firebaseDb, 'friendships', pairId), {
      uids: sorted,
      createdAt: now,
      acceptedBy: currentUid,
    });
    await batch.commit();

    return { ok: true, pairId };
  } catch (err) {
    return {
      ok: false,
      reason: err?.message || 'Failed to accept friend request.',
    };
  }
}

/**
 * Decline an incoming friend request.
 */
export async function declineFriendRequest(reqId) {
  if (!isFirebaseConfigured || !firebaseDb) {
    return { ok: false, reason: 'Offline or Firebase not configured.' };
  }
  if (isDeviceOffline()) {
    return { ok: false, reason: 'You appear to be offline.' };
  }
  if (!reqId) {
    return { ok: false, reason: 'Missing request ID.' };
  }

  try {
    await updateDoc(doc(firebaseDb, 'friendRequests', reqId), {
      status: 'declined',
      updatedAt: Date.now(),
    });
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      reason: err?.message || 'Failed to decline friend request.',
    };
  }
}

/**
 * List pending incoming and outgoing friend requests for `uid`.
 */
export async function listFriendRequests(uid) {
  if (!isFirebaseConfigured || !firebaseDb || !uid) {
    return { incoming: [], outgoing: [] };
  }

  try {
    const incomingQ = query(
      collection(firebaseDb, 'friendRequests'),
      where('toUid', '==', uid),
      where('status', '==', 'pending')
    );
    const outgoingQ = query(
      collection(firebaseDb, 'friendRequests'),
      where('fromUid', '==', uid),
      where('status', '==', 'pending')
    );

    const [inSnap, outSnap] = await Promise.all([
      getDocs(incomingQ),
      getDocs(outgoingQ),
    ]);

    const rawIncoming = inSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    const rawOutgoing = outSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    const enrichOutgoing = await Promise.all(
      rawOutgoing.map(async (req) => {
        if (!req.toUid) return req;
        try {
          const pSnap = await getDoc(
            doc(firebaseDb, 'publicProfiles', req.toUid)
          );
          if (!pSnap.exists()) return req;
          const p = pSnap.data();
          return {
            ...req,
            toDisplayName: p.displayName || 'Consistent Lifter',
            toHandle: p.handle || '',
            toPhotoURL: p.photoURL || '',
            toFriendCode: p.friendCode || '',
          };
        } catch {
          return req;
        }
      })
    );

    const enrichIncoming = await Promise.all(
      rawIncoming.map(async (req) => {
        if (req.fromDisplayName || !req.fromUid) return req;
        try {
          const pSnap = await getDoc(
            doc(firebaseDb, 'publicProfiles', req.fromUid)
          );
          if (!pSnap.exists()) return req;
          const p = pSnap.data();
          return {
            ...req,
            fromDisplayName: p.displayName || 'Consistent Lifter',
            fromHandle: req.fromHandle || p.handle || '',
            fromPhotoURL: req.fromPhotoURL || p.photoURL || '',
            fromFriendCode: req.fromFriendCode || p.friendCode || '',
          };
        } catch {
          return req;
        }
      })
    );

    return { incoming: enrichIncoming, outgoing: enrichOutgoing };
  } catch (err) {
    console.warn('listFriendRequests failed:', err);
    return { incoming: [], outgoing: [] };
  }
}

/**
 * List all accepted friends for `uid` hydrated with their publicProfiles.
 */
export async function listFriends(uid) {
  if (!isFirebaseConfigured || !firebaseDb || !uid) {
    return [];
  }

  try {
    const q = query(
      collection(firebaseDb, 'friendships'),
      where('uids', 'array-contains', uid)
    );
    const snap = await getDocs(q);
    if (snap.empty) return [];

    const friends = await Promise.all(
      snap.docs.map(async (d) => {
        const data = d.data() || {};
        const friendUid = Array.isArray(data.uids)
          ? data.uids.find((x) => x !== uid)
          : null;
        if (!friendUid) return null;

        let profileData = {};
        try {
          const pSnap = await getDoc(
            doc(firebaseDb, 'publicProfiles', friendUid)
          );
          if (pSnap.exists()) {
            const raw = pSnap.data() || {};
            const { currentWeight: _cw, weightHistory: _wh, ...safe } = raw;
            profileData = safe;
          }
        } catch {
          // Non-fatal: still return minimal friend entry
        }

        return {
          displayName: 'Consistent Lifter',
          ...profileData,
          uid: friendUid,
          pairId: d.id,
          friendsSince: data.createdAt || 0,
        };
      })
    );

    return friends
      .filter(Boolean)
      .sort((a, b) =>
        (a.displayName || '').localeCompare(b.displayName || '')
      );
  } catch (err) {
    console.warn('listFriends failed:', err);
    return [];
  }
}

/**
 * Remove an existing friendship between `uidA` and `uidB`.
 */
export async function removeFriend(uidA, uidB) {
  if (!isFirebaseConfigured || !firebaseDb) {
    return { ok: false, reason: 'Offline or Firebase not configured.' };
  }
  if (isDeviceOffline()) {
    return { ok: false, reason: 'You appear to be offline.' };
  }
  if (!uidA || !uidB) {
    return { ok: false, reason: 'Missing user ID.' };
  }

  try {
    await deleteDoc(doc(firebaseDb, 'friendships', getPairId(uidA, uidB)));
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      reason: err?.message || 'Failed to remove friend.',
    };
  }
}

/**
 * Privacy-first fetch of a friend's public profile and allowed collections.
 * Reads `publicProfiles/{friendUid}` FIRST, checks `privacy`, never queries
 * hidden categories, and strictly filters `hiddenFromFriends === false`.
 */
export async function fetchFriendData(
  friendUid,
  viewerUid = firebaseAuth?.currentUser?.uid || null
) {
  if (!isFirebaseConfigured || !firebaseDb || !friendUid) {
    return {
      ok: false,
      offline: true,
      reason: 'Cloud unavailable offline.',
      isFriend: false,
      publicProfile: null,
      workouts: emptyBucket(false),
      cardioLogs: emptyBucket(false),
      weightLogs: emptyBucket(false),
      attendanceLogs: emptyBucket(false),
    };
  }

  try {
    const profileSnap = await getDoc(
      doc(firebaseDb, 'publicProfiles', friendUid)
    );
    if (!profileSnap.exists()) {
      return {
        ok: false,
        notFound: true,
        reason: 'Profile not found.',
        isFriend: false,
        publicProfile: null,
        workouts: emptyBucket(false),
        cardioLogs: emptyBucket(false),
        weightLogs: emptyBucket(false),
        attendanceLogs: emptyBucket(false),
      };
    }

    const rawProfile = { uid: profileSnap.id, ...profileSnap.data() };
    const privacy = normalizePrivacy(rawProfile.privacy);
    const plan = buildFriendFetchPlan(privacy);

    const { currentWeight: _cw, weightHistory: _wh, ...safeProfile } =
      rawProfile;
    const publicProfile = {
      ...safeProfile,
      uid: profileSnap.id,
      privacy,
      streakWeeks: privacy.hideStreak
        ? HIDDEN_LABEL
        : (rawProfile.streakWeeks ?? 0),
      workoutCount: privacy.hideWorkouts
        ? HIDDEN_LABEL
        : (rawProfile.workoutCount ?? 0),
      topPRs:
        privacy.hidePRs || privacy.hideWorkouts
          ? []
          : Array.isArray(rawProfile.topPRs)
            ? rawProfile.topPRs
            : [],
      pinnedPRs:
        privacy.hidePRs || privacy.hideWorkouts
          ? []
          : Array.isArray(rawProfile.pinnedPRs)
            ? rawProfile.pinnedPRs
            : [],
      activeSplit: privacy.hideWorkouts
        ? null
        : (rawProfile.activeSplit ?? null),
      dotsScore:
        privacy.hideBodyweight || privacy.hideWorkouts || privacy.hidePRs
          ? null
          : (rawProfile.dotsScore ?? null),
      improvementPct:
        privacy.hideWorkouts || privacy.hidePRs
          ? null
          : (rawProfile.improvementPct ?? null),
      lastActiveAt: privacy.hideWorkouts
        ? null
        : (rawProfile.lastActiveAt ?? null),
      prsHidden: privacy.hidePRs || privacy.hideWorkouts,
    };

    const isSelf = Boolean(viewerUid && viewerUid === friendUid);
    let isFriend = isSelf;
    if (!isSelf && viewerUid) {
      const friendshipSnap = await getDoc(
        doc(firebaseDb, 'friendships', getPairId(viewerUid, friendUid))
      ).catch(() => null);
      isFriend = Boolean(friendshipSnap && friendshipSnap.exists());
    }

    if (!isFriend) {
      return {
        ok: true,
        isFriend: false,
        publicProfile,
        workouts: emptyBucket(privacy.hideWorkouts),
        cardioLogs: emptyBucket(privacy.hideCardio),
        weightLogs: emptyBucket(privacy.hideBodyweight),
        attendanceLogs: emptyBucket(privacy.hideWorkouts),
      };
    }

    const fetchWorkoutsPromise = !plan.fetchWorkouts
      ? Promise.resolve(emptyBucket(true))
      : getDocs(
          query(
            collection(firebaseDb, 'workouts'),
            where('uid', '==', friendUid),
            where('hiddenFromFriends', '==', false)
          )
        )
          .then((snap) => ({
            hidden: false,
            label: null,
            items: snap.docs
              .map((d) => ({ id: d.id, ...d.data() }))
              .filter((w) => w.hiddenFromFriends !== true)
              .sort((a, b) => (b.date || '').localeCompare(a.date || '')),
          }))
          .catch(() => emptyBucket(false));

    const fetchCardioPromise = !plan.fetchCardio
      ? Promise.resolve(emptyBucket(true))
      : getDocs(
          query(
            collection(firebaseDb, 'cardioLogs'),
            where('uid', '==', friendUid)
          )
        )
          .then((snap) => ({
            hidden: false,
            label: null,
            items: snap.docs
              .map((d) => ({ id: d.id, ...d.data() }))
              .sort((a, b) => (b.date || '').localeCompare(a.date || '')),
          }))
          .catch(() => emptyBucket(false));

    const fetchWeightPromise = !plan.fetchBodyweight
      ? Promise.resolve(emptyBucket(true))
      : getDocs(
          query(
            collection(firebaseDb, 'weightLogs'),
            where('uid', '==', friendUid)
          )
        )
          .then((snap) => ({
            hidden: false,
            label: null,
            items: snap.docs
              .map((d) => ({ id: d.id, ...d.data() }))
              .sort((a, b) => (b.date || '').localeCompare(a.date || '')),
          }))
          .catch(() => emptyBucket(false));

    const fetchAttendancePromise = !plan.fetchAttendance
      ? Promise.resolve(emptyBucket(true))
      : getDocs(
          query(
            collection(firebaseDb, 'attendanceLogs'),
            where('uid', '==', friendUid)
          )
        )
          .then((snap) => ({
            hidden: false,
            label: null,
            items: snap.docs
              .map((d) => ({ id: d.id, ...d.data() }))
              .sort((a, b) => (b.date || '').localeCompare(a.date || '')),
          }))
          .catch(() => emptyBucket(false));

    const [workouts, cardioLogs, weightLogs, attendanceLogs] =
      await Promise.all([
        fetchWorkoutsPromise,
        fetchCardioPromise,
        fetchWeightPromise,
        fetchAttendancePromise,
      ]);

    return {
      ok: true,
      isFriend: true,
      publicProfile,
      workouts,
      cardioLogs,
      weightLogs,
      attendanceLogs,
    };
  } catch (err) {
    return {
      ok: false,
      offline: isDeviceOffline(),
      reason: err?.message || 'Unable to load friend data.',
      isFriend: false,
      publicProfile: null,
      workouts: emptyBucket(false),
      cardioLogs: emptyBucket(false),
      weightLogs: emptyBucket(false),
      attendanceLogs: emptyBucket(false),
    };
  }
}
