import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  previewImportMerge,
  mergeImportedState,
} from '../src/utils/syncMerge.js';
import {
  ONBOARDING_SEEN_KEY,
  shouldShowOnboarding,
  shouldShowSignInBanner,
  isOnboardingSeen,
  markOnboardingSeen,
} from '../src/utils/onboardingUtils.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

describe('Phase 1A — previewImportMerge', () => {
  it('computes exact date and session counts for overlapping multi-session dates', () => {
    const currentState = {
      workoutHistory: [
        { sessionId: 'mon-1', date: '2026-03-09', splitDay: 'Push' },
        { sessionId: 'tue-1', date: '2026-03-10', splitDay: 'Pull' },
        { sessionId: 'tue-2', date: '2026-03-10', splitDay: 'Arms' },
        { sessionId: 'wed-1', date: '2026-03-11', splitDay: 'Legs' },
      ],
    };
    const importedRaw = {
      workoutHistory: [
        { sessionId: 'imp-tue', date: '2026-03-10', splitDay: 'Upper' },
        { sessionId: 'imp-fri', date: '2026-03-13', splitDay: 'Lower' },
      ],
    };

    const preview = previewImportMerge(currentState, importedRaw);
    assert.deepEqual(preview, {
      keptDatesCount: 2,
      overriddenDatesCount: 1,
      addedDatesCount: 1,
      keptSessionsCount: 2,
      overriddenSessionsCount: 2,
      addedSessionsCount: 1,
      importedSessionsCount: 2,
      overlappingDates: ['2026-03-10'],
    });
  });

  it('handles disjoint dates, empty states, and null/malformed payloads safely', () => {
    const disjoint = previewImportMerge(
      { workoutHistory: [{ sessionId: 's1', date: '2026-03-01' }] },
      { workoutHistory: [{ sessionId: 's2', date: '2026-03-02' }] }
    );
    assert.deepEqual(disjoint, {
      keptDatesCount: 1,
      overriddenDatesCount: 0,
      addedDatesCount: 1,
      keptSessionsCount: 1,
      overriddenSessionsCount: 0,
      addedSessionsCount: 1,
      importedSessionsCount: 1,
      overlappingDates: [],
    });

    const empty = previewImportMerge(null, { workoutHistory: [null, 'bad', { sessionId: 'a', date: '2026-04-01' }] });
    assert.deepEqual(empty, {
      keptDatesCount: 0,
      overriddenDatesCount: 0,
      addedDatesCount: 1,
      keptSessionsCount: 0,
      overriddenSessionsCount: 0,
      addedSessionsCount: 1,
      importedSessionsCount: 1,
      overlappingDates: [],
    });

    const malformed = previewImportMerge({ workoutHistory: 'nope' }, undefined);
    assert.deepEqual(malformed, {
      keptDatesCount: 0,
      overriddenDatesCount: 0,
      addedDatesCount: 0,
      keptSessionsCount: 0,
      overriddenSessionsCount: 0,
      addedSessionsCount: 0,
      importedSessionsCount: 0,
      overlappingDates: [],
    });
  });
});

