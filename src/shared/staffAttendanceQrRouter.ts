import express, { type Request, type RequestHandler, type Response, type Router } from 'express';
import type { PoolClient } from 'pg';
import { perms } from './roles.ts';
import { getStaffAttendanceDate } from './staffAttendanceDate.ts';
import { hashStaffAttendanceQrToken } from './staffAttendanceQr.ts';
import type { SessionAuthedRequest } from './sessionAuthMiddleware.ts';
import {
  listSqlStaffAttendanceQrRoster,
  issueSqlStaffAttendanceQrCredential,
  revokeSqlStaffAttendanceQrCredential,
} from '../db/staffAttendanceQrService.ts';
import {
  recordStaffAttendanceQrCheckIn,
  recordStaffAttendanceQrCheckOut,
} from '../db/staffAttendanceQrFlow.ts';

export type StaffAttendanceQrTransaction = <T>(
  work: (client: PoolClient) => Promise<T>
) => Promise<T>;

interface RateLimitBucket {
  windowStartedAt: number;
  count: number;
}

export class StaffAttendanceQrRateLimiter {
  private readonly buckets = new Map<string, RateLimitBucket>();

  constructor(
    private readonly options: {
      limit?: number;
      windowMs?: number;
      maxEntries?: number;
      now?: () => number;
    } = {}
  ) {}

  allow(key: string): boolean {
    const now = (this.options.now ?? Date.now)();
    const windowMs = this.options.windowMs ?? 60_000;
    const limit = this.options.limit ?? 30;
    const maxEntries = this.options.maxEntries ?? 5_000;
    const existing = this.buckets.get(key);

    if (existing && now - existing.windowStartedAt < windowMs) {
      if (existing.count >= limit) return false;
      existing.count++;
      return true;
    }

    this.buckets.set(key, { windowStartedAt: now, count: 1 });
    this.prune(now, windowMs, maxEntries);
    return true;
  }

  private prune(now: number, windowMs: number, maxEntries: number): void {
    for (const [key, bucket] of this.buckets) {
      if (now - bucket.windowStartedAt >= windowMs) this.buckets.delete(key);
    }
    while (this.buckets.size > maxEntries) {
      const oldest = this.buckets.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.buckets.delete(oldest);
    }
  }

  get size(): number {
    return this.buckets.size;
  }
}

function getAuthRequest(req: Request): SessionAuthedRequest {
  return req as SessionAuthedRequest;
}

function requireAttendanceManager(req: Request, res: Response): string | null {
  const auth = getAuthRequest(req);
  const actorId = auth.authUser?.id;
  if (!actorId || !auth.activeRole || !perms.manageStaffAttendance(auth.activeRole)) {
    res.status(403).json({ error: 'FORBIDDEN' });
    return null;
  }
  return actorId;
}

function sendUnavailable(res: Response): void {
  res.status(503).json({ error: 'SERVICE_UNAVAILABLE' });
}

