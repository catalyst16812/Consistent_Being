import { normalizeExerciseKey } from './exerciseMatch.js';
import {
  GROUP_KUDO_EMOJIS,
  HIDDEN_LABEL,
  normalizePrivacy,
  resolveGroupEventPrivacy,
} from './leaderboardUtils.js';
import { RANK_TIERS } from './ranks.js';

export const FEED_CACHE_PREFIX = 'cb_friends_feed_cache_';
export const MAX_DASHBOARD_FEED_ITEMS = 5;
export const FEED_KUDO_EMOJIS = [...GROUP_KUDO_EMOJIS];

const RANK_UP_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

const MILESTONE_PRIORITY = {
  pr: 0,
  rank_up: 1,
  nudge: 2,
  streak: 3,
  workout: 4,
  note: 5,
};

function resolveStorage(storage) {
  if (storage && typeof storage.getItem === 'function') return storage;
  if (typeof window !== 'undefined' && window?.localStorage) {
    return window.localStorage;
  }
  return null;
}

function toTimestampMs(rawTs, fallbackDate = null) {
  if (typeof rawTs === 'number' && Number.isFinite(rawTs) && rawTs > 0) {
    return rawTs;
  }
  if (rawTs && typeof rawTs.toMillis === 'function') {
    const ms = Number(rawTs.toMillis());
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  if (rawTs && typeof rawTs.seconds === 'number') {
    const ms = rawTs.seconds * 1000;
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  if (typeof fallbackDate === 'string' && fallbackDate.trim()) {
    const clean = fallbackDate.trim();
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(clean)
      ? Date.parse(`${clean}T12:00:00Z`)
      : Date.parse(clean);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

function normalizeKudosMap(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const result = {};
  for (const emoji of FEED_KUDO_EMOJIS) {
    const arr = Array.isArray(src[emoji]) ? src[emoji] : [];
    result[emoji] = Array.from(
      new Set(arr.filter((id) => typeof id === 'string' && id.trim()))
    );
  }
  for (const [k, v] of Object.entries(src)) {
    if (result[k]) continue;
    if (Array.isArray(v)) {
      result[k] = Array.from(
        new Set(v.filter((id) => typeof id === 'string' && id.trim()))
      );
    }
  }
  return result;
}

function resolveActivityKudos(activityKudosById, milestoneId) {
  if (!activityKudosById || typeof activityKudosById !== 'object' || !milestoneId) {
    return normalizeKudosMap(null);
  }
  const entry = activityKudosById[milestoneId];
  if (!entry || typeof entry !== 'object') {
    return normalizeKudosMap(null);
  }
  return normalizeKudosMap(entry.kudos ?? entry);
}

function getRankTierIndex(rankTier, rankTierIndex = null) {
  if (typeof rankTierIndex === 'number' && Number.isFinite(rankTierIndex)) {
    return Math.max(0, Math.floor(rankTierIndex));
  }
  if (typeof rankTier !== 'string' || !rankTier.trim()) return 0;
  const clean = rankTier.trim().toLowerCase();
  const idx = RANK_TIERS.findIndex((t) => t.toLowerCase() === clean);
  return idx >= 0 ? idx : 0;
}

function findSessionPRDetails(session, friend) {
  const exercises = Array.isArray(session?.exercises) ? session.exercises : [];
  if (exercises.length === 0) return null;

  const unit = session?.unit || friend?.unit || 'kg';
  const topPRs = Array.isArray(friend?.topPRs) ? friend.topPRs : [];

  if (topPRs.length > 0) {
    const prByKey = new Map();
    for (const pr of topPRs) {
      const key = normalizeExerciseKey(pr?.exerciseName || pr?.name || '');
      if (key && !prByKey.has(key)) {
        prByKey.set(key, pr);
      }
    }

    let bestMatch = null;
    for (const ex of exercises) {
      const key = normalizeExerciseKey(ex?.name || ex?.exerciseName || '');
      if (!key) continue;
      const pr = prByKey.get(key);
      if (!pr) continue;

      const sets = Array.isArray(ex?.sets) ? ex.sets : [];
      let peakWeight = 0;
      let peakReps = 0;
      for (const s of sets) {
        if (!s || s.completed === false) continue;
        const w = Number(s.weight) || 0;
        const r = Number(s.reps) || 0;
        if (w > peakWeight || (w === peakWeight && r > peakReps)) {
          peakWeight = w;
          peakReps = r;
        }
      }

      const prPeak = Number(pr.peakWeight) || 0;
      const sameDate =
        typeof pr.date === 'string' &&
        typeof session?.date === 'string' &&
        pr.date.slice(0, 10) === session.date.slice(0, 10);
      const meetsPeak = prPeak > 0 ? peakWeight >= prPeak : peakWeight > 0;

      if ((sameDate && peakWeight > 0) || meetsPeak) {
        if (!bestMatch || peakWeight > bestMatch.peakWeight) {
          bestMatch = {
            exerciseName: ex.name || pr.exerciseName,
            peakWeight,
            reps: peakReps,
            unit: pr.unit || unit,
          };
        }
      }
    }
    return bestMatch;
  }

  let bestWeight = 0;
  let bestReps = 0;
  let bestExName = '';
  for (const ex of exercises) {
    const sets = Array.isArray(ex?.sets) ? ex.sets : [];
    for (const s of sets) {
      if (!s || s.completed === false) continue;
      const w = Number(s.weight) || 0;
      const r = Number(s.reps) || 0;
      if (w > bestWeight || (w === bestWeight && r > bestReps)) {
        bestWeight = w;
        bestReps = r;
        bestExName = ex.name || ex.exerciseName || 'Lift';
      }
    }
  }

  if (bestWeight <= 0 || !bestExName) return null;
  return {
    exerciseName: bestExName,
    peakWeight: bestWeight,
    reps: bestReps,
    unit,
  };
}

function buildWorkoutSummaryText(session) {
  const exercises = Array.isArray(session?.exercises) ? session.exercises : [];
  const totalSets = exercises.reduce(
    (sum, ex) => sum + (Array.isArray(ex?.sets) ? ex.sets.length : 0),
    0
  );
  const splitLabel = session?.splitDay || 'Workout Session';
  if (exercises.length === 0) return splitLabel;
  return `${splitLabel} · ${exercises.length} exercise${exercises.length === 1 ? '' : 's'} · ${totalSets} set${totalSets === 1 ? '' : 's'}`;
}

function normalizeGroupEventItem(ev, viewerUid, friendsByUid) {
  const friend = friendsByUid.get(ev?.uid) || null;
  const authorPrivacy = friend?.privacy ?? ev?.authorPrivacy ?? null;
  const resolved = resolveGroupEventPrivacy(ev, viewerUid, authorPrivacy);
  if (!resolved) return null;

  const type = resolved.type || 'workout';
  const isHidden = Boolean(resolved.isHidden);
  let summary = '';
  if (isHidden) {
    summary = HIDDEN_LABEL;
  } else if (type === 'nudge') {
    summary =
      resolved.summary ||
      (resolved.targetDisplayName
        ? `Nudged ${resolved.targetDisplayName} for a check-in`
        : 'Sent a friendly check-in nudge');
  } else if (type === 'note') {
    summary = resolved.message || resolved.summary || 'Posted a check-in note';
  } else {
    summary = resolved.summary || resolved.splitDay || 'Completed a workout';
  }

  return {
    id: String(resolved.id || `ge_${resolved.uid || 'anon'}_${resolved.createdAt || 0}`),
    source: 'groupEvent',
    groupEventId: resolved.id || null,
    groupId: resolved.groupId || null,
    milestoneType: type,
    uid: String(resolved.uid || ''),
    displayName: String(resolved.displayName || friend?.displayName || 'Lifter'),
    handle: resolved.handle ?? friend?.handle ?? null,
    photoURL: resolved.photoURL ?? friend?.photoURL ?? null,
    rankTier: resolved.rankTier ?? friend?.rankTier ?? null,
    rankTierIndex: resolved.rankTierIndex ?? friend?.rankTierIndex ?? null,
    sessionId: resolved.sessionId || null,
    date: resolved.date || null,
    splitDay: resolved.splitDay || null,
    summary,
    prLabel: isHidden ? null : resolved.prLabel || resolved.topPR || null,
    isHidden,
    kudos: normalizeKudosMap(resolved.kudos),
    createdAt: toTimestampMs(resolved.createdAt ?? resolved.updatedAt, resolved.date),
  };
}

/**
 * Build up to `limitCount` privacy-safe friend & group activity milestones
 * sorted newest-first, deduplicating `(uid, sessionId)` in favor of `groupEvent`.
 */
export function buildFriendActivityMilestones({
  friends = [],
  friendWorkoutsByUid = {},
  groupEvents = [],
  activityKudosById = {},
  viewerUid = null,
  limitCount = MAX_DASHBOARD_FEED_ITEMS,
  nowTs = Date.now(),
} = {}) {
  const cap = Number.isFinite(Number(limitCount))
    ? Math.max(0, Math.floor(Number(limitCount)))
    : MAX_DASHBOARD_FEED_ITEMS;
  if (cap === 0) return [];

  const safeFriends = Array.isArray(friends) ? friends.filter((f) => f && f.uid) : [];
  const friendsByUid = new Map();
  for (const f of safeFriends) {
    friendsByUid.set(f.uid, f);
  }

  const items = [];
  const seenIds = new Set();
  const groupSessionKeys = new Set();

  // 1. Normalize groupEvents first so shared sessions take precedence over synthesized ones
  const normalizedGroupItems = (Array.isArray(groupEvents) ? groupEvents : [])
    .map((ev) => normalizeGroupEventItem(ev, viewerUid, friendsByUid))
    .filter(Boolean)
    .sort((a, b) => b.createdAt - a.createdAt);

  for (const item of normalizedGroupItems) {
    if (seenIds.has(item.id)) continue;
    if (item.uid && item.sessionId) {
      const sessKey = `${item.uid}::${item.sessionId}`;
      if (groupSessionKeys.has(sessKey)) continue;
      groupSessionKeys.add(sessKey);
    }
    seenIds.add(item.id);
    items.push(item);
  }

  // 2. Synthesize friend workout, PR, and recent rank-up milestones
  const workoutsMap =
    friendWorkoutsByUid && typeof friendWorkoutsByUid === 'object'
      ? friendWorkoutsByUid
      : {};

  for (const friend of safeFriends) {
    const privacy = normalizePrivacy(friend.privacy);
    if (privacy.hideWorkouts) {
      continue;
    }

    const rawWorkouts = Array.isArray(workoutsMap[friend.uid])
      ? workoutsMap[friend.uid]
      : [];
    const seenSessionKeys = new Set();

    for (const session of rawWorkouts) {
      if (!session || session.hiddenFromFriends === true) continue;
      const sessionId = String(session.sessionId || session.id || session.date || '').trim();
      if (!sessionId) continue;

      const sessKey = `${friend.uid}::${sessionId}`;
      if (groupSessionKeys.has(sessKey) || seenSessionKeys.has(sessKey)) {
        continue;
      }
      seenSessionKeys.add(sessKey);

      const createdAt = toTimestampMs(
        session.updatedAt ?? session.createdAt,
        session.date
      );

      const workoutId = `fw_${friend.uid}_${sessionId}`;
      if (!seenIds.has(workoutId)) {
        seenIds.add(workoutId);
        items.push({
          id: workoutId,
          source: 'friendWorkout',
          groupEventId: null,
          groupId: null,
          milestoneType: 'workout',
          uid: friend.uid,
          displayName: String(friend.displayName || 'Lifter'),
          handle: friend.handle || null,
          photoURL: friend.photoURL || null,
          rankTier: friend.rankTier || null,
          rankTierIndex: friend.rankTierIndex ?? null,
          sessionId,
          date: session.date || null,
          splitDay: session.splitDay || null,
          summary: buildWorkoutSummaryText(session),
          prLabel: null,
          isHidden: false,
          kudos: resolveActivityKudos(activityKudosById, workoutId),
          createdAt,
        });
      }

      if (!privacy.hidePRs) {
        const pr = findSessionPRDetails(session, friend);
        if (pr) {
          const prId = `fpr_${friend.uid}_${sessionId}`;
          if (!seenIds.has(prId)) {
            seenIds.add(prId);
            const repsText = pr.reps > 0 ? ` × ${pr.reps}` : '';
            const prLabel = `${pr.exerciseName} · ${pr.peakWeight} ${pr.unit}${repsText}`;
            items.push({
              id: prId,
              source: 'friendPR',
              groupEventId: null,
              groupId: null,
              milestoneType: 'pr',
              uid: friend.uid,
              displayName: String(friend.displayName || 'Lifter'),
              handle: friend.handle || null,
              photoURL: friend.photoURL || null,
              rankTier: friend.rankTier || null,
              rankTierIndex: friend.rankTierIndex ?? null,
              sessionId,
              date: session.date || null,
              splitDay: session.splitDay || null,
              summary: `PR: ${pr.exerciseName} (${pr.peakWeight} ${pr.unit}${repsText})`,
              prLabel,
              isHidden: false,
              kudos: resolveActivityKudos(activityKudosById, prId),
              createdAt,
            });
          }
        }
      }
    }

    // Rank-up milestone if above 'Iron Rookie' and rankUpdatedAt within last 14 days
    const rankTier = typeof friend.rankTier === 'string' ? friend.rankTier.trim() : '';
    const tierIndex = getRankTierIndex(rankTier, friend.rankTierIndex);
    const rankUpdatedAt = Number(friend.rankUpdatedAt);
    const isWithinWindow =
      Number.isFinite(rankUpdatedAt) &&
      rankUpdatedAt > 0 &&
      nowTs - rankUpdatedAt <= RANK_UP_WINDOW_MS;

    if (rankTier && rankTier !== 'Iron Rookie' && tierIndex > 0 && isWithinWindow) {
      const rankId = `frank_${friend.uid}_${rankTier}`;
      if (!seenIds.has(rankId)) {
        seenIds.add(rankId);
        items.push({
          id: rankId,
          source: 'friendRank',
          groupEventId: null,
          groupId: null,
          milestoneType: 'rank_up',
          uid: friend.uid,
          displayName: String(friend.displayName || 'Lifter'),
          handle: friend.handle || null,
          photoURL: friend.photoURL || null,
          rankTier,
          rankTierIndex: tierIndex,
          sessionId: null,
          date: null,
          splitDay: null,
          summary: `Ranked up to ${rankTier}`,
          prLabel: null,
          isHidden: false,
          kudos: resolveActivityKudos(activityKudosById, rankId),
          createdAt: rankUpdatedAt,
        });
      }
    }
  }

  items.sort((a, b) => {
    if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
    const pa = MILESTONE_PRIORITY[a.milestoneType] ?? 99;
    const pb = MILESTONE_PRIORITY[b.milestoneType] ?? 99;
    if (pa !== pb) return pa - pb;
    return String(a.id).localeCompare(String(b.id));
  });

  return items.slice(0, cap);
}

/**
 * Purely toggle `uid` inside `kudosMap[emoji]` and return a new normalized map.
 */
export function toggleLocalKudos(kudosMap = {}, uid, emoji) {
  const base = normalizeKudosMap(kudosMap);
  if (!uid || !emoji) return base;

  const list = Array.isArray(base[emoji]) ? [...base[emoji]] : [];
  const idx = list.indexOf(uid);
  if (idx >= 0) {
    list.splice(idx, 1);
  } else {
    list.push(uid);
  }

  return {
    ...base,
    [emoji]: list,
  };
}

/**
 * Safely read cached dashboard feed items for `uid` (Node & incognito safe).
 */
export function loadCachedFeed(uid, storage = null) {
  if (!uid) return [];
  try {
    const target = resolveStorage(storage);
    if (!target) return [];
    const raw = target.getItem(`${FEED_CACHE_PREFIX}${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.items)
        ? parsed.items
        : [];
    return list
      .filter((item) => item && typeof item === 'object' && item.id)
      .slice(0, MAX_DASHBOARD_FEED_ITEMS);
  } catch {
    return [];
  }
}

/**
 * Safely persist up to `MAX_DASHBOARD_FEED_ITEMS` cached dashboard feed items for `uid`.
 */
export function saveCachedFeed(uid, items = [], storage = null) {
  if (!uid) return false;
  try {
    const target = resolveStorage(storage);
    if (!target || typeof target.setItem !== 'function') return false;
    const safeItems = Array.isArray(items)
      ? items.filter((item) => item && typeof item === 'object' && item.id).slice(0, MAX_DASHBOARD_FEED_ITEMS)
      : [];
    target.setItem(`${FEED_CACHE_PREFIX}${uid}`, JSON.stringify(safeItems));
    return true;
  } catch {
    return false;
  }
}
