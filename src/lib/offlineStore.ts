import { useEffect, useState } from 'react';
import type { Role } from '../shared/types.ts';

const DB_NAME = 'alfalah_offline_db';
const DB_VERSION = 1;
const STORE_API_CACHE = 'api_cache';
const STORE_OUTBOX = 'outbox';
const LS_CACHE_PREFIX = 'alfalah_off_cache:';
const LS_OUTBOX_KEY = 'alfalah_off_outbox_v1';

export interface CachedApiEntry<T = unknown> {
  key: string;
  data: T;
  savedAt: number;
}

export interface OfflineMutationItem {
  id: string;
  url: string;
  method: string;
  body?: string;
  role?: Role;
  createdAt: number;
  retries: number;
  dedupeKey?: string;
  /** SHA-256 fingerprint of the exact bearer token that created this mutation. */
  authTokenFingerprint?: string | null;
}

export interface OfflineSyncState {
  isOnline: boolean;
  pendingCount: number;
  syncing: boolean;
  lastSyncedAt: number | null;
}

type OfflineListener = (state: OfflineSyncState) => void;
type SyncCompleteListener = (result: { synced: number; failed: number; remaining: number }) => void;

const listeners = new Set<OfflineListener>();
const syncCompleteListeners = new Set<SyncCompleteListener>();

let dbPromise: Promise<IDBDatabase | null> | null = null;
let flushing = false;
let stateCache: OfflineSyncState = {
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  pendingCount: 0,
  syncing: false,
  lastSyncedAt: null,
};

function emitState(patch: Partial<OfflineSyncState>): void {
  stateCache = { ...stateCache, ...patch };
  for (const fn of listeners) {
    try {
      fn(stateCache);
    } catch {
      // ignore listener error
    }
  }
}

export function subscribeOfflineState(fn: OfflineListener): () => void {
  listeners.add(fn);
  fn(stateCache);
  return () => {
    listeners.delete(fn);
  };
}

export function onOfflineSyncComplete(fn: SyncCompleteListener): () => void {
  syncCompleteListeners.add(fn);
  return () => {
    syncCompleteListeners.delete(fn);
  };
}

export function getOfflineSyncState(): OfflineSyncState {
  return stateCache;
}

export function isBrowserOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

export function isNetworkLikeError(err: unknown): boolean {
  if (!isBrowserOnline()) return true;
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return (
    err.name === 'TypeError' ||
    err.name === 'AbortError' ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('api_unavailable') ||
    msg.includes('timeout')
  );
}

export function shouldCacheApiGet(path: string): boolean {
  const clean = path.split('?')[0];
  if (!clean.startsWith('/api/')) return false;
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
  ];
  return !blockedPrefixes.some((p) => clean.startsWith(p));
}