export function createStaffAttendanceQrRouter(deps: {
  requireAuth: RequestHandler;
  withTransaction: StaffAttendanceQrTransaction;
  now?: () => Date;
  rateLimiter?: StaffAttendanceQrRateLimiter;
  globalRateLimiter?: StaffAttendanceQrRateLimiter;
}): Router {
  const router = express.Router();
  const now = deps.now ?? (() => new Date());
  const rateLimiter = deps.rateLimiter ?? new StaffAttendanceQrRateLimiter({ limit: 30, windowMs: 60_000, maxEntries: 5_000 });
  const globalRateLimiter = deps.globalRateLimiter ?? new StaffAttendanceQrRateLimiter({ limit: 1_000, windowMs: 60_000, maxEntries: 1 });

  router.get('/staff-attendance/qr/roster', deps.requireAuth, async (req, res) => {
    const actorId = requireAttendanceManager(req, res);
    if (!actorId) return;
    try {
      const roster = await deps.withTransaction((client) => listSqlStaffAttendanceQrRoster(client));
      res.json(roster);
    } catch {
      sendUnavailable(res);
    }
  });

  router.post('/staff-attendance/qr/credentials', deps.requireAuth, async (req, res) => {
    const issuedBy = requireAttendanceManager(req, res);
    if (!issuedBy) return;
    const staffUserId = req.body?.staffUserId;
    if (typeof staffUserId !== 'string' || !staffUserId.trim() || staffUserId.trim() !== staffUserId) {
      res.status(400).json({ error: 'INVALID_STAFF_USER_ID' });
      return;
    }
    try {
      const result = await deps.withTransaction((client) =>
        issueSqlStaffAttendanceQrCredential(client, { staffUserId, issuedBy })
      );
      // The raw credential is returned once. Never log or persist this response.
      res.status(201).json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('not eligible')) {
        res.status(404).json({ error: 'STAFF_NOT_ELIGIBLE' });
        return;
      }
      if (message.includes('not authorized')) {
        res.status(403).json({ error: 'FORBIDDEN' });
        return;
      }
      if (message.includes('must be a non-empty')) {
        res.status(400).json({ error: 'INVALID_STAFF_USER_ID' });
        return;
      }
      sendUnavailable(res);
    }
  });

  router.delete('/staff-attendance/qr/credentials/:staffUserId', deps.requireAuth, async (req, res) => {
    const revokedBy = requireAttendanceManager(req, res);
    if (!revokedBy) return;
    const staffUserId = req.params.staffUserId;
    if (!staffUserId || staffUserId.trim() !== staffUserId) {
      res.status(400).json({ error: 'INVALID_STAFF_USER_ID' });
      return;
    }
    try {
      const revoked = await deps.withTransaction((client) =>
        revokeSqlStaffAttendanceQrCredential(client, { staffUserId, revokedBy })
      );
      res.json({ revoked });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('not authorized')) {
        res.status(403).json({ error: 'FORBIDDEN' });
        return;
      }
      if (message.includes('must be a non-empty')) {
        res.status(400).json({ error: 'INVALID_STAFF_USER_ID' });
        return;
      }
      sendUnavailable(res);
    }
  });

  router.post('/staff-attendance/qr/check-in', async (req, res) => {
    if (!globalRateLimiter.allow('global')) {
      res.status(429).json({ error: 'RATE_LIMITED' });
      return;
    }
    const tokenHash = hashStaffAttendanceQrToken(req.body?.token);
    if (!tokenHash) {
      res.status(401).json({ status: 'invalid' });
      return;
    }
    if (!rateLimiter.allow(tokenHash)) {
      res.status(429).json({ error: 'RATE_LIMITED' });
      return;
    }
    const checkedAt = now();
    const attendanceDate = getStaffAttendanceDate(checkedAt);
    if (!attendanceDate) {
      sendUnavailable(res);
      return;
    }
    try {
      const result = await deps.withTransaction((client) =>
        recordStaffAttendanceQrCheckIn(client, { tokenHash, attendanceDate, checkedAt })
      );
      if (result.status === 'invalid') {
        res.status(401).json({ status: 'invalid' });
      } else if (result.status === 'already_recorded') {
        res.status(409).json({ status: 'already_recorded' });
      } else {
        res.json({ status: 'recorded', attendanceDate, checkedAt: result.record.check_in_at });
      }
    } catch {
      sendUnavailable(res);
    }
  });

  router.post('/staff-attendance/qr/check-out', async (req, res) => {
    if (!globalRateLimiter.allow('global')) {
      res.status(429).json({ error: 'RATE_LIMITED' });
      return;
    }
    const tokenHash = hashStaffAttendanceQrToken(req.body?.token);
    if (!tokenHash) {
      res.status(401).json({ status: 'invalid' });
      return;
    }
    if (!rateLimiter.allow(tokenHash)) {
      res.status(429).json({ error: 'RATE_LIMITED' });
      return;
    }
    const checkedOutAt = now();
    const attendanceDate = getStaffAttendanceDate(checkedOutAt);
    if (!attendanceDate) {
      sendUnavailable(res);
      return;
    }
    try {
      const result = await deps.withTransaction((client) =>
        recordStaffAttendanceQrCheckOut(client, { tokenHash, attendanceDate, checkedOutAt })
      );
      if (result.status === 'invalid') {
        res.status(401).json({ status: 'invalid' });
      } else if (result.status === 'not_checked_in') {
        res.status(409).json({ status: 'not_checked_in' });
      } else {
        res.json({ status: 'recorded', attendanceDate, checkedOutAt: result.record.check_out_at });
      }
    } catch {
      sendUnavailable(res);
    }
  });

  return router;
}
