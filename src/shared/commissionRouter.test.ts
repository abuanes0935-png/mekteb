import assert from 'node:assert/strict';
import express, { type RequestHandler } from 'express';
import { createServer } from 'node:http';
import test from 'node:test';
import type { PoolClient } from 'pg';
import { createCommissionRouter } from './commissionRouter.ts';

async function withApi(
  role: 'finance' | 'admin' | 'owner' | 'operator',
  query: (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>
) {
  const app = express();
  app.use(express.json());
  const auth: RequestHandler = (req, _res, next) => {
    const request = req as typeof req & { authUser?: unknown; activeRole?: unknown };
    request.authUser = { id: role === 'operator' ? 'staff-a' : role === 'finance' ? 'finance-a' : 'admin-a', roles: [role], is_active: true };
    request.activeRole = role;
    next();
  };
  const transaction = async <T>(work: (client: PoolClient) => Promise<T>): Promise<T> => {
    const client = { query } as unknown as PoolClient;
    return work(client);
  };
  app.use('/api/commission', createCommissionRouter({ requireAuth: auth, withTransaction: transaction }));
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not bind');
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

test('staff commission record query is scoped to authenticated identity, ignoring client employee_id', async () => {
  let executedSql = '';
  let executedValues: unknown[] | undefined;
  const api = await withApi('operator', async (sql, values) => {
    executedSql = sql; executedValues = values;
    return { rows: [{ id: 'own', employee_id: 'staff-a' }] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/records?employee_id=staff-b');
    assert.equal(response.status, 200);
    assert.match(executedSql, /WHERE employee_id = \$1/);
    assert.deepEqual(executedValues, ['staff-a']);
    const body = await response.json() as { scope: string; records: Array<{ employee_id: string }> };
    assert.equal(body.scope, 'own');
    assert.deepEqual(body.records.map((r) => r.employee_id), ['staff-a']);
  } finally { await api.close(); }
});

test('source event requires explicit qualifying event type, date and evidence reference', async () => {
  const statements: string[] = [];
  const api = await withApi('finance', async (sql, values) => {
    statements.push(sql);
    if (sql.includes('INSERT INTO commission_source_events')) {
      assert.equal(values?.[4], '2026-12-01T00:00:00.000Z');
      return { rows: [{ id: 'event-1', source_type: values?.[1], source_event_id: values?.[2], event_at: values?.[4], evidence_reference: values?.[5], status: 'pending' }] };
    }
    return { rows: [] };
  });
  try {
    const invalid = await fetch(api.url + '/api/commission/events', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source_type: 'registration', source_event_id: 'enroll-1', student_id: 'student-1', amount_etb: 500, event_date: '2026-12-01', evidence_reference: 'proof-1' }),
    });
    assert.equal(invalid.status, 400);
    const valid = await fetch(api.url + '/api/commission/events', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source_type: 'registration', event_type: 'new_enrollment', source_event_id: 'enroll-1', student_id: 'student-1', amount_etb: 500, event_date: '2026-12-01', evidence_reference: 'proof-1' }),
    });
    assert.equal(valid.status, 201);
    assert.equal(statements.filter((sql) => sql.includes('INSERT INTO commission_source_events')).length, 1);
    assert.equal(statements.filter((sql) => sql.includes('commission_audit_events')).length, 1);
  } finally { await api.close(); }
});

test('non-privileged staff cannot create commission source events', async () => {
  const api = await withApi('operator', async () => ({ rows: [] }));
  try {
    const response = await fetch(api.url + '/api/commission/events', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source_type: 'registration', event_type: 'new_enrollment', source_event_id: 'enroll-1', student_id: 'student-1', amount_etb: 500, event_date: '2026-12-01', evidence_reference: 'proof-1' }),
    });
    assert.equal(response.status, 403);
  } finally { await api.close(); }
});

test('commission rule retirement is audited and does not delete historical rows', async () => {
  const statements: string[] = [];
  const api = await withApi('admin', async (sql) => {
    statements.push(sql);
    if (sql.includes('UPDATE commission_rules')) return { rows: [{ id: 'rule-1', enabled: false }] };
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/rules/rule-1/disable', { method: 'POST' });
    assert.equal(response.status, 200);
    assert.equal(statements.some((sql) => sql.includes('DELETE FROM commission_rules')), false);
    assert.equal(statements.some((sql) => sql.includes('INSERT INTO commission_audit_events')), true);
  } finally { await api.close(); }
});

test('refund approval cannot exceed the earning balance after prior approved refunds', async () => {
  const statements: string[] = [];
  const api = await withApi('finance', async (sql) => {
    statements.push(sql);
    if (sql.includes('FROM commission_adjustments a')) {
      return { rows: [{ id: 'adj-2', earning_id: 'earning-1', adjustment_type: 'refund', amount_etb: '40.00', requested_by: 'staff-a', calculated_amount_etb: '50.00' }] };
    }
    if (sql.includes('SELECT COALESCE(SUM(amount_etb)')) return { rows: [{ refunded: '20.00' }] };
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/adjustments/adj-2/approve', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason: 'Refund verified' }),
    });
    assert.equal(response.status, 409);
    assert.equal(statements.some((sql) => sql.includes('UPDATE commission_adjustments SET approved_by')), false);
  } finally { await api.close(); }
});

test('pending commission source event can be cancelled with an audit record', async () => {
  const statements: string[] = [];
  const api = await withApi('finance', async (sql) => {
    statements.push(sql);
    if (sql.includes("SET status='cancelled'")) return { rows: [{ id: 'event-1', status: 'cancelled' }] };
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/cancel', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason: 'Duplicate enrollment record' }),
    });
    assert.equal(response.status, 200);
    assert.equal(statements.some((sql) => sql.includes('INSERT INTO commission_audit_events')), true);
  } finally { await api.close(); }
});

test('verified source event records the Finance verifier and timestamp', async () => {
  const statements: string[] = [];
  const api = await withApi('finance', async (sql, values) => {
    statements.push(sql);
    if (sql.includes("SET status='verified'")) {
      assert.deepEqual(values, ['event-1', 'finance-a']);
      return { rows: [{ id: 'event-1', status: 'verified', verified_by: 'finance-a', verified_at: '2026-12-22T10:00:00Z' }] };
    }
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/verify', { method: 'POST' });
    assert.equal(response.status, 200);
    const body = await response.json() as { event: { verified_by: string; status: string } };
    assert.equal(body.event.status, 'verified');
    assert.equal(body.event.verified_by, 'finance-a');
    assert.equal(statements.some((sql) => sql.includes('INSERT INTO commission_audit_events')), true);
  } finally { await api.close(); }
});

test('verified source event with existing earnings cannot be reversed or erased', async () => {
  const statements: string[] = [];
  const api = await withApi('finance', async (sql) => {
    statements.push(sql);
    if (sql.includes('SELECT id,status FROM commission_source_events')) return { rows: [{ id: 'event-1', status: 'verified' }] };
    if (sql.includes('SELECT id FROM commission_earnings')) return { rows: [{ id: 'earning-1' }] };
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/reverse', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason: 'Payment reversed by bank' }),
    });
    assert.equal(response.status, 409);
    const body = await response.json() as { error: string };
    assert.equal(body.error, 'USE_COMMISSION_ADJUSTMENT_FOR_EXISTING_EARNINGS');
    assert.equal(statements.some((sql) => sql.includes("SET status='reversed'")), false);
  } finally { await api.close(); }
});

test('commission source event rejects impossible calendar dates before writing', async () => {
  let writes = 0;
  const api = await withApi('finance', async (sql) => {
    if (sql.includes('INSERT INTO')) writes += 1;
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source_type: 'registration', event_type: 'new_enrollment', source_event_id: 'enroll-bad-date', student_id: 'student-1', amount_etb: 500, event_date: '2026-02-30', evidence_reference: 'proof-1' }),
    });
    assert.equal(response.status, 400);
    assert.equal(writes, 0);
  } finally { await api.close(); }
});

