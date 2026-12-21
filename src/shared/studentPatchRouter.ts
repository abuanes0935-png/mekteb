import express, { type Request, type RequestHandler, type Response } from 'express';
import type { AccountRecord, PayrollAdjustment, Role, Student } from './types.ts';
import type { DatabaseState } from '../../server/store.ts';
import { resolveStudentPatchAccess, type StudentPatchPermissions } from './studentPatchAuthorization.ts';
import type { StudentApiPayloadValidation, StudentReferenceValidation } from './studentApiValidation.ts';

interface AuthedStudentPatchRequest extends Request {
  authUser?: AccountRecord;
  activeRole?: Role;
}

interface StudentPatchRouterDeps {
  requireAuth: RequestHandler;
  loadDb: () => DatabaseState;
  saveDb: () => void;
  permissions: StudentPatchPermissions & {
    approveStudentRegistration(role: Role): boolean;
    markStudentLeft(role: Role): boolean;
  };
  validateStudentApiPayload: (input: unknown) => StudentApiPayloadValidation;
  validateStudentReferenceIds: (
    input: { group_id?: unknown; course_id?: unknown },
    validGroupIds: ReadonlySet<string>,
    validCourseIds: ReadonlySet<string>,
  ) => StudentReferenceValidation;
  isEnrollmentType: (value: unknown) => boolean;
  isStudentStatus: (value: unknown) => boolean;
  sanitizeDateYYYYMMDD: (value: unknown) => string | null;
  sanitizeEnrollmentType: (value: unknown) => Student['enrollment_type'];
  sanitizePaidMonths: (value: unknown) => number | null;
  sanitizeTimeHHMM: (value: unknown) => string | null;
  sanitizeFeeAmountEtb: (value: unknown) => number | null;
  makeId: (prefix: string) => string;
  pushNotification: (db: DatabaseState, notification: {
    user_id?: string | null;
    title_en: string;
    title_am: string;
    link?: string | null;
  }) => void;
  revokeUserLinksAndSessions: (
    db: DatabaseState,
    options: { studentId?: string | null; userId?: string | null },
  ) => void;
  upsertSqlAdjustment: (adjustment: PayrollAdjustment) => Promise<unknown>;
  upsertSqlTuitionRecord: (
    student: Student,
    courses: DatabaseState['courses'],
    userId: string,
  ) => Promise<unknown>;
  onSqlMirrorError: (error: unknown, context: 'student-status-adjustment' | 'student-patch') => void;
}

