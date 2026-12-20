export type EnrollmentType = 'trial' | 'regular';

export function isEnrollmentType(value: unknown): value is EnrollmentType {
  return value === 'trial' || value === 'regular';
}