test('enabled commission rules cannot overlap within the same source type', async () => {
  const statements: string[] = [];
  const api = await withApi('admin', async (sql) => {
    statements.push(sql);
    if (sql.includes('SELECT id FROM commission_rules')) return { rows: [{ id: 'existing-rule' }] };
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/rules', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        source_type: 'registration', calculation_method: 'fixed_etb', fixed_amount_etb: 100,
        eligible_roles: ['operator'], effective_from: '2026-12-01', effective_to: null, enabled: true,
      }),
    });
    assert.equal(response.status, 409);
    const body = await response.json() as { error: string };
    assert.equal(body.error, 'OVERLAPPING_ENABLED_COMMISSION_RULE');
    assert.equal(statements.some((sql) => sql.includes('INSERT INTO commission_rules')), false);
  } finally { await api.close(); }
});

test('duplicate commission earning idempotency is returned as a conflict, not a database outage', async () => {
  const statements: string[] = [];
  const api = await withApi('finance', async (sql) => {
    statements.push(sql);
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', status: 'verified', source_type: 'registration', source_event_id: 'enroll-1',
      student_id: 'student-1', event_at: '2026-12-22T00:00:00.000Z', evidence_reference: 'proof-1',
      verified_amount_etb: '500.00', verified_at: '2026-12-22T10:00:00.000Z', metadata: { event_type: 'new_enrollment' },
    }] };
    if (sql.includes('SELECT * FROM commission_rules')) return { rows: [{
      id: 'rule-1', enabled: true, source_type: 'registration', effective_from: '2026-01-01T00:00:00.000Z',
      effective_to: null, eligible_roles: ['operator'], calculation_method: 'fixed_etb', fixed_amount_etb: '50.00',
    }] };
    if (sql.includes('FROM staff_employment_records')) return { rows: [{
      employment_start_date: '2026-01-01', employment_end_date: null, employment_status: 'active',
      role: 'operator', role_assignment_id: 'role-history-1', role_effective_from: '2026-01-01', role_effective_to: null, role_evidence_reference: 'HR role appointment file',
    }] };
    if (sql.includes('INSERT INTO commission_earnings')) return { rows: [] };
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/earnings', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rule_id: 'rule-1', contributors: [{
        employee_id: 'staff-a', role_assignment_id: 'role-history-1', contribution_evidence: 'Registration and onboarding record', share_basis_points: 10000,
      }] }),
    });
    assert.equal(response.status, 409);
    const body = await response.json() as { error: string };
    assert.equal(body.error, 'COMMISSION_EARNINGS_ALREADY_EXIST');
    assert.equal(statements.some((sql) => sql.includes("action,entity_type,entity_id,metadata")), false);
  } finally { await api.close(); }
});

test('commission earning review is audited and only transitions pending review records', async () => {
  const statements: string[] = [];
  const api = await withApi('finance', async (sql, values) => {
    statements.push(sql);
    if (sql.includes('UPDATE commission_earnings')) {
      assert.deepEqual(values, ['earning-1', 'approved', 'finance-a', 'Evidence checked']);
      return { rows: [{ id: 'earning-1', status: 'approved', reviewed_by: 'finance-a', review_reason: 'Evidence checked' }] };
    }
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/earnings/earning-1/review', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'approved', reason: 'Evidence checked' }),
    });
    assert.equal(response.status, 200);
    const body = await response.json() as { earning: { status: string; reviewed_by: string } };
    assert.equal(body.earning.status, 'approved');
    assert.equal(body.earning.reviewed_by, 'finance-a');
    assert.equal(statements.some((sql) => sql.includes('INSERT INTO commission_audit_events')), true);
  } finally { await api.close(); }
});

test('ordinary staff cannot inspect commission rules or other staff records', async () => {
  let reads = 0;
  const api = await withApi('operator', async () => { reads += 1; return { rows: [] }; });
  try {
    const response = await fetch(api.url + '/api/commission/rules');
    assert.equal(response.status, 403);
    assert.equal(reads, 0);
  } finally { await api.close(); }
});

test('commission source-event queue is available to Finance only and does not expose it to staff', async () => {
  let queryCount = 0;
  const financeApi = await withApi('finance', async (sql) => {
    queryCount += 1;
    assert.match(sql, /FROM commission_source_events e/);
    return { rows: [{ id: 'event-1', status: 'pending', earnings_count: 0 }] };
  });
  try {
    const response = await fetch(financeApi.url + '/api/commission/events');
    assert.equal(response.status, 200);
    const body = await response.json() as { events: Array<{ id: string; status: string }> };
    assert.equal(body.events[0]?.id, 'event-1');
    assert.equal(body.events[0]?.status, 'pending');
  } finally { await financeApi.close(); }

  const beforeStaffRequest = queryCount;
  const staffApi = await withApi('operator', async () => {
    queryCount += 1;
    return { rows: [] };
  });
  try {
    const response = await fetch(staffApi.url + '/api/commission/events');
    assert.equal(response.status, 403);
    assert.equal(queryCount, beforeStaffRequest);
  } finally { await staffApi.close(); }
});

test('commission earning eligibility uses server employment records and assigned SQL roles, not client claims', async () => {
  const statements: string[] = [];
  const api = await withApi('finance', async (sql) => {
    statements.push(sql);
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', status: 'verified', source_type: 'registration', source_event_id: 'enroll-1',
      student_id: 'student-1', event_at: '2026-12-22T00:00:00.000Z', evidence_reference: 'proof-1',
      verified_amount_etb: '500.00', verified_at: '2026-12-22T10:00:00.000Z', metadata: { event_type: 'new_enrollment' },
    }] };
    if (sql.includes('SELECT * FROM commission_rules')) return { rows: [{
      id: 'rule-1', enabled: true, source_type: 'registration', effective_from: '2026-01-01T00:00:00.000Z',
      effective_to: null, eligible_roles: ['operator'], calculation_method: 'fixed_etb', fixed_amount_etb: '50.00',
    }] };
    if (sql.includes('FROM staff_employment_records')) return { rows: [{
      employment_start_date: '2026-01-01', employment_end_date: null, employment_status: 'active', role: 'operator', role_assignment_id: 'role-history-1', role_effective_from: '2026-01-01', role_effective_to: null, role_evidence_reference: 'HR role appointment file',
    }] };
    if (sql.includes('INSERT INTO commission_earnings')) return { rows: [{ id: 'earning-1', employee_role: 'operator' }] };
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/earnings', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rule_id: 'rule-1', contributors: [{
        employee_id: 'staff-a', role_assignment_id: 'role-history-1', role: 'admin', employment_start_date: '1900-01-01',
        contribution_evidence: 'Verified contribution evidence', share_basis_points: 10000,
      }] }),
    });
    assert.equal(response.status, 201);
    const insert = statements.find((sql) => sql.includes('INSERT INTO commission_earnings')) ?? '';
    assert.match(insert, /employment_snapshot/);
    const employmentQuery = statements.find((sql) => sql.includes('FROM staff_employment_records')) ?? '';
    assert.match(employmentQuery, /staff_role_assignments r/);
    assert.match(employmentQuery, /r\.role = ANY/);
    assert.match(employmentQuery, /r\.effective_from <= \$4::date/);
    assert.match(employmentQuery, /r\.id=\$3/);
  } finally { await api.close(); }
});

test('commission earning is rejected when staff employment start date is later than the event', async () => {
  let earningWrites = 0;
  const api = await withApi('finance', async (sql) => {
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', status: 'verified', source_type: 'registration', source_event_id: 'enroll-1',
      student_id: 'student-1', event_at: '2026-01-02T00:00:00.000Z', evidence_reference: 'proof-1',
      verified_amount_etb: '500.00', verified_at: '2026-01-03T10:00:00.000Z', metadata: { event_type: 'new_enrollment' },
    }] };
    if (sql.includes('SELECT * FROM commission_rules')) return { rows: [{
      id: 'rule-1', enabled: true, source_type: 'registration', effective_from: '2026-01-01T00:00:00.000Z',
      effective_to: null, eligible_roles: ['operator'], calculation_method: 'fixed_etb', fixed_amount_etb: '50.00',
    }] };
    if (sql.includes('FROM staff_employment_records')) return { rows: [{
      employment_start_date: '2026-01-03', employment_end_date: null, employment_status: 'active', role: 'operator', role_assignment_id: 'role-history-1', role_effective_from: '2026-01-01', role_effective_to: null, role_evidence_reference: 'HR role appointment file',
    }] };
    if (sql.includes('INSERT INTO commission_earnings')) earningWrites += 1;
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/earnings', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rule_id: 'rule-1', contributors: [{
        employee_id: 'staff-a', role_assignment_id: 'role-history-1', contribution_evidence: 'Verified contribution evidence', share_basis_points: 10000,
      }] }),
    });
    assert.equal(response.status, 409);
    const body = await response.json() as { error: string };
    assert.equal(body.error, 'CONTRIBUTOR_NOT_ELIGIBLE');
    assert.equal(earningWrites, 0);
  } finally { await api.close(); }
});

