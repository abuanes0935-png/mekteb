import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowLeft, Eye, EyeOff, KeyRound, Loader2, ShieldCheck } from 'lucide-react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Button, Field, Input, LanguageSwitch, ROLE_ICONS, Select } from '../components/ui.tsx';
import { ApiError, apiFetch, getClientLocalClock, setStoredToken, useToast } from '../lib/api.tsx';
import { CENTER_LOGO_URL } from '../lib/centerAssets.ts';
import {
  EFFECTIVE_FIREBASE_PROJECT_ID,
  consumeGoogleRedirectPending,
  isEmbeddedInAppBrowser,
  peekGoogleRedirectPending,
} from '../lib/firebase.ts';
import { useFirebase } from '../lib/firebaseProvider.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { usePageSeo } from '../lib/seo.ts';
import { ROLES, isAdminOrOwnerRole, isValidRole } from '../shared/roles.ts';
import type { PublicUser, Role, StudentMeetingAssignment } from '../shared/types.ts';

export function LoginPage() {
  const { role } = useParams<{ role: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t, roleLabel } = useI18n();
  usePageSeo({
    title: `${isValidRole(role) ? roleLabel(role) : t('navPortalSignIn')} | ${t('appName')}`,
    description: t('loginSub'),
    robots: 'noindex, nofollow',
  });
  const toast = useToast();
  const {
    firebaseUser,
    googleRedirectError,
    clearGoogleRedirectError,
    connectGoogle,
    ensureUserDocs,
    syncMeetingAssignmentToCloud,
  } = useFirebase();

  const linkToken = (searchParams.get('token') ?? '').trim() || null;
  const [email, setEmail] = useState('');
  const [showManualAdminEmail, setShowManualAdminEmail] = useState(false);
  const [password, setPassword] = useState('');
  const [studentLoginMethod, setStudentLoginMethod] = useState<'email' | 'pin'>('email');
  const [studentId, setStudentId] = useState('');
  const [studentPin, setStudentPin] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showTransferLogin, setShowTransferLogin] = useState(false);
  const [transferCode, setTransferCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [linkBusy, setLinkBusy] = useState(Boolean(isValidRole(role) && linkToken));
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkRetryable, setLinkRetryable] = useState(false);
  const [linkRetryNonce, setLinkRetryNonce] = useState(0);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [unauthorizedDomain, setUnauthorizedDomain] = useState<string | null>(null);
  const [suggestedRoles, setSuggestedRoles] = useState<Role[]>([]);
  const [demoAccounts, setDemoAccounts] = useState<Partial<Record<Role, { email: string; full_name: string }>>>({});
  const attemptedLinkRef = useRef<string | null>(null);
  const redirectCompletedRef = useRef(false);
  const inAppBrowser = typeof window !== 'undefined' && isEmbeddedInAppBrowser();
  const uiActionsRef = useRef({ navigate, setSearchParams, t, toast });
  uiActionsRef.current = { navigate, setSearchParams, t, toast };

  const completeFirebasePortalLogin = useCallback(
    async (fbUser: NonNullable<typeof firebaseUser>, targetRole: Role) => {
      const exchangeOnce = async (forceRefresh: boolean) => {
        const idToken = await fbUser.getIdToken(forceRefresh);
        const { localTime, localDate } = getClientLocalClock();
        return apiFetch<{
          token: string;
          user: PublicUser;
          assignedMeeting?: StudentMeetingAssignment | null;
        }>('/api/auth/firebase', {
          method: 'POST',
          body: JSON.stringify({
            idToken,
            role: targetRole,
            localTime,
            localDate,
            clientProjectId: EFFECTIVE_FIREBASE_PROJECT_ID,
          }),
        });
      };

      let res: {
        token: string;
        user: PublicUser;
        assignedMeeting?: StudentMeetingAssignment | null;
      };
      try {
        res = await exchangeOnce(true);
      } catch (err) {
        const shouldRetry =
          err instanceof ApiError &&
          err.message === 'Invalid or expired Google token' &&
          (err.detailCode === 'TOKEN_EXPIRED' || err.detailCode === 'TOKEN_IAT_FUTURE');
        if (!shouldRetry) throw err;
        await fbUser.reload().catch(() => {});
        await new Promise((r) => window.setTimeout(r, 250));
        res = await exchangeOnce(true);
      }

      setStoredToken(res.token);
      void ensureUserDocs(fbUser, targetRole, res.user.id).catch(() => {});

      if (targetRole === 'student' && res.assignedMeeting) {
        syncMeetingAssignmentToCloud(res.assignedMeeting, res.assignedMeeting.slot_label).catch(
          () => {}
        );
        toast.success(
          t('autoAssignedNotice', {
            ustaz: res.assignedMeeting.slot_label,
            time: `${res.assignedMeeting.scheduled_time}–${res.assignedMeeting.end_time}`,
          })
        );
      }
      navigate(`/app/${targetRole}`, { replace: true });
    },
    [ensureUserDocs, navigate, syncMeetingAssignmentToCloud, t, toast]
  );

  useEffect(() => {
    apiFetch<{ accounts?: Partial<Record<Role, { email: string; full_name: string }>> }>('/api/auth/demo-accounts')
      .then((res) => {
        if (res && res.accounts && typeof res.accounts === 'object' && !Array.isArray(res.accounts)) {
          setDemoAccounts(res.accounts);
        } else {
          setDemoAccounts({});
        }
      })
      .catch(() => {
        setDemoAccounts({});
      });
  }, []);

  useEffect(() => {
    setLoginError(null);
    setUnauthorizedDomain(null);
    setSuggestedRoles([]);
    setShowManualAdminEmail(false);
    setShowTransferLogin(false);
    setTransferCode('');
    setStudentLoginMethod('email');
    setStudentId('');
    setStudentPin('');
  }, [role]);

  useEffect(() => {
    if (!googleRedirectError || !isValidRole(role) || !isAdminOrOwnerRole(role)) return;
    consumeGoogleRedirectPending();
    clearGoogleRedirectError();
    if (googleRedirectError.includes('auth/unauthorized-domain')) {
      const host = typeof window !== 'undefined' ? window.location.hostname : '';
      setUnauthorizedDomain(host || null);
      setLoginError(t('googleDomainError', { domain: host || 'this domain' }));
    } else if (googleRedirectError.includes('auth/popup-blocked')) {
      setLoginError(t('googlePopupBlocked'));
    } else if (!googleRedirectError.includes('popup-closed-by-user')) {
      setLoginError(googleRedirectError);
    }
  }, [googleRedirectError, role, clearGoogleRedirectError, t]);

  // Complete Google Sign-in automatically when returning from signInWithRedirect fallback (Admin/Owner only)
  useEffect(() => {
    if (!isValidRole(role) || !isAdminOrOwnerRole(role) || !firebaseUser || redirectCompletedRef.current) return;
    const pendingRole = peekGoogleRedirectPending();
    if (!pendingRole || pendingRole !== role) return;
    redirectCompletedRef.current = true;
    consumeGoogleRedirectPending();
    setBusy(true);
    completeFirebasePortalLogin(firebaseUser, role)
      .catch((err) => {
        const code = err instanceof Error ? err.message : String(err);
        const { t: curT } = uiActionsRef.current;
        if (code === 'Invalid or expired Google token') {
          setLoginError(curT('googleTokenExpiredError'));
        } else if (code === 'GOOGLE_PROJECT_MISMATCH') {
          setLoginError(curT('googleProjectMismatchError'));
        } else if (code === 'GOOGLE_EMAIL_UNVERIFIED') {
          setLoginError(curT('googleEmailUnverifiedError'));
        } else if (code === 'ADMIN_EMAIL_RESTRICTED') {
          setLoginError(curT('adminEmailRestrictedError'));
        } else if (code === 'GOOGLE_ADMIN_ONLY') {
          setLoginError(curT('googleAdminOnlyError'));
        } else {
          setLoginError(code);
        }
      })
      .finally(() => setBusy(false));
  }, [role, firebaseUser, completeFirebasePortalLogin]);

  useEffect(() => {
    if (!isValidRole(role) || !linkToken) {
      setLinkBusy(false);
      return;
    }
    const attemptKey = `${role}:${linkToken}:${linkRetryNonce}`;
    if (attemptedLinkRef.current === attemptKey) return;
    attemptedLinkRef.current = attemptKey;
    let cancelled = false;
    let settled = false;
    setLinkBusy(true);
    setLinkError(null);
    setLinkRetryable(false);
    const { localTime, localDate } = getClientLocalClock();
    apiFetch<{
      token: string;
      user: PublicUser;
      role?: Role;
      assignedMeeting?: StudentMeetingAssignment | null;
    }>('/api/auth/login-link', {
      method: 'POST',
      body: JSON.stringify({ token: linkToken, role, localTime, localDate }),
    })
      .then((res) => {
        settled = true;
        if (cancelled) return;
        const { navigate: nav, t: curT, toast: curToast } = uiActionsRef.current;
        const resolvedRole = res.role && isValidRole(res.role) ? res.role : role;
        setStoredToken(res.token);
        if (resolvedRole === 'student' && res.assignedMeeting) {
          curToast.success(
            curT('autoAssignedNotice', {
              ustaz: res.assignedMeeting.slot_label,
              time: `${res.assignedMeeting.scheduled_time}–${res.assignedMeeting.end_time}`,
            })
          );
        }
        nav(`/app/${resolvedRole}`, { replace: true });
      })
      .catch((err) => {
        settled = true;
        if (cancelled) return;
        const { t: curT } = uiActionsRef.current;
        const code = err instanceof Error ? err.message : String(err);
        const isBackendDown =
          code === 'API_UNAVAILABLE' ||
          code === 'Failed to fetch' ||
          code.toLowerCase().includes('networkerror') ||
          code.toLowerCase().includes('load failed');
        if (isBackendDown) {
          setLinkError(curT('apiUnavailableError'));
          setLinkRetryable(true);
        } else if (code === 'LINK_EXPIRED') {
          setLinkError(role === 'student' ? curT('studentLinkExpired') : curT('portalLinkExpired'));
        } else if (code === 'INACTIVE') {
          setLinkError(curT('inactive'));
        } else if (code === 'ADMIN_EMAIL_RESTRICTED') {
          setLinkError(curT('adminEmailRestrictedError'));
        } else {
          setLinkError(role === 'student' ? curT('studentLinkInvalid') : curT('portalLinkInvalid'));
          setLinkRetryable(true);
        }
        setLinkBusy(false);
      });
    return () => {
      cancelled = true;
      if (!settled && attemptedLinkRef.current === attemptKey) {
        attemptedLinkRef.current = null;
      }
    };
  }, [role, linkToken, linkRetryNonce]);

  if (!isValidRole(role)) {
    return <Navigate to="/" replace />;
  }

  const activeRole = role;
  const Icon = ROLE_ICONS?.[activeRole] ?? ShieldCheck;
  const demo = demoAccounts?.[activeRole];

  function surfaceError(err: unknown) {
    const code = err instanceof Error ? err.message : String(err);
    const rolesFromApi = err instanceof ApiError && err.allowedRoles ? err.allowedRoles : [];
    setSuggestedRoles(rolesFromApi.filter((r) => r !== activeRole));

    let friendly = code;
    if (
      code === 'API_UNAVAILABLE' ||
      code === 'Failed to fetch' ||
      code.toLowerCase().includes('networkerror') ||
      code.toLowerCase().includes('load failed')
    ) {
      friendly = t('apiUnavailableError');
    } else if (code === 'INACTIVE') {
      friendly = t('inactive');
    } else if (code === 'GOOGLE_ADMIN_ONLY') {
      friendly = t('googleAdminOnlyError');
    } else if (code === 'ADMIN_EMAIL_RESTRICTED') {
      friendly = t('adminEmailRestrictedError');
    } else if (code === 'GOOGLE_PROJECT_MISMATCH') {
      friendly = t('googleProjectMismatchError');
    } else if (code === 'GOOGLE_EMAIL_UNVERIFIED') {
      friendly = t('googleEmailUnverifiedError');
    } else if (code === 'Invalid or expired Google token') {
      friendly = t('googleTokenExpiredError');
    } else if (code === 'TRANSFER_CODE_INVALID') {
      friendly = t('transferCodeInvalidError');
    } else if (code === 'TRANSFER_CODE_EXPIRED') {
      friendly = t('transferCodeExpiredError');
    } else if (code === 'WRONG_ROLE') {
      friendly = t('wrongRole', { role: roleLabel(activeRole) });
    } else if (code === 'ACCOUNT_NOT_PROVISIONED') {
      friendly = t('accountNotProvisioned');
    } else if (code.includes('Invalid email or password')) {
      friendly = t('invalidCredentialsHint');
    } else if (code.includes('auth/unauthorized-domain')) {
      const host = typeof window !== 'undefined' ? window.location.hostname : '';
      setUnauthorizedDomain(host || null);
      window.setTimeout(() => {
        (document.getElementById('login-password-input') as HTMLInputElement | null)?.focus();
      }, 60);
      friendly = t('googleDomainError', { domain: host || 'this domain' });
    } else if (code.includes('auth/popup-blocked')) {
      friendly = t('googlePopupBlocked');
    } else if (code === 'REDIRECTING_GOOGLE' || code.includes('popup-closed-by-user')) {
      return;
    }

    setLoginError(friendly);
    toast.error(friendly);
  }

  async function handleTransferCodeLogin(e: React.FormEvent) {
    e.preventDefault();
    if (!isAdminOrOwnerRole(activeRole)) return;
    setLoginError(null);
    setUnauthorizedDomain(null);
    setSuggestedRoles([]);
    setBusy(true);
    try {
      const submittedEmail =
        !showManualAdminEmail ? '' : email.trim();
      const res = await apiFetch<{
        token: string;
        user: PublicUser;
        role?: Role;
      }>('/api/auth/admin-transfer-login', {
        method: 'POST',
        body: JSON.stringify({
          email: submittedEmail,
          code: transferCode.trim(),
          role: activeRole,
        }),
      });
      setStoredToken(res.token);
      const nextRole = res.role && isValidRole(res.role) ? res.role : activeRole;
      navigate(`/app/${nextRole}`, { replace: true });
    } catch (err) {
      surfaceError(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoginError(null);
    setUnauthorizedDomain(null);
    setSuggestedRoles([]);
    setBusy(true);
    try {
      const { localTime, localDate } = getClientLocalClock();
      const submittedEmail =
        isAdminOrOwnerRole(activeRole) && !showManualAdminEmail ? '' : email.trim();
      const res = await apiFetch<{
        token: string;
        user: PublicUser;
        assignedMeeting?: StudentMeetingAssignment | null;
      }>(activeRole === 'student' && studentLoginMethod === 'pin' ? '/api/auth/student-pin-login' : '/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          ...(activeRole === 'student' && studentLoginMethod === 'pin'
            ? { studentId: studentId.trim(), pin: studentPin }
            : { email: submittedEmail, password, role: activeRole }),
          localTime,
          localDate,
        }),
      });
      setStoredToken(res.token);
      if (activeRole === 'student' && res.assignedMeeting) {
        toast.success(
          t('autoAssignedNotice', {
            ustaz: res.assignedMeeting.slot_label,
            time: `${res.assignedMeeting.scheduled_time}–${res.assignedMeeting.end_time}`,
          })
        );
      }
      navigate(`/app/${activeRole}`, { replace: true });
    } catch (err) {
      surfaceError(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleGoogleSignIn() {
    if (!isAdminOrOwnerRole(activeRole)) return;
    setLoginError(null);
    setUnauthorizedDomain(null);
    setSuggestedRoles([]);
    setBusy(true);
    try {
      const fbUser = await connectGoogle(activeRole);
      await completeFirebasePortalLogin(fbUser, activeRole);
    } catch (err) {
      surfaceError(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleExistingGoogleContinue() {
    if (!firebaseUser || !isAdminOrOwnerRole(activeRole)) return;
    setLoginError(null);
    setUnauthorizedDomain(null);
    setSuggestedRoles([]);
    setBusy(true);
    try {
      try {
        await completeFirebasePortalLogin(firebaseUser, activeRole);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg === 'Invalid or expired Google token') {
          const freshUser = await connectGoogle(activeRole);
          await completeFirebasePortalLogin(freshUser, activeRole);
        } else {
          throw err;
        }
      }
    } catch (err) {
      surfaceError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <aside className="bg-hero relative hidden flex-col justify-between p-10 text-white border-r border-gold/20 lg:flex">
        <Link
          to={activeRole === 'student' ? '/' : '/staff'}
          aria-label={t('back')}
          className="inline-flex size-10 items-center justify-center rounded-xl bg-white/10 text-white transition-colors hover:bg-white/20"
        >
          <ArrowLeft className="size-5 rtl:rotate-180" />
        </Link>

        <div>
          <div className="flex items-center gap-3">
            <img
              src={CENTER_LOGO_URL}
              alt={t('appName')}
              referrerPolicy="no-referrer"
              className="size-24 rounded-2xl bg-white p-0 object-cover shadow-lift ring-2 ring-gold"
            />
            <span className="flex size-12 items-center justify-center rounded-xl bg-gold-gradient text-gold-foreground shadow-lift">
              <Icon className="size-6" />
            </span>
          </div>
          <h1 className="mt-6 text-5xl font-semibold leading-tight">{roleLabel(role)}</h1>
          <p className="mt-3 max-w-sm text-base opacity-80">
            {t('appName')} · {t('appTagline')}
          </p>
        </div>

        <div className="text-xs opacity-75">
          {activeRole === 'student' ? t('adminIssuedAccountNote') : `${t('appName')} · ${t('appTagline')}`}
        </div>
      </aside>

      <main className="flex flex-col bg-pattern">
        <div className="flex items-center justify-between p-5">
          <Link
            to={activeRole === 'student' ? '/' : '/staff'}
            aria-label={t('back')}
            className="inline-flex size-10 items-center justify-center rounded-xl border border-border bg-card text-foreground shadow-xs transition-colors hover:bg-muted lg:invisible"
          >
            <ArrowLeft className="size-5 rtl:rotate-180" />
          </Link>
          <LanguageSwitch />
        </div>

        <div className="flex flex-1 items-center justify-center px-6 pb-16">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-7 shadow-lift">
            <div className="mb-6">
              <div className="mb-3 flex items-center gap-2.5 lg:hidden">
                <img
                  src={CENTER_LOGO_URL}
                  alt={t('appName')}
                  referrerPolicy="no-referrer"
                  className="size-16 rounded-2xl bg-white p-0 object-cover shadow-soft ring-2 ring-[#C89B26]"
                />
                <span className="flex size-10 items-center justify-center rounded-xl bg-secondary text-primary">
                  <Icon className="size-5" />
                </span>
              </div>

              <div className="mb-4 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  {t('switchPortalRole')}
                </span>
                <Select
                  value={activeRole}
                  onChange={(e) => {
                    const next = e.target.value;
                    if (isValidRole(next)) navigate(`/login/${next}`);
                  }}
                  className="h-8 w-auto min-w-[160px] text-xs"
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {roleLabel(r)}
                    </option>
                  ))}
                </Select>
              </div>

              {(activeRole === 'admin' || activeRole === 'owner') && (
                <div className="mb-4 grid grid-cols-2 gap-2 rounded-xl bg-muted p-1">
                  {(['admin', 'owner'] as const).map((r) => (
                    <Link
                      key={r}
                      to={`/login/${r}`}
                      className={`rounded-lg py-1.5 text-center text-xs font-semibold transition-colors ${
                        activeRole === r
                          ? 'bg-card text-foreground shadow-soft'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {roleLabel(r)}
                    </Link>
                  ))}
                </div>
              )}

              <h2 className="font-display text-2xl font-semibold text-foreground">
                {t('loginTitle', { role: roleLabel(role) })}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">{t('loginSub')}</p>
            </div>

            {isAdminOrOwnerRole(activeRole) && inAppBrowser && (
              <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
                <p className="font-semibold">{t('inAppBrowserWarningTitle')}</p>
                <p className="mt-1">{t('inAppBrowserWarningBody')}</p>
              </div>
            )}

            {linkError && (
              <div className="mb-4 space-y-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs font-medium text-destructive">
                <p>{linkError}</p>
                {linkRetryable && linkToken && (
                  <button
                    type="button"
                    onClick={() => setLinkRetryNonce((n) => n + 1)}
                    className="rounded-lg border border-destructive/35 bg-card px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-muted"
                  >
                    {t('retryBtn')}
                  </button>
                )}
              </div>
            )}

            {loginError && (
              <div className="mb-4 space-y-2 rounded-xl border border-destructive/35 bg-destructive/10 p-3.5 text-xs text-destructive">
                <div className="flex items-start gap-2 font-medium">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" />
                  <span>{loginError}</span>
                </div>
                {unauthorizedDomain && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <code className="rounded bg-card px-2 py-0.5 text-[11px] font-semibold text-foreground">
                      {unauthorizedDomain}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(unauthorizedDomain).catch(() => {});
                        toast.success(t('domainCopied', { domain: unauthorizedDomain }));
                      }}
                      className="rounded-lg border border-destructive/30 bg-card px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-muted"
                    >
                      {t('copyDomainBtn')}
                    </button>
                  </div>
                )}
                {suggestedRoles.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {suggestedRoles.map((sr) => (
                      <button
                        key={sr}
                        type="button"
                        onClick={() => navigate(`/login/${sr}`)}
                        className="rounded-lg border border-destructive/30 bg-card px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-muted"
                      >
                        {t('signInAsRole', { role: roleLabel(sr) })}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {linkBusy ? (
              <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
                <Loader2 className="size-8 animate-spin text-primary" />
                <p className="text-sm font-medium text-foreground">
                  {activeRole === 'student' ? t('signingInWithLink') : t('signingInWithPortalLink')}
                </p>
              </div>
            ) : (
              <>
                <form onSubmit={handleSubmit} className="space-y-4">
                  {activeRole === 'student' && (
                    <div className="grid grid-cols-2 gap-2 rounded-xl bg-muted p-1">
                      <button type="button" onClick={() => { setStudentLoginMethod('email'); setLoginError(null); }} className={`rounded-lg px-3 py-2 text-sm font-semibold ${studentLoginMethod === 'email' ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground'}`}>Email / Password</button>
                      <button type="button" onClick={() => { setStudentLoginMethod('pin'); setLoginError(null); }} className={`rounded-lg px-3 py-2 text-sm font-semibold ${studentLoginMethod === 'pin' ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground'}`}>Student ID / PIN</button>
                    </div>
                  )}
                  {activeRole === 'student' && studentLoginMethod === 'pin' ? (
                    <>
                      <Field label="Student ID">
                        <Input required autoComplete="username" value={studentId} onChange={(e) => setStudentId(e.target.value)} placeholder="Enter your Student ID" />
                      </Field>
                      <Field label="6-digit PIN">
                        <Input required inputMode="numeric" type="password" autoComplete="current-password" maxLength={6} value={studentPin} onChange={(e) => setStudentPin(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="••••••" />
                      </Field>
                    </>
                  ) : <>
                  {isAdminOrOwnerRole(activeRole) && !showManualAdminEmail ? (
                    <div className="rounded-xl border border-primary/25 bg-primary/5 p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5">
                          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
                          <div>
                            <p className="text-xs font-semibold text-foreground">
                              {t('adminEmailHiddenBadge')}
                            </p>
                            <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                              {t('adminEmailHiddenHint')}
                            </p>
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowManualAdminEmail(true)}
                        className="mt-2 text-[11px] font-medium text-primary underline-offset-4 hover:underline"
                      >
                        {t('enterEmailManuallyToggle')}
                      </button>
                    </div>
                  ) : (
                    <Field label={t('email')}>
                      <Input
                        type="email"
                        required
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={
                          isAdminOrOwnerRole(activeRole)
                            ? t('adminEmailPlaceholder')
                            : 'name@alhudagateway.et'
                        }
                      />
                      {isAdminOrOwnerRole(activeRole) && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowManualAdminEmail(false);
                            setEmail('');
                          }}
                          className="mt-1.5 text-[11px] font-medium text-primary underline-offset-4 hover:underline"
                        >
                          {t('hideEmailToggle')}
                        </button>
                      )}
                    </Field>
                  )}

                  <Field label={t('password')}>
                    <div className="relative">
                      <Input
                        id="login-password-input"
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="pe-10"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label="Toggle password visibility"
                        className="absolute inset-y-0 end-0 flex items-center px-3 text-muted-foreground hover:text-foreground"
                      >
                        {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                      </button>
                    </div>
                  </Field>

                  </>}
                  <Button type="submit" className="w-full" disabled={busy}>
                    {busy ? t('signingIn') : t('signIn')}
                  </Button>
                </form>

                {isAdminOrOwnerRole(activeRole) && (
                  <div className="mt-4 space-y-2 border-t border-border pt-4">
                    {firebaseUser && firebaseUser.emailVerified && (
                      <Button
                        type="button"
                        variant="secondary"
                        className="w-full"
                        disabled={busy}
                        onClick={handleExistingGoogleContinue}
                      >
                        {t('continueSavedGoogle')}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full gap-2 border-primary/35 font-semibold hover:border-primary/60 hover:bg-primary/5"
                      disabled={busy}
                      onClick={handleGoogleSignIn}
                    >
                      <svg className="size-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          fill="#4285F4"
                          d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                        />
                        <path
                          fill="#34A853"
                          d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                        />
                        <path
                          fill="#EA4335"
                          d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                        />
                      </svg>
                      {t('signInGoogle')}
                    </Button>

                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setShowTransferLogin((v) => !v);
                          setLoginError(null);
                        }}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-primary underline-offset-4 hover:underline"
                      >
                        <KeyRound className="size-3.5" />
                        {t('transferCodeLoginToggle')}
                      </button>

                      {showTransferLogin && (
                        <form
                          onSubmit={handleTransferCodeLogin}
                          className="mt-2.5 space-y-2.5 rounded-xl border border-primary/25 bg-primary/5 p-3"
                        >
                          <p className="text-[11px] leading-relaxed text-muted-foreground">
                            {t('transferCodeLoginHint')}
                          </p>
                          <div className="flex items-center gap-2">
                            <Input
                              type="text"
                              autoComplete="one-time-code"
                              placeholder={t('transferCodePlaceholder')}
                              value={transferCode}
                              onChange={(e) => setTransferCode(e.target.value.toUpperCase())}
                              className="font-mono text-sm uppercase tracking-wider"
                              required
                            />
                            <Button type="submit" size="sm" disabled={busy || transferCode.trim().length < 6}>
                              {busy ? t('signingIn') : t('transferCodeSubmitBtn')}
                            </Button>
                          </div>
                        </form>
                      )}
                    </div>
                  </div>
                )}

                {activeRole === 'student' && (
                  <div className="mt-4 rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs text-muted-foreground">
                    {t('adminIssuedAccountNote')}
                  </div>
                )}

                {activeRole !== 'student' && demo && (
                  <div className="mt-4 rounded-xl border border-border bg-muted/50 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-muted-foreground">
                        {t('demoPasswordNote', { pw: 'Demo1234!' })}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setEmail(demo.email);
                          setPassword('Demo1234!');
                          setLoginError(null);
                        }}
                        className="text-xs font-semibold text-primary underline-offset-4 hover:underline"
                      >
                        {t('demoQuickFill', { email: demo.email })}
                      </button>
                    </div>
                  </div>
                )}

                <div className="mt-5 flex items-center justify-between text-xs text-muted-foreground">
                  <Link
                    to={`/reset-password?role=${activeRole}`}
                    className="underline-offset-4 hover:text-foreground hover:underline"
                  >
                    {t('forgot')}
                  </Link>
                  <Link
                    to={`/reset-password?role=${activeRole}`}
                    className="underline-offset-4 hover:text-foreground hover:underline"
                  >
                    {t('newPassword')}
                  </Link>
                </div>
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
