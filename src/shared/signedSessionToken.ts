import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { isValidRole } from './roles.ts';
import type { Role } from './types.ts';

export interface SignedSessionPayload {
  uid: string;
  role: Role;
  pv: string;
  iat: number;
  exp: number;
  jti: string;
}

export function passwordVersionTag(storedPassword: string): string {
  return createHash('sha256').update(storedPassword || '', 'utf8').digest('hex').slice(0, 12);
}

export function signSignedSessionToken(payload: SignedSessionPayload, secret: string): string {
  if (typeof secret !== 'string' || !secret) throw new Error('Session signing secret is required.');
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = createHmac('sha256', secret).update(b64).digest('base64url');
  return 'v2.' + b64 + '.' + signature;
}

export function verifySignedSessionToken(
  token: string | null | undefined,
  secret: string,
  nowMs = Date.now()
): SignedSessionPayload | null {
  if (typeof token !== 'string' || token.length < 32 || token.length > 512) return null;
  if (typeof secret !== 'string' || !secret || !Number.isFinite(nowMs)) return null;
  if (!token.startsWith('v2.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const b64 = parts[1];
  const signature = parts[2];
  if (!b64 || !signature) return null;

  try {
    const expected = createHmac('sha256', secret).update(b64).digest('base64url');
    const expectedBytes = Buffer.from(expected, 'utf8');
    const actualBytes = Buffer.from(signature, 'utf8');
    if (expectedBytes.length !== actualBytes.length || !timingSafeEqual(expectedBytes, actualBytes)) {
      return null;
    }

    const value = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (
      typeof value.uid !== 'string' || !value.uid.trim() || value.uid.trim() !== value.uid || value.uid.length > 256 ||
      typeof value.role !== 'string' || !isValidRole(value.role) ||
      typeof value.pv !== 'string' || !/^[a-f0-9]{12}$/.test(value.pv) ||
      typeof value.iat !== 'number' || !Number.isSafeInteger(value.iat) || value.iat < 0 ||
      typeof value.exp !== 'number' || !Number.isSafeInteger(value.exp) || value.exp <= value.iat ||
      typeof value.jti !== 'string' || !/^[a-f0-9]{16}$/.test(value.jti)
    ) {
      return null;
    }
    // Reject tokens issued in the future and treat exp as an exclusive boundary.
    if (value.iat > nowMs || nowMs >= value.exp) return null;

    return {
      uid: value.uid,
      role: value.role,
      pv: value.pv,
      iat: value.iat,
      exp: value.exp,
      jti: value.jti,
    };
  } catch {
    return null;
  }
}