test('Finance employment master saves verified dates and an append-only change record', async () => {
  const statements: string[] = [];
  const api = await withApi('finance', async (sql) => {
    statements.push(sql);
    if (sql.includes('SELECT id FROM app_accounts')) return { rows: [{ id: 'staff-a' }] };
    if (sql.includes('SELECT employment_start_date::text AS employment_start_date')) return { rows: [] };
    if (sql.includes('INSERT INTO staff_employment_records')) return { rows: [{
      employee_id: 'staff-a', employment_start_date: '2026-01-01', employment_end_date: null, employment_status: 'active',
    }] };
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/employment', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        employee_id: 'staff-a', employment_start_date: '2026-01-01',
        employment_end_date: null, employment_status: 'active', reason: 'Verified personnel file',
      }),
    });
    assert.equal(response.status, 200);
    assert.equal(statements.some((sql) => sql.includes('INSERT INTO staff_employment_audit_events')), true);
  } finally { await api.close(); }
});

test('resigned or terminated staff employment requires a real end date', async () => {
  let writes = 0;
  const api = await withApi('finance', async (sql) => { if (sql.includes('INSERT INTO staff_employment_records')) writes += 1; return { rows: [] }; });
  try {
    const response = await fetch(api.url + '/api/commission/employment', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        employee_id: 'staff-a', employment_start_date: '2026-01-01',
        employment_end_date: null, employment_status: 'resigned', reason: 'Exit record',
      }),
    });
    assert.equal(response.status, 400);
    assert.equal(writes, 0);
  } finally { await api.close(); }
});

test('staff can request an increase or accounting correction only for their own approved earning', async () => {
  const statements: string[] = [];
  const api = await withApi('operator', async (sql, values) => {
    statements.push(sql);
    if (sql.includes('SELECT id,employee_id,status FROM commission_earnings')) {
      assert.deepEqual(values, ['earning-own']);
      return { rows: [{ id: 'earning-own', employee_id: 'staff-a', status: 'approved' }] };
    }
    if (sql.includes('INSERT INTO commission_adjustments')) {
      assert.equal(values?.[1], 'earning-own');
      assert.equal(values?.[2], 'commission_increase');
      assert.equal(values?.[6], 'staff-a');
      return { rows: [{ id: 'adjustment-1', earning_id: 'earning-own', requested_by: 'staff-a' }] };
    }
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/adjustments', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ earning_id: 'earning-own', adjustment_type: 'commission_increase', amount_etb: 12.5, reason: 'My contribution was omitted' }),
    });
    assert.equal(response.status, 201);
    assert.equal(statements.some((sql) => sql.includes('INSERT INTO commission_audit_events')), true);
  } finally { await api.close(); }
});

test('accounting commission adjustments require and persist an explicit direction', async () => {
  let insertValues: unknown[] | undefined;
  const api = await withApi('finance', async (sql, values) => {
    if (sql.includes('SELECT id,employee_id,status FROM commission_earnings')) {
      return { rows: [{ id: 'earning-1', employee_id: 'staff-a', status: 'approved' }] };
    }
    if (sql.includes('INSERT INTO commission_adjustments')) {
      insertValues = values;
      return { rows: [{ id: 'adjustment-accounting', accounting_direction: 'decrease' }] };
    }
    return { rows: [] };
  });
  try {
    const missingDirection = await fetch(api.url + '/api/commission/adjustments', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ earning_id: 'earning-1', adjustment_type: 'accounting', amount_etb: 12, reason: 'Correction' }),
    });
    assert.equal(missingDirection.status, 400);
    assert.equal(insertValues, undefined);

    const response = await fetch(api.url + '/api/commission/adjustments', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ earning_id: 'earning-1', adjustment_type: 'accounting', accounting_direction: 'decrease', amount_etb: 12, reason: 'Correction' }),
    });
    assert.equal(response.status, 201);
    assert.equal(insertValues?.[7], 'decrease');
  } finally { await api.close(); }
});

test('staff cannot request an adjustment for another employee earning', async () => {
  let adjustmentWrites = 0;
  const api = await withApi('operator', async (sql) => {
    if (sql.includes('SELECT id,employee_id,status FROM commission_earnings')) return { rows: [{ id: 'earning-other', employee_id: 'staff-b', status: 'approved' }] };
    if (sql.includes('INSERT INTO commission_adjustments')) adjustmentWrites += 1;
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/adjustments', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ earning_id: 'earning-other', adjustment_type: 'commission_increase', amount_etb: 10, reason: 'Test cross-staff write' }),
    });
    assert.equal(response.status, 403);
    assert.equal(adjustmentWrites, 0);
  } finally { await api.close(); }
});

test('staff cannot request a commission refund or decrease', async () => {
  let databaseReads = 0;
  const api = await withApi('operator', async () => { databaseReads += 1; return { rows: [] }; });
  try {
    const response = await fetch(api.url + '/api/commission/adjustments', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ earning_id: 'earning-own', adjustment_type: 'refund', amount_etb: 10, reason: 'Not allowed for staff requester' }),
    });
    assert.equal(response.status, 403);
    assert.equal(databaseReads, 0);
  } finally { await api.close(); }
});

test('staff adjustment list is scoped to the authenticated employee', async () => {
  let executedSql = '';
  let executedValues: unknown[] | undefined;
  const api = await withApi('operator', async (sql, values) => {
    executedSql = sql;
    executedValues = values;
    return { rows: [{ id: 'adjustment-own', employee_id: 'staff-a' }] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/adjustments?employee_id=staff-b');
    assert.equal(response.status, 200);
    assert.match(executedSql, /WHERE e\.employee_id=\$1/);
    assert.deepEqual(executedValues, ['staff-a']);
    const body = await response.json() as { scope: string; adjustments: Array<{ employee_id: string }> };
    assert.equal(body.scope, 'own');
    assert.deepEqual(body.adjustments.map((item) => item.employee_id), ['staff-a']);
  } finally { await api.close(); }
});

test('staff cannot approve commission adjustments', async () => {
  let databaseReads = 0;
  const api = await withApi('operator', async () => { databaseReads += 1; return { rows: [] }; });
  try {
    const response = await fetch(api.url + '/api/commission/adjustments/adj-1/approve', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reason: 'Self approve attempt' }),
    });
    assert.equal(response.status, 403);
    assert.equal(databaseReads, 0);
  } finally { await api.close(); }
});

