import express, { type Request, type RequestHandler, type Response, type Router } from 'express';
import { getStaffAttendanceDate } from '../src/shared/staffAttendanceDate.ts';
import { hashStaffAttendanceQrToken } from '../src/shared/staffAttendanceQr.ts';
import { perms } from '../src/shared/roles.ts';
import type { Role } from '../src/shared/types.ts';
import type {
  StaffAttendanceQrCheckInResult,
  StaffAttendanceQrCheckOutResult,
} from '../src/db/staffAttendanceQrFlow.ts';

interface StaffAttendanceAuthedRequest extends Request {
  authUser?: { id: string };
  activeRole?: Role;
}

export interface StaffAttendanceQrRouterDependencies {
  enabled: boolean;
  requireAuth: RequestHandler;
  issue(input: { staffUserId: string; issuedBy: string }): Promise<{ token: string }>;
  revoke(input: { staffUserId: string; revokedBy: string }): Promise<boolean>;
  checkIn(input: { tokenHash: string; attendanceDate: string; checkedAt: Date }): Promise<StaffAttendanceQrCheckInResult>;
  checkOut(input: { tokenHash: string; attendanceDate: string; checkedOutAt: Date }): Promise<StaffAttendanceQrCheckOutResult>;
  now?: () => Date;
  getAttendanceDate?: (value: Date) => string | null;
  hashToken?: (token: unknown) => string | null;
  maxScanAttemptsPerMinute?: number;
}

function sendDisabled(res: Response): void {
  res.status(503).json({ error: 'STAFF_ATTENDANCE_QR_NOT_ENABLED' });
}

function readStaffUserId(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const value = (body as Record<string, unknown>).staffUserId;
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 256
    ? value.trim()
    : null;
}

function readToken(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const value = (body as Record<string, unknown>).token;
  return typeof value === 'string' && value.length <= 256 ? value : null;
}

export function createIpRateLimiter(maxAttempts: number, maxEntries = 2000) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  return (req: Request): boolean => {
    const now = Date.now();
    const ip = (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 128);
    if (buckets.size >= maxEntries) {
      for (const [key, bucket] of buckets) {
        if (now >= bucket.resetAt) buckets.delete(key);
      }
      // Bound memory use if an attacker rotates source addresses inside a window.
      if (!buckets.has(ip) && buckets.size >= maxEntries) return false;
    }
    const current = buckets.get(ip);
    if (!current || now >= current.resetAt) {
      buckets.set(ip, { count: 1, resetAt: now + 60_000 });
      return true;
    }
    if (current.count >= maxAttempts) return false;
    current.count += 1;
    return true;
  };
}

/**
 * QR API router. The SQL-backed feature remains disabled unless explicitly
 * enabled after account backfill and route-cutover readiness checks.
 * The in-process IP limiter is a defense-in-depth control, not a distributed
 * rate limiter; multi-instance deployments must add a shared limiter.
 */
export function createStaffAttendanceQrRouter(
  dependencies: StaffAttendanceQrRouterDependencies
): Router {
  const router = express.Router();
  const now = dependencies.now ?? (() => new Date());
  const getDate = dependencies.getAttendanceDate ?? getStaffAttendanceDate;
  const hashToken = dependencies.hashToken ?? hashStaffAttendanceQrToken;
  const allowScan = createIpRateLimiter(dependencies.maxScanAttemptsPerMinute ?? 60);

  router.post('/issue', dependencies.requireAuth, async (req, res) => {
    if (!dependencies.enabled) return sendDisabled(res);
    const authed = req as StaffAttendanceAuthedRequest;
    if (!authed.activeRole || !perms.manageStaffAttendance(authed.activeRole)) {
      res.status(403).json({ error: 'FORBIDDEN' });
      return;
    }
    const staffUserId = readStaffUserId(req.body);
    if (!staffUserId || !authed.authUser?.id) {
      res.status(400).json({ error: 'INVALID_REQUEST' });
      return;
    }
    try {
      const result = await dependencies.issue({ staffUserId, issuedBy: authed.authUser.id });
      res.status(201).json({ ok: true, token: result.token });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('not authorized')) {
        res.status(403).json({ error: 'FORBIDDEN' });
      } else if (message.includes('not eligible')) {
        res.status(400).json({ error: 'STAFF_NOT_ELIGIBLE' });
      } else {
        res.status(500).json({ error: 'STAFF_ATTENDANCE_QR_UNAVAILABLE' });
      }
    }
  });

  router.post('/revoke', dependencies.requireAuth, async (req, res) => {
    if (!dependencies.enabled) return sendDisabled(res);
    const authed = req as StaffAttendanceAuthedRequest;
    if (!authed.activeRole || !perms.manageStaffAttendance(authed.activeRole)) {
      res.status(403).json({ error: 'FORBIDDEN' });
      return;
    }
    const staffUserId = readStaffUserId(req.body);
    if (!staffUserId || !authed.authUser?.id) {
      res.status(400).json({ error: 'INVALID_REQUEST' });
      return;
    }
    try {
      const revoked = await dependencies.revoke({ staffUserId, revokedBy: authed.authUser.id });
      res.json({ ok: true, revoked });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      res.status(message.includes('not authorized') ? 403 : 500).json({
        error: message.includes('not authorized') ? 'FORBIDDEN' : 'STAFF_ATTENDANCE_QR_UNAVAILABLE',
      });
    }
  });

  router.post('/check-in', async (req, res) => {
    if (!dependencies.enabled) return sendDisabled(res);
    if (!allowScan(req)) {
      res.setHeader('Retry-After', '60');
      res.status(429).json({ error: 'TOO_MANY_ATTEMPTS' });
      return;
    }
    const token = readToken(req.body);
    const tokenHash = token ? hashToken(token) : null;
    const attendanceDate = getDate(now());
    if (!tokenHash || !attendanceDate) {
      res.status(401).json({ error: 'INVALID_QR' });
      return;
    }
    try {
      const result = await dependencies.checkIn({ tokenHash, attendanceDate, checkedAt: now() });
      if (result.status === 'invalid') {
        res.status(401).json({ error: 'INVALID_QR' });
      } else if (result.status === 'already_recorded') {
        res.status(409).json({ error: 'ATTENDANCE_ALREADY_RECORDED' });
      } else {
        res.json({ ok: true, attendanceDate, checkInAt: result.record.check_in_at });
      }
    } catch {
      res.status(500).json({ error: 'STAFF_ATTENDANCE_UNAVAILABLE' });
    }
  });

  router.post('/check-out', async (req, res) => {
    if (!dependencies.enabled) return sendDisabled(res);
    if (!allowScan(req)) {
      res.setHeader('Retry-After', '60');
      res.status(429).json({ error: 'TOO_MANY_ATTEMPTS' });
      return;
    }
    const token = readToken(req.body);
    const tokenHash = token ? hashToken(token) : null;
    const attendanceDate = getDate(now());
    if (!tokenHash || !attendanceDate) {
      res.status(401).json({ error: 'INVALID_QR' });
      return;
    }
    try {
      const result = await dependencies.checkOut({ tokenHash, attendanceDate, checkedOutAt: now() });
      if (result.status === 'invalid') {
        res.status(401).json({ error: 'INVALID_QR' });
      } else if (result.status === 'not_checked_in') {
        res.status(409).json({ error: 'CHECK_IN_REQUIRED' });
      } else {
        res.json({ ok: true, attendanceDate, checkOutAt: result.record.check_out_at });
      }
    } catch {
      res.status(500).json({ error: 'STAFF_ATTENDANCE_UNAVAILABLE' });
    }
  });

  return router;
}
