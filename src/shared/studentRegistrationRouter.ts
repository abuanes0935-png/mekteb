import express, { type Request, type RequestHandler, type Response } from 'express';
import type { AccountRecord, Role, Student } from './types.ts';
import type { DatabaseState } from '../../server/store.ts';

interface AuthedStudentRequest extends Request {
  authUser?: AccountRecord;
  activeRole?: Role;
}

type PayloadValidation =
  | { ok: true }
  | { ok: false; error: string };

type ReferenceValidation =
  | { ok: true; groupId: string | null; courseId: string | null }
  | { ok: false; error: 'VALID_GROUP_REQUIRED' | 'VALID_COURSE_REQUIRED' };

interface StudentRegistrationRouterDeps {
  requireAuth: RequestHandler;
  loadDb: () => DatabaseState;
  canRegisterStudents: (role: Role) => boolean;
  canAddStudentLead: (role: Role) => boolean;
  validateStudentApiPayload: (input: unknown) => PayloadValidation;
  validateStudentReferenceIds: (
    input: { group_id?: unknown; course_id?: unknown },
    validGroupIds: ReadonlySet<string>,
    validCourseIds: ReadonlySet<string>,
  ) => ReferenceValidation;
  isEnrollmentType: (value: unknown) => boolean;
  sanitizeDateYYYYMMDD: (value: unknown) => string | null;
  sanitizeEnrollmentType: (value: unknown) => Student['enrollment_type'];
  sanitizePaidMonths: (value: unknown) => number | null;
  sanitizeTimeHHMM: (value: unknown) => string | null;
  sanitizeFeeAmountEtb: (value: unknown) => number | null;
  makeId: (prefix: string) => string;
  notifyPendingStudentRegistration: (db: DatabaseState, student: Student) => void;
  saveDb: () => void;
  upsertSqlTuitionRecord: (
    student: Student,
    courses: DatabaseState['courses'],
    userId: string,
  ) => Promise<unknown>;
  onSqlMirrorError: (error: unknown) => void;
}

export function createStudentRegistrationRouter(deps: StudentRegistrationRouterDeps) {
  const router = express.Router();

  router.post('/api/students', deps.requireAuth, (req: AuthedStudentRequest, res: Response) => {
    const role = req.activeRole!;
    const user = req.authUser!;
    if (!deps.canRegisterStudents(role) && !deps.canAddStudentLead(role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const payloadValidation = deps.validateStudentApiPayload(req.body);
    if (!payloadValidation.ok) {
      res.status(400).json({ error: payloadValidation.error });
      return;
    }
    const db = deps.loadDb();
    const {
      full_name,
      phone,
      group_id,
      course_id,
      referrer_id,
      source,
      start_date,
      paid_months,
      enrollment_type,
      fee_amount_etb,
      remaining_lessons,
      preferred_start_time,
      preferred_end_time,
      preferred_time_note,
    } = req.body as Partial<Student>;
    if (enrollment_type !== undefined && !deps.isEnrollmentType(enrollment_type)) {
      res.status(400).json({ error: 'Invalid enrollment type' });
      return;
    }
    if (!full_name?.trim()) {
      res.status(400).json({ error: 'Student name required' });
      return;
    }
    const cleanReferrerId = deps.canRegisterStudents(role) && referrer_id != null && referrer_id !== ''
      ? (typeof referrer_id === 'string' ? referrer_id.trim() : '')
      : null;
    if (deps.canRegisterStudents(role) && referrer_id != null && referrer_id !== '' &&
        (!cleanReferrerId || !db.accounts.some((account) => account.id === cleanReferrerId))) {
      res.status(400).json({ error: 'Valid referrer account required' });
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
    const cleanStartDate = deps.sanitizeDateYYYYMMDD(start_date) ?? new Date().toISOString().slice(0, 10);
    const cleanEnrollmentType = deps.sanitizeEnrollmentType(enrollment_type);
    const cleanPaidMonths = cleanEnrollmentType === 'trial' ? 0 : deps.sanitizePaidMonths(paid_months);
    const cleanPrefStart = deps.sanitizeTimeHHMM(preferred_start_time);
    const cleanPrefEnd = deps.sanitizeTimeHHMM(preferred_end_time);
    const courseObj = cleanCourseId ? db.courses.find((course) => course.id === cleanCourseId) : undefined;
    const explicitFee = deps.sanitizeFeeAmountEtb(fee_amount_etb);
    const computedFeeEtb =
      explicitFee !== null
        ? explicitFee
        : cleanEnrollmentType === 'trial'
        ? 0
        : courseObj && cleanPaidMonths !== null
        ? (courseObj.monthly_fee_etb ?? 1500) * cleanPaidMonths
        : null;

    const student: Student = {
      id: deps.makeId('st'),
      full_name: full_name.trim().slice(0, 140),
      phone: (phone ?? '').trim().slice(0, 40),
      group_id: cleanGroupId,
      ustaz_id: null,
      course_id: cleanCourseId,
      status: 'pending',
      referrer_id: deps.canRegisterStudents(role) ? cleanReferrerId : user.id,
      registered_by: user.id,
      source: (source ?? '').trim().slice(0, 120),
      start_date: cleanStartDate,
      paid_months: cleanPaidMonths,
      enrollment_type: cleanEnrollmentType,
      fee_amount_etb: computedFeeEtb,
      remaining_lessons: (remaining_lessons ?? '').trim().slice(0, 500) || null,
      preferred_start_time: cleanPrefStart,
      preferred_end_time: cleanPrefEnd,
      preferred_time_note: (preferred_time_note ?? '').trim().slice(0, 200) || null,
      created_at: new Date().toISOString(),
    };
    db.students.unshift(student);
    deps.notifyPendingStudentRegistration(db, student);
    deps.saveDb();
    void deps.upsertSqlTuitionRecord(student, db.courses, user.id).catch(deps.onSqlMirrorError);
    res.json({ student });
  });

  return router;
}
