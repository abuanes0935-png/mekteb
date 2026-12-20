export interface SupportCallStudentIdentity {
  id: string;
  phone: string;
}

export interface SupportCallStudentLink {
  studentId: string | null;
  referenceCode: string | null;
}

/**
 * Link a public support request to a student only when both the reference
 * code and phone number match. Never retain an unverified caller-supplied code.
 */
export function resolveSupportCallStudentLink(
  students: readonly SupportCallStudentIdentity[],
  referenceCode: string,
  phone: string,
  phonesMatch: (storedPhone: string, providedPhone: string) => boolean
): SupportCallStudentLink {
  const normalizedReference = referenceCode.trim().toUpperCase();
  if (!normalizedReference || phone.replace(/\D+/g, '').length < 6) {
    return { studentId: null, referenceCode: null };
  }

  const student = students.find(
    (candidate) =>
      candidate.id.toUpperCase() === normalizedReference &&
      phonesMatch(candidate.phone, phone)
  );

  return student
    ? { studentId: student.id, referenceCode: student.id.toUpperCase() }
    : { studentId: null, referenceCode: null };
}

/** Only the caller and the staff member who accepted a call may end it. */
export function canEndSupportCall(actorIsCaller: boolean, actorIsAssignedStaff: boolean): boolean {
  return actorIsCaller || actorIsAssignedStaff;
}
