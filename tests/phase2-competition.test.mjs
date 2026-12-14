import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  computeBestBig3TotalKg,
  computeDotsScore,
} from '../src/utils/ranks.js';
import {
  DEFAULT_NUDGE_COOLDOWN_MS,
  HIDDEN_LABEL,
  HYBRID_LEADERBOARD_METRICS,
  LEADERBOARD_METRICS,
  canSendNudge,
  computeGroupLeaderboard,
  computeImprovementScore,
  computeRelativeStrengthScore,
  formatLeaderboardValue,
  getInactiveGroupMembers,
} from '../src/utils/leaderboardUtils.js';
import {
  CHALLENGE_TYPES,
  buildRematchDraft,
  computeNextWeeklyWindow,
  computeTeamBattleStandings,
  shouldAwardChallengeBounty,
  validateTeamAssignment,
} from '../src/utils/challengeUtils.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('Phase 2.1 — Fair Strength & Consistency Scoring (Hybrid Leaderboards)', () => {
  it('preserves LEADERBOARD_METRICS unchanged and exports HYBRID_LEADERBOARD_METRICS', () => {
    assert.deepEqual(LEADERBOARD_METRICS, ['consistency', 'xp', 'streak', 'sessions']);
    assert.deepEqual(HYBRID_LEADERBOARD_METRICS, [
      'consistency',
      'xp',
      'streak',
      'sessions',
      'relative_strength',
      'improvement',
    ]);
  });

  it('computeDotsScore validates inputs, clamps bodyweight [40, 210], and distinguishes male/female', () => {
    assert.equal(computeDotsScore(0, 80), 0);
    assert.equal(computeDotsScore(500, 0), 0);
    assert.equal(computeDotsScore(NaN, 80), 0);

    const male80 = computeDotsScore(500, 80, 'male');
    const female80 = computeDotsScore(500, 80, 'female');
    assert.ok(male80 > 330 && male80 < 360);
    assert.ok(female80 > male80);

    // Clamping checks at 40 kg and 210 kg
    assert.equal(computeDotsScore(300, 25, 'male'), computeDotsScore(300, 40, 'male'));
    assert.equal(computeDotsScore(600, 250, 'male'), computeDotsScore(600, 210, 'male'));
  });

  it('computeBestBig3TotalKg ignores hiddenFromFriends and converts lbs to kg', () => {
    const workouts = [
      {
        sessionId: 'w1',
        date: '2026-04-08',
        exercises: [
          { name: 'Flat Barbell Bench Press', sets: [{ weight: 225, reps: 1 }] },
          { name: 'Barbell Squat', sets: [{ weight: 315, reps: 1 }] },
        ],
      },
      {
        sessionId: 'w2',
        date: '2026-04-09',
        hiddenFromFriends: true,
        exercises: [
          { name: 'Barbell Deadlift', sets: [{ weight: 500, reps: 1 }] },
        ],
      },
    ];
    const totalKg = computeBestBig3TotalKg(workouts, 'lbs');
    // calculateE1RM(w, 1) = w * (31 / 30); 540 lbs / 2.20462 * (31 / 30) ~= 253.1 kg
    const expectedTotal = Math.round(((540 / 2.20462) * (31 / 30)) * 10) / 10;
    assert.ok(Math.abs(totalKg - expectedTotal) <= 0.2);
  });

  it('computeRelativeStrengthScore converts lbs bodyweight -> kg, falls back to publicProfile.dotsScore, and respects privacy', () => {
    const lbsUser = {
      uid: 'u_lbs',
      unit: 'lbs',
      weightLogs: [{ date: '2026-04-08', weight: 176.37 }], // ~80 kg
      workoutHistory: [
        {
          sessionId: 's1',
          date: '2026-04-08',
          exercises: [
            { name: 'Flat Barbell Bench Press', sets: [{ weight: 220.46, reps: 1 }] }, // 100 kg
            { name: 'Barbell Squat', sets: [{ weight: 330.69, reps: 1 }] }, // 150 kg
            { name: 'Barbell Deadlift', sets: [{ weight: 440.92, reps: 1 }] }, // 200 kg
          ],
        },
      ],
      privacy: {},
    };
    const score = computeRelativeStrengthScore(lbsUser);
    const expectedTotalKg = computeBestBig3TotalKg(lbsUser.workoutHistory, 'lbs');
    const expected = computeDotsScore(expectedTotalKg, 176.37 / 2.20462, 'male');
    assert.ok(Math.abs(score - expected) <= 0.2);

    // Non-friend publicProfile fallback (no workoutHistory / weightLogs)
    const nonFriend = {
      uid: 'u_pub',
      dotsScore: 312.4,
      privacy: {},
    };
    assert.equal(computeRelativeStrengthScore(nonFriend), 312.4);

    // Privacy masking on hideBodyweight, hideWorkouts, hidePRs, and workoutCount: null
    assert.equal(
      computeRelativeStrengthScore({ ...lbsUser, privacy: { hideBodyweight: true } }),
      HIDDEN_LABEL
    );
    assert.equal(
      computeRelativeStrengthScore({ ...lbsUser, privacy: { hideWorkouts: true } }),
      HIDDEN_LABEL
    );
    assert.equal(
      computeRelativeStrengthScore({ ...lbsUser, privacy: { hidePRs: true } }),
      HIDDEN_LABEL
    );
    assert.equal(
      computeRelativeStrengthScore({ uid: 'u_null', workoutCount: null, dotsScore: 300 }),
      HIDDEN_LABEL
    );
  });

  it('computeImprovementScore compares period e1RM vs pre-period baseline and falls back to publicProfile.improvementPct', () => {
    const member = {
      uid: 'u_imp',
      workoutHistory: [
        {
          sessionId: 'base-1',
          date: '2026-03-30',
          exercises: [{ name: 'Flat Barbell Bench Press', sets: [{ weight: 100, reps: 1 }] }],
        },
        {
          sessionId: 'cur-1',
          date: '2026-04-08',
          exercises: [{ name: 'Flat Barbell Bench Press', sets: [{ weight: 110, reps: 1 }] }],
        },
      ],
      privacy: {},
    };

    // Weekly window for 2026-04-08 is Mon 2026-04-06 .. Sun 2026-04-12
    const pct = computeImprovementScore(member, {
      period: 'weekly',
      referenceDateISO: '2026-04-08',
    });
    assert.equal(pct, 10);

    // Non-friend fallback
    assert.equal(
      computeImprovementScore({ uid: 'u_pub', improvementPct: 7.5, privacy: {} }),
      7.5
    );

    // Privacy masking
    assert.equal(
      computeImprovementScore({ ...member, privacy: { hideWorkouts: true } }),
      HIDDEN_LABEL
    );
    assert.equal(
      computeImprovementScore({ ...member, privacy: { hidePRs: true } }),
      HIDDEN_LABEL
    );
  });

  it('computeGroupLeaderboard ranks relative_strength and improvement with zero numeric leakage on hidden rows', () => {
    const members = [
      {
        uid: 'u_1',
        displayName: 'Alpha',
        dotsScore: 340.5,
        improvementPct: 4.2,
        privacy: {},
      },
      {
        uid: 'u_2',
        displayName: 'Beta',
        dotsScore: 410.2,
        improvementPct: 12.5,
        privacy: {},
      },
      {
        uid: 'u_hidden_bw',
        displayName: 'Gamma',
        dotsScore: 500,
        bodyweightKg: 75,
        improvementPct: 18,
        privacy: { hideBodyweight: true },
      },
      {
        uid: 'u_hidden_pr',
        displayName: 'Delta',
        dotsScore: 480,
        improvementPct: 22,
        privacy: { hidePRs: true },
      },
    ];

    const relRows = computeGroupLeaderboard(members, { metric: 'relative_strength' });
    assert.equal(relRows[0].uid, 'u_2');
    assert.equal(relRows[0].rank, 1);
    assert.equal(relRows[0].displayValue, '410.2 DOTS');
    assert.equal(relRows[1].uid, 'u_1');
    assert.equal(relRows[1].rank, 2);

    // Both Gamma (hideBodyweight) and Delta (hidePRs) must be hidden at the bottom
    assert.equal(relRows[2].isHidden, true);
    assert.equal(relRows[2].rank, null);
    assert.equal(relRows[2].value, HIDDEN_LABEL);
    assert.equal(relRows[2].displayValue, HIDDEN_LABEL);
    assert.equal(JSON.stringify(relRows[2]).includes('500'), false);
    assert.equal(JSON.stringify(relRows[3]).includes('480'), false);

    const impRows = computeGroupLeaderboard(members, { metric: 'improvement' });
    // Gamma only hid bodyweight (not workouts/PRs), so Gamma's 18% improvement ranks #1 ahead of Beta's 12.5%
    assert.equal(impRows[0].uid, 'u_hidden_bw');
    assert.equal(impRows[0].rank, 1);
    assert.equal(impRows[0].value, 18);
    assert.equal(impRows[0].displayValue, '+18%');
    assert.equal(impRows[1].uid, 'u_2');
    assert.equal(impRows[1].rank, 2);
    assert.equal(impRows[1].displayValue, '+12.5%');
    // Delta hid PRs -> improvement hidden with zero leakage
    const deltaImp = impRows.find((r) => r.uid === 'u_hidden_pr');
    assert.equal(deltaImp.isHidden, true);
    assert.equal(deltaImp.rank, null);
    assert.equal(JSON.stringify(deltaImp).includes('22'), false);

    assert.equal(formatLeaderboardValue('relative_strength', 325.5), '325.5 DOTS');
    assert.equal(formatLeaderboardValue('improvement', 5.4), '+5.4%');
    assert.equal(formatLeaderboardValue('improvement', -2), '-2%');
    assert.equal(formatLeaderboardValue('relative_strength', HIDDEN_LABEL), HIDDEN_LABEL);
  });
});

