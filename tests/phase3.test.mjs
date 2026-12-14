import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildGroupInviteLink,
  computeGroupLeaderboard,
  computeMemberPeriodStats,
  DEFAULT_PRIVACY,
  formatLeaderboardValue,
  getLeaderboardDateRange,
  GROUP_KUDO_EMOJIS,
  HIDDEN_LABEL,
  LEADERBOARD_METRICS,
  LEADERBOARD_PERIODS,
  MAX_GROUP_MEMBERS,
  normalizeGroupInviteCode,
  normalizePrivacy,
  resolveGroupEventPrivacy,
} from '../src/utils/leaderboardUtils.js';

const REF_DATE = '2026-09-10'; // Thursday of 2026-W37 (Mon 2026-09-07 .. Sun 2026-09-13)

test('exported constants match Phase 3 interface contracts', () => {
  assert.equal(HIDDEN_LABEL, 'Hidden by user');
  assert.deepEqual(LEADERBOARD_METRICS, ['consistency', 'xp', 'streak', 'sessions']);
  assert.deepEqual(LEADERBOARD_PERIODS, ['weekly', 'monthly']);
  assert.deepEqual(GROUP_KUDO_EMOJIS, ['🔥', '💪', '👏']);
  assert.equal(MAX_GROUP_MEMBERS, 25);
  assert.deepEqual(DEFAULT_PRIVACY, {
    hideWorkouts: false,
    hidePRs: false,
    hideCardio: false,
    hideBodyweight: false,
    hideStreak: false,
  });
});

test('getLeaderboardDateRange computes Mon-Sun weekly bounds and 30-day monthly bounds', () => {
  // Midweek Thursday
  assert.deepEqual(getLeaderboardDateRange('weekly', '2026-09-10'), {
    period: 'weekly',
    referenceDateISO: '2026-09-10',
    start: '2026-09-07',
    end: '2026-09-13',
  });

  // Monday & Sunday boundaries
  assert.deepEqual(getLeaderboardDateRange('weekly', '2026-09-07'), {
    period: 'weekly',
    referenceDateISO: '2026-09-07',
    start: '2026-09-07',
    end: '2026-09-13',
  });
  assert.deepEqual(getLeaderboardDateRange('weekly', '2026-09-13'), {
    period: 'weekly',
    referenceDateISO: '2026-09-13',
    start: '2026-09-07',
    end: '2026-09-13',
  });

  // Year boundary week (2026-12-31 is Thursday)
  assert.deepEqual(getLeaderboardDateRange('weekly', '2026-12-31'), {
    period: 'weekly',
    referenceDateISO: '2026-12-31',
    start: '2026-12-28',
    end: '2027-01-03',
  });

  // Trailing 30 days monthly (August has 31 days: 2026-09-10 - 30d = 2026-08-11)
  assert.deepEqual(getLeaderboardDateRange('monthly', '2026-09-10'), {
    period: 'monthly',
    referenceDateISO: '2026-09-10',
    start: '2026-08-11',
    end: '2026-09-10',
  });
});

