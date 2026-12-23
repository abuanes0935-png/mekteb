import express, { type RequestHandler, type Router } from 'express';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Role } from './types.ts';
import { canManageCommissionRecords, resolveCommissionReadScope } from './commissionAccess.ts';
import { isAdminOrOwnerRole } from './roles.ts';

interface CommissionRequest extends express.Request {
  authUser?: { id: string; roles: Role[]; is_active: boolean };
  activeRole?: Role;
}
type Transaction = <T>(work: (client: PoolClient) => Promise<T>) => Promise<T>;
type Contributor = { employee_id: string; role_assignment_id: string; contribution_evidence: string; share_basis_points: number };

function fail(res: express.Response, status: number, error: string) {
  return res.status(status).json({ error });
}
function validText(value: unknown, max = 256): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max;
}
function validDate(value: unknown): value is string {
  if (!validText(value, 64) || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(value + 'T00:00:00.000Z');
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}
function utcMidnight(value: string): string { return `${value}T00:00:00.000Z`; }
function cents(value: unknown): number | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000_000) return null;
  const c = Math.round(n * 100);
  return Number.isSafeInteger(c) ? c : null;
}
function actor(req: CommissionRequest, res: express.Response) {
  const user = req.authUser;
  const role = req.activeRole;
  if (!user || !role || !user.is_active) {
    fail(res, 401, 'UNAUTHENTICATED');
    return null;
  }
  if (!canManageCommissionRecords(role)) {
    fail(res, 403, 'FORBIDDEN');
    return null;
  }
  return { user, role };
}


function ruleAdminActor(req: CommissionRequest, res: express.Response) {
  const user = req.authUser;
  const role = req.activeRole;
  if (!user || !role || !user.is_active) {
    fail(res, 401, 'UNAUTHENTICATED');
    return null;
  }
  if (!isAdminOrOwnerRole(role)) {
    fail(res, 403, 'FORBIDDEN');
    return null;
  }
  return { user, role };
}

