import type { StudentStatus } from './types.ts';

const STUDENT_STATUSES = new Set<StudentStatus>(['pending', 'approved', 'left', 'cancelled']);

export function isStudentStatus(value: unknown): value is StudentStatus {
  return typeof value === 'string' && STUDENT_STATUSES.has(value as StudentStatus);
}
