export interface LegacyStudentMasterSnapshot {
  students: readonly unknown[];
  groupIds: ReadonlySet<string>;
  courseIds: ReadonlySet<string>;
}

export interface LegacyStudentMasterPreflight {
  rowCount: number;
  validIds: number;
  duplicateIds: number;
  invalidIds: number;
  invalidStatuses: number;
  missingEnrollmentTypes: number;
  invalidEnrollmentTypes: number;
  invalidGroupReferences: number;
  missingGroups: number;
  invalidCourseReferences: number;
  missingCourses: number;
  invalidCreatedAt: number;
  invalidStartDates: number;
  invalidPaidMonths: number;
  invalidFeeAmounts: number;
  safeToApply: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validDate(value: unknown): boolean {
  return typeof value === 'string' && value.trim() === value &&
    value.length > 0 && Number.isFinite(Date.parse(value));
}

function validOptionalReference(
  value: unknown,
  parents: ReadonlySet<string>,
  invalid: () => void,
  missing: () => void,
): void {
  if (value === null) return;
  if (typeof value !== 'string' || !value.trim() || value.trim() !== value || value.length > 256) {
    invalid();
    return;
  }
  if (!parents.has(value)) missing();
}

/**
 * Counts-only, read-only validation for a complete legacy student snapshot.
 * Missing enrollment types deliberately fail closed until a migration policy
 * is approved; this helper never silently applies the runtime regular default.
 */
export function inspectLegacyStudentMaster(
  snapshot: LegacyStudentMasterSnapshot,
): LegacyStudentMasterPreflight {
  const ids = new Set<string>();
  const result: LegacyStudentMasterPreflight = {
    rowCount: snapshot.students.length,
    validIds: 0,
    duplicateIds: 0,
    invalidIds: 0,
    invalidStatuses: 0,
    missingEnrollmentTypes: 0,
    invalidEnrollmentTypes: 0,
    invalidGroupReferences: 0,
    missingGroups: 0,
    invalidCourseReferences: 0,
    missingCourses: 0,
    invalidCreatedAt: 0,
    invalidStartDates: 0,
    invalidPaidMonths: 0,
    invalidFeeAmounts: 0,
    safeToApply: false,
  };

  for (const student of snapshot.students) {
    if (!isRecord(student)) {
      result.invalidIds++;
      continue;
    }
    const id = student.id;
    if (typeof id !== 'string' || !id.trim() || id.trim() !== id || id.length > 256) {
      result.invalidIds++;
    } else if (ids.has(id)) {
      result.duplicateIds++;
    } else {
      ids.add(id);
      result.validIds++;
    }

    if (!['pending', 'approved', 'left', 'cancelled'].includes(String(student.status))) {
      result.invalidStatuses++;
    }
    if (student.enrollment_type == null) {
      result.missingEnrollmentTypes++;
    } else if (student.enrollment_type !== 'trial' && student.enrollment_type !== 'regular') {
      result.invalidEnrollmentTypes++;
    }

    validOptionalReference(
      student.group_id,
      snapshot.groupIds,
      () => result.invalidGroupReferences++,
      () => result.missingGroups++,
    );
    validOptionalReference(
      student.course_id,
      snapshot.courseIds,
      () => result.invalidCourseReferences++,
      () => result.missingCourses++,
    );

    if (!validDate(student.created_at)) result.invalidCreatedAt++;
    if (student.start_date != null && !validDate(student.start_date)) result.invalidStartDates++;
    if (student.paid_months != null &&
      (!Number.isSafeInteger(student.paid_months) || (student.paid_months as number) < 0)) {
      result.invalidPaidMonths++;
    }
    if (student.fee_amount_etb != null &&
      (typeof student.fee_amount_etb !== 'number' ||
        !Number.isFinite(student.fee_amount_etb) || student.fee_amount_etb < 0)) {
      result.invalidFeeAmounts++;
    }
  }

  result.safeToApply =
    result.invalidIds === 0 &&
    result.duplicateIds === 0 &&
    result.invalidStatuses === 0 &&
    result.missingEnrollmentTypes === 0 &&
    result.invalidEnrollmentTypes === 0 &&
    result.invalidGroupReferences === 0 &&
    result.missingGroups === 0 &&
    result.invalidCourseReferences === 0 &&
    result.missingCourses === 0 &&
    result.invalidCreatedAt === 0 &&
    result.invalidStartDates === 0 &&
    result.invalidPaidMonths === 0 &&
    result.invalidFeeAmounts === 0;
  return result;
}
