import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch, formatDate, useToast } from '../lib/api.tsx';
import type { Role } from '../shared/types.ts';

type CommissionSourceEvent = {
  id: string;
  source_type: 'registration' | 'performance';
  source_event_id: string;
  student_id: string | null;
  event_at: string;
  evidence_reference: string;
  verified_amount_etb: string | number;
  currency: 'ETB';
  status: 'pending' | 'verified' | 'cancelled' | 'reversed';
  verified_by: string | null;
  verified_at: string | null;
  earnings_count: number;
};

const todayInEthiopia = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Addis_Ababa' }).format(new Date());

export function CommissionSourceEventPanel({ role }: { role: Role }) {
  const toast = useToast();
  const [events, setEvents] = useState<CommissionSourceEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    source_type: 'registration' as 'registration' | 'performance',
    source_event_id: '',
    student_id: '',
    event_date: todayInEthiopia(),
    amount_etb: '',
    evidence_reference: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await apiFetch<{ events: CommissionSourceEvent[] }>('/api/commission/events', { role });
      setEvents(result.events ?? []);
      setUnavailable(false);
    } catch {
      setUnavailable(true);
    } finally {
      setLoading(false);
    }
  }, [role]);

  useEffect(() => { void load(); }, [load]);

  async function createEvent(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/commission/events', {
        method: 'POST',
        role,
        body: JSON.stringify({
          source_type: form.source_type,
          event_type: form.source_type === 'registration' ? 'new_enrollment' : 'monthly_performance',
          source_event_id: form.source_event_id.trim(),
          student_id: form.source_type === 'registration' ? form.student_id.trim() : null,
          event_date: form.event_date,
          amount_etb: Number(form.amount_etb),
          evidence_reference: form.evidence_reference.trim(),
        }),
      });
      toast.success('Commission source event recorded as pending Finance verification.');
      setForm((current) => ({ ...current, source_event_id: '', student_id: '', amount_etb: '', evidence_reference: '' }));
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function verifyEvent(id: string) {
    setBusy(true);
    try {
      await apiFetch(`/api/commission/events/${encodeURIComponent(id)}/verify`, { method: 'POST', role, body: '{}' });
      toast.success('Source event verified and recorded in the audit trail.');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function cancelEvent(id: string) {
    const reason = window.prompt('Reason for cancelling this pending event:');
    if (!reason?.trim()) return;
    setBusy(true);
    try {
      await apiFetch(`/api/commission/events/${encodeURIComponent(id)}/cancel`, {
        method: 'POST', role, body: JSON.stringify({ reason: reason.trim() }),
      });
      toast.success('Pending event cancelled and audited.');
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
        <h3 className="text-sm font-semibold text-foreground">Commission source-event verification</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Registration events must reference a genuine new-enrollment payment, not recurring monthly tuition. Record only the amount actually received and retain a verifiable evidence reference.
        </p>
      </div>

      <form onSubmit={createEvent} className="rounded-lg border border-border p-4">
        <h4 className="mb-3 text-sm font-semibold">Record source event</h4>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs"><span className="text-muted-foreground">Source</span>
            <select value={form.source_type} onChange={(e) => setForm({ ...form, source_type: e.target.value as typeof form.source_type })} className="w-full rounded-md border border-border bg-background p-2 text-sm">
              <option value="registration">New enrollment</option><option value="performance">Monthly performance</option>
            </select>
          </label>
          <label className="space-y-1 text-xs"><span className="text-muted-foreground">{form.source_type === 'registration' ? 'Enrollment payment reference' : 'Performance event reference'}</span>
            <input required maxLength={256} value={form.source_event_id} onChange={(e) => setForm({ ...form, source_event_id: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm" />
          </label>
          {form.source_type === 'registration' && (
            <label className="space-y-1 text-xs"><span className="text-muted-foreground">Student ID</span>
              <input required maxLength={256} value={form.student_id} onChange={(e) => setForm({ ...form, student_id: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm" />
            </label>
          )}
          <label className="space-y-1 text-xs"><span className="text-muted-foreground">Event date</span><input required type="date" value={form.event_date} onChange={(e) => setForm({ ...form, event_date: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm" /></label>
          <label className="space-y-1 text-xs"><span className="text-muted-foreground">Verified amount candidate (ETB)</span><input required min="0.01" step="0.01" type="number" value={form.amount_etb} onChange={(e) => setForm({ ...form, amount_etb: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm" /></label>
          <label className="space-y-1 text-xs sm:col-span-2"><span className="text-muted-foreground">Evidence reference (receipt / transaction / report ID)</span><input required maxLength={500} value={form.evidence_reference} onChange={(e) => setForm({ ...form, evidence_reference: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm" /></label>
        </div>
        <div className="mt-4 flex justify-end"><button type="submit" disabled={busy} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">{busy ? 'Saving…' : 'Record pending event'}</button></div>
      </form>

      {loading ? <p className="text-sm text-muted-foreground">Loading source events…</p> : unavailable ? (
        <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">Source-event queue is unavailable. Confirm the commission service flag and database status.</p>
      ) : events.length === 0 ? (
        <p className="text-sm text-muted-foreground">No commission source events have been recorded.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[780px] text-left text-xs">
            <thead className="bg-muted text-muted-foreground"><tr><th className="p-3">Date</th><th className="p-3">Source / reference</th><th className="p-3">Student</th><th className="p-3">Amount ETB</th><th className="p-3">Evidence</th><th className="p-3">Status</th><th className="p-3">Action</th></tr></thead>
            <tbody>
              {events.map((item) => (
                <tr key={item.id} className="border-t border-border">
                  <td className="p-3">{formatDate(item.event_at)}</td>
                  <td className="p-3">{item.source_type === 'registration' ? 'Enrollment' : 'Performance'}<br /><span className="text-muted-foreground">{item.source_event_id}</span></td>
                  <td className="p-3">{item.student_id ?? '—'}</td>
                  <td className="p-3">{Number(item.verified_amount_etb).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                  <td className="p-3">{item.evidence_reference}</td>
                  <td className="p-3"><span className={item.status === 'verified' ? 'font-medium text-emerald-600' : item.status === 'pending' ? 'text-amber-600' : 'text-muted-foreground'}>{item.status}</span><br /><span className="text-muted-foreground">{item.earnings_count} earning(s)</span></td>
                  <td className="p-3">{item.status === 'pending' ? <div className="flex gap-2"><button type="button" disabled={busy} onClick={() => void verifyEvent(item.id)} className="rounded-md border border-border px-2 py-1 hover:bg-muted disabled:opacity-50">Verify</button><button type="button" disabled={busy} onClick={() => void cancelEvent(item.id)} className="rounded-md border border-border px-2 py-1 hover:bg-muted disabled:opacity-50">Cancel</button></div> : item.verified_by ? <span className="text-muted-foreground">Verified by {item.verified_by}</span> : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Earning generation is intentionally withheld until staff employment dates and status are authoritative server-side records. No service-duration waiting period is applied.</p>
    </section>
  );
}
