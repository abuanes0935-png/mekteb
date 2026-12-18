import { relations, sql } from 'drizzle-orm';
import { bigint, boolean, char, check, foreignKey, index, integer, jsonb, numeric, pgTable, serial, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').default('').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const savedClassrooms = pgTable('saved_classrooms', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  courseId: text('course_id').notNull(),
  name: text('name').notNull(),
  section: text('section').default('').notNull(),
  room: text('room').default('').notNull(),
  enrollmentCode: text('enrollment_code').default('').notNull(),
  alternateLink: text('alternate_link').default('').notNull(),
  courseState: text('course_state').default('ACTIVE').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const savedMeetSpaces = pgTable('saved_meet_spaces', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  spaceName: text('space_name').notNull(),
  meetingCode: text('meeting_code').default('').notNull(),
  meetingUri: text('meeting_uri').notNull(),
  title: text('title').notNull(),
  accessType: text('access_type').default('TRUSTED').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const savedContacts = pgTable('saved_contacts', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  resourceName: text('resource_name').notNull(),
  displayName: text('display_name').notNull(),
  email: text('email').default('').notNull(),
  phone: text('phone').default('').notNull(),
  organization: text('organization').default('').notNull(),
  notes: text('notes').default('').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const financeTransactions = pgTable('finance_transactions', {
  id: serial('id').primaryKey(),
  externalId: text('external_id').notNull().unique(),
  type: text('type').notNull(),
  category: text('category').notNull(),
  amountEtb: numeric('amount_etb', { precision: 14, scale: 2 }).notNull(),
  description: text('description').notNull(),
  paymentMethod: text('payment_method').notNull(),
  reference: text('reference'),
  occurredAt: text('occurred_at').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: text('created_at').notNull(),
});

export const financeSalaries = pgTable('finance_salaries', {
  id: serial('id').primaryKey(),
  externalId: text('external_id').notNull().unique(),
  userId: text('user_id').notNull(),
  monthlySalary: numeric('monthly_salary', { precision: 14, scale: 2, mode: 'number' }).notNull(),
  effectiveFrom: text('effective_from').notNull(),
  setBy: text('set_by').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const financeAdjustments = pgTable('finance_adjustments', {
  id: serial('id').primaryKey(),
  externalId: text('external_id').notNull().unique(),
  userId: text('user_id').notNull(),
  month: text('month').notNull(),
  type: text('type').notNull(),
  source: text('source').notNull(),
  amount: numeric('amount', { precision: 14, scale: 2, mode: 'number' }).notNull(),
  reason: text('reason').notNull(),
  studentId: text('student_id'),
  waived: boolean('waived').default(false).notNull(),
  waiveReason: text('waive_reason'),
  waivedBy: text('waived_by'),
  waivedAt: text('waived_at'),
  createdBy: text('created_by').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const financePayrollRuns = pgTable('finance_payroll_runs', {
  id: serial('id').primaryKey(),
  externalId: text('external_id').notNull().unique(),
  month: text('month').notNull().unique(),
  status: text('status').notNull(),
  preparedBy: text('prepared_by').notNull(),
  preparedAt: text('prepared_at').notNull(),
  approvedBy: text('approved_by'),
  approvedAt: text('approved_at'),
  paidBy: text('paid_by'),
  paidAt: text('paid_at'),
  linesJson: text('lines_json').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const financeSettings = pgTable('finance_settings', {
  id: serial('id').primaryKey(),
  settingsKey: text('settings_key').notNull().unique(),
  referralDefault: numeric('referral_default', { precision: 14, scale: 2, mode: 'number' }).notNull(),
  supervisorPenalty: numeric('supervisor_penalty', { precision: 14, scale: 2, mode: 'number' }).notNull(),
  referralByRoleJson: text('referral_by_role_json').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const financeTuitionRecords = pgTable('finance_tuition_records', {
  id: serial('id').primaryKey(),
  studentId: text('student_id').notNull().unique(),
  studentName: text('student_name').notNull(),
  phone: text('phone').default('').notNull(),
  courseId: text('course_id'),
  enrollmentType: text('enrollment_type').default('regular').notNull(),
  paidMonths: integer('paid_months').default(0).notNull(),
  feeAmountEtb: numeric('fee_amount_etb', { precision: 14, scale: 2, mode: 'number' }).default(0).notNull(),
  status: text('status').default('pending').notNull(),
  startDate: text('start_date'),
  updatedBy: text('updated_by').default('').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const financeExamPayments = pgTable('finance_exam_payments', {
  id: serial('id').primaryKey(),
  externalId: text('external_id').notNull().unique(),
  userId: text('user_id').notNull(),
  fullName: text('full_name').notNull(),
  phone: text('phone').default('').notNull(),
  transactionRef: text('transaction_ref').notNull(),
  amount: numeric('amount', { precision: 14, scale: 2, mode: 'number' }).notNull(),
  status: text('status').default('pending').notNull(),
  reviewerNote: text('reviewer_note'),
  reviewedBy: text('reviewed_by'),
  reviewedAt: text('reviewed_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  classrooms: many(savedClassrooms),
  meetSpaces: many(savedMeetSpaces),
  contacts: many(savedContacts),
}));

export const savedClassroomsRelations = relations(savedClassrooms, ({ one }) => ({
  owner: one(users, {
    fields: [savedClassrooms.userId],
    references: [users.id],
  }),
}));

export const savedMeetSpacesRelations = relations(savedMeetSpaces, ({ one }) => ({
  owner: one(users, {
    fields: [savedMeetSpaces.userId],
    references: [users.id],
  }),
}));

export const savedContactsRelations = relations(savedContacts, ({ one }) => ({
  owner: one(users, {
    fields: [savedContacts.userId],
    references: [users.id],
  }),
}));



const tuitionTimestamp = (name: string) => timestamp(name, { withTimezone: true });

export const tuitionCharges = pgTable('tuition_charges', {
  id: text('id').primaryKey(),
  studentId: text('student_id').notNull(),
  billingPeriod: char('billing_period', { length: 7 }).notNull(),
  currency: char('currency', { length: 3 }).default('ETB').notNull(),
  amountDue: numeric('amount_due', { precision: 18, scale: 2 }).notNull(),
  status: text('status').default('open').notNull(),
  createdAt: tuitionTimestamp('created_at').defaultNow().notNull(),
  createdBy: text('created_by').notNull(),
}, (table) => [
  uniqueIndex('tuition_charges_student_period_unique').on(table.studentId, table.billingPeriod),
  uniqueIndex('tuition_charges_id_student_unique').on(table.id, table.studentId),
  index('tuition_charges_student_period_idx').on(table.studentId, table.billingPeriod),
  check('tuition_charges_billing_period_check', sql`${table.billingPeriod} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  check('tuition_charges_currency_check', sql`${table.currency} = 'ETB'`),
  check('tuition_charges_amount_due_check', sql`${table.amountDue} >= 0`),
  check('tuition_charges_status_check', sql`${table.status} IN ('open','partially_paid','paid','waived','cancelled')`),
]);

export const tuitionPayments = pgTable('tuition_payments', {
  id: text('id').primaryKey(),
  studentId: text('student_id').notNull(),
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  currency: char('currency', { length: 3 }).default('ETB').notNull(),
  paymentMethod: text('payment_method').notNull(),
  provider: text('provider'),
  providerReference: text('provider_reference'),
  receiptNumber: text('receipt_number').notNull().unique(),
  paidAt: tuitionTimestamp('paid_at').notNull(),
  status: text('status').default('posted').notNull(),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  receivedBy: text('received_by').notNull(),
  createdAt: tuitionTimestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('tuition_payments_student_paid_idx').on(table.studentId, table.paidAt),
  uniqueIndex('tuition_payments_id_student_unique').on(table.id, table.studentId),
  check('tuition_payments_amount_check', sql`${table.amount} > 0`),
  check('tuition_payments_currency_check', sql`${table.currency} = 'ETB'`),
  check('tuition_payments_method_check', sql`${table.paymentMethod} IN ('cash','telebirr','bank','other')`),
  check('tuition_payments_status_check', sql`${table.status} IN ('pending','posted','reversed')`),
]);

export const tuitionPaymentAllocations = pgTable('tuition_payment_allocations', {
  id: text('id').primaryKey(),
  paymentId: text('payment_id').notNull(),
  chargeId: text('charge_id').notNull(),
  studentId: text('student_id').notNull(),
  allocatedAmount: numeric('allocated_amount', { precision: 18, scale: 2 }).notNull(),
  createdAt: tuitionTimestamp('created_at').defaultNow().notNull(),
  createdBy: text('created_by').notNull(),
}, (table) => [
  uniqueIndex('tuition_payment_allocations_payment_charge_unique').on(table.paymentId, table.chargeId),
  foreignKey({ name: 'tuition_allocations_payment_student_fkey', columns: [table.paymentId, table.studentId], foreignColumns: [tuitionPayments.id, tuitionPayments.studentId] }),
  foreignKey({ name: 'tuition_allocations_charge_student_fkey', columns: [table.chargeId, table.studentId], foreignColumns: [tuitionCharges.id, tuitionCharges.studentId] }),
  check('tuition_payment_allocations_amount_check', sql`${table.allocatedAmount} > 0`),
]);

export const tuitionPaymentProofs = pgTable('tuition_payment_proofs', {
  id: text('id').primaryKey(),
  studentId: text('student_id').notNull(),
  billingPeriod: char('billing_period', { length: 7 }).notNull(),
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  currency: char('currency', { length: 3 }).default('ETB').notNull(),
  paymentMethod: text('payment_method').notNull(),
  provider: text('provider'),
  providerReference: text('provider_reference'),
  paidAt: tuitionTimestamp('paid_at').notNull(),
  privateFileKey: text('private_file_key').notNull(),
  status: text('status').default('pending').notNull(),
  reviewNote: text('review_note'),
  reviewedBy: text('reviewed_by'),
  reviewedAt: tuitionTimestamp('reviewed_at'),
  paymentId: text('payment_id').unique(),
  createdAt: tuitionTimestamp('created_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('tuition_payment_proofs_id_student_unique').on(table.id, table.studentId),
  uniqueIndex('tuition_payment_proofs_one_pending_per_student_period')
    .on(table.studentId, table.billingPeriod)
    .where(sql`${table.status} = 'pending'`),
  foreignKey({ name: 'tuition_proofs_payment_student_fkey', columns: [table.paymentId, table.studentId], foreignColumns: [tuitionPayments.id, tuitionPayments.studentId] }),
  check('tuition_payment_proofs_billing_period_check', sql`${table.billingPeriod} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  check('tuition_payment_proofs_amount_check', sql`${table.amount} > 0`),
  check('tuition_payment_proofs_currency_check', sql`${table.currency} = 'ETB'`),
  check('tuition_payment_proofs_method_check', sql`${table.paymentMethod} IN ('telebirr','bank')`),
  check('tuition_payment_proofs_status_check', sql`${table.status} IN ('pending','approved','rejected')`),
  check('tuition_payment_proofs_review_state_check', sql`(
    (${table.status} = 'pending' AND ${table.reviewedBy} IS NULL AND ${table.reviewedAt} IS NULL AND ${table.paymentId} IS NULL)
    OR
    (${table.status} = 'approved' AND ${table.reviewedBy} IS NOT NULL AND ${table.reviewedAt} IS NOT NULL AND ${table.paymentId} IS NOT NULL)
    OR
    (${table.status} = 'rejected' AND ${table.reviewedBy} IS NOT NULL AND ${table.reviewedAt} IS NOT NULL AND ${table.paymentId} IS NULL)
  )`),
]);

export const tuitionAdjustments = pgTable('tuition_adjustments', {
  id: text('id').primaryKey(),
  studentId: text('student_id').notNull(),
  chargeId: text('charge_id').notNull(),
  adjustmentType: text('adjustment_type').notNull(),
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  currency: char('currency', { length: 3 }).default('ETB').notNull(),
  reason: text('reason').notNull(),
  approvedBy: text('approved_by').notNull(),
  approvedAt: tuitionTimestamp('approved_at').notNull(),
  createdAt: tuitionTimestamp('created_at').defaultNow().notNull(),
}, (table) => [
  foreignKey({ name: 'tuition_adjustments_charge_student_fkey', columns: [table.chargeId, table.studentId], foreignColumns: [tuitionCharges.id, tuitionCharges.studentId] }),
  check('tuition_adjustments_type_check', sql`${table.adjustmentType} IN ('discount','scholarship','waiver','correction')`),
  check('tuition_adjustments_amount_check', sql`${table.amount} > 0`),
  check('tuition_adjustments_currency_check', sql`${table.currency} = 'ETB'`),
]);

export const financeReceiptSequences = pgTable('finance_receipt_sequences', {
  scopeKey: text('scope_key').primaryKey(),
  lastNumber: bigint('last_number', { mode: 'bigint' }).default(0n).notNull(),
  updatedAt: tuitionTimestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  check('finance_receipt_sequences_last_number_check', sql`${table.lastNumber} >= 0`),
]);

export const financeIdempotencyKeys = pgTable('finance_idempotency_keys', {
  operationKey: text('operation_key').primaryKey(),
  requestHash: char('request_hash', { length: 64 }).notNull(),
  responseJson: jsonb('response_json'),
  createdAt: tuitionTimestamp('created_at').defaultNow().notNull(),
  completedAt: tuitionTimestamp('completed_at'),
}, (table) => [
  index('finance_idempotency_created_at_idx').on(table.createdAt),
]);

export const tuitionPaymentAuditEvents = pgTable('tuition_payment_audit_events', {
  id: text('id').primaryKey(),
  actorId: text('actor_id').notNull(),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  relatedPaymentId: text('related_payment_id').references(() => tuitionPayments.id),
  relatedProofId: text('related_proof_id').references(() => tuitionPaymentProofs.id),
  metadata: jsonb('metadata').default({}).notNull(),
  createdAt: tuitionTimestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('tuition_payment_audit_entity_idx').on(table.entityType, table.entityId, table.createdAt),
  index('tuition_payment_audit_actor_idx').on(table.actorId, table.createdAt),
  check('tuition_payment_audit_action_check', sql`${table.action} IN (
    'payment_posted','proof_submitted','proof_approved','proof_rejected',
    'payment_reversed','charge_adjusted'
  )`),
  check('tuition_payment_audit_entity_type_check', sql`${table.entityType} IN ('payment','proof','charge')`),
]);
`),
  check('tuition_payment_proofs_amount_check', sql`${table.amount} > 0`),
  check('tuition_payment_proofs_currency_check', sql`${table.currency} = 'ETB'`),
  check('tuition_payment_proofs_method_check', sql`${table.paymentMethod} IN ('telebirr','bank')`),
  check('tuition_payment_proofs_status_check', sql`${table.status} IN ('pending','approved','rejected')`),
  check('tuition_payment_proofs_review_state_check', sql`(
    (${table.status} = 'pending' AND ${table.reviewedBy} IS NULL AND ${table.reviewedAt} IS NULL AND ${table.paymentId} IS NULL)
    OR
    (${table.status} = 'approved' AND ${table.reviewedBy} IS NOT NULL AND ${table.reviewedAt} IS NOT NULL AND ${table.paymentId} IS NOT NULL)
    OR
    (${table.status} = 'rejected' AND ${table.reviewedBy} IS NOT NULL AND ${table.reviewedAt} IS NOT NULL AND ${table.paymentId} IS NULL)
  )`),
]);

export const tuitionAdjustments = pgTable('tuition_adjustments', {
  id: text('id').primaryKey(),
  studentId: text('student_id').notNull(),
  chargeId: text('charge_id').notNull(),
  adjustmentType: text('adjustment_type').notNull(),
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  currency: char('currency', { length: 3 }).default('ETB').notNull(),
  reason: text('reason').notNull(),
  approvedBy: text('approved_by').notNull(),
  approvedAt: tuitionTimestamp('approved_at').notNull(),
  createdAt: tuitionTimestamp('created_at').defaultNow().notNull(),
}, (table) => [
  foreignKey({ name: 'tuition_adjustments_charge_student_fkey', columns: [table.chargeId, table.studentId], foreignColumns: [tuitionCharges.id, tuitionCharges.studentId] }),
  check('tuition_adjustments_type_check', sql`${table.adjustmentType} IN ('discount','scholarship','waiver','correction')`),
  check('tuition_adjustments_amount_check', sql`${table.amount} > 0`),
  check('tuition_adjustments_currency_check', sql`${table.currency} = 'ETB'`),
]);

export const financeReceiptSequences = pgTable('finance_receipt_sequences', {
  scopeKey: text('scope_key').primaryKey(),
  lastNumber: bigint('last_number', { mode: 'bigint' }).default(0n).notNull(),
  updatedAt: tuitionTimestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  check('finance_receipt_sequences_last_number_check', sql`${table.lastNumber} >= 0`),
]);

export const financeIdempotencyKeys = pgTable('finance_idempotency_keys', {
  operationKey: text('operation_key').primaryKey(),
  requestHash: char('request_hash', { length: 64 }).notNull(),
  responseJson: jsonb('response_json'),
  createdAt: tuitionTimestamp('created_at').defaultNow().notNull(),
  completedAt: tuitionTimestamp('completed_at'),
}, (table) => [
  index('finance_idempotency_created_at_idx').on(table.createdAt),
]);

export const tuitionPaymentAuditEvents = pgTable('tuition_payment_audit_events', {
  id: text('id').primaryKey(),
  actorId: text('actor_id').notNull(),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  relatedPaymentId: text('related_payment_id').references(() => tuitionPayments.id),
  relatedProofId: text('related_proof_id').references(() => tuitionPaymentProofs.id),
  metadata: jsonb('metadata').default({}).notNull(),
  createdAt: tuitionTimestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('tuition_payment_audit_entity_idx').on(table.entityType, table.entityId, table.createdAt),
  index('tuition_payment_audit_actor_idx').on(table.actorId, table.createdAt),
  check('tuition_payment_audit_action_check', sql`${table.action} IN (
    'payment_posted','proof_submitted','proof_approved','proof_rejected',
    'payment_reversed','charge_adjusted'
  )`),
  check('tuition_payment_audit_entity_type_check', sql`${table.entityType} IN ('payment','proof','charge')`),
]);
