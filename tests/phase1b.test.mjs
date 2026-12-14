import test from 'node:test';
import assert from 'node:assert/strict';

import {
  RANK_TIERS,
  computeUserRank,
  extractTopPRs,
  generateFriendCode,
} from '../src/utils/ranks.js';
import {
  HIDDEN_LABEL,
  DEFAULT_PRIVACY,
  normalizePrivacy,
  isCategoryHidden,
  maskMetricValue,
  maskWorkoutSessionForFriend,
  maskProfileForFriend,
  buildPublicProfilePayload,
} from '../src/utils/privacy.js';
import { calculateE1RM } from '../src/utils/prUtils.js';

// ---------------------------------------------------------------------------
// ranks.js tests
// ---------------------------------------------------------------------------

test('RANK_TIERS exports exact 7 ordered tiers', () => {
  assert.deepEqual(RANK_TIERS, [
    'Iron Rookie',
    'Bronze Lifter',
    'Silver Grinder',
    'Gold Standard',
    'Platinum Titan',
    'Diamond Beast',
    'Consistent Legend',
  ]);
});

test('computeUserRank handles empty, nullish, negative, and NaN inputs safely', () => {
  const emptyRank = computeUserRank(null, []);
  assert.equal(emptyRank.tierName, 'Iron Rookie');
  assert.equal(emptyRank.tierIndex, 0);
  assert.equal(emptyRank.score, 0);
  assert.equal(emptyRank.nextTierName, 'Bronze Lifter');
  assert.equal(emptyRank.progressPct, 0);
  assert.equal(typeof emptyRank.color, 'string');
  assert.equal(typeof emptyRank.icon, 'string');

  const weirdRank = computeUserRank(
    { currentLevel: -5, streakWeeks: Number.NaN },
    null
  );
  assert.equal(weirdRank.tierName, 'Iron Rookie');
  assert.equal(weirdRank.score, 0);
  assert.equal(weirdRank.progressPct, 0);
});

test('computeUserRank progresses across all 7 tiers and caps at Consistent Legend', () => {
  const makeSessions = (n) => Array.from({ length: n }, (_, i) => ({ sessionId: `s-${i}` }));

  // Level 1, 0 streak, 0 workouts -> score 0 -> Iron Rookie (0)
  assert.equal(computeUserRank({ currentLevel: 1, streakWeeks: 0 }, []).tierIndex, 0);

  // Level 2 (20) + 1 streak (25) + 2 workouts (10) -> score 55 -> Bronze Lifter (1)
  const bronze = computeUserRank({ currentLevel: 2, streakWeeks: 1 }, makeSessions(2));
  assert.equal(bronze.tierName, 'Bronze Lifter');
  assert.equal(bronze.tierIndex, 1);
  assert.equal(bronze.nextTierName, 'Silver Grinder');
  assert.ok(bronze.progressPct >= 0 && bronze.progressPct <= 100);

  // Level 4 (60) + 2 streak (50) + 10 workouts (50) -> score 160 -> Silver Grinder (2)
  const silver = computeUserRank({ currentLevel: 4, streakWeeks: 2 }, makeSessions(10));
  assert.equal(silver.tierName, 'Silver Grinder');
  assert.equal(silver.tierIndex, 2);

  // Level 6 (100) + 6 streak (150) + 25 workouts (125) -> score 375 -> Gold Standard (3)
  const gold = computeUserRank({ currentLevel: 6, streakWeeks: 6 }, makeSessions(25));
  assert.equal(gold.tierName, 'Gold Standard');
  assert.equal(gold.tierIndex, 3);

  // Level 11 (200) + 10 streak (250) + 45 workouts (225) -> score 675 -> Platinum Titan (4)
  const plat = computeUserRank({ currentLevel: 11, streakWeeks: 10 }, makeSessions(45));
  assert.equal(plat.tierName, 'Platinum Titan');
  assert.equal(plat.tierIndex, 4);

  // Level 16 (300) + 18 streak (450) + 70 workouts (350) -> score 1100 -> Diamond Beast (5)
  const diamond = computeUserRank({ currentLevel: 16, streakWeeks: 18 }, makeSessions(70));
  assert.equal(diamond.tierName, 'Diamond Beast');
  assert.equal(diamond.tierIndex, 5);

  // Max tier -> Consistent Legend (6)
  const legend = computeUserRank({ currentLevel: 30, streakWeeks: 30 }, makeSessions(100));
  assert.equal(legend.tierName, 'Consistent Legend');
  assert.equal(legend.tierIndex, 6);
  assert.equal(legend.nextTierName, null);
  assert.equal(legend.progressPct, 100);
});