export function createCommissionRouter(deps: {
  requireAuth: RequestHandler;
  withTransaction: Transaction;
}): Router {
  const router = express.Router();
  router.use(deps.requireAuth);

  // Self-service is derived from the authenticated account, never a client-supplied employee ID.
  router.get('/audit', async (req: CommissionRequest, res) => {
    if (!actor(req,res)) return;
    const entityType = req.query.entity_type;
    const entityId = req.query.entity_id;
    const action = req.query.action;
    if ((entityType !== undefined && !['rule','source_event','earning','adjustment'].includes(String(entityType))) ||
        (entityId !== undefined && !validText(entityId,256)) ||
        (action !== undefined && !validText(action,128))) {
      return fail(res,400,'INVALID_COMMISSION_AUDIT_FILTER');
    }
    const filters: string[] = [];
    const values: unknown[] = [];
    if (entityType !== undefined) {
      values.push(entityType);
      filters.push(`entity_type=$${values.length}`);
    }
    if (entityId !== undefined) {
      values.push(entityId);
      filters.push(`entity_id=$${values.length}`);
    }
    if (action !== undefined) {
      values.push(action);
      filters.push(`action=$${values.length}`);
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    try {
      const events=await deps.withTransaction(async (client)=>(await client.query(
        `SELECT id,actor_id,action,entity_type,entity_id,metadata,created_at
         FROM commission_audit_events ${where}
         ORDER BY created_at DESC
         LIMIT 500`,
        values
      )).rows);
      return res.json({events});
    } catch { return fail(res,503,'COMMISSION_DATABASE_UNAVAILABLE'); }
  });

  router.get('/records', async (req: CommissionRequest, res) => {
    const user = req.authUser, role = req.activeRole;
    if (!user || !role || !user.is_active) return fail(res, 401, 'UNAUTHENTICATED');
    const scope = resolveCommissionReadScope(role, user.id);
    if (!scope.allowed) return fail(res, 403, 'FORBIDDEN');
    try {
      const rows = await deps.withTransaction(async (client) => {
        const q = scope.scope === 'all'
          ? await client.query('SELECT id, source_event_id, rule_id, employee_id, employee_role, contribution_evidence, eligible_base_etb, calculated_amount_etb, share_basis_points, currency, status, payroll_run_id, created_at, reviewed_by, reviewed_at, review_reason, rule_snapshot, event_snapshot, employment_snapshot FROM commission_earnings ORDER BY created_at DESC LIMIT 500')
          : await client.query('SELECT id, source_event_id, rule_id, employee_id, employee_role, contribution_evidence, eligible_base_etb, calculated_amount_etb, share_basis_points, currency, status, payroll_run_id, created_at, reviewed_by, reviewed_at, review_reason, employment_snapshot FROM commission_earnings WHERE employee_id = $1 ORDER BY created_at DESC LIMIT 500', [scope.employeeId]);
        return q.rows;
      });
      return res.json({ records: rows, scope: scope.scope });
    } catch { return fail(res, 503, 'COMMISSION_DATABASE_UNAVAILABLE'); }
  });

  router.get('/rules', async (req: CommissionRequest, res) => {
    if (!actor(req, res)) return;
    try {
      const rules = await deps.withTransaction(async (client) => (await client.query(
        'SELECT id, source_type, enabled, calculation_method, fixed_amount_etb, percentage_rate, eligible_roles, effective_from, effective_to, created_by, updated_by, created_at, updated_at FROM commission_rules ORDER BY source_type, effective_from DESC'
      )).rows);
      return res.json({ rules });
    } catch { return fail(res, 503, 'COMMISSION_DATABASE_UNAVAILABLE'); }
  });

  router.get('/employment', async (req: CommissionRequest, res) => {
    if (!actor(req, res)) return;
    try {
      const employees = await deps.withTransaction(async (client) => (await client.query(
        `SELECT account.id AS employee_id,account.full_name,account.is_active,
                COALESCE(json_agg(DISTINCT account_role.role) FILTER (
                  WHERE account_role.role IN ('operator','supervisor','media_officer','qa','ustaz')
                ),'[]'::json) AS roles,
                employment.employment_start_date::text AS employment_start_date,
                employment.employment_end_date::text AS employment_end_date,
                employment.employment_status
         FROM app_accounts account
         LEFT JOIN app_account_roles account_role ON account_role.user_id=account.id
         LEFT JOIN staff_employment_records employment ON employment.employee_id=account.id
         WHERE account_role.role IN ('operator','supervisor','media_officer','qa','ustaz')
            OR employment.employee_id IS NOT NULL
         GROUP BY account.id,account.full_name,account.is_active,
                  employment.employment_start_date,employment.employment_end_date,employment.employment_status
         ORDER BY account.full_name,account.id`
      )).rows);
      return res.json({ employees });
    } catch { return fail(res, 503, 'COMMISSION_DATABASE_UNAVAILABLE'); }
  });

  router.get('/employment/:employeeId/history', async (req: CommissionRequest, res) => {
    if (!actor(req, res)) return;
    if (!validText(req.params.employeeId)) return fail(res,400,'INVALID_EMPLOYEE_ID');
    try {
      const history = await deps.withTransaction(async (client) => (await client.query(
        `SELECT id,employee_id,actor_id,action,previous_start_date::text AS previous_start_date,
                new_start_date::text AS new_start_date,previous_end_date::text AS previous_end_date,
                new_end_date::text AS new_end_date,previous_status,new_status,reason,created_at
         FROM staff_employment_audit_events
         WHERE employee_id=$1
         ORDER BY created_at DESC
         LIMIT 100`,
        [req.params.employeeId]
      )).rows);
      return res.json({ history });
    } catch { return fail(res,503,'COMMISSION_DATABASE_UNAVAILABLE'); }
  });

  router.post('/employment', async (req: CommissionRequest, res) => {
    const auth = actor(req, res); if (!auth) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const employeeId = body.employee_id;
    const startDate = body.employment_start_date;
    const endDate = body.employment_end_date === null || body.employment_end_date === '' ? null : body.employment_end_date;
    const status = body.employment_status;
    const reason = body.reason;
    if (!validText(employeeId) || !validDate(startDate) ||
        (endDate !== null && !validDate(endDate)) ||
        !['active','leave','suspended','resigned','terminated'].includes(String(status)) ||
        !validText(reason,1000) ||
        (endDate !== null && endDate < startDate) ||
        (['resigned','terminated'].includes(String(status)) && endDate === null) ||
        (!['resigned','terminated'].includes(String(status)) && endDate !== null)) {
      return fail(res,400,'INVALID_STAFF_EMPLOYMENT_RECORD');
    }
    try {
      const employment = await deps.withTransaction(async (client) => {
        const account = await client.query(
          `SELECT id FROM app_accounts
           WHERE id=$1 AND deleted_at IS NULL
             AND EXISTS (
               SELECT 1 FROM app_account_roles
               WHERE user_id=$1 AND role IN ('operator','supervisor','media_officer','qa','ustaz')
             )
           FOR UPDATE`,
          [employeeId]
        );
        if (!account.rows[0]) throw new Error('STAFF_ACCOUNT_NOT_FOUND');
        const previousResult = await client.query(
          'SELECT employment_start_date::text AS employment_start_date,employment_end_date::text AS employment_end_date,employment_status FROM staff_employment_records WHERE employee_id=$1 FOR UPDATE',
          [employeeId]
        );
        const previous = previousResult.rows[0] ?? null;
        const saved = await client.query(
          `INSERT INTO staff_employment_records (employee_id,employment_start_date,employment_end_date,employment_status,updated_by)
           VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (employee_id) DO UPDATE SET
             employment_start_date=EXCLUDED.employment_start_date,
             employment_end_date=EXCLUDED.employment_end_date,
             employment_status=EXCLUDED.employment_status,
             updated_by=EXCLUDED.updated_by,updated_at=now()
           RETURNING employee_id,employment_start_date::text AS employment_start_date,
                     employment_end_date::text AS employment_end_date,employment_status,updated_by,updated_at`,
          [employeeId,startDate,endDate,status,auth.user.id]
        );
        await client.query(
          `INSERT INTO staff_employment_audit_events
           (id,employee_id,actor_id,action,previous_start_date,new_start_date,previous_end_date,new_end_date,previous_status,new_status,reason)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [randomUUID(),employeeId,auth.user.id,previous ? 'updated' : 'created',
           previous?.employment_start_date ?? null,startDate,previous?.employment_end_date ?? null,endDate,
           previous?.employment_status ?? null,status,reason]
        );
        return saved.rows[0];
      });
      return res.json({ employment });
    } catch (error) {
      if ((error as Error).message === 'STAFF_ACCOUNT_NOT_FOUND') return fail(res,404,'STAFF_ACCOUNT_NOT_FOUND');
      return fail(res,503,'COMMISSION_DATABASE_UNAVAILABLE');
    }
  });

  // Effective-dated staff role history. Current app_account_roles is not used
  // to prove a role existed on a historical commission event date.
  router.get('/role-assignments', async (req: CommissionRequest, res) => {
    if (!actor(req, res)) return;
    try {
      const assignments = await deps.withTransaction(async (client) => (await client.query(
        `SELECT r.id,r.employee_id,account.full_name,account.is_active,r.role,
                r.effective_from::text AS effective_from,r.effective_to::text AS effective_to,
                r.evidence_reference,r.assigned_by,r.created_at
         FROM staff_role_assignments r
         JOIN app_accounts account ON account.id=r.employee_id
         ORDER BY account.full_name,r.role,r.effective_from DESC
         LIMIT 1000`
      )).rows);
      return res.json({ assignments });
    } catch { return fail(res,503,'COMMISSION_DATABASE_UNAVAILABLE'); }
  });

  router.get('/role-assignments/:id/history', async (req: CommissionRequest, res) => {
    if (!actor(req,res)) return;
    if (!validText(req.params.id)) return fail(res,400,'INVALID_ROLE_ASSIGNMENT_ID');
    try {
      const history=await deps.withTransaction(async (client)=>(await client.query(
        `SELECT id,assignment_id,employee_id,actor_id,action,
                previous_effective_to::text AS previous_effective_to,
                new_effective_to::text AS new_effective_to,reason,created_at
         FROM staff_role_assignment_audit_events
         WHERE assignment_id=$1
         ORDER BY created_at DESC
         LIMIT 100`,
        [req.params.id]
      )).rows);
      return res.json({ history });
    } catch { return fail(res,503,'COMMISSION_DATABASE_UNAVAILABLE'); }
  });

  router.post('/role-assignments', async (req: CommissionRequest, res) => {
    const auth = actor(req,res); if (!auth) return;
    const body = (req.body ?? {}) as Record<string,unknown>;
    const employeeId = body.employee_id;
    const role = body.role;
    const effectiveFrom = body.effective_from;
    const effectiveTo = body.effective_to === null || body.effective_to === '' || body.effective_to === undefined
      ? null : body.effective_to;
    const reason = body.reason;
    const evidenceReference = body.evidence_reference;
    if (!validText(employeeId) || !['operator','supervisor','media_officer','qa','ustaz'].includes(String(role)) ||
        !validDate(effectiveFrom) || (effectiveTo !== null && (!validDate(effectiveTo) || effectiveTo <= effectiveFrom)) ||
        !validText(reason,1000) || !validText(evidenceReference,500)) {
      return fail(res,400,'INVALID_STAFF_ROLE_ASSIGNMENT');
    }
    try {
      const assignment = await deps.withTransaction(async (client) => {
        const account = await client.query('SELECT id FROM app_accounts WHERE id=$1 FOR UPDATE',[employeeId]);
        if (!account.rows[0]) throw new Error('STAFF_ACCOUNT_NOT_FOUND');
        const employmentResult = await client.query(
          'SELECT employment_start_date::text AS employment_start_date,employment_end_date::text AS employment_end_date FROM staff_employment_records WHERE employee_id=$1 FOR SHARE',
          [employeeId]
        );
        const employment = employmentResult.rows[0];
        if (!employment || !validDate(employment.employment_start_date) || effectiveFrom < employment.employment_start_date ||
            (employment.employment_end_date && effectiveFrom > employment.employment_end_date)) {
          throw new Error('ROLE_ASSIGNMENT_OUTSIDE_EMPLOYMENT');
        }
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[['staff-role:',employeeId,':',role].join('')]);
        const overlap = await client.query(
          `SELECT id FROM staff_role_assignments
           WHERE employee_id=$1 AND role=$2
             AND effective_from < COALESCE($4::date,'infinity'::date)
             AND COALESCE(effective_to,'infinity'::date) > $3::date
           LIMIT 1`,
          [employeeId,role,effectiveFrom,effectiveTo]
        );
        if (overlap.rows.length) throw new Error('OVERLAPPING_STAFF_ROLE_ASSIGNMENT');
        const id = randomUUID();
        const inserted = await client.query(
          `INSERT INTO staff_role_assignments
           (id,employee_id,role,effective_from,effective_to,evidence_reference,assigned_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           RETURNING id,employee_id,role,effective_from::text AS effective_from,
                     effective_to::text AS effective_to,evidence_reference,assigned_by,created_at`,
          [id,employeeId,role,effectiveFrom,effectiveTo,evidenceReference,auth.user.id]
        );
        await client.query(
          `INSERT INTO staff_role_assignment_audit_events
           (id,assignment_id,employee_id,actor_id,action,previous_effective_to,new_effective_to,reason)
           VALUES ($1,$2,$3,$4,'assigned',NULL,$5,$6)`,
          [randomUUID(),id,employeeId,auth.user.id,effectiveTo,reason]
        );
        return inserted.rows[0];
      });
      return res.status(201).json({ assignment });
    } catch (error) {
      const code=(error as Error).message;
      if(code==='STAFF_ACCOUNT_NOT_FOUND') return fail(res,404,code);
      if(['ROLE_ASSIGNMENT_OUTSIDE_EMPLOYMENT','OVERLAPPING_STAFF_ROLE_ASSIGNMENT'].includes(code)) return fail(res,409,code);
      return fail(res,503,'COMMISSION_DATABASE_UNAVAILABLE');
    }
  });

  router.post('/role-assignments/:id/close', async (req: CommissionRequest, res) => {
    const auth=actor(req,res); if(!auth) return;
    const body=(req.body ?? {}) as Record<string,unknown>;
    const effectiveTo=body.effective_to, reason=body.reason;
    if(!validDate(effectiveTo) || !validText(reason,1000)) return fail(res,400,'INVALID_ROLE_ASSIGNMENT_CLOSE');
    try {
      const assignment=await deps.withTransaction(async (client)=>{
        const current=await client.query(
          'SELECT id,employee_id,role,effective_from::text AS effective_from FROM staff_role_assignments WHERE id=$1 FOR UPDATE',
          [req.params.id]
        );
        const item=current.rows[0];
        if(!item || effectiveTo<=item.effective_from) return null;
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[['staff-role:',item.employee_id,':',item.role].join('')]);
        const updated=await client.query(
          `UPDATE staff_role_assignments SET effective_to=$2
           WHERE id=$1 AND effective_to IS NULL
           RETURNING id,employee_id,role,effective_from::text AS effective_from,
                     effective_to::text AS effective_to,evidence_reference,assigned_by,created_at`,
          [req.params.id,effectiveTo]
        );
        if(!updated.rows[0]) return null;
        await client.query(
          `INSERT INTO staff_role_assignment_audit_events
           (id,assignment_id,employee_id,actor_id,action,previous_effective_to,new_effective_to,reason)
           VALUES ($1,$2,$3,$4,'closed',NULL,$5,$6)`,
          [randomUUID(),req.params.id,item.employee_id,auth.user.id,effectiveTo,reason]
        );
        return updated.rows[0];
      });
      if(!assignment) return fail(res,409,'ROLE_ASSIGNMENT_NOT_CLOSABLE');
      return res.json({ assignment });
    } catch { return fail(res,503,'COMMISSION_DATABASE_UNAVAILABLE'); }
  });

  // Finance/Admin event queue. The endpoint exposes workflow state only to privileged users.
  router.get('/events', async (req: CommissionRequest, res) => {
    if (!actor(req, res)) return;
    try {
      const events = await deps.withTransaction(async (client) => (await client.query(
        `SELECT e.id,e.source_type,e.source_event_id,e.student_id,e.event_at,e.evidence_reference,
                e.verified_amount_etb,e.currency,e.status,e.verified_by,e.verified_at,e.created_at,
                COUNT(g.id)::int AS earnings_count,
                COUNT(g.id) FILTER (WHERE g.status='pending_review')::int AS pending_earnings_count,
                COUNT(g.id) FILTER (WHERE g.status IN ('approved','settled','adjustment_required'))::int AS approved_earnings_count
         FROM commission_source_events e
         LEFT JOIN commission_earnings g ON g.source_event_id=e.id
         GROUP BY e.id
         ORDER BY e.event_at DESC,e.created_at DESC
         LIMIT 500`
      )).rows);
      return res.json({ events });
    } catch { return fail(res, 503, 'COMMISSION_DATABASE_UNAVAILABLE'); }
  });

  router.post('/rules', async (req: CommissionRequest, res) => {
    const auth = ruleAdminActor(req, res); if (!auth) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const sourceType = body.source_type, method = body.calculation_method;
    const roles = body.eligible_roles, from = body.effective_from, to = body.effective_to;
    if (!['registration', 'performance'].includes(String(sourceType)) ||
        !['fixed_etb', 'percentage'].includes(String(method)) ||
        !Array.isArray(roles) || roles.length === 0 || roles.some((r) => typeof r !== 'string' || !['operator','supervisor','media_officer','qa','ustaz'].includes(r)) ||
        !validDate(from) || (to !== null && to !== undefined && (!validDate(to) || to <= from))) {
      return fail(res, 400, 'INVALID_COMMISSION_RULE');
    }
    const amount = body.fixed_amount_etb === null || body.fixed_amount_etb === undefined ? null : cents(body.fixed_amount_etb);
    const rate = body.percentage_rate === null || body.percentage_rate === undefined ? null : Number(body.percentage_rate);
    if ((method === 'fixed_etb' && (amount === null || rate !== null)) ||
        (method === 'percentage' && (rate === null || !Number.isFinite(rate) || rate < 0 || rate > 100 || amount !== null))) {
      return fail(res, 400, 'INVALID_COMMISSION_RATE');
    }
    const effectiveFromTimestamp = utcMidnight(from);
    const effectiveToTimestamp = to ? utcMidnight(to) : null;
    const id = randomUUID();
    try {
      const rule = await deps.withTransaction(async (client) => {
        if (body.enabled === true) {
          // Serialize enabled-rule creation per source type, then reject overlapping effective windows.
          await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`commission-rule:${sourceType}`]);
          const overlap = await client.query(
            `SELECT id FROM commission_rules
             WHERE source_type=$1 AND enabled=true
               AND effective_from < COALESCE($3::timestamptz, 'infinity'::timestamptz)
               AND COALESCE(effective_to, 'infinity'::timestamptz) > $2::timestamptz
             LIMIT 1`,
            [sourceType, effectiveFromTimestamp, effectiveToTimestamp]
          );
          if (overlap.rows.length) throw new Error('OVERLAPPING_ENABLED_COMMISSION_RULE');
        }
        const inserted = await client.query(
          `INSERT INTO commission_rules (id,source_type,enabled,calculation_method,fixed_amount_etb,percentage_rate,eligible_roles,effective_from,effective_to,created_by,updated_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$10)
           RETURNING id,source_type,enabled,calculation_method,fixed_amount_etb,percentage_rate,eligible_roles,effective_from,effective_to,created_by,updated_by,created_at,updated_at`,
          [id, sourceType, body.enabled === true, method, amount === null ? null : (amount / 100).toFixed(2), rate, JSON.stringify(roles), effectiveFromTimestamp, effectiveToTimestamp, auth.user.id]
        );
        await client.query('INSERT INTO commission_audit_events (id,actor_id,action,entity_type,entity_id,metadata) VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
          [randomUUID(), auth.user.id, 'rule_created', 'rule', id, JSON.stringify({ source_type: sourceType, calculation_method: method })]);
        return inserted.rows[0];
      });
      return res.status(201).json({ rule });
    } catch (error) {
      if ((error as Error).message === 'OVERLAPPING_ENABLED_COMMISSION_RULE') return fail(res, 409, 'OVERLAPPING_ENABLED_COMMISSION_RULE');
      return fail(res, 503, 'COMMISSION_DATABASE_UNAVAILABLE');
    }
  });

  // Rules are versioned: disable an old rule and create a new effective-dated rule.
  // Existing earning rows retain their immutable rule snapshot.
  router.post('/rules/:id/disable', async (req: CommissionRequest, res) => {
    const auth = ruleAdminActor(req, res); if (!auth) return;
    if (!validText(req.params.id)) return fail(res,400,'INVALID_COMMISSION_RULE_ID');
    try {
      const rule = await deps.withTransaction(async (client) => {
        const updated = await client.query(
          `UPDATE commission_rules SET enabled=false,updated_by=$2,updated_at=now()
           WHERE id=$1 AND enabled=true
           RETURNING id,source_type,enabled,calculation_method,fixed_amount_etb,percentage_rate,eligible_roles,effective_from,effective_to,updated_by,updated_at`,
          [req.params.id,auth.user.id]
        );
        if (!updated.rows[0]) return null;
        await client.query('INSERT INTO commission_audit_events (id,actor_id,action,entity_type,entity_id,metadata) VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
          [randomUUID(),auth.user.id,'rule_disabled','rule',req.params.id,'{}']);
        return updated.rows[0];
      });
      if (!rule) return fail(res,409,'COMMISSION_RULE_NOT_ENABLED');
      return res.json({ rule });
    } catch { return fail(res,503,'COMMISSION_DATABASE_UNAVAILABLE'); }
  });

  // Close a rule's effective window without disabling it, preserving eligibility for
  // already-recorded events that occurred before the closing timestamp.
  router.post('/rules/:id/close', async (req: CommissionRequest, res) => {
    const auth = ruleAdminActor(req, res); if (!auth) return;
    const effectiveTo = (req.body ?? {}).effective_to;
    if (!validDate(effectiveTo)) return fail(res,400,'INVALID_RULE_END_DATE');
    const effectiveToTimestamp = utcMidnight(effectiveTo);
    try {
      const rule = await deps.withTransaction(async (client) => {
        const updated = await client.query(
          `UPDATE commission_rules SET effective_to=$2,updated_by=$3,updated_at=now()
           WHERE id=$1 AND enabled=true AND effective_to IS NULL AND effective_from < $2::timestamptz
           RETURNING id,source_type,enabled,calculation_method,fixed_amount_etb,percentage_rate,eligible_roles,effective_from,effective_to,updated_by,updated_at`,
          [req.params.id,effectiveToTimestamp,auth.user.id]
        );
        if (!updated.rows[0]) return null;
        await client.query('INSERT INTO commission_audit_events (id,actor_id,action,entity_type,entity_id,metadata) VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
          [randomUUID(),auth.user.id,'rule_effective_window_closed','rule',req.params.id,JSON.stringify({ effective_to:effectiveTo })]);
        return updated.rows[0];
      });
      if (!rule) return fail(res,409,'COMMISSION_RULE_NOT_CLOSABLE');
      return res.json({ rule });
    } catch { return fail(res,503,'COMMISSION_DATABASE_UNAVAILABLE'); }
  });

  // Source events are entered as pending; only Finance/Admin can verify them.
  router.post('/events', async (req: CommissionRequest, res) => {
    const auth = actor(req, res); if (!auth) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const sourceType = body.source_type;
    const sourceEventId = body.source_event_id;
    const studentId = body.student_id;
    const amount = cents(body.amount_etb);
    const eventDate = body.event_date;
    const evidenceReference = body.evidence_reference;
    const eventType = body.event_type;
    if (!['registration','performance'].includes(String(sourceType)) ||
        (sourceType === 'registration' && eventType !== 'new_enrollment') ||
        (sourceType === 'performance' && eventType !== 'monthly_performance') ||
        !validText(sourceEventId) || !validDate(eventDate) || !validText(evidenceReference, 500) ||
        (sourceType === 'registration' && !validText(studentId)) || amount === null || amount <= 0) {
      return fail(res, 400, 'INVALID_COMMISSION_SOURCE_EVENT');
    }
    const eventTimestamp = utcMidnight(eventDate as string);
    const id = randomUUID();
    try {
      const event = await deps.withTransaction(async (client) => {
        const inserted = await client.query(
          `INSERT INTO commission_source_events (id,source_type,source_event_id,student_id,event_at,evidence_reference,verified_amount_etb,status,metadata)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8::jsonb)
           RETURNING id,source_type,source_event_id,student_id,event_at,evidence_reference,verified_amount_etb,currency,status,created_at`,
          [id, sourceType, sourceEventId, studentId ?? null, eventTimestamp, evidenceReference, (amount / 100).toFixed(2), JSON.stringify({ entered_by: auth.user.id, event_type: eventType })]
        );
        await client.query('INSERT INTO commission_audit_events (id,actor_id,action,entity_type,entity_id,metadata) VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
          [randomUUID(), auth.user.id, 'source_event_created', 'source_event', id, JSON.stringify({ source_type: sourceType })]);
        return inserted.rows[0];
      });
      return res.status(201).json({ event });
    } catch (error) {
      if ((error as { code?: string })?.code === '23505') return fail(res, 409, 'DUPLICATE_SOURCE_EVENT');
      return fail(res, 503, 'COMMISSION_DATABASE_UNAVAILABLE');
    }
  });

  // Correct an event before any earning batch exists. A verified event is returned
  // to pending so Finance must verify the corrected evidence again.
  router.post('/events/:id/correct', async (req: CommissionRequest, res) => {
    const auth = actor(req,res); if (!auth) return;
    const body = (req.body ?? {}) as Record<string,unknown>;
    const eventDate = body.event_date;
    const evidenceReference = body.evidence_reference;
    const amount = cents(body.amount_etb);
    const studentId = body.student_id;
    const reason = body.reason;
    if (!validDate(eventDate) || !validText(evidenceReference,500) || amount === null || amount <= 0 ||
        !validText(reason,1000) ||
        (studentId !== null && studentId !== undefined && !validText(studentId))) {
      return fail(res,400,'INVALID_SOURCE_EVENT_CORRECTION');
    }
    const eventTimestamp=utcMidnight(eventDate);
    try {
      const event=await deps.withTransaction(async (client)=>{
        const locked=await client.query(
          'SELECT * FROM commission_source_events WHERE id=$1 FOR UPDATE',
          [req.params.id]
        );
        const current=locked.rows[0];
        if(!current || !['pending','verified','cancelled'].includes(String(current.status))) {
          throw new Error('SOURCE_EVENT_NOT_CORRECTABLE');
        }
        const currentAmount=cents(current.verified_amount_etb);
        if(current.status==='verified' && currentAmount !== null && amount < currentAmount) {
          throw new Error('VERIFIED_AMOUNT_DECREASE_REQUIRES_REFUND_RECONCILIATION');
        }
        const earnings=await client.query(
          'SELECT id,status FROM commission_earnings WHERE source_event_id=$1 LIMIT 1',
          [req.params.id]
        );
        if(earnings.rows.length) throw new Error('USE_COMMISSION_ADJUSTMENT_FOR_EXISTING_EARNINGS');
        if(current.source_type==='registration' && !validText(studentId)) {
          throw new Error('STUDENT_ID_REQUIRED_FOR_REGISTRATION');
        }
        const updated=await client.query(
          `UPDATE commission_source_events
           SET event_at=$2,evidence_reference=$3,verified_amount_etb=$4,student_id=$5,
               status='pending',verified_by=NULL,verified_at=NULL
           WHERE id=$1 AND status IN ('pending','verified','cancelled')
           RETURNING id,source_type,source_event_id,student_id,event_at,evidence_reference,
                     verified_amount_etb,currency,status,verified_by,verified_at,created_at`,
          [req.params.id,eventTimestamp,evidenceReference,(amount/100).toFixed(2),studentId ?? null]
        );
        if(!updated.rows[0]) throw new Error('SOURCE_EVENT_NOT_CORRECTABLE');
        await client.query(
          'INSERT INTO commission_audit_events (id,actor_id,action,entity_type,entity_id,metadata) VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
          [randomUUID(),auth.user.id,'source_event_corrected','source_event',req.params.id,JSON.stringify({
            reason,
            previous_status:current.status,
            previous_event_at:current.event_at,
            new_event_at:eventTimestamp,
            previous_evidence_reference:current.evidence_reference,
            new_evidence_reference:evidenceReference,
            previous_amount_etb:current.verified_amount_etb,
            new_amount_etb:(amount/100).toFixed(2),
            previous_student_id:current.student_id ?? null,
            new_student_id:studentId ?? null,
            previous_verified_by:current.verified_by ?? null,
            previous_verified_at:current.verified_at ?? null,
          })]
        );
        return updated.rows[0];
      });
      return res.json({event});
    } catch(error) {
      const code=(error as Error).message;
      if(['SOURCE_EVENT_NOT_CORRECTABLE','USE_COMMISSION_ADJUSTMENT_FOR_EXISTING_EARNINGS','STUDENT_ID_REQUIRED_FOR_REGISTRATION','VERIFIED_AMOUNT_DECREASE_REQUIRES_REFUND_RECONCILIATION'].includes(code)) {
        return fail(res,409,code);
      }
      return fail(res,503,'COMMISSION_DATABASE_UNAVAILABLE');
    }
  });

  // Finance/Admin may revise a verified source amount before earning approval.
  // This recalculates pending earnings and preserves the previous amount in the audit trail.
  router.post('/events/:id/adjust-verified-amount', async (req: CommissionRequest, res) => {
    const auth = actor(req, res); if (!auth) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const nextAmount = cents(body.amount_etb);
    const reason = body.reason;
    if (nextAmount === null || !validText(reason,1000)) return fail(res,400,'INVALID_SOURCE_AMOUNT_ADJUSTMENT');
    try {
      const result = await deps.withTransaction(async (client) => {
        const eventResult = await client.query(
          'SELECT * FROM commission_source_events WHERE id=$1 FOR UPDATE',
          [req.params.id]
        );
        const event = eventResult.rows[0];
        if (!event || event.status !== 'verified') throw new Error('SOURCE_EVENT_NOT_VERIFIED');
        const previousAmount = cents(event.verified_amount_etb);
        if (previousAmount === null || nextAmount > previousAmount) throw new Error('COMMISSION_EVENT_AMOUNT_CANNOT_INCREASE');

        const earningsResult = await client.query(
          `SELECT id,rule_id,employee_id,share_basis_points,rule_snapshot,event_snapshot,status
           FROM commission_earnings
           WHERE source_event_id=$1
           ORDER BY employee_id,id
           FOR UPDATE`,
          [req.params.id]
        );
        const earnings = earningsResult.rows;
        if (earnings.some((earning) => ['approved','settled','adjustment_required'].includes(String(earning.status)))) {
          throw new Error('USE_COMMISSION_ADJUSTMENT_FOR_APPROVED_EARNINGS');
        }
        if (nextAmount > 0 && earnings.some((earning) => earning.status !== 'pending_review')) {
          throw new Error('EARNING_REVIEW_ALREADY_STARTED');
        }
        const pending = earnings.filter((earning) => earning.status === 'pending_review');
        if (nextAmount > 0 && nextAmount < previousAmount && earnings.length === 0) {
          const activeRule = await client.query(
            `SELECT calculation_method
             FROM commission_rules
             WHERE source_type=$1 AND enabled=true
               AND effective_from <= $2
               AND (effective_to IS NULL OR effective_to > $2)
             ORDER BY effective_from DESC
             LIMIT 1
             FOR SHARE`,
            [event.source_type,event.event_at]
          );
          if (!activeRule.rows[0]) throw new Error('NO_ACTIVE_COMMISSION_RULE');
          if (activeRule.rows[0].calculation_method === 'fixed_etb') {
            throw new Error('FIXED_COMMISSION_REFUND_POLICY_UNDEFINED');
          }
        }
        let pendingRuleSnapshot: Record<string, unknown> | null = null;
        let pendingTotalCommission: number | null = null;
        if (pending.length > 0) {
          const snapshot = pending[0].rule_snapshot as Record<string, unknown> | null;
          if (!snapshot || !['fixed_etb','percentage'].includes(String(snapshot.calculation_method))) {
            throw new Error('COMMISSION_RULE_SNAPSHOT_INVALID');
          }
          if (nextAmount > 0 && snapshot.calculation_method === 'fixed_etb') {
            throw new Error('FIXED_COMMISSION_REFUND_POLICY_UNDEFINED');
          }
          if (pending.some((earning) => String((earning.rule_snapshot as Record<string, unknown> | null)?.id) !== String(snapshot.id))) {
            throw new Error('COMMISSION_RULE_SNAPSHOT_INVALID');
          }
          pendingTotalCommission = nextAmount === 0 ? 0 : snapshot.calculation_method === 'fixed_etb'
            ? cents(snapshot.fixed_amount_etb)
            : Number.isFinite(Number(snapshot.percentage_rate))
              ? Math.round(nextAmount * Number(snapshot.percentage_rate) / 100)
              : null;
          if (pendingTotalCommission === null) throw new Error('COMMISSION_RULE_SNAPSHOT_INVALID');
          pendingRuleSnapshot = snapshot;
        }

        // Validate the entire reconciliation before the first write; the transaction
        // then changes the source and all pending earnings as one atomic unit.
        const updatedEvent = await client.query(
          `UPDATE commission_source_events
           SET verified_amount_etb=$2,status=$3
           WHERE id=$1
           RETURNING id,source_type,source_event_id,student_id,event_at,evidence_reference,
                     verified_amount_etb,currency,status,verified_by,verified_at`,
          [req.params.id,(nextAmount/100).toFixed(2),nextAmount === 0 ? 'reversed' : 'verified']
        );

        if (pending.length > 0 && pendingRuleSnapshot) {
          const snapshot = pendingRuleSnapshot;
          const totalCommission = pendingTotalCommission as number;
          let allocated = 0;
          for (let index = 0; index < pending.length; index += 1) {
            const earning = pending[index];
            const share = index === pending.length - 1
              ? totalCommission - allocated
              : Math.floor(totalCommission * Number(earning.share_basis_points) / 10000);
            allocated += share;
            const priorSnapshot = earning.event_snapshot && typeof earning.event_snapshot === 'object'
              ? earning.event_snapshot
              : {};
            const nextSnapshot = {
              ...priorSnapshot,
              verified_amount_etb: (nextAmount/100).toFixed(2),
              amount_adjusted_at: new Date().toISOString(),
              amount_adjusted_by: auth.user.id,
              amount_adjustment_reason: reason,
            };
            if (nextAmount === 0) {
              await client.query(
                `UPDATE commission_earnings
                 SET eligible_base_etb=$2,calculated_amount_etb=$3,status='rejected',
                     reviewed_by=$4,reviewed_at=now(),review_reason=$5,
                     event_snapshot=$6::jsonb,updated_at=now()
                 WHERE id=$1 AND status='pending_review'`,
                [earning.id,(nextAmount/100).toFixed(2),(share/100).toFixed(2),auth.user.id,
                 `Source payment fully refunded before commission approval: ${reason}`,JSON.stringify(nextSnapshot)]
              );
            } else {
              await client.query(
                `UPDATE commission_earnings
                 SET eligible_base_etb=$2,calculated_amount_etb=$3,
                     event_snapshot=$4::jsonb,updated_at=now()
                 WHERE id=$1 AND status='pending_review'`,
                [earning.id,(nextAmount/100).toFixed(2),(share/100).toFixed(2),JSON.stringify(nextSnapshot)]
              );
            }
          }
        }

        await client.query(
          'INSERT INTO commission_audit_events (id,actor_id,action,entity_type,entity_id,metadata) VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
          [randomUUID(),auth.user.id,nextAmount === 0 ? 'source_event_fully_refunded_before_approval' : 'source_event_amount_adjusted',
           'source_event',req.params.id,JSON.stringify({
             previous_amount_etb: previousAmount / 100,
             new_amount_etb: nextAmount / 100,
             reason,
             pending_earnings_recalculated: pending.length,
             pending_earnings_rejected: nextAmount === 0 ? pending.length : 0,
           })]
        );
        return { event: updatedEvent.rows[0], earnings_recalculated: pending.length };
      });
      return res.json(result);
    } catch (error) {
      const code = (error as Error).message;
      if (['SOURCE_EVENT_NOT_VERIFIED','COMMISSION_EVENT_AMOUNT_CANNOT_INCREASE','USE_COMMISSION_ADJUSTMENT_FOR_APPROVED_EARNINGS','COMMISSION_RULE_SNAPSHOT_INVALID','EARNING_REVIEW_ALREADY_STARTED','FIXED_COMMISSION_REFUND_POLICY_UNDEFINED','NO_ACTIVE_COMMISSION_RULE'].includes(code)) {
        return fail(res,409,code);
      }
      return fail(res,503,'COMMISSION_DATABASE_UNAVAILABLE');
    }
  });

  router.post('/events/:id/verify', async (req: CommissionRequest, res) => {
    const auth = actor(req, res); if (!auth) return;
    try {
      const event = await deps.withTransaction(async (client) => {
        const updated = await client.query(
          `UPDATE commission_source_events SET status='verified',verified_by=$2,verified_at=now()
           WHERE id=$1 AND status='pending' RETURNING id,source_type,source_event_id,student_id,verified_amount_etb,status,verified_by,verified_at`,
          [req.params.id, auth.user.id]
        );
        if (!updated.rows[0]) return null;
        await client.query('INSERT INTO commission_audit_events (id,actor_id,action,entity_type,entity_id,metadata) VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
          [randomUUID(), auth.user.id, 'source_event_verified', 'source_event', req.params.id, '{}']);
        return updated.rows[0];
      });
      if (!event) return fail(res, 409, 'SOURCE_EVENT_NOT_PENDING');
      return res.json({ event });
    } catch { return fail(res, 503, 'COMMISSION_DATABASE_UNAVAILABLE'); }
  });

  router.post('/events/:id/cancel', async (req: CommissionRequest, res) => {
    const auth = actor(req, res); if (!auth) return;
    const reason = (req.body ?? {}).reason;
    if (!validText(reason,1000)) return fail(res,400,'CANCELLATION_REASON_REQUIRED');
    try {
      const event = await deps.withTransaction(async (client) => {
        const updated = await client.query(
          `UPDATE commission_source_events SET status='cancelled'
           WHERE id=$1 AND status='pending'
           RETURNING id,source_type,source_event_id,status`,
          [req.params.id]
        );
        if (!updated.rows[0]) return null;
        await client.query('INSERT INTO commission_audit_events (id,actor_id,action,entity_type,entity_id,metadata) VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
          [randomUUID(),auth.user.id,'source_event_cancelled','source_event',req.params.id,JSON.stringify({ reason })]);
        return updated.rows[0];
      });
      if (!event) return fail(res,409,'SOURCE_EVENT_NOT_PENDING');
      return res.json({ event });
    } catch { return fail(res,503,'COMMISSION_DATABASE_UNAVAILABLE'); }
  });

  router.post('/events/:id/reverse', async (req: CommissionRequest, res) => {
    const auth = actor(req, res); if (!auth) return;
    const reason = (req.body ?? {}).reason;
    if (!validText(reason,1000)) return fail(res,400,'REVERSAL_REASON_REQUIRED');
    try {
      const event = await deps.withTransaction(async (client) => {
        const locked = await client.query('SELECT id,status FROM commission_source_events WHERE id=$1 FOR UPDATE',[req.params.id]);
        if (!locked.rows[0] || locked.rows[0].status !== 'verified') return null;
        const earnings = await client.query('SELECT id FROM commission_earnings WHERE source_event_id=$1 LIMIT 1',[req.params.id]);
        if (earnings.rows.length) throw new Error('USE_COMMISSION_ADJUSTMENT_FOR_EXISTING_EARNINGS');
        const updated = await client.query(
          `UPDATE commission_source_events SET status='reversed'
           WHERE id=$1 AND status='verified'
           RETURNING id,source_type,source_event_id,status`,
          [req.params.id]
        );
        if (!updated.rows[0]) return null;
        await client.query('INSERT INTO commission_audit_events (id,actor_id,action,entity_type,entity_id,metadata) VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
          [randomUUID(),auth.user.id,'source_event_reversed','source_event',req.params.id,JSON.stringify({ reason })]);
        return updated.rows[0];
      });
      if (!event) return fail(res,409,'SOURCE_EVENT_NOT_VERIFIED');
      return res.json({ event });
    } catch (error) {
      if ((error as Error).message === 'USE_COMMISSION_ADJUSTMENT_FOR_EXISTING_EARNINGS') return fail(res,409,'USE_COMMISSION_ADJUSTMENT_FOR_EXISTING_EARNINGS');
      return fail(res,503,'COMMISSION_DATABASE_UNAVAILABLE');
    }
  });

  // Contributor identity/date evidence is captured by privileged Finance/Admin.
  // It is not self-service and never grants a staff member access to another person's record.
  router.post('/events/:id/earnings', async (req: CommissionRequest, res) => {
    const auth = actor(req, res); if (!auth) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const ruleId = body.rule_id;
    const contributors = body.contributors;
    if (!validText(ruleId) || !Array.isArray(contributors) || contributors.length === 0 || contributors.length > 30) {
      return fail(res, 400, 'INVALID_COMMISSION_CONTRIBUTORS');
    }
    const parsed: Contributor[] = [];
    const seen = new Set<string>();
    let totalShare = 0;
    for (const raw of contributors) {
      if (!raw || typeof raw !== 'object') return fail(res, 400, 'INVALID_COMMISSION_CONTRIBUTOR');
      const c = raw as Record<string, unknown>;
      if (!validText(c.employee_id) || seen.has(c.employee_id) || !validText(c.role_assignment_id) || !validText(c.contribution_evidence, 1000) ||
          !Number.isInteger(c.share_basis_points) || Number(c.share_basis_points) < 1 || Number(c.share_basis_points) > 10000) {
        return fail(res, 400, 'INVALID_COMMISSION_CONTRIBUTOR');
      }
      seen.add(c.employee_id); totalShare += Number(c.share_basis_points);
      parsed.push({ employee_id: c.employee_id, role_assignment_id: c.role_assignment_id, contribution_evidence: c.contribution_evidence,
        share_basis_points: Number(c.share_basis_points) });
    }
    if (totalShare !== 10000) return fail(res, 400, 'CONTRIBUTOR_SHARES_MUST_TOTAL_10000');
    // Stable employee ordering keeps per-contributor cent rounding identical on initial calculation and refund recalculation.
    parsed.sort((left, right) => left.employee_id.localeCompare(right.employee_id));
    try {
      const earnings = await deps.withTransaction(async (client) => {
        const eventResult = await client.query('SELECT * FROM commission_source_events WHERE id=$1 FOR UPDATE', [req.params.id]);
        const event = eventResult.rows[0];
        if (!event || event.status !== 'verified') throw new Error('SOURCE_EVENT_NOT_VERIFIED');
        const existingEarnings = await client.query(
          'SELECT id FROM commission_earnings WHERE source_event_id=$1 LIMIT 1',
          [req.params.id]
        );
        if (existingEarnings.rows.length) throw new Error('COMMISSION_EARNINGS_ALREADY_EXIST');
        const ruleResult = await client.query('SELECT * FROM commission_rules WHERE id=$1 FOR SHARE', [ruleId]);
        const rule = ruleResult.rows[0];
        if (!rule || !rule.enabled || rule.source_type !== event.source_type ||
            new Date(rule.effective_from).getTime() > new Date(event.event_at).getTime() ||
            (rule.effective_to && new Date(rule.effective_to).getTime() <= new Date(event.event_at).getTime())) throw new Error('NO_ACTIVE_COMMISSION_RULE');
        const eligibleRoles = Array.isArray(rule.eligible_roles) ? rule.eligible_roles : [];
        const eventDate = new Date(event.event_at).toISOString().slice(0, 10);
        const contributorsWithEmployment: Array<Contributor & {
          role: Role;
          role_assignment_id: string;
          role_effective_from: string;
          role_effective_to: string | null;
          role_evidence_reference: string;
          employment_start_date: string;
          employment_end_date: string | null;
          employment_status: string;
        }> = [];
        for (const contributor of parsed) {
          const employmentResult = await client.query(
            `SELECT e.employment_start_date::text AS employment_start_date,
                    e.employment_end_date::text AS employment_end_date,
                    e.employment_status,r.role,r.id AS role_assignment_id,
                    r.effective_from::text AS role_effective_from,
                    r.effective_to::text AS role_effective_to,
                    r.evidence_reference AS role_evidence_reference
             FROM staff_employment_records e
             JOIN app_accounts account ON account.id=e.employee_id
             JOIN staff_role_assignments r ON r.employee_id=e.employee_id
             WHERE e.employee_id=$1 AND r.role = ANY($2::text[])
               AND r.id=$3
               AND r.effective_from <= $4::date
               AND (r.effective_to IS NULL OR r.effective_to > $4::date)
             LIMIT 1
             FOR SHARE OF e, account, r`,
            [contributor.employee_id, eligibleRoles, contributor.role_assignment_id, eventDate]
          );
          const employment = employmentResult.rows[0];
          if (!employment || !validDate(employment.employment_start_date) ||
              (employment.employment_end_date !== null && !validDate(employment.employment_end_date)) ||
              !validDate(employment.role_effective_from) ||
              (employment.role_effective_to !== null && !validDate(employment.role_effective_to)) ||
              employment.employment_start_date > eventDate ||
              (employment.employment_end_date && eventDate > employment.employment_end_date)) {
            throw new Error('CONTRIBUTOR_NOT_ELIGIBLE');
          }
          contributorsWithEmployment.push({
            ...contributor,
            role: employment.role as Role,
            role_assignment_id: employment.role_assignment_id,
            role_effective_from: employment.role_effective_from,
            role_effective_to: employment.role_effective_to ?? null,
            role_evidence_reference: employment.role_evidence_reference,
            employment_start_date: employment.employment_start_date,
            employment_end_date: employment.employment_end_date ?? null,
            employment_status: employment.employment_status,
          });
        }
        const eventType = event.metadata?.event_type;
        if ((event.source_type === 'registration' && eventType !== 'new_enrollment') ||
            (event.source_type === 'performance' && eventType !== 'monthly_performance') ||
            (event.source_type === 'registration' && (!event.student_id || !event.source_event_id))) throw new Error('INVALID_QUALIFYING_EVENT');
        const baseCents = cents(event.verified_amount_etb);
        if (baseCents === null || baseCents <= 0) throw new Error('INVALID_VERIFIED_AMOUNT');
        const totalCents = rule.calculation_method === 'fixed_etb'
          ? cents(rule.fixed_amount_etb)
          : Math.round(baseCents * Number(rule.percentage_rate) / 100);
        if (totalCents === null) throw new Error('INVALID_RULE_AMOUNT');
        const created = [];
        let allocated = 0;
        for (let i=0; i<contributorsWithEmployment.length; i++) {
          const c = contributorsWithEmployment[i];
          const share = i === contributorsWithEmployment.length - 1 ? totalCents - allocated : Math.floor(totalCents * c.share_basis_points / 10000);
          allocated += share;
          const id = randomUUID();
          const idempotencyKey = `commission:${event.id}:${rule.id}:${c.employee_id}`;
          const row = await client.query(
            `INSERT INTO commission_earnings (id,source_event_id,rule_id,employee_id,employee_role,contribution_evidence,eligible_base_etb,calculated_amount_etb,share_basis_points,idempotency_key,rule_snapshot,event_snapshot,employment_snapshot,created_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13::jsonb,$14)
             ON CONFLICT (idempotency_key) DO NOTHING RETURNING id,employee_id,employee_role,eligible_base_etb,calculated_amount_etb,share_basis_points,status`,
            [id,event.id,rule.id,c.employee_id,c.role,c.contribution_evidence,(baseCents/100).toFixed(2),(share/100).toFixed(2),c.share_basis_points,idempotencyKey,
             JSON.stringify({ id:rule.id,source_type:rule.source_type,calculation_method:rule.calculation_method,fixed_amount_etb:rule.fixed_amount_etb,percentage_rate:rule.percentage_rate,eligible_roles:eligibleRoles,effective_from:rule.effective_from,effective_to:rule.effective_to }),
             JSON.stringify({ id:event.id,source_type:event.source_type,source_event_id:event.source_event_id,student_id:event.student_id,event_at:event.event_at,evidence_reference:event.evidence_reference,verified_amount_etb:event.verified_amount_etb,verified_by:event.verified_by,verified_at:event.verified_at,metadata:event.metadata }),
             JSON.stringify({ employee_id:c.employee_id,role:c.role,role_assignment_id:c.role_assignment_id,role_effective_from:c.role_effective_from,role_effective_to:c.role_effective_to,role_evidence_reference:c.role_evidence_reference,employment_start_date:c.employment_start_date,employment_end_date:c.employment_end_date,employment_status:c.employment_status,eligibility_event_date:eventDate }),auth.user.id]
          );
          if (row.rows[0]) created.push(row.rows[0]);
        }
        if (created.length !== contributorsWithEmployment.length) throw new Error('COMMISSION_EARNINGS_ALREADY_EXIST');
        await client.query('INSERT INTO commission_audit_events (id,actor_id,action,entity_type,entity_id,metadata) VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
          [randomUUID(),auth.user.id,'earnings_created','source_event',event.id,JSON.stringify({ rule_id:rule.id, contributors:parsed.length })]);
        return created;
      });
      return res.status(201).json({ earnings });
    } catch (error) {
      const code = (error as Error).message;
      if (['SOURCE_EVENT_NOT_VERIFIED','NO_ACTIVE_COMMISSION_RULE','CONTRIBUTOR_NOT_ELIGIBLE','INVALID_ENROLLMENT_EVENT','INVALID_QUALIFYING_EVENT','INVALID_VERIFIED_AMOUNT','INVALID_RULE_AMOUNT','COMMISSION_EARNINGS_ALREADY_EXIST'].includes(code)) {
        return fail(res, 409, code);
      }
      return fail(res, 503, 'COMMISSION_DATABASE_UNAVAILABLE');
    }
  });

  router.post('/earnings/:id/review', async (req: CommissionRequest, res) => {
    const auth = actor(req, res); if (!auth) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!['approved','rejected'].includes(String(body.decision)) || !validText(body.reason, 1000)) return fail(res, 400, 'INVALID_COMMISSION_REVIEW');
    try {
      const earning = await deps.withTransaction(async (client) => {
        const result = await client.query(
          `UPDATE commission_earnings SET status=$2,reviewed_by=$3,reviewed_at=now(),review_reason=$4,updated_at=now()
           WHERE id=$1 AND status='pending_review' RETURNING id,status,reviewed_by,reviewed_at,review_reason`,
          [req.params.id,body.decision,auth.user.id,body.reason]
        );
        if (!result.rows[0]) return null;
        await client.query('INSERT INTO commission_audit_events (id,actor_id,action,entity_type,entity_id,metadata) VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
          [randomUUID(),auth.user.id,'earning_'+String(body.decision),'earning',req.params.id,JSON.stringify({ reason:body.reason })]);
        return result.rows[0];
      });
      if (!earning) return fail(res, 409, 'EARNING_NOT_PENDING_REVIEW');
      return res.json({ earning });
    } catch { return fail(res, 503, 'COMMISSION_DATABASE_UNAVAILABLE'); }
  });

  router.get('/adjustments', async (req: CommissionRequest, res) => {
    const user = req.authUser, role = req.activeRole;
    if (!user || !role || !user.is_active) return fail(res,401,'UNAUTHENTICATED');
    const scope = resolveCommissionReadScope(role,user.id);
    if (!scope.allowed) return fail(res,403,'FORBIDDEN');
    try {
      const adjustments = await deps.withTransaction(async (client) => {
        const query = scope.scope === 'all'
          ? await client.query(
              `SELECT a.id,a.earning_id,a.adjustment_type,a.amount_etb,a.reason,a.evidence_reference,
                      a.requested_by,a.approved_by,a.approved_at,a.created_at,
                      e.employee_id,e.employee_role,e.calculated_amount_etb
               FROM commission_adjustments a
               JOIN commission_earnings e ON e.id=a.earning_id
               ORDER BY a.created_at DESC LIMIT 500`
            )
          : await client.query(
              `SELECT a.id,a.earning_id,a.adjustment_type,a.amount_etb,a.reason,a.evidence_reference,
                      a.requested_by,a.approved_by,a.approved_at,a.created_at,
                      e.employee_id,e.employee_role,e.calculated_amount_etb
               FROM commission_adjustments a
               JOIN commission_earnings e ON e.id=a.earning_id
               WHERE e.employee_id=$1
               ORDER BY a.created_at DESC LIMIT 500`,
              [scope.employeeId]
            );
        return query.rows;
      });
      const canManage = canManageCommissionRecords(role);
      return res.json({
        adjustments: adjustments.map((item) => ({
          ...item,
          can_approve: canManage && item.requested_by !== user.id && !item.approved_by,
        })),
        scope: scope.scope,
      });
    } catch { return fail(res,503,'COMMISSION_DATABASE_UNAVAILABLE'); }
  });

  router.post('/adjustments', async (req: CommissionRequest, res) => {
    const user = req.authUser, role = req.activeRole;
    if (!user || !role || !user.is_active) return fail(res,401,'UNAUTHENTICATED');
    const canManage = canManageCommissionRecords(role);
    const scope = resolveCommissionReadScope(role,user.id);
    if (!scope.allowed) return fail(res,403,'FORBIDDEN');
    const body = (req.body ?? {}) as Record<string, unknown>;
    const amount = cents(body.amount_etb);
    const adjustmentType = String(body.adjustment_type);
    const accountingDirection = body.accounting_direction;
    if (!validText(body.earning_id) || !['commission_increase','commission_decrease','refund','accounting'].includes(adjustmentType) ||
        amount === null || amount <= 0 || !validText(body.reason,1000) ||
        (adjustmentType === 'accounting' && accountingDirection !== 'increase' && accountingDirection !== 'decrease') ||
        (adjustmentType !== 'accounting' && accountingDirection !== undefined && accountingDirection !== null)) {
      return fail(res,400,'INVALID_COMMISSION_ADJUSTMENT');
    }
    if (!canManage && !['commission_increase','accounting'].includes(String(body.adjustment_type))) {
      return fail(res,403,'FORBIDDEN');
    }
    const id = randomUUID();
    try {
      const adjustment = await deps.withTransaction(async (client) => {
        const earning = await client.query('SELECT id,employee_id,status FROM commission_earnings WHERE id=$1 FOR UPDATE',[body.earning_id]);
        const target = earning.rows[0];
        if (!target || !['approved','settled'].includes(target.status)) throw new Error('EARNING_NOT_APPROVED');
        if (!canManage && target.employee_id !== user.id) throw new Error('FORBIDDEN');
        const inserted = await client.query(
          `INSERT INTO commission_adjustments (id,earning_id,adjustment_type,amount_etb,reason,evidence_reference,requested_by,accounting_direction)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,earning_id,adjustment_type,amount_etb,reason,evidence_reference,requested_by,accounting_direction,approved_by,approved_at,created_at`,
          [id,body.earning_id,adjustmentType,(amount/100).toFixed(2),body.reason,validText(body.evidence_reference,500)?body.evidence_reference:null,user.id,adjustmentType === 'accounting' ? accountingDirection : null]
        );
        await client.query('INSERT INTO commission_audit_events (id,actor_id,action,entity_type,entity_id,metadata) VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
          [randomUUID(),user.id,'adjustment_requested','adjustment',id,JSON.stringify({ earning_id:body.earning_id,amount_etb:amount/100,accounting_direction:adjustmentType === 'accounting' ? accountingDirection : null,requester_scope:canManage?'management':'own' })]);
        return inserted.rows[0];
      });
      return res.status(201).json({ adjustment });
    } catch (error) {
      if ((error as Error).message === 'EARNING_NOT_APPROVED') return fail(res,409,'EARNING_NOT_APPROVED');
      if ((error as Error).message === 'FORBIDDEN') return fail(res,403,'FORBIDDEN');
      return fail(res,503,'COMMISSION_DATABASE_UNAVAILABLE');
    }
  });

  router.post('/adjustments/:id/approve', async (req: CommissionRequest, res) => {
    const auth = actor(req, res); if (!auth) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!validText(body.reason,1000)) return fail(res,400,'APPROVAL_REASON_REQUIRED');
    try {
      const adjustment = await deps.withTransaction(async (client) => {
        const pending = await client.query(
          `SELECT a.id,a.earning_id,a.adjustment_type,a.amount_etb,a.accounting_direction,a.reason,a.requested_by,e.calculated_amount_etb
           FROM commission_adjustments a
           JOIN commission_earnings e ON e.id=a.earning_id
           WHERE a.id=$1 AND a.approved_by IS NULL
           FOR UPDATE OF a,e`,
          [req.params.id]
        );
        const item = pending.rows[0];
        if (!item || item.requested_by === auth.user.id) return null;
        if (item.adjustment_type === 'refund' || item.adjustment_type === 'commission_decrease') {
          const prior = await client.query(
            `SELECT COALESCE(SUM(amount_etb),0)::numeric AS refunded
             FROM commission_adjustments
             WHERE earning_id=$1 AND adjustment_type IN ('refund','commission_decrease') AND approved_by IS NOT NULL AND id<>$2`,
            [item.earning_id,item.id]
          );
          const remaining = Math.round((Number(item.calculated_amount_etb) - Number(prior.rows[0]?.refunded ?? 0)) * 100);
          if (Math.round(Number(item.amount_etb) * 100) > remaining) throw new Error(item.adjustment_type === 'refund' ? 'REFUND_EXCEEDS_REMAINING_COMMISSION' : 'DECREASE_EXCEEDS_REMAINING_COMMISSION');
        }
        const result = await client.query(
          `UPDATE commission_adjustments SET approved_by=$2,approved_at=now()
           WHERE id=$1 AND approved_by IS NULL AND requested_by<>$2
           RETURNING id,earning_id,adjustment_type,amount_etb,accounting_direction,reason,requested_by,approved_by,approved_at`,
          [req.params.id,auth.user.id]
        );
        if (!result.rows[0]) return null;
        await client.query('INSERT INTO commission_audit_events (id,actor_id,action,entity_type,entity_id,metadata) VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
          [randomUUID(),auth.user.id,'adjustment_approved','adjustment',req.params.id,JSON.stringify({ approval_reason:body.reason, adjustment_type:item.adjustment_type, accounting_direction:item.accounting_direction ?? null, amount_etb:Number(item.amount_etb) })]);
        return result.rows[0];
      });
      if (!adjustment) return fail(res,409,'ADJUSTMENT_NOT_APPROVABLE_OR_SELF_APPROVAL');
      return res.json({ adjustment });
    } catch (error) {
      if ((error as Error).message === 'REFUND_EXCEEDS_REMAINING_COMMISSION') return fail(res,409,'REFUND_EXCEEDS_REMAINING_COMMISSION');
      if ((error as Error).message === 'DECREASE_EXCEEDS_REMAINING_COMMISSION') return fail(res,409,'DECREASE_EXCEEDS_REMAINING_COMMISSION');
      return fail(res,503,'COMMISSION_DATABASE_UNAVAILABLE');
    }
  });

  return router;
}
