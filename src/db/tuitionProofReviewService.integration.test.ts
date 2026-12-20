import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { after } from 'node:test';
import { pool } from './index.ts';
import { withSqlTransaction } from './transaction.ts';
import { reviewTuitionPaymentProof } from './tuitionProofReviewService.ts';

const hasDatabase = Boolean(
  process.env['SQL_HOST'] &&
  (process.env['SQL_ADMIN_USER'] || process.env['SQL_USER']) &&
  (process.env['SQL_ADMIN_PASSWORD'] || process.env['SQL_PASSWORD']) &&
  process.env['SQL_DB_NAME']
);

after(async () => {
  if (hasDatabase) await pool.end();
});

test('real PostgreSQL proof review is atomic, idempotent and reference-safe', { skip: !hasDatabase }, async () => {
  const suffix = randomUUID();
  const reviewerId = 'integration-finance-' + suffix;
  const paidAt = new Date('2026-12-18T10:00:00.000Z');
  const receiptYear = String(paidAt.getUTCFullYear());
  const passwordHash = 'scrypt:' + 'a'.repeat(32) + ':' + 'b'.repeat(128);

  await withSqlTransaction(async (client) => {
    await client.query(
      'INSERT INTO app_accounts (id,email_normalized,password_hash,full_name,is_active,created_at) ' +
        'VALUES ($1,$2,$3,$4,TRUE,now())',
      [reviewerId, reviewerId + '@example.test', passwordHash, 'Integration Finance Reviewer']
    );
    await client.query(
      'INSERT INTO app_account_roles (user_id,role) VALUES ($1,\'finance\')',
      [reviewerId]
    );
  });

  const makeProofAndCharge = async (tag: string, providerReference: string, withAdjustment = false) => {
    const studentId = 'integration-student-' + suffix + '-' + tag;
    const proofId = 'integration-proof-' + suffix + '-' + tag;
    const chargeId = 'integration-charge-' + suffix + '-' + tag;
    await withSqlTransaction(async (client) => {
      await client.query(
        'INSERT INTO tuition_charges (id,student_id,billing_period,amount_due,status,created_by) ' +
          'VALUES ($1,$2,\'2026-12\',100.00,\'open\',$3)',
        [chargeId, studentId, reviewerId]
      );
      await client.query(
        'INSERT INTO tuition_payment_proofs ' +
          '(id,student_id,billing_period,amount,currency,payment_method,provider,provider_reference,paid_at,private_file_key) ' +
          'VALUES ($1,$2,\'2026-12\',100.00,\'ETB\',\'bank\',\'Integration Bank\',$3,$4,$5)',
        [proofId, studentId, providerReference, paidAt, 'integration/private/' + proofId]
      );
      if (withAdjustment) {
        await client.query(
          'INSERT INTO tuition_adjustments ' +
            '(id,student_id,charge_id,adjustment_type,amount,reason,approved_by,approved_at) ' +
            'VALUES ($1,$2,$3,\'discount\',10.00,\'integration fixture\',$4,now())',
          ['integration-adjustment-' + suffix + '-' + tag, studentId, chargeId, reviewerId]
        );
      }
    });
    return { studentId, proofId, chargeId };
  };

  const uniqueReference = 'integration-bank-ref-' + suffix;
  const primary = await makeProofAndCharge('primary', uniqueReference);
  const reviewInput = {
    proofId: primary.proofId,
    reviewerId,
    decision: 'approved' as const,
    receiptYear,
  };

  const [first, retry] = await Promise.all([
    withSqlTransaction((client) => reviewTuitionPaymentProof(client, reviewInput)),
    withSqlTransaction((client) => reviewTuitionPaymentProof(client, reviewInput)),
  ]);
  assert.ok(first.status === 'approved' || first.status === 'replayed');
  assert.ok(retry.status === 'approved' || retry.status === 'replayed');
  assert.notEqual(first.status, retry.status);

  const proofState = await pool.query(
    'SELECT status,payment_id FROM tuition_payment_proofs WHERE id = $1',
    [primary.proofId]
  );
  assert.equal(proofState.rows[0]?.status, 'approved');
  assert.ok(proofState.rows[0]?.payment_id);

  const paymentState = await pool.query(
    'SELECT amount::text AS amount,receipt_number,status FROM tuition_payments WHERE id = $1',
    [proofState.rows[0].payment_id]
  );
  assert.equal(paymentState.rows.length, 1);
  assert.equal(paymentState.rows[0]?.amount, '100.00');
  assert.equal(paymentState.rows[0]?.status, 'posted');
  assert.match(paymentState.rows[0]?.receipt_number ?? '', /^ALF-TUI-2026-/);

  const allocations = await pool.query(
    'SELECT allocated_amount::text AS amount FROM tuition_payment_allocations WHERE payment_id = $1',
    [proofState.rows[0].payment_id]
  );
  assert.equal(allocations.rows.length, 1);
  assert.equal(allocations.rows[0]?.amount, '100.00');

  const chargeState = await pool.query(
    'SELECT status FROM tuition_charges WHERE id = $1',
    [primary.chargeId]
  );
  assert.equal(chargeState.rows[0]?.status, 'paid');

  const ledgerState = await pool.query(
    'SELECT type,amount_etb::text AS amount,reference FROM finance_transactions WHERE external_id = $1',
    [proofState.rows[0].payment_id]
  );
  assert.equal(ledgerState.rows.length, 1);
  assert.equal(ledgerState.rows[0]?.type, 'income');
  assert.equal(ledgerState.rows[0]?.amount, '100.00');
  assert.equal(ledgerState.rows[0]?.reference, `TUITION:${proofState.rows[0].payment_id}`);

  const auditState = await pool.query(
    'SELECT action FROM tuition_payment_audit_events WHERE related_proof_id = $1 ORDER BY action',
    [primary.proofId]
  );
  assert.deepEqual(auditState.rows.map((row) => row.action).sort(), ['payment_posted', 'proof_approved']);

  const sameReferenceA = await makeProofAndCharge('ref-a', 'integration-shared-ref-' + suffix);
  const sameReferenceB = await makeProofAndCharge('ref-b', 'integration-shared-ref-' + suffix);
  const duplicateResults = await Promise.allSettled([
    withSqlTransaction((client) => reviewTuitionPaymentProof(client, {
      proofId: sameReferenceA.proofId, reviewerId, decision: 'approved', receiptYear,
    })),
    withSqlTransaction((client) => reviewTuitionPaymentProof(client, {
      proofId: sameReferenceB.proofId, reviewerId, decision: 'approved', receiptYear,
    })),
  ]);
  assert.equal(duplicateResults.filter((item) => item.status === 'fulfilled').length, 0);
  assert.equal(duplicateResults.filter((item) => item.status === 'rejected').length, 2);
  for (const result of duplicateResults) {
    assert.equal(result.status, 'rejected');
    if (result.status === 'rejected') {
      assert.match(String(result.reason), /DUPLICATE_PAYMENT_REFERENCE/);
    }
  }

  const rejected = await makeProofAndCharge('rejected', 'integration-rejected-ref-' + suffix);
  const rejection = await withSqlTransaction((client) => reviewTuitionPaymentProof(client, {
    proofId: rejected.proofId,
    reviewerId,
    decision: 'rejected',
    reviewNote: 'Integration rejection fixture',
  }));
  assert.deepEqual(rejection, { status: 'rejected', proofId: rejected.proofId });
  const rejectedState = await pool.query(
    'SELECT status,payment_id,reviewed_by FROM tuition_payment_proofs WHERE id = $1',
    [rejected.proofId]
  );
  assert.equal(rejectedState.rows[0]?.status, 'rejected');
  assert.equal(rejectedState.rows[0]?.payment_id, null);
  assert.equal(rejectedState.rows[0]?.reviewed_by, reviewerId);
  const rejectedPayments = await pool.query(
    'SELECT COUNT(*)::int AS count FROM tuition_payments WHERE student_id = $1',
    [rejected.studentId]
  );
  assert.equal(rejectedPayments.rows[0]?.count, 0);
  const rejectionAudit = await pool.query(
    'SELECT action FROM tuition_payment_audit_events WHERE related_proof_id = $1',
    [rejected.proofId]
  );
  assert.deepEqual(rejectionAudit.rows.map((row) => row.action), ['proof_rejected']);

  const adjusted = await makeProofAndCharge('adjusted', 'integration-adjusted-ref-' + suffix, true);
  await assert.rejects(
    () => withSqlTransaction((client) => reviewTuitionPaymentProof(client, {
      proofId: adjusted.proofId, reviewerId, decision: 'approved', receiptYear,
    })),
    /TUITION_CHARGE_ADJUSTMENT_POLICY_REQUIRED/
  );
  const rolledBack = await pool.query(
    'SELECT p.status,p.payment_id,c.status AS charge_status ' +
      'FROM tuition_payment_proofs p JOIN tuition_charges c ' +
      'ON c.student_id = p.student_id AND c.billing_period = p.billing_period ' +
      'WHERE p.id = $1',
    [adjusted.proofId]
  );
  assert.equal(rolledBack.rows[0]?.status, 'pending');
  assert.equal(rolledBack.rows[0]?.payment_id, null);
  assert.equal(rolledBack.rows[0]?.charge_status, 'open');
  const noPayment = await pool.query(
    'SELECT COUNT(*)::int AS count FROM tuition_payments WHERE idempotency_key = $1',
    ['tuition-proof-review:' + adjusted.proofId]
  );
  assert.equal(noPayment.rows[0]?.count, 0);
});
