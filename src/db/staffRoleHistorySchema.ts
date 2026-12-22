import { sql } from 'drizzle-orm';
import { check, date, index, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

const roleHistoryTimestamp = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const staffRoleAssignments = pgTable('staff_role_assignments', {
  id: text('id').primaryKey(),
  employeeId: text('employee_id').notNull(),
  role: text('role').notNull(),
  effectiveFrom: date('effective_from').notNull(),
  effectiveTo: date('effective_to'),
  evidenceReference: text('evidence_reference').notNull(),
  assignedBy: text('assigned_by').notNull(),
  createdAt: roleHistoryTimestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('staff_role_assignments_employee_role_window_idx').on(
    table.employeeId, table.role, table.effectiveFrom, table.effectiveTo,
  ),
  check('staff_role_assignment_role_check', sql`${table.role} IN ('operator','supervisor','media_officer','qa','ustaz')`),
  check('staff_role_assignment_window_check', sql`${table.effectiveTo} IS NULL OR ${table.effectiveTo} > ${table.effectiveFrom}`),
]);

export const staffRoleAssignmentAuditEvents = pgTable('staff_role_assignment_audit_events', {
  id: text('id').primaryKey(),
  assignmentId: text('assignment_id').notNull(),
  employeeId: text('employee_id').notNull(),
  actorId: text('actor_id').notNull(),
  action: text('action').notNull(),
  previousEffectiveTo: date('previous_effective_to'),
  newEffectiveTo: date('new_effective_to'),
  reason: text('reason').notNull(),
  createdAt: roleHistoryTimestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('staff_role_assignment_audit_employee_idx').on(table.employeeId, table.createdAt),
  check('staff_role_assignment_audit_action_check', sql`${table.action} IN ('assigned','closed')`),
]);
