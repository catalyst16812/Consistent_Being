import React, { Suspense, lazy } from 'react';
import { Routes, Route, useLocation } from 'react-router-dom';
import AppHeader from './components/AppHeader.jsx';
import Navigation from './components/Navigation.jsx';
import DashboardView from './components/DashboardView.jsx';
import WorkoutListView from './components/WorkoutListView.jsx';
import ActiveWorkoutView from './components/ActiveWorkoutView.jsx';
import EditSessionView from './components/EditSessionView.jsx';
import SettingsView from './components/SettingsView.jsx';
import HistoryInsightsView from './components/HistoryInsightsView.jsx';
import CalendarView from './components/CalendarView.jsx';
import SocialView from './components/SocialView.jsx';
import GroupPanel from './components/GroupPanel.jsx';
import ChallengePanel from './components/ChallengePanel.jsx';
import ProfileView from './components/ProfileView.jsx';
import CompareFriendView from './components/CompareFriendView.jsx';
const LazyFriendsActivityFeed = lazy(() => import('./components/FriendsActivityFeed.jsx'));
import InstallPwaPrompt from './components/InstallPwaPrompt.jsx';
import MigrationModal from './components/MigrationModal.jsx';
import OnboardingModal from './components/OnboardingModal.jsx';
import SignInBanner from './components/SignInBanner.jsx';
import XpToast from './components/XpToast.jsx';
import WinterOverlay from './components/WinterOverlay.jsx';

export default function App() {
  const { pathname } = useLocation();

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col bg-slate-950">
      <AppHeader />
      <SignInBanner />
      <main className="flex-1 pb-24">
        <div key={pathname} className="cb-view-enter">
          <Routes>
          <Route path="/" element={<DashboardView />} />
          <Route path="/workouts" element={<WorkoutListView />} />
          <Route path="/workout/:splitKey" element={<ActiveWorkoutView />} />
          <Route path="/session/edit/:sessionId" element={<EditSessionView />} />
          <Route path="/calendar" element={<CalendarView />} />
          <Route path="/insights" element={<HistoryInsightsView />} />
          <Route path="/history" element={<HistoryInsightsView />} />
          <Route
            path="/social"
            element={
              <SocialView
                groupsSlot={({ authUser, userProfile, appState, groupInviteCode }) => (
                  <GroupPanel
                    authUser={authUser}
                    userProfile={userProfile}
                    appState={appState}
                    initialInviteCode={groupInviteCode}
                  />
                )}
                challengesSlot={({ authUser, userProfile, appState }) => (
                  <ChallengePanel
                    authUser={authUser}
                    userProfile={userProfile}
                    appState={appState}
                  />
                )}
              />
            }
          />
          <Route path="/profile" element={<ProfileView />} />
          <Route path="/profile/:uid" element={<ProfileView />} />
          <Route path="/compare/:uid" element={<CompareFriendView />} />
          <Route
            path="/activity"
            element={
              <Suspense
                fallback={
                  <div className="px-4 py-8 text-center text-xs text-slate-400">
                    Loading Friends Activity…
                  </div>
                }
              >
                <LazyFriendsActivityFeed fullView />
              </Suspense>
            }
          />
          <Route path="/settings" element={<SettingsView />} />
          <Route path="*" element={<DashboardView />} />
          </Routes>
        </div>
      </main>
      <InstallPwaPrompt />
      <MigrationModal />
      <OnboardingModal />
      <Navigation />
      <XpToast />
      <WinterOverlay />
    </div>
  );
}
