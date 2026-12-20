export interface StudentRelationCheckInput {
  name: string;
  rows: readonly unknown[];
  parentIds: ReadonlySet<string>;
  field?: string;
  nullable?: boolean;
}

export interface StudentRelationCheckResult {
  name: string;
  rowCount: number;
  linkedRows: number;
  nullableRows: number;
  invalidRows: number;
  invalidReferences: number;
  missingParents: number;
}

export interface StudentRelationPreflightSummary {
  checks: StudentRelationCheckResult[];
  totals: {
    rows: number;
    linkedRows: number;
    nullableRows: number;
    invalidRows: number;
    invalidReferences: number;
    missingParents: number;
  };
  safeToApply: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Privacy-minimal read-only preflight for legacy rows that reference students.
 * It reports aggregate counts only and never attempts identity matching.
 */
export function inspectStudentRelations(
  inputs: readonly StudentRelationCheckInput[],
): StudentRelationPreflightSummary {
  const names = new Set<string>();
  const checks = inputs.map((input): StudentRelationCheckResult => {
    if (!input.name.trim() || names.has(input.name)) {
      throw new Error('Student relation check names must be unique and non-empty');
    }
    names.add(input.name);
    const field = input.field ?? 'student_id';
    const result: StudentRelationCheckResult = {
      name: input.name,
      rowCount: input.rows.length,
      linkedRows: 0,
      nullableRows: 0,
      invalidRows: 0,
      invalidReferences: 0,
      missingParents: 0,
    };

    for (const row of input.rows) {
      if (!isRecord(row)) {
        result.invalidRows++;
        continue;
      }
      const reference = row[field];
      if (reference == null && input.nullable) {
        result.nullableRows++;
        continue;
      }
      if (typeof reference !== 'string' || !reference.trim() || reference.trim() !== reference || reference.length > 256) {
        result.invalidReferences++;
        continue;
      }
      if (!input.parentIds.has(reference)) {
        result.missingParents++;
        continue;
      }
      result.linkedRows++;
    }
    return result;
  });

  const totals = checks.reduce((sum, check) => ({
    rows: sum.rows + check.rowCount,
    linkedRows: sum.linkedRows + check.linkedRows,
    nullableRows: sum.nullableRows + check.nullableRows,
    invalidRows: sum.invalidRows + check.invalidRows,
    invalidReferences: sum.invalidReferences + check.invalidReferences,
    missingParents: sum.missingParents + check.missingParents,
  }), {
    rows: 0,
    linkedRows: 0,
    nullableRows: 0,
    invalidRows: 0,
    invalidReferences: 0,
    missingParents: 0,
  });

  return {
    checks,
    totals,
    safeToApply: totals.invalidRows === 0 &&
      totals.invalidReferences === 0 &&
      totals.missingParents === 0,
  };
}


export interface LegacyStudentRelationSnapshot {
  students: readonly unknown[];
  leaveRequests: readonly unknown[];
  tuitionPayments: readonly unknown[];
  tuitionProofs: readonly unknown[];
  examResults: readonly unknown[];
  studentCases: readonly unknown[];
  meetingAssignments: readonly unknown[];
  quranStudySchedules: readonly unknown[];
  payrollAdjustments: readonly unknown[];
}

export interface LegacyStudentRelationPreflightSummary extends StudentRelationPreflightSummary {
  studentIdentity: {
    rowCount: number;
    validIds: number;
    duplicateIds: number;
    invalidIds: number;
  };
}

/**
 * Maps the currently verified legacy JSON collection names and nullability
 * into the generic preflight. The caller must supply a complete snapshot.
 * Missing/malformed IDs and duplicate IDs fail closed rather than silently
 * disappearing from the parent set.
 */
export function inspectLegacyStudentRelationSnapshot(
  snapshot: LegacyStudentRelationSnapshot,
): LegacyStudentRelationPreflightSummary {
  const studentIds = new Set<string>();
  let duplicateIds = 0;
  let invalidIds = 0;
  for (const student of snapshot.students) {
    if (!isRecord(student)) {
      invalidIds++;
      continue;
    }
    const id = student.id;
    if (typeof id !== 'string' || !id.trim() || id.trim() !== id || id.length > 256) {
      invalidIds++;
      continue;
    }
    if (studentIds.has(id)) {
      duplicateIds++;
      continue;
    }
    studentIds.add(id);
  }

  const relations = inspectStudentRelations([
    { name: 'leaveRequests', rows: snapshot.leaveRequests, parentIds: studentIds },
    { name: 'tuitionPayments', rows: snapshot.tuitionPayments, parentIds: studentIds },
    { name: 'tuitionProofs', rows: snapshot.tuitionProofs, parentIds: studentIds },
    { name: 'examResults', rows: snapshot.examResults, parentIds: studentIds },
    { name: 'studentCases', rows: snapshot.studentCases, parentIds: studentIds, nullable: true },
    { name: 'meetingAssignments', rows: snapshot.meetingAssignments, parentIds: studentIds, nullable: true },
    { name: 'quranStudySchedules', rows: snapshot.quranStudySchedules, parentIds: studentIds, nullable: true },
    { name: 'payrollAdjustments', rows: snapshot.payrollAdjustments, parentIds: studentIds, nullable: true },
  ]);
  return {
    ...relations,
    studentIdentity: {
      rowCount: snapshot.students.length,
      validIds: studentIds.size,
      duplicateIds,
      invalidIds,
    },
    safeToApply: relations.safeToApply && duplicateIds === 0 && invalidIds === 0,
  };
}