export function createStudentPatchRouter(deps: StudentPatchRouterDeps): express.Router {
  const router = express.Router();

  router.patch('/api/students/:id', deps.requireAuth, (req: AuthedStudentPatchRequest, res: Response) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    const payloadValidation = deps.validateStudentApiPayload(req.body);
    if (!payloadValidation.ok) {
      res.status(400).json({ error: payloadValidation.error });
      return;
    }
    const db = deps.loadDb();
    const financeAdjustmentsToSync: PayrollAdjustment[] = [];
    const st = db.students.find((student) => student.id === req.params.id);
    if (!st) {
      res.status(404).json({ error: 'Student not found' });
      return;
    }

    const {
      full_name, phone, group_id, ustaz_id, course_id, referrer_id, source, status,
      leave_reason_id, leave_note, start_date, paid_months, enrollment_type,
      fee_amount_etb, remaining_lessons, preferred_start_time, preferred_end_time,
      preferred_time_note,
    } = req.body as Partial<Student>;

    if (enrollment_type !== undefined && !deps.isEnrollmentType(enrollment_type)) {
      res.status(400).json({ error: 'Invalid enrollment type' });
      return;
    }
    if (status !== undefined && !deps.isStudentStatus(status)) {
      res.status(400).json({ error: 'Invalid student status' });
      return;
    }

    const patchAccess = resolveStudentPatchAccess({
      role,
      userId: user.id,
      student: st,
      groups: db.groups,
      fields: req.body as Partial<Student>,
      permissions: deps.permissions,
    });
    const { canEditFields, canEditScheduleOnly } = patchAccess;
    if (!patchAccess.allowed) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const cleanReferrerId = referrer_id == null || referrer_id === ''
      ? null
      : (typeof referrer_id === 'string' ? referrer_id.trim() : '');
    if (referrer_id !== undefined && deps.permissions.registerStudents(role) && cleanReferrerId !== null &&
        (!cleanReferrerId || !db.accounts.some((account) => account.id === cleanReferrerId))) {
      res.status(400).json({ error: 'Valid referrer account required' });
      return;
    }
    const cleanLeaveReasonId = leave_reason_id == null || leave_reason_id === ''
      ? null
      : (typeof leave_reason_id === 'string' ? leave_reason_id.trim() : '');
    if (status === 'left' && leave_reason_id != null && leave_reason_id !== '' &&
        (!cleanLeaveReasonId || !db.leaveReasons.some((reason) => reason.id === cleanLeaveReasonId))) {
      res.status(400).json({ error: 'Valid leave reason required' });
      return;
    }

    const referenceValidation = deps.validateStudentReferenceIds(
      { group_id, course_id },
      new Set(db.groups.map((group) => group.id)),
      new Set(db.courses.map((course) => course.id)),
    );
    if (!referenceValidation.ok) {
      res.status(400).json({
        error: referenceValidation.error === 'VALID_GROUP_REQUIRED'
          ? 'Valid group required'
          : 'Valid course required',
      });
      return;
    }
    const { groupId: cleanGroupId, courseId: cleanCourseId } = referenceValidation;

    const effectiveStatus = status && status !== st.status ? status : st.status;
    if (ustaz_id !== undefined) {
      const nextUstazId = ustaz_id ? String(ustaz_id).trim() : null;
      if (nextUstazId) {
        if (effectiveStatus !== 'approved') {
          res.status(400).json({ error: 'USTAZ_REQUIRES_FINANCE_APPROVAL' });
          return;
        }
        const validUstaz = db.accounts.some(
          (account) => account.id === nextUstazId && account.is_active && account.roles.includes('ustaz')
        );
        if (!validUstaz) {
          res.status(400).json({ error: 'Valid active Ustaz account required' });
          return;
        }
      }
    }

    if (status && status !== st.status) {
      if ((status === 'approved' || status === 'cancelled') && !deps.permissions.approveStudentRegistration(role)) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
      if (status === 'left' && !deps.permissions.markStudentLeft(role)) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }

      const prevStatus = st.status;
      st.status = status;
      if (status === 'approved' && prevStatus === 'pending') {
        st.approved_at = new Date().toISOString();
        if (st.referrer_id) {
          const refAccount = db.accounts.find((account) => account.id === st.referrer_id);
          const refRole = refAccount?.roles?.[0];
          const amount =
            (refRole && db.payrollSettings?.referral_by_role?.[refRole]) ??
            db.payrollSettings?.referral_default ??
            150;
          if (amount > 0) {
            const adjustment: PayrollAdjustment = {
              id: deps.makeId('adj'),
              user_id: st.referrer_id,
              month: st.approved_at.slice(0, 7),
              type: 'bonus',
              source: 'referral',
              amount,
              reason: `Approved student referral: ${st.full_name}`,
              student_id: st.id,
              waived: false,
              created_by: user.id,
              created_at: new Date().toISOString(),
            };
            db.payrollAdjustments.unshift(adjustment);
            financeAdjustmentsToSync.push(adjustment);
            deps.pushNotification(db, {
              user_id: st.referrer_id,
              title_en: `Referral bonus (${amount} ETB) added for ${st.full_name}`,
              title_am: `ለ${st.full_name} የሪፈራል ጉርሻ (${amount} ብር) ተጨምሯል`,
              link: '/payroll',
            });
          }
        }
      }

      if (status === 'left') {
        st.leave_reason_id = cleanLeaveReasonId;
        st.leave_note = leave_note || null;
        st.left_at = new Date().toISOString();
        const reason = cleanLeaveReasonId ? db.leaveReasons.find((item) => item.id === cleanLeaveReasonId) : undefined;
        const group = db.groups.find((item) => item.id === st.group_id);
        if (reason?.counts_penalty && group?.supervisor_id && db.payrollSettings.supervisor_penalty > 0) {
          const penaltyAmount = db.payrollSettings.supervisor_penalty;
          const penaltyAdjustment: PayrollAdjustment = {
            id: deps.makeId('adj'),
            user_id: group.supervisor_id,
            month: st.left_at.slice(0, 7),
            type: 'deduction',
            source: 'penalty',
            amount: penaltyAmount,
            reason: `Student left (${reason.name_en}): ${st.full_name}`,
            student_id: st.id,
            waived: false,
            created_by: user.id,
            created_at: new Date().toISOString(),
          };
          db.payrollAdjustments.unshift(penaltyAdjustment);
          financeAdjustmentsToSync.push(penaltyAdjustment);
          deps.pushNotification(db, {
            user_id: group.supervisor_id,
            title_en: `Supervisor penalty (${penaltyAmount} ETB) recorded for ${st.full_name}`,
            title_am: `ለ${st.full_name} የሱፐርቫይዘር ቅጣት (${penaltyAmount} ብር) ተመዝግቧል`,
            link: '/payroll',
          });
        }
      }
    } else if (!canEditFields && !canEditScheduleOnly) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    if (canEditFields) {
      if (full_name !== undefined) st.full_name = full_name.trim().slice(0, 140);
      if (phone !== undefined) st.phone = phone.trim().slice(0, 40);
      if (group_id !== undefined) st.group_id = cleanGroupId;
      if (course_id !== undefined) st.course_id = cleanCourseId;
      if (referrer_id !== undefined && deps.permissions.registerStudents(role)) st.referrer_id = cleanReferrerId;
      if (source !== undefined) st.source = source.trim().slice(0, 120);
      if (start_date !== undefined) st.start_date = deps.sanitizeDateYYYYMMDD(start_date);
      if (paid_months !== undefined) st.paid_months = deps.sanitizePaidMonths(paid_months);
      if (enrollment_type !== undefined) st.enrollment_type = deps.sanitizeEnrollmentType(enrollment_type);
      if (fee_amount_etb !== undefined) st.fee_amount_etb = deps.sanitizeFeeAmountEtb(fee_amount_etb);
      if (remaining_lessons !== undefined) {
        st.remaining_lessons = (remaining_lessons ?? '').trim().slice(0, 500) || null;
      }
    }

    if (canEditFields || canEditScheduleOnly) {
      if (preferred_start_time !== undefined) st.preferred_start_time = deps.sanitizeTimeHHMM(preferred_start_time);
      if (preferred_end_time !== undefined) st.preferred_end_time = deps.sanitizeTimeHHMM(preferred_end_time);
      if (preferred_time_note !== undefined) st.preferred_time_note = (preferred_time_note ?? '').trim().slice(0, 200) || null;
      if (ustaz_id !== undefined) {
        const nextUstazId = ustaz_id ? String(ustaz_id).trim() : null;
        const changed = st.ustaz_id !== nextUstazId;
        if (changed && st.user_id) {
          db.studentMeetingAssignments = db.studentMeetingAssignments.filter(
            (assignment) => !(assignment.student_user_id === st.user_id && assignment.ustaz_id !== nextUstazId)
          );
        }
        st.ustaz_id = nextUstazId;
        if (changed && nextUstazId) {
          const ustazAccount = db.accounts.find((account) => account.id === nextUstazId);
          const ustazName = ustazAccount?.full_name || 'Ustaz';
          const group = st.group_id ? db.groups.find((item) => item.id === st.group_id) : undefined;
          const supervisorAccount = group?.supervisor_id
            ? db.accounts.find((account) => account.id === group.supervisor_id)
            : undefined;
          const supervisorName = supervisorAccount?.full_name || null;
          if (st.user_id) {
            deps.pushNotification(db, {
              user_id: st.user_id,
              title_en: `Assigned Ustaz: ${ustazName}${supervisorName ? ` · Supervisor: ${supervisorName}` : ''}`,
              title_am: `የተመደበልዎ ኡስታዝ፦ ${ustazName}${supervisorName ? ` · ተቆጣጣሪ፦ ${supervisorName}` : ''}`,
              link: '/meetings',
            });
          }
          if (group?.supervisor_id) {
            deps.pushNotification(db, {
              user_id: group.supervisor_id,
              title_en: `Student ${st.full_name} (${group.name}) assigned to Ustaz ${ustazName}`,
              title_am: `ተማሪ ${st.full_name} (${group.name}) ለኡስታዝ ${ustazName} ተመድቧል`,
              link: '/students',
            });
          }
          deps.pushNotification(db, {
            user_id: nextUstazId,
            title_en: `Student assigned to you: ${st.full_name}${supervisorName ? ` (Supervisor: ${supervisorName})` : ''}`,
            title_am: `አዲስ ተማሪ ተመድቦልዎታል፦ ${st.full_name}${supervisorName ? ` (ተቆጣጣሪ፦ ${supervisorName})` : ''}`,
            link: '/students',
          });
        }
      }
    }

    if (st.status === 'left' || st.status === 'cancelled') {
      st.ustaz_id = null;
      db.studentMeetingAssignments = db.studentMeetingAssignments.filter(
        (assignment) => assignment.student_id !== st.id && (!st.user_id || assignment.student_user_id !== st.user_id)
      );
      deps.revokeUserLinksAndSessions(db, { studentId: st.id, userId: st.user_id });
    }
    deps.saveDb();
    for (const adjustment of financeAdjustmentsToSync) {
      void deps.upsertSqlAdjustment(adjustment).catch((error) =>
        deps.onSqlMirrorError(error, 'student-status-adjustment')
      );
    }
    void deps.upsertSqlTuitionRecord(st, db.courses, user.id).catch((error) =>
      deps.onSqlMirrorError(error, 'student-patch')
    );
    res.json({ student: st });
  });

  return router;
}
