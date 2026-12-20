import type { FinanceTransaction } from './types.ts';

export type FinanceLedgerParityFlag =
  | 'matched'
  | 'json_only'
  | 'sql_only'
  | 'duplicate_id'
  | 'type_mismatch'
  | 'category_mismatch'
  | 'amount_mismatch'
  | 'description_mismatch'
  | 'payment_method_mismatch'
  | 'reference_mismatch'
  | 'occurred_at_mismatch'
  | 'created_by_mismatch'
  | 'created_at_mismatch';

export interface FinanceLedgerParityRow {
  transaction_id: string;
  json_count: number;
  sql_count: number;
  json_amount_etb: number | null;
  sql_amount_etb: number | null;
  flags: FinanceLedgerParityFlag[];
}

export interface FinanceLedgerParityReport {
  generated_at: string;
  json_rows: number;
  sql_rows: number;
  matched: number;
  discrepancies: number;
  rows: FinanceLedgerParityRow[];
}

function cents(value: number): number | null {
  if (!Number.isFinite(value)) return null;
  const scaled = value * 100;
  const rounded = Math.round(scaled);
  return Number.isSafeInteger(rounded) && Math.abs(scaled - rounded) <= 1e-7
    ? rounded
    : null;
}

function sameInstant(left: string, right: string): boolean {
  const a = Date.parse(left);
  const b = Date.parse(right);
  return Number.isFinite(a) && Number.isFinite(b) && a === b;
}

/**
 * Compares JSON and SQL ledger projections by immutable transaction ID.
 * It is read-only and intentionally does not infer matches from descriptions,
 * amounts, dates, or source references.
 */
export function buildFinanceLedgerParityReport(input: {
  jsonTransactions: FinanceTransaction[];
  sqlTransactions: FinanceTransaction[];
  generatedAt?: string;
}): FinanceLedgerParityReport {
  const jsonById = new Map<string, FinanceTransaction[]>();
  const sqlById = new Map<string, FinanceTransaction[]>();

  const group = (rows: FinanceTransaction[], target: Map<string, FinanceTransaction[]>) => {
    for (const row of rows) {
      const values = target.get(row.id) ?? [];
      values.push(row);
      target.set(row.id, values);
    }
  };
  group(input.jsonTransactions, jsonById);
  group(input.sqlTransactions, sqlById);

  const ids = [...new Set([...jsonById.keys(), ...sqlById.keys()])].sort();
  const rows: FinanceLedgerParityRow[] = ids.map((id) => {
    const jsonRows = jsonById.get(id) ?? [];
    const sqlRows = sqlById.get(id) ?? [];
    const json = jsonRows[0];
    const sql = sqlRows[0];
    const flags: FinanceLedgerParityFlag[] = [];

    if (jsonRows.length > 1 || sqlRows.length > 1) flags.push('duplicate_id');
    if (jsonRows.length === 0) flags.push('sql_only');
    else if (sqlRows.length === 0) flags.push('json_only');
    else {
      if (json.type !== sql.type) flags.push('type_mismatch');
      if (json.category !== sql.category) flags.push('category_mismatch');
      const jsonCents = cents(json.amount_etb);
      const sqlCents = cents(sql.amount_etb);
      if (jsonCents === null || sqlCents === null || jsonCents !== sqlCents) flags.push('amount_mismatch');
      if (json.description !== sql.description) flags.push('description_mismatch');
      if (json.payment_method !== sql.payment_method) flags.push('payment_method_mismatch');
      if ((json.reference ?? null) !== (sql.reference ?? null)) flags.push('reference_mismatch');
      if (!sameInstant(json.occurred_at, sql.occurred_at)) flags.push('occurred_at_mismatch');
      if (json.created_by !== sql.created_by) flags.push('created_by_mismatch');
      if (!sameInstant(json.created_at, sql.created_at)) flags.push('created_at_mismatch');
    }

    if (flags.length === 0) flags.push('matched');
    return {
      transaction_id: id,
      json_count: jsonRows.length,
      sql_count: sqlRows.length,
      json_amount_etb: json ? json.amount_etb : null,
      sql_amount_etb: sql ? sql.amount_etb : null,
      flags,
    };
  });

  const matched = rows.filter((row) => row.flags.length === 1 && row.flags[0] === 'matched').length;
  return {
    generated_at: input.generatedAt ?? new Date().toISOString(),
    json_rows: input.jsonTransactions.length,
    sql_rows: input.sqlTransactions.length,
    matched,
    discrepancies: rows.length - matched,
    rows,
  };
}