test('account deactivation does not erase commission eligibility earned before employment end date', async () => {
  const statements: Array<{ sql: string; values?: unknown[] }> = [];
  const api = await withApi('finance', async (sql, values) => {
    statements.push({ sql, values });
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', status: 'verified', source_type: 'registration', source_event_id: 'enroll-1',
      student_id: 'student-1', event_at: '2026-12-22T00:00:00.000Z', evidence_reference: 'proof-1',
      verified_amount_etb: '500.00', verified_at: '2026-12-22T10:00:00.000Z', metadata: { event_type: 'new_enrollment' },
    }] };
    if (sql.includes('SELECT * FROM commission_rules')) return { rows: [{
      id: 'rule-1', enabled: true, source_type: 'registration', effective_from: '2026-01-01T00:00:00.000Z',
      effective_to: null, eligible_roles: ['operator'], calculation_method: 'fixed_etb', fixed_amount_etb: '50.00',
    }] };
    if (sql.includes('FROM staff_employment_records')) {
      assert.doesNotMatch(sql, /account\.is_active\s*=\s*TRUE/);
      assert.doesNotMatch(sql, /account\.deleted_at/);
      return { rows: [{
        employment_start_date: '2026-01-01', employment_end_date: '2026-12-31',
        employment_status: 'resigned', role: 'operator', role_assignment_id: 'role-history-1', role_effective_from: '2026-01-01', role_effective_to: null, role_evidence_reference: 'HR role appointment file',
      }] };
    }
    if (sql.includes('INSERT INTO commission_earnings')) {
      const snapshot = JSON.parse(String(values?.[12])) as { employment_status: string; employment_end_date: string };
      assert.equal(snapshot.employment_status, 'resigned');
      assert.equal(snapshot.employment_end_date, '2026-12-31');
      return { rows: [{ id: 'earning-1', employee_id: 'staff-a', employee_role: 'operator', status: 'pending_review' }] };
    }
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/earnings', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rule_id: 'rule-1', contributors: [{
        employee_id: 'staff-a', role_assignment_id: 'role-history-1', contribution_evidence: 'Verified contribution evidence', share_basis_points: 10000,
      }] }),
    });
    assert.equal(response.status, 201);
    assert.equal(statements.some((item) => item.sql.includes('INSERT INTO commission_earnings')), true);
  } finally { await api.close(); }
});

test('commission event after employment end date cannot create earnings', async () => {
  let earningWrites = 0;
  const api = await withApi('finance', async (sql) => {
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', status: 'verified', source_type: 'registration', source_event_id: 'enroll-1',
      student_id: 'student-1', event_at: '2026-12-22T00:00:00.000Z', evidence_reference: 'proof-1',
      verified_amount_etb: '500.00', verified_at: '2026-12-22T10:00:00.000Z', metadata: { event_type: 'new_enrollment' },
    }] };
    if (sql.includes('SELECT * FROM commission_rules')) return { rows: [{
      id: 'rule-1', enabled: true, source_type: 'registration', effective_from: '2026-01-01T00:00:00.000Z',
      effective_to: null, eligible_roles: ['operator'], calculation_method: 'fixed_etb', fixed_amount_etb: '50.00',
    }] };
    if (sql.includes('FROM staff_employment_records')) return { rows: [{
      employment_start_date: '2026-01-01', employment_end_date: '2026-12-21',
      employment_status: 'terminated', role: 'operator', role_assignment_id: 'role-history-1', role_effective_from: '2026-01-01', role_effective_to: null, role_evidence_reference: 'HR role appointment file',
    }] };
    if (sql.includes('INSERT INTO commission_earnings')) earningWrites += 1;
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/earnings', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rule_id: 'rule-1', contributors: [{
        employee_id: 'staff-a', role_assignment_id: 'role-history-1', contribution_evidence: 'Verified contribution evidence', share_basis_points: 10000,
      }] }),
    });
    assert.equal(response.status, 409);
    const body = await response.json() as { error: string };
    assert.equal(body.error, 'CONTRIBUTOR_NOT_ELIGIBLE');
    assert.equal(earningWrites, 0);
  } finally { await api.close(); }
});

test('approved accounting adjustment preserves its explicit direction in the response and audit', async () => {
  const statements: Array<{ sql: string; values?: unknown[] }> = [];
  const api = await withApi('finance', async (sql, values) => {
    statements.push({ sql, values });
    if (sql.includes('FROM commission_adjustments a')) return { rows: [{
      id: 'adj-accounting', earning_id: 'earning-1', adjustment_type: 'accounting',
      amount_etb: '5.00', accounting_direction: 'decrease', reason: 'Correction',
      requested_by: 'staff-a', calculated_amount_etb: '20.00',
    }] };
    if (sql.includes('UPDATE commission_adjustments SET approved_by')) return { rows: [{
      id: 'adj-accounting', earning_id: 'earning-1', adjustment_type: 'accounting',
      amount_etb: '5.00', accounting_direction: 'decrease', requested_by: 'staff-a',
      approved_by: 'finance-a', approved_at: '2026-12-23T10:00:00Z',
    }] };
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/adjustments/adj-accounting/approve', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reason: 'Verified accounting correction' }),
    });
    assert.equal(response.status, 200);
    const body = await response.json() as { adjustment: { accounting_direction: string } };
    assert.equal(body.adjustment.accounting_direction, 'decrease');
    const audit = statements.find((item) => item.sql.includes('INSERT INTO commission_audit_events'));
    assert.ok(audit);
    assert.match(String(audit?.values?.[5]), /"accounting_direction":"decrease"/);
  } finally { await api.close(); }
});

test('Finance/Admin cannot approve their own commission adjustment request', async () => {
  const statements: string[] = [];
  const api = await withApi('finance', async (sql) => {
    statements.push(sql);
    if (sql.includes('FROM commission_adjustments a')) return { rows: [{
      id: 'adj-self', earning_id: 'earning-1', adjustment_type: 'accounting', amount_etb: '5.00',
      reason: 'Own request', requested_by: 'finance-a', calculated_amount_etb: '20.00',
    }] };
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/adjustments/adj-self/approve', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reason: 'Attempt to self-approve' }),
    });
    assert.equal(response.status, 409);
    const body = await response.json() as { error: string };
    assert.equal(body.error, 'ADJUSTMENT_NOT_APPROVABLE_OR_SELF_APPROVAL');
    assert.equal(statements.some((sql) => sql.includes('UPDATE commission_adjustments SET approved_by')), false);
  } finally { await api.close(); }
});

test('pre-approval partial refund recalculates percentage commission on the retained payment', async () => {
  const statements: Array<{ sql: string; values?: unknown[] }> = [];
  const api = await withApi('finance', async (sql, values) => {
    statements.push({ sql, values });
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', status: 'verified', verified_amount_etb: '100.00',
      verified_by: 'finance-a', source_type: 'registration',
    }] };
    if (sql.includes('SELECT id,rule_id,employee_id,share_basis_points')) return { rows: [
      { id: 'earning-1', rule_id: 'rule-1', employee_id: 'staff-a', share_basis_points: 7000, status: 'pending_review', rule_snapshot: { calculation_method: 'percentage', percentage_rate: '10.00' }, event_snapshot: { verified_amount_etb: '100.00' } },
      { id: 'earning-2', rule_id: 'rule-1', employee_id: 'staff-b', share_basis_points: 3000, status: 'pending_review', rule_snapshot: { calculation_method: 'percentage', percentage_rate: '10.00' }, event_snapshot: { verified_amount_etb: '100.00' } },
    ] };
    if (sql.includes('UPDATE commission_source_events')) return { rows: [{ id: 'event-1', status: 'verified', verified_amount_etb: '80.00' }] };
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/adjust-verified-amount', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount_etb: 80, reason: 'Partial enrollment fee refund before approval' }),
    });
    assert.equal(response.status, 200);
    const body = await response.json() as { earnings_recalculated: number };
    assert.equal(body.earnings_recalculated, 2);
    const earningUpdates = statements.filter((item) => item.sql.includes('UPDATE commission_earnings'));
    assert.equal(earningUpdates.length, 2);
    assert.deepEqual(earningUpdates.map((item) => item.values?.[2]), ['5.60', '2.40']);
    const adjustedSnapshot = JSON.parse(String(earningUpdates[0]?.values?.[3])) as { amount_adjusted_by: string; amount_adjustment_reason: string };
    assert.equal(adjustedSnapshot.amount_adjusted_by, 'finance-a');
    assert.equal(adjustedSnapshot.amount_adjustment_reason, 'Partial enrollment fee refund before approval');
    assert.equal(statements.some((item) => item.sql.includes('INSERT INTO commission_audit_events')), true);
  } finally { await api.close(); }
});

