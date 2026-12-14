import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  where,
} from 'firebase/firestore';
import { firebaseDb, isFirebaseConfigured } from './firebase.js';
import { listFriends } from './socialService.js';
import { listUserGroups, toggleEventKudos } from './groupService.js';
import {
  buildFriendActivityMilestones,
  FEED_KUDO_EMOJIS,
  MAX_DASHBOARD_FEED_ITEMS,
  toggleLocalKudos,
} from '../utils/feedUtils.js';
import { normalizePrivacy } from '../utils/privacy.js';

function isDeviceOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function chunkArray(items = [], size = 10) {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Fetch up to `limitCount` recent friend & group milestones for the Dashboard feed.
 * Never throws; returns `{ ok: false, offline: true, items: [] }` when offline or unconfigured.
 */
export async function fetchFriendActivityFeed(
  viewerUid,
  { limitCount = MAX_DASHBOARD_FEED_ITEMS } = {}
) {
  if (!isFirebaseConfigured || !firebaseDb || !viewerUid || isDeviceOffline()) {
    return { ok: false, offline: true, items: [] };
  }

  try {
    const [friends, groups] = await Promise.all([
      listFriends(viewerUid),
      listUserGroups(viewerUid),
    ]);

    const safeFriends = Array.isArray(friends) ? friends : [];
    const safeGroups = Array.isArray(groups) ? groups : [];
    const groupIds = Array.from(
      new Set(safeGroups.map((g) => g?.id).filter((id) => typeof id === 'string' && id.trim()))
    );

    const groupEventsPromise =
      groupIds.length === 0
        ? Promise.resolve([])
        : Promise.all(
            chunkArray(groupIds, 5).map((chunk) =>
              getDocs(
                query(
                  collection(firebaseDb, 'groupEvents'),
                  where('groupId', 'in', chunk)
                )
              )
                .then((snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() })))
                .catch(() => [])
            )
          ).then((chunks) => chunks.flat());

    const visibleFriends = safeFriends.filter(
      (f) => f?.uid && !normalizePrivacy(f.privacy).hideWorkouts
    );

    const friendWorkoutsPromise = Promise.all(
      visibleFriends.map((friend) =>
        getDocs(
          query(
            collection(firebaseDb, 'workouts'),
            where('uid', '==', friend.uid),
            where('hiddenFromFriends', '==', false)
          )
        )
          .then((snap) => ({
            uid: friend.uid,
            workouts: snap.docs
              .map((d) => ({ id: d.id, ...d.data() }))
              .filter((w) => w && w.hiddenFromFriends !== true)
              .sort((a, b) => {
                const dateCmp = String(b.date || '').localeCompare(String(a.date || ''));
                if (dateCmp !== 0) return dateCmp;
                return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
              })
              .slice(0, 10),
          }))
          .catch(() => ({ uid: friend.uid, workouts: [] }))
      )
    );

    const [groupEvents, friendWorkoutEntries] = await Promise.all([
      groupEventsPromise,
      friendWorkoutsPromise,
    ]);

    const friendWorkoutsByUid = {};
    for (const entry of friendWorkoutEntries) {
      if (entry?.uid) {
        friendWorkoutsByUid[entry.uid] = entry.workouts;
      }
    }

    const preliminary = buildFriendActivityMilestones({
      friends: safeFriends,
      friendWorkoutsByUid,
      groupEvents,
      viewerUid,
      limitCount,
    });

    const milestoneIds = preliminary
      .filter((item) => item && item.source !== 'groupEvent' && item.id)
      .map((item) => item.id);

    const activityKudosById = {};
    if (milestoneIds.length > 0) {
      const kudosSnaps = await Promise.all(
        milestoneIds.map((milestoneId) =>
          getDoc(doc(firebaseDb, 'activityKudos', milestoneId))
            .then((snap) => (snap.exists() ? { id: milestoneId, data: snap.data() } : null))
            .catch(() => null)
        )
      );
      for (const entry of kudosSnaps) {
        if (entry?.id && entry.data) {
          activityKudosById[entry.id] = entry.data;
        }
      }
    }

    const items = buildFriendActivityMilestones({
      friends: safeFriends,
      friendWorkoutsByUid,
      groupEvents,
      activityKudosById,
      viewerUid,
      limitCount,
    });

    return { ok: true, items };
  } catch (err) {
    console.warn('fetchFriendActivityFeed failed:', err);
    return {
      ok: false,
      offline: isDeviceOffline(),
      items: [],
      reason: err?.message || 'Unable to load friend activity.',
    };
  }
}

/**
 * Toggle an emoji reaction (`🔥`, `💪`, `👏`) on a dashboard feed milestone.
 * Delegates `groupEvent` items to `toggleEventKudos`; otherwise updates `activityKudos/{item.id}`.
 */
export async function toggleMilestoneKudos(item, viewerUid, emoji) {
  if (!isFirebaseConfigured || !firebaseDb) {
    throw new Error('Cloud sync is not configured.');
  }
  if (isDeviceOffline()) {
    throw new Error('You appear offline. Reconnect to react.');
  }
  if (!viewerUid) {
    throw new Error('Sign in to react to friend milestones.');
  }
  if (!item?.id) {
    throw new Error('Missing activity milestone.');
  }
  if (!FEED_KUDO_EMOJIS.includes(emoji)) {
    throw new Error('Unsupported reaction emoji.');
  }

  if (item.source === 'groupEvent') {
    return toggleEventKudos(item.groupEventId || item.id, viewerUid, emoji);
  }

  const kudosRef = doc(firebaseDb, 'activityKudos', item.id);
  const now = Date.now();

  const updatedKudos = await runTransaction(firebaseDb, async (tx) => {
    const snap = await tx.get(kudosRef);
    const existing = snap.exists() ? snap.data() || {} : {};
    const nextKudos = toggleLocalKudos(existing.kudos || {}, viewerUid, emoji);
    const ownerUid = existing.ownerUid || item.uid || viewerUid;

    if (snap.exists()) {
      tx.update(kudosRef, {
        kudos: nextKudos,
        updatedAt: now,
      });
    } else {
      tx.set(kudosRef, {
        milestoneId: item.id,
        ownerUid,
        kudos: nextKudos,
        updatedAt: now,
      });
    }

    return nextKudos;
  });

  return { milestoneId: item.id, kudos: updatedKudos };
}
