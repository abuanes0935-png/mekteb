export interface ParentDomainPreflightSnapshot {
  accounts: readonly unknown[];
  groups: readonly unknown[];
  courses: readonly unknown[];
  leaveReasons: readonly unknown[];
  students: readonly unknown[];
  ustazSlots: readonly unknown[];
  exams: readonly unknown[];
  meetingAssignments: readonly unknown[];
  leaveRequests: readonly unknown[];
  examResults: readonly unknown[];
  payrollAdjustments: readonly unknown[];
  payrollRuns: readonly unknown[];
  studentCases: readonly unknown[];
  caseNotes: readonly unknown[];
}

export interface ParentDomainCheck {
  name: string;
  rows: number;
  linked: number;
  nullable: number;
  malformed: number;
  missingParent: number;
  wrongRole: number;
}

export interface ParentDomainPreflightResult {
  parentDomains: {
    accounts: { rows: number; validIds: number; invalidIds: number; duplicateIds: number };
    groups: { rows: number; validIds: number; invalidIds: number; duplicateIds: number };
    courses: { rows: number; validIds: number; invalidIds: number; duplicateIds: number };
    leaveReasons: { rows: number; validIds: number; invalidIds: number; duplicateIds: number };
    ustazSlots: { rows: number; validIds: number; invalidIds: number; duplicateIds: number };
  };
  checks: ParentDomainCheck[];
  inactiveAccountReferences: number;
  safeToApply: boolean;
}

type RecordValue = Record<string, unknown>;