test('full pre-approval refund reverses the source event and rejects pending earnings with an audit reason', async () => {
  const statements: Array<{ sql: string; values?: unknown[] }> = [];
  const api = await withApi('finance', async (sql, values) => {
    statements.push({ sql, values });
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', status: 'verified', verified_amount_etb: '50.00',
      verified_by: 'finance-a', source_type: 'registration',
    }] };
    if (sql.includes('SELECT id,rule_id,employee_id,share_basis_points')) return { rows: [
      { id: 'earning-1', rule_id: 'rule-1', employee_id: 'staff-a', share_basis_points: 10000, status: 'pending_review', rule_snapshot: { calculation_method: 'fixed_etb', fixed_amount_etb: '25.00' }, event_snapshot: { verified_amount_etb: '50.00' } },
    ] };
    if (sql.includes('UPDATE commission_source_events')) {
      assert.equal(values?.[2], 'reversed');
      return { rows: [{ id: 'event-1', status: 'reversed', verified_amount_etb: '0.00' }] };
    }
    if (sql.includes("SET eligible_base_etb=$2,calculated_amount_etb=$3,status='rejected'")) {
      assert.equal(values?.[1], '0.00');
      assert.equal(values?.[2], '0.00');
      assert.equal(values?.[3], 'finance-a');
      return { rows: [] };
    }
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/adjust-verified-amount', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount_etb: 0, reason: 'Full enrollment fee refund before approval' }),
    });
    assert.equal(response.status, 200);
    const eventUpdate = statements.find((item) => item.sql.includes('UPDATE commission_source_events'));
    assert.equal(eventUpdate?.values?.[2], 'reversed');
    const earningUpdate = statements.find((item) => item.sql.includes("status='rejected'"));
    assert.ok(earningUpdate);
    assert.equal(statements.some((item) => item.sql.includes('INSERT INTO commission_audit_events')), true);
  } finally { await api.close(); }
});

test('pre-approval source refund adjustment is blocked after any earning has been approved or settled', async () => {
  let writes = 0;
  const api = await withApi('finance', async (sql) => {
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', status: 'verified', verified_amount_etb: '50.00',
    }] };
    if (sql.includes('SELECT id,rule_id,employee_id,share_basis_points')) return { rows: [
      { id: 'earning-1', rule_id: 'rule-1', employee_id: 'staff-a', share_basis_points: 10000, status: 'approved', rule_snapshot: { calculation_method: 'fixed_etb', fixed_amount_etb: '25.00' } },
    ] };
    if (sql.includes('UPDATE commission_source_events') || sql.includes('UPDATE commission_earnings')) writes += 1;
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/adjust-verified-amount', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount_etb: 30, reason: 'Refund after earning approval' }),
    });
    assert.equal(response.status, 409);
    const body = await response.json() as { error: string };
    assert.equal(body.error, 'USE_COMMISSION_ADJUSTMENT_FOR_APPROVED_EARNINGS');
    assert.equal(writes, 0);
  } finally { await api.close(); }
});

test('pre-approval source amount cannot be increased through refund reconciliation', async () => {
  let writes = 0;
  const api = await withApi('finance', async (sql) => {
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', status: 'verified', verified_amount_etb: '50.00',
    }] };
    if (sql.includes('UPDATE commission_source_events')) writes += 1;
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/adjust-verified-amount', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount_etb: 51, reason: 'Attempted amount increase' }),
    });
    assert.equal(response.status, 409);
    const body = await response.json() as { error: string };
    assert.equal(body.error, 'COMMISSION_EVENT_AMOUNT_CANNOT_INCREASE');
    assert.equal(writes, 0);
  } finally { await api.close(); }
});

test('partial refund recalculation is not allowed after any contributor earning has been rejected', async () => {
  let sourceWrites = 0;
  const api = await withApi('finance', async (sql) => {
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', status: 'verified', verified_amount_etb: '100.00',
    }] };
    if (sql.includes('SELECT id,rule_id,employee_id,share_basis_points')) return { rows: [
      { id: 'earning-pending', rule_id: 'rule-1', employee_id: 'staff-a', share_basis_points: 7000, status: 'pending_review', rule_snapshot: { calculation_method: 'percentage', percentage_rate: '10' } },
      { id: 'earning-rejected', rule_id: 'rule-1', employee_id: 'staff-b', share_basis_points: 3000, status: 'rejected', rule_snapshot: { calculation_method: 'percentage', percentage_rate: '10' } },
    ] };
    if (sql.includes('UPDATE commission_source_events') || sql.includes('UPDATE commission_earnings')) sourceWrites += 1;
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/adjust-verified-amount', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount_etb: 80, reason: 'Partial refund after contributor review began' }),
    });
    assert.equal(response.status, 409);
    const body = await response.json() as { error: string };
    assert.equal(body.error, 'EARNING_REVIEW_ALREADY_STARTED');
    assert.equal(sourceWrites, 0);
  } finally { await api.close(); }
});

test('staff employment audit history is available only to Finance/Admin', async () => {
  const api = await withApi('finance', async (sql, values) => {
    assert.match(sql, /FROM staff_employment_audit_events/);
    assert.deepEqual(values, ['staff-a']);
    return { rows: [{ id: 'history-1', employee_id: 'staff-a', previous_status: 'active', new_status: 'suspended', reason: 'Verified leave event' }] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/employment/staff-a/history');
    assert.equal(response.status, 200);
    const body = await response.json() as { history: Array<{ id: string; reason: string }> };
    assert.equal(body.history[0]?.id, 'history-1');
    assert.equal(body.history[0]?.reason, 'Verified leave event');
  } finally { await api.close(); }

  let staffReads = 0;
  const staffApi = await withApi('operator', async () => { staffReads += 1; return { rows: [] }; });
  try {
    const response = await fetch(staffApi.url + '/api/commission/employment/staff-a/history');
    assert.equal(response.status, 403);
    assert.equal(staffReads, 0);
  } finally { await staffApi.close(); }
});

test('adjustment approval affordance is derived from authenticated reviewer and blocks self-approval', async () => {
  const api = await withApi('finance', async (sql) => {
    assert.match(sql, /FROM commission_adjustments a/);
    return { rows: [
      { id: 'adj-own', requested_by: 'finance-a', approved_by: null },
      { id: 'adj-peer', requested_by: 'staff-a', approved_by: null },
      { id: 'adj-done', requested_by: 'staff-b', approved_by: 'finance-b' },
    ] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/adjustments');
    assert.equal(response.status, 200);
    const body = await response.json() as { adjustments: Array<{ id: string; can_approve: boolean }> };
    assert.deepEqual(body.adjustments.map((item) => [item.id, item.can_approve]), [
      ['adj-own', false], ['adj-peer', true], ['adj-done', false],
    ]);
  } finally { await api.close(); }
});

test('a source event cannot generate a second earning batch under a different rule', async () => {
  const statements: string[] = [];
  const api = await withApi('finance', async (sql) => {
    statements.push(sql);
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', status: 'verified', source_type: 'registration', source_event_id: 'enroll-1',
      student_id: 'student-1', event_at: '2026-12-22T00:00:00.000Z', evidence_reference: 'proof-1',
      verified_amount_etb: '500.00', verified_at: '2026-12-22T10:00:00.000Z', metadata: { event_type: 'new_enrollment' },
    }] };
    if (sql.includes('SELECT id FROM commission_earnings WHERE source_event_id')) {
      return { rows: [{ id: 'earning-from-old-rule' }] };
    }
    if (sql.includes('SELECT * FROM commission_rules')) throw new Error('A second rule must not be evaluated for the same source event');
    if (sql.includes('INSERT INTO commission_earnings')) throw new Error('A second earning batch must not be inserted');
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/earnings', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rule_id: 'new-rule-id', contributors: [{
        employee_id: 'staff-a', role_assignment_id: 'role-history-1', contribution_evidence: 'Another claimed contribution', share_basis_points: 10000,
      }] }),
    });
    assert.equal(response.status, 409);
    const body = await response.json() as { error: string };
    assert.equal(body.error, 'COMMISSION_EARNINGS_ALREADY_EXIST');
    assert.equal(statements.some((sql) => sql.includes('INSERT INTO commission_earnings')), false);
  } finally { await api.close(); }
});