describe('Phase 2.2 — Challenge Wagers, Streaks & Rematches (challengeUtils)', () => {
  it('keeps CHALLENGE_TYPES strictly unchanged', () => {
    assert.deepEqual(CHALLENGE_TYPES, [
      'consistency_days',
      'total_workouts',
      'xp_sprint',
      'exercise_pr',
    ]);
  });

  it('computeNextWeeklyWindow returns consecutive 7-day window starting day after endDate', () => {
    const win = computeNextWeeklyWindow({ startDate: '2026-04-06', endDate: '2026-04-12' });
    assert.deepEqual(win, { startDate: '2026-04-13', endDate: '2026-04-19' });
  });

  it('buildRematchDraft pre-fills rules, increments roundNumber & recurrenceStreak, and supports weekly next window', () => {
    const source = {
      id: 'ch-1',
      title: 'April Consistency (Round 1)',
      type: 'consistency_days',
      scope: 'group',
      groupId: 'grp-1',
      unit: 'kg',
      targetValue: 5,
      startDate: '2026-04-06',
      endDate: '2026-04-12',
      xpBounty: 100,
      recurrence: 'weekly',
      recurrenceStreak: 2,
      roundNumber: 1,
      teamMode: '2v2',
      teams: {
        alpha: { name: 'Red', memberUids: ['u1', 'u2'] },
        bravo: { name: 'Blue', memberUids: ['u3', 'u4'] },
      },
      participantUids: ['u1', 'u2', 'u3', 'u4'],
    };

    const nextWeekDraft = buildRematchDraft(source, {
      requesterUid: 'u1',
      useNextWeeklyWindow: true,
    });

    assert.equal(nextWeekDraft.title, 'April Consistency (Round 2)');
    assert.equal(nextWeekDraft.rematchFromChallengeId, 'ch-1');
    assert.equal(nextWeekDraft.parentChallengeId, 'ch-1');
    assert.equal(nextWeekDraft.roundNumber, 2);
    assert.equal(nextWeekDraft.xpBounty, 100);
    assert.equal(nextWeekDraft.recurrence, 'weekly');
    assert.equal(nextWeekDraft.recurrenceStreak, 3);
    assert.equal(nextWeekDraft.startDate, '2026-04-13');
    assert.equal(nextWeekDraft.endDate, '2026-04-19');
    assert.equal(nextWeekDraft.teamMode, '2v2');
    assert.deepEqual(nextWeekDraft.teams.alpha.memberUids, ['u1', 'u2']);

    // One-time challenge rematch preserves duration and keeps recurrenceStreak = 0
    const oneTimeDraft = buildRematchDraft(
      {
        id: 'ch-2',
        title: 'Bench Duel',
        type: 'exercise_pr',
        exerciseName: 'Flat Barbell Bench Press',
        scope: '1v1',
        targetValue: 120,
        startDate: '2026-04-01',
        endDate: '2026-04-10',
        recurrence: 'none',
        xpBounty: 50,
        participantUids: ['u1'],
      },
      { startDate: '2026-04-15', requesterUid: 'u2' }
    );
    assert.equal(oneTimeDraft.startDate, '2026-04-15');
    assert.equal(oneTimeDraft.endDate, '2026-04-24');
    assert.equal(oneTimeDraft.recurrenceStreak, 0);
    assert.deepEqual(oneTimeDraft.participantUids, ['u1', 'u2']);
  });

  it('shouldAwardChallengeBounty enforces idempotency for single-winner and multi-winner Team Battles', () => {
    const soloChallenge = {
      id: 'ch-solo',
      xpBounty: 50,
      teamMode: 'none',
      winnerUid: 'u1',
      bountyAwardedUids: [],
    };
    assert.equal(shouldAwardChallengeBounty(soloChallenge, 'u1', {}), true);
    assert.equal(shouldAwardChallengeBounty(soloChallenge, 'u2', {}), false);
    assert.equal(
      shouldAwardChallengeBounty({ ...soloChallenge, bountyAwardedUids: ['u1'] }, 'u1', {}),
      false
    );
    assert.equal(
      shouldAwardChallengeBounty({ ...soloChallenge, bountyAwardedTo: 'u1' }, 'u1', {}),
      false
    );
    assert.equal(
      shouldAwardChallengeBounty(soloChallenge, 'u1', { claimedChallengeBounties: ['ch-solo'] }),
      false
    );

    const teamChallenge = {
      id: 'ch-team',
      xpBounty: 100,
      teamMode: '2v2',
      winningTeam: 'alpha',
      teams: {
        alpha: { name: 'Alpha', memberUids: ['u1', 'u2'] },
        bravo: { name: 'Bravo', memberUids: ['u3', 'u4'] },
      },
      bountyAwardedUids: ['u1'],
    };
    assert.equal(shouldAwardChallengeBounty(teamChallenge, 'u1', {}), false);
    assert.equal(shouldAwardChallengeBounty(teamChallenge, 'u2', {}), true);
    assert.equal(shouldAwardChallengeBounty(teamChallenge, 'u3', {}), false);
  });
});

