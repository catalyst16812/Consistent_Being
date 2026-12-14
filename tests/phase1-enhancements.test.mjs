import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  FEED_CACHE_PREFIX,
  MAX_DASHBOARD_FEED_ITEMS,
  buildFriendActivityMilestones,
  loadCachedFeed,
  saveCachedFeed,
  toggleLocalKudos,
} from '../src/utils/feedUtils.js';
import {
  computeSessionComparison,
  findLatestSessionForSplitDay,
  getAvailableSplitDayOptions,
} from '../src/utils/compareUtils.js';
import {
  collectSplitExerciseNames,
  normalizeImportedSplitDays,
  resolveFriendSplitForImport,
} from '../src/utils/splitUtils.js';
import {
  RANK_TIERS,
  getRankAvatarBorder,
  resolvePinnedPRs,
} from '../src/utils/ranks.js';
import {
  HIDDEN_LABEL,
  buildPublicProfilePayload,
} from '../src/utils/privacy.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('Phase 1.1 — Dashboard Friends Activity Feed (feedUtils)', () => {
  it('caps milestones at 5, deduplicates (uid, sessionId) in favor of groupEvent, and sorts newest-first', () => {
    const nowTs = Date.UTC(2026, 3, 10, 12, 0, 0);
    const friends = [
      {
        uid: 'u_alex',
        displayName: 'Alex',
        handle: 'alexlifts',
        rankTier: 'Gold Standard',
        rankTierIndex: 3,
        rankUpdatedAt: nowTs - 2 * 86400000, // 2 days ago (within 14d window)
        topPRs: [{ exerciseName: 'Barbell Squat', peakWeight: 140, unit: 'kg', date: '2026-04-09' }],
        privacy: {},
      },
      {
        uid: 'u_sam',
        displayName: 'Sam',
        handle: 'samfit',
        rankTier: 'Silver Grinder',
        rankTierIndex: 2,
        rankUpdatedAt: nowTs - 20 * 86400000, // 20 days ago (outside 14d window -> excluded)
        privacy: {},
      },
    ];

    const friendWorkoutsByUid = {
      u_alex: [
        {
          sessionId: 'sess-shared',
          date: '2026-04-09',
          splitDay: 'Legs',
          updatedAt: nowTs - 3600000,
          exercises: [
            { name: 'Barbell Squat', sets: [{ weight: 140, reps: 5 }] },
          ],
        },
        {
          sessionId: 'sess-old',
          date: '2026-04-06',
          splitDay: 'Push',
          updatedAt: nowTs - 4 * 86400000,
          exercises: [
            { name: 'Flat Barbell Bench Press', sets: [{ weight: 100, reps: 5 }] },
          ],
        },
      ],
      u_sam: [
        {
          sessionId: 'sam-1',
          date: '2026-04-10',
          splitDay: 'Pull',
          updatedAt: nowTs - 1000,
          exercises: [
            { name: 'Barbell Deadlift', sets: [{ weight: 160, reps: 3 }] },
          ],
        },
        {
          sessionId: 'sam-2',
          date: '2026-04-08',
          splitDay: 'Upper',
          updatedAt: nowTs - 2 * 86400000,
          exercises: [{ name: 'Overhead Press', sets: [{ weight: 60, reps: 8 }] }],
        },
        {
          sessionId: 'sam-3',
          date: '2026-04-07',
          splitDay: 'Lower',
          updatedAt: nowTs - 3 * 86400000,
          exercises: [{ name: 'Leg Press', sets: [{ weight: 200, reps: 10 }] }],
        },
      ],
    };

    const groupEvents = [
      {
        id: 'ge-alex-shared',
        groupId: 'grp-1',
        type: 'workout',
        uid: 'u_alex',
        displayName: 'Alex',
        sessionId: 'sess-shared',
        date: '2026-04-09',
        splitDay: 'Legs',
        summary: 'Shared Legs session from group',
        kudos: { '🔥': ['viewer-1'], '💪': [], '👏': [] },
        createdAt: nowTs - 3600000,
      },
    ];

    const activityKudosById = {
      'fw_u_sam_sam-1': { kudos: { '🔥': ['u_alex'], '💪': ['viewer-1'], '👏': [] } },
    };

    const items = buildFriendActivityMilestones({
      friends,
      friendWorkoutsByUid,
      groupEvents,
      activityKudosById,
      viewerUid: 'viewer-1',
      nowTs,
    });

    assert.equal(items.length, MAX_DASHBOARD_FEED_ITEMS);
    assert.equal(items.length, 5);

    // Must never contain synthesized fw_u_alex_sess-shared because groupEvent took precedence
    assert.equal(items.some((i) => i.id === 'fw_u_alex_sess-shared'), false);
    assert.equal(items.some((i) => i.id === 'ge-alex-shared' && i.source === 'groupEvent'), true);

    // Rank-up within 14 days for Alex should appear; Sam's 20-day-old rank-up should not
    assert.equal(items.some((i) => i.id === 'frank_u_alex_Gold Standard' && i.milestoneType === 'rank_up'), true);
    assert.equal(items.some((i) => i.uid === 'u_sam' && i.milestoneType === 'rank_up'), false);

    // Activity kudos hydrated for synthesized item
    const samWorkout = items.find((i) => i.id === 'fw_u_sam_sam-1');
    assert.ok(samWorkout);
    assert.deepEqual(samWorkout.kudos['🔥'], ['u_alex']);
    assert.deepEqual(samWorkout.kudos['💪'], ['viewer-1']);

    // Sorted descending by createdAt
    for (let i = 1; i < items.length; i += 1) {
      assert.ok(items[i - 1].createdAt >= items[i].createdAt);
    }
  });

  it('enforces hideWorkouts, hidePRs, hiddenFromFriends, and suppresses Iron Rookie rank-ups', () => {
    const nowTs = Date.UTC(2026, 3, 10, 12, 0, 0);
    const friends = [
      {
        uid: 'u_hidden_wo',
        displayName: 'HiddenWorkouts',
        rankTier: 'Gold Standard',
        rankTierIndex: 3,
        rankUpdatedAt: nowTs - 1000,
        privacy: { hideWorkouts: true },
      },
      {
        uid: 'u_hidden_pr',
        displayName: 'HiddenPRs',
        rankTier: 'Iron Rookie',
        rankTierIndex: 0,
        rankUpdatedAt: nowTs - 1000,
        privacy: { hidePRs: true },
      },
    ];

    const friendWorkoutsByUid = {
      u_hidden_wo: [
        {
          sessionId: 'secret-wo',
          date: '2026-04-10',
          splitDay: 'Push',
          updatedAt: nowTs - 2000,
          exercises: [{ name: 'Bench Press', sets: [{ weight: 120, reps: 5 }] }],
        },
      ],
      u_hidden_pr: [
        {
          sessionId: 'private-session',
          hiddenFromFriends: true,
          date: '2026-04-10',
          splitDay: 'Secret Day',
          updatedAt: nowTs - 1500,
          exercises: [{ name: 'Squat', sets: [{ weight: 200, reps: 1 }] }],
        },
        {
          sessionId: 'visible-session',
          hiddenFromFriends: false,
          date: '2026-04-09',
          splitDay: 'Upper',
          updatedAt: nowTs - 3000,
          exercises: [{ name: 'Overhead Press', sets: [{ weight: 75, reps: 5 }] }],
        },
      ],
    };

    const groupEvents = [
      {
        id: 'ge-hidden-wo',
        groupId: 'grp-1',
        type: 'workout',
        uid: 'u_hidden_wo',
        displayName: 'HiddenWorkouts',
        splitDay: 'Top Secret Split',
        summary: 'Lifted 200kg',
        createdAt: nowTs - 500,
      },
    ];

    const items = buildFriendActivityMilestones({
      friends,
      friendWorkoutsByUid,
      groupEvents,
      viewerUid: 'viewer-1',
      nowTs,
    });

    // u_hidden_wo workouts & rank-up are skipped; groupEvent is masked with HIDDEN_LABEL
    assert.equal(items.some((i) => i.id === 'fw_u_hidden_wo_secret-wo'), false);
    assert.equal(items.some((i) => i.id === 'frank_u_hidden_wo_Gold Standard'), false);
    const maskedGe = items.find((i) => i.id === 'ge-hidden-wo');
    assert.ok(maskedGe);
    assert.equal(maskedGe.isHidden, true);
    assert.equal(maskedGe.summary, HIDDEN_LABEL);
    assert.equal(maskedGe.summary.includes('200kg'), false);

    // hiddenFromFriends session excluded; hidePRs suppresses friendPR; Iron Rookie never emits rank_up
    assert.equal(items.some((i) => i.sessionId === 'private-session'), false);
    assert.equal(items.some((i) => i.id === 'fw_u_hidden_pr_visible-session'), true);
    assert.equal(items.some((i) => i.id === 'fpr_u_hidden_pr_visible-session'), false);
    assert.equal(items.some((i) => i.milestoneType === 'rank_up' && i.uid === 'u_hidden_pr'), false);
  });

  it('toggleLocalKudos toggles uid cleanly without mutating original map', () => {
    const initial = { '🔥': ['u1'], '💪': [], '👏': [] };
    const added = toggleLocalKudos(initial, 'u2', '🔥');
    assert.deepEqual(added['🔥'], ['u1', 'u2']);
    assert.deepEqual(initial['🔥'], ['u1']);

    const removed = toggleLocalKudos(added, 'u1', '🔥');
    assert.deepEqual(removed['🔥'], ['u2']);
  });

  it('loadCachedFeed and saveCachedFeed handle mock, throwing, and null storage safely', () => {
    const store = new Map();
    const mockStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    };

    const manyItems = Array.from({ length: 8 }, (_, idx) => ({
      id: `item-${idx}`,
      summary: `Summary ${idx}`,
    }));

    assert.equal(saveCachedFeed('uid-1', manyItems, mockStorage), true);
    assert.ok(store.has(`${FEED_CACHE_PREFIX}uid-1`));
    const loaded = loadCachedFeed('uid-1', mockStorage);
    assert.equal(loaded.length, MAX_DASHBOARD_FEED_ITEMS);
    assert.equal(loaded[0].id, 'item-0');

    // Corrupted JSON resilience
    store.set(`${FEED_CACHE_PREFIX}uid-bad`, '{not-valid-json');
    assert.deepEqual(loadCachedFeed('uid-bad', mockStorage), []);

    // Throwing storage resilience
    const throwingStorage = {
      getItem: () => {
        throw new Error('Quota/SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    assert.equal(saveCachedFeed('uid-1', manyItems, throwingStorage), false);
    assert.deepEqual(loadCachedFeed('uid-1', throwingStorage), []);

    // Null storage & empty uid resilience
    assert.equal(saveCachedFeed('', manyItems, null), false);
    assert.deepEqual(loadCachedFeed('', null), []);
    assert.deepEqual(loadCachedFeed('uid-1', null), []);
  });
});

