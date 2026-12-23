import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { deactivateAccountRecord } from './src/shared/accountDeactivation.ts';
import { isActivePayrollTarget } from './src/shared/payrollEligibility.ts';
import { consumeSupportWatchTicket, issueSupportWatchTicket } from './src/shared/supportWatchTicket.ts';
import { readBoundedPublicText } from './src/shared/publicRegistrationInput.ts';
import { isStudentStatus } from './src/shared/studentStatus.ts';
import { isEnrollmentType } from './src/shared/enrollmentType.ts';
import { resolveStudentAccountLink } from './src/shared/studentAccountLink.ts';
import crypto from 'node:crypto';
import { passwordVersionTag, signSignedSessionToken, verifySignedSessionToken } from './src/shared/signedSessionToken.ts';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import {
  analyzeStudentNotes,
  askCenterAssistant,
  askSafinatAssistant,
  generateNooraniyaTileSpeech,
  generateQuranCoachSpeech,
  generateStudyCallSpeech,
  getCoachPresetClip,
  hasGeminiApiKey,
  isNooraniyaTileCached,
  parseNooraniyaTimingMode,
  prioritizeFollowupCases,
  startLiveTranscriptionSession,
  verifyAdhkarRecitationAudio,
  verifyNooraniyaRecitationAudio,
  verifyQuranRecitationAudio,
  warmInitialNooraniyaLessonsOnIdle,
  type CoachPresetKind,
  type CoachVoiceId,
  type LiveTranscriptionHandle,
  type NooraniyaTimingMode,
  type NooraniyaVoiceId,
} from './server/ai.ts';
import { QURAN_RECITERS, getQuranMeta, getQuranPage } from './server/quranService.ts';
import {
  EXCLUSIVE_ADMIN_EMAIL,
  generateAdminRecoveryCode,
  generateAdminTransferCode,
  hasAnyRecoveryKey,
  hashRecoveryKey,
  isExclusiveAdminEmail,
  isRecoveryKeyConfigured,
  normalizeTransferCode,
  verifyAnyAdminRecoveryKey,
  verifyRecoveryKeyHash,
} from './server/adminConfig.ts';
import {
  dispatchPushForNotification,
  ensureVapidConfig,
  filterSubscriptionsByAudience,
  isValidPushEndpoint,
  sendWebPushToTargets,
  type PushBroadcastAudience,
} from './server/pushService.ts';
import {
  loadDb,
  makeId,
  pushNotification,
  sanitizeAccount,
  saveDb,
  setOnPushNotificationHook,
  type PushSubscriptionRecord,
} from './server/store.ts';
import {
  deleteSavedClassroom,
  deleteSavedContact,
  deleteSavedMeetSpace,
  getOrCreateSqlUser,
  insertSavedMeetSpace,
  listPublicSavedWorkspaceCatalog,
  listSavedWorkspaceData,
  upsertSavedClassroom,
  upsertSavedContact,
} from './src/db/workspaceStore.ts';
import {
  deleteSqlTuitionRecord,
  readSqlFinanceLedger,
  readSqlFinanceTransactions,
  readSqlFinanceReconciliationSnapshot,
  upsertSqlFinanceTransaction,
  resolveStudentTuitionEtb,
  syncFinanceSnapshotToSql,
  upsertSqlAdjustment,
  upsertSqlExamPayment,
  upsertSqlPayrollRun,
  upsertSqlPayrollSettings,
  upsertSqlSalary,
  upsertSqlTuitionRecord,
} from './src/db/financeStore.ts';
import { requireAuth as requireFirebaseAuth, type FirebaseAuthRequest } from './src/middleware/auth.ts';
import { canCheckOutStaffAttendance } from './src/shared/staffAttendanceRules.ts';
import { createAccountPatchRouter } from './src/shared/accountPatchRouter.ts';
import { SAFINAT_CHAPTERS } from './src/data/safinatChapters.ts';
import { SAFINAT_QUESTIONS } from './src/data/safinatQuestions.ts';
import {
  buildPublicPortalUrl,
  normalizeOrigin,
  resolvePublicPortalOrigin,
  toPublicOrigin,
} from './src/shared/publicUrl.ts';
import {
  isAdminOrOwnerRole,
  isValidRole,
  perms,
  submissionTarget,
} from './src/shared/roles.ts';
import { buildFinanceReconciliation } from './src/shared/financeReconciliation.ts';
import { decodeTuitionProofImageDataUrl } from './src/shared/tuitionProofImage.ts';
import { createSessionAuthMiddleware } from './src/shared/sessionAuthMiddleware.ts';
import { handleTuitionProofImageRequest } from './src/shared/tuitionProofImageHandler.ts';
import { createStaffAttendanceQrRouter } from './src/shared/staffAttendanceQrRouter.ts';
import { canEndSupportCall, resolveSupportCallStudentLink } from './src/shared/supportCallStudentLink.ts';
import { resolveSqlSessionFromToken } from './src/db/sqlSessionAuth.ts';
import { withSqlTransaction } from './src/db/transaction.ts';
import type {
  AccountRecord,
  AdhkarReminderConfig,
  BlogPost,
  CenterComment,
  CenterMediaItem,
  CenterPresetImageKey,
  CenterProfile,
  Course,
  DarsEvaluation,
  DarsLog,
  DarsSubject,
  E2eeEncryptedBackup,
  E2eeEnvelope,
  E2eePublicKeyRecord,
  Exam,
  FinanceTransaction,
  LearnerStudyEvent,
  LeaveReason,
  PayrollAdjustment,
  PayrollRunLine,
  QuranBookmark,
  QuranStudentSchedule,
  Role,
  StaffAttendanceRecord,
  StaffAttendanceStatus,
  StaffMessage,
  Student,
  StudentTuitionPayment,
  StudentTuitionProof,
  StudentDailyAttendanceStatus,
  StudentGroup,
  StudentLoginLinkRecord,
  StudentMeetingAssignment,
  StudentSrsProgress,
  StudyContentReviewItem,
  StudyEventType,
  StudyExamAttempt,
  StudyExamPayment,
  Submission,
  SupportCallMessage,
  SupportCallRecord,
  UstazSlot,
} from './src/shared/types.ts';

interface AuthedRequest extends Request {
  authUser?: AccountRecord;
  activeRole?: Role;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): { ok: boolean; needsRehash: boolean } {
  if (!password || !stored) return { ok: false, needsRehash: false };
  if (stored.startsWith('scrypt:')) {
    const parts = stored.split(':');
    if (parts.length !== 3) return { ok: false, needsRehash: false };
    const [, salt, hashHex] = parts;
    try {
      const expected = Buffer.from(hashHex, 'hex');
      const actual = crypto.scryptSync(password, salt, 64);
      if (expected.length !== actual.length) return { ok: false, needsRehash: false };
      return { ok: crypto.timingSafeEqual(expected, actual), needsRehash: false };
    } catch {
      return { ok: false, needsRehash: false };
    }
  }
  // Legacy seed password comparison (auto-migrated to scrypt on first successful sign-in)
  const a = Buffer.from(password, 'utf8');
  const b = Buffer.from(stored, 'utf8');
  if (a.length !== b.length) return { ok: false, needsRehash: false };
  const ok = crypto.timingSafeEqual(a, b);
  return { ok, needsRehash: ok };
}

const SESSION_SIGNING_SECRET =
  (process.env.SESSION_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function registerSession(
  db: ReturnType<typeof loadDb>,
  account: AccountRecord,
  role: Role
): string {
  const now = Date.now();
  for (const [key, session] of Object.entries(db.sessions)) {
    const createdMs = Date.parse(session.createdAt);
    if (!Number.isFinite(createdMs) || now - createdMs > SESSION_TTL_MS) {
      delete db.sessions[key];
    }
  }
  const sameRoleEntries = Object.entries(db.sessions)
    .filter(([, session]) => session.userId === account.id && session.role === role)
    .sort((a, b) => (a[1].createdAt < b[1].createdAt ? -1 : 1));
  while (sameRoleEntries.length >= 8) {
    const oldest = sameRoleEntries.shift();
    if (oldest) delete db.sessions[oldest[0]];
  }
  const token = issueSessionToken(account, role);
  db.sessions[token] = {
    userId: account.id,
    role,
    createdAt: new Date(now).toISOString(),
  };
  return token;
}

function issueSessionToken(user: AccountRecord, role: Role): string {
  const now = Date.now();
  return signSignedSessionToken({
    uid: user.id,
    role,
    pv: passwordVersionTag(user.password),
    iat: now,
    exp: now + SESSION_TTL_MS,
    jti: crypto.randomBytes(8).toString('hex'),
  }, SESSION_SIGNING_SECRET);
}

function resolveSessionFromToken(
  db: ReturnType<typeof loadDb>,
  token: string | null | undefined
): { user: AccountRecord; role?: Role; issuedAtMs: number } | null {
  if (!token) return null;
  const sess = db.sessions[token];
  if (sess) {
    const user = db.accounts.find((a) => a.id === sess.userId && a.is_active);
    if (!user) return null;
    const createdMs = Date.parse(sess.createdAt);
    if (!Number.isFinite(createdMs) || Date.now() - createdMs > SESSION_TTL_MS) {
      delete db.sessions[token];
      return null;
    }
    if (user.sessions_revoked_before && createdMs < user.sessions_revoked_before) {
      delete db.sessions[token];
      return null;
    }
    return { user, role: sess.role, issuedAtMs: createdMs };
  }
  const payload = verifySignedSessionToken(token, SESSION_SIGNING_SECRET);
  if (!payload) return null;
  const user = db.accounts.find((a) => a.id === payload.uid && a.is_active);
  if (!user) return null;
  if (payload.pv !== passwordVersionTag(user.password)) return null;
  if (user.sessions_revoked_before && payload.iat < user.sessions_revoked_before) return null;
  db.sessions[token] = {
    userId: user.id,
    role: payload.role,
    createdAt: new Date(payload.iat).toISOString(),
  };
  return { user, role: payload.role, issuedAtMs: payload.iat };
}

function hashStudentLinkToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

const studentLinkAttempts = new Map<string, { count: number; resetAt: number }>();
const studentPinAttempts = new Map<string, { count: number; resetAt: number }>();

function checkStudentPinRateLimit(key: string): boolean {
  const now = Date.now();
  if (studentPinAttempts.size > 2000) {
    for (const [k, v] of studentPinAttempts.entries()) {
      if (now > v.resetAt) studentPinAttempts.delete(k);
    }
  }
  const entry = studentPinAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    studentPinAttempts.set(key, { count: 1, resetAt: now + 15 * 60_000 });
    return true;
  }
  if (entry.count >= 5) return false;
  entry.count += 1;
  return true;
}

function checkStudentLinkRateLimit(ipKey: string): boolean {
  const now = Date.now();
  if (studentLinkAttempts.size > 1000) {
    for (const [k, v] of studentLinkAttempts.entries()) {
      if (now > v.resetAt) studentLinkAttempts.delete(k);
    }
  }
  const entry = studentLinkAttempts.get(ipKey);
  if (!entry || now > entry.resetAt) {
    studentLinkAttempts.set(ipKey, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 25) return false;
  entry.count += 1;
  return true;
}

function revokeUserLinksAndSessions(
  db: ReturnType<typeof loadDb>,
  opts: { studentId?: string | null; userId?: string | null; allRoles?: boolean }
): void {
  for (const link of db.studentLoginLinks) {
    if (
      (opts.studentId && link.student_id === opts.studentId) ||
      (opts.userId && link.user_id === opts.userId)
    ) {
      link.revoked = true;
    }
  }
  if (opts.userId) {
    // Stateless signed sessions can be reconstructed after their DB entry is deleted.
    // Advance the account-wide cutoff whenever every role is being revoked.
    if (opts.allRoles) {
      const account = db.accounts.find((a) => a.id === opts.userId);
      if (account) account.sessions_revoked_before = Date.now();
    }
    for (const [tok, sess] of Object.entries(db.sessions)) {
      if (sess.userId === opts.userId && (opts.allRoles || sess.role === 'student')) {
        delete db.sessions[tok];
      }
    }
  }
}

function revokeStudentLinksAndSessions(
  db: ReturnType<typeof loadDb>,
  opts: { studentId?: string | null; userId?: string | null }
): void {
  revokeUserLinksAndSessions(db, opts);
}

function verifyPortableLoginLinkToken(rawToken: string): {
  jti: string;
  uid: string;
  sid: string | null;
  role: Role;
  iat: number;
  exp: number;
} | null {
  if (!rawToken.startsWith('pl1.')) return null;
  const parts = rawToken.split('.');
  if (parts.length !== 3) return null;
  const [, b64, sig] = parts;
  if (!b64 || !sig) return null;
  try {
    const expectedSig = crypto
      .createHmac('sha256', SESSION_SIGNING_SECRET)
      .update(`pl1:${b64}`)
      .digest('base64url');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    const actualBuf = Buffer.from(sig, 'utf8');
    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
      return null;
    }
    const payload = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8')) as {
      jti?: string;
      uid?: string;
      sid?: string | null;
      role?: string;
      iat?: number;
      exp?: number;
    };
    if (
      !payload.jti ||
      !payload.uid ||
      !isValidRole(payload.role) ||
      typeof payload.iat !== 'number' ||
      typeof payload.exp !== 'number'
    ) {
      return null;
    }
    return {
      jti: payload.jti,
      uid: payload.uid,
      sid: payload.sid ?? null,
      role: payload.role,
      iat: payload.iat,
      exp: payload.exp,
    };
  } catch {
    return null;
  }
}

function issuePortalLoginLinkRecord(
  db: ReturnType<typeof loadDb>,
  opts: { studentId: string | null; userId: string; targetRole: Role; createdBy: string }
): { loginPath: string; expiresAt: string; role: Role } {
  const activeForUser = db.studentLoginLinks.filter(
    (l) => l.user_id === opts.userId && !l.revoked && Date.parse(l.expires_at) > Date.now()
  );
  if (activeForUser.length >= 5) {
    activeForUser.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
    for (let i = 0; i <= activeForUser.length - 5; i++) {
      activeForUser[i].revoked = true;
    }
  }
  const linkId = makeId('slink');
  const now = Date.now();
  const expiresAtMs = now + 30 * 24 * 60 * 60 * 1000;
  const expiresAt = new Date(expiresAtMs).toISOString();
  const payloadObj = {
    jti: linkId,
    uid: opts.userId,
    sid: opts.studentId,
    role: opts.targetRole,
    iat: now,
    exp: expiresAtMs,
  };
  const b64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(`pl1:${b64}`)
    .digest('base64url');
  const rawToken = `pl1.${b64}.${sig}`;
  const record: StudentLoginLinkRecord = {
    id: linkId,
    token_hash: hashStudentLinkToken(rawToken),
    student_id: opts.studentId,
    user_id: opts.userId,
    target_role: opts.targetRole,
    created_by: opts.createdBy,
    created_at: new Date(now).toISOString(),
    expires_at: expiresAt,
    last_used_at: null,
    use_count: 0,
    revoked: false,
  };
  db.studentLoginLinks.unshift(record);
  if (db.studentLoginLinks.length > 1000) {
    db.studentLoginLinks = db.studentLoginLinks.filter(
      (l) => !l.revoked && Date.parse(l.expires_at) > now
    );
  }
  return {
    loginPath: `/login/${opts.targetRole}?token=${encodeURIComponent(rawToken)}`,
    expiresAt,
    role: opts.targetRole,
  };
}

function issueStudentLoginLinkRecord(
  db: ReturnType<typeof loadDb>,
  opts: { studentId: string | null; userId: string; createdBy: string }
): { loginPath: string; expiresAt: string } {
  const issued = issuePortalLoginLinkRecord(db, { ...opts, targetRole: 'student' });
  return { loginPath: issued.loginPath, expiresAt: issued.expiresAt };
}

function getRequestOrigin(req?: Request): string {
  if (!req) return '';
  const forwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim();
  const host = forwardedHost || String(req.headers.host || '').trim();
  if (!host) return '';
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim();
  const proto = forwardedProto || (host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https');
  return normalizeOrigin(`${proto}://${host}`);
}

function getServerPublicAppUrl(db: ReturnType<typeof loadDb>, req?: Request): string {
  const envPublic = process.env.PUBLIC_APP_URL || process.env.SHARED_APP_URL || '';
  const envApp = process.env.APP_URL || '';
  const reqOrigin = getRequestOrigin(req);
  return resolvePublicPortalOrigin({
    configuredPortalUrl: db.centerProfile?.portal_base_url,
    envPublicUrl: envPublic,
    serverPublicUrl: envApp,
    currentOrigin: reqOrigin,
  });
}

type ServerFirebaseConfig = {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
  firestoreDatabaseId?: string;
};

function isValidFirebaseApiKey(v: string): boolean {
  return /^AIza[0-9A-Za-z_-]{20,}$/.test(v);
}

function isRealFirebaseEnv(v: string): boolean {
  return Boolean(v) && !/^(MY_|YOUR_|REPLACE_|CHANGE_|PLACEHOLDER)/i.test(v);
}

function readFileFirebaseConfig(): ServerFirebaseConfig {
  const cfgPath = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(import.meta.dirname, 'firebase-applet-config.json'),
  ].find((p) => fs.existsSync(p));
  if (!cfgPath) return {};
  try {
    return JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as ServerFirebaseConfig;
  } catch {
    return {};
  }
}

let warnedIncompleteFirebaseOverride = false;

function getServerFirebaseConfigOverride(): Partial<ServerFirebaseConfig> | null {
  const fileCfg = readFileFirebaseConfig();
  const rawApiKey = (process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY || '').trim();
  const apiKey = isValidFirebaseApiKey(rawApiKey) ? rawApiKey : '';
  const rawProjectId = (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || '').trim();
  const rawValidProjectId = isRealFirebaseEnv(rawProjectId) ? rawProjectId : '';
  const isForeignProjectOverride =
    Boolean(rawValidProjectId) && Boolean(fileCfg.projectId) && rawValidProjectId !== fileCfg.projectId;
  if (isForeignProjectOverride && !apiKey) {
    if (!warnedIncompleteFirebaseOverride) {
      warnedIncompleteFirebaseOverride = true;
      console.warn(
        '[firebase-auth] Ignoring incomplete custom FIREBASE_PROJECT_ID override because a valid FIREBASE_API_KEY was not provided.'
      );
    }
    return null;
  }
  const projectId = rawValidProjectId;
  const explicitAuthDomain = (
    process.env.FIREBASE_AUTH_DOMAIN ||
    process.env.VITE_FIREBASE_AUTH_DOMAIN ||
    ''
  ).trim();
  const authDomain = isRealFirebaseEnv(explicitAuthDomain)
    ? explicitAuthDomain
    : projectId
    ? `${projectId}.firebaseapp.com`
    : '';
  const rawStorageBucket = (process.env.FIREBASE_STORAGE_BUCKET || process.env.VITE_FIREBASE_STORAGE_BUCKET || '').trim();
  const storageBucket = isRealFirebaseEnv(rawStorageBucket) ? rawStorageBucket : '';
  const rawMessagingSenderId = (
    process.env.FIREBASE_MESSAGING_SENDER_ID ||
    process.env.VITE_FIREBASE_MESSAGING_SENDER_ID ||
    ''
  ).trim();
  const messagingSenderId = isRealFirebaseEnv(rawMessagingSenderId) ? rawMessagingSenderId : '';
  const rawAppId = (process.env.FIREBASE_APP_ID || process.env.VITE_FIREBASE_APP_ID || '').trim();
  const appId = isRealFirebaseEnv(rawAppId) ? rawAppId : '';
  const rawFirestoreDatabaseId = (
    process.env.FIREBASE_DATABASE_ID ||
    process.env.VITE_FIREBASE_DATABASE_ID ||
    ''
  ).trim();
  const firestoreDatabaseId = isRealFirebaseEnv(rawFirestoreDatabaseId) ? rawFirestoreDatabaseId : '';
  const override: Partial<ServerFirebaseConfig> = {
    ...(apiKey ? { apiKey } : {}),
    ...(authDomain ? { authDomain } : {}),
    ...(projectId ? { projectId } : {}),
    ...(storageBucket ? { storageBucket } : {}),
    ...(messagingSenderId ? { messagingSenderId } : {}),
    ...(appId ? { appId } : {}),
    ...(firestoreDatabaseId ? { firestoreDatabaseId } : {}),
  };
  return Object.keys(override).length > 0 ? override : null;
}

function getServerFirebaseConfig(): ServerFirebaseConfig {
  const fileCfg = readFileFirebaseConfig();
  const override = getServerFirebaseConfigOverride();
  return override ? { ...fileCfg, ...override } : fileCfg;
}

function injectFirebaseRuntimeOverride(html: string): string {
  const override = getServerFirebaseConfigOverride();
  if (!override) return html;
  const serialized = JSON.stringify(override).replace(/</g, '\\u003c');
  const scriptTag = `<script>window.__ALFEWZ_FIREBASE_CONFIG__=${serialized};</script>`;
  return html.includes('</head>') ? html.replace('</head>', `${scriptTag}</head>`) : `${scriptTag}${html}`;
}

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let cachedFirebaseCerts: Record<string, string> | null = null;
let cachedFirebaseCertsExpiresAt = 0;
let cachedFirebaseJwks: Array<Record<string, unknown>> | null = null;
let cachedFirebaseJwksExpiresAt = 0;

async function fetchFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string> | null> {
  const now = Date.now();
  if (!forceRefresh && cachedFirebaseCerts && now < cachedFirebaseCertsExpiresAt) {
    return cachedFirebaseCerts;
  }
  const res = await fetch(FIREBASE_CERTS_URL, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) return cachedFirebaseCerts;
  const certs = (await res.json()) as Record<string, string>;
  const cc = res.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.max(60, Math.min(86_400, Number(maxAgeMatch[1]))) : 3600;
  cachedFirebaseCerts = certs;
  cachedFirebaseCertsExpiresAt = now + ttlSec * 1000;
  return certs;
}

async function fetchFirebasePublicJwks(
  forceRefresh = false
): Promise<Array<Record<string, unknown>> | null> {
  const now = Date.now();
  if (!forceRefresh && cachedFirebaseJwks && now < cachedFirebaseJwksExpiresAt) {
    return cachedFirebaseJwks;
  }
  const res = await fetch(FIREBASE_JWKS_URL, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) return cachedFirebaseJwks;
  const data = (await res.json()) as { keys?: Array<Record<string, unknown>> };
  if (!Array.isArray(data.keys) || data.keys.length === 0) return cachedFirebaseJwks;
  const cc = res.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.max(60, Math.min(86_400, Number(maxAgeMatch[1]))) : 3600;
  cachedFirebaseJwks = data.keys;
  cachedFirebaseJwksExpiresAt = now + ttlSec * 1000;
  return data.keys;
}

async function resolveFirebaseVerifyKey(kid: string): Promise<{
  key: crypto.KeyObject | null;
  unavailable: boolean;
}> {
  let anySourceSucceeded = false;
  try {
    let certs = await fetchFirebasePublicCerts(false);
    if (certs && Object.keys(certs).length > 0) {
      anySourceSucceeded = true;
      if (!certs[kid]) {
        certs = await fetchFirebasePublicCerts(true);
      }
      if (certs?.[kid]) {
        return { key: new crypto.X509Certificate(certs[kid]).publicKey, unavailable: false };
      }
    }
  } catch {
    // fallback to JWK endpoint below
  }

  try {
    let jwks = await fetchFirebasePublicJwks(false);
    if (jwks && jwks.length > 0) {
      anySourceSucceeded = true;
      let match = jwks.find((k) => k.kid === kid);
      if (!match) {
        jwks = await fetchFirebasePublicJwks(true);
        match = jwks?.find((k) => k.kid === kid);
      }
      if (match) {
        return {
          key: crypto.createPublicKey({ key: match as crypto.JsonWebKey, format: 'jwk' }),
          unavailable: false,
        };
      }
    }
  } catch {
    // ignore and report availability below
  }

  return { key: null, unavailable: !anySourceSucceeded };
}

function decodeJwtPart(b64Url: string): Record<string, unknown> | null {
  try {
    const padLen = (4 - (b64Url.length % 4)) % 4;
    const b64 = b64Url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
    return JSON.parse(Buffer.from(b64, 'base64').toString('utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

type VerifiedFirebaseUser = {
  email: string;
  emailVerified: boolean;
  displayName?: string;
  localId?: string;
};

type FirebaseVerifyFailureCode =
  | 'MALFORMED_TOKEN'
  | 'INVALID_ALG'
  | 'PROJECT_NOT_CONFIGURED'
  | 'CERTS_UNAVAILABLE'
  | 'UNKNOWN_KID'
  | 'INVALID_SIGNATURE'
  | 'PROJECT_MISMATCH'
  | 'ISSUER_MISMATCH'
  | 'INVALID_SUB'
  | 'TOKEN_EXPIRED'
  | 'TOKEN_IAT_FUTURE'
  | 'EMAIL_UNVERIFIED'
  | 'LOOKUP_FAILED';

type FirebaseVerifyResult =
  | { ok: true; user: VerifiedFirebaseUser }
  | { ok: false; code: FirebaseVerifyFailureCode; tokenAud?: string; serverProjectId?: string };

async function verifyFirebaseIdTokenDetailed(idToken: string): Promise<FirebaseVerifyResult> {
  const cfg = getServerFirebaseConfig();
  const cleanToken = idToken.trim();
  const parts = cleanToken.split('.');
  if (parts.length !== 3) return { ok: false, code: 'MALFORMED_TOKEN' };

  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeJwtPart(headerB64);
  const payload = decodeJwtPart(payloadB64);
  if (!header || !payload) {
    return { ok: false, code: 'MALFORMED_TOKEN' };
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid.length === 0) {
    return { ok: false, code: 'INVALID_ALG' };
  }

  let certLookupUnavailable = false;
  if (cfg.projectId) {
    const resolvedKey = await resolveFirebaseVerifyKey(header.kid);
    if (resolvedKey.unavailable) {
      certLookupUnavailable = true;
    } else if (!resolvedKey.key) {
      return { ok: false, code: 'UNKNOWN_KID' };
    } else {
      const verifier = crypto.createVerify('RSA-SHA256');
      verifier.update(`${headerB64}.${payloadB64}`);
      verifier.end();
      const padLen = (4 - (sigB64.length % 4)) % 4;
      const sigBuf = Buffer.from(
        sigB64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen),
        'base64'
      );
      const sigValid = verifier.verify(resolvedKey.key, sigBuf);
      if (!sigValid) {
        return { ok: false, code: 'INVALID_SIGNATURE' };
      }

      const tokenAud = typeof payload.aud === 'string' ? payload.aud : '';
      const expectedIss = `https://securetoken.google.com/${cfg.projectId}`;
      if (tokenAud !== cfg.projectId) {
        return {
          ok: false,
          code: 'PROJECT_MISMATCH',
          tokenAud,
          serverProjectId: cfg.projectId,
        };
      }
      if (payload.iss !== expectedIss) {
        return {
          ok: false,
          code: 'ISSUER_MISMATCH',
          tokenAud,
          serverProjectId: cfg.projectId,
        };
      }

      const sub = typeof payload.sub === 'string' ? payload.sub : '';
      if (sub.length === 0 || sub.length > 128) {
        return { ok: false, code: 'INVALID_SUB' };
      }

      const nowSec = Math.floor(Date.now() / 1000);
      const exp = typeof payload.exp === 'number' ? payload.exp : 0;
      const iat = typeof payload.iat === 'number' ? payload.iat : 0;
      if (exp <= nowSec - 120) {
        return { ok: false, code: 'TOKEN_EXPIRED' };
      }
      if (iat > nowSec + 600) {
        return { ok: false, code: 'TOKEN_IAT_FUTURE' };
      }

      const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
      if (!email || payload.email_verified !== true) {
        return { ok: false, code: 'EMAIL_UNVERIFIED' };
      }

      return {
        ok: true,
        user: {
          email,
          emailVerified: true,
          displayName: typeof payload.name === 'string' ? payload.name : undefined,
          localId: sub,
        },
      };
    }
  } else {
    certLookupUnavailable = true;
  }

  if (!certLookupUnavailable || !cfg.apiKey || !isValidFirebaseApiKey(cfg.apiKey)) {
    return { ok: false, code: cfg.projectId ? 'CERTS_UNAVAILABLE' : 'PROJECT_NOT_CONFIGURED' };
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.authDomain) {
    headers.Referer = `https://${cfg.authDomain}/`;
  }
  const lookupRes = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(cfg.apiKey)}`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ idToken: cleanToken }),
      signal: AbortSignal.timeout(5000),
    }
  );
  if (!lookupRes.ok) {
    return { ok: false, code: 'LOOKUP_FAILED' };
  }
  const lookupData = (await lookupRes.json()) as {
    users?: Array<{ email?: string; emailVerified?: boolean; displayName?: string; localId?: string }>;
  };
  const fbUser = lookupData.users?.[0];
  if (!fbUser?.email) return { ok: false, code: 'LOOKUP_FAILED' };
  if (!fbUser.emailVerified) return { ok: false, code: 'EMAIL_UNVERIFIED' };
  return {
    ok: true,
    user: {
      email: fbUser.email.trim().toLowerCase(),
      emailVerified: true,
      displayName: fbUser.displayName,
      localId: fbUser.localId,
    },
  };
}

function getToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return null;
}

const requireAuth = createSessionAuthMiddleware({ getDb: loadDb, resolveSession: resolveSessionFromToken });

const requireSqlAuth = createSessionAuthMiddleware({
  getDb: () => null,
  resolveSession: (_db, token) =>
    withSqlTransaction((client) => resolveSqlSessionFromToken(client, token, SESSION_SIGNING_SECRET)),
});

if (process.env.STAFF_ATTENDANCE_QR_SQL_ENABLED === 'true') {
  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.trim().length < 32) {
    throw new Error('STAFF_ATTENDANCE_QR_SQL_ENABLED requires an explicitly configured SESSION_SECRET of at least 32 characters.');
  }
  if (process.env.SQL_ACCOUNT_SESSION_CUTOVER_COMPLETE !== 'true') {
    throw new Error('STAFF_ATTENDANCE_QR_SQL_ENABLED requires verified SQL account/session cutover.');
  }
}


const PAYROLL_STAFF_ROLES: Role[] = [
  'admin',
  'finance',
  'supervisor',
  'operator',
  'media_officer',
  'qa',
  'ustaz',
];

function getEffectiveSalary(db: ReturnType<typeof loadDb>, userId: string, upToMonth: string): number {
  const cutoff = `${upToMonth}-31`;
  const candidates = db.salaries
    .filter((s) => s.user_id === userId && s.effective_from <= cutoff)
    .sort((a, b) => (a.effective_from < b.effective_from ? 1 : -1));
  return candidates[0]?.monthly_salary ?? 0;
}

function getScopedNotifications(db: ReturnType<typeof loadDb>, user: AccountRecord, role: Role) {
  return db.notifications
    .filter((n) => n.user_id === user.id || (!n.user_id && (!n.target_role || n.target_role === role)))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .slice(0, 200);
}

function getScopedMessages(db: ReturnType<typeof loadDb>, user: AccountRecord, role: Role): StaffMessage[] {
  return db.staffMessages
    .filter((m) => m.target_role === role || m.sender_id === user.id || (role === 'owner' && m.target_role === 'admin'))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .slice(0, 200);
}

function parseMinutesHHMM(hhmm: string): number | null {
  if (!/^\d{2}:\d{2}$/.test(hhmm)) return null;
  const [h, m] = hhmm.split(':').map(Number);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

function isValidSlotTimeRange(startTime: string, endTime: string): boolean {
  const start = parseMinutesHHMM(startTime);
  const end = parseMinutesHHMM(endTime);
  // Overnight classes are supported; identical times are ambiguous and rejected.
  return start !== null && end !== null && start !== end;
}

function isValidMeetingUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function isLiveStreamManager(role?: Role | null): boolean {
  return role === 'admin' || role === 'owner' || role === 'media_officer';
}

function isStealthObserverRole(role?: Role | null): boolean {
  return role === 'admin' || role === 'owner' || role === 'supervisor';
}

function normalizeLiveRoomId(raw: unknown): string {
  const cleaned = typeof raw === 'string' ? raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) : '';
  return cleaned || 'main';
}

function canHostLiveRoom(role: Role | undefined | null, _userId: string, roomId: string): boolean {
  if (!role) return false;
  if (isLiveStreamManager(role)) return true;
  if (role === 'ustaz' && roomId !== 'main') return true;
  return false;
}

const LIVE_HOST_SECRET = process.env.SESSION_SECRET || crypto.createHash('sha256').update(process.cwd() + ':alfalah-live-host').digest('hex');

function computeLiveHostKey(roomId: string): string {
  const cleanRoom = normalizeLiveRoomId(roomId);
  return crypto.createHmac('sha256', LIVE_HOST_SECRET).update(`room:${cleanRoom}`).digest('hex').slice(0, 24);
}

function verifyLiveHostKey(roomId: string, candidate: unknown): boolean {
  if (typeof candidate !== 'string' || candidate.length < 16) return false;
  const expected = computeLiveHostKey(roomId);
  try {
    const a = Buffer.from(candidate.trim(), 'utf8');
    const b = Buffer.from(expected, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function hasActiveLiveManagerSession(db: ReturnType<typeof loadDb>): boolean {
  return Object.values(db.sessions).some((s) => isLiveStreamManager(s.role));
}

function sanitizeLiveStreamForRole(db: ReturnType<typeof loadDb>, role: Role) {
  if (db.liveStream.is_live || isLiveStreamManager(role)) {
    return db.liveStream;
  }
  return {
    title_en: db.liveStream.title_en,
    title_am: db.liveStream.title_am,
    url: '',
    embed_url: '',
    is_live: false,
    updated_at: db.liveStream.updated_at,
  };
}

function activateLiveStreamForManager(db: ReturnType<typeof loadDb>, account: AccountRecord, role: Role): void {
  if (!isLiveStreamManager(role)) return;
  const wasLive = db.liveStream.is_live;
  db.liveStream.is_live = true;
  db.liveStream.updated_by = account.id;
  db.liveStream.updated_at = new Date().toISOString();
  if (!wasLive) {
    pushNotification(db, {
      target_role: null,
      title_en: `Live stream started: ${db.liveStream.title_en}`,
      title_am: `ቀጥታ ስርጭት ተጀምሯል፦ ${db.liveStream.title_am}`,
      link: '/live',
    });
  }
}

interface LiveSignalMsg {
  id: string;
  fromId: string;
  fromUserId?: string;
  fromName: string;
  fromPubKey?: JsonWebKey;
  type:
    | 'viewer-join'
    | 'offer'
    | 'answer'
    | 'ice'
    | 'viewer-leave'
    | 'host-stopped'
    | 'stage-offer'
    | 'stage-answer'
    | 'stage-ice'
    | 'stage-stop';
  payload?: unknown;
  ts: number;
}

interface LiveAnnotationStroke {
  id: string;
  color: string;
  width: number;
  points: Array<{ x: number; y: number }>;
}

interface LivePollState {
  id: string;
  question: string;
  options: Array<{ id: string; text: string }>;
  votesByUser: Record<string, string>;
  isOpen: boolean;
  createdAt: string;
}


interface LiveCaptionEntry {
  id: string;
  text: string;
  ts: number;
}

const ALLOWED_CAPTION_LANGS = new Set(['auto', 'am-ET', 'ar-SA', 'en-US']);

interface WsLiveClient {
  ws: WebSocket;
  roomId: string;
  peerId: string;
  userId: string;
  name: string;
  role: Role;
  isHost: boolean;
  isPublic: boolean;
  stealth: boolean;
  avSubscribed: boolean;
  lastRelayEpoch: number;
}

interface LiveViewerRecord {
  id: string;
  userId: string;
  name: string;
  role: Role;
  lastSeen: number;
  stealth?: boolean;
}

interface LiveRoomState {
  roomId: string;
  title: string;
  broadcast: {
    active: boolean;
    sessionId: string;
    hostUserId: string;
    hostName: string;
    hostPubKey: JsonWebKey | null;
    hostFingerprint: string;
    mode: 'camera' | 'screen' | 'audio';
    quality: 'sd' | 'hd' | 'fhd';
    hostMicMuted: boolean;
    startedAt: number;
    hostHeartbeat: number;
  };
  relay: {
    sessionId: string;
    mimeType: string;
    epoch: number;
    needKeyframe: boolean;
    lastResetAt: number;
    initChunk: Buffer | null;
    chunks: Array<{ seq: number; data: Buffer; ts: number }>;
  };
  universalRelay: {
    sessionId: string;
    frameSeq: number;
    frameB64: string;
    frameMime: string;
    frameTs: number;
    audioSeq: number;
    audioChunks: Array<{ seq: number; sampleRate: number; b64: string; ts: number }>;
    requestedUntil: number;
  };
  viewers: Map<string, LiveViewerRecord>;
  signals: Map<string, LiveSignalMsg[]>;
  annotations: LiveAnnotationStroke[];
  annotationRev: number;
  activePoll: LivePollState | null;
  mutedUserIds: Set<string>;
  muteAllViewers: boolean;
  allowAllStage: boolean;
  stageAllowedUserIds: Set<string>;
  stageDeniedUserIds: Set<string>;
  captions: {
    active: boolean;
    sessionId: string;
    language: string;
    interimText: string;
    entries: LiveCaptionEntry[];
    engine: 'gemini' | 'browser' | null;
    session: LiveTranscriptionHandle | null;
    sessionPromise: Promise<LiveTranscriptionHandle | null> | null;
    lastFinalAt: number;
  };
  wsClients: Set<WsLiveClient>;
  wsByPeerId: Map<string, Set<WebSocket>>;
}

function createLiveRoomState(roomId: string): LiveRoomState {
  return {
    roomId,
    title: roomId === 'main' ? 'Al-Falah Direct Live Broadcast' : `Live Class · ${roomId}`,
    broadcast: {
      active: false,
      sessionId: '',
      hostUserId: '',
      hostName: '',
      hostPubKey: null,
      hostFingerprint: '',
      mode: 'camera',
      quality: 'hd',
      hostMicMuted: false,
      startedAt: 0,
      hostHeartbeat: 0,
    },
    relay: {
      sessionId: '',
      mimeType: '',
      epoch: 0,
      needKeyframe: false,
      lastResetAt: 0,
      initChunk: null,
      chunks: [],
    },
    universalRelay: {
      sessionId: '',
      frameSeq: 0,
      frameB64: '',
      frameMime: 'image/jpeg',
      frameTs: 0,
      audioSeq: 0,
      audioChunks: [],
      requestedUntil: 0,
    },
    viewers: new Map(),
    signals: new Map(),
    annotations: [],
    annotationRev: 0,
    activePoll: null,
    mutedUserIds: new Set(),
    muteAllViewers: false,
    allowAllStage: false,
    stageAllowedUserIds: new Set(),
    stageDeniedUserIds: new Set(),
    captions: {
      active: false,
      sessionId: '',
      language: 'auto',
      interimText: '',
      entries: [],
      engine: null,
      session: null,
      sessionPromise: null,
      lastFinalAt: 0,
    },
    wsClients: new Set(),
    wsByPeerId: new Map(),
  };
}

const liveRooms = new Map<string, LiveRoomState>();

function getLiveRoom(roomIdRaw?: unknown): LiveRoomState {
  const roomId = normalizeLiveRoomId(roomIdRaw);
  let room = liveRooms.get(roomId);
  if (!room) {
    room = createLiveRoomState(roomId);
    liveRooms.set(roomId, room);
  }
  return room;
}

const wsLiveClients = new Map<WebSocket, WsLiveClient>();

function clearLiveRelay(room: LiveRoomState): void {
  room.relay.sessionId = '';
  room.relay.mimeType = '';
  room.relay.epoch = 0;
  room.relay.needKeyframe = false;
  room.relay.lastResetAt = 0;
  room.relay.initChunk = null;
  room.relay.chunks = [];
  room.universalRelay.sessionId = '';
  room.universalRelay.frameSeq = 0;
  room.universalRelay.frameB64 = '';
  room.universalRelay.frameMime = 'image/jpeg';
  room.universalRelay.frameTs = 0;
  room.universalRelay.audioSeq = 0;
  room.universalRelay.audioChunks = [];
  room.universalRelay.requestedUntil = 0;
}

function normalizeCaptionLang(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  return ALLOWED_CAPTION_LANGS.has(s) ? s : 'auto';
}

function serializeLiveCaptions(room: LiveRoomState) {
  return {
    active: room.captions.active,
    language: room.captions.language,
    interimText: room.captions.interimText,
    entries: room.captions.entries.slice(-80),
    engine: room.captions.engine,
  };
}

function isViewerStageAllowed(room: LiveRoomState, userId: string): boolean {
  if (room.muteAllViewers || room.mutedUserIds.has(userId) || room.stageDeniedUserIds.has(userId)) {
    return false;
  }
  return room.allowAllStage || room.stageAllowedUserIds.has(userId);
}

function serializeLivePoll(poll: LivePollState | null, userId: string) {
  if (!poll) return null;
  const voteCounts: Record<string, number> = {};
  for (const opt of poll.options) voteCounts[opt.id] = 0;
  for (const v of Object.values(poll.votesByUser)) {
    if (v in voteCounts) voteCounts[v] += 1;
  }
  const totalVotes = Object.values(voteCounts).reduce((sum, n) => sum + n, 0);
  return {
    id: poll.id,
    question: poll.question,
    isOpen: poll.isOpen,
    createdAt: poll.createdAt,
    totalVotes,
    myVote: poll.votesByUser[userId] ?? null,
    options: poll.options.map((o) => ({
      id: o.id,
      text: o.text,
      votes: voteCounts[o.id] ?? 0,
    })),
  };
}

function getUniqueViewerRoster(room: LiveRoomState) {
  const byUser = new Map<
    string,
    { userId: string; name: string; role: Role; muted: boolean; stageAllowed: boolean }
  >();
  for (const v of room.viewers.values()) {
    // 100% stealth enforcement: silently observing Admin/Owner/Supervisor entries are NEVER returned to the Ustaz host
    if (v.stealth) continue;
    byUser.set(v.userId, {
      userId: v.userId,
      name: v.name,
      role: v.role,
      muted: room.muteAllViewers || room.mutedUserIds.has(v.userId),
      stageAllowed: isViewerStageAllowed(room, v.userId),
    });
  }
  const viewers = [...byUser.values()];
  return { count: viewers.length, viewers };
}

function isValidEcPublicJwk(raw: unknown): raw is JsonWebKey {
  if (!raw || typeof raw !== 'object') return false;
  const k = raw as Record<string, unknown>;
  return (
    k.kty === 'EC' &&
    k.crv === 'P-256' &&
    typeof k.x === 'string' &&
    k.x.length >= 20 &&
    k.x.length <= 120 &&
    typeof k.y === 'string' &&
    k.y.length >= 20 &&
    k.y.length <= 120 &&
    !('d' in k)
  );
}

function sanitizeEcPublicJwk(k: JsonWebKey): JsonWebKey {
  return {
    kty: 'EC',
    crv: 'P-256',
    x: k.x,
    y: k.y,
    ext: true,
  };
}

function isValidE2eeEnvelope(raw: unknown): raw is E2eeEnvelope {
  if (!raw || typeof raw !== 'object') return false;
  const e = raw as Record<string, unknown>;
  if (e.v !== 1 || !isValidEcPublicJwk(e.ephemPub)) return false;
  if (typeof e.iv !== 'string' || e.iv.length < 8 || e.iv.length > 64) return false;
  if (typeof e.ciphertext !== 'string' || e.ciphertext.length < 8 || e.ciphertext.length > 48000) return false;
  if (!e.envelopes || typeof e.envelopes !== 'object') return false;
  const entries = Object.entries(e.envelopes as Record<string, unknown>);
  if (entries.length === 0 || entries.length > 100) return false;
  for (const [uid, box] of entries) {
    if (!uid || !box || typeof box !== 'object') return false;
    const b = box as Record<string, unknown>;
    if (typeof b.iv !== 'string' || b.iv.length < 8 || b.iv.length > 64) return false;
    if (typeof b.wrappedKey !== 'string' || b.wrappedKey.length < 16 || b.wrappedKey.length > 512) return false;
  }
  return true;
}

function computeJwkFingerprint(pub: JsonWebKey): string {
  const canonical = JSON.stringify({ crv: pub.crv, kty: pub.kty, x: pub.x, y: pub.y });
  const hex = crypto.createHash('sha256').update(canonical).digest('hex').toUpperCase();
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`;
}

function sendWsJson(ws: WebSocket, data: unknown): boolean {
  if (ws.readyState !== WebSocket.OPEN) return false;
  try {
    ws.send(JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

function broadcastToLiveViewers(
  room: LiveRoomState,
  data: unknown,
  opts?: { avOnly?: boolean; fallbackAudioOnlyData?: unknown }
): void {
  const serialized = JSON.stringify(data);
  const serializedFallback =
    opts?.fallbackAudioOnlyData !== undefined ? JSON.stringify(opts.fallbackAudioOnlyData) : null;
  for (const client of room.wsClients) {
    if (client.isHost) continue;
    if (opts?.avOnly && !client.avSubscribed) continue;
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    const queued = client.ws.bufferedAmount ?? 0;
    try {
      if (serializedFallback !== null && queued > 220_000) {
        if (queued < 1_500_000) {
          client.ws.send(serializedFallback);
        }
        continue;
      }
      if (opts?.avOnly && queued > 1_500_000) {
        continue;
      }
      client.ws.send(serialized);
    } catch {
      // ignore transient socket send failure
    }
  }
}

function broadcastLivePollState(room: LiveRoomState): void {
  for (const client of room.wsClients) {
    sendWsJson(client.ws, {
      type: 'poll-state',
      activePoll: serializeLivePoll(room.activePoll, client.userId),
    });
  }
}

function broadcastLiveCaptions(room: LiveRoomState): void {
  const payload = {
    type: 'caption-state',
    captions: serializeLiveCaptions(room),
  };
  for (const client of room.wsClients) {
    sendWsJson(client.ws, payload);
  }
}

function notifyHostCaptionError(room: LiveRoomState, code: string, message: string): void {
  const hostSockets = room.wsByPeerId.get('host');
  if (!hostSockets) return;
  for (const sock of hostSockets) {
    sendWsJson(sock, { type: 'caption-error', code, message });
  }
}

function appendCaptionFinalText(room: LiveRoomState, raw: string): void {
  const text = raw.replace(/\s+/g, ' ').trim();
  room.captions.interimText = '';
  if (!text) return;
  const now = Date.now();
  const prev = room.captions.entries[room.captions.entries.length - 1];
  const prevEndsSentence = prev ? /[.!?።؟\n]$/.test(prev.text) : true;
  if (
    prev &&
    now - room.captions.lastFinalAt <= 4500 &&
    !prevEndsSentence &&
    prev.text.length + 1 + text.length <= 160
  ) {
    prev.text = `${prev.text} ${text}`;
    prev.ts = now;
  } else {
    room.captions.entries.push({
      id: makeId('cap'),
      text: text.slice(0, 400),
      ts: now,
    });
    if (room.captions.entries.length > 80) {
      room.captions.entries.splice(0, room.captions.entries.length - 80);
    }
  }
  room.captions.lastFinalAt = now;
}

function closeLiveCaptionAiSession(room: LiveRoomState): void {
  const cur = room.captions.session;
  room.captions.session = null;
  room.captions.sessionPromise = null;
  if (cur) {
    try {
      cur.close();
    } catch {
      // ignore
    }
  }
}

function stopLiveCaptionSession(room: LiveRoomState, keepEntries = true): void {
  closeLiveCaptionAiSession(room);
  room.captions.active = false;
  room.captions.interimText = '';
  room.captions.engine = null;
  if (!keepEntries) {
    room.captions.entries = [];
    room.captions.lastFinalAt = 0;
  }
  broadcastLiveCaptions(room);
}

async function ensureLiveCaptionSession(room: LiveRoomState, language: string): Promise<LiveTranscriptionHandle | null> {
  const cleanLang = normalizeCaptionLang(language);
  if (room.captions.session && room.captions.language === cleanLang) {
    return room.captions.session;
  }
  if (room.captions.session && room.captions.language !== cleanLang) {
    closeLiveCaptionAiSession(room);
  }
  room.captions.language = cleanLang;
  if (!hasGeminiApiKey()) {
    notifyHostCaptionError(room, 'AI_CREDITS', 'GEMINI_API_KEY is not configured');
    return null;
  }
  if (room.captions.sessionPromise) {
    return room.captions.sessionPromise;
  }
  const targetLang = cleanLang;
  const targetSessionId = room.broadcast.sessionId;
  const promise = startLiveTranscriptionSession({
    languageCode: targetLang === 'auto' ? '' : targetLang,
    onInterim: (text) => {
      if (!room.captions.active || room.broadcast.sessionId !== targetSessionId) return;
      room.captions.interimText = text.replace(/\s+/g, ' ').trim().slice(0, 260);
      broadcastLiveCaptions(room);
    },
    onFinal: (text) => {
      if (!room.captions.active || room.broadcast.sessionId !== targetSessionId) return;
      appendCaptionFinalText(room, text);
      broadcastLiveCaptions(room);
    },
    onError: (err) => {
      closeLiveCaptionAiSession(room);
      notifyHostCaptionError(room, err.code || 'CAPTION_FAILED', err.message || 'Live transcription error');
    },
    onClose: () => {
      room.captions.session = null;
      room.captions.sessionPromise = null;
    },
  })
    .then((handle) => {
      room.captions.sessionPromise = null;
      if (!room.captions.active || !room.broadcast.active || room.broadcast.sessionId !== targetSessionId) {
        handle.close();
        return null;
      }
      room.captions.session = handle;
      room.captions.engine = 'gemini';
      return handle;
    })
    .catch((err: unknown) => {
      room.captions.sessionPromise = null;
      const e = err as Error & { code?: string };
      notifyHostCaptionError(room, e?.code || 'CAPTION_FAILED', e?.message || 'Could not start live transcription');
      return null;
    });
  room.captions.sessionPromise = promise;
  return promise;
}

function notifyHostAvDemand(room: LiveRoomState): void {
  const hostSockets = room.wsByPeerId.get('host');
  if (!hostSockets) return;
  for (const sock of hostSockets) {
    sendWsJson(sock, { type: 'av-demand', requested: true });
  }
}

function notifyHostRelayNeedKeyframe(room: LiveRoomState): void {
  const hostSockets = room.wsByPeerId.get('host');
  if (!hostSockets) return;
  for (const sock of hostSockets) {
    sendWsJson(sock, { type: 'relay-need-keyframe' });
  }
}

function pushRelayChunkToWsViewers(room: LiveRoomState, sessionId: string, seq: number, chunkBuf: Buffer): void {
  const chunkB64 = chunkBuf.toString('base64');
  const initB64 = room.relay.initChunk ? room.relay.initChunk.toString('base64') : '';
  let cachedDeltaMsg: string | null = null;
  let cachedInitMsg: string | null = null;
  for (const client of room.wsClients) {
    if (client.isHost || client.ws.readyState !== WebSocket.OPEN) continue;
    const needsInit = seq === 0 || client.lastRelayEpoch !== room.relay.epoch;
    if (needsInit && !initB64) continue;
    if (!needsInit && (client.ws.bufferedAmount ?? 0) > 2_500_000) continue;
    client.lastRelayEpoch = room.relay.epoch;
    try {
      if (needsInit) {
        if (cachedInitMsg === null) {
          cachedInitMsg = JSON.stringify({
            type: 'relay-chunk',
            sessionId,
            epoch: room.relay.epoch,
            mimeType: room.relay.mimeType,
            seq,
            initB64,
            ...(seq > 0 ? { b64: chunkB64 } : {}),
          });
        }
        client.ws.send(cachedInitMsg);
      } else {
        if (cachedDeltaMsg === null) {
          cachedDeltaMsg = JSON.stringify({
            type: 'relay-chunk',
            sessionId,
            epoch: room.relay.epoch,
            mimeType: room.relay.mimeType,
            seq,
            ...(seq > 0 ? { b64: chunkB64 } : {}),
          });
        }
        client.ws.send(cachedDeltaMsg);
      }
    } catch {
      // ignore transient socket error
    }
  }
}

function enqueueLiveSignal(room: LiveRoomState, toId: string, msg: Omit<LiveSignalMsg, 'id' | 'ts'>): void {
  const full: LiveSignalMsg = {
    ...msg,
    id: makeId('sig'),
    ts: Date.now(),
  };
  const targetSockets = room.wsByPeerId.get(toId);
  let deliveredOverWs = 0;
  if (targetSockets && targetSockets.size > 0) {
    const staleSockets: WebSocket[] = [];
    for (const sock of targetSockets) {
      if (sock.readyState !== WebSocket.OPEN) {
        staleSockets.push(sock);
        continue;
      }
      if (sendWsJson(sock, { type: 'signal', signal: full })) {
        deliveredOverWs += 1;
      } else {
        staleSockets.push(sock);
      }
    }
    for (const dead of staleSockets) {
      targetSockets.delete(dead);
      const client = wsLiveClients.get(dead);
      if (client) {
        room.wsClients.delete(client);
      }
      wsLiveClients.delete(dead);
    }
    if (targetSockets.size === 0) {
      room.wsByPeerId.delete(toId);
    }
  }
  if (deliveredOverWs > 0) {
    return;
  }
  const list = room.signals.get(toId) ?? [];
  list.push(full);
  if (list.length > 200) list.splice(0, list.length - 200);
  room.signals.set(toId, list);
}

function stopNativeBroadcast(room: LiveRoomState = getLiveRoom('main')): void {
  if (room.broadcast.active) {
    for (const viewerId of room.viewers.keys()) {
      enqueueLiveSignal(room, viewerId, {
        fromId: 'host',
        fromName: room.broadcast.hostName || 'Admin',
        type: 'host-stopped',
      });
    }
  }
  broadcastToLiveViewers(room, { type: 'host-state', hostActive: false, sessionId: '' });
  room.broadcast.active = false;
  room.broadcast.sessionId = '';
  room.broadcast.hostUserId = '';
  room.broadcast.hostPubKey = null;
  room.broadcast.hostFingerprint = '';
  room.broadcast.hostMicMuted = false;
  room.signals.delete('host');
  clearLiveRelay(room);
  stopLiveCaptionSession(room, true);
  room.annotations.length = 0;
  room.annotationRev += 1;
  room.allowAllStage = false;
  room.stageAllowedUserIds.clear();
  room.stageDeniedUserIds.clear();
}

function pruneLiveBroadcastState(room: LiveRoomState = getLiveRoom('main')): void {
  const now = Date.now();
  for (const [vid, v] of room.viewers.entries()) {
    if (now - v.lastSeen > 45_000) {
      room.viewers.delete(vid);
      room.signals.delete(vid);
      if (room.broadcast.active && !v.stealth) {
        enqueueLiveSignal(room, 'host', {
          fromId: vid,
          fromName: v.name,
          type: 'viewer-leave',
        });
      }
    }
  }
  if (room.broadcast.active && now - room.broadcast.hostHeartbeat > 180_000) {
    stopNativeBroadcast(room);
  }
  for (const [pid, list] of room.signals.entries()) {
    const fresh = list.filter((m) => now - m.ts < 30_000);
    if (fresh.length === 0) room.signals.delete(pid);
    else room.signals.set(pid, fresh);
  }
}

function pruneAllLiveRooms(): void {
  for (const room of liveRooms.values()) {
    pruneLiveBroadcastState(room);
  }
}

function isRoomLiveFlagActive(db: ReturnType<typeof loadDb>, room: LiveRoomState): boolean {
  return room.roomId === 'main'
    ? Boolean(db.liveStream.is_live || room.broadcast.active)
    : Boolean(room.broadcast.active);
}


function getTrustedEthiopiaTimeInfo(): { time: string; date: string; minutes: number } {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Addis_Ababa',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? '';
  const time = `${part('hour')}:${part('minute')}`;
  const date = `${part('year')}-${part('month')}-${part('day')}`;
  return { time, date, minutes: parseMinutesHHMM(time) ?? 0 };
}

function getLocalTimeInfo(localTime?: string, localDate?: string): { time: string; date: string; minutes: number } {
  const now = new Date();
  const validTime = typeof localTime === 'string' && parseMinutesHHMM(localTime) !== null ? localTime : null;
  const validDate = typeof localDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(localDate) ? localDate : null;
  const time = validTime ?? `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const date = validDate ?? now.toISOString().slice(0, 10);
  return {
    time,
    date,
    minutes: parseMinutesHHMM(time) ?? now.getHours() * 60 + now.getMinutes(),
  };
}

function isSlotDueWindow(startTime: string, endTime: string, nowMinutes: number): boolean {
  const startM = parseMinutesHHMM(startTime);
  const endM = parseMinutesHHMM(endTime);
  if (startM === null || endM === null) return false;
  const leadStart = Math.max(0, startM - 15);
  if (endM >= startM) {
    return nowMinutes >= leadStart && nowMinutes <= endM;
  }
  return nowMinutes >= leadStart || nowMinutes <= endM;
}

function countSlotOccupancy(db: ReturnType<typeof loadDb>, slotId: string, excludeUserId?: string): number {
  const activeStudentIds = new Set(
    db.accounts
      .filter((account) => account.is_active && account.roles.includes('student'))
      .map((account) => account.id)
  );
  return db.studentMeetingAssignments.filter((assignment) => {
    if (
      assignment.slot_id !== slotId ||
      !activeStudentIds.has(assignment.student_user_id) ||
      (excludeUserId && assignment.student_user_id === excludeUserId)
    ) {
      return false;
    }
    const studentRecord =
      (assignment.student_id
        ? db.students.find((student) => student.id === assignment.student_id)
        : undefined) ??
      db.students.find((student) => student.user_id === assignment.student_user_id);
    // Keep historical assignments, but do not let departed/cancelled learners occupy live capacity.
    return studentRecord?.status !== 'left' && studentRecord?.status !== 'cancelled';
  }).length;
}

function pickBestFreeUstazSlot(
  db: ReturnType<typeof loadDb>,
  nowMinutes: number,
  preferredUstazId?: string | null,
  preferredStartTime?: string | null
): UstazSlot | null {
  const activeUstazIds = new Set(
    db.accounts.filter((a) => a.is_active && a.roles.includes('ustaz')).map((a) => a.id)
  );
  const candidates = db.ustazSlots.filter(
    (slot) =>
      slot.is_active &&
      activeUstazIds.has(slot.ustaz_id) &&
      isValidMeetingUrl(slot.meeting_link) &&
      countSlotOccupancy(db, slot.id) < slot.max_students
  );
  if (candidates.length === 0) return null;

  const prefMinutes = preferredStartTime ? parseMinutesHHMM(preferredStartTime) : null;

  candidates.sort((a, b) => {
    if (preferredUstazId) {
      const aMatch = a.ustaz_id === preferredUstazId ? 0 : 1;
      const bMatch = b.ustaz_id === preferredUstazId ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
    }

    if (prefMinutes !== null) {
      const aStart = parseMinutesHHMM(a.start_time) ?? 0;
      const bStart = parseMinutesHHMM(b.start_time) ?? 0;
      const aDiff = Math.min(Math.abs(aStart - prefMinutes), 1440 - Math.abs(aStart - prefMinutes));
      const bDiff = Math.min(Math.abs(bStart - prefMinutes), 1440 - Math.abs(bStart - prefMinutes));
      if (aDiff !== bDiff) return aDiff - bDiff;
    }

    const aDue = isSlotDueWindow(a.start_time, a.end_time, nowMinutes) ? 0 : 1;
    const bDue = isSlotDueWindow(b.start_time, b.end_time, nowMinutes) ? 0 : 1;
    if (aDue !== bDue) return aDue - bDue;

    const aWait = ((parseMinutesHHMM(a.start_time) ?? 0) - nowMinutes + 1440) % 1440;
    const bWait = ((parseMinutesHHMM(b.start_time) ?? 0) - nowMinutes + 1440) % 1440;
    const aSoon = aWait <= 120 ? 0 : 1;
    const bSoon = bWait <= 120 ? 0 : 1;
    if (aSoon !== bSoon) return aSoon - bSoon;

    const aLoad = countSlotOccupancy(db, a.id);
    const bLoad = countSlotOccupancy(db, b.id);
    if (aLoad !== bLoad) return aLoad - bLoad;

    return aWait - bWait;
  });

  return candidates[0] ?? null;
}

function findStudentForAccount(db: ReturnType<typeof loadDb>, account: AccountRecord): Student | null {
  return (
    (account.student_id ? db.students.find((s) => s.id === account.student_id) : undefined) ??
    db.students.find((s) => s.user_id === account.id) ??
    null
  );
}

function ensureStudentRecordForAccount(
  db: ReturnType<typeof loadDb>,
  account: AccountRecord,
  preferredUstazId?: string
): Student {
  let st = findStudentForAccount(db, account) ?? undefined;
  const matchingGroup =
    (preferredUstazId ? db.groups.find((g) => g.ustaz_id === preferredUstazId) : undefined) ?? db.groups[0];

  if (!st) {
    st = {
      id: makeId('st'),
      full_name: account.full_name || account.email.split('@')[0],
      phone: account.phone || '',
      group_id: matchingGroup?.id ?? null,
      ustaz_id: preferredUstazId ?? null,
      course_id: db.courses[0]?.id ?? null,
      status: 'approved',
      referrer_id: null,
      registered_by: null,
      source: 'Auto-Assigned Portal Login',
      start_date: new Date().toISOString().slice(0, 10),
      approved_at: new Date().toISOString(),
      user_id: account.id,
      created_at: new Date().toISOString(),
    };
    db.students.push(st);
    account.student_id = st.id;
  } else {
    if (!account.student_id) account.student_id = st.id;
    if (!st.user_id) st.user_id = account.id;
    if (preferredUstazId && !st.ustaz_id && st.status === 'approved') {
      st.ustaz_id = preferredUstazId;
    }
    if (preferredUstazId && matchingGroup && !st.group_id) {
      st.group_id = matchingGroup.id;
    }
  }
  return st;
}

function deliverDueMeetingLinkIfTime(
  db: ReturnType<typeof loadDb>,
  assignment: StudentMeetingAssignment,
  timeInfo: { time: string; date: string; minutes: number },
  forceNow = false
): boolean {
  if (!isValidMeetingUrl(assignment.meeting_link)) return false;
  const studentAccount = db.accounts.find(
    (account) => account.id === assignment.student_user_id && account.is_active && account.roles.includes('student')
  );
  const ustazAccount = db.accounts.find(
    (account) => account.id === assignment.ustaz_id && account.is_active && account.roles.includes('ustaz')
  );
  if (!studentAccount || !ustazAccount) return false;
  const dueNow = isSlotDueWindow(assignment.scheduled_time, assignment.end_time, timeInfo.minutes);
  const alreadySentToday = assignment.last_link_sent_date === timeInfo.date;
  if (!forceNow && (!dueNow || alreadySentToday)) {
    return false;
  }

  const ustaz = db.accounts.find((a) => a.id === assignment.ustaz_id);
  const ustazName = ustaz?.full_name || 'Ustaz';
  const nowIso = new Date().toISOString();
  assignment.last_link_sent_date = timeInfo.date;
  assignment.last_link_sent_at = nowIso;
  assignment.updated_at = nowIso;

  pushNotification(db, {
    user_id: assignment.student_user_id,
    title_en: `Class time (${assignment.scheduled_time}) with ${ustazName}! Join link: ${assignment.meeting_link}`,
    title_am: `የክፍልዎ ሰዓት (${assignment.scheduled_time}) ከ${ustazName} ጋር ደርሷል! ቀጥታ የMeeting ሊንክ፦ ${assignment.meeting_link}`,
    link: '/meetings',
  });
  return true;
}

function assignStudentToSlot(
  db: ReturnType<typeof loadDb>,
  account: AccountRecord,
  slot: UstazSlot,
  timeInfo: { time: string; date: string; minutes: number },
  changedBy: string | null = null
): { assignment: StudentMeetingAssignment; linkDispatched: boolean } {
  const st = ensureStudentRecordForAccount(db, account, slot.ustaz_id);
  // A meeting-slot assignment must not silently move a student into another
  // group: group membership controls supervisor visibility and ownership.
  const nowIso = new Date().toISOString();
  let assignment = db.studentMeetingAssignments.find((a) => a.student_user_id === account.id);
  if (!assignment) {
    assignment = {
      id: makeId('assign'),
      student_user_id: account.id,
      student_id: st.id,
      ustaz_id: slot.ustaz_id,
      slot_id: slot.id,
      scheduled_time: slot.start_time,
      end_time: slot.end_time,
      slot_label: slot.label,
      meeting_link: slot.meeting_link,
      last_link_sent_date: null,
      last_link_sent_at: null,
      assigned_at: nowIso,
      updated_at: nowIso,
    };
    db.studentMeetingAssignments.push(assignment);
  } else {
    const assignmentChanged =
      assignment.ustaz_id !== slot.ustaz_id || assignment.slot_id !== slot.id;
    if (assignmentChanged) {
      assignment.history ??= [];
      assignment.history.push({
        ustaz_id: assignment.ustaz_id,
        slot_id: assignment.slot_id,
        scheduled_time: assignment.scheduled_time,
        end_time: assignment.end_time,
        slot_label: assignment.slot_label,
        assigned_at: assignment.assigned_at,
        ended_at: nowIso,
        changed_by: changedBy,
      });
      // Keep the embedded audit trail bounded while retaining recent changes.
      if (assignment.history.length > 100) {
        assignment.history.splice(0, assignment.history.length - 100);
      }
      assignment.assigned_at = nowIso;
    }
    assignment.student_id = st.id;
    assignment.ustaz_id = slot.ustaz_id;
    assignment.slot_id = slot.id;
    assignment.scheduled_time = slot.start_time;
    assignment.end_time = slot.end_time;
    assignment.slot_label = slot.label;
    assignment.meeting_link = slot.meeting_link;
    assignment.last_link_sent_date = null;
    assignment.last_link_sent_at = null;
    assignment.updated_at = nowIso;
  }

  const ustaz = db.accounts.find((a) => a.id === slot.ustaz_id);
  const ustazName = ustaz?.full_name || 'Ustaz';
  pushNotification(db, {
    user_id: account.id,
    title_en: `Assigned to ${ustazName} (${slot.start_time}–${slot.end_time}). Meeting link auto-delivers at class time.`,
    title_am: `ክፍት ሰዓት ካላቸው ${ustazName} (${slot.start_time}–${slot.end_time}) ጋር ተመድበዋል። ሰዓትዎ ሲደርስ ሊንኩ በቀጥታ ይላክልዎታል።`,
    link: '/meetings',
  });

  const linkDispatched = deliverDueMeetingLinkIfTime(db, assignment, timeInfo, false);
  return { assignment, linkDispatched };
}

function ensureStudentAssignedAndCheckLink(
  db: ReturnType<typeof loadDb>,
  account: AccountRecord,
  localTime?: string,
  localDate?: string
): {
  assignment: StudentMeetingAssignment | null;
  newlyAssigned: boolean;
  linkJustDispatched: boolean;
  isDueNow: boolean;
} {
  const linkedStudent = findStudentForAccount(db, account);
  if (linkedStudent && linkedStudent.status !== 'approved') {
    return {
      assignment: null,
      newlyAssigned: false,
      linkJustDispatched: false,
      isDueNow: false,
    };
  }

  const timeInfo = getLocalTimeInfo(localTime, localDate);
  let assignment = db.studentMeetingAssignments.find((a) => a.student_user_id === account.id) ?? null;
  let newlyAssigned = false;
  let linkJustDispatched = false;

  if (assignment) {
    const slot = db.ustazSlots.find((s) => s.id === assignment!.slot_id && s.is_active);
    if (slot && (!linkedStudent?.ustaz_id || slot.ustaz_id === linkedStudent.ustaz_id)) {
      assignment.scheduled_time = slot.start_time;
      assignment.end_time = slot.end_time;
      assignment.slot_label = slot.label;
      assignment.meeting_link = slot.meeting_link;
      assignment.ustaz_id = slot.ustaz_id;
    } else {
      assignment = null;
    }
  }

  if (!assignment) {
    const groupUstaz = linkedStudent?.group_id
      ? db.groups.find((g) => g.id === linkedStudent.group_id)?.ustaz_id ?? null
      : null;
    const preferredUstazId = linkedStudent?.ustaz_id ?? groupUstaz;
    const freeSlot = pickBestFreeUstazSlot(
      db,
      timeInfo.minutes,
      preferredUstazId,
      linkedStudent?.preferred_start_time ?? null
    );
    if (freeSlot) {
      const res = assignStudentToSlot(db, account, freeSlot, timeInfo);
      assignment = res.assignment;
      newlyAssigned = true;
      linkJustDispatched = res.linkDispatched;
    }
  } else {
    linkJustDispatched = deliverDueMeetingLinkIfTime(db, assignment, timeInfo, false);
  }

  const isDueNow = assignment
    ? isSlotDueWindow(assignment.scheduled_time, assignment.end_time, timeInfo.minutes)
    : false;

  return { assignment, newlyAssigned, linkJustDispatched, isDueNow };
}

async function startServer() {
  const publicSubmissionsLimiter = new Map<string, { count: number; resetAt: number }>();

  function checkPublicSubmissionRateLimit(ipKey: string): boolean {
    const now = Date.now();
    if (publicSubmissionsLimiter.size > 1000) {
      for (const [k, v] of publicSubmissionsLimiter.entries()) {
        if (now > v.resetAt) publicSubmissionsLimiter.delete(k);
      }
    }
    const entry = publicSubmissionsLimiter.get(ipKey);
    if (!entry || now > entry.resetAt) {
      publicSubmissionsLimiter.set(ipKey, { count: 1, resetAt: now + 60_000 });
      return true;
    }
    if (entry.count >= 15) return false;
    entry.count += 1;
    return true;
  }

  function sanitizePublicHttpUrl(raw: unknown, maxLen = 500): string {
    const str = String(raw ?? '').trim().slice(0, maxLen);
    if (!str) return '';
    if (str.startsWith('/')) return str;
    try {
      const parsed = new URL(str);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.toString();
      }
    } catch {
      return '';
    }
    return '';
  }

  function sanitizeSlug(raw: unknown): string {
    const cleaned = String(raw ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);
    return cleaned || `post-${Date.now().toString(36)}`;
  }

  const VALID_PRESETS: CenterPresetImageKey[] = [
    'hero_classroom',
    'live_studio',
    'library_kitab',
    'hifz_circle',
    'logo',
  ];

  function sanitizePresetKey(raw: unknown): CenterPresetImageKey {
    const key = String(raw ?? '').trim() as CenterPresetImageKey;
    return VALID_PRESETS.includes(key) ? key : 'hero_classroom';
  }

  function applyPublicWebsiteCors(req: Request, res: Response, next: NextFunction): void {
    const allowedEnv = (process.env.ALLOWED_WEBSITE_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : '';

    if (allowedEnv.length === 0) {
      res.setHeader('Access-Control-Allow-Origin', '*');
    } else if (reqOrigin && allowedEnv.includes(reqOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Vary', 'Origin');
    }

    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  }

  function applyConfiguredPortalCors(req: Request, res: Response, next: NextFunction): void {
    const reqOrigin = normalizeOrigin(typeof req.headers.origin === 'string' ? req.headers.origin : '');
    if (reqOrigin) {
      const db = loadDb();
      const allowedOrigins = new Set<string>(
        [
          ...(process.env.ALLOWED_WEBSITE_ORIGINS ?? '').split(','),
          process.env.PUBLIC_APP_URL ?? '',
          process.env.SHARED_APP_URL ?? '',
          db.centerProfile?.portal_base_url ?? '',
        ]
          .map((s) => normalizeOrigin(s))
          .filter(Boolean)
      );
      if (allowedOrigins.has(reqOrigin)) {
        res.setHeader('Access-Control-Allow-Origin', reqOrigin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-active-role');
        if (req.method === 'OPTIONS') {
          res.status(204).end();
          return;
        }
      }
    }
    next();
  }

  const app = express();
  const HIGH_LIMIT_BODY_PATHS = new Set([
    '/api/quran/check-recitation',
    '/api/nooraniya/check-recitation',
    '/api/adhkar/check-recitation',
    '/api/live/relay/av',
  ]);
  const defaultJsonParser = express.json({ limit: '10mb' });
  app.use((req, res, next) => {
    if (HIGH_LIMIT_BODY_PATHS.has(req.path)) {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self)');
    next();
  });
  // Route-scoped CORS strictly limited to unauthenticated public & live-watch endpoints
  app.use('/api/public', applyPublicWebsiteCors);
  app.use('/api/live/public', applyPublicWebsiteCors);
  // Exact-origin CORS for explicitly configured portal domains (e.g. Altcloud + VITE_API_BASE_URL)
  app.use('/api', applyConfiguredPortalCors);

  // SQL-backed staff QR endpoints remain disabled until account/session cutover is prepared.
  if (process.env.STAFF_ATTENDANCE_QR_SQL_ENABLED === 'true') {
    app.use('/api', createStaffAttendanceQrRouter({
      requireAuth: requireSqlAuth,
      withTransaction: withSqlTransaction,
    }));
  }

  // Auth & setup endpoints
  app.get('/api/auth/setup-status', (_req, res) => {
    const db = loadDb();
    const hasAdmin = db.accounts.some((a) => a.is_active && a.roles.includes('admin'));
    res.json({ hasAdmin, setupKeyRequired: process.env.NODE_ENV === 'production' });
  });

  app.get('/api/live-stream', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const mainRoom = getLiveRoom('main');
    pruneLiveBroadcastState(mainRoom);
    res.json({
      liveStream: sanitizeLiveStreamForRole(db, req.activeRole!),
      liveHostActive: mainRoom.broadcast.active,
      liveHostMode: mainRoom.broadcast.mode,
    });
  });

  app.get('/api/auth/demo-accounts', (_req, res) => {
    const db = loadDb();
    const byRole: Partial<Record<Role, { email: string; full_name: string }>> = {};
    for (const acc of db.accounts) {
      if (!acc.is_active || isExclusiveAdminEmail(acc.email)) continue;
      for (const r of acc.roles) {
        if (r === 'student' || isAdminOrOwnerRole(r)) continue;
        if (!byRole[r]) {
          byRole[r] = { email: acc.email, full_name: acc.full_name };
        }
      }
    }
    res.json({ accounts: byRole });
  });

  app.post('/api/auth/setup', (req, res) => {
    const db = loadDb();
    if (db.accounts.some((a) => a.is_active && a.roles.includes('admin'))) {
      res.status(400).json({ error: 'Setup is already complete' });
      return;
    }
    const { fullName, email, password, setupKey } = req.body as {
      fullName?: string; email?: string; password?: string; setupKey?: string;
    };
    if (!fullName?.trim() || !email?.trim() || !password || password.length < 8) {
      res.status(400).json({ error: 'Valid name, email, and password (8+ chars) required' });
      return;
    }
    if (!isExclusiveAdminEmail(email)) {
      res.status(403).json({ error: 'ADMIN_EMAIL_RESTRICTED' });
      return;
    }
    if (process.env.NODE_ENV === 'production') {
      const expected = (process.env.INITIAL_ADMIN_SETUP_KEY ?? '').trim();
      const supplied = (setupKey ?? '').trim();
      if (!expected) {
        res.status(503).json({ error: 'INITIAL_ADMIN_SETUP_KEY is not configured' });
        return;
      }
      const expectedHash = crypto.createHash('sha256').update(expected).digest();
      const suppliedHash = crypto.createHash('sha256').update(supplied).digest();
      if (!supplied || !crypto.timingSafeEqual(expectedHash, suppliedHash)) {
        res.status(403).json({ error: 'Invalid initial setup key' });
        return;
      }
    }
    const existingSeedAdmin = db.accounts.find((a) =>
      isExclusiveAdminEmail(a.email) && a.id === 'u-admin' &&
      a.password === 'Demo1234!' && !a.is_active
    );
    const existingExclusiveAdmin = db.accounts.find((a) =>
      isExclusiveAdminEmail(a.email) && a.roles.some((r) => isAdminOrOwnerRole(r))
    );
    if (existingExclusiveAdmin && existingExclusiveAdmin !== existingSeedAdmin) {
      res.status(400).json({ error: 'Setup is already complete' });
      return;
    }
    const admin: AccountRecord = existingSeedAdmin ?? {
      id: makeId('u'),
      email: EXCLUSIVE_ADMIN_EMAIL,
      password: '',
      full_name: '',
      phone: '',
      is_active: true,
      roles: ['owner', 'admin'],
      created_at: new Date().toISOString(),
    };
    admin.email = EXCLUSIVE_ADMIN_EMAIL;
    admin.password = hashPassword(password);
    admin.full_name = fullName.trim();
    admin.is_active = true;
    admin.roles = ['owner', 'admin'];
    if (!db.accounts.includes(admin)) db.accounts.push(admin);
    saveDb();
    res.json({ ok: true, user: sanitizeAccount(admin) });
  });

  app.post('/api/auth/login', (req, res) => {
    const ipKey = `login:${(req.ip || req.socket?.remoteAddress || 'unknown').toString()}`;
    if (!checkStudentLinkRateLimit(ipKey)) {
      res.status(429).json({ error: 'Too many sign-in attempts. Please wait a minute.' });
      return;
    }
    const { email, password, role, localTime, localDate } = req.body as {
      email?: string;
      password?: string;
      role?: string;
      localTime?: string;
      localDate?: string;
    };
    if (!isValidRole(role)) {
      res.status(400).json({ error: 'Invalid role' });
      return;
    }
    const db = loadDb();
    const typedEmail = (email ?? '').trim().toLowerCase();
    if (isAdminOrOwnerRole(role) && typedEmail && !isExclusiveAdminEmail(typedEmail)) {
      res.status(403).json({ error: 'ADMIN_EMAIL_RESTRICTED' });
      return;
    }
    const cleanEmail = isAdminOrOwnerRole(role) ? typedEmail || EXCLUSIVE_ADMIN_EMAIL : typedEmail;
    if (!cleanEmail) {
      res.status(400).json({ error: 'Email required' });
      return;
    }
    const account = db.accounts.find((a) => a.email.toLowerCase() === cleanEmail);
    const pwCheck =
      account && typeof password === 'string'
        ? verifyPassword(password, account.password)
        : { ok: false, needsRehash: false };
    if (!account || !pwCheck.ok) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }
    if (!account.is_active) {
      res.status(403).json({ error: 'INACTIVE' });
      return;
    }
    if (!account.roles.includes(role)) {
      res.status(403).json({ error: 'WRONG_ROLE', allowedRoles: account.roles });
      return;
    }
    studentLinkAttempts.delete(ipKey);
    if (pwCheck.needsRehash && typeof password === 'string') {
      account.password = hashPassword(password);
    }
    let assignedMeeting: StudentMeetingAssignment | null = null;
    if (role === 'student') {
      assignedMeeting = ensureStudentAssignedAndCheckLink(db, account, localTime, localDate).assignment;
    }
    const token = registerSession(db, account, role);
    activateLiveStreamForManager(db, account, role);
    saveDb();
    res.json({
      token,
      user: sanitizeAccount(account, { maskExclusiveEmail: isAdminOrOwnerRole(role) }),
      assignedMeeting,
    });
  });

  function completePortalLinkLogin(req: Request, res: Response, requireStudentOnly: boolean) {
    const ipKey = (req.ip || req.socket?.remoteAddress || 'unknown').toString();
    if (!checkStudentLinkRateLimit(ipKey)) {
      res.status(429).json({ error: 'Too many sign-in attempts. Please wait a minute.' });
      return;
    }
    const { token: rawToken, role: requestedRole, localTime, localDate } = req.body as {
      token?: string;
      role?: string;
      localTime?: string;
      localDate?: string;
    };
    const cleanToken = typeof rawToken === 'string' ? rawToken.trim() : '';
    if (cleanToken.length < 32 || cleanToken.length > 512) {
      res.status(400).json({ error: 'LINK_INVALID' });
      return;
    }
    const candidateBuf = Buffer.from(hashStudentLinkToken(cleanToken), 'hex');
    const db = loadDb();
    const anyStoredMatch = db.studentLoginLinks.find((entry) => {
      if (!entry.token_hash) return false;
      try {
        const storedBuf = Buffer.from(entry.token_hash, 'hex');
        if (storedBuf.length !== candidateBuf.length) return false;
        return crypto.timingSafeEqual(storedBuf, candidateBuf);
      } catch {
        return false;
      }
    });
    if (anyStoredMatch && anyStoredMatch.revoked) {
      res.status(401).json({ error: 'LINK_INVALID' });
      return;
    }
    const matched = anyStoredMatch && !anyStoredMatch.revoked ? anyStoredMatch : null;
    const portable = !matched ? verifyPortableLoginLinkToken(cleanToken) : null;

    if (!matched && !portable) {
      res.status(401).json({ error: 'LINK_INVALID' });
      return;
    }
    if (matched && Date.parse(matched.expires_at) <= Date.now()) {
      res.status(401).json({ error: 'LINK_EXPIRED' });
      return;
    }
    if (portable && portable.exp <= Date.now()) {
      res.status(401).json({ error: 'LINK_EXPIRED' });
      return;
    }

    const targetUserId = matched ? matched.user_id : portable!.uid;
    const account = db.accounts.find((a) => a.id === targetUserId);
    if (!account) {
      res.status(401).json({ error: 'LINK_INVALID' });
      return;
    }
    if (!account.is_active) {
      res.status(403).json({ error: 'INACTIVE' });
      return;
    }
    const issuedAtMs = matched ? Date.parse(matched.created_at) : portable!.iat;
    if (account.sessions_revoked_before && issuedAtMs < account.sessions_revoked_before) {
      res.status(401).json({ error: 'LINK_INVALID' });
      return;
    }

    const preferredRole = matched ? matched.target_role : portable!.role;
    const resolvedRole: Role =
      preferredRole && isValidRole(preferredRole) && account.roles.includes(preferredRole)
        ? preferredRole
        : requestedRole && isValidRole(requestedRole) && account.roles.includes(requestedRole)
        ? requestedRole
        : account.roles.find((r) => r !== 'student') ?? account.roles[0];

    if (!resolvedRole || !account.roles.includes(resolvedRole)) {
      res.status(401).json({ error: 'LINK_INVALID' });
      return;
    }
    if (isAdminOrOwnerRole(resolvedRole) && !isExclusiveAdminEmail(account.email)) {
      res.status(403).json({ error: 'ADMIN_EMAIL_RESTRICTED' });
      return;
    }
    if (requireStudentOnly && resolvedRole !== 'student') {
      res.status(401).json({ error: 'LINK_INVALID' });
      return;
    }

    let assignedMeeting: StudentMeetingAssignment | null = null;
    if (resolvedRole === 'student') {
      const linkedStudentId = (matched ? matched.student_id : portable!.sid) || account.student_id || null;
      if (linkedStudentId) {
        const st = db.students.find((s) => s.id === linkedStudentId);
        if (st && (st.status === 'left' || st.status === 'cancelled')) {
          res.status(403).json({ error: 'INACTIVE' });
          return;
        }
      }
      assignedMeeting = ensureStudentAssignedAndCheckLink(db, account, localTime, localDate).assignment;
    }

    const sessionToken = registerSession(db, account, resolvedRole);
    activateLiveStreamForManager(db, account, resolvedRole);
    if (matched) {
      matched.use_count += 1;
      matched.last_used_at = new Date().toISOString();
    }
    saveDb();
    res.json({
      token: sessionToken,
      user: sanitizeAccount(account, { maskExclusiveEmail: isAdminOrOwnerRole(resolvedRole) }),
      role: resolvedRole,
      assignedMeeting,
    });
  }

  app.post('/api/auth/student-pin-login', (req, res) => {
    const ip = (req.ip || req.socket?.remoteAddress || 'unknown').toString();
    const studentId = typeof req.body?.studentId === 'string' ? req.body.studentId.trim() : '';
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    const ipKey = `student-pin:ip:${ip}`;
    const accountKey = `student-pin:account:${studentId.toLowerCase() || 'unknown'}`;
    if (!checkStudentPinRateLimit(ipKey) || !checkStudentPinRateLimit(accountKey)) {
      res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
      return;
    }
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(studentId) || !/^\d{6}$/.test(pin)) {
      res.status(401).json({ error: 'Invalid student ID or PIN' });
      return;
    }
    const db = loadDb();
    const account = db.accounts.find((a) => a.student_id === studentId && a.roles.includes('student'));
    const pinCheck = account?.student_pin_hash ? verifyPassword(pin, account.student_pin_hash) : { ok: false, needsRehash: false };
    if (!account || !account.is_active || !pinCheck.ok) {
      res.status(401).json({ error: 'Invalid student ID or PIN' });
      return;
    }
    // Clear only this account's failed attempts. Keep the IP window so a successful
    // login to one account cannot reset the shared IP throttle for other student IDs.
    studentPinAttempts.delete(accountKey);
    const { localTime, localDate } = req.body as { localTime?: string; localDate?: string };
    const assignedMeeting = ensureStudentAssignedAndCheckLink(db, account, localTime, localDate).assignment;
    const token = registerSession(db, account, 'student');
    saveDb();
    res.json({ token, user: sanitizeAccount(account), assignedMeeting });
  });

  app.post('/api/auth/login-link', (req, res) => {
    completePortalLinkLogin(req, res, false);
  });

  app.post('/api/auth/student-link', (req, res) => {
    completePortalLinkLogin(req, res, true);
  });

  app.post('/api/auth/firebase', async (req, res) => {
    const { idToken, role, localTime, localDate, clientProjectId } = req.body as {
      idToken?: string;
      role?: string;
      localTime?: string;
      localDate?: string;
      clientProjectId?: string;
    };
    if (!isValidRole(role)) {
      res.status(400).json({ error: 'Invalid role' });
      return;
    }
    if (!isAdminOrOwnerRole(role)) {
      res.status(403).json({ error: 'GOOGLE_ADMIN_ONLY' });
      return;
    }
    if (!idToken || typeof idToken !== 'string' || idToken.length < 20) {
      res.status(400).json({ error: 'Valid Firebase ID token required' });
      return;
    }
    try {
      const serverCfg = getServerFirebaseConfig();
      const verifyResult = await verifyFirebaseIdTokenDetailed(idToken);
      if (verifyResult.ok === false) {
        const failCode = verifyResult.code;
        console.warn(
          '[firebase-auth] Token rejected:',
          failCode,
          failCode === 'PROJECT_MISMATCH' || failCode === 'ISSUER_MISMATCH'
            ? `(aud=${verifyResult.tokenAud || '?'}, server=${verifyResult.serverProjectId || '?'})`
            : ''
        );
        if (
          failCode === 'PROJECT_MISMATCH' ||
          failCode === 'ISSUER_MISMATCH' ||
          (clientProjectId && serverCfg.projectId && clientProjectId !== serverCfg.projectId)
        ) {
          res.status(401).json({ error: 'GOOGLE_PROJECT_MISMATCH', detailCode: failCode });
          return;
        }
        if (failCode === 'EMAIL_UNVERIFIED') {
          res.status(401).json({ error: 'GOOGLE_EMAIL_UNVERIFIED', detailCode: failCode });
          return;
        }
        res.status(401).json({ error: 'Invalid or expired Google token', detailCode: failCode });
        return;
      }
      const fbUser = verifyResult.user;
      const cleanEmail = fbUser.email;
      const db = loadDb();
      let account = db.accounts.find((a) => a.email.toLowerCase() === cleanEmail);
      const isAppOwnerEmail = isExclusiveAdminEmail(cleanEmail);
      if (!isAppOwnerEmail) {
        res.status(403).json({ error: 'ADMIN_EMAIL_RESTRICTED' });
        return;
      }

      if (!account) {
        if (!isAppOwnerEmail) {
          res.status(403).json({
            error: role === 'student' ? 'ACCOUNT_NOT_PROVISIONED' : 'WRONG_ROLE',
          });
          return;
        }
        account = {
          id: makeId('u-fb'),
          email: cleanEmail,
          password: hashPassword(crypto.randomBytes(24).toString('hex')),
          full_name: fbUser.displayName?.trim() || cleanEmail.split('@')[0],
          phone: '',
          is_active: true,
          roles: ['owner', 'admin', 'finance', 'supervisor', 'operator', 'media_officer', 'qa', 'ustaz', 'student'],
          created_at: new Date().toISOString(),
        };
        db.accounts.push(account);
      } else {
        if (!account.is_active) {
          res.status(403).json({ error: 'INACTIVE' });
          return;
        }
        if (isAppOwnerEmail && !account.roles.includes(role)) {
          account.roles.push(role);
        }
        if (!account.roles.includes(role)) {
          res.status(403).json({ error: 'WRONG_ROLE', allowedRoles: account.roles });
          return;
        }
      }

      let assignedMeeting: StudentMeetingAssignment | null = null;
      if (role === 'student') {
        assignedMeeting = ensureStudentAssignedAndCheckLink(db, account, localTime, localDate).assignment;
      }

      const token = registerSession(db, account, role);
      activateLiveStreamForManager(db, account, role);
      saveDb();
      res.json({
        token,
        user: sanitizeAccount(account, { maskExclusiveEmail: isAdminOrOwnerRole(role) }),
        assignedMeeting,
      });
    } catch {
      res.status(500).json({ error: 'Unable to verify Firebase sign-in' });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = getToken(req);
    if (token) {
      const db = loadDb();
      delete db.sessions[token];
      const shouldStopBroadcast = !hasActiveLiveManagerSession(db);
      if (shouldStopBroadcast) {
        db.liveStream.is_live = false;
        db.liveStream.updated_at = new Date().toISOString();
      }
      // Commit the session/live-state change before stopping the external stream.
      // If persistence fails, keep the broadcast running with the durable state.
      saveDb();
      if (shouldStopBroadcast) {
        stopNativeBroadcast();
      }
    }
    res.json({ ok: true });
  });

  app.get('/api/auth/reset-options', (_req, res) => {
    const db = loadDb();
    res.json({
      recoveryKeyConfigured: hasAnyRecoveryKey(db.adminSecurity?.recoveryKeyHash),
      hasEnvRecoveryKey: isRecoveryKeyConfigured(),
      hasPersonalRecoveryKey: Boolean(db.adminSecurity?.recoveryKeyHash),
    });
  });

  app.post('/api/auth/reset-password', async (req, res) => {
    const ipKey = `pwreset:${(req.ip || req.socket?.remoteAddress || 'unknown').toString()}`;
    if (!checkStudentLinkRateLimit(ipKey)) {
      res.status(429).json({ error: 'Too many password reset attempts. Please wait a minute.' });
      return;
    }

    const { email, newPassword, currentPassword, idToken, recoveryKey, role: requestedResetRole } = req.body as {
      email?: string;
      newPassword?: string;
      currentPassword?: string;
      idToken?: string;
      recoveryKey?: string;
      role?: string;
    };
    const typedEmail = (email ?? '').trim().toLowerCase();
    const isAdminContext = isValidRole(requestedResetRole) && isAdminOrOwnerRole(requestedResetRole);
    if (isAdminContext && typedEmail && !isExclusiveAdminEmail(typedEmail)) {
      res.status(403).json({ error: 'ADMIN_EMAIL_RESTRICTED' });
      return;
    }
    const cleanEmail = isAdminContext ? typedEmail || EXCLUSIVE_ADMIN_EMAIL : typedEmail;
    if (!cleanEmail) {
      res.status(400).json({ error: 'Email required' });
      return;
    }

    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters' });
      return;
    }

    const db = loadDb();
    const acc = db.accounts.find((a) => a.email.toLowerCase() === cleanEmail);

    let authorized = false;
    let sessionUserForRefresh: { user: AccountRecord; role: Role } | null = null;
    const currentBearerToken = getToken(req);

    // Path 1: Google ID token ownership verification (Admin/Owner only)
    if (typeof idToken === 'string' && idToken.length >= 20) {
      if (!isAdminContext) {
        res.status(403).json({ error: 'GOOGLE_ADMIN_ONLY' });
        return;
      }
      try {
        const verifyResult = await verifyFirebaseIdTokenDetailed(idToken);
        if (verifyResult.ok === false) {
          const failCode = verifyResult.code;
          console.warn('[firebase-auth] Reset-password token rejected:', failCode);
          if (failCode === 'PROJECT_MISMATCH' || failCode === 'ISSUER_MISMATCH') {
            res.status(401).json({ error: 'GOOGLE_PROJECT_MISMATCH', detailCode: failCode });
            return;
          }
          if (failCode === 'EMAIL_UNVERIFIED') {
            res.status(401).json({ error: 'GOOGLE_EMAIL_UNVERIFIED', detailCode: failCode });
            return;
          }
          if (!currentBearerToken && !(typeof recoveryKey === 'string' && recoveryKey.trim())) {
            res.status(401).json({ error: 'Invalid or expired Google token', detailCode: failCode });
            return;
          }
        } else {
          const fbUser = verifyResult.user;
          if (!isExclusiveAdminEmail(fbUser.email)) {
            res.status(403).json({ error: 'ADMIN_EMAIL_RESTRICTED' });
            return;
          }
          if (fbUser.email === cleanEmail) {
            authorized = true;
          }
        }
      } catch {
        authorized = false;
      }
    }

    // Path 2: Active authenticated session (matching user with current password, or Admin/Owner session)
    if (!authorized && currentBearerToken) {
      const resolved = resolveSessionFromToken(db, currentBearerToken);
      const sessionUser = resolved?.user;
      if (sessionUser) {
        const requestedRole = req.headers['x-active-role'] as string | undefined;
        const effectiveRole =
          isValidRole(requestedRole) && sessionUser.roles.includes(requestedRole)
            ? requestedRole
            : resolved?.role && isValidRole(resolved.role) && sessionUser.roles.includes(resolved.role)
            ? resolved.role
            : sessionUser.roles[0];
        const isAuthenticatedExclusiveAdmin =
          isExclusiveAdminEmail(sessionUser.email) &&
          (isAdminOrOwnerRole(effectiveRole) || sessionUser.roles.some((r) => isAdminOrOwnerRole(r)));

        if (perms.createAccounts(effectiveRole) || (acc && acc.id === sessionUser.id && isAuthenticatedExclusiveAdmin)) {
          authorized = true;
          if (acc && acc.id === sessionUser.id) {
            sessionUserForRefresh = { user: acc, role: effectiveRole };
          }
        } else if (
          acc &&
          acc.id === sessionUser.id &&
          typeof currentPassword === 'string' &&
          verifyPassword(currentPassword, acc.password).ok
        ) {
          authorized = true;
          sessionUserForRefresh = { user: acc, role: effectiveRole };
        }
      }
    }

    // Path 3: Configured ADMIN_RECOVERY_KEY or personal hashed recovery code for exclusive admin
    if (!authorized && typeof recoveryKey === 'string' && recoveryKey.trim()) {
      const personalHash = db.adminSecurity?.recoveryKeyHash;
      if (!hasAnyRecoveryKey(personalHash)) {
        res.status(400).json({ error: 'RECOVERY_KEY_NOT_CONFIGURED' });
        return;
      }
      if (!isExclusiveAdminEmail(cleanEmail) || !verifyAnyAdminRecoveryKey(recoveryKey, personalHash)) {
        res.status(401).json({ error: 'RECOVERY_KEY_INVALID' });
        return;
      }
      authorized = true;
    }

    if (!authorized) {
      res.status(401).json({ error: 'Identity verification required to change password' });
      return;
    }

    if (!acc) {
      res.status(404).json({ error: 'No account found for this email' });
      return;
    }

    acc.password = hashPassword(newPassword);
    acc.sessions_revoked_before = Date.now();
    if (isExclusiveAdminEmail(acc.email) && db.adminSecurity) {
      db.adminSecurity.transferCodeHash = null;
      db.adminSecurity.transferCodeExpiresAt = null;
      db.adminSecurity.transferCodeRole = null;
      db.adminSecurity.transferCodeAttempts = 0;
    }
    for (const [tok, sess] of Object.entries(db.sessions)) {
      if (sess.userId === acc.id) {
        delete db.sessions[tok];
      }
    }
    const refreshedToken = sessionUserForRefresh
      ? registerSession(db, sessionUserForRefresh.user, sessionUserForRefresh.role)
      : undefined;
    saveDb();
    res.json({ ok: true, ...(refreshedToken ? { token: refreshedToken } : {}) });
  });

  app.get('/api/auth/admin-security', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const role = req.activeRole!;
    if (!isAdminOrOwnerRole(role) || !isExclusiveAdminEmail(user.email)) {
      res.status(403).json({ error: 'ADMIN_EMAIL_RESTRICTED' });
      return;
    }
    const db = loadDb();
    const now = Date.now();
    const activeSessionCount = Object.values(db.sessions).filter(
      (s) => s.userId === user.id && Number.isFinite(Date.parse(s.createdAt)) && now - Date.parse(s.createdAt) <= SESSION_TTL_MS
    ).length;
    const activeLinkCount = db.studentLoginLinks.filter(
      (l) => l.user_id === user.id && !l.revoked && Date.parse(l.expires_at) > now
    ).length;
    const transferExp = db.adminSecurity?.transferCodeExpiresAt ?? null;
    const hasActiveTransferCode = Boolean(
      db.adminSecurity?.transferCodeHash && transferExp && Date.parse(transferExp) > now
    );
    res.json({
      hasPersonalRecoveryKey: Boolean(db.adminSecurity?.recoveryKeyHash),
      hasEnvRecoveryKey: isRecoveryKeyConfigured(),
      recoveryUpdatedAt: db.adminSecurity?.updatedAt ?? null,
      activeSessionCount,
      activeLinkCount,
      hasActiveTransferCode,
      transferCodeExpiresAt: hasActiveTransferCode ? transferExp : null,
    });
  });

  app.post('/api/auth/admin-security/password', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const role = req.activeRole!;
    if (!isAdminOrOwnerRole(role) || !isExclusiveAdminEmail(user.email)) {
      res.status(403).json({ error: 'ADMIN_EMAIL_RESTRICTED' });
      return;
    }
    const { newPassword, revokeOtherSessions } = req.body as {
      newPassword?: string;
      revokeOtherSessions?: boolean;
    };
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters' });
      return;
    }
    const db = loadDb();
    const acc = db.accounts.find((a) => a.id === user.id);
    if (!acc) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    acc.password = hashPassword(newPassword);
    acc.sessions_revoked_before = Date.now();
    if (revokeOtherSessions !== false && db.adminSecurity) {
      db.adminSecurity.transferCodeHash = null;
      db.adminSecurity.transferCodeExpiresAt = null;
      db.adminSecurity.transferCodeRole = null;
      db.adminSecurity.transferCodeAttempts = 0;
    }
    const currentTok = getToken(req);
    for (const [tok, sess] of Object.entries(db.sessions)) {
      if (sess.userId === acc.id && (revokeOtherSessions !== false || tok === currentTok)) {
        delete db.sessions[tok];
      }
    }
    const nextToken = registerSession(db, acc, role);
    saveDb();
    res.json({ ok: true, token: nextToken });
  });

  app.post('/api/auth/admin-security/recovery-key', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const role = req.activeRole!;
    if (!isAdminOrOwnerRole(role) || !isExclusiveAdminEmail(user.email)) {
      res.status(403).json({ error: 'ADMIN_EMAIL_RESTRICTED' });
      return;
    }
    const { customCode, autoGenerate } = req.body as {
      customCode?: string;
      autoGenerate?: boolean;
    };
    let plainCode = (customCode ?? '').trim();
    if (autoGenerate || !plainCode) {
      plainCode = generateAdminRecoveryCode();
    } else if (plainCode.length < 8) {
      res.status(400).json({ error: 'Recovery code must be at least 8 characters' });
      return;
    }
    const db = loadDb();
    const updatedAt = new Date().toISOString();
    db.adminSecurity = {
      ...(db.adminSecurity ?? {}),
      recoveryKeyHash: hashRecoveryKey(plainCode),
      updatedAt,
    };
    saveDb();
    res.json({
      ok: true,
      generatedCode: plainCode,
      recoveryUpdatedAt: updatedAt,
      hasPersonalRecoveryKey: true,
    });
  });

  app.post('/api/auth/admin-security/transfer-code', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const role = req.activeRole!;
    if (!isAdminOrOwnerRole(role) || !isExclusiveAdminEmail(user.email)) {
      res.status(403).json({ error: 'ADMIN_EMAIL_RESTRICTED' });
      return;
    }
    const reqRoleRaw = (req.body as { role?: string } | undefined)?.role;
    const targetRole: Role =
      reqRoleRaw && isValidRole(reqRoleRaw) && isAdminOrOwnerRole(reqRoleRaw) && user.roles.includes(reqRoleRaw)
        ? reqRoleRaw
        : role;
    const code = generateAdminTransferCode();
    const norm = normalizeTransferCode(code);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const db = loadDb();
    db.adminSecurity = {
      ...(db.adminSecurity ?? {}),
      transferCodeHash: hashRecoveryKey(norm),
      transferCodeExpiresAt: expiresAt,
      transferCodeRole: targetRole,
      transferCodeAttempts: 0,
    };
    saveDb();
    res.json({
      ok: true,
      code,
      expiresAt,
      role: targetRole,
    });
  });

  app.post('/api/auth/admin-transfer-login', (req, res) => {
    const ipKey = `xfer:${(req.ip || req.socket?.remoteAddress || 'unknown').toString()}`;
    if (!checkStudentLinkRateLimit(ipKey)) {
      res.status(429).json({ error: 'Too many sign-in attempts. Please wait a minute.' });
      return;
    }
    const { email, code, role } = req.body as {
      email?: string;
      code?: string;
      role?: string;
    };
    const requestedRole: Role = isValidRole(role) ? role : 'admin';
    if (!isAdminOrOwnerRole(requestedRole)) {
      res.status(403).json({ error: 'ADMIN_EMAIL_RESTRICTED' });
      return;
    }
    const typedEmail = (email ?? '').trim().toLowerCase();
    if (typedEmail && !isExclusiveAdminEmail(typedEmail)) {
      res.status(403).json({ error: 'ADMIN_EMAIL_RESTRICTED' });
      return;
    }
    const normCode = normalizeTransferCode(code);
    if (normCode.length < 6) {
      res.status(400).json({ error: 'TRANSFER_CODE_INVALID' });
      return;
    }
    const db = loadDb();
    const sec = db.adminSecurity;
    if (!sec?.transferCodeHash || !sec.transferCodeExpiresAt) {
      res.status(401).json({ error: 'TRANSFER_CODE_INVALID' });
      return;
    }
    if (Date.parse(sec.transferCodeExpiresAt) <= Date.now()) {
      sec.transferCodeHash = null;
      sec.transferCodeExpiresAt = null;
      sec.transferCodeRole = null;
      sec.transferCodeAttempts = 0;
      saveDb();
      res.status(401).json({ error: 'TRANSFER_CODE_EXPIRED' });
      return;
    }
    if (!verifyRecoveryKeyHash(normCode, sec.transferCodeHash)) {
      const attempts = (sec.transferCodeAttempts ?? 0) + 1;
      sec.transferCodeAttempts = attempts;
      if (attempts >= 5) {
        sec.transferCodeHash = null;
        sec.transferCodeExpiresAt = null;
        sec.transferCodeRole = null;
        sec.transferCodeAttempts = 0;
      }
      saveDb();
      res.status(401).json({ error: 'TRANSFER_CODE_INVALID' });
      return;
    }
    const account = db.accounts.find((a) => isExclusiveAdminEmail(a.email));
    if (!account) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    if (!account.is_active) {
      res.status(403).json({ error: 'INACTIVE' });
      return;
    }
    const assignedRole = sec.transferCodeRole;
    if (
      !assignedRole ||
      requestedRole !== assignedRole ||
      !account.roles.includes(assignedRole)
    ) {
      res.status(403).json({ error: 'TRANSFER_CODE_ROLE_MISMATCH' });
      return;
    }
    const resolvedRole: Role = assignedRole;

    sec.transferCodeHash = null;
    sec.transferCodeExpiresAt = null;
    sec.transferCodeRole = null;
    sec.transferCodeAttempts = 0;
    studentLinkAttempts.delete(ipKey);

    const token = registerSession(db, account, resolvedRole);
    activateLiveStreamForManager(db, account, resolvedRole);
    saveDb();
    res.json({
      token,
      user: sanitizeAccount(account, { maskExclusiveEmail: true }),
      role: resolvedRole,
    });
  });

  app.post('/api/auth/admin-security/revoke-all', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const role = req.activeRole!;
    if (!isAdminOrOwnerRole(role) || !isExclusiveAdminEmail(user.email)) {
      res.status(403).json({ error: 'ADMIN_EMAIL_RESTRICTED' });
      return;
    }
    const db = loadDb();
    revokeUserLinksAndSessions(db, { userId: user.id, allRoles: true });
    if (db.adminSecurity) {
      db.adminSecurity.transferCodeHash = null;
      db.adminSecurity.transferCodeExpiresAt = null;
      db.adminSecurity.transferCodeRole = null;
      db.adminSecurity.transferCodeAttempts = 0;
    }
    const acc = db.accounts.find((a) => a.id === user.id);
    if (acc) {
      acc.sessions_revoked_before = Date.now();
    }
    const nextToken = acc ? registerSession(db, acc, role) : undefined;
    saveDb();
    res.json({ ok: true, ...(nextToken ? { token: nextToken } : {}) });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({
      user: sanitizeAccount(req.authUser!, { maskExclusiveEmail: isAdminOrOwnerRole(req.activeRole!) }),
    });
  });

  // Bootstrap shared lookups + dashboard summary
  app.get('/api/bootstrap', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const user = req.authUser!;
    const role = req.activeRole!;
    const notifications = getScopedNotifications(db, user, role);
    const scopedMessages = getScopedMessages(db, user, role);

    const ownGroupIds = new Set(db.groups.filter((g) => g.supervisor_id === user.id).map((g) => g.id));
    const scopedStudents =
      role === 'supervisor'
        ? db.students.filter((s) => s.group_id && ownGroupIds.has(s.group_id))
        : db.students;

    const counts: Record<string, number> = {
      unread: notifications.filter((n) => !n.is_read).length,
      messages: scopedMessages.filter(
        (m) => (m.target_role === role || (role === 'owner' && m.target_role === 'admin')) && !m.is_read
      ).length,
    };

    if (perms.reviewSubmissions(role)) {
      counts.review = db.submissions.filter(
        (s) => s.status === 'submitted' && s.submitted_to_role === role
      ).length;
    }
    if (submissionTarget(role)) {
      counts.drafts = db.submissions.filter(
        (s) => s.author_id === user.id && (s.status === 'draft' || s.status === 'returned')
      ).length;
    }
    if (role === 'owner' || role === 'admin' || role === 'finance' || role === 'operator') {
      counts.pending = db.students.filter((s) => s.status === 'pending').length;
    }
    if (role === 'owner' || role === 'admin' || role === 'finance' || role === 'supervisor') {
      counts.active = scopedStudents.filter((s) => s.status === 'approved').length;
    }
    if (perms.viewAllSalaries(role)) {
      const currentMonth = getTrustedEthiopiaTimeInfo().date.slice(0, 7);
      counts.pendingPayments = db.studyExamPayments.filter((p) => p.status === 'pending').length;
      counts.tuitionApprovedEtb = db.students
        .filter((s) => s.status === 'approved')
        .reduce((sum, s) => sum + resolveStudentTuitionEtb(s, db.courses), 0);
      counts.tuitionPendingEtb = db.students
        .filter((s) => s.status === 'pending')
        .reduce((sum, s) => sum + resolveStudentTuitionEtb(s, db.courses), 0);
      counts.monthlyPayrollEtb = db.accounts
        .filter((a) => a.is_active && a.roles.some((r) => PAYROLL_STAFF_ROLES.includes(r)))
        .reduce((sum, a) => sum + getEffectiveSalary(db, a.id, currentMonth), 0);
    }

    const activeUstazIds = new Set(
      db.accounts.filter((a) => a.is_active && a.roles.includes('ustaz')).map((a) => a.id)
    );
    const ustazSlots = db.ustazSlots.filter((s) => s.is_active && activeUstazIds.has(s.ustaz_id));

    const mainRoom = getLiveRoom('main');
    pruneLiveBroadcastState(mainRoom);
    res.json({
      user: sanitizeAccount(user, { maskExclusiveEmail: isAdminOrOwnerRole(role) }),
      people: db.accounts
        .filter((a) => role !== 'student' || a.is_active)
        .map((a) => {
          const person = sanitizeAccount(a, { maskExclusiveEmail: true });
          // Students need staff identities/roles for schedules and encrypted messaging,
          // but not the private email, phone, or linked student-account metadata.
          return role === 'student'
            ? { ...person, email: '', phone: '', student_id: null, created_at: '' }
            : person;
        }),
      groups: db.groups,
      courses: db.courses,
      leaveReasons: db.leaveReasons,
      ustazSlots,
      notifications,
      counts,
      publicAppUrl: getServerPublicAppUrl(db, req),
      liveStream: sanitizeLiveStreamForRole(db, role),
      liveHostActive: mainRoom.broadcast.active,
      liveHostMode: mainRoom.broadcast.mode,
    });
  });

  // Notifications
  app.get('/api/notifications', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    res.json({ notifications: getScopedNotifications(db, req.authUser!, req.activeRole!) });
  });

  app.post('/api/notifications/mark-read', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const { id } = req.body as { id?: string };
    const scoped = getScopedNotifications(db, req.authUser!, req.activeRole!);
    const scopedIds = new Set(scoped.map((n) => n.id));
    for (const n of db.notifications) {
      if (!scopedIds.has(n.id)) continue;
      if (!id || n.id === id) n.is_read = true;
    }
    saveDb();
    res.json({ ok: true });
  });

  // Web Push Notifications (background delivery even when installed PWA is closed)
  setOnPushNotificationHook((db, item) => {
    void dispatchPushForNotification(db, item);
  });
  ensureVapidConfig(loadDb());

  const pushTestCooldown = new Map<string, number>();

  app.get('/api/push/vapid-public-key', (_req, res) => {
    const cfg = ensureVapidConfig(loadDb());
    res.json({ publicKey: cfg.publicKey });
  });

  app.post('/api/push/subscribe', (req, res) => {
    const ipKey = `pushsub:${(req.ip || req.socket?.remoteAddress || 'unknown').toString()}`;
    if (!checkPublicSubmissionRateLimit(ipKey)) {
      res.status(429).json({ error: 'Too many requests. Please wait a moment.' });
      return;
    }
    const { subscription, lang } = (req.body ?? {}) as {
      subscription?: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
      lang?: unknown;
    };
    const endpoint = typeof subscription?.endpoint === 'string' ? subscription.endpoint.trim() : '';
    const p256dh = typeof subscription?.keys?.p256dh === 'string' ? subscription.keys.p256dh.trim() : '';
    const authKey = typeof subscription?.keys?.auth === 'string' ? subscription.keys.auth.trim() : '';

    if (!isValidPushEndpoint(endpoint) || p256dh.length < 20 || p256dh.length > 300 || authKey.length < 8 || authKey.length > 200) {
      res.status(400).json({ error: 'Valid browser push subscription required' });
      return;
    }

    const db = loadDb();
    const bearer = getToken(req);
    const resolved = bearer ? resolveSessionFromToken(db, bearer) : null;
    const requestedHeaderRole = req.headers['x-active-role'] as string | undefined;
    let boundUserId: string | null = null;
    let boundRole: Role | null = null;
    if (resolved?.user && resolved.user.is_active) {
      boundUserId = resolved.user.id;
      boundRole =
        isValidRole(requestedHeaderRole) && resolved.user.roles.includes(requestedHeaderRole)
          ? requestedHeaderRole
          : resolved.role && isValidRole(resolved.role) && resolved.user.roles.includes(resolved.role)
          ? resolved.role
          : resolved.user.roles[0] ?? null;
    }

    const cleanLang: 'am' | 'ar' | 'en' =
      lang === 'en' || lang === 'ar' || lang === 'am' ? lang : 'am';
    const nowIso = new Date().toISOString();
    if (!Array.isArray(db.pushSubscriptions)) db.pushSubscriptions = [];
    const existing = db.pushSubscriptions.find((s) => s.endpoint === endpoint);

    if (existing) {
      existing.keys = { p256dh, auth: authKey };
      existing.lang = cleanLang;
      if (boundUserId) {
        existing.user_id = boundUserId;
        existing.role = boundRole;
      }
      existing.updated_at = nowIso;
    } else {
      const created: PushSubscriptionRecord = {
        id: makeId('psub'),
        endpoint,
        keys: { p256dh, auth: authKey },
        user_id: boundUserId,
        role: boundRole,
        lang: cleanLang,
        created_at: nowIso,
        updated_at: nowIso,
        last_sent_at: null,
      };
      db.pushSubscriptions.unshift(created);
      if (db.pushSubscriptions.length > 5000) {
        db.pushSubscriptions = db.pushSubscriptions.slice(0, 5000);
      }
    }

    saveDb();
    res.json({
      ok: true,
      subscribed: true,
      boundRole,
    });
  });

  app.post('/api/push/unsubscribe', (req, res) => {
    const endpoint = typeof (req.body as { endpoint?: unknown })?.endpoint === 'string'
      ? String((req.body as { endpoint?: string }).endpoint).trim()
      : '';
    if (!endpoint) {
      res.status(400).json({ error: 'Endpoint required' });
      return;
    }
    const db = loadDb();
    if (Array.isArray(db.pushSubscriptions)) {
      db.pushSubscriptions = db.pushSubscriptions.filter((s) => s.endpoint !== endpoint);
      saveDb();
    }
    res.json({ ok: true });
  });

  app.post('/api/push/test', async (req, res) => {
    const ipKey = (req.ip || req.socket?.remoteAddress || 'unknown').toString();
    const now = Date.now();
    const last = pushTestCooldown.get(ipKey) ?? 0;
    if (now - last < 5000) {
      res.status(429).json({ error: 'Please wait a few seconds before testing again.' });
      return;
    }
    pushTestCooldown.set(ipKey, now);
    const endpoint = typeof (req.body as { endpoint?: unknown })?.endpoint === 'string'
      ? String((req.body as { endpoint?: string }).endpoint).trim()
      : '';
    if (!isValidPushEndpoint(endpoint)) {
      res.status(400).json({ error: 'Valid push endpoint required' });
      return;
    }
    const db = loadDb();
    const sub = (db.pushSubscriptions ?? []).find((s) => s.endpoint === endpoint);
    if (!sub) {
      res.status(404).json({ error: 'Subscription not registered on server' });
      return;
    }
    const result = await sendWebPushToTargets(db, [sub], {
      title_am: 'አል-ፈላህ ማሳወቂያ ተሳክቷል!',
      title_en: 'Al-Falah Background Alerts Ready!',
      title_ar: 'تم تفعيل إشعارات مركز الفلاح بنجاح!',
      body_am: 'አፑ ቢዘጋም እንኳ ቀጥታ ስርጭት፣ መልዕክቶች እና የቁርዓን ሰዓት ማሳወቂያዎች በስልክዎ ላይ ይደርሱዎታል።',
      body_en: 'Notifications for live classes, messages, and Quran study times will now reach your device even when the app is closed.',
      body_ar: 'ستصلك تنبيهات البث المباشر والرسائل ومواعيد القرآن حتى عندما يكون التطبيق مغلقاً.',
      url: '/',
      tag: 'alfalah-test',
    });
    res.json({ ok: result.sent > 0, ...result });
  });

  app.get('/api/push/stats', requireAuth, (req: AuthedRequest, res) => {
    if (!isAdminOrOwnerRole(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const subs = db.pushSubscriptions ?? [];
    res.json({
      total: subs.length,
      staff: subs.filter((s) => Boolean(s.role) && s.role !== 'student').length,
      students: subs.filter((s) => s.role === 'student').length,
      publicGuests: subs.filter((s) => !s.role).length,
    });
  });

  app.post('/api/push/broadcast', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const role = req.activeRole!;
    if (!isAdminOrOwnerRole(role) || !isExclusiveAdminEmail(user.email)) {
      res.status(403).json({ error: 'ADMIN_EMAIL_RESTRICTED' });
      return;
    }
    const body = (req.body ?? {}) as {
      title_am?: string;
      title_en?: string;
      body_am?: string;
      body_en?: string;
      url?: string;
      audience?: string;
    };
    const cleanBodyAm = (body.body_am ?? '').trim().slice(0, 260);
    const cleanBodyEn = (body.body_en ?? '').trim().slice(0, 260);
    if (!cleanBodyAm && !cleanBodyEn) {
      res.status(400).json({ error: 'Announcement message is required' });
      return;
    }
    const cleanTitleAm = (body.title_am ?? '').trim().slice(0, 120) || 'የአል-ፈላህ ማዕከል ማሳወቂያ';
    const cleanTitleEn = (body.title_en ?? '').trim().slice(0, 120) || 'Al-Falah Center Notice';
    const rawUrl = (body.url ?? '/').trim();
    const safeUrl = rawUrl.startsWith('/') && !rawUrl.startsWith('//') ? rawUrl.slice(0, 160) : '/';
    const audience: PushBroadcastAudience =
      body.audience === 'staff' ||
      body.audience === 'students' ||
      body.audience === 'public'
        ? body.audience
        : 'all';

    const db = loadDb();
    const targets = filterSubscriptionsByAudience(db, audience);
    const result = await sendWebPushToTargets(db, targets, {
      title_am: cleanTitleAm,
      title_en: cleanTitleEn,
      title_ar: cleanTitleEn,
      body_am: cleanBodyAm || cleanBodyEn,
      body_en: cleanBodyEn || cleanBodyAm,
      body_ar: cleanBodyEn || cleanBodyAm,
      url: safeUrl,
      tag: `admin-broadcast-${audience}`,
      urgent: true,
    });

    // Also record in portal alerts when targeting portal audiences
    if (audience === 'all' || audience === 'staff' || audience === 'students') {
      db.notifications.unshift({
        id: makeId('not'),
        user_id: null,
        target_role: audience === 'students' ? 'student' : null,
        title_en: `${cleanTitleEn}: ${cleanBodyEn || cleanBodyAm}`,
        title_am: `${cleanTitleAm}: ${cleanBodyAm || cleanBodyEn}`,
        link: safeUrl,
        is_read: false,
        created_at: new Date().toISOString(),
      });
      saveDb();
    }

    res.json({
      ok: true,
      audience,
      total: targets.length,
      ...result,
    });
  });

  // End-to-End Encryption (E2EE) Public Key Registry & Zero-Knowledge Backup Vault
  app.get('/api/e2ee/keys', requireAuth, (_req: AuthedRequest, res) => {
    const db = loadDb();
    res.json({ keys: db.e2eeKeys ?? {} });
  });

  app.post('/api/e2ee/public-key', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { public_key } = req.body as { public_key?: unknown };
    if (!isValidEcPublicJwk(public_key)) {
      res.status(400).json({ error: 'Valid ECDH P-256 public JWK required (no private key allowed)' });
      return;
    }
    const cleanPub = sanitizeEcPublicJwk(public_key);
    const fingerprint = computeJwkFingerprint(cleanPub);
    const db = loadDb();
    const record: E2eePublicKeyRecord = {
      user_id: user.id,
      public_key: cleanPub,
      fingerprint,
      updated_at: new Date().toISOString(),
    };
    db.e2eeKeys[user.id] = record;
    for (const room of liveRooms.values()) {
      if (room.broadcast.active && room.broadcast.hostUserId === user.id) {
        room.broadcast.hostPubKey = cleanPub;
        room.broadcast.hostFingerprint = fingerprint;
      }
    }
    saveDb();
    res.json({ key: record });
  });

  app.get('/api/e2ee/backup', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const backup = db.e2eeBackups?.[req.authUser!.id] ?? null;
    res.json({ backup });
  });

  app.post('/api/e2ee/backup', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { salt, iv, ciphertext, fingerprint } = req.body as Partial<E2eeEncryptedBackup>;
    if (
      typeof salt !== 'string' ||
      salt.length < 12 ||
      salt.length > 128 ||
      typeof iv !== 'string' ||
      iv.length < 8 ||
      iv.length > 64 ||
      typeof ciphertext !== 'string' ||
      ciphertext.length < 24 ||
      ciphertext.length > 16000 ||
      typeof fingerprint !== 'string' ||
      fingerprint.length < 8 ||
      fingerprint.length > 64
    ) {
      res.status(400).json({ error: 'Valid client-encrypted key backup payload required' });
      return;
    }
    const db = loadDb();
    const backup: E2eeEncryptedBackup = {
      v: 1,
      salt,
      iv,
      ciphertext,
      fingerprint,
      updated_at: new Date().toISOString(),
    };
    db.e2eeBackups[user.id] = backup;
    saveDb();
    res.json({ ok: true, backup });
  });

  // Direct Staff-to-Admin / Owner Messages
  app.get('/api/messages', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    res.json({ messages: getScopedMessages(db, req.authUser!, req.activeRole!) });
  });

  app.post('/api/messages', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const user = req.authUser!;
    const role = req.activeRole!;
    const { subject, body, target_role, e2ee } = req.body as {
      subject?: string;
      body?: string;
      target_role?: Role;
      e2ee?: unknown;
    };
    const hasE2ee = e2ee !== undefined && e2ee !== null;
    if (hasE2ee && !isValidE2eeEnvelope(e2ee)) {
      res.status(400).json({ error: 'Invalid end-to-end encrypted envelope' });
      return;
    }
    const cleanSubject = hasE2ee ? '[E2EE]' : (subject ?? '').trim().slice(0, 180);
    const cleanBody = hasE2ee ? '[Encrypted]' : (body ?? '').trim().slice(0, 3000);
    if (!hasE2ee && (!cleanSubject || !cleanBody)) {
      res.status(400).json({ error: 'Subject and message are required' });
      return;
    }
    const target: Role =
      role === 'admin' || role === 'owner'
        ? isValidRole(target_role) && target_role !== 'student'
          ? target_role
          : 'supervisor'
        : target_role === 'owner'
          ? 'owner'
          : 'admin';
    const msg: StaffMessage = {
      id: makeId('smsg'),
      sender_id: user.id,
      sender_name: user.full_name || user.email,
      sender_role: role,
      target_role: target,
      subject: cleanSubject,
      body: cleanBody,
      e2ee: hasE2ee ? (e2ee as E2eeEnvelope) : null,
      is_read: false,
      created_at: new Date().toISOString(),
    };
    db.staffMessages.unshift(msg);
    pushNotification(db, {
      target_role: target,
      title_en: hasE2ee
        ? `Encrypted direct message (E2EE) from ${user.full_name} (${role})`
        : `Direct message from ${user.full_name} (${role}): ${cleanSubject}`,
      title_am: hasE2ee
        ? `ከ${user.full_name} (${role}) የተመሰጠረ (E2EE) ቀጥታ መልዕክት ደርሷል`
        : `ከ${user.full_name} (${role}) ቀጥታ መልዕክት፦ ${cleanSubject}`,
      link: '/notifications',
    });
    saveDb();
    res.json({ message: msg });
  });

  app.post('/api/messages/:id/reply', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const user = req.authUser!;
    const role = req.activeRole!;
    const msg = db.staffMessages.find((m) => m.id === req.params.id);
    if (!msg) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }
    if (msg.target_role !== role && !(role === 'owner' && msg.target_role === 'admin')) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const { reply_body, reply_e2ee } = req.body as { reply_body?: string; reply_e2ee?: unknown };
    const hasE2ee = reply_e2ee !== undefined && reply_e2ee !== null;
    if (hasE2ee && !isValidE2eeEnvelope(reply_e2ee)) {
      res.status(400).json({ error: 'Invalid end-to-end encrypted reply envelope' });
      return;
    }
    const cleanReply = hasE2ee ? '[Encrypted]' : (reply_body ?? '').trim().slice(0, 3000);
    if (!hasE2ee && !cleanReply) {
      res.status(400).json({ error: 'Reply message is required' });
      return;
    }
    msg.reply_body = cleanReply;
    msg.reply_e2ee = hasE2ee ? (reply_e2ee as E2eeEnvelope) : null;
    msg.replied_by = user.id;
    msg.replied_at = new Date().toISOString();
    msg.is_read = true;
    const senderLabel = user.full_name || role;
    pushNotification(db, {
      user_id: msg.sender_id,
      title_en: hasE2ee ? `Encrypted reply (E2EE) from ${senderLabel}` : `Reply from ${senderLabel}: ${msg.subject}`,
      title_am: hasE2ee ? `ከ${senderLabel} የተመሰጠረ (E2EE) መልስ ደርሷል` : `ከ${senderLabel} የተላከ መልስ፦ ${msg.subject}`,
      link: '/notifications',
    });
    saveDb();
    res.json({ message: msg });
  });

  app.post('/api/messages/mark-all-read', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const role = req.activeRole!;
    for (const m of db.staffMessages) {
      if (m.target_role === role || (role === 'owner' && m.target_role === 'admin')) {
        m.is_read = true;
      }
    }
    saveDb();
    res.json({ ok: true });
  });

  app.post('/api/messages/:id/read', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const role = req.activeRole!;
    const msg = db.staffMessages.find((m) => m.id === req.params.id);
    if (!msg) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }
    if (msg.target_role !== role && !(role === 'owner' && msg.target_role === 'admin')) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    msg.is_read = true;
    saveDb();
    res.json({ ok: true });
  });

  // Users / Accounts
  app.get('/api/users', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    if (!perms.createAccounts(role) && !perms.issueUserLoginLink(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    res.json({
      users: db.accounts.map((a) => sanitizeAccount(a, { maskExclusiveEmail: true })),
      students: db.students,
    });
  });

  app.post('/api/users', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.createAccounts(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const { full_name, email, phone, password, roles, student_id, student_pin } = req.body as {
      full_name?: string;
      email?: string;
      phone?: string;
      password?: string;
      roles?: Role[];
      student_id?: string | null;
      student_pin?: string;
    };
    if (!full_name?.trim() || !email?.trim() || !password || password.length < 8 || !roles?.length) {
      res.status(400).json({ error: 'Full name, email, 8+ char password, and at least one role are required' });
      return;
    }
    const validRoles = roles.filter((r): r is Role => isValidRole(r));
    if (validRoles.length === 0) {
      res.status(400).json({ error: 'Valid roles required' });
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (validRoles.some((r) => isAdminOrOwnerRole(r)) && !isExclusiveAdminEmail(cleanEmail)) {
      res.status(403).json({ error: 'ADMIN_EMAIL_RESTRICTED' });
      return;
    }
    if (db.accounts.some((a) => a.email.toLowerCase() === cleanEmail)) {
      res.status(400).json({ error: 'An account with this email already exists' });
      return;
    }
    if (student_pin !== undefined && (!validRoles.includes('student') || !student_id || !db.students.some((st) => st.id === student_id) || !/^\d{6}$/.test(student_pin))) {
      res.status(400).json({ error: 'A six-digit PIN requires a valid linked student record' });
      return;
    }
    if (student_id && db.accounts.some((a) => a.student_id === student_id && a.roles.includes('student'))) {
      res.status(400).json({ error: 'This student record already has a login account' });
      return;
    }
    const account: AccountRecord = {
      id: makeId('u'),
      email: cleanEmail,
      password: hashPassword(password),
      full_name: full_name.trim(),
      phone: (phone ?? '').trim(),
      is_active: true,
      roles: validRoles,
      student_id: student_id || null,
      student_pin_hash: student_pin ? hashPassword(student_pin) : null,
      created_at: new Date().toISOString(),
    };
    if (student_id) {
      const st = db.students.find((s) => s.id === student_id);
      if (st) st.user_id = account.id;
    }
    db.accounts.push(account);
    const primaryRole: Role = validRoles.find((r) => r !== 'student') ?? validRoles[0];
    const issued = issuePortalLoginLinkRecord(db, {
      studentId: account.student_id ?? null,
      userId: account.id,
      targetRole: primaryRole,
      createdBy: req.authUser!.id,
    });
    saveDb();
    const publicAppUrl = getServerPublicAppUrl(db, req);
    const directLoginUrl = buildPublicPortalUrl(issued.loginPath, { serverPublicUrl: publicAppUrl });
    res.json({
      user: sanitizeAccount(account),
      directLoginPath: issued.loginPath,
      directLoginUrl,
      directLoginRole: primaryRole,
      publicAppUrl,
    });
  });

  app.use('/api/users', createAccountPatchRouter({
    requireAuth,
    loadDb,
    saveDb,
    canManageAccounts: (role) => perms.createAccounts(role),
    isValidRole: (role): role is Role => typeof role === 'string' && isValidRole(role),
    isAdminOrOwnerRole,
    isExclusiveAdminEmail,
    hashPassword,
    sanitizeAccount,
  }));

  app.delete('/api/users/:id', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.deleteAccounts(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const acc = db.accounts.find((a) => a.id === req.params.id);
    if (!acc) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    if (acc.id === req.authUser!.id || isExclusiveAdminEmail(acc.email)) {
      res.status(400).json({ error: 'CANNOT_DELETE_SELF' });
      return;
    }
    // Keep the stable account ID and all operational history. DELETE is retained
    // as a compatibility alias, but now performs a reversible deactivation.
    deactivateAccountRecord(db, acc.id);
    saveDb();
    res.json({ ok: true, deactivated: true });
  });

  app.post('/api/users/:id/login-link', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.issueUserLoginLink(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const acc = db.accounts.find((a) => a.id === req.params.id);
    if (!acc) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    if (!acc.is_active) {
      res.status(400).json({ error: 'INACTIVE' });
      return;
    }
    const requestedRole = (req.body as { role?: string } | undefined)?.role;
    const defaultRole = acc.roles.find((r) => r !== 'student') ?? acc.roles[0];
    const targetRole: Role =
      requestedRole && isValidRole(requestedRole) && acc.roles.includes(requestedRole)
        ? requestedRole
        : defaultRole;
    if (!targetRole) {
      res.status(400).json({ error: 'Account has no assigned role' });
      return;
    }
    if (isAdminOrOwnerRole(targetRole) && !isExclusiveAdminEmail(acc.email)) {
      res.status(403).json({ error: 'ADMIN_EMAIL_RESTRICTED' });
      return;
    }
    if (targetRole === 'student' && acc.student_id) {
      const st = db.students.find((s) => s.id === acc.student_id);
      if (st && (st.status === 'left' || st.status === 'cancelled')) {
        res.status(400).json({ error: 'Cannot issue login link for a student who left or was cancelled' });
        return;
      }
    }
    const issued = issuePortalLoginLinkRecord(db, {
      studentId: acc.student_id ?? null,
      userId: acc.id,
      targetRole,
      createdBy: req.authUser!.id,
    });
    saveDb();
    const publicAppUrl = getServerPublicAppUrl(db, req);
    const loginUrl = buildPublicPortalUrl(issued.loginPath, { serverPublicUrl: publicAppUrl });
    res.json({
      ...issued,
      loginUrl,
      publicAppUrl,
      fullName: acc.full_name,
      studentName: acc.full_name,
    });
  });

  app.post('/api/users/:id/revoke-login-links', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.issueUserLoginLink(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const acc = db.accounts.find((a) => a.id === req.params.id);
    if (!acc) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    revokeUserLinksAndSessions(db, { userId: acc.id, allRoles: true });
    saveDb();
    res.json({ ok: true });
  });

  app.post('/api/users/:id/student-login-link', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.createAccounts(req.activeRole!) && !perms.issueUserLoginLink(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const acc = db.accounts.find((a) => a.id === req.params.id);
    if (!acc) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    if (!acc.is_active) {
      res.status(400).json({ error: 'INACTIVE' });
      return;
    }
    const targetRole: Role = acc.roles.includes('student') ? 'student' : acc.roles[0];
    if (targetRole === 'student' && acc.student_id) {
      const st = db.students.find((s) => s.id === acc.student_id);
      if (st && (st.status === 'left' || st.status === 'cancelled')) {
        res.status(400).json({ error: 'Cannot issue login link for a student who left or was cancelled' });
        return;
      }
    }
    const issued = issuePortalLoginLinkRecord(db, {
      studentId: acc.student_id ?? null,
      userId: acc.id,
      targetRole,
      createdBy: req.authUser!.id,
    });
    saveDb();
    const publicAppUrl = getServerPublicAppUrl(db, req);
    const loginUrl = buildPublicPortalUrl(issued.loginPath, { serverPublicUrl: publicAppUrl });
    res.json({
      ...issued,
      loginUrl,
      publicAppUrl,
      fullName: acc.full_name,
      studentName: acc.full_name,
    });
  });

  // Students
  app.get('/api/students', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const role = req.activeRole!;
    const user = req.authUser!;
    let list = db.students;
    if (role === 'supervisor') {
      const ownGroups = new Set(db.groups.filter((g) => g.supervisor_id === user.id).map((g) => g.id));
      list = list.filter((s) => (s.group_id && ownGroups.has(s.group_id)) || s.registered_by === user.id);
    } else if (role === 'ustaz') {
      const ownUstazGroups = new Set(db.groups.filter((g) => g.ustaz_id === user.id).map((g) => g.id));
      list = list.filter(
        (s) =>
          s.ustaz_id === user.id ||
          (s.group_id && ownUstazGroups.has(s.group_id)) ||
          s.registered_by === user.id
      );
    } else if (role === 'operator') {
      list = list.filter((s) => s.referrer_id === user.id || s.registered_by === user.id || s.source === 'website');
    } else if (role === 'media_officer' || role === 'qa') {
      list = list.filter((s) => s.referrer_id === user.id || s.registered_by === user.id);
    } else if (role === 'student') {
      // A student account may only retrieve its own linked student record.
      list = list.filter((s) => s.id === user.student_id || s.user_id === user.id);
    }
    res.json({ students: list });
  });

  function sanitizeDateYYYYMMDD(raw: unknown): string | null {
    if (raw === undefined || raw === null || raw === '') return null;
    const s = String(raw).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    return Number.isNaN(Date.parse(s)) ? null : s;
  }

  function sanitizeTimeHHMM(raw: unknown): string | null {
    if (raw === undefined || raw === null || raw === '') return null;
    const s = String(raw).trim();
    return parseMinutesHHMM(s) !== null ? s : null;
  }

  function sanitizePaidMonths(raw: unknown): number | null {
    if (raw === undefined || raw === null || raw === '') return null;
    const n = Number(raw);
    if (!Number.isFinite(n)) return null;
    const rounded = Math.trunc(n);
    if (rounded < 0 || rounded > 120) return null;
    return rounded;
  }

  function sanitizeFeeAmountEtb(raw: unknown): number | null {
    if (raw === undefined || raw === null || raw === '') return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.min(1_000_000, Math.round(n));
  }

  function sanitizeEnrollmentType(raw: unknown): 'trial' | 'regular' {
    return raw === 'trial' ? 'trial' : 'regular';
  }

  function phonesMatchForStatusLookup(storedPhone: string, providedPhone: string): boolean {
    const a = storedPhone.replace(/\D+/g, '');
    const b = providedPhone.replace(/\D+/g, '');
    if (a.length < 6 || b.length < 6) return false;
    if (a === b) return true;
    const tailLen = Math.min(9, a.length, b.length);
    return tailLen >= 8 && a.slice(-tailLen) === b.slice(-tailLen);
  }

  function ensureStudentAccount(
    db: ReturnType<typeof loadDb>,
    st: Student
  ): { ok: true; account: AccountRecord } | { ok: false; error: string } {
    if (st.status === 'left' || st.status === 'cancelled') {
      return { ok: false, error: 'Cannot issue login link for a student who left or was cancelled' };
    }
    const linkResolution = resolveStudentAccountLink(st.id, st.user_id, db.accounts);
    if (!linkResolution.ok) {
      return {
        ok: false,
        error: linkResolution.reason === 'missing_student_account'
          ? 'Linked student account was not found; reconcile the account link first'
          : 'Conflicting student account links; reconcile ownership before issuing a login link',
      };
    }
    let account = linkResolution.accountId
      ? db.accounts.find((a) => a.id === linkResolution.accountId)
      : undefined;

    if (account && (!account.roles.includes('student') || account.roles.some((r) => r !== 'student'))) {
      return {
        ok: false,
        error: 'Linked account holds staff roles; create a dedicated student account first',
      };
    }

    if (account) {
      if (!account.is_active) {
        return { ok: false, error: 'INACTIVE' };
      }
      st.user_id = account.id;
      account.student_id = st.id;
    } else {
      const baseSlug = st.id.replace(/[^a-z0-9-]/gi, '').toLowerCase() || 'student';
      let email = `student.${baseSlug}@student.alhudagateway.et`;
      if (db.accounts.some((a) => a.email.toLowerCase() === email)) {
        email = `student.${baseSlug}.${crypto.randomBytes(3).toString('hex')}@student.alhudagateway.et`;
      }
      account = {
        id: makeId('u-st'),
        email,
        password: hashPassword(crypto.randomBytes(24).toString('hex')),
        full_name: st.full_name,
        phone: st.phone || '',
        is_active: true,
        roles: ['student'],
        student_id: st.id,
        created_at: new Date().toISOString(),
      };
      db.accounts.push(account);
      st.user_id = account.id;
    }

    return { ok: true, account };
  }

  function ensureStudentAccountAndIssueLoginLink(
    db: ReturnType<typeof loadDb>,
    st: Student,
    actorId: string
  ): { ok: true; loginPath: string; expiresAt: string } | { ok: false; error: string } {
    const ensured = ensureStudentAccount(db, st);
    if (!ensured.ok) return ensured;

    const issued = issueStudentLoginLinkRecord(db, {
      studentId: st.id,
      userId: ensured.account.id,
      createdBy: actorId,
    });
    return { ok: true, loginPath: issued.loginPath, expiresAt: issued.expiresAt };
  }

  app.post('/api/students', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    if (!perms.registerStudents(role) && !perms.addStudentLead(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const {
      full_name,
      phone,
      group_id,
      course_id,
      referrer_id,
      source,
      start_date,
      paid_months,
      enrollment_type,
      fee_amount_etb,
      remaining_lessons,
      preferred_start_time,
      preferred_end_time,
      preferred_time_note,
    } = req.body as Partial<Student>;
    if (enrollment_type !== undefined && !isEnrollmentType(enrollment_type)) {
      res.status(400).json({ error: 'Invalid enrollment type' });
      return;
    }
    if (!full_name?.trim()) {
      res.status(400).json({ error: 'Student name required' });
      return;
    }
    const cleanGroupId = group_id && db.groups.some((g) => g.id === group_id) ? group_id : null;
    const cleanCourseId = course_id && db.courses.some((c) => c.id === course_id) ? course_id : null;
    const cleanStartDate = sanitizeDateYYYYMMDD(start_date) ?? new Date().toISOString().slice(0, 10);
    const cleanEnrollmentType = sanitizeEnrollmentType(enrollment_type);
    const cleanPaidMonths = cleanEnrollmentType === 'trial' ? 0 : sanitizePaidMonths(paid_months);
    const cleanPrefStart = sanitizeTimeHHMM(preferred_start_time);
    const cleanPrefEnd = sanitizeTimeHHMM(preferred_end_time);
    const courseObj = cleanCourseId ? db.courses.find((c) => c.id === cleanCourseId) : undefined;
    const explicitFee = sanitizeFeeAmountEtb(fee_amount_etb);
    const computedFeeEtb =
      explicitFee !== null
        ? explicitFee
        : cleanEnrollmentType === 'trial'
        ? 0
        : courseObj && cleanPaidMonths !== null
        ? (courseObj.monthly_fee_etb ?? 1500) * cleanPaidMonths
        : null;

    const student: Student = {
      id: makeId('st'),
      full_name: full_name.trim().slice(0, 140),
      phone: (phone ?? '').trim().slice(0, 40),
      group_id: cleanGroupId,
      ustaz_id: null,
      course_id: cleanCourseId,
      status: 'pending',
      referrer_id: perms.registerStudents(role) ? referrer_id || null : user.id,
      registered_by: user.id,
      source: (source ?? '').trim().slice(0, 120),
      start_date: cleanStartDate,
      paid_months: cleanPaidMonths,
      enrollment_type: cleanEnrollmentType,
      fee_amount_etb: computedFeeEtb,
      remaining_lessons: (remaining_lessons ?? '').trim().slice(0, 500) || null,
      preferred_start_time: cleanPrefStart,
      preferred_end_time: cleanPrefEnd,
      preferred_time_note: (preferred_time_note ?? '').trim().slice(0, 200) || null,
      created_at: new Date().toISOString(),
    };
    db.students.unshift(student);
    for (const targetRole of ['admin', 'owner'] as Role[]) {
      pushNotification(db, {
        target_role: targetRole,
        title_en: `Pending student registration: ${student.full_name}`,
        title_am: `ማጽደቅ የሚጠብቅ የተማሪ ምዝገባ፦ ${student.full_name}`,
        link: '/students',
      });
    }
    saveDb();
    void upsertSqlTuitionRecord(student, db.courses, user.id).catch((err) =>
      console.error('[cloudsql:finance:student-create]', err)
    );
    res.json({ student });
  });

  app.patch('/api/students/:id', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    const db = loadDb();
    const financeAdjustmentsToSync: PayrollAdjustment[] = [];
    const st = db.students.find((s) => s.id === req.params.id);
    if (!st) {
      res.status(404).json({ error: 'Student not found' });
      return;
    }

    const {
      full_name,
      phone,
      group_id,
      ustaz_id,
      course_id,
      referrer_id,
      source,
      status,
      leave_reason_id,
      leave_note,
      start_date,
      paid_months,
      enrollment_type,
      fee_amount_etb,
      remaining_lessons,
      preferred_start_time,
      preferred_end_time,
      preferred_time_note,
    } = req.body as Partial<Student>;

    if (enrollment_type !== undefined && !isEnrollmentType(enrollment_type)) {
      res.status(400).json({ error: 'Invalid enrollment type' });
      return;
    }

    if (status !== undefined && !isStudentStatus(status)) {
      res.status(400).json({ error: 'Invalid student status' });
      return;
    }

    const ownSupervisorGroup =
      role === 'supervisor' &&
      ((st.group_id && db.groups.some((g) => g.id === st.group_id && g.supervisor_id === user.id)) ||
        st.registered_by === user.id);
    const ownOperatorStudent =
      role === 'operator' &&
      (st.registered_by === user.id || st.referrer_id === user.id || st.source === 'website');
    const canEditFields = perms.registerStudents(role) || Boolean(ownSupervisorGroup) || Boolean(ownOperatorStudent);
    const canEditScheduleOnly = perms.assignStudentSchedules(role);

    const hasNonScheduleUpdates =
      full_name !== undefined ||
      phone !== undefined ||
      group_id !== undefined ||
      course_id !== undefined ||
      referrer_id !== undefined ||
      source !== undefined ||
      start_date !== undefined ||
      paid_months !== undefined ||
      enrollment_type !== undefined ||
      fee_amount_etb !== undefined ||
      remaining_lessons !== undefined;

    const hasScheduleUpdates =
      ustaz_id !== undefined ||
      preferred_start_time !== undefined ||
      preferred_end_time !== undefined ||
      preferred_time_note !== undefined;

    if ((hasNonScheduleUpdates && !canEditFields) || (hasScheduleUpdates && !canEditFields && !canEditScheduleOnly)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const effectiveStatus = status && status !== st.status ? status : st.status;
    if (ustaz_id !== undefined) {
      const nextUstazId = ustaz_id ? String(ustaz_id).trim() : null;
      if (nextUstazId) {
        if (effectiveStatus !== 'approved') {
          res.status(400).json({ error: 'USTAZ_REQUIRES_FINANCE_APPROVAL' });
          return;
        }
        const validUstaz = db.accounts.some(
          (a) => a.id === nextUstazId && a.is_active && a.roles.includes('ustaz')
        );
        if (!validUstaz) {
          res.status(400).json({ error: 'Valid active Ustaz account required' });
          return;
        }
      }
    }

    if (status && status !== st.status) {
      if ((status === 'approved' || status === 'cancelled') && !perms.approveStudentRegistration(role)) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
      if (status === 'left' && !perms.markStudentLeft(role)) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }

      const prevStatus = st.status;
      st.status = status;

      if (status === 'approved' && prevStatus === 'pending') {
        st.approved_at = new Date().toISOString();
        if (st.referrer_id) {
          const refAccount = db.accounts.find((a) => a.id === st.referrer_id);
          const refRole = refAccount?.roles?.[0];
          const amount =
            (refRole && db.payrollSettings?.referral_by_role?.[refRole]) ??
            db.payrollSettings?.referral_default ??
            150;
          if (amount > 0) {
            const adj: PayrollAdjustment = {
              id: makeId('adj'),
              user_id: st.referrer_id,
              month: st.approved_at.slice(0, 7),
              type: 'bonus',
              source: 'referral',
              amount,
              reason: `Approved student referral: ${st.full_name}`,
              student_id: st.id,
              waived: false,
              created_by: user.id,
              created_at: new Date().toISOString(),
            };
            db.payrollAdjustments.unshift(adj);
            financeAdjustmentsToSync.push(adj);
            pushNotification(db, {
              user_id: st.referrer_id,
              title_en: `Referral bonus (${amount} ETB) added for ${st.full_name}`,
              title_am: `ለ${st.full_name} የሪፈራል ጉርሻ (${amount} ብር) ተጨምሯል`,
              link: '/payroll',
            });
          }
        }
      }

      if (status === 'left') {
        st.leave_reason_id = leave_reason_id || null;
        st.leave_note = leave_note || null;
        st.left_at = new Date().toISOString();
        const reason = db.leaveReasons.find((r) => r.id === leave_reason_id);
        const group = db.groups.find((g) => g.id === st.group_id);
        if (reason?.counts_penalty && group?.supervisor_id && db.payrollSettings.supervisor_penalty > 0) {
          const penaltyAmount = db.payrollSettings.supervisor_penalty;
          const penaltyAdj: PayrollAdjustment = {
            id: makeId('adj'),
            user_id: group.supervisor_id,
            month: st.left_at.slice(0, 7),
            type: 'deduction',
            source: 'penalty',
            amount: penaltyAmount,
            reason: `Student left (${reason.name_en}): ${st.full_name}`,
            student_id: st.id,
            waived: false,
            created_by: user.id,
            created_at: new Date().toISOString(),
          };
          db.payrollAdjustments.unshift(penaltyAdj);
          financeAdjustmentsToSync.push(penaltyAdj);
          pushNotification(db, {
            user_id: group.supervisor_id,
            title_en: `Supervisor penalty (${penaltyAmount} ETB) recorded for ${st.full_name}`,
            title_am: `ለ${st.full_name} የሱፐርቫይዘር ቅጣት (${penaltyAmount} ብር) ተመዝግቧል`,
            link: '/payroll',
          });
        }
      }
    } else if (!canEditFields && !canEditScheduleOnly) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    if (canEditFields) {
      if (full_name !== undefined) st.full_name = full_name.trim().slice(0, 140);
      if (phone !== undefined) st.phone = phone.trim().slice(0, 40);
      if (group_id !== undefined) {
        st.group_id = group_id && db.groups.some((g) => g.id === group_id) ? group_id : null;
      }
      if (course_id !== undefined) {
        st.course_id = course_id && db.courses.some((c) => c.id === course_id) ? course_id : null;
      }
      if (referrer_id !== undefined && perms.registerStudents(role)) {
        st.referrer_id = referrer_id || null;
      }
      if (source !== undefined) st.source = source.trim().slice(0, 120);
      if (start_date !== undefined) st.start_date = sanitizeDateYYYYMMDD(start_date);
      if (paid_months !== undefined) st.paid_months = sanitizePaidMonths(paid_months);
      if (enrollment_type !== undefined) st.enrollment_type = sanitizeEnrollmentType(enrollment_type);
      if (fee_amount_etb !== undefined) st.fee_amount_etb = sanitizeFeeAmountEtb(fee_amount_etb);
      if (remaining_lessons !== undefined) {
        st.remaining_lessons = (remaining_lessons ?? '').trim().slice(0, 500) || null;
      }
    }

    if (canEditFields || canEditScheduleOnly) {
      if (preferred_start_time !== undefined) {
        st.preferred_start_time = sanitizeTimeHHMM(preferred_start_time);
      }
      if (preferred_end_time !== undefined) {
        st.preferred_end_time = sanitizeTimeHHMM(preferred_end_time);
      }
      if (preferred_time_note !== undefined) {
        st.preferred_time_note = (preferred_time_note ?? '').trim().slice(0, 200) || null;
      }
      if (ustaz_id !== undefined) {
        const nextUstazId = ustaz_id ? String(ustaz_id).trim() : null;
        const changed = st.ustaz_id !== nextUstazId;
        if (changed && st.user_id) {
          db.studentMeetingAssignments = db.studentMeetingAssignments.filter(
            (a) => !(a.student_user_id === st.user_id && a.ustaz_id !== nextUstazId)
          );
        }
        st.ustaz_id = nextUstazId;
        if (changed && nextUstazId) {
          const ustazAcc = db.accounts.find((a) => a.id === nextUstazId);
          const ustazName = ustazAcc?.full_name || 'Ustaz';
          const grp = st.group_id ? db.groups.find((g) => g.id === st.group_id) : undefined;
          const supAcc = grp?.supervisor_id
            ? db.accounts.find((a) => a.id === grp.supervisor_id)
            : undefined;
          const supName = supAcc?.full_name || null;

          if (st.user_id) {
            pushNotification(db, {
              user_id: st.user_id,
              title_en: `Assigned Ustaz: ${ustazName}${supName ? ` · Supervisor: ${supName}` : ''}`,
              title_am: `የተመደበልዎ ኡስታዝ፦ ${ustazName}${supName ? ` · ተቆጣጣሪ፦ ${supName}` : ''}`,
              link: '/meetings',
            });
          }
          if (grp?.supervisor_id) {
            pushNotification(db, {
              user_id: grp.supervisor_id,
              title_en: `Student ${st.full_name} (${grp.name}) assigned to Ustaz ${ustazName}`,
              title_am: `ተማሪ ${st.full_name} (${grp.name}) ለኡስታዝ ${ustazName} ተመድቧል`,
              link: '/students',
            });
          }
          pushNotification(db, {
            user_id: nextUstazId,
            title_en: `Student assigned to you: ${st.full_name}${supName ? ` (Supervisor: ${supName})` : ''}`,
            title_am: `አዲስ ተማሪ ተመድቦልዎታል፦ ${st.full_name}${supName ? ` (ተቆጣጣሪ፦ ${supName})` : ''}`,
            link: '/students',
          });
        }
      }
    }

    if (st.status === 'left' || st.status === 'cancelled') {
      st.ustaz_id = null;
      db.studentMeetingAssignments = db.studentMeetingAssignments.filter(
        (a) => a.student_id !== st.id && (!st.user_id || a.student_user_id !== st.user_id)
      );
      revokeUserLinksAndSessions(db, { studentId: st.id, userId: st.user_id });
    }
    saveDb();
    for (const adjustment of financeAdjustmentsToSync) {
      void upsertSqlAdjustment(adjustment).catch((err) =>
        console.error('[cloudsql:finance:student-status-adjustment]', err)
      );
    }
    void upsertSqlTuitionRecord(st, db.courses, user.id).catch((err) =>
      console.error('[cloudsql:finance:student-patch]', err)
    );
    res.json({ student: st });
  });

  app.delete('/api/students/:id', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.deleteStudents(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const st = db.students.find((s) => s.id === req.params.id);
    if (!st) {
      res.status(404).json({ error: 'Student not found' });
      return;
    }
    revokeUserLinksAndSessions(db, { studentId: st.id, userId: st.user_id });
    db.studentMeetingAssignments = db.studentMeetingAssignments.filter(
      (a) => a.student_id !== st.id && (!st.user_id || a.student_user_id !== st.user_id)
    );
    for (const acc of db.accounts) {
      if (acc.student_id === st.id) acc.student_id = null;
    }
    db.students = db.students.filter((s) => s.id !== st.id);
    saveDb();
    void deleteSqlTuitionRecord(st.id).catch((err) =>
      console.error('[cloudsql:finance:student-delete]', err)
    );
    res.json({ ok: true });
  });

  app.post('/api/students/:id/login-link', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const actor = req.authUser!;
    if (!perms.issueStudentLoginLink(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const st = db.students.find((s) => s.id === req.params.id);
    if (!st) {
      res.status(404).json({ error: 'Student not found' });
      return;
    }
    if (role === 'supervisor') {
      const ownGroups = new Set(db.groups.filter((g) => g.supervisor_id === actor.id).map((g) => g.id));
      if (!st.group_id || !ownGroups.has(st.group_id)) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
    }
    const result = ensureStudentAccountAndIssueLoginLink(db, st, actor.id);
    if (!result.ok) {
      const status = result.error.includes('staff roles') || result.error === 'INACTIVE' || result.error.startsWith('Cannot') ? 400 : 400;
      res.status(status).json({ error: result.error });
      return;
    }
    saveDb();
    const publicAppUrl = getServerPublicAppUrl(db, req);
    const loginUrl = buildPublicPortalUrl(result.loginPath, { serverPublicUrl: publicAppUrl });
    res.json({
      loginPath: result.loginPath,
      loginUrl,
      publicAppUrl,
      expiresAt: result.expiresAt,
      studentName: st.full_name,
    });
  });

  app.post('/api/students/:id/revoke-login-links', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    if (role !== 'admin' && role !== 'owner') {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const st = db.students.find((s) => s.id === req.params.id);
    if (!st) {
      res.status(404).json({ error: 'Student not found' });
      return;
    }
    revokeUserLinksAndSessions(db, { studentId: st.id, userId: st.user_id });
    saveDb();
    res.json({ ok: true });
  });

  // Groups & Leave Reasons
  app.get('/api/groups', requireAuth, (req: AuthedRequest, res) => {
    if (req.activeRole !== 'admin' && req.activeRole !== 'owner') {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    res.json({ groups: db.groups, leaveReasons: db.leaveReasons, students: db.students });
  });

  app.post('/api/groups', requireAuth, (req: AuthedRequest, res) => {
    if (req.activeRole !== 'admin' && req.activeRole !== 'owner') {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const { name, supervisor_id, ustaz_id } = req.body as Partial<StudentGroup>;
    if (!name?.trim()) {
      res.status(400).json({ error: 'Group name required' });
      return;
    }
    const group: StudentGroup = {
      id: makeId('g'),
      name: name.trim(),
      supervisor_id: supervisor_id || null,
      ustaz_id: ustaz_id || null,
      created_at: new Date().toISOString(),
    };
    db.groups.push(group);
    saveDb();
    res.json({ group });
  });

  app.patch('/api/groups/:id', requireAuth, (req: AuthedRequest, res) => {
    if (req.activeRole !== 'admin' && req.activeRole !== 'owner') {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const g = db.groups.find((item) => item.id === req.params.id);
    if (!g) {
      res.status(404).json({ error: 'Group not found' });
      return;
    }
    const { name, supervisor_id, ustaz_id } = req.body as Partial<StudentGroup>;
    if (name !== undefined) g.name = name.trim();
    if (supervisor_id !== undefined) g.supervisor_id = supervisor_id || null;
    if (ustaz_id !== undefined) g.ustaz_id = ustaz_id || null;
    saveDb();
    res.json({ group: g });
  });

  app.delete('/api/groups/:id', requireAuth, (req: AuthedRequest, res) => {
    if (req.activeRole !== 'admin' && req.activeRole !== 'owner') {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    if (db.students.some((s) => s.group_id === req.params.id)) {
      res.status(400).json({ error: 'GROUP_HAS_STUDENTS' });
      return;
    }
    db.groups = db.groups.filter((g) => g.id !== req.params.id);
    saveDb();
    res.json({ ok: true });
  });

  app.post('/api/leave-reasons', requireAuth, (req: AuthedRequest, res) => {
    if (req.activeRole !== 'admin' && req.activeRole !== 'owner') {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const { name_en, name_am, counts_penalty } = req.body as {
      name_en?: string;
      name_am?: string;
      counts_penalty?: boolean;
    };
    if (!name_en?.trim() || !name_am?.trim()) {
      res.status(400).json({ error: 'Both English and Amharic names required' });
      return;
    }
    const item: LeaveReason = {
      id: makeId('lr'),
      name_en: name_en.trim(),
      name_am: name_am.trim(),
      counts_penalty: Boolean(counts_penalty),
    };
    db.leaveReasons.push(item);
    saveDb();
    res.json({ leaveReason: item });
  });

  app.patch('/api/leave-reasons/:id', requireAuth, (req: AuthedRequest, res) => {
    if (req.activeRole !== 'admin' && req.activeRole !== 'owner') {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const item = db.leaveReasons.find((r) => r.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Reason not found' });
      return;
    }
    const { name_en, name_am, counts_penalty } = req.body as Partial<LeaveReason>;
    if (name_en !== undefined) item.name_en = name_en.trim();
    if (name_am !== undefined) item.name_am = name_am.trim();
    if (counts_penalty !== undefined) item.counts_penalty = Boolean(counts_penalty);
    saveDb();
    res.json({ leaveReason: item });
  });

  app.delete('/api/leave-reasons/:id', requireAuth, (req: AuthedRequest, res) => {
    if (req.activeRole !== 'admin' && req.activeRole !== 'owner') {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    db.leaveReasons = db.leaveReasons.filter((r) => r.id !== req.params.id);
    saveDb();
    res.json({ ok: true });
  });

  // Student Leave Requests
  app.get('/api/leave-requests', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const role = req.activeRole!;
    const user = req.authUser!;
    const canReviewAll = role === 'admin' || role === 'owner';
    const ownGroupIds = new Set(db.groups.filter((g) => g.supervisor_id === user.id).map((g) => g.id));
    const eligibleStudents = db.students.filter(
      (student) => student.status === 'approved'
        && (canReviewAll || (role === 'supervisor' && !!student.group_id && ownGroupIds.has(student.group_id)))
    );
    const eligibleStudentIds = new Set(eligibleStudents.map((student) => student.id));
    const leaveRequests = canReviewAll
      ? db.leaveRequests
      : role === 'supervisor'
        ? db.leaveRequests.filter((request) => eligibleStudentIds.has(request.student_id)
          && request.requested_by === user.id)
        : db.leaveRequests.filter((request) => request.requested_by === user.id);
    res.json({ leaveRequests, students: eligibleStudents, eligibleStudents });
  });

  app.post('/api/leave-requests', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.requestStudentLeave(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const { student_id, from_date, to_date, reason } = req.body as {
      student_id?: string;
      from_date?: string;
      to_date?: string;
      reason?: string;
    };
    const user = req.authUser!;
    const role = req.activeRole!;
    const ownGroupIds = new Set(db.groups.filter((group) => group.supervisor_id === user.id).map((group) => group.id));
    const student = student_id ? db.students.find((item) => item.id === student_id) : undefined;
    const validDate = (value?: string) => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value)
      && !Number.isNaN(Date.parse(value + 'T00:00:00Z'))
      && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
    if (!student || student.status !== 'approved'
      || (role === 'supervisor' && (!student.group_id || !ownGroupIds.has(student.group_id)))) {
      res.status(403).json({ error: 'You can only request leave for an approved student in your assigned group' });
      return;
    }
    if (!validDate(from_date) || !validDate(to_date) || to_date! < from_date!
      || !reason?.trim() || reason.trim().length > 500) {
      res.status(400).json({ error: 'Enter valid dates and a reason under 500 characters' });
      return;
    }
    const validFromDate = from_date as string;
    const validToDate = to_date as string;
    const item = {
      id: makeId('lreq'),
      student_id: student.id,
      requested_by: user.id,
      from_date: validFromDate,
      to_date: validToDate,
      reason: reason.trim(),
      status: 'pending' as const,
      created_at: new Date().toISOString(),
    };
    db.leaveRequests.unshift(item);
    pushNotification(db, {
      target_role: 'admin',
      title_en: `Student leave requested for ${student.full_name}`,
      title_am: `ለ${student.full_name} የፈቃድ ጥያቄ ቀርቧል`,
      link: '/leave',
    });
    saveDb();
    res.json({ leaveRequest: item });
  });

  app.patch('/api/leave-requests/:id/decide', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.decideStudentLeave(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const item = db.leaveRequests.find((request) => request.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Leave request not found' });
      return;
    }
    if (item.status !== 'pending') {
      res.status(409).json({ error: 'This leave request has already been decided' });
      return;
    }
    const { status } = req.body as { status?: 'approved' | 'rejected' };
    if (status !== 'approved' && status !== 'rejected') {
      res.status(400).json({ error: 'Invalid status' });
      return;
    }
    item.status = status;
    item.decided_by = req.authUser!.id;
    item.decided_at = new Date().toISOString();
    const student = db.students.find((entry) => entry.id === item.student_id);
    pushNotification(db, {
      user_id: item.requested_by,
      title_en: `Leave request for ${student?.full_name ?? 'student'} was ${status}`,
      title_am: `የ${student?.full_name ?? 'ተማሪ'} የፈቃድ ጥያቄ ${status === 'approved' ? 'ጸድቋል' : 'ውድቅ ተደርጓል'}`,
      link: '/leave',
    });
    saveDb();
    res.json({ leaveRequest: item });
  });

  // Follow-ups & Notes & AI Priority
  app.get('/api/followups', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const role = req.activeRole!;
    const user = req.authUser!;
    if (!['admin', 'owner', 'supervisor'].includes(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const ownGroupIds = new Set(db.groups.filter((g) => g.supervisor_id === user.id).map((g) => g.id));
    const cases =
      role === 'supervisor'
        ? db.studentCases.filter((c) => c.group_id && ownGroupIds.has(c.group_id))
        : db.studentCases;
    const caseIds = new Set(cases.map((c) => c.id));
    const notes = db.caseNotes.filter((n) => caseIds.has(n.case_id));
    const reviews =
      role === 'supervisor'
        ? db.aiFollowupReviews.filter((r) => r.user_id === user.id)
        : db.aiFollowupReviews;
    const students =
      role === 'supervisor'
        ? db.students.filter((st) => st.status === 'approved' && st.group_id && ownGroupIds.has(st.group_id))
        : db.students;
    res.json({ cases, notes, reviews, students });
  });

  app.post('/api/followups', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.registerStudentCases(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const role = req.activeRole!;
    const user = req.authUser!;
    const { student_id, student_name, group_id, category, details, outcome } = req.body as {
      student_id?: string | null;
      student_name?: string;
      group_id?: string | null;
      category?: 'dropout' | 'returning' | 'needs_help';
      details?: string;
      outcome?: 'case_open' | 'case_in_progress' | 'case_resolved';
    };
    const resolvedStudent = student_id ? db.students.find((st) => st.id === student_id) : undefined;
    if (student_id && !resolvedStudent) {
      res.status(404).json({ error: 'Student not found' });
      return;
    }
    const ownGroupIds = new Set(db.groups.filter((g) => g.supervisor_id === user.id).map((g) => g.id));
    if (role === 'supervisor') {
      if (!resolvedStudent || resolvedStudent.status !== 'approved' || !resolvedStudent.group_id || !ownGroupIds.has(resolvedStudent.group_id)) {
        res.status(403).json({ error: 'Student is outside your assigned groups' });
        return;
      }
      if (group_id && group_id !== resolvedStudent.group_id) {
        res.status(400).json({ error: 'Group must match the selected student' });
        return;
      }
    }
    const finalGroupId = resolvedStudent?.group_id ?? group_id ?? null;
    if (finalGroupId && !db.groups.some((g) => g.id === finalGroupId)) {
      res.status(400).json({ error: 'Invalid group' });
      return;
    }
    const finalName = resolvedStudent?.full_name || (role === 'admin' ? student_name?.trim() : '');
    if (!finalName || !details?.trim() || details.trim().length > 3000) {
      res.status(400).json({ error: 'Student name and details (1–3000 characters) required' });
      return;
    }
    if (category && !['dropout', 'returning', 'needs_help'].includes(category)) {
      res.status(400).json({ error: 'Invalid category' });
      return;
    }
    if (outcome && !['case_open', 'case_in_progress', 'case_resolved'].includes(outcome)) {
      res.status(400).json({ error: 'Invalid outcome' });
      return;
    }
    const now = new Date().toISOString();
    const item = {
      id: makeId('case'),
      student_id: resolvedStudent?.id ?? null,
      student_name: finalName,
      group_id: finalGroupId,
      category: category ?? 'needs_help',
      details: details.trim(),
      outcome: outcome ?? 'case_open',
      priority: null,
      next_action: null,
      created_by: user.id,
      created_at: now,
      updated_at: now,
    };
    db.studentCases.unshift(item);
    saveDb();
    res.json({ item });
  });

  app.patch('/api/followups/:id', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.registerStudentCases(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const role = req.activeRole!;
    const user = req.authUser!;
    const item = db.studentCases.find((c) => c.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    const ownGroupIds = new Set(db.groups.filter((g) => g.supervisor_id === user.id).map((g) => g.id));
    if (role === 'supervisor' && (!item.group_id || !ownGroupIds.has(item.group_id))) {
      res.status(403).json({ error: 'Case is outside your assigned groups' });
      return;
    }
    const { category, details, outcome, group_id } = req.body as Partial<typeof item>;
    if (category !== undefined && !['dropout', 'returning', 'needs_help'].includes(category)) {
      res.status(400).json({ error: 'Invalid category' });
      return;
    }
    if (outcome !== undefined && !['case_open', 'case_in_progress', 'case_resolved'].includes(outcome)) {
      res.status(400).json({ error: 'Invalid outcome' });
      return;
    }
    if (details !== undefined && (typeof details !== 'string' || !details.trim() || details.trim().length > 3000)) {
      res.status(400).json({ error: 'Details must be 1–3000 characters' });
      return;
    }
    if (group_id !== undefined) {
      const nextGroupId = group_id || null;
      if (nextGroupId && !db.groups.some((g) => g.id === nextGroupId)) {
        res.status(400).json({ error: 'Invalid group' });
        return;
      }
      if (role === 'supervisor' && (!nextGroupId || !ownGroupIds.has(nextGroupId))) {
        res.status(403).json({ error: 'Cannot move a case outside your assigned groups' });
        return;
      }
      if (item.student_id) {
        const linkedStudent = db.students.find((st) => st.id === item.student_id);
        if (linkedStudent && linkedStudent.group_id !== nextGroupId) {
          res.status(400).json({ error: 'Group must match the linked student' });
          return;
        }
      }
      item.group_id = nextGroupId;
    }
    if (category !== undefined) item.category = category;
    if (details !== undefined) item.details = details.trim();
    if (outcome !== undefined) item.outcome = outcome;
    item.updated_at = new Date().toISOString();
    saveDb();
    res.json({ item });
  });

  app.delete('/api/followups/:id', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.deleteStudentCases(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const exists = db.studentCases.some((c) => c.id === req.params.id);
    if (!exists) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    db.studentCases = db.studentCases.filter((c) => c.id !== req.params.id);
    db.caseNotes = db.caseNotes.filter((n) => n.case_id !== req.params.id);
    saveDb();
    res.json({ ok: true });
  });

  app.post('/api/followups/:id/notes', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.registerStudentCases(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const role = req.activeRole!;
    const user = req.authUser!;
    const item = db.studentCases.find((c) => c.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    const ownGroupIds = new Set(db.groups.filter((g) => g.supervisor_id === user.id).map((g) => g.id));
    if (role === 'supervisor' && (!item.group_id || !ownGroupIds.has(item.group_id))) {
      res.status(403).json({ error: 'Case is outside your assigned groups' });
      return;
    }
    const { contact_method, note } = req.body as {
      contact_method?: 'call' | 'visit' | 'message' | 'meeting' | 'other';
      note?: string;
    };
    if (!note?.trim() || note.trim().length > 3000) {
      res.status(400).json({ error: 'Note text (1–3000 characters) required' });
      return;
    }
    if (contact_method && !['call', 'visit', 'message', 'meeting', 'other'].includes(contact_method)) {
      res.status(400).json({ error: 'Invalid contact method' });
      return;
    }
    const created = {
      id: makeId('cn'),
      case_id: item.id,
      author_id: user.id,
      contact_method: contact_method ?? 'call',
      note: note.trim(),
      created_at: new Date().toISOString(),
    };
    db.caseNotes.unshift(created);
    item.updated_at = new Date().toISOString();
    saveDb();
    res.json({ note: created });
  });

  app.post('/api/followups/ai-priority', requireAuth, async (req: AuthedRequest, res) => {
    if (!perms.runFollowupPriority(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const user = req.authUser!;
    const { lang } = req.body as { lang?: 'am' | 'en' };
    const ownGroupIds = new Set(db.groups.filter((g) => g.supervisor_id === user.id).map((g) => g.id));
    const openCases = db.studentCases.filter(
      (c) => c.outcome !== 'case_resolved' && c.group_id && ownGroupIds.has(c.group_id)
    );
    if (openCases.length === 0) {
      res.status(400).json({ error: 'NO_OPEN_CASES' });
      return;
    }
    try {
      const enriched = openCases.map((c) => ({
        ...c,
        notes: db.caseNotes.filter((n) => n.case_id === c.id),
      }));
      const openCaseById = new Map(openCases.map((item) => [item.id, item]));
      const aiResult = await prioritizeFollowupCases(enriched, lang === 'en' ? 'en' : 'am');
      const reviewItems = aiResult.items.flatMap((it) => {
        const target = openCaseById.get(it.case_id);
        if (!target) return [];
        if (target) {
          target.priority = it.priority;
          target.next_action = it.next_action;
          target.updated_at = new Date().toISOString();
        }
        return {
          case_id: it.case_id,
          student_name: target?.student_name ?? 'Student',
          priority: it.priority,
          next_action: it.next_action,
        };
      });
      const review = {
        id: makeId('afr'),
        user_id: user.id,
        cases_count: openCases.length,
        summary: aiResult.summary,
        items: reviewItems,
        created_at: new Date().toISOString(),
      };
      db.aiFollowupReviews.unshift(review);
      saveDb();
      res.json({ review });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = (err as Error & { status?: number }).status ?? 500;
      res.status(status).json({ error: msg });
    }
  });

  // AI Student Check
  app.get('/api/ai-checks', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const list = db.aiStudentChecks.filter((c) => c.user_id === req.authUser!.id);
    res.json({ checks: list });
  });

  app.post('/api/ai-checks', requireAuth, async (req: AuthedRequest, res) => {
    if (req.activeRole !== 'supervisor') {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const { input, lang } = req.body as { input?: string; lang?: 'am' | 'en' };
    if (!input || input.trim().length < 10) {
      res.status(400).json({ error: 'Input too short' });
      return;
    }
    try {
      const result = await analyzeStudentNotes(input.trim(), lang === 'en' ? 'en' : 'am');
      const db = loadDb();
      const record = {
        id: makeId('aic'),
        user_id: req.authUser!.id,
        input: input.trim(),
        result,
        created_at: new Date().toISOString(),
      };
      db.aiStudentChecks.unshift(record);
      saveDb();
      res.json({ check: record });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = (err as Error & { status?: number }).status ?? 500;
      res.status(status).json({ error: msg });
    }
  });

  // 1. PLANS & REPORTS (SUBMISSIONS)
  app.get('/api/submissions', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const role = req.activeRole!;
    const user = req.authUser!;
    const mine = db.submissions.filter((s) => s.author_id === user.id && s.author_role === role);
    const toReview = perms.reviewSubmissions(role)
      ? db.submissions.filter((s) => s.submitted_to_role === role && s.status !== 'draft')
      : [];
    res.json({ mine, toReview });
  });

  app.get('/api/submissions/activity-summary', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const user = req.authUser!;
    const from = (req.query.from as string) || '0000-01-01';
    const to = (req.query.to as string) || '9999-12-31';
    const logs = db.activityLogs.filter(
      (a) => a.user_id === user.id && a.date >= from && a.date <= to
    );
    const lines = logs.map((l) => {
      const qty = l.quantity !== null ? ` (${l.quantity})` : '';
      return `• ${l.date} — ${l.activity_name}${qty}: ${l.description}`;
    });
    res.json({ summary: lines.join('\n'), count: logs.length });
  });

  app.post('/api/submissions', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const target = submissionTarget(role);
    if (!target) {
      res.status(403).json({ error: 'Your role does not submit plans or reports' });
      return;
    }
    const db = loadDb();
    const user = req.authUser!;
    const { type, title, period, date_from, date_to, content, action } = req.body as Partial<Submission> & {
      action?: 'draft' | 'submit';
    };
    if (!title?.trim() || !content?.trim() || !date_from || !date_to) {
      res.status(400).json({ error: 'Title, period dates, and content are required' });
      return;
    }
    const now = new Date().toISOString();
    const status = action === 'submit' ? 'submitted' : 'draft';
    const sub: Submission = {
      id: makeId('sub'),
      author_id: user.id,
      author_role: role,
      submitted_to_role: target,
      type: type === 'plan' ? 'plan' : 'report',
      title: title.trim(),
      period: period ?? 'week',
      date_from,
      date_to,
      content: content.trim(),
      status,
      version: 1,
      versions: [
        {
          version: 1,
          title: title.trim(),
          period: period ?? 'week',
          date_from,
          date_to,
          content: content.trim(),
          saved_at: now,
        },
      ],
      history:
        status === 'submitted'
          ? [{ id: makeId('sh'), actor_id: user.id, action: 'submitted', version: 1, created_at: now }]
          : [],
      created_at: now,
      updated_at: now,
    };
    db.submissions.unshift(sub);
    if (status === 'submitted') {
      pushNotification(db, {
        target_role: target,
        title_en: `New ${sub.type} submitted by ${user.full_name}`,
        title_am: `በ${user.full_name} አዲስ ${sub.type === 'plan' ? 'እቅድ' : 'ሪፖርት'} ቀርቧል`,
        link: `/submissions/${sub.id}`,
      });
    }
    saveDb();
    res.json({ submission: sub });
  });

  app.patch('/api/submissions/:id', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const user = req.authUser!;
    const sub = db.submissions.find((s) => s.id === req.params.id);
    if (!sub || sub.author_id !== user.id) {
      res.status(404).json({ error: 'Submission not found' });
      return;
    }
    if (sub.status !== 'draft' && sub.status !== 'returned') {
      res.status(400).json({ error: 'Only drafts or returned submissions can be edited' });
      return;
    }
    const { type, title, period, date_from, date_to, content, action } = req.body as Partial<Submission> & {
      action?: 'draft' | 'submit';
    };
    const now = new Date().toISOString();
    if (type) sub.type = type;
    if (title !== undefined) sub.title = title.trim();
    if (period) sub.period = period;
    if (date_from) sub.date_from = date_from;
    if (date_to) sub.date_to = date_to;
    if (content !== undefined) sub.content = content.trim();

    if (action === 'submit') {
      if (sub.status === 'returned' || sub.history.some((h) => h.action === 'submitted')) {
        sub.version += 1;
      }
      sub.status = 'submitted';
      sub.versions.unshift({
        version: sub.version,
        title: sub.title,
        period: sub.period,
        date_from: sub.date_from,
        date_to: sub.date_to,
        content: sub.content,
        saved_at: now,
      });
      sub.history.push({
        id: makeId('sh'),
        actor_id: user.id,
        action: 'submitted',
        version: sub.version,
        created_at: now,
      });
      pushNotification(db, {
        target_role: sub.submitted_to_role,
        title_en: `${user.full_name} submitted ${sub.title} (v${sub.version})`,
        title_am: `${user.full_name} "${sub.title}" (ማሻሻያ ${sub.version}) አቅርቧል`,
        link: `/submissions/${sub.id}`,
      });
    } else {
      sub.versions[0] = {
        version: sub.version,
        title: sub.title,
        period: sub.period,
        date_from: sub.date_from,
        date_to: sub.date_to,
        content: sub.content,
        saved_at: now,
      };
    }
    sub.updated_at = now;
    saveDb();
    res.json({ submission: sub });
  });

  app.post('/api/submissions/:id/review', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    if (!perms.reviewSubmissions(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const sub = db.submissions.find((s) => s.id === req.params.id);
    if (!sub || sub.submitted_to_role !== role) {
      res.status(404).json({ error: 'Submission not found for review' });
      return;
    }
    const { decision, comment } = req.body as { decision?: 'accepted' | 'returned'; comment?: string };
    if (decision !== 'accepted' && decision !== 'returned') {
      res.status(400).json({ error: 'Invalid decision' });
      return;
    }
    const now = new Date().toISOString();
    sub.status = decision;
    sub.reviewer_comment = comment?.trim() || undefined;
    sub.reviewed_by = user.id;
    sub.reviewed_at = now;
    sub.updated_at = now;
    sub.history.push({
      id: makeId('sh'),
      actor_id: user.id,
      action: decision,
      version: sub.version,
      comment: comment?.trim() || undefined,
      created_at: now,
    });
    pushNotification(db, {
      user_id: sub.author_id,
      title_en: `"${sub.title}" was ${decision}`,
      title_am: `"${sub.title}" ${decision === 'accepted' ? 'ተቀባይነት አግኝቷል' : 'ተመልሷል'}`,
      link: `/submissions/${sub.id}`,
    });
    saveDb();
    res.json({ submission: sub });
  });

  // 2. ACTIVITY LOG
  app.get('/api/activity', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const role = req.activeRole!;
    const user = req.authUser!;
    if (perms.viewStaffActivity(role)) {
      res.json({ logs: db.activityLogs });
      return;
    }
    if (perms.logActivity(role)) {
      res.json({ logs: db.activityLogs.filter((l) => l.user_id === user.id) });
      return;
    }
    res.status(403).json({ error: 'Forbidden' });
  });

  app.post('/api/activity', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.logActivity(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const { date, activity_name, quantity, description } = req.body as {
      date?: string;
      activity_name?: string;
      quantity?: number | null;
      description?: string;
    };
    if (!date || !activity_name?.trim()) {
      res.status(400).json({ error: 'Date and activity name are required' });
      return;
    }
    const item = {
      id: makeId('act'),
      user_id: req.authUser!.id,
      date,
      activity_name: activity_name.trim(),
      quantity: quantity !== undefined && quantity !== null && !Number.isNaN(Number(quantity)) ? Number(quantity) : null,
      description: (description ?? '').trim(),
      created_at: new Date().toISOString(),
    };
    db.activityLogs.unshift(item);
    saveDb();
    res.json({ log: item });
  });

  app.patch('/api/activity/:id', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.logActivity(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const item = db.activityLogs.find((l) => l.id === req.params.id && l.user_id === req.authUser!.id);
    if (!item) {
      res.status(404).json({ error: 'Entry not found' });
      return;
    }
    const { date, activity_name, quantity, description } = req.body as Partial<typeof item>;
    if (date) item.date = date;
    if (activity_name !== undefined) item.activity_name = activity_name.trim();
    if (quantity !== undefined) item.quantity = quantity === null ? null : Number(quantity);
    if (description !== undefined) item.description = description.trim();
    saveDb();
    res.json({ log: item });
  });

  app.delete('/api/activity/:id', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.logActivity(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    db.activityLogs = db.activityLogs.filter(
      (l) => !(l.id === req.params.id && l.user_id === req.authUser!.id)
    );
    saveDb();
    res.json({ ok: true });
  });

  // 3. PAYROLL
  app.get('/api/payroll', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const role = req.activeRole!;
    const user = req.authUser!;
    const canViewAll = perms.viewAllSalaries(role);
    const canViewOwn = perms.viewOwnSalary(role);

    if (!canViewAll && !canViewOwn) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const staffUsers = db.accounts
      .filter((a) => a.roles.some((r) => PAYROLL_STAFF_ROLES.includes(r)))
      .map((a) => sanitizeAccount(a, { maskExclusiveEmail: true }));

    if (canViewAll) {
      void syncFinanceSnapshotToSql({
        salaries: db.salaries,
        adjustments: db.payrollAdjustments,
        runs: db.payrollRuns,
        settings: db.payrollSettings,
        students: db.students,
        examPayments: db.studyExamPayments,
        courses: db.courses,
        transactions: db.financeTransactions,
      }).catch((err) => console.error('[cloudsql:finance:payroll-sync]', err));

      res.json({
        // Keep the complete staff list for historical salary review, but expose
        // a separate active-only list for new salary and adjustment targets.
        staffUsers,
        activeStaffUsers: staffUsers.filter((account) => account.is_active),
        salaries: db.salaries,
        adjustments: db.payrollAdjustments,
        settings: db.payrollSettings,
        runs: db.payrollRuns,
      });
      return;
    }

    const ownStaffAccount = sanitizeAccount(user, { maskExclusiveEmail: true });
    res.json({
      staffUsers: [ownStaffAccount],
      activeStaffUsers: ownStaffAccount.is_active ? [ownStaffAccount] : [],
      salaries: db.salaries.filter((s) => s.user_id === user.id),
      adjustments: db.payrollAdjustments.filter((a) => a.user_id === user.id),
      // Staff viewing their own payslip must not receive center-wide payroll rates.
      settings: { referral_default: 0, referral_by_role: {}, supervisor_penalty: 0 },
      runs: db.payrollRuns.map((run) => ({
        ...run,
        lines: run.lines.filter((l) => l.user_id === user.id),
      })),
    });
  });

  app.get('/api/finance/transactions', requireAuth, async (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    if (!['finance', 'admin', 'owner'].includes(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    try {
      // Idempotently backfill the existing JSON ledger before reading the SQL ledger.
      await syncFinanceSnapshotToSql({
        salaries: db.salaries,
        adjustments: db.payrollAdjustments,
        runs: db.payrollRuns,
        settings: db.payrollSettings,
        students: db.students,
        examPayments: db.studyExamPayments,
        courses: db.courses,
        transactions: db.financeTransactions,
      });
      const from = typeof req.query.from === 'string' ? req.query.from : '';
      const to = typeof req.query.to === 'string' ? req.query.to : '';
      const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)
        && !Number.isNaN(Date.parse(value + 'T00:00:00Z'))
        && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
      if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to)) {
        res.status(400).json({ error: 'የሪፖርቱ የመጀመሪያና የመጨረሻ ቀን ትክክለኛ መሆን እና በቅደም ተከተል መሆን አለባቸው።' });
        return;
      }
      const type = req.query.type === 'income' || req.query.type === 'expense' ? req.query.type : '';
      const businessDateOf = (timestamp: string) => {
        const date = new Date(timestamp);
        if (Number.isNaN(date.getTime())) return '';
        const parts = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Africa/Addis_Ababa',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).formatToParts(date);
        const part = (name: string) => parts.find((entry) => entry.type === name)?.value ?? '';
        return `${part('year')}-${part('month')}-${part('day')}`;
      };
      const rows = (await readSqlFinanceTransactions())
        .filter((item) => {
          const businessDate = businessDateOf(item.occurred_at);
          return Boolean(businessDate)
            && (!from || businessDate >= from)
            && (!to || businessDate <= to)
            && (!type || item.type === type);
        });
      res.json({ transactions: rows });
    } catch (error) {
      console.error('[cloudsql:finance:transactions-read]', error);
      res.status(503).json({ error: 'Finance database is temporarily unavailable. No ledger data was changed.' });
    }
  });

  // Read-only reconciliation uses one JSON snapshot for every source and ledger collection.
  // It deliberately does not sync, write, repair, or mutate finance records.
  app.get('/api/finance/reconciliation', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    if (!['finance', 'admin', 'owner'].includes(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    try {
      const snapshot = loadDb();
      const report = buildFinanceReconciliation({
        tuitionPayments: snapshot.studentTuitionPayments,
        examPayments: snapshot.studyExamPayments,
        payrollRuns: snapshot.payrollRuns,
        transactions: snapshot.financeTransactions,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ report, consistency: 'single_json_snapshot', read_only: true });
    } catch (error) {
      console.error('[finance:reconciliation-report]', error);
      res.status(503).json({ error: 'የማመሳከሪያ ሪፖርቱን ከአንድ የመረጃ ቅጂ ማዘጋጀት አልተቻለም። መረጃው አልተቀየረም።' });
    }
  });

  // Database-side report: all three SQL collections are read in one repeatable-read,
  // read-only PostgreSQL snapshot. Tuition payment rows are not normalized in SQL yet.
  app.get('/api/finance/reconciliation/database', requireAuth, async (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    if (!['finance', 'admin', 'owner'].includes(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    try {
      const snapshot = await readSqlFinanceReconciliationSnapshot();
      const report = buildFinanceReconciliation({
        tuitionPayments: [],
        examPayments: snapshot.examPayments,
        payrollRuns: snapshot.payrollRuns,
        transactions: snapshot.transactions,
        generatedAt: snapshot.snapshotAt,
        snapshotScope: 'postgresql_snapshot',
        sourceAvailability: { tuition: false, exam: true, payroll: true, ledger: true },
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        report,
        consistency: 'single_postgresql_snapshot',
        read_only: true,
        limitations: ['Tuition payment source records are not stored in a normalized PostgreSQL table yet.'],
      });
    } catch (error) {
      console.error('[finance:reconciliation-database-report]', error);
      res.status(503).json({ error: 'የዳታቤዙን ሪፖርት ማንበብ አልተቻለም። ምንም መዝገብ አልተቀየረም።' });
    }
  });

  app.post('/api/finance/transactions', requireAuth, async (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    if (!['finance', 'admin', 'owner'].includes(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const body = req.body as Record<string, unknown>;
    const type = body.type;
    const category = typeof body.category === 'string' ? body.category.trim() : '';
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    const paymentMethod = body.payment_method;
    const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
    const idempotencyKey = typeof body.idempotency_key === 'string' ? body.idempotency_key.trim().toLowerCase() : '';
    const amount = Number(body.amount_etb);
    const occurredAt = typeof body.occurred_at === 'string' ? body.occurred_at : '';
    if ((type !== 'income' && type !== 'expense') || !category || category.length > 80
      || !description || description.length > 500 || !Number.isFinite(amount) || amount <= 0 || amount > 100000000
      || !['cash', 'telebirr', 'bank', 'other'].includes(String(paymentMethod))
      || reference.length > 120
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(idempotencyKey)
      || !/^\d{4}-\d{2}-\d{2}$/.test(occurredAt)
      || Number.isNaN(Date.parse(occurredAt + 'T00:00:00Z'))
      || new Date(occurredAt + 'T00:00:00Z').toISOString().slice(0, 10) !== occurredAt) {
      res.status(400).json({ error: 'Enter a valid type, category, amount, payment method, description and date' });
      return;
    }
    const transactionId = `fin_${idempotencyKey}`;
    const existingRequest = db.financeTransactions.find((item) => item.id === transactionId);
    if (existingRequest) {
      const sameRequest = existingRequest.type === type
        && existingRequest.category === category
        && existingRequest.amount_etb === Math.round(amount * 100) / 100
        && existingRequest.description === description
        && existingRequest.payment_method === paymentMethod
        && (existingRequest.reference ?? '') === reference
        && existingRequest.occurred_at.slice(0, 10) === occurredAt;
      if (!sameRequest) {
        res.status(409).json({ error: 'This transaction request key was already used with different details' });
        return;
      }
      try {
        await upsertSqlFinanceTransaction(existingRequest);
      } catch (error) {
        console.error('[cloudsql:finance:transaction-retry]', error);
        res.status(503).json({ error: 'Transaction is saved locally, but database synchronization is still unavailable. Please retry this same submission later.' });
        return;
      }
      res.status(200).json({ transaction: existingRequest, duplicate: true });
      return;
    }
    if (reference && (
      db.financeTransactions.some((item) => item.reference?.trim().toLowerCase() === reference.toLowerCase())
      || db.studentTuitionPayments.some((item) => item.reference?.trim().toLowerCase() === reference.toLowerCase())
      || db.studentTuitionProofs.some((item) => item.reference?.trim().toLowerCase() === reference.toLowerCase())
    )) {
      res.status(409).json({ error: 'This transaction reference already exists' });
      return;
    }
    const transaction: FinanceTransaction = {
      id: transactionId,
      type,
      category,
      amount_etb: Math.round(amount * 100) / 100,
      description,
      payment_method: paymentMethod as FinanceTransaction['payment_method'],
      reference: reference || null,
      occurred_at: new Date(occurredAt + 'T12:00:00.000Z').toISOString(),
      created_by: req.authUser!.id,
      created_at: new Date().toISOString(),
    };
    db.financeTransactions.unshift(transaction);
    try {
      saveDb();
    } catch (error) {
      console.error('[finance:transaction-local-save]', error);
      res.status(503).json({ error: 'The transaction could not be confirmed as saved. Keep this form unchanged and retry the same submission after storage is available.' });
      return;
    }
    try {
      await upsertSqlFinanceTransaction(transaction);
    } catch (error) {
      console.error('[cloudsql:finance:transaction-write]', error);
      res.status(503).json({ error: 'Transaction was saved locally, but database synchronization failed. Please retry this same submission without changing its details.' });
      return;
    }
    res.status(201).json({ transaction });
  });

  // A student can only view the tuition ledger linked to their own authenticated account.
  app.get('/api/student/tuition', requireAuth, (req: AuthedRequest, res) => {
    if (req.activeRole !== 'student') {
      res.status(403).json({ error: 'Student access only' });
      return;
    }
    const db = loadDb();
    const studentId = req.authUser!.student_id;
    if (!studentId) {
      res.status(404).json({ error: 'No student record is linked to this account' });
      return;
    }
    const student = db.students.find((item) => item.id === studentId);
    if (!student) {
      res.status(404).json({ error: 'Student record not found' });
      return;
    }
    const payments = db.studentTuitionPayments
      .filter((item) => item.student_id === student.id)
      .sort((a, b) => b.covered_month.localeCompare(a.covered_month) || b.paid_at.localeCompare(a.paid_at));
    const ethiopiaDate = getTrustedEthiopiaTimeInfo().date;
    const [currentYear, currentMonthNumber] = ethiopiaDate.slice(0, 7).split('-').map(Number);
    const currentMonth = `${currentYear}-${String(currentMonthNumber).padStart(2, '0')}`;
    const startValue = student.start_date || student.created_at;
    const startMonthMatch = typeof startValue === 'string'
      ? /^(\d{4}-(?:0[1-9]|1[0-2]))(?:-|$)/.exec(startValue)
      : null;
    const startMonth = startMonthMatch?.[1] ?? currentMonth;
    const paidMonths = new Set(payments.map((item) => item.covered_month));
    const unpaidMonths: string[] = [];
    if (student.enrollment_type !== 'trial' && student.status === 'approved' && startMonth <= currentMonth) {
      const [startYear, startMonthNumber] = startMonth.split('-').map(Number);
      let year = startYear;
      let month = startMonthNumber;
      while ((year < currentYear || (year === currentYear && month <= currentMonthNumber)) && unpaidMonths.length < 240) {
        const key = `${year}-${String(month).padStart(2, '0')}`;
        if (!paidMonths.has(key)) unpaidMonths.push(key);
        month += 1;
        if (month > 12) { month = 1; year += 1; }
      }
    }
    res.json({
      student: { id: student.id, full_name: student.full_name, status: student.status, enrollment_type: student.enrollment_type ?? 'regular' },
      payments,
      payment_proofs: db.studentTuitionProofs.filter((item) => item.student_id === student.id).map(({ image_data_url, ...item }) => item),
      paid_months: Array.from(paidMonths).sort(),
      unpaid_months: unpaidMonths,
      current_month: currentMonth,
    });
  });

  app.get('/api/finance/tuition-payments', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    if (!['finance', 'admin', 'owner'].includes(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const from = typeof req.query.from === 'string' ? req.query.from : '';
    const to = typeof req.query.to === 'string' ? req.query.to : '';
    const studentId = typeof req.query.student_id === 'string' ? req.query.student_id : '';
    const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)
      && !Number.isNaN(Date.parse(value + 'T00:00:00Z'))
      && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
    if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to)) {
      res.status(400).json({ error: 'የትምህርት ክፍያ የቀን ማጣሪያ ትክክል አይደለም።' });
      return;
    }
    const businessDateOf = (timestamp: string) => {
      const date = new Date(timestamp);
      if (Number.isNaN(date.getTime())) return '';
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Africa/Addis_Ababa',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(date);
      const part = (name: string) => parts.find((entry) => entry.type === name)?.value ?? '';
      return `${part('year')}-${part('month')}-${part('day')}`;
    };
    const payments = db.studentTuitionPayments
      .filter((item) => {
        const businessDate = businessDateOf(item.paid_at);
        return Boolean(businessDate)
          && (!from || businessDate >= from)
          && (!to || businessDate <= to)
          && (!studentId || item.student_id === studentId);
      })
      .sort((a, b) => b.paid_at.localeCompare(a.paid_at));

    // Show unpaid months from each student's recorded start month through the current month.
    // Only actual tuition-payment ledger entries count as paid.
    const ethiopiaDate = getTrustedEthiopiaTimeInfo().date;
    const [currentYear, currentMonthNumber] = ethiopiaDate.slice(0, 7).split('-').map(Number);
    const currentMonth = `${currentYear}-${String(currentMonthNumber).padStart(2, '0')}`;
    const monthRange = (start: string, end: string): string[] => {
      const result: string[] = [];
      const [startYear, startMonth] = start.split('-').map(Number);
      const [endYear, endMonth] = end.split('-').map(Number);
      let year = startYear;
      let month = startMonth;
      while ((year < endYear || (year === endYear && month <= endMonth)) && result.length < 240) {
        result.push(`${year}-${String(month).padStart(2, '0')}`);
        month += 1;
        if (month > 12) { month = 1; year += 1; }
      }
      return result;
    };
    const arrears = db.students
      .filter((student) => student.status === 'approved' && student.enrollment_type !== 'trial'
        && (!studentId || student.id === studentId))
      .map((student) => {
        const startValue = student.start_date || student.created_at;
        const startMonthMatch = typeof startValue === 'string'
          ? /^(\d{4}-(?:0[1-9]|1[0-2]))(?:-|$)/.exec(startValue)
          : null;
        const startMonth = startMonthMatch?.[1] ?? currentMonth;
        const paidMonths = new Set(db.studentTuitionPayments
          .filter((item) => item.student_id === student.id)
          .map((item) => item.covered_month));
        const unpaidMonths = startMonth <= currentMonth
          ? monthRange(startMonth, currentMonth).filter((month) => !paidMonths.has(month))
          : [];
        return {
          student_id: student.id,
          student_name: student.full_name,
          student_phone: student.phone,
          unpaid_months: unpaidMonths,
          unpaid_month_count: unpaidMonths.length,
        };
      })
      .filter((item) => item.unpaid_month_count > 0)
      .sort((a, b) => b.unpaid_month_count - a.unpaid_month_count
        || a.student_name.localeCompare(b.student_name));
    res.json({ payments, arrears, current_month: currentMonth });
  });

  app.post('/api/finance/tuition-payments', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    if (!['finance', 'admin', 'owner'].includes(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const body = req.body as Record<string, unknown>;
    const studentId = typeof body.student_id === 'string' ? body.student_id.trim() : '';
    const student = db.students.find((item) => item.id === studentId);
    const amount = Number(body.amount_etb);
    const coveredMonth = typeof body.covered_month === 'string' ? body.covered_month : '';
    const paymentMethod = body.payment_method;
    const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
    const paidAt = typeof body.paid_at === 'string' ? body.paid_at : '';
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(paidAt)
      && !Number.isNaN(Date.parse(paidAt + 'T00:00:00Z'))
      && new Date(paidAt + 'T00:00:00Z').toISOString().slice(0, 10) === paidAt
      && paidAt <= getTrustedEthiopiaTimeInfo().date;
    if (!student || student.status !== 'approved' || student.enrollment_type === 'trial'
      || !Number.isFinite(amount) || amount <= 0 || amount > 100000000
      || !/^\d{4}-(0[1-9]|1[0-2])$/.test(coveredMonth)
      || !['cash', 'telebirr', 'bank', 'other'].includes(String(paymentMethod))
      || reference.length > 120 || !validDate) {
      res.status(400).json({ error: 'Select an approved regular student and enter a valid amount, month, payment method and date' });
      return;
    }
    if (db.studentTuitionPayments.some((item) => item.student_id === student.id && item.covered_month === coveredMonth)
      || db.studentTuitionProofs.some((item) => item.student_id === student.id && item.covered_month === coveredMonth && item.status === 'pending')) {
      res.status(409).json({ error: 'A tuition payment or pending proof already exists for this student and month' });
      return;
    }
    if (reference && (db.studentTuitionPayments.some((item) => item.reference?.trim().toLowerCase() === reference.toLowerCase())
      || db.studentTuitionProofs.some((item) => item.reference?.trim().toLowerCase() === reference.toLowerCase())
      || db.financeTransactions.some((item) => item.reference?.trim().toLowerCase() === reference.toLowerCase()))) {
      res.status(409).json({ error: 'This payment reference already exists' });
      return;
    }
    const paymentId = makeId('tuition');
    const paidDate = new Date(paidAt + 'T12:00:00.000Z');
    const year = paidDate.getUTCFullYear();
    const prefix = `ALF-TUI-${year}-`;
    const lastSequence = db.studentTuitionPayments.reduce((max, item) => {
      if (!item.receipt_no?.startsWith(prefix)) return max;
      const sequence = Number(item.receipt_no.slice(prefix.length));
      return Number.isSafeInteger(sequence) && sequence > max ? sequence : max;
    }, 0);
    const payment: StudentTuitionPayment = {
      id: paymentId,
      student_id: student.id,
      student_name: student.full_name,
      student_phone: student.phone,
      amount_etb: Math.round(amount * 100) / 100,
      covered_month: coveredMonth,
      payment_method: paymentMethod as StudentTuitionPayment['payment_method'],
      reference: reference || null,
      receipt_no: `${prefix}${String(lastSequence + 1).padStart(6, '0')}`,
      paid_at: paidDate.toISOString(),
      received_by: req.authUser!.id,
      created_at: new Date().toISOString(),
    };
    db.studentTuitionPayments.unshift(payment);
    db.financeTransactions.unshift({
      id: makeId('fin'),
      type: 'income',
      category: 'Student tuition',
      amount_etb: payment.amount_etb,
      description: `Tuition payment — ${student.full_name} — ${coveredMonth}`,
      payment_method: payment.payment_method,
      reference: `TUITION:${payment.id}`,
      occurred_at: payment.paid_at,
      created_by: req.authUser!.id,
      created_at: payment.created_at,
    });
    try {
      saveDb();
    } catch (error) {
      console.error('[finance:tuition-payment-save]', error);
      res.status(503).json({ error: 'The tuition payment could not be confirmed as saved. Do not submit it again until the Finance ledger is checked.' });
      return;
    }
    res.status(201).json({ payment });
  });

  // Students submit private payment proof images; only finance/admin/owner can review them.
  app.post('/api/student/tuition-proofs', requireAuth, (req: AuthedRequest, res) => {
    if (req.activeRole !== 'student') {
      res.status(403).json({ error: 'Student access only' });
      return;
    }
    const db = loadDb();
    const studentId = req.authUser!.student_id;
    const student = studentId ? db.students.find((item) => item.id === studentId) : null;
    if (!student || student.status !== 'approved' || student.enrollment_type === 'trial') {
      res.status(403).json({ error: 'An approved regular student account is required' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const amount = Number(body.amount_etb);
    const coveredMonth = typeof body.covered_month === 'string' ? body.covered_month : '';
    const method = body.payment_method;
    const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
    const paidAt = typeof body.paid_at === 'string' ? body.paid_at : '';
    const image = typeof body.image_data_url === 'string' ? body.image_data_url : '';
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(paidAt)
      && !Number.isNaN(Date.parse(paidAt + 'T00:00:00Z'))
      && new Date(paidAt + 'T00:00:00Z').toISOString().slice(0, 10) === paidAt
      && paidAt <= getTrustedEthiopiaTimeInfo().date;
    // Reuse the bounded decoder so oversized base64 is rejected before Buffer allocation.
    const decodedImage = decodeTuitionProofImageDataUrl(image);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000
      || !/^\d{4}-(0[1-9]|1[0-2])$/.test(coveredMonth)
      || !['telebirr', 'bank'].includes(String(method))
      || reference.length > 120 || !validDate
      || !decodedImage) {
      res.status(400).json({ error: 'Enter valid payment details and upload a JPG, PNG or WebP image up to 2 MB' });
      return;
    }
    if (db.studentTuitionPayments.some((item) => item.student_id === student.id && item.covered_month === coveredMonth)
      || db.studentTuitionProofs.some((item) => item.student_id === student.id && item.covered_month === coveredMonth && item.status === 'pending')) {
      res.status(409).json({ error: 'A tuition payment or pending proof already exists for this student and month' });
      return;
    }
    if (reference && (db.studentTuitionProofs.some((item) => item.reference?.trim().toLowerCase() === reference.toLowerCase())
      || db.studentTuitionPayments.some((item) => item.reference?.trim().toLowerCase() === reference.toLowerCase())
      || db.financeTransactions.some((item) => item.reference?.trim().toLowerCase() === reference.toLowerCase()))) {
      res.status(409).json({ error: 'This payment reference already exists' });
      return;
    }
    const proof: StudentTuitionProof = {
      id: makeId('tuition-proof'),
      student_id: student.id,
      student_name: student.full_name,
      student_phone: student.phone,
      amount_etb: Math.round(amount * 100) / 100,
      covered_month: coveredMonth,
      payment_method: method as StudentTuitionProof['payment_method'],
      reference: reference || null,
      paid_at: new Date(paidAt + 'T12:00:00.000Z').toISOString(),
      image_data_url: image,
      status: 'pending',
      review_note: null,
      reviewed_by: null,
      reviewed_at: null,
      payment_id: null,
      created_at: new Date().toISOString(),
    };
    db.studentTuitionProofs.unshift(proof);
    try {
      saveDb();
    } catch (error) {
      console.error('[finance:tuition-proof-submit-save]', error);
      res.status(503).json({ error: 'The payment proof could not be confirmed as saved. Please check the submission status before uploading it again.' });
      return;
    }
    res.status(201).json({ proof: { ...proof, image_data_url: undefined } });
  });

  app.get('/api/finance/tuition-proofs/:id/image', requireAuth, (req: AuthedRequest, res) => {
    handleTuitionProofImageRequest(
      { proofId: req.params.id, role: req.activeRole },
      (proofId) => loadDb().studentTuitionProofs.find((item) => item.id === proofId),
      res
    );
  });

  app.get('/api/finance/tuition-proofs', requireAuth, (req: AuthedRequest, res) => {
    if (!['finance', 'admin', 'owner'].includes(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    // The Finance review queue only needs pending proofs. Avoid sending archived
    // approved/rejected receipt images on every page load.
    const proofs = db.studentTuitionProofs
      .filter((item) => item.status === 'pending')
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((item) => {
        const { image_data_url: _imageDataUrl, ...safeProof } = item;
        return safeProof;
      });
    res.json({ proofs });
  });

  app.post('/api/finance/tuition-proofs/:id/review', requireAuth, (req: AuthedRequest, res) => {
    if (!['finance', 'admin', 'owner'].includes(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const proof = db.studentTuitionProofs.find((item) => item.id === req.params.id);
    const body = req.body as Record<string, unknown>;
    const decision = body.decision;
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (!proof) {
      res.status(404).json({ error: 'Payment proof not found' });
      return;
    }
    if (proof.status !== 'pending') {
      res.status(409).json({ error: 'This payment proof has already been reviewed' });
      return;
    }
    if (decision === 'approve' && db.studentTuitionPayments.some(
      (item) => item.student_id === proof.student_id && item.covered_month === proof.covered_month
    )) {
      res.status(409).json({ error: 'This student already has a recorded tuition payment for that month' });
      return;
    }
    // A reference may become duplicated after submission while this proof waits
    // for review (for example, if Finance records the same transfer manually).
    const proofReference = proof.reference?.trim().toLowerCase();
    if (decision === 'approve' && proofReference && (
      db.studentTuitionPayments.some((item) => item.reference?.trim().toLowerCase() === proofReference)
      || db.studentTuitionProofs.some((item) => item.id !== proof.id && item.reference?.trim().toLowerCase() === proofReference)
      || db.financeTransactions.some((item) => item.reference?.trim().toLowerCase() === proofReference)
    )) {
      res.status(409).json({ error: 'This payment reference is already recorded elsewhere; verify it before approving this proof' });
      return;
    }
    if (!['approve', 'reject'].includes(String(decision)) || note.length > 400) {
      res.status(400).json({ error: 'Choose approve or reject and keep the note under 400 characters' });
      return;
    }
    const now = new Date().toISOString();
    proof.status = decision === 'approve' ? 'approved' : 'rejected';
    proof.review_note = note || null;
    proof.reviewed_by = req.authUser!.id;
    proof.reviewed_at = now;
    if (decision === 'approve') {
      const paidYear = new Date(proof.paid_at).getUTCFullYear();
      const prefix = `ALF-TUI-${paidYear}-`;
      const lastSequence = db.studentTuitionPayments.reduce((max, item) => {
        if (!item.receipt_no?.startsWith(prefix)) return max;
        const sequence = Number(item.receipt_no.slice(prefix.length));
        return Number.isSafeInteger(sequence) && sequence > max ? sequence : max;
      }, 0);
      const paymentId = makeId('tuition');
      const payment: StudentTuitionPayment = {
        id: paymentId,
        student_id: proof.student_id,
        student_name: proof.student_name,
        student_phone: proof.student_phone,
        amount_etb: proof.amount_etb,
        covered_month: proof.covered_month,
        payment_method: proof.payment_method,
        reference: proof.reference,
        receipt_no: `${prefix}${String(lastSequence + 1).padStart(6, '0')}`,
        paid_at: proof.paid_at,
        received_by: req.authUser!.id,
        created_at: now,
      };
      db.studentTuitionPayments.unshift(payment);
      db.financeTransactions.unshift({
        id: makeId('fin'),
        type: 'income',
        category: 'Student tuition',
        amount_etb: payment.amount_etb,
        description: `Tuition payment — ${payment.student_name} — ${payment.covered_month}`,
        payment_method: payment.payment_method,
        reference: `TUITION:${payment.id}`,
        occurred_at: payment.paid_at,
        created_by: req.authUser!.id,
        created_at: now,
      });
      proof.payment_id = paymentId;
    }
    try {
      saveDb();
    } catch (error) {
      console.error('[finance:tuition-proof-review-save]', error);
      res.status(503).json({ error: 'The review could not be confirmed as saved. Refresh the Finance proof queue before reviewing again.' });
      return;
    }
    res.json({ proof: { ...proof, image_data_url: undefined }, payment: proof.payment_id ? db.studentTuitionPayments.find((item) => item.id === proof.payment_id) : null });
  });

  app.get('/api/finance/overview', requireAuth, async (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    if (!perms.viewAllSalaries(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    let sqlSnapshotReady = false;
    try {
      await syncFinanceSnapshotToSql({
        salaries: db.salaries,
        adjustments: db.payrollAdjustments,
        runs: db.payrollRuns,
        settings: db.payrollSettings,
        students: db.students,
        examPayments: db.studyExamPayments,
        courses: db.courses,
        transactions: db.financeTransactions,
      });
      sqlSnapshotReady = true;
    } catch (err) {
      // A partially synchronized SQL snapshot must never be mixed into one report.
      console.error('[cloudsql:finance:overview-sync]', err);
    }

    let sqlLedger: Awaited<ReturnType<typeof readSqlFinanceLedger>> | null = null;
    if (sqlSnapshotReady) {
      try {
        sqlLedger = await readSqlFinanceLedger();
      } catch (err) {
        console.error('[cloudsql:finance:overview-read]', err);
      }
    }

    // Use one complete source for all SQL-backed totals, or fall back together to JSON.
    const currentMonth = getTrustedEthiopiaTimeInfo().date.slice(0, 7);
    const salariesList = sqlLedger?.salaries ?? db.salaries;
    const runsList = sqlLedger?.runs ?? db.payrollRuns;
    const examPaymentsList = sqlLedger?.examPayments ?? db.studyExamPayments;

    const effectiveMonthlySalaryOf = (userId: string) => {
      const cutoff = `${currentMonth}-31`;
      const matches = salariesList
        .filter((s) => s.user_id === userId && s.effective_from <= cutoff)
        .sort((a, b) => (a.effective_from < b.effective_from ? 1 : -1));
      return matches[0]?.monthly_salary ?? 0;
    };

    const activePayrollStaff = db.accounts.filter(
      (a) => a.is_active && a.roles.some((r) => PAYROLL_STAFF_ROLES.includes(r))
    );
    const monthlyBasePayrollEtb = activePayrollStaff.reduce(
      (sum, a) => sum + effectiveMonthlySalaryOf(a.id),
      0
    );

    const currentRun = runsList.find((r) => r.month === currentMonth) ?? null;
    const currentMonthRunStatus = currentRun?.status ?? 'not_prepared';
    const currentMonthNetPayrollEtb = currentRun
      ? currentRun.lines.reduce((sum, l) => sum + l.net, 0)
      : monthlyBasePayrollEtb;

    const lastPaidRun = runsList
      .filter((r) => r.status === 'paid')
      .sort((a, b) => (a.month < b.month ? 1 : -1))[0];
    const lastPaidRunTotalEtb = lastPaidRun
      ? lastPaidRun.lines.reduce((sum, l) => sum + l.net, 0)
      : 0;

    const courseById = new Map(db.courses.map((c) => [c.id, c]));
    const students = db.students.map((st) => {
      const resolvedFee = resolveStudentTuitionEtb(st, db.courses);
      const course = st.course_id ? courseById.get(st.course_id) : undefined;
      return {
        id: st.id,
        full_name: st.full_name,
        phone: st.phone,
        course_id: st.course_id ?? null,
        course_title: course?.title ?? null,
        enrollment_type: st.enrollment_type ?? 'regular',
        paid_months: st.paid_months ?? (st.enrollment_type === 'trial' ? 0 : 1),
        fee_amount_etb: st.fee_amount_etb ?? resolvedFee,
        resolved_fee_etb: resolvedFee,
        status: st.status,
        start_date: st.start_date ?? null,
        created_at: st.created_at,
      };
    });

    // Financial totals must come from payment records, not expected fees on student profiles.
    const tuitionApprovedEtb = db.studentTuitionPayments
      .reduce((sum, payment) => sum + payment.amount_etb, 0);
    const tuitionPendingEtb = db.studentTuitionProofs
      .filter((proof) => proof.status === 'pending')
      .reduce((sum, proof) => sum + proof.amount_etb, 0);

    const examPaymentsApproved = examPaymentsList.filter((p) => p.status === 'approved');
    const examPaymentsPending = examPaymentsList.filter((p) => p.status === 'pending');
    const examPaymentsApprovedEtb = examPaymentsApproved.reduce((sum, p) => sum + p.amount, 0);

    res.json({
      currentMonth,
      monthlyBasePayrollEtb,
      activePayrollStaffCount: activePayrollStaff.length,
      currentMonthRunStatus,
      currentMonthNetPayrollEtb,
      lastPaidRunMonth: lastPaidRun?.month ?? null,
      lastPaidRunTotalEtb,
      tuitionApprovedEtb,
      tuitionPendingEtb,
      examPaymentsApprovedEtb,
      examPaymentsPendingCount: examPaymentsPending.length,
      examPaymentsApprovedCount: examPaymentsApproved.length,
      pendingStudentsCount: students.filter((s) => s.status === 'pending').length,
      activeStudentsCount: students.filter((s) => s.status === 'approved').length,
      trialStudentsCount: students.filter(
        (s) => s.status === 'approved' && s.enrollment_type === 'trial'
      ).length,
      students,
    });
  });

  app.post('/api/payroll/salaries', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.setSalariesBonusesPenalties(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const { user_id, monthly_salary, effective_from } = req.body as {
      user_id?: string;
      monthly_salary?: number;
      effective_from?: string;
    };
    const salaryTarget = user_id ? db.accounts.find((account) => account.id === user_id) : undefined;
    const effectiveDate = effective_from && /^\d{4}-\d{2}-\d{2}$/.test(effective_from)
      ? new Date(effective_from)
      : null;
    if (
      !salaryTarget ||
      !isActivePayrollTarget(salaryTarget, PAYROLL_STAFF_ROLES) ||
      monthly_salary === undefined ||
      monthly_salary === null ||
      !Number.isFinite(Number(monthly_salary)) ||
      Number(monthly_salary) < 0 ||
      !effectiveDate ||
      Number.isNaN(effectiveDate.getTime()) ||
      effectiveDate.toISOString().slice(0, 10) !== effective_from
    ) {
      res.status(400).json({ error: 'A valid staff member, non-negative salary, and real effective date are required' });
      return;
    }
    const rec = {
      id: makeId('sal'),
      user_id: salaryTarget.id,
      monthly_salary: Number(monthly_salary),
      effective_from,
      set_by: req.authUser!.id,
      created_at: new Date().toISOString(),
    };
    db.salaries.unshift(rec);
    try {
      saveDb();
    } catch (error) {
      console.error('[finance:salary-save]', error);
      res.status(503).json({ error: 'የደመወዝ መረጃው መቀመጡ አልተረጋገጠም። እባክዎ ከመድገምዎ በፊት ዝርዝሩን ያረጋግጡ።' });
      return;
    }
    void upsertSqlSalary(rec).catch((err) => console.error('[cloudsql:finance:salary]', err));
    res.json({ salary: rec });
  });

  app.post('/api/payroll/adjustments', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.setSalariesBonusesPenalties(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const { user_id, month, type, amount, reason } = req.body as {
      user_id?: string;
      month?: string;
      type?: 'bonus' | 'deduction';
      amount?: number;
      reason?: string;
    };
    const adjustmentTarget = user_id ? db.accounts.find((account) => account.id === user_id) : undefined;
    if (
      !adjustmentTarget ||
      !isActivePayrollTarget(adjustmentTarget, PAYROLL_STAFF_ROLES) ||
      !month ||
      !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
      (type !== 'bonus' && type !== 'deduction') ||
      amount === undefined ||
      !Number.isFinite(Number(amount)) ||
      Number(amount) <= 0 ||
      !reason?.trim() ||
      reason.trim().length > 300
    ) {
      res.status(400).json({ error: 'A valid staff member, month, adjustment type, positive amount, and reason (max 300 characters) are required' });
      return;
    }
    const adj: PayrollAdjustment = {
      id: makeId('adj'),
      user_id: adjustmentTarget.id,
      month,
      type,
      source: 'manual',
      amount: Number(amount),
      reason: reason.trim(),
      waived: false,
      created_by: req.authUser!.id,
      created_at: new Date().toISOString(),
    };
    db.payrollAdjustments.unshift(adj);
    try {
      saveDb();
    } catch (error) {
      console.error('[finance:adjustment-save]', error);
      res.status(503).json({ error: 'የጭማሪ/ቅናሽ መረጃው መቀመጡ አልተረጋገጠም። እባክዎ ከመድገምዎ በፊት ዝርዝሩን ያረጋግጡ።' });
      return;
    }
    void upsertSqlAdjustment(adj).catch((err) =>
      console.error('[cloudsql:finance:adjustment]', err)
    );
    res.json({ adjustment: adj });
  });

  app.post('/api/payroll/adjustments/:id/waive', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.waivePenalty(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const adj = db.payrollAdjustments.find((a) => a.id === req.params.id);
    if (!adj) {
      res.status(404).json({ error: 'Adjustment not found' });
      return;
    }
    const { waive_reason } = req.body as { waive_reason?: string };
    if (!waive_reason?.trim()) {
      res.status(400).json({ error: 'Reason for waiving is required' });
      return;
    }
    adj.waived = true;
    adj.waive_reason = waive_reason.trim();
    adj.waived_by = req.authUser!.id;
    adj.waived_at = new Date().toISOString();
    try {
      saveDb();
    } catch (error) {
      console.error('[finance:adjustment-waive-save]', error);
      res.status(503).json({ error: 'የቅናሽ ማጽደቂያው መቀመጡ አልተረጋገጠም። እባክዎ ከመድገምዎ በፊት ሁኔታውን ያረጋግጡ።' });
      return;
    }
    void upsertSqlAdjustment(adj).catch((err) =>
      console.error('[cloudsql:finance:adjustment-waive]', err)
    );
    res.json({ adjustment: adj });
  });

  app.put('/api/payroll/settings', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.setSalariesBonusesPenalties(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const { referral_default, referral_by_role, supervisor_penalty } = req.body as {
      referral_default?: number;
      referral_by_role?: Partial<Record<Role, number>>;
      supervisor_penalty?: number;
    };
    const nextReferralDefault = Number(referral_default ?? db.payrollSettings.referral_default);
    const nextSupervisorPenalty = Number(supervisor_penalty ?? db.payrollSettings.supervisor_penalty);
    const referralEntries = referral_by_role && typeof referral_by_role === 'object' && !Array.isArray(referral_by_role)
      ? Object.entries(referral_by_role)
      : [];
    if (
      !Number.isFinite(nextReferralDefault) || nextReferralDefault < 0 ||
      !Number.isFinite(nextSupervisorPenalty) || nextSupervisorPenalty < 0 ||
      (referral_by_role !== undefined && (typeof referral_by_role !== 'object' || referral_by_role === null || Array.isArray(referral_by_role))) ||
      referralEntries.some(([role, value]) => !isValidRole(role) || !Number.isFinite(Number(value)) || Number(value) < 0)
    ) {
      res.status(400).json({ error: 'Payroll settings must contain valid roles and non-negative finite amounts' });
      return;
    }
    db.payrollSettings = {
      referral_default: nextReferralDefault,
      referral_by_role: referral_by_role ?? db.payrollSettings.referral_by_role,
      supervisor_penalty: nextSupervisorPenalty,
    };
    try {
      saveDb();
    } catch (error) {
      console.error('[finance:settings-save]', error);
      res.status(503).json({ error: 'የፋይናንስ ቅንብሮቹ መቀመጣቸው አልተረጋገጠም። እባክዎ ከመድገምዎ በፊት ሁኔታውን ያረጋግጡ።' });
      return;
    }
    void upsertSqlPayrollSettings(db.payrollSettings).catch((err) =>
      console.error('[cloudsql:finance:settings]', err)
    );
    res.json({ settings: db.payrollSettings });
  });

  app.post('/api/payroll/runs/prepare', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.preparePayroll(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const { month } = req.body as { month?: string };
    if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      res.status(400).json({ error: 'Valid YYYY-MM month required' });
      return;
    }
    const existing = db.payrollRuns.find((r) => r.month === month);
    if (existing && existing.status !== 'prepared') {
      res.status(400).json({ error: 'Cannot recalculate an already approved or paid payroll run' });
      return;
    }
    const staffAccounts = db.accounts.filter(
      (a) =>
        a.is_active &&
        a.roles.some((r) => PAYROLL_STAFF_ROLES.includes(r))
    );
    const lines: PayrollRunLine[] = staffAccounts.map((acc) => {
      const base = getEffectiveSalary(db, acc.id, month);
      const monthAdjs = db.payrollAdjustments.filter(
        (adj) => adj.user_id === acc.id && adj.month === month && !adj.waived
      );
      const bonuses = monthAdjs
        .filter((a) => a.type === 'bonus')
        .reduce((sum, a) => sum + a.amount, 0);
      const deductions = monthAdjs
        .filter((a) => a.type === 'deduction')
        .reduce((sum, a) => sum + a.amount, 0);
      return {
        user_id: acc.id,
        base,
        bonuses,
        deductions,
        net: Math.max(0, base + bonuses - deductions),
        paid: false,
      };
    });
    const now = new Date().toISOString();
    if (existing) {
      existing.lines = lines;
      existing.prepared_by = req.authUser!.id;
      existing.prepared_at = now;
      try {
        saveDb();
      } catch (error) {
        console.error('[finance:payroll-reprepare-save]', error);
        res.status(503).json({ error: 'የደመወዝ መረጃው መቀመጡ አልተረጋገጠም። እባክዎ ከመድገምዎ በፊት የደመወዝ ዝርዝሩን ያረጋግጡ።' });
        return;
      }
      void upsertSqlPayrollRun(existing).catch((err) =>
        console.error('[cloudsql:finance:run-reprepare]', err)
      );
      res.json({ run: existing });
      return;
    }
    const run = {
      id: makeId('pr'),
      month,
      status: 'prepared' as const,
      prepared_by: req.authUser!.id,
      prepared_at: now,
      lines,
    };
    db.payrollRuns.unshift(run);
    pushNotification(db, {
      target_role: 'owner',
      title_en: `Payroll prepared for ${month} — awaiting approval`,
      title_am: `የ${month} ደመወዝ ተዘጋጅቷል — ማጽደቅ ይጠብቃል`,
      link: '/payroll',
    });
    try {
      saveDb();
    } catch (error) {
      console.error('[finance:payroll-prepare-save]', error);
      res.status(503).json({ error: 'የደመወዝ መረጃው መቀመጡ አልተረጋገጠም። እባክዎ የደመወዝ ሁኔታውን ያረጋግጡ።' });
      return;
    }
    void upsertSqlPayrollRun(run).catch((err) =>
      console.error('[cloudsql:finance:run-prepare]', err)
    );
    res.json({ run });
  });

  app.post('/api/payroll/runs/:id/approve', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.approvePayroll(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const run = db.payrollRuns.find((r) => r.id === req.params.id);
    if (!run || run.status !== 'prepared') {
      res.status(400).json({ error: 'Payroll run must be in prepared status' });
      return;
    }
    run.status = 'approved';
    run.approved_by = req.authUser!.id;
    run.approved_at = new Date().toISOString();
    pushNotification(db, {
      target_role: 'finance',
      title_en: `Payroll for ${run.month} approved — ready to mark paid`,
      title_am: `የ${run.month} ደመወዝ ጸድቋል — ክፍያ ለመፈጸም ዝግጁ ነው`,
      link: '/payroll',
    });
    try {
      saveDb();
    } catch (error) {
      console.error('[finance:payroll-approve-save]', error);
      res.status(503).json({ error: 'የደመወዝ ማጽደቂያው መቀመጡ አልተረጋገጠም። እባክዎ ዝርዝሩን ያድሱና ሁኔታውን ያረጋግጡ።' });
      return;
    }
    void upsertSqlPayrollRun(run).catch((err) =>
      console.error('[cloudsql:finance:run-approve]', err)
    );
    res.json({ run });
  });

  app.post('/api/payroll/runs/:id/pay', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.markPayrollPaid(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const run = db.payrollRuns.find((r) => r.id === req.params.id);
    if (!run || run.status !== 'approved') {
      res.status(400).json({ error: 'Payroll run must be approved before marking paid' });
      return;
    }
    const now = new Date().toISOString();
    run.status = 'paid';
    run.paid_by = req.authUser!.id;
    run.paid_at = now;
    if (!db.financeTransactions.some((item) => item.reference === `PAYROLL:${run.id}`)) {
      const payrollTotal = Math.round(run.lines.reduce((sum, line) => sum + line.net, 0) * 100) / 100;
      if (payrollTotal > 0) {
        db.financeTransactions.unshift({
          id: makeId('fin'),
          type: 'expense',
          category: 'Payroll',
          amount_etb: payrollTotal,
          description: `Payroll payment — ${run.month}`,
          payment_method: 'other',
          reference: `PAYROLL:${run.id}`,
          occurred_at: now,
          created_by: req.authUser!.id,
          created_at: now,
        });
      }
    }
    for (const line of run.lines) {
      line.paid = true;
      line.paid_at = now;
      pushNotification(db, {
        user_id: line.user_id,
        title_en: `Your ${run.month} salary (${line.net.toLocaleString()} ETB) has been paid`,
        title_am: `የ${run.month} ደመወዝዎ (${line.net.toLocaleString()} ብር) ተከፍሏል`,
        link: '/payroll',
      });
    }
    try {
      saveDb();
    } catch (error) {
      console.error('[finance:payroll-pay-save]', error);
      res.status(503).json({ error: 'የደመወዝ ክፍያው መቀመጡ አልተረጋገጠም። እባክዎ ከመድገምዎ በፊት የደመወዝ ሁኔታውን ያረጋግጡ።' });
      return;
    }
    void upsertSqlPayrollRun(run).catch((err) =>
      console.error('[cloudsql:finance:run-pay]', err)
    );
    res.json({ run });
  });

  // 4. COURSES
  app.get('/api/courses', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.manageCourses(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    res.json({ courses: db.courses, students: db.students });
  });

  app.post('/api/courses', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.manageCourses(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const { title, level, description, monthly_fee_etb } = req.body as Partial<Course>;
    if (!title?.trim()) {
      res.status(400).json({ error: 'Course title required' });
      return;
    }
    const fee = sanitizeFeeAmountEtb(monthly_fee_etb);
    const course: Course = {
      id: makeId('c'),
      title: title.trim(),
      level: (level ?? '').trim() || 'Foundation',
      description: (description ?? '').trim(),
      monthly_fee_etb: fee !== null ? fee : 1500,
      is_active: true,
      created_at: new Date().toISOString(),
    };
    db.courses.push(course);
    saveDb();
    res.json({ course });
  });

  app.patch('/api/courses/:id', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.manageCourses(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const course = db.courses.find((c) => c.id === req.params.id);
    if (!course) {
      res.status(404).json({ error: 'Course not found' });
      return;
    }
    const { title, level, description, is_active, monthly_fee_etb } = req.body as Partial<Course>;
    if (title !== undefined) course.title = title.trim();
    if (level !== undefined) course.level = level.trim();
    if (description !== undefined) course.description = description.trim();
    if (monthly_fee_etb !== undefined) {
      const fee = sanitizeFeeAmountEtb(monthly_fee_etb);
      if (fee !== null) course.monthly_fee_etb = fee;
    }
    if (is_active !== undefined) course.is_active = Boolean(is_active);
    saveDb();
    res.json({ course });
  });

  app.delete('/api/courses/:id', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.manageCourses(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    if (db.students.some((s) => s.course_id === req.params.id)) {
      res.status(400).json({ error: 'COURSE_IN_USE' });
      return;
    }
    db.courses = db.courses.filter((c) => c.id !== req.params.id);
    saveDb();
    res.json({ ok: true });
  });

  // 5. EXAMS & 6. MY EXAMS
  app.get('/api/exams', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    if (!perms.manageExams(role) && !perms.viewOwnStudentsResults(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    if (role === 'ustaz') {
      const myGroupIds = new Set(db.groups.filter((g) => g.ustaz_id === user.id).map((g) => g.id));
      const myStudents = db.students.filter(
        (s) => s.ustaz_id === user.id || (s.group_id && myGroupIds.has(s.group_id))
      );
      const myStudentIds = new Set(myStudents.map((s) => s.id));
      const myCourseIds = new Set(myStudents.map((s) => s.course_id).filter(Boolean));
      const exams = db.exams.filter(
        (ex) =>
          ex.assigned_group_ids.some((gid) => myGroupIds.has(gid)) ||
          ex.assigned_course_ids.some((cid) => myCourseIds.has(cid))
      );
      const examIds = new Set(exams.map((ex) => ex.id));
      const results = db.examResults.filter(
        (r) => examIds.has(r.exam_id) && myStudentIds.has(r.student_id)
      );
      const visibleGroups = db.groups.filter((group) => myGroupIds.has(group.id));
      const visibleCourseIds = new Set([
        ...myCourseIds,
        ...exams.map((exam) => exam.course_id),
      ]);
      const visibleCourses = db.courses.filter((course) => visibleCourseIds.has(course.id));
      res.json({ exams, results, students: myStudents, groups: visibleGroups, courses: visibleCourses });
      return;
    }

    res.json({
      exams: db.exams,
      results: db.examResults,
      students: db.students,
      groups: db.groups,
      courses: db.courses,
    });
  });

  app.post('/api/exams', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.manageExams(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const {
      title,
      course_id,
      total_points,
      pass_mark,
      instructions,
      form_link,
      assigned_group_ids,
      assigned_course_ids,
    } = req.body as Partial<Exam>;
    if (!title?.trim() || !course_id) {
      res.status(400).json({ error: 'Exam title and course required' });
      return;
    }
    const exam: Exam = {
      id: makeId('ex'),
      title: title.trim(),
      course_id,
      total_points: Number(total_points ?? 100),
      pass_mark: Number(pass_mark ?? 50),
      instructions: (instructions ?? '').trim(),
      form_link: (form_link ?? '').trim(),
      assigned_group_ids: assigned_group_ids ?? [],
      assigned_course_ids: assigned_course_ids ?? [],
      created_by: req.authUser!.id,
      created_at: new Date().toISOString(),
    };
    db.exams.unshift(exam);

    // Notify assigned student accounts
    const recipientStudents = db.students.filter(
      (s) =>
        s.status === 'approved' &&
        ((s.group_id && exam.assigned_group_ids.includes(s.group_id)) ||
          (s.course_id && exam.assigned_course_ids.includes(s.course_id)))
    );
    for (const st of recipientStudents) {
      if (st.user_id) {
        pushNotification(db, {
          user_id: st.user_id,
          title_en: `New exam assigned: ${exam.title}`,
          title_am: `አዲስ ፈተና ተመድቧል፦ ${exam.title}`,
          link: '/my-exams',
        });
      }
    }

    saveDb();
    res.json({ exam });
  });

  app.patch('/api/exams/:id', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.manageExams(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const exam = db.exams.find((e) => e.id === req.params.id);
    if (!exam) {
      res.status(404).json({ error: 'Exam not found' });
      return;
    }
    const {
      title,
      course_id,
      total_points,
      pass_mark,
      instructions,
      form_link,
      assigned_group_ids,
      assigned_course_ids,
    } = req.body as Partial<Exam>;
    if (title !== undefined) exam.title = title.trim();
    if (course_id !== undefined) exam.course_id = course_id;
    if (total_points !== undefined) exam.total_points = Number(total_points);
    if (pass_mark !== undefined) exam.pass_mark = Number(pass_mark);
    if (instructions !== undefined) exam.instructions = instructions.trim();
    if (form_link !== undefined) exam.form_link = form_link.trim();
    if (assigned_group_ids !== undefined) exam.assigned_group_ids = assigned_group_ids;
    if (assigned_course_ids !== undefined) exam.assigned_course_ids = assigned_course_ids;
    saveDb();
    res.json({ exam });
  });

  app.delete('/api/exams/:id', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.manageExams(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    db.exams = db.exams.filter((e) => e.id !== req.params.id);
    db.examResults = db.examResults.filter((r) => r.exam_id !== req.params.id);
    saveDb();
    res.json({ ok: true });
  });

  app.post('/api/exams/:id/results', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.manageExams(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const exam = db.exams.find((e) => e.id === req.params.id);
    if (!exam) {
      res.status(404).json({ error: 'Exam not found' });
      return;
    }
    const { entries } = req.body as { entries?: Array<{ student_id: string; score: number }> };
    if (!Array.isArray(entries) || entries.length > 500) {
      res.status(400).json({ error: 'Entries array required (maximum 500)' });
      return;
    }
    const validatedEntries: Array<{ student_id: string; score: number }> = [];
    const seenStudentIds = new Set<string>();
    for (const entry of entries) {
      const score = Number(entry?.score);
      const studentId = String(entry?.student_id ?? '');
      const st = db.students.find((student) => student.id === studentId);
      const assigned =
        Boolean(st) &&
        st!.status === 'approved' &&
        ((Boolean(st!.group_id) && exam.assigned_group_ids.includes(st!.group_id!)) ||
          (Boolean(st!.course_id) && exam.assigned_course_ids.includes(st!.course_id!)));
      if (!studentId || seenStudentIds.has(studentId) || !assigned ||
          !Number.isFinite(score) || score < 0 || score > exam.total_points) {
        res.status(400).json({ error: 'INVALID_EXAM_RESULT_ENTRY', student_id: studentId || null });
        return;
      }
      seenStudentIds.add(studentId);
      validatedEntries.push({ student_id: studentId, score });
    }
    const now = new Date().toISOString();
    for (const entry of validatedEntries) {
      const existing = db.examResults.find(
        (r) => r.exam_id === exam.id && r.student_id === entry.student_id
      );
      if (existing) {
        existing.score = Number(entry.score);
        existing.recorded_by = req.authUser!.id;
        existing.updated_at = now;
      } else {
        db.examResults.push({
          id: makeId('er'),
          exam_id: exam.id,
          student_id: entry.student_id,
          score: Number(entry.score),
          recorded_by: req.authUser!.id,
          updated_at: now,
        });
      }
      const st = db.students.find((s) => s.id === entry.student_id);
      if (st?.user_id) {
        pushNotification(db, {
          user_id: st.user_id,
          title_en: `${exam.title} result posted: ${entry.score}/${exam.total_points}`,
          title_am: `የ${exam.title} ውጤት ተለጥፏል፦ ${entry.score}/${exam.total_points}`,
          link: '/my-exams',
        });
      }
    }
    saveDb();
    res.json({ results: db.examResults.filter((r) => r.exam_id === exam.id && validatedEntries.some((entry) => entry.student_id === r.student_id)) });
  });

  app.post('/api/exams/:id/import-results', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.manageExams(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const exam = db.exams.find((e) => e.id === req.params.id);
    if (!exam) {
      res.status(404).json({ error: 'Exam not found' });
      return;
    }
    const { text } = req.body as { text?: string };
    const lines = (text ?? '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    let imported = 0;
    const unmatched: string[] = [];
    const now = new Date().toISOString();

    for (const line of lines) {
      const parts = line.split(/[,\t;]/).map((p) => p.trim());
      if (parts.length < 2) {
        unmatched.push(line);
        continue;
      }
      const key = parts[0].toLowerCase();
      const score = Number(parts[1]);
      if (!Number.isFinite(score) || score < 0 || score > exam.total_points) {
        unmatched.push(line);
        continue;
      }
      const normalizedDigits = key.replace(/\D/g, '');
      const matches = db.students.filter(
        (s) =>
          s.status === 'approved' &&
          ((Boolean(s.group_id) && exam.assigned_group_ids.includes(s.group_id!)) ||
            (Boolean(s.course_id) && exam.assigned_course_ids.includes(s.course_id!))) &&
          (s.full_name.toLowerCase() === key ||
            (normalizedDigits.length >= 8 && s.phone.replace(/\D/g, '').endsWith(normalizedDigits.slice(-9))))
      );
      if (matches.length !== 1) {
        unmatched.push(line);
        continue;
      }
      const st = matches[0];
      const existing = db.examResults.find((r) => r.exam_id === exam.id && r.student_id === st.id);
      if (existing) {
        existing.score = score;
        existing.recorded_by = req.authUser!.id;
        existing.updated_at = now;
      } else {
        db.examResults.push({
          id: makeId('er'),
          exam_id: exam.id,
          student_id: st.id,
          score,
          recorded_by: req.authUser!.id,
          updated_at: now,
        });
      }
      imported += 1;
    }
    saveDb();
    res.json({ imported, unmatched, results: db.examResults.filter((r) => r.exam_id === exam.id && db.students.some((st) => st.id === r.student_id && st.status === 'approved' && ((Boolean(st.group_id) && exam.assigned_group_ids.includes(st.group_id!)) || (Boolean(st.course_id) && exam.assigned_course_ids.includes(st.course_id!))))) });
  });

  app.get('/api/my-exams', requireAuth, (req: AuthedRequest, res) => {
    if (req.activeRole !== 'student') {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const user = req.authUser!;
    const student = db.students.find((s) => s.id === user.student_id || s.user_id === user.id);
    if (!student) {
      res.json({ student: null, exams: [], results: [], courses: [] });
      return;
    }
    const exams = db.exams.filter(
      (ex) =>
        (student.group_id && ex.assigned_group_ids.includes(student.group_id)) ||
        (student.course_id && ex.assigned_course_ids.includes(student.course_id))
    );
    const examIds = new Set(exams.map((e) => e.id));
    const results = db.examResults
      .filter((r) => r.student_id === student.id && examIds.has(r.exam_id))
      .map((r) => ({ exam_id: r.exam_id, score: r.score }));
    const visibleExams = exams.map((ex) => ({
      id: ex.id,
      title: ex.title,
      course_id: ex.course_id,
      total_points: ex.total_points,
      pass_mark: ex.pass_mark,
      instructions: ex.instructions,
      form_link: ex.form_link,
    }));
    const visibleCourseIds = new Set(visibleExams.map((ex) => ex.course_id));
    const visibleCourses = db.courses
      .filter((course) => visibleCourseIds.has(course.id))
      .map((course) => ({ id: course.id, title: course.title }));
    res.json({
      student: { id: student.id, full_name: student.full_name },
      exams: visibleExams,
      results,
      courses: visibleCourses,
    });
  });

  // 7. AUTOMATIC REPORTS
  app.get('/api/reports', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    const allAccess = perms.viewAllAutoReports(role);
    const allAdjustmentsAccess = perms.viewBonusPenaltyReports(role);
    const ownAccess = perms.viewOwnGroupAutoReports(role);
    if (!allAccess && !allAdjustmentsAccess && !ownAccess) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    // Organization-wide report dates use the center's configured business timezone.
    const reportTimeZone = 'Africa/Addis_Ababa';
    const formatBusinessDate = (date: Date) => {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: reportTimeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(date);
      const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
      return `${part('year')}-${part('month')}-${part('day')}`;
    };
    const isValidBusinessDate = (value: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const parsed = new Date(`${value}T00:00:00.000Z`);
      return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
    };
    const from = (req.query.from as string) || formatBusinessDate(new Date(Date.now() - 30 * 86400000));
    const to = (req.query.to as string) || formatBusinessDate(new Date());
    const fromTime = new Date(`${from}T00:00:00.000Z`).getTime();
    const toTime = new Date(`${to}T00:00:00.000Z`).getTime();
    const diffDays = (toTime - fromTime) / 86400000;
    if (!isValidBusinessDate(from) || !isValidBusinessDate(to) || !Number.isFinite(diffDays) || diffDays < 0 || diffDays > 366) {
      res.status(400).json({ error: 'MAX_RANGE' });
      return;
    }

    const db = loadDb();
    const scopedGroups = allAccess
      ? db.groups
      : db.groups.filter((g) => g.supervisor_id === user.id);
    const scopedGroupIds = new Set(scopedGroups.map((g) => g.id));
    const scopedStudents = allAccess
      ? db.students
      : db.students.filter((s) => s.group_id && scopedGroupIds.has(s.group_id));

    const inRange = (iso?: string | null) => {
      if (!iso) return false;
      // Date-only business values remain unchanged; timestamps are grouped by the
      // organization's IANA timezone rather than their UTC date prefix.
      const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
      const instant = dateOnly ? null : new Date(iso);
      if (!dateOnly && (!instant || Number.isNaN(instant.getTime()))) return false;
      const businessDate = dateOnly || formatBusinessDate(instant!);
      return businessDate >= from && businessDate <= to;
    };

    const studentsByGroup = scopedGroups.map((g) => {
      const groupStudents = scopedStudents.filter((s) => s.group_id === g.id);
      return {
        group_id: g.id,
        group_name: g.name,
        active: groupStudents.filter((s) => s.status === 'approved').length,
        new_registered: groupStudents.filter((s) => inRange(s.created_at)).length,
        left: groupStudents.filter((s) => s.status === 'left' && inRange(s.left_at)).length,
        pending: groupStudents.filter((s) => s.status === 'pending').length,
      };
    });

    const regMap = new Map<string, { user_id: string; total: number; approved: number; pending: number; left: number }>();
    for (const s of scopedStudents) {
      if (!inRange(s.created_at)) continue;
      const key = s.referrer_id || s.registered_by || 'unassigned';
      const entry = regMap.get(key) ?? { user_id: key, total: 0, approved: 0, pending: 0, left: 0 };
      entry.total += 1;
      if (s.status === 'approved') entry.approved += 1;
      if (s.status === 'pending') entry.pending += 1;
      if (s.status === 'left') entry.left += 1;
      regMap.set(key, entry);
    }

    const sourceMap = new Map<string, number>();
    for (const s of scopedStudents) {
      if (!inRange(s.created_at)) continue;
      const src = s.source || 'Other';
      sourceMap.set(src, (sourceMap.get(src) ?? 0) + 1);
    }

    const adjMap = new Map<string, { user_id: string; bonuses: number; penalties: number; waived: number }>();
    for (const adj of db.payrollAdjustments) {
      if (!inRange(adj.created_at)) continue;
      if (!allAdjustmentsAccess && adj.user_id !== user.id) continue;
      const entry = adjMap.get(adj.user_id) ?? { user_id: adj.user_id, bonuses: 0, penalties: 0, waived: 0 };
      if (adj.type === 'bonus') entry.bonuses += adj.amount;
      else if (adj.waived) entry.waived += adj.amount;
      else entry.penalties += adj.amount;
      adjMap.set(adj.user_id, entry);
    }

    const scopedAdjustments = db.payrollAdjustments.filter(
      (adj) => inRange(adj.created_at) && (allAdjustmentsAccess || adj.user_id === user.id)
    );

    res.json({
      from,
      to,
      totals: {
        active: scopedStudents.filter((s) => s.status === 'approved').length,
        new_registered: scopedStudents.filter((s) => inRange(s.created_at)).length,
        left: scopedStudents.filter((s) => s.status === 'left' && inRange(s.left_at)).length,
        pending: scopedStudents.filter((s) => s.status === 'pending').length,
      },
      studentsByGroup,
      registrationsByStaff: Array.from(regMap.values()),
      registrationsBySource: Array.from(sourceMap.entries()).map(([source, count]) => ({ source, count })),
      bonusPenaltyTotals: Array.from(adjMap.values()),
      students: scopedStudents,
      adjustments: scopedAdjustments,
    });
  });

  // 8. SAFINAT AL-NAJA STUDY COMPANION (LMS, SRS, CONTENT REVIEW, EXAM PAYMENTS & CERTIFICATES)
  function emptyProgress(userId: string): StudentSrsProgress {
    return {
      user_id: userId,
      cards: {},
      results: [],
      streak: 0,
      lastStudyDay: null,
      read: [],
      bookPage: 1,
      audioPos: {},
      updated_at: new Date().toISOString(),
    };
  }

  function hasStudyFullAccess(db: ReturnType<typeof loadDb>, userId: string, role: Role): boolean {
    if (perms.fullStudyAccess(role)) return true;
    return db.studyExamPayments.some((p) => p.user_id === userId && p.status === 'approved');
  }

  app.get('/api/study/bootstrap', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const user = req.authUser!;
    const role = req.activeRole!;
    const progress = db.studyProgressByUser[user.id] ?? emptyProgress(user.id);
    const myPayments = db.studyExamPayments
      .filter((p) => p.user_id === user.id)
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    const myAttempts = db.studyExamAttempts
      .filter((a) => a.user_id === user.id)
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    const canReview = perms.reviewStudyContent(role);
    const canManagePay = perms.manageStudyPayments(role);
    const canViewAct = perms.viewStudyActivity(role);

    if (canManagePay) {
      const approvedWithoutReceipt = db.studyExamPayments
        .filter((payment) => payment.status === 'approved' && !payment.receipt_no)
        .sort((a, b) => (a.reviewed_at ?? a.created_at).localeCompare(b.reviewed_at ?? b.created_at));
      if (approvedWithoutReceipt.length > 0) {
        const sequenceByYear = new Map<number, number>();
        for (const payment of db.studyExamPayments) {
          const match = payment.receipt_no?.match(/^ALF-EXAM-(\d{4})-(\d{6})$/);
          if (match) {
            const year = Number(match[1]);
            const sequence = Number(match[2]);
            sequenceByYear.set(year, Math.max(sequenceByYear.get(year) ?? 0, sequence));
          }
        }
        for (const payment of approvedWithoutReceipt) {
          const date = new Date(payment.reviewed_at ?? payment.created_at);
          const year = Number.isNaN(date.getTime()) ? new Date().getFullYear() : date.getFullYear();
          const next = (sequenceByYear.get(year) ?? 0) + 1;
          sequenceByYear.set(year, next);
          payment.receipt_no = `ALF-EXAM-${year}-${String(next).padStart(6, '0')}`;
        }
        saveDb();
      }
    }

    const range = (req.query.range as string) || 'month';
    const rangeDays = range === 'day' ? 1 : range === 'week' ? 7 : range === 'month' ? 30 : range === 'year' ? 366 : 0;
    const cutoffIso = rangeDays > 0 ? new Date(Date.now() - rangeDays * 86400000).toISOString() : '';

    const eventsFiltered = canViewAct
      ? db.studyEvents
          .filter((ev) => !cutoffIso || ev.created_at >= cutoffIso)
          .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
          .slice(0, 200)
      : [];

    const learnerSummaries = canViewAct
      ? Object.values(db.studyProgressByUser).map((prog) => {
          const acc = db.accounts.find((a) => a.id === prog.user_id);
          const attempts = db.studyExamAttempts.filter((at) => at.user_id === prog.user_id);
          const cardList = Object.values(prog.cards);
          const mastered = cardList.filter((c) => c.interval >= 21).length;
          const correctCount = prog.results.filter((r) => r.correct).length;
          return {
            user_id: prog.user_id,
            full_name: acc?.full_name || 'Student',
            streak: prog.streak,
            read_count: prog.read.length,
            cards_studied: cardList.length,
            mastered_count: mastered,
            accuracy_pct: prog.results.length > 0 ? Math.round((correctCount / prog.results.length) * 100) : 0,
            book_page: prog.bookPage,
            attempts_count: attempts.length,
            best_score_pct: attempts.length > 0 ? Math.max(...attempts.map((a) => a.score_pct)) : null,
            updated_at: prog.updated_at,
          };
        })
      : [];

    res.json({
      progress,
      questions: canReview ? db.studyQuestions : db.studyQuestions.filter((q) => db.studyContentReviews[`q:${q.id}`]?.status === 'approved'),
      contentReviews: db.studyContentReviews,
      reviewNotes: canReview ? db.studyReviewNotes : [],
      examSettings: db.studyExamSettings,
      myPayments,
      myAttempts,
      hasFullAccess: hasStudyFullAccess(db, user.id, role),
      allPayments: canManagePay
        ? [...db.studyExamPayments].sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
        : [],
      allAttempts: canManagePay || canViewAct
        ? [...db.studyExamAttempts].sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
        : [],
      recentEvents: eventsFiltered,
      learnerSummaries,
    });
  });

  let cachedSafinatPdf: Buffer | null = null;
  app.get('/api/study/pdf', async (req, res) => {
    try {
      if (!cachedSafinatPdf) {
        const upstream = await fetch(
          'https://safinat-study-copaion.lovable.app/__l5e/assets-v1/4c8d7f67-aec7-4d05-8507-a5528086c6cc/safina.pdf'
        );
        if (!upstream.ok) {
          res.status(502).json({ error: 'Unable to fetch Kitab PDF upstream' });
          return;
        }
        cachedSafinatPdf = Buffer.from(await upstream.arrayBuffer());
      }
      const asDownload = req.query.download === '1';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader(
        'Content-Disposition',
        `${asDownload ? 'attachment' : 'inline'}; filename="safinat-al-naja.pdf"`
      );
      res.send(cachedSafinatPdf);
    } catch {
      res.status(502).json({ error: 'Unable to load Kitab PDF' });
    }
  });

  const pdfjsRoot = path.resolve(process.cwd(), 'node_modules/pdfjs-dist');
  for (const dir of ['wasm', 'cmaps', 'standard_fonts', 'iccs']) {
    const dirPath = path.join(pdfjsRoot, dir);
    if (fs.existsSync(dirPath)) {
      app.use(
        `/pdfjs-assets/${dir}`,
        express.static(dirPath, {
          maxAge: '7d',
          setHeaders: (res, filePath) => {
            if (filePath.endsWith('.wasm')) {
              res.setHeader('Content-Type', 'application/wasm');
            } else if (filePath.endsWith('.js') || filePath.endsWith('.mjs')) {
              res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            }
          },
        })
      );
    }
  }

  app.put('/api/study/progress', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const user = req.authUser!;
    const current = db.studyProgressByUser[user.id] ?? emptyProgress(user.id);
    const body = req.body as Partial<StudentSrsProgress>;
    const updated: StudentSrsProgress = {
      user_id: user.id,
      cards: body.cards && typeof body.cards === 'object' ? body.cards : current.cards,
      results: Array.isArray(body.results) ? body.results.slice(-600) : current.results,
      streak: typeof body.streak === 'number' ? body.streak : current.streak,
      lastStudyDay: body.lastStudyDay !== undefined ? body.lastStudyDay : current.lastStudyDay,
      read: Array.isArray(body.read) ? body.read : current.read,
      bookPage: typeof body.bookPage === 'number' ? body.bookPage : current.bookPage,
      audioPos: body.audioPos && typeof body.audioPos === 'object' ? body.audioPos : current.audioPos,
      updated_at: new Date().toISOString(),
    };
    db.studyProgressByUser[user.id] = updated;
    saveDb();
    res.json({ progress: updated });
  });

  app.post('/api/study/events', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const user = req.authUser!;
    const { event_type, target, meta } = req.body as {
      event_type?: StudyEventType;
      target?: string;
      meta?: Record<string, unknown>;
    };
    if (!event_type || !target) {
      res.status(400).json({ error: 'event_type and target required' });
      return;
    }
    const item: LearnerStudyEvent = {
      id: makeId('sev'),
      user_id: user.id,
      full_name: user.full_name,
      event_type,
      target: String(target),
      meta: meta && typeof meta === 'object' ? meta : undefined,
      created_at: new Date().toISOString(),
    };
    db.studyEvents.unshift(item);
    if (db.studyEvents.length > 800) db.studyEvents = db.studyEvents.slice(0, 800);
    saveDb();
    res.json({ event: item });
  });

  app.post('/api/study/questions', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.reviewStudyContent(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const { chapter, type, question, options, answer, explanation } = req.body as {
      chapter?: unknown; type?: unknown; question?: unknown;
      options?: unknown; answer?: unknown; explanation?: unknown;
    };
    if (typeof chapter !== 'string' || !SAFINAT_CHAPTERS.some((item) => item.id === chapter)) {
      res.status(400).json({ error: 'A valid chapter is required' });
      return;
    }
    if (type !== 'mcq' && type !== 'flashcard') {
      res.status(400).json({ error: 'Question type must be mcq or flashcard' });
      return;
    }
    if (typeof question !== 'string' || !question.trim() || question.length > 2000 ||
        typeof answer !== 'string' || !answer.trim() || answer.length > 2000 ||
        (explanation !== undefined && (typeof explanation !== 'string' || explanation.length > 4000))) {
      res.status(400).json({ error: 'Question, answer, or explanation is invalid' });
      return;
    }
    if (options !== undefined && (!Array.isArray(options) || options.some((option) => typeof option !== 'string'))) {
      res.status(400).json({ error: 'Options must be a list of text values' });
      return;
    }
    const cleanOptions = Array.isArray(options) ? [...new Set(options.map((option) => option.trim()).filter(Boolean))] : [];
    if (type === 'mcq' && (cleanOptions.length < 2 || cleanOptions.length > 6 || !cleanOptions.includes(answer.trim()))) {
      res.status(400).json({ error: 'MCQ requires 2–6 distinct options and the correct answer must match one option' });
      return;
    }
    const db = loadDb();
    const item: (typeof SAFINAT_QUESTIONS)[number] = {
      id: makeId('sfq'),
      chapter,
      type,
      question: question.trim(),
      ...(type === 'mcq' ? { options: cleanOptions } : {}),
      answer: answer.trim(),
      ...(explanation?.trim() ? { explanation: explanation.trim() } : {}),
    };
    db.studyQuestions.push(item);
    const review: StudyContentReviewItem = {
      id: `q:${item.id}`,
      status: 'pending',
      edited_data: null,
      updated_by: req.authUser!.id,
      updated_at: new Date().toISOString(),
    };
    db.studyContentReviews[review.id] = review;
    saveDb();
    res.status(201).json({ question: item, review });
  });

  app.put('/api/study/reviews/:id', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.reviewStudyContent(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const itemId = decodeURIComponent(req.params.id);
    if (!itemId.startsWith('sec:') && !itemId.startsWith('q:')) {
      res.status(400).json({ error: 'Invalid review item id' });
      return;
    }
    const db = loadDb();
    const { status, edited_data } = req.body as {
      status?: 'approved' | 'pending';
      edited_data?: Record<string, unknown> | null;
    };
    if (status !== 'approved' && status !== 'pending') {
      res.status(400).json({ error: 'Review status must be approved or pending' });
      return;
    }
    const existing = db.studyContentReviews[itemId];
    const isQuestion = itemId.startsWith('q:');
    const question = isQuestion ? db.studyQuestions.find((item) => item.id === itemId.slice(2)) : undefined;
    if (isQuestion && !question) {
      res.status(404).json({ error: 'Question not found' });
      return;
    }
    const candidate = edited_data !== undefined ? edited_data : existing?.edited_data ?? null;
    if (candidate !== null && (typeof candidate !== 'object' || Array.isArray(candidate))) {
      res.status(400).json({ error: 'Edited content must be an object' });
      return;
    }
    if (isQuestion && question && candidate) {
      const edit = candidate as Record<string, unknown>;
      const nextText = edit.question === undefined ? question.question : edit.question;
      const nextAnswer = edit.answer === undefined ? question.answer : edit.answer;
      const nextOptions = edit.options === undefined ? question.options ?? [] : edit.options;
      const nextExplanation = edit.explanation === undefined ? question.explanation : edit.explanation;
      if (typeof nextText !== 'string' || !nextText.trim() || nextText.length > 2000 ||
          typeof nextAnswer !== 'string' || !nextAnswer.trim() || nextAnswer.length > 2000 ||
          (nextExplanation !== undefined && nextExplanation !== null &&
            (typeof nextExplanation !== 'string' || nextExplanation.length > 4000)) ||
          !Array.isArray(nextOptions) || nextOptions.some((option) => typeof option !== 'string')) {
        res.status(400).json({ error: 'Question edits contain invalid values' });
        return;
      }
      const cleanOptions = [...new Set(nextOptions.map((option) => option.trim()).filter(Boolean))];
      if (question.type === 'mcq' && (cleanOptions.length < 2 || cleanOptions.length > 6 || !cleanOptions.includes(nextAnswer.trim()))) {
        res.status(400).json({ error: 'MCQ edits need 2–6 distinct options including the correct answer' });
        return;
      }
      if (status === 'approved') {
        edit.question = nextText.trim();
        edit.answer = nextAnswer.trim();
        edit.options = cleanOptions;
        edit.explanation = typeof nextExplanation === 'string' ? nextExplanation.trim() : '';
      }
    }
    const next: StudyContentReviewItem = {
      id: itemId,
      status: status === 'approved' ? 'approved' : status === 'pending' ? 'pending' : existing?.status ?? 'pending',
      edited_data: candidate,
      updated_by: req.authUser!.id,
      updated_at: new Date().toISOString(),
    };
    db.studyContentReviews[itemId] = next;
    saveDb();
    res.json({ review: next });
  });

  app.post('/api/study/reviews/:id/notes', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.reviewStudyContent(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const itemId = decodeURIComponent(req.params.id);
    const { body } = req.body as { body?: string };
    if (!body?.trim()) {
      res.status(400).json({ error: 'Note text required' });
      return;
    }
    const db = loadDb();
    const note = {
      id: makeId('srn'),
      item_id: itemId,
      author_id: req.authUser!.id,
      author_name: req.authUser!.full_name,
      body: body.trim(),
      created_at: new Date().toISOString(),
    };
    db.studyReviewNotes.unshift(note);
    saveDb();
    res.json({ note });
  });

  app.put('/api/study/settings', requireAuth, (req: AuthedRequest, res) => {
    if (!['admin', 'owner'].includes(req.activeRole!)) {
      res.status(403).json({ error: 'Only Admin or Owner can change exam fee settings' });
      return;
    }
    const db = loadDb();
    const { price, payment_instructions } = req.body as {
      price?: number;
      payment_instructions?: string;
    };
    if (price !== undefined && !Number.isNaN(Number(price)) && Number(price) >= 0) {
      db.studyExamSettings.price = Number(price);
    }
    if (payment_instructions !== undefined && payment_instructions.trim()) {
      db.studyExamSettings.payment_instructions = payment_instructions.trim();
    }
    db.studyExamSettings.updated_by = req.authUser!.id;
    db.studyExamSettings.updated_at = new Date().toISOString();
    saveDb();
    res.json({ examSettings: db.studyExamSettings });
  });

  app.post('/api/study/payments', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const user = req.authUser!;
    const { full_name, phone, transaction_ref, amount } = req.body as {
      full_name?: string;
      phone?: string;
      transaction_ref?: string;
      amount?: number;
    };
    const cleanTransactionRef = transaction_ref?.trim() ?? '';
    const expectedAmount = Number(db.studyExamSettings.price);
    if (!full_name?.trim() || !phone?.trim() || cleanTransactionRef.length < 2 || cleanTransactionRef.length > 120) {
      res.status(400).json({ error: 'Full name, phone, and a valid transaction reference are required' });
      return;
    }
    if (!Number.isFinite(expectedAmount) || expectedAmount < 0) {
      res.status(503).json({ error: 'Payment amount is not configured correctly' });
      return;
    }
    if (db.studyExamPayments.some((p) => p.transaction_ref.trim().toLowerCase() === cleanTransactionRef.toLowerCase())) {
      res.status(409).json({ error: 'This transaction reference has already been submitted' });
      return;
    }
    const payment: StudyExamPayment = {
      id: makeId('spay'),
      user_id: user.id,
      full_name: full_name.trim(),
      phone: phone.trim(),
      transaction_ref: cleanTransactionRef,
      // Never trust an amount supplied by the browser; use the server-managed fee.
      amount: expectedAmount,
      status: 'pending',
      reviewer_note: null,
      reviewed_by: null,
      reviewed_at: null,
      created_at: new Date().toISOString(),
    };
    db.studyExamPayments.unshift(payment);
    db.studyEvents.unshift({
      id: makeId('sev'),
      user_id: user.id,
      full_name: user.full_name,
      event_type: 'payment_submit',
      target: payment.id,
      meta: { transaction_ref: payment.transaction_ref, amount: payment.amount },
      created_at: new Date().toISOString(),
    });
    pushNotification(db, {
      target_role: 'finance',
      title_en: `Safinat exam payment submitted by ${payment.full_name} (${payment.transaction_ref})`,
      title_am: `በ${payment.full_name} የሰፊና ፈተና ክፍያ ቀርቧል (${payment.transaction_ref})`,
      link: '/study/manage',
    });
    pushNotification(db, {
      target_role: 'admin',
      title_en: `Safinat exam payment submitted by ${payment.full_name} (${payment.transaction_ref})`,
      title_am: `በ${payment.full_name} የሰፊና ፈተና ክፍያ ቀርቧል (${payment.transaction_ref})`,
      link: '/study/manage',
    });
    saveDb();
    void upsertSqlExamPayment(payment).catch((err) =>
      console.error('[cloudsql:finance:exam-payment-create]', err)
    );
    res.json({ payment });
  });

  app.patch('/api/study/payments/:id', requireAuth, (req: AuthedRequest, res) => {
    if (!perms.manageStudyPayments(req.activeRole!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const payment = db.studyExamPayments.find((p) => p.id === req.params.id);
    if (!payment) {
      res.status(404).json({ error: 'Payment not found' });
      return;
    }
    const { status, reviewer_note } = req.body as { status?: 'approved' | 'rejected'; reviewer_note?: string };
    if (status !== 'approved' && status !== 'rejected') {
      res.status(400).json({ error: 'Invalid status' });
      return;
    }
    if (payment.status !== 'pending') {
      res.status(409).json({ error: 'Only pending payments can be reviewed' });
      return;
    }
    if (reviewer_note !== undefined && (typeof reviewer_note !== 'string' || reviewer_note.length > 400)) {
      res.status(400).json({ error: 'Reviewer note must be 400 characters or fewer' });
      return;
    }
    const reviewedAt = new Date();
    if (status === 'approved' && !payment.receipt_no) {
      const receiptYear = reviewedAt.getFullYear();
      const receiptPrefix = `ALF-EXAM-${receiptYear}-`;
      const lastSequence = db.studyExamPayments.reduce((max, item) => {
        if (!item.receipt_no?.startsWith(receiptPrefix)) return max;
        const sequence = Number(item.receipt_no.slice(receiptPrefix.length));
        return Number.isSafeInteger(sequence) && sequence > max ? sequence : max;
      }, 0);
      payment.receipt_no = `${receiptPrefix}${String(lastSequence + 1).padStart(6, '0')}`;
    }
    payment.status = status;
    payment.reviewer_note = reviewer_note?.trim() || null;
    payment.reviewed_by = req.authUser!.id;
    payment.reviewed_at = reviewedAt.toISOString();
    if (status === 'approved' && !db.financeTransactions.some((item) => item.reference === `EXAM:${payment.id}`)) {
      db.financeTransactions.unshift({
        id: makeId('fin'),
        type: 'income',
        category: 'Safinat exam',
        amount_etb: Math.round(payment.amount * 100) / 100,
        description: `Safinat exam payment — ${payment.full_name}`,
        payment_method: 'other',
        reference: `EXAM:${payment.id}`,
        occurred_at: reviewedAt.toISOString(),
        created_by: req.authUser!.id,
        created_at: reviewedAt.toISOString(),
      });
    }
    pushNotification(db, {
      user_id: payment.user_id,
      title_en: `Your Safinat exam payment (${payment.transaction_ref}) was ${status}`,
      title_am: `የሰፊና ፈተና ክፍያዎ (${payment.transaction_ref}) ${status === 'approved' ? 'ጸድቋል — ሙሉ ፈተናው ተከፍቷል' : 'ውድቅ ተደርጓል'}`,
      link: '/study/quiz',
    });
    saveDb();
    void upsertSqlExamPayment(payment).catch((err) =>
      console.error('[cloudsql:finance:exam-payment-patch]', err)
    );
    res.json({ payment });
  });

  app.post('/api/study/exam-attempts', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const user = req.authUser!;
    const role = req.activeRole!;
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
      ? req.body as Record<string, unknown>
      : {};
    const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : '';
    const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const feedback = typeof body.feedback === 'string' ? body.feedback.trim() : '';
    const isFull = body.is_full === undefined ? false : body.is_full;
    const responses = body.responses;

    if (
      !fullName || fullName.length > 120 ||
      !phone || phone.length > 40 ||
      !feedback || feedback.length > 1000 ||
      typeof isFull !== 'boolean' ||
      !Array.isArray(responses) || responses.length === 0 || responses.length > 500
    ) {
      res.status(400).json({ error: 'Valid name, phone, feedback, exam type, and responses are required' });
      return;
    }
    if (responses.some((item) =>
      !item ||
      typeof item !== 'object' ||
      Array.isArray(item) ||
      typeof (item as Record<string, unknown>).qId !== 'string' ||
      ((item as Record<string, unknown>).selected !== undefined &&
        typeof (item as Record<string, unknown>).selected !== 'string')
    )) {
      res.status(400).json({ error: 'Each response must contain a valid question ID and text answer' });
      return;
    }

    const wantFull = isFull;
    if (wantFull && !hasStudyFullAccess(db, user.id, role)) {
      res.status(403).json({ error: 'Exam payment approval required for full exam & certificate' });
      return;
    }

    const approvedQuestions = db.studyQuestions.filter((q) => db.studyContentReviews[`q:${q.id}`]?.status === 'approved');
    const questionMap = new Map(approvedQuestions.map((q) => [q.id, q]));
    const seenQIds = new Set<string>();
    const uniqueResponses: Array<{ qId: string; selected?: string; correct?: boolean }> = [];
    for (const item of responses as Array<{ qId: string; selected?: string }>) {
      if (!questionMap.has(item.qId) || seenQIds.has(item.qId)) continue;
      seenQIds.add(item.qId);
      uniqueResponses.push(item);
    }
    if (uniqueResponses.length === 0) {
      res.status(400).json({ error: 'Valid unique exam responses are required' });
      return;
    }
    if (wantFull && uniqueResponses.length !== questionMap.size) {
      res.status(400).json({ error: 'A full exam must include every approved question exactly once' });
      return;
    }

    if (questionMap.size === 0) {
      res.status(503).json({ error: 'The approved exam question bank is not available yet' });
      return;
    }

    const gradedResponses = uniqueResponses.map((answer) => {
      const question = questionMap.get(answer.qId);
      const override = db.studyContentReviews[`q:${answer.qId}`]?.edited_data as { answer?: string } | null | undefined;
      const expectedAnswer = override?.answer || question?.answer;
      const isCorrect =
        question?.type === 'mcq' &&
        typeof answer.selected === 'string' &&
        typeof expectedAnswer === 'string' &&
        expectedAnswer.trim().length > 0 &&
        answer.selected.trim() === expectedAnswer.trim();
      return { qId: answer.qId, selected: answer.selected, correct: isCorrect };
    });

    const total = gradedResponses.length;
    const correctCount = gradedResponses.filter((answer) => answer.correct).length;
    const scorePct = total > 0 ? Math.round((correctCount / total) * 100) : 0;
    const now = new Date().toISOString();
    const completeExam = total === questionMap.size && seenQIds.size === questionMap.size;
    const certificateQuestionsVerifiable =
      approvedQuestions.length > 0 && approvedQuestions.every((question) => question.type === 'mcq');
    const coveredChapterIds = new Set(approvedQuestions.map((question) => question.chapter));
    const allChaptersCovered = SAFINAT_CHAPTERS.every((chapter) => coveredChapterIds.has(chapter.id));
    const qualifiesCert =
      wantFull && completeExam && certificateQuestionsVerifiable && allChaptersCovered && scorePct >= 80;

    const attempt: StudyExamAttempt = {
      id: makeId('satt'),
      user_id: user.id,
      full_name: fullName,
      phone,
      feedback,
      total_questions: total,
      correct_count: correctCount,
      score_pct: scorePct,
      is_full: wantFull,
      responses: gradedResponses,
      certificate_issued_at: qualifiesCert ? now : null,
      created_at: now,
    };

    // Preserve the in-memory state if durable persistence fails. A failed
    // write must never be reported as a successful exam submission.
    const previousAttempts = [...db.studyExamAttempts];
    const previousEvents = [...db.studyEvents];
    const previousNotifications = [...db.notifications];

    db.studyExamAttempts.unshift(attempt);
    db.studyEvents.unshift({
      id: makeId('sev'),
      user_id: user.id,
      full_name: user.full_name,
      event_type: 'exam_submit',
      target: attempt.id,
      meta: { scorePct, isFull: wantFull, certificate: qualifiesCert },
      created_at: now,
    });

    if (qualifiesCert) {
      pushNotification(db, {
        user_id: user.id,
        title_en: `Safinat Certificate Issued (${scorePct}%)!`,
        title_am: `የሰፊና ፈተና ሰርተፍኬትዎ ተዘጋጅቷል (${scorePct}%)!`,
        link: `/study/certificate/${attempt.id}`,
      });
    }

    try {
      saveDb();
    } catch (error) {
      db.studyExamAttempts = previousAttempts;
      db.studyEvents = previousEvents;
      db.notifications = previousNotifications;
      console.error('Unable to persist study exam attempt:', error);
      res.status(503).json({ error: 'Your exam could not be saved. Please retry without changing your answers.' });
      return;
    }
    res.json({ attempt });
  });

  app.get('/api/study/attempts/:id', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const attempt = db.studyExamAttempts.find((a) => a.id === req.params.id);
    if (!attempt) {
      res.status(404).json({ error: 'Exam attempt not found' });
      return;
    }
    const user = req.authUser!;
    const role = req.activeRole!;
    // Exam responses and scores are private learner records. Payment and
    // general study-activity permissions do not grant access to another
    // learner's complete exam attempt.
    const canView =
      attempt.user_id === user.id ||
      role === 'admin' ||
      role === 'owner';
    if (!canView) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    res.json({ attempt });
  });

  // Ustaz open slots, auto-matching on student login, & scheduled meeting links
  app.get('/api/meetings/my-schedule', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const user = req.authUser!;
    const role = req.activeRole!;
    const localTime = req.query.localTime as string | undefined;
    const localDate = req.query.localDate as string | undefined;
    const timeInfo = getLocalTimeInfo(localTime, localDate);

    const activeUstazIds = new Set(
      db.accounts.filter((a) => a.is_active && a.roles.includes('ustaz')).map((a) => a.id)
    );

    let studentResult: {
      assignment: StudentMeetingAssignment | null;
      newlyAssigned: boolean;
      linkJustDispatched: boolean;
      isDueNow: boolean;
    } = {
      assignment: null,
      newlyAssigned: false,
      linkJustDispatched: false,
      isDueNow: false,
    };

    if (role === 'student') {
      studentResult = ensureStudentAssignedAndCheckLink(db, user, localTime, localDate);
      if (studentResult.newlyAssigned || studentResult.linkJustDispatched) {
        saveDb();
      }
    }

    const enrichedSlots = db.ustazSlots
      .filter((s) => activeUstazIds.has(s.ustaz_id))
      .map((s) => {
        const assignedCount = countSlotOccupancy(db, s.id);
        const ustaz = db.accounts.find((a) => a.id === s.ustaz_id);
        return {
          ...s,
          ustaz_name: ustaz?.full_name || 'Ustaz',
          assigned_count: assignedCount,
          free_seats: Math.max(0, s.max_students - assignedCount),
          is_due_now: isSlotDueWindow(s.start_time, s.end_time, timeInfo.minutes),
        };
      })
      .sort((a, b) => a.start_time.localeCompare(b.start_time));

    const openSlots = enrichedSlots.filter((s) => s.is_active && s.free_seats > 0);
    const canAssignSchedules = perms.assignStudentSchedules(role);
    const canViewAllSchedule = perms.manageUstazSlots(role) || canAssignSchedules;
    const manageSlots =
      role === 'ustaz'
        ? enrichedSlots.filter((s) => s.ustaz_id === user.id)
        : canViewAllSchedule
        ? role === 'operator'
          ? enrichedSlots.map((slot) => ({ ...slot, meeting_link: '' }))
          : enrichedSlots
        : [];

    const ownSupervisorGroupIds =
      role === 'supervisor'
        ? new Set(db.groups.filter((g) => g.supervisor_id === user.id).map((g) => g.id))
        : null;

    const visibleAssignments =
      role === 'ustaz'
        ? db.studentMeetingAssignments.filter((a) => a.ustaz_id === user.id)
        : role === 'supervisor'
        ? db.studentMeetingAssignments.filter((a) => {
            const stRec =
              (a.student_id ? db.students.find((s) => s.id === a.student_id) : undefined) ??
              db.students.find((s) => s.user_id === a.student_user_id);
            // Orphaned assignments have no verified group/registration ownership; keep them hidden from supervisors.
            if (!stRec) return false;
            return (
              (stRec.group_id && ownSupervisorGroupIds?.has(stRec.group_id)) ||
              stRec.registered_by === user.id
            );
          })
        : canViewAllSchedule
        ? db.studentMeetingAssignments
        : db.studentMeetingAssignments.filter((a) => a.student_user_id === user.id);

    const enrichedAssignments = visibleAssignments.map((a) => {
      const stuAcc = db.accounts.find((u) => u.id === a.student_user_id);
      const ustazAcc = db.accounts.find((u) => u.id === a.ustaz_id);
      const stRec =
        (a.student_id ? db.students.find((s) => s.id === a.student_id) : undefined) ??
        db.students.find((s) => s.user_id === a.student_user_id);
      const grp = stRec?.group_id ? db.groups.find((g) => g.id === stRec.group_id) : undefined;
      const supAcc = grp?.supervisor_id ? db.accounts.find((u) => u.id === grp.supervisor_id) : undefined;
      const preferredTime = stRec?.preferred_start_time
        ? `${stRec.preferred_start_time}${stRec.preferred_end_time ? `–${stRec.preferred_end_time}` : ''}`
        : null;
      return {
        ...a,
        // Operators can schedule students and view assignment metadata, but must
        // not receive private meeting URLs or internal reassignment audit history.
        meeting_link: role === 'operator' ? '' : a.meeting_link,
        history: role === 'operator' || role === 'student' ? undefined : a.history,
        student_name: stuAcc?.full_name || stuAcc?.email || stRec?.full_name || 'Student',
        ustaz_name: ustazAcc?.full_name || 'Ustaz',
        group_name: grp?.name ?? null,
        supervisor_id: grp?.supervisor_id ?? null,
        supervisor_name: supAcc?.full_name ?? null,
        preferred_time: preferredTime,
        is_due_now: isSlotDueWindow(a.scheduled_time, a.end_time, timeInfo.minutes),
      };
    });

    const schedulableStudents = canAssignSchedules
      ? db.students
          .filter((st) => {
            if (st.status === 'left' || st.status === 'cancelled') return false;
            if (role === 'supervisor') {
              return (
                (st.group_id && ownSupervisorGroupIds?.has(st.group_id)) ||
                st.registered_by === user.id
              );
            }
            return true;
          })
          .map((st) => {
            const grp = st.group_id ? db.groups.find((g) => g.id === st.group_id) : undefined;
            const activeAssign = db.studentMeetingAssignments.find(
              (a) => a.student_id === st.id || (st.user_id && a.student_user_id === st.user_id)
            );
            const resolvedUstazId = st.ustaz_id ?? activeAssign?.ustaz_id ?? null;
            const ustazAcc = resolvedUstazId ? db.accounts.find((a) => a.id === resolvedUstazId) : undefined;
            return {
              id: st.id,
              user_id: st.user_id ?? null,
              full_name: st.full_name,
              phone: st.phone,
              status: st.status,
              group_id: st.group_id ?? null,
              group_name: grp?.name ?? null,
              ustaz_id: resolvedUstazId,
              ustaz_name: ustazAcc?.full_name ?? null,
              preferred_start_time: st.preferred_start_time ?? null,
              preferred_end_time: st.preferred_end_time ?? null,
              preferred_time_note: st.preferred_time_note ?? null,
              assigned_slot_id: activeAssign?.slot_id ?? null,
              assigned_time: activeAssign ? `${activeAssign.scheduled_time}–${activeAssign.end_time}` : null,
              assigned_slot_label: activeAssign?.slot_label ?? null,
            };
          })
      : [];

    const assignedUstaz = studentResult.assignment
      ? db.accounts.find((a) => a.id === studentResult.assignment!.ustaz_id)
      : null;

    let studentProfile: {
      id: string;
      full_name: string;
      status: Student['status'];
      group_id: string | null;
      group_name: string | null;
      supervisor_id: string | null;
      supervisor_name: string | null;
      supervisor_phone: string | null;
      ustaz_id: string | null;
      ustaz_name: string | null;
      ustaz_phone: string | null;
      course_title: string | null;
      start_date: string | null;
      paid_months: number | null;
      remaining_lessons: string | null;
      preferred_start_time: string | null;
      preferred_end_time: string | null;
    } | null = null;

    if (role === 'student') {
      const stRec = findStudentForAccount(db, user);
      const grp = stRec?.group_id ? db.groups.find((g) => g.id === stRec.group_id) : undefined;
      const supAcc = grp?.supervisor_id ? db.accounts.find((a) => a.id === grp.supervisor_id) : undefined;
      const resolvedUstazId =
        stRec && stRec.status !== 'approved'
          ? null
          : stRec?.ustaz_id ?? studentResult.assignment?.ustaz_id ?? grp?.ustaz_id ?? null;
      const ustazAcc = resolvedUstazId ? db.accounts.find((a) => a.id === resolvedUstazId) : undefined;
      const courseRec = stRec?.course_id ? db.courses.find((c) => c.id === stRec.course_id) : undefined;
      studentProfile = {
        id: stRec?.id ?? user.id,
        full_name: stRec?.full_name || user.full_name,
        status: stRec?.status ?? 'approved',
        group_id: grp?.id ?? null,
        group_name: grp?.name ?? null,
        supervisor_id: supAcc?.id ?? null,
        supervisor_name: supAcc?.full_name ?? null,
        supervisor_phone: supAcc?.phone || null,
        ustaz_id: ustazAcc?.id ?? null,
        ustaz_name: ustazAcc?.full_name ?? null,
        ustaz_phone: ustazAcc?.phone || null,
        course_title: courseRec?.title ?? null,
        start_date: stRec?.start_date ?? null,
        paid_months: stRec?.paid_months ?? null,
        remaining_lessons: stRec?.remaining_lessons ?? null,
        preferred_start_time: stRec?.preferred_start_time ?? null,
        preferred_end_time: stRec?.preferred_end_time ?? null,
      };
    }

    res.json({
      serverTime: timeInfo.time,
      serverDate: timeInfo.date,
      assignment: studentResult.assignment
        ? {
            ...studentResult.assignment,
            ustaz_name: assignedUstaz?.full_name || 'Ustaz',
            is_due_now: studentResult.isDueNow,
          }
        : null,
      studentProfile,
      newlyAssigned: studentResult.newlyAssigned,
      linkJustDispatched: studentResult.linkJustDispatched,
      // Students see only their assigned meeting link. Operators may choose an
      // available slot for scheduling, but do not need the underlying meeting URL.
      openSlots:
        !perms.assignStudentSchedules(role) && !perms.manageUstazSlots(role)
          ? []
          : role === 'operator'
          ? openSlots.map((slot) => ({ ...slot, meeting_link: '' }))
          : openSlots,
      manageSlots,
      assignments: enrichedAssignments,
      studentsForScheduling: schedulableStudents,
    });
  });

  app.post('/api/meetings/auto-assign', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const user = req.authUser!;
    const role = req.activeRole!;
    const {
      slot_id,
      student_id,
      student_user_id,
      preferred_start_time,
      preferred_end_time,
      preferred_time_note,
      localTime,
      localDate,
    } = req.body as {
      slot_id?: string;
      student_id?: string;
      student_user_id?: string;
      preferred_start_time?: string;
      preferred_end_time?: string;
      preferred_time_note?: string;
      localTime?: string;
      localDate?: string;
    };

    if (role === 'student') {
      res.status(403).json({ error: 'STUDENTS_CANNOT_SELF_SCHEDULE' });
      return;
    }

    if (!perms.assignStudentSchedules(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    let linkedStudent: Student | null = null;
    let targetUser: AccountRecord | null = null;

    if (student_id) {
      linkedStudent = db.students.find((s) => s.id === student_id) ?? null;
      if (!linkedStudent) {
        res.status(404).json({ error: 'Student not found' });
        return;
      }
    } else if (student_user_id) {
      const foundAcc = db.accounts.find(
        (a) => a.id === student_user_id && a.is_active && a.roles.includes('student')
      );
      if (!foundAcc) {
        res.status(404).json({ error: 'Student account not found' });
        return;
      }
      targetUser = foundAcc;
      linkedStudent = findStudentForAccount(db, foundAcc);
    } else {
      res.status(400).json({ error: 'student_id or student_user_id required' });
      return;
    }

    if (role === 'supervisor') {
      // Supervisors must have a verifiable student record to enforce group or
      // registration ownership; an orphaned student account must not bypass scope.
      if (!linkedStudent) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
      const ownGroups = new Set(db.groups.filter((g) => g.supervisor_id === user.id).map((g) => g.id));
      const allowed =
        (linkedStudent.group_id && ownGroups.has(linkedStudent.group_id)) ||
        linkedStudent.registered_by === user.id;
      if (!allowed) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
    }

    if (linkedStudent && (linkedStudent.status === 'left' || linkedStudent.status === 'cancelled')) {
      res.status(400).json({ error: 'Cannot assign schedule for inactive student' });
      return;
    }

    const timeInfo = getLocalTimeInfo(localTime, localDate);
    let chosenSlot: UstazSlot | null = null;

    if (slot_id) {
      const candidate = db.ustazSlots.find((s) => s.id === slot_id && s.is_active);
      if (!candidate) {
        res.status(404).json({ error: 'Open slot not found' });
        return;
      }
      const slotUstaz = db.accounts.find(
        (a) => a.id === candidate.ustaz_id && a.is_active && a.roles.includes('ustaz')
      );
      if (!slotUstaz || !isValidSlotTimeRange(candidate.start_time, candidate.end_time) ||
          !isValidMeetingUrl(candidate.meeting_link)) {
        res.status(400).json({ error: 'Selected slot is not valid or its Ustaz is inactive' });
        return;
      }
      chosenSlot = candidate;
    }

    if (linkedStudent) {
      if (preferred_start_time !== undefined) {
        linkedStudent.preferred_start_time = sanitizeTimeHHMM(preferred_start_time);
      } else if (chosenSlot) {
        linkedStudent.preferred_start_time = chosenSlot.start_time;
      }
      if (preferred_end_time !== undefined) {
        linkedStudent.preferred_end_time = sanitizeTimeHHMM(preferred_end_time);
      } else if (chosenSlot) {
        linkedStudent.preferred_end_time = chosenSlot.end_time;
      }
      if (preferred_time_note !== undefined) {
        linkedStudent.preferred_time_note = (preferred_time_note ?? '').trim().slice(0, 200) || null;
      }
    }

    if (linkedStudent && linkedStudent.status === 'pending') {
      saveDb();
      res.json({
        ok: true,
        pendingSaved: true,
        student: linkedStudent,
        assignment: null,
        linkJustDispatched: false,
      });
      return;
    }

    if (!targetUser && linkedStudent) {
      const ensured = ensureStudentAccount(db, linkedStudent);
      if (!ensured.ok) {
        res.status(400).json({ error: ensured.error });
        return;
      }
      targetUser = ensured.account;
    }

    if (!targetUser) {
      res.status(404).json({ error: 'Student account not found' });
      return;
    }

    if (!chosenSlot && !slot_id) {
      const grpUstaz = linkedStudent?.group_id
        ? db.groups.find((g) => g.id === linkedStudent.group_id)?.ustaz_id ?? null
        : null;
      chosenSlot = pickBestFreeUstazSlot(
        db,
        timeInfo.minutes,
        linkedStudent?.ustaz_id ?? grpUstaz,
        linkedStudent?.preferred_start_time ?? null
      );
      if (!chosenSlot) {
        if (
          linkedStudent &&
          (preferred_start_time !== undefined ||
            preferred_end_time !== undefined ||
            preferred_time_note !== undefined)
        ) {
          saveDb();
          res.json({
            ok: true,
            pendingSaved: false,
            student: linkedStudent,
            assignment: null,
            linkJustDispatched: false,
          });
          return;
        }
        res.status(400).json({ error: 'No open Ustaz time slots are currently available' });
        return;
      }
    }

    if (!chosenSlot) {
      res.status(404).json({ error: 'Open slot not found' });
      return;
    }

    if (countSlotOccupancy(db, chosenSlot.id, targetUser.id) >= chosenSlot.max_students) {
      res.status(400).json({ error: 'Selected time slot is full' });
      return;
    }

    if (linkedStudent) {
      linkedStudent.ustaz_id = chosenSlot.ustaz_id;
      if (!linkedStudent.preferred_start_time) linkedStudent.preferred_start_time = chosenSlot.start_time;
      if (!linkedStudent.preferred_end_time) linkedStudent.preferred_end_time = chosenSlot.end_time;
    }

    const result = assignStudentToSlot(db, targetUser, chosenSlot, timeInfo, user.id);
    saveDb();
    const ustaz = db.accounts.find((a) => a.id === chosenSlot!.ustaz_id);
    res.json({
      assignment: {
        ...result.assignment,
        student_name: linkedStudent?.full_name || targetUser.full_name,
        ustaz_name: ustaz?.full_name || 'Ustaz',
        is_due_now: isSlotDueWindow(chosenSlot.start_time, chosenSlot.end_time, timeInfo.minutes),
      },
      linkJustDispatched: result.linkDispatched,
      student: linkedStudent,
    });
  });

  app.post('/api/meetings/slots', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    if (!perms.manageUstazSlots(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const { ustaz_id, label, start_time, end_time, meeting_link, max_students, is_active } = req.body as {
      ustaz_id?: string;
      label?: string;
      start_time?: string;
      end_time?: string;
      meeting_link?: string;
      max_students?: number;
      is_active?: boolean;
    };

    const db = loadDb();
    const targetUstazId = role === 'ustaz' ? user.id : ustaz_id?.trim() || user.id;
    const ustazAcc = db.accounts.find((a) => a.id === targetUstazId && a.is_active && a.roles.includes('ustaz'));
    if (!ustazAcc) {
      res.status(400).json({ error: 'Valid active Ustaz account required' });
      return;
    }
    if (!start_time || !end_time || !isValidSlotTimeRange(start_time, end_time)) {
      res.status(400).json({ error: 'Valid, different HH:mm start/end times required' });
      return;
    }
    const resolvedLink = (meeting_link?.trim() || 'https://meet.google.com/').slice(0, 300);
    if (!isValidMeetingUrl(resolvedLink)) {
      res.status(400).json({ error: 'Valid https:// meeting link required' });
      return;
    }
    const resolvedLabel = (label?.trim() || `${ustazAcc.full_name} (${start_time}–${end_time})`).slice(0, 160);

    const slot: UstazSlot = {
      id: makeId('slot'),
      ustaz_id: ustazAcc.id,
      label: resolvedLabel,
      start_time,
      end_time,
      days: ['daily'],
      meeting_link: resolvedLink,
      max_students: Math.max(1, Math.min(100, Math.floor(Number(max_students) || 6))),
      is_active: is_active === undefined ? true : Boolean(is_active),
      created_at: new Date().toISOString(),
    };
    db.ustazSlots.push(slot);
    saveDb();
    res.json({ slot: { ...slot, ustaz_name: ustazAcc.full_name } });
  });

  app.patch('/api/meetings/slots/:id', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    if (!perms.manageUstazSlots(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const slot = db.ustazSlots.find((s) => s.id === req.params.id);
    if (!slot) {
      res.status(404).json({ error: 'Slot not found' });
      return;
    }
    if (role === 'ustaz' && slot.ustaz_id !== user.id) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const { label, start_time, end_time, meeting_link, max_students, is_active } = req.body as Partial<UstazSlot>;
    const nextStartTime = start_time ?? slot.start_time;
    const nextEndTime = end_time ?? slot.end_time;
    const nextMeetingLink = meeting_link === undefined ? slot.meeting_link : meeting_link.trim();
    const meetingDetailsChanged =
      nextStartTime !== slot.start_time ||
      nextEndTime !== slot.end_time ||
      nextMeetingLink !== slot.meeting_link;
    if (!isValidSlotTimeRange(nextStartTime, nextEndTime)) {
      res.status(400).json({ error: 'Valid, different HH:mm start/end times required' });
      return;
    }
    if (label !== undefined && label.trim()) slot.label = label.trim().slice(0, 160);
    if (start_time !== undefined) {
      if (parseMinutesHHMM(start_time) === null) {
        res.status(400).json({ error: 'Invalid start_time (HH:mm)' });
        return;
      }
      slot.start_time = start_time;
    }
    if (end_time !== undefined) {
      if (parseMinutesHHMM(end_time) === null) {
        res.status(400).json({ error: 'Invalid end_time (HH:mm)' });
        return;
      }
      slot.end_time = end_time;
    }
    if (meeting_link !== undefined) {
      if (!isValidMeetingUrl(meeting_link)) {
        res.status(400).json({ error: 'Valid https:// meeting link required' });
        return;
      }
      slot.meeting_link = meeting_link.trim().slice(0, 300);
    }
    if (max_students !== undefined) {
      slot.max_students = Math.max(1, Math.min(100, Math.floor(Number(max_students) || 1)));
    }
    if (is_active !== undefined) {
      slot.is_active = Boolean(is_active);
    }

    // Cascade updated meeting details to currently assigned students
    const nowIso = new Date().toISOString();
    for (const a of db.studentMeetingAssignments) {
      if (a.slot_id === slot.id) {
        a.scheduled_time = slot.start_time;
        a.end_time = slot.end_time;
        a.slot_label = slot.label;
        a.meeting_link = slot.meeting_link;
        if (meetingDetailsChanged) {
          // Allow the updated meeting details to be delivered at the next due window.
          a.last_link_sent_date = null;
          a.last_link_sent_at = null;
        }
        a.updated_at = nowIso;
      }
    }

    saveDb();
    const ustaz = db.accounts.find((u) => u.id === slot.ustaz_id);
    res.json({ slot: { ...slot, ustaz_name: ustaz?.full_name || 'Ustaz' } });
  });

  app.delete('/api/meetings/slots/:id', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    if (!perms.manageUstazSlots(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const idx = db.ustazSlots.findIndex((s) => s.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Slot not found' });
      return;
    }
    if (role === 'ustaz' && db.ustazSlots[idx].ustaz_id !== user.id) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    // Keep the slot and its assignment history; deactivate instead of hard-deleting.
    // Existing student assignments may still need their original meeting details for audit/history.
    db.ustazSlots[idx].is_active = false;
    saveDb();
    res.json({ ok: true, deactivated: true });
  });

  app.post('/api/meetings/dispatch-link/:assignmentId', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    if (!perms.manageUstazSlots(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const assignment = db.studentMeetingAssignments.find((a) => a.id === req.params.assignmentId);
    if (!assignment) {
      res.status(404).json({ error: 'Assignment not found' });
      return;
    }
    if (role === 'ustaz' && assignment.ustaz_id !== user.id) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    if (role === 'supervisor') {
      const studentRecord =
        (assignment.student_id
          ? db.students.find((student) => student.id === assignment.student_id)
          : undefined) ??
        db.students.find((student) => student.user_id === assignment.student_user_id);
      const supervisorGroupIds = new Set(
        db.groups.filter((group) => group.supervisor_id === user.id).map((group) => group.id)
      );
      const canManageAssignment =
        !!studentRecord &&
        ((!!studentRecord.group_id && supervisorGroupIds.has(studentRecord.group_id)) ||
          studentRecord.registered_by === user.id);
      if (!canManageAssignment) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
    }
    // Manual resend is intentionally allowed outside the scheduled window, but
    // repeated clicks or scripted requests must not spam a student's notifications.
    const lastSentAtMs = assignment.last_link_sent_at
      ? Date.parse(assignment.last_link_sent_at)
      : Number.NaN;
    const manualResendCooldownMs = 2 * 60 * 1000;
    if (Number.isFinite(lastSentAtMs) && Date.now() - lastSentAtMs < manualResendCooldownMs) {
      res.status(429).json({ error: 'MEETING_LINK_RESEND_COOLDOWN', retry_after_seconds: Math.max(1, Math.ceil((manualResendCooldownMs - (Date.now() - lastSentAtMs)) / 1000)) });
      return;
    }
    const { localTime, localDate } = req.body as { localTime?: string; localDate?: string };
    const timeInfo = getLocalTimeInfo(localTime, localDate);
    const dispatched = deliverDueMeetingLinkIfTime(db, assignment, timeInfo, true);
    if (!dispatched) {
      res.status(409).json({ error: 'Meeting link could not be sent. Check that the student and Ustaz accounts are active and the meeting URL is valid.' });
      return;
    }
    saveDb();
    res.json({ assignment, dispatched: true });
  });

  app.patch('/api/live-stream', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    if (!isLiveStreamManager(role)) {
      res.status(403).json({ error: 'Only Admin, Owner, or Media Officer can control the live stream' });
      return;
    }
    const { url, embed_url, title_en, title_am, is_live } = req.body as {
      url?: string;
      embed_url?: string;
      title_en?: string;
      title_am?: string;
      is_live?: boolean;
    };
    const db = loadDb();
    const prev = db.liveStream;
    const nextUrl = url !== undefined ? url.trim() : prev.url;
    if (!nextUrl || !isValidMeetingUrl(nextUrl)) {
      res.status(400).json({ error: 'Valid https:// live stream URL required' });
      return;
    }
    let nextEmbedUrl = prev.embed_url ?? '';
    if (embed_url !== undefined) {
      const cleaned = embed_url.trim();
      if (cleaned && !isValidMeetingUrl(cleaned)) {
        res.status(400).json({ error: 'Valid https:// embed watch URL required' });
        return;
      }
      nextEmbedUrl = cleaned.slice(0, 300);
    }
    const nextLive = is_live !== undefined ? Boolean(is_live) : prev.is_live;
    const nextTitleEn = title_en !== undefined && title_en.trim() ? title_en.trim().slice(0, 160) : prev.title_en;
    const nextTitleAm = title_am !== undefined && title_am.trim() ? title_am.trim().slice(0, 160) : prev.title_am;

    db.liveStream = {
      title_en: nextTitleEn,
      title_am: nextTitleAm,
      url: nextUrl.slice(0, 300),
      embed_url: nextEmbedUrl,
      is_live: nextLive,
      updated_by: user.id,
      updated_at: new Date().toISOString(),
    };

    if (nextLive && (!prev.is_live || prev.url !== db.liveStream.url || (prev.embed_url ?? '') !== nextEmbedUrl)) {
      pushNotification(db, {
        target_role: null,
        title_en: `Live stream is open now: ${db.liveStream.title_en}`,
        title_am: `ቀጥታ ስርጭት ተጀምሯል፦ ${db.liveStream.title_am}`,
        link: '/live',
      });
    }
    if (!nextLive) {
      stopNativeBroadcast();
    }

    saveDb();
    res.json({ liveStream: db.liveStream });
  });

  const buildIceServers = () => {
    const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:stun3.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
    ];
    const turnUrls = (process.env.TURN_URLS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (turnUrls.length > 0) {
      iceServers.push({
        urls: turnUrls,
        ...(process.env.TURN_USERNAME ? { username: process.env.TURN_USERNAME } : {}),
        ...(process.env.TURN_CREDENTIAL ? { credential: process.env.TURN_CREDENTIAL } : {}),
      });
    }
    return iceServers;
  };

  app.get('/api/live/ice-config', requireAuth, (_req: AuthedRequest, res) => {
    res.json({ iceServers: buildIceServers() });
  });

  app.get('/api/live/public/ice-config', (_req, res) => {
    res.json({ iceServers: buildIceServers() });
  });

  app.get('/api/live/rooms', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    const db = loadDb();
    pruneAllLiveRooms();
    const rooms: Array<{
      roomId: string;
      title: string;
      hostActive: boolean;
      hostName: string;
      hostUserId: string;
      mode: 'camera' | 'screen' | 'audio';
      startedAt: number;
      viewerCount: number;
      hostKey?: string;
    }> = [];

    const canSeeAll = isStealthObserverRole(role) || isLiveStreamManager(role);
    const ownRoomId = role === 'ustaz' ? `ustaz-${user.id}` : 'main';
    // Ensure main room is included if active or if user is live manager / observer
    getLiveRoom('main');
    if (role === 'ustaz') {
      getLiveRoom(ownRoomId);
    }

    for (const room of liveRooms.values()) {
      const isVisible =
        canSeeAll ||
        room.roomId === ownRoomId ||
        room.broadcast.hostUserId === user.id ||
        room.broadcast.active;
      if (!isVisible) continue;
      const roster = getUniqueViewerRoster(room);
      const canHostThis = canHostLiveRoom(role, user.id, room.roomId);
      rooms.push({
        roomId: room.roomId,
        title: room.roomId === 'main' ? (db.liveStream.title_am || room.title) : room.title,
        hostActive: room.broadcast.active,
        hostName: room.broadcast.hostName,
        hostUserId: room.broadcast.hostUserId,
        mode: room.broadcast.mode,
        startedAt: room.broadcast.startedAt,
        viewerCount: roster.count,
        ...(canHostThis ? { hostKey: computeLiveHostKey(room.roomId) } : {}),
      });
    }
    res.json({ rooms });
  });

  app.post('/api/live/rooms/create-link', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    if (!isLiveStreamManager(role) && !isStealthObserverRole(role) && role !== 'ustaz') {
      res.status(403).json({ error: 'Only teachers and academy staff can create class links' });
      return;
    }
    const body = (req.body ?? {}) as { roomId?: unknown; title?: unknown };
    const rawId = typeof body.roomId === 'string' && body.roomId.trim()
      ? body.roomId.trim()
      : role === 'ustaz'
        ? `ustaz-${user.id}`
        : `class-${Date.now().toString(36)}`;
    let roomId = normalizeLiveRoomId(rawId);
    if (roomId === 'main' && !isLiveStreamManager(role)) {
      roomId = `ustaz-${user.id}`;
    }
    const room = getLiveRoom(roomId);
    if (typeof body.title === 'string' && body.title.trim()) {
      room.title = body.title.trim().slice(0, 140);
    }
    const hostKey = computeLiveHostKey(roomId);
    const db = loadDb();
    const origin = getServerPublicAppUrl(db, req);
    res.json({
      roomId,
      title: room.title,
      hostKey,
      studentPath: `/class/${encodeURIComponent(roomId)}`,
      studentUrl: `${origin}/class/${encodeURIComponent(roomId)}`,
      ustazPath: `/class/${encodeURIComponent(roomId)}?teach=1&k=${encodeURIComponent(hostKey)}`,
      ustazUrl: `${origin}/class/${encodeURIComponent(roomId)}?teach=1&k=${encodeURIComponent(hostKey)}`,
    });
  });

  app.post('/api/live/host/state', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    const { active, mode, quality, hostMicMuted, hostPubKey, sessionReset, roomId: bodyRoomId, title } = req.body as {
      active?: boolean;
      mode?: 'camera' | 'screen' | 'audio';
      quality?: 'sd' | 'hd' | 'fhd';
      hostMicMuted?: boolean;
      hostPubKey?: unknown;
      sessionReset?: boolean;
      roomId?: unknown;
      title?: unknown;
    };
    const roomId = normalizeLiveRoomId(bodyRoomId ?? req.query.roomId);
    if (!canHostLiveRoom(role, user.id, roomId)) {
      res.status(403).json({ error: 'Only Admin, Owner, Media Officer, or Ustaz (teaching room) can broadcast live' });
      return;
    }
    const room = getLiveRoom(roomId);
    if (typeof title === 'string' && title.trim()) {
      room.title = title.trim().slice(0, 140);
    }
    const db = loadDb();
    if (active) {
      const wasHostActive = room.broadcast.active;
      const wasLiveFlag = db.liveStream.is_live;
      const isNewSession = !wasHostActive || Boolean(sessionReset) || !room.broadcast.sessionId;
      const hasExplicitPubKey = Object.prototype.hasOwnProperty.call(req.body ?? {}, 'hostPubKey');
      const validPub = isValidEcPublicJwk(hostPubKey)
        ? sanitizeEcPublicJwk(hostPubKey)
        : hasExplicitPubKey && hostPubKey === null
          ? null
          : undefined;
      if (isNewSession) {
        room.signals.delete('host');
        for (const vid of room.viewers.keys()) {
          room.signals.delete(vid);
        }
        clearLiveRelay(room);
        stopLiveCaptionSession(room, false);
        room.broadcast.sessionId = makeId('lsess');
        room.broadcast.startedAt = Date.now();
      }
      room.broadcast.active = true;
      room.broadcast.hostUserId = user.id;
      room.broadcast.hostName = user.full_name || role;
      if (validPub !== undefined) {
        room.broadcast.hostPubKey = validPub;
        room.broadcast.hostFingerprint = validPub ? computeJwkFingerprint(validPub) : '';
      } else if (isNewSession) {
        const storedPub = db.e2eeKeys?.[user.id]?.public_key ?? null;
        room.broadcast.hostPubKey = storedPub;
        room.broadcast.hostFingerprint = storedPub ? computeJwkFingerprint(storedPub) : '';
      }
      if (mode) {
        room.broadcast.mode = mode === 'screen' ? 'screen' : mode === 'audio' ? 'audio' : 'camera';
      }
      if (quality === 'sd' || quality === 'hd' || quality === 'fhd') {
        room.broadcast.quality = quality;
      }
      if (typeof hostMicMuted === 'boolean') {
        room.broadcast.hostMicMuted = hostMicMuted;
      } else if (!wasHostActive) {
        room.broadcast.hostMicMuted = false;
      }
      room.broadcast.hostHeartbeat = Date.now();
      if (roomId === 'main') {
        const hadEmbedUrl = Boolean(db.liveStream.embed_url?.trim());
        if (hadEmbedUrl) {
          db.liveStream.embed_url = '';
          db.liveStream.updated_by = user.id;
          db.liveStream.updated_at = new Date().toISOString();
        }
        if (!wasLiveFlag) {
          activateLiveStreamForManager(db, user, role);
          saveDb();
        } else if (!wasHostActive || hadEmbedUrl) {
          if (!wasHostActive) {
            pushNotification(db, {
              target_role: null,
              title_en: `Live broadcast started now (${room.broadcast.mode}): ${db.liveStream.title_en}`,
              title_am: `ቀጥታ ስርጭት አሁን ተጀምሯል፦ ${db.liveStream.title_am}`,
              link: '/live',
            });
          }
          saveDb();
        }
      }
      broadcastToLiveViewers(room, {
        type: 'host-state',
        hostActive: true,
        sessionId: room.broadcast.sessionId,
        mode: room.broadcast.mode,
        hostName: room.broadcast.hostName,
        hostPubKey: room.broadcast.hostPubKey,
        hostFingerprint: room.broadcast.hostFingerprint,
        hostMicMuted: room.broadcast.hostMicMuted,
        startedAt: room.broadcast.startedAt,
      });
    } else {
      stopNativeBroadcast(room);
      if (roomId === 'main' && !db.liveStream.embed_url?.trim() && db.liveStream.is_live) {
        db.liveStream.is_live = false;
        db.liveStream.updated_by = user.id;
        db.liveStream.updated_at = new Date().toISOString();
        saveDb();
      }
    }
    pruneLiveBroadcastState(room);
    const roster = getUniqueViewerRoster(room);
    res.json({
      roomId,
      hostActive: room.broadcast.active,
      sessionId: room.broadcast.sessionId,
      startedAt: room.broadcast.startedAt,
      mode: room.broadcast.mode,
      quality: room.broadcast.quality,
      hostMicMuted: room.broadcast.hostMicMuted,
      viewerCount: roster.count,
      hostFingerprint: room.broadcast.hostFingerprint,
    });
  });

  // Zero-login signed host state endpoint (for Ustaz link with ?k=hostKey)
  app.post('/api/live/public/host/state', (req, res) => {
    const {
      roomId: bodyRoomId,
      hostKey,
      hostName,
      active,
      mode,
      quality,
      hostMicMuted,
      hostPubKey,
      sessionReset,
      title,
    } = (req.body ?? {}) as {
      roomId?: unknown;
      hostKey?: unknown;
      hostName?: unknown;
      active?: boolean;
      mode?: 'camera' | 'screen' | 'audio';
      quality?: 'sd' | 'hd' | 'fhd';
      hostMicMuted?: boolean;
      hostPubKey?: unknown;
      sessionReset?: boolean;
      title?: unknown;
    };
    const roomId = normalizeLiveRoomId(bodyRoomId ?? req.query.roomId);
    if (roomId === 'main' || !verifyLiveHostKey(roomId, hostKey)) {
      res.status(403).json({ error: 'Invalid class host key' });
      return;
    }
    const room = getLiveRoom(roomId);
    if (typeof title === 'string' && title.trim()) {
      room.title = title.trim().slice(0, 140);
    }
    const cleanHostName = typeof hostName === 'string' && hostName.trim() ? hostName.trim().slice(0, 80) : 'Ustaz';
    if (active) {
      const wasHostActive = room.broadcast.active;
      const isNewSession = !wasHostActive || Boolean(sessionReset) || !room.broadcast.sessionId;
      const validPub = isValidEcPublicJwk(hostPubKey) ? sanitizeEcPublicJwk(hostPubKey) : undefined;
      if (isNewSession) {
        room.signals.delete('host');
        for (const vid of room.viewers.keys()) {
          room.signals.delete(vid);
        }
        clearLiveRelay(room);
        stopLiveCaptionSession(room, false);
        room.broadcast.sessionId = makeId('lsess');
        room.broadcast.startedAt = Date.now();
      }
      room.broadcast.active = true;
      room.broadcast.hostUserId = `keyhost-${roomId}`;
      room.broadcast.hostName = cleanHostName;
      if (validPub !== undefined) {
        room.broadcast.hostPubKey = validPub;
        room.broadcast.hostFingerprint = computeJwkFingerprint(validPub);
      }
      if (mode) {
        room.broadcast.mode = mode === 'screen' ? 'screen' : mode === 'audio' ? 'audio' : 'camera';
      }
      if (quality === 'sd' || quality === 'hd' || quality === 'fhd') {
        room.broadcast.quality = quality;
      }
      if (typeof hostMicMuted === 'boolean') {
        room.broadcast.hostMicMuted = hostMicMuted;
      } else if (!wasHostActive) {
        room.broadcast.hostMicMuted = false;
      }
      room.broadcast.hostHeartbeat = Date.now();
      broadcastToLiveViewers(room, {
        type: 'host-state',
        hostActive: true,
        sessionId: room.broadcast.sessionId,
        mode: room.broadcast.mode,
        hostName: room.broadcast.hostName,
        hostPubKey: room.broadcast.hostPubKey,
        hostFingerprint: room.broadcast.hostFingerprint,
        hostMicMuted: room.broadcast.hostMicMuted,
        startedAt: room.broadcast.startedAt,
      });
    } else {
      stopNativeBroadcast(room);
    }
    pruneLiveBroadcastState(room);
    const roster = getUniqueViewerRoster(room);
    res.json({
      roomId,
      hostActive: room.broadcast.active,
      sessionId: room.broadcast.sessionId,
      startedAt: room.broadcast.startedAt,
      mode: room.broadcast.mode,
      quality: room.broadcast.quality,
      hostMicMuted: room.broadcast.hostMicMuted,
      viewerCount: roster.count,
      hostFingerprint: room.broadcast.hostFingerprint,
    });
  });

  app.post(
    '/api/live/relay/chunk',
    requireAuth,
    express.raw({ type: 'application/octet-stream', limit: '8mb' }),
    (req: AuthedRequest, res) => {
      const role = req.activeRole!;
      const user = req.authUser!;
      const roomId = normalizeLiveRoomId(req.query.roomId);
      if (!canHostLiveRoom(role, user.id, roomId)) {
        res.status(403).json({ error: 'Not authorized to upload live relay chunks in this room' });
        return;
      }
      const room = getLiveRoom(roomId);
      if (!room.broadcast.active) {
        res.status(409).json({ error: 'Broadcast is not active' });
        return;
      }
      const sessionId = String(req.query.sessionId ?? '').trim();
      const seq = Number(req.query.seq);
      const mimeType = String(req.query.mimeType ?? 'video/webm').trim().slice(0, 120);
      if (!sessionId || sessionId !== room.broadcast.sessionId) {
        res.status(409).json({ error: 'Stale relay session' });
        return;
      }
      if (!Number.isInteger(seq) || seq < 0) {
        res.status(400).json({ error: 'Valid non-negative integer seq required' });
        return;
      }
      const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (bodyBuf.length === 0) {
        res.status(400).json({ error: 'Empty chunk' });
        return;
      }
      room.broadcast.hostHeartbeat = Date.now();
      if (room.relay.sessionId !== sessionId || seq === 0) {
        room.relay.sessionId = sessionId;
        room.relay.mimeType = mimeType;
        if (seq === 0) {
          room.relay.initChunk = bodyBuf;
          room.relay.chunks = [];
          room.relay.epoch += 1;
          room.relay.needKeyframe = false;
          room.relay.lastResetAt = Date.now();
        }
      }
      if (seq > 0) {
        room.relay.chunks.push({ seq, data: bodyBuf, ts: Date.now() });
        if (room.relay.chunks.length > 12) {
          room.relay.chunks.splice(0, room.relay.chunks.length - 12);
        }
      }
      pushRelayChunkToWsViewers(room, sessionId, seq, bodyBuf);
      res.json({ ok: true, seq, epoch: room.relay.epoch, buffered: room.relay.chunks.length });
    }
  );

  app.get('/api/live/relay/pull', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    const roomId = normalizeLiveRoomId(req.query.roomId);
    const isStealth = req.query.stealth === '1' && isStealthObserverRole(role);
    const room = getLiveRoom(roomId);
    const db = loadDb();
    pruneLiveBroadcastState(room);
    if (!isRoomLiveFlagActive(db, room) || !room.broadcast.active || !room.relay.initChunk) {
      res.json({
        active: false,
        sessionId: '',
        epoch: 0,
        mimeType: '',
        latestSeq: -1,
        needKeyframe: false,
        chunks: [],
      });
      return;
    }
    const peerId = String(req.query.peerId ?? '').trim();
    if (peerId && peerId !== 'host') {
      room.viewers.set(peerId, {
        id: peerId,
        userId: user.id,
        name: user.full_name || user.email,
        role,
        lastSeen: Date.now(),
        stealth: isStealth,
      });
    }
    const reqSession = String(req.query.sessionId ?? '').trim();
    const afterSeq = Number(req.query.afterSeq ?? -1);
    const reqEpochRaw = req.query.epoch !== undefined ? Number(req.query.epoch) : -1;
    const epochMismatch =
      Number.isFinite(reqEpochRaw) && reqEpochRaw >= 0 && reqEpochRaw !== room.relay.epoch;
    const isFreshStart =
      !Number.isFinite(afterSeq) ||
      afterSeq < 0 ||
      reqSession !== room.relay.sessionId ||
      epochMismatch;
    const latestSeq = room.relay.chunks.length > 0 ? room.relay.chunks[room.relay.chunks.length - 1].seq : 0;

    if (isFreshStart) {
      if (room.relay.chunks.length > 3 && Date.now() - room.relay.lastResetAt > 4000) {
        room.relay.needKeyframe = true;
        notifyHostRelayNeedKeyframe(room);
      }
      const tailChunks = room.relay.chunks.slice(-1).map((c) => ({
        seq: c.seq,
        b64: c.data.toString('base64'),
      }));
      res.json({
        active: true,
        sessionId: room.relay.sessionId,
        epoch: room.relay.epoch,
        mimeType: room.relay.mimeType,
        latestSeq,
        needKeyframe: room.relay.needKeyframe,
        initB64: room.relay.initChunk.toString('base64'),
        chunks: tailChunks,
      });
      return;
    }

    const nextChunks = room.relay.chunks
      .filter((c) => c.seq > afterSeq)
      .map((c) => ({ seq: c.seq, b64: c.data.toString('base64') }));

    res.json({
      active: true,
      sessionId: room.relay.sessionId,
      epoch: room.relay.epoch,
      mimeType: room.relay.mimeType,
      latestSeq,
      needKeyframe: room.relay.needKeyframe,
      chunks: nextChunks,
    });
  });

  app.post(
    '/api/live/relay/av',
    requireAuth,
    express.json({ limit: '4mb' }),
    (req: AuthedRequest, res) => {
      const role = req.activeRole!;
      const user = req.authUser!;
      const { sessionId, frameB64, frameMime, audioPcmB64, sampleRate, roomId: bodyRoomId } = (req.body ?? {}) as {
        sessionId?: unknown;
        frameB64?: unknown;
        frameMime?: unknown;
        audioPcmB64?: unknown;
        sampleRate?: unknown;
        roomId?: unknown;
      };
      const roomId = normalizeLiveRoomId(bodyRoomId ?? req.query.roomId);
      if (!canHostLiveRoom(role, user.id, roomId)) {
        res.status(403).json({ error: 'Not authorized to upload live AV relay frames' });
        return;
      }
      const room = getLiveRoom(roomId);
      if (!room.broadcast.active) {
        res.status(409).json({ error: 'Broadcast is not active' });
        return;
      }
      const sid = typeof sessionId === 'string' ? sessionId.trim() : '';
      if (!sid || sid !== room.broadcast.sessionId) {
        res.status(409).json({ error: 'Stale AV relay session' });
        return;
      }
      if (room.universalRelay.sessionId !== sid) {
        room.universalRelay.sessionId = sid;
        room.universalRelay.frameSeq = 0;
        room.universalRelay.frameB64 = '';
        room.universalRelay.frameMime = 'image/jpeg';
        room.universalRelay.frameTs = 0;
        room.universalRelay.audioSeq = 0;
        room.universalRelay.audioChunks = [];
      }
      room.broadcast.hostHeartbeat = Date.now();
      const b64Regex = /^[A-Za-z0-9+/=]+$/;

      if (typeof frameB64 === 'string' && frameB64.length > 0) {
        if (frameB64.length > 750_000 || !b64Regex.test(frameB64)) {
          res.status(400).json({ error: 'Invalid frame payload' });
          return;
        }
        const allowedMime =
          frameMime === 'image/webp' || frameMime === 'image/png' ? frameMime : 'image/jpeg';
        room.universalRelay.frameSeq += 1;
        room.universalRelay.frameB64 = frameB64;
        room.universalRelay.frameMime = allowedMime;
        room.universalRelay.frameTs = Date.now();
      }

      if (typeof audioPcmB64 === 'string' && audioPcmB64.length > 0) {
        if (audioPcmB64.length > 140_000 || !b64Regex.test(audioPcmB64)) {
          res.status(400).json({ error: 'Invalid audio payload' });
          return;
        }
        const srNum = Number(sampleRate);
        const safeRate =
          Number.isFinite(srNum) && srNum >= 8000 && srNum <= 48000 ? Math.round(srNum) : 16000;
        room.universalRelay.audioSeq += 1;
        room.universalRelay.audioChunks.push({
          seq: room.universalRelay.audioSeq,
          sampleRate: safeRate,
          b64: audioPcmB64,
          ts: Date.now(),
        });
        if (room.universalRelay.audioChunks.length > 10) {
          room.universalRelay.audioChunks.splice(0, room.universalRelay.audioChunks.length - 10);
        }
      }

      const latestAudio =
        typeof audioPcmB64 === 'string' && audioPcmB64.length > 0
          ? room.universalRelay.audioChunks[room.universalRelay.audioChunks.length - 1]
          : undefined;
      broadcastToLiveViewers(
        room,
        {
          type: 'av-frame',
          sessionId: sid,
          mode: room.broadcast.mode,
          frameSeq: room.universalRelay.frameSeq,
          frameMime: room.universalRelay.frameMime,
          ...(typeof frameB64 === 'string' && frameB64.length > 0 ? { frameB64 } : {}),
          latestAudioSeq: room.universalRelay.audioSeq,
          ...(latestAudio
            ? {
                audioChunk: {
                  seq: latestAudio.seq,
                  sampleRate: latestAudio.sampleRate,
                  b64: latestAudio.b64,
                },
              }
            : {}),
        },
        { avOnly: true }
      );

      res.json({
        ok: true,
        frameSeq: room.universalRelay.frameSeq,
        audioSeq: room.universalRelay.audioSeq,
      });
    }
  );

  app.get('/api/live/relay/av', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    const roomId = normalizeLiveRoomId(req.query.roomId);
    const isStealth = req.query.stealth === '1' && isStealthObserverRole(role);
    const room = getLiveRoom(roomId);
    const db = loadDb();
    pruneLiveBroadcastState(room);
    if (!isRoomLiveFlagActive(db, room) || !room.broadcast.active) {
      res.json({
        active: false,
        sessionId: '',
        mode: 'camera',
        frameSeq: 0,
        frameMime: 'image/jpeg',
        latestAudioSeq: 0,
        audioChunks: [],
      });
      return;
    }
    const peerId = String(req.query.peerId ?? '').trim();
    if (peerId && peerId !== 'host') {
      room.viewers.set(peerId, {
        id: peerId,
        userId: user.id,
        name: user.full_name || user.email,
        role,
        lastSeen: Date.now(),
        stealth: isStealth,
      });
    }
    room.universalRelay.requestedUntil = Date.now() + 12_000;
    notifyHostAvDemand(room);
    const reqSession = String(req.query.sessionId ?? '').trim();
    const afterFrameSeq = Number(req.query.afterFrameSeq ?? 0);
    const afterAudioSeq = Number(req.query.afterAudioSeq ?? -1);
    const sid = room.universalRelay.sessionId || room.broadcast.sessionId;
    const isFreshSession = reqSession !== sid;
    const sendFrame =
      Boolean(room.universalRelay.frameB64) &&
      (isFreshSession || !Number.isFinite(afterFrameSeq) || room.universalRelay.frameSeq > afterFrameSeq);
    const isFreshAudio =
      isFreshSession || !Number.isFinite(afterAudioSeq) || afterAudioSeq < 0;
    const audioChunks = (
      isFreshAudio
        ? room.universalRelay.audioChunks.slice(-1)
        : room.universalRelay.audioChunks.filter((c) => c.seq > afterAudioSeq)
    ).map((c) => ({ seq: c.seq, sampleRate: c.sampleRate, b64: c.b64 }));

    res.json({
      active: true,
      sessionId: sid,
      mode: room.broadcast.mode,
      frameSeq: room.universalRelay.frameSeq,
      frameMime: room.universalRelay.frameMime,
      ...(sendFrame ? { frameB64: room.universalRelay.frameB64 } : {}),
      latestAudioSeq: room.universalRelay.audioSeq,
      audioChunks,
    });
  });

  app.post('/api/live/annotations', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    const { action, stroke, roomId: bodyRoomId } = req.body as {
      action?: 'add' | 'undo' | 'clear';
      stroke?: Partial<LiveAnnotationStroke>;
      roomId?: unknown;
    };
    const roomId = normalizeLiveRoomId(bodyRoomId ?? req.query.roomId);
    if (!canHostLiveRoom(role, user.id, roomId)) {
      res.status(403).json({ error: 'Only authorized hosts can annotate live' });
      return;
    }
    const room = getLiveRoom(roomId);
    if (action === 'clear') {
      room.annotations.length = 0;
      room.annotationRev += 1;
    } else if (action === 'undo') {
      if (room.annotations.length > 0) {
        room.annotations.pop();
        room.annotationRev += 1;
      }
    } else if (action === 'add' && stroke && Array.isArray(stroke.points) && stroke.points.length > 0) {
      const id = typeof stroke.id === 'string' && stroke.id.trim() ? stroke.id.trim() : makeId('ann');
      if (!room.annotations.some((s) => s.id === id)) {
        const cleanPoints = stroke.points
          .slice(0, 2000)
          .filter((p) => p && typeof p.x === 'number' && typeof p.y === 'number')
          .map((p) => ({
            x: Math.max(0, Math.min(1, p.x)),
            y: Math.max(0, Math.min(1, p.y)),
          }));
        if (cleanPoints.length > 0) {
          room.annotations.push({
            id,
            color: typeof stroke.color === 'string' ? stroke.color.slice(0, 24) : '#ef4444',
            width:
              typeof stroke.width === 'number' && stroke.width > 0 && stroke.width <= 0.05
                ? stroke.width
                : 0.005,
            points: cleanPoints,
          });
          if (room.annotations.length > 200) {
            room.annotations.splice(0, room.annotations.length - 200);
          }
          room.annotationRev += 1;
        }
      }
    }
    broadcastToLiveViewers(room, {
      type: 'annotations',
      revision: room.annotationRev,
      annotations: room.annotations,
    });
    res.json({
      ok: true,
      revision: room.annotationRev,
      annotations: room.annotations,
    });
  });

  app.post('/api/live/public/annotations', (req, res) => {
    const { action, stroke, roomId: bodyRoomId, hostKey } = (req.body ?? {}) as {
      action?: 'add' | 'undo' | 'clear';
      stroke?: Partial<LiveAnnotationStroke>;
      roomId?: unknown;
      hostKey?: unknown;
    };
    const roomId = normalizeLiveRoomId(bodyRoomId ?? req.query.roomId);
    if (roomId === 'main' || !verifyLiveHostKey(roomId, hostKey)) {
      res.status(403).json({ error: 'Invalid class host key' });
      return;
    }
    const room = getLiveRoom(roomId);
    if (action === 'clear') {
      room.annotations.length = 0;
      room.annotationRev += 1;
    } else if (action === 'undo') {
      if (room.annotations.length > 0) {
        room.annotations.pop();
        room.annotationRev += 1;
      }
    } else if (action === 'add' && stroke && Array.isArray(stroke.points) && stroke.points.length > 0) {
      const id = typeof stroke.id === 'string' && stroke.id.trim() ? stroke.id.trim() : makeId('ann');
      if (!room.annotations.some((s) => s.id === id)) {
        const cleanPoints = stroke.points
          .slice(0, 2000)
          .filter((p) => p && typeof p.x === 'number' && typeof p.y === 'number')
          .map((p) => ({
            x: Math.max(0, Math.min(1, p.x)),
            y: Math.max(0, Math.min(1, p.y)),
          }));
        if (cleanPoints.length > 0) {
          room.annotations.push({
            id,
            color: typeof stroke.color === 'string' ? stroke.color.slice(0, 24) : '#ef4444',
            width:
              typeof stroke.width === 'number' && stroke.width > 0 && stroke.width <= 0.05
                ? stroke.width
                : 0.005,
            points: cleanPoints,
          });
          if (room.annotations.length > 200) {
            room.annotations.splice(0, room.annotations.length - 200);
          }
          room.annotationRev += 1;
        }
      }
    }
    broadcastToLiveViewers(room, {
      type: 'annotations',
      revision: room.annotationRev,
      annotations: room.annotations,
    });
    res.json({
      ok: true,
      revision: room.annotationRev,
      annotations: room.annotations,
    });
  });

  app.post('/api/live/poll-manage', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    const { action, question, options, roomId: bodyRoomId } = req.body as {
      action?: 'create' | 'close' | 'reopen' | 'clear';
      question?: string;
      options?: string[];
      roomId?: unknown;
    };
    const roomId = normalizeLiveRoomId(bodyRoomId ?? req.query.roomId);
    if (!canHostLiveRoom(role, user.id, roomId)) {
      res.status(403).json({ error: 'Only authorized hosts can manage live polls' });
      return;
    }
    const room = getLiveRoom(roomId);
    if (action === 'clear') {
      room.activePoll = null;
    } else if (action === 'close') {
      if (room.activePoll) room.activePoll.isOpen = false;
    } else if (action === 'reopen') {
      if (room.activePoll) room.activePoll.isOpen = true;
    } else if (action === 'create') {
      const q = typeof question === 'string' ? question.trim().slice(0, 240) : '';
      const cleanOpts = Array.isArray(options)
        ? options
            .map((o) => (typeof o === 'string' ? o.trim().slice(0, 120) : ''))
            .filter(Boolean)
            .slice(0, 6)
        : [];
      if (!q || cleanOpts.length < 2) {
        res.status(400).json({ error: 'Poll question and at least 2 options are required' });
        return;
      }
      room.activePoll = {
        id: makeId('lpoll'),
        question: q,
        options: cleanOpts.map((text, idx) => ({ id: `opt-${idx + 1}`, text })),
        votesByUser: {},
        isOpen: true,
        createdAt: new Date().toISOString(),
      };
    } else {
      res.status(400).json({ error: 'Invalid poll action' });
      return;
    }
    broadcastLivePollState(room);
    res.json({ ok: true, activePoll: serializeLivePoll(room.activePoll, user.id) });
  });

  app.post('/api/live/poll-vote', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { optionId, roomId: bodyRoomId } = req.body as { optionId?: string; roomId?: unknown };
    const room = getLiveRoom(bodyRoomId ?? req.query.roomId);
    if (room.muteAllViewers || room.mutedUserIds.has(user.id)) {
      res.status(403).json({ error: 'Muted by Host' });
      return;
    }
    if (!room.activePoll || !room.activePoll.isOpen) {
      res.status(400).json({ error: 'No open poll' });
      return;
    }
    if (!optionId || !room.activePoll.options.some((o) => o.id === optionId)) {
      res.status(400).json({ error: 'Valid poll option required' });
      return;
    }
    room.activePoll.votesByUser[user.id] = optionId;
    broadcastLivePollState(room);
    res.json({ ok: true, activePoll: serializeLivePoll(room.activePoll, user.id) });
  });

  app.post('/api/live/public/poll-vote', (req, res) => {
    const { peerId, optionId, roomId: bodyRoomId } = (req.body ?? {}) as {
      peerId?: string;
      optionId?: string;
      roomId?: unknown;
    };
    const cleanPeer = typeof peerId === 'string' ? peerId.trim() : '';
    if (!isGuestPeerId(cleanPeer)) {
      res.status(400).json({ error: 'Invalid guest peerId' });
      return;
    }
    const room = getLiveRoom(bodyRoomId ?? req.query.roomId);
    if (room.muteAllViewers) {
      res.status(403).json({ error: 'Muted by Host' });
      return;
    }
    if (!room.activePoll || !room.activePoll.isOpen) {
      res.status(400).json({ error: 'No open poll' });
      return;
    }
    if (!optionId || !room.activePoll.options.some((o) => o.id === optionId)) {
      res.status(400).json({ error: 'Valid poll option required' });
      return;
    }
    room.activePoll.votesByUser[cleanPeer] = optionId;
    broadcastLivePollState(room);
    res.json({ ok: true, activePoll: serializeLivePoll(room.activePoll, cleanPeer) });
  });

  app.post('/api/live/captions', requireAuth, async (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    const { action, language, interimText, finalText, mode, roomId: bodyRoomId } = (req.body ?? {}) as {
      action?: 'start' | 'stop' | 'clear' | 'push';
      language?: string;
      interimText?: string;
      finalText?: string;
      mode?: 'gemini' | 'browser';
      roomId?: unknown;
    };
    const roomId = normalizeLiveRoomId(bodyRoomId ?? req.query.roomId);
    if (!canHostLiveRoom(role, user.id, roomId)) {
      res.status(403).json({ error: 'Only authorized hosts can manage live captions' });
      return;
    }
    const room = getLiveRoom(roomId);
    const nextLang = language ? normalizeCaptionLang(language) : room.captions.language;
    if (action === 'clear') {
      room.captions.interimText = '';
      room.captions.entries = [];
      room.captions.lastFinalAt = 0;
      broadcastLiveCaptions(room);
      res.json({ ok: true, captions: serializeLiveCaptions(room) });
      return;
    }
    if (action === 'stop') {
      stopLiveCaptionSession(room, true);
      res.json({ ok: true, captions: serializeLiveCaptions(room) });
      return;
    }
    if (action === 'start') {
      if (!room.broadcast.active) {
        res.status(409).json({ error: 'Broadcast is not active' });
        return;
      }
      room.captions.active = true;
      room.captions.sessionId = room.broadcast.sessionId;
      room.captions.language = nextLang;
      if (mode === 'browser') {
        closeLiveCaptionAiSession(room);
        room.captions.engine = 'browser';
      } else {
        await ensureLiveCaptionSession(room, nextLang);
      }
      broadcastLiveCaptions(room);
      res.json({
        ok: true,
        captions: serializeLiveCaptions(room),
        hasGeminiKey: hasGeminiApiKey(),
      });
      return;
    }
    if (action === 'push') {
      if (!room.broadcast.active) {
        res.status(409).json({ error: 'Broadcast is not active' });
        return;
      }
      room.captions.active = true;
      room.captions.sessionId = room.broadcast.sessionId;
      room.captions.language = nextLang;
      if (!room.captions.engine) {
        room.captions.engine = 'browser';
      }
      if (typeof interimText === 'string') {
        room.captions.interimText = interimText.replace(/\s+/g, ' ').trim().slice(0, 260);
      }
      if (typeof finalText === 'string' && finalText.trim()) {
        appendCaptionFinalText(room, finalText);
      }
      broadcastLiveCaptions(room);
      res.json({ ok: true, captions: serializeLiveCaptions(room) });
      return;
    }
    res.status(400).json({ error: 'Invalid caption action' });
  });

  app.post('/api/live/viewer-mute', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    const { userId, muted, all, roomId: bodyRoomId } = req.body as {
      userId?: string;
      muted?: boolean;
      all?: boolean;
      roomId?: unknown;
    };
    const roomId = normalizeLiveRoomId(bodyRoomId ?? req.query.roomId);
    if (!canHostLiveRoom(role, user.id, roomId)) {
      res.status(403).json({ error: 'Only authorized hosts can mute viewers' });
      return;
    }
    const room = getLiveRoom(roomId);
    if (all) {
      room.muteAllViewers = Boolean(muted);
      if (!room.muteAllViewers) {
        room.mutedUserIds.clear();
      } else {
        room.allowAllStage = false;
        room.stageAllowedUserIds.clear();
        for (const [peerId, v] of room.viewers.entries()) {
          if (v.stealth) continue;
          enqueueLiveSignal(room, peerId, {
            fromId: 'host',
            fromName: room.broadcast.hostName || 'Host',
            type: 'stage-stop',
          });
        }
      }
    } else if (userId) {
      if (muted) {
        room.mutedUserIds.add(userId);
        room.stageAllowedUserIds.delete(userId);
        for (const v of room.viewers.values()) {
          if (v.stealth) continue;
          if (v.userId === userId) {
            enqueueLiveSignal(room, v.id, {
              fromId: 'host',
              fromName: room.broadcast.hostName || 'Host',
              type: 'stage-stop',
            });
          }
        }
      } else {
        room.mutedUserIds.delete(userId);
      }
    }
    const roster = getUniqueViewerRoster(room);
    res.json({
      ok: true,
      muteAllViewers: room.muteAllViewers,
      allowAllStage: room.allowAllStage,
      viewers: roster.viewers,
      viewerCount: roster.count,
    });
  });

  app.post('/api/live/viewer-stage', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    const { userId, allowed, all, roomId: bodyRoomId } = req.body as {
      userId?: string;
      allowed?: boolean;
      all?: boolean;
      roomId?: unknown;
    };
    const roomId = normalizeLiveRoomId(bodyRoomId ?? req.query.roomId);
    if (!canHostLiveRoom(role, user.id, roomId)) {
      res.status(403).json({ error: 'Only authorized hosts can manage follower audio/video stage' });
      return;
    }
    const room = getLiveRoom(roomId);
    const nextAllowed = Boolean(allowed);
    if (all) {
      room.allowAllStage = nextAllowed;
      room.stageDeniedUserIds.clear();
      if (nextAllowed) {
        room.muteAllViewers = false;
        room.mutedUserIds.clear();
      } else {
        room.stageAllowedUserIds.clear();
        for (const [peerId, v] of room.viewers.entries()) {
          if (v.stealth) continue;
          enqueueLiveSignal(room, peerId, {
            fromId: 'host',
            fromName: room.broadcast.hostName || 'Host',
            type: 'stage-stop',
          });
        }
      }
    } else if (userId) {
      if (nextAllowed) {
        room.stageDeniedUserIds.delete(userId);
        room.mutedUserIds.delete(userId);
        room.stageAllowedUserIds.add(userId);
      } else {
        room.stageAllowedUserIds.delete(userId);
        if (room.allowAllStage) {
          room.stageDeniedUserIds.add(userId);
        }
        for (const v of room.viewers.values()) {
          if (v.stealth) continue;
          if (v.userId === userId) {
            enqueueLiveSignal(room, v.id, {
              fromId: 'host',
              fromName: room.broadcast.hostName || 'Host',
              type: 'stage-stop',
            });
          }
        }
      }
    }
    const roster = getUniqueViewerRoster(room);
    res.json({
      ok: true,
      muteAllViewers: room.muteAllViewers,
      allowAllStage: room.allowAllStage,
      viewers: roster.viewers,
      viewerCount: roster.count,
    });
  });

  app.post('/api/live/signal', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    const { fromId, toId, type, payload, fromPubKey, roomId: bodyRoomId, stealth } = req.body as {
      fromId?: string;
      toId?: string;
      type?: LiveSignalMsg['type'];
      payload?: unknown;
      fromPubKey?: unknown;
      roomId?: unknown;
      stealth?: unknown;
    };
    if (!fromId || !toId || !type) {
      res.status(400).json({ error: 'fromId, toId, and type required' });
      return;
    }
    const roomId = normalizeLiveRoomId(bodyRoomId ?? req.query.roomId);
    const room = getLiveRoom(roomId);
    const isStealth = (stealth === true || req.query.stealth === '1') && isStealthObserverRole(role);
    const db = loadDb();
    if (toId !== 'host') {
      if (!canHostLiveRoom(role, user.id, roomId)) {
        res.status(403).json({ error: 'Only authorized hosts can signal viewers' });
        return;
      }
    } else {
      if (!isRoomLiveFlagActive(db, room) || !room.broadcast.active) {
        res.json({ ok: false, hostActive: false });
        return;
      }
      if ((type === 'stage-offer' || type === 'stage-ice') && !isViewerStageAllowed(room, user.id)) {
        res.status(403).json({ error: 'Host has not allowed follower audio/video' });
        return;
      }
      if (isStealth) {
        // Stealth observers monitor silently via relay/WS without signaling viewer-join or presence to the Ustaz
        room.viewers.set(fromId, {
          id: fromId,
          userId: user.id,
          name: user.full_name || user.email,
          role,
          lastSeen: Date.now(),
          stealth: true,
        });
        res.json({ ok: true, hostActive: room.broadcast.active });
        return;
      }
      if (type === 'viewer-leave') {
        room.viewers.delete(fromId);
        room.signals.delete(fromId);
      } else {
        room.viewers.set(fromId, {
          id: fromId,
          userId: user.id,
          name: user.full_name || user.email,
          role,
          lastSeen: Date.now(),
        });
      }
    }
    const hasExplicitPubKey = Object.prototype.hasOwnProperty.call(req.body ?? {}, 'fromPubKey');
    const cleanPubKey = isValidEcPublicJwk(fromPubKey)
      ? sanitizeEcPublicJwk(fromPubKey)
      : hasExplicitPubKey && fromPubKey === null
        ? undefined
        : db.e2eeKeys?.[user.id]?.public_key;
    enqueueLiveSignal(room, toId, {
      fromId: toId !== 'host' ? 'host' : fromId,
      fromUserId: user.id,
      fromName: user.full_name || user.email,
      fromPubKey: cleanPubKey,
      type,
      payload,
    });
    res.json({ ok: true, hostActive: room.broadcast.active });
  });

  app.get('/api/live/poll', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    const peerId = String(req.query.peerId ?? '').trim();
    if (!peerId) {
      res.status(400).json({ error: 'peerId required' });
      return;
    }
    const roomId = normalizeLiveRoomId(req.query.roomId);
    const isStealth = req.query.stealth === '1' && isStealthObserverRole(role);
    const room = getLiveRoom(roomId);
    const db = loadDb();
    const relayAvailable = Boolean(room.broadcast.active && room.relay.initChunk && room.relay.chunks.length > 0);
    if (peerId === 'host') {
      if (!canHostLiveRoom(role, user.id, roomId)) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
      if (room.broadcast.active) {
        room.broadcast.hostHeartbeat = Date.now();
      }
      pruneLiveBroadcastState(room);
      const signals = room.signals.get('host') ?? [];
      room.signals.set('host', []);
      const roster = getUniqueViewerRoster(room);
      res.json({
        roomId,
        signals,
        hostActive: room.broadcast.active,
        sessionId: room.broadcast.sessionId,
        hostPubKey: room.broadcast.hostPubKey,
        hostFingerprint: room.broadcast.hostFingerprint,
        mode: room.broadcast.mode,
        quality: room.broadcast.quality,
        hostMicMuted: room.broadcast.hostMicMuted,
        startedAt: room.broadcast.startedAt,
        relayAvailable,
        relaySessionId: room.relay.sessionId,
        relayMimeType: room.relay.mimeType,
        relayEpoch: room.relay.epoch,
        relayNeedKeyframe: room.relay.needKeyframe,
        universalRelayRequested: room.broadcast.active && Date.now() < room.universalRelay.requestedUntil,
        viewerCount: roster.count,
        viewers: roster.viewers,
        muteAllViewers: room.muteAllViewers,
        allowAllStage: room.allowAllStage,
        annotations: room.annotations,
        annotationRevision: room.annotationRev,
        activePoll: serializeLivePoll(room.activePoll, user.id),
        captions: serializeLiveCaptions(room),
      });
      return;
    }

    pruneLiveBroadcastState(room);
    if (!isRoomLiveFlagActive(db, room)) {
      res.json({
        roomId,
        signals: [],
        hostActive: false,
        sessionId: '',
        hostName: '',
        hostPubKey: null,
        hostFingerprint: '',
        mode: 'camera',
        quality: 'hd',
        hostMicMuted: false,
        startedAt: 0,
        relayAvailable: false,
        relaySessionId: '',
        relayMimeType: '',
        relayEpoch: 0,
        universalRelayAvailable: false,
        viewerCount: 0,
        annotations: [],
        annotationRevision: room.annotationRev,
        activePoll: serializeLivePoll(room.activePoll, user.id),
        captions: serializeLiveCaptions(room),
        viewerMuted: room.muteAllViewers || room.mutedUserIds.has(user.id),
        viewerStageAllowed: false,
      });
      return;
    }

    room.viewers.set(peerId, {
      id: peerId,
      userId: user.id,
      name: user.full_name || user.email,
      role,
      lastSeen: Date.now(),
      stealth: isStealth,
    });
    const signals = room.signals.get(peerId) ?? [];
    room.signals.set(peerId, []);
    const roster = getUniqueViewerRoster(room);
    res.json({
      roomId,
      signals,
      hostActive: room.broadcast.active,
      isSelfHost: room.broadcast.active && user.id === room.broadcast.hostUserId,
      sessionId: room.broadcast.sessionId,
      hostName: room.broadcast.hostName,
      hostPubKey: room.broadcast.hostPubKey,
      hostFingerprint: room.broadcast.hostFingerprint,
      mode: room.broadcast.mode,
      quality: room.broadcast.quality,
      hostMicMuted: room.broadcast.hostMicMuted,
      startedAt: room.broadcast.startedAt,
      relayAvailable: Boolean(room.broadcast.active && room.relay.initChunk && room.relay.chunks.length > 0),
      relaySessionId: room.relay.sessionId,
      relayMimeType: room.relay.mimeType,
      relayEpoch: room.relay.epoch,
      universalRelayAvailable: Boolean(
        room.broadcast.active &&
          (room.universalRelay.frameSeq > 0 || room.universalRelay.audioChunks.length > 0)
      ),
      viewerCount: roster.count,
      annotations: room.annotations,
      annotationRevision: room.annotationRev,
      activePoll: serializeLivePoll(room.activePoll, user.id),
      captions: serializeLiveCaptions(room),
      viewerMuted: room.muteAllViewers || room.mutedUserIds.has(user.id),
      viewerStageAllowed: !isStealth && room.broadcast.active && isViewerStageAllowed(room, user.id),
    });
  });

  const isGuestPeerId = (raw: string): boolean => /^guest-[a-zA-Z0-9_-]{4,64}$/.test(raw);

  app.get('/api/live/public/poll', (req, res) => {
    const peerId = String(req.query.peerId ?? 'preview').trim();
    const isGuest = isGuestPeerId(peerId);
    const roomId = normalizeLiveRoomId(req.query.roomId);
    const hostKey = req.query.hostKey;
    const isHostPoll = peerId === 'host' && roomId !== 'main' && verifyLiveHostKey(roomId, hostKey);
    if (!isGuest && peerId !== 'preview' && !isHostPoll) {
      res.status(400).json({ error: 'Invalid peerId' });
      return;
    }

    const room = getLiveRoom(roomId);
    const db = loadDb();
    pruneLiveBroadcastState(room);
    const roomIsLive = isRoomLiveFlagActive(db, room);
    const publicStream = roomId === 'main'
      ? {
          title_en: db.liveStream.title_en,
          title_am: db.liveStream.title_am,
          embed_url: db.liveStream.is_live ? db.liveStream.embed_url ?? '' : '',
          is_live: db.liveStream.is_live,
          updated_at: db.liveStream.updated_at,
        }
      : {
          title_en: room.title,
          title_am: room.title,
          embed_url: '',
          is_live: roomIsLive,
          updated_at: new Date().toISOString(),
        };

    if (isHostPoll) {
      if (room.broadcast.active) room.broadcast.hostHeartbeat = Date.now();
      const hostSignals = room.signals.get('host') ?? [];
      room.signals.set('host', []);
      const roster = getUniqueViewerRoster(room);
      res.json({
        roomId,
        liveStream: publicStream,
        signals: hostSignals,
        hostActive: room.broadcast.active,
        sessionId: room.broadcast.sessionId,
        hostName: room.broadcast.hostName,
        mode: room.broadcast.mode,
        quality: room.broadcast.quality,
        hostMicMuted: room.broadcast.hostMicMuted,
        startedAt: room.broadcast.startedAt,
        relayAvailable: Boolean(room.broadcast.active && room.relay.initChunk && room.relay.chunks.length > 0),
        relaySessionId: room.relay.sessionId,
        relayMimeType: room.relay.mimeType,
        relayEpoch: room.relay.epoch,
        universalRelayRequested: room.broadcast.active && Date.now() < room.universalRelay.requestedUntil,
        viewerCount: roster.count,
        viewers: roster.viewers,
        annotations: room.annotations,
        annotationRevision: room.annotationRev,
        activePoll: serializeLivePoll(room.activePoll, 'host'),
        captions: serializeLiveCaptions(room),
      });
      return;
    }

    if (!roomIsLive) {
      res.json({
        roomId,
        liveStream: publicStream,
        signals: [],
        hostActive: false,
        sessionId: '',
        hostName: '',
        mode: 'camera',
        quality: 'hd',
        hostMicMuted: false,
        startedAt: 0,
        relayAvailable: false,
        relaySessionId: '',
        relayMimeType: '',
        relayEpoch: 0,
        universalRelayAvailable: false,
        viewerCount: 0,
        annotations: [],
        annotationRevision: room.annotationRev,
        activePoll: serializeLivePoll(room.activePoll, isGuest ? peerId : 'guest'),
        captions: serializeLiveCaptions(room),
      });
      return;
    }

    const rawGuestName = typeof req.query.name === 'string' ? req.query.name.trim().slice(0, 64) : '';
    const guestDisplayName = rawGuestName || 'Guest Viewer';
    if (isGuest) {
      room.viewers.set(peerId, {
        id: peerId,
        userId: peerId,
        name: guestDisplayName,
        role: 'student',
        lastSeen: Date.now(),
      });
    }

    const signals = isGuest ? (room.signals.get(peerId) ?? []) : [];
    if (isGuest) {
      room.signals.set(peerId, []);
    }
    const roster = getUniqueViewerRoster(room);
    res.json({
      roomId,
      liveStream: publicStream,
      signals,
      hostActive: room.broadcast.active,
      sessionId: room.broadcast.sessionId,
      hostName: room.broadcast.hostName,
      mode: room.broadcast.mode,
      quality: room.broadcast.quality,
      hostMicMuted: room.broadcast.hostMicMuted,
      startedAt: room.broadcast.startedAt,
      relayAvailable: Boolean(room.broadcast.active && room.relay.initChunk && room.relay.chunks.length > 0),
      relaySessionId: room.relay.sessionId,
      relayMimeType: room.relay.mimeType,
      relayEpoch: room.relay.epoch,
      universalRelayAvailable: Boolean(
        room.broadcast.active &&
          (room.universalRelay.frameSeq > 0 || room.universalRelay.audioChunks.length > 0)
      ),
      viewerCount: roster.count,
      annotations: room.annotations,
      annotationRevision: room.annotationRev,
      activePoll: serializeLivePoll(room.activePoll, isGuest ? peerId : 'guest'),
      captions: serializeLiveCaptions(room),
    });
  });

  app.post('/api/live/public/signal', (req, res) => {
    const { fromId, toId, type, payload, roomId: bodyRoomId, guestName, hostKey } = (req.body ?? {}) as {
      fromId?: string;
      toId?: string;
      type?: LiveSignalMsg['type'];
      payload?: unknown;
      roomId?: unknown;
      guestName?: unknown;
      hostKey?: unknown;
    };
    const roomId = normalizeLiveRoomId(bodyRoomId ?? req.query.roomId);
    const room = getLiveRoom(roomId);
    const isHostKeySender = fromId === 'host' && roomId !== 'main' && verifyLiveHostKey(roomId, hostKey);
    if (isHostKeySender && toId && toId !== 'host') {
      enqueueLiveSignal(room, toId, {
        fromId: 'host',
        fromUserId: `keyhost-${roomId}`,
        fromName: room.broadcast.hostName || 'Ustaz',
        type: type!,
        payload,
      });
      res.json({ ok: true, hostActive: room.broadcast.active });
      return;
    }

    if (!fromId || !isGuestPeerId(fromId) || toId !== 'host') {
      res.status(400).json({ error: 'Invalid guest signal target' });
      return;
    }
    if (type !== 'viewer-join' && type !== 'answer' && type !== 'ice' && type !== 'viewer-leave') {
      res.status(403).json({ error: 'Unsupported guest signal type' });
      return;
    }

    const db = loadDb();
    if (!isRoomLiveFlagActive(db, room) || !room.broadcast.active) {
      res.json({ ok: false, hostActive: false });
      return;
    }

    const cleanName = typeof guestName === 'string' && guestName.trim() ? guestName.trim().slice(0, 64) : 'Guest Viewer';
    if (type === 'viewer-leave') {
      room.viewers.delete(fromId);
      room.signals.delete(fromId);
    } else {
      room.viewers.set(fromId, {
        id: fromId,
        userId: fromId,
        name: cleanName,
        role: 'student',
        lastSeen: Date.now(),
      });
    }

    enqueueLiveSignal(room, 'host', {
      fromId,
      fromUserId: fromId,
      fromName: cleanName,
      fromPubKey: undefined,
      type,
      payload,
    });
    res.json({ ok: true, hostActive: room.broadcast.active });
  });

  app.post(
    '/api/live/public/relay/chunk',
    express.raw({ type: 'application/octet-stream', limit: '8mb' }),
    (req, res) => {
      const roomId = normalizeLiveRoomId(req.query.roomId);
      const hostKey = req.query.hostKey;
      if (roomId === 'main' || !verifyLiveHostKey(roomId, hostKey)) {
        res.status(403).json({ error: 'Invalid class host key' });
        return;
      }
      const room = getLiveRoom(roomId);
      if (!room.broadcast.active) {
        res.status(409).json({ error: 'Broadcast is not active' });
        return;
      }
      const sessionId = String(req.query.sessionId ?? '').trim();
      const seq = Number(req.query.seq);
      const mimeType = String(req.query.mimeType ?? 'video/webm').trim().slice(0, 120);
      if (!sessionId || sessionId !== room.broadcast.sessionId || !Number.isInteger(seq) || seq < 0) {
        res.status(409).json({ error: 'Invalid or stale relay session' });
        return;
      }
      const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (bodyBuf.length === 0) {
        res.status(400).json({ error: 'Empty chunk' });
        return;
      }
      room.broadcast.hostHeartbeat = Date.now();
      if (room.relay.sessionId !== sessionId || seq === 0) {
        room.relay.sessionId = sessionId;
        room.relay.mimeType = mimeType;
        if (seq === 0) {
          room.relay.initChunk = bodyBuf;
          room.relay.chunks = [];
          room.relay.epoch += 1;
          room.relay.needKeyframe = false;
          room.relay.lastResetAt = Date.now();
        }
      }
      if (seq > 0) {
        room.relay.chunks.push({ seq, data: bodyBuf, ts: Date.now() });
        if (room.relay.chunks.length > 12) {
          room.relay.chunks.splice(0, room.relay.chunks.length - 12);
        }
      }
      pushRelayChunkToWsViewers(room, sessionId, seq, bodyBuf);
      res.json({ ok: true, seq, epoch: room.relay.epoch });
    }
  );

  app.get('/api/live/public/relay/pull', (req, res) => {
    const roomId = normalizeLiveRoomId(req.query.roomId);
    const room = getLiveRoom(roomId);
    const db = loadDb();
    pruneLiveBroadcastState(room);
    if (!isRoomLiveFlagActive(db, room) || !room.broadcast.active || !room.relay.initChunk) {
      res.json({
        active: false,
        sessionId: '',
        epoch: 0,
        mimeType: '',
        latestSeq: -1,
        needKeyframe: false,
        chunks: [],
      });
      return;
    }
    const peerId = String(req.query.peerId ?? '').trim();
    const rawGuestName = typeof req.query.name === 'string' ? req.query.name.trim().slice(0, 64) : '';
    if (isGuestPeerId(peerId)) {
      room.viewers.set(peerId, {
        id: peerId,
        userId: peerId,
        name: rawGuestName || 'Guest Viewer',
        role: 'student',
        lastSeen: Date.now(),
      });
    }
    const reqSession = String(req.query.sessionId ?? '').trim();
    const afterSeq = Number(req.query.afterSeq ?? -1);
    const reqEpochRaw = req.query.epoch !== undefined ? Number(req.query.epoch) : -1;
    const epochMismatch =
      Number.isFinite(reqEpochRaw) && reqEpochRaw >= 0 && reqEpochRaw !== room.relay.epoch;
    const isFreshStart =
      !Number.isFinite(afterSeq) ||
      afterSeq < 0 ||
      reqSession !== room.relay.sessionId ||
      epochMismatch;
    const latestSeq = room.relay.chunks.length > 0 ? room.relay.chunks[room.relay.chunks.length - 1].seq : 0;

    if (isFreshStart) {
      if (room.relay.chunks.length > 3 && Date.now() - room.relay.lastResetAt > 4000) {
        room.relay.needKeyframe = true;
        notifyHostRelayNeedKeyframe(room);
      }
      const tailChunks = room.relay.chunks.slice(-1).map((c) => ({
        seq: c.seq,
        b64: c.data.toString('base64'),
      }));
      res.json({
        active: true,
        sessionId: room.relay.sessionId,
        epoch: room.relay.epoch,
        mimeType: room.relay.mimeType,
        latestSeq,
        needKeyframe: room.relay.needKeyframe,
        initB64: room.relay.initChunk.toString('base64'),
        chunks: tailChunks,
      });
      return;
    }

    const nextChunks = room.relay.chunks
      .filter((c) => c.seq > afterSeq)
      .map((c) => ({ seq: c.seq, b64: c.data.toString('base64') }));

    res.json({
      active: true,
      sessionId: room.relay.sessionId,
      epoch: room.relay.epoch,
      mimeType: room.relay.mimeType,
      latestSeq,
      needKeyframe: room.relay.needKeyframe,
      chunks: nextChunks,
    });
  });

  app.post('/api/live/public/relay/av', express.json({ limit: '4mb' }), (req, res) => {
    const {
      roomId: bodyRoomId,
      hostKey,
      sessionId,
      frameB64,
      frameMime,
      audioPcmB64,
      sampleRate,
    } = (req.body ?? {}) as {
      roomId?: unknown;
      hostKey?: unknown;
      sessionId?: unknown;
      frameB64?: unknown;
      frameMime?: unknown;
      audioPcmB64?: unknown;
      sampleRate?: unknown;
    };
    const roomId = normalizeLiveRoomId(bodyRoomId ?? req.query.roomId);
    if (roomId === 'main' || !verifyLiveHostKey(roomId, hostKey)) {
      res.status(403).json({ error: 'Invalid class host key' });
      return;
    }
    const room = getLiveRoom(roomId);
    if (!room.broadcast.active) {
      res.status(409).json({ error: 'Broadcast is not active' });
      return;
    }
    const sid = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (!sid || sid !== room.broadcast.sessionId) {
      res.status(409).json({ error: 'Stale AV relay session' });
      return;
    }
    if (room.universalRelay.sessionId !== sid) {
      room.universalRelay.sessionId = sid;
      room.universalRelay.frameSeq = 0;
      room.universalRelay.frameB64 = '';
      room.universalRelay.frameMime = 'image/jpeg';
      room.universalRelay.frameTs = 0;
      room.universalRelay.audioSeq = 0;
      room.universalRelay.audioChunks = [];
    }
    room.broadcast.hostHeartbeat = Date.now();
    const b64Regex = /^[A-Za-z0-9+/=]+$/;
    if (typeof frameB64 === 'string' && frameB64.length > 0 && frameB64.length <= 750_000 && b64Regex.test(frameB64)) {
      const allowedMime =
        frameMime === 'image/webp' || frameMime === 'image/png' ? frameMime : 'image/jpeg';
      room.universalRelay.frameSeq += 1;
      room.universalRelay.frameB64 = frameB64;
      room.universalRelay.frameMime = allowedMime;
      room.universalRelay.frameTs = Date.now();
    }
    let latestAudio: { seq: number; sampleRate: number; b64: string } | undefined;
    if (
      typeof audioPcmB64 === 'string' &&
      audioPcmB64.length > 0 &&
      audioPcmB64.length <= 140_000 &&
      b64Regex.test(audioPcmB64)
    ) {
      const srNum = Number(sampleRate);
      const safeRate =
        Number.isFinite(srNum) && srNum >= 8000 && srNum <= 48000 ? Math.round(srNum) : 16000;
      room.universalRelay.audioSeq += 1;
      room.universalRelay.audioChunks.push({
        seq: room.universalRelay.audioSeq,
        sampleRate: safeRate,
        b64: audioPcmB64,
        ts: Date.now(),
      });
      if (room.universalRelay.audioChunks.length > 10) {
        room.universalRelay.audioChunks.splice(0, room.universalRelay.audioChunks.length - 10);
      }
      latestAudio = {
        seq: room.universalRelay.audioSeq,
        sampleRate: safeRate,
        b64: audioPcmB64,
      };
    }
    broadcastToLiveViewers(
      room,
      {
        type: 'av-frame',
        sessionId: sid,
        mode: room.broadcast.mode,
        frameSeq: room.universalRelay.frameSeq,
        frameMime: room.universalRelay.frameMime,
        ...(typeof frameB64 === 'string' && frameB64.length > 0 ? { frameB64 } : {}),
        latestAudioSeq: room.universalRelay.audioSeq,
        ...(latestAudio ? { audioChunk: latestAudio } : {}),
      },
      { avOnly: true }
    );
    res.json({ ok: true });
  });

  app.get('/api/live/public/relay/av', (req, res) => {
    const roomId = normalizeLiveRoomId(req.query.roomId);
    const room = getLiveRoom(roomId);
    const db = loadDb();
    pruneLiveBroadcastState(room);
    if (!isRoomLiveFlagActive(db, room) || !room.broadcast.active) {
      res.json({
        active: false,
        sessionId: '',
        mode: 'camera',
        frameSeq: 0,
        frameMime: 'image/jpeg',
        latestAudioSeq: 0,
        audioChunks: [],
      });
      return;
    }
    const peerId = String(req.query.peerId ?? '').trim();
    const rawGuestName = typeof req.query.name === 'string' ? req.query.name.trim().slice(0, 64) : '';
    if (isGuestPeerId(peerId)) {
      room.viewers.set(peerId, {
        id: peerId,
        userId: peerId,
        name: rawGuestName || 'Guest Viewer',
        role: 'student',
        lastSeen: Date.now(),
      });
    }
    room.universalRelay.requestedUntil = Date.now() + 12_000;
    notifyHostAvDemand(room);
    const reqSession = String(req.query.sessionId ?? '').trim();
    const afterFrameSeq = Number(req.query.afterFrameSeq ?? 0);
    const afterAudioSeq = Number(req.query.afterAudioSeq ?? -1);
    const sid = room.universalRelay.sessionId || room.broadcast.sessionId;
    const isFreshSession = reqSession !== sid;
    const sendFrame =
      Boolean(room.universalRelay.frameB64) &&
      (isFreshSession || !Number.isFinite(afterFrameSeq) || room.universalRelay.frameSeq > afterFrameSeq);
    const isFreshAudio =
      isFreshSession || !Number.isFinite(afterAudioSeq) || afterAudioSeq < 0;
    const audioChunks = (
      isFreshAudio
        ? room.universalRelay.audioChunks.slice(-1)
        : room.universalRelay.audioChunks.filter((c) => c.seq > afterAudioSeq)
    ).map((c) => ({ seq: c.seq, sampleRate: c.sampleRate, b64: c.b64 }));

    res.json({
      active: true,
      sessionId: sid,
      mode: room.broadcast.mode,
      frameSeq: room.universalRelay.frameSeq,
      frameMime: room.universalRelay.frameMime,
      ...(sendFrame ? { frameB64: room.universalRelay.frameB64 } : {}),
      latestAudioSeq: room.universalRelay.audioSeq,
      audioChunks,
    });
  });

  // =========================================================================
  // Public Website Showcase, Blog, Media, Testimonials & Registration APIs
  // =========================================================================
  function buildPublicSitePayload(db: ReturnType<typeof loadDb>, req?: Request) {
    const mainRoom = getLiveRoom('main');
    pruneLiveBroadcastState(mainRoom);
    return {
      centerProfile: db.centerProfile,
      publicAppUrl: getServerPublicAppUrl(db, req),
      showAdminFooterLink: true,
      blogPosts: [...(db.blogPosts ?? [])]
        .filter((p) => p.status === 'published')
        .sort((a, b) => (a.published_at < b.published_at ? 1 : -1)),
      mediaItems: [...(db.centerMedia ?? [])].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)),
      comments: [...(db.centerComments ?? [])]
        .filter((c) => c.status === 'approved')
        .sort((a, b) => (a.created_at < b.created_at ? 1 : -1)),
      courses: (db.courses ?? [])
        .filter((c) => c.is_active)
        .map((c) => ({
          id: c.id,
          title: c.title,
          level: c.level,
          description: c.description,
          monthly_fee_etb: c.monthly_fee_etb ?? 1500,
        })),
      liveStream: {
        title_en: db.liveStream.title_en,
        title_am: db.liveStream.title_am,
        is_live: db.liveStream.is_live,
        embed_url: db.liveStream.is_live ? db.liveStream.embed_url ?? '' : '',
        hostActive: mainRoom.broadcast.active,
        updated_at: db.liveStream.updated_at,
      },
    };
  }

  app.get('/api/public/live-stream', (req, res) => {
    const db = loadDb();
    const room = getLiveRoom(req.query.roomId);
    pruneLiveBroadcastState(room);
    const roster = getUniqueViewerRoster(room);
    const isMain = room.roomId === 'main';
    const roomLive = isMain ? Boolean(db.liveStream.is_live) : Boolean(room.broadcast.active);
    res.json({
      roomId: room.roomId,
      is_live: roomLive,
      title_en: isMain ? db.liveStream.title_en : room.title,
      title_am: isMain ? db.liveStream.title_am : room.title,
      embed_url: isMain && db.liveStream.is_live ? db.liveStream.embed_url ?? '' : '',
      viewerCount: roomLive ? roster.count : 0,
      hostActive: Boolean(roomLive && room.broadcast.active),
      updated_at: db.liveStream.updated_at,
    });
  });

  app.get('/api/public/site-bundle', (req, res) => {
    const db = loadDb();
    res.json(buildPublicSitePayload(db, req));
  });

  app.post('/api/public/safinat-assistant', async (req, res) => {
    const ipKey = req.ip || 'unknown';
    if (!checkPublicSubmissionRateLimit(`ai:${ipKey}`)) {
      res.status(429).json({
        error: 'Too many requests. Please wait a minute and try again.',
        code: 'AI_BUSY',
      });
      return;
    }
    const { question, chapterId, language, history } = (req.body ?? {}) as {
      question?: unknown;
      chapterId?: unknown;
      language?: unknown;
      history?: Array<{ role?: unknown; text?: unknown }>;
    };
    const cleanQ = typeof question === 'string' ? question.trim() : '';
    if (!cleanQ) {
      res.status(400).json({ error: 'Question is required' });
      return;
    }
    const cleanLang =
      language === 'am' || language === 'en' || language === 'ar' || language === 'auto'
        ? language
        : 'auto';
    const cleanChapter = typeof chapterId === 'string' ? chapterId.trim().slice(0, 60) : undefined;
    const cleanHistory = Array.isArray(history)
      ? history
          .filter(
            (h) =>
              h &&
              (h.role === 'user' || h.role === 'assistant') &&
              typeof h.text === 'string' &&
              h.text.trim()
          )
          .slice(-6)
          .map((h) => ({
            role: h.role as 'user' | 'assistant',
            text: String(h.text).trim().slice(0, 500),
          }))
      : [];

    const db = loadDb();
    const coursesSummary = (db.courses ?? [])
      .filter((c) => c.is_active)
      .slice(0, 10)
      .map((c) => `${c.title} (${c.level}, ${c.monthly_fee_etb ?? 1500} ETB/month)`)
      .join('; ');
    const profile = db.centerProfile;
    const centerAbout = profile
      ? `${profile.name_en} (${profile.name_am}) — ${profile.about_en}. Phone: ${profile.phone}, Email: ${profile.email}`
      : '';

    try {
      const result = await askSafinatAssistant({
        question: cleanQ,
        chapterId: cleanChapter,
        language: cleanLang,
        history: cleanHistory,
        coursesSummary,
        centerAbout,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const rawStatus = (err as Error & { status?: number }).status ?? 500;
      const status = rawStatus === 502 || rawStatus === 503 || rawStatus === 504 ? 429 : rawStatus === 403 ? 500 : rawStatus;
      const code = msg === 'AI_CREDITS' ? 'AI_CREDITS' : msg === 'AI_BUSY' ? 'AI_BUSY' : 'AI_ERROR';
      res.status(status).json({ error: msg, code });
    }
  });

  app.post('/api/public/center-assistant', async (req, res) => {
    const ipKey = req.ip || 'unknown';
    if (!checkPublicSubmissionRateLimit(`cbot:${ipKey}`)) {
      res.status(429).json({
        error: 'Too many requests. Please wait a moment and try again.',
        code: 'AI_BUSY',
      });
      return;
    }
    const { question, language, history } = (req.body ?? {}) as {
      question?: unknown;
      language?: unknown;
      history?: Array<{ role?: unknown; text?: unknown }>;
    };
    const cleanQ = typeof question === 'string' ? question.trim() : '';
    if (!cleanQ) {
      res.status(400).json({ error: 'Question is required' });
      return;
    }
    const cleanLang =
      language === 'am' || language === 'en' || language === 'ar' || language === 'auto'
        ? language
        : 'auto';
    const cleanHistory = Array.isArray(history)
      ? history
          .filter(
            (h) =>
              h &&
              (h.role === 'user' || h.role === 'assistant') &&
              typeof h.text === 'string' &&
              h.text.trim()
          )
          .slice(-6)
          .map((h) => ({
            role: h.role as 'user' | 'assistant',
            text: String(h.text).trim().slice(0, 400),
          }))
      : [];

    const db = loadDb();
    const coursesSummary = (db.courses ?? [])
      .filter((c) => c.is_active)
      .slice(0, 10)
      .map((c) => `${c.title} (${c.level}, ${c.monthly_fee_etb ?? 1500} ETB/mo)`)
      .join('; ');

    try {
      const result = await askCenterAssistant({
        question: cleanQ,
        language: cleanLang,
        history: cleanHistory,
        centerProfile: db.centerProfile,
        coursesSummary,
        isLiveNow: Boolean(db.liveStream?.is_live),
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = safeAiHttpStatus((err as Error & { status?: number }).status);
      res.status(status).json({ error: msg, code: msg === 'AI_BUSY' ? 'AI_BUSY' : 'AI_ERROR' });
    }
  });

  function safeAiHttpStatus(rawStatus?: number): number {
    const s = typeof rawStatus === 'number' ? rawStatus : 500;
    // Upstream Nginx rewrites 502/503/504 -> 200 /warmup.html and 403 -> /forbidden.html
    if (s === 502 || s === 503 || s === 504) return 429;
    if (s === 403) return 500;
    return s;
  }

  // ---------------------------------------------------------------------------
  // Quran for All (ቁርአን ለሁሉም): Mushaf Pages, 10 Qaris, Bookmarks, Recitation Check & 3x Daily Study Voice Caller
  // ---------------------------------------------------------------------------
  app.get('/api/quran/meta', async (_req, res) => {
    try {
      const meta = await getQuranMeta();
      res.json({ reciters: QURAN_RECITERS, ...meta });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to load Quran metadata',
        reciters: QURAN_RECITERS,
      });
    }
  });

  app.get('/api/quran/page/:page', async (req, res) => {
    const num = Number(req.params.page);
    if (!Number.isFinite(num) || num < 1 || num > 604) {
      res.status(400).json({ error: 'Page must be between 1 and 604' });
      return;
    }
    try {
      const payload = await getQuranPage(num);
      res.json(payload);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to load Quran page',
      });
    }
  });

  app.get('/api/quran/bookmark', (req, res) => {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const db = loadDb();
    const resolved = resolveSessionFromToken(db, token);
    const rawKey = typeof req.query.learnerKey === 'string' ? req.query.learnerKey.trim() : '';
    const key = resolved?.user?.id ? `user:${resolved.user.id}` : rawKey ? `guest:${rawKey.slice(0, 80)}` : '';
    if (!key) {
      res.json({ bookmark: null });
      return;
    }
    res.json({ bookmark: db.quranBookmarks[key] ?? null });
  });

  app.post('/api/quran/bookmark', (req, res) => {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const db = loadDb();
    const resolved = resolveSessionFromToken(db, token);
    const body = (req.body ?? {}) as Partial<QuranBookmark> & { learnerKey?: string };
    const rawKey = typeof body.learnerKey === 'string' ? body.learnerKey.trim() : '';
    const key = resolved?.user?.id ? `user:${resolved.user.id}` : rawKey ? `guest:${rawKey.slice(0, 80)}` : '';
    if (!key) {
      res.status(400).json({ error: 'learnerKey is required' });
      return;
    }
    const pageNum = Math.max(1, Math.min(604, Math.floor(Number(body.page_number) || 1)));
    const surahNum = Math.max(1, Math.min(114, Math.floor(Number(body.surah_number) || 1)));
    const ayahNum = Math.max(1, Math.min(286, Math.floor(Number(body.ayah_number) || 1)));
    const repeatCount = Math.max(7, Math.min(99, Math.floor(Number(body.repeat_count) || 7)));
    const reciterId = QURAN_RECITERS.some((r) => r.id === body.reciter_id)
      ? String(body.reciter_id)
      : QURAN_RECITERS[0].id;

    const bookmark: QuranBookmark = {
      learner_key: key,
      student_name: (body.student_name ?? '').trim().slice(0, 100) || undefined,
      surah_number: surahNum,
      surah_name_ar: String(body.surah_name_ar ?? '').slice(0, 80),
      surah_name_en: String(body.surah_name_en ?? '').slice(0, 80),
      ayah_number: ayahNum,
      page_number: pageNum,
      reciter_id: reciterId,
      repeat_count: repeatCount,
      note: (body.note ?? '').trim().slice(0, 200) || undefined,
      updated_at: new Date().toISOString(),
    };
    db.quranBookmarks[key] = bookmark;
    saveDb();
    res.json({ ok: true, bookmark });
  });

  app.get('/api/quran/schedules', (_req, res) => {
    const db = loadDb();
    res.json({ schedules: db.quranStudySchedules ?? [] });
  });

  app.post('/api/quran/schedules', (req, res) => {
    const ipKey = req.ip || 'unknown';
    if (!checkPublicSubmissionRateLimit(`qsch:${ipKey}`)) {
      res.status(429).json({ error: 'Too many requests. Please wait a moment.' });
      return;
    }
    const body = (req.body ?? {}) as {
      id?: string;
      student_id?: string | null;
      full_name?: string;
      phone?: string;
      times?: unknown;
      enabled?: unknown;
    };
    const cleanName = (body.full_name ?? '').trim().slice(0, 120);
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Student full name is required.' });
      return;
    }
    const rawTimes = Array.isArray(body.times) ? body.times : [];
    const fallbackTimes: [string, string, string] = ['06:30', '16:00', '20:00'];
    const parsedTimes: [string, string, string] = [0, 1, 2].map((idx) => {
      const candidate = typeof rawTimes[idx] === 'string' ? rawTimes[idx].trim() : '';
      return /^\d{2}:\d{2}$/.test(candidate) ? candidate : fallbackTimes[idx];
    }) as [string, string, string];

    const db = loadDb();
    const nowIso = new Date().toISOString();
    const existing = body.id
      ? db.quranStudySchedules.find((s) => s.id === body.id)
      : db.quranStudySchedules.find(
          (s) => s.full_name.trim().toLowerCase() === cleanName.toLowerCase()
        );

    if (existing) {
      existing.full_name = cleanName;
      existing.phone = (body.phone ?? existing.phone ?? '').trim().slice(0, 40);
      existing.times = parsedTimes;
      existing.enabled = body.enabled === undefined ? existing.enabled : Boolean(body.enabled);
      existing.updated_at = nowIso;
      saveDb();
      res.json({ ok: true, schedule: existing });
      return;
    }

    const created: QuranStudentSchedule = {
      id: makeId('qsch'),
      student_id: body.student_id ?? null,
      full_name: cleanName,
      phone: (body.phone ?? '').trim().slice(0, 40),
      times: parsedTimes,
      enabled: body.enabled === undefined ? true : Boolean(body.enabled),
      last_called_slots: {},
      created_at: nowIso,
      updated_at: nowIso,
    };
    db.quranStudySchedules.unshift(created);
    saveDb();
    res.status(201).json({ ok: true, schedule: created });
  });

  app.post('/api/quran/schedules/mark-called', (req, res) => {
    const body = (req.body ?? {}) as { id?: string; slotIndex?: number; localDate?: string };
    const id = (body.id ?? '').trim();
    const slotIdx = Math.max(0, Math.min(2, Math.floor(Number(body.slotIndex) || 0)));
    const localDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.localDate ?? ''))
      ? String(body.localDate)
      : new Date().toISOString().slice(0, 10);
    const db = loadDb();
    const item = db.quranStudySchedules.find((s) => s.id === id);
    if (!item) {
      res.status(404).json({ error: 'Schedule not found' });
      return;
    }
    if (!item.last_called_slots) item.last_called_slots = {};
    item.last_called_slots[`slot_${slotIdx}`] = localDate;
    saveDb();
    res.json({ ok: true });
  });

  app.get('/api/adhkar/reminders', (req, res) => {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const db = loadDb();
    const resolved = resolveSessionFromToken(db, token);
    const deviceKey =
      typeof req.query.device_key === 'string' ? req.query.device_key.trim().slice(0, 100) : '';
    const list = db.adhkarReminders ?? [];
    const match =
      (resolved?.user?.id
        ? list.find((r) => r.user_id === resolved.user.id)
        : undefined) ??
      (deviceKey ? list.find((r) => r.device_key === deviceKey) : undefined) ??
      null;
    res.json({ reminder: match });
  });

  app.post('/api/adhkar/reminders', (req, res) => {
    const ipKey = req.ip || 'unknown';
    if (!checkPublicSubmissionRateLimit(`adhkar:${ipKey}`)) {
      res.status(429).json({ error: 'Too many requests. Please wait a moment.' });
      return;
    }
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const db = loadDb();
    const resolved = resolveSessionFromToken(db, token);

    const body = (req.body ?? {}) as {
      device_key?: string;
      display_name?: string;
      morning_enabled?: unknown;
      morning_time?: string;
      evening_enabled?: unknown;
      evening_time?: string;
      voice_enabled?: unknown;
    };

    const deviceKey = (body.device_key ?? '').trim().slice(0, 100);
    if (!deviceKey && !resolved?.user?.id) {
      res.status(400).json({ error: 'device_key is required' });
      return;
    }

    const sanitizeTime = (val: unknown, fallback: string): string => {
      const s = typeof val === 'string' ? val.trim() : '';
      return /^\d{2}:\d{2}$/.test(s) ? s : fallback;
    };

    const nowIso = new Date().toISOString();
    const list = db.adhkarReminders ?? (db.adhkarReminders = []);
    const existing =
      (resolved?.user?.id ? list.find((r) => r.user_id === resolved.user.id) : undefined) ??
      (deviceKey ? list.find((r) => r.device_key === deviceKey) : undefined);

    const displayName = (body.display_name ?? resolved?.user?.full_name ?? '')
      .trim()
      .slice(0, 100);
    const morningEnabled =
      body.morning_enabled === undefined
        ? existing?.morning_enabled ?? true
        : Boolean(body.morning_enabled);
    const eveningEnabled =
      body.evening_enabled === undefined
        ? existing?.evening_enabled ?? true
        : Boolean(body.evening_enabled);
    const voiceEnabled =
      body.voice_enabled === undefined
        ? existing?.voice_enabled ?? true
        : Boolean(body.voice_enabled);
    const morningTime = sanitizeTime(body.morning_time, existing?.morning_time ?? '06:00');
    const eveningTime = sanitizeTime(body.evening_time, existing?.evening_time ?? '17:30');

    if (existing) {
      if (deviceKey) existing.device_key = deviceKey;
      if (resolved?.user?.id) existing.user_id = resolved.user.id;
      existing.display_name = displayName || existing.display_name;
      existing.morning_enabled = morningEnabled;
      existing.morning_time = morningTime;
      existing.evening_enabled = eveningEnabled;
      existing.evening_time = eveningTime;
      existing.voice_enabled = voiceEnabled;
      existing.updated_at = nowIso;
      saveDb();
      res.json({ ok: true, reminder: existing });
      return;
    }

    const created: AdhkarReminderConfig = {
      id: makeId('adhk'),
      device_key: deviceKey || `user-${resolved?.user?.id}`,
      user_id: resolved?.user?.id ?? null,
      display_name: displayName || undefined,
      morning_enabled: morningEnabled,
      morning_time: morningTime,
      evening_enabled: eveningEnabled,
      evening_time: eveningTime,
      voice_enabled: voiceEnabled,
      last_sent: {},
      created_at: nowIso,
      updated_at: nowIso,
    };
    list.unshift(created);
    saveDb();
    res.status(201).json({ ok: true, reminder: created });
  });

  // Direct uninterrupted Adhkar MP3 stream with local disk cache & HTTP 206 byte-range support
  const ADHKAR_STREAM_SOURCES: Record<string, { morning: string; evening: string }> = {
    afasy: {
      morning: 'https://archive.org/download/adkar_up_by_ayoub-islam/athkar_03.mp3',
      evening: 'https://archive.org/download/adkar_up_by_ayoub-islam/athkar_04.mp3',
    },
    ghamdi: {
      morning:
        'https://archive.org/download/adhkar-alsabah-walmasa/%D8%A3%D8%B0%D9%83%D8%A7%D8%B1%20%D8%A7%D9%84%D8%B5%D8%A8%D8%A7%D8%AD%20%D9%88%D8%A7%D9%84%D9%85%D8%B3%D8%A7%D8%A1%20%D8%A8%D8%B5%D9%88%D8%AA%20%D8%A7%D9%84%D8%B4%D9%8A%D8%AE%20%D8%B3%D8%B9%D8%AF%20%D8%A7%D9%84%D8%BA%D8%A7%D9%85%D8%AF%D9%8A.mp3',
      evening:
        'https://archive.org/download/adhkar-alsabah-walmasa/%D8%A3%D8%B0%D9%83%D8%A7%D8%B1%20%D8%A7%D9%84%D8%B5%D8%A8%D8%A7%D8%AD%20%D9%88%D8%A7%D9%84%D9%85%D8%B3%D8%A7%D8%A1%20%D8%A8%D8%B5%D9%88%D8%AA%20%D8%A7%D9%84%D8%B4%D9%8A%D8%AE%20%D8%B3%D8%B9%D8%AF%20%D8%A7%D9%84%D8%BA%D8%A7%D9%85%D8%AF%D9%8A.mp3',
    },
    muaiqly: {
      morning:
        'https://archive.org/download/adkar-sabah-maher-moaiqly/%D8%A3%D8%B0%D9%83%D8%A7%D8%B1%20%D8%A7%D9%84%D8%B5%D8%A8%D8%A7%D8%AD%20%D8%A8%D8%B5%D9%88%D8%AA%20%D8%A7%D9%84%D8%B4%D9%8A%D8%AE%20%D9%85%D8%A7%D9%87%D8%B1%20%D8%A7%D9%84%D9%85%D8%B9%D9%8A%D9%82%D9%84%D9%8A%20Adkar%20sabah%20Maher%20Moaiqly.mp3',
      evening: 'https://archive.org/download/adkar_up_by_ayoub-islam/athkar_06.mp3',
    },
    abbad: {
      morning: 'https://archive.org/download/adkar_up_by_ayoub-islam/athkar_05.mp3',
      evening: 'https://archive.org/download/adkar_up_by_ayoub-islam/athkar_06.mp3',
    },
    jibril: {
      morning: 'https://archive.org/download/adkar_up_by_ayoub-islam/athkar_07.mp3',
      evening: 'https://archive.org/download/adkar_up_by_ayoub-islam/athkar_08.mp3',
    },
  };
  const ADHKAR_MP3_CACHE_DIR = path.resolve(process.cwd(), 'data', 'adhkar-mp3-cache');
  const ADHKAR_ITEM_AUDIO_DIR = path.resolve(process.cwd(), 'data', 'adhkar-item-audio');
  const ADHKAR_ITEM_AUDIO_SOURCES: Record<string, string> = {
    'ayat-kursi': '75',
    'ikhlas-falaq-nas': '76',
    'asbahna-amsayna': '77',
    'allahumma-bika': '78',
    'sayyid-istighfar': '79',
    'allahumma-ushhiduka': '80',
    'allahumma-ma-asbaha': '81',
    'allahumma-afini': '82',
    'hasbiyallahu': '83',
    'allahumma-afwa-afiyah': '84',
    'alimul-ghayb': '85',
    'bismillah-la-yadurru': '86',
    'raditu-billahi': '87',
    'ya-hayyu-ya-qayyum': '88',
    'asbahna-rabbi-alamin': '89',
    'fitratil-islam': '90',
    'tasbih-100': '91',
    'tahlil-10': '92',
    'tahlil-100': '93',
    'subhanallahi-adada-khalqihi': '94',
    'ilman-nafian': '95',
    'istighfar-100': '96',
    'audhu-bikalimatillah': '97',
    'salawat-10': '98',
  };
  const adhkarCacheDownloads = new Set<string>();
  const ADHKAR_FETCH_UA = 'Mozilla/5.0 (compatible; AlFalahCenter/1.0)';

  function warmAdhkarMp3InBackground(
    key: string,
    url: string,
    targetDir: string,
    targetPath: string,
    minBytes = 100_000
  ): void {
    if (adhkarCacheDownloads.has(key)) return;
    adhkarCacheDownloads.add(key);
    void (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 45_000);
      try {
        fs.mkdirSync(targetDir, { recursive: true });
        const resp = await fetch(url, {
          redirect: 'follow',
          headers: { 'User-Agent': ADHKAR_FETCH_UA },
          signal: controller.signal,
        });
        if (!resp.ok || !resp.body) return;
        const arr = Buffer.from(await resp.arrayBuffer());
        if (arr.length < minBytes) return;
        const tmp = `${targetPath}.tmp-${process.pid}`;
        fs.writeFileSync(tmp, arr);
        fs.renameSync(tmp, targetPath);
      } catch {
        // leave uncached; client will still stream directly on next try
      } finally {
        clearTimeout(timer);
        adhkarCacheDownloads.delete(key);
      }
    })();
  }

  function sendLocalMp3WithRange(
    req: express.Request,
    res: express.Response,
    filePath: string,
    minBytes = 10_000
  ): boolean {
    if (!fs.existsSync(filePath)) return false;
    const stat = fs.statSync(filePath);
    if (stat.size <= minBytes) return false;
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=604800');
    const range = req.headers.range;
    if (range) {
      const match = /bytes=(\d*)-(\d*)/.exec(range);
      const start = match && match[1] ? Number(match[1]) : 0;
      const end = match && match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= stat.size) {
        res.status(416).setHeader('Content-Range', `bytes */${stat.size}`).end();
        return true;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
      res.setHeader('Content-Length', String(end - start + 1));
      if (req.method === 'HEAD') {
        res.end();
        return true;
      }
      fs.createReadStream(filePath, { start, end }).pipe(res);
      return true;
    }
    res.setHeader('Content-Length', String(stat.size));
    if (req.method === 'HEAD') {
      res.end();
      return true;
    }
    fs.createReadStream(filePath).pipe(res);
    return true;
  }

  async function proxyRemoteMp3Stream(
    req: express.Request,
    res: express.Response,
    urls: string[]
  ): Promise<void> {
    const reqRange = typeof req.headers.range === 'string' ? req.headers.range : undefined;
    let clientClosed = false;
    let activeController: AbortController | null = null;
    const onClose = () => {
      clientClosed = true;
      try {
        activeController?.abort();
      } catch {
        // ignore abort error
      }
    };
    req.once('close', onClose);
    res.once('close', onClose);

    try {
      for (const candidateUrl of urls) {
        if (!candidateUrl || clientClosed) break;
        const controller = new AbortController();
        activeController = controller;
        const connectTimer = setTimeout(() => controller.abort(), 12_000);
        try {
          const upstreamHeaders: Record<string, string> = {
            'User-Agent': ADHKAR_FETCH_UA,
            Accept: 'audio/mpeg, audio/*;q=0.9, */*;q=0.1',
          };
          if (reqRange) {
            upstreamHeaders.Range = reqRange;
          }
          const resp = await fetch(candidateUrl, {
            method: req.method === 'HEAD' ? 'HEAD' : 'GET',
            redirect: 'follow',
            headers: upstreamHeaders,
            signal: controller.signal,
          });
          clearTimeout(connectTimer);
          if ((!resp.ok && resp.status !== 206) || (req.method !== 'HEAD' && !resp.body)) {
            await resp.body?.cancel().catch(() => {});
            continue;
          }
          if (clientClosed || res.headersSent) {
            await resp.body?.cancel().catch(() => {});
            return;
          }
          res.status(resp.status === 206 ? 206 : 200);
          const upstreamCt = resp.headers.get('content-type') || '';
          res.setHeader(
            'Content-Type',
            upstreamCt.startsWith('audio/') ? upstreamCt : 'audio/mpeg'
          );
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Cache-Control', 'public, max-age=3600');
          const contentLength = resp.headers.get('content-length');
          if (contentLength) res.setHeader('Content-Length', contentLength);
          const contentRange = resp.headers.get('content-range');
          if (contentRange) res.setHeader('Content-Range', contentRange);

          if (req.method === 'HEAD' || !resp.body) {
            res.end();
            return;
          }

          const reader = resp.body.getReader();
          while (!clientClosed) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.byteLength > 0 && !res.writableEnded) {
              const ok = res.write(Buffer.from(value));
              if (!ok) {
                await new Promise<void>((resolve) => {
                  const doneDrain = () => resolve();
                  res.once('drain', doneDrain);
                  res.once('close', doneDrain);
                });
              }
            }
          }
          if (!res.writableEnded) res.end();
          return;
        } catch {
          clearTimeout(connectTimer);
          // try next fallback URL
        }
      }
      if (!clientClosed && !res.headersSent) {
        res.status(502).json({ error: 'Unable to stream Adhkar audio right now' });
      }
    } finally {
      req.off('close', onClose);
      res.off('close', onClose);
    }
  }

  app.get('/api/adhkar/stream/:reciter/:period', (req, res) => {
    const reciter = String(req.params.reciter || '').trim().toLowerCase();
    const period = req.params.period === 'evening' ? 'evening' : req.params.period === 'morning' ? 'morning' : '';
    const entry = ADHKAR_STREAM_SOURCES[reciter];
    if (!entry || !period) {
      res.status(404).json({ error: 'Unknown Adhkar audio track' });
      return;
    }

    const cacheKey = `${reciter}-${period}`;
    const filePath = path.join(ADHKAR_MP3_CACHE_DIR, `${cacheKey}.mp3`);
    if (sendLocalMp3WithRange(req, res, filePath, 100_000)) return;

    const remoteUrl = entry[period];
    const fallbackUrl =
      reciter !== 'afasy'
        ? ADHKAR_STREAM_SOURCES.afasy[period]
        : 'https://www.hisnmuslim.com/audio/ar/75.mp3';
    if (req.method === 'GET') {
      warmAdhkarMp3InBackground(cacheKey, remoteUrl, ADHKAR_MP3_CACHE_DIR, filePath, 100_000);
    }
    void proxyRemoteMp3Stream(req, res, [remoteUrl, fallbackUrl]);
  });

  app.get('/api/adhkar/item-audio/:itemId', (req, res) => {
    const itemId = String(req.params.itemId || '').trim().toLowerCase();
    const clipId = ADHKAR_ITEM_AUDIO_SOURCES[itemId];
    if (!clipId) {
      res.status(404).json({ error: 'Unknown Adhkar item audio' });
      return;
    }
    const filePath = path.join(ADHKAR_ITEM_AUDIO_DIR, `${clipId}.mp3`);
    if (sendLocalMp3WithRange(req, res, filePath, 10_000)) return;

    const remoteUrl = `https://www.hisnmuslim.com/audio/ar/${clipId}.mp3`;
    if (req.method === 'GET') {
      warmAdhkarMp3InBackground(`item-${clipId}`, remoteUrl, ADHKAR_ITEM_AUDIO_DIR, filePath, 10_000);
    }
    void proxyRemoteMp3Stream(req, res, [remoteUrl]);
  });

  app.post('/api/adhkar/reminders/mark-sent', (req, res) => {
    const body = (req.body ?? {}) as { id?: string; period?: string; localDate?: string };
    const id = (body.id ?? '').trim();
    const period = body.period === 'evening' ? 'evening' : 'morning';
    const localDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.localDate ?? ''))
      ? String(body.localDate)
      : new Date().toISOString().slice(0, 10);
    const db = loadDb();
    const item = (db.adhkarReminders ?? []).find((r) => r.id === id);
    if (!item) {
      res.json({ ok: true });
      return;
    }
    if (!item.last_sent) item.last_sent = {};
    item.last_sent[period] = localDate;
    saveDb();
    res.json({ ok: true });
  });

  app.post('/api/quran/study-call-tts', async (req, res) => {
    const body = (req.body ?? {}) as {
      studentName?: string;
      slotLabel?: string;
      lang?: string;
    };
    const studentName = (body.studentName ?? '').trim().slice(0, 100);
    if (!studentName) {
      res.status(400).json({ error: 'studentName is required' });
      return;
    }
    const lang = body.lang === 'ar' || body.lang === 'en' || body.lang === 'am' ? body.lang : 'am';
    const slotLabel = (body.slotLabel ?? '').trim().slice(0, 40) || '1';
    try {
      const audio = await generateStudyCallSpeech({ studentName, slotLabel, lang });
      res.json(audio);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = safeAiHttpStatus((err as Error & { status?: number }).status);
      res.status(status).json({ error: msg });
    }
  });

  app.get('/api/quran/coach-clip', async (req, res) => {
    const rawKind = typeof req.query.kind === 'string' ? req.query.kind.trim() : 'ayah_skipped';
    const validKinds: CoachPresetKind[] = [
      'ayah_skipped',
      'phrase_skipped',
      'tajweed',
      'over3',
      'retry_please',
      'listen_correct',
      'start_practice',
      'nooraniya_rule',
      'nooraniya_skipped',
      'completed_next',
      'studio_promo',
    ];
    const kind: CoachPresetKind = (validKinds as string[]).includes(rawKind)
      ? (rawKind as CoachPresetKind)
      : 'ayah_skipped';
    const rawLang = typeof req.query.lang === 'string' ? req.query.lang.trim() : 'am';
    const lang = rawLang === 'ar' || rawLang === 'en' || rawLang === 'am' ? rawLang : 'am';
    const rawVoice = typeof req.query.voice === 'string' ? req.query.voice.trim() : 'Charon';
    const voice: CoachVoiceId =
      rawVoice === 'Fenrir' || rawVoice === 'Kore' || rawVoice === 'Charon' ? rawVoice : 'Charon';

    try {
      const clip = await getCoachPresetClip({ kind, lang, voice });
      const buf = Buffer.from(clip.audioBase64, 'base64');
      res.setHeader('Content-Type', clip.mimeType || 'audio/wav');
      res.setHeader('Content-Length', String(buf.length));
      res.setHeader('Cache-Control', 'public, max-age=604800');
      res.send(buf);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = safeAiHttpStatus((err as Error & { status?: number }).status);
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/quran/coach-tts', async (req, res) => {
    const ipKey = req.ip || 'unknown';
    if (!checkPublicSubmissionRateLimit(`qcoach:${ipKey}`)) {
      res.status(429).json({ error: 'Too many voice coach requests. Please wait a moment.' });
      return;
    }
    const body = (req.body ?? {}) as { text?: string; lang?: string; voice?: string; stylePreset?: string };
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 750) : '';
    if (!text) {
      res.status(400).json({ error: 'text is required' });
      return;
    }
    const lang = body.lang === 'ar' || body.lang === 'en' || body.lang === 'am' ? body.lang : 'am';
    const voice: CoachVoiceId =
      body.voice === 'Fenrir' || body.voice === 'Kore' || body.voice === 'Charon'
        ? body.voice
        : 'Charon';
    const stylePreset =
      body.stylePreset === 'madinah_adhkar'
        ? 'madinah_adhkar'
        : body.stylePreset === 'assistant'
          ? 'assistant'
          : 'coach';
    try {
      const audio = await generateQuranCoachSpeech({ text, lang, voice, stylePreset });
      res.json(audio);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = safeAiHttpStatus((err as Error & { status?: number }).status);
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/quran/check-recitation', express.json({ limit: '16mb' }), async (req, res) => {
    const ipKey = req.ip || 'unknown';
    if (!checkPublicSubmissionRateLimit(`qrec:${ipKey}`)) {
      res.status(429).json({ error: 'Too many recitation checks. Please wait a moment.' });
      return;
    }
    const body = (req.body ?? {}) as {
      audioBase64?: string;
      mimeType?: string;
      expectedArabic?: string;
      expectedTajweed?: string;
      ayahNumber?: number;
      followingAyahs?: Array<{ numberInSurah?: number; textClean?: string }>;
      isInProgress?: boolean;
      lang?: string;
    };
    const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    const expectedArabic = typeof body.expectedArabic === 'string' ? body.expectedArabic.trim() : '';
    if (!audioBase64 || !expectedArabic) {
      res.status(400).json({ error: 'audioBase64 and expectedArabic are required' });
      return;
    }
    const expectedTajweed =
      typeof body.expectedTajweed === 'string' ? body.expectedTajweed.trim().slice(0, 4000) : undefined;
    const ayahNumber =
      typeof body.ayahNumber === 'number' && Number.isFinite(body.ayahNumber) && body.ayahNumber > 0
        ? Math.floor(body.ayahNumber)
        : undefined;
    const followingAyahs = Array.isArray(body.followingAyahs)
      ? body.followingAyahs
          .filter((item) => item && typeof item.textClean === 'string' && item.textClean.trim().length > 0)
          .slice(0, 20)
          .map((item, idx) => ({
            numberInSurah:
              typeof item.numberInSurah === 'number' && Number.isFinite(item.numberInSurah)
                ? Math.floor(item.numberInSurah)
                : (ayahNumber ?? 1) + idx + 1,
            textClean: String(item.textClean).trim().slice(0, 1200),
          }))
      : undefined;

    const lang = body.lang === 'ar' || body.lang === 'en' || body.lang === 'am' ? body.lang : 'am';
    try {
      const result = await verifyQuranRecitationAudio({
        audioBase64,
        mimeType: body.mimeType || 'audio/webm',
        expectedArabic,
        expectedTajweed,
        ayahNumber,
        followingAyahs,
        isInProgress: Boolean(body.isInProgress),
        lang,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = safeAiHttpStatus((err as Error & { status?: number }).status);
      res.status(status).json({ error: msg });
    }
  });

  const nooraniyaAudioBurst = new Map<string, { count: number; resetAt: number }>();
  function checkNooraniyaAudioRateLimit(ipKey: string): boolean {
    const now = Date.now();
    const cur = nooraniyaAudioBurst.get(ipKey);
    if (!cur || now > cur.resetAt) {
      nooraniyaAudioBurst.set(ipKey, { count: 1, resetAt: now + 60_000 });
      return true;
    }
    if (cur.count >= 240) return false;
    cur.count += 1;
    return true;
  }

  app.get('/api/nooraniya/audio', async (req, res) => {
    const text = typeof req.query.text === 'string' ? req.query.text.trim().slice(0, 420) : '';
    const rawVoice = typeof req.query.voice === 'string' ? req.query.voice.trim() : 'Charon';
    const voice: NooraniyaVoiceId =
      rawVoice === 'Charon' ||
      rawVoice === 'Fenrir' ||
      rawVoice === 'Aoede' ||
      rawVoice === 'Zephyr' ||
      rawVoice === 'Kore'
        ? rawVoice
        : 'Charon';
    const mode: NooraniyaTimingMode = parseNooraniyaTimingMode(req.query.mode);
    const isPrewarmReq = req.query.prewarm === '1' || req.headers['x-nooraniya-prewarm'] === '1';
    const priority = isPrewarmReq ? 'low' : 'high';
    if (!text) {
      res.status(400).json({ error: 'text query param required' });
      return;
    }
    if (!isNooraniyaTileCached(text, voice, mode)) {
      const ipKey = req.ip || 'unknown';
      if (!checkNooraniyaAudioRateLimit(ipKey)) {
        res.status(429).json({ error: 'Too many uncached audio requests. Please wait a moment.' });
        return;
      }
    }
    try {
      const audio = await generateNooraniyaTileSpeech({ text, voice, mode, priority });
      const buf = Buffer.from(audio.audioBase64, 'base64');
      res.setHeader('Content-Type', audio.mimeType || 'audio/wav');
      res.setHeader('Content-Length', String(buf.length));
      res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
      res.send(buf);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = safeAiHttpStatus((err as Error & { status?: number }).status);
      res.status(status).json({ error: msg });
    }
  });

  app.get('/api/quran/phrase-audio', async (req, res) => {
    const rawText = typeof req.query.text === 'string' ? req.query.text : '';
    // Strip Quranic waqf stop marks that are silent annotations while preserving Arabic letters & harakat
    const text = rawText
      .replace(/[\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 320);
    if (!text) {
      res.status(400).json({ error: 'text query param required' });
      return;
    }
    const rawVoice = typeof req.query.voice === 'string' ? req.query.voice.trim() : 'Charon';
    const voice: NooraniyaVoiceId =
      rawVoice === 'Charon' ||
      rawVoice === 'Fenrir' ||
      rawVoice === 'Aoede' ||
      rawVoice === 'Zephyr' ||
      rawVoice === 'Kore'
        ? rawVoice
        : 'Charon';
    const isPrewarmReq = req.query.prewarm === '1';
    const priority = isPrewarmReq ? 'low' : 'high';

    if (!isNooraniyaTileCached(text, voice, 'tajweed')) {
      const ipKey = req.ip || 'unknown';
      if (!checkNooraniyaAudioRateLimit(ipKey)) {
        res.status(429).json({ error: 'Too many phrase audio requests. Please wait a moment.' });
        return;
      }
    }
    try {
      const audio = await generateNooraniyaTileSpeech({
        text,
        voice,
        mode: 'tajweed',
        priority,
      });
      const buf = Buffer.from(audio.audioBase64, 'base64');
      res.setHeader('Content-Type', audio.mimeType || 'audio/wav');
      res.setHeader('Content-Length', String(buf.length));
      res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
      res.send(buf);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = safeAiHttpStatus((err as Error & { status?: number }).status);
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/nooraniya/speak', async (req, res) => {
    const body = (req.body ?? {}) as { text?: string; voice?: string; mode?: string; prewarm?: boolean };
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 420) : '';
    const voice: NooraniyaVoiceId =
      body.voice === 'Charon' ||
      body.voice === 'Fenrir' ||
      body.voice === 'Aoede' ||
      body.voice === 'Zephyr' ||
      body.voice === 'Kore'
        ? body.voice
        : 'Charon';
    const mode: NooraniyaTimingMode = parseNooraniyaTimingMode(body.mode);
    const priority = body.prewarm ? 'low' : 'high';
    if (!text) {
      res.status(400).json({ error: 'text is required' });
      return;
    }
    if (!isNooraniyaTileCached(text, voice, mode)) {
      const ipKey = req.ip || 'unknown';
      if (!checkNooraniyaAudioRateLimit(ipKey)) {
        res.status(429).json({ error: 'Too many audio requests. Please wait a moment.' });
        return;
      }
    }
    try {
      const audio = await generateNooraniyaTileSpeech({ text, voice, mode, priority });
      res.json(audio);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = safeAiHttpStatus((err as Error & { status?: number }).status);
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/nooraniya/check-recitation', express.json({ limit: '16mb' }), async (req, res) => {
    const ipKey = req.ip || 'unknown';
    if (!checkPublicSubmissionRateLimit(`noorani-rec:${ipKey}`)) {
      res.status(429).json({ error: 'Too many recitation checks. Please wait a moment.' });
      return;
    }
    const body = (req.body ?? {}) as {
      audioBase64?: string;
      mimeType?: string;
      lessonTitle?: string;
      ruleFocus?: string;
      expectedArabic?: string;
      expectedPhonetic?: string;
      expectedSpelling?: string;
      readingMode?: string;
      followingItems?: Array<{ id?: string; arabic?: string; phonetic?: string }>;
      isInProgress?: boolean;
      lang?: string;
    };
    const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    const expectedArabic = typeof body.expectedArabic === 'string' ? body.expectedArabic.trim() : '';
    if (!audioBase64 || !expectedArabic) {
      res.status(400).json({ error: 'audioBase64 and expectedArabic are required' });
      return;
    }
    const followingItems = Array.isArray(body.followingItems)
      ? body.followingItems
          .filter((item) => item && typeof item.arabic === 'string' && item.arabic.trim().length > 0)
          .slice(0, 16)
          .map((item) => ({
            id: typeof item.id === 'string' ? item.id.slice(0, 40) : undefined,
            arabic: String(item.arabic).trim().slice(0, 120),
            phonetic: typeof item.phonetic === 'string' ? item.phonetic.trim().slice(0, 80) : undefined,
          }))
      : undefined;
    const lang = body.lang === 'ar' || body.lang === 'en' || body.lang === 'am' ? body.lang : 'am';
    try {
      const result = await verifyNooraniyaRecitationAudio({
        audioBase64,
        mimeType: body.mimeType || 'audio/webm',
        lessonTitle: typeof body.lessonTitle === 'string' ? body.lessonTitle.trim().slice(0, 140) : undefined,
        ruleFocus: typeof body.ruleFocus === 'string' ? body.ruleFocus.trim().slice(0, 200) : undefined,
        expectedArabic,
        expectedPhonetic:
          typeof body.expectedPhonetic === 'string' ? body.expectedPhonetic.trim().slice(0, 80) : undefined,
        expectedSpelling:
          typeof body.expectedSpelling === 'string' ? body.expectedSpelling.trim().slice(0, 420) : undefined,
        readingMode: body.readingMode === 'direct' ? 'direct' : 'spelling',
        followingItems,
        isInProgress: Boolean(body.isInProgress),
        lang,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = safeAiHttpStatus((err as Error & { status?: number }).status);
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/adhkar/check-recitation', express.json({ limit: '16mb' }), async (req, res) => {
    const ipKey = req.ip || 'unknown';
    if (!checkPublicSubmissionRateLimit(`adhkar-rec:${ipKey}`)) {
      res.status(429).json({ error: 'Too many recitation checks. Please wait a moment.' });
      return;
    }
    const body = (req.body ?? {}) as {
      audioBase64?: string;
      mimeType?: string;
      expectedArabic?: string;
      title?: string;
      lang?: string;
    };
    const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    const expectedArabic = typeof body.expectedArabic === 'string' ? body.expectedArabic.trim().slice(0, 4000) : '';
    if (!audioBase64 || !expectedArabic) {
      res.status(400).json({ error: 'audioBase64 and expectedArabic are required' });
      return;
    }
    const lang = body.lang === 'ar' || body.lang === 'en' || body.lang === 'am' ? body.lang : 'am';
    try {
      const result = await verifyAdhkarRecitationAudio({
        audioBase64,
        mimeType: body.mimeType || 'audio/wav',
        expectedArabic,
        title: typeof body.title === 'string' ? body.title.trim().slice(0, 140) : undefined,
        lang,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = safeAiHttpStatus((err as Error & { status?: number }).status);
      res.status(status).json({ error: msg });
    }
  });

  app.get('/api/public/blog', (req, res) => {
    const db = loadDb();
    const slug = typeof req.query.slug === 'string' ? req.query.slug.trim() : '';
    const published = [...(db.blogPosts ?? [])]
      .filter((p) => p.status === 'published')
      .sort((a, b) => (a.published_at < b.published_at ? 1 : -1));
    if (slug) {
      const post = published.find((p) => p.slug === slug || p.id === slug) ?? null;
      if (!post) {
        res.status(404).json({ error: 'Post not found' });
        return;
      }
      res.json({ post });
      return;
    }
    res.json({ posts: published });
  });

  app.get('/api/public/media', (_req, res) => {
    const db = loadDb();
    const items = [...(db.centerMedia ?? [])].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    res.json({ mediaItems: items });
  });

  app.get('/api/public/comments', (_req, res) => {
    const db = loadDb();
    const approved = [...(db.centerComments ?? [])]
      .filter((c) => c.status === 'approved')
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    res.json({ comments: approved });
  });

  app.post('/api/public/comments', (req, res) => {
    const ipKey = req.ip || 'unknown';
    if (!checkPublicSubmissionRateLimit(`comment:${ipKey}`)) {
      res.status(429).json({ error: 'Too many submissions. Please wait a minute and try again.' });
      return;
    }
    const { author_name, author_role_label, rating, message } = (req.body ?? {}) as {
      author_name?: string;
      author_role_label?: string;
      rating?: number;
      message?: string;
    };
    const cleanName = readBoundedPublicText(author_name, 80);
    const cleanMsg = readBoundedPublicText(message, 800);
    const cleanRoleInput = readBoundedPublicText(author_role_label, 80);
    const numRating = Math.min(5, Math.max(1, Math.trunc(Number(rating) || 5)));

    if (cleanName === null || cleanMsg === null || cleanRoleInput === null) {
      res.status(400).json({ error: 'Invalid comment field format.' });
      return;
    }
    const cleanRole = cleanRoleInput || 'Community Visitor';

    if (cleanName.length < 2 || cleanMsg.length < 4) {
      res.status(400).json({ error: 'Name and comment message are required.' });
      return;
    }

    const db = loadDb();
    const comment: CenterComment = {
      id: makeId('cmt'),
      author_name: cleanName,
      author_role_label: cleanRole,
      rating: numRating,
      message: cleanMsg,
      status: 'pending',
      reply_text: '',
      created_at: new Date().toISOString(),
    };
    db.centerComments.unshift(comment);

    for (const targetRole of ['admin', 'media_officer', 'owner'] as Role[]) {
      pushNotification(db, {
        target_role: targetRole,
        title_en: `New website comment awaiting review from ${cleanName}`,
        title_am: `ከ${cleanName} አዲስ የድረገጽ አስተያየት ማጽደቅ ይጠብቃል`,
        link: '/website',
      });
    }
    saveDb();
    res.status(201).json({ ok: true, id: comment.id, status: comment.status });
  });

  // =========================================================================
  // Direct Website-to-Staff Voice Calling & Live Registration Reply Hub
  // =========================================================================
  const SUPPORT_STAFF_ROLES: Role[] = ['owner', 'admin', 'operator', 'supervisor', 'finance'];

  interface SupportStaffClient {
    ws: WebSocket;
    userId: string;
    name: string;
    role: Role;
  }

  interface SupportActiveCall {
    id: string;
    callerWs: WebSocket | null;
    callerIp: string;
    staffWs: WebSocket | null;
    staffUserId: string | null;
    staffName: string | null;
    declinedBy: Set<string>;
    ringTimer: ReturnType<typeof setTimeout> | null;
    record: SupportCallRecord;
  }

  const supportStaffClients = new Map<WebSocket, SupportStaffClient>();
  const supportPublicSockets = new Set<WebSocket>();
  const supportActiveCalls = new Map<string, SupportActiveCall>();
  const supportStudentWatchers = new Map<string, Set<{ ws: WebSocket }>>();
  const supportStudentWatchTickets = new Map<string, { studentId: string; expiresAt: number }>();

  function sendSupportWsJson(ws: WebSocket | null | undefined, payload: unknown): boolean {
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  function getOnlineSupportStaffCount(): number {
    const distinctIds = new Set<string>();
    for (const [ws, info] of supportStaffClients.entries()) {
      if (ws.readyState === WebSocket.OPEN) {
        distinctIds.add(info.userId);
      } else {
        supportStaffClients.delete(ws);
      }
    }
    return distinctIds.size;
  }

  function broadcastSupportPresence() {
    const onlineStaffCount = getOnlineSupportStaffCount();
    const msg = { type: 'presence', onlineStaffCount };
    for (const ws of supportStaffClients.keys()) sendSupportWsJson(ws, msg);
    for (const ws of supportPublicSockets) {
      if (ws.readyState === WebSocket.OPEN) {
        sendSupportWsJson(ws, msg);
      } else {
        supportPublicSockets.delete(ws);
      }
    }
    for (const [ref, set] of supportStudentWatchers.entries()) {
      for (const entry of set) {
        if (entry.ws.readyState === WebSocket.OPEN) {
          sendSupportWsJson(entry.ws, msg);
        } else {
          set.delete(entry);
        }
      }
      if (set.size === 0) supportStudentWatchers.delete(ref);
    }
  }

  function broadcastSupportStaff(payload: unknown) {
    for (const ws of supportStaffClients.keys()) {
      if (ws.readyState === WebSocket.OPEN) {
        sendSupportWsJson(ws, payload);
      } else {
        supportStaffClients.delete(ws);
      }
    }
  }

  function persistSupportCallRecord(db: ReturnType<typeof loadDb>, record: SupportCallRecord) {
    if (!Array.isArray(db.supportCalls)) db.supportCalls = [];
    const idx = db.supportCalls.findIndex((c) => c.id === record.id);
    const snapshot: SupportCallRecord = {
      ...record,
      messages: [...record.messages].slice(-80),
    };
    if (idx >= 0) {
      db.supportCalls[idx] = snapshot;
    } else {
      db.supportCalls.unshift(snapshot);
      if (db.supportCalls.length > 200) db.supportCalls.length = 200;
    }
  }

  function broadcastStudentReplyUpdate(student: Student) {
    const refKey = student.id.toUpperCase();
    const watchers = supportStudentWatchers.get(refKey);
    if (!watchers || watchers.size === 0) return;
    const payload = {
      type: 'student:reply',
      referenceCode: refKey,
      status: student.status,
      websiteReply: student.website_reply ?? null,
      websiteRepliedAt: student.website_replied_at ?? null,
      websiteTrialLink: student.website_trial_link ?? null,
    };
    for (const entry of watchers) {
      if (entry.ws.readyState === WebSocket.OPEN) {
        sendSupportWsJson(entry.ws, payload);
      } else {
        watchers.delete(entry);
      }
    }
    if (watchers.size === 0) supportStudentWatchers.delete(refKey);
  }

  function notifyStaffForSupportCall(
    db: ReturnType<typeof loadDb>,
    record: SupportCallRecord,
    kind: 'incoming' | 'callback'
  ) {
    const refTag = record.reference_code ? ` (${record.reference_code})` : '';
    const titleEn =
      kind === 'incoming'
        ? `Incoming website call: ${record.caller_name}${refTag}`
        : `Callback request: ${record.caller_name}${refTag}`;
    const titleAm =
      kind === 'incoming'
        ? `ከድረ-ገጽ የቀጥታ ጥሪ፦ ${record.caller_name}${refTag}`
        : `የመልስ ጥሪ / መልዕክት፦ ${record.caller_name}${refTag}`;
    for (const targetRole of SUPPORT_STAFF_ROLES) {
      pushNotification(db, {
        target_role: targetRole,
        title_en: titleEn,
        title_am: titleAm,
        link: record.student_id ? '/students?status=pending' : '/website',
      });
    }
    const staffUserIds = new Set(
      db.accounts
        .filter((a) => a.is_active && a.roles.some((r) => SUPPORT_STAFF_ROLES.includes(r)))
        .map((a) => a.id)
    );
    const targets = (db.pushSubscriptions ?? []).filter(
      (s) =>
        (s.user_id && staffUserIds.has(s.user_id)) ||
        (s.role && SUPPORT_STAFF_ROLES.includes(s.role as Role))
    );
    if (targets.length > 0) {
      void sendWebPushToTargets(db, targets, {
        title_am: titleAm,
        title_en: titleEn,
        title_ar:
          kind === 'incoming'
            ? `مكالمة واردة من الموقع: ${record.caller_name}${refTag}`
            : `طلب معاودة اتصال: ${record.caller_name}${refTag}`,
        body_am: `${record.caller_phone}${record.topic ? ` — ${record.topic}` : ''}`,
        body_en: `${record.caller_phone}${record.topic ? ` — ${record.topic}` : ''}`,
        body_ar: `${record.caller_phone}${record.topic ? ` — ${record.topic}` : ''}`,
        url: record.student_id ? '/app/admin/students' : '/app/admin/website',
        tag: `support-call-${record.id}`,
        urgent: kind === 'incoming',
      });
    }
  }

  function finalizeSupportCall(
    call: SupportActiveCall,
    nextStatus: SupportCallRecord['status'],
    reason?: string
  ) {
    if (call.ringTimer) {
      clearTimeout(call.ringTimer);
      call.ringTimer = null;
    }
    if (call.record.status === 'ended' || call.record.status === 'declined') {
      supportActiveCalls.delete(call.id);
      return;
    }
    call.record.status = nextStatus;
    call.record.ended_at = new Date().toISOString();
    const db = loadDb();
    persistSupportCallRecord(db, call.record);
    saveDb();
    supportActiveCalls.delete(call.id);
    broadcastSupportStaff({
      type: 'call:log-updated',
      call: call.record,
    });
    if (nextStatus === 'missed') {
      sendSupportWsJson(call.callerWs, {
        type: 'call:timeout',
        callId: call.id,
        call: call.record,
      });
      broadcastSupportStaff({
        type: 'call:ended',
        callId: call.id,
        status: nextStatus,
        reason: reason || 'timeout',
      });
    } else {
      sendSupportWsJson(call.callerWs, {
        type: 'call:ended',
        callId: call.id,
        status: nextStatus,
        reason: reason || 'hangup',
      });
      sendSupportWsJson(call.staffWs, {
        type: 'call:ended',
        callId: call.id,
        status: nextStatus,
        reason: reason || 'hangup',
      });
    }
  }

  app.post('/api/public/students/register', (req, res) => {
    const ipKey = req.ip || 'unknown';
    if (!checkPublicSubmissionRateLimit(`reg:${ipKey}`)) {
      res.status(429).json({ error: 'Too many registration requests. Please try again shortly.' });
      return;
    }

    const {
      full_name,
      phone,
      course_id,
      paid_months,
      enrollment_type,
      remaining_lessons,
      preferred_start_time,
      preferred_end_time,
      preferred_time_note,
    } = (req.body ?? {}) as {
      full_name?: string;
      phone?: string;
      course_id?: string;
      paid_months?: number | string;
      enrollment_type?: 'trial' | 'regular' | string;
      remaining_lessons?: string;
      preferred_start_time?: string;
      preferred_end_time?: string;
      preferred_time_note?: string;
    };

    const cleanName = readBoundedPublicText(full_name, 140);
    const cleanPhone = readBoundedPublicText(phone, 40);
    const cleanCourseId = readBoundedPublicText(course_id, 128);
    const cleanRemainingLessons = readBoundedPublicText(remaining_lessons, 500);
    const cleanPrefStartInput = readBoundedPublicText(preferred_start_time, 5);
    const cleanPrefEndInput = readBoundedPublicText(preferred_end_time, 5);
    const cleanPrefNote = readBoundedPublicText(preferred_time_note, 200);
    if (
      cleanName === null ||
      cleanPhone === null ||
      cleanCourseId === null ||
      cleanRemainingLessons === null ||
      cleanPrefStartInput === null ||
      cleanPrefEndInput === null ||
      cleanPrefNote === null ||
      (enrollment_type !== undefined && !isEnrollmentType(enrollment_type))
    ) {
      res.status(400).json({ error: 'Invalid registration field format.' });
      return;
    }
    if (cleanName.length < 2 || cleanPhone.length < 6) {
      res.status(400).json({ error: 'Full name and valid phone number are required.' });
      return;
    }

    const db = loadDb();
    const normalizedPhone = cleanPhone.replace(/\s+/g, '');
    const fiveMinAgo = Date.now() - 5 * 60_000;
    const duplicate = db.students.find(
      (s) =>
        s.status === 'pending' &&
        s.source === 'website' &&
        s.phone.replace(/\s+/g, '') === normalizedPhone &&
        Date.parse(s.created_at) > fiveMinAgo
    );
    if (duplicate) {
      res.status(200).json({
        ok: true,
        duplicate: true,
        referenceCode: duplicate.id.toUpperCase(),
        studentName: duplicate.full_name,
        enrollmentType: duplicate.enrollment_type ?? 'regular',
        feeAmountEtb: duplicate.fee_amount_etb ?? 0,
      });
      return;
    }

    const cleanEnrollmentType = sanitizeEnrollmentType(enrollment_type);
    const selectedCourseId = cleanCourseId && db.courses.some((c) => c.id === cleanCourseId) ? cleanCourseId : null;
    const selectedCourse = selectedCourseId ? db.courses.find((c) => c.id === selectedCourseId) : undefined;
    const cleanPaidMonths = cleanEnrollmentType === 'trial' ? 0 : sanitizePaidMonths(paid_months) ?? 1;
    const monthlyFeeEtb = selectedCourse?.monthly_fee_etb ?? 1500;
    const computedFeeEtb = cleanEnrollmentType === 'trial' ? 0 : monthlyFeeEtb * cleanPaidMonths;
    const cleanPrefStart = sanitizeTimeHHMM(cleanPrefStartInput);
    const cleanPrefEnd = sanitizeTimeHHMM(cleanPrefEndInput);

    const student: Student = {
      id: makeId('st'),
      full_name: cleanName,
      phone: cleanPhone,
      group_id: null,
      ustaz_id: null,
      course_id: selectedCourseId,
      status: 'pending',
      referrer_id: null,
      registered_by: null,
      source: 'website',
      start_date: new Date().toISOString().slice(0, 10),
      paid_months: cleanPaidMonths,
      enrollment_type: cleanEnrollmentType,
      fee_amount_etb: computedFeeEtb,
      remaining_lessons: cleanRemainingLessons || null,
      preferred_start_time: cleanPrefStart,
      preferred_end_time: cleanPrefEnd,
      preferred_time_note: cleanPrefNote || null,
      website_reply: null,
      website_replied_at: null,
      website_replied_by: null,
      website_trial_link: null,
      created_at: new Date().toISOString(),
    };

    db.students.unshift(student);
    const nowIso = new Date().toISOString();
    const startTimeSlot = cleanPrefStart || '06:30';
    db.quranStudySchedules.unshift({
      id: `qsch-${student.id}`,
      student_id: student.id,
      full_name: student.full_name,
      phone: student.phone,
      times: [startTimeSlot, '16:00', '20:00'],
      enabled: true,
      last_called_slots: {},
      created_at: nowIso,
      updated_at: nowIso,
    });
    const typeLabelEn = cleanEnrollmentType === 'trial' ? 'Free Trial Class' : `${computedFeeEtb} ETB`;
    const typeLabelAm = cleanEnrollmentType === 'trial' ? 'ነጻ የሙከራ ክላስ' : `${computedFeeEtb} ብር`;
    for (const targetRole of ['finance', 'admin', 'owner', 'operator'] as Role[]) {
      pushNotification(db, {
        target_role: targetRole,
        title_en: `New Website student (${typeLabelEn}): ${student.full_name}`,
        title_am: `ከድረገጽ አዲስ ተማሪ (${typeLabelAm})፦ ${student.full_name}`,
        link: '/students?status=pending',
      });
    }
    saveDb();
    void upsertSqlTuitionRecord(student, db.courses, 'public-website').catch((err) =>
      console.error('[cloudsql:finance:public-student-register]', err)
    );

    res.status(201).json({
      ok: true,
      referenceCode: student.id.toUpperCase(),
      studentName: student.full_name,
      enrollmentType: cleanEnrollmentType,
      feeAmountEtb: computedFeeEtb,
    });
  });

  app.post('/api/public/students/support-watch-ticket', (req, res) => {
    const ipKey = req.ip || 'unknown';
    if (!checkPublicSubmissionRateLimit(`support-watch-ticket:${ipKey}`)) {
      res.status(429).json({ error: 'Too many live status connections. Please try again shortly.' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
    const referenceCode = typeof body.reference_code === 'string' ? body.reference_code.trim().toUpperCase() : '';
    const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
    if (referenceCode.length < 3 || referenceCode.length > 80 || phone.replace(/\D+/g, '').length < 6 || phone.length > 40) {
      res.status(400).json({ error: 'Reference code and valid phone number are required.' });
      return;
    }
    const db = loadDb();
    const student = db.students.find(
      (entry) => entry.id.toUpperCase() === referenceCode && phonesMatchForStatusLookup(entry.phone, phone)
    );
    if (!student) {
      res.status(404).json({ error: 'No registration matched that reference code and phone number.' });
      return;
    }
    const ticket = crypto.randomBytes(32).toString('hex');
    if (!issueSupportWatchTicket(supportStudentWatchTickets, ticket, student.id)) {
      res.status(503).json({ error: 'Live status connection is temporarily unavailable.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, ticket, expiresInSeconds: 60 });
  });

  app.post('/api/public/students/check-status', (req, res) => {
    const ipKey = req.ip || 'unknown';
    if (!checkPublicSubmissionRateLimit(`status:${ipKey}`)) {
      res.status(429).json({ error: 'Too many status check requests. Please try again shortly.' });
      return;
    }
    const { reference_code, phone } = (req.body ?? {}) as {
      reference_code?: string;
      phone?: string;
    };
    const referenceInput = readBoundedPublicText(reference_code, 80);
    const cleanPhone = readBoundedPublicText(phone, 40);
    if (referenceInput === null || cleanPhone === null) {
      res.status(400).json({ error: 'Invalid status lookup field format.' });
      return;
    }
    const cleanRef = referenceInput.toUpperCase();
    if (cleanRef.length < 3 || cleanPhone.replace(/\D+/g, '').length < 6) {
      res.status(400).json({ error: 'Reference code and valid phone number are required.' });
      return;
    }

    const db = loadDb();
    const student = db.students.find(
      (s) => s.id.toUpperCase() === cleanRef && phonesMatchForStatusLookup(s.phone, cleanPhone)
    );
    if (!student) {
      res.status(404).json({ error: 'No registration matched that reference code and phone number.' });
      return;
    }

    const course = student.course_id ? db.courses.find((c) => c.id === student.course_id) : undefined;
    const publicAppUrl = getServerPublicAppUrl(db, req);
    res.json({
      ok: true,
      publicAppUrl,
      registration: {
        referenceCode: student.id.toUpperCase(),
        studentName: student.full_name,
        status: student.status,
        enrollmentType: student.enrollment_type ?? 'regular',
        feeAmountEtb: student.fee_amount_etb ?? 0,
        paidMonths: student.paid_months ?? 0,
        courseTitle: course?.title ?? '',
        preferredStartTime: student.preferred_start_time ?? null,
        preferredEndTime: student.preferred_end_time ?? null,
        websiteReply: student.website_reply ?? null,
        websiteRepliedAt: student.website_replied_at ?? null,
        websiteTrialLink: student.website_trial_link ?? null,
        createdAt: student.created_at,
      },
    });
  });

  // =========================================================================
  // Authenticated Website & Blogger CMS Management (/api/website/*)
  // =========================================================================
  app.get('/api/website/manage', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    if (!perms.manageWebsiteContent(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const courseById = new Map(db.courses.map((c) => [c.id, c]));
    const websiteStudents = db.students
      .filter((s) => s.source === 'website')
      .slice(0, 150)
      .map((s) => ({
        id: s.id,
        full_name: s.full_name,
        phone: s.phone,
        course_id: s.course_id,
        course_title: (s.course_id && courseById.get(s.course_id)?.title) || null,
        status: s.status,
        enrollment_type: s.enrollment_type ?? 'regular',
        fee_amount_etb: s.fee_amount_etb ?? null,
        paid_months: s.paid_months ?? null,
        remaining_lessons: s.remaining_lessons ?? null,
        preferred_start_time: s.preferred_start_time ?? null,
        preferred_end_time: s.preferred_end_time ?? null,
        preferred_time_note: s.preferred_time_note ?? null,
        website_reply: s.website_reply ?? null,
        website_replied_at: s.website_replied_at ?? null,
        website_trial_link: s.website_trial_link ?? null,
        created_at: s.created_at,
      }));
    res.json({
      centerProfile: db.centerProfile,
      publicAppUrl: getServerPublicAppUrl(db, req),
      blogPosts: [...(db.blogPosts ?? [])].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)),
      mediaItems: [...(db.centerMedia ?? [])].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)),
      comments: [...(db.centerComments ?? [])].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)),
      websiteStudents,
      courses: db.courses,
    });
  });

  app.post('/api/website/students/:id/reply', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    if (
      !perms.manageWebsiteContent(role) &&
      !perms.approveStudentRegistration(role) &&
      !perms.registerStudents(role)
    ) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const st = db.students.find((s) => s.id === req.params.id);
    if (!st) {
      res.status(404).json({ error: 'Student not found' });
      return;
    }
    const {
      website_reply,
      fee_amount_etb,
      enrollment_type,
      website_trial_link,
      issue_portal_link,
    } = (req.body ?? {}) as {
      website_reply?: string | null;
      fee_amount_etb?: number | string | null;
      enrollment_type?: 'trial' | 'regular' | string;
      website_trial_link?: string | null;
      issue_portal_link?: boolean;
    };

    if (enrollment_type !== undefined) {
      st.enrollment_type = sanitizeEnrollmentType(enrollment_type);
    }
    if (fee_amount_etb !== undefined) {
      st.fee_amount_etb = fee_amount_etb === null || fee_amount_etb === '' ? null : sanitizeFeeAmountEtb(fee_amount_etb);
    }
    if (website_reply !== undefined) {
      st.website_reply = String(website_reply ?? '').trim().slice(0, 1000) || null;
    }
    const publicAppUrl = getServerPublicAppUrl(db, req);
    if (website_trial_link !== undefined) {
      const sanitizedLink = sanitizePublicHttpUrl(website_trial_link, 500);
      st.website_trial_link = sanitizedLink
        ? sanitizedLink.startsWith('/')
          ? sanitizedLink
          : buildPublicPortalUrl(sanitizedLink, { serverPublicUrl: publicAppUrl })
        : null;
    }

    let issuedLoginPath: string | null = null;
    let issuedLoginUrl: string | null = null;
    if (issue_portal_link === true) {
      if (!perms.issueStudentLoginLink(role)) {
        res.status(403).json({ error: 'Your role cannot issue student portal login links' });
        return;
      }
      const issued = ensureStudentAccountAndIssueLoginLink(db, st, user.id);
      if (!issued.ok) {
        res.status(400).json({ error: issued.error });
        return;
      }
      issuedLoginPath = issued.loginPath;
      issuedLoginUrl = buildPublicPortalUrl(issued.loginPath, { serverPublicUrl: publicAppUrl });
      st.website_trial_link = issued.loginPath;
    }

    st.website_replied_at = new Date().toISOString();
    st.website_replied_by = user.id;
    saveDb();
    broadcastStudentReplyUpdate(st);
    void upsertSqlTuitionRecord(st, db.courses, user.id).catch((err) =>
      console.error('[cloudsql:finance:website-student-reply]', err)
    );
    res.json({ student: st, issuedLoginPath, issuedLoginUrl, publicAppUrl });
  });

  // Public & Staff Direct Support Call REST endpoints
  app.get('/api/public/support-call/status', (_req, res) => {
    res.json({
      ok: true,
      onlineStaffCount: getOnlineSupportStaffCount(),
    });
  });

  app.post('/api/public/support-call/callback', (req, res) => {
    const ipKey = req.ip || 'unknown';
    if (!checkPublicSubmissionRateLimit(`cb:${ipKey}`)) {
      res.status(429).json({ error: 'Too many requests. Please try again shortly.' });
      return;
    }
    const body = (req.body ?? {}) as {
      caller_name?: string;
      caller_phone?: string;
      reference_code?: string;
      topic?: string;
      message?: string;
    };
    const callerName = readBoundedPublicText(body.caller_name, 120);
    const callerPhone = readBoundedPublicText(body.caller_phone, 40);
    const referenceInput = readBoundedPublicText(body.reference_code, 40);
    const messageText = readBoundedPublicText(body.message ?? body.topic, 800);
    if (callerName === null || callerPhone === null || referenceInput === null || messageText === null) {
      res.status(400).json({ error: 'Invalid callback field format.' });
      return;
    }
    const refRaw = referenceInput.toUpperCase();
    if (callerName.length < 2 || callerPhone.replace(/\D+/g, '').length < 6) {
      res.status(400).json({ error: 'Name and valid phone number are required.' });
      return;
    }
    const db = loadDb();
    const studentLink = resolveSupportCallStudentLink(
      db.students,
      refRaw,
      callerPhone,
      phonesMatchForStatusLookup
    );
    const matchedStudent = studentLink.studentId
      ? db.students.find((student) => student.id === studentLink.studentId)
      : undefined;
    const nowIso = new Date().toISOString();
    const record: SupportCallRecord = {
      id: makeId('call'),
      caller_name: callerName,
      caller_phone: callerPhone,
      reference_code: studentLink.referenceCode,
      student_id: matchedStudent?.id ?? null,
      topic: messageText,
      status: 'callback',
      answered_by: null,
      answered_by_name: null,
      reply_message: null,
      replied_at: null,
      replied_by_name: null,
      messages: messageText
        ? [
            {
              id: makeId('cmsg'),
              sender: 'student',
              sender_name: callerName,
              text: messageText,
              ts: Date.now(),
            },
          ]
        : [],
      created_at: nowIso,
      ended_at: null,
    };
    persistSupportCallRecord(db, record);
    notifyStaffForSupportCall(db, record, 'callback');
    saveDb();
    broadcastSupportStaff({ type: 'call:log-updated', call: record });
    res.status(201).json({ ok: true, call: record });
  });

  app.get('/api/support-calls', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    if (!SUPPORT_STAFF_ROLES.includes(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const calls = (db.supportCalls ?? []).slice(0, 60);
    const activeCalls = Array.from(supportActiveCalls.values()).map((c) => c.record);
    res.json({
      ok: true,
      onlineStaffCount: getOnlineSupportStaffCount(),
      activeCalls,
      calls,
    });
  });

  app.post('/api/support-calls/:id/reply', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    if (!SUPPORT_STAFF_ROLES.includes(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const replyText = String((req.body as { reply_message?: string })?.reply_message ?? '')
      .trim()
      .slice(0, 1000);
    if (!replyText) {
      res.status(400).json({ error: 'Reply message is required.' });
      return;
    }
    const db = loadDb();
    if (!Array.isArray(db.supportCalls)) db.supportCalls = [];
    const callId = String(req.params.id ?? '');
    const record = db.supportCalls.find((c) => c.id === callId);
    const active = supportActiveCalls.get(callId);
    if (!record && !active) {
      res.status(404).json({ error: 'Call record not found' });
      return;
    }
    const target = record ?? active!.record;
    const nowIso = new Date().toISOString();
    const msgEntry: SupportCallMessage = {
      id: makeId('cmsg'),
      sender: 'staff',
      sender_name: user.full_name || user.email,
      text: replyText,
      ts: Date.now(),
    };
    target.reply_message = replyText;
    target.replied_at = nowIso;
    target.replied_by_name = user.full_name || user.email;
    target.messages = [...(target.messages ?? []), msgEntry].slice(-80);
    if (active) {
      active.record = target;
      sendSupportWsJson(active.callerWs, {
        type: 'chat:message',
        callId: active.id,
        message: msgEntry,
      });
    }
    persistSupportCallRecord(db, target);

    let updatedStudent: Student | null = null;
    if (target.student_id) {
      const st = db.students.find((s) => s.id === target.student_id);
      if (st) {
        st.website_reply = replyText;
        st.website_replied_at = nowIso;
        st.website_replied_by = user.id;
        updatedStudent = st;
      }
    }
    saveDb();
    if (updatedStudent) {
      broadcastStudentReplyUpdate(updatedStudent);
    }
    broadcastSupportStaff({ type: 'call:log-updated', call: target });
    res.json({ ok: true, call: target, studentUpdated: Boolean(updatedStudent) });
  });

  app.put('/api/website/profile', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    if (!perms.manageWebsiteContent(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const body = (req.body ?? {}) as Partial<CenterProfile>;
    const rawPortalUrl = sanitizePublicHttpUrl(
      body.portal_base_url ?? db.centerProfile.portal_base_url ?? '',
      240
    );
    const cleanPortalUrl = rawPortalUrl && !rawPortalUrl.startsWith('/') ? toPublicOrigin(rawPortalUrl) : '';
    db.centerProfile = {
      name_en: String(body.name_en ?? db.centerProfile.name_en).trim().slice(0, 140) || db.centerProfile.name_en,
      name_am: String(body.name_am ?? db.centerProfile.name_am).trim().slice(0, 140) || db.centerProfile.name_am,
      tagline_en: String(body.tagline_en ?? db.centerProfile.tagline_en).trim().slice(0, 240),
      tagline_am: String(body.tagline_am ?? db.centerProfile.tagline_am).trim().slice(0, 240),
      about_en: String(body.about_en ?? db.centerProfile.about_en).trim().slice(0, 2500),
      about_am: String(body.about_am ?? db.centerProfile.about_am).trim().slice(0, 2500),
      phone: String(body.phone ?? db.centerProfile.phone).trim().slice(0, 60),
      whatsapp: String(body.whatsapp ?? db.centerProfile.whatsapp ?? '0971307180').trim().slice(0, 60),
      imo: String(body.imo ?? db.centerProfile.imo ?? '0971307180').trim().slice(0, 60),
      email: String(body.email ?? db.centerProfile.email).trim().slice(0, 120),
      address_en: String(body.address_en ?? db.centerProfile.address_en).trim().slice(0, 200),
      address_am: String(body.address_am ?? db.centerProfile.address_am).trim().slice(0, 200),
      website_url: sanitizePublicHttpUrl(body.website_url ?? db.centerProfile.website_url, 240),
      portal_base_url: cleanPortalUrl,
      telegram_url: sanitizePublicHttpUrl(body.telegram_url ?? db.centerProfile.telegram_url, 240),
      tiktok_url: sanitizePublicHttpUrl(
        body.tiktok_url ?? db.centerProfile.tiktok_url ?? 'https://www.tiktok.com/@alfelahacadamy',
        240
      ),
      youtube_url: sanitizePublicHttpUrl(body.youtube_url ?? db.centerProfile.youtube_url, 240),
      updated_at: new Date().toISOString(),
    };
    saveDb();
    res.json({ centerProfile: db.centerProfile, publicAppUrl: getServerPublicAppUrl(db, req) });
  });

  app.post('/api/website/blog', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    if (!perms.manageWebsiteContent(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const body = (req.body ?? {}) as Partial<BlogPost>;
    const titleEn = (body.title_en ?? '').trim().slice(0, 200);
    const titleAm = (body.title_am ?? '').trim().slice(0, 200);
    if (!titleEn && !titleAm) {
      res.status(400).json({ error: 'Blog title (EN or AM) is required' });
      return;
    }
    const db = loadDb();
    const nowIso = new Date().toISOString();
    const baseSlug = sanitizeSlug(body.slug || titleEn || titleAm);
    const uniqueSlug = db.blogPosts.some((p) => p.slug === baseSlug)
      ? `${baseSlug}-${Date.now().toString(36).slice(-4)}`
      : baseSlug;
    const post: BlogPost = {
      id: makeId('blog'),
      slug: uniqueSlug,
      title_en: titleEn || titleAm,
      title_am: titleAm || titleEn,
      excerpt_en: (body.excerpt_en ?? '').trim().slice(0, 400),
      excerpt_am: (body.excerpt_am ?? '').trim().slice(0, 400),
      body_en: (body.body_en ?? '').trim().slice(0, 12000),
      body_am: (body.body_am ?? '').trim().slice(0, 12000),
      category: (body.category ?? 'Academy').trim().slice(0, 60) || 'Academy',
      cover_image_url: sanitizePublicHttpUrl(body.cover_image_url, 500),
      preset_image: sanitizePresetKey(body.preset_image),
      author_name: (body.author_name ?? user.full_name ?? 'Alfewz Editorial').trim().slice(0, 100),
      status: body.status === 'draft' ? 'draft' : 'published',
      published_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso,
    };
    db.blogPosts.unshift(post);
    saveDb();
    res.status(201).json({ post });
  });

  app.patch('/api/website/blog/:id', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    if (!perms.manageWebsiteContent(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const post = db.blogPosts.find((p) => p.id === req.params.id);
    if (!post) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    const body = (req.body ?? {}) as Partial<BlogPost>;
    if (body.title_en !== undefined) post.title_en = String(body.title_en).trim().slice(0, 200) || post.title_en;
    if (body.title_am !== undefined) post.title_am = String(body.title_am).trim().slice(0, 200) || post.title_am;
    if (body.excerpt_en !== undefined) post.excerpt_en = String(body.excerpt_en).trim().slice(0, 400);
    if (body.excerpt_am !== undefined) post.excerpt_am = String(body.excerpt_am).trim().slice(0, 400);
    if (body.body_en !== undefined) post.body_en = String(body.body_en).trim().slice(0, 12000);
    if (body.body_am !== undefined) post.body_am = String(body.body_am).trim().slice(0, 12000);
    if (body.category !== undefined) post.category = String(body.category).trim().slice(0, 60) || 'Academy';
    if (body.cover_image_url !== undefined) post.cover_image_url = sanitizePublicHttpUrl(body.cover_image_url, 500);
    if (body.preset_image !== undefined) post.preset_image = sanitizePresetKey(body.preset_image);
    if (body.author_name !== undefined) post.author_name = String(body.author_name).trim().slice(0, 100) || post.author_name;
    if (body.status === 'published' || body.status === 'draft') {
      if (post.status !== 'published' && body.status === 'published') {
        post.published_at = new Date().toISOString();
      }
      post.status = body.status;
    }
    post.updated_at = new Date().toISOString();
    saveDb();
    res.json({ post });
  });

  app.delete('/api/website/blog/:id', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    if (!perms.manageWebsiteContent(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const before = db.blogPosts.length;
    db.blogPosts = db.blogPosts.filter((p) => p.id !== req.params.id);
    if (db.blogPosts.length === before) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    saveDb();
    res.json({ ok: true });
  });

  app.post('/api/website/media', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    if (!perms.manageWebsiteContent(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const body = (req.body ?? {}) as Partial<CenterMediaItem>;
    const type = body.type === 'video' ? 'video' : 'photo';
    const titleEn = (body.title_en ?? '').trim().slice(0, 160);
    const titleAm = (body.title_am ?? '').trim().slice(0, 160);
    if (!titleEn && !titleAm) {
      res.status(400).json({ error: 'Media title is required' });
      return;
    }
    const cleanPhotoUrl = sanitizePublicHttpUrl(body.url, 500);
    const cleanVideoUrl = sanitizePublicHttpUrl(body.video_url, 500);
    if (type === 'video' && !cleanVideoUrl) {
      res.status(400).json({ error: 'Valid https:// video URL (YouTube, Vimeo, or MP4) is required' });
      return;
    }
    const db = loadDb();
    const item: CenterMediaItem = {
      id: makeId('med'),
      type,
      title_en: titleEn || titleAm,
      title_am: titleAm || titleEn,
      description_en: (body.description_en ?? '').trim().slice(0, 400),
      description_am: (body.description_am ?? '').trim().slice(0, 400),
      url: cleanPhotoUrl,
      video_url: cleanVideoUrl,
      preset_image: sanitizePresetKey(body.preset_image),
      created_by: user.id,
      created_at: new Date().toISOString(),
    };
    db.centerMedia.unshift(item);
    saveDb();
    res.status(201).json({ item });
  });

  app.delete('/api/website/media/:id', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    if (!perms.manageWebsiteContent(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const before = db.centerMedia.length;
    db.centerMedia = db.centerMedia.filter((m) => m.id !== req.params.id);
    if (db.centerMedia.length === before) {
      res.status(404).json({ error: 'Media item not found' });
      return;
    }
    saveDb();
    res.json({ ok: true });
  });

  app.patch('/api/website/comments/:id', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    if (!perms.manageWebsiteContent(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const cmt = db.centerComments.find((c) => c.id === req.params.id);
    if (!cmt) {
      res.status(404).json({ error: 'Comment not found' });
      return;
    }
    const { status, reply_text } = (req.body ?? {}) as { status?: string; reply_text?: string };
    if (status === 'approved' || status === 'rejected' || status === 'pending') {
      cmt.status = status;
    }
    if (reply_text !== undefined) {
      cmt.reply_text = String(reply_text).trim().slice(0, 500);
    }
    saveDb();
    res.json({ comment: cmt });
  });

  app.delete('/api/website/comments/:id', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    if (!perms.manageWebsiteContent(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const before = db.centerComments.length;
    db.centerComments = db.centerComments.filter((c) => c.id !== req.params.id);
    if (db.centerComments.length === before) {
      res.status(404).json({ error: 'Comment not found' });
      return;
    }
    saveDb();
    res.json({ ok: true });
  });

  // Staff Attendance (Self check-in/out + Admin/Owner roster & monthly summary)
  const ATTENDANCE_AM_LABELS: Record<StaffAttendanceStatus, string> = {
    present: 'ተገኝቷል',
    late: 'ዘግይቷል',
    remote: 'በርቀት',
    excused: 'በፈቃድ',
    absent: 'ቀሪ',
  };

  app.get('/api/attendance', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    const canManage = perms.manageStaffAttendance(role);
    const canRecord = perms.recordOwnAttendance(role);
    if (!canManage && !canRecord) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const todayInfo = getLocalTimeInfo(undefined, req.query.localDate as string | undefined);
    const reqDate = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
      ? req.query.date
      : todayInfo.date;
    const reqMonth = typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
      ? req.query.month
      : reqDate.slice(0, 7);

    const myToday = db.staffAttendance.find((a) => a.user_id === user.id && a.date === todayInfo.date) ?? null;
    const myMonthly = db.staffAttendance
      .filter((a) => a.user_id === user.id && a.date.startsWith(reqMonth))
      .sort((a, b) => (a.date < b.date ? 1 : -1));

    const summarizeUser = (uid: string) => {
      const rows = db.staffAttendance.filter((a) => a.user_id === uid && a.date.startsWith(reqMonth));
      return {
        present: rows.filter((r) => r.status === 'present').length,
        late: rows.filter((r) => r.status === 'late').length,
        remote: rows.filter((r) => r.status === 'remote').length,
        excused: rows.filter((r) => r.status === 'excused').length,
        absent: rows.filter((r) => r.status === 'absent').length,
        total: rows.length,
      };
    };

    if (!canManage) {
      res.json({
        date: reqDate,
        month: reqMonth,
        canManage: false,
        canRecord,
        myToday,
        myMonthly,
        dailyRoster: [],
        monthlySummary: [
          {
            user_id: user.id,
            full_name: user.full_name,
            roles: user.roles,
            ...summarizeUser(user.id),
          },
        ],
      });
      return;
    }

    const staffAccounts = db.accounts.filter(
      (a) => a.is_active && a.roles.some((r) => r !== 'student')
    );

    const dailyRoster = staffAccounts.map((acc) => {
      const record = db.staffAttendance.find((a) => a.user_id === acc.id && a.date === reqDate) ?? null;
      return {
        user_id: acc.id,
        full_name: acc.full_name,
        email: acc.email,
        roles: acc.roles.filter((r) => r !== 'student'),
        record,
      };
    });

    // Include inactive staff in the monthly history only when they have
    // attendance records in the selected month. Keep the daily marking roster
    // active-only so archived accounts cannot receive new attendance entries.
    const monthlyStaffAccounts = db.accounts.filter((acc) =>
      acc.roles.some((r) => r !== 'student')
      && (acc.is_active || db.staffAttendance.some(
        (record) => record.user_id === acc.id && record.date.startsWith(reqMonth)
      ))
    );
    const monthlySummary = monthlyStaffAccounts.map((acc) => ({
      user_id: acc.id,
      full_name: acc.full_name,
      roles: acc.roles.filter((r) => r !== 'student'),
      is_active: acc.is_active,
      ...summarizeUser(acc.id),
    }));

    res.json({
      date: reqDate,
      month: reqMonth,
      canManage: true,
      canRecord,
      myToday,
      myMonthly,
      dailyRoster,
      monthlySummary,
    });
  });

  app.post('/api/attendance/check-in', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    if (!perms.recordOwnAttendance(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const { status, note } = req.body as {
      status?: StaffAttendanceStatus;
      note?: string;
    };
    const allowedSelf: StaffAttendanceStatus[] = ['present', 'late', 'remote', 'excused'];
    const cleanStatus: StaffAttendanceStatus = status && allowedSelf.includes(status) ? status : 'present';
    const timeInfo = getTrustedEthiopiaTimeInfo();
    const nowIso = new Date().toISOString();
    const cleanNote = note?.trim().slice(0, 400) ?? '';

    let record = db.staffAttendance.find((a) => a.user_id === user.id && a.date === timeInfo.date);
    if (record) {
      record.status = cleanStatus;
      record.role = role;
      record.user_name = user.full_name || user.email;
      if (!record.check_in_time) record.check_in_time = timeInfo.time;
      if (note !== undefined) record.note = cleanNote;
      record.marked_by = user.id;
      record.updated_at = nowIso;
    } else {
      record = {
        id: makeId('att'),
        user_id: user.id,
        user_name: user.full_name || user.email,
        role,
        date: timeInfo.date,
        status: cleanStatus,
        check_in_time: timeInfo.time,
        check_out_time: null,
        note: cleanNote,
        marked_by: user.id,
        created_at: nowIso,
        updated_at: nowIso,
      };
      db.staffAttendance.unshift(record);
    }

    if (role !== 'admin') {
      pushNotification(db, {
        target_role: 'admin',
        title_en: `${user.full_name} checked in (${cleanStatus}) at ${record.check_in_time ?? timeInfo.time}`,
        title_am: `${user.full_name} አተንደንስ መዝግቧል (${ATTENDANCE_AM_LABELS[cleanStatus]}) · ${record.check_in_time ?? timeInfo.time}`,
        link: '/attendance',
      });
    }

    saveDb();
    res.json({ record });
  });

  app.post('/api/attendance/check-out', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    if (!perms.recordOwnAttendance(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const { note } = req.body as { note?: string };
    const timeInfo = getTrustedEthiopiaTimeInfo();
    const nowIso = new Date().toISOString();
    const cleanNote = note?.trim().slice(0, 400);

    const record = db.staffAttendance.find((a) => a.user_id === user.id && a.date === timeInfo.date);
    if (!canCheckOutStaffAttendance(record)) {
      res.status(409).json({ error: 'A valid check-in is required before checking out, and only one check-out is allowed per day' });
      return;
    }

    record.check_out_time = timeInfo.time;
    if (cleanNote) record.note = cleanNote;
    record.updated_at = nowIso;

    saveDb();
    res.json({ record });
  });

  app.post('/api/attendance/mark', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    if (!perms.manageStaffAttendance(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const { user_id, date, status, check_in_time, check_out_time, note } = req.body as {
      user_id?: string;
      date?: string;
      status?: StaffAttendanceStatus;
      check_in_time?: string;
      check_out_time?: string;
      note?: string;
    };
    const validStatuses: StaffAttendanceStatus[] = ['present', 'late', 'absent', 'excused', 'remote'];
    const validCalendarDate = typeof date === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(date)
      && !Number.isNaN(Date.parse(`${date}T00:00:00.000Z`))
      && new Date(`${date}T00:00:00.000Z`).toISOString().slice(0, 10) === date;
    const validCheckIn = check_in_time === undefined || check_in_time === null
      || check_in_time === '' || (typeof check_in_time === 'string' && parseMinutesHHMM(check_in_time.trim()) !== null);
    const validCheckOut = check_out_time === undefined || check_out_time === null
      || check_out_time === '' || (typeof check_out_time === 'string' && parseMinutesHHMM(check_out_time.trim()) !== null);
    if (!user_id || !validCalendarDate || !status || !validStatuses.includes(status) || !validCheckIn || !validCheckOut) {
      res.status(400).json({ error: 'Valid staff member, calendar date, attendance status, and HH:MM times are required' });
      return;
    }
    const targetAcc = db.accounts.find((a) => a.id === user_id && a.roles.some((r) => r !== 'student'));
    if (!targetAcc) {
      res.status(404).json({ error: 'Staff member not found' });
      return;
    }
    const nowIso = new Date().toISOString();
    const targetRole = targetAcc.roles.find((r) => r !== 'student') ?? targetAcc.roles[0];
    const cleanIn = check_in_time?.trim() ? check_in_time.trim() : null;
    const cleanOut = check_out_time?.trim() ? check_out_time.trim() : null;
    const cleanNote = note?.trim().slice(0, 400) ?? '';

    let record = db.staffAttendance.find((a) => a.user_id === user_id && a.date === date);
    if (record) {
      record.status = status;
      record.marked_by = user.id;
      if (check_in_time !== undefined) record.check_in_time = cleanIn;
      if (check_out_time !== undefined) record.check_out_time = cleanOut;
      if (note !== undefined) record.note = cleanNote;
      record.updated_at = nowIso;
    } else {
      record = {
        id: makeId('att'),
        user_id,
        user_name: targetAcc.full_name || targetAcc.email,
        role: targetRole,
        date,
        status,
        check_in_time: cleanIn ?? (status === 'present' || status === 'late' || status === 'remote' ? '08:30' : null),
        check_out_time: cleanOut,
        note: cleanNote,
        marked_by: user.id,
        created_at: nowIso,
        updated_at: nowIso,
      };
      db.staffAttendance.unshift(record);
    }

    pushNotification(db, {
      user_id: targetAcc.id,
      title_en: `Your attendance on ${date} was marked as "${status}"`,
      title_am: `የ${date} አተንደንስዎ "${ATTENDANCE_AM_LABELS[status]}" ተብሎ ተመዝግቧል`,
      link: '/attendance',
    });

    saveDb();
    res.json({ record });
  });

  // Daily Dars & Student Attendance + Monitoring Hub
  const VALID_DARS_SUBJECTS: DarsSubject[] = ['quran', 'qaida', 'kitab'];
  const VALID_DARS_EVALS: DarsEvaluation[] = ['excellent', 'very_good', 'good', 'needs_practice'];
  const VALID_STUDENT_ATT_STATUS: StudentDailyAttendanceStatus[] = ['present', 'absent', 'late', 'makeup'];

  function getScopedMonitoringStudents(
    db: ReturnType<typeof loadDb>,
    user: AccountRecord,
    role: Role
  ): Student[] {
    if (role === 'admin' || role === 'owner' || role === 'qa' || role === 'operator' || role === 'finance') {
      return db.students;
    }
    if (role === 'supervisor') {
      const ownSupGroups = new Set(db.groups.filter((g) => g.supervisor_id === user.id).map((g) => g.id));
      return db.students.filter(
        (s) => (s.group_id && ownSupGroups.has(s.group_id)) || s.registered_by === user.id
      );
    }
    if (role === 'ustaz') {
      const ownUstazGroups = new Set(db.groups.filter((g) => g.ustaz_id === user.id).map((g) => g.id));
      const assignedStuIds = new Set(
        db.studentMeetingAssignments
          .filter((a) => a.ustaz_id === user.id && a.student_id)
          .map((a) => a.student_id as string)
      );
      return db.students.filter(
        (s) =>
          s.ustaz_id === user.id ||
          (s.group_id && ownUstazGroups.has(s.group_id)) ||
          assignedStuIds.has(s.id) ||
          s.registered_by === user.id
      );
    }
    return [];
  }

  app.get('/api/dars-logs', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    if (!['ustaz', 'supervisor', 'admin', 'owner', 'qa', 'operator'].includes(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const scopedStudentIds = new Set(getScopedMonitoringStudents(db, user, role).map((s) => s.id));
    const dateFilter = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
      ? req.query.date
      : '';
    const monthFilter = typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
      ? req.query.month
      : '';
    const studentFilter = typeof req.query.student_id === 'string' ? req.query.student_id.trim() : '';

    const logs = (db.darsLogs ?? [])
      .filter((l) => {
        if (!scopedStudentIds.has(l.student_id)) return false;
        if (dateFilter && l.date !== dateFilter) return false;
        if (monthFilter && !l.date.startsWith(monthFilter)) return false;
        if (studentFilter && l.student_id !== studentFilter) return false;
        return true;
      })
      .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));

    res.json({ logs });
  });

  app.post('/api/dars-logs', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    if (!['ustaz', 'supervisor', 'admin', 'owner'].includes(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const {
      student_id,
      date,
      subject,
      start_point,
      end_point,
      evaluation,
      attendance_status,
      is_makeup,
      makeup_for_date,
      note,
      localDate,
    } = (req.body ?? {}) as {
      student_id?: string;
      date?: string;
      subject?: DarsSubject;
      start_point?: string;
      end_point?: string;
      evaluation?: DarsEvaluation;
      attendance_status?: StudentDailyAttendanceStatus;
      is_makeup?: boolean;
      makeup_for_date?: string | null;
      note?: string;
      localDate?: string;
    };

    const targetId = typeof student_id === 'string' ? student_id.trim() : '';
    const scopedStudents = getScopedMonitoringStudents(db, user, role);
    const student = scopedStudents.find((s) => s.id === targetId);
    if (!student) {
      res.status(404).json({ error: 'Student not found in your scope' });
      return;
    }

    const todayInfo = getLocalTimeInfo(undefined, localDate);
    const cleanDate =
      typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : todayInfo.date;
    const cleanSubject: DarsSubject =
      subject && VALID_DARS_SUBJECTS.includes(subject) ? subject : 'quran';
    const cleanAttendance: StudentDailyAttendanceStatus =
      attendance_status && VALID_STUDENT_ATT_STATUS.includes(attendance_status)
        ? attendance_status
        : 'present';
    const cleanEvaluation: DarsEvaluation =
      evaluation && VALID_DARS_EVALS.includes(evaluation) ? evaluation : 'good';
    const cleanStart = typeof start_point === 'string' ? start_point.trim().slice(0, 120) : '';
    const cleanEnd = typeof end_point === 'string' ? end_point.trim().slice(0, 120) : '';
    const cleanNote = typeof note === 'string' ? note.trim().slice(0, 300) : '';
    const cleanMakeup = cleanAttendance === 'makeup' || Boolean(is_makeup);
    const cleanMakeupFor =
      cleanMakeup && typeof makeup_for_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(makeup_for_date)
        ? makeup_for_date
        : null;

    if (!Array.isArray(db.darsLogs)) db.darsLogs = [];
    const nowIso = new Date().toISOString();
    const resolvedUstazId =
      role === 'ustaz'
        ? user.id
        : student.ustaz_id ||
          (student.group_id
            ? db.groups.find((g) => g.id === student.group_id)?.ustaz_id ?? user.id
            : user.id);

    let log = db.darsLogs.find(
      (l) => l.student_id === targetId && l.date === cleanDate && l.subject === cleanSubject
    );
    if (log) {
      log.ustaz_id = resolvedUstazId;
      log.start_point = cleanStart;
      log.end_point = cleanEnd;
      log.evaluation = cleanEvaluation;
      log.attendance_status = cleanAttendance;
      log.is_makeup = cleanMakeup;
      log.makeup_for_date = cleanMakeupFor;
      log.note = cleanNote;
      log.updated_at = nowIso;
    } else {
      log = {
        id: makeId('dars'),
        student_id: targetId,
        ustaz_id: resolvedUstazId,
        date: cleanDate,
        subject: cleanSubject,
        start_point: cleanStart,
        end_point: cleanEnd,
        evaluation: cleanEvaluation,
        attendance_status: cleanAttendance,
        is_makeup: cleanMakeup,
        makeup_for_date: cleanMakeupFor,
        note: cleanNote,
        created_at: nowIso,
        updated_at: nowIso,
      };
      db.darsLogs.unshift(log);
    }

    saveDb();
    res.json({ log });
  });

  app.get('/api/monitoring/today', requireAuth, (req: AuthedRequest, res) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    if (!['ustaz', 'supervisor', 'admin', 'owner', 'qa', 'operator'].includes(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const db = loadDb();
    const todayInfo = getLocalTimeInfo(undefined, req.query.localDate as string | undefined);
    const reqDate =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : todayInfo.date;
    const reqMonth =
      typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
        ? req.query.month
        : reqDate.slice(0, 7);

    const darsLogs = db.darsLogs ?? [];
    const scopedStudents = getScopedMonitoringStudents(db, user, role).filter(
      (s) => s.status !== 'cancelled'
    );

    const activeUstazIds = new Set(
      db.accounts.filter((a) => a.is_active && a.roles.includes('ustaz')).map((a) => a.id)
    );

    const resolveStudentMeta = (st: Student) => {
      const grp = st.group_id ? db.groups.find((g) => g.id === st.group_id) : undefined;
      const crs = st.course_id ? db.courses.find((c) => c.id === st.course_id) : undefined;
      const assign = db.studentMeetingAssignments.find(
        (a) => a.student_id === st.id || (st.user_id && a.student_user_id === st.user_id)
      );
      const effectiveUstazId = st.ustaz_id ?? assign?.ustaz_id ?? grp?.ustaz_id ?? null;
      const ustazAcc = effectiveUstazId
        ? db.accounts.find((a) => a.id === effectiveUstazId)
        : undefined;
      const supAcc = grp?.supervisor_id
        ? db.accounts.find((a) => a.id === grp.supervisor_id)
        : undefined;
      const ustazSlot =
        effectiveUstazId && activeUstazIds.has(effectiveUstazId)
          ? db.ustazSlots.find((sl) => sl.ustaz_id === effectiveUstazId && sl.is_active)
          : undefined;
      const meetingLink =
        assign?.meeting_link || st.website_trial_link || ustazSlot?.meeting_link || '';
      const scheduledTime = assign
        ? `${assign.scheduled_time}–${assign.end_time}`
        : st.preferred_start_time
        ? `${st.preferred_start_time}${st.preferred_end_time ? `–${st.preferred_end_time}` : ''}`
        : ustazSlot
        ? `${ustazSlot.start_time}–${ustazSlot.end_time}`
        : '';

      const studentLogs = darsLogs
        .filter((l) => l.student_id === st.id)
        .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
      const todayLogs = studentLogs.filter((l) => l.date === reqDate);
      const todayLog = todayLogs[0] ?? null;
      const lastLog = studentLogs[0] ?? null;
      const monthLogs = studentLogs.filter((l) => l.date.startsWith(reqMonth));

      const todayAttendance: StudentDailyAttendanceStatus | null = todayLog
        ? todayLog.attendance_status
        : null;

      return {
        student_id: st.id,
        full_name: st.full_name,
        phone: st.phone,
        status: st.status,
        group_id: st.group_id,
        group_name: grp?.name ?? null,
        ustaz_id: effectiveUstazId,
        ustaz_name: ustazAcc?.full_name ?? null,
        supervisor_id: grp?.supervisor_id ?? null,
        supervisor_name: supAcc?.full_name ?? null,
        course_id: st.course_id,
        course_title: crs?.title ?? null,
        scheduled_time: scheduledTime,
        meeting_link: meetingLink,
        remaining_lessons: st.remaining_lessons ?? null,
        todayAttendance,
        todayLog,
        todayLogsCount: todayLogs.length,
        lastLog,
        monthlyPresent: monthLogs.filter(
          (l) => l.attendance_status === 'present' || l.attendance_status === 'late'
        ).length,
        monthlyAbsent: monthLogs.filter((l) => l.attendance_status === 'absent').length,
        monthlyMakeup: monthLogs.filter(
          (l) => l.attendance_status === 'makeup' || Boolean(l.is_makeup)
        ).length,
      };
    };

    const studentMonitorRows = scopedStudents
      .map(resolveStudentMeta)
      .sort((a, b) => (a.scheduled_time || '99:99').localeCompare(b.scheduled_time || '99:99'));

    const ustazTodayClasses = studentMonitorRows.filter(
      (r) => r.status === 'approved' || r.status === 'pending'
    );

    const activeMonitorRows = studentMonitorRows.filter((r) => r.status === 'approved');
    const studentSummary = {
      totalActive: activeMonitorRows.length,
      present: studentMonitorRows.filter(
        (r) => r.todayAttendance === 'present' || r.todayAttendance === 'late'
      ).length,
      absent: studentMonitorRows.filter((r) => r.todayAttendance === 'absent').length,
      late: studentMonitorRows.filter((r) => r.todayAttendance === 'late').length,
      makeup: studentMonitorRows.filter(
        (r) => r.todayAttendance === 'makeup' || Boolean(r.todayLog?.is_makeup)
      ).length,
      unmarked: activeMonitorRows.filter((r) => !r.todayAttendance).length,
    };

    const scopedIds = new Set(scopedStudents.map((s) => s.id));
    const scopedMonthLogs = darsLogs.filter(
      (l) => scopedIds.has(l.student_id) && l.date.startsWith(reqMonth)
    );
    const monthlySummary = {
      month: reqMonth,
      totalLogs: scopedMonthLogs.length,
      presentCount: scopedMonthLogs.filter(
        (l) => l.attendance_status === 'present' || l.attendance_status === 'late'
      ).length,
      absentCount: scopedMonthLogs.filter((l) => l.attendance_status === 'absent').length,
      lateCount: scopedMonthLogs.filter((l) => l.attendance_status === 'late').length,
      makeupCount: scopedMonthLogs.filter(
        (l) => l.attendance_status === 'makeup' || Boolean(l.is_makeup)
      ).length,
    };

    const canSeeStaff =
      role === 'supervisor' || role === 'admin' || role === 'owner' || role === 'qa' || role === 'operator';
    const staffAccounts = canSeeStaff
      ? db.accounts.filter((a) => {
          if (!a.is_active || !a.roles.some((r) => r !== 'student')) return false;
          if (role === 'supervisor') {
            const supUstazIds = new Set(
              db.groups.filter((g) => g.supervisor_id === user.id && g.ustaz_id).map((g) => g.ustaz_id as string)
            );
            return a.id === user.id || supUstazIds.has(a.id);
          }
          return true;
        })
      : [];

    const staffMonitorRows = staffAccounts.map((acc) => {
      const rec = db.staffAttendance.find((a) => a.user_id === acc.id && a.date === reqDate) ?? null;
      const monthRecs = db.staffAttendance.filter(
        (a) => a.user_id === acc.id && a.date.startsWith(reqMonth)
      );
      return {
        user_id: acc.id,
        full_name: acc.full_name,
        phone: acc.phone,
        roles: acc.roles.filter((r) => r !== 'student'),
        todayStatus: rec?.status ?? null,
        check_in_time: rec?.check_in_time ?? null,
        check_out_time: rec?.check_out_time ?? null,
        note: rec?.note ?? '',
        monthlyPresent: monthRecs.filter(
          (r) => r.status === 'present' || r.status === 'remote' || r.status === 'late'
        ).length,
        monthlyAbsent: monthRecs.filter((r) => r.status === 'absent').length,
      };
    });

    const staffSummary = {
      totalStaff: staffMonitorRows.length,
      present: staffMonitorRows.filter(
        (r) => r.todayStatus === 'present' || r.todayStatus === 'remote' || r.todayStatus === 'late'
      ).length,
      late: staffMonitorRows.filter((r) => r.todayStatus === 'late').length,
      remote: staffMonitorRows.filter((r) => r.todayStatus === 'remote').length,
      excused: staffMonitorRows.filter((r) => r.todayStatus === 'excused').length,
      absent: staffMonitorRows.filter((r) => r.todayStatus === 'absent').length,
      unmarked: staffMonitorRows.filter((r) => !r.todayStatus).length,
    };

    res.json({
      date: reqDate,
      month: reqMonth,
      ustazTodayClasses,
      studentSummary,
      staffSummary,
      monthlySummary,
      studentMonitorRows,
      staffMonitorRows,
    });
  });

  // Periodic background scheduler to automatically deliver meeting links when class time arrives
  const schedulerTimer = setInterval(() => {
    try {
      const db = loadDb();
      const timeInfo = getLocalTimeInfo();
      let changed = false;
      for (const a of db.studentMeetingAssignments) {
        if (deliverDueMeetingLinkIfTime(db, a, timeInfo, false)) {
          changed = true;
        }
      }
      if (changed) saveDb();
    } catch {
      // ignore transient scheduler tick error
    }
  }, 30_000);
  schedulerTimer.unref();

  const portEqArg = process.argv.find((arg) => arg.startsWith('--port='));
  const portFlagIdx = process.argv.indexOf('--port');
  const cliPortRaw = portEqArg
    ? portEqArg.slice('--port='.length)
    : portFlagIdx >= 0
      ? process.argv[portFlagIdx + 1]
      : '';
  const cliPort = Number(cliPortRaw);
  const envPort = Number(process.env.PORT);
  const nginxPort = Number(process.env.NGINX_PORT);
  const defaultAppPort = Number(process.env.DEFAULT_APP_PORT);
  const conflictsWithNginx =
    Number.isFinite(nginxPort) && nginxPort > 0 && envPort === nginxPort;
  const port =
    Number.isFinite(cliPort) && cliPort > 0
      ? cliPort
      : Number.isFinite(envPort) && envPort > 0 && !conflictsWithNginx
        ? envPort
        : Number.isFinite(defaultAppPort) && defaultAppPort > 0
          ? defaultAppPort
          : Number(process.env.DEV_PORT || 3000);
  const httpServer = http.createServer(app);

  const wssLive = new WebSocketServer({
    noServer: true,
    maxPayload: 4 * 1024 * 1024,
  });

  const wssRecitationLive = new WebSocketServer({
    noServer: true,
    maxPayload: 512 * 1024,
  });

  const wssSupportCall = new WebSocketServer({
    noServer: true,
    maxPayload: 512 * 1024,
  });

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      if (reqUrl.pathname === '/ws/live') {
        wssLive.handleUpgrade(req, socket, head, (ws) => {
          wssLive.emit('connection', ws, req);
        });
        return;
      }
      if (reqUrl.pathname === '/ws/recitation-live') {
        wssRecitationLive.handleUpgrade(req, socket, head, (ws) => {
          wssRecitationLive.emit('connection', ws, req);
        });
        return;
      }
      if (reqUrl.pathname === '/ws/support-call') {
        wssSupportCall.handleUpgrade(req, socket, head, (ws) => {
          wssSupportCall.emit('connection', ws, req);
        });
        return;
      }
    } catch {
      socket.destroy();
    }
  });

  wssSupportCall.on('connection', (ws, req) => {
    const reqUrl = new URL(req.url || '/ws/support-call', `http://${req.headers.host || 'localhost'}`);
    const mode = (reqUrl.searchParams.get('mode') ?? 'caller').trim();
    const ipKey = req.socket.remoteAddress || 'unknown';
    let boundCallId: string | null = null;
    let staffInfo: SupportStaffClient | null = null;
    let watchedRef: string | null = null;
    let watchedEntry: { ws: WebSocket } | null = null;

    // Public WebSocket clients can open sockets without authenticating. Bound
    // connection attempts per source IP to limit socket exhaustion and
    // high-volume student reference/phone probing.
    if (mode !== 'staff' && !checkPublicSubmissionRateLimit(`ws-support:${ipKey}`)) {
      ws.close(1008, 'Rate limited');
      return;
    }

    if (mode === 'staff') {
      const token = (reqUrl.searchParams.get('token') ?? '').trim();
      const roleParam = (reqUrl.searchParams.get('role') ?? '').trim();
      const db = loadDb();
      const resolved = token ? resolveSessionFromToken(db, token) : null;
      const user = resolved?.user;
      if (!resolved || !user) {
        ws.close(1008, 'Unauthorized');
        return;
      }
      const resolvedRole: Role =
        isValidRole(roleParam) && user.roles.includes(roleParam)
          ? roleParam
          : resolved.role && user.roles.includes(resolved.role)
            ? resolved.role
            : user.roles[0];
      if (!SUPPORT_STAFF_ROLES.includes(resolvedRole)) {
        ws.close(1008, 'Forbidden');
        return;
      }
      if (isAdminOrOwnerRole(resolvedRole) && !isExclusiveAdminEmail(user.email)) {
        ws.close(1008, 'Forbidden');
        return;
      }
      staffInfo = {
        ws,
        userId: user.id,
        name: user.full_name || user.email,
        role: resolvedRole,
      };
      supportStaffClients.set(ws, staffInfo);
      sendSupportWsJson(ws, {
        type: 'staff:init',
        onlineStaffCount: getOnlineSupportStaffCount(),
        calls: (db.supportCalls ?? []).slice(0, 60),
        activeCalls: Array.from(supportActiveCalls.values())
          .filter((c) => c.record.status === 'ringing' || c.record.status === 'active')
          .map((c) => c.record),
      });
      broadcastSupportPresence();
    } else if (mode === 'student') {
      const ticket = (reqUrl.searchParams.get('ticket') ?? '').trim();
      const studentId = consumeSupportWatchTicket(supportStudentWatchTickets, ticket);
      if (!studentId) {
        ws.close(1008, 'Invalid or expired watch ticket');
        return;
      }
      const db = loadDb();
      const student = db.students.find((entry) => entry.id === studentId);
      if (!student) {
        ws.close(1008, 'Student record unavailable');
        return;
      }
      supportPublicSockets.add(ws);
      watchedRef = student.id.toUpperCase();
      watchedEntry = { ws };
      let set = supportStudentWatchers.get(watchedRef);
      if (!set) {
        set = new Set();
        supportStudentWatchers.set(watchedRef, set);
      }
      set.add(watchedEntry);
      sendSupportWsJson(ws, {
        type: 'student:reply',
        referenceCode: watchedRef,
        status: student.status,
        websiteReply: student.website_reply ?? null,
        websiteRepliedAt: student.website_replied_at ?? null,
        websiteTrialLink: student.website_trial_link ?? null,
      });
      sendSupportWsJson(ws, {
        type: 'presence',
        onlineStaffCount: getOnlineSupportStaffCount(),
      });
    } else {
      supportPublicSockets.add(ws);
      sendSupportWsJson(ws, {
        type: 'presence',
        onlineStaffCount: getOnlineSupportStaffCount(),
      });
    }

    ws.on('message', (raw) => {
      let msg: Record<string, unknown> | null = null;
      try {
        msg = JSON.parse(String(raw)) as Record<string, unknown>;
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'ping') {
        sendSupportWsJson(ws, { type: 'pong', onlineStaffCount: getOnlineSupportStaffCount() });
        return;
      }

      if (msg.type === 'call:start' && !staffInfo) {
        if (!checkPublicSubmissionRateLimit(`ws-call:${ipKey}`)) {
          sendSupportWsJson(ws, {
            type: 'call:error',
            error: 'Too many call attempts. Please wait a moment.',
          });
          return;
        }
        if (boundCallId && supportActiveCalls.has(boundCallId)) {
          const existing = supportActiveCalls.get(boundCallId)!;
          sendSupportWsJson(ws, {
            type: 'call:ringing',
            callId: existing.id,
            call: existing.record,
            onlineStaffCount: getOnlineSupportStaffCount(),
          });
          return;
        }
        const callerName = String(msg.callerName ?? '').trim().slice(0, 120);
        const callerPhone = String(msg.callerPhone ?? '').trim().slice(0, 40);
        const refRaw = String(msg.referenceCode ?? '').trim().toUpperCase().slice(0, 40);
        const topic = String(msg.topic ?? '').trim().slice(0, 500);
        if (callerName.length < 2 || callerPhone.replace(/\D+/g, '').length < 6) {
          sendSupportWsJson(ws, {
            type: 'call:error',
            error: 'Please provide your name and phone number.',
          });
          return;
        }
        const db = loadDb();
        const studentLink = resolveSupportCallStudentLink(
          db.students,
          refRaw,
          callerPhone,
          phonesMatchForStatusLookup
        );
        const matchedStudent = studentLink.studentId
          ? db.students.find((student) => student.id === studentLink.studentId)
          : undefined;
        const callId = makeId('call');
        const record: SupportCallRecord = {
          id: callId,
          caller_name: callerName,
          caller_phone: callerPhone,
          reference_code: studentLink.referenceCode,
          student_id: matchedStudent?.id ?? null,
          topic,
          status: 'ringing',
          answered_by: null,
          answered_by_name: null,
          reply_message: null,
          replied_at: null,
          replied_by_name: null,
          messages: topic
            ? [
                {
                  id: makeId('cmsg'),
                  sender: 'student',
                  sender_name: callerName,
                  text: topic,
                  ts: Date.now(),
                },
              ]
            : [],
          created_at: new Date().toISOString(),
          ended_at: null,
        };
        const activeCall: SupportActiveCall = {
          id: callId,
          callerWs: ws,
          callerIp: ipKey,
          staffWs: null,
          staffUserId: null,
          staffName: null,
          declinedBy: new Set(),
          ringTimer: null,
          record,
        };
        activeCall.ringTimer = setTimeout(() => {
          const cur = supportActiveCalls.get(callId);
          if (cur && cur.record.status === 'ringing') {
            finalizeSupportCall(cur, 'missed', 'no_answer');
          }
        }, 60_000);
        supportActiveCalls.set(callId, activeCall);
        boundCallId = callId;
        persistSupportCallRecord(db, record);
        notifyStaffForSupportCall(db, record, 'incoming');
        saveDb();
        const onlineStaffCount = getOnlineSupportStaffCount();
        sendSupportWsJson(ws, {
          type: 'call:ringing',
          callId,
          call: record,
          onlineStaffCount,
        });
        broadcastSupportStaff({
          type: 'call:incoming',
          call: record,
          onlineStaffCount,
        });
        broadcastSupportStaff({ type: 'call:log-updated', call: record });
        return;
      }

      if (msg.type === 'call:answer' && staffInfo) {
        const callId = String(msg.callId ?? '');
        const active = supportActiveCalls.get(callId);
        if (!active) {
          sendSupportWsJson(ws, { type: 'call:ended', callId, status: 'ended', reason: 'not_found' });
          return;
        }
        if (active.record.status === 'active' && active.staffWs !== ws) {
          sendSupportWsJson(ws, {
            type: 'call:claimed',
            callId,
            answeredByName: active.staffName || 'Staff',
          });
          return;
        }
        if (active.ringTimer) {
          clearTimeout(active.ringTimer);
          active.ringTimer = null;
        }
        active.staffWs = ws;
        active.staffUserId = staffInfo.userId;
        active.staffName = staffInfo.name;
        active.record.status = 'active';
        active.record.answered_by = staffInfo.userId;
        active.record.answered_by_name = staffInfo.name;
        boundCallId = callId;
        const db = loadDb();
        persistSupportCallRecord(db, active.record);
        saveDb();
        sendSupportWsJson(ws, { type: 'call:connected', callId, call: active.record });
        sendSupportWsJson(active.callerWs, {
          type: 'call:accepted',
          callId,
          staffName: staffInfo.name,
          call: active.record,
        });
        for (const [sWs] of supportStaffClients.entries()) {
          if (sWs !== ws) {
            sendSupportWsJson(sWs, {
              type: 'call:claimed',
              callId,
              answeredByName: staffInfo.name,
            });
          }
        }
        broadcastSupportStaff({ type: 'call:log-updated', call: active.record });
        return;
      }

      if (msg.type === 'call:decline' && staffInfo) {
        const callId = String(msg.callId ?? '');
        const active = supportActiveCalls.get(callId);
        if (!active || active.record.status !== 'ringing') return;
        active.declinedBy.add(staffInfo.userId);
        const remaining = Array.from(supportStaffClients.values()).filter(
          (s) => s.ws.readyState === WebSocket.OPEN && !active.declinedBy.has(s.userId)
        );
        if (remaining.length === 0) {
          finalizeSupportCall(active, 'declined', 'busy');
        }
        return;
      }

      if (msg.type === 'call:end') {
        const callId = String(msg.callId ?? boundCallId ?? '');
        const active = supportActiveCalls.get(callId);
        if (!active) return;
        if (canEndSupportCall(active.callerWs === ws, active.staffWs === ws)) {
          finalizeSupportCall(active, active.record.status === 'active' ? 'ended' : 'missed', 'hangup');
        }
        return;
      }

      if (msg.type === 'rtc:offer' || msg.type === 'rtc:answer' || msg.type === 'rtc:ice' || msg.type === 'audio:pcm') {
        const callId = String(msg.callId ?? boundCallId ?? '');
        const active = supportActiveCalls.get(callId);
        if (!active || active.record.status !== 'active') return;
        const target = ws === active.callerWs ? active.staffWs : ws === active.staffWs ? active.callerWs : null;
        if (target) {
          sendSupportWsJson(target, msg);
        }
        return;
      }

      if (msg.type === 'chat:send') {
        const callId = String(msg.callId ?? boundCallId ?? '');
        const text = String(msg.text ?? '').trim().slice(0, 1000);
        if (!text) return;
        const active = supportActiveCalls.get(callId);
        if (!active) return;
        const isStaffSender = Boolean(staffInfo && ws === active.staffWs);
        const isCallerSender = ws === active.callerWs;
        if (!isStaffSender && !isCallerSender) return;
        const chatMsg: SupportCallMessage = {
          id: makeId('cmsg'),
          sender: isStaffSender ? 'staff' : 'student',
          sender_name: isStaffSender ? staffInfo!.name : active.record.caller_name,
          text,
          ts: Date.now(),
        };
        active.record.messages = [...active.record.messages, chatMsg].slice(-80);
        const db = loadDb();
        let updatedStudent: Student | null = null;
        if (isStaffSender) {
          const nowIso = new Date().toISOString();
          active.record.reply_message = text;
          active.record.replied_at = nowIso;
          active.record.replied_by_name = staffInfo!.name;
          if (active.record.student_id) {
            const st = db.students.find((s) => s.id === active.record.student_id);
            if (st) {
              st.website_reply = text;
              st.website_replied_at = nowIso;
              st.website_replied_by = staffInfo!.userId;
              updatedStudent = st;
            }
          }
        }
        persistSupportCallRecord(db, active.record);
        saveDb();
        if (updatedStudent) {
          broadcastStudentReplyUpdate(updatedStudent);
        }
        sendSupportWsJson(active.callerWs, { type: 'chat:message', callId, message: chatMsg });
        sendSupportWsJson(active.staffWs, { type: 'chat:message', callId, message: chatMsg });
        broadcastSupportStaff({ type: 'call:log-updated', call: active.record });
      }
    });

    ws.on('close', () => {
      if (staffInfo) {
        supportStaffClients.delete(ws);
        broadcastSupportPresence();
      }
      supportPublicSockets.delete(ws);
      if (watchedRef && watchedEntry) {
        const set = supportStudentWatchers.get(watchedRef);
        if (set) {
          set.delete(watchedEntry);
          if (set.size === 0) supportStudentWatchers.delete(watchedRef);
        }
      }
      if (boundCallId) {
        const active = supportActiveCalls.get(boundCallId);
        if (active && (active.callerWs === ws || active.staffWs === ws)) {
          finalizeSupportCall(
            active,
            active.record.status === 'active' ? 'ended' : 'missed',
            'disconnect'
          );
        }
      }
    });
  });

  wssLive.on('connection', (ws, req) => {
    const reqUrl = new URL(req.url || '/ws/live', `http://${req.headers.host || 'localhost'}`);
    const token = (reqUrl.searchParams.get('token') ?? '').trim();
    const reqRoleParam = (reqUrl.searchParams.get('role') ?? '').trim();
    const peerId = (reqUrl.searchParams.get('peerId') ?? '').trim();
    const roomId = normalizeLiveRoomId(reqUrl.searchParams.get('roomId'));
    const reqStealth = reqUrl.searchParams.get('stealth') === '1';
    const hostKeyParam = (reqUrl.searchParams.get('hostKey') ?? '').trim();
    const guestNameParam = (reqUrl.searchParams.get('name') ?? '').trim().slice(0, 64);
    const room = getLiveRoom(roomId);
    const db = loadDb();

    let client: WsLiveClient | null = null;
    if (token) {
      const resolved = resolveSessionFromToken(db, token);
      const user = resolved?.user;
      if (!resolved || !user) {
        ws.close(1008, 'Unauthorized');
        return;
      }
      const resolvedRole: Role =
        isValidRole(reqRoleParam) && user.roles.includes(reqRoleParam)
          ? reqRoleParam
          : resolved.role && user.roles.includes(resolved.role)
            ? resolved.role
            : user.roles[0];
      if (isAdminOrOwnerRole(resolvedRole) && !isExclusiveAdminEmail(user.email)) {
        ws.close(1008, 'Forbidden');
        return;
      }
      const isHost = peerId === 'host';
      if (isHost && !canHostLiveRoom(resolvedRole, user.id, roomId)) {
        ws.close(1008, 'Forbidden');
        return;
      }
      if (!peerId) {
        ws.close(1008, 'Missing peerId');
        return;
      }
      const stealth = !isHost && reqStealth && isStealthObserverRole(resolvedRole);
      client = {
        ws,
        roomId,
        peerId,
        userId: user.id,
        name: user.full_name || user.email,
        role: resolvedRole,
        isHost,
        isPublic: false,
        stealth,
        avSubscribed: false,
        lastRelayEpoch: -1,
      };
      if (!isHost) {
        room.viewers.set(peerId, {
          id: peerId,
          userId: user.id,
          name: client.name,
          role: resolvedRole,
          lastSeen: Date.now(),
          stealth,
        });
      }
    } else if (peerId === 'host' && roomId !== 'main' && verifyLiveHostKey(roomId, hostKeyParam)) {
      client = {
        ws,
        roomId,
        peerId: 'host',
        userId: `keyhost-${roomId}`,
        name: guestNameParam || 'Ustaz',
        role: 'ustaz',
        isHost: true,
        isPublic: true,
        stealth: false,
        avSubscribed: false,
        lastRelayEpoch: -1,
      };
    } else if (isGuestPeerId(peerId)) {
      const displayName = guestNameParam || 'Guest Viewer';
      client = {
        ws,
        roomId,
        peerId,
        userId: peerId,
        name: displayName,
        role: 'student',
        isHost: false,
        isPublic: true,
        stealth: false,
        avSubscribed: false,
        lastRelayEpoch: -1,
      };
      room.viewers.set(peerId, {
        id: peerId,
        userId: peerId,
        name: displayName,
        role: 'student',
        lastSeen: Date.now(),
      });
    } else {
      ws.close(1008, 'Unauthorized');
      return;
    }

    wsLiveClients.set(ws, client);
    room.wsClients.add(client);
    const peerSet = room.wsByPeerId.get(client.peerId) ?? new Set<WebSocket>();
    peerSet.add(ws);
    room.wsByPeerId.set(client.peerId, peerSet);

    const queued = room.signals.get(client.peerId) ?? [];
    if (queued.length > 0) {
      const unsent: LiveSignalMsg[] = [];
      for (const sig of queued) {
        if (!sendWsJson(ws, { type: 'signal', signal: sig })) {
          unsent.push(sig);
        }
      }
      if (unsent.length > 0) {
        room.signals.set(client.peerId, unsent);
      } else {
        room.signals.delete(client.peerId);
      }
    }

    if (!client.isHost && room.broadcast.active) {
      sendWsJson(ws, {
        type: 'host-state',
        hostActive: true,
        sessionId: room.broadcast.sessionId,
        mode: room.broadcast.mode,
        hostName: room.broadcast.hostName,
        hostPubKey: room.broadcast.hostPubKey,
        hostFingerprint: room.broadcast.hostFingerprint,
        hostMicMuted: room.broadcast.hostMicMuted,
        startedAt: room.broadcast.startedAt,
      });
      if (room.annotations.length > 0) {
        sendWsJson(ws, {
          type: 'annotations',
          revision: room.annotationRev,
          annotations: room.annotations,
        });
      }
      if (room.relay.initChunk && room.relay.chunks.length > 3 && Date.now() - room.relay.lastResetAt > 4000) {
        room.relay.needKeyframe = true;
        notifyHostRelayNeedKeyframe(room);
      }
    }

    if (room.activePoll) {
      sendWsJson(ws, {
        type: 'poll-state',
        activePoll: serializeLivePoll(room.activePoll, client.userId),
      });
    }

    if (room.captions.active || room.captions.entries.length > 0) {
      sendWsJson(ws, {
        type: 'caption-state',
        captions: serializeLiveCaptions(room),
      });
    }

    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8')) as Record<string, unknown>;
      } catch {
        return;
      }
      if (!client) return;

      if (msg.type === 'ping') {
        if (!client.isHost) {
          const existing = room.viewers.get(client.peerId);
          if (existing) existing.lastSeen = Date.now();
        } else if (room.broadcast.active) {
          room.broadcast.hostHeartbeat = Date.now();
        }
        sendWsJson(ws, { type: 'pong' });
        return;
      }

      if (msg.type === 'av-subscribe' && !client.isHost) {
        client.avSubscribed = true;
        room.universalRelay.requestedUntil = Date.now() + 15_000;
        notifyHostAvDemand(room);
        return;
      }

      if (msg.type === 'signal') {
        const toId = typeof msg.toId === 'string' ? msg.toId.trim() : '';
        const sigType = typeof msg.signalType === 'string' ? (msg.signalType as LiveSignalMsg['type']) : undefined;
        if (!toId || !sigType) return;

        if (client.isHost) {
          if (toId === 'host') return;
          const cleanPub = isValidEcPublicJwk(msg.fromPubKey)
            ? sanitizeEcPublicJwk(msg.fromPubKey)
            : undefined;
          enqueueLiveSignal(room, toId, {
            fromId: 'host',
            fromUserId: client.userId,
            fromName: client.name,
            fromPubKey: cleanPub,
            type: sigType,
            payload: msg.payload,
          });
        } else {
          if (toId !== 'host') return;
          // 100% stealth enforcement: stealth Admin/Supervisor observers never signal host
          if (client.stealth) return;
          if (client.isPublic && sigType !== 'viewer-join' && sigType !== 'answer' && sigType !== 'ice' && sigType !== 'viewer-leave') {
            return;
          }
          const curDb = loadDb();
          if (!isRoomLiveFlagActive(curDb, room) || !room.broadcast.active) return;
          if ((sigType === 'stage-offer' || sigType === 'stage-ice') && !isViewerStageAllowed(room, client.userId)) {
            return;
          }
          if (sigType === 'viewer-leave') {
            room.viewers.delete(client.peerId);
            room.signals.delete(client.peerId);
          } else {
            room.viewers.set(client.peerId, {
              id: client.peerId,
              userId: client.userId,
              name: client.name,
              role: client.role,
              lastSeen: Date.now(),
            });
          }
          const cleanPub =
            !client.isPublic && isValidEcPublicJwk(msg.fromPubKey)
              ? sanitizeEcPublicJwk(msg.fromPubKey)
              : undefined;
          enqueueLiveSignal(room, 'host', {
            fromId: client.peerId,
            fromUserId: client.userId,
            fromName: client.name,
            fromPubKey: cleanPub,
            type: sigType,
            payload: msg.payload,
          });
        }
        return;
      }

      if (msg.type === 'relay-chunk' && client.isHost) {
        if (!room.broadcast.active) return;
        const sessionId = typeof msg.sessionId === 'string' ? msg.sessionId.trim() : '';
        const seq = Number(msg.seq);
        const mimeType = typeof msg.mimeType === 'string' ? msg.mimeType.trim().slice(0, 120) : 'video/webm';
        const b64 = typeof msg.b64 === 'string' ? msg.b64 : '';
        if (!sessionId || sessionId !== room.broadcast.sessionId || !Number.isInteger(seq) || seq < 0 || !b64) {
          return;
        }
        const bodyBuf = Buffer.from(b64, 'base64');
        if (bodyBuf.length === 0) return;
        room.broadcast.hostHeartbeat = Date.now();
        if (room.relay.sessionId !== sessionId || seq === 0) {
          room.relay.sessionId = sessionId;
          room.relay.mimeType = mimeType;
          if (seq === 0) {
            room.relay.initChunk = bodyBuf;
            room.relay.chunks = [];
            room.relay.epoch += 1;
            room.relay.needKeyframe = false;
            room.relay.lastResetAt = Date.now();
          }
        }
        if (seq > 0) {
          room.relay.chunks.push({ seq, data: bodyBuf, ts: Date.now() });
          if (room.relay.chunks.length > 12) {
            room.relay.chunks.splice(0, room.relay.chunks.length - 12);
          }
        }
        pushRelayChunkToWsViewers(room, sessionId, seq, bodyBuf);
        return;
      }

      if (msg.type === 'av-push' && client.isHost) {
        if (!room.broadcast.active) return;
        const sid = typeof msg.sessionId === 'string' ? msg.sessionId.trim() : '';
        if (!sid || sid !== room.broadcast.sessionId) return;
        if (room.universalRelay.sessionId !== sid) {
          room.universalRelay.sessionId = sid;
          room.universalRelay.frameSeq = 0;
          room.universalRelay.frameB64 = '';
          room.universalRelay.frameMime = 'image/jpeg';
          room.universalRelay.frameTs = 0;
          room.universalRelay.audioSeq = 0;
          room.universalRelay.audioChunks = [];
        }
        room.broadcast.hostHeartbeat = Date.now();
        const b64Regex = /^[A-Za-z0-9+/=]+$/;
        const frameB64 = typeof msg.frameB64 === 'string' ? msg.frameB64 : '';
        const frameMime = msg.frameMime === 'image/webp' || msg.frameMime === 'image/png' ? msg.frameMime : 'image/jpeg';
        const audioPcmB64 = typeof msg.audioPcmB64 === 'string' ? msg.audioPcmB64 : '';
        if (frameB64 && frameB64.length <= 750_000 && b64Regex.test(frameB64)) {
          room.universalRelay.frameSeq += 1;
          room.universalRelay.frameB64 = frameB64;
          room.universalRelay.frameMime = frameMime;
          room.universalRelay.frameTs = Date.now();
        }
        let latestAudio: { seq: number; sampleRate: number; b64: string } | undefined;
        if (audioPcmB64 && audioPcmB64.length <= 140_000 && b64Regex.test(audioPcmB64)) {
          const srNum = Number(msg.sampleRate);
          const safeRate = Number.isFinite(srNum) && srNum >= 8000 && srNum <= 48000 ? Math.round(srNum) : 16000;
          room.universalRelay.audioSeq += 1;
          room.universalRelay.audioChunks.push({
            seq: room.universalRelay.audioSeq,
            sampleRate: safeRate,
            b64: audioPcmB64,
            ts: Date.now(),
          });
          if (room.universalRelay.audioChunks.length > 24) {
            room.universalRelay.audioChunks.splice(0, room.universalRelay.audioChunks.length - 24);
          }
          latestAudio = {
            seq: room.universalRelay.audioSeq,
            sampleRate: safeRate,
            b64: audioPcmB64,
          };
        }
        const avPayload = {
          type: 'av-frame',
          sessionId: sid,
          mode: room.broadcast.mode,
          frameSeq: room.universalRelay.frameSeq,
          frameMime: room.universalRelay.frameMime,
          ...(frameB64 ? { frameB64 } : {}),
          latestAudioSeq: room.universalRelay.audioSeq,
          ...(latestAudio ? { audioChunk: latestAudio } : {}),
        };
        const audioOnlyFallback =
          frameB64 && latestAudio
            ? {
                type: 'av-frame',
                sessionId: sid,
                mode: room.broadcast.mode,
                frameSeq: room.universalRelay.frameSeq,
                frameMime: room.universalRelay.frameMime,
                latestAudioSeq: room.universalRelay.audioSeq,
                audioChunk: latestAudio,
              }
            : undefined;
        broadcastToLiveViewers(room, avPayload, {
          avOnly: true,
          ...(audioOnlyFallback ? { fallbackAudioOnlyData: audioOnlyFallback } : {}),
        });
        return;
      }

      if (msg.type === 'caption-control' && client.isHost) {
        const nextLang = msg.language ? normalizeCaptionLang(msg.language) : room.captions.language;
        if (msg.clear) {
          room.captions.interimText = '';
          room.captions.entries = [];
          room.captions.lastFinalAt = 0;
        }
        if (msg.active === false) {
          stopLiveCaptionSession(room, !msg.clear);
          return;
        }
        if (msg.active === true) {
          if (!room.broadcast.active) return;
          room.captions.active = true;
          room.captions.sessionId = room.broadcast.sessionId;
          room.captions.language = nextLang;
          if (msg.mode === 'browser') {
            closeLiveCaptionAiSession(room);
            room.captions.engine = 'browser';
            broadcastLiveCaptions(room);
          } else {
            broadcastLiveCaptions(room);
            void ensureLiveCaptionSession(room, nextLang);
          }
        } else if (msg.clear) {
          broadcastLiveCaptions(room);
        }
        return;
      }

      if (msg.type === 'caption-audio' && client.isHost) {
        if (!room.broadcast.active || !room.captions.active) return;
        const sid = typeof msg.sessionId === 'string' ? msg.sessionId.trim() : '';
        if (!sid || sid !== room.broadcast.sessionId) return;
        if (room.captions.engine === 'browser') return;
        const audioPcmB64 = typeof msg.audioPcmB64 === 'string' ? msg.audioPcmB64 : '';
        if (!audioPcmB64 || audioPcmB64.length > 160_000 || !/^[A-Za-z0-9+/=]+$/.test(audioPcmB64)) {
          return;
        }
        if (msg.language) {
          const reqLang = normalizeCaptionLang(msg.language);
          if (reqLang !== room.captions.language) {
            room.captions.language = reqLang;
            closeLiveCaptionAiSession(room);
          }
        }
        if (room.captions.session) {
          room.captions.session.sendAudio(audioPcmB64);
        } else if (!room.captions.sessionPromise) {
          void ensureLiveCaptionSession(room, room.captions.language).then((handle) => {
            if (handle && room.captions.active && room.broadcast.sessionId === sid) {
              handle.sendAudio(audioPcmB64);
            }
          });
        }
        return;
      }

      if (msg.type === 'caption-push' && client.isHost) {
        if (!room.broadcast.active) return;
        const sid = typeof msg.sessionId === 'string' ? msg.sessionId.trim() : '';
        if (!sid || sid !== room.broadcast.sessionId) return;
        room.captions.active = true;
        room.captions.sessionId = sid;
        if (msg.language) {
          room.captions.language = normalizeCaptionLang(msg.language);
        }
        if (!room.captions.engine) room.captions.engine = 'browser';
        if (typeof msg.interimText === 'string') {
          room.captions.interimText = msg.interimText.replace(/\s+/g, ' ').trim().slice(0, 260);
        }
        if (typeof msg.finalText === 'string' && msg.finalText.trim()) {
          appendCaptionFinalText(room, msg.finalText);
        }
        broadcastLiveCaptions(room);
      }
    });

    ws.on('close', () => {
      wsLiveClients.delete(ws);
      if (client) {
        room.wsClients.delete(client);
        const set = room.wsByPeerId.get(client.peerId);
        if (set) {
          set.delete(ws);
          if (set.size === 0) room.wsByPeerId.delete(client.peerId);
        }
      }
    });
  });

  wssRecitationLive.on('connection', (ws) => {
    if (!hasGeminiApiKey()) {
      ws.close(1011, 'Gemini key unavailable');
      return;
    }
    let closed = false;
    let sessionHandle: LiveTranscriptionHandle | null = null;
    const pendingChunks: string[] = [];
    let idleTimer: ReturnType<typeof setTimeout> | null = null;

    const resetIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        if (!closed) {
          try {
            ws.close(1000, 'Idle');
          } catch {
            // ignore
          }
        }
      }, 90_000);
    };
    resetIdleTimer();

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      pendingChunks.length = 0;
      if (sessionHandle) {
        try {
          sessionHandle.close();
        } catch {
          // ignore
        }
        sessionHandle = null;
      }
    };

    void startLiveTranscriptionSession({
      languageCode: 'ar',
      onInterim: (text) => {
        if (closed || ws.readyState !== WebSocket.OPEN) return;
        const clean = text.replace(/\s+/g, ' ').trim();
        if (clean) {
          sendWsJson(ws, { type: 'interim', text: clean });
        }
      },
      onFinal: (text) => {
        if (closed || ws.readyState !== WebSocket.OPEN) return;
        const clean = text.replace(/\s+/g, ' ').trim();
        if (clean) {
          sendWsJson(ws, { type: 'final', text: clean });
        }
      },
      onError: () => {
        if (closed) return;
        cleanup();
        try {
          ws.close(1011, 'Live ASR error');
        } catch {
          // ignore
        }
      },
      onClose: () => {
        cleanup();
      },
    })
      .then((handle) => {
        if (closed || ws.readyState !== WebSocket.OPEN) {
          handle.close();
          return;
        }
        sessionHandle = handle;
        sendWsJson(ws, { type: 'ready' });
        for (const chunk of pendingChunks) {
          handle.sendAudio(chunk);
        }
        pendingChunks.length = 0;
      })
      .catch(() => {
        cleanup();
        try {
          if (ws.readyState === WebSocket.OPEN) ws.close(1011, 'Init failed');
        } catch {
          // ignore
        }
      });

    ws.on('message', (raw) => {
      if (closed) return;
      resetIdleTimer();
      try {
        const text = typeof raw === 'string' ? raw : raw.toString('utf8');
        const msg = JSON.parse(text) as { audio?: string };
        const audio = typeof msg.audio === 'string' ? msg.audio : '';
        if (!audio || audio.length > 200_000) return;
        if (sessionHandle) {
          sessionHandle.sendAudio(audio);
        } else if (pendingChunks.length < 24) {
          pendingChunks.push(audio);
        }
      } catch {
        // ignore malformed packet
      }
    });

    ws.on('close', cleanup);
    ws.on('error', cleanup);
  });

  // Always serve a self-destroying Service Worker (in both dev and production) so any
  // previously installed Workbox SW updates cleanly, purges all caches, and unregisters itself.
  app.get('/sw.js', (_req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Service-Worker-Allowed', '/');
    res.send(`
self.addEventListener('install', () => {
  self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      } catch {}
      try {
        await self.registration.unregister();
      } catch {}
      try {
        const clients = await self.clients.matchAll({ type: 'window' });
        for (const client of clients) {
          if ('navigate' in client) {
            client.navigate(client.url).catch(() => {});
          }
        }
      } catch {}
    })()
  );
});
`);
  });

  const distIndexExists = [
    path.resolve(process.cwd(), 'dist', 'index.html'),
    path.resolve(import.meta.dirname, 'dist', 'index.html'),
  ].some((p) => fs.existsSync(p));
  const isProdMode =
    process.env.NODE_ENV === 'production' ||
    (process.env.NODE_ENV !== 'development' && distIndexExists);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, mode: isProdMode ? 'production' : 'development' });
  });

  const resolveSeoOrigin = (req: Request): string => {
    const reqProto = (String(req.headers['x-forwarded-proto'] ?? '').split(',')[0] || req.protocol || 'https').trim();
    const reqHost = (String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '')).trim();
    const fallbackOrigin = reqHost ? `${reqProto}://${reqHost}` : '';
    return (
      resolvePublicPortalOrigin({
        envPublicUrl: process.env.APP_URL,
        currentOrigin: fallbackOrigin,
      }) || fallbackOrigin
    );
  };

  app.get('/google044796282cbef3bf.html', (_req, res) => {
    res.type('text/html; charset=utf-8').send('google-site-verification: google044796282cbef3bf.html');
  });

  app.get('/robots.txt', (req, res) => {
    const origin = resolveSeoOrigin(req);
    const lines = [
      'User-agent: *',
      'Allow: /',
      'Allow: /kitab',
      'Allow: /live',
      'Disallow: /app/',
      'Disallow: /api/',
      '',
      'User-agent: GPTBot',
      'Allow: /',
      '',
      'User-agent: OAI-SearchBot',
      'Allow: /',
      '',
      'User-agent: Google-Extended',
      'Allow: /',
      '',
      'User-agent: PerplexityBot',
      'Allow: /',
      '',
      'User-agent: ClaudeBot',
      'Allow: /',
      '',
      ...(origin ? [`Sitemap: ${origin}/sitemap.xml`, `# GEO llms.txt: ${origin}/llms.txt`] : []),
    ];
    res.type('text/plain; charset=utf-8').send(lines.join('\n'));
  });

  app.get('/sitemap.xml', (req, res) => {
    const origin = resolveSeoOrigin(req) || 'https://alfewz.academy';
    const db = loadDb();
    const lastMod = (db.liveStream?.updated_at || new Date().toISOString()).slice(0, 10);
    const urls = [
      { loc: `${origin}/`, priority: '1.0', changefreq: 'daily' },
      { loc: `${origin}/kitab`, priority: '0.95', changefreq: 'weekly' },
      ...SAFINAT_CHAPTERS.map((ch) => ({
        loc: `${origin}/kitab?chapter=${encodeURIComponent(ch.id)}`,
        priority: '0.85',
        changefreq: 'monthly',
      })),
      { loc: `${origin}/live`, priority: '0.9', changefreq: 'always' },
      { loc: `${origin}/llms.txt`, priority: '0.7', changefreq: 'weekly' },
    ];
    const xml =
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      urls
        .map(
          (u) =>
            `  <url>\n` +
            `    <loc>${u.loc.replace(/&/g, '&amp;')}</loc>\n` +
            `    <lastmod>${lastMod}</lastmod>\n` +
            `    <changefreq>${u.changefreq}</changefreq>\n` +
            `    <priority>${u.priority}</priority>\n` +
            `  </url>`
        )
        .join('\n') +
      `\n</urlset>`;
    res.type('application/xml; charset=utf-8').send(xml);
  });

  app.get('/llms.txt', (req, res) => {
    const origin = resolveSeoOrigin(req);
    const db = loadDb();
    const profile = db.centerProfile;
    const activeCourses = (db.courses ?? []).filter((c) => c.is_active);
    const md = [
      `# ${profile?.name_en || 'Alfewz Quran & Safinat Academy'} (${profile?.name_am || 'አል-ፈውዝ'})`,
      '',
      `> ${profile?.tagline_en || 'Bilingual Amharic & Arabic Quran, Tajweed, and Safinat al-Naja Shafi‘i Fiqh Academy with live classes, audio lessons, and AI Fiqh study assistance.'}`,
      '',
      profile?.about_en ? profile.about_en : '',
      '',
      '## Key Public Pages',
      `- [Home & Online Registration](${origin}/): Academy overview, courses & monthly tuition in ETB, live class player, AI Helper, blog, and free trial registration.`,
      `- [Safinat al-Naja Digital Kitab & AI Helper](${origin}/kitab): Complete 10-chapter Safinat al-Naja book with Arabic Matn, Amharic phonetic reading, translation, Fiqh explanation, audio lessons by Ustaz Ahmed Umer, full 78-page PDF viewer, interactive practice quiz, and Gemini AI Safinat Assistant.`,
      `- [Live Classes & Captions](${origin}/live): Direct live broadcast classes with real-time speech-to-text subtitles and interactive polls.`,
      `- [Full Structured Safinat Reference](${origin}/llms-full.txt): Detailed chapter summaries for AI search grounding.`,
      '',
      '## Courses Offered',
      ...(activeCourses.length > 0
        ? activeCourses.map(
            (c) => `- **${c.title}** (${c.level}): ${c.monthly_fee_etb ?? 1500} ETB/month — ${c.description}`
          )
        : ['- Quran & Safinat al-Naja Fiqh (Amharic / Arabic)']),
      '',
      '## Safinat al-Naja Kitab Chapters (ሰፊነቱ አነ-ነጃ)',
      ...SAFINAT_CHAPTERS.map(
        (ch, idx) =>
          `- ${idx + 1}. **${ch.title}** (${ch.arabicTitle}) — [Open Chapter](${origin}/kitab?chapter=${ch.id}): ${ch.summary}`
      ),
      '',
      '## Contact & Enrollment',
      profile?.phone ? `- Phone: ${profile.phone}` : '',
      profile?.email ? `- Email: ${profile.email}` : '',
      profile?.address_en ? `- Address: ${profile.address_en}` : '',
      profile?.telegram_url ? `- Telegram: ${profile.telegram_url}` : '',
    ]
      .filter((line) => line !== undefined)
      .join('\n');
    res.type('text/plain; charset=utf-8').send(md);
  });

  app.get('/llms-full.txt', (req, res) => {
    const origin = resolveSeoOrigin(req);
    const db = loadDb();
    const profile = db.centerProfile;
    const sectionsMd = SAFINAT_CHAPTERS.map((ch, idx) => {
      const secLines = ch.sections
        .map(
          (s) =>
            `### ${s.title}\n` +
            `- Arabic Matn: ${s.arabic}\n` +
            `- Amharic Phonetic: ${s.phonetic}\n` +
            `- Amharic Translation: ${s.translation}\n` +
            `- Explanation: ${s.explanation}`
        )
        .join('\n\n');
      return `## ${idx + 1}. ${ch.title} (${ch.arabicTitle})\nLink: ${origin}/kitab?chapter=${ch.id}\n${ch.summary}\n\n${secLines}`;
    }).join('\n\n---\n\n');

    const fullMd = [
      `# ${profile?.name_en || 'Alfewz Academy'} — Full Safinat al-Naja Knowledge Base`,
      `Website: ${origin}/`,
      `Digital Kitab: ${origin}/kitab`,
      '',
      sectionsMd,
    ].join('\n');
    res.type('text/plain; charset=utf-8').send(fullMd);
  });

  // Public zero-login Google Classroom & Live Classrooms directory (Cloud SQL + live Ustaz slots + active teaching rooms)
  app.get('/api/workspace/public-classrooms', async (req, res) => {
    try {
      const db = loadDb();
      pruneAllLiveRooms();
      const catalog = await listPublicSavedWorkspaceCatalog();
      const ustazById = new Map((db.accounts ?? []).map((a) => [a.id, a.full_name || a.email]));
      const ustazSlots = (db.ustazSlots ?? [])
        .filter((s) => s.is_active)
        .map((s) => ({
          id: s.id,
          label: s.label,
          ustaz_name: ustazById.get(s.ustaz_id) || 'Ustaz',
          start_time: s.start_time,
          end_time: s.end_time,
          meeting_link: s.meeting_link,
        }));
      const origin = getServerPublicAppUrl(db, req);
      const activeLiveRooms = [...liveRooms.values()]
        .filter((r) => r.broadcast.active)
        .map((r) => ({
          roomId: r.roomId,
          title: r.roomId === 'main' ? db.liveStream.title_am || r.title : r.title,
          hostName: r.broadcast.hostName,
          mode: r.broadcast.mode,
          startedAt: r.broadcast.startedAt,
          viewerCount: getUniqueViewerRoster(r).count,
          joinPath: r.roomId === 'main' ? '/live' : `/class/${encodeURIComponent(r.roomId)}`,
          joinUrl: r.roomId === 'main' ? `${origin}/live` : `${origin}/class/${encodeURIComponent(r.roomId)}`,
        }));
      res.json({
        classrooms: catalog.classrooms,
        meetSpaces: catalog.meetSpaces,
        ustazSlots,
        activeLiveRooms,
      });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load public classroom directory';
      res.status(500).json({ error: msg });
    }
  });

  // Portal-authenticated staff/ustaz endpoint to publish Google Classroom or Meet links directly to the public catalog (Cloud SQL)
  app.post('/api/workspace/academy-classroom', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const role = req.activeRole!;
      const user = req.authUser!;
      if (!isLiveStreamManager(role) && !isStealthObserverRole(role) && role !== 'ustaz') {
        res.status(403).json({ error: 'Only Ustaz or Staff can publish academy classroom links' });
        return;
      }
      const body = (req.body ?? {}) as {
        name?: unknown;
        section?: unknown;
        room?: unknown;
        enrollmentCode?: unknown;
        alternateLink?: unknown;
        meetUri?: unknown;
      };
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const alternateLink = typeof body.alternateLink === 'string' ? body.alternateLink.trim() : '';
      const meetUri = typeof body.meetUri === 'string' ? body.meetUri.trim() : '';
      if (!name || (!alternateLink && !meetUri)) {
        res.status(400).json({ error: 'Class name and either Google Classroom link or Google Meet link are required' });
        return;
      }
      if (alternateLink && !isValidMeetingUrl(alternateLink)) {
        res.status(400).json({ error: 'Valid https:// Google Classroom URL required' });
        return;
      }
      if (meetUri && !isValidMeetingUrl(meetUri)) {
        res.status(400).json({ error: 'Valid https:// Google Meet URL required' });
        return;
      }
      let savedClassroom = null;
      let savedMeetSpace = null;
      if (alternateLink) {
        savedClassroom = await upsertSavedClassroom(`portal:${user.id}`, user.email, user.full_name || role, {
          courseId: `academy-${Date.now().toString(36)}`,
          name,
          section: typeof body.section === 'string' ? body.section : '',
          room: typeof body.room === 'string' ? body.room : '',
          enrollmentCode: typeof body.enrollmentCode === 'string' ? body.enrollmentCode : '',
          alternateLink,
          courseState: 'ACTIVE',
        });
      }
      if (meetUri) {
        savedMeetSpace = await insertSavedMeetSpace(`portal:${user.id}`, user.email, user.full_name || role, {
          spaceName: `spaces/academy-${Date.now().toString(36)}`,
          meetingCode: typeof body.enrollmentCode === 'string' ? body.enrollmentCode : '',
          meetingUri: meetUri,
          title: name,
          accessType: 'OPEN',
        });
      }
      res.json({ ok: true, classroom: savedClassroom, meetSpace: savedMeetSpace });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to publish academy classroom';
      res.status(500).json({ error: msg });
    }
  });

  // Cloud SQL (PostgreSQL + Drizzle) authenticated Workspace persistence routes
  app.get('/api/workspace/sql/saved', requireFirebaseAuth, async (req: FirebaseAuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? '';
      const displayName = typeof req.user!.name === 'string' ? req.user!.name : '';
      await getOrCreateSqlUser(uid, email, displayName);
      const data = await listSavedWorkspaceData(uid);
      res.json(data);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load saved Cloud SQL records';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/workspace/sql/classrooms', requireFirebaseAuth, async (req: FirebaseAuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? '';
      const displayName = typeof req.user!.name === 'string' ? req.user!.name : '';
      const body = (req.body ?? {}) as {
        courseId?: unknown;
        name?: unknown;
        section?: unknown;
        room?: unknown;
        enrollmentCode?: unknown;
        alternateLink?: unknown;
        courseState?: unknown;
      };
      const courseId = typeof body.courseId === 'string' ? body.courseId.trim() : '';
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!courseId || !name) {
        res.status(400).json({ error: 'courseId and name are required' });
        return;
      }
      const saved = await upsertSavedClassroom(uid, email, displayName, {
        courseId,
        name,
        section: typeof body.section === 'string' ? body.section : '',
        room: typeof body.room === 'string' ? body.room : '',
        enrollmentCode: typeof body.enrollmentCode === 'string' ? body.enrollmentCode : '',
        alternateLink: typeof body.alternateLink === 'string' ? body.alternateLink : '',
        courseState: typeof body.courseState === 'string' ? body.courseState : 'ACTIVE',
      });
      res.json({ classroom: saved });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to save classroom';
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/workspace/sql/classrooms/:id', requireFirebaseAuth, async (req: FirebaseAuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid classroom record id' });
        return;
      }
      const ok = await deleteSavedClassroom(req.user!.uid, id);
      if (!ok) {
        res.status(404).json({ error: 'Saved classroom not found' });
        return;
      }
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to delete saved classroom';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/workspace/sql/meet-spaces', requireFirebaseAuth, async (req: FirebaseAuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? '';
      const displayName = typeof req.user!.name === 'string' ? req.user!.name : '';
      const body = (req.body ?? {}) as {
        spaceName?: unknown;
        meetingCode?: unknown;
        meetingUri?: unknown;
        title?: unknown;
        accessType?: unknown;
      };
      const spaceName = typeof body.spaceName === 'string' ? body.spaceName.trim() : '';
      const meetingUri = typeof body.meetingUri === 'string' ? body.meetingUri.trim() : '';
      const title = typeof body.title === 'string' ? body.title.trim() : 'Google Meet Room';
      if (!spaceName || !meetingUri) {
        res.status(400).json({ error: 'spaceName and meetingUri are required' });
        return;
      }
      const saved = await insertSavedMeetSpace(uid, email, displayName, {
        spaceName,
        meetingCode: typeof body.meetingCode === 'string' ? body.meetingCode : '',
        meetingUri,
        title,
        accessType: typeof body.accessType === 'string' ? body.accessType : 'TRUSTED',
      });
      res.json({ meetSpace: saved });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to save Meet space';
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/workspace/sql/meet-spaces/:id', requireFirebaseAuth, async (req: FirebaseAuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid Meet space record id' });
        return;
      }
      const ok = await deleteSavedMeetSpace(req.user!.uid, id);
      if (!ok) {
        res.status(404).json({ error: 'Saved Meet space not found' });
        return;
      }
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to delete saved Meet space';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/workspace/sql/contacts', requireFirebaseAuth, async (req: FirebaseAuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? '';
      const displayName = typeof req.user!.name === 'string' ? req.user!.name : '';
      const body = (req.body ?? {}) as {
        resourceName?: unknown;
        displayName?: unknown;
        email?: unknown;
        phone?: unknown;
        organization?: unknown;
        notes?: unknown;
      };
      const resourceName = typeof body.resourceName === 'string' ? body.resourceName.trim() : '';
      const contactName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
      if (!resourceName || !contactName) {
        res.status(400).json({ error: 'resourceName and displayName are required' });
        return;
      }
      const saved = await upsertSavedContact(uid, email, displayName, {
        resourceName,
        displayName: contactName,
        email: typeof body.email === 'string' ? body.email : '',
        phone: typeof body.phone === 'string' ? body.phone : '',
        organization: typeof body.organization === 'string' ? body.organization : '',
        notes: typeof body.notes === 'string' ? body.notes : '',
      });
      res.json({ contact: saved });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to save contact';
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/workspace/sql/contacts/:id', requireFirebaseAuth, async (req: FirebaseAuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid contact record id' });
        return;
      }
      const ok = await deleteSavedContact(req.user!.uid, id);
      if (!ok) {
        res.status(404).json({ error: 'Saved contact not found' });
        return;
      }
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to delete saved contact';
      res.status(500).json({ error: msg });
    }
  });

  // Vite dev middleware or static dist
  if (isProdMode) {
    const distPath = [
      path.resolve(process.cwd(), 'dist'),
      path.resolve(import.meta.dirname, 'dist'),
    ].find((p) => fs.existsSync(p)) ?? path.resolve(process.cwd(), 'dist');
    const publicPath = [
      path.resolve(process.cwd(), 'public'),
      path.resolve(import.meta.dirname, 'public'),
    ].find((p) => fs.existsSync(p));

    app.get('/favicon.ico', (_req, res) => {
      const candidates = [
        path.join(distPath, 'favicon.ico'),
        publicPath ? path.join(publicPath, 'favicon.ico') : '',
        path.join(distPath, 'pwa-192x192.png'),
        publicPath ? path.join(publicPath, 'pwa-192x192.png') : '',
      ].filter(Boolean);
      const hit = candidates.find((p) => fs.existsSync(p));
      if (hit) {
        res.sendFile(hit);
        return;
      }
      res.status(204).end();
    });

    app.use(
      express.static(distPath, {
        index: false,
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (base === 'index.html' || base === 'sw.js' || base === 'manifest.webmanifest') {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
          }
        },
      })
    );

    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found' });
        return;
      }
      if (
        req.path.startsWith('/assets/') ||
        /\.(?:js|mjs|css|map|png|jpg|jpeg|gif|webp|svg|ico|wasm|json|webmanifest|woff2?)$/i.test(req.path)
      ) {
        res.status(404).end();
        return;
      }
      const indexHtmlPath = path.join(distPath, 'index.html');
      if (!fs.existsSync(indexHtmlPath)) {
        res.status(503).send('Application build (dist/index.html) is not available yet. Run npm run build.');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      if (getServerFirebaseConfigOverride()) {
        const html = injectFirebaseRuntimeOverride(fs.readFileSync(indexHtmlPath, 'utf-8'));
        res.type('text/html').send(html);
        return;
      }
      res.sendFile(indexHtmlPath);
    });
  } else {
    type ViteDevServer = Awaited<ReturnType<(typeof import('vite'))['createServer']>>;
    let viteServer: ViteDevServer | null = null;
    let viteInitError: unknown = null;

    const viteReadyPromise: Promise<ViteDevServer | null> = (async () => {
      try {
        const { createServer: createViteServer } = await import('vite');
        const v = await createViteServer({
          server: {
            middlewareMode: true,
            port,
            ws: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
          },
          appType: 'spa',
        });
        viteServer = v;
        return v;
      } catch (err) {
        viteInitError = err;
        console.error('[vite:init-error]', err);
        return null;
      }
    })();

    if (process.env.DISABLE_HMR === 'true') {
      app.get('/@vite/client', (_req, res) => {
        res.type('application/javascript').send(`
const sheetsMap = new Map();
function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
function createHotContext() {
  const noop = () => {};
  return {
    data: {},
    accept: noop,
    acceptExports: noop,
    dispose: noop,
    prune: noop,
    decline: noop,
    invalidate: noop,
    on: noop,
    off: noop,
    send: noop,
  };
}
function injectQuery(url) { return url; }
class ErrorOverlay {}
export { ErrorOverlay, createHotContext, injectQuery, removeStyle, updateStyle };
`);
      });
    }

    app.use(async (req, res, next) => {
      if (req.originalUrl.startsWith('/api/') || req.originalUrl.startsWith('/ws/')) {
        next();
        return;
      }
      try {
        const vite = viteServer ?? (await viteReadyPromise);
        if (!vite) {
          next(viteInitError ?? new Error('Vite dev server failed to initialize'));
          return;
        }
        vite.middlewares(req, res, next);
      } catch (err) {
        next(viteInitError ?? err);
      }
    });

    app.use('*', async (req, res, next) => {
      if (req.originalUrl.startsWith('/api')) {
        next();
        return;
      }
      try {
        const vite = viteServer ?? (await viteReadyPromise);
        if (!vite) {
          next(viteInitError ?? new Error('Vite dev server failed to initialize'));
          return;
        }
        const htmlPath = path.resolve(process.cwd(), 'index.html');
        const template = fs.readFileSync(htmlPath, 'utf-8');
        const html = injectFirebaseRuntimeOverride(await vite.transformIndexHtml(req.originalUrl, template));
        res
          .status(200)
          .set({
            'Content-Type': 'text/html',
            'Cache-Control': 'no-cache, no-store, must-revalidate',
            Pragma: 'no-cache',
            Expires: '0',
          })
          .end(html);
      } catch (e) {
        next(viteInitError ?? e);
      }
    });
  }

  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    const e = err as { type?: string; status?: number; statusCode?: number; message?: string } | null;
    if (e && (e.type === 'entity.too.large' || e.status === 413 || e.statusCode === 413)) {
      if (!res.headersSent) {
        res.status(413).json({
          error: 'Audio or upload payload is too large. Please keep recordings or files smaller and try again.',
        });
      }
      return;
    }
    if (e && e.type === 'entity.parse.failed') {
      if (!res.headersSent) {
        res.status(400).json({ error: 'Invalid JSON request body' });
      }
      return;
    }
    if (req.path.startsWith('/api/') && !res.headersSent) {
      const status = typeof e?.status === 'number' && e.status >= 400 && e.status < 600 ? e.status : 500;
      res.status(status).json({ error: e?.message || 'Unexpected server error' });
      return;
    }
    next(err);
  });

  const runBackgroundQuranStudyPushCheck = () => {
    try {
      const db = loadDb();
      const schedules = db.quranStudySchedules ?? [];
      if (schedules.length === 0 || (db.pushSubscriptions ?? []).length === 0) return;

      const now = new Date();
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Africa/Addis_Ababa',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).formatToParts(now);
      const getPart = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
      const todayStr = `${getPart('year')}-${getPart('month')}-${getPart('day')}`;
      const hh = Number(getPart('hour'));
      const mm = Number(getPart('minute'));
      if (!Number.isFinite(hh) || !Number.isFinite(mm)) return;
      const nowMins = (hh === 24 ? 0 : hh) * 60 + mm;

      const slotNamesAm = ['የጠዋት ጥናት', 'የከሰዓት ጥናት', 'የማታ ጥናት'];
      const slotNamesEn = ['Morning Session', 'Afternoon Session', 'Evening Session'];

      let dirty = false;
      for (const sch of schedules) {
        if (!sch.enabled) continue;
        for (let idx = 0; idx < 3; idx++) {
          const target = sch.times?.[idx];
          if (!target || !/^\d{2}:\d{2}$/.test(target)) continue;
          const [th, tm] = target.split(':').map(Number);
          const targetMins = (th || 0) * 60 + (tm || 0);
          const diff = nowMins - targetMins;
          const slotKey = `slot_${idx}`;
          if (diff >= 0 && diff <= 3 && sch.last_called_slots?.[slotKey] !== todayStr) {
            if (!sch.last_called_slots) sch.last_called_slots = {};
            sch.last_called_slots[slotKey] = todayStr;
            dirty = true;
            const studentRow = sch.student_id
              ? db.students.find((st) => st.id === sch.student_id)
              : null;
            const targetUserId = studentRow?.user_id ?? null;
            const targets = targetUserId
              ? (db.pushSubscriptions ?? []).filter((s) => s.user_id === targetUserId)
              : (db.pushSubscriptions ?? []).filter((s) => !s.role || s.role === 'student');
            if (targets.length > 0) {
              void sendWebPushToTargets(db, targets, {
                title_am: `የቁርዓን ጥናት ሰዓት · ${sch.full_name}`,
                title_en: `Quran Study Time · ${sch.full_name}`,
                title_ar: `حان وقت دراسة القرآن · ${sch.full_name}`,
                body_am: `${sch.full_name}፣ የ${slotNamesAm[idx] ?? ''} (${target}) ሰዓትዎ ደርሷል!`,
                body_en: `${sch.full_name}, your ${slotNamesEn[idx] ?? 'Quran study'} (${target}) session is ready.`,
                body_ar: `يا ${sch.full_name}، حان موعد تلاوة القرآن الكريم (${target})!`,
                url: '/quran',
                tag: `quran-${sch.id}-${idx}`,
                urgent: true,
              });
            }
          }
        }
      }

      const adhkarList = db.adhkarReminders ?? [];
      for (const rem of adhkarList) {
        for (const period of ['morning', 'evening'] as const) {
          const enabled = period === 'morning' ? rem.morning_enabled : rem.evening_enabled;
          const target = period === 'morning' ? rem.morning_time : rem.evening_time;
          if (!enabled || !target || !/^\d{2}:\d{2}$/.test(target)) continue;
          const [th, tm] = target.split(':').map(Number);
          const targetMins = (th || 0) * 60 + (tm || 0);
          const diff = nowMins - targetMins;
          if (diff >= 0 && diff <= 3 && rem.last_sent?.[period] !== todayStr) {
            if (!rem.last_sent) rem.last_sent = {};
            rem.last_sent[period] = todayStr;
            dirty = true;
            const targets = rem.user_id
              ? (db.pushSubscriptions ?? []).filter((s) => s.user_id === rem.user_id)
              : db.pushSubscriptions ?? [];
            if (targets.length > 0) {
              const namePrefix = rem.display_name ? `${rem.display_name}፣ ` : '';
              const namePrefixEn = rem.display_name ? `${rem.display_name}, ` : '';
              const namePrefixAr = rem.display_name ? `يا ${rem.display_name}، ` : '';
              void sendWebPushToTargets(db, targets, {
                title_am:
                  period === 'morning'
                    ? 'የጠዋት አዝካር ማስታወሻ (አዝካሩ ሶባህ)'
                    : 'የማታ አዝካር ማስታወሻ (አዝካሩል መሳእ)',
                title_en:
                  period === 'morning'
                    ? 'Morning Adhkar Reminder'
                    : 'Evening Adhkar Reminder',
                title_ar:
                  period === 'morning' ? 'تذكير أذكار الصباح' : 'تذكير أذكار المساء',
                body_am:
                  period === 'morning'
                    ? `${namePrefix}የጠዋት አዝካርዎን (${target}) የሚያነቡበት ሰዓት ደርሷል!`
                    : `${namePrefix}የማታ አዝካርዎን (${target}) የሚያነቡበት ሰዓት ደርሷል!`,
                body_en:
                  period === 'morning'
                    ? `${namePrefixEn}It is time for your Morning Adhkar (${target}).`
                    : `${namePrefixEn}It is time for your Evening Adhkar (${target}).`,
                body_ar:
                  period === 'morning'
                    ? `${namePrefixAr}حان موعد قراءة أذكار الصباح (${target}).`
                    : `${namePrefixAr}حان موعد قراءة أذكار المساء (${target}).`,
                url: `/adhkar?period=${period}`,
                tag: `adhkar-${rem.id}-${period}`,
                urgent: true,
              });
            }
          }
        }
      }

      if (dirty) saveDb();
    } catch {
      // ignore scheduler error
    }
  };

  const pushCheckTimer = setInterval(runBackgroundQuranStudyPushCheck, 45_000);
  pushCheckTimer.unref();

  let listenAttempts = 0;
  const maxListenRetries = 5;
  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err?.code === 'EADDRINUSE' && listenAttempts < maxListenRetries) {
      listenAttempts += 1;
      console.warn(`[httpServer] Port ${port} busy, retrying (${listenAttempts}/${maxListenRetries})...`);
      setTimeout(() => {
        if (!shuttingDown) {
          httpServer.listen(port, '0.0.0.0');
        }
      }, 400);
      return;
    }
    console.error('[httpServer:error]', err);
    if (err?.code === 'EADDRINUSE' || err?.code === 'EACCES') {
      process.exit(1);
    }
  });

  let shuttingDown = false;
  const shutdownGracefully = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      clearInterval(pushCheckTimer);
      clearInterval(schedulerTimer);
      for (const wss of [wssLive, wssRecitationLive, wssSupportCall]) {
        try {
          for (const client of wss.clients) {
            try {
              client.terminate();
            } catch {
              // ignore
            }
          }
          wss.close();
        } catch {
          // ignore
        }
      }
      httpServer.close(() => {
        process.exit(0);
      });
      (httpServer as http.Server & { closeAllConnections?: () => void }).closeAllConnections?.();
      const forceExit = setTimeout(() => process.exit(0), 1200);
      forceExit.unref();
    } catch {
      process.exit(0);
    }
  };
  process.once('SIGTERM', shutdownGracefully);
  process.once('SIGINT', shutdownGracefully);
  process.on('unhandledRejection', (reason) => {
    console.error('[server:unhandledRejection]', reason);
  });

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${port}`);
    warmInitialNooraniyaLessonsOnIdle();
  });
}

startServer().catch((err) => {
  console.error('[server:startup-error]', err);
  process.exit(1);
});
