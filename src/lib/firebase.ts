import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

type RuntimeFirebaseOverride = Partial<typeof firebaseConfig> & {
  firestoreDatabaseId?: string;
};

function resolveEffectiveFirebaseConfig(): typeof firebaseConfig & { firestoreDatabaseId?: string } {
  const runtimeOverride: RuntimeFirebaseOverride =
    typeof window !== 'undefined' &&
    (window as Window & { __ALFEWZ_FIREBASE_CONFIG__?: RuntimeFirebaseOverride }).__ALFEWZ_FIREBASE_CONFIG__
      ? (window as Window & { __ALFEWZ_FIREBASE_CONFIG__?: RuntimeFirebaseOverride }).__ALFEWZ_FIREBASE_CONFIG__!
      : {};
  const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env ?? {};
  const validEnvApiKey =
    env.VITE_FIREBASE_API_KEY && /^AIza[0-9A-Za-z_-]{20,}$/.test(env.VITE_FIREBASE_API_KEY.trim())
      ? env.VITE_FIREBASE_API_KEY.trim()
      : '';
  const envOverride: RuntimeFirebaseOverride = {
    ...(validEnvApiKey ? { apiKey: validEnvApiKey } : {}),
    ...(env.VITE_FIREBASE_AUTH_DOMAIN ? { authDomain: env.VITE_FIREBASE_AUTH_DOMAIN.trim() } : {}),
    ...(env.VITE_FIREBASE_PROJECT_ID &&
    (validEnvApiKey || env.VITE_FIREBASE_PROJECT_ID.trim() === firebaseConfig.projectId)
      ? { projectId: env.VITE_FIREBASE_PROJECT_ID.trim() }
      : {}),
    ...(env.VITE_FIREBASE_STORAGE_BUCKET ? { storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET.trim() } : {}),
    ...(env.VITE_FIREBASE_MESSAGING_SENDER_ID
      ? { messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID.trim() }
      : {}),
    ...(env.VITE_FIREBASE_APP_ID ? { appId: env.VITE_FIREBASE_APP_ID.trim() } : {}),
    ...(env.VITE_FIREBASE_DATABASE_ID ? { firestoreDatabaseId: env.VITE_FIREBASE_DATABASE_ID.trim() } : {}),
  };
  return {
    ...firebaseConfig,
    ...envOverride,
    ...runtimeOverride,
  };
}

const effectiveFirebaseConfig = resolveEffectiveFirebaseConfig();
export const EFFECTIVE_FIREBASE_PROJECT_ID = effectiveFirebaseConfig.projectId || '';
const app = initializeApp(effectiveFirebaseConfig);
export const db = getFirestore(
  app,
  effectiveFirebaseConfig.firestoreDatabaseId || 'ai-studio-staffoperationsg-e2f8d130-aa23-4053-bece-1bd96496ac16'
);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function verifyFirestoreConnection(): Promise<boolean> {
  if (!auth.currentUser) return false;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    if (msg.includes('client is offline') || msg.includes('unavailable')) {
      return false;
    }
    // Other errors (such as missing doc or rules check) still indicate server reachability
    return !msg.includes('network') && !msg.includes('transport');
  }
}

export const GOOGLE_REDIRECT_PENDING_KEY = 'alfewz_google_redirect_role';
const GOOGLE_REDIRECT_BACKUP_KEY = 'alfewz_google_redirect_role_ls';
const GOOGLE_REDIRECT_TTL_MS = 10 * 60 * 1000;

export function isEmbeddedInAppBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /WhatsApp|Telegram|FBAN|FBAV|Instagram|Line\/|MicroMessenger|Snapchat|Twitter|;\s*wv\)/i.test(ua);
}

export function setGoogleRedirectPending(role: string): void {
  try {
    window.sessionStorage.setItem(GOOGLE_REDIRECT_PENDING_KEY, role);
  } catch {
    // ignore storage restriction
  }
  try {
    window.localStorage.setItem(
      GOOGLE_REDIRECT_BACKUP_KEY,
      JSON.stringify({ role, ts: Date.now() })
    );
  } catch {
    // ignore storage restriction
  }
}

