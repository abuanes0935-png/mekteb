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

interface SwFetchEvent extends SwExtendableEvent {
  request: Request;
  respondWith: (response: Promise<Response> | Response) => void;
}

interface SwMessageEvent extends SwExtendableEvent {
  data?: { type?: string; urls?: string[] } | null;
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

const SHELL_CACHE = 'alfalah-shell-v4';
const RUNTIME_CACHE = 'alfalah-runtime-v4';
const FONTS_CACHE = 'alfalah-fonts-v4';
const API_CACHE = 'alfalah-api-v4';
const ACTIVE_CACHES = new Set([SHELL_CACHE, RUNTIME_CACHE, FONTS_CACHE, API_CACHE]);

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

function isCacheableApiPath(pathname: string): boolean {
  if (!pathname.startsWith('/api/')) return false;
  const blockedPrefixes = [
    '/api/health',
    '/api/live/relay',
    '/api/live/public/relay',
    '/api/live/signal',
    '/api/live/public/signal',
    '/api/live/captions',
    '/api/live/ws',
    '/api/support-call',
    '/api/push/',
    '/api/auth/',
    '/api/ai/',
    '/api/adhkar/stream',
    '/api/adhkar/item-audio',
    '/api/quran/coach-clip',
    '/api/quran/coach-tts',
    '/api/quran/phrase-audio',
    '/api/quran/study-call-tts',
    '/api/nooraniya/audio',
    '/api/kitab/audio',
  ];
  return !blockedPrefixes.some((p) => pathname.startsWith(p));
}

function isStaticAssetPath(pathname: string): boolean {
  return /\.(?:js|mjs|cjs|css|png|jpg|jpeg|webp|gif|svg|ico|woff|woff2|ttf|otf|pdf|mp3|m4a|ogg|wav|json|webmanifest)$/i.test(
    pathname
  );
}

async function fetchWithTimeout(request: Request, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function cacheInBatches(cache: Cache, urls: string[], batchSize = 10): Promise<void> {
  for (let i = 0; i < urls.length; i += batchSize) {
    const batch = urls.slice(i, i + batchSize);
    await Promise.allSettled(
      batch.map(async (url) => {
        try {
          const resp = await fetch(url, { cache: 'no-cache' });
          if (resp.ok && resp.status === 200) {
            await cache.put(url, resp);
          }
        } catch {
          // ignore individual asset failure
        }
      })
    );
  }
}

self.addEventListener('install', (event: SwExtendableEvent) => {
  void self.skipWaiting();
  const manifestUrls = precacheEntries
    .map((entry) => (typeof entry === 'string' ? entry : entry?.url))
    .filter((u): u is string => Boolean(u && !u.endsWith('.map')));
  const coreUrls = Array.from(new Set(['/', ...manifestUrls]));
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cacheInBatches(cache, coreUrls, 10))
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
            .filter((k) => k.startsWith('alfalah-') && !ACTIVE_CACHES.has(k))
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
      .catch(() => self.clients.claim())
  );
});

self.addEventListener('message', (event: SwMessageEvent) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'SKIP_WAITING') {
    void self.skipWaiting();
    return;
  }
  if (data.type === 'PREFETCH_OFFLINE_PACK' && Array.isArray(data.urls)) {
    const safeUrls = data.urls
      .filter((u): u is string => typeof u === 'string' && u.startsWith('/') && !u.startsWith('//'))
      .slice(0, 30);
    if (safeUrls.length === 0) return;
    event.waitUntil(
      Promise.all([
        caches.open(SHELL_CACHE).then((c) =>
          cacheInBatches(
            c,
            safeUrls.filter((u) => !u.startsWith('/api/')),
            4
          )
        ),
        caches.open(API_CACHE).then((c) =>
          cacheInBatches(
            c,
            safeUrls.filter((u) => u.startsWith('/api/') && isCacheableApiPath(u.split('?')[0])),
            4
          )
        ),
      ]).catch(() => undefined)
    );
  }
});

