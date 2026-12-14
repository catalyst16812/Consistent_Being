# Consistent Being — Upcoming Features & Roadmap

> A prioritized, build-one-by-one roadmap for evolving **Consistent Being** from a personal offline-first strength tracker into a social, friendly-competition fitness app.

---

## Current State Snapshot

### Live & Wired
- **Core Workout Logger**: 5-Day Split (`Push`, `Pull`, `Legs`, `Upper`, `Lower`) + Custom Split Builder (`CustomSplitBuilderModal.jsx`), dynamic set editing, and auto-save to `localStorage` (`workout_tracker_state`).
- **Progressive Overload Ghosting**: Previous session weight/reps shown as placeholders (`ghost.js`), supporting weighted and bodyweight movements.
- **Rest Timer & Conditioning**: Integrated 60s / 90s / 3m rest timer with Web Audio tone & haptic feedback (`RestTimer.jsx`), plus Cardio Finisher (`CardioLogger.jsx`), Bodyweight (`BodyweightWidget.jsx`), and Calorie Buffer (`CalorieBufferToggle.jsx`).
- **Exercise Library & Swaps**: 75+ exercises (`src/data/exercises.js`) with form cues, bi-directional swaps (`ExerciseSwapModal.jsx`), custom exercises (`CustomExercisesModal.jsx`), and favorites (`FavoriteExercisesModal.jsx`).
- **Gamification & Analytics**: XP & 10-rank leveling (`xp.js`, `ranks.js`), Weekly Heatmap (`WeeklyHeatmap.jsx`), Recharts Strength Trajectory (`StrengthChart.jsx`), Calendar (`CalendarView.jsx`), and History Insights (`HistoryInsightsView.jsx`).
- **Auth, Cloud Sync & Security Rules**: Google Sign-In (`authService.js`), Firestore sync & merge (`cloudSync.js`, `syncMerge.js`), onboarding (`OnboardingModal.jsx`), local-to-cloud migration (`MigrationModal.jsx`), and privacy/membership-enforced `firestore.rules`.
- **Social Hub & Dashboard Activity Feed**: `@handle` / `CB-XXXX` friend search, friend requests, invite links (`SocialView.jsx`, `socialService.js`), and compact Dashboard Friends Activity Feed with quick-react kudos and offline cache (`FriendsActivityFeed.jsx`, `feedService.js`).
- **Profiles, Privacy & Split Cloning**: Public handles, friend codes, bio, primary goal, pinned Top 3 PRs, rank-unlocked avatar borders, `BadgeTrophyCase.jsx`, granular privacy toggles (`hideWorkouts`, `hidePRs`, `hideCardio`, `hideBodyweight`, `hideStreak`), and 1-tap friend split cloning (`ProfileView.jsx`, `splitUtils.js`).
- **Friend & Session Comparison**: Side-by-side stat, PR, and split-day session-level exercise-by-exercise comparison respecting privacy flags (`CompareFriendView.jsx`, `compareUtils.js`).
- **Groups, Hybrid Leaderboards & Accountability**: Private groups (`GRP-XXXXXX`), Consistency / XP / Streak / Sessions / Relative Strength (DOTS) / % Improvement leaderboards, group feed events, emoji kudos, lightweight comments, and rate-limited 3+ day inactivity nudges (`GroupPanel.jsx`, `groupService.js`, `leaderboardUtils.js`).
- **Challenges, Rematches & Squad Battles**: 1v1 and group challenges (`consistency_days`, `total_workouts`, `xp_sprint`, `exercise_pr`) with `CH-XXXXXX` invite codes, 1-tap Rematch, optional XP bounties, weekly recurrence streaks, and 2v2 / 3v3 Squad Battles (`ChallengePanel.jsx`, `challengeService.js`, `challengeUtils.js`).

---

## Phase 0: Complete & Wire Existing Social Foundation
*Goal: Connect the already-built social, profile, group, challenge, and comparison components so you and your friends can use them end-to-end.*

