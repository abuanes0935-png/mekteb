import crypto from 'node:crypto';

export const EXCLUSIVE_ADMIN_EMAIL = (
  process.env.EXCLUSIVE_ADMIN_EMAIL || 'abuanes0935@gmail.com'
)
  .trim()
  .toLowerCase();

export function isExclusiveAdminEmail(email?: string | null): boolean {
  return (email ?? '').trim().toLowerCase() === EXCLUSIVE_ADMIN_EMAIL;
}

export function isRecoveryKeyConfigured(): boolean {
  return Boolean((process.env.ADMIN_RECOVERY_KEY ?? '').trim());
}

export function verifyAdminRecoveryKey(candidate?: string | null): boolean {
  const configured = (process.env.ADMIN_RECOVERY_KEY ?? '').trim();
  const provided = (candidate ?? '').trim();
  if (!configured || !provided) return false;
  const expectedHash = crypto.createHash('sha256').update(configured, 'utf8').digest();
  const actualHash = crypto.createHash('sha256').update(provided, 'utf8').digest();
  return crypto.timingSafeEqual(expectedHash, actualHash);
}

export function hashRecoveryKey(rawKey: string): string {
  const clean = rawKey.trim();
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(clean, salt, 64).toString('hex');
  return `scrypt-rk:${salt}:${derived}`;
}

export function verifyRecoveryKeyHash(candidate?: string | null, storedHash?: string | null): boolean {
  const provided = (candidate ?? '').trim();
  if (!provided || !storedHash || !storedHash.startsWith('scrypt-rk:')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, salt, hashHex] = parts;
  try {
    const expected = Buffer.from(hashHex, 'hex');
    const actual = crypto.scryptSync(provided, salt, 64);
    if (expected.length !== actual.length) return false;
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function hasAnyRecoveryKey(personalHash?: string | null): boolean {
  return isRecoveryKeyConfigured() || Boolean(personalHash && personalHash.startsWith('scrypt-rk:'));
}

export function verifyAnyAdminRecoveryKey(
  candidate?: string | null,
  personalHash?: string | null
): boolean {
  return verifyAdminRecoveryKey(candidate) || verifyRecoveryKeyHash(candidate, personalHash);
}

const RECOVERY_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateAdminRecoveryCode(): string {
  const bytes = crypto.randomBytes(12);
  let raw = '';
  for (let i = 0; i < bytes.length; i++) {
    raw += RECOVERY_CODE_ALPHABET[bytes[i] % RECOVERY_CODE_ALPHABET.length];
  }
  return `ALF-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

export function normalizeTransferCode(raw?: string | null): string {
  return (raw ?? '').trim().toUpperCase().replace(/[\s-]+/g, '');
}

export function generateAdminTransferCode(): string {
  const bytes = crypto.randomBytes(8);
  let raw = '';
  for (let i = 0; i < bytes.length; i++) {
    raw += RECOVERY_CODE_ALPHABET[bytes[i] % RECOVERY_CODE_ALPHABET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