test('extractTopPRs excludes hiddenFromFriends sessions and computes Epley 1RM accurately', () => {
  const history = [
    {
      sessionId: 'hidden-1',
      date: '2026-03-10',
      hiddenFromFriends: true,
      exercises: [
        {
          name: 'Barbell Squat',
          sets: [{ setNumber: 1, weight: 300, reps: 5 }],
        },
        {
          name: 'Secret Lift',
          sets: [{ setNumber: 1, weight: 200, reps: 5 }],
        },
      ],
    },
    {
      sessionId: 'visible-1',
      date: '2026-03-08',
      hiddenFromFriends: false,
      exercises: [
        {
          name: 'Barbell Squat',
          sets: [
            { setNumber: 1, weight: 140, reps: 5 },
            { setNumber: 2, weight: 160, reps: 1, completed: false },
          ],
        },
        {
          exerciseName: 'Overhead Press',
          sets: [
            { setNumber: 1, weight: 0, reps: 10 },
            { setNumber: 2, weight: 60, reps: 6 },
          ],
        },
      ],
    },
  ];

  const prs = extractTopPRs(history, [], 'kg', 4);
  assert.equal(prs.length, 2);
  assert.equal(prs.some((p) => p.exerciseName === 'Secret Lift'), false);

  const squat = prs.find((p) => p.exerciseName === 'Barbell Squat');
  assert.ok(squat);
  assert.equal(squat.peakWeight, 140);
  assert.equal(squat.repsAtPeak, 5);
  assert.equal(squat.estimated1RM, Math.round(calculateE1RM(140, 5)));
  assert.equal(squat.unit, 'kg');
  assert.equal(squat.date, '2026-03-08');
});

test('extractTopPRs prioritizes favoriteExercises case-insensitively and enforces limit', () => {
  const history = [
    {
      sessionId: 's1',
      date: '2026-03-01',
      exercises: [
        { name: 'Leg Press', sets: [{ weight: 300, reps: 10 }] },
        { name: '  flat barbell bench press ', sets: [{ weight: 100, reps: 5 }] },
        { name: 'Barbell Deadlift', sets: [{ weight: 180, reps: 3 }] },
        { name: 'Barbell Row', sets: [{ weight: 90, reps: 8 }] },
      ],
    },
  ];

  const prs = extractTopPRs(
    history,
    ['Flat Barbell Bench Press', 'Barbell Deadlift'],
    'kg',
    3
  );
  assert.equal(prs.length, 3);
  assert.equal(prs[0].exerciseName, 'Barbell Deadlift');
  assert.equal(prs[1].exerciseName, 'Flat Barbell Bench Press');
  assert.equal(prs[2].exerciseName, 'Leg Press');

  assert.deepEqual(extractTopPRs(history, [], 'kg', 0), []);
  assert.deepEqual(extractTopPRs(history, [], 'kg', -2), []);
});

test('extractTopPRs converts units only when explicit source unit differs from target', () => {
  const history = [
    {
      sessionId: 's-lbs',
      date: '2026-03-05',
      unit: 'lbs',
      exercises: [
        { name: 'Bench Press', sets: [{ weight: 225, reps: 5 }] },
      ],
    },
    {
      sessionId: 's-implicit',
      date: '2026-03-06',
      exercises: [
        { name: 'Overhead Press', sets: [{ weight: 60, reps: 5 }] },
      ],
    },
  ];

  const prsKg = extractTopPRs(history, [], 'kg', 4);
  const benchKg = prsKg.find((p) => p.exerciseName === 'Bench Press');
  const ohpKg = prsKg.find((p) => p.exerciseName === 'Overhead Press');

  // 225 lbs -> ~102.1 kg
  assert.equal(benchKg.peakWeight, 102.1);
  assert.equal(benchKg.unit, 'kg');
  // Implicit session without unit should NOT be converted
  assert.equal(ohpKg.peakWeight, 60);
  assert.equal(ohpKg.unit, 'kg');
});

