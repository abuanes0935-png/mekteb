import React, { useState } from 'react';
import { CheckCircle2, KeyRound, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { Button, Field, Input, Modal } from './ui.tsx';
import { useAppData, useToast } from '../lib/api.tsx';
import { useE2ee } from '../lib/e2eeContext.tsx';
import { useI18n } from '../lib/i18n.tsx';

export function E2eeVaultModal({
  open,
  onClose,
  onOpenAdminSecurity,
  passwordResetHref,
}: {
  open: boolean;
  onClose: () => void;
  onOpenAdminSecurity?: () => void;
  passwordResetHref?: string;
}) {
  const { t } = useI18n();
  const { data } = useAppData();
  const {
    fingerprint,
    peerKeys,
    serverBackup,
    hasKeyMismatchWithBackup,
    savePassphraseBackup,
    restoreFromBackup,
    refreshKeys,
  } = useE2ee();
  const toast = useToast();

  const [backupPass, setBackupPass] = useState('');
  const [restorePass, setRestorePass] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSaveBackup(e: React.FormEvent) {
    e.preventDefault();
    if (backupPass.length < 8) {
      toast.error(t('passphraseTooShort'));
      return;
    }
    setBusy(true);
    try {
      await savePassphraseBackup(backupPass);
      setBackupPass('');
      toast.success(t('e2eeBackupSaved'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRestoreBackup(e: React.FormEvent) {
    e.preventDefault();
    if (!restorePass) return;
    setBusy(true);
    try {
      await restoreFromBackup(restorePass);
      setRestorePass('');
      toast.success(t('e2eeBackupRestored'));
    } catch {
      toast.error(t('e2eeRestoreFailed'));
    } finally {
      setBusy(false);
    }
  }

  const activePeers = (data?.people ?? []).filter((p) => peerKeys[p.id]);

  return (
    <Modal open={open} onClose={onClose} title={t('e2eeVaultTitle')}>
      <div className="space-y-5">
        <div className="rounded-xl border border-primary/25 bg-primary/5 p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-sm font-semibold text-primary">
              <ShieldCheck className="size-4" />
              {t('e2eeActiveBadge')}
            </span>
            <span className="rounded bg-primary/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-primary">
              ECDH P-256 · AES-GCM-256
            </span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">{t('e2eeVaultDesc')}</p>
          <div className="mt-3 rounded-lg border border-border bg-card px-3 py-2">
            <p className="text-[11px] font-medium text-muted-foreground">{t('yourKeyFingerprint')}</p>
            <p className="mt-0.5 font-mono text-sm font-bold tracking-wider text-foreground">
              {fingerprint || '…'}
            </p>
          </div>
        </div>

        {hasKeyMismatchWithBackup && serverBackup && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-foreground">
            {t('e2eeNewDeviceNotice')}
          </div>
        )}

        {serverBackup && (
          <form onSubmit={handleRestoreBackup} className="space-y-3 rounded-xl border border-border p-4">
            <div className="flex items-center justify-between">
              <h4 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <KeyRound className="size-4 text-primary" />
                {t('restoreE2eeBackup')}
              </h4>
              <span className="font-mono text-[11px] text-muted-foreground">
                {serverBackup.fingerprint}
              </span>
            </div>
            <Field label={t('recoveryPassphrase')}>
              <Input
                type="password"
                value={restorePass}
                onChange={(e) => setRestorePass(e.target.value)}
                placeholder="••••••••"
                required
              />
            </Field>
            <Button type="submit" variant="outline" disabled={busy}>
              <KeyRound className="size-4" />
              {t('restoreKeyBtn')}
            </Button>
          </form>
        )}

        <form onSubmit={handleSaveBackup} className="space-y-3 rounded-xl border border-border p-4">
          <h4 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Lock className="size-4 text-primary" />
            {t('backupE2eeKey')}
          </h4>
          <p className="text-xs text-muted-foreground">{t('backupE2eeKeyDesc')}</p>
          <Field label={t('recoveryPassphrase')}>
            <Input
              type="password"
              value={backupPass}
              onChange={(e) => setBackupPass(e.target.value)}
              placeholder="8+ chars"
              minLength={8}
              required
            />
          </Field>
          <Button type="submit" disabled={busy}>
            <Lock className="size-4" />
            {t('saveEncryptedBackup')}
          </Button>
        </form>

        <div className="space-y-2 rounded-xl border border-border p-4">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold text-foreground">
              {t('verifiedTeamKeys')} ({activePeers.length})
            </h4>
            <button
              type="button"
              onClick={() => void refreshKeys()}
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              <RefreshCw className="size-3" />
              {t('refresh')}
            </button>
          </div>
          {activePeers.length === 0 ? (
            <p className="text-xs text-muted-foreground">—</p>
          ) : (
            <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
              {activePeers.map((p) => {
                const rec = peerKeys[p.id];
                return (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-muted/40 px-2.5 py-1.5 text-xs"
                  >
                    <span className="flex items-center gap-1.5 truncate font-medium text-foreground">
                      <CheckCircle2 className="size-3.5 shrink-0 text-primary" />
                      <span className="truncate">{p.full_name || p.email}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                      {rec.fingerprint}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {(onOpenAdminSecurity || passwordResetHref) && (
          <div className="border-t border-border pt-3">
            {onOpenAdminSecurity ? (
              <Button
                type="button"
                variant="outline"
                className="w-full justify-center"
                onClick={() => {
                  onClose();
                  onOpenAdminSecurity();
                }}
              >
                <KeyRound className="size-4 text-primary" />
                {t('adminSecurityCenter')}
              </Button>
            ) : passwordResetHref ? (
              <a
                href={passwordResetHref}
                onClick={onClose}
                className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:bg-muted"
              >
                <KeyRound className="size-4 text-primary" />
                {t('newPassword')}
              </a>
            ) : null}
          </div>
        )}
      </div>
    </Modal>
  );
}
