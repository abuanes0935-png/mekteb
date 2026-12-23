import assert from 'node:assert/strict';
import express, { type RequestHandler } from 'express';
import http from 'node:http';
import test from 'node:test';
import type { AccountRecord, Role, Student } from './types.ts';
import type { DatabaseState } from '../../server/store.ts';
import { createStudentRegistrationRouter } from './studentRegistrationRouter.ts';

function makeDb(): DatabaseState {
  return {
    accounts: [{ id: 'ref-1' } as AccountRecord],
    groups: [{ id: 'group-1' } as DatabaseState['groups'][number]],
    courses: [{ id: 'course-1', monthly_fee_etb: 500 } as DatabaseState['courses'][number]],
    students: [],
  } as unknown as DatabaseState;
}

async function withRouter(
  router: express.Router,
  run: (baseUrl: string) => Promise<void>,
) {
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

function makeRouter(options: { role?: Role; db?: DatabaseState } = {}) {
  const db = options.db ?? makeDb();
  let loadCount = 0;
  let saveCount = 0;
  let notificationCount = 0;
  let mirrorCount = 0;
  const requireAuth: RequestHandler = (req, _res, next) => {
    (req as typeof req & { activeRole?: Role; authUser?: AccountRecord }).activeRole = options.role ?? 'operator';
    (req as typeof req & { activeRole?: Role; authUser?: AccountRecord }).authUser =
      { id: 'operator-1', full_name: 'Operator' } as AccountRecord;
    next();
  };
  const router = createStudentRegistrationRouter({
    requireAuth,
    loadDb: () => { loadCount += 1; return db; },
    canRegisterStudents: (role) => role === 'owner' || role === 'admin',
    canAddStudentLead: (role) => role === 'operator',
    validateStudentApiPayload: (input) => {
      if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'INVALID_STUDENT_PAYLOAD' };
      const body = input as Record<string, unknown>;
      if (body.full_name !== undefined && typeof body.full_name !== 'string') return { ok: false, error: 'INVALID_FULL_NAME' };
      return { ok: true };
    },
    validateStudentReferenceIds: (input, groups, courses) => {
      const groupId = typeof input.group_id === 'string' ? input.group_id.trim() || null : null;
      const courseId = typeof input.course_id === 'string' ? input.course_id.trim() || null : null;
      if (groupId && !groups.has(groupId)) return { ok: false, error: 'VALID_GROUP_REQUIRED' };
      if (courseId && !courses.has(courseId)) return { ok: false, error: 'VALID_COURSE_REQUIRED' };
      return { ok: true, groupId, courseId };
    },
    isEnrollmentType: (value) => value === undefined || value === 'trial' || value === 'regular',
    sanitizeDateYYYYMMDD: (value) => typeof value === 'string' ? value : null,
    sanitizeEnrollmentType: (value) => value === 'trial' ? 'trial' : 'regular',
    sanitizePaidMonths: (value) => typeof value === 'number' ? value : null,
    sanitizeTimeHHMM: (value) => typeof value === 'string' ? value : null,
    sanitizeFeeAmountEtb: (value) => typeof value === 'number' ? value : null,
    makeId: (prefix) => `${prefix}-created`,
    notifyPendingStudentRegistration: () => { notificationCount += 1; },
    saveDb: () => { saveCount += 1; },
    upsertSqlTuitionRecord: async () => { mirrorCount += 1; },
    onSqlMirrorError: (error) => { throw error; },
  });
  return {
    db, router,
    counts: () => ({ loadCount, saveCount, notificationCount, mirrorCount }),
  };
}

test('student registration HTTP route preserves permission-before-validation ordering', async () => {
  const fixture = makeRouter({ role: 'ustaz' });
  await withRouter(fixture.router, async (baseUrl) => {
    const response = await fetch(baseUrl + '/api/students', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ full_name: 42 }),
    });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'Forbidden' });
  });
  assert.deepEqual(fixture.counts(), { loadCount: 0, saveCount: 0, notificationCount: 0, mirrorCount: 0 });
});

test('student registration HTTP route rejects malformed payload before reading or mutating data', async () => {
  const fixture = makeRouter();
  await withRouter(fixture.router, async (baseUrl) => {
    const response = await fetch(baseUrl + '/api/students', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ full_name: 42 }),
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'INVALID_FULL_NAME' });
  });
  assert.equal(fixture.db.students.length, 0);
  assert.deepEqual(fixture.counts(), { loadCount: 0, saveCount: 0, notificationCount: 0, mirrorCount: 0 });
});

test('student registration HTTP route creates student, notifies, saves and starts SQL mirror', async () => {
  const fixture = makeRouter();
  await withRouter(fixture.router, async (baseUrl) => {
    const response = await fetch(baseUrl + '/api/students', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        full_name: ' Amina ',
        group_id: 'group-1',
        course_id: 'course-1',
        enrollment_type: 'regular',
        paid_months: 2,
      }),
    });
    assert.equal(response.status, 200);
    const payload = await response.json() as { student: Student };
    assert.equal(payload.student.id, 'st-created');
    assert.equal(payload.student.full_name, 'Amina');
    assert.equal(payload.student.status, 'pending');
    assert.equal(payload.student.registered_by, 'operator-1');
    assert.equal(payload.student.referrer_id, 'operator-1');
    assert.equal(payload.student.fee_amount_etb, 1000);
  });
  assert.equal(fixture.db.students.length, 1);
  assert.deepEqual(fixture.counts(), { loadCount: 1, saveCount: 1, notificationCount: 1, mirrorCount: 1 });
});
