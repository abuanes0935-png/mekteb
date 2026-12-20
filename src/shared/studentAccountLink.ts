export interface StudentAccountLinkCandidate {
  id: string;
  student_id?: string | null;
}

export type StudentAccountLinkResolution =
  | { ok: true; accountId: string | null }
  | { ok: false; reason: 'missing_student_account' | 'conflicting_student_account_links' };

/**
 * Resolves the two legacy student/account link directions without guessing.
 * A dangling or contradictory link is an exception, never an invitation to
 * silently overwrite one side.
 */
export function resolveStudentAccountLink(
  studentId: string,
  studentUserId: string | null | undefined,
  accounts: readonly StudentAccountLinkCandidate[],
): StudentAccountLinkResolution {
  const linkedByStudent = studentUserId
    ? accounts.find((account) => account.id === studentUserId)
    : undefined;
  if (studentUserId && !linkedByStudent) {
    return { ok: false, reason: 'missing_student_account' };
  }

  const linkedByAccount = accounts.filter((account) => account.student_id === studentId);
  if (linkedByAccount.length > 1) {
    return { ok: false, reason: 'conflicting_student_account_links' };
  }
  if (linkedByStudent?.student_id && linkedByStudent.student_id !== studentId) {
    return { ok: false, reason: 'conflicting_student_account_links' };
  }
  if (linkedByStudent && linkedByAccount[0] && linkedByStudent.id !== linkedByAccount[0].id) {
    return { ok: false, reason: 'conflicting_student_account_links' };
  }

  return { ok: true, accountId: linkedByStudent?.id ?? linkedByAccount[0]?.id ?? null };
}
