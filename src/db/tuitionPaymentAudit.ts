import type { PoolClient } from 'pg';

export type TuitionPaymentAuditAction =
  | 'payment_posted'
  | 'proof_submitted'
  | 'proof_approved'
  | 'proof_rejected'
  | 'payment_reversed'
  | 'charge_adjusted';

export type TuitionPaymentAuditEntity = 'payment' | 'proof' | 'charge';

export interface AppendTuitionPaymentAuditEventInput {
  id: string;
  actorId: string;
  action: TuitionPaymentAuditAction;
  entityType: TuitionPaymentAuditEntity;
  entityId: string;
  relatedPaymentId?: string | null;
  relatedProofId?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Append one immutable audit event on the caller's transaction connection.
 * The database trigger prevents later UPDATE, DELETE, and TRUNCATE operations.
 * This helper never opens, commits, or rolls back a transaction.
 */
export async function appendTuitionPaymentAuditEvent(
  client: PoolClient,
  input: AppendTuitionPaymentAuditEventInput
): Promise<void> {
  const id = input.id?.trim();
  const actorId = input.actorId?.trim();
  const entityId = input.entityId?.trim();
  if (!id || id.length > 128) throw new Error('A valid audit event ID is required.');
  if (!actorId || actorId.length > 128) throw new Error('A valid audit actor ID is required.');
  if (!entityId || entityId.length > 128) throw new Error('A valid audit entity ID is required.');

  const metadata = input.metadata ?? {};
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new Error('Audit metadata must be a JSON object.');
  }

  await client.query(
    `INSERT INTO tuition_payment_audit_events
      (id, actor_id, action, entity_type, entity_id,
       related_payment_id, related_proof_id, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
    [
      id,
      actorId,
      input.action,
      input.entityType,
      entityId,
      input.relatedPaymentId ?? null,
      input.relatedProofId ?? null,
      JSON.stringify(metadata),
    ]
  );
}