### 0.1 Wire Social, Profile & Compare Routes in `App.jsx`
- **Status**: Live
- **Priority**: `P0` | **Effort**: `S`
- **User Value**: Makes the bottom-nav `Social` tab, friend profiles, and friend comparison pages reachable in the app.
- **Technical Scope**:
  - Add routes in `src/App.jsx` for `/social`, `/profile`, `/profile/:uid`, and `/compare/:uid`.
  - Pass `GroupPanel` and `ChallengePanel` into `SocialView` (or wire them directly inside `SocialView.jsx`).
  - Ensure `AppHeader.jsx` / `SettingsView.jsx` link cleanly to `/profile`.
- **Definition of Done**:
  - Clicking the `Social` tab in `Navigation.jsx` opens `SocialView` with working Friends, Groups, and Challenges tabs.
  - Navigating to `/profile`, `/profile/:uid`, and `/compare/:uid` renders without errors.

### 0.2 Update `firestore.rules` for Social Collections
- **Status**: Live
- **Priority**: `P0` | **Effort**: `S`
- **User Value**: Allows signed-in friends to securely look up handles, exchange friend requests, join groups/challenges, and view shared stats while respecting privacy.
- **Technical Scope**:
  - Add Firestore rules in `firestore.rules` for `handles/{handle}`, `friendRequests/{requestId}`, `friends/{pairId}`, `groups/{groupId}` (and `events`), and `challenges/{challengeId}`.
  - Update read rules on `workouts`, `cardioLogs`, and `attendanceLogs` so accepted friends or group/challenge members can read permitted data when signed in.
- **Definition of Done**:
  - `firestore.rules` covers every collection used in `socialService.js`, `groupService.js`, and `challengeService.js`.
  - Unauthorized users cannot read or mutate other users' private settings or weight logs.

### 0.3 Verify Existing Test Suites & Build
- **Status**: Live
- **Priority**: `P0` | **Effort**: `S`
- **User Value**: Ensures core tracking and social utilities work reliably without regressions.
- **Technical Scope**:
  - Run `tests/phase1a.test.mjs` through `tests/phase4.test.mjs` and `npm run build`.
- **Definition of Done**:
  - All unit tests pass and `vite build` succeeds cleanly.

---

## Phase 1: Core Friend & Profile Enhancements
*Goal: Make checking in on friends and comparing workouts effortless and motivating.*

### 1.1 Dashboard Friends Activity Feed
- **Status**: Live
- **Priority**: `P1` | **Effort**: `M`
- **User Value**: See a compact "Friends' Recent Activity" card right on `DashboardView` (recent workouts, new PRs, rank-ups) without switching tabs.
- **Technical Scope**:
  - Create `FriendsActivityFeed.jsx` on `DashboardView.jsx`.
  - Fetch recent friend/group events via `socialService.js` / `groupService.js` with offline fallback.
- **Definition of Done**:
  - Dashboard shows up to 5 recent friend milestones with quick-react kudos and a link to `/social`.

### 1.2 Session-Level Workout Comparison
- **Status**: Live
- **Priority**: `P1` | **Effort**: `M`
- **User Value**: Compare a specific workout day side-by-side (e.g., "My Push Day vs. Friend's Push Day") exercise-by-exercise, total sets, and session volume.
- **Technical Scope**:
  - Extend `CompareFriendView.jsx` and `compareUtils.js` with a split-day/session picker.
  - Respect `hideWorkouts` and `hidePRs` privacy flags.
- **Definition of Done**:
  - Users can select any split day and inspect exercise-by-exercise weight, reps, and volume differences against a friend.

