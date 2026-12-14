import {
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { firebaseDb, isFirebaseConfigured } from './firebase.js';
import {
  buildGroupInviteLink,
  canSendNudge,
  computeGroupLeaderboard,
  computeImprovementScore,
  computeMemberPeriodStats,
  computeRelativeStrengthScore,
  DEFAULT_NUDGE_COOLDOWN_MS,
  DEFAULT_NUDGE_MIN_INACTIVE_DAYS,
  DEFAULT_PRIVACY,
  formatLeaderboardValue,
  getInactiveGroupMembers,
  getLeaderboardDateRange,
  GROUP_KUDO_EMOJIS,
  HIDDEN_LABEL,
  HYBRID_LEADERBOARD_METRICS,
  LEADERBOARD_METRICS,
  LEADERBOARD_PERIODS,
  MAX_GROUP_MEMBERS,
  normalizeGroupInviteCode,
  normalizePrivacy,
  resolveGroupEventPrivacy,
} from '../utils/leaderboardUtils.js';

export {
  buildGroupInviteLink,
  canSendNudge,
  computeGroupLeaderboard,
  computeImprovementScore,
  computeMemberPeriodStats,
  computeRelativeStrengthScore,
  DEFAULT_NUDGE_COOLDOWN_MS,
  DEFAULT_NUDGE_MIN_INACTIVE_DAYS,
  DEFAULT_PRIVACY,
  formatLeaderboardValue,
  getInactiveGroupMembers,
  getLeaderboardDateRange,
  GROUP_KUDO_EMOJIS,
  HIDDEN_LABEL,
  HYBRID_LEADERBOARD_METRICS,
  LEADERBOARD_METRICS,
  LEADERBOARD_PERIODS,
  MAX_GROUP_MEMBERS,
  normalizeGroupInviteCode,
  normalizePrivacy,
  resolveGroupEventPrivacy,
};

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function cleanFirestoreObject(value) {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value
      .map((item) => cleanFirestoreObject(item))
      .filter((item) => item !== undefined);
  }
  const result = {};
  for (const [k, v] of Object.entries(value)) {
    if (v === undefined) continue;
    const cleaned = cleanFirestoreObject(v);
    if (cleaned !== undefined) {
      result[k] = cleaned;
    }
  }
  return result;
}

function assertCloudReady(uid, actionLabel = 'complete this action') {
  if (!isFirebaseConfigured || !firebaseDb) {
    throw new Error(`Cloud sync is not configured yet. Sign in online to ${actionLabel}.`);
  }
  if (!uid) {
    throw new Error(`Sign in with Google to ${actionLabel}.`);
  }
}

/**
 * Generate a readable uppercase group invite code (e.g., 'GRP-K7M4P2').
 */
export function generateGroupInviteCode() {
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    const idx = Math.floor(Math.random() * INVITE_ALPHABET.length);
    suffix += INVITE_ALPHABET[idx];
  }
  return `GRP-${suffix}`;
}

/**
 * Create a new private friend group in `groups/{groupId}`.
 */
export async function createGroup(uid, { name, description = '' } = {}) {
  assertCloudReady(uid, 'create a group');

  const trimmedName = String(name || '').trim();
  if (!trimmedName) {
    throw new Error('Please enter a group name.');
  }

  const groupRef = doc(collection(firebaseDb, 'groups'));
  const now = Date.now();
  const payload = cleanFirestoreObject({
    id: groupRef.id,
    name: trimmedName.slice(0, 60),
    description: String(description || '').trim().slice(0, 200),
    inviteCode: generateGroupInviteCode(),
    ownerUid: uid,
    memberUids: [uid],
    memberCount: 1,
    maxMembers: MAX_GROUP_MEMBERS,
    createdAt: now,
    updatedAt: now,
  });

  await setDoc(groupRef, payload);
  return payload;
}

/**
 * Join an existing private friend group using its invite code or invite URL.
 */