describe('Phase 1A — mergeImportedState', () => {
  it('overrides overlapping workout dates, keeps non-overlapping dates, adds new dates, and lists replacedSessionIds', () => {
    const currentState = {
      userProfile: {
        currentLevel: 3,
        currentXP: 450,
        xpToNextLevel: 600,
        streakWeeks: 4,
        unit: 'kg',
        currentWeight: 73,
        goalWeight: 75,
        favoriteExercises: ['Barbell Squat', 'Flat Barbell Bench Press'],
        updatedAt: 1000,
      },
      workoutHistory: [
        { sessionId: 'mon-1', date: '2026-03-09', splitDay: 'Push', updatedAt: 100 },
        { sessionId: 'tue-1', date: '2026-03-10', splitDay: 'Pull', updatedAt: 100 },
        { sessionId: 'tue-2', date: '2026-03-10', splitDay: 'Arms', updatedAt: 100 },
        { sessionId: 'wed-1', date: '2026-03-11', splitDay: 'Legs', updatedAt: 100 },
      ],
      activeDraft: { splitKey: 'push', date: '2026-03-14', exercises: [] },
    };

    const importedRaw = {
      userProfile: {
        currentLevel: 2,
        currentXP: 250,
        xpToNextLevel: 400,
        streakWeeks: 6,
        favoriteExercises: ['barbell squat', 'Deadlift'],
        updatedAt: 500,
      },
      workoutHistory: [
        { sessionId: 'imp-fri', date: '2026-03-13', splitDay: 'Lower' },
        { sessionId: 'imp-tue', date: '2026-03-10', splitDay: 'Upper' },
      ],
    };

    const { nextState, replacedSessionIds, summary } = mergeImportedState(
      currentState,
      importedRaw
    );

    assert.equal(summary.overriddenDatesCount, 1);
    assert.deepEqual(
      nextState.workoutHistory.map((s) => `${s.date}:${s.sessionId}`),
      [
        '2026-03-09:mon-1',
        '2026-03-10:imp-tue',
        '2026-03-11:wed-1',
        '2026-03-13:imp-fri',
      ]
    );
    const overriddenEntry = nextState.workoutHistory.find((s) => s.sessionId === 'imp-tue');
    assert.ok(overriddenEntry.updatedAt > 1000);
    assert.deepEqual(replacedSessionIds.sort(), ['tue-1', 'tue-2']);
    assert.deepEqual(nextState.activeDraft, currentState.activeDraft);
  });

  it('excludes surviving sessionIds from replacedSessionIds when an overridden date reuses the same sessionId', () => {
    const currentState = {
      workoutHistory: [
        { sessionId: 'shared-id', date: '2026-03-10', splitDay: 'Old Pull' },
        { sessionId: 'dropped-id', date: '2026-03-10', splitDay: 'Old Arms' },
      ],
    };
    const importedRaw = {
      workoutHistory: [
        { sessionId: 'shared-id', date: '2026-03-10', splitDay: 'New Pull' },
      ],
    };

    const { nextState, replacedSessionIds } = mergeImportedState(currentState, importedRaw);
    assert.equal(nextState.workoutHistory.length, 1);
    assert.equal(nextState.workoutHistory[0].splitDay, 'New Pull');
    assert.deepEqual(replacedSessionIds, ['dropped-id']);
  });

  it('merges weightHistory, attendanceHistory, and cardioHistory (date-override + undated ID union)', () => {
    const currentState = {
      weightHistory: [
        { id: 'w1', date: '2026-03-09', weight: 73.0 },
        { id: 'w2', date: '2026-03-10', weight: 73.5 },
      ],
      attendanceHistory: [
        { id: 'a1', date: '2026-03-09', timestamp: 1000 },
        { id: 'a2', date: '2026-03-10', timestamp: 2000 },
      ],
      cardioHistory: [
        { id: 'c-kept', date: '2026-03-09', type: 'Run', duration: 20 },
        { id: 'c-old', date: '2026-03-10', type: 'Bike', duration: 15 },
        { id: 'c-undated-shared', type: 'Walk', duration: 10, updatedAt: 100 },
        { id: 'c-undated-local', type: 'Row', duration: 12, updatedAt: 100 },
      ],
    };

    const importedRaw = {
      weightHistory: [
        { id: 'imp-w2', date: '2026-03-10', weight: 74.2 },
        { date: '2026-03-12', weight: 74.0 },
      ],
      attendanceHistory: [
        { id: 'imp-a2', date: '2026-03-10', timestamp: 9999 },
        { date: '2026-03-12', timestamp: 10000 },
      ],
      cardioHistory: [
        { id: 'c-imp-tue', date: '2026-03-10', type: 'Swim', duration: 30 },
        { date: '2026-03-12', type: 'Run', duration: 25 },
        { id: 'c-undated-shared', type: 'Walk', duration: 25 },
      ],
    };

    const { nextState, replacedCardioIds } = mergeImportedState(currentState, importedRaw);

    assert.deepEqual(
      nextState.weightHistory.map((w) => [w.date, w.weight]),
      [
        ['2026-03-09', 73.0],
        ['2026-03-10', 74.2],
        ['2026-03-12', 74.0],
      ]
    );
    assert.equal(nextState.userProfile.currentWeight, 74.0);

    assert.deepEqual(
      nextState.attendanceHistory.map((a) => [a.date, a.timestamp]),
      [
        ['2026-03-09', 1000],
        ['2026-03-10', 9999],
        ['2026-03-12', 10000],
      ]
    );
    assert.ok(nextState.attendanceHistory[2].id.startsWith('att-2026-03-12-'));

    assert.deepEqual(replacedCardioIds, ['c-old']);
    const undatedShared = nextState.cardioHistory.find((c) => c.id === 'c-undated-shared');
    assert.equal(undatedShared.duration, 25);
    assert.ok(nextState.cardioHistory.some((c) => c.id === 'c-undated-local'));
    assert.ok(nextState.cardioHistory.some((c) => c.id === 'c-kept'));
    assert.ok(nextState.cardioHistory.some((c) => c.id === 'c-imp-tue'));
    const generatedDatedCardio = nextState.cardioHistory.find((c) => c.date === '2026-03-12');
    assert.ok(generatedDatedCardio.id.startsWith('imp-cardio-2026-03-12-'));
  });

  it('unions customExercises, completedSplitWeeks, favorites (max 6), takes Math.max XP/level/streak, and invokes hydrateCustomExercisesFn', () => {
    let hydrateArgs = null;
    const fakeHydrate = (combined, workouts, customSplit) => {
      hydrateArgs = { combined, workouts, customSplit };
      return combined.filter((x, i, arr) => arr.findIndex((y) => y.name === x.name) === i);
    };

    const currentState = {
      userProfile: {
        currentXP: 900,
        currentLevel: 4,
        xpToNextLevel: 1200,
        streakWeeks: 3,
        favoriteExercises: ['Ex1', 'Ex2', 'Ex3', 'Ex4'],
      },
      workoutHistory: [{ date: '2026-03-01', splitDay: 'Push' }],
      customExercises: [{ name: 'Cable Fly' }],
      completedSplitWeeks: ['2026-W09', '2026-W10'],
    };

    const importedRaw = {
      userProfile: {
        currentXP: 1500,
        currentLevel: 5,
        xpToNextLevel: 2000,
        streakWeeks: 2,
        favoriteExercises: ['ex2', 'Ex5', 'Ex6', 'Ex7', 'Ex8'],
      },
      workoutHistory: [{ splitDay: 'Pull', date: '2026-03-05' }],
      customExercises: [{ name: 'Pendlay Row' }, { name: 'Cable Fly' }],
      completedSplitWeeks: ['2026-W10', '2026-W11'],
    };

    const { nextState } = mergeImportedState(currentState, importedRaw, fakeHydrate);

    assert.ok(hydrateArgs !== null);
    assert.equal(hydrateArgs.workouts.length, 2);
    assert.deepEqual(
      nextState.customExercises.map((e) => e.name),
      ['Pendlay Row', 'Cable Fly']
    );
    assert.deepEqual(nextState.completedSplitWeeks, ['2026-W09', '2026-W10', '2026-W11']);
    assert.equal(nextState.userProfile.currentXP, 1500);
    assert.equal(nextState.userProfile.currentLevel, 5);
    assert.equal(nextState.userProfile.xpToNextLevel, 2000);
    assert.equal(nextState.userProfile.streakWeeks, 3);
    assert.deepEqual(nextState.userProfile.favoriteExercises, [
      'Ex1',
      'Ex2',
      'Ex3',
      'Ex4',
      'Ex5',
      'Ex6',
    ]);
    assert.ok(nextState.workoutHistory[1].sessionId.startsWith('imp-2026-03-05-'));
  });
});

