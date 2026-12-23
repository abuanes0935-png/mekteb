import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch, formatDate, useToast } from '../lib/api.tsx';
import type { Role } from '../shared/types.ts';

const eligibleRoles: Role[] = ['operator','supervisor','media_officer','qa','ustaz'];
type StaffItem = {
  employee_id: string;
  full_name: string;
  is_active: boolean;
  employment_start_date: string | null;
  employment_end_date: string | null;
};
type RoleAssignmentHistoryItem = {
  id: string;
  assignment_id: string;
  employee_id: string;
  actor_id: string;
  action: 'assigned' | 'closed';
  previous_effective_to: string | null;
  new_effective_to: string | null;
  reason: string;
  created_at: string;
};
type RoleAssignment = {
  id: string;
  employee_id: string;
  full_name: string;
  is_active: boolean;
  role: Role;
  effective_from: string;
  effective_to: string | null;
  evidence_reference: string;
  assigned_by: string;
  created_at: string;
};

export function CommissionRoleHistoryPanel({ role }: { role: Role }) {
  const toast = useToast();
  const [staff, setStaff] = useState<StaffItem[]>([]);
  const [assignments, setAssignments] = useState<RoleAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [historyTarget, setHistoryTarget] = useState<RoleAssignment | null>(null);
  const [history, setHistory] = useState<RoleAssignmentHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [form, setForm] = useState({
    employee_id: '',
    role: 'operator' as Role,
    effective_from: '',
    effective_to: '',
    evidence_reference: '',
    reason: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [staffResult, roleResult] = await Promise.all([
        apiFetch<{ employees: StaffItem[] }>('/api/commission/employment', { role }),
        apiFetch<{ assignments: RoleAssignment[] }>('/api/commission/role-assignments', { role }),
      ]);
      setStaff(staffResult.employees ?? []);
      setAssignments(roleResult.assignments ?? []);
      setUnavailable(false);
    } catch {
      setUnavailable(true);
    } finally {
      setLoading(false);
    }
  }, [role]);

  useEffect(() => { void load(); }, [load]);

  async function showHistory(item: RoleAssignment) {
    setHistoryTarget(item);
    setHistoryLoading(true);
    try {
      const result=await apiFetch<{ history: RoleAssignmentHistoryItem[] }>(
        `/api/commission/role-assignments/${encodeURIComponent(item.id)}/history`,
        { role },
      );
      setHistory(result.history ?? []);
    } catch (error) {
      setHistory([]);
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setHistoryLoading(false);
    }
  }

  async function addAssignment(event: React.FormEvent) {
    event.preventDefault();
    if (!form.employee_id || !form.effective_from || !form.evidence_reference.trim() || !form.reason.trim()) {
      toast.error('Select staff and provide an effective date, evidence reference and reason.');
      return;
    }
    if (form.effective_to && form.effective_to <= form.effective_from) {
      toast.error('The exclusive end date must be later than the effective start date.');
      return;
    }
    setBusy(true);
    try {
      await apiFetch('/api/commission/role-assignments', {
        method: 'POST', role,
        body: JSON.stringify({
          employee_id: form.employee_id,
          role: form.role,
          effective_from: form.effective_from,
          effective_to: form.effective_to || null,
          evidence_reference: form.evidence_reference.trim(),
          reason: form.reason.trim(),
        }),
      });
      toast.success('Effective-dated role assignment saved and audited.');
      setForm({ employee_id: '', role: 'operator', effective_from: '', effective_to: '', evidence_reference: '', reason: '' });
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function closeAssignment(item: RoleAssignment) {
    const effectiveTo = window.prompt('Enter the first date this role no longer applies (YYYY-MM-DD). This is an exclusive boundary: the role remains valid through the previous day.');
    if (!effectiveTo) return;
    const reason = window.prompt('Reason / HR evidence for closing this role assignment:');
    if (!reason?.trim()) return;
    setBusy(true);
    try {
      await apiFetch(`/api/commission/role-assignments/${encodeURIComponent(item.id)}/close`, {
        method: 'POST', role, body: JSON.stringify({ effective_to: effectiveTo, reason: reason.trim() }),
      });
      toast.success('Role assignment closed and audited. Historical role periods remain intact.');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  const staffWithoutEmployment = staff.filter((item) => !item.employment_start_date);

  return (
    <section className="space-y-4 border-t border-border pt-5">
      <div>
        <h3 className="text-sm font-semibold text-foreground">Historical staff role assignments</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Commission eligibility uses the role valid on the event date, not today's account role. Enter verified HR periods; no historical role is inferred from the current role list. Role end date is exclusive. Employment end date is inclusive, so set the role end boundary to the next day when the role remained valid through the final employment day.
        </p>
      </div>
      {loading ? <p className="text-sm text-muted-foreground">Loading staff role history…</p> : unavailable ? (
        <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">Staff role history is unavailable. Confirm the role-history migration and commission service status.</p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="bg-muted text-muted-foreground"><tr><th className="p-3">Employee</th><th className="p-3">Role</th><th className="p-3">Effective from</th><th className="p-3">Effective to (exclusive)</th><th className="p-3">HR evidence</th><th className="p-3">Account</th><th className="p-3">Action</th></tr></thead>
              <tbody>
                {assignments.map((item) => (
                  <tr key={item.id} className="border-t border-border">
                    <td className="p-3">{item.full_name}<br /><span className="text-muted-foreground">{item.employee_id}</span></td>
                    <td className="p-3">{item.role}</td>
                    <td className="p-3">{formatDate(item.effective_from)}</td>
                    <td className="p-3">{item.effective_to ? formatDate(item.effective_to) : 'Open'}</td>
                    <td className="p-3">{item.evidence_reference}</td>
                    <td className="p-3">{item.is_active ? 'Active' : 'Inactive; history retained'}</td>
                    <td className="p-3"><div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => void showHistory(item)} className="rounded-md border border-border px-2 py-1 hover:bg-muted">History</button>
                      {item.effective_to ? 'Closed' : <button type="button" disabled={busy} onClick={() => void closeAssignment(item)} className="rounded-md border border-border px-2 py-1 hover:bg-muted disabled:opacity-50">Close period</button>}
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {assignments.length === 0 && <p className="p-3 text-sm text-muted-foreground">No role history has been entered. Commission creation remains blocked until verified role periods are recorded.</p>}
          </div>

          {historyTarget && (
            <div className="rounded-lg border border-border p-4">
              <div className="mb-3 flex items-start justify-between gap-3">
                <div><h4 className="text-sm font-semibold">Role assignment audit history</h4><p className="mt-1 text-xs text-muted-foreground">{historyTarget.full_name} · {historyTarget.role} · {historyTarget.id}</p></div>
                <button type="button" onClick={() => { setHistoryTarget(null); setHistory([]); }} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted">Close</button>
              </div>
              {historyLoading ? <p className="text-sm text-muted-foreground">Loading role history…</p> : history.length === 0 ? (
                <p className="text-sm text-muted-foreground">No role assignment audit records found.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[700px] text-left text-xs">
                    <thead className="bg-muted text-muted-foreground"><tr><th className="p-2">Changed</th><th className="p-2">Action / actor</th><th className="p-2">Previous end</th><th className="p-2">New end (exclusive)</th><th className="p-2">Reason</th></tr></thead>
                    <tbody>
                      {history.map((item) => (
                        <tr key={item.id} className="border-t border-border">
                          <td className="p-2">{formatDate(item.created_at)}</td>
                          <td className="p-2">{item.action}<br /><span className="text-muted-foreground">{item.actor_id}</span></td>
                          <td className="p-2">{item.previous_effective_to ?? '—'}</td>
                          <td className="p-2">{item.new_effective_to ?? 'Open'}</td>
                          <td className="p-2">{item.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
          <form onSubmit={addAssignment} className="rounded-lg border border-border p-4">
            <h4 className="mb-3 text-sm font-semibold">Record role assignment period</h4>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs sm:col-span-2"><span className="text-muted-foreground">Staff account</span>
                <select required value={form.employee_id} onChange={(e) => setForm({ ...form, employee_id: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm">
                  <option value="">Select staff member</option>
                  {staff.map((item) => <option key={item.employee_id} value={item.employee_id}>{item.full_name} · {item.employee_id}{item.employment_start_date ? '' : ' · employment date missing'}</option>)}
                </select>
              </label>
              <label className="space-y-1 text-xs"><span className="text-muted-foreground">Role</span>
                <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })} className="w-full rounded-md border border-border bg-background p-2 text-sm">
                  {eligibleRoles.map((item) => <option key={item} value={item}>{item.replace('_',' ')}</option>)}
                </select>
              </label>
              <label className="space-y-1 text-xs"><span className="text-muted-foreground">Effective start date</span>
                <input required type="date" value={form.effective_from} onChange={(e) => setForm({ ...form, effective_from: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm" />
              </label>
              <label className="space-y-1 text-xs"><span className="text-muted-foreground">Effective end date (exclusive; optional)</span>
                <input type="date" min={form.effective_from || undefined} value={form.effective_to} onChange={(e) => setForm({ ...form, effective_to: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm" />
              </label>
              <label className="space-y-1 text-xs"><span className="text-muted-foreground">HR evidence reference</span>
                <input required maxLength={500} value={form.evidence_reference} onChange={(e) => setForm({ ...form, evidence_reference: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm" />
              </label>
              <label className="space-y-1 text-xs sm:col-span-2"><span className="text-muted-foreground">Reason / personnel record context</span>
                <textarea required maxLength={1000} rows={2} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm" />
              </label>
            </div>
            {staffWithoutEmployment.length > 0 && <p className="mt-3 text-xs text-amber-700">{staffWithoutEmployment.length} staff account(s) have no verified employment start date and cannot be assigned for commission eligibility until the employment record is entered.</p>}
            <div className="mt-4 flex justify-end"><button type="submit" disabled={busy} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">{busy ? 'Saving…' : 'Save role assignment'}</button></div>
          </form>
        </>
      )}
    </section>
  );
}