describe('Phase 1.2 — Session-Level Workout Comparison (compareUtils)', () => {
  const mySessions = [
    {
      sessionId: 'my-push-old',
      date: '2026-04-01',
      splitDay: 'Day 1 - Push',
      updatedAt: 100,
      exercises: [
        { name: 'Flat Barbell Bench Press', sets: [{ weight: 90, reps: 5 }] },
      ],
    },
    {
      sessionId: 'my-push-new',
      date: '2026-04-08',
      splitDay: 'Day 1 - Push',
      updatedAt: 200,
      exercises: [
        {
          name: 'Flat Barbell Bench Press',
          sets: [
            { weight: 100, reps: 5 },
            { weight: 100, reps: 5 },
          ],
        },
        {
          name: 'Lateral Raise',
          sets: [{ weight: 15, reps: 12 }],
        },
      ],
    },
  ];

  const friendSessions = [
    {
      sessionId: 'fr-push-visible',
      date: '2026-04-07',
      splitDay: 'Push',
      exercises: [
        {
          name: 'Flat Barbell Bench Press',
          sets: [
            { weight: 225, reps: 5 },
            { weight: 225, reps: 5 },
          ],
        },
        {
          name: 'Incline Dumbbell Press',
          sets: [{ weight: 70, reps: 10 }],
        },
      ],
    },
    {
      sessionId: 'fr-push-secret',
      date: '2026-04-09',
      splitDay: 'Push',
      hiddenFromFriends: true,
      exercises: [{ name: 'Flat Barbell Bench Press', sets: [{ weight: 315, reps: 5 }] }],
    },
  ];

  it('aligns split days across Day-N prefixes, filters hidden sessions, and finds latest session', () => {
    const options = getAvailableSplitDayOptions(mySessions, friendSessions, {
      hideWorkouts: false,
    });
    assert.equal(options.length, 1);
    assert.equal(options[0].key, 'push');
    assert.equal(options[0].label, 'Push');
    assert.equal(options[0].mySessions.length, 2);
    assert.equal(options[0].friendSessions.length, 1);
    assert.equal(options[0].friendSessions[0].sessionId, 'fr-push-visible');

    const latestMine = findLatestSessionForSplitDay(mySessions, 'Push');
    assert.equal(latestMine?.sessionId, 'my-push-new');

    const latestFriend = findLatestSessionForSplitDay(friendSessions, 'Day 1 - Push', {
      excludeHidden: true,
    });
    assert.equal(latestFriend?.sessionId, 'fr-push-visible');

    // When hideWorkouts is true, friend sessions are omitted from options
    const hiddenOpts = getAvailableSplitDayOptions(mySessions, friendSessions, {
      hideWorkouts: true,
    });
    assert.equal(hiddenOpts[0].friendSessions.length, 0);
  });

  it('computes exercise-by-exercise totals with kg <-> lbs conversion and accurate leaders', () => {
    const result = computeSessionComparison({
      mySession: mySessions[1],
      friendSession: friendSessions[0],
      myUnit: 'kg',
      friendUnit: 'lbs',
      friendPrivacy: { hideWorkouts: false, hidePRs: false },
    });

    assert.equal(result.hidden, false);
    assert.equal(result.prsHidden, false);
    assert.equal(result.myMeta.totalSets, 3);
    // 100*5 + 100*5 + 15*12 = 1180 kg
    assert.equal(result.myMeta.totalVolume, 1180);

    // Friend: 225*5*2 + 70*10 = 2950 lbs -> ~1338.1 kg
    assert.equal(result.friendMeta.totalSets, 3);
    assert.equal(result.friendMeta.totalVolume, 2950);
    assert.ok(Math.abs(result.friendMeta.totalVolumeInMyUnit - 1338.1) < 0.2);

    // Union of 3 exercises: Bench, Lateral Raise (mine only), Incline DB Press (friend only)
    assert.equal(result.exercises.length, 3);
    const benchRow = result.exercises.find((e) => e.exerciseKey === 'flat barbell bench press');
    assert.ok(benchRow);
    // 1000 kg vs 2250 lbs (~1020.6 kg) -> friend leads
    assert.equal(benchRow.leader, 'friend');
    assert.equal(benchRow.mine.maxWeight, 100);
    assert.equal(benchRow.friend.maxWeight, 225);
    assert.ok(Math.abs(benchRow.friend.maxWeightInMyUnit - 102.1) < 0.2);

    const latRow = result.exercises.find((e) => e.exerciseKey === 'lateral raise');
    assert.equal(latRow.friend, null);
    assert.equal(latRow.leader, null);
  });

  it('masks friend session completely when hideWorkouts or hiddenFromFriends is true, and masks weights/volume when hidePRs is true', () => {
    const hiddenWorkoutsComp = computeSessionComparison({
      mySession: mySessions[1],
      friendSession: friendSessions[0],
      myUnit: 'kg',
      friendUnit: 'lbs',
      friendPrivacy: { hideWorkouts: true },
    });

    assert.equal(hiddenWorkoutsComp.hidden, true);
    assert.equal(hiddenWorkoutsComp.friendMeta.splitDay, HIDDEN_LABEL);
    assert.equal(hiddenWorkoutsComp.friendMeta.totalSets, HIDDEN_LABEL);
    assert.equal(hiddenWorkoutsComp.friendMeta.totalVolume, HIDDEN_LABEL);
    assert.equal(JSON.stringify(hiddenWorkoutsComp).includes('225'), false);
    assert.equal(JSON.stringify(hiddenWorkoutsComp).includes('2950'), false);

    // hiddenFromFriends session also fully masks
    const hiddenSessComp = computeSessionComparison({
      mySession: mySessions[1],
      friendSession: friendSessions[1],
      myUnit: 'kg',
      friendUnit: 'kg',
      friendPrivacy: { hideWorkouts: false },
    });
    assert.equal(hiddenSessComp.hidden, true);
    assert.equal(JSON.stringify(hiddenSessComp).includes('315'), false);

    // hidePRs: keeps setsCount & splitDay, masks sets/volume/maxWeight/leader
    const hiddenPRComp = computeSessionComparison({
      mySession: mySessions[1],
      friendSession: friendSessions[0],
      myUnit: 'kg',
      friendUnit: 'lbs',
      friendPrivacy: { hideWorkouts: false, hidePRs: true },
    });
    assert.equal(hiddenPRComp.hidden, false);
    assert.equal(hiddenPRComp.prsHidden, true);
    assert.equal(hiddenPRComp.friendMeta.totalSets, 3);
    assert.equal(hiddenPRComp.friendMeta.totalVolume, HIDDEN_LABEL);
    assert.equal(hiddenPRComp.friendMeta.totalVolumeInMyUnit, HIDDEN_LABEL);

    const benchRow = hiddenPRComp.exercises.find((e) => e.exerciseKey === 'flat barbell bench press');
    assert.equal(benchRow.friend.setsCount, 2);
    assert.equal(benchRow.friend.sets, HIDDEN_LABEL);
    assert.equal(benchRow.friend.volume, HIDDEN_LABEL);
    assert.equal(benchRow.friend.maxWeight, HIDDEN_LABEL);
    assert.equal(benchRow.leader, null);
    assert.equal(JSON.stringify(hiddenPRComp.exercises.map((e) => e.friend)).includes('225'), false);
  });

  it('discards negative weights/reps and Infinity in computeSessionComparison', () => {
    const negRes = computeSessionComparison({
      mySession: {
        sessionId: 'neg-mine',
        date: '2026-04-10',
        splitDay: 'Push',
        exercises: [
          {
            name: 'Flat Barbell Bench Press',
            sets: [
              { weight: -10, reps: 5 },
              { weight: 100, reps: -5 },
              { weight: 50, reps: 5 },
            ],
          },
        ],
      },
      friendSession: {
        sessionId: 'inf-friend',
        date: '2026-04-10',
        splitDay: 'Push',
        exercises: [
          {
            name: 'Flat Barbell Bench Press',
            sets: [{ weight: Infinity, reps: 5 }],
          },
        ],
      },
      myUnit: 'kg',
      friendUnit: 'kg',
      friendPrivacy: { hideWorkouts: false, hidePRs: false },
    });

    assert.equal(negRes.myMeta.totalVolume, 250);
    assert.equal(negRes.myMeta.totalSets, 1);
    assert.equal(negRes.friendMeta.totalVolume, 0);
    assert.equal(negRes.friendMeta.totalSets, 0);
  });
});

