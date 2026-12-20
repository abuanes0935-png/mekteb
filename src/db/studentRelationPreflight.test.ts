import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectLegacyStudentRelationSnapshot, inspectStudentRelations } from './studentRelationPreflight.ts';

const students = new Set(['s-1', 's-2']);

test('accepts linked student rows and documented nullable relationships', () => {
  const result = inspectStudentRelations([
    { name: 'leaveRequests', rows: [{ student_id: 's-1' }], parentIds: students },
    { name: 'studentCases', rows: [{ student_id: null }, { student_id: 's-2' }], parentIds: students, nullable: true },
    { name: 'quranSchedules', rows: [{ student_id: null }], parentIds: students, nullable: true },
  ]);
  assert.equal(result.safeToApply, true);
  assert.deepEqual(result.totals, {
    rows: 4, linkedRows: 2, nullableRows: 2,
    invalidRows: 0, invalidReferences: 0, missingParents: 0,
  });
});

test('fails closed for orphaned, malformed and unexpectedly null student references', () => {
  const result = inspectStudentRelations([
    { name: 'payments', rows: [{ student_id: 'deleted-student' }, { student_id: null }], parentIds: students },
    { name: 'proofs', rows: [{ student_id: ' s-1 ' }, null], parentIds: students },
  ]);
  assert.equal(result.safeToApply, false);
  assert.equal(result.totals.missingParents, 1);
  assert.equal(result.totals.invalidReferences, 2);
  assert.equal(result.totals.invalidRows, 1);
});

test('supports a documented alternate reference field without matching by personal data', () => {
  const result = inspectStudentRelations([
    { name: 'meetingAssignments', rows: [{ linked_student: 's-1' }, { linked_student: null }], parentIds: students, field: 'linked_student', nullable: true },
  ]);
  assert.equal(result.safeToApply, true);
  assert.equal(result.checks[0]?.linkedRows, 1);
  assert.equal(result.checks[0]?.nullableRows, 1);
  assert.equal(JSON.stringify(result).includes('Private Name'), false);
});

test('rejects duplicate or blank check names to prevent ambiguous reports', () => {
  assert.throws(() => inspectStudentRelations([
    { name: 'payments', rows: [], parentIds: students },
    { name: 'payments', rows: [], parentIds: students },
  ]));
  assert.throws(() => inspectStudentRelations([
    { name: ' ', rows: [], parentIds: students },
  ]));
});

test('reports counts only and does not expose source row values', () => {
  const result = inspectStudentRelations([
    { name: 'payments', rows: [{ student_id: 'private-student-id', student_name: 'Private Name', phone: '555-0100' }], parentIds: new Set() },
  ]);
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes('Private Name'), false);
  assert.equal(serialized.includes('555-0100'), false);
  assert.equal(serialized.includes('private-student-id'), false);
});


test('legacy collection adapter checks required and explicitly nullable student links', () => {
  const result = inspectLegacyStudentRelationSnapshot({
    students: [{ id: 's-1' }],
    leaveRequests: [{ student_id: 's-1' }],
    tuitionPayments: [{ student_id: 's-1' }],
    tuitionProofs: [{ student_id: 's-1' }],
    examResults: [{ student_id: 'orphan' }],
    studentCases: [{ student_id: null }],
    meetingAssignments: [{ student_id: null }],
    quranStudySchedules: [{ student_id: 's-1' }],
    payrollAdjustments: [{ student_id: null }],
  });
  assert.equal(result.safeToApply, false);
  assert.equal(result.totals.missingParents, 1);
  assert.equal(result.totals.nullableRows, 3);
  assert.equal(result.checks.find((item) => item.name === 'examResults')?.missingParents, 1);
});


test('legacy student master IDs fail closed when missing, malformed or duplicated', () => {
  const result = inspectLegacyStudentRelationSnapshot({
    students: [
      { id: 's-1' },
      { id: 's-1' },
      { id: '  s-2' },
      {},
      null,
    ],
    leaveRequests: [],
    tuitionPayments: [],
    tuitionProofs: [],
    examResults: [],
    studentCases: [],
    meetingAssignments: [],
    quranStudySchedules: [],
    payrollAdjustments: [],
  });
  assert.equal(result.safeToApply, false);
  assert.deepEqual(result.studentIdentity, {
    rowCount: 5,
    validIds: 1,
    duplicateIds: 1,
    invalidIds: 3,
  });
});
