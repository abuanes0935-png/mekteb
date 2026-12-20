import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const TOKEN_PREFIX = 'alf-staff-v1.';
const TOKEN_PATTERN = /^alf-staff-v1\.[A-Za-z0-9_-]{43}$/;
const HASH_PATTERN = /^[a-f0-9]{64}$/;

/**
 * Creates a high-entropy, opaque credential for a staff attendance QR code.
 * The raw token is returned once for QR rendering; persist only token_hash.
 */
export function createStaffAttendanceQrCredential(): { token: string; token_hash: string } {
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
  return { token, token_hash: hashStaffAttendanceQrToken(token)! };
}

/** Hashes only well-formed QR credentials; malformed input is rejected. */
export function hashStaffAttendanceQrToken(token: unknown): string | null {
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return null;
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Compares a presented QR credential with its stored SHA-256 hash. */
export function matchesStaffAttendanceQrToken(token: unknown, storedHash: unknown): boolean {
  const presentedHash = hashStaffAttendanceQrToken(token);
  if (!presentedHash || typeof storedHash !== 'string' || !HASH_PATTERN.test(storedHash)) {
    return false;
  }
  return timingSafeEqual(Buffer.from(presentedHash, 'hex'), Buffer.from(storedHash, 'hex'));
}
