import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch, formatDate, useToast } from '../lib/api.tsx';
import type { Role } from '../shared/types.ts';

type EmploymentStatus = 'active' | 'leave' | 'suspended' | 'resigned' | 'terminated';
type EmploymentHistoryItem = {
  id: string;
  employee_id: string;
  actor_id: string;
  action: 'created' | 'updated';
  previous_start_date: string | null;
  new_start_date: string;
  previous_end_date: string | null;
  new_end_date: string | null;
  previous_status: string | null;
  new_status: EmploymentStatus;
  reason: string;
  created_at: string;
};
type EmploymentItem = {
  employee_id: string;
  full_name: string;
  is_active: boolean;
  roles: Role[];
  employment_start_date: string | null;
  employment_end_date: string | null;
  employment_status: EmploymentStatus | null;
};

const statuses: EmploymentStatus[] = ['active', 'leave', 'suspended', 'resigned', 'terminated'];

export function CommissionEmploymentPanel({ role }: { role: Role }) {
  const toast = useToast();
  const [employees, setEmployees] = useState<EmploymentItem[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [status, setStatus] = useState<EmploymentStatus | ''>('');
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [historyTarget, setHistoryTarget] = useState<EmploymentItem | null>(null);
  const [historyItems, setHistoryItems] = useState<EmploymentHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await apiFetch<{ employees: EmploymentItem[] }>('/api/commission/employment', { role });
      setEmployees(result.employees ?? []);
      setUnavailable(false);
    } catch {
      setUnavailable(true);
    } finally {
      setLoading(false);
    }
  }, [role]);

  useEffect(() => { void load(); }, [load]);

  async function showHistory(employee: EmploymentItem) {
    setHistoryTarget(employee);
    setHistoryLoading(true);
    try {
      const result = await apiFetch<{ history: EmploymentHistoryItem[] }>(
        `/api/commission/employment/${encodeURIComponent(employee.employee_id)}/history`,
        { role },
      );
      setHistoryItems(result.history ?? []);
    } catch (error) {
      setHistoryItems([]);
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setHistoryLoading(false);
    }
  }

  function selectEmployee(id: string) {
    setSelectedId(id);
    const employee = employees.find((item) => item.employee_id === id);
    setStartDate(employee?.employment_start_date ?? '');
    setEndDate(employee?.employment_end_date ?? '');
    setStatus(employee?.employment_status ?? '');
    setReason('');
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedId || !startDate || !status || !reason.trim()) {
      toast.error('Select a staff member and provide the verified start date and reason.');
      return;
    }
    if ((status === 'resigned' || status === 'terminated') && !endDate) {
      toast.error('An end date is required for resigned or terminated staff.');
      return;
    }
    if (endDate && endDate < startDate) {
      toast.error('Employment end date cannot be earlier than the start date.');
      return;
    }
    setBusy(true);
    try {
      await apiFetch('/api/commission/employment', {
        method: 'POST',
        role,
        body: JSON.stringify({
          employee_id: selectedId,
          employment_start_date: startDate,
          employment_end_date: endDate || null,
          employment_status: status,
          reason: reason.trim(),
        }),
      });
      toast.success('Verified staff employment record saved and audited.');
      setReason('');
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
        <h3 className="text-sm font-semibold text-foreground">Staff employment master</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Record the verified employment start date and current employment state. Account creation date is not substituted. Leave and suspension do not automatically erase commission already earned; ended employment dates bound later qualifying events.
        </p>
      </div>
      {loading ? <p className="text-sm text-muted-foreground">Loading staff employment records…</p> : unavailable ? (
        <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">Employment records are unavailable. Ensure the staff account and employment migrations have been deployed and backfilled.</p>
      ) : employees.length === 0 ? (
        <p className="text-sm text-muted-foreground">No eligible staff accounts were found in the SQL account directory. No employment records have been inferred from account creation dates.</p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[650px] text-left text-xs">
              <thead className="bg-muted text-muted-foreground"><tr><th className="p-3">Staff member</th><th className="p-3">Roles</th><th className="p-3">Employment start</th><th className="p-3">End date</th><th className="p-3">Status</th><th className="p-3">Account</th><th className="p-3">Audit</th></tr></thead>
              <tbody>
                {employees.map((item) => (
                  <tr key={item.employee_id} className="border-t border-border">
                    <td className="p-3">{item.full_name}<br /><span className="text-muted-foreground">{item.employee_id}</span></td>
                    <td className="p-3">{item.roles.map((r) => r.replace('_', ' ')).join(', ')}</td>
                    <td className="p-3">{item.employment_start_date ? formatDate(item.employment_start_date) : 'Not recorded'}</td>
                    <td className="p-3">{item.employment_end_date ? formatDate(item.employment_end_date) : '—'}</td>
                    <td className="p-3">{item.employment_status ?? 'Not recorded'}</td>
                    <td className="p-3">{item.is_active ? 'Active account' : 'Inactive account'}</td>
                    <td className="p-3"><button type="button" onClick={() => void showHistory(item)} className="rounded-md border border-border px-2 py-1 hover:bg-muted">History</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {historyTarget && (
            <div className="rounded-lg border border-border p-4">
              <div className="mb-3 flex items-start justify-between gap-3">
                <div><h4 className="text-sm font-semibold">Employment audit history</h4><p className="mt-1 text-xs text-muted-foreground">{historyTarget.full_name} · {historyTarget.employee_id}</p></div>
                <button type="button" onClick={() => { setHistoryTarget(null); setHistoryItems([]); }} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted">Close</button>
              </div>
              {historyLoading ? <p className="text-sm text-muted-foreground">Loading employment history…</p> : historyItems.length === 0 ? (
                <p className="text-sm text-muted-foreground">No employment history records were found.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] text-left text-xs">
                    <thead className="bg-muted text-muted-foreground"><tr><th className="p-2">Changed</th><th className="p-2">Action / actor</th><th className="p-2">Previous</th><th className="p-2">New</th><th className="p-2">Reason</th></tr></thead>
                    <tbody>
                      {historyItems.map((item) => (
                        <tr key={item.id} className="border-t border-border">
                          <td className="p-2">{formatDate(item.created_at)}</td>
                          <td className="p-2">{item.action}<br /><span className="text-muted-foreground">{item.actor_id}</span></td>
                          <td className="p-2">{item.previous_status ?? '—'}<br /><span className="text-muted-foreground">{item.previous_start_date ?? '—'} / {item.previous_end_date ?? '—'}</span></td>
                          <td className="p-2">{item.new_status}<br /><span className="text-muted-foreground">{item.new_start_date} / {item.new_end_date ?? '—'}</span></td>
                          <td className="p-2">{item.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
          <form onSubmit={save} className="rounded-lg border border-border p-4">
            <h4 className="mb-3 text-sm font-semibold">Create or update employment record</h4>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs sm:col-span-2"><span className="text-muted-foreground">Staff account</span>
                <select required value={selectedId} onChange={(e) => selectEmployee(e.target.value)} className="w-full rounded-md border border-border bg-background p-2 text-sm">
                  <option value="">Select staff account</option>
                  {employees.map((item) => <option key={item.employee_id} value={item.employee_id}>{item.full_name} · {item.employee_id}</option>)}
                </select>
              </label>
              <label className="space-y-1 text-xs"><span className="text-muted-foreground">Verified employment start date</span><input required type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="w-full rounded-md border border-border bg-background p-2 text-sm" /></label>
              <label className="space-y-1 text-xs"><span className="text-muted-foreground">Employment status</span>
                <select required value={status} onChange={(e) => {
                  const nextStatus = e.target.value as EmploymentStatus | '';
                  setStatus(nextStatus);
                  if (nextStatus !== 'resigned' && nextStatus !== 'terminated') setEndDate('');
                }} className="w-full rounded-md border border-border bg-background p-2 text-sm">
                  <option value="">Select status</option>{statuses.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              {(status === 'resigned' || status === 'terminated') && <label className="space-y-1 text-xs"><span className="text-muted-foreground">Employment end date</span><input required type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="w-full rounded-md border border-border bg-background p-2 text-sm" /></label>}
              <label className="space-y-1 text-xs sm:col-span-2"><span className="text-muted-foreground">Reason / evidence for this employment record change</span><textarea required maxLength={1000} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="w-full rounded-md border border-border bg-background p-2 text-sm" /></label>
            </div>
            <div className="mt-4 flex justify-end"><button type="submit" disabled={busy} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">{busy ? 'Saving…' : 'Save employment record'}</button></div>
          </form>
        </>
      )}
    </section>
  );
}
