import 'dotenv/config';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { chmod, mkdir, open, rm } from 'node:fs/promises';
import path from 'node:path';
import { decryptBackup, encryptBackup } from './firestore-backup-format.ts';

function requiredEnv(name: string): string {
  const value = (process.env[name] || '').trim();
  if (!value) throw new Error(`${name} is required for PostgreSQL backup.`);
  return value;
}

function getEncryptionKey(): Buffer {
  const value = requiredEnv('BACKUP_ENCRYPTION_KEY');
  if (!/^[a-fA-F0-9]{64}$/.test(value)) {
    throw new Error('BACKUP_ENCRYPTION_KEY must be exactly 64 hexadecimal characters (32 bytes).');
  }
  return Buffer.from(value, 'hex');
}

async function runPgDump(): Promise<Buffer> {
  const host = requiredEnv('SQL_HOST');
  const database = requiredEnv('SQL_DB_NAME');
  const user = (process.env.SQL_ADMIN_USER || process.env.SQL_USER || '').trim();
  const password = process.env.SQL_ADMIN_PASSWORD || process.env.SQL_PASSWORD || '';
  if (!user || !password) throw new Error('SQL_ADMIN_USER and SQL_ADMIN_PASSWORD (or legacy SQL_USER and SQL_PASSWORD) are required.');

  const maxBytes = Number(process.env.POSTGRES_BACKUP_MAX_BYTES || 256 * 1024 * 1024);
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new Error('POSTGRES_BACKUP_MAX_BYTES must be a positive safe integer.');
  }

  return await new Promise<Buffer>((resolve, reject) => {
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const child = spawn('pg_dump', [
      '--no-password',
      '--format=custom',
      '--no-owner',
      '--no-acl',
      '--host', host,
      '--username', user,
      '--dbname', database,
    ], {
      env: { ...process.env, PGPASSWORD: password },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > maxBytes) {
        child.kill('SIGTERM');
        fail(new Error(`PostgreSQL dump exceeded POSTGRES_BACKUP_MAX_BYTES (${maxBytes}).`));
        return;
      }
      stdout.push(Buffer.from(chunk));
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderrBytes < 16_384) {
        const kept = Buffer.from(chunk).subarray(0, 16_384 - stderrBytes);
        stderr.push(kept);
        stderrBytes += kept.length;
      }
    });
    child.once('error', (error) => fail(new Error(`Could not start pg_dump: ${error.message}`)));
    child.once('close', (code, signal) => {
      if (code !== 0) {
        const detail = Buffer.concat(stderr).toString('utf8').trim();
        fail(new Error(`pg_dump failed (code=${code ?? 'null'}, signal=${signal ?? 'none'}): ${detail || 'no diagnostic output'}`));
        return;
      }
      const dump = Buffer.concat(stdout);
      if (dump.length === 0) {
        fail(new Error('pg_dump returned an empty backup; no file was written.'));
        return;
      }
      if (!settled) {
        settled = true;
        resolve(dump);
      }
    });
  });
}

async function main(): Promise<void> {
  const key = getEncryptionKey();
  const host = requiredEnv('SQL_HOST');
  const database = requiredEnv('SQL_DB_NAME');
  const dump = await runPgDump();
  const sha256 = createHash('sha256').update(dump).digest('hex');
  const payload = Buffer.from(JSON.stringify({
    format: 'al-falah-postgresql-backup',
    formatVersion: 1,
    host,
    database,
    capturedAt: new Date().toISOString(),
    byteLength: dump.length,
    sha256,
    dumpBase64: dump.toString('base64'),
  }), 'utf8');
  const encrypted = encryptBackup(payload, key);
  const verified = JSON.parse(decryptBackup(encrypted, key).toString('utf8')) as {
    byteLength?: number;
    sha256?: string;
    dumpBase64?: string;
  };
  const verifiedDump = Buffer.from(verified.dumpBase64 || '', 'base64');
  if (
    verified.byteLength !== dump.length ||
    verified.sha256 !== sha256 ||
    !verifiedDump.equals(dump) ||
    createHash('sha256').update(verifiedDump).digest('hex') !== sha256
  ) {
    throw new Error('Encrypted PostgreSQL backup verification failed; no file was written.');
  }

  const outputDir = path.resolve(process.env.BACKUP_OUTPUT_DIR || './private-backups');
  await mkdir(outputDir, { recursive: true, mode: 0o700 });
  await chmod(outputDir, 0o700);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outputPath = path.join(outputDir, `postgres-${stamp}.postgres-backup.enc`);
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
    host,
    database,
    byteLength: dump.length,
    sha256,
    encrypted: true,
    verifiedBeforeWrite: true,
    restoreTested: false,
  }, null, 2));
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`PostgreSQL backup failed: ${message}`);
  process.exitCode = 1;
});
