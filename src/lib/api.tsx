import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { isAdminOrOwnerRole } from '../shared/roles.ts';
import { EFFECTIVE_FIREBASE_PROJECT_ID } from './firebase.ts';
import { useFirebase } from './firebaseProvider.tsx';
import { useI18n } from './i18n.tsx';
import {
  buildApiCacheKey,
  enqueueOfflineMutation,
  fingerprintOfflineAuthToken,
  flushOfflineOutbox,
  getCachedApiResponse,
  isBrowserOnline,
  isNetworkLikeError,
  onOfflineSyncComplete,
  setCachedApiResponse,
  shouldCacheApiGet,
  shouldQueueApiMutation,
} from './offlineStore.ts';
import type {
  Course,
  LeaveReason,
  LiveStreamConfig,
  NotificationItem,
  PublicUser,
  Role,
  StudentGroup,
  UstazSlot,
} from '../shared/types.ts';

const TOKEN_STORAGE_KEY = 'alfewz_portal_token';
let memoryToken: string | null = null;

export function getStoredToken(): string | null {
  if (memoryToken) return memoryToken;
  try {
    const s = window.sessionStorage.getItem(TOKEN_STORAGE_KEY) || window.localStorage.getItem(TOKEN_STORAGE_KEY);
    if (s) {
      memoryToken = s;
      return s;
    }
  } catch {
    // ignore restricted storage
  }
  return null;
}

