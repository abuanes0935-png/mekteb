import 'dotenv/config';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, open, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { decryptBackup, encryptBackup } from './firestore-backup-format.ts';

const KEY_HEX = (process.env.BACKUP_ENCRYPTION_KEY || '').trim();

function getEncryptionKey(): Buffer {
  if (!/^[a-fA-F0-9]{64}$/.test(KEY_HEX)) {
    throw new Error('BACKUP_ENCRYPTION_KEY must be exactly 64 hexadecimal characters (32 bytes).');
  }
  return Buffer.from(KEY_HEX, 'hex');
}

function resolveDatabaseFile(): string {
  const configuredDir = (process.env.DATA_DIR || '').trim();
  if (configuredDir) {
    const dir = path.resolve(configuredDir);
    if (!existsSync(dir)) throw new Error(`Configured DATA_DIR does not exist: ${dir}`);
    const file = path.join(dir, 'db.json');
    if (!existsSync(file)) throw new Error(`Configured database file does not exist: ${file}`);
    return file;
  }

  const projectDataDir = existsSync(path.resolve(process.cwd(), 'data'))
    ? path.resolve(process.cwd(), 'data')
    : path.resolve(import.meta.dirname, '..', 'data');
  const primary = path.join(projectDataDir, 'db.json');
  const fallback = path.join(os.tmpdir(), 'alfewz-data', 'db.json');
  if (existsSync(primary)) return primary;
  if (existsSync(fallback)) return fallback;
  throw new Error('No existing app db.json was found; refusing to create or back up an empty database.');
}

async function main(): Promise<void> {
  const key = getEncryptionKey();
  const sourcePath = resolveDatabaseFile();
  const sourceBytes = await readFile(sourcePath);
  if (sourceBytes.length === 0) throw new Error('The app database file is empty; backup aborted.');
  JSON.parse(sourceBytes.toString('utf8'));

  const sha256 = createHash('sha256').update(sourceBytes).digest('hex');
  const payload = Buffer.from(JSON.stringify({
    format: 'al-falah-app-json-backup',
    formatVersion: 1,
    sourceFile: path.basename(sourcePath),
    sourceSha256: sha256,
    byteLength: sourceBytes.length,
    capturedAt: new Date().toISOString(),
    dataBase64: sourceBytes.toString('base64'),
  }), 'utf8');
  const encrypted = encryptBackup(payload, key);
  const verified = JSON.parse(decryptBackup(encrypted, key).toString('utf8')) as {
    sourceSha256?: string;
    byteLength?: number;
    dataBase64?: string;
  };
  const verifiedBytes = Buffer.from(verified.dataBase64 || '', 'base64');
  if (
    verified.sourceSha256 !== sha256 ||
    verified.byteLength !== sourceBytes.length ||
    !verifiedBytes.equals(sourceBytes) ||
    createHash('sha256').update(verifiedBytes).digest('hex') !== sha256
  ) {
    throw new Error('Encrypted app database backup verification failed; no file was written.');
  }

  const outputDir = path.resolve(process.env.BACKUP_OUTPUT_DIR || './private-backups');
  await mkdir(outputDir, { recursive: true, mode: 0o700 });
  await chmod(outputDir, 0o700);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outputPath = path.join(outputDir, `app-db-${stamp}.firestore-backup.enc`);
  const handle = await open(outputPath, 'wx', 0o600);
  try {
    await handle.writeFile(encrypted);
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
    sourcePath,
    byteLength: sourceBytes.length,
    sha256,
    encrypted: true,
    verifiedBeforeWrite: true,
  }, null, 2));
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`App JSON backup failed: ${message}`);
  process.exitCode = 1;
});