export function peekGoogleRedirectPending(): string | null {
  try {
    const sessVal = window.sessionStorage.getItem(GOOGLE_REDIRECT_PENDING_KEY);
    if (sessVal) return sessVal;
  } catch {
    // ignore storage restriction
  }
  try {
    const raw = window.localStorage.getItem(GOOGLE_REDIRECT_BACKUP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { role?: unknown; ts?: unknown };
    if (
      typeof parsed.role === 'string' &&
      typeof parsed.ts === 'number' &&
      Date.now() - parsed.ts <= GOOGLE_REDIRECT_TTL_MS
    ) {
      return parsed.role;
    }
    window.localStorage.removeItem(GOOGLE_REDIRECT_BACKUP_KEY);
  } catch {
    // ignore storage restriction
  }
  return null;
}

export function clearGoogleRedirectPending(): void {
  try {
    window.sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
  } catch {
    // ignore storage restriction
  }
  try {
    window.localStorage.removeItem(GOOGLE_REDIRECT_BACKUP_KEY);
  } catch {
    // ignore storage restriction
  }
}

export function consumeGoogleRedirectPending(): string | null {
  const pending = peekGoogleRedirectPending();
  if (pending) {
    clearGoogleRedirectPending();
  }
  return pending;
}

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/classroom.addons.student',
  'https://www.googleapis.com/auth/classroom.addons.teacher',
  'https://www.googleapis.com/auth/classroom.announcements',
  'https://www.googleapis.com/auth/classroom.announcements.readonly',
  'https://www.googleapis.com/auth/classroom.courses',
  'https://www.googleapis.com/auth/classroom.courses.readonly',
  'https://www.googleapis.com/auth/classroom.coursework.me',
  'https://www.googleapis.com/auth/classroom.coursework.me.readonly',
  'https://www.googleapis.com/auth/classroom.coursework.students',
  'https://www.googleapis.com/auth/classroom.coursework.students.readonly',
  'https://www.googleapis.com/auth/classroom.courseworkmaterials',
  'https://www.googleapis.com/auth/classroom.courseworkmaterials.readonly',
  'https://www.googleapis.com/auth/classroom.guardianlinks.me.readonly',
  'https://www.googleapis.com/auth/classroom.guardianlinks.students',
  'https://www.googleapis.com/auth/classroom.guardianlinks.students.readonly',
  'https://www.googleapis.com/auth/classroom.profile.emails',
  'https://www.googleapis.com/auth/classroom.profile.photos',
  'https://www.googleapis.com/auth/classroom.push-notifications',
  'https://www.googleapis.com/auth/classroom.rosters',
  'https://www.googleapis.com/auth/classroom.rosters.readonly',
  'https://www.googleapis.com/auth/classroom.student-submissions.me.readonly',
  'https://www.googleapis.com/auth/classroom.student-submissions.students.readonly',
  'https://www.googleapis.com/auth/classroom.topics',
  'https://www.googleapis.com/auth/classroom.topics.readonly',
  'https://www.googleapis.com/auth/meetings.space.created',
  'https://www.googleapis.com/auth/meetings.space.readonly',
  'https://www.googleapis.com/auth/meetings.space.settings',
  'https://www.googleapis.com/auth/contacts',
  'https://www.googleapis.com/auth/contacts.other.readonly',
  'https://www.googleapis.com/auth/contacts.readonly',
  'https://www.googleapis.com/auth/directory.readonly',
  'https://www.googleapis.com/auth/user.addresses.read',
  'https://www.googleapis.com/auth/user.birthday.read',
  'https://www.googleapis.com/auth/user.emails.read',
  'https://www.googleapis.com/auth/user.gender.read',
  'https://www.googleapis.com/auth/user.organization.read',
  'https://www.googleapis.com/auth/user.phonenumbers.read',
] as const;

let cachedWorkspaceAccessToken: string | null = null;
let cachedWorkspaceTokenUid: string | null = null;
let cachedWorkspaceGrantedScopes: string[] = [];