describe('Phase 2.3 — Squad / Team Battles (challengeUtils)', () => {
  it('validateTeamAssignment enforces 2v2 / 3v3 caps, no overlap, no duplicates, and group membership', () => {
    const allowed = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'];

    assert.equal(
      validateTeamAssignment(
        '2v2',
        { alpha: { memberUids: ['u1', 'u2'] }, bravo: { memberUids: ['u3', 'u4'] } },
        allowed
      ).valid,
      true
    );

    // Exceeds 2v2 cap
    const overCap = validateTeamAssignment(
      '2v2',
      { alpha: { memberUids: ['u1', 'u2', 'u5'] }, bravo: { memberUids: ['u3', 'u4'] } },
      allowed
    );
    assert.equal(overCap.valid, false);

    // 3v3 allows 3 per team
    assert.equal(
      validateTeamAssignment(
        '3v3',
        { alpha: { memberUids: ['u1', 'u2', 'u5'] }, bravo: { memberUids: ['u3', 'u4', 'u6'] } },
        allowed
      ).valid,
      true
    );

    // Overlap rejection
    assert.equal(
      validateTeamAssignment(
        '2v2',
        { alpha: { memberUids: ['u1', 'u2'] }, bravo: { memberUids: ['u2', 'u3'] } },
        allowed
      ).valid,
      false
    );

    // Duplicate inside same team
    assert.equal(
      validateTeamAssignment(
        '2v2',
        { alpha: { memberUids: ['u1', 'u1'] }, bravo: { memberUids: ['u3', 'u4'] } },
        allowed
      ).valid,
      false
    );

    // Non-group member rejection
    assert.equal(
      validateTeamAssignment(
        '2v2',
        { alpha: { memberUids: ['u1', 'u_outsider'] }, bravo: { memberUids: ['u3', 'u4'] } },
        allowed
      ).valid,
      false
    );
  });

  it('computeTeamBattleStandings aggregates team scores, targets, combined pct, and winningTeam semantics', () => {
    const baseBattle = {
      teamMode: '2v2',
      targetValue: 5, // per member -> 10 per 2-member team
      endDate: '2026-04-12',
      teams: {
        alpha: { name: 'Iron', memberUids: ['u1', 'u2'] },
        bravo: { name: 'Steel', memberUids: ['u3', 'u4'] },
      },
      memberProgress: {
        u1: { currentValue: 4, targetValue: 5, pct: 80, completed: false },
        u2: { currentValue: 3, targetValue: 5, pct: 60, completed: false },
        u3: { currentValue: 2, targetValue: 5, pct: 40, completed: false },
        u4: { currentValue: 3, targetValue: 5, pct: 60, completed: false },
      },
    };

    // Ongoing & neither completed -> winningTeam null
    const ongoing = computeTeamBattleStandings(baseBattle, '2026-04-10');
    assert.equal(ongoing.alpha.totalValue, 7);
    assert.equal(ongoing.alpha.targetValue, 10);
    assert.equal(ongoing.alpha.pct, 70);
    assert.equal(ongoing.bravo.totalValue, 5);
    assert.equal(ongoing.bravo.pct, 50);
    assert.equal(ongoing.winningTeam, null);

    // Past endDate -> alpha wins with 7 > 5
    const ended = computeTeamBattleStandings(baseBattle, '2026-04-13');
    assert.equal(ended.winningTeam, 'alpha');

    // Completed team wins immediately even before endDate
    const completedBattle = {
      ...baseBattle,
      memberProgress: {
        ...baseBattle.memberProgress,
        u1: { currentValue: 6, targetValue: 5, pct: 100, completed: true },
        u2: { currentValue: 4, targetValue: 5, pct: 80, completed: false },
      },
    };
    const completed = computeTeamBattleStandings(completedBattle, '2026-04-10');
    assert.equal(completed.alpha.completed, true);
    assert.equal(completed.winningTeam, 'alpha');

    // Exact tie -> winningTeam null
    const tiedBattle = {
      ...baseBattle,
      memberProgress: {
        u1: { currentValue: 5, targetValue: 5, pct: 100, completed: true },
        u2: { currentValue: 5, targetValue: 5, pct: 100, completed: true },
        u3: { currentValue: 5, targetValue: 5, pct: 100, completed: true },
        u4: { currentValue: 5, targetValue: 5, pct: 100, completed: true },
      },
    };
    assert.equal(computeTeamBattleStandings(tiedBattle, '2026-04-13').winningTeam, null);
  });
});

