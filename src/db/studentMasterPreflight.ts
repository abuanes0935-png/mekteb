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
  invalidProfileFields: number;
  invalidNullableIdentityReferences: number;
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
  invalidWorkflowFields: number;
  invalidLifecycleTimestamps: number;
  safeToApply: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validDate(value: unknown): boolean {
  if (typeof value !== 'string' || value.trim() !== value) return false;
  // Legacy start_date values are YYYY-MM-DD; created_at values are ISO timestamps.
  // Date.parse alone normalizes impossible dates such as February 31, so validate
  // the calendar portion before accepting the timestamp.
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})?)?$/.exec(value);
  if (!match) return false;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth) return false;
  if (hourText !== undefined) {
    const hour = Number(hourText);
    const minute = Number(minuteText);
    const second = Number(secondText);
    if (hour > 23 || minute > 59 || second > 59) return false;
  }
  return Number.isFinite(Date.parse(value));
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
    invalidProfileFields: 0,
    invalidNullableIdentityReferences: 0,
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
    invalidWorkflowFields: 0,
    invalidLifecycleTimestamps: 0,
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

    if (typeof student.full_name !== 'string' || !student.full_name.trim() ||
        typeof student.phone !== 'string' || !student.phone.trim() ||
        typeof student.source !== 'string' || !student.source.trim()) {
      result.invalidProfileFields++;
    }
    // referrer_id and registered_by are required nullable fields in Student;
    // ustaz_id and user_id are optional nullable fields.
    for (const field of ['referrer_id', 'registered_by']) {
      const reference = student[field];
      if (reference === undefined ||
          (reference !== null &&
            (typeof reference !== 'string' || !reference.trim() || reference.trim() !== reference || reference.length > 256))) {
        result.invalidNullableIdentityReferences++;
      }
    }
    for (const field of ['ustaz_id', 'user_id']) {
      const reference = student[field];
      if (reference != null &&
          (typeof reference !== 'string' || !reference.trim() || reference.trim() !== reference || reference.length > 256)) {
        result.invalidNullableIdentityReferences++;
      }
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
    if (student.fee_amount_etb != null) {
      const fee = student.fee_amount_etb;
      if (typeof fee !== 'number' || !Number.isFinite(fee) || fee < 0 ||
          !Number.isSafeInteger(Math.round(fee * 100)) ||
          Math.abs(fee * 100 - Math.round(fee * 100)) > 1e-7) {
        result.invalidFeeAmounts++;
      }
    }

    // Optional workflow text fields must be absent, null, or strings. Keep
    // legacy text representations intact; normalization belongs in a later
    // migration after a verified staging-format audit.
    for (const field of [
      'website_reply', 'website_replied_by', 'website_trial_link',
      'remaining_lessons', 'preferred_start_time', 'preferred_end_time',
      'preferred_time_note', 'leave_note', 'leave_reason_id',
    ]) {
      const value = student[field];
      if (value != null && typeof value !== 'string') result.invalidWorkflowFields++;
    }
    for (const field of ['website_replied_at', 'left_at', 'approved_at']) {
      const value = student[field];
      if (value != null && !validDate(value)) result.invalidLifecycleTimestamps++;
    }
  }

  result.safeToApply =
    result.invalidIds === 0 &&
    result.duplicateIds === 0 &&
    result.invalidProfileFields === 0 &&
    result.invalidNullableIdentityReferences === 0 &&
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
    result.invalidFeeAmounts === 0 &&
    result.invalidWorkflowFields === 0 &&
    result.invalidLifecycleTimestamps === 0;
  return result;
}
