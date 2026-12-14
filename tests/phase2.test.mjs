import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_PRIVACY,
  HIDDEN_LABEL,
  buildFriendFetchPlan,
  buildFriendInviteLink,
  computeComparisonMetrics,
  getPairId,
  normalizeHandle,
  normalizePrivacy,
  parseFriendSearchInput,
} from '../src/utils/compareUtils.js';

const REF_DATE = '2026-12-11';

function makeWorkout(sessionId, date, exercises = [], extra = {}) {
  return {
    sessionId,
    date,
    splitDay: 'Upper',
    exercises,
    cardio: null,
    updatedAt: 1700000000000,
    ...extra,
  };
}

test('1. Consistency & rolling 7d/30d date window math (deduplicated, bounded, clamped)', () => {
  const myState = {
    userProfile: {
      unit: 'kg',
      activeSplitKey: 'preset-ul-4', // 4d/week -> monthly target round(30/7*4) = 17
      streakWeeks: 3,
      currentWeight: 75,
    },
    workoutHistory: [
      makeWorkout('m1', '2026-12-11'),
      makeWorkout('m2', '2026-12-11'), // duplicate date should count once
      makeWorkout('m3', '2026-12-05'), // exactly ref - 6d (inside 7d window)
      makeWorkout('m4', '2026-12-04'), // ref - 7d (outside 7d window, inside 30d)
      makeWorkout('m5', '2026-11-12'), // ref - 29d (inside 30d window)
      makeWorkout('m6', '2026-11-11'), // ref - 30d (outside 30d window)
      makeWorkout('m7', '2026-12-12'), // future date after ref (excluded)
    ],
    attendanceHistory: [
      { id: 'a1', date: '2026-12-09', timestamp: 1 }, // inside 7d
      { id: 'a2', date: '2026-12-11', timestamp: 2 }, // overlaps workout on 12-11
    ],
    cardioHistory: [
      { id: 'c1', date: '2026-12-07', duration: 25 }, // inside 7d
      { id: 'c2', date: '2026-11-20', duration: 30 }, // inside 30d
    ],
  };

  // Friend hits 6 unique days in 7d on a 5-day target -> clamped to 100%
  const friendData = {
    workouts: {
      hidden: false,
      items: [
        makeWorkout('f1', '2026-12-11'),
        makeWorkout('f2', '2026-12-10'),
        makeWorkout('f3', '2026-12-09'),
        makeWorkout('f4', '2026-12-08'),
        makeWorkout('f5', '2026-12-07'),
        makeWorkout('f6', '2026-12-06'),
      ],
    },
    cardioLogs: { hidden: false, items: [] },
    weightLogs: { hidden: false, items: [] },
    attendanceLogs: { hidden: false, items: [] },
  };
  const friendProfile = {
    uid: 'friend_1',
    privacy: DEFAULT_PRIVACY,
    weeklyTargetDays: 5,
    streakWeeks: 5,
  };

  const res = computeComparisonMetrics(myState, friendData, friendProfile, REF_DATE);

  // My 7d active days: 12-11, 12-09, 12-07, 12-05 = 4 / 4 = 100%
  assert.deepEqual(res.weeklyConsistency.mine, {
    pct: 100,
    activeDays: 4,
    targetDays: 4,
  });

  // My 30d active days: 12-11, 12-09, 12-07, 12-05, 12-04, 11-20, 11-12 = 7 / 17 = 41%
  assert.deepEqual(res.monthlyConsistency.mine, {
    pct: 41,
    activeDays: 7,
    targetDays: 17,
  });

  // Friend 7d: 6 / 5 -> clamped at 100%
  assert.deepEqual(res.weeklyConsistency.friend, {
    pct: 100,
    activeDays: 6,
    targetDays: 5,
  });
  assert.equal(res.weeklyConsistency.hidden, false);
  assert.equal(res.monthlyConsistency.hidden, false);
});