test('generateFriendCode is deterministic, readable CB-XXXXXX, and safe on empty inputs', () => {
  const c1 = generateFriendCode('user_abc_123');
  const c2 = generateFriendCode('user_abc_123');
  const c3 = generateFriendCode('user_xyz_999');
  const empty1 = generateFriendCode('');
  const empty2 = generateFriendCode(undefined);

  assert.match(c1, /^CB-[A-Z0-9]{6}$/);
  assert.equal(c1, c2);
  assert.notEqual(c1, c3);
  assert.match(empty1, /^CB-[A-Z0-9]{6}$/);
  assert.equal(empty1, empty2);
});

// ---------------------------------------------------------------------------
// privacy.js tests
// ---------------------------------------------------------------------------

test('DEFAULT_PRIVACY is open by default and normalizePrivacy returns fresh defaults', () => {
  assert.equal(HIDDEN_LABEL, 'Hidden by user');
  assert.deepEqual(DEFAULT_PRIVACY, {
    hideWorkouts: false,
    hidePRs: false,
    hideCardio: false,
    hideBodyweight: false,
    hideStreak: false,
  });

  assert.deepEqual(normalizePrivacy(null), DEFAULT_PRIVACY);
  assert.deepEqual(normalizePrivacy(undefined), DEFAULT_PRIVACY);
  assert.deepEqual(normalizePrivacy([]), DEFAULT_PRIVACY);
  assert.deepEqual(normalizePrivacy({ hidePRs: true }), {
    hideWorkouts: false,
    hidePRs: true,
    hideCardio: false,
    hideBodyweight: false,
    hideStreak: false,
  });
});

test('isCategoryHidden resolves full keys, short aliases, and unknown categories', () => {
  const privacy = { hideWorkouts: true, hideBodyweight: true, hidePRs: false };

  assert.equal(isCategoryHidden(privacy, 'hideWorkouts'), true);
  assert.equal(isCategoryHidden(privacy, 'workouts'), true);
  assert.equal(isCategoryHidden(privacy, 'WORKOUT'), true);
  assert.equal(isCategoryHidden(privacy, 'bodyweight'), true);
  assert.equal(isCategoryHidden(privacy, 'weight'), true);
  assert.equal(isCategoryHidden(privacy, 'prs'), false);
  assert.equal(isCategoryHidden(privacy, 'cardio'), false);
  assert.equal(isCategoryHidden(privacy, 'streak'), false);
  assert.equal(isCategoryHidden(privacy, 'unknown_field'), false);
  assert.equal(isCategoryHidden(privacy, null), false);
});

test('maskMetricValue preserves falsy visible values like 0 and masks hidden values', () => {
  assert.equal(maskMetricValue(0, false), 0);
  assert.equal(maskMetricValue(42, false), 42);
  assert.equal(maskMetricValue(0, true), HIDDEN_LABEL);
  assert.equal(maskMetricValue(42, true), HIDDEN_LABEL);
});

test('maskWorkoutSessionForFriend masks hiddenFromFriends, hideWorkouts, and hideCardio', () => {
  assert.equal(maskWorkoutSessionForFriend(null, DEFAULT_PRIVACY), null);

  const openSession = {
    sessionId: 'sess-1',
    date: '2026-03-10',
    splitDay: 'Push A',
    hiddenFromFriends: false,
    exercises: [{ name: 'Bench Press', sets: [{ weight: 100, reps: 5 }] }],
    cardio: { type: 'Run', duration: 20 },
  };

  const visible = maskWorkoutSessionForFriend(openSession, DEFAULT_PRIVACY);
  assert.equal(visible.hidden, false);
  assert.equal(visible.splitDay, 'Push A');
  assert.equal(visible.exercises.length, 1);
  assert.deepEqual(visible.cardio, { type: 'Run', duration: 20 });
  assert.equal(visible.cardioHidden, false);

  const cardioHidden = maskWorkoutSessionForFriend(openSession, { hideCardio: true });
  assert.equal(cardioHidden.hidden, false);
  assert.equal(cardioHidden.cardio, null);
  assert.equal(cardioHidden.cardioHidden, true);
  assert.equal(cardioHidden.exercises.length, 1);

  const perSessionHidden = maskWorkoutSessionForFriend(
    { ...openSession, hiddenFromFriends: true },
    DEFAULT_PRIVACY
  );
  assert.equal(perSessionHidden.hidden, true);
  assert.equal(perSessionHidden.hiddenFromFriends, true);
  assert.equal(perSessionHidden.label, HIDDEN_LABEL);
  assert.equal(perSessionHidden.splitDay, HIDDEN_LABEL);
  assert.deepEqual(perSessionHidden.exercises, []);
  assert.equal(perSessionHidden.cardio, null);

  const categoryHidden = maskWorkoutSessionForFriend(openSession, { hideWorkouts: true });
  assert.equal(categoryHidden.hidden, true);
  assert.equal(categoryHidden.label, HIDDEN_LABEL);
  assert.deepEqual(categoryHidden.exercises, []);
});