describe('Phase 2.4 — Group Accountability & Nudges (leaderboardUtils)', () => {
  it('canSendNudge enforces 24h cooldown per (fromUid, targetUid) and disallows self-nudges', () => {
    const nowTs = Date.UTC(2026, 3, 10, 12, 0, 0);
    assert.equal(canSendNudge([], 'u1', 'u1', nowTs).allowed, false);

    const recentEvents = [
      {
        id: 'n1',
        type: 'nudge',
        uid: 'u1',
        targetUid: 'u2',
        createdAt: nowTs - 6 * 60 * 60 * 1000, // 6h ago -> 18h left
      },
      {
        id: 'n2',
        type: 'nudge',
        uid: 'u1',
        targetUid: 'u3',
        createdAt: nowTs - DEFAULT_NUDGE_COOLDOWN_MS - 1000, // > 24h ago -> allowed
      },
    ];

    const checkU2 = canSendNudge(recentEvents, 'u1', 'u2', nowTs);
    assert.equal(checkU2.allowed, false);
    assert.equal(checkU2.cooldownRemainingMs, 18 * 60 * 60 * 1000);

    const checkU3 = canSendNudge(recentEvents, 'u1', 'u3', nowTs);
    assert.equal(checkU3.allowed, true);
    assert.equal(checkU3.cooldownRemainingMs, 0);

    // Different sender is not blocked
    assert.equal(canSendNudge(recentEvents, 'u4', 'u2', nowTs).allowed, true);
  });

  it('getInactiveGroupMembers detects 3+ day inactive members, skips hidden workouts, skips unknown dates, and marks cooldowns', () => {
    const refISO = '2026-04-10';
    const nowTs = Date.UTC(2026, 3, 10, 12, 0, 0);

    const members = [
      {
        uid: 'viewer',
        displayName: 'Me',
        lastActiveAt: Date.UTC(2026, 3, 1, 12, 0, 0),
        privacy: {},
      },
      {
        uid: 'u_active',
        displayName: 'Active Buddy',
        workoutHistory: [{ date: '2026-04-09' }], // 1 day ago
        privacy: {},
      },
      {
        uid: 'u_inactive_wo',
        displayName: 'Sleepy Lifter',
        workoutHistory: [{ date: '2026-04-05' }], // 5 days ago
        privacy: {},
      },
      {
        uid: 'u_inactive_ts',
        displayName: 'Quiet Lifter',
        lastActiveAt: Date.UTC(2026, 3, 7, 8, 0, 0), // 3 days ago
        privacy: {},
      },
      {
        uid: 'u_hidden',
        displayName: 'Private Lifter',
        lastActiveAt: Date.UTC(2026, 3, 1, 12, 0, 0),
        privacy: { hideWorkouts: true },
      },
      {
        uid: 'u_new',
        displayName: 'Brand New Member',
        workoutHistory: [],
        attendanceHistory: [],
        lastActiveAt: null,
        privacy: {},
      },
    ];

    const recentEvents = [
      {
        id: 'n-recent',
        type: 'nudge',
        uid: 'viewer',
        targetUid: 'u_inactive_wo',
        createdAt: nowTs - 1000 * 60 * 60, // 1h ago
      },
    ];

    const result = getInactiveGroupMembers(members, {
      viewerUid: 'viewer',
      referenceDateISO: refISO,
      recentEvents,
      localCooldownMap: { u_inactive_ts: nowTs - 1000 * 60 * 30 }, // local cooldown active
      nowTs,
    });

    assert.deepEqual(
      result.map((m) => m.uid),
      ['u_inactive_wo', 'u_inactive_ts']
    );
    assert.equal(result[0].daysInactive, 5);
    assert.equal(result[0].canNudge, true === false);
    assert.ok(result[0].cooldownRemainingMs > 0);
    assert.equal(result[1].daysInactive, 3);
    assert.equal(result[1].canNudge, false);
  });
});