test('2. Total sessions & streak comparison (including workoutCount fallback)', () => {
  const myState = {
    userProfile: { streakWeeks: 4 },
    workoutHistory: [makeWorkout('s1', '2026-12-10'), makeWorkout('s2', '2026-12-08')],
  };

  const friendProfile = {
    uid: 'f2',
    streakWeeks: 9,
    workoutCount: 27,
    privacy: DEFAULT_PRIVACY,
  };

  const resFromSummaryOnly = computeComparisonMetrics(
    myState,
    {},
    friendProfile,
    REF_DATE
  );
  assert.equal(resFromSummaryOnly.totalSessions.mine, 2);
  assert.equal(resFromSummaryOnly.totalSessions.friend, 27);
  assert.equal(resFromSummaryOnly.streakWeeks.mine, 4);
  assert.equal(resFromSummaryOnly.streakWeeks.friend, 9);

  const resFromDocs = computeComparisonMetrics(
    myState,
    {
      workouts: {
        hidden: false,
        items: [makeWorkout('fw1', '2026-12-11')],
      },
    },
    friendProfile,
    REF_DATE
  );
  assert.equal(resFromDocs.totalSessions.friend, 1);
});

test('3. Per-session hiddenFromFriends: true is strictly excluded from sessions, consistency, and shared PRs', () => {
  const myState = {
    userProfile: { unit: 'kg', streakWeeks: 2 },
    workoutHistory: [
      makeWorkout('m1', '2026-12-10', [
        { name: 'Barbell Squat', sets: [{ weight: 110, reps: 5 }] },
      ]),
      makeWorkout('m2', '2026-12-09', [
        { name: 'Overhead Press', sets: [{ weight: 60, reps: 5 }] },
      ]),
    ],
  };

  const friendData = {
    workouts: {
      hidden: false,
      items: [
        makeWorkout('fv1', '2026-12-10', [
          { name: 'Barbell Squat', sets: [{ weight: 100, reps: 5 }] },
        ]),
        makeWorkout(
          'fh1',
          '2026-12-11',
          [
            { name: 'Barbell Squat', sets: [{ weight: 160, reps: 1 }] },
            { name: 'Overhead Press', sets: [{ weight: 90, reps: 3 }] },
          ],
          { hiddenFromFriends: true }
        ),
      ],
    },
  };

  const res = computeComparisonMetrics(
    myState,
    friendData,
    { uid: 'f3', privacy: DEFAULT_PRIVACY },
    REF_DATE
  );

  // Hidden session excluded from count & consistency
  assert.equal(res.totalSessions.friend, 1);
  assert.equal(res.weeklyConsistency.friend.activeDays, 1);

  // Shared exercises must only include Barbell Squat at 100x5 (e1RM 117), NOT 160x1 or Overhead Press
  assert.ok(Array.isArray(res.sharedExercises));
  assert.equal(res.sharedExercises.length, 1);
  assert.equal(res.sharedExercises[0].exerciseKey, 'barbell squat');
  assert.equal(res.sharedExercises[0].friend.peakWeight, 100);
  assert.equal(res.sharedExercises[0].friend.estimated1RM, 117);
  assert.equal(res.sharedExercises[0].leader, 'mine');
});

