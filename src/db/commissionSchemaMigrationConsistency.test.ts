import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migration = readFileSync(new URL('../../drizzle/0005_commission_ledger.sql', import.meta.url), 'utf8');
const migration2 = readFileSync(new URL('../../drizzle/0006_commission_event_date.sql', import.meta.url), 'utf8');
const schema = readFileSync(new URL('./commissionSchema.ts', import.meta.url), 'utf8');

test('commission migration and Drizzle schema define the same core ledger tables', () => {
  for (const table of [
    'commission_rules',
    'commission_source_events',
    'commission_earnings',
    'commission_adjustments',
    'commission_audit_events',
  ]) {
    assert.match(migration, new RegExp('CREATE TABLE IF NOT EXISTS ' + table + ' \\('));
    assert.match(schema, new RegExp("pgTable\\('" + table + "'"));
  }
});

test('commission rules are explicit, configurable, effective-dated and never seeded with a rate', () => {
  assert.match(migration, /source_type IN \\('registration','performance'\\)/);
  assert.match(migration, /calculation_method IN \\('fixed_etb','percentage'\\)/);
  assert.match(migration, /effective_to IS NULL OR effective_to > effective_from/);
  assert.match(migration, /enabled BOOLEAN NOT NULL DEFAULT FALSE/);
  assert.doesNotMatch(migration, /INSERT INTO commission_rules/i);
});

test('commission earnings require verified-event linkage, immutable snapshots and idempotency', () => {
  assert.match(migration, /source_event_id TEXT NOT NULL REFERENCES commission_source_events\\(id\\) ON DELETE RESTRICT/);
  assert.match(migration, /rule_id TEXT NOT NULL REFERENCES commission_rules\\(id\\) ON DELETE RESTRICT/);
  assert.match(migration, /idempotency_key TEXT NOT NULL UNIQUE/);
  assert.match(migration, /rule_snapshot JSONB NOT NULL/);
  assert.match(migration, /event_snapshot JSONB NOT NULL/);
  assert.match(migration, /UNIQUE\\(source_event_id, employee_id, rule_id\\)/);
  assert.match(migration, /share_basis_points INTEGER NOT NULL CHECK \\(share_basis_points > 0 AND share_basis_points <= 10000\\)/);
});

test('verified source events require server verification metadata and recurring tuition is not auto-linked', () => {
  assert.match(migration, /status IN \\('pending','verified','cancelled','reversed'\\)/);
  assert.match(migration, /status = 'verified' AND verified_at IS NOT NULL AND verified_by IS NOT NULL/);
  assert.match(migration, /source_event_id TEXT NOT NULL/);
  assert.doesNotMatch(migration, /REFERENCES tuition_payments/);
});

test('post-approval corrections are represented as append-only adjustment records', () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS commission_adjustments/);
  assert.match(migration, /earning_id TEXT NOT NULL REFERENCES commission_earnings\\(id\\) ON DELETE RESTRICT/);
  assert.match(migration, /requested_by TEXT NOT NULL/);
  assert.match(migration, /approved_by TEXT/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS commission_audit_events/);
});


test('commission event timestamp migration backfills and requires event date plus evidence', () => {
  assert.match(migration2, /ADD COLUMN IF NOT EXISTS event_at TIMESTAMPTZ/);
  assert.match(migration2, /SET event_at = created_at/);
  assert.match(migration2, /ALTER COLUMN event_at SET NOT NULL/);
  assert.match(migration2, /ADD COLUMN IF NOT EXISTS evidence_reference TEXT/);
  assert.match(schema, /eventAt: commissionTimestamp\('event_at'\)\.notNull\(\)/);
  assert.match(schema, /evidenceReference: text\('evidence_reference'\)/);
});

test('commission adjustment schema distinguishes increases, decreases and refunds', () => {
  assert.match(migration, /adjustment_type IN \\('commission_increase','commission_decrease','refund','accounting'\\)/);
  assert.match(schema, /commission_increase','commission_decrease','refund','accounting/);
});