test('consistency leaderboard respects weekly/monthly targets, unique days, caps at 100%, and masks hidden users', () => {
  const members = [
    {
      uid: 'u1',
      displayName: 'Alex',
      weeklyTarget: 4, // 4-day split -> 4 unique days = 100%
      workoutHistory: [
        { sessionId: 's1', date: '2026-09-07', exercises: [] },
        { sessionId: 's2', date: '2026-09-07', exercises: [] }, // same day should not double-count
        { sessionId: 's3', date: '2026-09-08', exercises: [] },
        { sessionId: 's4', date: '2026-09-09', exercises: [] },
        { sessionId: 's5', date: '2026-09-10', exercises: [] },
        { sessionId: 's6', date: '2026-09-11', exercises: [] }, // 5 days / 4 target -> capped at 100%
      ],
      attendanceHistory: [{ id: 'a1', date: '2026-09-08' }], // already counted
    },
    {
      uid: 'u2',
      displayName: 'Blake',
      // default 5-day target: 1 workout + 1 distinct attendance day = 2/5 = 40%
      workoutHistory: [
        { sessionId: 'b1', date: '2026-09-07', exercises: [] },
        { sessionId: 'b2', date: '2026-09-08', hiddenFromFriends: true, exercises: [] }, // excluded
      ],
      attendanceHistory: [{ id: 'ba1', date: '2026-09-09' }],
    },
    {
      uid: 'u3',
      displayName: 'Casey',
      workoutHistory: [], // 0% visible
    },
    {
      uid: 'u4',
      displayName: 'Devon',
      privacy: { hideWorkouts: true },
      workoutHistory: [
        { sessionId: 'd1', date: '2026-09-07', exercises: [] },
        { sessionId: 'd2', date: '2026-09-08', exercises: [] },
      ],
    },
    {
      uid: 'u5',
      displayName: 'Eli',
      workoutCount: null, // scrubbed publicProfile without hideWorkouts flag
    },
  ];

  const weekly = computeGroupLeaderboard(members, {
    metric: 'consistency',
    period: 'weekly',
    referenceDateISO: REF_DATE,
  });

  assert.equal(weekly.length, 5);
  assert.deepEqual(
    weekly.map((r) => [r.uid, r.rank, r.value, r.displayValue, r.isHidden]),
    [
      ['u1', 1, 100, '100%', false],
      ['u2', 2, 40, '40%', false],
      ['u3', 3, 0, '0%', false],
      ['u4', null, HIDDEN_LABEL, HIDDEN_LABEL, true],
      ['u5', null, HIDDEN_LABEL, HIDDEN_LABEL, true],
    ]
  );

  // Monthly consistency uses weeklyTarget * 4 denominator
  const monthlyStats = computeMemberPeriodStats(
    {
      uid: 'm1',
      weeklyTarget: 3, // denom = 12
      workoutHistory: [
        { sessionId: 'm1', date: '2026-08-15' },
        { sessionId: 'm2', date: '2026-08-22' },
        { sessionId: 'm3', date: '2026-09-01' },
        { sessionId: 'm4', date: '2026-08-01' }, // outside 30-day window (start 2026-08-12)
      ],
    },
    { period: 'monthly', referenceDateISO: REF_DATE }
  );
  assert.equal(monthlyStats.consistency, 25); // 3 / 12 = 25%
});

test('xp leaderboard computes session/core-lift/attendance/split bonuses, ignores cardio, and protects hidden workout XP', () => {
  const members = [
    {
      uid: 'xp1',
      displayName: 'Nadia',
      workoutHistory: [
        {
          sessionId: 'n1',
          date: '2026-09-07',
          exercises: [
            {
              name: 'Flat Barbell Bench Press',
              targetReps: '6-8',
              sets: [{ reps: 8 }, { reps: 9 }], // +20 core bonus
            },
            {
              name: 'Barbell Squat',
              targetReps: '5-5',
              sets: [{ reps: 5 }, { reps: 4 }], // missed upper rep -> no bonus
            },
          ],
        },
        {
          sessionId: 'n2',
          date: '2026-09-09',
          hiddenFromFriends: true, // excluded (+0)
          exercises: [
            { name: 'Barbell Deadlift', targetReps: '3-5', sets: [{ reps: 5 }] },
          ],
        },
      ],
      attendanceHistory: [
        { id: 'a1', date: '2026-09-08' }, // +15
        { id: 'a2', date: '2026-09-08' }, // duplicate date ignored
      ],
      cardioHistory: [{ id: 'c1', date: '2026-09-08', duration: 45 }], // 0 XP
      completedSplitWeeks: ['2026-W37', '2026-W37', '2026-W36'], // +100 for W37 only once
    },
    {
      uid: 'xp2',
      displayName: 'Omar',
      workoutHistory: [], // explicit empty -> 0 XP (NOT currentXP fallback)
      currentXP: 1200,
    },
    {
      uid: 'xp3',
      displayName: 'Priya',
      // Omitted workoutHistory + visible publicProfile -> falls back to explicit weeklyXP or currentXP
      workoutCount: 10,
      weeklyXP: 140,
      currentXP: 900,
    },
    {
      uid: 'xp4',
      displayName: 'Quinn',
      // Omitted workoutHistory + no weeklyXP -> falls back to currentXP
      workoutCount: 4,
      currentXP: 110,
    },
    {
      uid: 'xp5',
      displayName: 'Riley',
      privacy: { hideWorkouts: true },
      weeklyXP: 500,
      currentXP: 2000,
    },
    {
      uid: 'xp6',
      displayName: 'Sam',
      workoutCount: null, // scrubbed publicProfile without explicit period XP -> hidden
      currentXP: 2500,
    },
    {
      uid: 'xp7',
      displayName: 'Toby',
      workoutCount: null,
      weeklyXP: 95, // explicit non-hidden period XP overrides null workoutCount when hideWorkouts is false
    },
  ];

  const board = computeGroupLeaderboard(members, {
    metric: 'xp',
    period: 'weekly',
    referenceDateISO: REF_DATE,
  });

  // Nadia: 50 (session) + 20 (bench) + 15 (attendance) + 100 (W37) = 185 XP
  assert.deepEqual(
    board.map((r) => [r.uid, r.rank, r.value, r.displayValue, r.isHidden]),
    [
      ['xp1', 1, 185, '185 XP', false],
      ['xp3', 2, 140, '140 XP', false],
      ['xp4', 3, 110, '110 XP', false],
      ['xp7', 4, 95, '95 XP', false],
      ['xp2', 5, 0, '0 XP', false],
      ['xp5', null, HIDDEN_LABEL, HIDDEN_LABEL, true],
      ['xp6', null, HIDDEN_LABEL, HIDDEN_LABEL, true],
    ]
  );
});