test('4. All 5 privacy flags return HIDDEN_LABEL without leaking underlying values', () => {
  const myState = {
    userProfile: { unit: 'kg', streakWeeks: 6, currentWeight: 78 },
    workoutHistory: [
      makeWorkout('m1', '2026-12-11', [
        { name: 'Bench Press', sets: [{ weight: 100, reps: 5 }] },
      ]),
    ],
    cardioHistory: [{ id: 'mc1', date: '2026-12-11', duration: 20 }],
  };

  const richFriendData = {
    workouts: {
      hidden: false,
      items: [
        makeWorkout('fw1', '2026-12-11', [
          { name: 'Bench Press', sets: [{ weight: 120, reps: 5 }] },
        ]),
      ],
    },
    cardioLogs: {
      hidden: false,
      items: [{ id: 'fc1', date: '2026-12-10', duration: 45 }],
    },
    weightLogs: {
      hidden: false,
      items: [{ id: 'fwl1', date: '2026-12-11', weight: 82.5 }],
    },
    attendanceLogs: {
      hidden: false,
      items: [{ id: 'fa1', date: '2026-12-09' }],
    },
  };

  // 4a. hideWorkouts: true
  const workoutsHidden = computeComparisonMetrics(
    myState,
    richFriendData,
    {
      privacy: { ...DEFAULT_PRIVACY, hideWorkouts: true },
      streakWeeks: 8,
      workoutCount: 40,
    },
    REF_DATE
  );
  assert.equal(workoutsHidden.weeklyConsistency.friend, HIDDEN_LABEL);
  assert.equal(workoutsHidden.weeklyConsistency.hidden, true);
  assert.equal(workoutsHidden.monthlyConsistency.friend, HIDDEN_LABEL);
  assert.equal(workoutsHidden.monthlyConsistency.hidden, true);
  assert.equal(workoutsHidden.totalSessions.friend, HIDDEN_LABEL);
  assert.equal(workoutsHidden.totalSessions.hidden, true);
  assert.equal(workoutsHidden.sharedExercises, HIDDEN_LABEL);
  assert.equal(workoutsHidden.streakWeeks.friend, 8);

  // 4b. hidePRs: true (with hideWorkouts: false)
  const prsHidden = computeComparisonMetrics(
    myState,
    richFriendData,
    { privacy: { ...DEFAULT_PRIVACY, hidePRs: true } },
    REF_DATE
  );
  assert.notEqual(prsHidden.weeklyConsistency.friend, HIDDEN_LABEL);
  assert.equal(prsHidden.totalSessions.friend, 1);
  assert.equal(prsHidden.sharedExercises, HIDDEN_LABEL);

  // 4c. hideBodyweight: true
  const bwHidden = computeComparisonMetrics(
    myState,
    richFriendData,
    {
      privacy: { ...DEFAULT_PRIVACY, hideBodyweight: true },
      currentWeight: 82.5,
    },
    REF_DATE
  );
  assert.equal(bwHidden.bodyweight.friend, HIDDEN_LABEL);
  assert.equal(bwHidden.bodyweight.friendInMyUnit, HIDDEN_LABEL);
  assert.equal(bwHidden.bodyweight.friendUnit, null);
  assert.equal(bwHidden.bodyweight.hidden, true);

  // 4d. hideStreak: true
  const streakHidden = computeComparisonMetrics(
    myState,
    richFriendData,
    {
      privacy: { ...DEFAULT_PRIVACY, hideStreak: true },
      streakWeeks: 14,
    },
    REF_DATE
  );
  assert.equal(streakHidden.streakWeeks.friend, HIDDEN_LABEL);
  assert.equal(streakHidden.streakWeeks.hidden, true);

  // 4e. hideCardio: true (cardio minutes hidden AND does not inflate consistency)
  const cardioHidden = computeComparisonMetrics(
    myState,
    richFriendData,
    { privacy: { ...DEFAULT_PRIVACY, hideCardio: true } },
    REF_DATE
  );
  assert.equal(cardioHidden.weeklyCardioMinutes.friend, HIDDEN_LABEL);
  assert.equal(cardioHidden.weeklyCardioMinutes.hidden, true);
  // Active days only from workout (12-11) + attendance (12-09) = 2, NOT cardio (12-10)
  assert.equal(cardioHidden.weeklyConsistency.friend.activeDays, 2);
});

test('5. Shared exercise matching, Epley 1RM, kg<->lbs unit conversion & leader', () => {
  const myState = {
    userProfile: { unit: 'kg' },
    workoutHistory: [
      makeWorkout('m1', '2026-12-10', [
        {
          name: 'Flat Barbell Bench Press',
          sets: [
            { weight: 100, reps: 5 }, // Epley 100*(1+5/30) = 116.67 -> 117
          ],
        },
        {
          name: 'Barbell Row',
          sets: [{ weight: 90, reps: 5 }], // Epley 105
        },
        {
          name: 'Pull Up',
          sets: [{ weight: 0, reps: 12 }],
        },
      ]),
    ],
  };

  // Friend uses lbs: 225 lbs x 5 -> Epley 262.5 lbs (~119 kg > 117 kg)
  const friendData = {
    workouts: {
      hidden: false,
      items: [
        makeWorkout('f1', '2026-12-10', [
          {
            name: '  flat  barbell bench press ',
            sets: [{ weight: 225, reps: 5 }],
          },
          {
            name: 'Barbell Row',
            sets: [{ weight: 198.4, reps: 5 }], // ~90 kg -> Epley ~105 kg -> tie
          },
          {
            name: 'Pull Up',
            sets: [{ weight: 0, reps: 10 }],
          },
          {
            name: 'Leg Press', // Not in myState -> excluded from sharedExercises
            sets: [{ weight: 400, reps: 10 }],
          },
        ]),
      ],
    },
    weightLogs: {
      hidden: false,
      items: [
        { id: 'w1', date: '2026-12-01', weight: 180 },
        { id: 'w2', date: '2026-12-11', weight: 176.4 }, // ~80.0 kg
      ],
    },
  };

  const res = computeComparisonMetrics(
    myState,
    friendData,
    { unit: 'lbs', privacy: DEFAULT_PRIVACY },
    REF_DATE
  );

  // Bodyweight conversion lbs -> kg
  assert.equal(res.bodyweight.friend, 176.4);
  assert.equal(res.bodyweight.friendUnit, 'lbs');
  assert.equal(res.bodyweight.friendInMyUnit, 80);

  assert.equal(res.sharedExercises.length, 3);
  const bench = res.sharedExercises.find((e) =>
    e.exerciseKey === 'flat barbell bench press'
  );
  assert.ok(bench);
  assert.equal(bench.mine.estimated1RM, 117);
  assert.equal(bench.friend.peakWeight, 225);
  assert.equal(bench.friend.unit, 'lbs');
  assert.equal(bench.friend.peakWeightInMyUnit, 102.1);
  assert.equal(bench.friend.estimated1RMInMyUnit, 119);
  assert.equal(bench.leader, 'friend');

  const row = res.sharedExercises.find((e) => e.exerciseKey === 'barbell row');
  assert.equal(row.leader, 'tie');

  const pullUp = res.sharedExercises.find((e) => e.exerciseKey === 'pull up');
  assert.equal(pullUp.leader, 'mine');

  // Unknown friend unit falls back to viewer's unit without corrupting values
  const unknownUnitRes = computeComparisonMetrics(
    myState,
    {
      workouts: {
        hidden: false,
        items: [
          makeWorkout('f2', '2026-12-10', [
            { name: 'Barbell Row', sets: [{ weight: 95, reps: 5 }] },
          ]),
        ],
      },
    },
    { privacy: DEFAULT_PRIVACY },
    REF_DATE
  );
  assert.equal(unknownUnitRes.sharedExercises[0].friend.peakWeightInMyUnit, 95);
});