test('partial refund of fixed-fee commission is blocked until Finance policy is defined', async () => {
  const api = await withApi('finance', async (sql) => {
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', status: 'verified', verified_amount_etb: '100.00',
    }] };
    if (sql.includes('SELECT id,rule_id,employee_id,share_basis_points')) return { rows: [{
      id: 'earning-1', rule_id: 'rule-1', employee_id: 'staff-a', share_basis_points: 10000,
      status: 'pending_review', rule_snapshot: { id: 'rule-1', calculation_method: 'fixed_etb', fixed_amount_etb: '25.00' },
      event_snapshot: { verified_amount_etb: '100.00' },
    }] };
    if (sql.includes('UPDATE commission_source_events') || sql.includes('UPDATE commission_earnings')) {
      throw new Error('Fixed-fee partial refund must not change a ledger row without a defined policy');
    }
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/adjust-verified-amount', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount_etb: 80, reason: 'Partial refund of fixed-fee enrollment payment' }),
    });
    assert.equal(response.status, 409);
    const body = await response.json() as { error: string };
    assert.equal(body.error, 'FIXED_COMMISSION_REFUND_POLICY_UNDEFINED');
  } finally { await api.close(); }
});

test('Finance records an effective-dated staff role assignment with evidence and audit', async () => {
  const statements: Array<{ sql: string; values?: unknown[] }> = [];
  const api = await withApi('finance', async (sql, values) => {
    statements.push({ sql, values });
    if (sql.includes('SELECT id FROM app_accounts WHERE id=$1')) return { rows: [{ id: 'staff-a' }] };
    if (sql.includes('SELECT employment_start_date::text AS employment_start_date')) {
      return { rows: [{ employment_start_date: '2026-01-01', employment_end_date: null }] };
    }
    if (sql.includes('SELECT id FROM staff_role_assignments')) return { rows: [] };
    if (sql.includes('INSERT INTO staff_role_assignments')) return { rows: [{
      id: 'role-assignment-1', employee_id: 'staff-a', role: 'operator',
      effective_from: '2026-02-01', effective_to: '2026-07-01',
      evidence_reference: 'HR appointment file', assigned_by: 'finance-a',
    }] };
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/role-assignments', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        employee_id: 'staff-a', role: 'operator',
        effective_from: '2026-02-01', effective_to: '2026-07-01',
        evidence_reference: 'HR appointment file', reason: 'Verified personnel file',
      }),
    });
    assert.equal(response.status, 201);
    const body = await response.json() as { assignment: { role: string; effective_from: string } };
    assert.equal(body.assignment.role, 'operator');
    assert.equal(body.assignment.effective_from, '2026-02-01');
    assert.equal(statements.some((item) => item.sql.includes('INSERT INTO staff_role_assignment_audit_events')), true);
    assert.equal(statements.some((item) => item.sql.includes('pg_advisory_xact_lock')), true);
  } finally { await api.close(); }
});

test('overlapping effective periods for the same staff role are rejected', async () => {
  let assignmentWrites = 0;
  const api = await withApi('finance', async (sql) => {
    if (sql.includes('SELECT id FROM app_accounts WHERE id=$1')) return { rows: [{ id: 'staff-a' }] };
    if (sql.includes('SELECT employment_start_date::text AS employment_start_date')) {
      return { rows: [{ employment_start_date: '2026-01-01', employment_end_date: null }] };
    }
    if (sql.includes('SELECT id FROM staff_role_assignments')) return { rows: [{ id: 'existing-role-period' }] };
    if (sql.includes('INSERT INTO staff_role_assignments')) assignmentWrites += 1;
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/role-assignments', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        employee_id: 'staff-a', role: 'operator',
        effective_from: '2026-03-01', effective_to: '2026-08-01',
        evidence_reference: 'HR file', reason: 'Overlapping period test',
      }),
    });
    assert.equal(response.status, 409);
    const body = await response.json() as { error: string };
    assert.equal(body.error, 'OVERLAPPING_STAFF_ROLE_ASSIGNMENT');
    assert.equal(assignmentWrites, 0);
  } finally { await api.close(); }
});

test('commission earning is not created from current account role alone without effective-dated role history', async () => {
  let earningWrites = 0;
  const api = await withApi('finance', async (sql) => {
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', status: 'verified', source_type: 'registration', source_event_id: 'enroll-1',
      student_id: 'student-1', event_at: '2026-12-22T00:00:00.000Z', evidence_reference: 'proof-1',
      verified_amount_etb: '500.00', verified_at: '2026-12-22T10:00:00.000Z', metadata: { event_type: 'new_enrollment' },
    }] };
    if (sql.includes('SELECT id FROM commission_earnings WHERE source_event_id')) return { rows: [] };
    if (sql.includes('SELECT * FROM commission_rules')) return { rows: [{
      id: 'rule-1', enabled: true, source_type: 'registration', effective_from: '2026-01-01T00:00:00.000Z',
      effective_to: null, eligible_roles: ['operator'], calculation_method: 'fixed_etb', fixed_amount_etb: '50.00',
    }] };
    if (sql.includes('FROM staff_employment_records')) return { rows: [] };
    if (sql.includes('INSERT INTO commission_earnings')) earningWrites += 1;
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/earnings', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rule_id: 'rule-1', contributors: [{
        employee_id: 'staff-a', role_assignment_id: 'role-history-1', role: 'operator', employment_start_date: '2020-01-01',
        contribution_evidence: 'Verified contribution evidence', share_basis_points: 10000,
      }] }),
    });
    assert.equal(response.status, 409);
    const body = await response.json() as { error: string };
    assert.equal(body.error, 'CONTRIBUTOR_NOT_ELIGIBLE');
    assert.equal(earningWrites, 0);
  } finally { await api.close(); }
});

test('role assignment close writes an exclusive end date and append-only audit event', async () => {
  const statements: Array<{ sql: string; values?: unknown[] }> = [];
  const api = await withApi('finance', async (sql, values) => {
    statements.push({ sql, values });
    if (sql.includes('SELECT id,employee_id,role,effective_from::text AS effective_from')) {
      return { rows: [{ id: 'role-assignment-1', employee_id: 'staff-a', role: 'operator', effective_from: '2026-01-01' }] };
    }
    if (sql.includes('UPDATE staff_role_assignments')) return { rows: [{
      id: 'role-assignment-1', employee_id: 'staff-a', role: 'operator',
      effective_from: '2026-01-01', effective_to: '2026-07-01',
    }] };
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/role-assignments/role-assignment-1/close', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ effective_to: '2026-07-01', reason: 'Verified promotion to supervisor' }),
    });
    assert.equal(response.status, 200);
    assert.equal(statements.some((item) => item.sql.includes('UPDATE staff_role_assignments')), true);
    assert.equal(statements.some((item) => item.sql.includes('INSERT INTO staff_role_assignment_audit_events')), true);
  } finally { await api.close(); }
});

