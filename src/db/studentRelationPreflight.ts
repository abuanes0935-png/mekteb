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