test('streak and sessions leaderboards sort properly and mask hidden values below 0', () => {
  const members = [
    {
      uid: 's1',
      displayName: 'Zoe',
      streakWeeks: 1,
      workoutHistory: [
        { sessionId: 'z1', date: '2026-09-07' },
        { sessionId: 'z2', date: '2026-09-09' },
      ],
    },
    {
      uid: 's2',
      displayName: 'Ben',
      streakWeeks: 4,
      workoutHistory: [{ sessionId: 'b1', date: '2026-09-10' }],
    },
    {
      uid: 's3',
      displayName: 'Cara',
      streakWeeks: 0,
      workoutHistory: [],
    },
    {
      uid: 's4',
      displayName: 'Zack',
      privacy: { hideStreak: true, hideWorkouts: true },
      streakWeeks: 99,
      workoutHistory: [
        { sessionId: 'zk1', date: '2026-09-07' },
        { sessionId: 'zk2', date: '2026-09-08' },
        { sessionId: 'zk3', date: '2026-09-09' },
      ],
    },
    {
      uid: 's5',
      displayName: 'Amy',
      streakWeeks: null,
      workoutCount: null,
      userProfile: { streakWeeks: 9 }, // explicit top-level null must still mask
    },
  ];

  const streakBoard = computeGroupLeaderboard(members, {
    metric: 'streak',
    period: 'weekly',
    referenceDateISO: REF_DATE,
  });

  assert.deepEqual(
    streakBoard.map((r) => [r.uid, r.rank, r.value, r.displayValue]),
    [
      ['s2', 1, 4, '4 wks'],
      ['s1', 2, 1, '1 wk'],
      ['s3', 3, 0, '0 wks'],
      ['s5', null, HIDDEN_LABEL, HIDDEN_LABEL], // Amy before Zack alphabetically
      ['s4', null, HIDDEN_LABEL, HIDDEN_LABEL],
    ]
  );

  const sessionsBoard = computeGroupLeaderboard(members, {
    metric: 'sessions',
    period: 'weekly',
    referenceDateISO: REF_DATE,
  });

  assert.deepEqual(
    sessionsBoard.map((r) => [r.uid, r.rank, r.value, r.displayValue]),
    [
      ['s1', 1, 2, '2 sessions'],
      ['s2', 2, 1, '1 session'],
      ['s3', 3, 0, '0 sessions'],
      ['s5', null, HIDDEN_LABEL, HIDDEN_LABEL],
      ['s4', null, HIDDEN_LABEL, HIDDEN_LABEL],
    ]
  );
});

