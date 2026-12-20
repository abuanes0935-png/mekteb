import React, { Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router-dom';
import { AdhkarReminderScheduler } from './components/AdhkarReminderScheduler.tsx';
import { CenterVoiceAssistantBot } from './components/CenterVoiceAssistantBot.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { MobileBottomNav } from './components/MobileBottomNav.tsx';
import { OfflineIndicator } from './components/PWAControls.tsx';
import { QuranStudyScheduler } from './components/QuranStudyScheduler.tsx';
import { Card, EmptyState } from './components/ui.tsx';
import { ToastProvider } from './lib/api.tsx';
import { FirebaseProvider } from './lib/firebaseProvider.tsx';
import { I18nProvider, useI18n } from './lib/i18n.tsx';
import { AppShell } from './pages/AppShell.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
const LearningContentMaintenancePage = React.lazy(() => import('./pages/LearningContentMaintenancePage.tsx').then((m) => ({ default: m.LearningContentMaintenancePage })));
import { hasTab, isValidRole } from './shared/roles.ts';
import type { NavTab } from './shared/types.ts';

const ActivityPage = React.lazy(() => import('./pages/ActivityPage.tsx').then((m) => ({ default: m.ActivityPage })));
const AiCheckPage = React.lazy(() => import('./pages/AiCheckPage.tsx').then((m) => ({ default: m.AiCheckPage })));
const AttendancePage = React.lazy(() => import('./pages/AttendancePage.tsx').then((m) => ({ default: m.AttendancePage })));
const CoursesPage = React.lazy(() => import('./pages/CoursesPage.tsx').then((m) => ({ default: m.CoursesPage })));
const DashboardPage = React.lazy(() => import('./pages/DashboardPage.tsx').then((m) => ({ default: m.DashboardPage })));
const DirectClassJoinPage = React.lazy(() => import('./pages/DirectClassJoinPage.tsx').then((m) => ({ default: m.DirectClassJoinPage })));
const EmbedFeedPage = React.lazy(() => import('./pages/EmbedPages.tsx').then((m) => ({ default: m.EmbedFeedPage })));
const EmbedLivePage = React.lazy(() => import('./pages/EmbedPages.tsx').then((m) => ({ default: m.EmbedLivePage })));
const EmbedRegisterPage = React.lazy(() => import('./pages/EmbedPages.tsx').then((m) => ({ default: m.EmbedRegisterPage })));
const ExamsPage = React.lazy(() => import('./pages/ExamsPage.tsx').then((m) => ({ default: m.ExamsPage })));
const FinanceReconciliationPage = React.lazy(() => import('./pages/FinanceReconciliationPage.tsx').then((m) => ({ default: m.FinanceReconciliationPage })));
const FollowupsPage = React.lazy(() => import('./pages/FollowupsPage.tsx').then((m) => ({ default: m.FollowupsPage })));
const GroupsPage = React.lazy(() => import('./pages/GroupsPage.tsx').then((m) => ({ default: m.GroupsPage })));
const LeavePage = React.lazy(() => import('./pages/LeavePage.tsx').then((m) => ({ default: m.LeavePage })));
const LiveStreamPage = React.lazy(() => import('./pages/LiveStreamPage.tsx').then((m) => ({ default: m.LiveStreamPage })));
const MeetingsPage = React.lazy(() => import('./pages/MeetingsPage.tsx').then((m) => ({ default: m.MeetingsPage })));
const MyExamsPage = React.lazy(() => import('./pages/MyExamsPage.tsx').then((m) => ({ default: m.MyExamsPage })));
const NotificationsPage = React.lazy(() => import('./pages/NotificationsPage.tsx').then((m) => ({ default: m.NotificationsPage })));
const PayrollPage = React.lazy(() => import('./pages/PayrollPage.tsx').then((m) => ({ default: m.PayrollPage })));
const PublicLiveWatchPage = React.lazy(() => import('./pages/PublicLiveWatchPage.tsx').then((m) => ({ default: m.PublicLiveWatchPage })));
const PublicQuranPage = React.lazy(() => import('./pages/PublicQuranPage.tsx').then((m) => ({ default: m.PublicQuranPage })));
const ReportsPage = React.lazy(() => import('./pages/ReportsPage.tsx').then((m) => ({ default: m.ReportsPage })));
const ResetPasswordPage = React.lazy(() => import('./pages/ResetPasswordPage.tsx').then((m) => ({ default: m.ResetPasswordPage })));
const SetupPage = React.lazy(() => import('./pages/SetupPage.tsx').then((m) => ({ default: m.SetupPage })));
const StaffLoginHubPage = React.lazy(() => import('./pages/StaffLoginHubPage.tsx').then((m) => ({ default: m.StaffLoginHubPage })));
const StudentsPage = React.lazy(() => import('./pages/StudentsPage.tsx').then((m) => ({ default: m.StudentsPage })));
const StudyManagePage = React.lazy(() => import('./pages/StudyManagePage.tsx').then((m) => ({ default: m.StudyManagePage })));
const StudyCertificatePage = React.lazy(() => import('./pages/StudyCertificatePage.tsx').then((m) => ({ default: m.StudyCertificatePage })));
const SubmissionsPage = React.lazy(() => import('./pages/SubmissionsPage.tsx').then((m) => ({ default: m.SubmissionsPage })));
const UsersPage = React.lazy(() => import('./pages/UsersPage.tsx').then((m) => ({ default: m.UsersPage })));
const WebsiteCmsPage = React.lazy(() => import('./pages/WebsiteCmsPage.tsx').then((m) => ({ default: m.WebsiteCmsPage })));
const WorkspaceHubPage = React.lazy(() => import('./pages/WorkspaceHubPage.tsx').then((m) => ({ default: m.WorkspaceHubPage })));

function RouteFallback() {
  return (
    <div className="flex min-h-[40vh] items-center justify-center p-6">
      <div className="size-7 animate-spin rounded-full border-2 border-primary border-t-transparent" />
    </div>
  );
}

function Guard({ tab, children }: { tab: NavTab; children: React.ReactNode }) {
  const { role } = useParams<{ role: string }>();
  const { t } = useI18n();
  if (!isValidRole(role) || !hasTab(role, tab)) {
    return (
      <Card>
        <EmptyState message={t('noAccess')} />
      </Card>
    );
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <ErrorBoundary>
      <I18nProvider>
        <ToastProvider>
          <OfflineIndicator />
          <FirebaseProvider>
            <BrowserRouter>
              <QuranStudyScheduler />
              <AdhkarReminderScheduler />
              <Suspense fallback={<RouteFallback />}>
                <Routes>
                  <Route path="/" element={<HomePage />} />
                  <Route path="/live" element={<PublicLiveWatchPage />} />
                  <Route path="/classroom" element={<DirectClassJoinPage />} />
                  <Route path="/class/:roomId" element={<DirectClassJoinPage />} />
                  <Route path="/join/:roomId" element={<DirectClassJoinPage />} />
                  <Route path="/quran" element={<PublicQuranPage />} />
                  <Route path="/nooraniya" element={<LearningContentMaintenancePage />} />
                  <Route path="/adhkar" element={<LearningContentMaintenancePage />} />
                  <Route path="/kitab" element={<LearningContentMaintenancePage />} />
                  <Route path="/embed/live" element={<EmbedLivePage />} />
                  <Route path="/embed/register" element={<EmbedRegisterPage />} />
                  <Route path="/embed/feed" element={<EmbedFeedPage />} />
                  <Route path="/login" element={<StaffLoginHubPage />} />
                  <Route path="/staff" element={<StaffLoginHubPage />} />
                  <Route path="/staff/login" element={<StaffLoginHubPage />} />
                  <Route path="/admin" element={<Navigate to="/login/admin" replace />} />
                  <Route path="/admin/login" element={<Navigate to="/login/admin" replace />} />
                  <Route path="/owner" element={<Navigate to="/login/owner" replace />} />
                  <Route path="/supervisor" element={<Navigate to="/login/supervisor" replace />} />
                  <Route path="/ustaz" element={<Navigate to="/login/ustaz" replace />} />
                  <Route path="/finance" element={<Navigate to="/login/finance" replace />} />
                  <Route path="/login/:role" element={<LoginPage />} />
                  <Route path="/setup" element={<SetupPage />} />
                  <Route path="/reset-password" element={<ResetPasswordPage />} />
                  <Route path="/app/:role" element={<AppShell />}>
                    <Route index element={<DashboardPage />} />
                    <Route
                      path="live"
                      element={
                        <Guard tab="liveStream">
                          <LiveStreamPage />
                        </Guard>
                      }
                    />
                    <Route
                      path="website"
                      element={
                        <Guard tab="websiteCms">
                          <WebsiteCmsPage />
                        </Guard>
                      }
                    />
                    <Route
                      path="users"
                      element={
                        <Guard tab="users">
                          <UsersPage />
                        </Guard>
                      }
                    />
                    <Route
                      path="submissions"
                      element={
                        <Guard tab="submissions">
                          <SubmissionsPage />
                        </Guard>
                      }
                    />
                    <Route
                      path="submissions/:id"
                      element={
                        <Guard tab="submissions">
                          <SubmissionsPage />
                        </Guard>
                      }
                    />
                    <Route
                      path="attendance"
                      element={
                        <Guard tab="attendance">
                          <AttendancePage />
                        </Guard>
                      }
                    />
                    <Route
                      path="activity"
                      element={
                        <Guard tab="activity">
                          <ActivityPage />
                        </Guard>
                      }
                    />
                    <Route
                      path="payroll"
                      element={
                        <Guard tab="payroll">
                          <PayrollPage />
                        </Guard>
                      }
                    />
                    <Route
                      path="finance-reconciliation"
                      element={
                        <Guard tab="financeReconciliation">
                          <FinanceReconciliationPage />
                        </Guard>
                      }
                    />
                    <Route
                      path="students"
                      element={
                        <Guard tab="students">
                          <StudentsPage />
                        </Guard>
                      }
                    />
                    <Route
                      path="groups"
                      element={
                        <Guard tab="groups">
                          <GroupsPage />
                        </Guard>
                      }
                    />
                    <Route
                      path="courses"
                      element={
                        <Guard tab="courses">
                          <CoursesPage />
                        </Guard>
                      }
                    />
                    <Route
                      path="exams"
                      element={
                        <Guard tab="exams">
                          <ExamsPage />
                        </Guard>
                      }
                    />
                    <Route
                      path="my-exams"
                      element={
                        <Guard tab="myExams">
                          <MyExamsPage />
                        </Guard>
                      }
                    />
                    <Route
                      path="reports"
                      element={
                        <Guard tab="reports">
                          <ReportsPage />
                        </Guard>
                      }
                    />
                    <Route
                      path="leave"
                      element={
                        <Guard tab="leave">
                          <LeavePage />
                        </Guard>
                      }
                    />
                    <Route
                      path="followups"
                      element={
                        <Guard tab="followups">
                          <FollowupsPage />
                        </Guard>
                      }
                    />
                    <Route
                      path="ai-check"
                      element={
                        <Guard tab="aiCheck">
                          <AiCheckPage />
                        </Guard>
                      }
                    />
                    <Route
                      path="notifications"
                      element={
                        <Guard tab="notifications">
                          <NotificationsPage />
                        </Guard>
                      }
                    />
                    <Route
                      path="meetings"
                      element={
                        <Guard tab="meetings">
                          <MeetingsPage />
                        </Guard>
                      }
                    />
                    <Route
                      path="workspace"
                      element={
                        <Guard tab="workspaceHub">
                          <WorkspaceHubPage />
                        </Guard>
                      }
                    />
                    <Route
                      path="study"
                      element={
                        <Guard tab="studyHome">
                          <LearningContentMaintenancePage />
                        </Guard>
                      }
                    />
                    <Route
                      path="study/library"
                      element={
                        <Guard tab="studyLibrary">
                          <LearningContentMaintenancePage />
                        </Guard>
                      }
                    />
                    <Route
                      path="study/book"
                      element={
                        <Guard tab="studyBook">
                          <LearningContentMaintenancePage />
                        </Guard>
                      }
                    />
                    <Route
                      path="study/audio"
                      element={
                        <Guard tab="studyAudio">
                          <LearningContentMaintenancePage />
                        </Guard>
                      }
                    />
                    <Route
                      path="study/quiz"
                      element={
                        <Guard tab="studyQuiz">
                          <LearningContentMaintenancePage />
                        </Guard>
                      }
                    />
                    <Route
                      path="study/manage"
                      element={
                        <Guard tab="studyAdmin">
                          <StudyManagePage />
                        </Guard>
                      }
                    />
                    <Route
                      path="study/certificate/:attemptId"
                      element={
                        <Guard tab="studyCertificate">
                          <StudyCertificatePage />
                        </Guard>
                      }
                    />
                    <Route
                      path="quran"
                      element={
                        <Guard tab="quranStudy">
                          <PublicQuranPage embedded />
                        </Guard>
                      }
                    />
                    <Route
                      path="nooraniya"
                      element={
                        <Guard tab="nooraniyaStudy">
                          <LearningContentMaintenancePage />
                        </Guard>
                      }
                    />
                    <Route
                      path="adhkar"
                      element={
                        <Guard tab="adhkarStudy">
                          <LearningContentMaintenancePage />
                        </Guard>
                      }
                    />
                  </Route>
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </Suspense>
              <MobileBottomNav />
              <CenterVoiceAssistantBot />
            </BrowserRouter>
          </FirebaseProvider>
        </ToastProvider>
      </I18nProvider>
    </ErrorBoundary>
  );
}
