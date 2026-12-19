import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const MAGIC = Buffer.from('ALFALAH-FS-BACKUP-V1\\0', 'utf8');
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

export function encryptBackup(plaintext: Buffer, key: Buffer): Buffer {
  if (key.length !== 32) throw new Error('Backup encryption key must be 32 bytes.');
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), ciphertext]);
}

export function decryptBackup(fileBytes: Buffer, key: Buffer): Buffer {
  if (key.length !== 32) throw new Error('Backup encryption key must be 32 bytes.');
  const minimumLength = MAGIC.length + IV_LENGTH + TAG_LENGTH;
  if (fileBytes.length < minimumLength || !fileBytes.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('Invalid Firestore backup file header.');
  }
  const ivStart = MAGIC.length;
  const tagStart = ivStart + IV_LENGTH;
  const ciphertextStart = tagStart + TAG_LENGTH;
  const iv = fileBytes.subarray(ivStart, tagStart);
  const authTag = fileBytes.subarray(tagStart, ciphertextStart);
  const ciphertext = fileBytes.subarray(ciphertextStart);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}