export function getWorkspaceAccessToken(expectedUid?: string | null): string | null {
  if (!cachedWorkspaceAccessToken) return null;
  if (expectedUid && cachedWorkspaceTokenUid && expectedUid !== cachedWorkspaceTokenUid) {
    return null;
  }
  return cachedWorkspaceAccessToken;
}

export function getWorkspaceGrantedScopes(): string[] {
  return cachedWorkspaceGrantedScopes;
}

export function clearWorkspaceAccessToken(): void {
  cachedWorkspaceAccessToken = null;
  cachedWorkspaceTokenUid = null;
  cachedWorkspaceGrantedScopes = [];
}

export async function signInWithGoogle(redirectRole?: string): Promise<User> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const cred = await signInWithPopup(auth, provider);
    if (cachedWorkspaceTokenUid && cachedWorkspaceTokenUid !== cred.user.uid) {
      clearWorkspaceAccessToken();
    }
    clearGoogleRedirectPending();
    return cred.user;
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
    const inIframe = (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();
    const isMobile =
      typeof navigator !== 'undefined' &&
      /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
    if (
      redirectRole &&
      !inIframe &&
      (code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment' ||
        (isMobile && code === 'auth/cancelled-popup-request'))
    ) {
      setGoogleRedirectPending(redirectRole);
      await signInWithRedirect(auth, provider);
      throw new Error('REDIRECTING_GOOGLE');
    }
    throw err;
  }
}

export async function signInWithGoogleWorkspace(): Promise<{
  user: User;
  accessToken: string;
  grantedScopes: string[];
}> {
  const provider = new GoogleAuthProvider();
  for (const scope of WORKSPACE_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({
    prompt: 'consent select_account',
    include_granted_scopes: 'true',
  });
  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Failed to obtain Google Workspace access token from sign-in.');
  }

  let grantedScopes: string[] = [];
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4000);
    const infoRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(credential.accessToken)}`,
      { signal: controller.signal }
    );
    window.clearTimeout(timer);
    if (infoRes.ok) {
      const info = (await infoRes.json()) as { scope?: string };
      if (typeof info.scope === 'string' && info.scope.trim()) {
        grantedScopes = info.scope.trim().split(/\s+/).filter(Boolean);
        const hasAnyWorkspaceScope = grantedScopes.some(
          (s) =>
            s.includes('/auth/classroom.') ||
            s.includes('/auth/meetings.space') ||
            s.includes('/auth/contacts')
        );
        if (!hasAnyWorkspaceScope) {
          clearWorkspaceAccessToken();
          throw new Error('INSUFFICIENT_WORKSPACE_SCOPES');
        }
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message === 'INSUFFICIENT_WORKSPACE_SCOPES') {
      throw err;
    }
    // Non-fatal if tokeninfo check was blocked by network; API calls will still validate scopes
  }

  cachedWorkspaceAccessToken = credential.accessToken;
  cachedWorkspaceTokenUid = result.user.uid;
  cachedWorkspaceGrantedScopes = grantedScopes;
  return { user: result.user, accessToken: credential.accessToken, grantedScopes };
}

export async function sqlAuthFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('User must be signed in with Google.');
  }
  const idToken = await user.getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${idToken}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}

export async function consumeGoogleRedirectResultDetailed(): Promise<{
  user: User | null;
  error: string | null;
}> {
  try {
    const cred = await getRedirectResult(auth);
    if (cred?.user && cachedWorkspaceTokenUid && cachedWorkspaceTokenUid !== cred.user.uid) {
      clearWorkspaceAccessToken();
    }
    return { user: cred?.user ?? null, error: null };
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
    const msg = err instanceof Error ? err.message : String(err);
    return { user: null, error: code ? `${code}${msg ? `: ${msg}` : ''}` : msg };
  }
}

export async function consumeGoogleRedirectResult(): Promise<User | null> {
  const res = await consumeGoogleRedirectResultDetailed();
  return res.user;
}

export async function signOutFirebase(): Promise<void> {
  clearGoogleRedirectPending();
  clearWorkspaceAccessToken();
  await signOut(auth);
}