export async function joinGroupByInviteCode(uid, rawInviteCode) {
  assertCloudReady(uid, 'join a group');

  const code = normalizeGroupInviteCode(rawInviteCode);
  if (!code) {
    throw new Error('Enter a valid group invite code.');
  }

  const q = query(collection(firebaseDb, 'groups'), where('inviteCode', '==', code));
  const snap = await getDocs(q);

  if (snap.empty) {
    throw new Error('No group found with that invite code.');
  }

  const groupDoc = snap.docs[0];
  const data = groupDoc.data() || {};
  const existingMembers = Array.isArray(data.memberUids) ? data.memberUids : [];

  if (existingMembers.includes(uid)) {
    return {
      group: { id: groupDoc.id, ...data },
      alreadyMember: true,
    };
  }

  const cap = Number(data.maxMembers) || MAX_GROUP_MEMBERS;
  if (existingMembers.length >= cap) {
    throw new Error(`This group is full (max ${cap} members).`);
  }

  const now = Date.now();
  await updateDoc(groupDoc.ref, {
    memberUids: arrayUnion(uid),
    memberCount: existingMembers.length + 1,
    updatedAt: now,
  });

  return {
    group: {
      id: groupDoc.id,
      ...data,
      memberUids: [...existingMembers, uid],
      memberCount: existingMembers.length + 1,
      updatedAt: now,
    },
    alreadyMember: false,
  };
}

/**
 * Leave a friend group (removes `uid` from `memberUids`).
 */
export async function leaveGroup(uid, groupId) {
  assertCloudReady(uid, 'leave a group');
  if (!groupId) throw new Error('Missing group ID.');

  const groupRef = doc(firebaseDb, 'groups', groupId);
  const snap = await getDoc(groupRef);
  if (!snap.exists()) {
    return { removed: false };
  }

  const data = snap.data() || {};
  const existingMembers = Array.isArray(data.memberUids) ? data.memberUids : [];
  if (!existingMembers.includes(uid)) {
    return { removed: false };
  }

  const nextCount = Math.max(0, existingMembers.length - 1);
  await updateDoc(groupRef, {
    memberUids: arrayRemove(uid),
    memberCount: nextCount,
    updatedAt: Date.now(),
  });

  return { removed: true };
}

/**
 * List all groups the user belongs to, sorted client-side by most recently updated.
 * Uses a single-field `where` query (no composite index required).
 */
