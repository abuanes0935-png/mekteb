import express, { type RequestHandler, type Router } from 'express';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Role } from './types.ts';
import { canManageCommissionRecords, resolveCommissionReadScope } from './commissionAccess.ts';

interface CommissionRequest extends express.Request {
  authUser?: { id: string; roles: Role[]; is_active: boolean };
  activeRole?: Role;
}
type Transaction = <T>(work: (client: PoolClient) => Promise<T>) => Promise<T>;

function fail(res: express.Response, status: number, error: string) {
  res.status(status).json({ error });
}

function validText(value: unknown, max = 256): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max;
}

export function createCommissionRouter(deps: {
  requireAuth: RequestHandler;
  withTransaction: Transaction;
}): Router {
  const router = express.Router();
  router.use(deps.requireAuth);

  router.get('/records', async (req: CommissionRequest, res) => {
    const user = req.authUser;
    const role = req.activeRole;
    if (!user || !role || !user.is_active) return fail(res, 401, 'UNAUTHENTICATED');
    const scope = resolveCommissionReadScope(role, user.id);
    if (!scope.allowed) return fail(res, 403, 'FORBIDDEN');
    try {
      const rows = await deps.withTransaction(async (client) => {
        const query = scope.scope === 'all'
          ? await client.query(
              'SELECT id, source_event_id, rule_id, employee_id, employee_role, contribution_evidence, eligible_base_etb, calculated_amount_etb, share_basis_points, currency, status, payroll_run_id, created_at, reviewed_by, reviewed_at, review_reason FROM commission_earnings ORDER BY created_at DESC LIMIT 500'
            )
          : await client.query(
              'SELECT id, source_event_id, rule_id, employee_id, employee_role, contribution_evidence, eligible_base_etb, calculated_amount_etb, share_basis_points, currency, status, payroll_run_id, created_at, reviewed_by, reviewed_at, review_reason FROM commission_earnings WHERE employee_id = $1 ORDER BY created_at DESC LIMIT 500',
              [scope.employeeId]
            );
        return query.rows;
      });
      res.json({ records: rows, scope: scope.scope });
    } catch {
      fail(res, 503, 'COMMISSION_DATABASE_UNAVAILABLE');
    }
  });

  router.get('/rules', async (req: CommissionRequest, res) => {
    const user = req.authUser;
    const role = req.activeRole;
    if (!user || !role || !user.is_active) return fail(res, 401, 'UNAUTHENTICATED');
    if (!canManageCommissionRecords(role)) return fail(res, 403, 'FORBIDDEN');
    try {
      const rules = await deps.withTransaction(async (client) => {
        const result = await client.query(
          'SELECT id, source_type, enabled, calculation_method, fixed_amount_etb, percentage_rate, eligible_roles, effective_from, effective_to, created_by, updated_by, created_at, updated_at FROM commission_rules ORDER BY source_type, effective_from DESC'
        );
        return result.rows;
      });
      res.json({ rules });
    } catch {
      fail(res, 503, 'COMMISSION_DATABASE_UNAVAILABLE');
    }
  });

  router.post('/rules', async (req: CommissionRequest, res) => {
    const user = req.authUser;
    const role = req.activeRole;
    if (!user || !role || !user.is_active) return fail(res, 401, 'UNAUTHENTICATED');
    if (!canManageCommissionRecords(role)) return fail(res, 403, 'FORBIDDEN');

    const body = (req.body ?? {}) as Record<string, unknown>;
    const sourceType = body.source_type;
    const method = body.calculation_method;
    const enabled = body.enabled === true;
    const fixed = body.fixed_amount_etb;
    const rate = body.percentage_rate;
    const roles = body.eligible_roles;
    const from = body.effective_from;
    const to = body.effective_to;
    if (!['registration', 'performance'].includes(String(sourceType)) ||
        !['fixed_etb', 'percentage'].includes(String(method)) ||
        !Array.isArray(roles) || roles.some((r) => typeof r !== 'string') ||
        !validText(from, 64) || Number.isNaN(Date.parse(from)) ||
        (to !== null && to !== undefined && (!validText(to, 64) || Number.isNaN(Date.parse(to)) || Date.parse(to) <= Date.parse(from)))) {
      return fail(res, 400, 'INVALID_COMMISSION_RULE');
    }
    const amount = fixed === null || fixed === undefined ? null : Number(fixed);
    const percentage = rate === null || rate === undefined ? null : Number(rate);
    if ((method === 'fixed_etb' && (amount === null || !Number.isFinite(amount) || amount < 0 || percentage !== null)) ||
        (method === 'percentage' && (percentage === null || !Number.isFinite(percentage) || percentage < 0 || percentage > 100 || amount !== null))) {
      return fail(res, 400, 'INVALID_COMMISSION_RATE');
    }
    const id = randomUUID();
    try {
      const rule = await deps.withTransaction(async (client) => {
        const inserted = await client.query(
          `INSERT INTO commission_rules
           (id, source_type, enabled, calculation_method, fixed_amount_etb, percentage_rate, eligible_roles, effective_from, effective_to, created_by, updated_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$10)
           RETURNING id, source_type, enabled, calculation_method, fixed_amount_etb, percentage_rate, eligible_roles, effective_from, effective_to, created_by, updated_by, created_at, updated_at`,
          [id, sourceType, enabled, method, amount, percentage, JSON.stringify(roles), from, to ?? null, user.id]
        );
        await client.query(
          'INSERT INTO commission_audit_events (id, actor_id, action, entity_type, entity_id, metadata) VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
          [randomUUID(), user.id, 'rule_created', 'rule', id, JSON.stringify({ source_type: sourceType, calculation_method: method, enabled })]
        );
        return inserted.rows[0];
      });
      res.status(201).json({ rule });
    } catch {
      fail(res, 503, 'COMMISSION_DATABASE_UNAVAILABLE');
    }
  });

  return router;
}