test('zero leakage on hidden rows and deterministic tie-breaking on visible rows', () => {
  const members = [
    {
      uid: 'h_high',
      displayName: 'Zed',
      privacy: { hideWorkouts: true, hideStreak: true },
      streakWeeks: 777,
      currentXP: 8888,
      workoutHistory: [{ sessionId: 'w1', date: '2026-09-08' }],
    },
    {
      uid: 'h_low',
      displayName: 'Ada',
      privacy: { hideWorkouts: true, hideStreak: true },
      streakWeeks: 1,
      currentXP: 10,
      workoutHistory: [],
    },
    {
      uid: 'v2',
      displayName: 'Liam',
      weeklyConsistency: 60,
      weeklySessions: 3,
      currentXP: 400,
    },
    {
      uid: 'v1',
      displayName: 'Noah',
      weeklyConsistency: 60,
      weeklySessions: 4, // wins tie-break on sessions
      currentXP: 200,
    },
  ];

  const board = computeGroupLeaderboard(members, {
    metric: 'consistency',
    period: 'weekly',
    referenceDateISO: REF_DATE,
  });

  assert.deepEqual(
    board.map((r) => r.uid),
    ['v1', 'v2', 'h_low', 'h_high']
  );

  const hiddenAda = board[2];
  const hiddenZed = board[3];
  assert.equal(hiddenAda.rank, null);
  assert.equal(hiddenZed.rank, null);
  assert.equal(hiddenZed.value, HIDDEN_LABEL);
  assert.equal(hiddenZed.displayValue, HIDDEN_LABEL);
  assert.equal(hiddenZed.isHidden, true);

  // Ensure underlying hidden numbers do NOT appear anywhere in serialized hidden rows
  const serializedZed = JSON.stringify(hiddenZed);
  assert.equal(serializedZed.includes('777'), false);
  assert.equal(serializedZed.includes('8888'), false);
  assert.equal(serializedZed.includes('20'), false);

  // Edge cases: empty array, malformed items, invalid metric
  assert.deepEqual(computeGroupLeaderboard([]), []);
  assert.deepEqual(computeGroupLeaderboard(null), []);
  const fallbackMetric = computeGroupLeaderboard([{ uid: 'x', weeklyConsistency: 50 }], {
    metric: 'unknown_metric',
  });
  assert.equal(fallbackMetric[0].metric, 'consistency');
  assert.equal(fallbackMetric[0].value, 50);
});

test('resolveGroupEventPrivacy masks hidden workouts/PRs/streaks for peers while letting owner view', () => {
  const workoutEvent = {
    id: 'ev1',
    uid: 'owner1',
    type: 'workout',
    splitDay: 'Push A',
    summary: 'Push A · 5 exercises',
    topPR: 'Flat Barbell Bench Press · 100 kg',
    xpEarned: 70,
    hiddenFromFriends: true,
  };

  const peerView = resolveGroupEventPrivacy(workoutEvent, 'viewer2');
  assert.equal(peerView.isHidden, true);
  assert.equal(peerView.summary, HIDDEN_LABEL);
  assert.equal(peerView.splitDay, HIDDEN_LABEL);
  assert.equal(peerView.xpEarned, HIDDEN_LABEL);
  assert.equal(peerView.topPR, null);

  const ownerView = resolveGroupEventPrivacy(workoutEvent, 'owner1');
  assert.equal(ownerView.isHidden, false);
  assert.equal(ownerView.summary, 'Push A · 5 exercises');
  assert.equal(ownerView.topPR, 'Flat Barbell Bench Press · 100 kg');

  // Author hidePRs masks only PR label while leaving workout summary visible
  const prMasked = resolveGroupEventPrivacy(
    { ...workoutEvent, hiddenFromFriends: false },
    'viewer2',
    { hidePRs: true }
  );
  assert.equal(prMasked.isHidden, false);
  assert.equal(prMasked.summary, 'Push A · 5 exercises');
  assert.equal(prMasked.topPR, HIDDEN_LABEL);

  // Manual note stays visible when hideWorkouts is true unless hiddenFromFriends is true
  const noteVisible = resolveGroupEventPrivacy(
    { id: 'ev2', uid: 'owner1', type: 'note', message: 'Great lift today!' },
    'viewer2',
    { hideWorkouts: true }
  );
  assert.equal(noteVisible.isHidden, false);
  assert.equal(noteVisible.message, 'Great lift today!');
});

test('normalizePrivacy, formatLeaderboardValue, and group invite helpers work cleanly', () => {
  assert.deepEqual(normalizePrivacy(undefined), DEFAULT_PRIVACY);
  assert.deepEqual(normalizePrivacy({ hideWorkouts: 1 }), {
    ...DEFAULT_PRIVACY,
    hideWorkouts: true,
  });

  assert.equal(formatLeaderboardValue('consistency', HIDDEN_LABEL), HIDDEN_LABEL);
  assert.equal(formatLeaderboardValue('xp', 250), '250 XP');
  assert.equal(formatLeaderboardValue('streak', 1), '1 wk');
  assert.equal(formatLeaderboardValue('sessions', 1), '1 session');

  assert.equal(normalizeGroupInviteCode('  grp-ab12cd  '), 'GRP-AB12CD');
  assert.equal(
    normalizeGroupInviteCode('https://consistentbeing.app/#/social?group=grp-k7m4p2'),
    'GRP-K7M4P2'
  );
  assert.equal(
    buildGroupInviteLink('grp-k7m4p2', 'https://consistentbeing.app/'),
    'https://consistentbeing.app/#/social?group=GRP-K7M4P2'
  );
  assert.equal(buildGroupInviteLink('GRP-K7M4P2'), '#/social?group=GRP-K7M4P2');
});