describe('Phase 1.3 — Clone / Import Friend Split (splitUtils)', () => {
  it('normalizeImportedSplitDays drops empty days, clamps sets 1..10, caps at 7 days, and generates unique keys', () => {
    const rawDays = [
      { label: 'Empty Day', exercises: [] },
      ...Array.from({ length: 8 }, (_, idx) => ({
        label: idx === 0 ? 'Push' : 'Push', // duplicate labels must still yield unique keys
        exercises: [
          { name: 'Flat Barbell Bench Press', sets: 20, targetReps: '6-8' },
          { name: '', sets: 3 },
        ],
      })),
    ];

    const normalized = normalizeImportedSplitDays(rawDays);
    assert.equal(normalized.length, 7);
    assert.equal(normalized[0].exercises.length, 1);
    assert.equal(normalized[0].exercises[0].sets, 10);
    assert.equal(normalized[0].exercises[0].targetReps, '6-8');
    assert.equal(new Set(normalized.map((d) => d.key)).size, 7);
    assert.deepEqual(normalizeImportedSplitDays([]), []);
  });

  it('resolveFriendSplitForImport respects priority (activeSplit -> preset -> workouts) and rejects hideWorkouts', () => {
    // 1. hideWorkouts rejection
    const blocked = resolveFriendSplitForImport(
      {
        privacy: { hideWorkouts: true },
        activeSplitKey: 'preset-ppl-3',
      },
      []
    );
    assert.equal(blocked.available, false);
    assert.equal(blocked.hidden, true);
    assert.equal(blocked.reason, HIDDEN_LABEL);
    assert.deepEqual(blocked.days, []);

    // 2. activeSplit direct
    const fromActive = resolveFriendSplitForImport({
      splitName: 'Arnold Split',
      activeSplit: [
        {
          label: 'Chest & Back',
          exercises: [{ name: 'Flat Barbell Bench Press', sets: 4, targetReps: '8-10' }],
        },
      ],
    });
    assert.equal(fromActive.available, true);
    assert.equal(fromActive.splitName, 'Arnold Split');
    assert.equal(fromActive.days.length, 1);

    // 3. Preset fallback
    const fromPreset = resolveFriendSplitForImport({
      activeSplitKey: 'preset-ppl-3',
      activeSplit: [],
    });
    assert.equal(fromPreset.available, true);
    assert.equal(fromPreset.days.length, 3);

    // 4. Workout-derived fallback excluding hiddenFromFriends
    const fromWorkouts = resolveFriendSplitForImport({}, [
      {
        sessionId: 's-hidden',
        date: '2026-04-09',
        splitDay: 'Hidden Day',
        hiddenFromFriends: true,
        exercises: [{ name: 'Deadlift', sets: [{ weight: 100, reps: 5 }] }],
      },
      {
        sessionId: 's-vis',
        date: '2026-04-08',
        splitDay: 'Full Body',
        exercises: [
          { name: 'Barbell Squat', sets: [{ weight: 120, reps: 5 }, { weight: 120, reps: 5 }] },
          { name: 'Pull-Up', sets: [{ weight: 0, reps: 10 }] },
        ],
      },
    ]);
    assert.equal(fromWorkouts.available, true);
    assert.equal(fromWorkouts.days.length, 1);
    assert.equal(fromWorkouts.days[0].short, 'Full Body');
    assert.equal(fromWorkouts.days[0].exercises[0].sets, 2);
  });

  it('collectSplitExerciseNames deduplicates case-insensitively', () => {
    const names = collectSplitExerciseNames([
      { exercises: [{ name: 'Flat Barbell Bench Press' }, { name: 'Pull-Up' }] },
      { exercises: [{ name: 'flat barbell bench press' }, { name: 'Barbell Squat' }] },
    ]);
    assert.deepEqual(names, ['Flat Barbell Bench Press', 'Pull-Up', 'Barbell Squat']);
  });
});

