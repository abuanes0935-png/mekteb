import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch, formatDate, useToast } from '../lib/api.tsx';
import type { Role } from '../shared/types.ts';

type ReviewableCommission = {
  id: string;
  source_event_id: string;
  employee_id: string;
  employee_role: Role;
  contribution_evidence: string;
  calculated_amount_etb: string | number;
  share_basis_points: number;
  status: string;
  created_at: string;
  review_reason: string | null;
  rule_snapshot: {
    source_type?: 'registration' | 'performance';
    calculation_method?: 'fixed_etb' | 'percentage';
    fixed_amount_etb?: string | number | null;
    percentage_rate?: string | number | null;
    effective_from?: string;
    effective_to?: string | null;
  } | null;
  event_snapshot: {
    source_event_id?: string;
    evidence_reference?: string;
    verified_amount_etb?: string | number;
    verified_at?: string;
    verified_by?: string;
    student_id?: string | null;
    amount_adjusted_at?: string;
    amount_adjusted_by?: string;
    amount_adjustment_reason?: string;
  } | null;
  employment_snapshot: {
    role?: Role;
    role_assignment_id?: string;
    role_effective_from?: string;
    role_effective_to?: string | null;
    role_evidence_reference?: string;
    employment_start_date?: string;
    employment_end_date?: string | null;
    employment_status?: string;
    eligibility_event_date?: string;
  } | null;
};

export function CommissionReviewPanel({ role }: { role: Role }) {
  const toast = useToast();
  const [records, setRecords] = useState<ReviewableCommission[]>([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await apiFetch<{ records: ReviewableCommission[] }>('/api/commission/records', { role });
      setRecords(result.records ?? []);
      setUnavailable(false);
    } catch {
      setUnavailable(true);
    } finally {
      setLoading(false);
    }
  }, [role]);

  useEffect(() => { void load(); }, [load]);

  async function review(item: ReviewableCommission, decision: 'approved' | 'rejected') {
    const action = decision === 'approved' ? 'Approve' : 'Reject';
    const reason = window.prompt(`${action} commission earning ${item.id}. Enter the review reason:`);
    if (!reason?.trim()) return;
    setBusyId(item.id);
    try {
      await apiFetch(`/api/commission/earnings/${encodeURIComponent(item.id)}/review`, {
        method: 'POST', role, body: JSON.stringify({ decision, reason: reason.trim() }),
      });
      toast.success(decision === 'approved' ? 'Commission earning approved.' : 'Commission earning rejected.');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyId(null);
    }
  }

  const pending = records.filter((item) => item.status === 'pending_review');
  return (
    <section className="space-y-3 border-t border-border pt-5">
      <div>
        <h3 className="text-sm font-semibold text-foreground">Commission review and approval</h3>
        <p className="mt-1 text-xs text-muted-foreground">Finance/Admin review contribution, verified payment, rule snapshot, employment record and the effective-dated role assignment that applied on the event date. Approval or rejection is audited; already-reviewed earnings cannot be silently edited.</p>
      </div>
      {loading ? <p className="text-sm text-muted-foreground">Loading commission review queue…</p> : unavailable ? (
        <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">Commission review queue is unavailable.</p>
      ) : pending.length === 0 ? (
        <p className="text-sm text-muted-foreground">There are no pending commission earnings to review.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[1120px] text-left text-xs">
            <thead className="bg-muted text-muted-foreground"><tr><th className="p-3">Created</th><th className="p-3">Employee / role</th><th className="p-3">Event</th><th className="p-3">Share</th><th className="p-3">Amount ETB</th><th className="p-3">Contribution evidence</th><th className="p-3">Verified source</th><th className="p-3">Rule snapshot</th><th className="p-3">Employment evidence</th><th className="p-3">Decision</th></tr></thead>
            <tbody>
              {pending.map((item) => (
                <tr key={item.id} className="border-t border-border">
                  <td className="p-3">{formatDate(item.created_at)}</td>
                  <td className="p-3">{item.employee_id}<br /><span className="text-muted-foreground">{item.employee_role}</span></td>
                  <td className="p-3">{item.event_snapshot?.source_event_id ?? item.source_event_id}</td>
                  <td className="p-3">{(item.share_basis_points / 100).toFixed(2)}%</td>
                  <td className="p-3">{Number(item.calculated_amount_etb).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                  <td className="p-3">{item.contribution_evidence}</td>
                  <td className="p-3">{item.event_snapshot?.evidence_reference ?? 'Not available'}<br /><span className="text-muted-foreground">Received: {Number(item.event_snapshot?.verified_amount_etb ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ETB · {item.event_snapshot?.verified_at ? formatDate(item.event_snapshot.verified_at) : '—'}<br />Verified by: {item.event_snapshot?.verified_by ?? '—'} · Student: {item.event_snapshot?.student_id ?? '—'}<br />{item.event_snapshot?.amount_adjusted_at ? `Refund adjusted ${formatDate(item.event_snapshot.amount_adjusted_at)} by ${item.event_snapshot.amount_adjusted_by ?? '—'}: ${item.event_snapshot.amount_adjustment_reason ?? '—'}` : ''}</span></td>
                  <td className="p-3">{item.rule_snapshot?.calculation_method === 'fixed_etb' ? `Fixed ${Number(item.rule_snapshot.fixed_amount_etb).toLocaleString()} ETB` : `${Number(item.rule_snapshot?.percentage_rate ?? 0).toLocaleString()}%`}<br /><span className="text-muted-foreground">{item.rule_snapshot?.source_type ?? '—'} · {item.rule_snapshot?.effective_from ?? '—'} to {item.rule_snapshot?.effective_to ?? 'Open'}</span></td>
                  <td className="p-3">{item.employment_snapshot?.employment_status ?? 'Not available'} · Role: {item.employment_snapshot?.role ?? item.employee_role}<br /><span className="text-muted-foreground">Employment: {item.employment_snapshot?.employment_start_date ?? '—'} to {item.employment_snapshot?.employment_end_date ?? '—'} · Role period: {item.employment_snapshot?.role_effective_from ?? '—'} to {item.employment_snapshot?.role_effective_to ?? 'Open'} · Event: {item.employment_snapshot?.eligibility_event_date ?? '—'}</span><br /><span className="text-muted-foreground">Role evidence: {item.employment_snapshot?.role_evidence_reference ?? '—'}</span></td>
                  <td className="p-3"><div className="flex gap-2"><button type="button" disabled={busyId !== null} onClick={() => void review(item, 'approved')} className="rounded-md border border-border px-2 py-1 hover:bg-muted disabled:opacity-50">{busyId === item.id ? 'Saving…' : 'Approve'}</button><button type="button" disabled={busyId !== null} onClick={() => void review(item, 'rejected')} className="rounded-md border border-border px-2 py-1 hover:bg-muted disabled:opacity-50">Reject</button></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
