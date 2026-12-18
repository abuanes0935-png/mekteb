export interface DecodedTuitionProofImage {
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  bytes: Buffer;
}

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_DATA_URL_LENGTH = Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 64;

/**
 * Only Finance, Admin and Owner may retrieve images while a proof is pending.
 * Keep this policy separate from route plumbing so it can be tested directly.
 */
export function canReadTuitionProofImage(role: unknown, status: unknown): boolean {
  return (
    (role === 'finance' || role === 'admin' || role === 'owner') &&
    status === 'pending'
  );
}

/**
 * Decode and verify a stored tuition-proof data URL before serving it.
 * This is a protected delivery adapter for the current JSON-backed store;
 * it does not replace private object storage.
 */
export function decodeTuitionProofImageDataUrl(value: unknown): DecodedTuitionProofImage | null {
  if (typeof value !== 'string' || value.length > MAX_DATA_URL_LENGTH) return null;
  const match = value.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) return null;

  // Bound the encoded input before allocating the decoded Buffer.
  if (match[2].length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4) return null;
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length < 100 || bytes.length > MAX_IMAGE_BYTES || bytes.toString('base64') !== match[2]) {
    return null;
  }

  if (match[1] === 'jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { contentType: 'image/jpeg', bytes };
  }
  if (match[1] === 'png' && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { contentType: 'image/png', bytes };
  }
  if (match[1] === 'webp' && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
    return { contentType: 'image/webp', bytes };
  }
  return null;
}