describe('Phase 1.4 — Richer Profile Cards (ranks & privacy)', () => {
  it('getRankAvatarBorder returns distinct styles for all 7 tiers and clamps invalid inputs', () => {
    assert.equal(RANK_TIERS.length, 7);
    const seenBorders = new Set();
    for (let i = 0; i < RANK_TIERS.length; i += 1) {
      const byIndex = getRankAvatarBorder(i);
      const byName = getRankAvatarBorder(RANK_TIERS[i]);
      const byObj = getRankAvatarBorder({ tierIndex: i, tierName: RANK_TIERS[i] });
      assert.equal(byIndex.tierIndex, i);
      assert.equal(byIndex.tierName, RANK_TIERS[i]);
      assert.deepEqual(byName, byIndex);
      assert.deepEqual(byObj, byIndex);
      assert.ok(byIndex.borderClass);
      assert.ok(byIndex.ringClass);
      assert.ok(byIndex.glowColor);
      seenBorders.add(byIndex.borderClass);
    }
    assert.equal(seenBorders.size, 7);
    assert.equal(getRankAvatarBorder(-5).tierIndex, 0);
    assert.equal(getRankAvatarBorder(99).tierIndex, 6);
  });

  it('resolvePinnedPRs caps at 3, excludes hiddenFromFriends, matches case-insensitively, and falls back when empty', () => {
    const history = [
      {
        sessionId: 's1',
        date: '2026-04-01',
        exercises: [
          { name: 'Flat Barbell Bench Press', sets: [{ weight: 100, reps: 5 }] },
          { name: 'Barbell Squat', sets: [{ weight: 140, reps: 5 }] },
          { name: 'Barbell Deadlift', sets: [{ weight: 180, reps: 3 }] },
          { name: 'Overhead Press', sets: [{ weight: 65, reps: 5 }] },
        ],
      },
      {
        sessionId: 's2',
        date: '2026-04-05',
        hiddenFromFriends: true,
        exercises: [
          { name: 'Flat Barbell Bench Press', sets: [{ weight: 150, reps: 1 }] },
        ],
      },
    ];

    const pinned = resolvePinnedPRs(
      history,
      ['overhead press', 'flat barbell bench press', 'barbell squat', 'barbell deadlift'],
      [],
      'kg',
      3
    );
    assert.equal(pinned.length, 3);
    assert.equal(pinned[0].exerciseName, 'Overhead Press');
    assert.equal(pinned[1].peakWeight, 100); // hidden 150 excluded

    const fallback = resolvePinnedPRs(history, [], ['Barbell Squat'], 'kg', 3);
    assert.equal(fallback.length, 3);
    assert.equal(fallback[0].exerciseName, 'Barbell Squat');
  });

  it('buildPublicProfilePayload never leaks weight fields and enforces privacy flags for new Phase 1.4/2.1 fields', () => {
    const baseState = {
      userProfile: {
        displayName: 'Nikhil',
        bio: '  Chasing 500 DOTS  ',
        primaryGoal: 'Strength PRs',
        unit: 'lbs',
        currentWeight: 176.37, // ~80kg
        goalWeight: 170,
        activeSplitKey: 'preset-ppl-3',
        pinnedPRs: ['Flat Barbell Bench Press', 'Barbell Squat'],
        rankUpdatedAt: 1700000000000,
        privacy: {},
      },
      weightHistory: [{ date: '2026-04-08', weight: 176.37 }],
      workoutHistory: [
        {
          sessionId: 'w1',
          date: '2026-04-08',
          exercises: [
            { name: 'Flat Barbell Bench Press', sets: [{ weight: 225, reps: 5 }] },
            { name: 'Barbell Squat', sets: [{ weight: 315, reps: 5 }] },
            { name: 'Barbell Deadlift', sets: [{ weight: 405, reps: 3 }] },
          ],
        },
      ],
      attendanceHistory: [],
    };

    const openPayload = buildPublicProfilePayload('uid-1', { uid: 'uid-1' }, baseState);
    assert.equal('currentWeight' in openPayload, false);
    assert.equal('goalWeight' in openPayload, false);
    assert.equal('weightHistory' in openPayload, false);
    assert.equal(openPayload.bio, 'Chasing 500 DOTS');
    assert.equal(openPayload.primaryGoal, 'Strength PRs');
    assert.equal(openPayload.pinnedPRs.length, 2);
    assert.ok(Array.isArray(openPayload.activeSplit) && openPayload.activeSplit.length === 3);
    assert.equal(typeof openPayload.dotsScore, 'number');
    assert.ok(openPayload.dotsScore > 250); // lbs converted properly to kg (~80kg bw, ~490kg Big3 total)
    assert.equal(typeof openPayload.improvementPct, 'number');
    assert.equal(openPayload.rankUpdatedAt, 1700000000000);
    assert.ok(openPayload.lastActiveAt > 0);

    // hideBodyweight -> dotsScore null, other workout fields still present
    const hideBwPayload = buildPublicProfilePayload('uid-1', { uid: 'uid-1' }, {
      ...baseState,
      userProfile: { ...baseState.userProfile, privacy: { hideBodyweight: true } },
    });
    assert.equal(hideBwPayload.dotsScore, null);
    assert.equal(hideBwPayload.pinnedPRs.length, 2);

    // hidePRs -> pinnedPRs [], dotsScore null, improvementPct null
    const hidePrPayload = buildPublicProfilePayload('uid-1', { uid: 'uid-1' }, {
      ...baseState,
      userProfile: { ...baseState.userProfile, privacy: { hidePRs: true } },
    });
    assert.deepEqual(hidePrPayload.pinnedPRs, []);
    assert.equal(hidePrPayload.dotsScore, null);
    assert.equal(hidePrPayload.improvementPct, null);

    // hideWorkouts -> activeSplit null, rankUpdatedAt null, lastActiveAt null, dotsScore null, improvementPct null
    const hideWoPayload = buildPublicProfilePayload('uid-1', { uid: 'uid-1' }, {
      ...baseState,
      userProfile: { ...baseState.userProfile, privacy: { hideWorkouts: true } },
    });
    assert.equal(hideWoPayload.activeSplit, null);
    assert.equal(hideWoPayload.rankUpdatedAt, null);
    assert.equal(hideWoPayload.lastActiveAt, null);
    assert.equal(hideWoPayload.dotsScore, null);
    assert.equal(hideWoPayload.improvementPct, null);
    assert.deepEqual(hideWoPayload.pinnedPRs, []);
  });
});