### 1.3 Clone / Import a Friend's Split or Routine
- **Status**: Live
- **Priority**: `P2` | **Effort**: `M`
- **User Value**: Like a friend's Push/Pull/Legs or custom split? Copy it into your own workout plan with one tap.
- **Technical Scope**:
  - Add "Copy Split" action on `ProfileView.jsx` / `CompareFriendView.jsx` that imports into `CustomSplitBuilderModal.jsx` / `AppStateContext.jsx`.
- **Definition of Done**:
  - Imported split appears in `WorkoutListView.jsx` and persists to `localStorage` and Firestore.

### 1.4 Richer Profile Cards
- **Status**: Live
- **Priority**: `P2` | **Effort**: `S`
- **User Value**: Express your training identity with a short bio, primary goal (e.g., "Lean Bulk", "100kg Bench"), pinned Top 3 PRs, and rank-unlocked avatar borders.
- **Technical Scope**:
  - Extend `userProfile` schema in `AppStateContext.jsx`, `cloudSync.js`, and `ProfileView.jsx`.
- **Definition of Done**:
  - Bio, goal, and pinned PRs sync to `publicProfiles/{uid}` and display on friend profile views.

---

## Phase 2: Healthy Competition (Groups, Challenges & Fair Scoring)
*Goal: Keep competition fun, inclusive, and fair across different bodyweights and experience levels.*

### 2.1 Fair Strength & Consistency Scoring (Hybrid Competition)
- **Status**: Live
- **Priority**: `P1` | **Effort**: `M`
- **User Value**: Consistency & effort metrics (streaks, weekly split completion, XP) remain the primary inclusive baseline, while optional bodyweight-normalized strength scores (DOTS / relative strength ratio) and % PR improvement leaderboards let beginners and advanced lifters compete fairly.
- **Technical Scope**:
  - Add `computeRelativeStrengthScore` / DOTS helper in `leaderboardUtils.js`.
  - Add "Relative Strength" and "% Improvement" tabs to `GroupPanel.jsx` leaderboards (respecting `hideBodyweight`).
- **Definition of Done**:
  - Groups can toggle between Consistency/XP leaderboards and Bodyweight-Normalized Strength leaderboards.

### 2.2 Challenge Wagers, Streaks & Rematches
- **Status**: Live
- **Priority**: `P1` | **Effort**: `M`
- **User Value**: Keep rivalries alive with 1-tap "Rematch" on completed 1v1 challenges, optional XP bounties, and recurring weekly group challenges.
- **Technical Scope**:
  - Extend `challengeService.js` and `ChallengePanel.jsx` with `rematchFromChallengeId`, `xpBounty`, and `recurrence: 'weekly' | 'none'`.
- **Definition of Done**:
  - Completed challenges offer a "Rematch" button that pre-fills participants and rules.

### 2.3 Squad / Team Battles
- **Status**: Live
- **Priority**: `P2` | **Effort**: `L`
- **User Value**: Split a friend group into 2v2 or 3v3 teams for weekly consistency or total volume wars.
- **Technical Scope**:
  - Add team assignment and aggregated team score calculation in `challengeUtils.js` and `ChallengePanel.jsx`.
- **Definition of Done**:
  - Group owners can create a Team Battle challenge and view combined team progress bars.

### 2.4 Group Accountability & Nudges
- **Status**: Live
- **Priority**: `P2` | **Effort**: `M`
- **User Value**: Add short comments/encouragement on group workout events and send a friendly "Nudge" when a buddy hasn't logged in 3+ days.
- **Technical Scope**:
  - Extend `groups/{groupId}/events` in `groupService.js` and `GroupPanel.jsx` with lightweight comments and nudge events.
- **Definition of Done**:
  - Group members can post comments on feed events and trigger a rate-limited nudge.

---

## Phase 3: Notifications, Sharing & Engagement
*Goal: Bring friends back at the right moment and make sharing progress effortless.*

