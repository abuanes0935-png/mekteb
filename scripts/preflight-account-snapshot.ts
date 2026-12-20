import fs from 'node:fs';
import { inspectStaffAttendanceAccountSnapshot } from '../src/shared/staffAttendanceAccountPreflight.ts';

const snapshotPath = process.argv[2];
if (!snapshotPath) {
  console.error('Usage: npm run preflight:accounts -- /path/to/db.json');
  process.exit(2);
}

try {
  const stat = fs.statSync(snapshotPath);
  if (!stat.isFile() || stat.size > 100 * 1024 * 1024) {
    throw new Error('Snapshot must be a regular file no larger than 100 MiB.');
  }
  const parsed: unknown = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Snapshot root must be a JSON object.');
  }
  const accounts = (parsed as Record<string, unknown>).accounts;
  if (!Array.isArray(accounts)) {
    throw new Error('Snapshot does not contain an accounts array.');
  }

  const report = inspectStaffAttendanceAccountSnapshot(accounts);
  console.log(JSON.stringify({
    totalAccounts: report.totalAccounts,
    eligibleStaffCount: report.eligibleStaff.length,
    issues: report.issues,
    safeToIssueQr: report.safeToIssueQr,
    safeToMigrateAccounts: report.safeToMigrateAccounts,
  }, null, 2));

  if (!report.safeToMigrateAccounts) process.exitCode = 2;
} catch (error) {
  const message = error instanceof Error ? error.message : 'Unable to inspect account snapshot.';
  console.error(message);
  process.exitCode = 1;
}
