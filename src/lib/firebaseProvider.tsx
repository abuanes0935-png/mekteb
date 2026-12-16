import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type DocumentSnapshot,
  type QuerySnapshot,
  type Timestamp,
} from 'firebase/firestore';
import {
  OperationType,
  auth,
  clearWorkspaceAccessToken,
  consumeGoogleRedirectResultDetailed,
  db,
  getWorkspaceAccessToken,
  handleFirestoreError,
  signInWithGoogle,
  signInWithGoogleWorkspace,
  signOutFirebase,
  verifyFirestoreConnection,
} from './firebase.ts';
import type {
  Role,
  StaffAttendanceRecord,
  StaffMessage,
  StudentMeetingAssignment,
  StudentSrsProgress,
  StudyEventType,
  StudyExamAttempt,
  StudyExamPayment,
  UstazSlot,
} from '../shared/types.ts';

export type CloudConnectionState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'offline'
  | 'error';

function sanitizeId(raw: string): string {
  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return clean || 'rec_default';
}

function clampStr(raw: string | undefined | null, max: number): string {
  return (raw ?? '').trim().slice(0, max);
}

function getErrorCodeAndMessage(err: unknown): { code: string; message: string } {
  if (err && typeof err === 'object') {
    const rec = err as { code?: unknown; message?: unknown };
    return {
      code: typeof rec.code === 'string' ? rec.code.toLowerCase() : '',
      message: typeof rec.message === 'string' ? rec.message : String(err),
    };
  }
  return { code: '', message: String(err) };
}

export function isTransientFirestoreError(err: unknown): boolean {
  const { code, message } = getErrorCodeAndMessage(err);
  const lower = message.toLowerCase();

  if (
    code.includes('permission-denied') ||
    code.includes('unauthenticated') ||
    code.includes('invalid-argument') ||
    code.includes('failed-precondition') ||
    lower.includes('missing or insufficient permissions')
  ) {
    return false;
  }

  return (
    code.includes('unavailable') ||
    code.includes('deadline-exceeded') ||
    code.includes('aborted') ||
    code.includes('internal') ||
    code.includes('resource-exhausted') ||
    code.includes('cancelled') ||
    code.includes('unknown') ||
    lower.includes('client is offline') ||
    lower.includes('failed to get document') ||
    lower.includes('transport errored') ||
    lower.includes('webchannel') ||
    lower.includes('network') ||
    lower.includes('timeout') ||
    lower.includes('unavailable') ||
    lower.includes('fetch') ||
    lower.includes('stream')
  );
}

interface ReconnectSubscriptionOptions<T> {
  label: string;
  path: string;
  operationType: OperationType;
  buildUnsub: (onNext: (value: T) => void, onError: (err: unknown) => void) => () => void;
  onData: (value: T, meta: { isReconnect: boolean }) => void;
  onStateChange?: (state: CloudConnectionState, errorMsg?: string | null) => void;
  onReconnected?: () => void;
}

function subscribeWithReconnect<T>(options: ReconnectSubscriptionOptions<T>): () => void {
  const { label, path, operationType, buildUnsub, onData, onStateChange, onReconnected } = options;

  let disposed = false;
  let attempt = 0;
  let retryTimer: number | null = null;
  let activeUnsub: (() => void) | null = null;
  let hasDeliveredOnce = false;
  let wasReconnecting = false;

  const clearRetryTimer = () => {
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const cleanupActive = () => {
    if (activeUnsub) {
      try {
        activeUnsub();
      } catch {
        // ignore unsubscribe teardown errors
      }
      activeUnsub = null;
    }
  };

  const attach = () => {
    if (disposed) return;
    clearRetryTimer();
    cleanupActive();

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      wasReconnecting = true;
      onStateChange?.('offline', 'Network offline');
      return;
    }

    onStateChange?.(attempt > 0 ? 'reconnecting' : 'connecting', null);

    try {
      activeUnsub = buildUnsub(
        (value) => {
          if (disposed) return;
          const isReconnect = wasReconnecting && hasDeliveredOnce;
          hasDeliveredOnce = true;
          wasReconnecting = false;
          attempt = 0;
          onStateChange?.('connected', null);
          onData(value, { isReconnect });
          if (isReconnect) {
            onReconnected?.();
          }
        },
        (error) => {
          if (disposed) return;
          cleanupActive();

          if (!isTransientFirestoreError(error)) {
            const { message } = getErrorCodeAndMessage(error);
            onStateChange?.('error', message);
            handleFirestoreError(error, operationType, path);
            return;
          }

          wasReconnecting = true;
          const { message } = getErrorCodeAndMessage(error);
          const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
          onStateChange?.(isOffline ? 'offline' : 'reconnecting', message);

          if (!isOffline) {
            const delayMs =
              Math.min(25000, 1500 * Math.pow(2, attempt)) + Math.floor(Math.random() * 400);
            attempt = Math.min(attempt + 1, 6);
            if (attempt <= 2) {
              console.warn(`[Firestore:${label}] Transient listener drop, reconnecting in ${delayMs}ms`);
            }
            retryTimer = window.setTimeout(() => {
              attach();
            }, delayMs);
          }
        }
      );
    } catch (err) {
      if (!isTransientFirestoreError(err)) {
        const { message } = getErrorCodeAndMessage(err);
        onStateChange?.('error', message);
        handleFirestoreError(err, operationType, path);
        return;
      }
      wasReconnecting = true;
      const delayMs = Math.min(25000, 1500 * Math.pow(2, attempt)) + 250;
      attempt = Math.min(attempt + 1, 6);
      onStateChange?.('reconnecting', getErrorCodeAndMessage(err).message);
      retryTimer = window.setTimeout(() => {
        attach();
      }, delayMs);
    }
  };

  const handleOnline = () => {
    if (disposed) return;
    attempt = 0;
    wasReconnecting = true;
    attach();
  };

  const handleOffline = () => {
    if (disposed) return;
    wasReconnecting = true;
    clearRetryTimer();
    cleanupActive();
    onStateChange?.('offline', 'Network offline');
  };

  const handleVisibility = () => {
    if (disposed) return;
    if (document.visibilityState === 'visible' && !activeUnsub && navigator.onLine !== false) {
      attempt = 0;
      attach();
    }
  };

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  document.addEventListener('visibilitychange', handleVisibility);

  attach();

  return () => {
    disposed = true;
    clearRetryTimer();
    cleanupActive();
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
    document.removeEventListener('visibilitychange', handleVisibility);
  };
}