describe('Phase 1 — Static Architecture & UI Guards', () => {
  it('CompareFriendView extracts :uid route param', () => {
    const src = readRepoFile('src/components/CompareFriendView.jsx');
    assert.match(src, /const\s*\{\s*uid\s*:\s*routeUid/);
    assert.match(src, /friendUid\s*=\s*routeUid\s*\|\|\s*legacyFriendUid/);
  });

  it('ProfileView self-fetches friend data when routeUid is visited without props', () => {
    const src = readRepoFile('src/components/ProfileView.jsx');
    assert.match(src, /fetchFriendData\s*\(\s*routeUid/);
    assert.match(src, /shouldSelfFetchFriend/);
    assert.match(src, /BadgeTrophyCase/);
  });

  it('WorkoutListView guards firstExercise?.name and cloudSync delegates to canonical buildPublicProfilePayload', () => {
    const wlSrc = readRepoFile('src/components/WorkoutListView.jsx');
    assert.match(wlSrc, /firstExerciseName=\{firstExercise\?\.name \|\| ''\}/);
    assert.match(wlSrc, /firstExercise \? getGhost\(firstExercise\.name/);

    const csSrc = readRepoFile('src/services/cloudSync.js');
    assert.match(csSrc, /from\s+['"]\.\.\/utils\/privacy\.js['"]/);
    assert.match(csSrc, /buildPublicProfilePayload/);
  });

  it('DashboardView mounts FriendsActivityFeed and no Phase 1-2 components import lucide-react', () => {
    const dashSrc = readRepoFile('src/components/DashboardView.jsx');
    assert.match(dashSrc, /FriendsActivityFeed/);

    const files = [
      'src/components/FriendsActivityFeed.jsx',
      'src/components/DashboardView.jsx',
      'src/components/CompareFriendView.jsx',
      'src/components/ProfileView.jsx',
      'src/components/WorkoutListView.jsx',
      'src/components/BadgeTrophyCase.jsx',
      'src/components/GroupPanel.jsx',
      'src/components/ChallengePanel.jsx',
    ];
    for (const file of files) {
      const content = readRepoFile(file);
      assert.equal(
        /lucide-react/.test(content),
        false,
        `${file} must not import lucide-react`
      );
    }
  });

  it('normalizes hiddenFromFriends across AppStateContext, cloudSync, and demo, and chunks feedService groupIds by 5', () => {
    const appCtxSrc = readRepoFile('src/context/AppStateContext.jsx');
    // withDefaults normalizes workoutHistory entries
    assert.match(appCtxSrc, /hiddenFromFriends:\s*Boolean\(s\.hiddenFromFriends\)/);
    // commitSession normalizes draft.hiddenFromFriends
    assert.match(appCtxSrc, /hiddenFromFriends:\s*Boolean\(draft\.hiddenFromFriends\)/);

    const csSrc = readRepoFile('src/services/cloudSync.js');
    // pushFullStateToCloud & syncWorkoutToCloud normalize hiddenFromFriends
    assert.match(csSrc, /hiddenFromFriends:\s*Boolean\(sess\.hiddenFromFriends\)/);
    assert.match(csSrc, /hiddenFromFriends:\s*Boolean\(session\.hiddenFromFriends\)/);

    const demoSrc = readRepoFile('src/utils/demo.js');
    assert.match(demoSrc, /hiddenFromFriends:\s*false/);

    const feedSvcSrc = readRepoFile('src/services/feedService.js');
    assert.match(feedSvcSrc, /chunkArray\(groupIds,\s*5\)/);
  });
});
