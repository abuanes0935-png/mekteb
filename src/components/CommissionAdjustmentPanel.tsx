import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch, formatDate, useToast } from '../lib/api.tsx';
import { perms } from '../shared/roles.ts';
import type { Role } from '../shared/types.ts';

type CommissionEarning = {
  id: string;
  source_event_id: string;
  employee_id: string;
  employee_role: Role;
  calculated_amount_etb: string | number;
  status: string;
  created_at: string;
};
type CommissionAdjustment = {
  id: string;
  earning_id: string;
  adjustment_type: 'commission_increase' | 'commission_decrease' | 'refund' | 'accounting';
  amount_etb: string | number;
  reason: string;
  evidence_reference: string | null;
  requested_by: string;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  employee_id: string;
  employee_role: Role;
  calculated_amount_etb: string | number;
  can_approve: boolean;
};

export function CommissionAdjustmentPanel({ role }: { role: Role }) {
  const toast = useToast();
  const canManage = perms.approveCommissionAdjustments(role);
  const [earnings, setEarnings] = useState<CommissionEarning[]>([]);
  const [adjustments, setAdjustments] = useState<CommissionAdjustment[]>([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    earning_id: '',
    adjustment_type: 'commission_increase' as CommissionAdjustment['adjustment_type'],
    amount_etb: '',
    reason: '',
    evidence_reference: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [recordResult, adjustmentResult] = await Promise.all([
        apiFetch<{ records: CommissionEarning[] }>('/api/commission/records', { role }),
        apiFetch<{ adjustments: CommissionAdjustment[] }>('/api/commission/adjustments', { role }),
      ]);
      setEarnings(recordResult.records ?? []);
      setAdjustments(adjustmentResult.adjustments ?? []);
      setUnavailable(false);
    } catch {
      setUnavailable(true);
    } finally {
      setLoading(false);
    }
  }, [role]);

  useEffect(() => { void load(); }, [load]);

  const eligibleEarnings = useMemo(
    () => earnings.filter((item) => item.status === 'approved' || item.status === 'settled'),
    [earnings],
  );

  async function requestAdjustment(event: React.FormEvent) {
    event.preventDefault();
    if (!form.earning_id || !form.amount_etb || !form.reason.trim()) {
      toast.error('Select an approved earning and provide amount and reason.');
      return;
    }
    setBusy(true);
    try {
      await apiFetch('/api/commission/adjustments', {
        method: 'POST', role,
        body: JSON.stringify({
          earning_id: form.earning_id,
          adjustment_type: form.adjustment_type,
          amount_etb: Number(form.amount_etb),
          reason: form.reason.trim(),
          evidence_reference: form.evidence_reference.trim() || null,
        }),
      });
      toast.success('Commission adjustment request recorded for Finance/Admin review.');
      setForm((current) => ({ ...current, amount_etb: '', reason: '', evidence_reference: '' }));
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function approveAdjustment(item: CommissionAdjustment) {
    const reason = window.prompt('Enter Finance/Admin approval reason:');
    if (!reason?.trim()) return;
    setBusy(true);
    try {
      await apiFetch(`/api/commission/adjustments/${encodeURIComponent(item.id)}/approve`, {
        method: 'POST', role, body: JSON.stringify({ reason: reason.trim() }),
      });
      toast.success('Commission adjustment approved and audited.');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4 border-t border-border pt-5">
      <div>
        <h3 className="text-sm font-semibold text-foreground">Commission adjustments and correction requests</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Staff can report an issue on their own approved commission only. Finance/Admin can request corrections for permitted records and approve requests, but cannot approve their own request. Approval records an auditable correction; it does not silently rewrite an already paid payroll run.
        </p>
      </div>
      {loading ? <p className="text-sm text-muted-foreground">Loading commission adjustments…</p> : unavailable ? (
        <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">Commission adjustment records are unavailable.</p>
      ) : (
        <>
          <form onSubmit={requestAdjustment} className="rounded-lg border border-border p-4">
            <h4 className="mb-3 text-sm font-semibold">Submit correction request</h4>
            {eligibleEarnings.length === 0 ? <p className="text-xs text-muted-foreground">No approved commission earnings are available for correction requests.</p> : (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1 text-xs sm:col-span-2"><span className="text-muted-foreground">Commission earning</span>
                    <select required value={form.earning_id} onChange={(e) => setForm({ ...form, earning_id: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm">
                      <option value="">Select earning</option>
                      {eligibleEarnings.map((item) => <option key={item.id} value={item.id}>{item.employee_id} · {item.employee_role} · {item.source_event_id} · {Number(item.calculated_amount_etb).toFixed(2)} ETB · {item.id.slice(0, 8)}</option>)}
                    </select>
                  </label>
                  <label className="space-y-1 text-xs"><span className="text-muted-foreground">Correction type</span>
                    <select value={form.adjustment_type} onChange={(e) => setForm({ ...form, adjustment_type: e.target.value as CommissionAdjustment['adjustment_type'] })} className="w-full rounded-md border border-border bg-background p-2 text-sm">
                      <option value="commission_increase">Commission increase</option>
                      {canManage && <><option value="commission_decrease">Commission decrease</option><option value="refund">Refund</option></>}
                      <option value="accounting">Accounting correction</option>
                    </select>
                  </label>
                  <label className="space-y-1 text-xs"><span className="text-muted-foreground">Requested amount (ETB)</span><input required type="number" min="0.01" step="0.01" value={form.amount_etb} onChange={(e) => setForm({ ...form, amount_etb: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm" /></label>
                  <label className="space-y-1 text-xs sm:col-span-2"><span className="text-muted-foreground">Reason</span><textarea required maxLength={1000} rows={2} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm" /></label>
                  <label className="space-y-1 text-xs sm:col-span-2"><span className="text-muted-foreground">Evidence reference (optional)</span><input maxLength={500} value={form.evidence_reference} onChange={(e) => setForm({ ...form, evidence_reference: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm" /></label>
                </div>
                <div className="mt-4 flex justify-end"><button type="submit" disabled={busy} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">{busy ? 'Saving…' : 'Submit correction request'}</button></div>
              </>
            )}
          </form>

          {adjustments.length === 0 ? <p className="text-sm text-muted-foreground">No commission correction requests have been recorded.</p> : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full min-w-[800px] text-left text-xs">
                <thead className="bg-muted text-muted-foreground"><tr><th className="p-3">Date</th><th className="p-3">Employee / earning</th><th className="p-3">Type / amount</th><th className="p-3">Reason</th><th className="p-3">Requested by</th><th className="p-3">Status / action</th></tr></thead>
                <tbody>
                  {adjustments.map((item) => (
                    <tr key={item.id} className="border-t border-border">
                      <td className="p-3">{formatDate(item.created_at)}</td>
                      <td className="p-3">{item.employee_id}<br /><span className="text-muted-foreground">{item.earning_id.slice(0, 8)}</span></td>
                      <td className="p-3">{item.adjustment_type.replace('_', ' ')}<br />{Number(item.amount_etb).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ETB</td>
                      <td className="p-3">{item.reason}<br /><span className="text-muted-foreground">{item.evidence_reference ?? ''}</span></td>
                      <td className="p-3">{item.requested_by}</td>
                      <td className="p-3">{item.approved_by ? <span className="text-emerald-600">Approved by {item.approved_by}</span> : <div className="space-y-1"><span className="text-amber-600">Pending approval</span>{item.can_approve && <div><button type="button" disabled={busy} onClick={() => void approveAdjustment(item)} className="rounded-md border border-border px-2 py-1 hover:bg-muted disabled:opacity-50">Approve</button></div>}</div>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