export interface CloudStudyProgressPayload {
  userId: string;
  streak: number;
  lastStudyDay: string | null;
  bookPage: number;
  read: string[];
  cards: Record<string, unknown>;
  results: Array<{ qId: string; correct: boolean; ts: number }>;
  audioPos: Record<string, number>;
  updatedAt?: Timestamp | null;
}

interface FirebaseCtx {
  firebaseUser: User | null;
  authReady: boolean;
  syncing: boolean;
  lastSyncedAt: string | null;
  cloudRecordCount: number;
  cloudConnectionState: CloudConnectionState;
  lastSyncError: string | null;
  pendingSyncCount: number;
  googleRedirectError: string | null;
  clearGoogleRedirectError: () => void;
  retryCloudSync: () => Promise<void>;
  connectGoogle: (redirectRole?: Role) => Promise<User>;
  connectWorkspaceGoogle: () => Promise<{ user: User; accessToken: string }>;
  workspaceAccessToken: string | null;
  clearWorkspaceToken: () => void;
  disconnectGoogle: () => Promise<void>;
  ensureUserDocs: (user: User, role?: Role, portalUserId?: string) => Promise<void>;
  syncStudyProgressToCloud: (progress: StudentSrsProgress) => Promise<void>;
  subscribeStudyProgress: (
    uid: string,
    onCloudProgress: (cloud: StudentSrsProgress) => void
  ) => () => void;
  subscribeStaffAttendance: (uid: string, onUpdate: () => void) => () => void;
  subscribeStaffMessages: (uid: string, onUpdate: () => void) => () => void;
  logCloudStudyEvent: (
    fullName: string,
    eventType: StudyEventType,
    target: string
  ) => Promise<void>;
  syncCloudPayment: (payment: StudyExamPayment) => Promise<void>;
  syncCloudAttempt: (attempt: StudyExamAttempt) => Promise<void>;
  syncAcademyRecord: (input: {
    recordType:
      | 'student'
      | 'group'
      | 'course'
      | 'submission'
      | 'activity'
      | 'leave'
      | 'exam'
      | 'followup';
    recordId: string;
    title: string;
    status: string;
    summary?: string;
  }) => Promise<void>;
  syncUstazSlotToCloud: (slot: UstazSlot, ustazName: string) => Promise<void>;
  syncMeetingAssignmentToCloud: (
    assignment: StudentMeetingAssignment,
    ustazName: string
  ) => Promise<void>;
  syncStaffAttendanceToCloud: (record: StaffAttendanceRecord) => Promise<void>;
  syncStaffMessageToCloud: (msg: StaffMessage) => Promise<void>;
}

const FirebaseContext = createContext<FirebaseCtx | null>(null);

