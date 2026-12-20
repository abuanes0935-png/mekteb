import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Award,
  Bell,
  BookMarked,
  BookOpen,
  CalendarOff,
  ChartPie,
  ClipboardList,
  ClipboardCheck,
  Clock,
  Database,
  ExternalLink,
  FileText,
  Globe,
  Headphones,
  HeartHandshake,
  HelpCircle,
  LayoutDashboard,
  Library,
  ListChecks,
  LogOut,
  Menu,
  NotebookPen,
  Palette,
  Radio,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  UserCheck,
  UserCog,
  Users,
  UsersRound,
  Video,
  Wallet,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Link, Navigate, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom';
import { AdminSecurityModal } from '../components/AdminSecurityModal.tsx';
import { E2eeVaultModal } from '../components/E2eeVaultModal.tsx';
import { StaffMobileBottomNav } from '../components/MobileBottomNav.tsx';
import { PWAInstallButton, PushAlertsButton } from '../components/PWAControls.tsx';
import { StaffSupportCallDock } from '../components/StaffSupportCallDock.tsx';
import { LanguageSwitch, Modal, ROLE_ICONS, cn } from '../components/ui.tsx';
import { CENTER_LOGO_URL } from '../lib/centerAssets.ts';
import {
  AppDataProvider,
  apiFetch,
  getClientLocalClock,
  setStoredToken,
  useAppData,
  useToast,
} from '../lib/api.tsx';
import { E2eeProvider, useE2ee } from '../lib/e2eeContext.tsx';
import { useFirebase } from '../lib/firebaseProvider.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { StudyAudioProvider } from '../lib/studyAudio.tsx';
import { StudyProvider } from '../lib/studyProgress.tsx';
import { ROLE_TABS, isAdminOrOwnerRole, isValidRole, perms } from '../shared/roles.ts';
import type { NavTab, Role, StudentMeetingAssignment } from '../shared/types.ts';

const NAV_CONFIG: Record<NavTab, { segment: string; icon: LucideIcon; label: string }> = {
  dashboard: { segment: '', icon: LayoutDashboard, label: 'dashboard' },
  users: { segment: 'users', icon: UserCog, label: 'users' },
  submissions: { segment: 'submissions', icon: FileText, label: 'submissions' },
  attendance: { segment: 'attendance', icon: UserCheck, label: 'attendance' },
  activity: { segment: 'activity', icon: NotebookPen, label: 'activity' },
  payroll: { segment: 'payroll', icon: Wallet, label: 'payroll' },
  financeReconciliation: { segment: 'finance-reconciliation', icon: ClipboardCheck, label: 'financeReconciliation' },
  students: { segment: 'students', icon: Users, label: 'students' },
  groups: { segment: 'groups', icon: UsersRound, label: 'groups' },
  courses: { segment: 'courses', icon: BookMarked, label: 'courses' },
  exams: { segment: 'exams', icon: ListChecks, label: 'exams' },
  reports: { segment: 'reports', icon: ChartPie, label: 'reports' },
  leave: { segment: 'leave', icon: CalendarOff, label: 'leave' },
  followups: { segment: 'followups', icon: HeartHandshake, label: 'followups' },
  aiCheck: { segment: 'ai-check', icon: Sparkles, label: 'aiCheck' },
  myExams: { segment: 'my-exams', icon: ClipboardList, label: 'myExams' },
  notifications: { segment: 'notifications', icon: Bell, label: 'notifications' },
  meetings: { segment: 'meetings', icon: Video, label: 'meetings' },
  liveStream: { segment: 'live', icon: Radio, label: 'liveStream' },
  websiteCms: { segment: 'website', icon: Globe, label: 'websiteCms' },
  studyHome: { segment: 'study', icon: BookOpen, label: 'studyHome' },
  studyLibrary: { segment: 'study/library', icon: Library, label: 'studyLibrary' },
  studyBook: { segment: 'study/book', icon: FileText, label: 'studyBook' },
  studyAudio: { segment: 'study/audio', icon: Headphones, label: 'studyAudio' },
  studyQuiz: { segment: 'study/quiz', icon: HelpCircle, label: 'studyQuiz' },
  studyAdmin: { segment: 'study/manage', icon: Award, label: 'studyAdmin' },
  studyCertificate: { segment: 'study/certificate', icon: Award, label: 'viewCertificate' },
  quranStudy: { segment: 'quran', icon: BookOpen, label: 'quranStudy' },
  nooraniyaStudy: { segment: 'nooraniya', icon: Palette, label: 'nooraniyaStudy' },
  adhkarStudy: { segment: 'adhkar', icon: Sun, label: 'adhkarStudy' },
  workspaceHub: { segment: 'workspace', icon: Globe, label: 'workspaceHub' },
};

