import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

const commissionTimestamp = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const commissionRules = pgTable('commission_rules', {
  id: text('id').primaryKey(),
  sourceType: text('source_type').notNull(),
  enabled: boolean('enabled').default(false).notNull(),
  calculationMethod: text('calculation_method').notNull(),
  fixedAmountEtb: numeric('fixed_amount_etb', { precision: 18, scale: 2 }),
  percentageRate: numeric('percentage_rate', { precision: 9, scale: 4 }),
  eligibleRoles: jsonb('eligible_roles').$type<string[]>().default([]).notNull(),
  effectiveFrom: commissionTimestamp('effective_from').notNull(),
  effectiveTo: commissionTimestamp('effective_to'),
  createdBy: text('created_by').notNull(),
  updatedBy: text('updated_by').notNull(),
  createdAt: commissionTimestamp('created_at').defaultNow().notNull(),
  updatedAt: commissionTimestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  check('commission_rules_source_check', sql`${table.sourceType} IN ('registration','performance')`),
  check('commission_rules_method_check', sql`${table.calculationMethod} IN ('fixed_etb','percentage')`),
  check('commission_rules_fixed_amount_check', sql`(${table.calculationMethod} = 'fixed_etb' AND ${table.fixedAmountEtb} IS NOT NULL AND ${table.fixedAmountEtb} >= 0 AND ${table.percentageRate} IS NULL) OR (${table.calculationMethod} = 'percentage' AND ${table.percentageRate} IS NOT NULL AND ${table.percentageRate} >= 0 AND ${table.percentageRate} <= 100 AND ${table.fixedAmountEtb} IS NULL)`),
  check('commission_rules_effective_window_check', sql`${table.effectiveTo} IS NULL OR ${table.effectiveTo} > ${table.effectiveFrom}`),
  index('commission_rules_source_effective_idx').on(table.sourceType, table.enabled, table.effectiveFrom),
]);

