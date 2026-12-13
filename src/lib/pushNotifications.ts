import { apiFetch } from './api.tsx';
import type { Role } from '../shared/types.ts';

function urlBase64ToUint8Array(base64String: string): ArrayBuffer {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray.buffer;
}

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function isStandaloneApp(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent || '');
}

export function isIosBrowserNeedsInstallForPush(): boolean {
  return isIosDevice() && !isStandaloneApp();
}

export function isEmbeddedIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

async function getReadyRegistration(timeoutMs = 4000): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing?.active) return existing;
    const ready = await Promise.race<ServiceWorkerRegistration | null>([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), timeoutMs)),
    ]);
    return ready;
  } catch {
    return null;
  }
}

export async function getExistingPushSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) return null;
  const reg = await getReadyRegistration(2500);
  if (!reg?.pushManager) return null;
  try {
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function subscribeDevicePush(opts: {
  role?: Role;
  lang: 'am' | 'ar' | 'en';
}): Promise<{
  ok: boolean;
  reason?: 'unsupported' | 'ios_install_required' | 'iframe_blocked' | 'denied' | 'sw_unavailable' | 'failed';
}> {
  if (isIosBrowserNeedsInstallForPush()) {
    return { ok: false, reason: 'ios_install_required' };
  }
  if (!isPushSupported()) {
    return { ok: false, reason: 'unsupported' };
  }

  let perm = Notification.permission;
  if (perm === 'default') {
    try {
      perm = await Notification.requestPermission();
    } catch {
      perm = Notification.permission;
    }
  }
  if (perm !== 'granted') {
    return { ok: false, reason: isEmbeddedIframe() ? 'iframe_blocked' : 'denied' };
  }

  const reg = await getReadyRegistration(5000);
  if (!reg?.pushManager) {
    return { ok: false, reason: 'sw_unavailable' };
  }

  try {
    const { publicKey } = await apiFetch<{ publicKey: string }>('/api/push/vapid-public-key');
    if (!publicKey) return { ok: false, reason: 'failed' };
    const appServerKey = urlBase64ToUint8Array(publicKey);

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey,
      });
    } else {
      try {
        await apiFetch('/api/push/subscribe', {
          method: 'POST',
          role: opts.role,
          body: JSON.stringify({ subscription: sub.toJSON(), lang: opts.lang }),
        });
        return { ok: true };
      } catch {
        // Re-subscribe cleanly if VAPID key changed
        await sub.unsubscribe().catch(() => false);
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: appServerKey,
        });
      }
    }

    await apiFetch('/api/push/subscribe', {
      method: 'POST',
      role: opts.role,
      body: JSON.stringify({ subscription: sub.toJSON(), lang: opts.lang }),
    });
    return { ok: true };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

export async function syncExistingPushSubscription(opts: {
  role?: Role;
  lang: 'am' | 'ar' | 'en';
}): Promise<boolean> {
  if (!isPushSupported() || Notification.permission !== 'granted') return false;
  const reg = await getReadyRegistration(2500);
  if (!reg?.pushManager) return false;
  try {
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const { publicKey } = await apiFetch<{ publicKey: string }>('/api/push/vapid-public-key');
      if (!publicKey) return false;
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }
    await apiFetch('/api/push/subscribe', {
      method: 'POST',
      role: opts.role,
      body: JSON.stringify({ subscription: sub.toJSON(), lang: opts.lang }),
    });
    return true;
  } catch {
    return false;
  }
}

export async function unsubscribeDevicePush(): Promise<void> {
  const sub = await getExistingPushSubscription();
  if (!sub) return;
  await apiFetch('/api/push/unsubscribe', {
    method: 'POST',
    body: JSON.stringify({ endpoint: sub.endpoint }),
  }).catch(() => {});
  await sub.unsubscribe().catch(() => {});
}

export async function sendDeviceTestPush(): Promise<boolean> {
  const sub = await getExistingPushSubscription();
  if (!sub) return false;
  const res = await apiFetch<{ ok: boolean }>('/api/push/test', {
    method: 'POST',
    body: JSON.stringify({ endpoint: sub.endpoint }),
  });
  return Boolean(res?.ok);
}
