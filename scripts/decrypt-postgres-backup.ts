import 'dotenv/config';
import { createHash } from 'node:crypto';
import { chmod, mkdir, open, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { decryptBackup } from './firestore-backup-format.ts';

function requiredEnv(name: string): string {
  const value = (process.env[name] || '').trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function getEncryptionKey(): Buffer {
  const value = requiredEnv('BACKUP_ENCRYPTION_KEY');
  if (!/^[a-fA-F0-9]{64}$/.test(value)) {
    throw new Error('BACKUP_ENCRYPTION_KEY must be exactly 64 hexadecimal characters (32 bytes).');
  }
  return Buffer.from(value, 'hex');
}

async function main(): Promise<void> {
  const inputPath = path.resolve(requiredEnv('POSTGRES_BACKUP_FILE'));
  const outputPath = path.resolve(requiredEnv('POSTGRES_RESTORE_FILE'));
  if (inputPath === outputPath) throw new Error('Input and output paths must be different.');

  const key = getEncryptionKey();
  const encrypted = await readFile(inputPath);
  const plaintext = decryptBackup(encrypted, key);
  const payload = JSON.parse(plaintext.toString('utf8')) as {
    format?: string;
    formatVersion?: number;
    byteLength?: number;
    sha256?: string;
    dumpBase64?: string;
  };

  if (
    payload.format !== 'al-falah-postgresql-backup' ||
    payload.formatVersion !== 1 ||
    !Number.isSafeInteger(payload.byteLength) ||
    (payload.byteLength as number) < 1 ||
    typeof payload.sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(payload.sha256) ||
    typeof payload.dumpBase64 !== 'string' ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(payload.dumpBase64)
  ) {
    throw new Error('Encrypted PostgreSQL backup payload has an invalid format.');
  }

  const dump = Buffer.from(payload.dumpBase64, 'base64');
  const actualHash = createHash('sha256').update(dump).digest('hex');
  if (
    dump.length !== payload.byteLength ||
    dump.toString('base64') !== payload.dumpBase64 ||
    actualHash !== payload.sha256
  ) {
    throw new Error('PostgreSQL backup length or SHA-256 verification failed.');
  }

  const outputDir = path.dirname(outputPath);
  await mkdir(outputDir, { recursive: true, mode: 0o700 });
  await chmod(outputDir, 0o700);
  const handle = await open(outputPath, 'wx', 0o600);
  try {
    await handle.writeFile(dump);
    await handle.sync();
  } catch (error) {
    await handle.close().catch(() => undefined);
    await rm(outputPath, { force: true }).catch(() => undefined);
    throw error;
  }
  await handle.close();

  console.log(JSON.stringify({
    status: 'success',
    outputPath,
    byteLength: dump.length,
    sha256: actualHash,
    encryptedInputVerified: true,
    databaseRestoreExecuted: false,
  }, null, 2));
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`PostgreSQL backup decrypt failed: ${message}`);
  process.exitCode = 1;
});
