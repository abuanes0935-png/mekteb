import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
  pending_earnings_count: number;
  approved_earnings_count: number;
};
type CommissionRule = {
  id: string;
  source_type: 'registration' | 'performance';
  enabled: boolean;
  calculation_method: 'fixed_etb' | 'percentage';
  fixed_amount_etb: string | number | null;
  percentage_rate: string | number | null;
  eligible_roles: Role[];
  effective_from: string;
  effective_to: string | null;
};
type CommissionEmployee = {
  employee_id: string;
  full_name: string;
  is_active: boolean;
  roles: Role[];
  employment_start_date: string | null;
  employment_end_date: string | null;
  employment_status: string | null;
};
type CommissionRoleAssignment = {
  id: string;
  employee_id: string;
  full_name: string;
  role: Role;
  effective_from: string;
  effective_to: string | null;
  evidence_reference: string;
  is_active: boolean;
};
type ContributorForm = { employee_id: string; role_assignment_id: string; contribution_evidence: string; share_basis_points: number };

const todayInEthiopia = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Addis_Ababa' }).format(new Date());
const distributeShare = (count: number) => {
  const each = Math.floor(10000 / count);
  const remainder = 10000 - each * count;
  return Array.from({ length: count }, (_, index) => ({
    employee_id: '',
    role_assignment_id: '',
    contribution_evidence: '',
    share_basis_points: each + (index === 0 ? remainder : 0),
  }));
};