export function setStoredToken(token: string | null): void {
  memoryToken = token;
  try {
    if (token) {
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
      window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore restricted storage
  }
}

export function getClientLocalClock(): { localTime: string; localDate: string } {
  const d = new Date();
  const localTime = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return { localTime, localDate: `${y}-${m}-${day}` };
}

export class ApiError extends Error {
  status: number;
  allowedRoles?: Role[];
  detailCode?: string;

  constructor(message: string, status: number, allowedRoles?: Role[], detailCode?: string) {
    super(message);
    this.status = status;
    this.allowedRoles = allowedRoles;
    this.detailCode = detailCode;
  }
}

const API_BASE = ((import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return API_BASE ? `${API_BASE}${path.startsWith('/') ? path : `/${path}`}` : path;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & {
    role?: Role;
    skipOfflineCache?: boolean;
    disableOfflineQueue?: boolean;
    offlineDedupeKey?: string;
  } = {}
): Promise<T> {
  const { skipOfflineCache, disableOfflineQueue, offlineDedupeKey, ...fetchOpts } = options;
  const method = (fetchOpts.method || 'GET').toUpperCase();
  const isGet = method === 'GET';
  const canCacheGet = isGet && !skipOfflineCache && shouldCacheApiGet(path);
  const canQueueWrite =
    !isGet &&
    !disableOfflineQueue &&
    shouldQueueApiMutation(path, method, fetchOpts.body);
  const cacheKey = buildApiCacheKey(path, fetchOpts.role);
  const bodyStr = typeof fetchOpts.body === 'string' ? fetchOpts.body : undefined;
  const resolvedUrl = resolveApiUrl(path);

  const enqueueAndReturn = async (): Promise<T> => {
    const authTokenFingerprint = await fingerprintOfflineAuthToken(getStoredToken());
    const queued = await enqueueOfflineMutation({
      url: resolvedUrl,
      method,
      body: bodyStr,
      role: fetchOpts.role,
      dedupeKey: offlineDedupeKey,
      authTokenFingerprint,
    });
    return { ok: true, offlineQueued: true, queuedId: queued.id } as unknown as T;
  };

  if (!isBrowserOnline()) {
    if (canCacheGet) {
      const cached = await getCachedApiResponse<T>(cacheKey);
      if (cached !== null) return cached;
    }
    if (canQueueWrite) {
      return enqueueAndReturn();
    }
  }

  const token = getStoredToken();
  const headers = new Headers(fetchOpts.headers);
  if (!headers.has('Content-Type') && fetchOpts.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (fetchOpts.role) headers.set('x-active-role', fetchOpts.role);

  let res: Response;
  try {
    res = await fetch(resolvedUrl, { ...fetchOpts, headers });
  } catch (networkErr) {
    if (canCacheGet) {
      const cached = await getCachedApiResponse<T>(cacheKey);
      if (cached !== null) return cached;
    }
    if (canQueueWrite && isNetworkLikeError(networkErr)) {
      return enqueueAndReturn();
    }
    throw new ApiError('OFFLINE_UNAVAILABLE', 0);
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const rawText = await res.text();
  let data: { error?: string; allowedRoles?: Role[]; detailCode?: string; offline?: boolean } = {};
  let parsedJson = false;
  if (rawText.trim()) {
    try {
      const parsed = JSON.parse(rawText);
      if (parsed && typeof parsed === 'object') {
        data = parsed as typeof data;
        parsedJson = true;
      }
    } catch {
      parsedJson = false;
    }
  }

  if (!res.ok) {
    if (res.status === 401 && path.startsWith('/api/bootstrap')) {
      setStoredToken(null);
    }
    const isOfflineFallbackStatus =
      data.offline === true || res.status === 502 || res.status === 503 || res.status === 504;
    if (isOfflineFallbackStatus) {
      if (canCacheGet) {
        const cached = await getCachedApiResponse<T>(cacheKey);
        if (cached !== null) return cached;
      }
      if (canQueueWrite) {
        return enqueueAndReturn();
      }
    }
    throw new ApiError(
      data.error || (!parsedJson && contentType.includes('text/html') ? 'API_UNAVAILABLE' : `Request failed (${res.status})`),
      res.status,
      Array.isArray(data.allowedRoles) ? data.allowedRoles : undefined,
      typeof data.detailCode === 'string' ? data.detailCode : undefined
    );
  }

  if (!parsedJson || contentType.includes('text/html')) {
    if (canCacheGet) {
      const cached = await getCachedApiResponse<T>(cacheKey);
      if (cached !== null) return cached;
    }
    throw new ApiError('API_UNAVAILABLE', res.status || 502);
  }

  if (canCacheGet) {
    void setCachedApiResponse(cacheKey, data);
  }
  return data as T;
}

interface ToastItem {
  id: string;
  kind: 'success' | 'error';
  message: string;
}

interface ToastCtx {
  success: (msg: string) => void;
  error: (msg: string) => void;
}

const ToastContext = createContext<ToastCtx | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const push = useCallback((kind: 'success' | 'error', message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setItems((prev) => [...prev, { id, kind, message }]);
    window.setTimeout(() => {
      setItems((prev) => prev.filter((item) => item.id !== id));
    }, 4200);
  }, []);

  const success = useCallback((msg: string) => push('success', msg), [push]);
  const error = useCallback((msg: string) => push('error', msg), [push]);

  const value = useMemo(() => ({ success, error }), [success, error]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-4 right-4 z-[100] flex max-w-sm flex-col gap-2"
      >
        {items.map((item) => (
          <div
            key={item.id}
            className={`pointer-events-auto rounded-xl border px-4 py-3 text-sm font-medium shadow-lift transition-all ${
              item.kind === 'error'
                ? 'border-destructive/30 bg-destructive text-destructive-foreground'
                : 'border-primary/25 bg-card text-foreground'
            }`}
          >
            {item.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastCtx {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}

export async function apiFetchBlob(
  path: string,
  options: RequestInit & { role?: Role } = {}
): Promise<Blob> {
  const token = getStoredToken();
  const headers = new Headers(options.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.role) headers.set('x-active-role', options.role);

  const res = await fetch(resolveApiUrl(path), { ...options, headers, cache: 'no-store' });
  if (!res.ok) {
    const rawText = await res.text();
    let message = `Request failed (${res.status})`;
    try {
      const parsed = JSON.parse(rawText) as { error?: string };
      if (typeof parsed.error === 'string') message = parsed.error;
    } catch {
      // Keep the status-based error for non-JSON responses.
    }
    throw new ApiError(message, res.status);
  }
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(contentType)) {
    throw new ApiError('INVALID_IMAGE_RESPONSE', res.status || 502);
  }
  return res.blob();
}

export interface BootstrapData {
  user: PublicUser;
  people: PublicUser[];
  groups: StudentGroup[];
  courses: Course[];
  leaveReasons: LeaveReason[];
  ustazSlots?: UstazSlot[];
  notifications: NotificationItem[];
  counts: Record<string, number>;
  publicAppUrl?: string;
  liveStream?: LiveStreamConfig;
  liveHostActive?: boolean;
  liveHostMode?: 'camera' | 'screen' | 'audio';
}

interface AppDataCtx {
  data: BootstrapData | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  nameOf: (id?: string | null) => string;
}

const AppDataContext = createContext<AppDataCtx | null>(null);

export function AppDataProvider({
  role,
  children,
}: {
  role: Role;
  children: React.ReactNode;
}) {
  const { firebaseUser, authReady } = useFirebase();
  const { lang, t } = useI18n();
  const toast = useToast();
  const [data, setData] = useState<BootstrapData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const prevCountsRef = useRef<{ role: Role; unread: number; messages: number } | null>(null);
  const uiRef = useRef({ lang, t, toast });
  uiRef.current = { lang, t, toast };

  const checkNewIncomingAlerts = useCallback(
    (res: BootstrapData) => {
      const nextUnread = res.counts?.unread ?? 0;
      const nextMessages = res.counts?.messages ?? 0;
      const prev = prevCountsRef.current;
      if (prev && prev.role === role) {
        if (nextUnread > prev.unread || nextMessages > prev.messages) {
          const { lang: curLang, t: curT, toast: curToast } = uiRef.current;
          const newest = (res.notifications ?? []).find((n) => !n.is_read);
          const msg = newest
            ? curLang === 'en'
              ? newest.title_en
              : newest.title_am
            : curT('newAlertReceived');
          curToast.success(msg);
        }
      }
      prevCountsRef.current = { role, unread: nextUnread, messages: nextMessages };
    },
    [role]
  );

  const exchangeFirebaseToken = useCallback(async () => {
    if (!firebaseUser || !isAdminOrOwnerRole(role)) return false;
    const idToken = await firebaseUser.getIdToken(true);
    const { localTime, localDate } = getClientLocalClock();
    const fbRes = await apiFetch<{ token: string; user: PublicUser }>('/api/auth/firebase', {
      method: 'POST',
      body: JSON.stringify({
        idToken,
        role,
        localTime,
        localDate,
        clientProjectId: EFFECTIVE_FIREBASE_PROJECT_ID,
      }),
    });
    if (fbRes?.token) {
      setStoredToken(fbRes.token);
      return true;
    }
    return false;
  }, [firebaseUser, role]);

  const normalizeBootstrap = useCallback(
    (res: BootstrapData): BootstrapData => {
      const normalized: BootstrapData = {
        ...res,
        people: Array.isArray(res.people) ? res.people : [],
        groups: Array.isArray(res.groups) ? res.groups : [],
        courses: Array.isArray(res.courses) ? res.courses : [],
        leaveReasons: Array.isArray(res.leaveReasons) ? res.leaveReasons : [],
        ustazSlots: Array.isArray(res.ustazSlots) ? res.ustazSlots : [],
        notifications: res.notifications,
        counts: res.counts && typeof res.counts === 'object' ? res.counts : {},
      };
      checkNewIncomingAlerts(normalized);
      return normalized;
    },
    [checkNewIncomingAlerts]
  );

  const refresh = useCallback(async () => {
    const cacheKey = buildApiCacheKey(`/api/bootstrap?role=${role}`, role);
    const needsFirebaseWait = !getStoredToken() && isAdminOrOwnerRole(role) && !authReady;
    try {
      const cachedBootstrap = await getCachedApiResponse<BootstrapData>(cacheKey);
      if (cachedBootstrap && cachedBootstrap.user && Array.isArray(cachedBootstrap.notifications)) {
        setData((prev) => prev ?? normalizeBootstrap(cachedBootstrap));
        setLoading(false);
      }

      if (!isBrowserOnline()) {
        if (cachedBootstrap) {
          setError(null);
        }
        return;
      }

      if (!getStoredToken()) {
        if (needsFirebaseWait) return;
        if (firebaseUser && isAdminOrOwnerRole(role)) {
          await exchangeFirebaseToken();
        }
      }
      let res: BootstrapData;
      try {
        res = await apiFetch<BootstrapData>(`/api/bootstrap?role=${role}`, { role });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401 && firebaseUser && isAdminOrOwnerRole(role)) {
          const recovered = await exchangeFirebaseToken().catch(() => false);
          if (recovered) {
            res = await apiFetch<BootstrapData>(`/api/bootstrap?role=${role}`, { role });
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }
      if (!res || !res.user || !Array.isArray(res.notifications)) {
        throw new Error('API_UNAVAILABLE');
      }
      setData(normalizeBootstrap(res));
      setError(null);
    } catch (err) {
      if (isNetworkLikeError(err)) {
        const cachedBootstrap = await getCachedApiResponse<BootstrapData>(cacheKey);
        if (cachedBootstrap && cachedBootstrap.user && Array.isArray(cachedBootstrap.notifications)) {
          setData(normalizeBootstrap(cachedBootstrap));
          setError(null);
          return;
        }
      }
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!needsFirebaseWait) {
        setLoading(false);
      }
    }
  }, [role, authReady, firebaseUser, exchangeFirebaseToken, normalizeBootstrap]);

  useEffect(() => {
    prevCountsRef.current = null;
    setLoading(true);
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const unsub = onOfflineSyncComplete(({ synced }) => {
      if (synced > 0) {
        void refresh();
      }
    });
    const onReconnect = () => {
      void flushOfflineOutbox(getStoredToken).then(() => refresh());
    };
    window.addEventListener('online', onReconnect);
    return () => {
      unsub();
      window.removeEventListener('online', onReconnect);
    };
  }, [refresh]);

  useEffect(() => {
    const timer = window.setInterval(async () => {
      if (!getStoredToken() && !firebaseUser) return;
      try {
        const res = await apiFetch<BootstrapData>(`/api/bootstrap?role=${role}`, { role });
        if (!res || !res.user || !Array.isArray(res.notifications)) return;
        setData(normalizeBootstrap(res));
      } catch (err) {
        if (err instanceof ApiError && err.status === 401 && firebaseUser && isAdminOrOwnerRole(role)) {
          try {
            const recovered = await exchangeFirebaseToken();
            if (recovered) {
              const retryRes = await apiFetch<BootstrapData>(`/api/bootstrap?role=${role}`, { role });
              if (retryRes && retryRes.user && Array.isArray(retryRes.notifications)) {
                setData(normalizeBootstrap(retryRes));
              }
            }
          } catch {
            // ignore transient recovery failure
          }
        }
      }
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [role, firebaseUser, exchangeFirebaseToken, normalizeBootstrap]);

  const nameOf = useCallback(
    (id?: string | null) => {
      if (!id || !data) return '—';
      const person = (data.people ?? []).find((p) => p.id === id);
      if (!person) return '—';
      return person.full_name || (person.is_exclusive_admin ? 'Al-Falah Admin' : person.email) || '—';
    },
    [data]
  );

  const value = useMemo(
    () => ({ data, loading, error, refresh, nameOf }),
    [data, loading, error, refresh, nameOf]
  );

  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>;
}

export function useOptionalAppData(): AppDataCtx | null {
  return useContext(AppDataContext);
}

export function useAppData(): AppDataCtx {
  const ctx = useContext(AppDataContext);
  if (!ctx) throw new Error('useAppData must be used inside AppDataProvider');
  return ctx;
}

export function formatDate(iso?: string | null): string {
  return iso ? iso.slice(0, 10) : '—';
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.toISOString().slice(0, 10)} ${d.toTimeString().slice(0, 5)}`;
}
