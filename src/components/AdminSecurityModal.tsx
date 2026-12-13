import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Smartphone,
} from 'lucide-react';
import { Button, Field, Input, Modal } from './ui.tsx';
import { apiFetch, setStoredToken, useToast } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { buildPublicPortalUrl, isAiStudioDevHost } from '../shared/publicUrl.ts';
import type { Role } from '../shared/types.ts';

interface AdminSecurityStatus {
  hasPersonalRecoveryKey: boolean;
  hasEnvRecoveryKey: boolean;
  recoveryUpdatedAt: string | null;
  activeSessionCount: number;
  activeLinkCount: number;
  hasActiveTransferCode?: boolean;
  transferCodeExpiresAt?: string | null;
}

export function AdminSecurityModal({
  open,
  onClose,
  role,
  userId,
  publicAppUrl,
}: {
  open: boolean;
  onClose: () => void;
  role: Role;
  userId: string;
  publicAppUrl?: string;
}) {
  const { t } = useI18n();
  const toast = useToast();

  const [status, setStatus] = useState<AdminSecurityStatus | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [customRecovery, setCustomRecovery] = useState('');
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [transferCode, setTransferCode] = useState<string | null>(null);
  const [transferExpiresAt, setTransferExpiresAt] = useState<string | null>(null);
  const [generatedLink, setGeneratedLink] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'code' | 'link' | 'transfer' | null>(null);
  const [busy, setBusy] = useState(false);

  const loadStatus = useCallback(async () => {
    try {
      const res = await apiFetch<AdminSecurityStatus>('/api/auth/admin-security', { role });
      setStatus(res);
    } catch {
      setStatus(null);
    }
  }, [role]);

  useEffect(() => {
    if (!open) return;
    setGeneratedCode(null);
    setTransferCode(null);
    setTransferExpiresAt(null);
    setGeneratedLink(null);
    setNewPassword('');
    setConfirmPassword('');
    setCustomRecovery('');
    void loadStatus();
  }, [open, loadStatus]);

  async function handleSavePassword(e: React.FormEvent) {
    e.preventDefault();
    if (newPassword.length < 8) {
      toast.error('Password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error(t('passwordMismatchError'));
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; token?: string }>(
        '/api/auth/admin-security/password',
        {
          method: 'POST',
          role,
          body: JSON.stringify({ newPassword, revokeOtherSessions: true }),
        }
      );
      if (res?.token) setStoredToken(res.token);
      setNewPassword('');
      setConfirmPassword('');
      toast.success(t('passwordSaved'));
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleIssueRecoveryCode(autoGenerate: boolean) {
    if (!autoGenerate && customRecovery.trim().length < 8) {
      toast.error('Recovery code must be at least 8 characters.');
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        generatedCode: string;
        recoveryUpdatedAt: string;
        hasPersonalRecoveryKey: boolean;
      }>('/api/auth/admin-security/recovery-key', {
        method: 'POST',
        role,
        body: JSON.stringify(
          autoGenerate ? { autoGenerate: true } : { customCode: customRecovery.trim() }
        ),
      });
      setGeneratedCode(res.generatedCode);
      setCustomRecovery('');
      toast.success(t('saved'));
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateAdminLink() {
    setBusy(true);
    try {
      const res = await apiFetch<{
        loginPath: string;
        loginUrl?: string;
        publicAppUrl?: string;
      }>(`/api/users/${userId}/login-link`, {
        method: 'POST',
        role,
        body: JSON.stringify({ role }),
      });
      const fullUrl =
        res.loginUrl ||
        buildPublicPortalUrl(res.loginPath, {
          serverPublicUrl: res.publicAppUrl || publicAppUrl,
          currentOrigin: typeof window !== 'undefined' ? window.location.origin : '',
        });
      setGeneratedLink(fullUrl);
      try {
        await navigator.clipboard?.writeText(fullUrl);
        setCopiedKey('link');
        window.setTimeout(() => setCopiedKey((prev) => (prev === 'link' ? null : prev)), 2500);
      } catch {
        // user can copy manually from input below
      }
      toast.success(t('copied'));
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleIssueTransferCode() {
    setBusy(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        code: string;
        expiresAt: string;
        role: Role;
      }>('/api/auth/admin-security/transfer-code', {
        method: 'POST',
        role,
        body: JSON.stringify({ role }),
      });
      setTransferCode(res.code);
      setTransferExpiresAt(res.expiresAt);
      try {
        await navigator.clipboard?.writeText(res.code);
        setCopiedKey('transfer');
        window.setTimeout(() => setCopiedKey((prev) => (prev === 'transfer' ? null : prev)), 2500);
      } catch {
        // user can copy manually below
      }
      toast.success(t('copied'));
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeAll() {
    setBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; token?: string }>(
        '/api/auth/admin-security/revoke-all',
        {
          method: 'POST',
          role,
        }
      );
      if (res?.token) setStoredToken(res.token);
      setGeneratedLink(null);
      setTransferCode(null);
      setTransferExpiresAt(null);
      toast.success(t('allAccessRevoked'));
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function copyText(text: string, which: 'code' | 'link' | 'transfer') {
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedKey(which);
      toast.success(t('copied'));
      window.setTimeout(() => setCopiedKey((prev) => (prev === which ? null : prev)), 2500);
    } catch {
      toast.error(t('error'));
    }
  }

  const isPreviewOrigin =
    typeof window !== 'undefined' && isAiStudioDevHost(window.location.origin);

  return (
    <Modal open={open} onClose={onClose} title={t('adminSecurityCenter')} maxWidth="max-w-xl">
      <div className="space-y-5">
        <div className="flex items-start gap-2.5 rounded-xl border border-primary/25 bg-primary/5 p-3.5 text-xs">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
          <div className="space-y-1">
            <p className="font-semibold text-foreground">{t('adminEmailHiddenBadge')}</p>
            <p className="leading-relaxed text-muted-foreground">{t('adminSecuritySub')}</p>
            {status && (
              <p className="pt-1 font-medium text-foreground">
                {t('activeSessionsCount', { n: status.activeSessionCount })} ·{' '}
                {t('activeLinksCount', { n: status.activeLinkCount })}
              </p>
            )}
          </div>
        </div>

        {/* 1. Direct Password Change */}
        <form onSubmit={handleSavePassword} className="space-y-3 rounded-xl border border-border p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <KeyRound className="size-4 text-primary" />
            {t('newPassword')}
          </h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('newPassword')}>
              <div className="relative">
                <Input
                  type={showPassword ? 'text' : 'password'}
                  minLength={8}
                  required
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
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
            <Field label={t('confirmPassword')}>
              <Input
                type={showPassword ? 'text' : 'password'}
                minLength={8}
                required
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </Field>
          </div>
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={busy}>
              {t('savePassword')}
            </Button>
          </div>
        </form>

        {/* 2. Personal Recovery Code */}
        <div className="space-y-3 rounded-xl border border-border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-foreground">{t('personalRecoveryCodeTitle')}</h3>
            <span
              className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                status?.hasPersonalRecoveryKey || status?.hasEnvRecoveryKey
                  ? 'bg-success/15 text-success'
                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
              }`}
            >
              {status?.hasPersonalRecoveryKey || status?.hasEnvRecoveryKey
                ? t('recoveryCodeConfiguredBadge')
                : t('recoveryCodeNotSetBadge')}
            </span>
          </div>

          {generatedCode && (
            <div className="space-y-2 rounded-lg border border-primary/35 bg-primary/5 p-3">
              <p className="text-xs font-medium text-foreground">{t('recoveryCodeCopyWarning')}</p>
              <div className="flex items-center gap-2">
                <Input
                  readOnly
                  value={generatedCode}
                  onFocus={(e) => e.currentTarget.select()}
                  className="font-mono text-sm font-bold tracking-wider"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => copyText(generatedCode, 'code')}
                >
                  {copiedKey === 'code' ? <Check className="size-4" /> : <Copy className="size-4" />}
                  {t('copy')}
                </Button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => handleIssueRecoveryCode(true)}
            >
              <RefreshCw className="size-3.5" />
              {t('generateRecoveryCodeBtn')}
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="password"
              autoComplete="off"
              placeholder={t('customRecoveryPlaceholder')}
              value={customRecovery}
              onChange={(e) => setCustomRecovery(e.target.value)}
              className="flex-1 min-w-[200px]"
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || customRecovery.trim().length < 8}
              onClick={() => handleIssueRecoveryCode(false)}
            >
              {t('saveCustomRecoveryCodeBtn')}
            </Button>
          </div>
        </div>

        {/* 3. One-Time Other-Phone Login Code (15 minutes) */}
        <div className="space-y-3 rounded-xl border border-primary/25 bg-primary/5 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Smartphone className="size-4 text-primary" />
              {t('otherPhoneTransferTitle')}
            </h3>
            {status?.hasActiveTransferCode && (
              <span className="rounded-md bg-success/15 px-2 py-0.5 text-[11px] font-semibold text-success">
                {t('transferCodeActiveBadge')}
              </span>
            )}
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t('otherPhoneTransferSub')}
          </p>

          {transferCode && (
            <div className="space-y-2 rounded-lg border border-primary/35 bg-card p-3">
              <p className="text-xs font-medium text-foreground">
                {t('otherPhoneTransferReady', {
                  mins: transferExpiresAt
                    ? Math.max(1, Math.round((Date.parse(transferExpiresAt) - Date.now()) / 60000))
                    : 15,
                })}
              </p>
              <div className="flex items-center gap-2">
                <Input
                  readOnly
                  value={transferCode}
                  onFocus={(e) => e.currentTarget.select()}
                  className="font-mono text-base font-bold tracking-widest"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => copyText(transferCode, 'transfer')}
                >
                  {copiedKey === 'transfer' ? <Check className="size-4" /> : <Copy className="size-4" />}
                  {t('copy')}
                </Button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={busy}
              onClick={handleIssueTransferCode}
            >
              <Smartphone className="size-3.5" />
              {t('generateTransferCodeBtn')}
            </Button>
          </div>
        </div>

        {/* 4. Private 1-Click Admin Bookmark Link */}
        <div className="space-y-3 rounded-xl border border-border p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Link2 className="size-4 text-primary" />
            {t('adminQuickAccessTitle')}
          </h3>
          <p className="text-xs text-muted-foreground">{t('adminQuickAccessSub')}</p>

          {isPreviewOrigin && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-[11px] leading-relaxed text-amber-900">
              {t('previewLinkOriginNote')}
            </div>
          )}

          {generatedLink && (
            <div className="flex items-center gap-2">
              <Input
                readOnly
                value={generatedLink}
                onFocus={(e) => e.currentTarget.select()}
                className="font-mono text-xs"
              />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => copyText(generatedLink, 'link')}
              >
                {copiedKey === 'link' ? <Check className="size-4" /> : <Copy className="size-4" />}
                {t('copy')}
              </Button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={handleCreateAdminLink}
            >
              <Link2 className="size-3.5" />
              {t('copyAdminQuickLink')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={handleRevokeAll}
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <ShieldOff className="size-3.5" />
              {t('revokeAllAdminAccess')}
            </Button>
          </div>
        </div>

        <div className="flex justify-end">
          <Button type="button" onClick={onClose}>
            {t('close')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
