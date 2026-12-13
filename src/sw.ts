interface SwPreCacheEntry {
  url: string;
  revision?: string | null;
}

interface SwWindowClient {
  url: string;
  focused?: boolean;
  focus: () => Promise<SwWindowClient>;
  navigate?: (url: string) => Promise<SwWindowClient | null>;
}

interface SwExtendableEvent extends Event {
  waitUntil: (promise: Promise<unknown>) => void;
}

interface SwPushMessageData {
  text: () => string;
  json: () => unknown;
}

interface SwPushEvent extends SwExtendableEvent {
  data?: SwPushMessageData | null;
}

interface SwNotificationActionEvent extends SwExtendableEvent {
  notification: Notification & { data?: { url?: string } };
  action?: string;
}

interface SwGlobalScope {
  __WB_MANIFEST?: Array<SwPreCacheEntry | string>;
  location: Location;
  skipWaiting: () => Promise<void>;
  clients: {
    claim: () => Promise<void>;
    matchAll: (opts?: { type?: string; includeUncontrolled?: boolean }) => Promise<SwWindowClient[]>;
    openWindow: (url: string) => Promise<SwWindowClient | null>;
  };
  registration: ServiceWorkerRegistration;
  addEventListener: (type: string, listener: (event: any) => void) => void;
}

declare const self: SwGlobalScope;

const CACHE_NAME = 'alfalah-shell-v2';

const rawManifest = self.__WB_MANIFEST;
const precacheEntries = Array.isArray(rawManifest) ? rawManifest : [];

function sanitizeRelativeUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (!trimmed || !trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return '/';
  }
  return trimmed;
}

self.addEventListener('install', (event: SwExtendableEvent) => {
  void self.skipWaiting();
  if (precacheEntries.length === 0) return;
  const urls = precacheEntries
    .map((entry) => (typeof entry === 'string' ? entry : entry?.url))
    .filter((u): u is string => Boolean(u && !u.endsWith('.map')));
  if (urls.length === 0) return;
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          urls.slice(0, 60).map((url) =>
            cache.add(url).catch(() => undefined)
          )
        )
      )
      .catch(() => undefined)
  );
});

self.addEventListener('activate', (event: SwExtendableEvent) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME && k.startsWith('alfalah-shell'))
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
      .catch(() => self.clients.claim())
  );
});

self.addEventListener('push', (event: SwPushEvent) => {
  let payload: {
    title?: string;
    body?: string;
    url?: string;
    tag?: string;
    icon?: string;
    badge?: string;
    urgent?: boolean;
  } = {};

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = parsed as typeof payload;
      }
    } catch {
      try {
        payload = { body: event.data.text() };
      } catch {
        payload = {};
      }
    }
  }

  const title = (payload.title || 'Al-Falah Center · አል-ፈላህ ማዕከል').slice(0, 120);
  const body = (payload.body || 'አዲስ ማሳወቂያ ደርሶታል።').slice(0, 260);
  const targetUrl = sanitizeRelativeUrl(payload.url);

  const notificationOptions: NotificationOptions & {
    vibrate?: number[];
    renotify?: boolean;
  } = {
    body,
    icon: payload.icon || '/pwa-192x192.png',
    badge: payload.badge || '/pwa-192x192.png',
    tag: payload.tag || 'alfalah-push',
    renotify: true,
    requireInteraction: Boolean(payload.urgent),
    vibrate: [200, 100, 200],
    data: { url: targetUrl },
  };

  event.waitUntil(self.registration.showNotification(title, notificationOptions));
});

self.addEventListener('notificationclick', (event: SwNotificationActionEvent) => {
  event.notification.close();
  const targetPath = sanitizeRelativeUrl(event.notification?.data?.url);
  const fullTargetUrl = new URL(targetPath, self.location.origin).toString();

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (clientList) => {
        for (const client of clientList) {
          if (client.url.startsWith(self.location.origin)) {
            if (typeof client.navigate === 'function') {
              await client.navigate(fullTargetUrl).catch(() => undefined);
            }
            return client.focus();
          }
        }
        return self.clients.openWindow(fullTargetUrl);
      })
      .catch(() => undefined)
  );
});