export function FirebaseProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [cloudRecordCount, setCloudRecordCount] = useState(0);
  const [cloudConnectionState, setCloudConnectionState] = useState<CloudConnectionState>('idle');
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [googleRedirectError, setGoogleRedirectError] = useState<string | null>(null);
  const [workspaceAccessToken, setWorkspaceAccessToken] = useState<string | null>(() =>
    getWorkspaceAccessToken()
  );

  const clearGoogleRedirectError = useCallback(() => {
    setGoogleRedirectError(null);
  }, []);

  const pendingWritesRef = useRef<Map<string, () => Promise<void>>>(new Map());
  const flushTimerRef = useRef<number | null>(null);
  const flushAttemptRef = useRef(0);
  const flushingRef = useRef(false);

  const updateConnectionState = useCallback(
    (nextState: CloudConnectionState, errorMsg: string | null = null) => {
      setCloudConnectionState(nextState);
      setLastSyncError(errorMsg);
    },
    []
  );

  const flushPendingWrites = useCallback(async () => {
    if (flushingRef.current) return;
    if (pendingWritesRef.current.size === 0) return;
    const user = auth.currentUser;
    if (!user || !user.emailVerified) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      updateConnectionState('offline', 'Network offline');
      return;
    }

    flushingRef.current = true;
    try {
      const entries = Array.from(pendingWritesRef.current.entries());
      let hadTransientFailure = false;

      for (const [key, run] of entries) {
        try {
          await run();
          pendingWritesRef.current.delete(key);
        } catch (err) {
          if (isTransientFirestoreError(err)) {
            hadTransientFailure = true;
          } else {
            // Non-transient write error: remove poisoned item and surface clearly
            pendingWritesRef.current.delete(key);
            setPendingSyncCount(pendingWritesRef.current.size);
            throw err;
          }
        }
      }

      setPendingSyncCount(pendingWritesRef.current.size);

      if (!hadTransientFailure && pendingWritesRef.current.size === 0) {
        flushAttemptRef.current = 0;
        setLastSyncedAt(new Date().toISOString());
        updateConnectionState('connected', null);
      } else if (hadTransientFailure) {
        const delayMs = Math.min(25000, 2000 * Math.pow(2, flushAttemptRef.current));
        flushAttemptRef.current = Math.min(flushAttemptRef.current + 1, 5);
        updateConnectionState('reconnecting', 'Pending cloud sync retry scheduled');
        if (flushTimerRef.current !== null) window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = window.setTimeout(() => {
          void flushPendingWrites();
        }, delayMs);
      }
    } finally {
      flushingRef.current = false;
    }
  }, [updateConnectionState]);

  const enqueuePendingWrite = useCallback(
    (key: string, run: () => Promise<void>, errorMsg?: string) => {
      pendingWritesRef.current.set(key, run);
      setPendingSyncCount(pendingWritesRef.current.size);
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      updateConnectionState(isOffline ? 'offline' : 'reconnecting', errorMsg ?? null);

      if (!isOffline) {
        if (flushTimerRef.current !== null) window.clearTimeout(flushTimerRef.current);
        const delayMs = Math.min(20000, 1500 * Math.pow(2, flushAttemptRef.current));
        flushAttemptRef.current = Math.min(flushAttemptRef.current + 1, 5);
        flushTimerRef.current = window.setTimeout(() => {
          void flushPendingWrites();
        }, delayMs);
      }
    },
    [flushPendingWrites, updateConnectionState]
  );

  const retryCloudSync = useCallback(async () => {
    if (!auth.currentUser || !auth.currentUser.emailVerified) return;
    updateConnectionState('connecting', null);
    const reachable = await verifyFirestoreConnection();
    if (reachable) {
      flushAttemptRef.current = 0;
      await flushPendingWrites();
      if (pendingWritesRef.current.size === 0) {
        updateConnectionState('connected', null);
      }
    } else {
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      updateConnectionState(isOffline ? 'offline' : 'reconnecting', 'Firestore unreachable');
    }
  }, [flushPendingWrites, updateConnectionState]);

  useEffect(() => {
    let settled = false;
    const readyTimer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        setAuthReady(true);
      }
    }, 1500);
    void consumeGoogleRedirectResultDetailed().then((res) => {
      if (res.user) {
        setGoogleRedirectError(null);
        setFirebaseUser(res.user);
      } else if (res.error) {
        setGoogleRedirectError(res.error);
      }
    });
    const unsub = onAuthStateChanged(auth, (user) => {
      settled = true;
      window.clearTimeout(readyTimer);
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user || !user.emailVerified) {
        setCloudConnectionState('idle');
        setLastSyncError(null);
      }
      if (!user) {
        clearWorkspaceAccessToken();
        setWorkspaceAccessToken(null);
      } else {
        const memToken = getWorkspaceAccessToken();
        if (memToken) setWorkspaceAccessToken(memToken);
      }
    });
    return () => {
      window.clearTimeout(readyTimer);
      unsub();
    };
  }, []);

  useEffect(() => {
    const handleOnline = () => {
      flushAttemptRef.current = 0;
      void flushPendingWrites();
    };
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
    };
  }, [flushPendingWrites]);

  // Track count of user's cloud academy records in real time when signed in & verified
  useEffect(() => {
    if (!authReady || !firebaseUser || !firebaseUser.emailVerified) {
      setCloudRecordCount(0);
      return;
    }

    const q = query(
      collection(db, 'academyRecords'),
      where('ownerUid', '==', firebaseUser.uid)
    );

    const unsub = subscribeWithReconnect<QuerySnapshot>({
      label: 'academyRecords',
      path: 'academyRecords',
      operationType: OperationType.LIST,
      buildUnsub: (onNext, onError) => onSnapshot(q, onNext, onError),
      onData: (snap) => {
        setCloudRecordCount(snap.size);
      },
      onStateChange: updateConnectionState,
      onReconnected: () => {
        void flushPendingWrites();
      },
    });

    return () => unsub();
  }, [authReady, firebaseUser, flushPendingWrites, updateConnectionState]);

  const ensureUserDocs = useCallback(
    async (user: User, role: Role = 'student', portalUserId?: string) => {
      if (!user.emailVerified) return;
      const uid = sanitizeId(user.uid);
      const pubPath = `users/${uid}`;
      const privPath = `users/${uid}/private/info`;
      const displayName =
        clampStr(user.displayName || user.email?.split('@')[0] || 'Student', 120) || 'Student';

      try {
        const pubRef = doc(db, 'users', uid);
        const existing = await getDoc(pubRef);
        if (!existing.exists()) {
          await setDoc(pubRef, {
            uid,
            displayName,
            role: 'student',
            ...(portalUserId ? { portalUserId: clampStr(portalUserId, 128) } : {}),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          await updateDoc(pubRef, {
            displayName,
            ...(portalUserId ? { portalUserId: clampStr(portalUserId, 128) } : {}),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        if (!isTransientFirestoreError(err)) {
          handleFirestoreError(err, OperationType.WRITE, pubPath);
        }
      }

      try {
        const privRef = doc(db, 'users', uid, 'private', 'info');
        await setDoc(privRef, {
          uid,
          email: clampStr(user.email || `${uid}@users.local`, 180) || `${uid}@users.local`,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        if (!isTransientFirestoreError(err)) {
          handleFirestoreError(err, OperationType.WRITE, privPath);
        }
      }
      void role;
    },
    []
  );

  const connectGoogle = useCallback(async (redirectRole?: Role) => {
    const user = await signInWithGoogle(redirectRole);
    const tok = getWorkspaceAccessToken();
    if (tok) setWorkspaceAccessToken(tok);
    setLastSyncedAt(new Date().toISOString());
    return user;
  }, []);

  const connectWorkspaceGoogle = useCallback(async () => {
    const res = await signInWithGoogleWorkspace();
    setFirebaseUser(res.user);
    setWorkspaceAccessToken(res.accessToken);
    setLastSyncedAt(new Date().toISOString());
    return res;
  }, []);

  const clearWorkspaceToken = useCallback(() => {
    clearWorkspaceAccessToken();
    setWorkspaceAccessToken(null);
  }, []);

  const disconnectGoogle = useCallback(async () => {
    pendingWritesRef.current.clear();
    setPendingSyncCount(0);
    await signOutFirebase();
    setWorkspaceAccessToken(null);
    setLastSyncedAt(null);
    updateConnectionState('idle', null);
  }, [updateConnectionState]);

  const writeStudyProgress = useCallback(async (uid: string, progress: StudentSrsProgress) => {
    const ref = doc(db, 'studyProgress', uid);
    const snap = await getDoc(ref);
    const safePayload = {
      userId: uid,
      streak: Math.max(0, Math.min(5000, Math.floor(progress.streak || 0))),
      lastStudyDay: progress.lastStudyDay ? clampStr(progress.lastStudyDay, 20) : null,
      bookPage: Math.max(1, Math.min(200, Math.floor(progress.bookPage || 1))),
      read: Array.isArray(progress.read)
        ? progress.read.slice(0, 200).map((s) => clampStr(String(s), 80)).filter(Boolean)
        : [],
      cards: progress.cards && typeof progress.cards === 'object' ? progress.cards : {},
      results: Array.isArray(progress.results) ? progress.results.slice(-500) : [],
      audioPos: progress.audioPos && typeof progress.audioPos === 'object' ? progress.audioPos : {},
      updatedAt: serverTimestamp(),
    };

    if (!snap.exists()) {
      await setDoc(ref, {
        ...safePayload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        streak: safePayload.streak,
        lastStudyDay: safePayload.lastStudyDay,
        bookPage: safePayload.bookPage,
        read: safePayload.read,
        cards: safePayload.cards,
        results: safePayload.results,
        audioPos: safePayload.audioPos,
        updatedAt: serverTimestamp(),
      });
    }
  }, []);

  const syncStudyProgressToCloud = useCallback(
    async (progress: StudentSrsProgress) => {
      const user = auth.currentUser;
      if (!user || !user.emailVerified) return;
      const uid = sanitizeId(user.uid);
      const path = `studyProgress/${uid}`;
      setSyncing(true);
      try {
        await writeStudyProgress(uid, progress);
        pendingWritesRef.current.delete(`study:${uid}`);
        setPendingSyncCount(pendingWritesRef.current.size);
        setLastSyncedAt(new Date().toISOString());
        updateConnectionState('connected', null);
      } catch (err) {
        if (isTransientFirestoreError(err)) {
          enqueuePendingWrite(
            `study:${uid}`,
            () => writeStudyProgress(uid, progress),
            getErrorCodeAndMessage(err).message
          );
          return;
        }
        handleFirestoreError(err, OperationType.WRITE, path);
      } finally {
        setSyncing(false);
      }
    },
    [enqueuePendingWrite, updateConnectionState, writeStudyProgress]
  );

  const subscribeStudyProgress = useCallback(
    (uid: string, onCloudProgress: (cloud: StudentSrsProgress) => void) => {
      const cleanUid = sanitizeId(uid);
      const path = `studyProgress/${cleanUid}`;
      return subscribeWithReconnect<DocumentSnapshot>({
        label: 'studyProgress',
        path,
        operationType: OperationType.GET,
        buildUnsub: (onNext, onError) =>
          onSnapshot(doc(db, 'studyProgress', cleanUid), onNext, onError),
        onData: (snap) => {
          if (!snap.exists()) return;
          const d = snap.data() as CloudStudyProgressPayload;
          const updatedIso =
            d.updatedAt && typeof d.updatedAt.toDate === 'function'
              ? d.updatedAt.toDate().toISOString()
              : new Date().toISOString();
          onCloudProgress({
            user_id: cleanUid,
            streak: Number(d.streak ?? 0),
            lastStudyDay: d.lastStudyDay ?? null,
            bookPage: Number(d.bookPage ?? 1),
            read: Array.isArray(d.read) ? d.read : [],
            cards: (d.cards as StudentSrsProgress['cards']) ?? {},
            results: Array.isArray(d.results) ? d.results : [],
            audioPos: d.audioPos ?? {},
            updated_at: updatedIso,
          });
          setLastSyncedAt(updatedIso);
        },
        onStateChange: updateConnectionState,
        onReconnected: () => {
          void flushPendingWrites();
        },
      });
    },
    [flushPendingWrites, updateConnectionState]
  );

  const subscribeStaffAttendance = useCallback(
    (uid: string, onUpdate: () => void) => {
      const user = auth.currentUser;
      if (!user || !user.emailVerified) return () => {};
      const cleanUid = sanitizeId(uid);
      let initialDelivered = false;
      const q = query(collection(db, 'staffAttendance'), where('ownerUid', '==', cleanUid));

      return subscribeWithReconnect<QuerySnapshot>({
        label: 'staffAttendance',
        path: 'staffAttendance',
        operationType: OperationType.LIST,
        buildUnsub: (onNext, onError) => onSnapshot(q, onNext, onError),
        onData: (snap, { isReconnect }) => {
          if (!initialDelivered) {
            initialDelivered = true;
            if (isReconnect) onUpdate();
            return;
          }
          if (isReconnect || snap.docChanges().length > 0) {
            onUpdate();
          }
        },
        onStateChange: updateConnectionState,
        onReconnected: () => {
          void flushPendingWrites();
          onUpdate();
        },
      });
    },
    [flushPendingWrites, updateConnectionState]
  );

  const subscribeStaffMessages = useCallback(
    (uid: string, onUpdate: () => void) => {
      const user = auth.currentUser;
      if (!user || !user.emailVerified) return () => {};
      const cleanUid = sanitizeId(uid);
      let initialDelivered = false;
      const q = query(collection(db, 'staffMessages'), where('ownerUid', '==', cleanUid));

      return subscribeWithReconnect<QuerySnapshot>({
        label: 'staffMessages',
        path: 'staffMessages',
        operationType: OperationType.LIST,
        buildUnsub: (onNext, onError) => onSnapshot(q, onNext, onError),
        onData: (snap, { isReconnect }) => {
          if (!initialDelivered) {
            initialDelivered = true;
            if (isReconnect) onUpdate();
            return;
          }
          if (isReconnect || snap.docChanges().length > 0) {
            onUpdate();
          }
        },
        onStateChange: updateConnectionState,
        onReconnected: () => {
          void flushPendingWrites();
          onUpdate();
        },
      });
    },
    [flushPendingWrites, updateConnectionState]
  );

  const logCloudStudyEvent = useCallback(
    async (fullName: string, eventType: StudyEventType, target: string) => {
      const user = auth.currentUser;
      if (!user || !user.emailVerified) return;
      const uid = sanitizeId(user.uid);
      const eventId = sanitizeId(`ev_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
      const path = `studyEvents/${eventId}`;
      try {
        await setDoc(doc(db, 'studyEvents', eventId), {
          userId: uid,
          fullName: clampStr(fullName || user.displayName || 'Learner', 120) || 'Learner',
          eventType,
          target: clampStr(target || 'study', 200) || 'study',
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        if (!isTransientFirestoreError(err)) {
          handleFirestoreError(err, OperationType.CREATE, path);
        }
      }
    },
    []
  );

  const syncCloudPayment = useCallback(async (payment: StudyExamPayment) => {
    const user = auth.currentUser;
    if (!user || !user.emailVerified) return;
    const uid = sanitizeId(user.uid);
    const paymentId = sanitizeId(payment.id);
    const path = `studyPayments/${paymentId}`;
    try {
      await setDoc(doc(db, 'studyPayments', paymentId), {
        userId: uid,
        fullName: clampStr(payment.full_name || user.displayName || 'Student', 120) || 'Student',
        transactionRef: clampStr(payment.transaction_ref, 120) || 'REF',
        amount: Math.max(0, Math.min(100000, Number(payment.amount || 0))),
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setLastSyncedAt(new Date().toISOString());
    } catch (err) {
      if (!isTransientFirestoreError(err)) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    }
  }, []);

  const syncCloudAttempt = useCallback(async (attempt: StudyExamAttempt) => {
    const user = auth.currentUser;
    if (!user || !user.emailVerified) return;
    const uid = sanitizeId(user.uid);
    const attemptId = sanitizeId(attempt.id);
    const path = `studyAttempts/${attemptId}`;
    try {
      await setDoc(doc(db, 'studyAttempts', attemptId), {
        userId: uid,
        fullName: clampStr(attempt.full_name || user.displayName || 'Student', 120) || 'Student',
        feedback: clampStr(attempt.feedback, 1000),
        totalQuestions: Math.max(1, Math.min(500, Math.floor(attempt.total_questions || 1))),
        correctCount: Math.max(0, Math.min(500, Math.floor(attempt.correct_count || 0))),
        scorePct: Math.max(0, Math.min(100, Math.floor(attempt.score_pct || 0))),
        isFull: Boolean(attempt.is_full),
        certificateIssued: Boolean(attempt.certificate_issued_at),
        createdAt: serverTimestamp(),
      });
      setLastSyncedAt(new Date().toISOString());
    } catch (err) {
      if (!isTransientFirestoreError(err)) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    }
  }, []);

  const syncAcademyRecord = useCallback(
    async (input: {
      recordType:
        | 'student'
        | 'group'
        | 'course'
        | 'submission'
        | 'activity'
        | 'leave'
        | 'exam'
        | 'followup';
      recordId: string;
      title: string;
      status: string;
      summary?: string;
    }) => {
      const user = auth.currentUser;
      if (!user || !user.emailVerified) return;
      const uid = sanitizeId(user.uid);
      const cleanRecordId = sanitizeId(input.recordId);
      const docId = sanitizeId(`${input.recordType}_${cleanRecordId}`);
      const path = `academyRecords/${docId}`;
      const run = async () => {
        const ref = doc(db, 'academyRecords', docId);
        const snap = await getDoc(ref);
        if (!snap.exists()) {
          await setDoc(ref, {
            ownerUid: uid,
            recordType: input.recordType,
            recordId: cleanRecordId,
            title: clampStr(input.title, 200) || 'Record',
            status: clampStr(input.status, 40) || 'active',
            summary: clampStr(input.summary, 1000),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          await updateDoc(ref, {
            title: clampStr(input.title, 200) || 'Record',
            status: clampStr(input.status, 40) || 'active',
            summary: clampStr(input.summary, 1000),
            updatedAt: serverTimestamp(),
          });
        }
      };

      try {
        await run();
        pendingWritesRef.current.delete(`academy:${docId}`);
        setPendingSyncCount(pendingWritesRef.current.size);
        setLastSyncedAt(new Date().toISOString());
      } catch (err) {
        if (isTransientFirestoreError(err)) {
          enqueuePendingWrite(`academy:${docId}`, run, getErrorCodeAndMessage(err).message);
          return;
        }
        handleFirestoreError(err, OperationType.WRITE, path);
      }
    },
    [enqueuePendingWrite]
  );

  const syncUstazSlotToCloud = useCallback(async (slot: UstazSlot, ustazName: string) => {
    const user = auth.currentUser;
    if (!user || !user.emailVerified) return;
    if (!/^https?:\/\//i.test(slot.meeting_link)) return;
    const uid = sanitizeId(user.uid);
    const slotId = sanitizeId(slot.id);
    const path = `ustazSlots/${slotId}`;
    try {
      const ref = doc(db, 'ustazSlots', slotId);
      const snap = await getDoc(ref);
      const payload = {
        ustazName: clampStr(ustazName, 120) || 'Ustaz',
        label: clampStr(slot.label, 160) || 'Class Session',
        startTime: clampStr(slot.start_time, 5),
        endTime: clampStr(slot.end_time, 5),
        meetingLink: clampStr(slot.meeting_link, 300),
        maxStudents: Math.max(1, Math.min(100, Math.floor(slot.max_students || 5))),
        isActive: Boolean(slot.is_active),
        updatedAt: serverTimestamp(),
      };
      if (!snap.exists()) {
        await setDoc(ref, {
          ownerUid: uid,
          slotId,
          ...payload,
          createdAt: serverTimestamp(),
        });
      } else {
        await updateDoc(ref, payload);
      }
      setLastSyncedAt(new Date().toISOString());
    } catch (err) {
      if (!isTransientFirestoreError(err)) {
        handleFirestoreError(err, OperationType.WRITE, path);
      }
    }
  }, []);

  const syncMeetingAssignmentToCloud = useCallback(
    async (assignment: StudentMeetingAssignment, ustazName: string) => {
      const user = auth.currentUser;
      if (!user || !user.emailVerified) return;
      if (!/^https?:\/\//i.test(assignment.meeting_link)) return;
      const uid = sanitizeId(user.uid);
      const assignmentId = sanitizeId(assignment.id);
      const path = `meetingAssignments/${assignmentId}`;
      try {
        const ref = doc(db, 'meetingAssignments', assignmentId);
        const snap = await getDoc(ref);
        const payload = {
          ustazName: clampStr(ustazName, 120) || 'Ustaz',
          slotLabel: clampStr(assignment.slot_label, 160) || 'Class Session',
          scheduledTime: clampStr(assignment.scheduled_time, 5),
          endTime: clampStr(assignment.end_time, 5),
          meetingLink: clampStr(assignment.meeting_link, 300),
          lastLinkSentDate: assignment.last_link_sent_date
            ? clampStr(assignment.last_link_sent_date, 20)
            : null,
          updatedAt: serverTimestamp(),
        };
        if (!snap.exists()) {
          await setDoc(ref, {
            ownerUid: uid,
            assignmentId,
            ...payload,
            createdAt: serverTimestamp(),
          });
        } else {
          await updateDoc(ref, payload);
        }
        setLastSyncedAt(new Date().toISOString());
      } catch (err) {
        if (!isTransientFirestoreError(err)) {
          handleFirestoreError(err, OperationType.WRITE, path);
        }
      }
    },
    []
  );

  const writeStaffAttendance = useCallback(
    async (uid: string, attendanceId: string, record: StaffAttendanceRecord) => {
      const ref = doc(db, 'staffAttendance', attendanceId);
      const snap = await getDoc(ref);
      const payload = {
        staffName: clampStr(record.user_name, 120) || 'Staff',
        staffRole: record.role,
        date: clampStr(record.date, 10),
        status: record.status,
        checkInTime: record.check_in_time ? clampStr(record.check_in_time, 10) : null,
        checkOutTime: record.check_out_time ? clampStr(record.check_out_time, 10) : null,
        note: clampStr(record.note, 400),
        updatedAt: serverTimestamp(),
      };
      if (!snap.exists()) {
        await setDoc(ref, {
          ownerUid: uid,
          attendanceId,
          ...payload,
          createdAt: serverTimestamp(),
        });
      } else {
        await updateDoc(ref, {
          status: payload.status,
          checkInTime: payload.checkInTime,
          checkOutTime: payload.checkOutTime,
          note: payload.note,
          updatedAt: serverTimestamp(),
        });
      }
    },
    []
  );

  const syncStaffAttendanceToCloud = useCallback(
    async (record: StaffAttendanceRecord) => {
      const user = auth.currentUser;
      if (!user || !user.emailVerified) return;
      const uid = sanitizeId(user.uid);
      const attendanceId = sanitizeId(record.id);
      const path = `staffAttendance/${attendanceId}`;
      try {
        await writeStaffAttendance(uid, attendanceId, record);
        pendingWritesRef.current.delete(`attendance:${attendanceId}`);
        setPendingSyncCount(pendingWritesRef.current.size);
        setLastSyncedAt(new Date().toISOString());
        updateConnectionState('connected', null);
      } catch (err) {
        if (isTransientFirestoreError(err)) {
          enqueuePendingWrite(
            `attendance:${attendanceId}`,
            () => writeStaffAttendance(uid, attendanceId, record),
            getErrorCodeAndMessage(err).message
          );
          return;
        }
        handleFirestoreError(err, OperationType.WRITE, path);
      }
    },
    [enqueuePendingWrite, updateConnectionState, writeStaffAttendance]
  );

  const writeStaffMessage = useCallback(
    async (uid: string, messageId: string, msg: StaffMessage) => {
      const ref = doc(db, 'staffMessages', messageId);
      const snap = await getDoc(ref);
      const replyBody = msg.reply_body ? clampStr(msg.reply_body, 3000) : null;
      const repliedAt = msg.replied_at ? clampStr(msg.replied_at, 60) : null;
      if (!snap.exists()) {
        await setDoc(ref, {
          ownerUid: uid,
          messageId,
          senderName: clampStr(msg.sender_name, 120) || 'Staff',
          senderRole: msg.sender_role,
          targetRole: msg.target_role,
          subject: clampStr(msg.subject, 160) || 'Message',
          body: clampStr(msg.body, 2000) || '—',
          isRead: Boolean(msg.is_read),
          replyBody,
          repliedAt,
          createdAt: serverTimestamp(),
        });
      } else {
        await updateDoc(ref, {
          isRead: Boolean(msg.is_read),
          replyBody,
          repliedAt,
        });
      }
    },
    []
  );

  const syncStaffMessageToCloud = useCallback(
    async (msg: StaffMessage) => {
      const user = auth.currentUser;
      if (!user || !user.emailVerified) return;
      const uid = sanitizeId(user.uid);
      const messageId = sanitizeId(msg.id);
      const path = `staffMessages/${messageId}`;
      try {
        await writeStaffMessage(uid, messageId, msg);
        pendingWritesRef.current.delete(`message:${messageId}`);
        setPendingSyncCount(pendingWritesRef.current.size);
        setLastSyncedAt(new Date().toISOString());
        updateConnectionState('connected', null);
      } catch (err) {
        if (isTransientFirestoreError(err)) {
          enqueuePendingWrite(
            `message:${messageId}`,
            () => writeStaffMessage(uid, messageId, msg),
            getErrorCodeAndMessage(err).message
          );
          return;
        }
        handleFirestoreError(err, OperationType.WRITE, path);
      }
    },
    [enqueuePendingWrite, updateConnectionState, writeStaffMessage]
  );

  const value = useMemo<FirebaseCtx>(
    () => ({
      firebaseUser,
      authReady,
      syncing,
      lastSyncedAt,
      cloudRecordCount,
      cloudConnectionState,
      lastSyncError,
      pendingSyncCount,
      googleRedirectError,
      clearGoogleRedirectError,
      retryCloudSync,
      connectGoogle,
      connectWorkspaceGoogle,
      workspaceAccessToken,
      clearWorkspaceToken,
      disconnectGoogle,
      ensureUserDocs,
      syncStudyProgressToCloud,
      subscribeStudyProgress,
      subscribeStaffAttendance,
      subscribeStaffMessages,
      logCloudStudyEvent,
      syncCloudPayment,
      syncCloudAttempt,
      syncAcademyRecord,
      syncUstazSlotToCloud,
      syncMeetingAssignmentToCloud,
      syncStaffAttendanceToCloud,
      syncStaffMessageToCloud,
    }),
    [
      firebaseUser,
      authReady,
      syncing,
      lastSyncedAt,
      cloudRecordCount,
      cloudConnectionState,
      lastSyncError,
      pendingSyncCount,
      googleRedirectError,
      clearGoogleRedirectError,
      retryCloudSync,
      connectGoogle,
      connectWorkspaceGoogle,
      workspaceAccessToken,
      clearWorkspaceToken,
      disconnectGoogle,
      ensureUserDocs,
      syncStudyProgressToCloud,
      subscribeStudyProgress,
      subscribeStaffAttendance,
      subscribeStaffMessages,
      logCloudStudyEvent,
      syncCloudPayment,
      syncCloudAttempt,
      syncAcademyRecord,
      syncUstazSlotToCloud,
      syncMeetingAssignmentToCloud,
      syncStaffAttendanceToCloud,
      syncStaffMessageToCloud,
    ]
  );

  return <FirebaseContext.Provider value={value}>{children}</FirebaseContext.Provider>;
}

export function useFirebase(): FirebaseCtx {
  const ctx = useContext(FirebaseContext);
  if (!ctx) throw new Error('useFirebase must be used inside FirebaseProvider');
  return ctx;
}
