import assert from 'node:assert/strict';
import express, { type RequestHandler } from 'express';
import http from 'node:http';
import test from 'node:test';
import type { AccountRecord, Role, Student } from './types.ts';
import type { DatabaseState } from '../../server/store.ts';
import { createStudentPatchRouter } from './studentPatchRouter.ts';

function makeDb(): DatabaseState {
  return {
    accounts: [
      { id: 'admin-1', roles: ['admin'], is_active: true, full_name: 'Admin' },
      { id: 'ref-1', roles: ['operator'], is_active: true, full_name: 'Referrer' },
    ] as AccountRecord[],
    groups: [],
    courses: [],
    leaveReasons: [],
    students: [{
      id: 'student-1',
      full_name: 'Amina',
      phone: '',
      group_id: null,
      course_id: null,
      status: 'pending',
      referrer_id: 'ref-1',
      registered_by: 'operator-1',
      source: 'referral',
      created_at: new Date(0).toISOString(),
    } as Student],
    payrollAdjustments: [],
    payrollSettings: { referral_default: 150, referral_by_role: {}, supervisor_penalty: 0 },
    studentMeetingAssignments: [],
    studentLoginLinks: [],
    sessions: {},
  } as unknown as DatabaseState;
}

async function withRouter(router: express.Router, run: (baseUrl: string) => Promise<void>) {
  const app = express();
  app.use(express.json());
  app.use(router);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not bind a TCP port.');
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve())
    );
  }
}

function makeFixture(options: { role?: Role; payloadValid?: boolean } = {}) {
  const db = makeDb();
  let loads = 0;
  let saves = 0;
  let notifications = 0;
  let adjustments = 0;
  let tuitionMirrors = 0;
  const requireAuth: RequestHandler = (req, _res, next) => {
    (req as typeof req & { activeRole?: Role; authUser?: AccountRecord }).activeRole = options.role ?? 'admin';
    (req as typeof req & { activeRole?: Role; authUser?: AccountRecord }).authUser =
      { id: 'admin-1', full_name: 'Admin' } as AccountRecord;
    next();
  };
  const router = createStudentPatchRouter({
    requireAuth,
    loadDb: () => { loads += 1; return db; },
    saveDb: () => { saves += 1; },
    permissions: {
      registerStudents: (role) => role === 'admin' || role === 'owner',
      assignStudentSchedules: (role) => role === 'admin' || role === 'owner',
      approveStudentRegistration: (role) => role === 'admin' || role === 'owner',
      markStudentLeft: (role) => role === 'admin' || role === 'owner',
    },
    validateStudentApiPayload: (input) => {
      if (!options.payloadValid || !input || typeof input !== 'object' || Array.isArray(input)) {
        return { ok: false, error: 'INVALID_STUDENT_PAYLOAD' };
      }
      return { ok: true };
    },
    validateStudentReferenceIds: (input) => ({
      ok: true,
      groupId: typeof input.group_id === 'string' ? input.group_id : null,
      courseId: typeof input.course_id === 'string' ? input.course_id : null,
    }),
    isEnrollmentType: (value) => value === 'trial' || value === 'regular',
    isStudentStatus: (value) => ['pending', 'approved', 'left', 'cancelled'].includes(String(value)),
    sanitizeDateYYYYMMDD: (value) => typeof value === 'string' ? value : null,
    sanitizeEnrollmentType: (value) => value === 'trial' ? 'trial' : 'regular',
    sanitizePaidMonths: (value) => typeof value === 'number' ? value : null,
    sanitizeTimeHHMM: (value) => typeof value === 'string' ? value : null,
    sanitizeFeeAmountEtb: (value) => typeof value === 'number' ? value : null,
    makeId: (prefix) => `${prefix}-test`,
    pushNotification: () => { notifications += 1; },
    revokeUserLinksAndSessions: () => {},
    upsertSqlAdjustment: async () => { adjustments += 1; },
    upsertSqlTuitionRecord: async () => { tuitionMirrors += 1; },
    onSqlMirrorError: (error) => { throw error; },
  });
  return {
    db, router,
    counts: () => ({ loads, saves, notifications, adjustments, tuitionMirrors }),
  };
}

test('student PATCH rejects malformed payload before reading the database', async () => {
  const fixture = makeFixture({ payloadValid: false });
  await withRouter(fixture.router, async (baseUrl) => {
    const response = await fetch(baseUrl + '/api/students/student-1', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ full_name: 42 }),
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'INVALID_STUDENT_PAYLOAD' });
  });
  assert.deepEqual(fixture.counts(), {
    loads: 0, saves: 0, notifications: 0, adjustments: 0, tuitionMirrors: 0,
  });
});

test('student PATCH denies unauthorized status change without side effects', async () => {
  const fixture = makeFixture({ role: 'operator', payloadValid: true });
  await withRouter(fixture.router, async (baseUrl) => {
    const response = await fetch(baseUrl + '/api/students/student-1', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'approved' }),
    });
    assert.equal(response.status, 403);
  });
  assert.equal(fixture.db.students[0].status, 'pending');
  assert.deepEqual(fixture.counts(), {
    loads: 1, saves: 0, notifications: 0, adjustments: 0, tuitionMirrors: 0,
  });
});

test('student PATCH approval records referral bonus and mirrors accepted changes', async () => {
  const fixture = makeFixture({ payloadValid: true });
  await withRouter(fixture.router, async (baseUrl) => {
    const response = await fetch(baseUrl + '/api/students/student-1', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'approved' }),
    });
    assert.equal(response.status, 200);
    const payload = await response.json() as { student: Student };
    assert.equal(payload.student.status, 'approved');
    assert.ok(payload.student.approved_at);
  });
  assert.equal(fixture.db.payrollAdjustments.length, 1);
  assert.equal(fixture.db.payrollAdjustments[0].amount, 150);
  assert.equal(fixture.db.payrollAdjustments[0].source, 'referral');
  assert.deepEqual(fixture.counts(), {
    loads: 1, saves: 1, notifications: 1, adjustments: 1, tuitionMirrors: 1,
  });
});


test('student PATCH returns 404 for an unknown student without writing', async () => {
  const fixture = makeFixture({ payloadValid: true });
  await withRouter(fixture.router, async (baseUrl) => {
    const response = await fetch(baseUrl + '/api/students/missing-student', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ full_name: 'Updated name' }),
    });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'Student not found' });
  });
  assert.deepEqual(fixture.counts(), {
    loads: 1, saves: 0, notifications: 0, adjustments: 0, tuitionMirrors: 0,
  });
});

test('student PATCH applies an authorized profile update and mirrors it', async () => {
  const fixture = makeFixture({ payloadValid: true });
  await withRouter(fixture.router, async (baseUrl) => {
    const response = await fetch(baseUrl + '/api/students/student-1', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ full_name: 'Amina Updated', phone: '0912345678' }),
    });
    assert.equal(response.status, 200);
    const payload = await response.json() as { student: Student };
    assert.equal(payload.student.full_name, 'Amina Updated');
    assert.equal(payload.student.phone, '0912345678');
  });
  assert.equal(fixture.db.students[0].full_name, 'Amina Updated');
  assert.deepEqual(fixture.counts(), {
    loads: 1, saves: 1, notifications: 0, adjustments: 0, tuitionMirrors: 1,
  });
});