### 3.1 In-App & PWA Push Notifications
- **Status**: Planned
- **Priority**: `P1` | **Effort**: `L`
- **User Value**: Get notified of incoming friend requests, challenge invites, friends beating your PR, and custom workout reminders.
- **Technical Scope**:
  - Add in-app notification center (bell icon in `AppHeader.jsx`) backed by Firestore `notifications/{uid}/items`.
  - Optional Web Push / FCM integration via service worker (`vite-plugin-pwa`).
- **Definition of Done**:
  - Unread badge appears in header; clicking opens actionable notifications (Accept/Decline/View).

### 3.2 Shareable Workout & PR Cards
- **Status**: Idea
- **Priority**: `P2` | **Effort**: `M`
- **User Value**: Generate a clean summary image or link for a finished workout, weekly heatmap, or new PR to share in WhatsApp/Discord.
- **Technical Scope**:
  - Canvas/SVG card renderer component triggered from `ActiveWorkoutView.jsx` or `HistoryInsightsView.jsx` using Web Share API / image download.
- **Definition of Done**:
  - One-tap "Share Summary" exports a crisp dark-mode card image or copies a shareable summary.

### 3.3 Weekly Recap ("Wrapped" Style Summary)
- **Status**: Idea
- **Priority**: `P3` | **Effort**: `M`
- **User Value**: End-of-week digest comparing your volume, consistency, XP, PRs, and group rank against last week.
- **Technical Scope**:
  - Modal or dedicated view summarizing Monday–Sunday stats with week-over-week deltas.
- **Definition of Done**:
  - Users can view their Weekly Recap every Sunday/Monday from `DashboardView.jsx`.

---

## Phase 4: Training Intelligence & App Polish
*Goal: Deepen the core training experience so the app stays best-in-class solo and with friends.*

### 4.1 Estimated 1RM (e1RM) & Muscle Volume Analytics
- **Status**: Planned
- **Priority**: `P2` | **Effort**: `M`
- **User Value**: Track estimated 1RM progression per lift and weekly working sets per muscle group (chest, back, quads, shoulders, etc.) to spot imbalances.
- **Technical Scope**:
  - Add Epley/Brzycki e1RM calculation and muscle-group aggregation in `HistoryInsightsView.jsx` / `StrengthChart.jsx`.
- **Definition of Done**:
  - Insights view displays e1RM trendlines and a weekly sets-per-muscle breakdown.

### 4.2 Advanced Logging Tools
- **Status**: Idea
- **Priority**: `P2` | **Effort**: `M`
- **User Value**: Log supersets/dropsets, track RPE/RIR per set, use a built-in barbell plate calculator, and auto-generate warm-up sets.
- **Technical Scope**:
  - Extend `ExerciseRow.jsx`, `SetInput.jsx`, and `ActiveWorkoutView.jsx` with optional RPE, superset grouping, and a plate calculator modal.
- **Definition of Done**:
  - Plate calculator and optional RPE toggle work seamlessly without cluttering the default logging flow.

### 4.3 Smart Deload & Recovery Suggestions
- **Status**: Idea
- **Priority**: `P3` | **Effort**: `M`
- **User Value**: Detect stalled lifts or 4–6 weeks of high volume and suggest a structured deload week without breaking your consistency streak.
- **Technical Scope**:
  - Analyze multi-week session trends and add a "Deload Week" mode in `xp.js` / `DashboardView.jsx` that preserves streaks at reduced volume.
- **Definition of Done**:
  - Users can activate a Deload Week that maintains their streak while targeting lighter recovery sessions.

### 4.4 Integrations & Data Portability
- **Status**: Idea
- **Priority**: `P3` | **Effort**: `L`
- **User Value**: Export workouts to CSV for spreadsheets, explore Apple Health / Google Health Connect sync, and improve offline-to-online sync conflict UI.
- **Technical Scope**:
  - Add CSV exporter to `DataExportImport.jsx` alongside JSON backup.
- **Definition of Done**:
  - One-tap CSV download of full workout history with date, split, exercise, weight, reps, and volume.