export function shouldQueueApiMutation(
  path: string,
  method: string | undefined,
  body: BodyInit | null | undefined
): boolean {
  const upper = (method || 'GET').toUpperCase();
  if (upper === 'GET' || upper === 'HEAD' || upper === 'OPTIONS') return false;
  if (body instanceof FormData || body instanceof Blob || body instanceof ArrayBuffer) return false;
  const clean = path.split('?')[0];
  if (!clean.startsWith('/api/')) return false;
  const blockedPrefixes = [
    '/api/auth/',
    '/api/live/',
    '/api/ai/',
    '/api/push/',
    '/api/support-call/',
    '/api/public/support-call/',
    '/api/setup',
    '/api/health',
    '/api/upload',
  ];
  return !blockedPrefixes.some((p) => clean.startsWith(p));
}

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_API_CACHE)) {
          db.createObjectStore(STORE_API_CACHE, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
          db.createObjectStore(STORE_OUTBOX, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export function buildApiCacheKey(path: string, role?: Role): string {
  return `${role || 'public'}::${path}`;
}

export async function setCachedApiResponse<T>(key: string, data: T): Promise<void> {
  const entry: CachedApiEntry<T> = { key, data, savedAt: Date.now() };
  const db = await openOfflineDb();
  if (db) {
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_API_CACHE, 'readwrite');
        tx.objectStore(STORE_API_CACHE).put(entry);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
      return;
    } catch {
      // fall through to localStorage
    }
  }
  try {
    const serialized = JSON.stringify(entry);
    if (serialized.length < 400_000) {
      window.localStorage.setItem(`${LS_CACHE_PREFIX}${key}`, serialized);
    }
  } catch {
    // storage quota exceeded or restricted
  }
}

export async function getCachedApiResponse<T>(key: string): Promise<T | null> {
  const db = await openOfflineDb();
  if (db) {
    try {
      const entry = await new Promise<CachedApiEntry<T> | undefined>((resolve) => {
        const tx = db.transaction(STORE_API_CACHE, 'readonly');
        const req = tx.objectStore(STORE_API_CACHE).get(key);
        req.onsuccess = () => resolve(req.result as CachedApiEntry<T> | undefined);
        req.onerror = () => resolve(undefined);
      });
      if (entry && entry.data !== undefined) {
        return entry.data;
      }
    } catch {
      // fall through to localStorage
    }
  }
  try {
    const raw = window.localStorage.getItem(`${LS_CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedApiEntry<T>;
    return parsed?.data ?? null;
  } catch {
    return null;
  }
}

function readLsOutbox(): OfflineMutationItem[] {
  try {
    const raw = window.localStorage.getItem(LS_OUTBOX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineMutationItem[]) : [];
  } catch {
    return [];
  }
}

function writeLsOutbox(items: OfflineMutationItem[]): void {
  try {
    window.localStorage.setItem(LS_OUTBOX_KEY, JSON.stringify(items.slice(-200)));
  } catch {
    // ignore storage errors
  }
}

export async function listOfflineMutations(): Promise<OfflineMutationItem[]> {
  const db = await openOfflineDb();
  if (db) {
    try {
      const items = await new Promise<OfflineMutationItem[]>((resolve) => {
        const tx = db.transaction(STORE_OUTBOX, 'readonly');
        const req = tx.objectStore(STORE_OUTBOX).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as OfflineMutationItem[]) : []);
        req.onerror = () => resolve([]);
      });
      items.sort((a, b) => a.createdAt - b.createdAt);
      return items;
    } catch {
      // fall back
    }
  }
  return readLsOutbox().sort((a, b) => a.createdAt - b.createdAt);
}

export async function refreshOfflinePendingCount(): Promise<number> {
  const items = await listOfflineMutations();
  emitState({ pendingCount: items.length, isOnline: isBrowserOnline() });
  return items.length;
}

export async function fingerprintOfflineAuthToken(token: string | null): Promise<string | null> {
  if (!token) return null;
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Secure token fingerprinting is unavailable; authenticated offline writes are disabled.');
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function enqueueOfflineMutation(opts: {
  url: string;
  method: string;
  body?: string;
  role?: Role;
  dedupeKey?: string;
  authTokenFingerprint: string | null;
}): Promise<OfflineMutationItem> {
  const id = `mut-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const item: OfflineMutationItem = {
    id,
    url: opts.url,
    method: opts.method.toUpperCase(),
    body: opts.body,
    role: opts.role,
    createdAt: Date.now(),
    retries: 0,
    dedupeKey: opts.dedupeKey,
    authTokenFingerprint: opts.authTokenFingerprint,
  };

  const db = await openOfflineDb();
  if (db) {
    try {
      if (opts.dedupeKey) {
        const existing = await listOfflineMutations();
        const toDelete = existing.filter((e) => e.dedupeKey === opts.dedupeKey && e.authTokenFingerprint === opts.authTokenFingerprint).map((e) => e.id);
        await new Promise<void>((resolve) => {
          const tx = db.transaction(STORE_OUTBOX, 'readwrite');
          const store = tx.objectStore(STORE_OUTBOX);
          for (const oldId of toDelete) {
            store.delete(oldId);
          }
          store.put(item);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      } else {
        await new Promise<void>((resolve) => {
          const tx = db.transaction(STORE_OUTBOX, 'readwrite');
          tx.objectStore(STORE_OUTBOX).put(item);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      }
      await refreshOfflinePendingCount();
      return item;
    } catch {
      // fall through
    }
  }

  const existing = readLsOutbox().filter((e) => !opts.dedupeKey || e.dedupeKey !== opts.dedupeKey || e.authTokenFingerprint !== opts.authTokenFingerprint);
  existing.push(item);
  writeLsOutbox(existing);
  emitState({ pendingCount: existing.length, isOnline: isBrowserOnline() });
  return item;
}

async function deleteOfflineMutation(id: string): Promise<void> {
  const db = await openOfflineDb();
  if (db) {
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_OUTBOX, 'readwrite');
        tx.objectStore(STORE_OUTBOX).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
      return;
    } catch {
      // fall through
    }
  }
  writeLsOutbox(readLsOutbox().filter((e) => e.id !== id));
}

async function updateOfflineMutationRetries(item: OfflineMutationItem): Promise<void> {
  const next = { ...item, retries: item.retries + 1 };
  const db = await openOfflineDb();
  if (db) {
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_OUTBOX, 'readwrite');
        tx.objectStore(STORE_OUTBOX).put(next);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
      return;
    } catch {
      // fall through
    }
  }
  writeLsOutbox(readLsOutbox().map((e) => (e.id === item.id ? next : e)));
}

export async function flushOfflineOutbox(getToken: () => string | null): Promise<{
  synced: number;
  failed: number;
  remaining: number;
}> {
  if (flushing || !isBrowserOnline()) {
    const remaining = (await listOfflineMutations()).length;
    return { synced: 0, failed: 0, remaining };
  }
  const items = await listOfflineMutations();
  if (items.length === 0) {
    emitState({ pendingCount: 0, syncing: false, isOnline: true });
    return { synced: 0, failed: 0, remaining: 0 };
  }

  flushing = true;
  emitState({ syncing: true, pendingCount: items.length, isOnline: true });

  let synced = 0;
  let failed = 0;

  try {
    const token = getToken();
    let currentFingerprint: string | null;
    try {
      currentFingerprint = await fingerprintOfflineAuthToken(token);
    } catch {
      // Never replay authenticated mutations if the current session cannot be bound safely.
      emitState({ syncing: false });
      return { synced: 0, failed: 0, remaining: (await listOfflineMutations()).length };
    }
    for (const item of items) {
      if (!isBrowserOnline()) break;
      // Legacy queue records have no identity binding; discard them rather than risk
      // replaying one user's operation under another user's session.
      if (!Object.prototype.hasOwnProperty.call(item, 'authTokenFingerprint')) {
        await deleteOfflineMutation(item.id);
        failed += 1;
        continue;
      }
      // Keep operations for their originating session; never submit them as another user.
      if (item.authTokenFingerprint !== currentFingerprint) continue;
      const headers = new Headers();
      if (item.body !== undefined) {
        headers.set('Content-Type', 'application/json');
      }
      if (token) headers.set('Authorization', `Bearer ${token}`);
      if (item.role) headers.set('x-active-role', item.role);

      try {
        const res = await fetch(item.url, {
          method: item.method,
          headers,
          body: item.body,
        });
        if (res.ok) {
          await deleteOfflineMutation(item.id);
          synced += 1;
        } else if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
          if (res.status === 401 && !token) {
            // Keep until user logs back in
            break;
          }
          await deleteOfflineMutation(item.id);
          failed += 1;
        } else {
          await updateOfflineMutationRetries(item);
          break;
        }
      } catch {
        await updateOfflineMutationRetries(item);
        break;
      }
    }
  } finally {
    flushing = false;
  }

  const remaining = (await listOfflineMutations()).length;
  emitState({
    syncing: false,
    pendingCount: remaining,
    isOnline: isBrowserOnline(),
    ...(synced > 0 ? { lastSyncedAt: Date.now() } : {}),
  });

  if (synced > 0 || failed > 0) {
    for (const fn of syncCompleteListeners) {
      try {
        fn({ synced, failed, remaining });
      } catch {
        // ignore
      }
    }
  }
  return { synced, failed, remaining };
}

export function triggerOfflinePackPrefetch(): void {
  if (typeof window === 'undefined' || !isBrowserOnline() || !('serviceWorker' in navigator)) {
    return;
  }
  const coreUrls = [
    '/',
    '/quran',
    '/nooraniya',
    '/adhkar',
    '/kitab',
    '/live',
    '/login',
    '/api/public/website',
    '/api/public/live-stream',
  ];
  const send = (sw: ServiceWorker | null) => {
    if (!sw) return;
    try {
      sw.postMessage({ type: 'PREFETCH_OFFLINE_PACK', urls: coreUrls });
    } catch {
      // ignore
    }
  };
  if (navigator.serviceWorker.controller) {
    send(navigator.serviceWorker.controller);
    return;
  }
  void navigator.serviceWorker.ready
    .then((reg) => send(reg.active))
    .catch(() => {});
}

let listenersBound = false;
export function initOfflineRuntime(getToken: () => string | null): void {
  if (typeof window === 'undefined' || listenersBound) return;
  listenersBound = true;

  void refreshOfflinePendingCount();

  window.addEventListener('online', () => {
    emitState({ isOnline: true });
    void flushOfflineOutbox(getToken);
  });
  window.addEventListener('offline', () => {
    emitState({ isOnline: false });
  });

  window.setInterval(() => {
    if (isBrowserOnline() && stateCache.pendingCount > 0 && !flushing) {
      void flushOfflineOutbox(getToken);
    }
  }, 30_000);

  if (isBrowserOnline()) {
    window.setTimeout(() => {
      void flushOfflineOutbox(getToken);
      triggerOfflinePackPrefetch();
    }, 3500);
  }
}

export function useOfflineSyncState(): OfflineSyncState {
  const [state, setState] = useState<OfflineSyncState>(stateCache);
  useEffect(() => subscribeOfflineState(setState), []);
  return state;
}
