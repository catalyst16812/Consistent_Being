import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BADGE_DEFINITIONS,
  CHALLENGE_TYPES,
  computeChallengeProgress,
  convertWeightUnit,
  determineChallengeWinner,
  evaluateEarnedBadges,
} from '../src/utils/challengeUtils.js';

describe('Phase 4: challengeUtils', () => {
  it('exports the exact 4 CHALLENGE_TYPES', () => {
    assert.deepEqual(CHALLENGE_TYPES, [
      'consistency_days',
      'total_workouts',
      'xp_sprint',
      'exercise_pr',
    ]);
  });

  it('computes consistency_days using unique dates across workoutHistory and attendanceHistory within bounds', () => {
    const challenge = {
      type: 'consistency_days',
      startDate: '2026-08-01',
      endDate: '2026-08-10',
      targetValue: 4,
    };

    const userState = {
      workoutHistory: [
        { sessionId: 'w0', date: '2026-07-31' }, // before start -> excluded
        { sessionId: 'w1', date: '2026-08-01' }, // day 1 (inclusive start)
        { sessionId: 'w2', date: '2026-08-01' }, // duplicate date
        { sessionId: 'w3', date: '2026-08-05' }, // day 2
        { sessionId: 'w4', date: '2026-08-11' }, // after end -> excluded
      ],
      attendanceHistory: [
        { id: 'a1', date: '2026-08-05' }, // overlaps w3 -> still 1 unique day
        { id: 'a2', date: '2026-08-10' }, // day 3 (inclusive end)
      ],
    };

    const res = computeChallengeProgress(challenge, userState);
    assert.deepEqual(res, {
      currentValue: 3,
      targetValue: 4,
      pct: 75,
      completed: false,
    });

    // Exceeding target clamps pct at 100 and sets completed: true
    const extraState = {
      ...userState,
      attendanceHistory: [
        ...userState.attendanceHistory,
        { id: 'a3', date: '2026-08-06' },
        { id: 'a4', date: '2026-08-07' },
      ],
    };
    const exceeded = computeChallengeProgress(challenge, extraState);
    assert.deepEqual(exceeded, {
      currentValue: 5,
      targetValue: 4,
      pct: 100,
      completed: true,
    });
  });

  it('computes total_workouts counting all sessions in range and ignoring attendance', () => {
    const challenge = {
      type: 'total_workouts',
      startDate: '2026-08-01',
      endDate: '2026-08-07',
      targetValue: 3,
    };

    const userState = {
      workoutHistory: [
        { sessionId: 'w1', date: '2026-08-01' },
        { sessionId: 'w2', date: '2026-08-01' }, // same day counts twice
        { sessionId: 'w3', date: '2026-08-07' },
        { sessionId: 'w4', date: '2026-08-08' }, // out of range
      ],
      attendanceHistory: [{ id: 'a1', date: '2026-08-02' }],
    };

    assert.deepEqual(computeChallengeProgress(challenge, userState), {
      currentValue: 3,
      targetValue: 3,
      pct: 100,
      completed: true,
    });
  });

  it('computes xp_sprint using xpBaselines[uid] delta, memberProgress baseline, and fallbacks', () => {
    const baseChallenge = {
      type: 'xp_sprint',
      startDate: '2026-08-01',
      endDate: '2026-08-14',
      targetValue: 300,
      xpBaselines: { u1: 1000 },
    };

    // Baseline delta from userProfile.currentXP
    const res1 = computeChallengeProgress(baseChallenge, {
      uid: 'u1',
      userProfile: { currentXP: 1180 },
    });
    assert.deepEqual(res1, {
      currentValue: 180,
      targetValue: 300,
      pct: 60,
      completed: false,
    });

    // Never negative if currentXP < baseline
    const resNeg = computeChallengeProgress(baseChallenge, {
      uid: 'u1',
      userProfile: { currentXP: 900 },
    });
    assert.equal(resNeg.currentValue, 0);

    // memberProgress[uid].baselineXP fallback
    const memberChallenge = {
      type: 'xp_sprint',
      startDate: '2026-08-01',
      endDate: '2026-08-14',
      targetValue: 200,
      memberProgress: { u2: { baselineXP: 400 } },
    };
    const res2 = computeChallengeProgress(memberChallenge, {
      uid: 'u2',
      userProfile: { currentXP: 650 },
    });
    assert.deepEqual(res2, {
      currentValue: 250,
      targetValue: 200,
      pct: 100,
      completed: true,
    });

    // AppStateContext-style sessions without xpEarned fallback (+50 workout, +15 attendance)
    const noBaselineChallenge = {
      type: 'xp_sprint',
      startDate: '2026-08-01',
      endDate: '2026-08-14',
      targetValue: 200,
    };
    const resFallback = computeChallengeProgress(noBaselineChallenge, {
      workoutHistory: [
        { sessionId: 'w1', date: '2026-08-02' },
        { sessionId: 'w2', date: '2026-08-04' },
      ],
      attendanceHistory: [{ id: 'a1', date: '2026-08-03' }],
    });
    assert.deepEqual(resFallback, {
      currentValue: 115,
      targetValue: 200,
      pct: 58,
      completed: false,
    });

    // Explicit xpEarned fallback
    const resExplicit = computeChallengeProgress(noBaselineChallenge, {
      workoutHistory: [{ sessionId: 'w1', date: '2026-08-02', xpEarned: 120 }],
      attendanceHistory: [{ id: 'a1', date: '2026-08-03', xpEarned: 15 }],
    });
    assert.equal(resExplicit.currentValue, 135);
  });

  it('computes exercise_pr case-insensitively, date-bounded, unit-converted, with e1rm and bodyweight handling', () => {
    const kgChallenge = {
      type: 'exercise_pr',
      exerciseName: 'Flat Barbell Bench Press',
      unit: 'kg',
      startDate: '2026-08-01',
      endDate: '2026-08-10',
      targetValue: 100,
    };

    // lbs user logs 220.5 lbs -> ~100 kg, ignoring 150kg outside date range
    const userLbs = {
      userProfile: { unit: 'lbs' },
      workoutHistory: [
        {
          sessionId: 'old',
          date: '2026-07-20',
          exercises: [
            { name: 'Flat Barbell Bench Press', sets: [{ weight: 330, reps: 1 }] },
          ],
        },
        {
          sessionId: 'in1',
          date: '2026-08-04',
          exercises: [
            {
              name: '  flat   barbell bench press ',
              sets: [
                { weight: 185, reps: 5 },
                { weight: 220.5, reps: 1 },
              ],
            },
          ],
        },
      ],
    };

    const resKg = computeChallengeProgress(kgChallenge, userLbs);
    assert.equal(resKg.currentValue, 100);
    assert.equal(resKg.pct, 100);
    assert.equal(resKg.completed, true);

    // e1RM mode
    const e1rmChallenge = {
      ...kgChallenge,
      metric: 'e1rm',
      targetValue: 120,
    };
    const resE1RM = computeChallengeProgress(e1rmChallenge, {
      userProfile: { unit: 'kg' },
      workoutHistory: [
        {
          sessionId: 'w1',
          date: '2026-08-05',
          exercises: [
            { name: 'Flat Barbell Bench Press', sets: [{ weight: 90, reps: 10 }] }, // 90*(1+10/30)=120
          ],
        },
      ],
    });
    assert.deepEqual(resE1RM, {
      currentValue: 120,
      targetValue: 120,
      pct: 100,
      completed: true,
    });

    // Bodyweight-only sets (weight: 0) yield 0
    const bwRes = computeChallengeProgress(kgChallenge, {
      userProfile: { unit: 'kg' },
      workoutHistory: [
        {
          sessionId: 'w2',
          date: '2026-08-05',
          exercises: [{ name: 'Flat Barbell Bench Press', sets: [{ weight: 0, reps: 20 }] }],
        },
      ],
    });
    assert.equal(bwRes.currentValue, 0);

    // Unit conversion sanity check
    assert.equal(convertWeightUnit(100, 'kg', 'lbs'), 220.5);
    assert.equal(convertWeightUnit(220.5, 'lbs', 'kg'), 100);
  });

  it('handles edge cases safely without NaN', () => {
    assert.deepEqual(
      computeChallengeProgress({ type: 'consistency_days', targetValue: 0 }, {}),
      { currentValue: 0, targetValue: 0, pct: 0, completed: false }
    );
    assert.deepEqual(
      computeChallengeProgress({ type: 'unknown_type', targetValue: 10 }, null),
      { currentValue: 0, targetValue: 10, pct: 0, completed: false }
    );
  });

  it('determines challenge winners accurately across ongoing, completed, ended, and tied states', () => {
    // Ongoing & nobody completed -> null
    assert.equal(
      determineChallengeWinner(
        {
          endDate: '2026-08-20',
          participantUids: ['u1', 'u2'],
          memberProgress: {
            u1: { currentValue: 5, pct: 50, completed: false, updatedAt: 100 },
            u2: { currentValue: 8, pct: 80, completed: false, updatedAt: 200 },
          },
        },
        '2026-08-10'
      ),
      null
    );

    // Completed participant wins ongoing challenge; tie breaks by earliest updatedAt
    assert.equal(
      determineChallengeWinner(
        {
          endDate: '2026-08-20',
          participantUids: ['u1', 'u2'],
          memberProgress: {
            u1: { currentValue: 10, pct: 100, completed: true, updatedAt: 500 },
            u2: { currentValue: 10, pct: 100, completed: true, updatedAt: 300 },
          },
        },
        '2026-08-10'
      ),
      'u2'
    );

    // Ended challenge picks highest currentValue > 0 even if nobody hit 100%
    assert.equal(
      determineChallengeWinner(
        {
          endDate: '2026-08-10',
          participantUids: ['u1', 'u2'],
          memberProgress: {
            u1: { currentValue: 7, pct: 70, completed: false, updatedAt: 100 },
            u2: { currentValue: 4, pct: 40, completed: false, updatedAt: 50 },
          },
        },
        '2026-08-11'
      ),
      'u1'
    );

    // Ended with all zero progress -> null
    assert.equal(
      determineChallengeWinner(
        {
          endDate: '2026-08-10',
          memberProgress: {
            u1: { currentValue: 0, pct: 0, completed: false, updatedAt: 100 },
          },
        },
        '2026-08-11'
      ),
      null
    );

    // Strict tie (same value & same updatedAt) -> null
    assert.equal(
      determineChallengeWinner(
        {
          endDate: '2026-08-10',
          memberProgress: {
            u1: { currentValue: 6, pct: 60, completed: false, updatedAt: 100 },
            u2: { currentValue: 6, pct: 60, completed: false, updatedAt: 100 },
          },
        },
        '2026-08-11'
      ),
      null
    );
  });

  it('validates BADGE_DEFINITIONS and evaluateEarnedBadges progression and timestamp preservation', () => {
    assert.ok(BADGE_DEFINITIONS.length >= 10);
    for (const def of BADGE_DEFINITIONS) {
      assert.ok(def.id && def.name && def.icon && def.description);
    }

    const workouts10 = Array.from({ length: 10 }, (_, i) => ({
      sessionId: `w${i}`,
      date: `2026-08-${String(i + 1).padStart(2, '0')}`,
    }));

    const earned = evaluateEarnedBadges(
      {
        uid: 'u1',
        userProfile: {
          streakWeeks: 2,
          currentLevel: 5,
          currentXP: 850,
          badges: [{ id: 'first_workout', unlockedAt: 123456789 }],
        },
        workoutHistory: workouts10,
        completedSplitWeeks: ['2026-W32'],
      },
      [{ id: 'c1', winnerUid: 'u1' }],
      999999999
    );

    const ids = new Set(earned.map((b) => b.id));
    assert.ok(ids.has('first_workout'));
    assert.ok(ids.has('showed_up'));
    assert.ok(ids.has('consistency_10'));
    assert.ok(ids.has('full_split_week'));
    assert.ok(ids.has('streak_2'));
    assert.ok(ids.has('level_5'));
    assert.ok(ids.has('challenge_finisher'));
    assert.ok(ids.has('challenge_champion'));

    // Preserves existing unlockedAt timestamp
    const first = earned.find((b) => b.id === 'first_workout');
    assert.equal(first.unlockedAt, 123456789);

    // Newly earned badge gets nowTs
    const streak = earned.find((b) => b.id === 'streak_2');
    assert.equal(streak.unlockedAt, 999999999);

    // Never revokes previously unlocked badges even if metrics are empty
    const preserved = evaluateEarnedBadges(
      {
        userProfile: {
          badges: [{ id: 'consistency_50', unlockedAt: 555 }],
        },
        workoutHistory: [],
      },
      [],
      888
    );
    assert.equal(preserved.length, 1);
    assert.equal(preserved[0].id, 'consistency_50');
    assert.equal(preserved[0].unlockedAt, 555);
  });
});