test('maskProfileForFriend strips private weight fields and masks hidden categories', () => {
  assert.equal(maskProfileForFriend(null), null);

  const rawPublic = {
    uid: 'u-1',
    displayName: 'Alex',
    handle: 'alex_lifts',
    currentWeight: 82.5,
    goalWeight: 78,
    weightHistory: [{ date: '2026-03-10', weight: 82.5 }],
    streakWeeks: 0,
    workoutCount: 15,
    topPRs: [{ exerciseName: 'Bench Press', peakWeight: 100, repsAtPeak: 5, estimated1RM: 117 }],
    privacy: {
      hideWorkouts: false,
      hidePRs: true,
      hideCardio: true,
      hideBodyweight: true,
      hideStreak: true,
    },
  };

  const masked = maskProfileForFriend(rawPublic);
  assert.equal('currentWeight' in masked, false);
  assert.equal('goalWeight' in masked, false);
  assert.equal('weightHistory' in masked, false);
  assert.equal(masked.streakWeeks, HIDDEN_LABEL);
  assert.equal(masked.workoutCount, 15);
  assert.deepEqual(masked.topPRs, []);
  assert.equal(masked.topPRsLabel, HIDDEN_LABEL);
  assert.equal(masked.cardioLabel, HIDDEN_LABEL);
  assert.equal(masked.bodyweightLabel, HIDDEN_LABEL);
});

test('buildPublicProfilePayload scrubs private fields and honors hide flags + hiddenFromFriends', () => {
  const appState = {
    userProfile: {
      displayName: 'Nikhil',
      handle: 'nikhil',
      friendCode: 'CB-ABC123',
      bio: 'Consistent daily',
      unit: 'kg',
      currentLevel: 4,
      currentXP: 700,
      streakWeeks: 5,
      currentWeight: 74,
      goalWeight: 76,
      favoriteExercises: ['Barbell Squat'],
      badges: [{ id: 'first-step', name: 'First Step' }],
      privacy: DEFAULT_PRIVACY,
    },
    weightHistory: [{ id: 'w1', date: '2026-03-01', weight: 74 }],
    workoutHistory: [
      {
        sessionId: 'vis-1',
        date: '2026-03-01',
        hiddenFromFriends: false,
        exercises: [{ name: 'Barbell Squat', sets: [{ weight: 120, reps: 5 }] }],
      },
      {
        sessionId: 'hid-1',
        date: '2026-03-02',
        hiddenFromFriends: true,
        exercises: [{ name: 'Barbell Squat', sets: [{ weight: 220, reps: 5 }] }],
      },
    ],
  };

  const openPayload = buildPublicProfilePayload('uid-1', { uid: 'uid-1', photoURL: 'https://x/a.png' }, appState);
  assert.equal('currentWeight' in openPayload, false);
  assert.equal('goalWeight' in openPayload, false);
  assert.equal('weightHistory' in openPayload, false);
  assert.equal(openPayload.workoutCount, 1);
  assert.equal(openPayload.streakWeeks, 5);
  assert.equal(openPayload.topPRs.length, 1);
  assert.equal(openPayload.topPRs[0].peakWeight, 120);
  assert.equal(openPayload.rankTier, 'Silver Grinder');
  assert.equal(openPayload.badges.length, 1);

  const hiddenState = {
    ...appState,
    userProfile: {
      ...appState.userProfile,
      privacy: {
        hideWorkouts: true,
        hidePRs: true,
        hideCardio: true,
        hideBodyweight: true,
        hideStreak: true,
      },
    },
  };
  const hiddenPayload = buildPublicProfilePayload('uid-1', {}, hiddenState);
  assert.equal('currentWeight' in hiddenPayload, false);
  assert.equal('goalWeight' in hiddenPayload, false);
  assert.equal('weightHistory' in hiddenPayload, false);
  assert.deepEqual(hiddenPayload.topPRs, []);
  assert.equal(hiddenPayload.streakWeeks, null);
  assert.equal(hiddenPayload.workoutCount, null);
});