describe('Phase 2 — Services & Firestore Security Rules Static Verification', () => {
  it('services enforce privacy queries, ownerUid group options, and non-null teamMode', () => {
    const groupSvc = readRepoFile('src/services/groupService.js');
    assert.match(groupSvc, /where\(['"]hiddenFromFriends['"],\s*['"]==['"],\s*false\)/);
    assert.match(groupSvc, /addGroupEventComment/);
    assert.match(groupSvc, /sendGroupNudge/);

    const chalSvc = readRepoFile('src/services/challengeService.js');
    assert.match(chalSvc, /ownerUid/);
    assert.match(chalSvc, /createRematchChallenge/);
    assert.match(chalSvc, /claimChallengeBounty/);
    assert.match(chalSvc, /teamMode/);
  });

  it('firestore.rules covers all Phase 0-2 collections with membership, ownership, and privacy guards', () => {
    const rules = readRepoFile('firestore.rules');

    // Helper functions
    assert.match(rules, /function\s+isGroupMember\s*\(/);
    assert.match(rules, /function\s+isGroupOwner\s*\(/);

    // 1. groups non-owner memberUids delta + maxMembers checks
    const groupsMatch = /match\s+\/groups\/\{groupId\}\s*\{[\s\S]*?\n\s*\}/.exec(rules);
    assert.ok(groupsMatch, 'groups/{groupId} rule block must exist');
    const groupsBlock = groupsMatch[0];
    assert.match(groupsBlock, /affectedKeys\(\)\.hasOnly\(/);
    assert.match(groupsBlock, /'memberUids'/);
    assert.match(groupsBlock, /'memberCount'/);
    assert.match(groupsBlock, /maxMembers/);

    // 2. groupEvents membership & comment/kudos update constraints
    const groupEventsMatch = /match\s+\/groupEvents\/\{eventId\}\s*\{[\s\S]*?\n\s*\}/.exec(rules);
    assert.ok(groupEventsMatch, 'groupEvents/{eventId} rule block must exist');
    const groupEventsBlock = groupEventsMatch[0];
    assert.match(groupEventsBlock, /isGroupMember\(/);
    assert.match(groupEventsBlock, /affectedKeys\(\)\.hasOnly\(/);
    assert.match(groupEventsBlock, /'kudos'/);
    assert.match(groupEventsBlock, /'comments'/);

    // 3. activityKudos get vs list & kudos/updatedAt-only update
    const kudosMatch = /match\s+\/activityKudos\/\{milestoneId\}\s*\{[\s\S]*?\n\s*\}/.exec(rules);
    assert.ok(kudosMatch, 'activityKudos/{milestoneId} rule block must exist');
    const kudosBlock = kudosMatch[0];
    assert.match(kudosBlock, /allow\s+get\s*:/);
    assert.match(kudosBlock, /allow\s+list\s*:/);
    assert.match(kudosBlock, /affectedKeys\(\)\.hasOnly\(/);
    assert.match(kudosBlock, /'kudos'/);

    // 4. challenges createdBy/creatorUid, teamMode owner check, groupId string check without request.data
    const challengesMatch = /match\s+\/challenges\/\{challengeId\}\s*\{[\s\S]*?\n\s*\}/.exec(rules);
    assert.ok(challengesMatch, 'challenges/{challengeId} rule block must exist');
    const challengesBlock = challengesMatch[0];
    assert.match(challengesBlock, /createdBy/);
    assert.match(challengesBlock, /creatorUid/);
    assert.match(challengesBlock, /teamMode/);
    assert.match(challengesBlock, /isGroupOwner\(/);
    assert.equal(/\brequest\.data\b/.test(rules), false, 'firestore.rules must never reference invalid request.data');

    // 5. Privacy-guarded collections using exists(...) before .data.get('privacy', {})
    for (const col of ['workouts', 'cardioLogs', 'weightLogs', 'attendanceLogs']) {
      assert.match(rules, new RegExp(`match\\s+\\/${col}\\/\\{docId\\}`));
    }
    assert.match(rules, /exists\(\/databases\/\$\(database\)\/documents\/publicProfiles\//);
    assert.match(rules, /hiddenFromFriends[^;\n]*!=\s*true/);
  });
});
