import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pool } from '../src/db/index.ts';
import { withSqlTransaction } from '../src/db/transaction.ts';
import { prepareSqlAccountBackfill } from '../src/db/accountBackfill.ts';

const args = process.argv.slice(2);
const snapshotArg = args.find((arg) => arg.startsWith('--snapshot='));
const snapshotPath = snapshotArg?.slice('--snapshot='.length);
const apply = args.includes('--apply');
const rehashLegacyPasswords = args.includes('--rehash-legacy-passwords');
const confirmation = process.env['ACCOUNT_BACKFILL_CONFIRM'];
const requiredConfirmation = 'I_HAVE_A_VERIFIED_BACKUP_AND_MAINTENANCE_WINDOW';

function printSummary(result: ReturnType<typeof prepareSqlAccountBackfill>): void {
  console.log(JSON.stringify({
    sourceTotal: result.sourceTotal,
    preparedAccounts: result.preparedAccounts.length,
    rehashedLegacyPasswords: result.rehashedLegacyPasswords,
    issues: result.issues,
    safeToApply: result.safeToApply,
    existingSessions: 'not imported; all pre-cutover sessions must re-authenticate',
  }, null, 2));
}

async function main(): Promise<void> {
  if (!snapshotPath) {
    throw new Error('Usage: npm run backfill:accounts -- --snapshot=/secure/path/db.json [--rehash-legacy-passwords] [--apply]');
  }
  if (apply && confirmation !== requiredConfirmation) {
    throw new Error('Apply mode requires ACCOUNT_BACKFILL_CONFIRM=' + requiredConfirmation);
  }

  const snapshot = JSON.parse(await readFile(resolve(snapshotPath), 'utf8')) as unknown;
  if (typeof snapshot !== 'object' || snapshot === null || Array.isArray(snapshot)) {
    throw new Error('Snapshot root must be a JSON object.');
  }
  const accounts = (snapshot as Record<string, unknown>).accounts;
  if (!Array.isArray(accounts)) throw new Error('Snapshot must contain an accounts array.');

  const plan = prepareSqlAccountBackfill(accounts, { rehashLegacyPasswords });
  printSummary(plan);
  if (!plan.safeToApply) {
    throw new Error('Account backfill preflight failed. No database writes were made.');
  }
  if (!apply) {
    console.log('Dry run only. No database connection or write was performed.');
    return;
  }

  const inserted = await withSqlTransaction(async (client) => {
    const [accountsCount, sessionsCount, rolesCount, qrCredentialsCount, attendanceCount] = await Promise.all([
      client.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM app_accounts'),
      client.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM app_sessions'),
      client.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM app_account_roles'),
      client.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM staff_attendance_qr_credentials'),
      client.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM staff_attendance_records'),
    ]);
    if (
      Number(accountsCount.rows[0]?.count ?? 0) !== 0 ||
      Number(sessionsCount.rows[0]?.count ?? 0) !== 0 ||
      Number(rolesCount.rows[0]?.count ?? 0) !== 0 ||
      Number(qrCredentialsCount.rows[0]?.count ?? 0) !== 0 ||
      Number(attendanceCount.rows[0]?.count ?? 0) !== 0
    ) {
      throw new Error('Target SQL account/session tables must be empty before backfill.');
    }

    let count = 0;
    for (const account of plan.preparedAccounts) {
      await client.query(
        'INSERT INTO app_accounts ' +
          '(id,email_normalized,password_hash,full_name,phone,is_active,student_id,student_pin_hash,' +
          'sessions_revoked_before,created_at,updated_at) ' +
          'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW(),$9,NOW())',
        [
          account.id,
          account.emailNormalized,
          account.passwordHash,
          account.fullName,
          account.phone,
          account.isActive,
          account.studentId,
          account.studentPinHash,
          account.createdAt,
        ]
      );
      for (const role of account.roles) {
        await client.query(
          'INSERT INTO app_account_roles (user_id,role) VALUES ($1,$2)',
          [account.id, role]
        );
      }
      count++;
    }
    return count;
  });

  console.log(JSON.stringify({
    appliedAccounts: inserted,
    sessionsImported: 0,
    oldSessions: 'invalidated; users must sign in again after SQL auth cutover',
  }, null, 2));
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Account backfill failed.');
  process.exitCode = 1;
} finally {
  await pool.end();
}