test('6. Pure social helpers (getPairId, normalizeHandle, parseFriendSearchInput, buildFriendInviteLink, buildFriendFetchPlan)', () => {
  assert.equal(getPairId('uidB', 'uidA'), 'uidA_uidB');
  assert.equal(getPairId('uidA', 'uidB'), 'uidA_uidB');
  assert.equal(getPairId('', 'uidB'), '');

  assert.equal(normalizeHandle('  @@Nikhil_Fit '), 'nikhil_fit');

  assert.deepEqual(parseFriendSearchInput(' @Nikhil '), {
    type: 'handle',
    value: 'nikhil',
  });
  assert.deepEqual(parseFriendSearchInput('cb-a1b2c3'), {
    type: 'friendCode',
    value: 'CB-A1B2C3',
  });
  assert.equal(parseFriendSearchInput('   '), null);

  assert.equal(
    buildFriendInviteLink('CB-1234', 'https://app.test/'),
    'https://app.test/#/social?add=CB-1234'
  );
  assert.equal(
    buildFriendInviteLink('', 'https://app.test'),
    'https://app.test/#/social'
  );

  assert.deepEqual(
    buildFriendFetchPlan({
      hideWorkouts: false,
      hidePRs: true,
      hideCardio: true,
      hideBodyweight: false,
      hideStreak: true,
    }),
    {
      fetchWorkouts: true,
      fetchCardio: false,
      fetchBodyweight: true,
      fetchAttendance: true,
      fetchPRs: false,
    }
  );

  assert.deepEqual(
    buildFriendFetchPlan({ hideWorkouts: true }),
    {
      fetchWorkouts: false,
      fetchCardio: true,
      fetchBodyweight: true,
      fetchAttendance: false,
      fetchPRs: false,
    }
  );

  assert.deepEqual(normalizePrivacy(undefined), DEFAULT_PRIVACY);
});

test('7. Null and empty input resilience', () => {
  const res = computeComparisonMetrics(null, null, null, REF_DATE);
  assert.deepEqual(res.weeklyConsistency.mine, {
    pct: 0,
    activeDays: 0,
    targetDays: 5,
  });
  assert.deepEqual(res.weeklyConsistency.friend, {
    pct: 0,
    activeDays: 0,
    targetDays: 5,
  });
  assert.equal(res.streakWeeks.mine, 0);
  assert.equal(res.streakWeeks.friend, 0);
  assert.equal(res.totalSessions.mine, 0);
  assert.equal(res.totalSessions.friend, 0);
  assert.equal(res.bodyweight.mine, null);
  assert.equal(res.bodyweight.friend, null);
  assert.deepEqual(res.sharedExercises, []);

  // Invalid reference date falls back safely without throwing
  const fallbackRes = computeComparisonMetrics(undefined, undefined, undefined, 'invalid-date');
  assert.equal(fallbackRes.totalSessions.mine, 0);
});