test('role assignment audit history is restricted to Finance/Admin', async () => {
  const api = await withApi('finance', async (sql, values) => {
    assert.match(sql, /FROM staff_role_assignment_audit_events/);
    assert.deepEqual(values, ['role-assignment-1']);
    return { rows: [{ id: 'role-audit-1', assignment_id: 'role-assignment-1', action: 'closed', reason: 'Verified transfer' }] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/role-assignments/role-assignment-1/history');
    assert.equal(response.status, 200);
    const body = await response.json() as { history: Array<{ id: string; reason: string }> };
    assert.equal(body.history[0]?.id, 'role-audit-1');
    assert.equal(body.history[0]?.reason, 'Verified transfer');
  } finally { await api.close(); }

  let staffReads = 0;
  const staffApi = await withApi('operator', async () => { staffReads += 1; return { rows: [] }; });
  try {
    const response = await fetch(staffApi.url + '/api/commission/role-assignments/role-assignment-1/history');
    assert.equal(response.status, 403);
    assert.equal(staffReads, 0);
  } finally { await staffApi.close(); }
});

test('commission cent rounding uses stable employee order independent of submitted contributor order', async () => {
  const earningsInserts: unknown[][] = [];
  const api = await withApi('finance', async (sql, values) => {
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', status: 'verified', source_type: 'registration', source_event_id: 'enroll-rounding',
      student_id: 'student-1', event_at: '2026-12-22T00:00:00.000Z', evidence_reference: 'receipt-rounding',
      verified_amount_etb: '10.00', verified_by: 'finance-a', verified_at: '2026-12-22T10:00:00.000Z', metadata: { event_type: 'new_enrollment' },
    }] };
    if (sql.includes('SELECT id FROM commission_earnings WHERE source_event_id')) return { rows: [] };
    if (sql.includes('SELECT * FROM commission_rules')) return { rows: [{
      id: 'rule-1', enabled: true, source_type: 'registration', effective_from: '2026-01-01T00:00:00.000Z',
      effective_to: null, eligible_roles: ['operator'], calculation_method: 'percentage', percentage_rate: '10.00',
    }] };
    if (sql.includes('FROM staff_employment_records')) return { rows: [{
      employment_start_date: '2026-01-01', employment_end_date: null, employment_status: 'active',
      role: 'operator', role_assignment_id: values?.[2], role_effective_from: '2026-01-01',
      role_effective_to: null, role_evidence_reference: 'Personnel role evidence',
    }] };
    if (sql.includes('INSERT INTO commission_earnings')) {
      earningsInserts.push(values ?? []);
      return { rows: [{ id: String(values?.[0]), employee_id: values?.[3], calculated_amount_etb: values?.[7] }] };
    }
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/earnings', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        rule_id: 'rule-1',
        contributors: [
          { employee_id: 'staff-b', role_assignment_id: 'role-b', contribution_evidence: 'B contribution', share_basis_points: 6667 },
          { employee_id: 'staff-a', role_assignment_id: 'role-a', contribution_evidence: 'A contribution', share_basis_points: 3333 },
        ],
      }),
    });
    assert.equal(response.status, 201);
    assert.deepEqual(earningsInserts.map((values) => values[3]), ['staff-a', 'staff-b']);
    assert.deepEqual(earningsInserts.map((values) => values[7]), ['0.33', '0.67']);
    assert.deepEqual(earningsInserts.map((values) => values[8]), [3333, 6667]);
    const ruleSnapshot = JSON.parse(String(earningsInserts[0]?.[10])) as { effective_from: string; effective_to: string | null };
    const eventSnapshot = JSON.parse(String(earningsInserts[0]?.[11])) as { source_event_id: string; student_id: string; verified_by: string };
    const employmentSnapshot = JSON.parse(String(earningsInserts[0]?.[12])) as { role_assignment_id: string; role_evidence_reference: string };
    assert.equal(ruleSnapshot.effective_from, '2026-01-01T00:00:00.000Z');
    assert.equal(ruleSnapshot.effective_to, null);
    assert.equal(eventSnapshot.source_event_id, 'enroll-rounding');
    assert.equal(eventSnapshot.student_id, 'student-1');
    assert.equal(eventSnapshot.verified_by, 'finance-a');
    assert.equal(employmentSnapshot.role_assignment_id, 'role-a');
    assert.equal(employmentSnapshot.role_evidence_reference, 'Personnel role evidence');
  } finally { await api.close(); }
});

test('pending source event correction updates evidence and amount, keeps source identity and audit history', async () => {
  const statements: Array<{ sql: string; values?: unknown[] }> = [];
  const api = await withApi('finance', async (sql, values) => {
    statements.push({ sql, values });
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', source_type: 'registration', source_event_id: 'enroll-1', student_id: 'student-old',
      event_at: '2026-12-20T00:00:00.000Z', evidence_reference: 'old-receipt', verified_amount_etb: '100.00',
      status: 'pending', verified_by: null, verified_at: null,
    }] };
    if (sql.includes('SELECT id,status FROM commission_earnings WHERE source_event_id')) return { rows: [] };
    if (sql.includes('UPDATE commission_source_events')) {
      assert.deepEqual(values, ['event-1','2026-12-22T00:00:00.000Z','corrected-receipt','125.50','student-new']);
      return { rows: [{
        id: 'event-1', source_type: 'registration', source_event_id: 'enroll-1', student_id: 'student-new',
        event_at: '2026-12-22T00:00:00.000Z', evidence_reference: 'corrected-receipt',
        verified_amount_etb: '125.50', status: 'pending', verified_by: null, verified_at: null,
      }] };
    }
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/correct', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        event_date: '2026-12-22', evidence_reference: 'corrected-receipt',
        amount_etb: 125.5, student_id: 'student-new', reason: 'Corrected original receipt reference and student link',
      }),
    });
    assert.equal(response.status, 200);
    const body = await response.json() as { event: { source_event_id: string; status: string; verified_by: string | null } };
    assert.equal(body.event.source_event_id, 'enroll-1');
    assert.equal(body.event.status, 'pending');
    assert.equal(body.event.verified_by, null);
    const audit = statements.find((item) => item.sql.includes('INSERT INTO commission_audit_events'));
    assert.ok(audit);
    const metadata = JSON.parse(String(audit?.values?.[5])) as { previous_status: string; previous_amount_etb: string; reason: string };
    assert.equal(metadata.previous_status, 'pending');
    assert.equal(metadata.previous_amount_etb, '100.00');
    assert.equal(metadata.reason, 'Corrected original receipt reference and student link');
  } finally { await api.close(); }
});

test('verified source event correction reopens Finance verification when no earning exists', async () => {
  const statements: string[] = [];
  const api = await withApi('finance', async (sql) => {
    statements.push(sql);
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', source_type: 'performance', source_event_id: 'performance-2026-12',
      event_at: '2026-12-20T00:00:00.000Z', evidence_reference: 'old-report',
      verified_amount_etb: '300.00', status: 'verified', verified_by: 'finance-a',
      verified_at: '2026-12-21T12:00:00.000Z',
    }] };
    if (sql.includes('SELECT id,status FROM commission_earnings WHERE source_event_id')) return { rows: [] };
    if (sql.includes('UPDATE commission_source_events')) {
      assert.match(sql, /verified_by=NULL,verified_at=NULL/);
      return { rows: [{ id: 'event-1', source_type: 'performance', status: 'pending', verified_by: null, verified_at: null }] };
    }
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/correct', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event_date: '2026-12-22', evidence_reference: 'corrected-monthly-report', amount_etb: 320, student_id: null, reason: 'Corrected performance evidence before earning calculation' }),
    });
    assert.equal(response.status, 200);
    assert.equal(statements.some((sql) => sql.includes('INSERT INTO commission_audit_events')), true);
  } finally { await api.close(); }
});

test('source event cannot be corrected after any commission earning exists', async () => {
  let writes = 0;
  const api = await withApi('finance', async (sql) => {
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', source_type: 'registration', source_event_id: 'enroll-1', student_id: 'student-1',
      event_at: '2026-12-20T00:00:00.000Z', evidence_reference: 'receipt-1',
      verified_amount_etb: '100.00', status: 'verified',
    }] };
    if (sql.includes('SELECT id,status FROM commission_earnings WHERE source_event_id')) return { rows: [{ id: 'earning-1', status: 'pending_review' }] };
    if (sql.includes('UPDATE commission_source_events')) writes += 1;
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/correct', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event_date: '2026-12-22', evidence_reference: 'corrected-receipt', amount_etb: 125, student_id: 'student-1', reason: 'Correction after earnings generated' }),
    });
    assert.equal(response.status, 409);
    const body = await response.json() as { error: string };
    assert.equal(body.error, 'USE_COMMISSION_ADJUSTMENT_FOR_EXISTING_EARNINGS');
    assert.equal(writes, 0);
  } finally { await api.close(); }
});

test('partial pre-earning refund is blocked for a fixed rule even before earnings are created', async () => {
  let writes = 0;
  const api = await withApi('finance', async (sql) => {
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', status: 'verified', source_type: 'registration', event_at: '2026-12-22T00:00:00.000Z',
      verified_amount_etb: '100.00',
    }] };
    if (sql.includes('SELECT id,rule_id,employee_id,share_basis_points')) return { rows: [] };
    if (sql.includes('SELECT calculation_method')) return { rows: [{ calculation_method: 'fixed_etb' }] };
    if (sql.includes('UPDATE commission_source_events') || sql.includes('UPDATE commission_earnings')) writes += 1;
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/adjust-verified-amount', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount_etb: 80, reason: 'Partial refund before fixed-fee commission calculation' }),
    });
    assert.equal(response.status, 409);
    const body = await response.json() as { error: string };
    assert.equal(body.error, 'FIXED_COMMISSION_REFUND_POLICY_UNDEFINED');
    assert.equal(writes, 0);
  } finally { await api.close(); }
});

