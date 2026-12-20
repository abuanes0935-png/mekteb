import { useEffect, useState } from 'react';
import { Bell, BellOff, BellRing, Check, Download, ExternalLink, RefreshCw, Send, Smartphone, WifiOff, X } from 'lucide-react';
import { getStoredToken, useToast } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import {
  flushOfflineOutbox,
  onOfflineSyncComplete,
  useOfflineSyncState,
} from '../lib/offlineStore.ts';
import {
  getExistingPushSubscription,
  isIosBrowserNeedsInstallForPush,
  isPushSupported,
  sendDeviceTestPush,
  subscribeDevicePush,
  syncExistingPushSubscription,
  unsubscribeDevicePush,
} from '../lib/pushNotifications.ts';
import { usePWAInstall } from '../lib/usePWAInstall.ts';
import type { Role } from '../shared/types.ts';

export function PWAInstallButton({
  tone = 'light',
  compact = false,
}: {
  tone?: 'light' | 'dark';
  compact?: boolean;
}) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const { t } = useI18n();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  async function handleClick() {
    if (isInstallable) {
      const ok = await install();
      if (!ok) return;
      return;
    }
    setShowGuide(true);
  }

  const btnClasses =
    tone === 'dark'
      ? 'inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-lg border border-[#F0CE68]/45 bg-white/12 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/20'
      : 'inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-lg border border-[#C89B26]/35 bg-[#FDF8EA] px-3 py-1.5 text-xs font-semibold text-[#8C6308] transition-colors hover:bg-[#F7EED2]';

  return (
    <>
      <button type="button" onClick={handleClick} className={btnClasses}>
        <Download className="size-3.5 shrink-0" />
        <span>{compact ? t('installAppShort') : t('installApp')}</span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/55 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 text-foreground shadow-lift">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Smartphone className="size-5" />
                </span>
                <h3 className="font-display text-lg font-semibold">{t('installAppTitle')}</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close"
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              {isIOS ? t('installAppGuideIOS') : t('installAppGuideBrowser')}
            </p>
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full rounded-xl bg-[#0284C7] py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#0369A1]"
            >
              {t('close')}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function PushAlertsButton({
  tone = 'light',
  compact = false,
  role,
}: {
  tone?: 'light' | 'dark';
  compact?: boolean;
  role?: Role;
}) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [iosGuideOpen, setIosGuideOpen] = useState(false);
  const [blockedGuideKind, setBlockedGuideKind] = useState<'denied' | 'iframe' | null>(null);
  const supported = isPushSupported() || isIosBrowserNeedsInstallForPush();

  useEffect(() => {
    let active = true;
    async function init() {
      const sub = await getExistingPushSubscription();
      if (!active) return;
      if (sub) {
        setSubscribed(true);
        void syncExistingPushSubscription({ role, lang });
      } else if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        const synced = await syncExistingPushSubscription({ role, lang });
        if (active && synced) setSubscribed(true);
      } else {
        setSubscribed(false);
      }
    }
    void init();
    return () => {
      active = false;
    };
  }, [role, lang]);

  // Auto-enable push notifications the moment user switches browser site permission to Allow and returns
  useEffect(() => {
    if (!blockedGuideKind) return;
    let active = true;

    const tryAutoSubscribe = async () => {
      if (!active || typeof Notification === 'undefined') return;
      if (Notification.permission === 'granted') {
        const res = await subscribeDevicePush({ role, lang });
        if (active && res.ok) {
          setSubscribed(true);
          setBlockedGuideKind(null);
          toast.success(t('pushEnabledToast'));
        }
      }
    };

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void tryAutoSubscribe();
      }
    };

    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    let permStatus: PermissionStatus | null = null;
    if (typeof navigator !== 'undefined' && 'permissions' in navigator) {
      navigator.permissions
        .query({ name: 'notifications' as PermissionName })
        .then((status) => {
          if (!active) return;
          permStatus = status;
          status.onchange = () => {
            void tryAutoSubscribe();
          };
        })
        .catch(() => {});
    }

    return () => {
      active = false;
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      if (permStatus) permStatus.onchange = null;
    };
  }, [blockedGuideKind, role, lang, toast, t]);

  if (!supported) {
    return null;
  }

  async function handleEnableOrOpen(fromRetry = false) {
    if (subscribed) {
      setPanelOpen(true);
      return;
    }
    if (isIosBrowserNeedsInstallForPush()) {
      setIosGuideOpen(true);
      return;
    }
    setBusy(true);
    try {
      const res = await subscribeDevicePush({ role, lang });
      if (res.ok) {
        setSubscribed(true);
        setBlockedGuideKind(null);
        toast.success(t('pushEnabledToast'));
        void sendDeviceTestPush().catch(() => {});
      } else if (res.reason === 'ios_install_required') {
        setIosGuideOpen(true);
      } else if (res.reason === 'iframe_blocked') {
        setBlockedGuideKind('iframe');
      } else if (res.reason === 'denied') {
        setBlockedGuideKind('denied');
        if (fromRetry) {
          toast.error(t('pushStillBlockedToast'));
        }
      } else {
        toast.error(t('pushEnableErrorToast'));
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleTestPush() {
    setBusy(true);
    try {
      const ok = await sendDeviceTestPush();
      if (ok) {
        toast.success(t('pushTestSentToast'));
      } else {
        toast.error(t('pushEnableErrorToast'));
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleDisable() {
    setBusy(true);
    try {
      await unsubscribeDevicePush();
      setSubscribed(false);
      setPanelOpen(false);
      toast.success(t('pushDisabledToast'));
    } finally {
      setBusy(false);
    }
  }

  const btnClasses = subscribed
    ? tone === 'dark'
      ? 'inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-lg border border-emerald-300/45 bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500/30'
      : 'inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100'
    : tone === 'dark'
      ? 'inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-lg border border-[#F0CE68]/50 bg-[#F0CE68]/15 px-3 py-1.5 text-xs font-semibold text-[#F0CE68] transition-colors hover:bg-[#F0CE68]/25'
      : 'inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-lg border border-[#C89B26]/40 bg-[#FDF8EA] px-3 py-1.5 text-xs font-semibold text-[#8C6308] transition-colors hover:bg-[#F7EED2]';

  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() => void handleEnableOrOpen(false)}
        className={btnClasses}
        title={subscribed ? t('pushActiveLabel') : t('enablePushBtn')}
      >
        {subscribed ? (
          <BellRing className="size-3.5 shrink-0" />
        ) : (
          <Bell className="size-3.5 shrink-0" />
        )}
        <span>
          {compact
            ? subscribed
              ? t('pushActiveShort')
              : t('enablePushShort')
            : subscribed
              ? t('pushActiveLabel')
              : t('enablePushBtn')}
        </span>
      </button>

      {panelOpen && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/55 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 text-foreground shadow-lift">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex size-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                  <Check className="size-5" />
                </span>
                <h3 className="font-display text-lg font-semibold">{t('pushModalTitle')}</h3>
              </div>
              <button
                type="button"
                onClick={() => setPanelOpen(false)}
                aria-label="Close"
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              {t('pushModalDesc')}
            </p>
            <div className="mt-5 flex flex-col gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleTestPush}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0284C7] py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#0369A1] disabled:opacity-60"
              >
                <Send className="size-4" />
                {t('pushTestBtn')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleDisable}
                className="w-full rounded-xl border border-border py-2 text-xs font-semibold text-destructive hover:bg-destructive/10 disabled:opacity-60"
              >
                {t('pushTurnOffBtn')}
              </button>
            </div>
          </div>
        </div>
      )}

      {iosGuideOpen && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/55 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 text-foreground shadow-lift">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex size-10 items-center justify-center rounded-xl bg-sky-50 text-[#0284C7]">
                  <Smartphone className="size-5" />
                </span>
                <h3 className="font-display text-lg font-semibold">{t('pushIosInstallTitle')}</h3>
              </div>
              <button
                type="button"
                onClick={() => setIosGuideOpen(false)}
                aria-label="Close"
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              {t('pushIosInstallBody')}
            </p>
            <button
              type="button"
              onClick={() => setIosGuideOpen(false)}
              className="mt-5 w-full rounded-xl bg-[#0284C7] py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#0369A1]"
            >
              {t('close')}
            </button>
          </div>
        </div>
      )}

      {blockedGuideKind && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/55 p-4">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 text-foreground shadow-lift">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                  <BellOff className="size-5" />
                </span>
                <h3 className="font-display text-lg font-semibold">{t('pushBlockedTitle')}</h3>
              </div>
              <button
                type="button"
                onClick={() => setBlockedGuideKind(null)}
                aria-label="Close"
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>
            <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-muted-foreground">
              {blockedGuideKind === 'iframe' ? t('pushBlockedIframeBody') : t('pushBlockedSettingsBody')}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setBlockedGuideKind(null)}
                className="inline-flex h-10 items-center rounded-xl border border-[#0284C7]/35 bg-white px-4 text-xs font-semibold text-[#0F1D36] transition-colors hover:border-[#0284C7]/70 hover:bg-[#E0F2FE]/65 hover:text-[#0369A1]"
              >
                {t('close')}
              </button>
              {blockedGuideKind === 'iframe' ? (
                <a
                  href={typeof window !== 'undefined' ? window.location.href : '/'}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setBlockedGuideKind(null)}
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#0284C7] px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-[#0369A1]"
                >
                  <ExternalLink className="size-3.5" />
                  {t('pushBlockedOpenNewTab')}
                </a>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleEnableOrOpen(true)}
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#0284C7] px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-[#0369A1] disabled:opacity-60"
                >
                  <RefreshCw className={`size-3.5 ${busy ? 'animate-spin' : ''}`} />
                  {t('pushRetryCheckBtn')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function OfflineIndicator() {
  const { isOnline, pendingCount, syncing } = useOfflineSyncState();
  const { t } = useI18n();
  const toast = useToast();

  useEffect(() => {
    return onOfflineSyncComplete(({ synced, failed }) => {
      if (synced > 0) {
        toast.success(t('offlineSyncDoneToast').replace('{n}', String(synced)));
      }
      if (failed > 0) {
        toast.error(t('offlineSyncPartialToast').replace('{n}', String(failed)));
      }
    });
  }, [t, toast]);

  if (isOnline && pendingCount === 0 && !syncing) return null;

  if (!isOnline) {
    return (
      <div className="fixed bottom-20 left-4 z-[95] flex max-w-[92vw] items-center gap-2 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white shadow-lift md:bottom-4">
        <WifiOff className="size-3.5 shrink-0 animate-pulse" />
        <span className="leading-snug">
          {t('offlineModeBanner')}
          {pendingCount > 0 ? ` (${t('offlinePendingCount').replace('{n}', String(pendingCount))})` : ''}
        </span>
      </div>
    );
  }

  return (
    <button
      type="button"
      disabled={syncing}
      onClick={() => void flushOfflineOutbox(getStoredToken)}
      className="fixed bottom-20 left-4 z-[95] flex cursor-pointer items-center gap-2 rounded-xl bg-sky-700 px-3.5 py-2 text-xs font-semibold text-white shadow-lift transition-colors hover:bg-sky-800 disabled:opacity-80 md:bottom-4"
    >
      <RefreshCw className={`size-3.5 shrink-0 ${syncing ? 'animate-spin' : ''}`} />
      <span>
        {syncing
          ? t('offlineSyncingNow')
          : t('offlineSyncNowBtn').replace('{n}', String(pendingCount))}
      </span>
    </button>
  );
}