export async function listUserGroups(uid) {
  if (!isFirebaseConfigured || !firebaseDb || !uid) {
    return [];
  }

  try {
    const q = query(
      collection(firebaseDb, 'groups'),
      where('memberUids', 'array-contains', uid)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
  } catch (err) {
    console.warn('listUserGroups failed (offline or restricted):', err);
    return [];
  }
}

/**
 * Hydrate member snapshots for a group via `publicProfiles/{uid}` and
 * privacy-aware single-field `workouts` queries with per-member try/catch fallback.
 */
export async function fetchGroupMembers(groupOrMemberUids, viewerUid = null) {
  if (!isFirebaseConfigured || !firebaseDb) {
    return [];
  }

  const rawUids = Array.isArray(groupOrMemberUids)
    ? groupOrMemberUids
    : Array.isArray(groupOrMemberUids?.memberUids)
      ? groupOrMemberUids.memberUids
      : [];

  const uniqueUids = Array.from(
    new Set(rawUids.filter((id) => typeof id === 'string' && id.trim()))
  ).slice(0, MAX_GROUP_MEMBERS);

  if (uniqueUids.length === 0) return [];

  const memberSnapshots = await Promise.all(
    uniqueUids.map(async (memberUid) => {
      let publicProfile = {
        uid: memberUid,
        displayName: memberUid === viewerUid ? 'You' : 'Lifter',
        handle: null,
        photoURL: null,
        currentLevel: 1,
        currentXP: 0,
        streakWeeks: 0,
        workoutCount: 0,
        rankTier: null,
        privacy: { ...DEFAULT_PRIVACY },
      };

      try {
        const profileSnap = await getDoc(doc(firebaseDb, 'publicProfiles', memberUid));
        if (profileSnap.exists()) {
          publicProfile = {
            ...publicProfile,
            ...profileSnap.data(),
            uid: memberUid,
          };
        }
      } catch (err) {
        console.warn(`Failed to fetch publicProfile for ${memberUid}:`, err);
      }

      const privacy = normalizePrivacy(publicProfile.privacy);
      const snapshot = {
        ...publicProfile,
        privacy,
        streakWeeks: privacy.hideStreak ? null : publicProfile.streakWeeks,
        workoutCount: privacy.hideWorkouts ? null : publicProfile.workoutCount,
      };

      // Only query raw workouts when workouts are not hidden by owner
      if (!privacy.hideWorkouts && snapshot.workoutCount !== null) {
        try {
          const workoutsQ = query(
            collection(firebaseDb, 'workouts'),
            where('uid', '==', memberUid),
            where('hiddenFromFriends', '==', false)
          );
          const workoutsSnap = await getDocs(workoutsQ);
          snapshot.workoutHistory = workoutsSnap.docs
            .map((d) => d.data())
            .filter((w) => w && w.hiddenFromFriends !== true)
            .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
        } catch {
          // Non-friend members or offline restrictions gracefully fall back to publicProfiles
        }

        if (viewerUid && memberUid === viewerUid) {
          try {
            const attQ = query(
              collection(firebaseDb, 'attendanceLogs'),
              where('uid', '==', memberUid)
            );
            const attSnap = await getDocs(attQ);
            snapshot.attendanceHistory = attSnap.docs.map((d) => d.data());
          } catch {
            // Optional attendance hydration
          }
        }
      }

      // Only query weightLogs when bodyweight is not hidden by owner
      if (!privacy.hideBodyweight) {
        try {
          const weightQ = query(
            collection(firebaseDb, 'weightLogs'),
            where('uid', '==', memberUid)
          );
          const weightSnap = await getDocs(weightQ);
          snapshot.weightLogs = weightSnap.docs
            .map((d) => d.data())
            .filter((w) => w && Number(w.weight) > 0)
            .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
        } catch {
          // Non-friend members or offline restrictions gracefully fall back to publicProfile.dotsScore
        }
      }

      return snapshot;
    })
  );

  return memberSnapshots;
}

/**
 * Fetch group activity feed events (`groupEvents`), sorted client-side by `createdAt` desc,
 * and masked via `resolveGroupEventPrivacy`.
 */
export async function fetchGroupEvents(
  groupId,
  { viewerUid = null, memberPrivacyMap = {}, limitCount = 40 } = {}
) {
  if (!isFirebaseConfigured || !firebaseDb || !groupId) {
    return [];
  }

  try {
    const q = query(
      collection(firebaseDb, 'groupEvents'),
      where('groupId', '==', groupId)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .slice(0, limitCount)
      .map((ev) =>
        resolveGroupEventPrivacy(
          ev,
          viewerUid,
          memberPrivacyMap[ev.uid] || ev.authorPrivacy || null
        )
      )
      .filter(Boolean);
  } catch (err) {
    console.warn('fetchGroupEvents failed (offline or restricted):', err);
    return [];
  }
}

/**
 * Post a workout, PR, or check-in note to `groupEvents/{id}`.
 * Scrubs raw workout details before persisting if `hiddenFromFriends` or `hideWorkouts` is set.
 */
export async function postGroupEvent(groupId, uid, eventInput = {}) {
  assertCloudReady(uid, 'post to the group feed');
  if (!groupId) throw new Error('Select a group first.');

  const type = eventInput.type || 'workout';
  const authorPrivacy = normalizePrivacy(eventInput.authorPrivacy);
  const isWorkoutEvent = type === 'workout' || type === 'pr' || Boolean(eventInput.sessionId);
  const hiddenFromFriends =
    Boolean(eventInput.hiddenFromFriends) ||
    (isWorkoutEvent && authorPrivacy.hideWorkouts);

  const eventRef = doc(collection(firebaseDb, 'groupEvents'));
  const now = Date.now();

  const payload = cleanFirestoreObject({
    id: eventRef.id,
    groupId,
    uid,
    displayName: String(eventInput.displayName || 'Lifter'),
    handle: eventInput.handle || null,
    photoURL: eventInput.photoURL || null,
    type,
    sessionId: hiddenFromFriends ? null : (eventInput.sessionId || null),
    date: eventInput.date || null,
    splitDay: hiddenFromFriends ? HIDDEN_LABEL : (eventInput.splitDay || null),
    summary: hiddenFromFriends
      ? HIDDEN_LABEL
      : String(eventInput.summary || '').trim().slice(0, 280),
    message:
      type === 'note'
        ? (hiddenFromFriends
            ? HIDDEN_LABEL
            : String(eventInput.message || eventInput.summary || '').trim().slice(0, 280))
        : null,
    topPR:
      hiddenFromFriends || authorPrivacy.hidePRs
        ? null
        : (eventInput.topPR || null),
    prLabel:
      hiddenFromFriends || authorPrivacy.hidePRs
        ? null
        : (eventInput.prLabel || null),
    xpEarned: hiddenFromFriends
      ? null
      : (typeof eventInput.xpEarned === 'number' ? eventInput.xpEarned : null),
    hiddenFromFriends,
    authorPrivacy,
    kudos: {
      '🔥': [],
      '💪': [],
      '👏': [],
    },
    comments: [],
    createdAt: now,
    updatedAt: now,
  });

  await setDoc(eventRef, payload);
  return payload;
}

/**
 * Toggle an emoji kudo (`🔥`, `💪`, `👏`) on a group activity event.
 */
export async function toggleEventKudos(eventId, uid, emoji) {
  assertCloudReady(uid, 'react to group posts');
  if (!eventId) throw new Error('Missing event ID.');
  if (!GROUP_KUDO_EMOJIS.includes(emoji)) {
    throw new Error('Unsupported reaction emoji.');
  }

  const eventRef = doc(firebaseDb, 'groupEvents', eventId);

  const updatedKudos = await runTransaction(firebaseDb, async (tx) => {
    const snap = await tx.get(eventRef);
    if (!snap.exists()) {
      throw new Error('Activity post no longer exists.');
    }
    const data = snap.data() || {};
    const currentKudos = data.kudos && typeof data.kudos === 'object' ? { ...data.kudos } : {};
    const currentList = Array.isArray(currentKudos[emoji]) ? [...currentKudos[emoji]] : [];

    const idx = currentList.indexOf(uid);
    if (idx >= 0) {
      currentList.splice(idx, 1);
    } else {
      currentList.push(uid);
    }

    const nextKudos = {
      ...currentKudos,
      [emoji]: currentList,
    };

    tx.update(eventRef, {
      kudos: nextKudos,
      updatedAt: Date.now(),
    });

    return nextKudos;
  });

  return { eventId, kudos: updatedKudos };
}

/**
 * Add a lightweight comment (1..200 chars, capped at 50 comments) to `groupEvents/{eventId}`.
 */
export async function addGroupEventComment(
  eventId,
  uid,
  { displayName = 'Lifter', handle = null, photoURL = null, text = '' } = {}
) {
  assertCloudReady(uid, 'comment on group posts');
  if (!eventId) throw new Error('Missing event ID.');

  const trimmed = String(text || '').trim();
  if (!trimmed) {
    throw new Error('Please enter a comment.');
  }
  const cleanText = trimmed.slice(0, 200);

  const eventRef = doc(firebaseDb, 'groupEvents', eventId);

  const result = await runTransaction(firebaseDb, async (tx) => {
    const snap = await tx.get(eventRef);
    if (!snap.exists()) {
      throw new Error('Activity post no longer exists.');
    }
    const data = snap.data() || {};
    const existing = Array.isArray(data.comments) ? [...data.comments] : [];
    const now = Date.now();
    const comment = cleanFirestoreObject({
      id: `cmt_${now}_${Math.random().toString(36).slice(2, 8)}`,
      uid,
      displayName: String(displayName || 'Lifter').trim().slice(0, 60) || 'Lifter',
      handle: handle || null,
      photoURL: photoURL || null,
      text: cleanText,
      createdAt: now,
    });

    const nextComments = [...existing, comment].slice(-50);
    tx.update(eventRef, {
      comments: nextComments,
      updatedAt: now,
    });

    return { comment, comments: nextComments };
  });

  return { eventId, ...result };
}

/**
 * Remove a comment from `groupEvents/{eventId}` if the caller authored the comment or the post.
 */
export async function deleteGroupEventComment(eventId, commentId, uid) {
  assertCloudReady(uid, 'delete comments');
  if (!eventId || !commentId) throw new Error('Missing comment details.');

  const eventRef = doc(firebaseDb, 'groupEvents', eventId);

  const nextComments = await runTransaction(firebaseDb, async (tx) => {
    const snap = await tx.get(eventRef);
    if (!snap.exists()) {
      throw new Error('Activity post no longer exists.');
    }
    const data = snap.data() || {};
    const existing = Array.isArray(data.comments) ? data.comments : [];
    const target = existing.find((c) => c && c.id === commentId);
    if (!target) {
      return existing;
    }
    if (target.uid !== uid && data.uid !== uid) {
      throw new Error('You can only delete your own comments.');
    }

    const updated = existing.filter((c) => c && c.id !== commentId);
    tx.update(eventRef, {
      comments: updated,
      updatedAt: Date.now(),
    });
    return updated;
  });

  return { eventId, commentId, comments: nextComments };
}

/**
 * Send a rate-limited (24h cooldown) friendly nudge event to an inactive group buddy.
 */
export async function sendGroupNudge(
  groupId,
  fromUid,
  targetMember,
  {
    fromDisplayName = 'Lifter',
    fromHandle = null,
    fromPhotoURL = null,
    message = '',
  } = {}
) {
  assertCloudReady(fromUid, 'send a nudge');
  if (!groupId) throw new Error('Select a group first.');

  const targetUid =
    typeof targetMember === 'string' ? targetMember : targetMember?.uid || '';
  if (!targetUid || targetUid === fromUid) {
    throw new Error('Choose a buddy to nudge.');
  }

  const targetDisplayName =
    String(
      (typeof targetMember === 'object' ? targetMember?.displayName : '') || 'Lifter'
    )
      .trim()
      .slice(0, 60) || 'Lifter';

  const eventsQ = query(
    collection(firebaseDb, 'groupEvents'),
    where('groupId', '==', groupId)
  );
  const eventsSnap = await getDocs(eventsQ);
  const recentEvents = eventsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

  const check = canSendNudge(
    recentEvents,
    fromUid,
    targetUid,
    Date.now(),
    DEFAULT_NUDGE_COOLDOWN_MS
  );
  if (!check.allowed) {
    const hrsLeft = Math.max(
      1,
      Math.ceil(check.cooldownRemainingMs / (60 * 60 * 1000))
    );
    throw new Error(
      `You already nudged ${targetDisplayName} recently. Try again in ~${hrsLeft}h.`
    );
  }

  const eventRef = doc(collection(firebaseDb, 'groupEvents'));
  const now = Date.now();
  const customMessage = String(message || '').trim().slice(0, 200);
  const summary =
    customMessage ||
    `Sent a friendly nudge to ${targetDisplayName} — time to get back under the bar!`;

  const payload = cleanFirestoreObject({
    id: eventRef.id,
    groupId,
    uid: fromUid,
    displayName: String(fromDisplayName || 'Lifter').trim().slice(0, 60) || 'Lifter',
    handle: fromHandle || null,
    photoURL: fromPhotoURL || null,
    type: 'nudge',
    targetUid,
    targetDisplayName,
    summary,
    message: customMessage || null,
    hiddenFromFriends: false,
    authorPrivacy: { ...DEFAULT_PRIVACY },
    kudos: {
      '🔥': [],
      '💪': [],
      '👏': [],
    },
    comments: [],
    createdAt: now,
    updatedAt: now,
  });

  await setDoc(eventRef, payload);
  return payload;
}