interface DueMeetingInfo extends StudentMeetingAssignment {
  ustaz_name: string;
  is_due_now: boolean;
}

function ShellInner({ role }: { role: Role }) {
  const { t, roleLabel, lang } = useI18n();
  const { data, loading, error, refresh } = useAppData();
  const { fingerprint, hasKeyMismatchWithBackup } = useE2ee();
  const { firebaseUser, syncing, connectGoogle, disconnectGoogle, ensureUserDocs } = useFirebase();
  const toast = useToast();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [e2eeModalOpen, setE2eeModalOpen] = useState(false);
  const [adminSecurityOpen, setAdminSecurityOpen] = useState(false);
  const [dueMeeting, setDueMeeting] = useState<DueMeetingInfo | null>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const RoleIcon = ROLE_ICONS?.[role] ?? ShieldCheck;

  useEffect(() => {
    if (role !== 'student' || !data) {
      setDueMeeting(null);
      return;
    }
    let cancelled = false;
    async function checkSchedule() {
      try {
        const { localTime, localDate } = getClientLocalClock();
        const res = await apiFetch<{
          assignment: DueMeetingInfo | null;
          linkJustDispatched: boolean;
        }>(
          `/api/meetings/my-schedule?localTime=${encodeURIComponent(localTime)}&localDate=${encodeURIComponent(localDate)}`,
          { role: 'student' }
        );
        if (cancelled) return;
        if (res.assignment?.is_due_now) {
          setDueMeeting(res.assignment);
        } else {
          setDueMeeting(null);
        }
        if (res.linkJustDispatched && res.assignment) {
          toast.success(t('linkAutoSentNote', { time: res.assignment.scheduled_time }));
          refresh();
        }
      } catch {
        // ignore transient poll error
      }
    }
    checkSchedule();
    const timer = window.setInterval(checkSchedule, 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [role, data, toast, t, refresh]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">
        {t('appName')}…
      </div>
    );
  }

  if (error || !data) {
    return <Navigate to={`/login/${role}`} replace />;
  }

  const unreadCount = (data.notifications ?? []).filter((n) => !n.is_read).length;
  const unreadMessages = data.counts?.messages ?? 0;
  const totalAlertBadge = unreadCount + unreadMessages;
  const reviewCount = data.counts?.review ?? 0;

  async function handleConnectCloud() {
    try {
      const user = await connectGoogle();
      await ensureUserDocs(user, role, data?.user.id);
      toast.success(t('cloudDbConnected'));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('popup-closed-by-user')) toast.error(msg);
    }
  }

  async function handleSignOut() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST', role });
    } catch {
      // ignore
    }
    try {
      if (firebaseUser) await disconnectGoogle();
    } catch {
      // ignore
    }
    setStoredToken(null);
    navigate(`/login/${role}`, { replace: true });
  }

  const dashboardPath = `/app/${role}`;
  const isOnDashboard =
    location.pathname === dashboardPath || location.pathname === `${dashboardPath}/`;

  function handleBack() {
    if (window.history.length > 1 && !isOnDashboard) {
      navigate(-1);
    } else if (!isOnDashboard) {
      navigate(dashboardPath);
    } else {
      navigate(-1);
    }
  }

  const navContent = (
    <nav className="space-y-1">
      {(ROLE_TABS?.[role] ?? []).map((tab) => {
        const cfg = NAV_CONFIG?.[tab];
        if (!cfg) return null;
        const targetPath = cfg.segment ? `/app/${role}/${cfg.segment}` : `/app/${role}`;
        const active =
          tab === 'dashboard' || tab === 'studyHome'
            ? location.pathname === targetPath || location.pathname === `${targetPath}/`
            : location.pathname.startsWith(targetPath);
        const Icon = cfg.icon;
        return (
          <Link
            key={tab}
            to={targetPath}
            onClick={() => setDrawerOpen(false)}
            className={cn(
              'flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors sm:min-h-0',
              active
                ? 'bg-sidebar-primary font-semibold text-sidebar-primary-foreground'
                : 'text-sidebar-foreground/85 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground'
            )}
          >
            <Icon className="size-4 shrink-0" />
            <span className="flex-1 truncate">{t(['finance', 'admin', 'owner'].includes(role ?? '') && tab === 'payroll' ? 'financePayroll' : cfg.label)}</span>
            {tab === 'notifications' && totalAlertBadge > 0 && (
              <span className="rounded bg-gold px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums text-gold-foreground">
                {totalAlertBadge}
              </span>
            )}
            {tab === 'submissions' && reviewCount > 0 && (
              <span className="rounded bg-gold px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums text-gold-foreground">
                {reviewCount}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );

  const sidebarBody = (
    <div className="flex h-full flex-col gap-6 bg-sidebar bg-pattern p-4 text-sidebar-foreground">
      <div className="flex items-center gap-3 px-1 pt-1">
        <img
          src={CENTER_LOGO_URL}
          alt={t('appName')}
          referrerPolicy="no-referrer"
          className="size-16 shrink-0 rounded-2xl bg-white p-0 object-cover shadow-soft ring-2 ring-gold"
        />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 font-display text-base font-semibold leading-tight truncate">
            <RoleIcon className="size-3.5 shrink-0 text-gold" />
            <span className="truncate">{roleLabel(role)}</span>
          </p>
          <p className="truncate text-xs opacity-70">{t('appName')}</p>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">{navContent}</div>

      <div className="space-y-1.5 border-t border-sidebar-border pt-3">
        <p className="truncate px-1 pb-1 text-xs opacity-80">
          {data.user?.full_name || (data.user?.is_exclusive_admin ? roleLabel(role) : data.user?.email) || ''}
        </p>
        <button
          type="button"
          onClick={() => {
            setDrawerOpen(false);
            setSettingsOpen(true);
          }}
          className="flex min-h-[42px] w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent"
        >
          <Settings className="size-4 text-gold" />
          <span className="truncate">{lang === 'ar' ? 'الإعدادات' : lang === 'en' ? 'Settings' : 'ቅንብሮች'}</span>
        </button>
        <button
          type="button"
          onClick={handleSignOut}
          className="flex min-h-[42px] w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent"
        >
          <LogOut className="size-4" />
          {t('signOut')}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen md:grid md:grid-cols-[256px_1fr]">
      <aside className="sticky top-0 hidden h-screen md:block">{sidebarBody}</aside>

      <div className="sticky top-0 z-30 flex h-[60px] items-center justify-between gap-2 border-b border-sidebar-border bg-sidebar px-3.5 text-sidebar-foreground md:hidden">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={handleBack}
            aria-label={t('back')}
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl text-sidebar-foreground transition-colors hover:bg-sidebar-accent"
          >
            <ArrowLeft className="size-5 rtl:rotate-180" />
          </button>
          <img
            src={CENTER_LOGO_URL}
            alt={t('appName')}
            referrerPolicy="no-referrer"
            className="size-9 shrink-0 rounded-xl bg-white p-0 object-cover ring-1 ring-gold"
          />
          <div className="min-w-0">
            <span className="flex items-center gap-1.5 truncate font-display text-sm font-semibold">
              <RoleIcon className="size-3.5 shrink-0 text-gold" />
              <span className="truncate">{roleLabel(role)}</span>
            </span>
            <p className="truncate text-[11px] opacity-75">
              {data.user?.full_name || t('appName')}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <LanguageSwitch tone="dark" />
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Menu"
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl hover:bg-sidebar-accent"
          >
            <Menu className="size-5" />
          </button>
        </div>
      </div>

      <StaffMobileBottomNav
        role={role}
        onOpenProfile={() => setDrawerOpen(true)}
        alertCount={totalAlertBadge}
      />

      {drawerOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div
            className="absolute inset-0 bg-foreground/40"
            onClick={() => setDrawerOpen(false)}
          />
          <div className="absolute inset-y-0 left-0 w-72 max-w-[85vw]">
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close"
              className="absolute right-2.5 top-2.5 z-10 inline-flex size-11 items-center justify-center rounded-xl text-sidebar-foreground hover:bg-sidebar-accent"
            >
              <X className="size-5" />
            </button>
            {sidebarBody}
          </div>
        </div>
      )}

      <main className="min-w-0 px-3.5 pb-10 pt-4 sm:px-6 md:px-8 md:py-8">
        <div className="mx-auto max-w-6xl">
          <div className="mb-3 hidden md:flex items-center justify-between">
            <button
              type="button"
              onClick={handleBack}
              aria-label={t('back')}
              className="inline-flex size-10 items-center justify-center rounded-xl border border-border bg-card text-foreground shadow-xs transition-colors hover:bg-muted"
            >
              <ArrowLeft className="size-5 rtl:rotate-180" />
            </button>
            <LanguageSwitch tone="light" />
          </div>
          {data.liveStream?.is_live &&
            !location.pathname.endsWith('/live') &&
            (perms.manageLiveStream(role) ||
              (location.pathname !== `/app/${role}` && location.pathname !== `/app/${role}/`)) &&
            (Boolean(data.liveHostActive) ||
              Boolean(data.liveStream.embed_url) ||
              perms.manageLiveStream(role)) && (
              <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/35 bg-rose-500/5 px-5 py-3.5 shadow-soft">
                <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-white ${
                      data.liveHostActive || data.liveStream.embed_url ? 'bg-rose-600' : 'bg-amber-600'
                    }`}
                  >
                    <Radio
                      className={`size-3 ${data.liveHostActive || data.liveStream.embed_url ? 'animate-pulse' : ''}`}
                    />
                    {data.liveHostActive || data.liveStream.embed_url
                      ? t('liveNowBadge')
                      : t('waitingForHostCamera')}
                  </span>
                  <span className="truncate text-sm font-semibold text-foreground">
                    {lang === 'en' ? data.liveStream.title_en : data.liveStream.title_am}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    to={`/app/${role}/live`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                  >
                    <Radio className="size-3.5" />
                    {!data.liveHostActive && !data.liveStream.embed_url && perms.manageLiveStream(role)
                      ? t('openLiveStudioToBroadcast')
                      : t('watchOnPlatform')}
                  </Link>
                  {perms.manageLiveStream(role) && data.liveStream.url && (
                    <a
                      href={data.liveStream.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-card px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted"
                    >
                      <ExternalLink className="size-3.5" />
                      StreamYard
                    </a>
                  )}
                </div>
              </div>
            )}
          {role === 'student' && dueMeeting && (
            <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-primary/40 bg-primary/10 px-5 py-4 shadow-soft">
              <div className="space-y-1">
                <p className="flex items-center gap-2 text-sm font-semibold text-primary">
                  <Video className="size-4" />
                  {t('liveMeetingReady')}
                </p>
                <p className="text-sm text-foreground">
                  <span className="font-semibold">{dueMeeting.ustaz_name}</span>
                  {' · '}
                  <span className="inline-flex items-center gap-1 font-mono text-xs">
                    <Clock className="size-3" />
                    {dueMeeting.scheduled_time} – {dueMeeting.end_time}
                  </span>
                </p>
              </div>
              <a
                href={dueMeeting.meeting_link}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-soft transition-opacity hover:opacity-95"
              >
                <ExternalLink className="size-4" />
                {t('joinMeetingNow')}
              </a>
            </div>
          )}
          <Outlet />
          <Modal
            open={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            title={lang === 'ar' ? 'الإعدادات' : lang === 'en' ? 'Settings' : 'ቅንብሮች'}
            maxWidth="max-w-sm"
          >
            <div className="space-y-3">
              {firebaseUser ? (
                <div className="flex items-center gap-2.5 rounded-xl border border-border bg-muted/50 px-3.5 py-2.5 text-sm text-foreground">
                  <Database className="size-4 shrink-0 text-primary" />
                  <span className="truncate">{syncing ? t('cloudDbSyncing') : t('cloudDbConnected')}</span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleConnectCloud()}
                  className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm font-medium text-foreground transition-colors hover:bg-muted"
                >
                  <Database className="size-4 shrink-0 text-primary" />
                  <span className="truncate">{t('connectCloudDb')}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setSettingsOpen(false);
                  setE2eeModalOpen(true);
                }}
                className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm font-medium text-foreground transition-colors hover:bg-muted"
              >
                <span className="flex items-center gap-2.5 truncate">
                  <ShieldCheck className="size-4 shrink-0 text-primary" />
                  <span className="truncate">{t('e2eeSecurity')}</span>
                </span>
                <span className="shrink-0 font-mono text-xs text-muted-foreground">
                  {hasKeyMismatchWithBackup ? '!' : fingerprint.slice(0, 9)}
                </span>
              </button>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <PushAlertsButton tone="light" compact role={role} />
                <PWAInstallButton tone="light" compact />
              </div>
            </div>
          </Modal>
          <E2eeVaultModal
            open={e2eeModalOpen}
            onClose={() => setE2eeModalOpen(false)}
            onOpenAdminSecurity={
              isAdminOrOwnerRole(role) && data.user?.id
                ? () => setAdminSecurityOpen(true)
                : undefined
            }
            passwordResetHref={!isAdminOrOwnerRole(role) ? `/reset-password?role=${role}` : undefined}
          />
          {isAdminOrOwnerRole(role) && data.user?.id && (
            <AdminSecurityModal
              open={adminSecurityOpen}
              onClose={() => setAdminSecurityOpen(false)}
              role={role}
              userId={data.user.id}
              publicAppUrl={data.publicAppUrl}
            />
          )}
        </div>
      </main>
      <StaffSupportCallDock role={role} />
    </div>
  );
}

export function AppShell() {
  const { role } = useParams<{ role: string }>();
  if (!isValidRole(role)) {
    return <Navigate to="/" replace />;
  }
  return (
    <AppDataProvider role={role}>
      <E2eeProvider role={role}>
        <StudyProvider>
          <StudyAudioProvider>
            <ShellInner role={role} />
          </StudyAudioProvider>
        </StudyProvider>
      </E2eeProvider>
    </AppDataProvider>
  );
}
