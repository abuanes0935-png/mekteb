import React, { useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, CheckCircle2, Eye, EyeOff, KeyRound, ShieldCheck } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Field, Input, LanguageSwitch } from '../components/ui.tsx';
import { apiFetch, getStoredToken, setStoredToken, useToast } from '../lib/api.tsx';
import {
  EFFECTIVE_FIREBASE_PROJECT_ID,
  consumeGoogleRedirectPending,
  isEmbeddedInAppBrowser,
  peekGoogleRedirectPending,
} from '../lib/firebase.ts';
import { useFirebase } from '../lib/firebaseProvider.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { usePageSeo } from '../lib/seo.ts';
import { isAdminOrOwnerRole, isValidRole } from '../shared/roles.ts';
import type { PublicUser, Role } from '../shared/types.ts';

export function ResetPasswordPage() {
  const { t } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const {
    firebaseUser,
    googleRedirectError,
    clearGoogleRedirectError,
    connectGoogle,
  } = useFirebase();

  const rawRole = searchParams.get('role') ?? undefined;
  const returnRole: Role = isValidRole(rawRole) ? rawRole : 'admin';
  const isAdminFlow = isAdminOrOwnerRole(returnRole);
  const inAppBrowser = typeof window !== 'undefined' && isEmbeddedInAppBrowser();

  usePageSeo({
    title: `${t('newPassword')} | ${t('appName')}`,
    description: t('resetVerifyHint'),
    robots: 'noindex, nofollow',
  });

  const [hasSession, setHasSession] = useState<boolean>(() => Boolean(getStoredToken()));
  const [isSignedInAdmin, setIsSignedInAdmin] = useState(false);
  const [verifyMethod, setVerifyMethod] = useState<'google' | 'recovery'>('google');
  const [recoveryKeyConfigured, setRecoveryKeyConfigured] = useState<boolean | null>(null);

  const [email, setEmail] = useState('');
  const [showManualAdminEmail, setShowManualAdminEmail] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showRecoveryKey, setShowRecoveryKey] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [unauthorizedDomain, setUnauthorizedDomain] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiFetch<{ recoveryKeyConfigured?: boolean }>('/api/auth/reset-options')
      .then((res) => {
        setRecoveryKeyConfigured(Boolean(res?.recoveryKeyConfigured));
      })
      .catch(() => {
        setRecoveryKeyConfigured(false);
      });
  }, []);

  useEffect(() => {
    if (!googleRedirectError || !isAdminFlow) return;
    consumeGoogleRedirectPending();
    clearGoogleRedirectError();
    if (googleRedirectError.includes('auth/unauthorized-domain')) {
      const domain = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      setUnauthorizedDomain(domain);
      setErrorMsg(t('googleDomainError', { domain }));
    } else if (googleRedirectError.includes('auth/popup-blocked')) {
      setErrorMsg(t('googlePopupBlocked'));
    } else if (!googleRedirectError.includes('popup-closed-by-user')) {
      setErrorMsg(googleRedirectError);
    }
  }, [googleRedirectError, isAdminFlow, clearGoogleRedirectError, t]);

  useEffect(() => {
    if (!isAdminFlow) return;
    const pending = peekGoogleRedirectPending();
    if (pending === returnRole && firebaseUser?.emailVerified) {
      consumeGoogleRedirectPending();
      setVerifyMethod('google');
    }
  }, [firebaseUser, returnRole, isAdminFlow]);

  useEffect(() => {
    if (!getStoredToken()) {
      setHasSession(false);
      setIsSignedInAdmin(false);
      return;
    }
    let active = true;
    apiFetch<{ user: PublicUser }>('/api/auth/me', { role: returnRole })
      .then((res) => {
        if (!active) return;
        setHasSession(true);
        const signedInAdmin = Boolean(res.user?.roles?.some((r) => isAdminOrOwnerRole(r)));
        setIsSignedInAdmin(signedInAdmin);
        if (res.user?.email && !res.user.is_exclusive_admin && !isAdminFlow) {
          setEmail((prev) => prev || res.user.email);
        }
      })
      .catch(() => {
        if (!active) return;
        setHasSession(false);
        setIsSignedInAdmin(false);
      });
    return () => {
      active = false;
    };
  }, [returnRole, isAdminFlow]);

  async function submitReset(payload: { idToken?: string; recoveryKey?: string }) {
    const cleanSubmittedEmail =
      isAdminFlow && !showManualAdminEmail ? '' : email.trim();
    const res = await apiFetch<{ ok: boolean; token?: string }>('/api/auth/reset-password', {
      method: 'POST',
      role: hasSession ? returnRole : undefined,
      body: JSON.stringify({
        email: cleanSubmittedEmail,
        role: returnRole,
        newPassword,
        ...(currentPassword ? { currentPassword } : {}),
        ...(payload.idToken
          ? { idToken: payload.idToken, clientProjectId: EFFECTIVE_FIREBASE_PROJECT_ID }
          : {}),
        ...(payload.recoveryKey ? { recoveryKey: payload.recoveryKey } : {}),
      }),
    });
    if (res?.token) {
      setStoredToken(res.token);
    }
    toast.success(t('passwordSaved'));
    navigate(hasSession && res?.token ? `/app/${returnRole}` : `/login/${returnRole}`, {
      replace: true,
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setUnauthorizedDomain(null);

    if (newPassword.length < 8) {
      setErrorMsg('Password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg(t('passwordMismatchError'));
      return;
    }

    setBusy(true);
    try {
      // Case 1: Active authenticated session (admin/owner directly, or user confirming currentPassword)
      if (hasSession && (isSignedInAdmin || currentPassword.trim().length > 0)) {
        await submitReset({});
        return;
      }

      // Case 2: Logged-out Recovery Key flow (Admin/Owner only)
      if (isAdminFlow && verifyMethod === 'recovery') {
        await submitReset({ recoveryKey: recoveryKey.trim() });
        return;
      }

      if (!isAdminFlow) {
        setErrorMsg(t('googleAdminOnlyError'));
        return;
      }

      // Case 3: Logged-out Admin Google verification flow
      const cleanTypedEmail =
        isAdminFlow && !showManualAdminEmail ? '' : email.trim().toLowerCase();
      const matchedExistingFb =
        firebaseUser &&
        firebaseUser.emailVerified &&
        (!cleanTypedEmail || firebaseUser.email?.trim().toLowerCase() === cleanTypedEmail)
          ? firebaseUser
          : null;

      const fbUser = matchedExistingFb ?? (await connectGoogle(returnRole));
      if (
        cleanTypedEmail &&
        fbUser.email &&
        cleanTypedEmail !== fbUser.email.trim().toLowerCase()
      ) {
        const msg = t('emailMismatchGoogle');
        setErrorMsg(msg);
        toast.error(msg);
        return;
      }
      const idToken = await fbUser.getIdToken(true);
      await submitReset({ idToken });
    } catch (err) {
      const code = err instanceof Error ? err.message : String(err);
      let friendly = code;
      if (code === 'RECOVERY_KEY_NOT_CONFIGURED') {
        friendly = t('recoveryKeyNotConfiguredError');
      } else if (code === 'RECOVERY_KEY_INVALID') {
        friendly = t('recoveryKeyInvalidError');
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
      } else if (code.includes('auth/unauthorized-domain')) {
        const domain = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
        setUnauthorizedDomain(domain);
        friendly = t('googleDomainError', { domain });
      } else if (code.includes('auth/popup-blocked')) {
        friendly = t('googlePopupBlocked');
      } else if (code.includes('popup-closed-by-user') || code === 'REDIRECTING_GOOGLE') {
        return;
      }
      setErrorMsg(friendly);
      toast.error(friendly);
    } finally {
      setBusy(false);
    }
  }

  async function handleSwitchGoogleAccount() {
    setErrorMsg(null);
    setUnauthorizedDomain(null);
    setBusy(true);
    try {
      await connectGoogle(returnRole);
    } catch (err) {
      const code = err instanceof Error ? err.message : String(err);
      if (code.includes('auth/unauthorized-domain')) {
        const domain = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
        setUnauthorizedDomain(domain);
        setErrorMsg(t('googleDomainError', { domain }));
      } else if (!code.includes('popup-closed-by-user') && code !== 'REDIRECTING_GOOGLE') {
        setErrorMsg(code);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-pattern">
      <div className="flex items-center justify-between p-5">
        <Link
          to={hasSession ? `/app/${returnRole}` : `/login/${returnRole}`}
          aria-label={t('back')}
          className="inline-flex size-10 items-center justify-center rounded-xl border border-border bg-card text-foreground shadow-xs transition-colors hover:bg-muted"
        >
          <ArrowLeft className="size-5 rtl:rotate-180" />
        </Link>
        <LanguageSwitch />
      </div>

      <div className="flex flex-1 items-center justify-center px-6 pb-16">
        <div className="w-full max-w-md rounded-2xl border border-border bg-card p-7 shadow-lift">
          <div className="mb-4 flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <KeyRound className="size-5" />
            </span>
            <div>
              <h1 className="text-xl font-semibold text-foreground">{t('newPassword')}</h1>
            </div>
          </div>

          <p className="mb-5 text-xs leading-relaxed text-muted-foreground">
            {hasSession && isSignedInAdmin
              ? t('signedInResetNote')
              : isAdminFlow
              ? t('resetVerifyHint')
              : t('nonAdminResetNotice')}
          </p>

          {!hasSession && isAdminFlow && inAppBrowser && (
            <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
              <p className="font-semibold">{t('inAppBrowserWarningTitle')}</p>
              <p className="mt-1">{t('inAppBrowserWarningBody')}</p>
            </div>
          )}

          {!hasSession && isAdminFlow && (
            <div className="mb-5 grid grid-cols-2 gap-1.5 rounded-xl bg-muted p-1">
              <button
                type="button"
                onClick={() => {
                  setVerifyMethod('google');
                  setErrorMsg(null);
                }}
                className={`rounded-lg px-2 py-2 text-xs font-semibold transition-colors ${
                  verifyMethod === 'google'
                    ? 'bg-card text-foreground shadow-soft'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {t('verifyWithGoogleTab')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setVerifyMethod('recovery');
                  setErrorMsg(null);
                }}
                className={`rounded-lg px-2 py-2 text-xs font-semibold transition-colors ${
                  verifyMethod === 'recovery'
                    ? 'bg-card text-foreground shadow-soft'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {t('useRecoveryKeyTab')}
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="mb-4 space-y-2 rounded-xl border border-destructive/35 bg-destructive/10 p-3 text-xs text-destructive">
              <div className="flex items-start gap-2 font-medium">
                <AlertCircle className="mt-0.5 size-4 shrink-0" />
                <span>{errorMsg}</span>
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
              {!hasSession && isAdminFlow && verifyMethod === 'google' && (
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setVerifyMethod('recovery');
                      setErrorMsg(null);
                    }}
                    className="rounded-lg border border-destructive/30 bg-card px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-muted"
                  >
                    {t('useRecoveryKeyTab')}
                  </button>
                  {firebaseUser && (
                    <button
                      type="button"
                      onClick={handleSwitchGoogleAccount}
                      className="rounded-lg border border-destructive/30 bg-card px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-muted"
                    >
                      {t('signInGoogle')}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {!hasSession && !isAdminFlow ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-border bg-muted/60 p-4 text-xs leading-relaxed text-muted-foreground">
                {t('nonAdminResetNotice')}
              </div>
              <Link
                to={`/login/${returnRole}`}
                className="inline-flex h-10 w-full items-center justify-center rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
              >
                {t('signIn')}
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {isAdminFlow && !showManualAdminEmail ? (
                <div className="rounded-xl border border-primary/25 bg-primary/5 p-3.5">
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
                    <div>
                      <p className="text-xs font-semibold text-foreground">
                        {t('adminEmailHiddenBadge')}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {t('adminOnlyEmailNote')}
                      </p>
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
                    placeholder={isAdminFlow ? t('adminEmailPlaceholder') : 'name@alhudagateway.et'}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                  {isAdminFlow && (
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

              {!hasSession && isAdminFlow && verifyMethod === 'google' && firebaseUser?.emailVerified && (
                <div className="flex items-start gap-2 rounded-xl border border-success/35 bg-success/10 p-3 text-xs text-foreground">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
                  <div className="space-y-1">
                    <p>{t('googleVerifiedReadyReset')}</p>
                    <button
                      type="button"
                      onClick={handleSwitchGoogleAccount}
                      className="font-semibold text-primary underline-offset-4 hover:underline"
                    >
                      {t('signInGoogle')}
                    </button>
                  </div>
                </div>
              )}

              {hasSession && !isSignedInAdmin && (
                <Field label={t('currentPassword')}>
                  <Input
                    type="password"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                  />
                </Field>
              )}

              {!hasSession && isAdminFlow && verifyMethod === 'recovery' && (
                <>
                  {recoveryKeyConfigured === false ? (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-foreground">
                      {t('recoveryKeyNotConfiguredError')}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs text-muted-foreground">
                      {t('recoveryKeyUsePrompt')}
                    </div>
                  )}
                  <Field label={t('recoveryKeyLabel')}>
                    <div className="relative">
                      <Input
                        type={showRecoveryKey ? 'text' : 'password'}
                        required
                        autoComplete="off"
                        placeholder={t('recoveryKeyPlaceholder')}
                        value={recoveryKey}
                        onChange={(e) => setRecoveryKey(e.target.value)}
                        className="pe-10"
                      />
                      <button
                        type="button"
                        onClick={() => setShowRecoveryKey((v) => !v)}
                        aria-label="Toggle recovery key visibility"
                        className="absolute inset-y-0 end-0 flex items-center px-3 text-muted-foreground hover:text-foreground"
                      >
                        {showRecoveryKey ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                      </button>
                    </div>
                  </Field>
                </>
              )}

              <Field label={t('newPassword')}>
                <div className="relative">
                  <Input
                    type={showNewPassword ? 'text' : 'password'}
                    minLength={8}
                    required
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="pe-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((v) => !v)}
                    aria-label="Toggle password visibility"
                    className="absolute inset-y-0 end-0 flex items-center px-3 text-muted-foreground hover:text-foreground"
                  >
                    {showNewPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
              </Field>

              <Field label={t('confirmPassword')}>
                <Input
                  type={showNewPassword ? 'text' : 'password'}
                  minLength={8}
                  required
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </Field>

              <Button type="submit" className="w-full" disabled={busy}>
                {hasSession && (isSignedInAdmin || currentPassword)
                  ? t('savePassword')
                  : verifyMethod === 'recovery'
                  ? t('recoveryKeySaveBtn')
                  : firebaseUser?.emailVerified
                  ? t('savePassword')
                  : t('verifyGoogleAndSave')}
              </Button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