function isRecord(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function buildIdSet(rows: readonly unknown[]) {
  const ids = new Set<string>();
  let invalidIds = 0;
  let duplicateIds = 0;
  for (const row of rows) {
    if (!isRecord(row) || typeof row.id !== 'string' || !row.id.trim() ||
        row.id.trim() !== row.id || row.id.length > 256) {
      invalidIds++;
      continue;
    }
    if (ids.has(row.id)) duplicateIds++;
    else ids.add(row.id);
  }
  return { ids, summary: { rows: rows.length, validIds: ids.size, invalidIds, duplicateIds } };
}

/** Aggregate-only, read-only parent FK and account-role preflight. */
export function inspectStudentParentDomains(
  snapshot: ParentDomainPreflightSnapshot,
): ParentDomainPreflightResult {
  const accounts = buildIdSet(snapshot.accounts);
  const groups = buildIdSet(snapshot.groups);
  const courses = buildIdSet(snapshot.courses);
  const leaveReasons = buildIdSet(snapshot.leaveReasons);
  const ustazSlots = buildIdSet(snapshot.ustazSlots);

  const accountRows = new Map<string, RecordValue>();
  for (const row of snapshot.accounts) {
    if (isRecord(row) && typeof row.id === 'string' && accounts.ids.has(row.id)) {
      accountRows.set(row.id, row);
    }
  }

  const checks: ParentDomainCheck[] = [];
  let inactiveAccountReferences = 0;
  const checkRefs = (
    name: string,
    rows: readonly unknown[],
    field: string,
    parentIds: ReadonlySet<string>,
    options: { nullable?: boolean; role?: string } = {},
  ) => {
    const result: ParentDomainCheck = {
      name, rows: rows.length, linked: 0, nullable: 0,
      malformed: 0, missingParent: 0, wrongRole: 0,
    };
    for (const row of rows) {
      if (!isRecord(row)) { result.malformed++; continue; }
      const value = row[field];
      if (value == null && options.nullable) { result.nullable++; continue; }
      if (typeof value !== 'string' || !value.trim() || value.trim() !== value || value.length > 256) {
        result.malformed++;
        continue;
      }
      if (!parentIds.has(value)) { result.missingParent++; continue; }
      if (options.role) {
        const account = accountRows.get(value);
        const roles = account?.roles;
        if (!Array.isArray(roles) || !roles.includes(options.role)) {
          result.wrongRole++;
          continue;
        }
        if (account?.is_active === false) inactiveAccountReferences++;
      }
      result.linked++;
    }
    checks.push(result);
  };

  checkRefs('student.group_id', snapshot.students, 'group_id', groups.ids, { nullable: true });
  checkRefs('student.course_id', snapshot.students, 'course_id', courses.ids, { nullable: true });
  checkRefs('student.ustaz_id', snapshot.students, 'ustaz_id', accounts.ids, { nullable: true, role: 'ustaz' });
  checkRefs('student.referrer_id', snapshot.students, 'referrer_id', accounts.ids, { nullable: true });
  checkRefs('student.registered_by', snapshot.students, 'registered_by', accounts.ids, { nullable: true });
  checkRefs('student.website_replied_by', snapshot.students, 'website_replied_by', accounts.ids, { nullable: true });
  checkRefs('student.leave_reason_id', snapshot.students, 'leave_reason_id', leaveReasons.ids, { nullable: true });
  checkRefs('group.supervisor_id', snapshot.groups, 'supervisor_id', accounts.ids, { nullable: true, role: 'supervisor' });
  checkRefs('group.ustaz_id', snapshot.groups, 'ustaz_id', accounts.ids, { nullable: true, role: 'ustaz' });
  checkRefs('ustazSlot.ustaz_id', snapshot.ustazSlots, 'ustaz_id', accounts.ids, { role: 'ustaz' });
  checkRefs('meetingAssignment.student_user_id', snapshot.meetingAssignments, 'student_user_id', accounts.ids, { role: 'student' });
  checkRefs('meetingAssignment.ustaz_id', snapshot.meetingAssignments, 'ustaz_id', accounts.ids, { role: 'ustaz' });
  checkRefs('meetingAssignment.slot_id', snapshot.meetingAssignments, 'slot_id', ustazSlots.ids);

  // Validate historical reassignment references when history is present.
  const historyUstaz: RecordValue[] = [];
  const historySlots: RecordValue[] = [];
  const historyActors: RecordValue[] = [];
  for (const assignment of snapshot.meetingAssignments) {
    if (!isRecord(assignment) || assignment.history == null) continue;
    if (!Array.isArray(assignment.history)) {
      historyUstaz.push({ id: null });
      historySlots.push({ id: null });
      historyActors.push({ id: null });
      continue;
    }
    for (const item of assignment.history) {
      if (!isRecord(item)) {
        historyUstaz.push({ id: null });
        historySlots.push({ id: null });
        historyActors.push({ id: null });
        continue;
      }
      historyUstaz.push({ id: item.ustaz_id });
      historySlots.push({ id: item.slot_id });
      historyActors.push({ id: item.changed_by });
    }
  }
  checkRefs('meetingAssignment.history.ustaz_id', historyUstaz, 'id', accounts.ids, { role: 'ustaz' });
  checkRefs('meetingAssignment.history.slot_id', historySlots, 'id', ustazSlots.ids);
  checkRefs('meetingAssignment.history.changed_by', historyActors, 'id', accounts.ids, { nullable: true });

  checkRefs('exam.course_id', snapshot.exams, 'course_id', courses.ids);
  checkRefs('exam.created_by', snapshot.exams, 'created_by', accounts.ids);
  checkRefs('leaveRequest.requested_by', snapshot.leaveRequests, 'requested_by', accounts.ids);
  checkRefs('leaveRequest.decided_by', snapshot.leaveRequests, 'decided_by', accounts.ids, { nullable: true });
  checkRefs('examResult.exam_id', snapshot.examResults, 'exam_id', buildIdSet(snapshot.exams).ids);
  checkRefs('examResult.recorded_by', snapshot.examResults, 'recorded_by', accounts.ids);
  checkRefs('payrollAdjustment.user_id', snapshot.payrollAdjustments, 'user_id', accounts.ids);
  checkRefs('payrollAdjustment.created_by', snapshot.payrollAdjustments, 'created_by', accounts.ids);
  checkRefs('payrollAdjustment.waived_by', snapshot.payrollAdjustments, 'waived_by', accounts.ids, { nullable: true });
  checkRefs('payrollRun.prepared_by', snapshot.payrollRuns, 'prepared_by', accounts.ids);
  checkRefs('payrollRun.approved_by', snapshot.payrollRuns, 'approved_by', accounts.ids, { nullable: true });
  checkRefs('payrollRun.paid_by', snapshot.payrollRuns, 'paid_by', accounts.ids, { nullable: true });
  const payrollLines: RecordValue[] = [];
  for (const run of snapshot.payrollRuns) {
    if (!isRecord(run)) {
      payrollLines.push({ user_id: null });
      continue;
    }
    if (!Array.isArray(run.lines)) {
      payrollLines.push({ user_id: null });
      continue;
    }
    for (const line of run.lines) {
      payrollLines.push(isRecord(line) ? line : { user_id: null });
    }
  }
  checkRefs('payrollRun.lines[].user_id', payrollLines, 'user_id', accounts.ids);
  checkRefs('studentCase.group_id', snapshot.studentCases, 'group_id', groups.ids, { nullable: true });
  checkRefs('studentCase.created_by', snapshot.studentCases, 'created_by', accounts.ids);
  checkRefs('caseNote.case_id', snapshot.caseNotes, 'case_id', buildIdSet(snapshot.studentCases).ids);
  checkRefs('caseNote.author_id', snapshot.caseNotes, 'author_id', accounts.ids);

  // These arrays are required by the Exam interface. A missing/non-array field
  // is a malformed row, not an empty assignment list; empty arrays are valid.
  const assignedGroups = snapshot.exams.flatMap((exam) => {
    if (!isRecord(exam)) return [];
    return Array.isArray(exam.assigned_group_ids)
      ? exam.assigned_group_ids.map((id) => ({ id }))
      : [{ id: null }];
  });
  const assignedCourses = snapshot.exams.flatMap((exam) => {
    if (!isRecord(exam)) return [];
    return Array.isArray(exam.assigned_course_ids)
      ? exam.assigned_course_ids.map((id) => ({ id }))
      : [{ id: null }];
  });
  checkRefs('exam.assigned_group_ids[]', assignedGroups, 'id', groups.ids);
  checkRefs('exam.assigned_course_ids[]', assignedCourses, 'id', courses.ids);

  const parentDomains = {
    accounts: accounts.summary,
    groups: groups.summary,
    courses: courses.summary,
    leaveReasons: leaveReasons.summary,
    ustazSlots: ustazSlots.summary,
  };
  const parentIdsSafe = Object.values(parentDomains).every(
    (item) => item.invalidIds === 0 && item.duplicateIds === 0,
  );
  const relationsSafe = checks.every((item) =>
    item.malformed === 0 && item.missingParent === 0 && item.wrongRole === 0,
  );
  return {
    parentDomains,
    checks,
    inactiveAccountReferences,
    safeToApply: parentIdsSafe && relationsSafe,
  };
}