test('partial pre-earning refund may update the retained base under an active percentage rule', async () => {
  const statements: string[] = [];
  const api = await withApi('finance', async (sql, values) => {
    statements.push(sql);
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', status: 'verified', source_type: 'registration', event_at: '2026-12-22T00:00:00.000Z',
      verified_amount_etb: '100.00',
    }] };
    if (sql.includes('SELECT id,rule_id,employee_id,share_basis_points')) return { rows: [] };
    if (sql.includes('SELECT calculation_method')) return { rows: [{ calculation_method: 'percentage' }] };
    if (sql.includes('UPDATE commission_source_events')) return { rows: [{ id: 'event-1', status: 'verified', verified_amount_etb: '80.00' }] };
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/adjust-verified-amount', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount_etb: 80, reason: 'Partial refund before percentage commission calculation' }),
    });
    assert.equal(response.status, 200);
    assert.equal(statements.some((sql) => sql.includes('UPDATE commission_source_events')), true);
    assert.equal(statements.some((sql) => sql.includes('INSERT INTO commission_audit_events')), true);
  } finally { await api.close(); }
});

test('partial pre-earning refund is blocked until a rule exists for the event date', async () => {
  let writes = 0;
  const api = await withApi('finance', async (sql) => {
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', status: 'verified', source_type: 'registration', event_at: '2026-12-22T00:00:00.000Z',
      verified_amount_etb: '100.00',
    }] };
    if (sql.includes('SELECT id,rule_id,employee_id,share_basis_points')) return { rows: [] };
    if (sql.includes('SELECT calculation_method')) return { rows: [] };
    if (sql.includes('UPDATE commission_source_events')) writes += 1;
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/adjust-verified-amount', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount_etb: 80, reason: 'No commission policy exists yet' }),
    });
    assert.equal(response.status, 409);
    const body = await response.json() as { error: string };
    assert.equal(body.error, 'NO_ACTIVE_COMMISSION_RULE');
    assert.equal(writes, 0);
  } finally { await api.close(); }
});

test('Finance can inspect commission audit events with parameterized filters', async () => {
  let executedSql = '';
  let executedValues: unknown[] | undefined;
  const api = await withApi('finance', async (sql, values) => {
    executedSql = sql;
    executedValues = values;
    return { rows: [{ id: 'audit-1', actor_id: 'finance-a', action: 'source_event_corrected', entity_type: 'source_event', entity_id: 'event-1', metadata: { reason: 'Corrected receipt' } }] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/audit?entity_type=source_event&entity_id=event-1&action=source_event_corrected');
    assert.equal(response.status, 200);
    assert.match(executedSql, /FROM commission_audit_events/);
    assert.match(executedSql, /entity_type=\$1 AND entity_id=\$2 AND action=\$3/);
    assert.deepEqual(executedValues, ['source_event','event-1','source_event_corrected']);
    const body = await response.json() as { events: Array<{ id: string; action: string }> };
    assert.equal(body.events[0]?.id, 'audit-1');
    assert.equal(body.events[0]?.action, 'source_event_corrected');
  } finally { await api.close(); }
});

test('ordinary staff cannot view commission audit events', async () => {
  let reads = 0;
  const api = await withApi('operator', async () => { reads += 1; return { rows: [] }; });
  try {
    const response = await fetch(api.url + '/api/commission/audit');
    assert.equal(response.status, 403);
    assert.equal(reads, 0);
  } finally { await api.close(); }
});

test('commission audit filters reject unknown entity types', async () => {
  let reads = 0;
  const api = await withApi('finance', async () => { reads += 1; return { rows: [] }; });
  try {
    const response = await fetch(api.url + '/api/commission/audit?entity_type=employee');
    assert.equal(response.status, 400);
    assert.equal(reads, 0);
  } finally { await api.close(); }
});

test('Finance can reopen a cancelled source event for correction before earnings exist', async () => {
  const statements: Array<{ sql: string; values?: unknown[] }> = [];
  const api = await withApi('finance', async (sql, values) => {
    statements.push({ sql, values });
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', source_type: 'registration', source_event_id: 'enroll-1', student_id: 'student-1',
      event_at: '2026-12-20T00:00:00.000Z', evidence_reference: 'receipt-1',
      verified_amount_etb: '100.00', status: 'cancelled', verified_by: null, verified_at: null,
    }] };
    if (sql.includes('SELECT id,status FROM commission_earnings WHERE source_event_id')) return { rows: [] };
    if (sql.includes('UPDATE commission_source_events')) return { rows: [{
      id: 'event-1', source_type: 'registration', source_event_id: 'enroll-1', status: 'pending',
      verified_by: null, verified_at: null,
    }] };
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/correct', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event_date: '2026-12-22', evidence_reference: 'receipt-corrected', amount_etb: 100, student_id: 'student-1', reason: 'Accidentally cancelled before verification' }),
    });
    assert.equal(response.status, 200);
    const body = await response.json() as { event: { status: string; verified_by: string | null } };
    assert.equal(body.event.status, 'pending');
    assert.equal(body.event.verified_by, null);
    const audit = statements.find((item) => item.sql.includes('INSERT INTO commission_audit_events'));
    const metadata = JSON.parse(String(audit?.values?.[5])) as { previous_status: string };
    assert.equal(metadata.previous_status, 'cancelled');
  } finally { await api.close(); }
});

test('ordinary staff cannot correct or reopen commission source events', async () => {
  let writes = 0;
  const api = await withApi('operator', async (sql) => {
    if (/^(UPDATE|INSERT|DELETE)/i.test(sql.trim())) writes += 1;
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/correct', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        event_date: '2026-12-22', evidence_reference: 'receipt-1',
        amount_etb: 100, student_id: 'student-1', reason: 'Attempted unauthorized correction',
      }),
    });
    assert.equal(response.status, 403);
    assert.equal(writes, 0);
  } finally { await api.close(); }
});

test('verified source correction cannot bypass the retained-payment refund policy', async () => {
  let writes = 0;
  const api = await withApi('finance', async (sql) => {
    if (sql.includes('SELECT * FROM commission_source_events')) return { rows: [{
      id: 'event-1', source_type: 'registration', source_event_id: 'enroll-1', student_id: 'student-1',
      event_at: '2026-12-20T00:00:00.000Z', evidence_reference: 'receipt-1',
      verified_amount_etb: '100.00', status: 'verified',
      verified_by: 'finance-a', verified_at: '2026-12-20T10:00:00.000Z',
    }] };
    if (sql.includes('UPDATE commission_source_events') || sql.includes('INSERT INTO commission_audit_events')) writes += 1;
    return { rows: [] };
  });
  try {
    const response = await fetch(api.url + '/api/commission/events/event-1/correct', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        event_date: '2026-12-20', evidence_reference: 'receipt-1-corrected',
        amount_etb: 80, student_id: 'student-1', reason: 'Partial refund incorrectly entered as a correction',
      }),
    });
    assert.equal(response.status, 409);
    const body = await response.json() as { error: string };
    assert.equal(body.error, 'VERIFIED_AMOUNT_DECREASE_REQUIRES_REFUND_RECONCILIATION');
    assert.equal(writes, 0);
  } finally { await api.close(); }
});

test('Finance cannot create, disable or close commission rules', async () => {
  let writes = 0;
  const api = await withApi('finance', async (sql) => { writes += 1; return { rows: [] }; });
  try {
    const create = await fetch(api.url + '/api/commission/rules', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source_type: 'registration', calculation_method: 'fixed_etb', fixed_amount_etb: 100, eligible_roles: ['operator'], effective_from: '2026-12-01', effective_to: null, enabled: true }),
    });
    const disable = await fetch(api.url + '/api/commission/rules/rule-1/disable', { method: 'POST' });
    const close = await fetch(api.url + '/api/commission/rules/rule-1/close', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ effective_to: '2026-12-31' }),
    });
    assert.deepEqual([create.status, disable.status, close.status], [403, 403, 403]);
    assert.equal(writes, 0);
  } finally { await api.close(); }
});
