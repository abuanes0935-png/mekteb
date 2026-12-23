import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migration = readFileSync(new URL('../../drizzle/0005_commission_ledger.sql', import.meta.url), 'utf8');
const migration2 = readFileSync(new URL('../../drizzle/0006_commission_event_date.sql', import.meta.url), 'utf8');
const migration3 = readFileSync(new URL('../../drizzle/0013_commission_accounting_direction.sql', import.meta.url), 'utf8');
const schema = readFileSync(new URL('./commissionSchema.ts', import.meta.url), 'utf8');

test('commission migration and Drizzle schema define the same core ledger tables', () => {
  for (const table of ['commission_rules','commission_source_events','commission_earnings','commission_adjustments','commission_audit_events']) {
    assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS ' + table + ' ('));
    assert.ok(schema.includes("pgTable('" + table + "'"));
  }
});

test('commission rules are explicit, configurable, effective-dated and never seeded with a rate', () => {
  assert.ok(migration.includes("source_type IN ('registration','performance')"));
  assert.ok(migration.includes("calculation_method IN ('fixed_etb','percentage')"));
  assert.ok(migration.includes('effective_to IS NULL OR effective_to > effective_from'));
  assert.ok(migration.includes('enabled BOOLEAN NOT NULL DEFAULT FALSE'));
  assert.equal(/INSERT INTO commission_rules/i.test(migration), false);
});

test('commission earnings require verified-event linkage, immutable snapshots and idempotency', () => {
  assert.ok(migration.includes('source_event_id TEXT NOT NULL REFERENCES commission_source_events(id) ON DELETE RESTRICT'));
  assert.ok(migration.includes('rule_id TEXT NOT NULL REFERENCES commission_rules(id) ON DELETE RESTRICT'));
  assert.ok(migration.includes('idempotency_key TEXT NOT NULL UNIQUE'));
  assert.ok(migration.includes('rule_snapshot JSONB NOT NULL'));
  assert.ok(migration.includes('event_snapshot JSONB NOT NULL'));
  assert.ok(migration.includes('UNIQUE(source_event_id, employee_id, rule_id)'));
  assert.ok(migration.includes('share_basis_points INTEGER NOT NULL CHECK (share_basis_points > 0 AND share_basis_points <= 10000)'));
});

test('verified source events require server verification metadata and recurring tuition is not auto-linked', () => {
  assert.ok(migration.includes("status IN ('pending','verified','cancelled','reversed')"));
  assert.ok(migration.includes("status = 'verified' AND verified_at IS NOT NULL AND verified_by IS NOT NULL"));
  assert.ok(migration.includes('source_event_id TEXT NOT NULL'));
  assert.equal(migration.includes('REFERENCES tuition_payments'), false);
});

test('post-approval corrections are represented as append-only adjustment records', () => {
  assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS commission_adjustments'));
  assert.ok(migration.includes('earning_id TEXT NOT NULL REFERENCES commission_earnings(id) ON DELETE RESTRICT'));
  assert.ok(migration.includes('requested_by TEXT NOT NULL'));
  assert.ok(migration.includes('approved_by TEXT'));
  assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS commission_audit_events'));
});

test('commission event timestamp migration backfills and requires event date plus evidence', () => {
  assert.ok(migration2.includes('ADD COLUMN IF NOT EXISTS event_at TIMESTAMPTZ'));
  assert.ok(migration2.includes('SET event_at = created_at'));
  assert.ok(migration2.includes('ALTER COLUMN event_at SET NOT NULL'));
  assert.ok(migration2.includes('ADD COLUMN IF NOT EXISTS evidence_reference TEXT'));
  assert.ok(schema.includes("eventAt: commissionTimestamp('event_at').notNull()"));
  assert.ok(schema.includes("evidenceReference: text('evidence_reference')"));
});

test('commission adjustment schema distinguishes increases, decreases and refunds', () => {
  assert.ok(migration.includes("adjustment_type IN ('commission_increase','commission_decrease','refund','accounting')"));
  assert.ok(schema.includes("commission_increase','commission_decrease','refund','accounting"));
});


test('accounting adjustment direction is persisted and restricted to accounting corrections', () => {
  assert.ok(migration3.includes('ADD COLUMN IF NOT EXISTS accounting_direction TEXT'));
  assert.ok(migration3.includes("accounting_direction IN ('increase', 'decrease')"));
  assert.ok(migration3.includes("adjustment_type = 'accounting' OR accounting_direction IS NULL"));
  assert.ok(schema.includes("accountingDirection: text('accounting_direction')"));
  assert.ok(schema.includes("commission_adjustments_direction_type_check"));
});