describe('Phase 1A — onboardingUtils', () => {
  it('exports ONBOARDING_SEEN_KEY = cb_onboarding_seen', () => {
    assert.equal(ONBOARDING_SEEN_KEY, 'cb_onboarding_seen');
  });

  it('verifies full truth table for shouldShowOnboarding', () => {
    const bools = [false, true];
    for (const authReady of bools) {
      for (const hasUser of bools) {
        for (const onboardingDismissed of bools) {
          for (const hasMeaningfulLocal of bools) {
            const expected =
              authReady && !hasUser && !onboardingDismissed && !hasMeaningfulLocal;
            const actual = shouldShowOnboarding({
              authReady,
              authUser: hasUser ? { uid: 'u1' } : null,
              onboardingDismissed,
              hasMeaningfulLocal,
            });
            assert.equal(
              actual,
              expected,
              `Mismatch for authReady=${authReady}, hasUser=${hasUser}, dismissed=${onboardingDismissed}, hasLocal=${hasMeaningfulLocal}`
            );
          }
        }
      }
    }
  });

  it('verifies full truth table for shouldShowSignInBanner', () => {
    const bools = [false, true];
    for (const isFirebaseConfigured of bools) {
      for (const authReady of bools) {
        for (const hasUser of bools) {
          const expected = isFirebaseConfigured && authReady && !hasUser;
          const actual = shouldShowSignInBanner({
            isFirebaseConfigured,
            authReady,
            authUser: hasUser ? { uid: 'u1' } : null,
          });
          assert.equal(
            actual,
            expected,
            `Mismatch for configured=${isFirebaseConfigured}, authReady=${authReady}, hasUser=${hasUser}`
          );
        }
      }
    }
  });

  it('reads and writes onboarding seen flag safely across mock, throwing, and null storage', () => {
    const store = new Map();
    const mockStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, v),
    };

    assert.equal(isOnboardingSeen(mockStorage), false);
    assert.equal(markOnboardingSeen(mockStorage), true);
    assert.equal(store.get(ONBOARDING_SEEN_KEY), '1');
    assert.equal(isOnboardingSeen(mockStorage), true);

    store.set(ONBOARDING_SEEN_KEY, 'true');
    assert.equal(isOnboardingSeen(mockStorage), true);

    // Safe in Node without window
    assert.equal(isOnboardingSeen(null), false);
    assert.equal(markOnboardingSeen(null), false);

    // Safe when storage throws
    const throwingStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    assert.equal(isOnboardingSeen(throwingStorage), false);
    assert.equal(markOnboardingSeen(throwingStorage), false);
  });
});