self.addEventListener('fetch', (event: SwFetchEvent) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  // Bypass Range and media streaming requests so audio/video playback is never aborted by SW timeouts
  if (req.headers.has('range') || req.destination === 'audio' || req.destination === 'video') return;

  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Google Fonts: CacheFirst for crisp Amharic/Arabic/Latin offline typography
  if (
    url.origin === 'https://fonts.googleapis.com' ||
    url.origin === 'https://fonts.gstatic.com'
  ) {
    event.respondWith(
      caches.open(FONTS_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        try {
          const resp = await fetch(req);
          if (resp.ok || resp.type === 'opaque') {
            void cache.put(req, resp.clone());
          }
          return resp;
        } catch {
          return cached || new Response('', { status: 504 });
        }
      })
    );
    return;
  }

  // Only intercept same-origin requests for shell, API, and assets
  if (url.origin !== self.location.origin) return;

  // Never intercept service worker, HMR, or WebSocket upgrade endpoints
  if (
    url.pathname.startsWith('/ws/') ||
    url.pathname.startsWith('/@vite') ||
    url.pathname.startsWith('/@react-refresh') ||
    url.pathname === '/sw.js' ||
    url.pathname === '/dev-sw.js'
  ) {
    return;
  }

  // 1. SPA HTML Navigation requests -> NetworkFirst with instant cached SPA shell fallback
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const shellCache = await caches.open(SHELL_CACHE);
        try {
          const resp = await fetchWithTimeout(req, 4500);
          if (resp.ok && resp.status === 200) {
            void shellCache.put(url.pathname, resp.clone());
            if (url.pathname === '/') {
              void shellCache.put('/', resp.clone());
            }
          }
          return resp;
        } catch {
          return (
            (await shellCache.match(url.pathname)) ||
            (await shellCache.match('/')) ||
            (await shellCache.match('/index.html')) ||
            new Response(
              '<!doctype html><html lang="am"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Al-Falah Center (Offline)</title></head><body style="font-family:sans-serif;text-align:center;padding:48px 20px;background:#fdfbf6;color:#1b3a34"><h1>አል-ፈላህ ማዕከል</h1><p>ኢንተርኔት አልተገኘም። እባክዎ ኢንተርኔት ሲመለስ እንደገና ይሞክሩ።</p><button onclick="location.reload()" style="margin-top:16px;padding:10px 20px;border:0;border-radius:10px;background:#1b3a34;color:#fff;font-size:15px">እንደገና ሞክር / Retry</button></body></html>',
              { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
            )
          );
        }
      })()
    );
    return;
  }

  // 2. Cacheable GET /api/* -> NetworkFirst (5s timeout) with cached JSON fallback
  if (url.pathname.startsWith('/api/')) {
    if (!isCacheableApiPath(url.pathname)) return;
    event.respondWith(
      caches.open(API_CACHE).then(async (cache) => {
        try {
          const resp = await fetchWithTimeout(req, 5000);
          if (resp.ok && resp.status === 200) {
            const ct = (resp.headers.get('content-type') || '').toLowerCase();
            if (ct.includes('application/json')) {
              void cache.put(req, resp.clone());
            }
          }
          return resp;
        } catch {
          const cached = await cache.match(req);
          if (cached) return cached;
          return new Response(
            JSON.stringify({ error: 'OFFLINE_NO_CACHE', offline: true }),
            {
              status: 503,
              headers: { 'Content-Type': 'application/json' },
            }
          );
        }
      })
    );
    return;
  }

  // 3. Static JS/CSS/Images/Fonts/PDF/Audio -> StaleWhileRevalidate (CacheFirst for hashed bundles & media)
  if (isStaticAssetPath(url.pathname) || url.pathname.startsWith('/assets/')) {
    const isImmutableMedia =
      url.pathname.startsWith('/assets/') && !url.pathname.endsWith('.html');
    event.respondWith(
      caches.open(RUNTIME_CACHE).then(async (cache) => {
        const cached = (await cache.match(req)) || (await caches.match(req));
        const networkPromise = fetch(req)
          .then((resp) => {
            if (resp.ok && resp.status === 200) {
              void cache.put(req, resp.clone());
            }
            return resp;
          })
          .catch(() => null);

        if (cached && isImmutableMedia) {
          void networkPromise;
          return cached;
        }
        if (cached) {
          void networkPromise;
          return cached;
        }
        const net = await networkPromise;
        return net || new Response('', { status: 504 });
      })
    );
    return;
  }

  // 4. Dev-mode ES modules (/src/*) -> NetworkFirst with runtime cache fallback so dev offline reloads work too
  if (url.pathname.startsWith('/src/') || url.pathname.startsWith('/node_modules/')) {
    event.respondWith(
      caches.open(RUNTIME_CACHE).then(async (cache) => {
        try {
          const resp = await fetchWithTimeout(req, 5000);
          if (resp.ok && resp.status === 200) {
            void cache.put(req, resp.clone());
          }
          return resp;
        } catch {
          return (await cache.match(req)) || new Response('', { status: 504 });
        }
      })
    );
  }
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