export const commissionSourceEvents = pgTable('commission_source_events', {
  id: text('id').primaryKey(),
  sourceType: text('source_type').notNull(),
  sourceEventId: text('source_event_id').notNull(),
  studentId: text('student_id'),
  verifiedAmountEtb: numeric('verified_amount_etb', { precision: 18, scale: 2 }).notNull(),
  currency: text('currency').default('ETB').notNull(),
  status: text('status').notNull(),
  verifiedAt: commissionTimestamp('verified_at'),
  verifiedBy: text('verified_by'),
  metadata: jsonb('metadata').default({}).notNull(),
  createdAt: commissionTimestamp('created_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('commission_source_events_source_identity_unique').on(table.sourceType, table.sourceEventId),
  check('commission_source_events_source_check', sql`${table.sourceType} IN ('registration','performance')`),
  check('commission_source_events_amount_check', sql`${table.verifiedAmountEtb} >= 0`),
  check('commission_source_events_currency_check', sql`${table.currency} = 'ETB'`),
  check('commission_source_events_status_check', sql`${table.status} IN ('pending','verified','cancelled','reversed')`),
  check('commission_source_events_verification_check', sql`(${table.status} = 'verified' AND ${table.verifiedAt} IS NOT NULL AND ${table.verifiedBy} IS NOT NULL) OR ${table.status} <> 'verified'`),
]);

export const commissionEarnings = pgTable('commission_earnings', {
  id: text('id').primaryKey(),
  sourceEventId: text('source_event_id').notNull().references(() => commissionSourceEvents.id, { onDelete: 'restrict' }),
  ruleId: text('rule_id').notNull().references(() => commissionRules.id, { onDelete: 'restrict' }),
  employeeId: text('employee_id').notNull(),
  employeeRole: text('employee_role').notNull(),
  contributionEvidence: text('contribution_evidence').notNull(),
  eligibleBaseEtb: numeric('eligible_base_etb', { precision: 18, scale: 2 }).notNull(),
  calculatedAmountEtb: numeric('calculated_amount_etb', { precision: 18, scale: 2 }).notNull(),
  currency: text('currency').default('ETB').notNull(),
  status: text('status').default('pending_review').notNull(),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  ruleSnapshot: jsonb('rule_snapshot').notNull(),
  eventSnapshot: jsonb('event_snapshot').notNull(),
  payrollRunId: text('payroll_run_id'),
  createdBy: text('created_by').notNull(),
  reviewedBy: text('reviewed_by'),
  reviewedAt: commissionTimestamp('reviewed_at'),
  reviewReason: text('review_reason'),
  createdAt: commissionTimestamp('created_at').defaultNow().notNull(),
  updatedAt: commissionTimestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('commission_earnings_event_employee_rule_unique').on(table.sourceEventId, table.employeeId, table.ruleId),
  index('commission_earnings_employee_status_idx').on(table.employeeId, table.status, table.createdAt),
  index('commission_earnings_payroll_run_idx').on(table.payrollRunId),
  check('commission_earnings_base_check', sql`${table.eligibleBaseEtb} >= 0`),
  check('commission_earnings_amount_check', sql`${table.calculatedAmountEtb} >= 0`),
  check('commission_earnings_currency_check', sql`${table.currency} = 'ETB'`),
  check('commission_earnings_status_check', sql`${table.status} IN ('pending_review','approved','rejected','adjustment_required','settled')`),
  check('commission_earnings_review_state_check', sql`${table.status} = 'pending_review' OR (${table.reviewedBy} IS NOT NULL AND ${table.reviewedAt} IS NOT NULL)`),
]);

export const commissionAllocations = pgTable('commission_allocations', {
  id: text('id').primaryKey(),
  earningId: text('earning_id').notNull().references(() => commissionEarnings.id, { onDelete: 'restrict' }),
  employeeId: text('employee_id').notNull(),
  employeeRole: text('employee_role').notNull(),
  shareBasisPoints: integer('share_basis_points').notNull(),
  allocatedAmountEtb: numeric('allocated_amount_etb', { precision: 18, scale: 2 }).notNull(),
  evidence: text('evidence').notNull(),
  createdAt: commissionTimestamp('created_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('commission_allocations_earning_employee_unique').on(table.earningId, table.employeeId),
  index('commission_allocations_employee_idx').on(table.employeeId, table.createdAt),
  check('commission_allocations_share_check', sql`${table.shareBasisPoints} > 0 AND ${table.shareBasisPoints} <= 10000`),
  check('commission_allocations_amount_check', sql`${table.allocatedAmountEtb} >= 0`),
]);

export const commissionAdjustments = pgTable('commission_adjustments', {
  id: text('id').primaryKey(),
  earningId: text('earning_id').notNull().references(() => commissionEarnings.id, { onDelete: 'restrict' }),
  adjustmentType: text('adjustment_type').notNull(),
  amountEtb: numeric('amount_etb', { precision: 18, scale: 2 }).notNull(),
  reason: text('reason').notNull(),
  evidenceReference: text('evidence_reference'),
  requestedBy: text('requested_by').notNull(),
  approvedBy: text('approved_by'),
  approvedAt: commissionTimestamp('approved_at'),
  createdAt: commissionTimestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('commission_adjustments_earning_idx').on(table.earningId, table.createdAt),
  check('commission_adjustments_type_check', sql`${table.adjustmentType} IN ('refund','correction','accounting')`),
  check('commission_adjustments_amount_check', sql`${table.amountEtb} > 0`),
  check('commission_adjustments_approval_check', sql`(${table.approvedBy} IS NULL AND ${table.approvedAt} IS NULL) OR (${table.approvedBy} IS NOT NULL AND ${table.approvedAt} IS NOT NULL)`),
]);

export const commissionAuditEvents = pgTable('commission_audit_events', {
  id: text('id').primaryKey(),
  actorId: text('actor_id').notNull(),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  metadata: jsonb('metadata').default({}).notNull(),
  createdAt: commissionTimestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('commission_audit_entity_idx').on(table.entityType, table.entityId, table.createdAt),
  index('commission_audit_actor_idx').on(table.actorId, table.createdAt),
  check('commission_audit_entity_type_check', sql`${table.entityType} IN ('rule','source_event','earning','allocation','adjustment')`),
]);