describe('Phase 1A — Static Auth, Icons & Import UI Guarantees', () => {
  it('enforces Google SSO only with offline guard in authService.js', () => {
    const authSrc = fs.readFileSync(
      path.join(ROOT, 'src', 'services', 'authService.js'),
      'utf8'
    );
    for (const forbidden of [
      'signInWithEmail',
      'createUserWithEmail',
      'EmailAuthProvider',
      'sendPasswordReset',
    ]) {
      assert.equal(
        authSrc.includes(forbidden),
        false,
        `authService.js must not contain ${forbidden}`
      );
    }
    assert.ok(authSrc.includes('signInWithPopup'));
    assert.ok(authSrc.includes('navigator.onLine === false'));
    assert.ok(authSrc.includes('auth/network-request-failed'));
    assert.ok(authSrc.includes('auth/cancelled-popup-request'));
  });

  it('uses zero lucide-react imports in Phase 1A UI components and removes window.confirm from DataExportImport onFile', () => {
    for (const rel of [
      'src/components/OnboardingModal.jsx',
      'src/components/SignInBanner.jsx',
      'src/components/DataExportImport.jsx',
    ]) {
      const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.equal(
        content.includes('lucide-react'),
        false,
        `${rel} must not import lucide-react`
      );
    }

    const importSrc = fs.readFileSync(
      path.join(ROOT, 'src', 'components', 'DataExportImport.jsx'),
      'utf8'
    );
    const onFileMatch = importSrc.match(/const onFile =[\s\S]*?const onConfirmImport/);
    assert.ok(onFileMatch, 'Expected onFile handler in DataExportImport.jsx');
    assert.equal(onFileMatch[0].includes('window.confirm'), false);
    assert.ok(importSrc.includes('Merge &amp; Override Matching Dates (Recommended)'));
    assert.ok(importSrc.includes('Replace All Data'));
    assert.ok(importSrc.includes('Cancel'));
  });
});
