import { sql } from 'drizzle-orm';
import { check, date, index, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

const employmentTimestamp = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const staffEmploymentRecords = pgTable('staff_employment_records', {
  employeeId: text('employee_id').primaryKey(),
  employmentStartDate: date('employment_start_date').notNull(),
  employmentEndDate: date('employment_end_date'),
  employmentStatus: text('employment_status').notNull(),
  updatedBy: text('updated_by').notNull(),
  createdAt: employmentTimestamp('created_at').defaultNow().notNull(),
  updatedAt: employmentTimestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  check('staff_employment_status_check', sql`${table.employmentStatus} IN ('active','leave','suspended','resigned','terminated')`),
  check('staff_employment_dates_check', sql`${table.employmentEndDate} IS NULL OR ${table.employmentEndDate} >= ${table.employmentStartDate}`),
  check('staff_employment_exit_date_check', sql`(${table.employmentStatus} IN ('resigned','terminated') AND ${table.employmentEndDate} IS NOT NULL) OR (${table.employmentStatus} NOT IN ('resigned','terminated') AND ${table.employmentEndDate} IS NULL)`),
]);

export const staffEmploymentAuditEvents = pgTable('staff_employment_audit_events', {
  id: text('id').primaryKey(),
  employeeId: text('employee_id').notNull(),
  actorId: text('actor_id').notNull(),
  action: text('action').notNull(),
  previousStartDate: date('previous_start_date'),
  newStartDate: date('new_start_date').notNull(),
  previousEndDate: date('previous_end_date'),
  newEndDate: date('new_end_date'),
  previousStatus: text('previous_status'),
  newStatus: text('new_status').notNull(),
  reason: text('reason').notNull(),
  createdAt: employmentTimestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('staff_employment_audit_employee_idx').on(table.employeeId, table.createdAt),
  check('staff_employment_audit_action_check', sql`${table.action} IN ('created','updated')`),
  check('staff_employment_audit_new_status_check', sql`${table.newStatus} IN ('active','leave','suspended','resigned','terminated')`),
]);