export function CommissionSourceEventPanel({ role }: { role: Role }) {
  const toast = useToast();
  const [events, setEvents] = useState<CommissionSourceEvent[]>([]);
  const [rules, setRules] = useState<CommissionRule[]>([]);
  const [employees, setEmployees] = useState<CommissionEmployee[]>([]);
  const [roleAssignments, setRoleAssignments] = useState<CommissionRoleAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [workflowUnavailable, setWorkflowUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [earningTarget, setEarningTarget] = useState<CommissionSourceEvent | null>(null);
  const [refundTarget, setRefundTarget] = useState<CommissionSourceEvent | null>(null);
  const [retainedAmount, setRetainedAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [correctTarget, setCorrectTarget] = useState<CommissionSourceEvent | null>(null);
  const [correctForm, setCorrectForm] = useState({
    event_date: '',
    amount_etb: '',
    evidence_reference: '',
    student_id: '',
    reason: '',
  });
  const [selectedRuleId, setSelectedRuleId] = useState('');
  const [contributors, setContributors] = useState<ContributorForm[]>(distributeShare(1));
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
      const [eventResult, ruleResult, employeeResult, roleResult] = await Promise.all([
        apiFetch<{ events: CommissionSourceEvent[] }>('/api/commission/events', { role }),
        apiFetch<{ rules: CommissionRule[] }>('/api/commission/rules', { role }).catch(() => null),
        apiFetch<{ employees: CommissionEmployee[] }>('/api/commission/employment', { role }).catch(() => null),
        apiFetch<{ assignments: CommissionRoleAssignment[] }>('/api/commission/role-assignments', { role }).catch(() => null),
      ]);
      setEvents(eventResult.events ?? []);
      setRules(ruleResult?.rules ?? []);
      setEmployees(employeeResult?.employees ?? []);
      setRoleAssignments(roleResult?.assignments ?? []);
      setWorkflowUnavailable(!ruleResult || !employeeResult || !roleResult);
      setUnavailable(false);
    } catch {
      setUnavailable(true);
    } finally {
      setLoading(false);
    }
  }, [role]);

  useEffect(() => { void load(); }, [load]);

  const availableRules = useMemo(() => {
    if (!earningTarget) return [];
    const eventDate = earningTarget.event_at.slice(0, 10);
    return rules.filter((rule) =>
      rule.enabled &&
      rule.source_type === earningTarget.source_type &&
      rule.effective_from.slice(0, 10) <= eventDate &&
      (!rule.effective_to || rule.effective_to.slice(0, 10) > eventDate)
    );
  }, [earningTarget, rules]);
  const selectedRule = availableRules.find((rule) => rule.id === selectedRuleId) ?? null;
  const eligibleRoleAssignments = useMemo(() => {
    if (!earningTarget || !selectedRule) return [];
    const eventDate = earningTarget.event_at.slice(0, 10);
    return roleAssignments.filter((assignment) =>
      selectedRule.eligible_roles.includes(assignment.role) &&
      assignment.effective_from <= eventDate &&
      (!assignment.effective_to || assignment.effective_to > eventDate)
    );
  }, [roleAssignments, earningTarget, selectedRule]);

  const eligibleEmployees = useMemo(() => {
    if (!earningTarget) return [];
    const eventDate = earningTarget.event_at.slice(0, 10);
    const roleEligibleIds = new Set(eligibleRoleAssignments.map((item) => item.employee_id));
    return employees.filter((employee) =>
      roleEligibleIds.has(employee.employee_id) &&
      Boolean(employee.employment_start_date) &&
      employee.employment_start_date! <= eventDate &&
      (!employee.employment_end_date || employee.employment_end_date >= eventDate)
    );
  }, [employees, eligibleRoleAssignments, earningTarget]);

  const eligibleRoleAssignmentsFor = (employeeId: string) =>
    eligibleRoleAssignments.filter((item) => item.employee_id === employeeId);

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

  function openEarningForm(item: CommissionSourceEvent) {
    setEarningTarget(item);
    const eventDate = item.event_at.slice(0, 10);
    const candidate = rules.find((rule) =>
      rule.enabled &&
      rule.source_type === item.source_type &&
      rule.effective_from.slice(0, 10) <= eventDate &&
      (!rule.effective_to || rule.effective_to.slice(0, 10) > eventDate)
    );
    setSelectedRuleId(candidate?.id ?? '');
    setContributors(distributeShare(1));
  }

  function addContributor() {
    setContributors((current) => {
      if (current.length >= 10) return current;
      const largestIndex = current.reduce((best, item, index) =>
        item.share_basis_points > current[best].share_basis_points ? index : best, 0);
      const largest = current[largestIndex];
      const newShare = Math.floor(largest.share_basis_points / 2);
      if (newShare < 1 || largest.share_basis_points - newShare < 1) return current;
      const next = current.map((item, index) => index === largestIndex
        ? { ...item, share_basis_points: item.share_basis_points - newShare }
        : item);
      next.push({ employee_id: '', role_assignment_id: '', contribution_evidence: '', share_basis_points: newShare });
      return next;
    });
  }

  function removeContributor(index: number) {
    const remaining = contributors.filter((_, currentIndex) => currentIndex !== index);
    if (!remaining.length) return;

    // Preserve the remaining contributors' relative agreed shares and redistribute
    // the removed allocation proportionally, with the final contributor absorbing
    // rounding cents so the total remains exactly 10,000 basis points.
    const remainingBasisPoints = remaining.reduce((sum, item) => sum + item.share_basis_points, 0);
    if (remainingBasisPoints <= 0) {
      setContributors(distributeShare(remaining.length));
      return;
    }
    let allocated = 0;
    const rebalanced = remaining.map((item, currentIndex) => {
      const nextShare = currentIndex === remaining.length - 1
        ? 10000 - allocated
        : Math.floor(item.share_basis_points * 10000 / remainingBasisPoints);
      allocated += nextShare;
      return { ...item, share_basis_points: nextShare };
    });
    setContributors(rebalanced);
  }

  function openCorrection(item: CommissionSourceEvent) {
    setCorrectTarget(item);
    setCorrectForm({
      event_date: item.event_at.slice(0, 10),
      amount_etb: String(item.verified_amount_etb),
      evidence_reference: item.evidence_reference ?? '',
      student_id: item.student_id ?? '',
      reason: '',
    });
  }

  async function correctSourceEvent(event: React.FormEvent) {
    event.preventDefault();
    if (!correctTarget || !correctForm.event_date || !correctForm.amount_etb ||
        !correctForm.evidence_reference.trim() || !correctForm.reason.trim() ||
        (correctTarget.source_type === 'registration' && !correctForm.student_id.trim())) {
      toast.error('Provide the corrected event date, amount, evidence and required student reference.');
      return;
    }
    setBusy(true);
    try {
      await apiFetch(`/api/commission/events/${encodeURIComponent(correctTarget.id)}/correct`, {
        method: 'POST',
        role,
        body: JSON.stringify({
          event_date: correctForm.event_date,
          amount_etb: Number(correctForm.amount_etb),
          evidence_reference: correctForm.evidence_reference.trim(),
          student_id: correctTarget.source_type === 'registration' ? correctForm.student_id.trim() : null,
          reason: correctForm.reason.trim(),
        }),
      });
      toast.success('Source event corrected. It is pending again and must be verified before earning creation.');
      setCorrectTarget(null);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function adjustVerifiedAmount(event: React.FormEvent) {
    event.preventDefault();
    if (!refundTarget || !refundReason.trim() || retainedAmount === '') {
      toast.error('Provide the retained payment amount and a reason.');
      return;
    }
    const amount = Number(retainedAmount);
    if (!Number.isFinite(amount) || amount < 0 || amount > Number(refundTarget.verified_amount_etb)) {
      toast.error('The retained amount must be zero or greater and cannot exceed the previously verified amount.');
      return;
    }
    setBusy(true);
    try {
      const result = await apiFetch<{ earnings_recalculated: number }>(
        `/api/commission/events/${encodeURIComponent(refundTarget.id)}/adjust-verified-amount`,
        { method: 'POST', role, body: JSON.stringify({ amount_etb: amount, reason: refundReason.trim() }) },
      );
      toast.success(amount === 0
        ? 'The source event was reversed and pending commission earnings were rejected.'
        : `Retained payment amount saved; ${result.earnings_recalculated} pending earning(s) recalculated.`);
      setRefundTarget(null);
      setRetainedAmount('');
      setRefundReason('');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function createEarnings(event: React.FormEvent) {
    event.preventDefault();
    if (!earningTarget || !selectedRuleId) {
      toast.error('Select an enabled commission rule for this event.');
      return;
    }
    if (contributors.some((item) => !item.employee_id || !item.role_assignment_id || !item.contribution_evidence.trim())) {
      toast.error('Every contributor needs a staff account, event-date role assignment and contribution evidence.');
      return;
    }
    if (contributors.reduce((sum, item) => sum + item.share_basis_points, 0) !== 10000 ||
        contributors.some((item) => !Number.isInteger(item.share_basis_points) || item.share_basis_points < 1 || item.share_basis_points > 10000)) {
      toast.error('Contributor shares must total exactly 100.00%.');
      return;
    }
    setBusy(true);
    try {
      await apiFetch(`/api/commission/events/${encodeURIComponent(earningTarget.id)}/earnings`, {
        method: 'POST',
        role,
        body: JSON.stringify({
          rule_id: selectedRuleId,
          contributors: contributors.map(({ employee_id, role_assignment_id, contribution_evidence, share_basis_points }) => ({
            employee_id, role_assignment_id, contribution_evidence: contribution_evidence.trim(), share_basis_points,
          })),
        }),
      });
      toast.success('Commission earnings created in pending review status.');
      setEarningTarget(null);
      setSelectedRuleId('');
      setContributors(distributeShare(1));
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

      {form.source_type === 'performance' && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-foreground">
          Performance metrics, weights and thresholds have not yet been approved or automated. Record a monthly performance event only under a documented Finance/Admin-approved policy; this screen does not score staff performance or invent targets.
        </p>
      )}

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
          <label className="space-y-1 text-xs"><span className="text-muted-foreground">Amount to be verified (ETB)</span><input required min="0.01" step="0.01" type="number" value={form.amount_etb} onChange={(e) => setForm({ ...form, amount_etb: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm" /></label>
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
          <table className="w-full min-w-[900px] text-left text-xs">
            <thead className="bg-muted text-muted-foreground"><tr><th className="p-3">Date</th><th className="p-3">Source / reference</th><th className="p-3">Student</th><th className="p-3">Amount ETB</th><th className="p-3">Evidence</th><th className="p-3">Status</th><th className="p-3">Action</th></tr></thead>
            <tbody>
              {events.map((item) => (
                <tr key={item.id} className="border-t border-border">
                  <td className="p-3">{formatDate(item.event_at)}</td>
                  <td className="p-3">{item.source_type === 'registration' ? 'Enrollment' : 'Performance'}<br /><span className="text-muted-foreground">{item.source_event_id}</span></td>
                  <td className="p-3">{item.student_id ?? '—'}</td>
                  <td className="p-3">{Number(item.verified_amount_etb).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                  <td className="p-3">{item.evidence_reference}</td>
                  <td className="p-3"><span className={item.status === 'verified' ? 'font-medium text-emerald-600' : item.status === 'pending' ? 'text-amber-600' : 'text-muted-foreground'}>{item.status}</span><br /><span className="text-muted-foreground">{item.earnings_count} earning(s) · {item.pending_earnings_count} pending · {item.approved_earnings_count} approved/settled</span></td>
                  <td className="p-3">
                    {item.status === 'pending' ? <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => void verifyEvent(item.id)} className="rounded-md border border-border px-2 py-1 hover:bg-muted disabled:opacity-50">Verify</button><button type="button" disabled={busy} onClick={() => void cancelEvent(item.id)} className="rounded-md border border-border px-2 py-1 hover:bg-muted disabled:opacity-50">Cancel</button><button type="button" disabled={busy} onClick={() => openCorrection(item)} className="rounded-md border border-border px-2 py-1 hover:bg-muted disabled:opacity-50">Correct</button></div>
                      : item.status === 'verified' && item.approved_earnings_count === 0 && (item.pending_earnings_count > 0 || item.earnings_count === 0) ? <div className="flex flex-col items-start gap-2">
                        {item.earnings_count === 0 && <><button type="button" disabled={busy} onClick={() => openCorrection(item)} className="rounded-md border border-border px-2 py-1 hover:bg-muted disabled:opacity-50">Correct / reverify</button><button type="button" disabled={busy || workflowUnavailable} onClick={() => openEarningForm(item)} className="rounded-md border border-border px-2 py-1 hover:bg-muted disabled:opacity-50">Create earnings</button></>}
                        <button type="button" disabled={busy} onClick={() => { setRefundTarget(item); setRetainedAmount(String(item.verified_amount_etb)); setRefundReason(''); }} className="rounded-md border border-border px-2 py-1 hover:bg-muted disabled:opacity-50">Adjust retained amount</button>
                      </div>
                      : item.status === 'cancelled' && item.earnings_count === 0 ? <button type="button" disabled={busy} onClick={() => openCorrection(item)} className="rounded-md border border-border px-2 py-1 hover:bg-muted disabled:opacity-50">Reopen / correct</button>
                      : item.verified_by ? <span className="text-muted-foreground">Verified by {item.verified_by}</span> : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {workflowUnavailable && <p className="text-xs text-amber-700">Commission rule or staff employment data is unavailable. Earning generation stays disabled until both are readable.</p>}

      {correctTarget && (
        <form onSubmit={correctSourceEvent} className="rounded-lg border border-border p-4">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div>
              <h4 className="text-sm font-semibold">Correct source-event details</h4>
              <p className="mt-1 text-xs text-muted-foreground">Event identity stays the same. The correction is audited and the event returns to pending; Finance must verify it again. Corrections are unavailable after any earning has been created.</p>
            </div>
            <button type="button" onClick={() => setCorrectTarget(null)} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted">Close</button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs"><span className="text-muted-foreground">Business event date</span><input required type="date" value={correctForm.event_date} onChange={(e) => setCorrectForm({ ...correctForm, event_date: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm" /></label>
            <label className="space-y-1 text-xs"><span className="text-muted-foreground">Correct amount (ETB)</span><input required type="number" min="0.01" step="0.01" value={correctForm.amount_etb} onChange={(e) => setCorrectForm({ ...correctForm, amount_etb: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm" /></label>
            {correctTarget.source_type === 'registration' && <label className="space-y-1 text-xs"><span className="text-muted-foreground">Student ID</span><input required maxLength={256} value={correctForm.student_id} onChange={(e) => setCorrectForm({ ...correctForm, student_id: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm" /></label>}
            <label className="space-y-1 text-xs"><span className="text-muted-foreground">Evidence reference</span><input required maxLength={500} value={correctForm.evidence_reference} onChange={(e) => setCorrectForm({ ...correctForm, evidence_reference: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm" /></label>
            <label className="space-y-1 text-xs sm:col-span-2"><span className="text-muted-foreground">Correction reason</span><textarea required maxLength={1000} rows={2} value={correctForm.reason} onChange={(e) => setCorrectForm({ ...correctForm, reason: e.target.value })} className="w-full rounded-md border border-border bg-background p-2 text-sm" /></label>
          </div>
          <div className="mt-4 flex justify-end"><button type="submit" disabled={busy} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">{busy ? 'Saving…' : 'Save and return to verification'}</button></div>
        </form>
      )}

      {refundTarget && (
        <form onSubmit={adjustVerifiedAmount} className="rounded-lg border border-border p-4">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div>
              <h4 className="text-sm font-semibold">Reconcile refund before commission approval</h4>
              <p className="mt-1 text-xs text-muted-foreground">Event: {refundTarget.source_event_id}. Enter the new retained amount actually received after the refund, not the refund amount. Enter 0 for a full refund.</p>
            </div>
            <button type="button" onClick={() => setRefundTarget(null)} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted">Close</button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs"><span className="text-muted-foreground">Retained amount (ETB)</span>
              <input required type="number" min="0" max={Number(refundTarget.verified_amount_etb)} step="0.01" value={retainedAmount} onChange={(e) => setRetainedAmount(e.target.value)} className="w-full rounded-md border border-border bg-background p-2 text-sm" />
            </label>
            <label className="space-y-1 text-xs"><span className="text-muted-foreground">Reason / evidence</span>
              <textarea required maxLength={1000} rows={2} value={refundReason} onChange={(e) => setRefundReason(e.target.value)} className="w-full rounded-md border border-border bg-background p-2 text-sm" />
            </label>
          </div>
          <div className="mt-4 flex justify-end"><button type="submit" disabled={busy} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">{busy ? 'Saving…' : 'Save refund reconciliation'}</button></div>
        </form>
      )}

      {earningTarget && (
        <form onSubmit={createEarnings} className="rounded-lg border border-border p-4">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div><h4 className="text-sm font-semibold">Create commission earnings</h4><p className="mt-1 text-xs text-muted-foreground">Event: {earningTarget.source_event_id} · {formatDate(earningTarget.event_at)} · {Number(earningTarget.verified_amount_etb).toLocaleString()} ETB</p></div>
            <button type="button" onClick={() => setEarningTarget(null)} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted">Close</button>
          </div>
          <label className="block space-y-1 text-xs"><span className="text-muted-foreground">Enabled rule</span>
            <select required value={selectedRuleId} onChange={(e) => setSelectedRuleId(e.target.value)} className="w-full rounded-md border border-border bg-background p-2 text-sm">
              <option value="">Select rule</option>
              {availableRules.map((rule) => <option key={rule.id} value={rule.id}>{rule.calculation_method === 'fixed_etb' ? `Fixed ${Number(rule.fixed_amount_etb).toLocaleString()} ETB` : `${Number(rule.percentage_rate).toLocaleString()}%`} · {rule.eligible_roles.join(', ')} · {rule.id.slice(0, 8)}</option>)}
            </select>
          </label>
          {!availableRules.length && <p className="mt-2 text-xs text-amber-700">No enabled rule exists for this event source.</p>}
          {contributors.map((contributor, index) => (
            <div key={index} className="mt-3 grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1.1fr_1.25fr_1.4fr_0.7fr_auto]">
              <label className="space-y-1 text-xs"><span className="text-muted-foreground">Contributor</span>
                <select required value={contributor.employee_id} onChange={(e) => setContributors((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, employee_id: e.target.value, role_assignment_id: '' } : item))} className="w-full rounded-md border border-border bg-background p-2 text-sm">
                  <option value="">Select staff</option>
                  {eligibleEmployees.map((employee) => <option key={employee.employee_id} value={employee.employee_id}>{employee.full_name} · {employee.employee_id}{employee.is_active ? '' : ' · inactive account; verify employment dates'}</option>)}
                </select>
              </label>
              <label className="space-y-1 text-xs"><span className="text-muted-foreground">Role valid on event date</span>
                <select required value={contributor.role_assignment_id} onChange={(e) => setContributors((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, role_assignment_id: e.target.value } : item))} className="w-full rounded-md border border-border bg-background p-2 text-sm">
                  <option value="">Select historical role</option>
                  {eligibleRoleAssignmentsFor(contributor.employee_id).map((assignment) => <option key={assignment.id} value={assignment.id}>{assignment.role} · {assignment.effective_from} to {assignment.effective_to ?? 'Open'} · {assignment.evidence_reference}</option>)}
                </select>
              </label>
              <label className="space-y-1 text-xs"><span className="text-muted-foreground">Contribution evidence</span><input required maxLength={1000} value={contributor.contribution_evidence} onChange={(e) => setContributors((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, contribution_evidence: e.target.value } : item))} className="w-full rounded-md border border-border bg-background p-2 text-sm" /></label>
              <label className="space-y-1 text-xs"><span className="text-muted-foreground">Share (%)</span><input required type="number" min="0.01" max="100" step="0.01" value={(contributor.share_basis_points / 100).toFixed(2)} onChange={(e) => setContributors((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, share_basis_points: Math.round(Number(e.target.value) * 100) } : item))} className="w-full rounded-md border border-border bg-background p-2 text-sm" /></label>
              {contributors.length > 1 && <button type="button" onClick={() => removeContributor(index)} className="self-end rounded-md border border-border px-2 py-2 text-xs hover:bg-muted">Remove</button>}
            </div>
          ))}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-muted-foreground">Allocated: {(contributors.reduce((sum, item) => sum + item.share_basis_points, 0) / 100).toFixed(2)}% / 100.00%</div>
            <button type="button" disabled={contributors.length >= 10} onClick={addContributor} className="rounded-md border border-border px-3 py-2 text-xs hover:bg-muted disabled:opacity-50">Add contributor</button>
          </div>
          {!eligibleEmployees.length && <p className="mt-2 text-xs text-amber-700">No staff member with a verified employment record and effective-dated qualifying role for this event date is available.</p>}
          <div className="mt-4 flex justify-end"><button type="submit" disabled={busy || workflowUnavailable || !selectedRule || !eligibleEmployees.length} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">{busy ? 'Creating…' : 'Create pending-review earnings'}</button></div>
        </form>
      )}

      <p className="text-xs text-muted-foreground">No service-duration waiting period is applied. Employment dates and the selected historical role assignment are rechecked by the server for the event date.</p>
    </section>
  );
}
